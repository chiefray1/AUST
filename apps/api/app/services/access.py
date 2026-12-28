from __future__ import annotations

import uuid

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.constants import RoleName
from app.core.errors import AppError
from app.core.permissions import expand_permissions, has_perm, role_names
from app.core.settings_service import get_bool
from app.models.projects import Project, ProjectMember
from app.models.university import MentorAssignment, StaffProfile, SupervisorAssignment


def _pid(project_id) -> uuid.UUID:
    if isinstance(project_id, uuid.UUID):
        return project_id
    try:
        return uuid.UUID(str(project_id))
    except ValueError:
        raise AppError(404, "project_not_found", "Project not found.")


def member_project_ids(db: Session, user_id: uuid.UUID) -> set[uuid.UUID]:
    rows = db.execute(
        select(ProjectMember.project_id).where(ProjectMember.user_id == user_id, ProjectMember.is_active.is_(True))
    ).scalars().all()
    return set(rows)


def supervised_project_ids(db: Session, user_id: uuid.UUID) -> set[uuid.UUID]:
    sup = db.execute(
        select(SupervisorAssignment.project_id).where(
            SupervisorAssignment.supervisor_id == user_id, SupervisorAssignment.is_active.is_(True)
        )
    ).scalars().all()
    men = db.execute(
        select(MentorAssignment.project_id).where(
            MentorAssignment.mentor_id == user_id, MentorAssignment.is_active.is_(True)
        )
    ).scalars().all()
    return set(sup) | set(men)


def panel_project_ids(db: Session) -> set[uuid.UUID]:
    rows = db.execute(
        select(Project.id).where(or_(Project.current_stage >= 8, Project.status.in_(["completed", "incubating"])))
    ).scalars().all()
    return set(rows)


def accessible_project_ids(db: Session, user) -> set[uuid.UUID] | None:
    """Return None when the user can view every project, otherwise the explicit set."""
    perms = expand_permissions(user)
    if "*" in perms:
        return None
    if "projects:view_all" in perms:
        if RoleName.UNIVERSITY_MANAGEMENT in role_names(user) and not get_bool(db, "privacy.management_can_view_projects"):
            return set()
        return None
    ids: set[uuid.UUID] = set()
    if "projects:view_panel" in perms:
        ids |= panel_project_ids(db)
    if "projects:view_faculty" in perms:
        staff = getattr(user, "staff_profile", None)
        if staff is not None and staff.faculty_id is not None:
            rows = db.execute(select(Project.id).where(Project.faculty_id == staff.faculty_id)).scalars().all()
            ids |= set(rows)
    if "projects:view_assigned" in perms:
        ids |= supervised_project_ids(db, user.id)
    if "projects:view_own" in perms:
        ids |= member_project_ids(db, user.id)
    return ids


def is_member(db: Session, user, project_id: uuid.UUID) -> bool:
    row = db.execute(
        select(ProjectMember.id).where(
            ProjectMember.project_id == project_id, ProjectMember.user_id == user.id, ProjectMember.is_active.is_(True)
        )
    ).first()
    return row is not None


def is_supervisor(db: Session, user, project_id: uuid.UUID) -> bool:
    row = db.execute(
        select(SupervisorAssignment.id).where(
            SupervisorAssignment.project_id == project_id,
            SupervisorAssignment.supervisor_id == user.id,
            SupervisorAssignment.is_active.is_(True),
        )
    ).first()
    return row is not None


def is_mentor(db: Session, user, project_id: uuid.UUID) -> bool:
    row = db.execute(
        select(MentorAssignment.id).where(
            MentorAssignment.project_id == project_id,
            MentorAssignment.mentor_id == user.id,
            MentorAssignment.is_active.is_(True),
        )
    ).first()
    return row is not None


def is_chancellor(user) -> bool:
    return RoleName.IDEA_CHANCELLOR in role_names(user) or RoleName.SUPER_ADMIN in role_names(user)


def can_view_project(db: Session, user, project: Project) -> bool:
    perms = expand_permissions(user)
    if "*" in perms:
        return True
    if "projects:view_all" in perms:
        if RoleName.UNIVERSITY_MANAGEMENT in role_names(user) and not get_bool(db, "privacy.management_can_view_projects"):
            return False
        return True
    if "projects:view_faculty" in perms:
        staff = getattr(user, "staff_profile", None)
        if staff is not None and staff.faculty_id is not None and project.faculty_id == staff.faculty_id:
            return True
    if "projects:view_panel" in perms and (project.current_stage >= 8 or project.status in {"completed", "incubating"}):
        return True
    if ("projects:view_assigned" in perms or "projects:view_own" in perms) and (
        is_supervisor(db, user, project.id) or is_mentor(db, user, project.id) or is_member(db, user, project.id)
    ):
        return True
    return False


def get_project(db: Session, user, project_id) -> Project:
    pid = _pid(project_id)
    project = db.get(Project, pid)
    if project is None or not can_view_project(db, user, project):
        raise AppError(404, "project_not_found", "Project not found.")
    return project


def get_project_for_staff(db: Session, user, project_id) -> Project:
    """Project access without student membership requirement (any authorized viewer)."""
    return get_project(db, user, project_id)


def can_review_project(db: Session, user, project: Project) -> bool:
    return has_perm(user, "projects:review") and can_view_project(db, user, project)


def can_approve_milestones(db: Session, user, project: Project) -> bool:
    return has_perm(user, "projects:approve_milestone") and can_view_project(db, user, project)


def can_view_ai(db: Session, user, project: Project) -> bool:
    """Students see their own conversations; supervisors/chancellor/faculty admins may inspect."""
    if is_member(db, user, project.id):
        return True
    return has_perm(user, "ai:view_conversations") and can_view_project(db, user, project)


def can_view_document(db: Session, user, doc) -> bool:
    from app.core.storage import get_storage
    from app.models.development import Document

    if doc.deleted_at is not None:
        return False
    perms = expand_permissions(user)
    if "*" in perms:
        return True
    if doc.owner_id == user.id or doc.uploaded_by == user.id:
        return True
    if doc.project_id is None:
        return "documents:view_all" in perms
    project = db.get(Project, doc.project_id)
    if project is None or not can_view_project(db, user, project):
        return False
    if doc.visibility == "private":
        return False
    roles = set(role_names(user))
    supervisor = is_supervisor(db, user, project.id)
    mentor = is_mentor(db, user, project.id)
    chancellor_staff = bool(roles & {RoleName.SUPER_ADMIN, RoleName.IDEA_CHANCELLOR, RoleName.FACULTY_ADMIN})
    if doc.visibility == "team":
        return supervisor or mentor or is_member(db, user, project.id) or chancellor_staff
    if doc.visibility == "supervisors":
        return supervisor or chancellor_staff or "documents:view_all" in perms
    if doc.visibility == "university":
        return (not mentor or supervisor) and (
            "documents:view_all" in perms or supervisor or chancellor_staff or is_member(db, user, project.id)
        )
    return False


def can_view_grade(db: Session, user, grade) -> bool:
    if grade.student_id == user.id:
        return True
    project = db.get(Project, grade.project_id)
    if project is None or not can_view_project(db, user, project):
        return False
    if has_perm(user, "assessments:view_all"):
        return True
    return is_supervisor(db, user, project.id) and has_perm(user, "assessments:grade_supervisor")


def supervisor_user_ids(db: Session, project_id: uuid.UUID) -> list[uuid.UUID]:
    rows = db.execute(
        select(SupervisorAssignment.supervisor_id).where(
            SupervisorAssignment.project_id == project_id, SupervisorAssignment.is_active.is_(True)
        )
    ).scalars().all()
    return list(rows)


def mentor_user_ids(db: Session, project_id: uuid.UUID) -> list[uuid.UUID]:
    rows = db.execute(
        select(MentorAssignment.mentor_id).where(
            MentorAssignment.project_id == project_id, MentorAssignment.is_active.is_(True)
        )
    ).scalars().all()
    return list(rows)


def member_user_ids(db: Session, project_id: uuid.UUID) -> list[uuid.UUID]:
    rows = db.execute(
        select(ProjectMember.user_id).where(
            ProjectMember.project_id == project_id, ProjectMember.is_active.is_(True)
        )
    ).scalars().all()
    return list(rows)


def department_supervisor_ids(db: Session, department_id: uuid.UUID) -> list[uuid.UUID]:
    from app.models.auth import User, UserRole, Role

    rows = db.execute(
        select(User.id)
        .join(UserRole, UserRole.user_id == User.id)
        .join(Role, Role.id == UserRole.role_id)
        .join(StaffProfile, StaffProfile.user_id == User.id)
        .where(
            Role.name == RoleName.DEPARTMENTAL_SUPERVISOR,
            StaffProfile.department_id == department_id,
            User.is_active.is_(True),
            User.deleted_at.is_(None),
        )
    ).scalars().all()
    return list(set(rows))


def chancellor_ids(db: Session) -> list[uuid.UUID]:
    from app.models.auth import User, UserRole, Role

    rows = db.execute(
        select(User.id)
        .join(UserRole, UserRole.user_id == User.id)
        .join(Role, Role.id == UserRole.role_id)
        .where(Role.name == RoleName.IDEA_CHANCELLOR, User.is_active.is_(True))
    ).scalars().all()
    return list(set(rows))


def role_user_ids(db: Session, role_name: str) -> list[uuid.UUID]:
    from app.models.auth import User, UserRole, Role

    rows = db.execute(
        select(User.id)
        .join(UserRole, UserRole.user_id == User.id)
        .join(Role, Role.id == UserRole.role_id)
        .where(Role.name == role_name, User.is_active.is_(True), User.deleted_at.is_(None))
    ).scalars().all()
    return list(set(rows))
