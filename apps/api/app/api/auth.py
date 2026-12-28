from __future__ import annotations

import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, Request, status
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.orm import Session

from app.api.serializers import user_public
from app.core.audit import record_audit
from app.core.config import get_settings
from app.core.constants import AcademicLevel, RoleName
from app.core.deps import client_ip, get_current_user, get_db
from app.core.errors import AppError, conflict, unprocessable
from app.core.permissions import primary_role, role_names
from app.core.security import (
    create_access_token,
    create_mfa_token,
    decode_token,
    encrypt_secret,
    decrypt_secret,
    generate_totp_secret,
    hash_password,
    totp_uri,
    validate_password_strength,
    verify_password,
    verify_totp,
)
from app.core.settings_service import get_bool, set_setting
from app.core.utils import ensure_utc, new_token, sha256_hex, utcnow
from app.models.auth import PasswordResetToken, RefreshToken, Role, User, UserRole
from app.models.university import AcademicProgramme, StudentProfile
from app.services import notifications as notify_svc
from app.services.access import role_user_ids
from app.services.passport_service import ensure_passport

router = APIRouter(prefix="/auth", tags=["Authentication"])


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=2, max_length=200)
    phone: str | None = None
    matric_number: str = Field(min_length=3, max_length=40)
    programme_id: uuid.UUID
    level: str = AcademicLevel.UNDERGRADUATE
    admission_year: int | None = None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class RefreshRequest(BaseModel):
    refresh_token: str


class MfaVerifyRequest(BaseModel):
    mfa_token: str
    code: str


class MfaCodeRequest(BaseModel):
    code: str


class MfaDisableRequest(BaseModel):
    password: str
    code: str


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=128)


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str
    new_password: str = Field(min_length=8, max_length=128)


def _issue_tokens(db: Session, user: User, request: Request | None = None, scope: str | None = None) -> dict:
    settings = get_settings()
    extra = {"scope": scope} if scope else None
    access = create_access_token(str(user.id), extra=extra)
    jti = uuid.uuid4().hex
    secret = new_token(32)
    refresh_raw = f"{jti}.{secret}"
    row = RefreshToken(
        user_id=user.id, jti=jti, token_hash=sha256_hex(secret),
        expires_at=utcnow() + timedelta(days=settings.refresh_token_expire_days),
        ip_address=client_ip(request),
        user_agent=(request.headers.get("user-agent") or "")[:300] if request else None,
    )
    db.add(row)
    db.flush()
    return {
        "access_token": access,
        "refresh_token": refresh_raw,
        "token_type": "bearer",
        "expires_in": settings.access_token_expire_minutes * 60,
        "user": user_public(user),
    }


def _privileged_without_mfa(db: Session, user: User) -> bool:
    if not get_bool(db, "security.require_mfa_for_privileged"):
        return False
    if not (set(role_names(user)) & RoleName.PRIVILEGED):
        return False
    return not user.mfa_enabled


@router.post("/register", status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, request: Request, db: Session = Depends(get_db)):
    if not get_bool(db, "auth.allow_student_self_registration"):
        raise AppError(403, "registration_disabled", "Student self-registration is disabled. Contact the university administrator.")
    validate_password_strength(payload.password)
    email = payload.email.lower().strip()
    if db.query(User).filter(User.email == email).first() is not None:
        raise conflict("An account with this email already exists.", "email_taken")
    matric = payload.matric_number.strip().upper()
    if db.query(StudentProfile).filter(StudentProfile.matric_number == matric).first() is not None:
        raise conflict("This matriculation number is already registered.", "matric_taken")
    programme = db.get(AcademicProgramme, payload.programme_id)
    if programme is None or not programme.is_active:
        raise unprocessable("Select a valid, active academic programme.", "invalid_programme")
    if payload.level not in AcademicLevel.ALL:
        raise unprocessable("Invalid academic level.", "invalid_level")
    dept = programme.department
    user = User(
        email=email, password_hash=hash_password(payload.password), full_name=payload.full_name.strip(),
        phone=payload.phone, is_active=True, is_verified=True,
    )
    db.add(user)
    db.flush()
    student_role = db.query(Role).filter(Role.name == RoleName.STUDENT).first()
    if student_role is None:
        raise AppError(500, "roles_not_seeded", "System roles are not configured. Run the seed command.")
    db.add(UserRole(user_id=user.id, role_id=student_role.id, assigned_by=None))
    current_session_id = None
    from app.core.settings_service import get_setting

    sid = get_setting(db, "academic.current_session_id")
    if sid:
        try:
            current_session_id = uuid.UUID(str(sid))
        except ValueError:
            current_session_id = None
    db.add(StudentProfile(
        user_id=user.id, matric_number=matric, programme_id=programme.id, department_id=dept.id,
        faculty_id=dept.faculty_id, level=payload.level, admission_year=payload.admission_year or utcnow().year,
        current_session_id=current_session_id, status="active",
    ))
    db.flush()
    ensure_passport(db, user.id)
    record_audit(db, user, "auth.register", "user", user.id, {"matric_number": matric, "programme": programme.code}, request)
    notify_svc.notify(db, user, "welcome", "Welcome to the AUST Innovation Ecosystem",
                      "Register your first idea, meet your AI mentor and start your innovation journey.",
                      link="/app/dashboard")
    db.refresh(user)
    tokens = _issue_tokens(db, user, request)
    db.commit()
    return tokens


@router.post("/login")
def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)):
    email = payload.email.lower().strip()
    user = db.query(User).filter(User.email == email).first()
    if user is None or user.deleted_at is not None or not verify_password(payload.password, user.password_hash):
        record_audit(db, None, "auth.login_failed", "user", None, {"email": email}, request)
        db.commit()
        raise AppError(401, "invalid_credentials", "Incorrect email or password.")
    if not user.is_active:
        raise AppError(403, "account_inactive", "This account has been deactivated. Contact the administrator.")
    if user.mfa_enabled:
        return {"mfa_required": True, "mfa_token": create_mfa_token(str(user.id))}
    enrollment_required = _privileged_without_mfa(db, user)
    user.last_login_at = utcnow()
    tokens = _issue_tokens(db, user, request, scope="mfa_enrollment" if enrollment_required else None)
    tokens["mfa_enrollment_required"] = enrollment_required
    record_audit(db, user, "auth.login", "user", user.id, {"mfa_enrollment_required": enrollment_required}, request)
    db.commit()
    return tokens


@router.post("/mfa/verify")
def mfa_verify(payload: MfaVerifyRequest, request: Request, db: Session = Depends(get_db)):
    claims = decode_token(payload.mfa_token, expected_type="mfa")
    try:
        user = db.get(User, uuid.UUID(claims["sub"]))
    except (KeyError, ValueError):
        raise AppError(401, "invalid_token", "Invalid MFA token.")
    if user is None or not user.is_active or not user.mfa_enabled:
        raise AppError(401, "invalid_token", "MFA is not enabled for this account.")
    secret = decrypt_secret(user.mfa_secret_enc)
    if not secret or not verify_totp(secret, payload.code):
        record_audit(db, user, "auth.mfa_failed", "user", user.id, {}, request)
        db.commit()
        raise AppError(401, "invalid_mfa_code", "The authentication code is invalid or has expired.")
    user.last_login_at = utcnow()
    tokens = _issue_tokens(db, user, request)
    tokens["mfa_enrollment_required"] = False
    record_audit(db, user, "auth.login", "user", user.id, {"mfa": True}, request)
    db.commit()
    return tokens


@router.post("/refresh")
def refresh(payload: RefreshRequest, request: Request, db: Session = Depends(get_db)):
    raw = (payload.refresh_token or "").strip()
    if "." not in raw:
        raise AppError(401, "invalid_refresh_token", "Invalid refresh token.")
    jti, secret = raw.split(".", 1)
    row = db.query(RefreshToken).filter(RefreshToken.jti == jti).first()
    if row is None or row.token_hash != sha256_hex(secret):
        raise AppError(401, "invalid_refresh_token", "Invalid refresh token.")
    if row.revoked_at is not None:
        # Token reuse indicates possible theft: revoke every active session for this user.
        db.query(RefreshToken).filter(RefreshToken.user_id == row.user_id, RefreshToken.revoked_at.is_(None)).update(
            {"revoked_at": utcnow()}, synchronize_session=False
        )
        record_audit(db, None, "auth.refresh_reuse_detected", "user", row.user_id, {"jti": jti}, request)
        db.commit()
        raise AppError(401, "refresh_token_reused", "Refresh token has already been used. Please sign in again.")
    if ensure_utc(row.expires_at) < utcnow():
        raise AppError(401, "refresh_token_expired", "Session expired. Please sign in again.")
    user = db.get(User, row.user_id)
    if user is None or not user.is_active or user.deleted_at is not None:
        raise AppError(401, "account_inactive", "Account is inactive.")
    new_jti = uuid.uuid4().hex
    new_secret = new_token(32)
    row.revoked_at = utcnow()
    row.replaced_by_jti = new_jti
    db.add(RefreshToken(
        user_id=user.id, jti=new_jti, token_hash=sha256_hex(new_secret),
        expires_at=utcnow() + timedelta(days=get_settings().refresh_token_expire_days),
        ip_address=client_ip(request),
        user_agent=(request.headers.get("user-agent") or "")[:300],
    ))
    enrollment_required = _privileged_without_mfa(db, user)
    access = create_access_token(str(user.id), extra={"scope": "mfa_enrollment"} if enrollment_required else None)
    db.commit()
    return {
        "access_token": access, "refresh_token": f"{new_jti}.{new_secret}", "token_type": "bearer",
        "expires_in": get_settings().access_token_expire_minutes * 60, "user": user_public(user),
        "mfa_enrollment_required": enrollment_required,
    }


@router.post("/logout")
def logout(payload: RefreshRequest, db: Session = Depends(get_db)):
    raw = (payload.refresh_token or "").strip()
    if "." in raw:
        jti, _ = raw.split(".", 1)
        row = db.query(RefreshToken).filter(RefreshToken.jti == jti).first()
        if row is not None and row.revoked_at is None:
            row.revoked_at = utcnow()
            db.commit()
    return {"message": "Signed out."}


@router.get("/me")
def me(user: User = Depends(get_current_user)):
    return user_public(user)


class ProfileUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=200)
    phone: str | None = Field(default=None, max_length=40)


@router.patch("/me")
def update_me(payload: ProfileUpdateRequest, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    data = payload.model_dump(exclude_unset=True)
    changed: list[str] = []
    if "full_name" in data:
        name = (data["full_name"] or "").strip()
        if len(name) < 2:
            raise unprocessable("Full name must be at least 2 characters.", "invalid_full_name")
        user.full_name = name
        changed.append("full_name")
    if "phone" in data:
        user.phone = (data["phone"] or "").strip() or None
        changed.append("phone")
    if not changed:
        raise unprocessable("No profile fields were provided.", "no_changes")
    record_audit(db, user, "auth.profile_updated", "user", user.id, {"fields": changed}, request)
    db.commit()
    db.refresh(user)
    return user_public(user)


@router.post("/mfa/setup")
def mfa_setup(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.mfa_enabled:
        raise conflict("MFA is already enabled. Disable it before enrolling a new device.", "mfa_already_enabled")
    secret = generate_totp_secret()
    user.mfa_secret_enc = encrypt_secret(secret)
    user.mfa_enabled = False
    db.commit()
    return {"secret": secret, "otpauth_uri": totp_uri(secret, user.email), "enabled": False}


@router.post("/mfa/enable")
def mfa_enable(payload: MfaCodeRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    secret = decrypt_secret(user.mfa_secret_enc)
    if not secret:
        raise unprocessable("Start MFA setup before enabling it.", "mfa_not_setup")
    if not verify_totp(secret, payload.code):
        raise unprocessable("The authentication code is invalid or has expired.", "invalid_mfa_code")
    user.mfa_enabled = True
    record_audit(db, user, "auth.mfa_enabled", "user", user.id)
    db.commit()
    return {"message": "Multi-factor authentication enabled.", "mfa_enabled": True}


@router.post("/mfa/disable")
def mfa_disable(payload: MfaDisableRequest, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not verify_password(payload.password, user.password_hash):
        raise AppError(401, "invalid_credentials", "Password is incorrect.")
    secret = decrypt_secret(user.mfa_secret_enc)
    if not secret or not verify_totp(secret, payload.code):
        raise AppError(401, "invalid_mfa_code", "The authentication code is invalid or has expired.")
    if _privileged_without_mfa(db, user):
        raise AppError(409, "mfa_required_for_role", "Your role requires MFA; it cannot be disabled.")
    user.mfa_enabled = False
    user.mfa_secret_enc = None
    record_audit(db, user, "auth.mfa_disabled", "user", user.id, {}, request)
    db.commit()
    return {"message": "Multi-factor authentication disabled.", "mfa_enabled": False}


@router.post("/change-password")
def change_password(payload: ChangePasswordRequest, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not verify_password(payload.current_password, user.password_hash):
        raise AppError(401, "invalid_credentials", "Current password is incorrect.")
    validate_password_strength(payload.new_password)
    user.password_hash = hash_password(payload.new_password)
    db.query(RefreshToken).filter(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None)).update({"revoked_at": utcnow()}, synchronize_session=False)
    record_audit(db, user, "auth.password_changed", "user", user.id, {}, request)
    db.commit()
    return {"message": "Password changed. Please sign in again."}


@router.post("/forgot-password")
def forgot_password(payload: ForgotPasswordRequest, request: Request, db: Session = Depends(get_db)):
    email = payload.email.lower().strip()
    user = db.query(User).filter(User.email == email, User.is_active.is_(True)).first()
    if user is not None:
        token = new_token(32)
        db.add(PasswordResetToken(user_id=user.id, token_hash=sha256_hex(token), expires_at=utcnow() + timedelta(minutes=30)))
        record_audit(db, user, "auth.password_reset_requested", "user", user.id, {}, request)
        notify_svc.notify(
            db, user, "password_reset", "Reset your AUST Innovation password",
            f"Use this link within 30 minutes to reset your password: {get_settings().web_url}/reset-password?token={token}",
            email=True,
        )
        db.commit()
    return {"message": "If an account exists for that email, password reset instructions have been sent."}


@router.post("/reset-password")
def reset_password(payload: ResetPasswordRequest, request: Request, db: Session = Depends(get_db)):
    validate_password_strength(payload.new_password)
    token_hash = sha256_hex(payload.token)
    row = db.query(PasswordResetToken).filter(PasswordResetToken.token_hash == token_hash).first()
    if row is None or row.used_at is not None or ensure_utc(row.expires_at) < utcnow():
        raise AppError(400, "invalid_reset_token", "This password reset link is invalid or has expired.")
    user = db.get(User, row.user_id)
    if user is None or not user.is_active:
        raise AppError(400, "invalid_reset_token", "This password reset link is invalid or has expired.")
    user.password_hash = hash_password(payload.new_password)
    row.used_at = utcnow()
    db.query(RefreshToken).filter(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None)).update({"revoked_at": utcnow()}, synchronize_session=False)
    record_audit(db, user, "auth.password_reset_completed", "user", user.id, {}, request)
    db.commit()
    return {"message": "Password has been reset. You can now sign in."}
