from __future__ import annotations

import uuid
from datetime import date

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.serializers import category_out, department_out, faculty_out
from app.api.utils import get_or_404
from app.core.audit import record_audit
from app.core.deps import get_current_user, get_db, require_perms
from app.core.errors import conflict, unprocessable
from app.core.settings_service import set_setting
from app.core.utils import slugify, utcnow
from app.models.auth import User
from app.models.projects import ProjectCategory
from app.models.university import AcademicProgramme, AcademicSession, Department, Faculty, Semester

router = APIRouter(prefix="/university", tags=["University structure"])


class FacultyIn(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    code: str = Field(min_length=1, max_length=24)
    description: str | None = None
    is_active: bool = True


class DepartmentIn(BaseModel):
    faculty_id: uuid.UUID | None = None
    name: str = Field(min_length=2, max_length=160)
    code: str = Field(min_length=1, max_length=24)
    description: str | None = None
    is_active: bool = True


class ProgrammeIn(BaseModel):
    department_id: uuid.UUID
    name: str = Field(min_length=2, max_length=200)
    code: str = Field(min_length=1, max_length=24)
    level: str = "undergraduate"
    duration_years: int | None = None
    is_active: bool = True


class SessionIn(BaseModel):
    name: str = Field(min_length=4, max_length=40)
    start_date: date
    end_date: date
    is_current: bool = False
    status: str = "active"


class SessionPatch(BaseModel):
    name: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    is_current: bool | None = None
    status: str | None = None


class SemesterIn(BaseModel):
    session_id: uuid.UUID
    name: str = Field(min_length=2, max_length=80)
    sequence: int = 1
    start_date: date
    end_date: date
    is_current: bool = False


class SemesterPatch(BaseModel):
    name: str | None = None
    sequence: int | None = None
    start_date: date | None = None
    end_date: date | None = None
    is_current: bool | None = None


class CategoryIn(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    description: str | None = None
    is_active: bool = True


def programme_out(p) -> dict:
    return {
        "id": str(p.id), "department_id": str(p.department_id), "name": p.name, "code": p.code, "level": p.level,
        "duration_years": p.duration_years, "is_active": p.is_active,
        "department": {"id": str(p.department.id), "name": p.department.name, "code": p.department.code,
                       "faculty": {"id": str(p.department.faculty.id), "name": p.department.faculty.name, "code": p.department.faculty.code}} if p.department else None,
    }


def session_out(s) -> dict:
    return {
        "id": str(s.id), "name": s.name, "start_date": s.start_date.isoformat() if s.start_date else None,
        "end_date": s.end_date.isoformat() if s.end_date else None, "is_current": s.is_current, "status": s.status,
    }


def semester_out(m) -> dict:
    return {
        "id": str(m.id), "session_id": str(m.session_id), "session": m.session.name if m.session else None,
        "name": m.name, "sequence": m.sequence,
        "start_date": m.start_date.isoformat() if m.start_date else None, "end_date": m.end_date.isoformat() if m.end_date else None,
        "is_current": m.is_current, "is_locked": m.is_locked, "locked_at": m.locked_at.isoformat() if m.locked_at else None,
    }


# --------------------------------------------------------------------------- faculties
@router.get("/faculties")
def list_faculties(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return [faculty_out(f) for f in db.query(Faculty).order_by(Faculty.name).all()]


@router.post("/faculties", status_code=201)
def create_faculty(payload: FacultyIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("org:manage"))):
    code = payload.code.strip().upper()
    if db.query(Faculty).filter(Faculty.code == code).first() is not None:
        raise conflict("A faculty with this code already exists.", "faculty_code_taken")
    faculty = Faculty(name=payload.name.strip(), code=code, description=payload.description, is_active=payload.is_active)
    db.add(faculty)
    db.flush()
    record_audit(db, actor, "org.faculty_created", "faculty", faculty.id, {"code": code}, request)
    db.commit()
    return faculty_out(faculty)


@router.patch("/faculties/{faculty_id}")
def update_faculty(faculty_id: str, payload: FacultyIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("org:manage"))):
    faculty = get_or_404(db, Faculty, faculty_id, "Faculty")
    code = payload.code.strip().upper()
    clash = db.query(Faculty).filter(Faculty.code == code, Faculty.id != faculty.id).first()
    if clash is not None:
        raise conflict("A faculty with this code already exists.", "faculty_code_taken")
    faculty.name, faculty.code, faculty.description, faculty.is_active = payload.name.strip(), code, payload.description, payload.is_active
    record_audit(db, actor, "org.faculty_updated", "faculty", faculty.id, {"code": code}, request)
    db.commit()
    return faculty_out(faculty)


# --------------------------------------------------------------------------- departments
@router.get("/departments")
def list_departments(faculty_id: str | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    q = db.query(Department)
    if faculty_id:
        q = q.filter(Department.faculty_id == get_or_404(db, Faculty, faculty_id, "Faculty").id)
    return [department_out(d) for d in q.order_by(Department.name).all()]


@router.post("/departments", status_code=201)
def create_department(payload: DepartmentIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("org:manage"))):
    if payload.faculty_id is None:
        raise unprocessable("faculty_id is required.", "faculty_required")
    faculty = get_or_404(db, Faculty, payload.faculty_id, "Faculty")
    code = payload.code.strip().upper()
    if db.query(Department).filter(Department.code == code).first() is not None:
        raise conflict("A department with this code already exists.", "department_code_taken")
    dept = Department(faculty_id=faculty.id, name=payload.name.strip(), code=code, description=payload.description, is_active=payload.is_active)
    db.add(dept)
    db.flush()
    record_audit(db, actor, "org.department_created", "department", dept.id, {"code": code, "faculty_id": str(faculty.id)}, request)
    db.commit()
    db.refresh(dept)
    return department_out(dept)


@router.patch("/departments/{department_id}")
def update_department(department_id: str, payload: DepartmentIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("org:manage"))):
    dept = get_or_404(db, Department, department_id, "Department")
    code = payload.code.strip().upper()
    clash = db.query(Department).filter(Department.code == code, Department.id != dept.id).first()
    if clash is not None:
        raise conflict("A department with this code already exists.", "department_code_taken")
    if payload.faculty_id is not None:
        dept.faculty_id = get_or_404(db, Faculty, payload.faculty_id, "Faculty").id
    dept.name, dept.code, dept.description, dept.is_active = payload.name.strip(), code, payload.description, payload.is_active
    record_audit(db, actor, "org.department_updated", "department", dept.id, {"code": code}, request)
    db.commit()
    db.refresh(dept)
    return department_out(dept)


# --------------------------------------------------------------------------- programmes
@router.get("/programmes")
def list_programmes(department_id: str | None = None, active_only: bool = False, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    q = db.query(AcademicProgramme)
    if department_id:
        q = q.filter(AcademicProgramme.department_id == get_or_404(db, Department, department_id, "Department").id)
    if active_only:
        q = q.filter(AcademicProgramme.is_active.is_(True))
    return [programme_out(p) for p in q.order_by(AcademicProgramme.name).all()]


@router.post("/programmes", status_code=201)
def create_programme(payload: ProgrammeIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("org:manage"))):
    dept = get_or_404(db, Department, payload.department_id, "Department")
    code = payload.code.strip().upper()
    if db.query(AcademicProgramme).filter(AcademicProgramme.code == code).first() is not None:
        raise conflict("A programme with this code already exists.", "programme_code_taken")
    p = AcademicProgramme(department_id=dept.id, name=payload.name.strip(), code=code, level=payload.level, duration_years=payload.duration_years, is_active=payload.is_active)
    db.add(p)
    db.flush()
    record_audit(db, actor, "org.programme_created", "programme", p.id, {"code": code}, request)
    db.commit()
    db.refresh(p)
    return programme_out(p)


@router.patch("/programmes/{programme_id}")
def update_programme(programme_id: str, payload: ProgrammeIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("org:manage"))):
    p = get_or_404(db, AcademicProgramme, programme_id, "Programme")
    code = payload.code.strip().upper()
    clash = db.query(AcademicProgramme).filter(AcademicProgramme.code == code, AcademicProgramme.id != p.id).first()
    if clash is not None:
        raise conflict("A programme with this code already exists.", "programme_code_taken")
    p.department_id = get_or_404(db, Department, payload.department_id, "Department").id
    p.name, p.code, p.level, p.duration_years, p.is_active = payload.name.strip(), code, payload.level, payload.duration_years, payload.is_active
    record_audit(db, actor, "org.programme_updated", "programme", p.id, {"code": code}, request)
    db.commit()
    db.refresh(p)
    return programme_out(p)


# --------------------------------------------------------------------------- sessions & semesters
@router.get("/sessions")
def list_sessions(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return [session_out(s) for s in db.query(AcademicSession).order_by(AcademicSession.start_date.desc()).all()]


@router.post("/sessions", status_code=201)
def create_session(payload: SessionIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("org:manage"))):
    if payload.end_date <= payload.start_date:
        raise unprocessable("Session end date must be after its start date.", "invalid_dates")
    if db.query(AcademicSession).filter(AcademicSession.name == payload.name.strip()).first() is not None:
        raise conflict("A session with this name already exists.", "session_name_taken")
    if payload.is_current:
        db.query(AcademicSession).update({"is_current": False}, synchronize_session=False)
    s = AcademicSession(name=payload.name.strip(), start_date=payload.start_date, end_date=payload.end_date, is_current=payload.is_current, status=payload.status)
    db.add(s)
    db.flush()
    if s.is_current:
        set_setting(db, "academic.current_session_id", str(s.id), actor.id)
    record_audit(db, actor, "org.session_created", "academic_session", s.id, {"name": s.name}, request)
    db.commit()
    return session_out(s)


@router.patch("/sessions/{session_id}")
def update_session(session_id: str, payload: SessionPatch, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("org:manage"))):
    s = get_or_404(db, AcademicSession, session_id, "Academic session")
    data = payload.model_dump(exclude_unset=True)
    for field in ("name", "start_date", "end_date", "is_current", "status"):
        if field in data and data[field] is not None:
            setattr(s, field, data[field])
    if s.end_date <= s.start_date:
        raise unprocessable("Session end date must be after its start date.", "invalid_dates")
    if data.get("is_current"):
        db.query(AcademicSession).filter(AcademicSession.id != s.id).update({"is_current": False}, synchronize_session=False)
        set_setting(db, "academic.current_session_id", str(s.id), actor.id)
    record_audit(db, actor, "org.session_updated", "academic_session", s.id, {"fields": sorted(data.keys())}, request)
    db.commit()
    return session_out(s)


@router.post("/sessions/{session_id}/activate")
def activate_session(session_id: str, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("org:manage"))):
    s = get_or_404(db, AcademicSession, session_id, "Academic session")
    db.query(AcademicSession).update({"is_current": False}, synchronize_session=False)
    s.is_current = True
    s.status = "active"
    set_setting(db, "academic.current_session_id", str(s.id), actor.id)
    record_audit(db, actor, "org.session_activated", "academic_session", s.id, {"name": s.name}, request)
    db.commit()
    return session_out(s)


@router.get("/semesters")
def list_semesters(session_id: str | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    q = db.query(Semester)
    if session_id:
        q = q.filter(Semester.session_id == get_or_404(db, AcademicSession, session_id, "Academic session").id)
    return [semester_out(m) for m in q.order_by(Semester.start_date.desc()).all()]


@router.post("/semesters", status_code=201)
def create_semester(payload: SemesterIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("org:manage"))):
    s = get_or_404(db, AcademicSession, payload.session_id, "Academic session")
    if payload.end_date <= payload.start_date:
        raise unprocessable("Semester end date must be after its start date.", "invalid_dates")
    if payload.is_current:
        db.query(Semester).update({"is_current": False}, synchronize_session=False)
    m = Semester(session_id=s.id, name=payload.name.strip(), sequence=payload.sequence, start_date=payload.start_date, end_date=payload.end_date, is_current=payload.is_current)
    db.add(m)
    db.flush()
    if m.is_current:
        set_setting(db, "academic.current_semester_id", str(m.id), actor.id)
    record_audit(db, actor, "org.semester_created", "semester", m.id, {"name": m.name}, request)
    db.commit()
    db.refresh(m)
    return semester_out(m)


@router.patch("/semesters/{semester_id}")
def update_semester(semester_id: str, payload: SemesterPatch, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("org:manage"))):
    m = get_or_404(db, Semester, semester_id, "Semester")
    if m.is_locked:
        raise conflict("This semester is locked. Unlock it before making changes.", "semester_locked")
    data = payload.model_dump(exclude_unset=True)
    for field in ("name", "sequence", "start_date", "end_date", "is_current"):
        if field in data and data[field] is not None:
            setattr(m, field, data[field])
    if m.end_date <= m.start_date:
        raise unprocessable("Semester end date must be after its start date.", "invalid_dates")
    if data.get("is_current"):
        db.query(Semester).filter(Semester.id != m.id).update({"is_current": False}, synchronize_session=False)
        set_setting(db, "academic.current_semester_id", str(m.id), actor.id)
    record_audit(db, actor, "org.semester_updated", "semester", m.id, {"fields": sorted(data.keys())}, request)
    db.commit()
    db.refresh(m)
    return semester_out(m)


@router.post("/semesters/{semester_id}/lock")
def lock_semester(semester_id: str, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("org:manage"))):
    m = get_or_404(db, Semester, semester_id, "Semester")
    if m.is_locked:
        raise conflict("This semester is already locked.", "already_locked")
    m.is_locked = True
    m.locked_at = utcnow()
    m.locked_by = actor.id
    from app.models.assessment import Grade

    locked = db.query(Grade).filter(Grade.semester_id == m.id, Grade.status == "published").update(
        {"status": "locked", "locked_at": utcnow()}, synchronize_session=False
    )
    record_audit(db, actor, "org.semester_locked", "semester", m.id, {"grades_locked": locked}, request)
    db.commit()
    return {**semester_out(m), "grades_locked": locked}


@router.post("/semesters/{semester_id}/unlock")
def unlock_semester(semester_id: str, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("org:manage"))):
    m = get_or_404(db, Semester, semester_id, "Semester")
    if not m.is_locked:
        raise conflict("This semester is not locked.", "not_locked")
    m.is_locked = False
    m.locked_at = None
    m.locked_by = None
    from app.models.assessment import Grade

    unlocked = db.query(Grade).filter(Grade.semester_id == m.id, Grade.status == "locked").update(
        {"status": "published", "locked_at": None}, synchronize_session=False
    )
    record_audit(db, actor, "org.semester_unlocked", "semester", m.id, {"grades_unlocked": unlocked}, request)
    db.commit()
    return {**semester_out(m), "grades_unlocked": unlocked}


# --------------------------------------------------------------------------- tree & categories
@router.get("/tree")
def university_tree(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    faculties = db.query(Faculty).order_by(Faculty.name).all()
    departments = db.query(Department).order_by(Department.name).all()
    programmes = db.query(AcademicProgramme).order_by(AcademicProgramme.name).all()
    by_dept: dict[uuid.UUID, list] = {}
    for p in programmes:
        by_dept.setdefault(p.department_id, []).append(programme_out(p))
    by_fac: dict[uuid.UUID, list] = {}
    for d in departments:
        by_fac.setdefault(d.faculty_id, []).append({**department_out(d), "programmes": by_dept.get(d.id, [])})
    return [
        {**faculty_out(f), "departments": by_fac.get(f.id, [])}
        for f in faculties
    ]


@router.get("/categories")
def list_categories(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return [category_out(c) for c in db.query(ProjectCategory).filter(ProjectCategory.is_active.is_(True)).order_by(ProjectCategory.name).all()]


@router.post("/categories", status_code=201)
def create_category(payload: CategoryIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("org:manage"))):
    slug = slugify(payload.name)
    if db.query(ProjectCategory).filter(ProjectCategory.slug == slug).first() is not None:
        raise conflict("A category with this name already exists.", "category_exists")
    c = ProjectCategory(name=payload.name.strip(), slug=slug, description=payload.description, is_active=payload.is_active)
    db.add(c)
    db.flush()
    record_audit(db, actor, "org.category_created", "project_category", c.id, {"slug": slug}, request)
    db.commit()
    return category_out(c)
