from __future__ import annotations

import csv
import io
import uuid
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from xml.sax.saxutils import escape as xml_escape

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import Response
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.serializers import grade_out, iso, project_brief, student_scope, user_brief
from app.api.utils import get_or_404, parse_uuid
from app.core.audit import record_audit
from app.core.constants import ROLE_LABELS, RoleName
from app.core.deps import get_current_user, get_db, require_perms
from app.core.errors import forbidden, unprocessable
from app.core.permissions import expand_permissions, has_perm, role_names
from app.core.utils import ensure_utc, utcnow
from app.models.assessment import Assessment, Grade, GradeAppeal
from app.models.auth import Role, User, UserRole
from app.models.collaboration import MentorshipSession, Message, MessageThread, ProjectDiscussion
from app.models.development import Assignment, Milestone, ProjectStage, StageTemplate, Submission
from app.models.incubation import (
    FundingApplication,
    FundingOpportunity,
    IncubationApplication,
    StartupProfile,
)
from app.models.library import LibraryChunk, LibraryResource
from app.models.passport import InnovationPassport, PassportEntry
from app.models.projects import Idea, Project, ProjectMember
from app.models.university import (
    AcademicProgramme,
    AcademicSession,
    Department,
    Faculty,
    Semester,
    StaffProfile,
    StudentProfile,
    SupervisorAssignment,
)
from app.services.ai_service import usage_summary
from app.services.project_service import latest_submissions_map

router = APIRouter(prefix="/analytics", tags=["Analytics & reporting"])

PUBLISHED_GRADE_STATUSES = {"published", "locked"}
CLOSED_PROJECT_STATUSES = {"completed", "incubating"}


# =========================================================================== helpers
def _group_counts(rows) -> dict:
    return {key: int(count or 0) for key, count in rows}


def _avg(values: list[float]) -> float | None:
    return round(sum(values) / len(values), 2) if values else None


def _require_dept_access(user: User) -> None:
    if not (has_perm(user, "analytics:view_department") or has_perm(user, "analytics:view_university")):
        raise forbidden("You lack the required permission: analytics:view_department.")


def _require_university_access(user: User) -> None:
    if not has_perm(user, "analytics:view_university"):
        raise forbidden("You lack the required permission: analytics:view_university.")


def dept_scope(db: Session, user: User) -> tuple[str, set[uuid.UUID] | None]:
    """Return ("all", None) for university-wide analytics or ("restricted", department_ids)."""
    perms = expand_permissions(user)
    if "*" in perms:
        return "all", None
    if has_perm(user, "analytics:view_university"):
        return "all", None
    roles = set(role_names(user))
    staff: StaffProfile | None = getattr(user, "staff_profile", None)
    if staff is not None:
        if RoleName.FACULTY_ADMIN in roles and staff.faculty_id is not None:
            ids = {
                row[0]
                for row in db.query(Department.id).filter(Department.faculty_id == staff.faculty_id).all()
            }
            return "restricted", ids
        if staff.department_id is not None:
            return "restricted", {staff.department_id}
        if staff.faculty_id is not None:
            ids = {
                row[0]
                for row in db.query(Department.id).filter(Department.faculty_id == staff.faculty_id).all()
            }
            return "restricted", ids
    return "restricted", set()


def _scope_label(mode: str, ids: set[uuid.UUID] | None) -> dict:
    return {"scope": mode, "department_count": None if mode == "all" else len(ids or set())}


def _scoped_departments(db: Session, user: User, faculty_id: str | None = None) -> tuple[list[Department], dict]:
    mode, ids = dept_scope(db, user)
    q = db.query(Department)
    if mode == "restricted":
        if not ids:
            return [], _scope_label(mode, ids)
        q = q.filter(Department.id.in_(list(ids)))
    if faculty_id:
        fac_id = parse_uuid(faculty_id, "Faculty")
        if db.get(Faculty, fac_id) is None:
            from app.core.errors import not_found

            raise not_found("Faculty")
        q = q.filter(Department.faculty_id == fac_id)
    rows = q.order_by(Department.name.asc()).all()
    return rows, _scope_label(mode, ids)


# =========================================================================== department metrics
def _department_metrics(db: Session, departments: list[Department], *, include_programmes: bool = False) -> list[dict]:
    if not departments:
        return []
    dept_ids = [d.id for d in departments]

    students_by_dept = _group_counts(
        db.query(StudentProfile.department_id, func.count(StudentProfile.id))
        .join(User, User.id == StudentProfile.user_id)
        .filter(
            StudentProfile.department_id.in_(dept_ids),
            StudentProfile.status == "active",
            User.is_active.is_(True),
            User.deleted_at.is_(None),
        )
        .group_by(StudentProfile.department_id)
        .all()
    )
    staff_by_dept = _group_counts(
        db.query(StaffProfile.department_id, func.count(StaffProfile.id))
        .join(User, User.id == StaffProfile.user_id)
        .filter(
            StaffProfile.department_id.in_(dept_ids),
            User.is_active.is_(True),
            User.deleted_at.is_(None),
        )
        .group_by(StaffProfile.department_id)
        .all()
    )
    stage_approvals = _group_counts(
        db.query(Project.department_id, func.count(ProjectStage.id))
        .join(ProjectStage, ProjectStage.project_id == Project.id)
        .filter(Project.department_id.in_(dept_ids), ProjectStage.status == "approved")
        .group_by(Project.department_id)
        .all()
    )
    ideas_submitted = _group_counts(
        db.query(StudentProfile.department_id, func.count(Idea.id))
        .join(Idea, Idea.submitted_by == StudentProfile.user_id)
        .filter(StudentProfile.department_id.in_(dept_ids), Idea.status != "draft")
        .group_by(StudentProfile.department_id)
        .all()
    )
    verified_startups = _group_counts(
        db.query(Project.department_id, func.count(StartupProfile.id))
        .join(StartupProfile, StartupProfile.project_id == Project.id)
        .filter(
            Project.department_id.in_(dept_ids),
            Project.is_startup.is_(True),
            StartupProfile.registration_verified.is_(True),
        )
        .group_by(Project.department_id)
        .all()
    )

    projects = (
        db.query(
            Project.department_id,
            Project.status,
            Project.progress_percent,
            Project.incubation_status,
            Project.is_startup,
            Project.current_stage,
        )
        .filter(Project.department_id.in_(dept_ids))
        .all()
    )
    proj_by_dept: dict[uuid.UUID, list] = defaultdict(list)
    for row in projects:
        proj_by_dept[row[0]].append(row)
    progress_by_dept: dict[uuid.UUID, list[float]] = defaultdict(list)
    for row in projects:
        if row[2] is not None:
            progress_by_dept[row[0]].append(float(row[2]))

    grade_rows = (
        db.query(Project.department_id, Grade.percentage, Grade.letter_grade, Grade.status)
        .join(Project, Project.id == Grade.project_id)
        .filter(Project.department_id.in_(dept_ids))
        .all()
    )
    published_by_dept: dict[uuid.UUID, list[float]] = defaultdict(list)
    letters_by_dept: dict[uuid.UUID, Counter] = defaultdict(Counter)
    for dept_id, percentage, letter, status in grade_rows:
        if status in PUBLISHED_GRADE_STATUSES:
            if percentage is not None:
                published_by_dept[dept_id].append(float(percentage))
            if letter:
                letters_by_dept[dept_id][letter] += 1

    programmes_by_dept: dict[uuid.UUID, list] = defaultdict(list)
    if include_programmes:
        for prog in (
            db.query(AcademicProgramme)
            .filter(AcademicProgramme.department_id.in_(dept_ids))
            .order_by(AcademicProgramme.name.asc())
            .all()
        ):
            programmes_by_dept[prog.department_id].append(
                {"id": str(prog.id), "name": prog.name, "code": prog.code, "level": prog.level, "is_active": prog.is_active}
            )

    out: list[dict] = []
    for d in departments:
        rows = proj_by_dept.get(d.id, [])
        status_counts = Counter(r[1] for r in rows)
        progress_values = progress_by_dept.get(d.id, [])
        published = published_by_dept.get(d.id, [])
        metrics = {
            "id": str(d.id),
            "name": d.name,
            "code": d.code,
            "faculty": {"id": str(d.faculty.id), "name": d.faculty.name, "code": d.faculty.code} if d.faculty else None,
            "students": students_by_dept.get(d.id, 0),
            "staff": staff_by_dept.get(d.id, 0),
            "projects_total": len(rows),
            "projects_active": status_counts.get("active", 0),
            "projects_completed": status_counts.get("completed", 0) + status_counts.get("incubated", 0),
            "projects_incubating": sum(1 for r in rows if r[3] == "incubating"),
            "startups": sum(1 for r in rows if r[4]),
            "startups_verified": verified_startups.get(d.id, 0),
            "avg_progress": _avg(progress_values),
            "stage_approvals": stage_approvals.get(d.id, 0),
            "ideas_submitted": ideas_submitted.get(d.id, 0),
            "published_grades": len(published),
            "avg_published_percentage": _avg(published),
            "letter_distribution": dict(sorted(letters_by_dept.get(d.id, Counter()).items())),
        }
        if include_programmes:
            metrics["programmes"] = programmes_by_dept.get(d.id, [])
        out.append(metrics)
    return out


# =========================================================================== overview
def _month_keys(count: int = 12) -> list[str]:
    now = utcnow()
    keys: list[str] = []
    year, month = now.year, now.month
    for _ in range(count):
        keys.append(f"{year:04d}-{month:02d}")
        month -= 1
        if month == 0:
            month = 12
            year -= 1
    return list(reversed(keys))


def _overview_data(db: Session) -> dict:
    now = utcnow()
    since_30 = now - timedelta(days=30)
    since_trend = now - timedelta(days=400)

    total_users = db.query(func.count(User.id)).filter(User.deleted_at.is_(None)).scalar() or 0
    active_users = (
        db.query(func.count(User.id)).filter(User.deleted_at.is_(None), User.is_active.is_(True)).scalar() or 0
    )
    new_users_30 = (
        db.query(func.count(User.id))
        .filter(User.deleted_at.is_(None), User.created_at >= since_30)
        .scalar()
        or 0
    )
    role_rows = (
        db.query(Role.name, func.count(UserRole.user_id))
        .join(UserRole, UserRole.role_id == Role.id)
        .join(User, User.id == UserRole.user_id)
        .filter(User.is_active.is_(True), User.deleted_at.is_(None))
        .group_by(Role.name)
        .all()
    )
    role_counts = _group_counts(role_rows)
    students = (
        db.query(func.count(StudentProfile.id))
        .join(User, User.id == StudentProfile.user_id)
        .filter(StudentProfile.status == "active", User.is_active.is_(True), User.deleted_at.is_(None))
        .scalar()
        or 0
    )
    staff = (
        db.query(func.count(StaffProfile.id))
        .join(User, User.id == StaffProfile.user_id)
        .filter(User.is_active.is_(True), User.deleted_at.is_(None))
        .scalar()
        or 0
    )

    ideas_total = db.query(func.count(Idea.id)).scalar() or 0
    ideas_by_status = _group_counts(db.query(Idea.status, func.count(Idea.id)).group_by(Idea.status).all())

    project_rows = db.query(
        Project.id, Project.status, Project.current_stage, Project.department_id, Project.faculty_id,
        Project.progress_percent, Project.incubation_status, Project.is_startup, Project.created_at,
    ).all()
    projects_total = len(project_rows)
    project_status = Counter(r[1] for r in project_rows)
    dept_ids = {r[3] for r in project_rows}
    faculty_ids = {r[4] for r in project_rows}
    depts = {d.id: d.name for d in db.query(Department).filter(Department.id.in_(list(dept_ids))).all()} if dept_ids else {}
    faculties = {f.id: f.name for f in db.query(Faculty).filter(Faculty.id.in_(list(faculty_ids))).all()} if faculty_ids else {}
    dept_projects = Counter(r[3] for r in project_rows)
    faculty_projects = Counter(r[4] for r in project_rows)
    progress_values = [float(r[5]) for r in project_rows if r[5] is not None]
    stage_dist: dict[int, int] = Counter(r[2] for r in project_rows)
    startup_rows = db.query(StartupProfile.project_id, StartupProfile.registration_verified).all()
    verified_startups = sum(1 for r in startup_rows if r[1])

    stage_names = {
        t.stage_number: t.name
        for t in db.query(StageTemplate).order_by(StageTemplate.stage_number.asc()).all()
    }
    stage_rows = db.query(ProjectStage.stage_number, ProjectStage.status, func.count(ProjectStage.id)).group_by(
        ProjectStage.stage_number, ProjectStage.status
    ).all()
    pipeline_map: dict[int, Counter] = defaultdict(Counter)
    for stage_number, status, count in stage_rows:
        pipeline_map[stage_number][status] = int(count or 0)
    pipeline: list[dict] = []
    for number in range(1, 11):
        counts = pipeline_map.get(number, Counter())
        if not counts and number not in stage_names:
            continue
        pipeline.append(
            {
                "stage_number": number,
                "name": stage_names.get(number, f"Stage {number}"),
                "approved": counts.get("approved", 0),
                "active": counts.get("active", 0),
                "submitted": counts.get("submitted", 0),
                "revision_requested": counts.get("revision_requested", 0),
                "locked": counts.get("locked", 0),
            }
        )

    assessment_by_status = _group_counts(
        db.query(Assessment.status, func.count(Assessment.id)).group_by(Assessment.status).all()
    )
    ai_suggestions = (
        db.query(func.count(Assessment.id)).filter(Assessment.assessor_type == "ai").scalar() or 0
    )

    grade_rows_all = db.query(Grade.status, Grade.percentage, Grade.letter_grade, Grade.published_at).all()
    grade_by_status = Counter(r[0] for r in grade_rows_all)
    published_pcts = [float(r[1]) for r in grade_rows_all if r[0] in PUBLISHED_GRADE_STATUSES and r[1] is not None]
    letter_distribution = Counter(
        r[2] for r in grade_rows_all if r[0] in PUBLISHED_GRADE_STATUSES and r[2]
    )

    incubation_by_status = _group_counts(
        db.query(IncubationApplication.status, func.count(IncubationApplication.id))
        .group_by(IncubationApplication.status)
        .all()
    )
    funding_opps_active = (
        db.query(func.count(FundingOpportunity.id)).filter(FundingOpportunity.is_active.is_(True)).scalar() or 0
    )
    funding_by_status = _group_counts(
        db.query(FundingApplication.status, func.count(FundingApplication.id))
        .group_by(FundingApplication.status)
        .all()
    )
    sessions = db.query(MentorshipSession.status, MentorshipSession.scheduled_at).all()
    session_by_status = Counter(r[0] for r in sessions)
    upcoming_sessions = sum(
        1
        for r in sessions
        if r[0] in {"requested", "scheduled", "rescheduled"}
        and r[1] is not None
        and ensure_utc(r[1]) >= now
    )

    discussions = db.query(func.count(ProjectDiscussion.id)).scalar() or 0
    threads = db.query(func.count(MessageThread.id)).scalar() or 0
    messages = db.query(func.count(Message.id)).scalar() or 0

    library_total = db.query(func.count(LibraryResource.id)).scalar() or 0
    library_published = (
        db.query(func.count(LibraryResource.id)).filter(LibraryResource.is_published.is_(True)).scalar() or 0
    )
    library_chunks = db.query(func.count(LibraryChunk.id)).scalar() or 0

    passports = db.query(func.count(InnovationPassport.id)).scalar() or 0
    entries = db.query(func.count(PassportEntry.id)).scalar() or 0
    verified_entries = (
        db.query(func.count(PassportEntry.id)).filter(PassportEntry.verified.is_(True)).scalar() or 0
    )

    open_appeals = (
        db.query(func.count(GradeAppeal.id)).filter(GradeAppeal.status.in_(["submitted", "under_review"])).scalar()
        or 0
    )

    # ---- 12-month trends
    months = _month_keys(12)
    trends = {
        m: {"month": m, "projects_created": 0, "stages_approved": 0, "grades_published": 0, "ideas_submitted": 0}
        for m in months
    }
    for r in project_rows:
        if r[8] is not None:
            key = ensure_utc(r[8]).strftime("%Y-%m")
            if key in trends:
                trends[key]["projects_created"] += 1
    for (approved_at,) in db.query(ProjectStage.approved_at).filter(
        ProjectStage.approved_at.is_not(None), ProjectStage.approved_at >= since_trend
    ).all():
        key = ensure_utc(approved_at).strftime("%Y-%m")
        if key in trends:
            trends[key]["stages_approved"] += 1
    for row in grade_rows_all:
        if row[3] is not None:
            key = ensure_utc(row[3]).strftime("%Y-%m")
            if key in trends:
                trends[key]["grades_published"] += 1
    for (submitted_at,) in db.query(Idea.submitted_at).filter(
        Idea.submitted_at.is_not(None), Idea.submitted_at >= since_trend
    ).all():
        key = ensure_utc(submitted_at).strftime("%Y-%m")
        if key in trends:
            trends[key]["ideas_submitted"] += 1

    return {
        "generated_at": iso(now),
        "users": {
            "total": int(total_users),
            "active": int(active_users),
            "new_last_30_days": int(new_users_30),
            "students": int(students),
            "staff": int(staff),
            "by_role": [
                {"role": role, "label": ROLE_LABELS.get(role, role.replace("_", " ").title()), "count": role_counts.get(role, 0)}
                for role in ROLE_LABELS
            ],
        },
        "ideas": {"total": int(ideas_total), "by_status": ideas_by_status},
        "projects": {
            "total": int(projects_total),
            "by_status": dict(project_status),
            "by_stage": {str(n): int(stage_dist.get(n, 0)) for n in range(1, 11)},
            "by_department": [
                {"department_id": str(did), "name": depts.get(did, "Unknown"), "count": int(count)}
                for did, count in sorted(dept_projects.items(), key=lambda x: (-x[1], depts.get(x[0], "")))
            ],
            "by_faculty": [
                {"faculty_id": str(fid), "name": faculties.get(fid, "Unknown"), "count": int(count)}
                for fid, count in sorted(faculty_projects.items(), key=lambda x: (-x[1], faculties.get(x[0], "")))
            ],
            "avg_progress": _avg(progress_values),
            "startups": len(startup_rows),
            "verified_startups": int(verified_startups),
            "incubating": sum(1 for r in project_rows if r[6] == "incubating"),
        },
        "stages": {
            "approved": sum(c.get("approved", 0) for c in pipeline_map.values()),
            "revision_requested": sum(c.get("revision_requested", 0) for c in pipeline_map.values()),
            "pipeline": pipeline,
        },
        "assessments": {
            "total": sum(assessment_by_status.values()),
            "by_status": assessment_by_status,
            "ai_suggestions": int(ai_suggestions),
        },
        "grades": {
            "total": len(grade_rows_all),
            "by_status": dict(grade_by_status),
            "published": len(published_pcts),
            "avg_published_percentage": _avg(published_pcts),
            "letter_distribution": dict(sorted(letter_distribution.items())),
        },
        "incubation": {
            "applications_by_status": incubation_by_status,
            "funding_opportunities_active": int(funding_opps_active),
            "funding_applications_by_status": funding_by_status,
        },
        "mentorship": {
            "sessions_total": len(sessions),
            "by_status": dict(session_by_status),
            "upcoming": int(upcoming_sessions),
        },
        "collaboration": {
            "discussions": int(discussions),
            "threads": int(threads),
            "messages": int(messages),
        },
        "library": {
            "resources": int(library_total),
            "published": int(library_published),
            "chunks": int(library_chunks),
        },
        "passport": {
            "passports": int(passports),
            "entries": int(entries),
            "verified_entries": int(verified_entries),
        },
        "appeals": {"open": int(open_appeals)},
        "ai_usage": usage_summary(db, None, days=30),
        "trends": list(trends.values()),
    }


@router.get("/overview")
def analytics_overview(db: Session = Depends(get_db), user: User = Depends(require_perms("analytics:view_university"))):
    return _overview_data(db)


# =========================================================================== departments
@router.get("/departments")
def analytics_departments(
    faculty_id: str | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _require_dept_access(user)
    departments, scope = _scoped_departments(db, user, faculty_id=faculty_id)
    items = _department_metrics(db, departments)
    return {
        **scope,
        "generated_at": iso(utcnow()),
        "count": len(items),
        "items": items,
    }


@router.get("/departments/{department_id}")
def analytics_department_detail(
    department_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _require_dept_access(user)
    department = get_or_404(db, Department, department_id, "Department")
    mode, ids = dept_scope(db, user)
    if mode == "restricted" and department.id not in (ids or set()):
        raise forbidden("You can only view analytics for your assigned faculty or department.")
    metrics = _department_metrics(db, [department], include_programmes=True)[0]
    return {
        "scope": mode,
        "generated_at": iso(utcnow()),
        **metrics,
        "metrics": {k: v for k, v in metrics.items() if k != "programmes"},
    }


# =========================================================================== sessions
@router.get("/sessions")
def analytics_sessions(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_dept_access(user)
    mode, ids = dept_scope(db, user)
    restricted = mode == "restricted"
    allowed_ids = ids or set()
    if restricted and not allowed_ids:
        return {"scope": mode, "generated_at": iso(utcnow()), "count": 0, "items": []}

    sessions = db.query(AcademicSession).order_by(AcademicSession.start_date.desc()).all()

    # Students currently attached to each session (scoped)
    student_q = db.query(StudentProfile.current_session_id, func.count(StudentProfile.id)).join(
        User, User.id == StudentProfile.user_id
    ).filter(StudentProfile.current_session_id.is_not(None), User.is_active.is_(True), User.deleted_at.is_(None))
    if restricted:
        student_q = student_q.filter(StudentProfile.department_id.in_(list(allowed_ids)))
    students_by_session = _group_counts(student_q.group_by(StudentProfile.current_session_id).all())

    proj_q = db.query(Project.id, Project.department_id, Project.start_date, Project.completed_at, Project.status)
    if restricted:
        proj_q = proj_q.filter(Project.department_id.in_(list(allowed_ids)))
    project_rows = proj_q.all()

    grade_rows = db.query(
        Grade.semester_id, Grade.status, Grade.percentage, Grade.letter_grade
    ).join(Project, Project.id == Grade.project_id)
    if restricted:
        grade_rows = grade_rows.filter(Project.department_id.in_(list(allowed_ids)))
    grades_by_semester: dict[uuid.UUID, list] = defaultdict(list)
    for sem_id, status, pct, letter in grade_rows.all():
        grades_by_semester[sem_id].append((status, pct, letter))

    items: list[dict] = []
    for session in sessions:
        semesters = (
            db.query(Semester).filter(Semester.session_id == session.id).order_by(Semester.sequence.asc()).all()
        )
        session_grade_status: Counter = Counter()
        session_pcts: list[float] = []
        session_letters: Counter = Counter()
        sem_out: list[dict] = []
        for sem in semesters:
            rows = grades_by_semester.get(sem.id, [])
            status_counts = Counter(r[0] for r in rows)
            published_pcts = [float(r[1]) for r in rows if r[0] in PUBLISHED_GRADE_STATUSES and r[1] is not None]
            letters = Counter(r[2] for r in rows if r[0] in PUBLISHED_GRADE_STATUSES and r[2])
            for status, count in status_counts.items():
                session_grade_status[status] += count
            session_pcts.extend(published_pcts)
            session_letters.update(letters)
            sem_out.append(
                {
                    "id": str(sem.id),
                    "name": sem.name,
                    "sequence": sem.sequence,
                    "start_date": sem.start_date.isoformat() if sem.start_date else None,
                    "end_date": sem.end_date.isoformat() if sem.end_date else None,
                    "is_current": sem.is_current,
                    "is_locked": sem.is_locked,
                    "locked_at": iso(sem.locked_at),
                    "grades_total": len(rows),
                    "by_status": dict(status_counts),
                    "published_grades": len(published_pcts),
                    "avg_published_percentage": _avg(published_pcts),
                    "letter_distribution": dict(sorted(letters.items())),
                }
            )
        started = 0
        completed = 0
        for _pid, _dept_id, start_date, completed_at, status in project_rows:
            started_in_session = bool(
                start_date is not None and session.start_date and session.end_date
                and session.start_date <= start_date <= session.end_date
            )
            if started_in_session:
                started += 1
            if completed_at is not None and session.start_date and session.end_date:
                cdate = ensure_utc(completed_at).date()
                if session.start_date <= cdate <= session.end_date:
                    completed += 1
            elif status in CLOSED_PROJECT_STATUSES and started_in_session:
                completed += 1
        items.append(
            {
                "id": str(session.id),
                "name": session.name,
                "start_date": session.start_date.isoformat() if session.start_date else None,
                "end_date": session.end_date.isoformat() if session.end_date else None,
                "is_current": session.is_current,
                "status": session.status,
                "semester_count": len(semesters),
                "students": students_by_session.get(session.id, 0),
                "projects_started": started,
                "projects_completed": completed,
                "grades_total": sum(session_grade_status.values()),
                "by_status": dict(session_grade_status),
                "published_grades": len(session_pcts),
                "avg_published_percentage": _avg(session_pcts),
                "letter_distribution": dict(sorted(session_letters.items())),
                "semesters": sem_out,
            }
        )
    return {"scope": mode, "generated_at": iso(utcnow()), "count": len(items), "items": items}


# =========================================================================== supervisors
@router.get("/supervisors")
def analytics_supervisors(
    department_id: str | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _require_dept_access(user)
    mode, ids = dept_scope(db, user)
    allowed_ids = ids or set()
    target_department: Department | None = None
    if department_id:
        target_department = get_or_404(db, Department, department_id, "Department")
        if mode == "restricted" and target_department.id not in allowed_ids:
            raise forbidden("You can only view analytics for your assigned faculty or department.")
    if mode == "restricted" and not allowed_ids:
        return {"scope": mode, "generated_at": iso(utcnow()), "count": 0, "items": []}

    assignments = (
        db.query(SupervisorAssignment)
        .filter(SupervisorAssignment.is_active.is_(True))
        .all()
    )
    projects_map = {
        p.id: p for p in db.query(Project).filter(Project.id.in_({a.project_id for a in assignments})).all()
    } if assignments else {}

    by_supervisor: dict[uuid.UUID, set[uuid.UUID]] = defaultdict(set)
    for a in assignments:
        project = projects_map.get(a.project_id)
        if project is None:
            continue
        if mode == "restricted" and project.department_id not in allowed_ids:
            continue
        if target_department is not None and project.department_id != target_department.id:
            continue
        by_supervisor[a.supervisor_id].add(a.project_id)

    # Also include supervisors who have no active project assignment yet (within scope) is not useful; skip.
    items: list[dict] = []
    for sup_id, project_ids in by_supervisor.items():
        sup = db.get(User, sup_id)
        if sup is None or sup.deleted_at is not None:
            continue
        staff: StaffProfile | None = getattr(sup, "staff_profile", None)
        if mode == "restricted":
            # Only supervisors whose active supervised projects fall inside the
            # viewer's department/faculty scope are listed.
            if not project_ids:
                continue
        if target_department is not None:
            if not any(projects_map[pid].department_id == target_department.id for pid in project_ids):
                continue

        pending_reviews = 0
        member_ids: set[uuid.UUID] = set()
        for pid in project_ids:
            active_assignment_ids = [
                row[0]
                for row in db.query(Assignment.id)
                .filter(Assignment.project_id == pid, Assignment.is_active.is_(True))
                .all()
            ]
            latest = latest_submissions_map(db, pid)
            for aid in active_assignment_ids:
                sub = latest.get(aid)
                if sub is not None and sub.status == "submitted":
                    pending_reviews += 1
            for (uid,) in db.query(ProjectMember.user_id).filter(
                ProjectMember.project_id == pid, ProjectMember.is_active.is_(True)
            ).all():
                member_ids.add(uid)

        review_rows = (
            db.query(Submission.submitted_at, Submission.reviewed_at)
            .filter(Submission.reviewed_by == sup_id, Submission.reviewed_at.is_not(None))
            .all()
        )
        turnarounds = [
            (ensure_utc(reviewed) - ensure_utc(submitted)).total_seconds() / 3600.0
            for submitted, reviewed in review_rows
            if submitted is not None and reviewed is not None
        ]
        avg_turnaround = round(sum(turnarounds) / len(turnarounds), 2) if turnarounds else None

        stages_approved = (
            db.query(func.count(ProjectStage.id))
            .filter(ProjectStage.approved_by == sup_id, ProjectStage.status == "approved")
            .scalar()
            or 0
        )
        mentorship_total = db.query(func.count(MentorshipSession.id)).filter(
            MentorshipSession.mentor_id == sup_id
        ).scalar() or 0
        mentorship_completed = db.query(func.count(MentorshipSession.id)).filter(
            MentorshipSession.mentor_id == sup_id, MentorshipSession.status == "completed"
        ).scalar() or 0

        items.append(
            {
                "supervisor": user_brief(sup),
                "staff_profile": {
                    "staff_number": staff.staff_number if staff else None,
                    "title": staff.title if staff else None,
                    "department_id": str(staff.department_id) if staff and staff.department_id else None,
                    "department": staff.department.name if staff and staff.department else None,
                    "faculty_id": str(staff.faculty_id) if staff and staff.faculty_id else None,
                    "faculty": staff.faculty.name if staff and staff.faculty else None,
                },
                "supervised_projects": len(project_ids),
                "active_mentees": len(member_ids),
                "pending_reviews": pending_reviews,
                "reviews_completed": len([t for t in turnarounds]),
                "avg_review_turnaround_hours": avg_turnaround,
                "stages_approved": int(stages_approved),
                "mentorship_sessions_total": int(mentorship_total),
                "mentorship_sessions_completed": int(mentorship_completed),
            }
        )
    items.sort(key=lambda i: (-i["supervised_projects"], (i["supervisor"] or {}).get("full_name") or ""))
    return {"scope": mode, "generated_at": iso(utcnow()), "count": len(items), "items": items}


# =========================================================================== my summary
@router.get("/my-summary")
def my_summary(db: Session = Depends(get_db), user: User = Depends(require_perms("analytics:view_own"))):
    profile: StudentProfile | None = getattr(user, "student_profile", None)
    memberships = (
        db.query(ProjectMember)
        .filter(ProjectMember.user_id == user.id, ProjectMember.is_active.is_(True))
        .all()
    )
    project_items: list[dict] = []
    for m in memberships:
        project = db.get(Project, m.project_id)
        if project is None:
            continue
        active_assignments = (
            db.query(Assignment)
            .filter(Assignment.project_id == project.id, Assignment.is_active.is_(True))
            .all()
        )
        latest = latest_submissions_map(db, project.id)
        pending_required = 0
        for a in active_assignments:
            if not a.is_required:
                continue
            sub = latest.get(a.id)
            if sub is None or sub.status in {"revision_requested", "rejected"}:
                pending_required += 1
        stages = project.stages or []
        approved_stages = sum(1 for s in stages if s.status == "approved")
        pending_milestones = (
            db.query(func.count(Milestone.id))
            .filter(Milestone.project_id == project.id, Milestone.status.notin_(["approved"]))
            .scalar()
            or 0
        )
        project_items.append(
            {
                "project": project_brief(project),
                "role": m.role,
                "joined_at": iso(m.joined_at),
                "current_stage_name": next(
                    (s.name for s in stages if s.stage_number == project.current_stage), None
                ),
                "stages_approved": approved_stages,
                "stages_total": len(stages),
                "pending_required_assignments": pending_required,
                "pending_milestones": int(pending_milestones),
            }
        )

    grades = (
        db.query(Grade)
        .filter(Grade.student_id == user.id, Grade.status.in_(list(PUBLISHED_GRADE_STATUSES)))
        .order_by(Grade.published_at.desc().nullslast(), Grade.created_at.desc())
        .all()
    )
    pcts = [float(g.percentage) for g in grades if g.percentage is not None]
    passport = db.query(InnovationPassport).filter(InnovationPassport.student_id == user.id).first()
    passport_summary = None
    if passport is not None:
        entries = passport.entries or []
        passport_summary = {
            "passport_number": passport.passport_number,
            "visibility": passport.visibility,
            "entries_total": len(entries),
            "verified_entries": sum(1 for e in entries if e.verified),
            "share_token": passport.share_token,
        }

    return {
        "generated_at": iso(utcnow()),
        "user": user_brief(user),
        "student": student_scope(profile),
        "projects_count": len(project_items),
        "projects": project_items,
        "published_grades_count": len(grades),
        "average_published_percentage": _avg(pcts),
        "grades": [grade_out(g) for g in grades],
        "passport": passport_summary,
        "ai_usage": usage_summary(db, user.id, days=30),
    }


# =========================================================================== export helpers
def _overview_export_rows(data: dict) -> list[list[str]]:
    def val(v):
        if v is None:
            return ""
        if isinstance(v, float):
            return f"{v:.2f}"
        return str(v)

    users = data["users"]
    projects = data["projects"]
    grades = data["grades"]
    rows: list[list[str]] = [
        ["Users", "Total users", val(users["total"])],
        ["Users", "Active users", val(users["active"])],
        ["Users", "New users (last 30 days)", val(users["new_last_30_days"])],
        ["Users", "Active students", val(users["students"])],
        ["Users", "Staff", val(users["staff"])],
    ]
    for r in users["by_role"]:
        rows.append(["Users", f"Role: {r['label']}", val(r["count"])])
    rows.extend(
        [
            ["Ideas & projects", "Ideas total", val(data["ideas"]["total"])],
            ["Ideas & projects", "Projects total", val(projects["total"])],
            ["Ideas & projects", "Projects active", val(projects["by_status"].get("active", 0))],
            ["Ideas & projects", "Projects completed", val(projects["by_status"].get("completed", 0))],
            ["Ideas & projects", "Projects incubating", val(projects["incubating"])],
            ["Ideas & projects", "Startups", val(projects["startups"])],
            ["Ideas & projects", "Verified startups", val(projects["verified_startups"])],
            ["Ideas & projects", "Average project progress %", val(projects["avg_progress"])],
            ["Development engine", "Stages approved", val(data["stages"]["approved"])],
            ["Development engine", "Stages in revision", val(data["stages"]["revision_requested"])],
            ["Assessment", "Assessments total", val(data["assessments"]["total"])],
            ["Assessment", "AI suggestions (non-official)", val(data["assessments"]["ai_suggestions"])],
            ["Assessment", "Grades total", val(grades["total"])],
            ["Assessment", "Published grades", val(grades["published"])],
            ["Assessment", "Average published grade %", val(grades["avg_published_percentage"])],
        ]
    )
    for r in data["stages"]["pipeline"]:
        rows.append(
            ["Stage pipeline", f"Stage {r['stage_number']} — {r['name']} approved", val(r["approved"])]
        )
    rows.extend(
        [
            ["Incubation", "Active funding opportunities", val(data["incubation"]["funding_opportunities_active"])],
            ["Mentorship", "Mentorship sessions total", val(data["mentorship"]["sessions_total"])],
            ["Mentorship", "Upcoming mentorship sessions", val(data["mentorship"]["upcoming"])],
            ["Library", "Library resources", val(data["library"]["resources"])],
            ["Innovation Passport", "Issued passports", val(data["passport"]["passports"])],
            ["Innovation Passport", "Verified entries", val(data["passport"]["verified_entries"])],
        ]
    )
    for t in data["trends"]:
        rows.append(
            [
                "Monthly trend",
                f"{t['month']} projects created / stages approved / grades published",
                f"{t['projects_created']} / {t['stages_approved']} / {t['grades_published']}",
            ]
        )
    return rows


def _department_export_table(items: list[dict]) -> tuple[list[str], list[list[str]]]:
    headers = [
        "Department", "Code", "Faculty", "Students", "Staff", "Projects", "Active", "Completed",
        "Incubating", "Startups", "Verified startups", "Stage approvals", "Avg progress %",
        "Published grades", "Avg grade %", "Ideas submitted",
    ]

    def pct(v):
        return "" if v is None else f"{v:.2f}"

    rows = []
    for d in items:
        rows.append(
            [
                d["name"], d["code"], d["faculty"]["name"] if d["faculty"] else "",
                str(d["students"]), str(d["staff"]), str(d["projects_total"]), str(d["projects_active"]),
                str(d["projects_completed"]), str(d["projects_incubating"]), str(d["startups"]),
                str(d["startups_verified"]), str(d["stage_approvals"]), pct(d["avg_progress"]),
                str(d["published_grades"]), pct(d["avg_published_percentage"]), str(d["ideas_submitted"]),
            ]
        )
    return headers, rows


def _grade_export_table(db: Session, dept_ids: set[uuid.UUID] | None) -> tuple[list[str], list[list[str]]]:
    q = db.query(Grade).order_by(Grade.created_at.asc())
    if dept_ids is not None:
        if not dept_ids:
            q = q.filter(False)
        else:
            q = q.filter(Grade.project.has(Project.department_id.in_(list(dept_ids))))
    headers = [
        "Student", "Matric number", "Department", "Programme", "Project code", "Project title",
        "Academic session", "Semester", "Percentage", "Letter grade", "Grade point", "Status",
        "Published at",
    ]
    rows: list[list[str]] = []
    for g in q.all():
        project = g.project
        student = g.student
        profile: StudentProfile | None = getattr(student, "student_profile", None) if student else None
        session_name = ""
        if g.semester is not None and g.semester.session is not None:
            session_name = g.semester.session.name
        elif profile is not None and profile.current_session is not None:
            session_name = profile.current_session.name
        rows.append(
            [
                student.full_name if student else "",
                profile.matric_number if profile else "",
                project.department.name if project and project.department else "",
                profile.programme.name if profile and profile.programme else "",
                project.project_code if project else "",
                project.title if project else "",
                session_name,
                g.semester.name if g.semester else "",
                "" if g.percentage is None else f"{g.percentage:.2f}",
                g.letter_grade or "",
                "" if g.grade_point is None else f"{g.grade_point:.2f}",
                g.status,
                iso(g.published_at) or "",
            ]
        )
    return headers, rows


def _csv_bytes(headers: list[str], rows: list[list[str]]) -> bytes:
    buf = io.StringIO(newline="")
    writer = csv.writer(buf, lineterminator="\r\n")
    writer.writerow(headers)
    for row in rows:
        writer.writerow(row)
    return buf.getvalue().encode("utf-8-sig")


def _xlsx_bytes(sheet_title: str, headers: list[str], rows: list[list[str]]) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    wb = Workbook()
    ws = wb.active
    ws.title = sheet_title[:31] or "Report"
    ws.append(headers)
    header_fill = PatternFill("solid", fgColor="0B1F3A")
    for cell in ws[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = header_fill
        cell.alignment = Alignment(vertical="center", wrap_text=True)
    for row in rows:
        ws.append([_cell_value(v) for v in row])
    ws.freeze_panes = "A2"
    if headers and rows:
        ws.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{len(rows) + 1}"
    widths = [len(str(h)) for h in headers]
    for row in rows[:250]:
        for i, value in enumerate(row):
            if i < len(widths):
                widths[i] = max(widths[i], min(60, len(str(value))))
    for i, width in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = max(10, min(60, width + 2))
    stream = io.BytesIO()
    wb.save(stream)
    return stream.getvalue()


def _cell_value(value):
    if value is None:
        return ""
    if isinstance(value, (int, float)):
        return value
    text = str(value)
    if len(text) > 30 and text.replace(".", "", 1).lstrip("-").isdigit():
        try:
            return float(text)
        except ValueError:
            return text
    return text


def _pdf_bytes(title: str, subtitle: str, headers: list[str], rows: list[list[str]], *, landscape_mode: bool = True) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    stream = io.BytesIO()
    pagesize = landscape(A4) if landscape_mode else A4
    doc = SimpleDocTemplate(
        stream, pagesize=pagesize, leftMargin=12 * mm, rightMargin=12 * mm, topMargin=12 * mm, bottomMargin=12 * mm,
        title=title, author="AUST Innovation & Startup Development Ecosystem",
    )
    styles = getSampleStyleSheet()
    cell_style = ParagraphStyle(
        "CellStyle", parent=styles["Normal"], fontName="Helvetica", fontSize=7.2, leading=9,
    )
    header_style = ParagraphStyle(
        "HeaderStyle", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=7.4, leading=9,
        textColor=colors.white,
    )
    story = [
        Paragraph(xml_escape(title), ParagraphStyle("TitleStyle", parent=styles["Title"], fontSize=15, leading=19, alignment=0)),
        Paragraph(xml_escape(subtitle), ParagraphStyle("SubStyle", parent=styles["Normal"], fontSize=8.5, leading=11, textColor=colors.HexColor("#475569"))),
        Spacer(1, 6 * mm),
    ]
    max_rows = 600
    display_rows = rows[:max_rows]
    data = [[Paragraph(xml_escape(str(h)), header_style) for h in headers]]
    for row in display_rows:
        data.append([Paragraph(xml_escape("" if v is None else str(v)), cell_style) for v in row])
    if not display_rows:
        data.append([Paragraph("No data available.", cell_style)] + [Paragraph("", cell_style) for _ in headers[1:]])
    available = pagesize[0] - 24 * mm
    ncols = max(1, len(headers))
    col_widths = [available / ncols] * ncols
    table = Table(data, colWidths=col_widths, repeatRows=1)
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0B1F3A")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#CBD5E1")),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F1F5F9")]),
                ("LEFTPADDING", (0, 0), (-1, -1), 3),
                ("RIGHTPADDING", (0, 0), (-1, -1), 3),
                ("TOPPADDING", (0, 0), (-1, -1), 2.5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 2.5),
            ]
        )
    )
    story.append(table)
    if len(rows) > max_rows:
        story.append(Spacer(1, 3 * mm))
        story.append(
            Paragraph(
                f"Showing the first {max_rows} of {len(rows)} rows. Export CSV or Excel for the complete dataset.",
                ParagraphStyle("NoteStyle", parent=styles["Normal"], fontSize=8, textColor=colors.HexColor("#B91C1C")),
            )
        )
    doc.build(story)
    return stream.getvalue()


# =========================================================================== export endpoint
@router.get("/export")
def analytics_export(
    request: Request,
    report: str = Query("overview", pattern="^(overview|departments|grades)$"),
    format: str = Query("csv", pattern="^(csv|xlsx|pdf)$"),
    faculty_id: str | None = None,
    department_id: str | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_perms("analytics:export")),
):
    generated_at = utcnow()
    stamp = generated_at.strftime("%Y%m%d-%H%M%S")
    base_name = f"aust-{report}-{stamp}"

    if report == "overview":
        _require_university_access(user)
        data = _overview_data(db)
        table_rows = _overview_export_rows(data)
        headers = ["Section", "Metric", "Value"]
        title = "AUST Innovation & Startup Development Ecosystem — University Overview"
        sheet = "Overview"
        subtitle = f"University-wide analytics generated {iso(generated_at)}"
    elif report == "departments":
        _require_dept_access(user)
        mode, ids = dept_scope(db, user)
        q = db.query(Department)
        if mode == "restricted":
            if not ids:
                q = q.filter(False)
            else:
                q = q.filter(Department.id.in_(list(ids)))
        if faculty_id:
            fac_id = parse_uuid(faculty_id, "Faculty")
            if db.get(Faculty, fac_id) is None:
                from app.core.errors import not_found

                raise not_found("Faculty")
            q = q.filter(Department.faculty_id == fac_id)
        if department_id:
            dept = get_or_404(db, Department, department_id, "Department")
            if mode == "restricted" and dept.id not in (ids or set()):
                raise forbidden("You can only export analytics for your assigned faculty or department.")
            q = q.filter(Department.id == dept.id)
        departments = q.order_by(Department.name.asc()).all()
        items = _department_metrics(db, departments)
        headers, table_rows = _department_export_table(items)
        title = "AUST Innovation & Startup Development Ecosystem — Departmental Analytics"
        sheet = "Departments"
        subtitle = f"Generated {iso(generated_at)} · scope: {mode}"
    else:  # grades
        if not has_perm(user, "assessments:view_all"):
            raise forbidden("Exporting grades requires the assessments:view_all permission.")
        _require_dept_access(user)
        mode, ids = dept_scope(db, user)
        dept_filter = ids if mode == "restricted" else None
        if department_id:
            dept = get_or_404(db, Department, department_id, "Department")
            if mode == "restricted" and dept.id not in (ids or set()):
                raise forbidden("You can only export analytics for your assigned faculty or department.")
            dept_filter = {dept.id}
        headers, table_rows = _grade_export_table(db, dept_filter)
        title = "AUST Innovation & Startup Development Ecosystem — Assessment & Grades Report"
        sheet = "Grades"
        subtitle = f"Generated {iso(generated_at)} · scope: {mode}"

    if format == "csv":
        content = _csv_bytes(headers, table_rows)
        media_type = "text/csv; charset=utf-8"
        extension = "csv"
    elif format == "xlsx":
        content = _xlsx_bytes(sheet, headers, table_rows)
        media_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        extension = "xlsx"
    else:
        content = _pdf_bytes(title, subtitle, headers, table_rows, landscape_mode=True)
        media_type = "application/pdf"
        extension = "pdf"

    record_audit(
        db, user, "analytics.exported", "report", f"{report}:{format}",
        {"report": report, "format": format, "rows": len(table_rows)}, request,
    )
    db.commit()
    filename = f"{base_name}.{extension}"
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )
