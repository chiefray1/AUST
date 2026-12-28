from __future__ import annotations

import csv
import io
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Query, Request, UploadFile
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.api.serializers import user_public
from app.api.utils import get_or_404, page_params, paginate
from app.core.audit import record_audit
from app.core.constants import ROLE_LABELS, RoleName
from app.core.deps import get_current_user, get_db, require_perms
from app.core.errors import AppError, conflict, forbidden, not_found, unprocessable
from app.core.permissions import PERMISSIONS, has_perm, role_names
from app.core.security import hash_password, validate_password_strength
from app.core.settings_service import get_bool, get_setting
from app.core.storage import read_upload_limited
from app.core.utils import new_token, utcnow
from app.models.auth import PasswordResetToken, Permission, RefreshToken, Role, User, UserRole
from app.models.university import AcademicProgramme, Department, StaffProfile, StudentProfile
from app.services import notifications as notify_svc
from app.services.passport_service import ensure_passport

router = APIRouter()


class UserCreateRequest(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=2, max_length=200)
    password: str | None = Field(default=None, min_length=8, max_length=128)
    phone: str | None = None
    roles: list[str] = Field(default_factory=list)
    is_active: bool = True
    # Student profile
    matric_number: str | None = None
    programme_id: uuid.UUID | None = None
    level: str | None = None
    admission_year: int | None = None
    # Staff profile
    staff_number: str | None = None
    department_id: uuid.UUID | None = None
    title: str | None = None
    specializations: list[str] | None = None


class UserUpdateRequest(BaseModel):
    full_name: str | None = None
    phone: str | None = None
    email: EmailStr | None = None
    is_active: bool | None = None
    is_verified: bool | None = None
    title: str | None = None
    specializations: list[str] | None = None
    level: str | None = None
    admission_year: int | None = None
    programme_id: uuid.UUID | None = None
    department_id: uuid.UUID | None = None


class RolesRequest(BaseModel):
    roles: list[str]


class ResetPasswordRequest(BaseModel):
    new_password: str | None = None


def _is_super_admin(user: User) -> bool:
    return RoleName.SUPER_ADMIN in role_names(user)


def _guard_super_admin_target(target: User, actor: User) -> None:
    if _is_super_admin(target) and not _is_super_admin(actor):
        raise forbidden("Only a super administrator can modify a super administrator account.")


def _assign_roles(db: Session, user: User, role_names_list: list[str], actor: User):
    valid = {r.name: r for r in db.query(Role).all()}
    desired = set()
    for name in role_names_list:
        if name not in valid:
            raise unprocessable(f"Unknown role '{name}'.", "invalid_role")
        desired.add(name)
    if RoleName.SUPER_ADMIN in desired and not _is_super_admin(actor):
        raise forbidden("Only a super administrator can assign the super administrator role.")
    existing = {r.name: r for r in db.query(Role).join(UserRole, UserRole.role_id == Role.id).filter(UserRole.user_id == user.id).all()}
    for name in desired - set(existing.keys()):
        db.add(UserRole(user_id=user.id, role_id=valid[name].id, assigned_by=actor.id if actor else None))
    if actor is not None:
        for name in set(existing.keys()) - desired:
            db.query(UserRole).filter(UserRole.user_id == user.id, UserRole.role_id == existing[name].id).delete(synchronize_session=False)
    db.flush()
    db.expire(user, ["roles"])


@router.get("/users")
def list_users(
    search: str | None = None,
    role: str | None = None,
    is_active: bool | None = None,
    page_data: tuple[int, int] = Depends(page_params),
    db: Session = Depends(get_db),
    user: User = Depends(require_perms("users:manage")),
):
    page, page_size = page_data
    q = db.query(User).filter(User.deleted_at.is_(None))
    if search:
        like = f"%{search.strip()}%"
        q = q.filter(or_(User.full_name.ilike(like), User.email.ilike(like)))
    if role:
        q = q.join(UserRole, UserRole.user_id == User.id).join(Role, Role.id == UserRole.role_id).filter(Role.name == role)
    if is_active is not None:
        q = q.filter(User.is_active.is_(is_active))
    return paginate(q.order_by(User.created_at.desc()), page, page_size, user_public)


@router.post("/users", status_code=201)
def create_user(
    payload: UserCreateRequest,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_perms("users:manage")),
):
    email = payload.email.lower().strip()
    if db.query(User).filter(User.email == email).first() is not None:
        raise conflict("An account with this email already exists.", "email_taken")
    temp_password = None
    password = payload.password
    if not password:
        temp_password = f"Aust-{new_token(6)}!7"
        password = temp_password
    validate_password_strength(password)
    roles_in = list(payload.roles or [])
    if not roles_in:
        roles_in = [RoleName.STUDENT] if payload.matric_number or payload.programme_id else []
    if not roles_in:
        raise unprocessable("Assign at least one role to the new user.", "roles_required")
    user = User(email=email, password_hash=hash_password(password), full_name=payload.full_name.strip(), phone=payload.phone,
                is_active=payload.is_active, is_verified=True)
    db.add(user)
    db.flush()
    _assign_roles(db, user, roles_in, actor)
    if payload.programme_id is not None or payload.matric_number:
        if not payload.programme_id or not payload.matric_number:
            raise unprocessable("Student accounts require both matric_number and programme_id.", "student_profile_incomplete")
        programme = get_or_404(db, AcademicProgramme, payload.programme_id, "Programme")
        matric = payload.matric_number.strip().upper()
        if db.query(StudentProfile).filter(StudentProfile.matric_number == matric).first() is not None:
            raise conflict("This matriculation number is already registered.", "matric_taken")
        sid = get_setting(db, "academic.current_session_id")
        try:
            sid = uuid.UUID(str(sid)) if sid else None
        except ValueError:
            sid = None
        dept = programme.department
        db.add(StudentProfile(
            user_id=user.id, matric_number=matric, programme_id=programme.id, department_id=dept.id, faculty_id=dept.faculty_id,
            level=payload.level or "undergraduate", admission_year=payload.admission_year or utcnow().year,
            current_session_id=sid, status="active",
        ))
        ensure_passport(db, user.id)
    if payload.staff_number or payload.title or payload.specializations:
        if not payload.staff_number:
            payload.staff_number = f"STF-{utcnow().year}-{uuid.uuid4().hex[:6].upper()}"
        if db.query(StaffProfile).filter(StaffProfile.staff_number == payload.staff_number).first() is not None:
            raise conflict("This staff number is already registered.", "staff_number_taken")
        dept = db.get(Department, payload.department_id) if payload.department_id else None
        db.add(StaffProfile(
            user_id=user.id, staff_number=payload.staff_number, department_id=dept.id if dept else None,
            faculty_id=dept.faculty_id if dept else None, title=payload.title, specializations=payload.specializations or [],
        ))
    record_audit(db, actor, "admin.user_created", "user", user.id, {"email": email, "roles": roles_in}, request)
    db.commit()
    db.refresh(user)
    out = user_public(user)
    if temp_password:
        out["temporary_password"] = temp_password
    return out


@router.get("/directory/users")
def directory_users(
    role: str | None = None,
    q: str | None = None,
    limit: int = Query(50, ge=1, le=100),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Minimal user directory for staff workflows (assignments, reviews, credential issuing).

    Only exposes name/email/role/affiliation for active accounts; students and mentors cannot list it.
    """
    if not (
        has_perm(user, "users:manage")
        or has_perm(user, "projects:review")
        or has_perm(user, "projects:manage_assignments")
        or has_perm(user, "passport:issue")
        or has_perm(user, "incubation:review")
    ):
        raise forbidden("You do not have permission to browse the user directory.")
    query = db.query(User).filter(User.deleted_at.is_(None), User.is_active.is_(True))
    if role:
        query = query.join(UserRole, UserRole.user_id == User.id).join(Role, Role.id == UserRole.role_id).filter(Role.name == role)
    if q and q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(or_(User.full_name.ilike(like), User.email.ilike(like)))
    rows = query.order_by(User.full_name).limit(limit).all()
    items = []
    for u in rows:
        profile = getattr(u, "staff_profile", None) or getattr(u, "student_profile", None)
        dept = getattr(profile, "department", None) if profile else None
        fac = getattr(profile, "faculty", None) if profile else None
        items.append({
            "id": str(u.id),
            "full_name": u.full_name,
            "email": u.email,
            "role": (role_names(u) or [None])[0],
            "role_names": role_names(u),
            "department": dept.name if dept else None,
            "faculty": fac.name if fac else None,
        })
    return items


@router.get("/users/import/template")
def import_template(user: User = Depends(require_perms("users:manage"))):
    from fastapi.responses import Response

    content = (
        "kind,email,full_name,matric_or_staff_number,programme_or_department_code,level,title,roles,phone\n"
        "student,student1@example.edu.ng,Jane Student,AUST/2026/0001,CSC-UG,undergraduate,,student,+2348000000000\n"
        "staff,staff1@example.edu.ng,Dr. John Staff,AUST-STF-001,CSC,postgraduate,Lecturer,departmental_supervisor,+2348000000001\n"
    )
    return Response(content=content, media_type="text/csv", headers={"Content-Disposition": "attachment; filename=aust_user_import_template.csv"})


@router.post("/users/import")
async def import_users(
    request: Request,
    kind: str = Form("student"),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    actor: User = Depends(require_perms("users:manage")),
):
    if kind not in {"student", "staff"}:
        raise unprocessable("Import kind must be 'student' or 'staff'.", "invalid_import_kind")
    raw = read_upload_limited(file, 5)
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise unprocessable("The CSV file must be UTF-8 encoded.", "invalid_encoding")
    reader = csv.DictReader(io.StringIO(text))
    required = {"email", "full_name", "matric_or_staff_number", "programme_or_department_code"}
    if not reader.fieldnames or not required.issubset({(f or "").strip() for f in reader.fieldnames}):
        raise unprocessable("CSV is missing required columns: email, full_name, matric_or_staff_number, programme_or_department_code.", "invalid_csv")
    roles_by_name = {r.name: r for r in db.query(Role).all()}
    created, errors = [], []
    sid = get_setting(db, "academic.current_session_id")
    try:
        sid = uuid.UUID(str(sid)) if sid else None
    except ValueError:
        sid = None
    for idx, row in enumerate(reader, start=2):
        row = {(k or "").strip(): (v or "").strip() for k, v in row.items()}
        email = row.get("email", "").lower()
        try:
            if not email or "@" not in email or not row.get("full_name"):
                raise ValueError("email and full_name are required")
            if db.query(User).filter(User.email == email).first() is not None:
                raise ValueError("email already exists")
            code = row.get("programme_or_department_code", "")
            if kind == "student":
                programme = db.query(AcademicProgramme).filter(AcademicProgramme.code == code, AcademicProgramme.is_active.is_(True)).first()
                if programme is None:
                    raise ValueError(f"unknown programme code '{code}'")
                matric = row.get("matric_or_staff_number", "").upper()
                if not matric:
                    raise ValueError("matric number is required")
                if db.query(StudentProfile).filter(StudentProfile.matric_number == matric).first() is not None:
                    raise ValueError("matric number already exists")
                dept = programme.department
                role_list = [RoleName.STUDENT]
            else:
                dept = db.query(Department).filter(Department.code == code).first()
                if dept is None:
                    raise ValueError(f"unknown department code '{code}'")
                staff_no = row.get("matric_or_staff_number") or f"STF-{utcnow().year}-{uuid.uuid4().hex[:6].upper()}"
                if db.query(StaffProfile).filter(StaffProfile.staff_number == staff_no).first() is not None:
                    raise ValueError("staff number already exists")
                role_list = [r.strip() for r in (row.get("roles") or "").replace(";", ",").split(",") if r.strip()]
                if not role_list:
                    raise ValueError("roles column is required for staff")
                for r in role_list:
                    if r not in roles_by_name:
                        raise ValueError(f"unknown role '{r}'")
            temp_password = f"Aust-{new_token(5)}!9"
            new_user = User(
                email=email, full_name=row["full_name"], phone=row.get("phone") or None, password_hash=hash_password(temp_password),
                is_active=True, is_verified=True,
            )
            db.add(new_user)
            db.flush()
            for r in role_list:
                db.add(UserRole(user_id=new_user.id, role_id=roles_by_name[r].id, assigned_by=actor.id))
            if kind == "student":
                db.add(StudentProfile(
                    user_id=new_user.id, matric_number=row["matric_or_staff_number"].upper(), programme_id=programme.id,
                    department_id=dept.id, faculty_id=dept.faculty_id, level=row.get("level") or "undergraduate",
                    admission_year=int(row["admission_year"]) if row.get("admission_year", "").isdigit() else utcnow().year,
                    current_session_id=sid, status="active",
                ))
                db.flush()
                ensure_passport(db, new_user.id)
            else:
                db.add(StaffProfile(
                    user_id=new_user.id, staff_number=staff_no, department_id=dept.id, faculty_id=dept.faculty_id,
                    title=row.get("title") or None, specializations=[], 
                ))
            db.flush()
            created.append({"row": idx, "id": str(new_user.id), "email": email, "temporary_password": temp_password})
        except Exception as exc:
            errors.append({"row": idx, "email": email or None, "error": str(exc)})
    record_audit(db, actor, "admin.users_imported", "user", None, {"kind": kind, "created": len(created), "errors": len(errors)}, request)
    db.commit()
    return {"kind": kind, "created_count": len(created), "error_count": len(errors), "created": created, "errors": errors}


@router.get("/users/{user_id}")
def get_user(user_id: str, db: Session = Depends(get_db), actor: User = Depends(require_perms("users:manage"))):
    target = get_or_404(db, User, user_id, "User")
    if target.deleted_at is not None:
        raise not_found("User")
    return user_public(target)


@router.patch("/users/{user_id}")
def update_user(user_id: str, payload: UserUpdateRequest, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("users:manage"))):
    target = get_or_404(db, User, user_id, "User")
    _guard_super_admin_target(target, actor)
    data = payload.model_dump(exclude_unset=True)
    if "email" in data and data["email"]:
        email = data["email"].lower().strip()
        clash = db.query(User).filter(User.email == email, User.id != target.id).first()
        if clash is not None:
            raise conflict("An account with this email already exists.", "email_taken")
        target.email = email
    for field in ("full_name", "phone", "is_active", "is_verified"):
        if field in data:
            setattr(target, field, data[field])
    if data.get("is_active") is False and target.id == actor.id:
        raise unprocessable("You cannot deactivate your own account.", "self_deactivation")
    student = getattr(target, "student_profile", None)
    staff = getattr(target, "staff_profile", None)
    if student is not None:
        if data.get("level"):
            student.level = data["level"]
        if data.get("admission_year"):
            student.admission_year = data["admission_year"]
        if data.get("programme_id"):
            programme = get_or_404(db, AcademicProgramme, data["programme_id"], "Programme")
            student.programme_id = programme.id
            student.department_id = programme.department_id
            student.faculty_id = programme.department.faculty_id
    if staff is not None:
        if "title" in data:
            staff.title = data["title"]
        if "specializations" in data:
            staff.specializations = data["specializations"] or []
        if data.get("department_id"):
            dept = get_or_404(db, Department, data["department_id"], "Department")
            staff.department_id = dept.id
            staff.faculty_id = dept.faculty_id
    record_audit(db, actor, "admin.user_updated", "user", target.id, {"fields": sorted(data.keys())}, request)
    db.commit()
    db.refresh(target)
    return user_public(target)


@router.delete("/users/{user_id}")
def deactivate_user(user_id: str, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("users:manage"))):
    target = get_or_404(db, User, user_id, "User")
    _guard_super_admin_target(target, actor)
    if target.id == actor.id:
        raise unprocessable("You cannot deactivate your own account.", "self_deactivation")
    target.is_active = False
    target.deleted_at = utcnow()
    db.query(RefreshToken).filter(RefreshToken.user_id == target.id, RefreshToken.revoked_at.is_(None)).update({"revoked_at": utcnow()}, synchronize_session=False)
    record_audit(db, actor, "admin.user_deactivated", "user", target.id, {"email": target.email}, request)
    db.commit()
    return {"message": "User account deactivated.", "id": str(target.id)}


@router.post("/users/{user_id}/roles")
def set_user_roles(user_id: str, payload: RolesRequest, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("roles:manage"))):
    target = get_or_404(db, User, user_id, "User")
    _guard_super_admin_target(target, actor)
    if not payload.roles:
        raise unprocessable("A user must have at least one role.", "roles_required")
    if target.id == actor.id and RoleName.SUPER_ADMIN not in payload.roles and RoleName.SUPER_ADMIN in role_names(actor):
        raise unprocessable("You cannot remove your own super administrator role.", "self_lockout")
    before = role_names(target)
    _assign_roles(db, target, payload.roles, actor)
    record_audit(db, actor, "admin.roles_changed", "user", target.id, {"before": before, "after": payload.roles}, request)
    db.commit()
    db.refresh(target)
    return user_public(target)


@router.post("/users/{user_id}/reset-password")
def admin_reset_password(user_id: str, payload: ResetPasswordRequest, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("users:manage"))):
    target = get_or_404(db, User, user_id, "User")
    _guard_super_admin_target(target, actor)
    password = payload.new_password or f"Aust-{new_token(6)}!7"
    validate_password_strength(password)
    target.password_hash = hash_password(password)
    db.query(RefreshToken).filter(RefreshToken.user_id == target.id, RefreshToken.revoked_at.is_(None)).update({"revoked_at": utcnow()}, synchronize_session=False)
    record_audit(db, actor, "admin.password_reset", "user", target.id, {"email": target.email}, request)
    notify_svc.notify(db, target, "password_reset", "Your password was reset by an administrator",
                      "Your AUST Innovation account password was reset. If you did not request this, contact the administrator immediately.", email=True)
    db.commit()
    out = {"message": "Password reset. Existing sessions have been revoked.", "id": str(target.id)}
    if not payload.new_password:
        out["temporary_password"] = password
    return out


@router.get("/roles")
def list_roles(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    roles = db.query(Role).order_by(Role.name).all()
    return [
        {
            "id": str(r.id), "name": r.name, "label": ROLE_LABELS.get(r.name, r.label), "description": r.description,
            "is_system": r.is_system, "permissions": sorted(p.code for p in r.permissions),
        }
        for r in roles
    ]


@router.get("/permissions")
def list_permissions(user: User = Depends(require_perms("users:manage"))):
    return [{"code": code, "description": desc} for code, desc in sorted(PERMISSIONS.items())]
