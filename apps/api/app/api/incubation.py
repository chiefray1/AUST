from __future__ import annotations

import uuid
from datetime import date, datetime

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.serializers import iso, project_brief, user_brief
from app.api.utils import clean_url, get_or_404, parse_uuid
from app.core.audit import record_audit
from app.core.constants import (
    IncubationApplicationStatus,
    IncubationStatus,
    ProjectStatus,
    RoleName,
)
from app.core.deps import get_current_user, get_db, require_perms
from app.core.errors import AppError, conflict, forbidden, not_found, unprocessable
from app.core.permissions import has_perm
from app.core.settings_service import get_int
from app.core.utils import ensure_utc, utcnow
from app.models.auth import User
from app.models.development import Assignment, Document, Milestone, ProjectStage, Submission
from app.models.incubation import (
    FundingApplication,
    FundingOpportunity,
    IncubationApplication,
    InvestorInterest,
    StartupProfile,
)
from app.models.projects import Project, ProjectMember
from app.services import notifications as notify_svc
from app.services.access import (
    accessible_project_ids,
    can_review_project,
    get_project,
    is_chancellor,
    is_mentor,
    is_supervisor,
    member_user_ids,
    role_user_ids,
    supervisor_user_ids,
)
from app.services.project_service import (
    complete_incubation_application,
    latest_submissions_map,
)

router = APIRouter(tags=["Incubation & startups"])

STARTUP_STAGES = {"idea", "validation", "mvp", "launched", "growth"}
REGISTRATION_STATUSES = {"not_registered", "in_progress", "registered"}
INTEREST_TYPES = {"investment", "partnership", "grant", "research"}
INTEREST_STATUSES = {"new", "screening", "meeting", "closed"}
FUNDING_DECISIONS = {"approved", "rejected"}


# =========================================================================== helpers
def _manage_project(db: Session, user: User, project: Project) -> bool:
    if is_chancellor(user) or has_perm(user, "projects:manage_assignments") or has_perm(user, "incubation:manage"):
        return True
    return any(m.is_active and m.user_id == user.id and m.role in {"owner", "leader"} for m in project.members)


def _is_active_member(db: Session, user: User, project_id: uuid.UUID) -> bool:
    return (
        db.query(ProjectMember.id)
        .filter(ProjectMember.project_id == project_id, ProjectMember.user_id == user.id, ProjectMember.is_active.is_(True))
        .first()
        is not None
    )


def _has_any(user: User, *perms: str) -> bool:
    return any(has_perm(user, p) for p in perms)


def _incubation_staff_ids(db: Session) -> list[uuid.UUID]:
    ids = role_user_ids(db, RoleName.IDEA_CHANCELLOR) + role_user_ids(db, RoleName.UNIVERSITY_MANAGEMENT)
    return list(dict.fromkeys(ids))


def _app_out(db: Session, a: IncubationApplication) -> dict:
    def _brief(uid):
        return user_brief(db.get(User, uid)) if uid else None

    return {
        "id": str(a.id),
        "project_id": str(a.project_id),
        "project": project_brief(a.project) if a.project else None,
        "submitted_by": user_brief(a.submitter),
        "submitted_by_id": str(a.submitted_by),
        "status": a.status,
        "motivation": a.motivation,
        "readiness_summary": a.readiness_summary,
        "readiness_score": a.readiness_score,
        "readiness_assessment": a.readiness_assessment or {},
        "document_ids": a.document_ids or [],
        "recommended_by": _brief(a.recommended_by),
        "recommended_at": iso(a.recommended_at),
        "recommendation_notes": a.recommendation_notes,
        "decision_by": _brief(a.decision_by),
        "decision_at": iso(a.decision_at),
        "decision_notes": a.decision_notes,
        "cohort": a.cohort,
        "created_at": iso(a.created_at),
        "updated_at": iso(a.updated_at),
    }


def _validate_docs(db: Session, project_id: uuid.UUID, doc_ids: list[str]) -> list[str]:
    clean: list[str] = []
    for raw in doc_ids or []:
        try:
            did = uuid.UUID(str(raw))
        except ValueError:
            raise unprocessable("Invalid document id.", "invalid_document")
        doc = db.get(Document, did)
        if doc is None or doc.deleted_at is not None or doc.project_id != project_id:
            raise unprocessable("Each document must be an uploaded document belonging to this project.", "invalid_document")
        if str(did) not in clean:
            clean.append(str(did))
    return clean


def _app_access(db: Session, user: User, app: IncubationApplication) -> Project:
    return get_project(db, user, app.project_id)


def _require_member(db: Session, user: User, project: Project) -> None:
    if not _is_active_member(db, user, project.id):
        raise forbidden("Only active project members can manage incubation applications.")


# =========================================================================== readiness engine
def compute_readiness(db: Session, project: Project) -> dict:
    """Deterministic, auditable incubation readiness scoring from project evidence (no LLM)."""
    stages = db.query(ProjectStage).filter(ProjectStage.project_id == project.id).all()
    approved_stages = sum(1 for s in stages if s.status == "approved")
    stage_ratio = (approved_stages / len(stages)) if stages else 0.0

    milestones = db.query(Milestone).filter(Milestone.project_id == project.id).all()
    approved_milestones = sum(1 for m in milestones if m.status == "approved")
    milestone_ratio = (approved_milestones / len(milestones)) if milestones else 1.0

    assignments = db.query(Assignment).filter(Assignment.project_id == project.id, Assignment.is_active.is_(True)).all()
    latest = latest_submissions_map(db, project.id)
    valid_subs = sum(
        1 for a in assignments
        if latest.get(a.id) is not None and latest[a.id].status in {"submitted", "under_review", "approved"}
    )
    assignment_ratio = (valid_subs / len(assignments)) if assignments else 1.0

    docs = db.query(Document).filter(Document.project_id == project.id, Document.deleted_at.is_(None)).all()
    doc_ratio = min(1.0, len(docs) / 4.0)

    profile = db.query(StartupProfile).filter(StartupProfile.project_id == project.id).first()
    profile_score = 0.0
    if profile is not None:
        checks = [
            bool(profile.startup_name), bool(profile.tagline), bool(profile.description), bool(profile.sector),
            bool(profile.website or profile.contact_email), bool(profile.traction), profile.team_size >= 2,
        ]
        profile_score = sum(1 for c in checks if c) / len(checks)
    registration_score = 0.0
    registration_verified = False
    if profile is not None:
        registration_verified = bool(profile.registration_verified)
        if registration_verified:
            registration_score = 1.0
        elif profile.registration_status == "in_progress" or profile.registration_evidence_document_id:
            registration_score = 0.5

    components = [
        {"key": "stage_progress", "label": "Stage progression", "weight": 30, "score": round(stage_ratio * 100, 2),
         "detail": f"{approved_stages}/{len(stages)} stages approved"},
        {"key": "milestones", "label": "Milestone completion", "weight": 15, "score": round(milestone_ratio * 100, 2),
         "detail": f"{approved_milestones}/{len(milestones)} milestones approved"},
        {"key": "assignment_deliverables", "label": "Assignment deliverables", "weight": 20, "score": round(assignment_ratio * 100, 2),
         "detail": f"{valid_subs}/{len(assignments)} active assignments have valid submissions"},
        {"key": "evidence_documentation", "label": "Evidence & documentation", "weight": 15, "score": round(doc_ratio * 100, 2),
         "detail": f"{len(docs)} supporting documents uploaded"},
        {"key": "startup_profile", "label": "Startup profile completeness", "weight": 10, "score": round(profile_score * 100, 2),
         "detail": "Startup profile not created" if profile is None else "Profile completeness check"},
        {"key": "registration_verification", "label": "Business registration verification", "weight": 10,
         "score": round(registration_score * 100, 2),
         "detail": "Verified by university staff" if registration_verified else (
             "Evidence submitted, awaiting verification" if registration_score > 0 else "No verified registration evidence")},
    ]
    total = round(sum(c["weight"] * c["score"] / 100.0 for c in components), 2)
    recommendations: list[str] = []
    if stage_ratio < 0.8:
        recommendations.append("Complete and get approval for the remaining development stages (especially Stages 7–10).")
    if milestone_ratio < 1.0:
        recommendations.append("Submit and get remaining milestones approved.")
    if assignment_ratio < 1.0:
        recommendations.append("Submit outstanding required assignments.")
    if doc_ratio < 1.0:
        recommendations.append("Upload supporting evidence: business plan, financial model, prototype documentation and IP records.")
    if profile_score < 1.0:
        recommendations.append("Complete the startup profile (value proposition, sector, team, traction and contacts).")
    if not registration_verified:
        recommendations.append("Provide business registration evidence and request university verification; unverified claims are never published.")
    level = "high" if total >= 80 else ("ready" if total >= 60 else "developing")
    return {
        "score": total,
        "level": level,
        "method": "rule_based_v1",
        "components": components,
        "recommendations": recommendations,
        "approved_stages": approved_stages,
        "total_stages": len(stages),
        "milestones_approved": approved_milestones,
        "milestones_total": len(milestones),
        "documents": len(docs),
        "registration_verified": registration_verified,
        "generated_at": utcnow().isoformat(),
    }


# =========================================================================== applications
@router.get("/incubation/applications")
def list_applications(
    project_id: str | None = None,
    status_filter: str | None = Query(None, alias="status"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    q = db.query(IncubationApplication)
    if project_id:
        project = get_project(db, user, project_id)
        q = q.filter(IncubationApplication.project_id == project.id)
    else:
        ids = accessible_project_ids(db, user)
        if ids is not None:
            if not ids:
                return []
            q = q.filter(IncubationApplication.project_id.in_(list(ids)))
    if status_filter:
        q = q.filter(IncubationApplication.status == status_filter)
    rows = q.order_by(IncubationApplication.created_at.desc()).all()
    return [_app_out(db, a) for a in rows]


class ApplicationIn(BaseModel):
    project_id: uuid.UUID
    motivation: str = Field(min_length=20, max_length=5000)
    readiness_summary: str | None = Field(default=None, max_length=5000)
    cohort: str | None = Field(default=None, max_length=80)
    document_ids: list[str] = Field(default_factory=list)


@router.post("/incubation/applications", status_code=201)
def create_application(
    payload: ApplicationIn,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = get_project(db, user, payload.project_id)
    _require_member(db, user, project)
    docs = _validate_docs(db, project.id, payload.document_ids)
    existing = (
        db.query(IncubationApplication)
        .filter(IncubationApplication.project_id == project.id)
        .order_by(IncubationApplication.created_at.desc())
        .first()
    )
    if existing is not None and existing.status not in {
        IncubationApplicationStatus.DRAFT, IncubationApplicationStatus.REJECTED, IncubationApplicationStatus.WITHDRAWN,
    }:
        raise conflict(
            f"An incubation application for this project already exists (status: {existing.status}).", "application_exists"
        )
    if existing is not None:
        app_row = existing
        app_row.status = IncubationApplicationStatus.DRAFT
        app_row.motivation = payload.motivation.strip()
        app_row.readiness_summary = payload.readiness_summary
        app_row.cohort = payload.cohort
        app_row.document_ids = docs
        app_row.submitted_by = user.id
        app_row.recommended_by = None
        app_row.recommended_at = None
        app_row.recommendation_notes = None
        app_row.decision_by = None
        app_row.decision_at = None
        app_row.decision_notes = None
    else:
        app_row = IncubationApplication(
            project_id=project.id, submitted_by=user.id, status=IncubationApplicationStatus.DRAFT,
            motivation=payload.motivation.strip(), readiness_summary=payload.readiness_summary, cohort=payload.cohort,
            document_ids=docs, readiness_assessment={},
        )
        db.add(app_row)
    db.flush()
    record_audit(db, user, "incubation.application_saved", "incubation_application", app_row.id, {
        "project_id": str(project.id), "status": app_row.status, "reused": existing is not None,
    }, request)
    db.commit()
    db.refresh(app_row)
    return _app_out(db, app_row)


def _app_or_404(db: Session, application_id: str) -> IncubationApplication:
    return get_or_404(db, IncubationApplication, application_id, "Incubation application")


@router.get("/incubation/applications/{application_id}")
def get_application(application_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    app_row = _app_or_404(db, application_id)
    _app_access(db, user, app_row)
    return _app_out(db, app_row)


class ApplicationPatch(BaseModel):
    motivation: str | None = Field(default=None, min_length=20, max_length=5000)
    readiness_summary: str | None = Field(default=None, max_length=5000)
    cohort: str | None = Field(default=None, max_length=80)
    document_ids: list[str] | None = None


@router.patch("/incubation/applications/{application_id}")
def update_application(
    application_id: str,
    payload: ApplicationPatch,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    app_row = _app_or_404(db, application_id)
    project = _app_access(db, user, app_row)
    if app_row.status != IncubationApplicationStatus.DRAFT:
        raise conflict("Only draft incubation applications can be edited.", "application_not_draft")
    if app_row.submitted_by != user.id and not _manage_project(db, user, project):
        raise forbidden("Only the applicant or the project owner/leader can edit this application.")
    data = payload.model_dump(exclude_unset=True)
    if "document_ids" in data and data["document_ids"] is not None:
        data["document_ids"] = _validate_docs(db, project.id, data["document_ids"])
    for field in ("motivation", "readiness_summary", "cohort", "document_ids"):
        if field in data:
            setattr(app_row, field, data[field])
    record_audit(db, user, "incubation.application_updated", "incubation_application", app_row.id, {
        "project_id": str(project.id), "fields": sorted(data.keys()),
    }, request)
    db.commit()
    db.refresh(app_row)
    return _app_out(db, app_row)


@router.post("/incubation/applications/{application_id}/submit")
def submit_application(
    application_id: str,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    app_row = _app_or_404(db, application_id)
    project = _app_access(db, user, app_row)
    _require_member(db, user, project)
    if app_row.status not in {IncubationApplicationStatus.DRAFT, IncubationApplicationStatus.REJECTED}:
        raise conflict(f"An application with status '{app_row.status}' cannot be submitted.", "application_not_submittable")
    if project.status in {ProjectStatus.ARCHIVED, ProjectStatus.WITHDRAWN}:
        raise conflict("Archived or withdrawn projects cannot apply for incubation.", "project_closed")
    if project.current_stage < 8 and project.status not in {ProjectStatus.COMPLETED, ProjectStatus.INCUBATED}:
        raise conflict(
            "Incubation applications open once a project reaches Stage 8 (final assessment and incubation readiness).",
            "incubation_requires_final_stage",
        )
    if not (app_row.motivation or "").strip() or len(app_row.motivation.strip()) < 20:
        raise unprocessable("Provide a motivation of at least 20 characters before submitting.", "motivation_required")
    readiness = compute_readiness(db, project)
    app_row.readiness_score = readiness["score"]
    app_row.readiness_assessment = readiness
    if not app_row.readiness_summary:
        app_row.readiness_summary = (
            f"Automated readiness snapshot: {readiness['score']}% ({readiness['level']}). "
            f"{readiness['approved_stages']}/{readiness['total_stages']} stages approved."
        )
    app_row.status = IncubationApplicationStatus.SUBMITTED
    app_row.submitted_by = user.id
    db.flush()
    record_audit(db, user, "incubation.application_submitted", "incubation_application", app_row.id, {
        "project_id": str(project.id), "readiness_score": app_row.readiness_score,
    }, request)
    reviewers = list(dict.fromkeys(supervisor_user_ids(db, project.id) + _incubation_staff_ids(db)))
    notify_svc.notify_many(
        db, reviewers, "incubation_submitted", "Incubation application submitted",
        f"{project.title} ({project.project_code}) was submitted for incubation with a readiness score of {app_row.readiness_score}%.",
        link=f"/app/incubation/{app_row.id}", data={"application_id": str(app_row.id), "project_id": str(project.id)},
        email=True, background_tasks=background_tasks,
    )
    db.commit()
    db.refresh(app_row)
    return _app_out(db, app_row)


@router.post("/incubation/applications/{application_id}/readiness")
def assess_readiness(application_id: str, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    app_row = _app_or_404(db, application_id)
    project = _app_access(db, user, app_row)
    if not (_is_active_member(db, user, project.id) or can_review_project(db, user, project) or _has_any(
        user, "incubation:review", "incubation:decide", "incubation:manage"
    )):
        raise forbidden("You cannot run readiness assessment for this application.")
    if app_row.status in {IncubationApplicationStatus.APPROVED, IncubationApplicationStatus.INCUBATING}:
        raise conflict("Readiness cannot be recalculated after approval.", "application_approved")
    readiness = compute_readiness(db, project)
    app_row.readiness_score = readiness["score"]
    app_row.readiness_assessment = readiness
    app_row.readiness_summary = (
        f"Automated readiness snapshot: {readiness['score']}% ({readiness['level']}). "
        f"{readiness['approved_stages']}/{readiness['total_stages']} stages approved."
    )
    record_audit(db, user, "incubation.readiness_computed", "incubation_application", app_row.id, {
        "project_id": str(project.id), "score": readiness["score"], "level": readiness["level"], "method": readiness["method"],
    }, request)
    db.commit()
    db.refresh(app_row)
    return _app_out(db, app_row)


class RecommendIn(BaseModel):
    notes: str | None = Field(default=None, max_length=3000)


@router.post("/incubation/applications/{application_id}/recommend")
def recommend_application(
    application_id: str,
    payload: RecommendIn,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    actor: User = Depends(require_perms("incubation:review")),
):
    app_row = _app_or_404(db, application_id)
    project = _app_access(db, actor, app_row)
    if app_row.status not in {IncubationApplicationStatus.SUBMITTED, IncubationApplicationStatus.UNDER_REVIEW}:
        raise conflict(f"Only submitted applications can be recommended (current: {app_row.status}).", "application_not_submitted")
    if app_row.readiness_score is None:
        readiness = compute_readiness(db, project)
        app_row.readiness_score = readiness["score"]
        app_row.readiness_assessment = readiness
    minimum = get_int(db, "incubation.min_readiness_score")
    if app_row.readiness_score < minimum:
        raise AppError(
            409, "below_readiness_threshold",
            f"Readiness score {app_row.readiness_score}% is below the configured minimum of {minimum}%. Recalculate after strengthening the application.",
            fields={"readiness_score": app_row.readiness_score, "minimum": minimum},
        )
    app_row.status = IncubationApplicationStatus.RECOMMENDED
    app_row.recommended_by = actor.id
    app_row.recommended_at = utcnow()
    app_row.recommendation_notes = payload.notes
    project.incubation_status = IncubationStatus.RECOMMENDED
    record_audit(db, actor, "incubation.application_recommended", "incubation_application", app_row.id, {
        "project_id": str(project.id), "readiness_score": app_row.readiness_score,
    }, request)
    targets = list(dict.fromkeys(
        member_user_ids(db, project.id) + _incubation_staff_ids(db)
    ))
    notify_svc.notify_many(
        db, targets, "incubation_recommended", "Incubation application recommended",
        f"{project.title} was recommended for incubation review (readiness {app_row.readiness_score}%).",
        link=f"/app/incubation/{app_row.id}", data={"application_id": str(app_row.id), "project_id": str(project.id)},
        email=True, background_tasks=background_tasks,
    )
    db.commit()
    db.refresh(app_row)
    return _app_out(db, app_row)


class DecisionIn(BaseModel):
    decision: str = Field(pattern="^(approved|rejected)$")
    notes: str | None = Field(default=None, max_length=5000)
    cohort: str | None = Field(default=None, max_length=80)


@router.post("/incubation/applications/{application_id}/decision")
def decide_application(
    application_id: str,
    payload: DecisionIn,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    actor: User = Depends(require_perms("incubation:decide")),
):
    app_row = _app_or_404(db, application_id)
    project = _app_access(db, actor, app_row)
    if app_row.status != IncubationApplicationStatus.RECOMMENDED:
        raise conflict(
            f"Only recommended applications can be approved or rejected (current: {app_row.status}). A supervisor or reviewer must recommend the application first.",
            "application_not_recommended",
        )
    if payload.decision == "rejected" and not (payload.notes or "").strip():
        raise unprocessable("Explain why the application is rejected in notes.", "decision_notes_required")
    app_row.decision_by = actor.id
    app_row.decision_at = utcnow()
    app_row.decision_notes = payload.notes
    if payload.cohort:
        app_row.cohort = payload.cohort
    if payload.decision == "approved":
        app_row.status = IncubationApplicationStatus.APPROVED
        if payload.cohort:
            app_row.cohort = payload.cohort
        db.flush()
        complete_incubation_application(db, app_row, actor, payload.notes, background_tasks)
    else:
        app_row.status = IncubationApplicationStatus.REJECTED
        project.incubation_status = IncubationStatus.NONE
        notify_svc.notify_many(
            db, member_user_ids(db, project.id), "incubation_rejected", "Incubation application not approved",
            f"The incubation application for {project.title} was not approved." + (f" Notes: {payload.notes}" if payload.notes else ""),
            link=f"/app/incubation/{app_row.id}", data={"application_id": str(app_row.id), "project_id": str(project.id)},
            email=True, background_tasks=background_tasks,
        )
    record_audit(db, actor, "incubation.application_decided", "incubation_application", app_row.id, {
        "project_id": str(project.id), "decision": payload.decision, "notes": payload.notes, "cohort": app_row.cohort,
    }, request)
    db.commit()
    db.refresh(app_row)
    db.refresh(project)
    out = _app_out(db, app_row)
    out["project"] = project_brief(project)
    return out


# =========================================================================== funding opportunities
def opportunity_out(o: FundingOpportunity) -> dict:
    today = date.today()
    return {
        "id": str(o.id),
        "title": o.title,
        "provider": o.provider,
        "description": o.description,
        "eligibility": o.eligibility,
        "amount_min": o.amount_min,
        "amount_max": o.amount_max,
        "currency": o.currency,
        "deadline": o.deadline.isoformat() if o.deadline else None,
        "application_url": o.application_url,
        "is_active": o.is_active,
        "is_open": bool(o.is_active and (o.deadline is None or o.deadline >= today)),
        "created_at": iso(o.created_at),
        "updated_at": iso(o.updated_at),
    }


def _validate_deadline(value: date | str | None) -> date | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value))
    except ValueError:
        raise unprocessable("deadline must be an ISO date (YYYY-MM-DD).", "invalid_deadline")


class OpportunityIn(BaseModel):
    title: str = Field(min_length=3, max_length=300)
    provider: str = Field(min_length=2, max_length=200)
    description: str | None = None
    eligibility: str | None = None
    amount_min: float | None = Field(default=None, ge=0)
    amount_max: float | None = Field(default=None, ge=0)
    currency: str = Field(default="NGN", min_length=3, max_length=8)
    deadline: date | None = None
    application_url: str | None = None
    is_active: bool = True


class OpportunityPatch(BaseModel):
    title: str | None = Field(default=None, min_length=3, max_length=300)
    provider: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = None
    eligibility: str | None = None
    amount_min: float | None = Field(default=None, ge=0)
    amount_max: float | None = Field(default=None, ge=0)
    currency: str | None = Field(default=None, min_length=3, max_length=8)
    deadline: date | None = None
    application_url: str | None = None
    is_active: bool | None = None


@router.get("/funding-opportunities")
def list_funding_opportunities(
    include_inactive: bool = False,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    q = db.query(FundingOpportunity)
    if not (include_inactive and has_perm(user, "incubation:manage_funding")):
        q = q.filter(FundingOpportunity.is_active.is_(True))
    rows = q.order_by(FundingOpportunity.deadline.asc().nullslast(), FundingOpportunity.created_at.desc()).all()
    return [opportunity_out(o) for o in rows]


@router.post("/funding-opportunities", status_code=201)
def create_funding_opportunity(
    payload: OpportunityIn,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_perms("incubation:manage_funding")),
):
    if payload.amount_min is not None and payload.amount_max is not None and payload.amount_min > payload.amount_max:
        raise unprocessable("amount_min cannot be greater than amount_max.", "invalid_amount_range")
    o = FundingOpportunity(
        title=payload.title.strip(), provider=payload.provider.strip(), description=payload.description,
        eligibility=payload.eligibility, amount_min=payload.amount_min, amount_max=payload.amount_max,
        currency=payload.currency.strip().upper(), deadline=payload.deadline,
        application_url=clean_url(payload.application_url), is_active=payload.is_active, created_by=actor.id,
    )
    db.add(o)
    db.flush()
    record_audit(db, actor, "funding.opportunity_created", "funding_opportunity", o.id, {"title": o.title}, request)
    db.commit()
    db.refresh(o)
    return opportunity_out(o)


@router.patch("/funding-opportunities/{opportunity_id}")
def update_funding_opportunity(
    opportunity_id: str,
    payload: OpportunityPatch,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_perms("incubation:manage_funding")),
):
    o = get_or_404(db, FundingOpportunity, opportunity_id, "Funding opportunity")
    data = payload.model_dump(exclude_unset=True)
    new_min = data.get("amount_min", o.amount_min)
    new_max = data.get("amount_max", o.amount_max)
    if new_min is not None and new_max is not None and new_min > new_max:
        raise unprocessable("amount_min cannot be greater than amount_max.", "invalid_amount_range")
    if "application_url" in data:
        data["application_url"] = clean_url(data["application_url"])
    if "currency" in data and data["currency"]:
        data["currency"] = data["currency"].strip().upper()
    for field in (
        "title", "provider", "description", "eligibility", "amount_min", "amount_max", "currency", "deadline",
        "application_url", "is_active",
    ):
        if field in data:
            setattr(o, field, data[field])
    record_audit(db, actor, "funding.opportunity_updated", "funding_opportunity", o.id, {"fields": sorted(data.keys())}, request)
    db.commit()
    db.refresh(o)
    return opportunity_out(o)


# =========================================================================== funding applications
def funding_application_out(db: Session, fa: FundingApplication) -> dict:
    def _brief(uid):
        return user_brief(db.get(User, uid)) if uid else None

    return {
        "id": str(fa.id),
        "opportunity_id": str(fa.opportunity_id),
        "opportunity": opportunity_out(fa.opportunity) if fa.opportunity else None,
        "project_id": str(fa.project_id),
        "project": project_brief(fa.project) if fa.project else None,
        "submitted_by": _brief(fa.submitted_by),
        "status": fa.status,
        "amount_requested": fa.amount_requested,
        "summary": fa.summary,
        "document_ids": fa.document_ids or [],
        "decision_notes": fa.decision_notes,
        "decided_by": _brief(fa.decided_by),
        "decided_at": iso(fa.decided_at),
        "created_at": iso(fa.created_at),
        "updated_at": iso(fa.updated_at),
    }


class FundingApplyIn(BaseModel):
    project_id: uuid.UUID
    amount_requested: float | None = Field(default=None, gt=0)
    summary: str = Field(min_length=10, max_length=5000)
    document_ids: list[str] = Field(default_factory=list)


@router.post("/funding-opportunities/{opportunity_id}/apply", status_code=201)
def apply_for_funding(
    opportunity_id: str,
    payload: FundingApplyIn,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    opportunity = get_or_404(db, FundingOpportunity, opportunity_id, "Funding opportunity")
    if not opportunity.is_active:
        raise conflict("This funding opportunity is no longer active.", "funding_closed")
    if opportunity.deadline is not None and opportunity.deadline < date.today():
        raise conflict("The deadline for this funding opportunity has passed.", "funding_deadline_passed")
    project = get_project(db, user, payload.project_id)
    if not _is_active_member(db, user, project.id):
        raise forbidden("Only active project members can apply for funding.")
    docs = _validate_docs(db, project.id, payload.document_ids)
    if payload.amount_requested is not None and opportunity.amount_max is not None and payload.amount_requested > opportunity.amount_max:
        raise unprocessable("amount_requested exceeds the opportunity's maximum amount.", "amount_exceeds_maximum")
    existing = (
        db.query(FundingApplication)
        .filter(
            FundingApplication.opportunity_id == opportunity.id,
            FundingApplication.project_id == project.id,
            FundingApplication.status.in_(["submitted", "under_review", "approved"]),
        )
        .first()
    )
    if existing is not None:
        raise conflict("This project already has an active application for this funding opportunity.", "funding_application_exists")
    fa = FundingApplication(
        opportunity_id=opportunity.id, project_id=project.id, submitted_by=user.id, status="submitted",
        amount_requested=payload.amount_requested, summary=payload.summary.strip(), document_ids=docs,
    )
    db.add(fa)
    db.flush()
    record_audit(db, user, "funding.application_submitted", "funding_application", fa.id, {
        "opportunity_id": str(opportunity.id), "project_id": str(project.id), "amount_requested": fa.amount_requested,
    }, request)
    reviewers = list(dict.fromkeys(supervisor_user_ids(db, project.id) + _incubation_staff_ids(db)))
    notify_svc.notify_many(
        db, reviewers, "funding_application_submitted", "Funding application submitted",
        f"{project.title} applied to '{opportunity.title}' ({opportunity.provider}).",
        link="/app/incubation", data={"funding_application_id": str(fa.id), "project_id": str(project.id)},
        email=True, background_tasks=background_tasks,
    )
    db.commit()
    db.refresh(fa)
    return funding_application_out(db, fa)


@router.get("/funding-applications")
def list_funding_applications(
    opportunity_id: str | None = None,
    project_id: str | None = None,
    status_filter: str | None = Query(None, alias="status"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    q = db.query(FundingApplication)
    if project_id:
        project = get_project(db, user, project_id)
        q = q.filter(FundingApplication.project_id == project.id)
    ids = accessible_project_ids(db, user)
    if ids is not None:
        if not ids:
            return []
        q = q.filter(FundingApplication.project_id.in_(list(ids)))
    if opportunity_id:
        q = q.filter(FundingApplication.opportunity_id == parse_uuid(opportunity_id, "Funding opportunity"))
    if status_filter:
        q = q.filter(FundingApplication.status == status_filter)
    rows = q.order_by(FundingApplication.created_at.desc()).all()
    return [funding_application_out(db, fa) for fa in rows]


class FundingDecisionIn(BaseModel):
    decision: str = Field(pattern="^(approved|rejected)$")
    notes: str | None = Field(default=None, max_length=5000)
    amount_approved: float | None = Field(default=None, gt=0)


@router.post("/funding-applications/{application_id}/decision")
def decide_funding_application(
    application_id: str,
    payload: FundingDecisionIn,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    actor: User = Depends(require_perms("incubation:decide")),
):
    fa = get_or_404(db, FundingApplication, application_id, "Funding application")
    project = get_project(db, actor, fa.project_id)
    if fa.status not in {"submitted", "under_review"}:
        raise conflict(f"This funding application has already been decided (status: {fa.status}).", "funding_already_decided")
    if payload.decision == "rejected" and not (payload.notes or "").strip():
        raise unprocessable("Explain why the funding application is rejected in notes.", "decision_notes_required")
    fa.status = payload.decision
    fa.decided_by = actor.id
    fa.decided_at = utcnow()
    fa.decision_notes = payload.notes
    record_audit(db, actor, "funding.application_decided", "funding_application", fa.id, {
        "project_id": str(project.id), "decision": payload.decision, "amount_approved": payload.amount_approved,
    }, request)
    notify_svc.notify_many(
        db, member_user_ids(db, project.id), "funding_application_decided", f"Funding application {payload.decision}",
        f"The funding application for '{project.title}' was {payload.decision}."
        + (f" Notes: {payload.notes}" if payload.notes else ""),
        link=f"/app/projects/{project.id}?tab=incubation",
        data={"funding_application_id": str(fa.id), "project_id": str(project.id)},
        email=True, background_tasks=background_tasks,
    )
    db.commit()
    db.refresh(fa)
    out = funding_application_out(db, fa)
    if payload.amount_approved is not None:
        out["amount_approved"] = payload.amount_approved
    return out


# =========================================================================== startup profiles
def startup_admin_out(p: StartupProfile) -> dict:
    return {
        "id": str(p.id),
        "project_id": str(p.project_id),
        "startup_name": p.startup_name,
        "tagline": p.tagline,
        "description": p.description,
        "sector": p.sector,
        "stage": p.stage,
        "registration_status": p.registration_status,
        "registration_verified": p.registration_verified,
        "registration_evidence_document_id": str(p.registration_evidence_document_id) if p.registration_evidence_document_id else None,
        "verified_by": str(p.verified_by) if p.verified_by else None,
        "verified_at": iso(p.verified_at),
        "website": p.website,
        "contact_email": p.contact_email,
        "traction": p.traction or {},
        "funding_raised": p.funding_raised,
        "team_size": p.team_size,
        "is_public": p.is_public,
        "created_at": iso(p.created_at),
        "updated_at": iso(p.updated_at),
    }


def startup_public_out(p: StartupProfile) -> dict:
    """Public directory representation. Business registration is only ever claimed when verified by the university."""
    verified = bool(p.registration_verified)
    if verified:
        registration = {"verified": True, "status": "verified", "label": "Registration verified by AUST"}
    elif p.registration_status == "in_progress":
        registration = {"verified": False, "status": "in_progress", "label": "Registration in progress (not verified)"}
    else:
        registration = {"verified": False, "status": "unverified", "label": "Not verified"}
    project = p.project
    return {
        "id": str(p.id),
        "startup_name": p.startup_name,
        "tagline": p.tagline,
        "description": p.description,
        "sector": p.sector,
        "stage": p.stage,
        "website": p.website,
        "team_size": p.team_size,
        "traction": p.traction or {},
        "funding_raised": p.funding_raised,
        "registration_verified": verified,
        "registration": registration,
        "project_id": str(p.project_id),
        "project": {
            "project_code": project.project_code,
            "title": project.title,
            "department": project.department.name if project and project.department else None,
            "faculty": project.faculty.name if project and project.faculty else None,
            "incubation_status": project.incubation_status,
        } if project else None,
        "created_at": iso(p.created_at),
    }


class StartupIn(BaseModel):
    startup_name: str = Field(min_length=2, max_length=240)
    tagline: str | None = Field(default=None, max_length=300)
    description: str | None = None
    sector: str | None = Field(default=None, max_length=120)
    stage: str = "idea"
    registration_status: str = "not_registered"
    registration_evidence_document_id: uuid.UUID | None = None
    website: str | None = None
    contact_email: EmailStr | None = None
    traction: dict = Field(default_factory=dict)
    funding_raised: float = Field(default=0.0, ge=0)
    team_size: int = Field(default=1, ge=1, le=100000)
    is_public: bool = False


@router.get("/projects/{project_id}/startup")
def get_startup(project_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    profile = db.query(StartupProfile).filter(StartupProfile.project_id == project.id).first()
    if profile is None:
        raise not_found("Startup profile")
    return startup_admin_out(profile)


@router.put("/projects/{project_id}/startup")
def upsert_startup(
    project_id: str,
    payload: StartupIn,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = get_project(db, user, project_id)
    if not _manage_project(db, user, project):
        raise forbidden("Only the project owner, leader or authorized incubation staff can manage the startup profile.")
    if payload.stage not in STARTUP_STAGES:
        raise unprocessable("stage must be one of: " + ", ".join(sorted(STARTUP_STAGES)), "invalid_startup_stage")
    if payload.registration_status not in REGISTRATION_STATUSES:
        raise unprocessable(
            "registration_status must be one of: " + ", ".join(sorted(REGISTRATION_STATUSES)), "invalid_registration_status"
        )
    if payload.registration_evidence_document_id is not None:
        doc = db.get(Document, payload.registration_evidence_document_id)
        if doc is None or doc.deleted_at is not None or doc.project_id != project.id:
            raise unprocessable(
                "registration_evidence_document_id must reference a document uploaded to this project.", "invalid_document"
            )
    profile = db.query(StartupProfile).filter(StartupProfile.project_id == project.id).first()
    previous_registration = (
        profile.registration_status, profile.registration_evidence_document_id, profile.registration_verified
    ) if profile else None
    if profile is None:
        profile = StartupProfile(project_id=project.id, startup_name=payload.startup_name.strip())
        db.add(profile)
    profile.startup_name = payload.startup_name.strip()
    profile.tagline = payload.tagline
    profile.description = payload.description
    profile.sector = payload.sector
    profile.stage = payload.stage
    profile.registration_status = payload.registration_status
    profile.registration_evidence_document_id = payload.registration_evidence_document_id
    profile.website = clean_url(payload.website)
    profile.contact_email = str(payload.contact_email).lower() if payload.contact_email else None
    profile.traction = payload.traction or {}
    profile.funding_raised = payload.funding_raised
    profile.team_size = payload.team_size
    profile.is_public = payload.is_public
    registration_changed = previous_registration is None or (
        previous_registration[0] != profile.registration_status
        or previous_registration[1] != profile.registration_evidence_document_id
    )
    if registration_changed and profile.registration_verified:
        # Any change to a verified registration claim requires re-verification.
        profile.registration_verified = False
        profile.verified_by = None
        profile.verified_at = None
    if previous_registration is None or not project.is_startup:
        project.is_startup = True
    db.flush()
    record_audit(db, user, "startup.profile_updated", "startup_profile", profile.id, {
        "project_id": str(project.id), "is_public": profile.is_public, "registration_status": profile.registration_status,
        "registration_verified": profile.registration_verified,
    }, request)
    db.commit()
    db.refresh(profile)
    out = startup_admin_out(profile)
    if profile.is_public:
        out["public_listing"] = startup_public_out(profile)
    return out


class VerifyStartupIn(BaseModel):
    verified: bool = True
    notes: str | None = Field(default=None, max_length=2000)


@router.post("/projects/{project_id}/startup/verify")
def verify_startup(
    project_id: str,
    payload: VerifyStartupIn,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    actor: User = Depends(require_perms("startups:verify")),
):
    project = get_project(db, actor, project_id)
    profile = db.query(StartupProfile).filter(StartupProfile.project_id == project.id).first()
    if profile is None:
        raise not_found("Startup profile")
    if payload.verified:
        if profile.registration_status != "registered":
            raise unprocessable(
                "The startup profile must declare registration_status 'registered' before it can be verified.", "registration_not_declared"
            )
        if profile.registration_evidence_document_id is None:
            raise unprocessable(
                "Upload registration evidence to the project and attach it to the startup profile before verification.",
                "registration_evidence_required",
            )
        doc = db.get(Document, profile.registration_evidence_document_id)
        if doc is None or doc.deleted_at is not None:
            raise unprocessable("The attached registration evidence document is missing.", "registration_evidence_required")
        profile.registration_verified = True
        profile.verified_by = actor.id
        profile.verified_at = utcnow()
    else:
        profile.registration_verified = False
        profile.verified_by = None
        profile.verified_at = None
    db.flush()
    record_audit(db, actor, "startup.registration_verification", "startup_profile", profile.id, {
        "project_id": str(project.id), "verified": profile.registration_verified, "notes": payload.notes,
        "evidence_document_id": str(profile.registration_evidence_document_id) if profile.registration_evidence_document_id else None,
    }, request)
    notify_svc.notify_many(
        db, member_user_ids(db, project.id), "startup_verification_updated", "Startup registration verification updated",
        f"The business registration for {profile.startup_name} is now "
        + ("verified by the university." if profile.registration_verified else "not verified."),
        link=f"/app/projects/{project.id}?tab=incubation", data={"project_id": str(project.id)},
        email=True, background_tasks=background_tasks,
    )
    db.commit()
    db.refresh(profile)
    return startup_admin_out(profile)


# =========================================================================== investor interests
def interest_out(i: InvestorInterest) -> dict:
    return {
        "id": str(i.id),
        "project_id": str(i.project_id),
        "organization_name": i.organization_name,
        "contact_name": i.contact_name,
        "contact_email": i.contact_email,
        "interest_type": i.interest_type,
        "message": i.message,
        "status": i.status,
        "created_by": str(i.created_by) if i.created_by else None,
        "created_at": iso(i.created_at),
        "updated_at": iso(i.updated_at),
    }


def _can_view_interests(db: Session, user: User, project: Project) -> bool:
    return bool(
        _manage_project(db, user, project)
        or _has_any(user, "incubation:manage", "incubation:decide")
        or is_chancellor(user)
    )


def _can_record_interests(db: Session, user: User, project: Project) -> bool:
    return _can_view_interests(db, user, project) or can_review_project(db, user, project)


@router.get("/projects/{project_id}/investor-interests")
def list_investor_interests(project_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    if not _can_view_interests(db, user, project):
        raise forbidden("Only the project owner/leader or authorized incubation staff can view investor interests.")
    rows = (
        db.query(InvestorInterest).filter(InvestorInterest.project_id == project.id)
        .order_by(InvestorInterest.created_at.desc()).all()
    )
    return [interest_out(i) for i in rows]


class InterestIn(BaseModel):
    organization_name: str = Field(min_length=2, max_length=240)
    contact_name: str | None = Field(default=None, max_length=200)
    contact_email: EmailStr
    interest_type: str = "investment"
    message: str | None = Field(default=None, max_length=4000)
    status: str = "new"


@router.post("/projects/{project_id}/investor-interests", status_code=201)
def create_investor_interest(
    project_id: str,
    payload: InterestIn,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = get_project(db, user, project_id)
    if not _can_record_interests(db, user, project):
        raise forbidden("Only the project owner/leader or authorized incubation staff can record investor interests.")
    if payload.interest_type not in INTEREST_TYPES:
        raise unprocessable("interest_type must be one of: " + ", ".join(sorted(INTEREST_TYPES)), "invalid_interest_type")
    if payload.status not in INTEREST_STATUSES:
        raise unprocessable("status must be one of: " + ", ".join(sorted(INTEREST_STATUSES)), "invalid_interest_status")
    interest = InvestorInterest(
        project_id=project.id, organization_name=payload.organization_name.strip(), contact_name=payload.contact_name,
        contact_email=str(payload.contact_email).lower(), interest_type=payload.interest_type, message=payload.message,
        status=payload.status, created_by=user.id,
    )
    db.add(interest)
    db.flush()
    record_audit(db, user, "investor_interest.created", "investor_interest", interest.id, {
        "project_id": str(project.id), "organization_name": interest.organization_name, "interest_type": interest.interest_type,
    }, request)
    targets = list(dict.fromkeys(
        [m.user_id for m in project.members if m.is_active and m.role in {"owner", "leader"} and m.user_id != user.id]
        + _incubation_staff_ids(db)
    ))
    notify_svc.notify_many(
        db, targets, "investor_interest_received", "New investor interest recorded",
        f"{interest.organization_name} expressed {interest.interest_type} interest in {project.title}.",
        link=f"/app/projects/{project.id}?tab=incubation",
        data={"project_id": str(project.id), "investor_interest_id": str(interest.id)},
        email=True, background_tasks=background_tasks,
    )
    db.commit()
    db.refresh(interest)
    return interest_out(interest)


class InterestPatch(BaseModel):
    status: str | None = None
    message: str | None = Field(default=None, max_length=4000)
    interest_type: str | None = None
    contact_name: str | None = Field(default=None, max_length=200)


@router.patch("/investor-interests/{interest_id}")
def update_investor_interest(
    interest_id: str,
    payload: InterestPatch,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    interest = get_or_404(db, InvestorInterest, interest_id, "Investor interest")
    project = get_project(db, user, interest.project_id)
    if not _can_record_interests(db, user, project):
        raise forbidden("Only the project owner/leader or authorized incubation staff can update investor interests.")
    data = payload.model_dump(exclude_unset=True)
    if "status" in data and data["status"] not in INTEREST_STATUSES:
        raise unprocessable("status must be one of: " + ", ".join(sorted(INTEREST_STATUSES)), "invalid_interest_status")
    if "interest_type" in data and data["interest_type"] not in INTEREST_TYPES:
        raise unprocessable("interest_type must be one of: " + ", ".join(sorted(INTEREST_TYPES)), "invalid_interest_type")
    for field in ("status", "message", "interest_type", "contact_name"):
        if field in data:
            setattr(interest, field, data[field])
    record_audit(db, user, "investor_interest.updated", "investor_interest", interest.id, {
        "project_id": str(project.id), "fields": sorted(data.keys()), "status": interest.status,
    }, request)
    db.commit()
    db.refresh(interest)
    return interest_out(interest)
