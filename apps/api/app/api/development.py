from __future__ import annotations

import hashlib
import uuid
from datetime import datetime

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Query, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.serializers import (
    assignment_out,
    document_out,
    milestone_out,
    project_brief,
    stage_out,
    submission_brief,
    submission_out,
    task_out,
)
from app.api.utils import clean_url, get_or_404, parse_uuid
from app.core.audit import record_audit
from app.core.config import get_settings
from app.core.deps import get_current_user, get_db, require_perms
from app.core.errors import AppError, conflict, forbidden, not_found, unprocessable
from app.core.jobs import enqueue
from app.core.permissions import has_perm, primary_role
from app.core.settings_service import get_bool
from app.core.storage import get_storage, read_upload_limited, sanitize_filename, validate_upload
from app.core.utils import ensure_utc, utcnow
from app.models.auth import User
from app.models.development import (
    Assignment,
    Document,
    Feedback,
    Milestone,
    ProjectStage,
    Submission,
    Task,
)
from app.models.projects import Project
from app.services import notifications as notify_svc
from app.services.access import (
    can_review_project,
    can_view_document,
    get_project,
    is_mentor,
    is_supervisor,
    member_user_ids,
    supervisor_user_ids,
)
from app.services.project_service import (
    approve_milestone,
    approve_stage,
    latest_submissions_map,
    reject_milestone,
    request_stage_revision,
    stage_requirement_status,
    submit_milestone,
    submit_stage,
    unlock_stage_for_edits,
)

router = APIRouter(tags=["Development engine"])


# =========================================================================== helpers
def _require_member(db: Session, user: User, project: Project) -> None:
    if not any(m.is_active and m.user_id == user.id for m in project.members):
        raise forbidden("Only active project members can perform this action.")


def _require_reviewer(db: Session, user: User, project: Project) -> None:
    if not can_review_project(db, user, project):
        raise forbidden("You do not have review rights on this project.")


def _require_approver(user: User) -> None:
    if not has_perm(user, "projects:approve_milestone"):
        raise forbidden("You do not have permission to approve milestones or stages.")


def get_user_with_approve(user: User = Depends(get_current_user)) -> User:
    _require_approver(user)
    return user


def _can_record_feedback(db: Session, user: User, project: Project) -> bool:
    return bool(
        can_review_project(db, user, project)
        or is_supervisor(db, user, project.id)
        or is_mentor(db, user, project.id)
        or has_perm(user, "projects:approve_milestone")
    )


def _stage_counts(db: Session, project: Project, stage: ProjectStage) -> dict:
    req = stage_requirement_status(db, project, stage.stage_number)
    return {
        "assignment_count": len(req["assignments"]),
        "milestone_count": len(req["milestones"]),
        "missing_assignment_count": len(req["missing_assignments"]),
        "pending_milestone_count": len(req["pending_milestones"]),
        "approved_milestone_count": sum(1 for m in req["milestones"] if m.status == "approved"),
        "ready_to_submit": req["ready_to_submit"],
        "requirements": {
            "missing_assignments": req["missing_assignments"],
            "pending_milestones": [{"id": str(m.id), "title": m.title, "status": m.status} for m in req["pending_milestones"]],
        },
    }


def _task_access(db: Session, user: User, task: Task) -> Project:
    project = get_project(db, user, task.project_id)
    allowed = any(m.is_active and m.user_id == user.id for m in project.members) or _can_record_feedback(db, user, project)
    if not allowed:
        raise forbidden("You cannot access this task.")
    return project


# =========================================================================== stages
@router.get("/projects/{project_id}/stages")
def list_stages(project_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    stages = db.query(ProjectStage).filter(ProjectStage.project_id == project.id).order_by(ProjectStage.stage_number).all()
    viewer_member = any(m.is_active and m.user_id == user.id for m in project.members)
    viewer_staff = _can_record_feedback(db, user, project)
    out = []
    for s in stages:
        data = stage_out(s, counts=_stage_counts(db, project, s))
        data["is_current"] = s.stage_number == project.current_stage
        data["is_locked"] = s.status == "locked"
        if viewer_member or viewer_staff:
            data["assignments"] = [
                assignment_out(a, latest_submissions_map(db, project.id, s.stage_number).get(a.id))
                for a in db.query(Assignment).filter(Assignment.project_id == project.id, Assignment.stage_number == s.stage_number, Assignment.is_active.is_(True)).order_by(Assignment.created_at).all()
            ]
            data["milestones"] = [milestone_out(m) for m in db.query(Milestone).filter(Milestone.project_id == project.id, Milestone.stage_number == s.stage_number).order_by(Milestone.order_index).all()]
        out.append(data)
    return {"project": project_brief(project), "stages": out}


def _stage(db: Session, project: Project, stage_number: int) -> ProjectStage:
    if not 1 <= stage_number <= 10:
        raise not_found("Stage")
    stage = db.query(ProjectStage).filter(ProjectStage.project_id == project.id, ProjectStage.stage_number == stage_number).first()
    if stage is None:
        raise not_found("Stage")
    return stage


@router.post("/projects/{project_id}/stages/{stage_number}/submit")
def submit_project_stage(project_id: str, stage_number: int, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    _require_member(db, user, project)
    stage = _stage(db, project, stage_number)
    submit_stage(db, project, stage, user, background_tasks)
    record_audit(db, user, "stage.submitted", "project", project.id, {"stage_number": stage_number}, request)
    db.commit()
    db.refresh(stage)
    return stage_out(stage, counts=_stage_counts(db, project, stage))


class DecisionIn(BaseModel):
    notes: str | None = None
    force: bool = False
    reason: str | None = None


@router.post("/projects/{project_id}/stages/{stage_number}/approve")
def approve_project_stage(project_id: str, stage_number: int, payload: DecisionIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), actor: User = Depends(get_current_user)):
    project = get_project(db, actor, project_id)
    _require_approver(actor)
    stage = _stage(db, project, stage_number)
    if payload.force and not has_perm(actor, "projects:override_milestone"):
        raise forbidden("You do not have permission to override pending milestones.")
    if payload.force and not (payload.reason or payload.notes or "").strip():
        raise unprocessable("A reason is required when overriding pending milestones.", "override_reason_required")
    notes = payload.notes
    if payload.force and payload.reason:
        notes = f"{payload.notes or ''}\nOverride reason: {payload.reason}".strip()
    approve_stage(db, project, stage, actor, force=payload.force, notes=notes, background_tasks=background_tasks)
    record_audit(db, actor, "stage.approved", "project", project.id, {"stage_number": stage_number, "force": payload.force, "project_status": project.status, "current_stage": project.current_stage}, request)
    db.commit()
    db.refresh(stage)
    db.refresh(project)
    return {"stage": stage_out(stage, counts=_stage_counts(db, project, stage)), "project": project_brief(project)}


class RevisionIn(BaseModel):
    notes: str = Field(min_length=3, max_length=5000)


@router.post("/projects/{project_id}/stages/{stage_number}/request-revision")
def request_project_stage_revision(project_id: str, stage_number: int, payload: RevisionIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), actor: User = Depends(get_current_user)):
    project = get_project(db, actor, project_id)
    _require_approver(actor)
    stage = _stage(db, project, stage_number)
    request_stage_revision(db, project, stage, actor, payload.notes, background_tasks)
    record_audit(db, actor, "stage.revision_requested", "project", project.id, {"stage_number": stage_number}, request)
    db.commit()
    db.refresh(stage)
    return stage_out(stage, counts=_stage_counts(db, project, stage))


@router.post("/projects/{project_id}/stages/{stage_number}/reopen")
def reopen_project_stage(project_id: str, stage_number: int, payload: DecisionIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(get_user_with_approve)):
    project = get_project(db, actor, project_id)
    stage = _stage(db, project, stage_number)
    unlock_stage_for_edits(db, project, stage, actor, payload.notes or payload.reason)
    record_audit(db, actor, "stage.reopened", "project", project.id, {"stage_number": stage_number}, request)
    db.commit()
    db.refresh(stage)
    db.refresh(project)
    return {"stage": stage_out(stage, counts=_stage_counts(db, project, stage)), "project": project_brief(project)}


class StageCustomizeIn(BaseModel):
    learning_objectives: list[str] | None = None
    completion_criteria: list[str] | None = None
    custom_requirements: list[str] | None = None
    add_milestone: dict | None = None


@router.post("/projects/{project_id}/stages/{stage_number}/customize")
def customize_stage(project_id: str, stage_number: int, payload: StageCustomizeIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("projects:customize_stage"))):
    project = get_project(db, actor, project_id)
    stage = _stage(db, project, stage_number)
    data = payload.model_dump(exclude_unset=True)
    for field in ("learning_objectives", "completion_criteria", "custom_requirements"):
        if field in data and data[field] is not None:
            setattr(stage, field, data[field])
    added = None
    if payload.add_milestone:
        title = str(payload.add_milestone.get("title") or "").strip()
        if len(title) < 3:
            raise unprocessable("A custom milestone needs a title of at least 3 characters.", "milestone_title_required")
        if stage_number > project.current_stage:
            raise conflict("Milestones cannot be added to a locked stage.", "stage_locked")
        count = db.query(func.count(Milestone.id)).filter(Milestone.project_id == project.id, Milestone.stage_number == stage_number).scalar() or 0
        added = Milestone(
            project_id=project.id, stage_number=stage_number, title=title[:300], description=payload.add_milestone.get("description"),
            due_date=stage.due_date, status="pending", is_custom=True, order_index=count, created_by=actor.id,
        )
        db.add(added)
        db.flush()
    record_audit(db, actor, "stage.customized", "project", project.id, {"stage_number": stage_number, "fields": sorted(data.keys())}, request)
    db.commit()
    db.refresh(stage)
    return {"stage": stage_out(stage, counts=_stage_counts(db, project, stage)), "milestone": milestone_out(added) if added else None}


# =========================================================================== milestones
@router.get("/projects/{project_id}/milestones")
def list_milestones(project_id: str, stage_number: int | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    q = db.query(Milestone).filter(Milestone.project_id == project.id)
    if stage_number:
        q = q.filter(Milestone.stage_number == stage_number)
    return [milestone_out(m) for m in q.order_by(Milestone.stage_number, Milestone.order_index).all()]


class MilestoneIn(BaseModel):
    stage_number: int | None = Field(default=None, ge=1, le=10)
    title: str = Field(min_length=3, max_length=300)
    description: str | None = None
    due_date: datetime | None = None


@router.post("/projects/{project_id}/milestones", status_code=201)
def create_milestone(project_id: str, payload: MilestoneIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("projects:customize_stage"))):
    project = get_project(db, actor, project_id)
    stage_number = payload.stage_number or project.current_stage
    if stage_number > project.current_stage:
        raise conflict("Milestones cannot be added to a locked stage.", "stage_locked")
    count = db.query(func.count(Milestone.id)).filter(Milestone.project_id == project.id, Milestone.stage_number == stage_number).scalar() or 0
    m = Milestone(
        project_id=project.id, stage_number=stage_number, title=payload.title.strip(), description=payload.description,
        due_date=payload.due_date, status="pending", is_custom=True, order_index=count, created_by=actor.id,
    )
    db.add(m)
    db.flush()
    record_audit(db, actor, "milestone.created", "project", project.id, {"milestone_id": str(m.id), "stage_number": stage_number}, request)
    notify_svc.notify_many(db, member_user_ids(db, project.id), "milestone_created", "New milestone added",
                           f"'{m.title}' was added to Stage {stage_number} of '{project.title}'.",
                           link=f"/app/projects/{project.id}?tab=roadmap", data={"project_id": str(project.id), "milestone_id": str(m.id)})
    db.commit()
    db.refresh(m)
    return milestone_out(m)


def _get_milestone(db: Session, user: User, milestone_id: str) -> tuple[Milestone, Project]:
    m = get_or_404(db, Milestone, milestone_id, "Milestone")
    project = get_project(db, user, m.project_id)
    return m, project


class MilestonePatch(BaseModel):
    title: str | None = None
    description: str | None = None
    due_date: datetime | None = None
    order_index: int | None = None


@router.patch("/milestones/{milestone_id}")
def update_milestone(milestone_id: str, payload: MilestonePatch, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("projects:customize_stage"))):
    m, project = _get_milestone(db, actor, milestone_id)
    if m.status in {"approved"}:
        raise conflict("Approved milestones cannot be edited. Reopen the stage first.", "milestone_approved")
    data = payload.model_dump(exclude_unset=True)
    for field, value in data.items():
        setattr(m, field, value)
    record_audit(db, actor, "milestone.updated", "project", project.id, {"milestone_id": str(m.id), "fields": sorted(data.keys())}, request)
    db.commit()
    db.refresh(m)
    return milestone_out(m)


@router.delete("/milestones/{milestone_id}")
def delete_milestone(milestone_id: str, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("projects:customize_stage"))):
    m, project = _get_milestone(db, actor, milestone_id)
    if m.status == "approved":
        raise conflict("Approved milestones cannot be deleted.", "milestone_approved")
    record_audit(db, actor, "milestone.deleted", "project", project.id, {"milestone_id": str(m.id), "title": m.title}, request)
    db.delete(m)
    db.commit()
    return {"message": "Milestone deleted."}


class MilestoneSubmitIn(BaseModel):
    note: str | None = Field(default=None, max_length=4000)


@router.post("/milestones/{milestone_id}/submit")
def submit_project_milestone(milestone_id: str, payload: MilestoneSubmitIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    m, project = _get_milestone(db, user, milestone_id)
    _require_member(db, user, project)
    submit_milestone(db, project, m, user, payload.note, background_tasks)
    record_audit(db, user, "milestone.submitted", "project", project.id, {"milestone_id": str(m.id)}, request)
    db.commit()
    db.refresh(m)
    return milestone_out(m)


class MilestoneApproveIn(BaseModel):
    note: str | None = None


@router.post("/milestones/{milestone_id}/approve")
def approve_project_milestone(milestone_id: str, payload: MilestoneApproveIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), actor: User = Depends(get_current_user)):
    m, project = _get_milestone(db, actor, milestone_id)
    _require_approver(actor)
    approve_milestone(db, project, m, actor, payload.note, background_tasks)
    record_audit(db, actor, "milestone.approved", "project", project.id, {"milestone_id": str(m.id)}, request)
    db.commit()
    db.refresh(m)
    return milestone_out(m)


@router.post("/milestones/{milestone_id}/request-revision")
def request_project_milestone_revision(milestone_id: str, payload: RevisionIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), actor: User = Depends(get_current_user)):
    m, project = _get_milestone(db, actor, milestone_id)
    _require_approver(actor)
    reject_milestone(db, project, m, actor, payload.notes, background_tasks)
    record_audit(db, actor, "milestone.revision_requested", "project", project.id, {"milestone_id": str(m.id)}, request)
    db.commit()
    db.refresh(m)
    return milestone_out(m)


# =========================================================================== tasks
@router.get("/projects/{project_id}/tasks")
def list_tasks(project_id: str, stage_number: int | None = None, status: str | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    if not (any(m.is_active and m.user_id == user.id for m in project.members) or _can_record_feedback(db, user, project) or has_perm(user, "projects:review")):
        raise forbidden("You cannot view this project's tasks.")
    q = db.query(Task).filter(Task.project_id == project.id)
    if stage_number:
        q = q.filter(Task.stage_number == stage_number)
    if status:
        q = q.filter(Task.status == status)
    return [task_out(t) for t in q.order_by(Task.status, Task.due_date, Task.created_at).all()]


class TaskIn(BaseModel):
    title: str = Field(min_length=2, max_length=300)
    description: str | None = None
    stage_number: int | None = Field(default=None, ge=1, le=10)
    due_date: datetime | None = None
    priority: str = "medium"
    assigned_to: uuid.UUID | None = None
    milestone_id: uuid.UUID | None = None


class TaskPatch(BaseModel):
    title: str | None = None
    description: str | None = None
    status: str | None = None
    priority: str | None = None
    due_date: datetime | None = None
    assigned_to: uuid.UUID | None = None


@router.post("/projects/{project_id}/tasks", status_code=201)
def create_task(project_id: str, payload: TaskIn, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    _require_member(db, user, project)
    if payload.priority not in {"low", "medium", "high"}:
        raise unprocessable("Priority must be low, medium or high.", "invalid_priority")
    if payload.assigned_to is not None:
        if not any(m.is_active and m.user_id == payload.assigned_to for m in project.members):
            raise unprocessable("Tasks can only be assigned to active project members.", "invalid_assignee")
    t = Task(
        project_id=project.id, stage_number=payload.stage_number or project.current_stage, milestone_id=payload.milestone_id,
        title=payload.title.strip(), description=payload.description, due_date=payload.due_date, status="todo",
        priority=payload.priority, assigned_to=payload.assigned_to, is_ai_generated=False, created_by=user.id,
    )
    db.add(t)
    db.flush()
    record_audit(db, user, "task.created", "project", project.id, {"task_id": str(t.id)}, request)
    db.commit()
    db.refresh(t)
    return task_out(t)


@router.patch("/tasks/{task_id}")
def update_task(task_id: str, payload: TaskPatch, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    t = get_or_404(db, Task, task_id, "Task")
    project = _task_access(db, user, t)
    data = payload.model_dump(exclude_unset=True)
    if "status" in data and data["status"] not in {"todo", "in_progress", "completed", "cancelled"}:
        raise unprocessable("Invalid task status.", "invalid_status")
    if "priority" in data and data["priority"] not in {"low", "medium", "high"}:
        raise unprocessable("Priority must be low, medium or high.", "invalid_priority")
    if "assigned_to" in data and data["assigned_to"] is not None:
        if not any(m.is_active and m.user_id == data["assigned_to"] for m in project.members):
            raise unprocessable("Tasks can only be assigned to active project members.", "invalid_assignee")
    for field, value in data.items():
        setattr(t, field, value)
    if "status" in data:
        t.completed_at = utcnow() if data["status"] == "completed" else None
    record_audit(db, user, "task.updated", "project", project.id, {"task_id": str(t.id), "fields": sorted(data.keys())}, request)
    db.commit()
    db.refresh(t)
    return task_out(t)


@router.delete("/tasks/{task_id}")
def delete_task(task_id: str, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    t = get_or_404(db, Task, task_id, "Task")
    project = _task_access(db, user, t)
    record_audit(db, user, "task.deleted", "project", project.id, {"task_id": str(t.id), "title": t.title}, request)
    db.delete(t)
    db.commit()
    return {"message": "Task deleted."}


# =========================================================================== assignments
@router.get("/projects/{project_id}/assignments")
def list_assignments(project_id: str, stage_number: int | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    q = db.query(Assignment).filter(Assignment.project_id == project.id, Assignment.is_active.is_(True))
    if stage_number:
        q = q.filter(Assignment.stage_number == stage_number)
    latest = latest_submissions_map(db, project.id, stage_number)
    return [assignment_out(a, latest.get(a.id)) for a in q.order_by(Assignment.stage_number, Assignment.created_at).all()]


class AssignmentIn(BaseModel):
    stage_number: int | None = Field(default=None, ge=1, le=10)
    title: str = Field(min_length=3, max_length=300)
    description: str | None = None
    instructions: str | None = None
    required_documents: list[str] = Field(default_factory=list)
    criterion_keys: list[str] = Field(default_factory=list)
    due_date: datetime | None = None
    is_required: bool = True
    weight: float = Field(default=1.0, ge=0.1, le=20)


@router.post("/projects/{project_id}/assignments", status_code=201)
def create_assignment(project_id: str, payload: AssignmentIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("projects:customize_stage"))):
    project = get_project(db, actor, project_id)
    stage_number = payload.stage_number or project.current_stage
    if stage_number > project.current_stage:
        raise conflict("Assignments cannot be added to a locked stage.", "stage_locked")
    reason = None
    due = payload.due_date
    if due is None:
        from datetime import timedelta

        due = utcnow() + timedelta(days=14)
    a = Assignment(
        project_id=project.id, stage_number=stage_number, template_key=None, title=payload.title.strip(), description=payload.description,
        instructions=payload.instructions, required_documents=payload.required_documents, criterion_keys=payload.criterion_keys,
        due_date=due, is_required=payload.is_required, weight=payload.weight, is_active=True, created_by=actor.id,
    )
    db.add(a)
    db.flush()
    record_audit(db, actor, "assignment.created", "project", project.id, {"assignment_id": str(a.id), "stage_number": stage_number}, request)
    notify_svc.notify_many(db, member_user_ids(db, project.id), "assignment_created", "New assignment added",
                           f"'{a.title}' was added to Stage {stage_number} of '{project.title}'. Due {due.date().isoformat()}.",
                           link=f"/app/projects/{project.id}?tab=assignments", data={"project_id": str(project.id), "assignment_id": str(a.id)})
    db.commit()
    db.refresh(a)
    return assignment_out(a)


def _get_assignment(db: Session, user: User, assignment_id: str) -> tuple[Assignment, Project]:
    a = get_or_404(db, Assignment, assignment_id, "Assignment")
    project = get_project(db, user, a.project_id)
    return a, project


@router.get("/assignments/{assignment_id}")
def get_assignment(assignment_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    a, project = _get_assignment(db, user, assignment_id)
    subs = db.query(Submission).filter(Submission.assignment_id == a.id).order_by(Submission.version.desc()).all()
    data = assignment_out(a, subs[0] if subs else None)
    data["submissions"] = [submission_brief(s) for s in subs]
    return data


# =========================================================================== submissions
class SubmissionIn(BaseModel):
    content: str | None = Field(default=None, max_length=20000)
    repo_url: str | None = None
    demo_url: str | None = None
    document_ids: list[str] = Field(default_factory=list)


@router.get("/assignments/{assignment_id}/submissions")
def list_submissions(assignment_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    a, project = _get_assignment(db, user, assignment_id)
    subs = db.query(Submission).filter(Submission.assignment_id == a.id).order_by(Submission.version.desc()).all()
    return [submission_out(s) for s in subs]


@router.post("/assignments/{assignment_id}/submissions", status_code=201)
def create_submission(assignment_id: str, payload: SubmissionIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    a, project = _get_assignment(db, user, assignment_id)
    _require_member(db, user, project)
    if not a.is_active:
        raise conflict("This assignment is no longer active.", "assignment_inactive")
    if project.status in {"completed", "archived", "withdrawn"}:
        raise conflict(f"Submissions are closed for a project with status '{project.status}'.", "project_closed")
    if a.stage_number > project.current_stage:
        raise conflict("This assignment belongs to a locked stage.", "stage_locked")
    latest = db.query(Submission).filter(Submission.assignment_id == a.id).order_by(Submission.version.desc()).first()
    if latest is not None and latest.status in {"submitted", "under_review", "approved"}:
        raise conflict("A submission is already awaiting review or has been approved. You can submit again only if a revision is requested.", "submission_pending_or_approved")
    content = (payload.content or "").strip()
    repo_url = clean_url(payload.repo_url)
    demo_url = clean_url(payload.demo_url)
    if len(content) < 20 and not payload.document_ids and not repo_url and not demo_url:
        raise unprocessable("Provide a written description (at least 20 characters), a document, or a working link with your submission.", "submission_empty")
    docs: list[Document] = []
    for raw in payload.document_ids or []:
        doc = db.get(Document, parse_uuid(raw, "Document"))
        if doc is None or doc.deleted_at is not None or doc.project_id != project.id:
            raise unprocessable("Each attached document must be an uploaded document belonging to this project.", "invalid_document")
        docs.append(doc)
    version = (latest.version + 1) if latest is not None else 1
    now = utcnow()
    is_late = bool(a.due_date is not None and now > ensure_utc(a.due_date))
    submission = Submission(
        assignment_id=a.id, project_id=project.id, submitted_by=user.id, version=version, content=content or None,
        repo_url=repo_url, demo_url=demo_url, status="submitted", is_late=is_late, submitted_at=now,
    )
    submission.documents = docs
    db.add(submission)
    db.flush()
    from app.services.embeddings import index_project_knowledge

    index_project_knowledge(
        db, project.id, "submission", submission.id, f"{a.title} (submission v{version})",
        f"Assignment: {a.title}\nStage: {a.stage_number}\n\n{content}\n\nAttached documents: " + ", ".join(d.title for d in docs),
    )
    job = None
    if get_bool(db, "projects.ai_auto_evaluate_submissions"):
        job = enqueue(db, "ai_submission_evaluation", {"submission_id": str(submission.id)}, background_tasks)
    notify_svc.notify_many(
        db, supervisor_user_ids(db, project.id), "submission_received", "New submission awaiting review",
        f"{user.full_name} submitted v{version} of '{a.title}' for {project.title} ({project.project_code}).",
        link=f"/app/projects/{project.id}?tab=assignments", data={"project_id": str(project.id), "submission_id": str(submission.id)},
        email=True, background_tasks=background_tasks,
    )
    record_audit(db, user, "submission.created", "submission", submission.id, {"project_id": str(project.id), "assignment_id": str(a.id), "version": version, "is_late": is_late, "auto_evaluation_job": str(job.id) if job else None}, request)
    db.commit()
    db.refresh(submission)
    out = submission_out(submission)
    out["ai_evaluation_queued"] = job is not None
    return out


def _get_submission(db: Session, user: User, submission_id: str) -> tuple[Submission, Project]:
    s = get_or_404(db, Submission, submission_id, "Submission")
    project = get_project(db, user, s.project_id)
    return s, project


@router.get("/submissions/{submission_id}")
def get_submission(submission_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s, project = _get_submission(db, user, submission_id)
    data = submission_out(s)
    data["ai_assessments"] = []
    from app.models.assessment import Assessment

    rows = db.query(Assessment).filter(Assessment.submission_id == s.id).order_by(Assessment.created_at.desc()).all()
    if _can_record_feedback(db, user, project) or True:
        allowed = _can_record_feedback(db, user, project)
        data["ai_assessments"] = [
            {"id": str(x.id), "status": x.status, "percentage": x.percentage, "letter_grade": x.letter_grade,
             "comments": x.comments if allowed or x.status != "ai_suggested" else None}
            for x in rows
        ]
    return data


class ReviewSubmissionIn(BaseModel):
    decision: str = Field(pattern="^(approved|revision_requested|rejected)$")
    notes: str | None = Field(default=None, max_length=5000)


@router.post("/submissions/{submission_id}/review")
def review_submission(submission_id: str, payload: ReviewSubmissionIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), actor: User = Depends(get_current_user)):
    s, project = _get_submission(db, actor, submission_id)
    _require_reviewer(db, actor, project)
    if s.status not in {"submitted", "under_review"}:
        raise conflict(f"This submission has already been reviewed (status: {s.status}).", "submission_already_reviewed")
    if payload.decision in {"revision_requested", "rejected"} and not (payload.notes or "").strip():
        raise unprocessable("Explain what needs to change when requesting a revision or rejecting a submission.", "review_notes_required")
    s.status = payload.decision
    s.reviewed_by = actor.id
    s.reviewed_at = utcnow()
    s.review_notes = payload.notes
    feedback_type = {"approved": "approval", "revision_requested": "revision_request", "rejected": "correction"}[payload.decision]
    db.add(Feedback(
        project_id=project.id, stage_number=s.assignment.stage_number if s.assignment else project.current_stage, submission_id=s.id,
        author_id=actor.id, author_role=primary_role(actor), feedback_type=feedback_type,
        comment=f"Review of '{s.assignment.title if s.assignment else 'assignment'}' (v{s.version}): {payload.decision.replace('_', ' ')}."
                + (f"\n{payload.notes}" if payload.notes else ""),
        visibility="team",
    ))
    notify_svc.notify(
        db, s.submitted_by, "submission_reviewed", f"Submission {payload.decision.replace('_', ' ')}",
        f"Your submission for '{s.assignment.title if s.assignment else 'assignment'}' in {project.title} was marked {payload.decision.replace('_', ' ')}."
        + (f" Notes: {payload.notes[:500]}" if payload.notes else ""),
        link=f"/app/projects/{project.id}?tab=assignments", data={"project_id": str(project.id), "submission_id": str(s.id)},
        email=True, background_tasks=background_tasks,
    )
    record_audit(db, actor, "submission.reviewed", "submission", s.id, {"project_id": str(project.id), "decision": payload.decision}, request)
    db.commit()
    db.refresh(s)
    return submission_out(s)


# =========================================================================== documents
@router.post("/documents", status_code=201)
async def upload_document(
    request: Request,
    file: UploadFile = File(...),
    title: str | None = Form(None),
    description: str | None = Form(None),
    category: str = Form("general"),
    visibility: str = Form("team"),
    project_id: str | None = Form(None),
    stage_number: int | None = Form(None),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    settings = get_settings()
    raw = read_upload_limited(file, settings.max_upload_mb)
    filename = sanitize_filename(file.filename or "upload")
    ext = validate_upload(filename, raw)
    if visibility not in {"private", "team", "supervisors", "university"}:
        raise unprocessable("Invalid document visibility.", "invalid_visibility")
    project = None
    if project_id:
        project = get_project(db, user, project_id)
        allowed = any(m.is_active and m.user_id == user.id for m in project.members) or _can_record_feedback(db, user, project)
        if not allowed:
            raise forbidden("Only project members, supervisors and mentors can upload documents to this project.")
        if stage_number is not None and not 1 <= stage_number <= 10:
            raise unprocessable("stage_number must be between 1 and 10.", "invalid_stage")
    else:
        if visibility != "private":
            visibility = "private"
    cat = (category or "general").strip().lower()[:40]
    mime = (file.content_type or "application/octet-stream")[:120]
    key = f"{(str(project.id) if project else 'general')}/{uuid.uuid4().hex}{ext}"
    get_storage().save(key, raw, mime)
    doc = Document(
        project_id=project.id if project else None, owner_id=user.id, uploaded_by=user.id,
        title=(title or filename.rsplit(".", 1)[0])[:300], description=description, category=cat,
        stage_number=stage_number, filename=filename, storage_key=key, mime_type=mime, size_bytes=len(raw),
        checksum=hashlib.sha256(raw).hexdigest(), visibility=visibility, version=1,
    )
    db.add(doc)
    db.flush()
    if project is not None:
        from app.services.embeddings import extract_text, index_project_knowledge

        text = extract_text(filename, raw)
        if text.strip():
            index_project_knowledge(db, project.id, "document", doc.id, doc.title, text, max_chunks=8)
    record_audit(db, user, "document.uploaded", "document", doc.id, {"project_id": str(project.id) if project else None, "category": cat, "visibility": visibility, "size_bytes": len(raw)}, request)
    db.commit()
    db.refresh(doc)
    return document_out(doc)


@router.get("/documents")
def list_documents(project_id: str | None = None, category: str | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if project_id:
        project = get_project(db, user, project_id)
        rows = db.query(Document).filter(Document.project_id == project.id, Document.deleted_at.is_(None)).order_by(Document.created_at.desc()).all()
        docs = [d for d in rows if can_view_document(db, user, d)]
    else:
        q = db.query(Document).filter(Document.deleted_at.is_(None), (Document.owner_id == user.id) | (Document.uploaded_by == user.id))
        if category:
            q = q.filter(Document.category == category)
        docs = q.order_by(Document.created_at.desc()).all()
    if project_id and category:
        docs = [d for d in docs if d.category == category]
    return [document_out(d) for d in docs]


@router.get("/documents/{document_id}/download")
def download_document(document_id: str, inline: bool = False, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    doc = get_or_404(db, Document, document_id, "Document")
    if not can_view_document(db, user, doc):
        raise not_found("Document")
    try:
        data = get_storage().read(doc.storage_key)
    except Exception:
        raise not_found("Document file")
    disposition = "inline" if inline else "attachment"
    safe_name = doc.filename.replace('"', "")
    return Response(
        content=data, media_type=doc.mime_type or "application/octet-stream",
        headers={
            "Content-Disposition": f'{disposition}; filename="{safe_name}"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, no-store",
        },
    )


class DocumentPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    description: str | None = None
    visibility: str | None = None


@router.patch("/documents/{document_id}")
def update_document(document_id: str, payload: DocumentPatch, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    doc = get_or_404(db, Document, document_id, "Document")
    if doc.deleted_at is not None:
        raise not_found("Document")
    if doc.owner_id != user.id and doc.uploaded_by != user.id:
        raise forbidden("Only the owner can edit this document.")
    data = payload.model_dump(exclude_unset=True)
    if "visibility" in data and data["visibility"] not in {"private", "team", "supervisors", "university"}:
        raise unprocessable("Invalid document visibility.", "invalid_visibility")
    for field, value in data.items():
        setattr(doc, field, value)
    db.commit()
    db.refresh(doc)
    return document_out(doc)


@router.delete("/documents/{document_id}")
def delete_document(document_id: str, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    doc = get_or_404(db, Document, document_id, "Document")
    if doc.deleted_at is not None:
        raise not_found("Document")
    if doc.owner_id != user.id and doc.uploaded_by != user.id:
        raise forbidden("Only the owner or uploader can delete this document.")
    doc.deleted_at = utcnow()
    record_audit(db, user, "document.deleted", "document", doc.id, {"project_id": str(doc.project_id) if doc.project_id else None}, request)
    db.commit()
    return {"message": "Document deleted."}
