from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session
from starlette.exceptions import HTTPException as StarletteHTTPException

import app.models  # noqa: F401  (register all ORM models on Base.metadata)
from app.api import (
    admin,
    ai,
    analytics,
    assessments,
    auth,
    collaboration,
    development,
    incubation,
    library,
    notifications,
    passport,
    projects,
    public,
    university,
    users,
)
from app.core.config import get_settings
from app.core.database import Base, get_db, get_engine
from app.core.errors import AppError
from app.core.ratelimit import RateLimitMiddleware

logger = logging.getLogger("aust.api")

API_VERSION = public.API_VERSION

DESCRIPTION = """
Central API for the **AUST Innovation & Startup Development Ecosystem**.

The platform guides students through a 10-stage innovation journey with AI mentorship,
supervision, academic assessment, incubation support and an Innovation Passport.

* All endpoints are versioned under `/api/v1` and documented in the OpenAPI schema.
* Authentication uses short-lived JWT bearer access tokens plus rotating refresh tokens.
* Authorisation is enforced server-side with role-based permissions.
* AI agents provide formative guidance only and can never approve or publish official grades.
* Confidential student ideas are never exposed by any public endpoint.
""".strip()

TAGS_METADATA = [
    {"name": "Public", "description": "Unauthenticated health and public discovery endpoints."},
    {"name": "Authentication", "description": "Registration, login, MFA and token lifecycle."},
    {"name": "Users & administration", "description": "User, role, settings, AI configuration and audit administration."},
    {"name": "University structure", "description": "Faculties, departments, programmes, sessions, semesters and categories."},
    {"name": "Ideas & projects", "description": "Idea submission, project workspaces, supervision, team and IP."},
    {"name": "Development engine", "description": "10-stage innovation journey: stages, milestones, tasks, assignments, submissions and documents."},
    {"name": "AI mentorship", "description": "Specialist AI agents, project RAG, analysis and usage metering."},
    {"name": "Assessment", "description": "Rubrics, grading, moderation, publishing and appeals."},
    {"name": "Collaboration", "description": "Discussions, messaging, mentorship sessions and contributions."},
    {"name": "Knowledge library", "description": "Role-filtered Research & Knowledge Centre."},
    {"name": "Incubation & startups", "description": "Incubation readiness, funding opportunities and startup verification."},
    {"name": "Innovation Passport", "description": "Student Innovation Passport, verified credentials and public verification."},
    {"name": "Notifications & calendar", "description": "In-app notifications, preferences, push devices and aggregated deadlines."},
    {"name": "Analytics & reporting", "description": "University, departmental and personal analytics with exports."},
]


def _error_payload(code: str, message: str, fields=None) -> dict:
    body: dict = {"code": code, "message": message}
    if fields is not None:
        body["fields"] = fields
    return {"detail": body}


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    if settings.database_url.startswith("sqlite") and not settings.is_production:
        # Convenience for fresh local development databases; production uses Alembic migrations.
        Base.metadata.create_all(bind=get_engine())
    logger.info("Starting %s (env=%s)", settings.app_name, settings.app_env)
    yield
    logger.info("Shutting down %s", settings.app_name)


def create_app() -> FastAPI:
    settings = get_settings()
    prefix = settings.api_v1_prefix.rstrip("/")

    application = FastAPI(
        title=settings.app_name,
        description=DESCRIPTION,
        version=API_VERSION,
        openapi_url=f"{prefix}/openapi.json",
        docs_url="/docs",
        redoc_url="/redoc",
        openapi_tags=TAGS_METADATA,
        swagger_ui_parameters={"persistAuthorization": True, "displayRequestDuration": True},
        lifespan=lifespan,
    )

    # ------------------------------------------------------------------ middleware
    application.add_middleware(RateLimitMiddleware)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Content-Disposition", "Retry-After"],
    )

    # ------------------------------------------------------------------ exception handlers
    @application.exception_handler(AppError)
    async def app_error_handler(request: Request, exc: AppError):
        return JSONResponse(
            status_code=exc.status_code,
            content=_error_payload(exc.code, exc.message, exc.fields),
            headers=exc.headers if hasattr(exc, "headers") and exc.headers else None,
        )

    @application.exception_handler(RequestValidationError)
    async def validation_error_handler(request: Request, exc: RequestValidationError):
        fields = []
        for error in exc.errors():
            fields.append(
                {
                    "loc": [str(part) for part in error.get("loc", [])],
                    "msg": str(error.get("msg", "Invalid value")),
                    "type": str(error.get("type", "value_error")),
                }
            )
        return JSONResponse(
            status_code=422,
            content=_error_payload("validation_error", "Request validation failed.", jsonable_encoder(fields)),
        )

    @application.exception_handler(StarletteHTTPException)
    async def http_exception_handler(request: Request, exc: StarletteHTTPException):
        if isinstance(exc.detail, dict) and "code" in exc.detail:
            return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail}, headers=exc.headers)
        codes = {
            400: "bad_request",
            401: "not_authenticated",
            403: "forbidden",
            404: "not_found",
            405: "method_not_allowed",
            409: "conflict",
            413: "payload_too_large",
            415: "unsupported_media_type",
            429: "rate_limited",
        }
        code = codes.get(exc.status_code, "http_error")
        message = str(exc.detail) if exc.detail else "Request failed."
        return JSONResponse(status_code=exc.status_code, content=_error_payload(code, message), headers=exc.headers)

    @application.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception):
        logger.exception("Unhandled error on %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=500,
            content=_error_payload("internal_error", "An unexpected error occurred. Please try again later."),
        )

    # ------------------------------------------------------------------ routers
    routers = [
        auth.router,
        users.router,
        university.router,
        admin.router,
        projects.router,
        development.router,
        ai.router,
        assessments.router,
        collaboration.router,
        library.router,
        incubation.router,
        passport.router,
        notifications.router,
        analytics.router,
        public.router,
    ]
    for router in routers:
        application.include_router(router, prefix=prefix)

    # ------------------------------------------------------------------ root & health
    @application.get("/", include_in_schema=False)
    def root():
        return {
            "name": settings.app_name,
            "version": API_VERSION,
            "docs": "/docs",
            "openapi": f"{prefix}/openapi.json",
            "api_base": prefix,
            "health": "/health",
        }

    @application.get("/health", tags=["Public"])
    def root_health():
        return public.health_payload()

    @application.get("/health/ready", tags=["Public"])
    def root_health_ready(db: Session = Depends(get_db)):
        status_code, payload = public.readiness_payload(db)
        return JSONResponse(status_code=status_code, content=payload)

    return application


app = create_app()


def run() -> None:  # pragma: no cover
    import uvicorn

    uvicorn.run("app.main:app", host="0.0.0.0", port=8000, reload=False)


if __name__ == "__main__":  # pragma: no cover
    run()
