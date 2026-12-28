from __future__ import annotations

import uuid
from datetime import datetime

from fastapi import APIRouter, BackgroundTasks, Depends, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.api.serializers import iso, user_brief
from app.api.utils import get_or_404
from app.core.audit import record_audit
from app.core.config import get_settings
from app.core.deps import get_current_user, get_db, require_perms
from app.core.errors import conflict, forbidden, not_found, unprocessable
from app.core.permissions import has_perm
from app.core.utils import ensure_utc, utcnow
from app.models.auth import User
from app.models.development import Document
from app.models.passport import InnovationPassport, PassportEntry
from app.models.projects import Project, ProjectMember
from app.models.university import MentorAssignment, SupervisorAssignment
from app.services import notifications as notify_svc
from app.services.access import can_view_document, is_chancellor
from app.services.passport_service import (
    add_passport_entry,
    ensure_passport,
    render_passport_pdf,
    serialize_entry,
    serialize_passport,
)

router = APIRouter(tags=["Innovation Passport"])

VISIBILITIES = {"private", "link", "public"}
SELF_ENTRY_TYPES = {"competition", "publication", "award", "certification", "course", "event", "project", "other"}
STAFF_ENTRY_TYPES = {"award", "certificate", "completion", "leadership", "competition", "publication", "recognition", "other"}
INSTITUTION = "African University of Science and Technology"


# =========================================================================== helpers
def _require_student(user: User):
    profile = getattr(user, "student_profile", None)
    if profile is None:
        raise unprocessable("Innovation Passports are issued to students.", "student_profile_required")
    return profile


def _passport_payload(db: Session, passport: InnovationPassport, privileged: bool) -> dict:
    payload = serialize_passport(db, passport, privileged=privileged)
    if privileged:
        settings = get_settings()
        payload["share_url"] = f"{settings.web_url}/p/{passport.share_token}"
        payload["verify_base_url"] = settings.web_url
    return payload


def _student_related_to_staff(db: Session, actor: User, student_id: uuid.UUID) -> bool:
    """True when actor supervises/mentors a project the student actively belongs to."""
    member_project_ids = [
        row[0]
        for row in db.query(ProjectMember.project_id).filter(
            ProjectMember.user_id == student_id, ProjectMember.is_active.is_(True)
        ).all()
    ]
    if not member_project_ids:
        return False
    sup = db.query(SupervisorAssignment.id).filter(
        SupervisorAssignment.project_id.in_(member_project_ids),
        SupervisorAssignment.supervisor_id == actor.id,
        SupervisorAssignment.is_active.is_(True),
    ).first()
    if sup is not None:
        return True
    men = db.query(MentorAssignment.id).filter(
        MentorAssignment.project_id.in_(member_project_ids),
        MentorAssignment.mentor_id == actor.id,
        MentorAssignment.is_active.is_(True),
    ).first()
    return men is not None


def _can_view_student_passport(db: Session, actor: User, student_id: uuid.UUID) -> bool:
    if has_perm(actor, "passport:view_all") or is_chancellor(actor):
        return True
    return _student_related_to_staff(db, actor, student_id)


def _own_passport(db: Session, user: User) -> InnovationPassport:
    _require_student(user)
    passport = ensure_passport(db, user.id)
    db.commit()
    db.refresh(passport)
    return passport


def _own_entry(db: Session, user: User, entry_id: str) -> tuple[PassportEntry, InnovationPassport]:
    _require_student(user)
    entry = get_or_404(db, PassportEntry, entry_id, "Passport entry")
    passport = db.get(InnovationPassport, entry.passport_id)
    if passport is None or passport.student_id != user.id:
        raise not_found("Passport entry")
    return entry, passport


def _validate_evidence(db: Session, user: User, document_id: uuid.UUID | None, *, require_owner: bool) -> uuid.UUID | None:
    if document_id is None:
        return None
    doc = db.get(Document, document_id)
    if doc is None or doc.deleted_at is not None:
        raise unprocessable("The evidence document could not be found.", "invalid_document")
    if require_owner:
        if doc.owner_id != user.id and doc.uploaded_by != user.id and not can_view_document(db, user, doc):
            raise forbidden("You cannot attach a document you do not have access to.")
    return doc.id


def _parse_dt(value: datetime | str | None) -> datetime | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return ensure_utc(value)
    try:
        return ensure_utc(datetime.fromisoformat(str(value).replace("Z", "+00:00")))
    except ValueError:
        raise unprocessable("occurred_on must be an ISO-8601 date or datetime.", "invalid_date")


# =========================================================================== my passport
@router.get("/passport/me")
def get_my_passport(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    passport = _own_passport(db, user)
    return _passport_payload(db, passport, privileged=True)


class PassportPatch(BaseModel):
    headline: str | None = Field(default=None, max_length=300)
    bio: str | None = Field(default=None, max_length=5000)
    visibility: str | None = None


@router.put("/passport/me")
def update_my_passport(payload: PassportPatch, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    passport = _own_passport(db, user)
    data = payload.model_dump(exclude_unset=True)
    if "visibility" in data and data["visibility"] is not None and data["visibility"] not in VISIBILITIES:
        raise unprocessable("visibility must be private, link or public.", "invalid_visibility")
    for field in ("headline", "bio", "visibility"):
        if field in data and data[field] is not None:
            setattr(passport, field, data[field])
    record_audit(db, user, "passport.updated", "innovation_passport", passport.id, {"fields": sorted(data.keys()), "visibility": passport.visibility}, request)
    db.commit()
    db.refresh(passport)
    return _passport_payload(db, passport, privileged=True)


@router.get("/passport/me/pdf")
def my_passport_pdf(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    passport = _own_passport(db, user)
    payload = _passport_payload(db, passport, privileged=True)
    settings = get_settings()
    pdf = render_passport_pdf(payload, settings.web_url.rstrip("/"))
    filename = f"AUST-Innovation-Passport-{passport.passport_number}.pdf"
    return Response(
        content=pdf, media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "private, no-store",
        },
    )


class EntryIn(BaseModel):
    entry_type: str = "other"
    title: str = Field(min_length=3, max_length=300)
    description: str | None = Field(default=None, max_length=5000)
    occurred_on: datetime | None = None
    project_id: uuid.UUID | None = None
    evidence_document_id: uuid.UUID | None = None
    meta: dict = Field(default_factory=dict)
    is_public: bool = True


@router.post("/passport/me/entries", status_code=201)
def add_my_entry(payload: EntryIn, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    passport = _own_passport(db, user)
    entry_type = (payload.entry_type or "other").strip().lower()
    if entry_type not in SELF_ENTRY_TYPES:
        raise unprocessable(
            "Students may self-report entries of type: " + ", ".join(sorted(SELF_ENTRY_TYPES))
            + ". Verified awards and certificates are issued by authorized staff.",
            "invalid_entry_type",
        )
    if payload.project_id is not None:
        member = db.query(ProjectMember.id).filter(
            ProjectMember.project_id == payload.project_id, ProjectMember.user_id == user.id, ProjectMember.is_active.is_(True)
        ).first()
        if member is None or db.get(Project, payload.project_id) is None:
            raise unprocessable("project_id must be a project you actively belong to.", "invalid_project")
    evidence_id = _validate_evidence(db, user, payload.evidence_document_id, require_owner=True)
    occurred = _parse_dt(payload.occurred_on) or utcnow()
    entry = add_passport_entry(
        db, user.id, entry_type, payload.title.strip(), description=payload.description,
        project_id=payload.project_id, verified=False, evidence_document_id=evidence_id,
        meta=payload.meta or {}, is_public=payload.is_public, occurred_on=occurred, dedupe=False,
    )
    record_audit(db, user, "passport.entry_added", "passport_entry", entry.id, {
        "passport_id": str(passport.id), "entry_type": entry_type, "self_reported": True,
    }, request)
    db.commit()
    db.refresh(entry)
    return serialize_entry(entry)


@router.patch("/passport/entries/{entry_id}")
def update_my_entry(entry_id: str, payload: EntryIn, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    entry, _ = _own_entry(db, user, entry_id)
    if entry.verified:
        raise conflict("University-issued verified entries cannot be edited. You can only change their visibility.", "verified_entry_readonly")
    if payload.entry_type.lower() not in SELF_ENTRY_TYPES:
        raise unprocessable("Invalid self-reported entry type.", "invalid_entry_type")
    if payload.project_id is not None:
        member = db.query(ProjectMember.id).filter(
            ProjectMember.project_id == payload.project_id, ProjectMember.user_id == user.id, ProjectMember.is_active.is_(True)
        ).first()
        if member is None:
            raise unprocessable("project_id must be a project you actively belong to.", "invalid_project")
    entry.entry_type = payload.entry_type.lower()
    entry.title = payload.title.strip()
    entry.description = payload.description
    entry.project_id = payload.project_id
    entry.evidence_document_id = _validate_evidence(db, user, payload.evidence_document_id, require_owner=True)
    entry.meta = payload.meta or {}
    entry.occurred_on = _parse_dt(payload.occurred_on) or entry.occurred_on
    entry.is_public = payload.is_public
    record_audit(db, user, "passport.entry_updated", "passport_entry", entry.id, {"entry_type": entry.entry_type}, request)
    db.commit()
    db.refresh(entry)
    return serialize_entry(entry)


@router.delete("/passport/entries/{entry_id}")
def delete_my_entry(entry_id: str, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    entry, _ = _own_entry(db, user, entry_id)
    if entry.verified:
        raise conflict("University-issued verified entries cannot be deleted.", "verified_entry_protected")
    record_audit(db, user, "passport.entry_deleted", "passport_entry", entry.id, {"title": entry.title, "entry_type": entry.entry_type}, request)
    db.delete(entry)
    db.commit()
    return {"message": "Passport entry deleted."}


class EntryVisibilityIn(BaseModel):
    is_public: bool


@router.post("/passport/me/entries/{entry_id}/visibility")
def set_entry_visibility(entry_id: str, payload: EntryVisibilityIn, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    entry, _ = _own_entry(db, user, entry_id)
    entry.is_public = bool(payload.is_public)
    record_audit(db, user, "passport.entry_visibility_changed", "passport_entry", entry.id, {"is_public": entry.is_public}, request)
    db.commit()
    db.refresh(entry)
    return serialize_entry(entry)


# =========================================================================== staff access & issuing
@router.get("/passport/student/{student_id}")
def get_student_passport(student_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    student = get_or_404(db, User, student_id, "Student")
    if getattr(student, "student_profile", None) is None:
        raise not_found("Student")
    if not _can_view_student_passport(db, user, student.id):
        raise forbidden("You are not authorized to view this student's Innovation Passport.")
    passport = ensure_passport(db, student.id)
    db.commit()
    db.refresh(passport)
    return _passport_payload(db, passport, privileged=True)


class StaffEntryIn(BaseModel):
    entry_type: str = "award"
    title: str = Field(min_length=3, max_length=300)
    description: str | None = Field(default=None, max_length=5000)
    stage_number: int | None = Field(default=None, ge=1, le=10)
    project_id: uuid.UUID | None = None
    evidence_document_id: uuid.UUID | None = None
    occurred_on: datetime | None = None
    is_public: bool = True
    meta: dict = Field(default_factory=dict)


@router.post("/passport/students/{student_id}/entries", status_code=201)
def issue_student_entry(
    student_id: str,
    payload: StaffEntryIn,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    actor: User = Depends(require_perms("passport:issue")),
):
    student = get_or_404(db, User, student_id, "Student")
    if getattr(student, "student_profile", None) is None:
        raise not_found("Student")
    entry_type = payload.entry_type.strip().lower()
    if entry_type not in STAFF_ENTRY_TYPES:
        raise unprocessable("entry_type must be one of: " + ", ".join(sorted(STAFF_ENTRY_TYPES)), "invalid_entry_type")
    if payload.project_id is not None and db.get(Project, payload.project_id) is None:
        raise unprocessable("project_id not found.", "invalid_project")
    evidence_id = _validate_evidence(db, actor, payload.evidence_document_id, require_owner=False)
    occurred = _parse_dt(payload.occurred_on) or utcnow()
    entry = add_passport_entry(
        db, student.id, entry_type, payload.title.strip(), description=payload.description,
        project_id=payload.project_id, stage_number=payload.stage_number, verified=True, issued_by=actor.id,
        evidence_document_id=evidence_id, meta=payload.meta or {}, is_public=payload.is_public,
        occurred_on=occurred, dedupe=False,
    )
    record_audit(db, actor, "passport.entry_issued", "passport_entry", entry.id, {
        "student_id": str(student.id), "entry_type": entry_type, "verification_code": entry.verification_code,
        "title": entry.title,
    }, request)
    notify_svc.notify(
        db, student.id, "passport_entry_issued", "New verified Innovation Passport entry",
        f"{actor.full_name} issued a verified '{entry.title}' ({entry_type.replace('_', ' ').title()}) to your Innovation Passport.",
        link="/app/passport", data={"entry_id": str(entry.id), "verification_code": entry.verification_code},
        email=True, background_tasks=background_tasks,
    )
    db.commit()
    db.refresh(entry)
    return serialize_entry(entry)


# =========================================================================== public passport & verification
def _public_passport_or_404(db: Session, share_token: str) -> InnovationPassport:
    passport = db.query(InnovationPassport).filter(InnovationPassport.share_token == share_token).first()
    if passport is None or passport.visibility == "private":
        raise not_found("Public passport")
    return passport


@router.get("/passport/public/{share_token}")
def get_public_passport(share_token: str, db: Session = Depends(get_db)):
    passport = _public_passport_or_404(db, share_token)
    payload = serialize_passport(db, passport, privileged=False)
    payload["visibility"] = passport.visibility
    return payload


@router.get("/passport/public/{share_token}/pdf")
def public_passport_pdf(share_token: str, db: Session = Depends(get_db)):
    passport = _public_passport_or_404(db, share_token)
    payload = serialize_passport(db, passport, privileged=False)
    payload["visibility"] = passport.visibility
    payload["share_token"] = passport.share_token  # used only to build the QR verification link
    settings = get_settings()
    pdf = render_passport_pdf(payload, settings.web_url.rstrip("/"))
    filename = f"AUST-Innovation-Passport-{passport.passport_number}.pdf"
    return Response(
        content=pdf, media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{filename}"', "Cache-Control": "public, max-age=60"},
    )


@router.get("/verify/{code}")
def verify_credential(code: str, db: Session = Depends(get_db)):
    entry = (
        db.query(PassportEntry)
        .filter(PassportEntry.verification_code == code.strip(), PassportEntry.verified.is_(True))
        .first()
    )
    if entry is None:
        raise not_found("Verified credential")
    passport = db.get(InnovationPassport, entry.passport_id)
    student = passport.student if passport else None
    issuer = db.get(User, entry.issued_by) if entry.issued_by else None
    profile = getattr(student, "student_profile", None) if student else None
    return {
        "valid": True,
        "verified": True,
        "verification_code": entry.verification_code,
        "verification_url": f"{get_settings().web_url.rstrip('/')}/verify/{entry.verification_code}",
        "credential": {
            "entry_type": entry.entry_type,
            "title": entry.title,
            "description": entry.description if entry.is_public else None,
            "occurred_on": iso(entry.occurred_on),
            "stage_number": entry.stage_number,
            "issued_at": iso(entry.created_at),
            "issued_by": user_brief(issuer),
        },
        "holder": {
            "full_name": student.full_name if student else None,
            "department": profile.department.name if profile and profile.department else None,
            "faculty": profile.faculty.name if profile and profile.faculty else None,
        },
        "issuer": {"institution": INSTITUTION, "system": "AUST Innovation & Startup Development Ecosystem"},
        "verified_at": iso(entry.created_at),
    }
