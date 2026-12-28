from __future__ import annotations

import uuid

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.errors import AppError
from app.core.permissions import expand_permissions, has_perm, primary_role, role_names
from app.core.security import decode_token
from app.models.auth import User

bearer_scheme = HTTPBearer(auto_error=False)


def client_ip(request: Request | None) -> str | None:
    if request is None:
        return None
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    return request.client.host if request.client else None


MFA_ENROLLMENT_ALLOWED_PATHS = {
    "/api/v1/auth/me", "/api/v1/auth/mfa/setup", "/api/v1/auth/mfa/enable",
    "/api/v1/auth/logout", "/api/v1/auth/refresh",
}


def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if credentials is None or not credentials.credentials:
        raise AppError(401, "not_authenticated", "Authentication is required.")
    payload = decode_token(credentials.credentials, expected_type="access")
    if payload.get("scope") == "mfa_enrollment" and request.url.path not in MFA_ENROLLMENT_ALLOWED_PATHS:
        raise AppError(403, "mfa_enrollment_required", "Multi-factor authentication enrolment is required before continuing.")
    try:
        user_id = uuid.UUID(payload.get("sub", ""))
    except ValueError:
        raise AppError(401, "invalid_token", "Token subject is invalid.")
    user = db.get(User, user_id)
    if user is None or user.deleted_at is not None or not user.is_active:
        raise AppError(401, "account_inactive", "Account is inactive or no longer exists.")
    return user


def require_perms(*required: str):
    def dependency(user: User = Depends(get_current_user)) -> User:
        perms = expand_permissions(user)
        if "*" in perms:
            return user
        missing = [p for p in required if p not in perms]
        if missing:
            raise AppError(403, "forbidden", f"You lack the required permission: {', '.join(missing)}.")
        return user

    return dependency


__all__ = [
    "get_db",
    "get_current_user",
    "require_perms",
    "has_perm",
    "primary_role",
    "role_names",
    "expand_permissions",
    "client_ip",
]
