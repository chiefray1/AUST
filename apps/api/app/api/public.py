from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from fastapi.responses import JSONResponse
from sqlalchemy import func, or_, text
from sqlalchemy.orm import Session

from app.api.incubation import startup_public_out
from app.api.serializers import iso
from app.api.utils import page_params, paginate
from app.core.config import get_settings
from app.core.constants import ConfidentialityLevel, ProjectStatus, Visibility
from app.core.database import get_db
from app.core.settings_service import get_setting, public_config
from app.core.storage import get_storage
from app.core.utils import utcnow
from app.models.incubation import StartupProfile
from app.models.library import LibraryResource
from app.models.projects import Project
from app.models.university import AcademicProgramme, Department

router = APIRouter(tags=["Public"])

API_VERSION = "1.0.0"
STARTUP_STAGES = {"idea", "validation", "mvp", "launched", "growth"}


# =========================================================================== public programmes
@router.get("/public/programmes")
def public_programmes(db: Session = Depends(get_db)):
    """Active academic programmes for the public student self-registration form."""
    rows = (
        db.query(AcademicProgramme)
        .filter(AcademicProgramme.is_active.is_(True))
        .order_by(AcademicProgramme.name)
        .all()
    )
    return [
        {
            "id": str(p.id),
            "name": p.name,
            "code": p.code,
            "level": p.level,
            "department": p.department.name if p.department else None,
            "faculty": p.department.faculty.name if p.department and p.department.faculty else None,
        }
        for p in rows
    ]


# =========================================================================== health
def health_payload() -> dict:
    settings = get_settings()
    return {
        "status": "ok",
        "app": settings.app_name,
        "version": API_VERSION,
        "environment": settings.app_env,
        "time": iso(utcnow()),
    }


def readiness_payload(db: Session) -> tuple[int, dict]:
    settings = get_settings()
    checks: dict[str, dict] = {}
    try:
        db.execute(text("SELECT 1"))
        checks["database"] = {
            "ok": True,
            "backend": "postgresql" if settings.database_url.lower().startswith("postgres") else "sqlite",
        }
    except Exception as exc:  # pragma: no cover - failure path
        checks["database"] = {"ok": False, "error": type(exc).__name__}
    try:
        get_storage()
        checks["storage"] = {"ok": True, "backend": settings.storage_backend.lower()}
    except Exception:  # pragma: no cover - S3 misconfiguration
        checks["storage"] = {"ok": False, "backend": settings.storage_backend.lower()}

    default_provider = None
    if checks["database"].get("ok"):
        try:
            default_provider = get_setting(db, "ai.default_provider")
        except Exception:  # pragma: no cover
            default_provider = None
    checks["ai"] = {
        "default_provider": default_provider,
        "remote_provider_configured": bool(settings.openrouter_api_key),
    }
    checks["redis"] = {"configured": bool(settings.redis_url)}
    checks["email"] = {"configured": bool(settings.smtp_host)}
    checks["push"] = {"configured": settings.push_provider.lower() != "none"}
    checks["qdrant"] = {"configured": bool(settings.qdrant_url)}
    checks["sis"] = {"configured": settings.sis_provider.lower() not in {"", "none"}}

    ready = bool(checks["database"].get("ok")) and bool(checks["storage"].get("ok"))
    return (200 if ready else 503), {
        "status": "ready" if ready else "not_ready",
        "version": API_VERSION,
        "time": iso(utcnow()),
        "checks": checks,
    }


@router.get("/health")
def health():
    return health_payload()


@router.get("/health/ready")
def health_ready(db: Session = Depends(get_db)):
    status_code, payload = readiness_payload(db)
    return JSONResponse(status_code=status_code, content=payload)


# =========================================================================== public configuration
@router.get("/public/config")
def get_public_config(db: Session = Depends(get_db)):
    settings = get_settings()
    config = public_config(db)
    config.update(
        {
            "api_version": "v1",
            "app_version": API_VERSION,
            "web_url": settings.web_url,
            "features": {
                "ai_mentorship": True,
                "library_search": True,
                "incubation": True,
                "innovation_passport": True,
                "push_configured": settings.push_provider.lower() != "none",
                "email_configured": bool(settings.smtp_host),
                "ai_default_provider": get_setting(db, "ai.default_provider"),
            },
        }
    )
    return config


# =========================================================================== startup directory
@router.get("/startups")
def public_startups(
    sector: str | None = None,
    stage: str | None = None,
    q: str | None = None,
    page_data: tuple[int, int] = Depends(page_params),
    db: Session = Depends(get_db),
):
    """Public directory of startups that explicitly opted in to a public listing.

    Business registration is only ever presented as verified when university staff have
    verified the uploaded evidence; otherwise it is labelled unverified.
    """
    page, page_size = page_data
    query = db.query(StartupProfile).filter(StartupProfile.is_public.is_(True))
    if sector:
        query = query.filter(func.lower(StartupProfile.sector) == sector.strip().lower())
    if stage:
        if stage not in STARTUP_STAGES:
            from app.core.errors import unprocessable

            raise unprocessable("stage must be one of: " + ", ".join(sorted(STARTUP_STAGES)), "invalid_stage")
        query = query.filter(StartupProfile.stage == stage)
    if q:
        needle = f"%{q.strip().lower()}%"
        query = query.filter(
            or_(
                func.lower(StartupProfile.startup_name).like(needle),
                func.lower(func.coalesce(StartupProfile.tagline, "")).like(needle),
                func.lower(func.coalesce(StartupProfile.description, "")).like(needle),
                func.lower(func.coalesce(StartupProfile.sector, "")).like(needle),
            )
        )
    query = query.order_by(
        StartupProfile.registration_verified.desc(),
        StartupProfile.created_at.desc(),
    )
    return paginate(query, page, page_size, startup_public_out)


# =========================================================================== public showcase
@router.get("/public/showcase")
def public_showcase(db: Session = Depends(get_db)):
    """Public-safe showcase.

    Only opt-in items are ever exposed: startup profiles explicitly marked public and
    completed projects explicitly marked with public visibility that are not confidential.
    Confidential ideas, unpublished submissions, documents and personal data are never included.
    """
    public_startups = (
        db.query(StartupProfile)
        .filter(StartupProfile.is_public.is_(True))
        .order_by(StartupProfile.registration_verified.desc(), StartupProfile.created_at.desc())
        .limit(12)
        .all()
    )
    public_projects = (
        db.query(Project)
        .filter(
            Project.visibility == Visibility.PUBLIC,
            Project.confidentiality_level == ConfidentialityLevel.STANDARD,
            Project.status.in_([ProjectStatus.COMPLETED, ProjectStatus.INCUBATED]),
        )
        .order_by(Project.completed_at.desc().nullslast(), Project.created_at.desc())
        .limit(12)
        .all()
    )
    project_items = [
        {
            "project_code": p.project_code,
            "title": p.title,
            "summary": p.summary,
            "category": p.category.name if p.category else None,
            "department": p.department.name if p.department else None,
            "faculty": p.faculty.name if p.faculty else None,
            "status": p.status,
            "incubation_status": p.incubation_status,
            "stages_completed": sum(1 for s in (p.stages or []) if s.status == "approved"),
            "team_size": sum(1 for m in (p.members or []) if m.is_active),
            "completed_at": iso(p.completed_at),
        }
        for p in public_projects
    ]

    stats = {
        "public_startups": db.query(func.count(StartupProfile.id)).filter(StartupProfile.is_public.is_(True)).scalar() or 0,
        "verified_startups": db.query(func.count(StartupProfile.id)).filter(
            StartupProfile.registration_verified.is_(True)
        ).scalar() or 0,
        "incubating_projects": db.query(func.count(Project.id)).filter(
            Project.incubation_status == "incubating"
        ).scalar() or 0,
        "completed_projects": db.query(func.count(Project.id)).filter(
            Project.status.in_([ProjectStatus.COMPLETED, ProjectStatus.INCUBATED])
        ).scalar() or 0,
        "published_library_resources": db.query(func.count(LibraryResource.id)).filter(
                LibraryResource.is_published.is_(True)
        ).scalar() or 0,
        "departments": db.query(func.count(Department.id)).filter(Department.is_active.is_(True)).scalar() or 0,
    }

    return {
        "generated_at": iso(utcnow()),
        "institution": "African University of Science and Technology",
        "stats": stats,
        "startups": [startup_public_out(p) for p in public_startups],
        "innovations": project_items,
        "notes": [
            "Startups are shown only when project owners opt in to a public listing.",
            "Business registration is displayed as verified only after university staff verify the evidence.",
            "Inventions are listed only when the project team has explicitly made the completed project public and it is not confidential.",
        ],
    }
