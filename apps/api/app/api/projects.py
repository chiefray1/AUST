from __future__ import annotations

import uuid
from datetime import timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.api.serializers import (
    category_out,
    idea_out,
    iso,
    member_brief,
    project_brief,
    user_brief,
)
from app.api.utils import clean_url, get_or_404, page_params, paginate, parse_uuid
from app.core.audit import record_audit
from app.core.constants import ConfidentialityLevel, FeedbackType, IdeaStatus, Visibility
from app.core.deps import get_current_user, get_db, require_perms
from app.core.errors import AppError, conflict, forbidden, not_found, unprocessable
from app.core.jobs import enqueue
from app.core.permissions import has_perm, primary_role, role_names
from app.core.settings_service import get_bool
from app.core.utils import new_token, sha256_hex, utcnow
from app.models.auth import User
from app.models.development import Document, Feedback, ResearchSource
from app.models.projects import (
    Idea,
    Project,
    ProjectCategory,
    ProjectMember,
    ProjectOwnership,
    TeamInvitation,
)
from app.models.university import MentorAssignment, SupervisorAssignment
from app.services import notifications as notify_svc
from app.services.access import (
    accessible_project_ids,
    can_review_project,
    can_view_project,
    get_project,
    is_chancellor,
    is_mentor,
    is_supervisor,
    member_user_ids,
    mentor_user_ids,
    supervisor_user_ids,
)
from app.services.project_service import assign_supervisor, create_project_from_idea

router = APIRouter(tags=["Ideas & Projects"])

VISIBILITY = {Visibility.PRIVATE, "team", "supervisors", "university"}
CONFIDENTIALITY = {ConfidentialityLevel.STANDARD, ConfidentialityLevel.CONFIDENTIAL, ConfidentialityLevel.HIGHLY_CONFIDENTIAL}


# =========================================================================== helpers
def feedback_out(f: Feedback) -> dict:
    return {
        "id": str(f.id), "project_id": str(f.project_id), "stage_number": f.stage_number,
        "submission_id": str(f.submission_id) if f.submission_id else None,
        "author": user_brief(f.author), "author_role": f.author_role, "feedback_type": f.feedback_type,
        "comment": f.comment, "visibility": f.visibility, "created_at": iso(f.created_at),
    }


def source_out(s: ResearchSource) -> dict:
    return {
        "id": str(s.id), "project_id": str(s.project_id), "title": s.title, "authors": s.authors, "year": s.year,
        "source_type": s.source_type, "url": s.url, "doi": s.doi, "citation": s.citation, "notes": s.notes,
        "verification_status": s.verification_status, "added_by": str(s.added_by), "created_at": iso(s.created_at),
    }


def supervisor_out(a: SupervisorAssignment) -> dict:
    return {
        "id": str(a.id), "project_id": str(a.project_id), "supervisor": user_brief(a.supervisor),
        "role": a.role, "is_active": a.is_active, "notes": a.notes, "assigned_at": iso(a.assigned_at),
    }


def mentor_out(a: MentorAssignment) -> dict:
    return {
        "id": str(a.id), "project_id": str(a.project_id), "mentor": user_brief(a.mentor),
        "is_active": a.is_active, "scope_notes": a.scope_notes, "assigned_at": iso(a.assigned_at),
    }


def ownership_out(o: ProjectOwnership) -> dict:
    return {
        "project_id": str(o.project_id), "owner_type": o.owner_type, "student_share": o.student_share,
        "university_share": o.university_share, "ip_notes": o.ip_notes,
        "agreement_document_id": str(o.agreement_document_id) if o.agreement_document_id else None,
        "recorded_by": str(o.recorded_by) if o.recorded_by else None, "updated_at": iso(o.updated_at or o.created_at),
    }


def invitation_out(inv: TeamInvitation, *, include_token: str | None = None) -> dict:
    data = {
        "id": str(inv.id), "project_id": str(inv.project_id),
        "project": project_brief(inv.project) if inv.project else None,
        "invited_email": inv.invited_email, "role": inv.role, "status": inv.status,
        "expires_at": iso(inv.expires_at), "created_at": iso(inv.created_at), "responded_at": iso(inv.responded_at),
        "is_expired": inv.status == "pending" and inv.expires_at is not None and inv.expires_at.replace(tzinfo=None) < utcnow().replace(tzinfo=None),
    }
    if include_token:
        data["token"] = include_token
    return data


def _is_project_member(db: Session, user: User, project: Project) -> bool:
    return any(m.is_active and m.user_id == user.id for m in project.members)


def _can_manage_project(db: Session, user: User, project: Project) -> bool:
    if is_chancellor(user) or has_perm(user, "projects:manage_assignments") or has_perm(user, "projects:customize_stage"):
        return True
    return any(m.is_active and m.user_id == user.id and m.role in {"owner", "leader"} for m in project.members)


def _idea_access(db: Session, user: User, idea: Idea) -> None:
    if idea.submitted_by == user.id:
        return
    if has_perm(user, "projects:view_all") or has_perm(user, "projects:review"):
        return
    if has_perm(user, "projects:view_faculty"):
        staff = getattr(user, "staff_profile", None)
        submitter = idea.submitter
        profile = getattr(submitter, "student_profile", None) if submitter else None
        if staff is not None and profile is not None and staff.faculty_id == profile.faculty_id:
            return
    raise not_found("Idea")


def _add_knowledge(db: Session, project: Project, source_type: str, source_id, title: str, text: str):
    from app.services.embeddings import index_project_knowledge

    index_project_knowledge(db, project.id, source_type, source_id, title, text)


# =========================================================================== ideas
class IdeaIn(BaseModel):
    title: str = Field(min_length=4, max_length=300)
    category_id: uuid.UUID
    problem_statement: str | None = Field(default=None, max_length=8000)
    proposed_solution: str | None = Field(default=None, max_length=8000)
    target_audience: str | None = Field(default=None, max_length=4000)
    expected_impact: str | None = Field(default=None, max_length=4000)
    existing_alternatives: str | None = Field(default=None, max_length=4000)
    differentiation: str | None = Field(default=None, max_length=4000)
    required_resources: str | None = Field(default=None, max_length=4000)
    technical_requirements: str | None = Field(default=None, max_length=4000)
    expected_timeline: str | None = Field(default=None, max_length=200)
    is_team: bool = False
    supporting_document_ids: list[str] = Field(default_factory=list)
    visibility: str = Visibility.PRIVATE
    confidentiality_level: str = ConfidentialityLevel.STANDARD
    ip_declaration: bool = True


class IdeaPatch(BaseModel):
    title: str | None = Field(default=None, min_length=4, max_length=300)
    category_id: uuid.UUID | None = None
    problem_statement: str | None = None
    proposed_solution: str | None = None
    target_audience: str | None = None
    expected_impact: str | None = None
    existing_alternatives: str | None = None
    differentiation: str | None = None
    required_resources: str | None = None
    technical_requirements: str | None = None
    expected_timeline: str | None = None
    is_team: bool | None = None
    supporting_document_ids: list[str] | None = None
    visibility: str | None = None
    confidentiality_level: str | None = None
    ip_declaration: bool | None = None


class IdeaReviewIn(BaseModel):
    decision: str = Field(pattern="^(approved|changes_requested)$")
    notes: str | None = None


def _validate_idea_visibility(visibility: str | None, confidentiality: str | None):
    if visibility is not None and visibility not in VISIBILITY:
        raise unprocessable("Invalid visibility value.", "invalid_visibility")
    if confidentiality is not None and confidentiality not in CONFIDENTIALITY:
        raise unprocessable("Invalid confidentiality level.", "invalid_confidentiality")


@router.post("/ideas", status_code=201)
def create_idea(payload: IdeaIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if getattr(user, "student_profile", None) is None:
        raise AppError(403, "student_profile_required", "Only students can register innovation ideas.")
    _validate_idea_visibility(payload.visibility, payload.confidentiality_level)
    category = get_or_404(db, ProjectCategory, payload.category_id, "Category")
    if not category.is_active:
        raise unprocessable("Select an active project category.", "inactive_category")
    docs = _validate_supporting_docs(db, user, payload.supporting_document_ids)
    idea = Idea(
        title=payload.title.strip(), category_id=category.id, problem_statement=payload.problem_statement,
        proposed_solution=payload.proposed_solution, target_audience=payload.target_audience,
        expected_impact=payload.expected_impact, existing_alternatives=payload.existing_alternatives,
        differentiation=payload.differentiation, required_resources=payload.required_resources,
        technical_requirements=payload.technical_requirements, expected_timeline=payload.expected_timeline,
        is_team=payload.is_team, supporting_document_ids=docs, visibility=payload.visibility,
        confidentiality_level=payload.confidentiality_level, ip_declaration=payload.ip_declaration,
        status=IdeaStatus.DRAFT, submitted_by=user.id,
    )
    db.add(idea)
    db.flush()
    record_audit(db, user, "idea.created_draft", "idea", idea.id, {"title": idea.title})
    db.commit()
    db.refresh(idea)
    return idea_out(idea)


def _validate_supporting_docs(db: Session, user: User, doc_ids: list[str]) -> list[str]:
    clean: list[str] = []
    for raw in doc_ids or []:
        try:
            did = uuid.UUID(str(raw))
        except ValueError:
            raise unprocessable("Invalid supporting document id.", "invalid_document")
        doc = db.get(Document, did)
        if doc is None or doc.deleted_at is not None or (doc.owner_id != user.id and doc.uploaded_by != user.id):
            raise unprocessable("One of the supporting documents could not be found.", "invalid_document")
        clean.append(str(did))
    return clean


@router.get("/ideas/mine")
def my_ideas(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.query(Idea).filter(Idea.submitted_by == user.id).order_by(Idea.created_at.desc()).all()
    projects = {p.idea_id: p for p in db.query(Project).filter(Project.idea_id.in_([i.id for i in rows])).all()} if rows else {}
    out = []
    for idea in rows:
        data = idea_out(idea)
        proj = projects.get(idea.id)
        data["project"] = {"id": str(proj.id), "project_code": proj.project_code, "title": proj.title} if proj else None
        out.append(data)
    return out


@router.get("/ideas")
def list_ideas(
    status_filter: str | None = Query(None, alias="status"),
    page_data: tuple[int, int] = Depends(page_params),
    db: Session = Depends(get_db),
    user: User = Depends(require_perms("projects:review")),
):
    page, page_size = page_data
    q = db.query(Idea)
    if status_filter:
        q = q.filter(Idea.status == status_filter)
    if not has_perm(user, "projects:view_all"):
        if has_perm(user, "projects:view_faculty"):
            from app.models.university import StudentProfile

            staff = getattr(user, "staff_profile", None)
            sub = db.query(Idea.submitted_by).join(StudentProfile, StudentProfile.user_id == Idea.submitted_by).filter(
                StudentProfile.faculty_id == (staff.faculty_id if staff else None)
            )
            q = q.filter(Idea.submitted_by.in_(sub))
        else:
            q = q.filter(Idea.submitted_by == user.id)
    return paginate(q.order_by(Idea.created_at.desc()), page, page_size, idea_out)


@router.get("/ideas/{idea_id}")
def get_idea(idea_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    idea = get_or_404(db, Idea, idea_id, "Idea")
    _idea_access(db, user, idea)
    data = idea_out(idea)
    project = db.query(Project).filter(Project.idea_id == idea.id).first()
    data["project"] = project_brief(project) if project else None
    return data


@router.patch("/ideas/{idea_id}")
def update_idea(idea_id: str, payload: IdeaPatch, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    idea = get_or_404(db, Idea, idea_id, "Idea")
    if idea.submitted_by != user.id:
        raise not_found("Idea")
    if idea.status not in {IdeaStatus.DRAFT, IdeaStatus.CHANGES_REQUESTED}:
        raise conflict("Only draft ideas or ideas with requested changes can be edited.", "idea_locked")
    data = payload.model_dump(exclude_unset=True)
    _validate_idea_visibility(data.get("visibility"), data.get("confidentiality_level"))
    if "category_id" in data and data["category_id"] is not None:
        category = get_or_404(db, ProjectCategory, data["category_id"], "Category")
        if not category.is_active:
            raise unprocessable("Select an active project category.", "inactive_category")
    if "supporting_document_ids" in data:
        data["supporting_document_ids"] = _validate_supporting_docs(db, user, data["supporting_document_ids"] or [])
    for field, value in data.items():
        setattr(idea, field, value)
    db.commit()
    db.refresh(idea)
    return idea_out(idea)


@router.post("/ideas/{idea_id}/submit")
def submit_idea(
    idea_id: str,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    idea = get_or_404(db, Idea, idea_id, "Idea")
    if idea.submitted_by != user.id:
        raise not_found("Idea")
    if idea.status == IdeaStatus.SUBMITTED:
        existing = db.query(Project).filter(Project.idea_id == idea.id).first()
        if existing is not None:
            raise conflict("This idea has already been submitted and a project workspace exists.", "idea_already_submitted")
    if idea.status not in {IdeaStatus.DRAFT, IdeaStatus.CHANGES_REQUESTED}:
        raise conflict(f"An idea with status '{idea.status}' cannot be submitted.", "idea_not_submittable")
    missing = [label for field_name, label in [
        ("problem_statement", "problem statement"), ("proposed_solution", "proposed solution"),
        ("target_audience", "target audience"), ("expected_impact", "expected impact"),
        ("differentiation", "differentiation"),
    ] if len((getattr(idea, field_name) or "").strip()) < 20]
    if missing:
        raise AppError(422, "idea_incomplete", "Complete the core idea fields before submitting: " + ", ".join(missing) + ".", fields={"missing": missing})
    if not idea.ip_declaration:
        raise unprocessable("Confirm the originality/IP declaration before submitting.", "ip_declaration_required")
    project = create_project_from_idea(db, idea, user, background_tasks)
    job = enqueue(db, "ai_idea_assessment", {"project_id": str(project.id)}, background_tasks)
    record_audit(db, user, "idea.submitted", "project", project.id, {"idea_id": str(idea.id), "project_code": project.project_code, "job_id": str(job.id)}, request)
    notify_svc.notify_many(
        db, supervisor_user_ids(db, project.id), "idea_submitted", "New project submitted for supervision",
        f"{user.full_name} submitted '{project.title}' ({project.project_code}) and it is now at Stage 1.",
        link=f"/app/projects/{project.id}", data={"project_id": str(project.id)}, email=True, background_tasks=background_tasks,
    )
    db.commit()
    db.refresh(project)
    db.refresh(idea)
    return {"idea": idea_out(idea), "project": project_brief(project), "ai_analysis_queued": True, "job_id": str(job.id)}


@router.post("/ideas/{idea_id}/review")
def review_idea(idea_id: str, payload: IdeaReviewIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), actor: User = Depends(require_perms("projects:review"))):
    idea = get_or_404(db, Idea, idea_id, "Idea")
    idea.status = payload.decision
    idea.review_notes = payload.notes
    idea.reviewed_by = actor.id
    idea.reviewed_at = utcnow()
    record_audit(db, actor, "idea.reviewed", "idea", idea.id, {"decision": payload.decision}, request)
    notify_svc.notify(
        db, idea.submitted_by, "idea_reviewed", f"Idea {payload.decision.replace('_', ' ')}",
        f"Your idea '{idea.title}' was reviewed by {actor.full_name}." + (f" Notes: {payload.notes}" if payload.notes else ""),
        link="/app/ideas", email=True, background_tasks=background_tasks,
    )
    db.commit()
    db.refresh(idea)
    return idea_out(idea)


# =========================================================================== projects
@router.get("/projects")
def list_projects(
    status_filter: str | None = Query(None, alias="status"),
    department_id: str | None = None,
    stage: int | None = Query(None, ge=1, le=10),
    incubation_status: str | None = None,
    category_id: str | None = None,
    q: str | None = None,
    page_data: tuple[int, int] = Depends(page_params),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    page, page_size = page_data
    ids = accessible_project_ids(db, user)
    if ids is not None and not ids:
        return {"items": [], "total": 0, "page": page, "page_size": page_size, "pages": 0}
    query = db.query(Project)
    if ids is not None:
        query = query.filter(Project.id.in_(list(ids)))
    if status_filter:
        query = query.filter(Project.status == status_filter)
    if department_id:
        query = query.filter(Project.department_id == parse_uuid(department_id, "Department"))
    if stage:
        query = query.filter(Project.current_stage == stage)
    if incubation_status:
        query = query.filter(Project.incubation_status == incubation_status)
    if category_id:
        query = query.filter(Project.category_id == parse_uuid(category_id, "Category"))
    if q:
        like = f"%{q.strip()}%"
        query = query.filter(or_(Project.title.ilike(like), Project.project_code.ilike(like)))
    return paginate(query.order_by(Project.updated_at.desc()), page, page_size, project_brief)


@router.get("/projects/{project_id}")
def get_project_detail(project_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    data = project_brief(project)
    stage = next((s for s in project.stages if s.stage_number == project.current_stage), None)
    supervisors = db.query(SupervisorAssignment).filter(SupervisorAssignment.project_id == project.id, SupervisorAssignment.is_active.is_(True)).all()
    mentors = db.query(MentorAssignment).filter(MentorAssignment.project_id == project.id, MentorAssignment.is_active.is_(True)).all()
    data.update({
        "summary": project.summary,
        "stages_summary": {
            "total": len(project.stages),
            "approved": sum(1 for s in project.stages if s.status == "approved"),
        },
        "current_stage_detail": {
            "id": str(stage.id), "stage_number": stage.stage_number, "name": stage.name, "description": stage.description,
            "status": stage.status, "due_date": iso(stage.due_date), "started_at": iso(stage.started_at),
            "submitted_at": iso(stage.submitted_at), "revision_notes": stage.revision_notes,
            "learning_objectives": stage.learning_objectives or [], "completion_criteria": stage.completion_criteria or [],
        } if stage else None,
        "members": [member_brief(m) for m in project.members if m.is_active],
        "supervisors": [supervisor_out(s) for s in supervisors],
        "mentors": [mentor_out(m) for m in mentors],
        "ownership": ownership_out(project.ownership) if project.ownership else None,
        "idea": {
            "id": str(project.idea.id), "title": project.idea.title, "problem_statement": project.idea.problem_statement,
            "proposed_solution": project.idea.proposed_solution, "target_audience": project.idea.target_audience,
            "is_team": project.idea.is_team, "visibility": project.idea.visibility,
            "confidentiality_level": project.idea.confidentiality_level, "status": project.idea.status,
        } if project.idea else None,
        "viewer": {
            "is_member": _is_project_member(db, user, project),
            "is_supervisor": is_supervisor(db, user, project.id),
            "is_mentor": is_mentor(db, user, project.id),
            "can_review": can_review_project(db, user, project),
            "can_approve_milestones": has_perm(user, "projects:approve_milestone") and _is_project_member(db, user, project) is False and (is_supervisor(db, user, project.id) or is_chancellor(user) or has_perm(user, "projects:view_all")),
            "can_manage": _can_manage_project(db, user, project),
            "can_grade": any(has_perm(user, p) for p in ("assessments:grade_supervisor", "assessments:grade_panel")),
        },
    })
    return data


class ProjectPatch(BaseModel):
    title: str | None = Field(default=None, min_length=4, max_length=300)
    summary: str | None = None
    category_id: uuid.UUID | None = None
    visibility: str | None = None
    target_end_date: str | None = None


@router.patch("/projects/{project_id}")
def update_project(project_id: str, payload: ProjectPatch, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    if not _can_manage_project(db, user, project):
        raise forbidden("Only the project owner or authorized staff can update the project.")
    data = payload.model_dump(exclude_unset=True)
    if "visibility" in data and data["visibility"] not in VISIBILITY:
        raise unprocessable("Invalid visibility value.", "invalid_visibility")
    if "category_id" in data and data["category_id"] is not None:
        category = get_or_404(db, ProjectCategory, data["category_id"], "Category")
        project.category_id = category.id
    if "target_end_date" in data and data["target_end_date"]:
        from datetime import date

        try:
            project.target_end_date = date.fromisoformat(data.pop("target_end_date"))
        except ValueError:
            raise unprocessable("target_end_date must be an ISO date (YYYY-MM-DD).", "invalid_date")
    else:
        data.pop("target_end_date", None)
    for field in ("title", "summary", "visibility"):
        if field in data and data[field] is not None:
            setattr(project, field, data[field])
    record_audit(db, user, "project.updated", "project", project.id, {"fields": sorted(data.keys())}, request)
    db.commit()
    db.refresh(project)
    return project_brief(project)


class ArchiveRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=1000)


@router.post("/projects/{project_id}/archive")
def archive_project(project_id: str, payload: ArchiveRequest, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), actor: User = Depends(require_perms("projects:archive"))):
    project = get_project(db, actor, project_id)
    if project.status == "archived":
        raise conflict("Project is already archived.", "already_archived")
    project.status = "archived"
    project.archived_at = utcnow()
    record_audit(db, actor, "project.archived", "project", project.id, {"reason": payload.reason}, request)
    notify_svc.notify_many(
        db, member_user_ids(db, project.id), "project_archived", "Project archived",
        f"'{project.title}' ({project.project_code}) was archived. Reason: {payload.reason}",
        link=f"/app/projects/{project.id}", data={"project_id": str(project.id)}, email=True, background_tasks=background_tasks,
    )
    db.commit()
    return project_brief(project)


# =========================================================================== supervisors & mentors
class SupervisorIn(BaseModel):
    supervisor_id: uuid.UUID
    role: str = "academic"
    notes: str | None = None


@router.get("/projects/{project_id}/supervisors")
def list_project_supervisors(project_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    rows = db.query(SupervisorAssignment).filter(SupervisorAssignment.project_id == project.id).order_by(SupervisorAssignment.assigned_at.desc()).all()
    return [supervisor_out(a) for a in rows]


@router.post("/projects/{project_id}/supervisors", status_code=201)
def add_project_supervisor(project_id: str, payload: SupervisorIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), actor: User = Depends(require_perms("projects:manage_assignments"))):
    project = get_project(db, actor, project_id)
    if payload.role not in {"academic", "industry", "co_supervisor"}:
        raise unprocessable("Supervisor role must be academic, industry or co_supervisor.", "invalid_role")
    assignment = assign_supervisor(db, project, payload.supervisor_id, role=payload.role, assigned_by=actor.id)
    if payload.notes:
        assignment.notes = payload.notes
    record_audit(db, actor, "project.supervisor_assigned", "project", project.id, {"supervisor_id": str(payload.supervisor_id), "role": payload.role}, request)
    notify_svc.notify(db, payload.supervisor_id, "supervisor_assigned", "You were assigned to a project",
                      f"You are now a supervisor on '{project.title}' ({project.project_code}).",
                      link=f"/app/projects/{project.id}", data={"project_id": str(project.id)}, email=True, background_tasks=background_tasks)
    db.commit()
    db.refresh(assignment)
    return supervisor_out(assignment)


@router.delete("/projects/{project_id}/supervisors/{assignment_id}")
def remove_project_supervisor(project_id: str, assignment_id: str, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("projects:manage_assignments"))):
    project = get_project(db, actor, project_id)
    assignment = get_or_404(db, SupervisorAssignment, assignment_id, "Supervisor assignment")
    if assignment.project_id != project.id:
        raise not_found("Supervisor assignment")
    assignment.is_active = False
    record_audit(db, actor, "project.supervisor_removed", "project", project.id, {"supervisor_id": str(assignment.supervisor_id)}, request)
    db.commit()
    return {"message": "Supervisor removed from project.", "id": str(assignment.id)}


class MentorIn(BaseModel):
    mentor_id: uuid.UUID
    scope_notes: str | None = None


@router.get("/projects/{project_id}/mentors")
def list_project_mentors(project_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    rows = db.query(MentorAssignment).filter(MentorAssignment.project_id == project.id).order_by(MentorAssignment.assigned_at.desc()).all()
    return [mentor_out(a) for a in rows]


@router.post("/projects/{project_id}/mentors", status_code=201)
def add_project_mentor(project_id: str, payload: MentorIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), actor: User = Depends(require_perms("projects:manage_assignments"))):
    project = get_project(db, actor, project_id)
    mentor = db.get(User, payload.mentor_id)
    if mentor is None or not mentor.is_active:
        raise not_found("Mentor")
    if not (set(role_names(mentor)) & {"external_mentor", "departmental_supervisor", "idea_chancellor", "faculty_admin", "super_admin"}):
        raise unprocessable("The selected user does not hold a mentor or staff role.", "invalid_mentor")
    existing = db.query(MentorAssignment).filter(MentorAssignment.project_id == project.id, MentorAssignment.mentor_id == mentor.id).first()
    if existing is not None:
        existing.is_active = True
        existing.scope_notes = payload.scope_notes
        assignment = existing
    else:
        assignment = MentorAssignment(project_id=project.id, mentor_id=mentor.id, assigned_by=actor.id, scope_notes=payload.scope_notes, is_active=True, assigned_at=utcnow())
        db.add(assignment)
        db.flush()
    record_audit(db, actor, "project.mentor_assigned", "project", project.id, {"mentor_id": str(mentor.id)}, request)
    notify_svc.notify(db, mentor.id, "mentor_assigned", "You were invited to mentor a project",
                      f"You are now a mentor on '{project.title}' ({project.project_code}).",
                      link=f"/app/projects/{project.id}", data={"project_id": str(project.id)}, email=True, background_tasks=background_tasks)
    db.commit()
    db.refresh(assignment)
    return mentor_out(assignment)


@router.delete("/projects/{project_id}/mentors/{assignment_id}")
def remove_project_mentor(project_id: str, assignment_id: str, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("projects:manage_assignments"))):
    project = get_project(db, actor, project_id)
    assignment = get_or_404(db, MentorAssignment, assignment_id, "Mentor assignment")
    if assignment.project_id != project.id:
        raise not_found("Mentor assignment")
    assignment.is_active = False
    record_audit(db, actor, "project.mentor_removed", "project", project.id, {"mentor_id": str(assignment.mentor_id)}, request)
    db.commit()
    return {"message": "Mentor removed from project.", "id": str(assignment.id)}


# =========================================================================== members & invitations
@router.get("/projects/{project_id}/members")
def list_project_members(project_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    return [member_brief(m) for m in project.members if m.is_active]


class InvitationIn(BaseModel):
    email: EmailStr
    role: str = "member"


@router.post("/projects/{project_id}/members/invitations", status_code=201)
def invite_member(project_id: str, payload: InvitationIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    if not _can_manage_project(db, user, project):
        raise forbidden("Only the project owner, leader or authorized staff can invite members.")
    if payload.role not in {"member", "leader"}:
        raise unprocessable("Invitation role must be 'member' or 'leader'.", "invalid_role")
    if project.idea is not None and not project.idea.is_team and project.owner_id == user.id and False:
        pass
    email = str(payload.email).lower().strip()
    if email == user.email.lower():
        raise unprocessable("You cannot invite yourself.", "self_invite")
    existing_member = next((m for m in project.members if m.is_active and m.user and m.user.email.lower() == email), None)
    if existing_member is not None:
        raise conflict("This person is already an active member of the project.", "already_member")
    pending = db.query(TeamInvitation).filter(TeamInvitation.project_id == project.id, TeamInvitation.invited_email == email, TeamInvitation.status == "pending").first()
    if pending is not None and pending.expires_at.replace(tzinfo=None) > utcnow().replace(tzinfo=None):
        raise conflict("An invitation is already pending for this email address.", "invitation_pending")
    if pending is not None:
        pending.status = "expired"
    raw_token = new_token(32)
    invitee = db.query(User).filter(User.email == email, User.is_active.is_(True)).first()
    invitation = TeamInvitation(
        project_id=project.id, invited_email=email, invited_user_id=invitee.id if invitee else None, role=payload.role,
        token_hash=sha256_hex(raw_token), status="pending", invited_by=user.id, expires_at=utcnow() + timedelta(days=7),
    )
    db.add(invitation)
    db.flush()
    link = f"/app/invitations/{raw_token}"
    record_audit(db, user, "project.member_invited", "project", project.id, {"email": email, "role": payload.role}, request)
    if invitee is not None:
        notify_svc.notify(db, invitee, "team_invitation", "You were invited to join a project team",
                          f"{user.full_name} invited you to join '{project.title}' ({project.project_code}) as {payload.role}.",
                          link=link, data={"project_id": str(project.id), "invitation_id": str(invitation.id)}, email=True, background_tasks=background_tasks)
    db.commit()
    db.refresh(invitation)
    from app.core.config import get_settings

    out = invitation_out(invitation, include_token=raw_token)
    out["invite_link"] = f"{get_settings().web_url}{link}?token={raw_token}"
    return out


def _invitation_by_token(db: Session, token: str) -> TeamInvitation:
    inv = db.query(TeamInvitation).filter(TeamInvitation.token_hash == sha256_hex(token)).first()
    if inv is None:
        raise not_found("Invitation")
    return inv


@router.get("/invitations/mine")
def my_invitations(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.query(TeamInvitation).filter(
        TeamInvitation.status == "pending",
        or_(TeamInvitation.invited_email == user.email.lower(), TeamInvitation.invited_user_id == user.id),
    ).order_by(TeamInvitation.created_at.desc()).all()
    return [invitation_out(i) for i in rows]


@router.post("/invitations/{token}/accept")
def accept_invitation(token: str, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    inv = _invitation_by_token(db, token)
    if inv.status != "pending":
        raise conflict(f"This invitation is no longer pending (status: {inv.status}).", "invitation_not_pending")
    if inv.invited_email != user.email.lower() and inv.invited_user_id != user.id:
        raise forbidden("This invitation was issued to a different email address.")
    if inv.expires_at.replace(tzinfo=None) < utcnow().replace(tzinfo=None):
        inv.status = "expired"
        db.commit()
        raise conflict("This invitation has expired. Ask the project owner to send a new one.", "invitation_expired")
    project = db.get(Project, inv.project_id)
    if project is None:
        raise not_found("Project")
    existing = db.query(ProjectMember).filter(ProjectMember.project_id == project.id, ProjectMember.user_id == user.id).first()
    if existing is not None:
        existing.is_active = True
        existing.role = inv.role
        existing.joined_at = utcnow()
    else:
        db.add(ProjectMember(project_id=project.id, user_id=user.id, role=inv.role, is_active=True, joined_at=utcnow()))
    inv.status = "accepted"
    inv.invited_user_id = user.id
    inv.responded_at = utcnow()
    db.flush()
    record_audit(db, user, "project.invitation_accepted", "project", project.id, {"role": inv.role}, request)
    others = [uid for uid in member_user_ids(db, project.id) if uid != user.id] + supervisor_user_ids(db, project.id)
    notify_svc.notify_many(
        db, others, "member_joined", "New team member joined",
        f"{user.full_name} accepted the invitation and joined '{project.title}' as {inv.role}.",
        link=f"/app/projects/{project.id}?tab=team", data={"project_id": str(project.id)},
        background_tasks=background_tasks,
    )
    db.commit()
    return {"message": "Invitation accepted. You are now a member of the project.", "project": project_brief(project), "role": inv.role}


@router.post("/invitations/{token}/decline")
def decline_invitation(token: str, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    inv = _invitation_by_token(db, token)
    if inv.status != "pending":
        raise conflict(f"This invitation is no longer pending (status: {inv.status}).", "invitation_not_pending")
    if inv.invited_email != user.email.lower() and inv.invited_user_id != user.id:
        raise forbidden("This invitation was issued to a different email address.")
    inv.status = "declined"
    inv.responded_at = utcnow()
    record_audit(db, user, "project.invitation_declined", "project", inv.project_id, {}, request)
    db.commit()
    return {"message": "Invitation declined."}


@router.delete("/projects/{project_id}/members/{user_id}")
def remove_member(project_id: str, user_id: str, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), actor: User = Depends(get_current_user)):
    project = get_project(db, actor, project_id)
    target_uid = parse_uuid(user_id, "Member")
    if target_uid == project.owner_id:
        raise unprocessable("The project owner cannot be removed from the project.", "owner_cannot_be_removed")
    if target_uid != actor.id and not _can_manage_project(db, actor, project):
        raise forbidden("Only the project owner, leader or authorized staff can remove members.")
    member = db.query(ProjectMember).filter(ProjectMember.project_id == project.id, ProjectMember.user_id == target_uid, ProjectMember.is_active.is_(True)).first()
    if member is None:
        raise not_found("Project member")
    member.is_active = False
    record_audit(db, actor, "project.member_removed", "project", project.id, {"user_id": str(target_uid)}, request)
    if target_uid != actor.id:
        notify_svc.notify(db, target_uid, "member_removed", "You were removed from a project",
                          f"You were removed from '{project.title}' ({project.project_code}).", data={"project_id": str(project.id)}, background_tasks=background_tasks)
    db.commit()
    return {"message": "Member removed from project."}


# =========================================================================== ownership
class OwnershipIn(BaseModel):
    owner_type: str
    student_share: float = Field(ge=0, le=100)
    university_share: float = Field(ge=0, le=100)
    ip_notes: str | None = None
    agreement_document_id: uuid.UUID | None = None


@router.get("/projects/{project_id}/ownership")
def get_ownership(project_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    if project.ownership is None:
        raise not_found("Ownership record")
    return ownership_out(project.ownership)


@router.put("/projects/{project_id}/ownership")
def set_ownership(project_id: str, payload: OwnershipIn, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    if not _can_manage_project(db, user, project):
        raise forbidden("Only the project owner or authorized staff can update ownership.")
    if payload.owner_type not in {"student", "university", "joint"}:
        raise unprocessable("owner_type must be student, university or joint.", "invalid_owner_type")
    if abs((payload.student_share + payload.university_share) - 100.0) > 0.01:
        raise unprocessable("Student and university shares must add up to 100%.", "invalid_shares")
    if payload.agreement_document_id is not None:
        doc = db.get(Document, payload.agreement_document_id)
        if doc is None or doc.deleted_at is not None or doc.project_id != project.id:
            raise unprocessable("agreement_document_id must reference a document uploaded to this project.", "invalid_document")
    ownership = project.ownership or ProjectOwnership(project_id=project.id)
    ownership.owner_type = payload.owner_type
    ownership.student_share = payload.student_share
    ownership.university_share = payload.university_share
    ownership.ip_notes = payload.ip_notes
    ownership.agreement_document_id = payload.agreement_document_id
    ownership.recorded_by = user.id
    if ownership.id is None:
        db.add(ownership)
    db.flush()
    record_audit(db, user, "project.ownership_updated", "project", project.id, {"owner_type": payload.owner_type, "student_share": payload.student_share, "university_share": payload.university_share}, request)
    db.commit()
    db.refresh(ownership)
    return ownership_out(ownership)


# =========================================================================== timeline
@router.get("/projects/{project_id}/timeline")
def project_timeline(project_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services.project_service import build_timeline

    project = get_project(db, user, project_id)
    return {"project_id": str(project.id), "events": build_timeline(db, project)}


# =========================================================================== feedback
class FeedbackIn(BaseModel):
    comment: str = Field(min_length=3, max_length=5000)
    feedback_type: str = "comment"
    stage_number: int | None = Field(default=None, ge=1, le=10)
    submission_id: uuid.UUID | None = None
    visibility: str | None = None


@router.get("/projects/{project_id}/feedback")
def list_feedback(project_id: str, stage_number: int | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    q = db.query(Feedback).filter(Feedback.project_id == project.id)
    if stage_number:
        q = q.filter(Feedback.stage_number == stage_number)
    staff_viewer = is_supervisor(db, user, project.id) or is_mentor(db, user, project.id) or has_perm(user, "projects:review") or is_chancellor(user)
    if not staff_viewer:
        q = q.filter(Feedback.visibility != "internal")
    return [feedback_out(f) for f in q.order_by(Feedback.created_at.desc()).all()]


@router.post("/projects/{project_id}/feedback", status_code=201)
def add_feedback(project_id: str, payload: FeedbackIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    member = _is_project_member(db, user, project)
    staff = has_perm(user, "projects:review") or is_supervisor(db, user, project.id) or is_mentor(db, user, project.id) or is_chancellor(user)
    if not member and not staff:
        raise forbidden("Only project members, supervisors and mentors can provide feedback.")
    valid_types = {FeedbackType.COMMENT, FeedbackType.CORRECTION, FeedbackType.APPROVAL, FeedbackType.REVISION_REQUEST, FeedbackType.RECOMMENDATION}
    if payload.feedback_type not in valid_types:
        raise unprocessable("Invalid feedback type.", "invalid_feedback_type")
    if member and not staff:
        if payload.feedback_type not in {FeedbackType.COMMENT, FeedbackType.RECOMMENDATION}:
            raise forbidden("Only supervisors, mentors and reviewers can issue corrections, approvals or revision requests.")
        visibility = "team"
    else:
        visibility = payload.visibility if payload.visibility in {"student", "team", "internal"} else "team"
    if payload.submission_id is not None:
        from app.models.development import Submission

        sub = db.get(Submission, payload.submission_id)
        if sub is None or sub.project_id != project.id:
            raise unprocessable("submission_id must belong to this project.", "invalid_submission")
    feedback = Feedback(
        project_id=project.id, stage_number=payload.stage_number or project.current_stage, submission_id=payload.submission_id,
        author_id=user.id, author_role=primary_role(user), feedback_type=payload.feedback_type, comment=payload.comment.strip(), visibility=visibility,
    )
    db.add(feedback)
    db.flush()
    if staff and not member:
        targets = member_user_ids(db, project.id)
    else:
        targets = supervisor_user_ids(db, project.id) + mentor_user_ids(db, project.id)
    notify_svc.notify_many(
        db, targets, "feedback_received", f"New {payload.feedback_type.replace('_', ' ')} feedback",
        f"{user.full_name} added feedback on '{project.title}': {payload.comment[:240]}",
        link=f"/app/projects/{project.id}?tab=feedback", data={"project_id": str(project.id)}, background_tasks=background_tasks,
    )
    record_audit(db, user, "project.feedback_added", "project", project.id, {"feedback_type": payload.feedback_type, "visibility": visibility}, request)
    db.commit()
    db.refresh(feedback)
    return feedback_out(feedback)


# =========================================================================== research sources
class SourceIn(BaseModel):
    title: str = Field(min_length=3, max_length=400)
    authors: str | None = Field(default=None, max_length=400)
    year: int | None = Field(default=None, ge=1900, le=2100)
    source_type: str = "other"
    url: str | None = None
    doi: str | None = Field(default=None, max_length=120)
    citation: str | None = None
    notes: str | None = None


class SourcePatch(BaseModel):
    title: str | None = None
    authors: str | None = None
    year: int | None = Field(default=None, ge=1900, le=2100)
    source_type: str | None = None
    url: str | None = None
    doi: str | None = None
    citation: str | None = None
    notes: str | None = None
    verification_status: str | None = None


SOURCE_TYPES = {"journal_article", "conference_paper", "book", "book_chapter", "thesis", "report", "website", "dataset", "patent", "standard", "other"}
VERIFICATION_STATUSES = {"student_provided", "verified_by_supervisor", "needs_verification", "unverifiable"}


@router.get("/projects/{project_id}/sources")
def list_sources(project_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    rows = db.query(ResearchSource).filter(ResearchSource.project_id == project.id).order_by(ResearchSource.created_at.desc()).all()
    return [source_out(s) for s in rows]


@router.post("/projects/{project_id}/sources", status_code=201)
def add_source(project_id: str, payload: SourceIn, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    if not (_is_project_member(db, user, project) or has_perm(user, "projects:review") or is_supervisor(db, user, project.id) or is_mentor(db, user, project.id)):
        raise forbidden("Only project members, supervisors and mentors can add sources.")
    if payload.source_type not in SOURCE_TYPES:
        raise unprocessable("Invalid source type.", "invalid_source_type")
    source = ResearchSource(
        project_id=project.id, title=payload.title.strip(), authors=payload.authors, year=payload.year, source_type=payload.source_type,
        url=clean_url(payload.url), doi=payload.doi, citation=payload.citation, notes=payload.notes,
        verification_status="student_provided", added_by=user.id,
    )
    db.add(source)
    db.flush()
    _add_knowledge(db, project, "research_source", source.id, source.title,
                   f"{source.title}. {source.authors or ''} ({source.year or 'n.d.'}). {source.citation or ''} {source.notes or ''}")
    db.commit()
    db.refresh(source)
    return source_out(source)


def _source_access(db: Session, user: User, source_id: str) -> tuple[ResearchSource, Project]:
    source = get_or_404(db, ResearchSource, source_id, "Research source")
    project = get_project(db, user, source.project_id)
    return source, project


@router.patch("/sources/{source_id}")
def update_source(source_id: str, payload: SourcePatch, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    source, project = _source_access(db, user, source_id)
    member = _is_project_member(db, user, project)
    staff = has_perm(user, "projects:review") or is_supervisor(db, user, project.id) or is_mentor(db, user, project.id)
    if not (member or staff):
        raise forbidden("You cannot edit this research source.")
    if source.added_by != user.id and not staff:
        raise forbidden("Only the person who added this source, a supervisor or a mentor can edit it.")
    data = payload.model_dump(exclude_unset=True)
    if "source_type" in data and data["source_type"] not in SOURCE_TYPES:
        raise unprocessable("Invalid source type.", "invalid_source_type")
    if "verification_status" in data:
        if data["verification_status"] not in VERIFICATION_STATUSES:
            raise unprocessable("Invalid verification status.", "invalid_verification_status")
        if not staff:
            raise forbidden("Only supervisors, mentors and reviewers can change a source's verification status.")
    if "url" in data:
        data["url"] = clean_url(data["url"])
    for field, value in data.items():
        if value is not None:
            setattr(source, field, value)
    _add_knowledge(db, project, "research_source", source.id, source.title,
                   f"{source.title}. {source.authors or ''} ({source.year or 'n.d.'}). {source.citation or ''} {source.notes or ''}")
    db.commit()
    db.refresh(source)
    return source_out(source)


@router.delete("/sources/{source_id}")
def delete_source(source_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    source, project = _source_access(db, user, source_id)
    if source.added_by != user.id and not _can_manage_project(db, user, project) and not has_perm(user, "projects:review"):
        raise forbidden("Only the person who added this source, the project owner or a reviewer can delete it.")
    db.query(type(source)).filter(type(source).id == source.id).delete(synchronize_session=False)
    db.commit()
    return {"message": "Research source removed."}
