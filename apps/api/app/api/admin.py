from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.api.serializers import iso, user_brief
from app.api.utils import get_or_404, page_params, paginate
from app.core.audit import record_audit
from app.core.config import get_settings
from app.core.constants import (
    ROLE_LABELS,
    AppealStatus,
    GradeStatus,
    IdeaStatus,
    IncubationApplicationStatus,
    IncubationStatus,
    MilestoneStatus,
    ProjectStatus,
    RoleName,
    StageStatus,
)
from app.core.database import get_engine
from app.core.deps import get_db, require_perms
from app.core.errors import conflict, not_found, unprocessable
from app.core.permissions import has_perm, primary_role, role_names
from app.core.security import encrypt_secret
from app.core.settings_service import DEFAULT_SETTINGS, all_settings, set_setting
from app.core.utils import ensure_utc, utcnow
from app.models.ai import AIAgent, AIProvider, AIUsageRecord, Job
from app.models.assessment import Assessment, Grade, GradeAppeal
from app.models.auth import AuditLog, SystemSetting, User
from app.models.development import Document, Milestone, ProjectStage, StageTemplate
from app.models.incubation import FundingApplication, FundingOpportunity, IncubationApplication, StartupProfile
from app.models.library import LibraryResource
from app.models.projects import Idea, Project
from app.models.university import AcademicSession, Semester, StaffProfile, StudentProfile
from app.services.ai_gateway import get_default_provider, provider_public, provider_is_configured
from app.services.ai_service import usage_summary

router = APIRouter(prefix="/admin", tags=["Administration"])


# --------------------------------------------------------------------------- overview / command centre
def _count(db: Session, model, *criteria) -> int:
    q = db.query(func.count(model.id))
    if criteria:
        q = q.filter(*criteria)
    return int(q.scalar() or 0)


def _overdue_projects(db: Session, now) -> dict:
    """Active projects with an overdue active stage or overdue pending milestone."""
    risk: dict = {}

    stage_rows = (
        db.query(ProjectStage.project_id, func.min(ProjectStage.due_date), func.count(ProjectStage.id))
        .join(Project, Project.id == ProjectStage.project_id)
        .filter(
            Project.status == ProjectStatus.ACTIVE,
            ProjectStage.status == StageStatus.ACTIVE,
            ProjectStage.due_date.isnot(None),
            ProjectStage.due_date < now,
        )
        .group_by(ProjectStage.project_id)
        .all()
    )
    for project_id, earliest_due, count in stage_rows:
        entry = risk.setdefault(project_id, {"stages": 0, "milestones": 0, "earliest_due": None})
        entry["stages"] = int(count or 0)
        entry["earliest_due"] = ensure_utc(earliest_due)

    milestone_rows = (
        db.query(Milestone.project_id, func.min(Milestone.due_date), func.count(Milestone.id))
        .join(Project, Project.id == Milestone.project_id)
        .filter(
            Project.status == ProjectStatus.ACTIVE,
            Milestone.status == MilestoneStatus.PENDING,
            Milestone.due_date.isnot(None),
            Milestone.due_date < now,
        )
        .group_by(Milestone.project_id)
        .all()
    )
    for project_id, earliest_due, count in milestone_rows:
        entry = risk.setdefault(project_id, {"stages": 0, "milestones": 0, "earliest_due": None})
        entry["milestones"] = int(count or 0)
        due = ensure_utc(earliest_due)
        if due is not None and (entry["earliest_due"] is None or due < entry["earliest_due"]):
            entry["earliest_due"] = due
    return risk


@router.get("/overview")
def admin_overview(db: Session = Depends(get_db), user: User = Depends(require_perms("admin:dashboard"))):
    """Shared command centre for super administrators and the Idea Chancellor.

    Returns live KPI counters, actionable oversight queues, recent audit activity (only for
    `audit:view` holders) and capability flags used to tailor the web console. Platform
    configuration endpoints keep their stricter admin-only permission checks.
    """
    now = utcnow()
    limit = 6

    # ---------------------------------------------------------------- live KPI counters
    risk = _overdue_projects(db, now)
    users_total = _count(db, User, User.deleted_at.is_(None))
    users_active = _count(db, User, User.deleted_at.is_(None), User.is_active.is_(True))
    students_total = _count(db, StudentProfile)
    staff_total = _count(db, StaffProfile)

    ideas_pending_statuses = (IdeaStatus.SUBMITTED, IdeaStatus.UNDER_REVIEW)
    ideas_total = _count(db, Idea)
    ideas_pending = _count(db, Idea, Idea.status.in_(ideas_pending_statuses))

    projects_total = _count(db, Project, Project.status != ProjectStatus.ARCHIVED)
    projects_active = _count(db, Project, Project.status.in_((ProjectStatus.ACTIVE, ProjectStatus.ON_HOLD)))
    projects_incubating = _count(db, Project, Project.incubation_status == IncubationStatus.INCUBATING)
    stages_pending = _count(db, ProjectStage, ProjectStage.status == StageStatus.SUBMITTED)
    assessments_pending = _count(db, Assessment, Assessment.status == "submitted")

    grades_draft = _count(db, Grade, Grade.status == GradeStatus.DRAFT)
    grades_approved = _count(db, Grade, Grade.status == GradeStatus.APPROVED)
    grades_published = _count(db, Grade, Grade.status.in_((GradeStatus.PUBLISHED, GradeStatus.LOCKED)))
    appeals_open_statuses = (AppealStatus.SUBMITTED, AppealStatus.UNDER_REVIEW)
    appeals_open = _count(db, GradeAppeal, GradeAppeal.status.in_(appeals_open_statuses))

    incubation_open_statuses = (
        IncubationApplicationStatus.SUBMITTED,
        IncubationApplicationStatus.UNDER_REVIEW,
        IncubationApplicationStatus.RECOMMENDED,
    )
    incubation_open = _count(db, IncubationApplication, IncubationApplication.status.in_(incubation_open_statuses))
    incubation_awaiting_decision = _count(
        db, IncubationApplication, IncubationApplication.status == IncubationApplicationStatus.RECOMMENDED
    )
    funding_open_statuses = ("submitted", "under_review")
    funding_open = _count(db, FundingApplication, FundingApplication.status.in_(funding_open_statuses))

    startup_pending_statuses = ("in_progress", "registered")
    startups_total = _count(db, StartupProfile)
    startups_verified = _count(db, StartupProfile, StartupProfile.registration_verified.is_(True))
    startups_pending_verification = _count(
        db,
        StartupProfile,
        StartupProfile.registration_verified.is_(False),
        StartupProfile.registration_status.in_(startup_pending_statuses),
    )
    library_published = _count(db, LibraryResource, LibraryResource.is_published.is_(True))
    library_drafts = _count(db, LibraryResource, LibraryResource.is_published.is_(False))

    kpis = {
        "users_total": users_total,
        "users_active": users_active,
        "students_total": students_total,
        "staff_total": staff_total,
        "ideas_total": ideas_total,
        "ideas_pending": ideas_pending,
        "projects_total": projects_total,
        "projects_active": projects_active,
        "projects_at_risk": len(risk),
        "projects_incubating": projects_incubating,
        "stages_pending": stages_pending,
        "assessments_pending": assessments_pending,
        "grades_draft": grades_draft,
        "grades_approved": grades_approved,
        "grades_published": grades_published,
        "appeals_open": appeals_open,
        "incubation_open": incubation_open,
        "incubation_awaiting_decision": incubation_awaiting_decision,
        "funding_open": funding_open,
        "startups_total": startups_total,
        "startups_verified": startups_verified,
        "startups_pending_verification": startups_pending_verification,
        "library_published": library_published,
        "library_drafts": library_drafts,
    }

    # ---------------------------------------------------------------- actionable queues
    idea_rows = (
        db.query(Idea)
        .filter(Idea.status.in_(ideas_pending_statuses))
        .order_by(func.coalesce(Idea.submitted_at, Idea.created_at).asc())
        .limit(limit)
        .all()
    )
    ideas_queue = [
        {
            "id": str(i.id),
            "title": i.title,
            "status": i.status,
            "category": i.category.name if i.category else None,
            "confidentiality_level": i.confidentiality_level,
            "submitted_by": user_brief(i.submitter),
            "submitted_at": iso(i.submitted_at or i.created_at),
        }
        for i in idea_rows
    ]

    stage_rows = (
        db.query(ProjectStage, Project)
        .join(Project, Project.id == ProjectStage.project_id)
        .filter(ProjectStage.status == StageStatus.SUBMITTED)
        .order_by(func.coalesce(ProjectStage.submitted_at, ProjectStage.due_date).asc())
        .limit(limit)
        .all()
    )
    stages_queue = [
        {
            "id": str(ps.id),
            "project_id": str(p.id),
            "project_code": p.project_code,
            "project_title": p.title,
            "stage_number": ps.stage_number,
            "stage_name": ps.name,
            "due_date": iso(ps.due_date),
            "submitted_at": iso(ps.submitted_at),
            "owner": user_brief(p.owner),
        }
        for ps, p in stage_rows
    ]

    assessment_rows = (
        db.query(Assessment, Project)
        .join(Project, Project.id == Assessment.project_id)
        .filter(Assessment.status == "submitted")
        .order_by(func.coalesce(Assessment.submitted_at, Assessment.created_at).asc())
        .limit(limit)
        .all()
    )
    assessments_queue = [
        {
            "id": str(a.id),
            "project_id": str(p.id),
            "project_code": p.project_code,
            "project_title": p.title,
            "stage_number": a.stage_number,
            "assessor_type": a.assessor_type,
            "assessor": user_brief(a.assessor),
            "total_score": a.total_score,
            "percentage": a.percentage,
            "status": a.status,
            "submitted_at": iso(a.submitted_at or a.created_at),
        }
        for a, p in assessment_rows
    ]

    grade_rows = (
        db.query(Grade, Project, User)
        .join(Project, Project.id == Grade.project_id)
        .join(User, User.id == Grade.student_id)
        .filter(Grade.status.in_((GradeStatus.DRAFT, GradeStatus.APPROVED)))
        .order_by(Grade.updated_at.asc())
        .limit(limit)
        .all()
    )
    grades_queue = [
        {
            "id": str(g.id),
            "project_id": str(p.id),
            "project_code": p.project_code,
            "project_title": p.title,
            "student": user_brief(student),
            "percentage": g.percentage,
            "letter_grade": g.letter_grade,
            "completeness": g.completeness,
            "status": g.status,
            "updated_at": iso(g.updated_at),
        }
        for g, p, student in grade_rows
    ]

    appeal_rows = (
        db.query(GradeAppeal, Grade, Project, User)
        .join(Grade, Grade.id == GradeAppeal.grade_id)
        .join(Project, Project.id == Grade.project_id)
        .join(User, User.id == GradeAppeal.student_id)
        .filter(GradeAppeal.status.in_(appeals_open_statuses))
        .order_by(GradeAppeal.created_at.asc())
        .limit(limit)
        .all()
    )
    appeals_queue = [
        {
            "id": str(a.id),
            "grade_id": str(g.id),
            "project_id": str(p.id),
            "project_code": p.project_code,
            "project_title": p.title,
            "student": user_brief(student),
            "reason": a.reason,
            "status": a.status,
            "created_at": iso(a.created_at),
        }
        for a, g, p, student in appeal_rows
    ]

    incubation_rows = (
        db.query(IncubationApplication, Project)
        .join(Project, Project.id == IncubationApplication.project_id)
        .filter(IncubationApplication.status.in_(incubation_open_statuses))
        .order_by(IncubationApplication.updated_at.asc())
        .limit(limit)
        .all()
    )
    incubation_queue = [
        {
            "id": str(a.id),
            "project_id": str(p.id),
            "project_code": p.project_code,
            "project_title": p.title,
            "status": a.status,
            "readiness_score": a.readiness_score,
            "cohort": a.cohort,
            "submitted_by": user_brief(a.submitter),
            "updated_at": iso(a.updated_at),
        }
        for a, p in incubation_rows
    ]

    funding_rows = (
        db.query(FundingApplication, FundingOpportunity, Project)
        .join(FundingOpportunity, FundingOpportunity.id == FundingApplication.opportunity_id)
        .join(Project, Project.id == FundingApplication.project_id)
        .filter(FundingApplication.status.in_(funding_open_statuses))
        .order_by(FundingApplication.created_at.asc())
        .limit(limit)
        .all()
    )
    funding_queue = [
        {
            "id": str(fa.id),
            "opportunity_id": str(opp.id),
            "opportunity_title": opp.title,
            "project_id": str(p.id),
            "project_code": p.project_code,
            "project_title": p.title,
            "status": fa.status,
            "amount_requested": fa.amount_requested,
            "currency": opp.currency,
            "submitted_by": user_brief(db.get(User, fa.submitted_by)),
            "created_at": iso(fa.created_at),
        }
        for fa, opp, p in funding_rows
    ]

    startup_rows = (
        db.query(StartupProfile, Project)
        .join(Project, Project.id == StartupProfile.project_id)
        .filter(
            StartupProfile.registration_verified.is_(False),
            StartupProfile.registration_status.in_(startup_pending_statuses),
        )
        .order_by(StartupProfile.updated_at.desc())
        .limit(limit)
        .all()
    )
    evidence_ids = [s.registration_evidence_document_id for s, _ in startup_rows if s.registration_evidence_document_id]
    valid_evidence = set()
    if evidence_ids:
        valid_evidence = {
            row[0]
            for row in db.query(Document.id).filter(Document.id.in_(evidence_ids), Document.deleted_at.is_(None)).all()
        }
    startups_queue = [
        {
            "id": str(s.id),
            "project_id": str(p.id),
            "project_code": p.project_code,
            "project_title": p.title,
            "startup_name": s.startup_name,
            "registration_status": s.registration_status,
            "evidence_attached": bool(
                s.registration_evidence_document_id and s.registration_evidence_document_id in valid_evidence
            ),
            "stage": s.stage,
            "updated_at": iso(s.updated_at),
        }
        for s, p in startup_rows
    ]

    ordered_risk = sorted(risk.items(), key=lambda item: item[1]["earliest_due"] or now)[:limit]
    risk_projects = (
        {p.id: p for p in db.query(Project).filter(Project.id.in_([pid for pid, _ in ordered_risk])).all()}
        if ordered_risk
        else {}
    )
    at_risk_queue = []
    for project_id, info in ordered_risk:
        p = risk_projects.get(project_id)
        if p is None:
            continue
        at_risk_queue.append(
            {
                "project_id": str(p.id),
                "project_code": p.project_code,
                "title": p.title,
                "current_stage": p.current_stage,
                "stage_status": p.stage_status,
                "owner": user_brief(p.owner),
                "overdue_stages": info["stages"],
                "overdue_milestones": info["milestones"],
                "earliest_due_at": iso(info["earliest_due"]),
            }
        )

    queues = {
        "ideas": {"count": ideas_pending, "items": ideas_queue},
        "stages": {"count": stages_pending, "items": stages_queue},
        "assessments": {"count": assessments_pending, "items": assessments_queue},
        "grades": {"count": grades_draft + grades_approved, "items": grades_queue},
        "appeals": {"count": appeals_open, "items": appeals_queue},
        "incubation": {"count": incubation_open, "items": incubation_queue},
        "funding": {"count": funding_open, "items": funding_queue},
        "startups": {"count": startups_pending_verification, "items": startups_queue},
        "at_risk_projects": {"count": len(risk), "items": at_risk_queue},
    }

    # ---------------------------------------------------------------- recent audit activity (admin only)
    recent_activity = []
    if has_perm(user, "audit:view"):
        activity_rows = (
            db.query(AuditLog, User)
            .outerjoin(User, User.id == AuditLog.actor_id)
            .order_by(AuditLog.created_at.desc())
            .limit(8)
            .all()
        )
        recent_activity = [
            {
                "id": str(a.id),
                "action": a.action,
                "entity_type": a.entity_type,
                "entity_id": a.entity_id,
                "actor": user_brief(actor) if actor else None,
                "actor_role": a.actor_role,
                "created_at": iso(a.created_at),
            }
            for a, actor in activity_rows
        ]

    # ---------------------------------------------------------------- academic context & capabilities
    current_session = db.query(AcademicSession).filter(AcademicSession.is_current.is_(True)).first()
    current_semester = db.query(Semester).filter(Semester.is_current.is_(True)).first()
    viewer_role = primary_role(user)

    capabilities = {
        "overview": True,
        "settings": has_perm(user, "settings:manage"),
        "users": has_perm(user, "users:manage"),
        "roles": has_perm(user, "roles:manage"),
        "org": has_perm(user, "org:manage"),
        "audit": has_perm(user, "audit:view"),
        "ai_configure": has_perm(user, "ai:configure"),
        "health": has_perm(user, "admin:health"),
        "rubrics": has_perm(user, "assessments:manage_rubrics") or has_perm(user, "org:manage"),
        "ideas_review": has_perm(user, "projects:review"),
        "projects": has_perm(user, "projects:view_all")
        or has_perm(user, "projects:view_faculty")
        or has_perm(user, "projects:view_assigned"),
        "assignments": has_perm(user, "projects:manage_assignments"),
        "grades": has_perm(user, "assessments:view_all")
        or has_perm(user, "assessments:approve")
        or has_perm(user, "assessments:grade_supervisor"),
        "appeals": has_perm(user, "assessments:manage_appeals"),
        "incubation": has_perm(user, "incubation:review")
        or has_perm(user, "incubation:decide")
        or has_perm(user, "incubation:manage"),
        "funding": has_perm(user, "incubation:manage_funding") or has_perm(user, "incubation:decide"),
        "startups": has_perm(user, "startups:verify"),
        "library": has_perm(user, "library:view"),
        "library_manage": has_perm(user, "library:manage"),
        "passport": has_perm(user, "passport:issue")
        or has_perm(user, "passport:view_all")
        or has_perm(user, "passport:verify"),
        "analytics": has_perm(user, "analytics:view_university") or has_perm(user, "analytics:view_department"),
        "export": has_perm(user, "analytics:export"),
    }

    return {
        "generated_at": iso(now),
        "viewer": {
            "id": str(user.id),
            "full_name": user.full_name,
            "email": user.email,
            "role": viewer_role,
            "role_label": ROLE_LABELS.get(viewer_role or "", viewer_role),
            "is_super_admin": RoleName.SUPER_ADMIN in role_names(user),
        },
        "current_term": {
            "session": current_session.name if current_session else None,
            "session_status": current_session.status if current_session else None,
            "semester": current_semester.name if current_semester else None,
            "semester_locked": bool(current_semester.is_locked) if current_semester else None,
        },
        "kpis": kpis,
        "queues": queues,
        "recent_activity": recent_activity,
        "capabilities": capabilities,
    }


# --------------------------------------------------------------------------- settings
class SettingsUpdate(BaseModel):
    settings: dict


@router.get("/settings")
def get_settings_endpoint(db: Session = Depends(get_db), user: User = Depends(require_perms("settings:manage"))):
    return {"settings": list(all_settings(db).values())}


@router.put("/settings")
def update_settings(payload: SettingsUpdate, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("settings:manage"))):
    updated = []
    for key, value in (payload.settings or {}).items():
        if key not in DEFAULT_SETTINGS:
            raise unprocessable(f"Unknown setting '{key}'.", "unknown_setting")
        default, _ = DEFAULT_SETTINGS[key]
        if isinstance(default, bool) and not isinstance(value, bool):
            raise unprocessable(f"Setting '{key}' must be true or false.", "invalid_setting_value")
        if isinstance(default, int) and not isinstance(default, bool) and not isinstance(value, (int, float)):
            raise unprocessable(f"Setting '{key}' must be a number.", "invalid_setting_value")
        set_setting(db, key, value, actor.id)
        updated.append(key)
    record_audit(db, actor, "admin.settings_updated", "system_setting", None, {"keys": updated, "values": {k: payload.settings[k] for k in updated}}, request)
    db.commit()
    return {"settings": list(all_settings(db).values()), "updated": updated}


# --------------------------------------------------------------------------- AI agents
class AIAgentIn(BaseModel):
    key: str = Field(min_length=2, max_length=60, pattern=r"^[a-z0-9_]+$")
    name: str = Field(min_length=2, max_length=120)
    description: str | None = None
    system_prompt: str = Field(min_length=20)
    temperature: float | None = Field(default=None, ge=0, le=2)
    allowed_stages: list[int] = Field(default_factory=lambda: list(range(1, 11)))
    keywords: list[str] = Field(default_factory=list)
    order_index: int = 10
    is_active: bool = True


class AIAgentPatch(BaseModel):
    name: str | None = None
    description: str | None = None
    system_prompt: str | None = None
    temperature: float | None = Field(default=None, ge=0, le=2)
    allowed_stages: list[int] | None = None
    keywords: list[str] | None = None
    order_index: int | None = None
    is_active: bool | None = None


def agent_out(a: AIAgent) -> dict:
    return {
        "id": str(a.id), "key": a.key, "name": a.name, "description": a.description, "system_prompt": a.system_prompt,
        "temperature": a.temperature, "allowed_stages": a.allowed_stages or [], "keywords": a.keywords or [],
        "order_index": a.order_index, "is_active": a.is_active,
    }


@router.get("/ai-agents")
def list_agents(db: Session = Depends(get_db), user: User = Depends(require_perms("ai:configure"))):
    return [agent_out(a) for a in db.query(AIAgent).order_by(AIAgent.order_index).all()]


@router.post("/ai-agents", status_code=201)
def create_agent(payload: AIAgentIn, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("ai:configure"))):
    if db.query(AIAgent).filter(AIAgent.key == payload.key).first() is not None:
        raise conflict("An AI agent with this key already exists.", "agent_key_taken")
    stages = sorted({s for s in payload.allowed_stages if 1 <= int(s) <= 10}) or list(range(1, 11))
    agent = AIAgent(
        key=payload.key, name=payload.name, description=payload.description, system_prompt=payload.system_prompt,
        temperature=payload.temperature, allowed_stages=stages, keywords=payload.keywords or [], order_index=payload.order_index, is_active=payload.is_active,
    )
    db.add(agent)
    db.flush()
    record_audit(db, actor, "admin.ai_agent_created", "ai_agent", agent.id, {"key": agent.key}, request)
    db.commit()
    db.refresh(agent)
    return agent_out(agent)


@router.patch("/ai-agents/{agent_id}")
def update_agent(agent_id: str, payload: AIAgentPatch, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("ai:configure"))):
    agent = get_or_404(db, AIAgent, agent_id, "AI agent")
    data = payload.model_dump(exclude_unset=True)
    for field, value in data.items():
        if field == "allowed_stages" and value is not None:
            value = sorted({s for s in value if 1 <= int(s) <= 10}) or list(range(1, 11))
        setattr(agent, field, value)
    record_audit(db, actor, "admin.ai_agent_updated", "ai_agent", agent.id, {"fields": sorted(data.keys())}, request)
    db.commit()
    db.refresh(agent)
    return agent_out(agent)


# --------------------------------------------------------------------------- AI providers
class AIProviderIn(BaseModel):
    name: str = Field(min_length=2, max_length=60, pattern=r"^[a-z0-9_\-]+$")
    provider_type: str = "openrouter"
    base_url: str | None = None
    api_key: str | None = None
    clear_api_key: bool = False
    default_model: str | None = None
    fallback_model: str | None = None
    is_default: bool = False
    is_active: bool = True
    max_output_tokens: int | None = Field(default=1200, ge=64, le=32000)
    temperature: float = Field(default=0.3, ge=0, le=2)
    monthly_token_budget: int | None = Field(default=None, ge=0)
    input_cost_per_million: float | None = Field(default=0.0, ge=0)
    output_cost_per_million: float | None = Field(default=0.0, ge=0)
    config: dict = Field(default_factory=dict)


class AIProvidersPayload(BaseModel):
    providers: list[AIProviderIn]


@router.get("/ai-providers")
def list_providers(db: Session = Depends(get_db), user: User = Depends(require_perms("ai:configure"))):
    rows = db.query(AIProvider).order_by(AIProvider.is_default.desc(), AIProvider.name).all()
    return {"providers": [provider_public(p) for p in rows], "default_provider": next((p.name for p in rows if p.is_default and p.is_active), None)}


@router.put("/ai-providers")
def upsert_providers(payload: AIProvidersPayload, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("ai:configure"))):
    if not payload.providers:
        raise unprocessable("Provide at least one provider configuration.", "providers_required")
    names = [p.name for p in payload.providers]
    if len(set(names)) != len(names):
        raise unprocessable("Provider names must be unique.", "duplicate_provider")
    if sum(1 for p in payload.providers if p.is_default) > 1:
        raise unprocessable("Only one provider can be the default.", "multiple_defaults")
    for item in payload.providers:
        if item.provider_type not in {"local_deterministic", "openrouter", "openai_compatible"}:
            raise unprocessable("provider_type must be local_deterministic, openrouter or openai_compatible.", "invalid_provider_type")
        provider = db.query(AIProvider).filter(AIProvider.name == item.name).first()
        if provider is None:
            provider = AIProvider(name=item.name, provider_type=item.provider_type)
            db.add(provider)
        provider.provider_type = item.provider_type
        provider.base_url = (item.base_url or "").strip() or None
        provider.default_model = (item.default_model or "").strip() or None
        provider.fallback_model = (item.fallback_model or "").strip() or None
        provider.is_active = item.is_active
        provider.max_output_tokens = item.max_output_tokens
        provider.temperature = item.temperature
        provider.monthly_token_budget = item.monthly_token_budget
        provider.input_cost_per_million = item.input_cost_per_million
        provider.output_cost_per_million = item.output_cost_per_million
        provider.config = item.config or {}
        if item.clear_api_key:
            provider.api_key_encrypted = None
        elif item.api_key:
            provider.api_key_encrypted = encrypt_secret(item.api_key.strip())
        if item.is_default:
            db.query(AIProvider).filter(AIProvider.name != item.name).update({"is_default": False}, synchronize_session=False)
            provider.is_default = True
        db.flush()
    # Keep the active-provider setting aligned with the selected default.
    chosen = next((p for p in payload.providers if p.is_default and p.is_active), None)
    set_setting(db, "ai.default_provider", chosen.name if chosen else "local", actor.id)
    record_audit(db, actor, "admin.ai_providers_updated", "ai_provider", None, {"providers": names, "default_provider": chosen.name if chosen else "local"}, request)
    db.commit()
    rows = db.query(AIProvider).order_by(AIProvider.is_default.desc(), AIProvider.name).all()
    return {"providers": [provider_public(p) for p in rows], "default_provider": next((p.name for p in rows if p.is_default and p.is_active), None)}


# --------------------------------------------------------------------------- stage templates (DB-driven journey)
class StageTemplatePatch(BaseModel):
    name: str | None = None
    description: str | None = None
    learning_objectives: list[str] | None = None
    completion_criteria: list[str] | None = None
    is_active: bool | None = None


@router.get("/stage-templates")
def list_stage_templates(db: Session = Depends(get_db), user: User = Depends(require_perms("settings:manage"))):
    return [
        {
            "id": str(t.id), "stage_number": t.stage_number, "name": t.name, "description": t.description,
            "learning_objectives": t.learning_objectives or [], "completion_criteria": t.completion_criteria or [],
            "default_assignments": t.default_assignments or [], "default_milestones": t.default_milestones or [],
            "is_active": t.is_active,
        }
        for t in db.query(StageTemplate).order_by(StageTemplate.stage_number).all()
    ]


@router.patch("/stage-templates/{stage_number}")
def update_stage_template(stage_number: int, payload: StageTemplatePatch, request: Request, db: Session = Depends(get_db), actor: User = Depends(require_perms("settings:manage"))):
    t = db.query(StageTemplate).filter(StageTemplate.stage_number == stage_number).first()
    if t is None:
        raise not_found("Stage template")
    data = payload.model_dump(exclude_unset=True)
    for field, value in data.items():
        setattr(t, field, value)
    record_audit(db, actor, "admin.stage_template_updated", "stage_template", t.id, {"fields": sorted(data.keys())}, request)
    db.commit()
    return {"stage_number": t.stage_number, "name": t.name, "updated": sorted(data.keys())}


# --------------------------------------------------------------------------- audit logs
@router.get("/audit-logs")
def list_audit_logs(
    action: str | None = None,
    actor_id: str | None = None,
    entity_type: str | None = None,
    entity_id: str | None = None,
    page_data: tuple[int, int] = Depends(page_params),
    db: Session = Depends(get_db),
    user: User = Depends(require_perms("audit:view")),
):
    page, page_size = page_data
    q = db.query(AuditLog)
    if action:
        q = q.filter(AuditLog.action.ilike(f"%{action.strip()}%"))
    if actor_id:
        q = q.filter(AuditLog.actor_id == get_or_404(db, User, actor_id, "User").id)
    if entity_type:
        q = q.filter(AuditLog.entity_type == entity_type)
    if entity_id:
        q = q.filter(AuditLog.entity_id == str(entity_id))
    data = paginate(q.order_by(AuditLog.created_at.desc()), page, page_size, lambda a: {
        "id": str(a.id), "actor_id": str(a.actor_id) if a.actor_id else None, "actor_role": a.actor_role,
        "action": a.action, "entity_type": a.entity_type, "entity_id": a.entity_id, "meta": a.meta or {},
        "ip_address": a.ip_address, "created_at": a.created_at.isoformat() if a.created_at else None,
    })
    return data


# --------------------------------------------------------------------------- health & AI usage
@router.get("/health")
def admin_health(db: Session = Depends(get_db), user: User = Depends(require_perms("admin:health"))):
    settings = get_settings()
    from app.core.storage import get_storage

    dialect = get_engine().dialect.name
    job_counts = dict(db.query(Job.status, func.count(Job.id)).group_by(Job.status).all())
    try:
        default_provider = get_default_provider(db)
        provider_info = {
            "name": default_provider.name, "type": default_provider.provider_type,
            "configured": provider_is_configured(default_provider), "remote_active": default_provider.provider_type != "local_deterministic" and provider_is_configured(default_provider),
            "monthly_tokens_used": default_provider.monthly_tokens_used, "monthly_token_budget": default_provider.monthly_token_budget,
        }
    except Exception as exc:
        provider_info = {"error": str(exc), "remote_active": False}
    failed_jobs = db.query(Job).filter(Job.status == "failed").order_by(Job.finished_at.desc()).limit(5).all()
    return {
        "status": "ok",
        "environment": settings.app_env,
        "time": utcnow().isoformat(),
        "database": {"dialect": dialect, "users": db.query(func.count(User.id)).scalar(), "projects": db.query(func.count(Project.id)).scalar()},
        "jobs": {"counts": job_counts, "recent_failures": [{"id": str(j.id), "type": j.job_type, "error": j.error} for j in failed_jobs]},
        "storage": {"backend": settings.storage_backend},
        "rate_limit": {"enabled": settings.rate_limit_enabled, "redis_configured": bool(settings.redis_url)},
        "integrations": {
            "ai": provider_info,
            "smtp_email": {"configured": bool(settings.smtp_host)},
            "push_notifications": {"configured": settings.push_provider != "none", "provider": settings.push_provider},
            "qdrant": {"configured": bool(settings.qdrant_url)},
            "sis": {"configured": settings.sis_provider != "none"},
            "object_storage": {"backend": settings.storage_backend},
        },
        "ai_usage_30d": usage_summary(db, None, 30),
    }


@router.get("/ai-usage/summary")
def ai_usage_summary(days: int = Query(30, ge=1, le=365), db: Session = Depends(get_db), user: User = Depends(require_perms("admin:health", "ai:configure"))):
    return usage_summary(db, None, days)


@router.get("/jobs")
def list_jobs(status: str | None = None, page_data: tuple[int, int] = Depends(page_params), db: Session = Depends(get_db), user: User = Depends(require_perms("admin:health"))):
    page, page_size = page_data
    q = db.query(Job)
    if status:
        q = q.filter(Job.status == status)
    return paginate(q.order_by(Job.created_at.desc()), page, page_size, lambda j: {
        "id": str(j.id), "job_type": j.job_type, "status": j.status, "attempts": j.attempts, "max_attempts": j.max_attempts,
        "error": j.error, "created_at": j.created_at.isoformat() if j.created_at else None,
        "started_at": j.started_at.isoformat() if j.started_at else None, "finished_at": j.finished_at.isoformat() if j.finished_at else None,
    })
