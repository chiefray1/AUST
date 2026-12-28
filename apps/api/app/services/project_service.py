from __future__ import annotations

import uuid
from datetime import timedelta

from fastapi import BackgroundTasks
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.constants import (
    FeedbackType,
    IncubationStatus,
    MilestoneStatus,
    ProjectStatus,
    StageStatus,
    SubmissionStatus,
    TaskStatus,
)
from app.core.errors import AppError, conflict, not_found
from app.core.permissions import has_perm
from app.core.settings_service import get_bool, get_int, get_setting
from app.core.utils import utcnow
from app.models.auth import User
from app.models.development import Assignment, Feedback, Milestone, ProjectStage, StageTemplate, Submission, Task
from app.models.projects import Idea, Project, ProjectMember, ProjectOwnership
from app.models.university import StaffProfile, StudentProfile, SupervisorAssignment
from app.services import notifications as notify_svc
from app.services.access import (
    chancellor_ids,
    department_supervisor_ids,
    member_user_ids,
    supervisor_user_ids,
)
from app.services.passport_service import add_passport_entry, ensure_passport


def generate_project_code(db: Session) -> str:
    year = utcnow().year
    prefix = f"AUST-{year}-"
    count = db.query(func.count(Project.id)).filter(Project.project_code.like(f"{prefix}%")).scalar() or 0
    seq = count + 1
    code = f"{prefix}{seq:04d}"
    while db.query(Project.id).filter(Project.project_code == code).first() is not None:
        seq += 1
        code = f"{prefix}{seq:04d}"
    return code


def default_target_end_date(stages: int = 10, stage_days: int = 30):
    return (utcnow() + timedelta(days=stages * stage_days)).date()


def instantiate_stage(db: Session, project: Project, stage: ProjectStage) -> None:
    """Create assignments, milestones and starter tasks for a stage from its DB template."""
    template = db.query(StageTemplate).filter(StageTemplate.stage_number == stage.stage_number).first()
    if template is None:
        return
    now = utcnow()
    existing_assignments = {
        a.template_key for a in db.query(Assignment).filter(Assignment.project_id == project.id, Assignment.stage_number == stage.stage_number).all()
    }
    for item in template.default_assignments or []:
        key = item.get("key")
        if key and key in existing_assignments:
            continue
        due = now + timedelta(days=int(item.get("due_offset_days") or 14))
        assignment = Assignment(
            project_id=project.id,
            stage_number=stage.stage_number,
            template_key=key,
            title=item.get("title", "Assignment"),
            description=item.get("description"),
            instructions=item.get("instructions"),
            required_documents=item.get("required_documents") or [],
            criterion_keys=item.get("criterion_keys") or [],
            due_date=due,
        )
        db.add(assignment)
        db.flush()
        db.add(Task(
            project_id=project.id,
            stage_number=stage.stage_number,
            assignment_id=assignment.id,
            title=f"Prepare and submit: {assignment.title}",
            description=assignment.description,
            due_date=due,
            status=TaskStatus.TODO,
            priority="high",
            created_by=None,
            is_ai_generated=False,
        ))
    existing_milestones = {
        m.title for m in db.query(Milestone).filter(Milestone.project_id == project.id, Milestone.stage_number == stage.stage_number).all()
    }
    for index, item in enumerate(template.default_milestones or []):
        if item.get("title") in existing_milestones:
            continue
        db.add(Milestone(
            project_id=project.id,
            stage_number=stage.stage_number,
            title=item.get("title", "Milestone"),
            description=item.get("description"),
            due_date=now + timedelta(days=min(30, 10 + index * 10)),
            status=MilestoneStatus.PENDING,
            order_index=index,
        ))
    db.flush()


def create_project_from_idea(
    db: Session,
    idea: Idea,
    user: User,
    background_tasks: BackgroundTasks | None = None,
) -> Project:
    if idea.status not in {"draft", "changes_requested"} and db.query(Project).filter(Project.idea_id == idea.id).first():
        raise conflict("This idea has already been converted into a project.")
    existing = db.query(Project).filter(Project.idea_id == idea.id).first()
    if existing is not None:
        return existing
    profile: StudentProfile | None = getattr(user, "student_profile", None)
    if profile is None:
        raise AppError(422, "student_profile_required", "Only students with an academic profile can register ideas.")
    templates = db.query(StageTemplate).filter(StageTemplate.is_active.is_(True)).order_by(StageTemplate.stage_number).all()
    if not templates:
        raise AppError(500, "stage_templates_missing", "Development stage templates are not configured.")
    stage_days = get_int(db, "projects.stage_duration_days") or 30
    now = utcnow()
    project = Project(
        project_code=generate_project_code(db),
        idea_id=idea.id,
        title=idea.title,
        category_id=idea.category_id,
        owner_id=user.id,
        department_id=profile.department_id,
        faculty_id=profile.faculty_id,
        status=ProjectStatus.ACTIVE,
        current_stage=1,
        stage_status=StageStatus.ACTIVE,
        progress_percent=0.0,
        summary=idea.proposed_solution or idea.problem_statement,
        visibility=idea.visibility,
        confidentiality_level=idea.confidentiality_level,
        start_date=now.date(),
        target_end_date=default_target_end_date(len(templates), stage_days),
    )
    db.add(project)
    db.flush()
    first_stage: ProjectStage | None = None
    for template in templates:
        is_first = template.stage_number == templates[0].stage_number
        stage = ProjectStage(
            project_id=project.id,
            stage_number=template.stage_number,
            name=template.name,
            description=template.description,
            learning_objectives=template.learning_objectives or [],
            completion_criteria=template.completion_criteria or [],
            status=StageStatus.ACTIVE if is_first else StageStatus.LOCKED,
            started_at=now if is_first else None,
            due_date=now + timedelta(days=stage_days) if is_first else None,
        )
        db.add(stage)
        db.flush()
        if is_first:
            first_stage = stage
    if first_stage is not None:
        instantiate_stage(db, project, first_stage)
    db.add(ProjectMember(project_id=project.id, user_id=user.id, role="owner", is_active=True, joined_at=now))
    ownership_default = get_setting(db, "projects.default_ownership") or "student"
    shares = {
        "student": ("student", 100.0, 0.0),
        "joint": ("joint", 70.0, 30.0),
        "university": ("university", 0.0, 100.0),
    }.get(ownership_default, ("student", 100.0, 0.0))
    db.add(ProjectOwnership(
        project_id=project.id,
        owner_type=shares[0],
        student_share=shares[1],
        university_share=shares[2],
        ip_notes="Default ownership recorded at project creation. Subject to the university IP policy and any written agreement.",
        recorded_by=user.id,
    ))
    idea.status = "submitted"
    idea.submitted_at = idea.submitted_at or now
    db.flush()

    ensure_passport(db, user.id)
    add_passport_entry(
        db, user.id, "idea", f"Idea registered: {idea.title}",
        description=(idea.problem_statement or "")[:400], project_id=project.id, verified=False,
        meta={"project_code": project.project_code},
    )

    auto_assign_supervisor(db, project)
    return project


def auto_assign_supervisor(db: Session, project: Project) -> User | None:
    if not get_bool(db, "projects.auto_assign_supervisor"):
        return None
    existing = db.query(SupervisorAssignment).filter(
        SupervisorAssignment.project_id == project.id, SupervisorAssignment.is_active.is_(True)
    ).first()
    if existing is not None:
        return existing.supervisor
    candidates = {
        u.id: u
        for u in db.query(User).filter(User.is_active.is_(True)).all()
        if any(r.name == "departmental_supervisor" for r in u.roles) and u.staff_profile is not None
    }
    dept_candidates = [u for u in candidates.values() if u.staff_profile.department_id == project.department_id]
    pool = dept_candidates or list(candidates.values())
    if not pool:
        return None
    load_rows = db.query(SupervisorAssignment.supervisor_id, func.count(SupervisorAssignment.id)).filter(
        SupervisorAssignment.is_active.is_(True)
    ).group_by(SupervisorAssignment.supervisor_id).all()
    load = {row[0]: row[1] for row in load_rows}
    chosen = min(pool, key=lambda u: (load.get(u.id, 0), u.full_name))
    assignment = assign_supervisor(db, project, chosen.id, role="academic", assigned_by=None)
    return assignment.supervisor


def assign_supervisor(db: Session, project: Project, supervisor_id: uuid.UUID, role: str = "academic", assigned_by=None) -> SupervisorAssignment:
    supervisor = db.get(User, supervisor_id)
    if supervisor is None or not supervisor.is_active:
        raise not_found("Supervisor")
    if not any(r.name in {"departmental_supervisor", "idea_chancellor", "faculty_admin"} for r in supervisor.roles):
        raise AppError(422, "invalid_supervisor", "The selected user does not hold a supervisor or academic staff role.")
    existing = db.query(SupervisorAssignment).filter(
        SupervisorAssignment.project_id == project.id, SupervisorAssignment.supervisor_id == supervisor_id
    ).first()
    if existing is not None:
        existing.is_active = True
        existing.role = role
        db.flush()
        return existing
    assignment = SupervisorAssignment(
        project_id=project.id, supervisor_id=supervisor_id, role=role, assigned_by=assigned_by, is_active=True, assigned_at=utcnow()
    )
    db.add(assignment)
    db.flush()
    return assignment


def recompute_progress(db: Session, project: Project) -> float:
    # Sessions run with autoflush=False, so flush pending stage status changes first.
    db.flush()
    approved = db.query(func.count(ProjectStage.id)).filter(
        ProjectStage.project_id == project.id, ProjectStage.status == StageStatus.APPROVED
    ).scalar() or 0
    total = db.query(func.count(ProjectStage.id)).filter(ProjectStage.project_id == project.id).scalar() or 10
    project.progress_percent = round((approved / total) * 100.0, 1) if total else 0.0
    return project.progress_percent


def latest_submissions_map(db: Session, project_id: uuid.UUID, stage_number: int | None = None) -> dict[uuid.UUID, Submission]:
    q = db.query(Submission).filter(Submission.project_id == project_id)
    if stage_number is not None:
        q = q.filter(Submission.assignment.has(Assignment.stage_number == stage_number))
    latest: dict[uuid.UUID, Submission] = {}
    for sub in q.order_by(Submission.version.asc()).all():
        latest[sub.assignment_id] = sub
    return latest


def stage_requirement_status(db: Session, project: Project, stage_number: int) -> dict:
    assignments = db.query(Assignment).filter(
        Assignment.project_id == project.id, Assignment.stage_number == stage_number, Assignment.is_active.is_(True)
    ).all()
    milestones = db.query(Milestone).filter(
        Milestone.project_id == project.id, Milestone.stage_number == stage_number
    ).order_by(Milestone.order_index).all()
    latest = latest_submissions_map(db, project.id, stage_number)
    missing_assignments = []
    for a in assignments:
        sub = latest.get(a.id)
        if a.is_required and (sub is None or sub.status in {SubmissionStatus.REVISION_REQUESTED, SubmissionStatus.REJECTED}):
            missing_assignments.append({"id": str(a.id), "title": a.title, "reason": "not_submitted" if sub is None else sub.status})
    pending_milestones = [m for m in milestones if m.status not in {MilestoneStatus.SUBMITTED, MilestoneStatus.APPROVED}]
    unapproved_milestones = [m for m in milestones if m.status != MilestoneStatus.APPROVED]
    return {
        "assignments": assignments,
        "milestones": milestones,
        "missing_assignments": missing_assignments,
        "pending_milestones": pending_milestones,
        "unapproved_milestones": unapproved_milestones,
        "ready_to_submit": not missing_assignments and not pending_milestones and len(assignments) > 0,
    }


def submit_stage(db: Session, project: Project, stage: ProjectStage, user: User, background_tasks: BackgroundTasks | None = None) -> ProjectStage:
    if project.status not in {ProjectStatus.ACTIVE}:
        raise conflict("Only active projects can submit stages.")
    if stage.stage_number != project.current_stage:
        raise conflict("Only the current stage can be submitted.")
    if stage.status not in {StageStatus.ACTIVE, StageStatus.REVISION_REQUESTED}:
        raise conflict(f"Stage cannot be submitted from status '{stage.status}'.")
    req = stage_requirement_status(db, project, stage.stage_number)
    if req["missing_assignments"] or req["pending_milestones"]:
        raise AppError(
            409, "stage_requirements_incomplete",
            "Complete all required assignments and submit every milestone before submitting the stage.",
            fields={
                "missing_assignments": req["missing_assignments"],
                "pending_milestones": [{"id": str(m.id), "title": m.title, "status": m.status} for m in req["pending_milestones"]],
            },
        )
    now = utcnow()
    stage.status = StageStatus.SUBMITTED
    stage.submitted_at = now
    project.stage_status = StageStatus.SUBMITTED
    db.flush()
    supervisors = supervisor_user_ids(db, project.id)
    notify_svc.notify_many(
        db, supervisors, "stage_submitted", f"Stage {stage.stage_number} submitted for review",
        f"{user.full_name} submitted '{stage.name}' for {project.title} ({project.project_code}).",
        link=f"/app/projects/{project.id}?tab=roadmap", data={"project_id": str(project.id), "stage": stage.stage_number},
        email=True, background_tasks=background_tasks,
    )
    return stage


def approve_stage(
    db: Session,
    project: Project,
    stage: ProjectStage,
    actor: User,
    *,
    force: bool = False,
    notes: str | None = None,
    background_tasks: BackgroundTasks | None = None,
) -> ProjectStage:
    if stage.status != StageStatus.SUBMITTED:
        raise conflict(f"Only submitted stages can be approved (current status: {stage.status}).")
    req = stage_requirement_status(db, project, stage.stage_number)
    if req["unapproved_milestones"]:
        if not (force and has_perm(actor, "projects:override_milestone")):
            raise AppError(
                409, "milestones_not_approved",
                "All stage milestones must be approved before approving the stage, or use an authorized override.",
                fields={"pending_milestones": [{"id": str(m.id), "title": m.title, "status": m.status} for m in req["unapproved_milestones"]]},
            )
        notes = (notes or "") + (
            "\n[Override] Stage approved with unapproved milestones: " + ", ".join(m.title for m in req["unapproved_milestones"])
        )
    if req["missing_assignments"]:
        raise AppError(
            409, "stage_submissions_incomplete",
            "Some required assignments no longer have a valid submission. Request a revision instead.",
            fields={"missing_assignments": req["missing_assignments"]},
        )
    now = utcnow()
    stage.status = StageStatus.APPROVED
    stage.approved_at = now
    stage.approved_by = actor.id
    stage.decision_notes = notes
    stage.revision_notes = None

    if stage.stage_number >= 10 or not db.query(ProjectStage).filter(
        ProjectStage.project_id == project.id, ProjectStage.stage_number == stage.stage_number + 1
    ).first():
        stage.status = StageStatus.APPROVED
        project.status = ProjectStatus.COMPLETED
        project.stage_status = StageStatus.APPROVED
        project.completed_at = now
        recompute_progress(db, project)
    else:
        next_stage = db.query(ProjectStage).filter(
            ProjectStage.project_id == project.id, ProjectStage.stage_number == stage.stage_number + 1
        ).first()
        next_stage.status = StageStatus.ACTIVE
        next_stage.started_at = now
        next_stage.due_date = now + timedelta(days=get_int(db, "projects.stage_duration_days") or 30)
        next_stage.revision_notes = None
        instantiate_stage(db, project, next_stage)
        project.current_stage = next_stage.stage_number
        project.stage_status = StageStatus.ACTIVE
        recompute_progress(db, project)

    for member_id in member_user_ids(db, project.id):
        add_passport_entry(
            db, member_id, "stage_completion", f"Stage {stage.stage_number}: {stage.name}",
            description=f"Approved stage completion for {project.title} ({project.project_code}).",
            project_id=project.id, stage_number=stage.stage_number, verified=True, issued_by=actor.id,
            meta={"project_title": project.title, "approved_by": actor.full_name},
        )
    db.flush()

    notify_svc.notify_many(
        db, member_user_ids(db, project.id), "stage_approved",
        f"Stage {stage.stage_number} approved" if project.status != ProjectStatus.COMPLETED else "Project completed",
        f"'{stage.name}' for {project.title} was approved by {actor.full_name}."
        + (f" Note: {notes}" if notes else ""),
        link=f"/app/projects/{project.id}?tab=roadmap", data={"project_id": str(project.id), "stage": stage.stage_number},
        email=True, background_tasks=background_tasks,
    )
    if project.status == ProjectStatus.COMPLETED:
        notify_svc.notify_many(
            db, supervisor_user_ids(db, project.id) + chancellor_ids(db), "project_completed",
            "Project completed", f"{project.title} ({project.project_code}) completed all ten stages.",
            link=f"/app/projects/{project.id}", data={"project_id": str(project.id)}, email=True, background_tasks=background_tasks,
        )
    return stage


def request_stage_revision(
    db: Session, project: Project, stage: ProjectStage, actor: User, notes: str,
    background_tasks: BackgroundTasks | None = None,
) -> ProjectStage:
    if stage.status != StageStatus.SUBMITTED:
        raise conflict("Revisions can only be requested on a submitted stage.")
    stage.status = StageStatus.REVISION_REQUESTED
    stage.revision_notes = notes
    project.stage_status = StageStatus.REVISION_REQUESTED
    db.add(Feedback(
        project_id=project.id, stage_number=stage.stage_number, author_id=actor.id, author_role="supervisor",
        feedback_type=FeedbackType.REVISION_REQUEST, comment=notes, visibility="team",
    ))
    db.flush()
    notify_svc.notify_many(
        db, member_user_ids(db, project.id), "revision_requested", f"Revision requested for Stage {stage.stage_number}",
        f"{actor.full_name} requested revisions on '{stage.name}': {notes[:300]}",
        link=f"/app/projects/{project.id}?tab=roadmap", data={"project_id": str(project.id), "stage": stage.stage_number},
        email=True, background_tasks=background_tasks,
    )
    return stage


def unlock_stage_for_edits(db: Session, project: Project, stage: ProjectStage, actor: User, notes: str | None = None) -> ProjectStage:
    """Chancellor/supervisor may reopen an approved stage when reassessment is required."""
    if stage.status != StageStatus.APPROVED:
        raise conflict("Only approved stages can be reopened.")
    stage.status = StageStatus.REVISION_REQUESTED
    stage.revision_notes = notes or "Stage reopened for reassessment."
    project.status = ProjectStatus.ACTIVE if project.status == ProjectStatus.COMPLETED else project.status
    project.current_stage = stage.stage_number
    project.stage_status = StageStatus.REVISION_REQUESTED
    if project.completed_at is not None:
        project.completed_at = None
    recompute_progress(db, project)
    db.flush()
    return stage


def submit_milestone(db: Session, project: Project, milestone: Milestone, user: User, note: str | None,
                     background_tasks: BackgroundTasks | None = None) -> Milestone:
    if milestone.status not in {MilestoneStatus.PENDING, MilestoneStatus.REVISION_REQUESTED}:
        raise conflict(f"Milestone cannot be submitted from status '{milestone.status}'.")
    if milestone.stage_number > project.current_stage:
        raise conflict("This milestone belongs to a locked stage.")
    milestone.status = MilestoneStatus.SUBMITTED
    milestone.submitted_at = utcnow()
    milestone.submission_note = note
    db.flush()
    notify_svc.notify_many(
        db, supervisor_user_ids(db, project.id), "milestone_submitted", "Milestone submitted for approval",
        f"'{milestone.title}' was submitted for {project.title}.", link=f"/app/projects/{project.id}?tab=roadmap",
        data={"project_id": str(project.id), "milestone_id": str(milestone.id)}, background_tasks=background_tasks,
    )
    return milestone


def approve_milestone(db: Session, project: Project, milestone: Milestone, actor: User, note: str | None = None,
                      background_tasks: BackgroundTasks | None = None) -> Milestone:
    if milestone.status != MilestoneStatus.SUBMITTED:
        raise conflict("Only submitted milestones can be approved.")
    milestone.status = MilestoneStatus.APPROVED
    milestone.approved_at = utcnow()
    milestone.approved_by = actor.id
    if note:
        milestone.submission_note = (milestone.submission_note or "") + f"\n[Supervisor] {note}"
    db.flush()
    notify_svc.notify_many(
        db, member_user_ids(db, project.id), "milestone_approved", "Milestone approved",
        f"'{milestone.title}' was approved by {actor.full_name}.", link=f"/app/projects/{project.id}?tab=roadmap",
        data={"project_id": str(project.id), "milestone_id": str(milestone.id)}, background_tasks=background_tasks,
    )
    return milestone


def reject_milestone(db: Session, project: Project, milestone: Milestone, actor: User, notes: str,
                     background_tasks: BackgroundTasks | None = None) -> Milestone:
    if milestone.status != MilestoneStatus.SUBMITTED:
        raise conflict("Only submitted milestones can be returned for revision.")
    milestone.status = MilestoneStatus.REVISION_REQUESTED
    milestone.revision_notes = notes
    db.flush()
    notify_svc.notify_many(
        db, member_user_ids(db, project.id), "revision_requested", "Milestone revision requested",
        f"'{milestone.title}' needs revision: {notes[:300]}", link=f"/app/projects/{project.id}?tab=roadmap",
        data={"project_id": str(project.id), "milestone_id": str(milestone.id)}, background_tasks=background_tasks,
    )
    return milestone


def build_timeline(db: Session, project: Project, limit: int = 80) -> list[dict]:
    """Aggregate project history (append-only style events) from domain records."""
    from app.models.assessment import Grade
    from app.models.incubation import IncubationApplication

    events: list[dict] = []

    def add(when, kind, title, detail=None, actor=None, meta=None):
        if when is None:
            return
        events.append({
            "timestamp": when.isoformat(), "type": kind, "title": title, "detail": detail,
            "actor": actor, "meta": meta or {},
        })

    add(project.created_at, "project_created", "Project workspace created", f"{project.project_code} — {project.title}")
    for s in project.stages:
        if s.submitted_at:
            add(s.submitted_at, "stage_submitted", f"Stage {s.stage_number} submitted", s.name)
        if s.approved_at:
            add(s.approved_at, "stage_approved", f"Stage {s.stage_number} approved", s.decision_notes or s.name)
        if s.status == StageStatus.REVISION_REQUESTED and s.updated_at and s.updated_at != s.submitted_at:
            add(s.updated_at, "stage_revision", f"Stage {s.stage_number} revision requested", s.revision_notes)
    if project.completed_at:
        add(project.completed_at, "project_completed", "Project completed", "All ten stages approved")
    submissions = db.query(Submission).filter(Submission.project_id == project.id).order_by(Submission.submitted_at.desc()).limit(30).all()
    for sub in submissions:
        title = sub.assignment.title if sub.assignment else "Assignment"
        add(sub.submitted_at, "submission", f"Submission v{sub.version}: {title}", sub.status, actor=sub.submitter.full_name if sub.submitter else None)
        if sub.reviewed_at:
            add(sub.reviewed_at, "submission_reviewed", f"Reviewed: {title}", sub.status, actor=sub.reviewer.full_name if sub.reviewer else None)
    milestones = db.query(Milestone).filter(Milestone.project_id == project.id, Milestone.approved_at.is_not(None)).all()
    for m in milestones:
        add(m.approved_at, "milestone_approved", f"Milestone approved: {m.title}")
    grades = db.query(Grade).filter(Grade.project_id == project.id, Grade.published_at.is_not(None)).all()
    for g in grades:
        add(g.published_at, "grade_published", "Assessment published", f"{g.percentage}% ({g.letter_grade})")
    apps = db.query(IncubationApplication).filter(IncubationApplication.project_id == project.id).all()
    for a in apps:
        if a.recommended_at:
            add(a.recommended_at, "incubation_recommended", "Recommended for incubation")
        if a.decision_at:
            add(a.decision_at, "incubation_decision", f"Incubation {a.status}", a.decision_notes)
    events.sort(key=lambda e: e["timestamp"], reverse=True)
    return events[:limit]


def complete_incubation_application(db: Session, application, actor: User, notes: str | None, background_tasks=None):
    """Mark project as incubating when an application is approved (shared by service and router)."""
    project = application.project
    project.incubation_status = IncubationStatus.INCUBATING
    project.is_startup = True
    if project.status == ProjectStatus.COMPLETED:
        project.status = ProjectStatus.INCUBATED
    db.flush()
    notify_svc.notify_many(
        db, member_user_ids(db, project.id), "incubation_approved", "Incubation approved",
        f"Congratulations! {project.title} has been approved for incubation.",
        link=f"/app/projects/{project.id}?tab=incubation", data={"project_id": str(project.id)}, email=True,
        background_tasks=background_tasks,
    )
    for member_id in member_user_ids(db, project.id):
        add_passport_entry(
            db, member_id, "startup_achievement", f"Incubated: {project.title}",
            description=notes or "Project approved into the AUST incubation programme.", project_id=project.id,
            verified=True, issued_by=actor.id, meta={"cohort": application.cohort},
        )


def get_project_stage(db: Session, project: Project, stage_number: int) -> ProjectStage:
    stage = db.query(ProjectStage).filter(ProjectStage.project_id == project.id, ProjectStage.stage_number == stage_number).first()
    if stage is None:
        raise not_found("Stage")
    return stage


def student_department_scope(db: Session, user: User) -> dict:
    profile: StudentProfile | None = getattr(user, "student_profile", None)
    if profile is None:
        return {}
    return {
        "student_id": str(profile.id), "matric_number": profile.matric_number,
        "programme_id": str(profile.programme_id), "programme": profile.programme.name if profile.programme else None,
        "department_id": str(profile.department_id), "department": profile.department.name if profile.department else None,
        "faculty_id": str(profile.faculty_id), "faculty": profile.faculty.name if profile.faculty else None,
        "level": profile.level, "status": profile.status, "admission_year": profile.admission_year,
        "current_session": profile.current_session.name if profile.current_session else None,
    }


def staff_scope(user: User) -> dict:
    staff: StaffProfile | None = getattr(user, "staff_profile", None)
    if staff is None:
        return {}
    return {
        "staff_number": staff.staff_number, "title": staff.title,
        "department_id": str(staff.department_id) if staff.department_id else None,
        "department": staff.department.name if staff.department else None,
        "faculty_id": str(staff.faculty_id) if staff.faculty_id else None,
        "faculty": staff.faculty.name if staff.faculty else None,
        "specializations": staff.specializations or [],
    }
