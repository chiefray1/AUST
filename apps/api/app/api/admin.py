from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.api.utils import get_or_404, page_params, paginate
from app.core.audit import record_audit
from app.core.config import get_settings
from app.core.database import get_engine
from app.core.deps import get_db, require_perms
from app.core.errors import conflict, not_found, unprocessable
from app.core.security import encrypt_secret
from app.core.settings_service import DEFAULT_SETTINGS, all_settings, set_setting
from app.core.utils import utcnow
from app.models.ai import AIAgent, AIProvider, AIUsageRecord, Job
from app.models.auth import AuditLog, SystemSetting, User
from app.models.development import StageTemplate
from app.models.projects import Project
from app.services.ai_gateway import get_default_provider, provider_public, provider_is_configured
from app.services.ai_service import usage_summary

router = APIRouter(prefix="/admin", tags=["Administration"])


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
