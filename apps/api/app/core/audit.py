from __future__ import annotations

from fastapi import Request
from sqlalchemy.orm import Session

from app.core.permissions import primary_role
from app.models.auth import AuditLog, User


def record_audit(
    db: Session,
    actor: User | None,
    action: str,
    entity_type: str | None = None,
    entity_id=None,
    meta: dict | None = None,
    request: Request | None = None,
) -> AuditLog:
    ip = None
    agent = None
    if request is not None:
        forwarded = request.headers.get("x-forwarded-for")
        ip = (forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else None))
        agent = (request.headers.get("user-agent") or "")[:300] or None
    log = AuditLog(
        actor_id=getattr(actor, "id", None),
        actor_role=primary_role(actor) if actor is not None else None,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id is not None else None,
        meta=meta or {},
        ip_address=ip[:64] if ip else None,
        user_agent=agent,
    )
    db.add(log)
    return log
