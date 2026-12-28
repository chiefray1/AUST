from __future__ import annotations

import base64
import hashlib
import hmac
import struct
import time
from datetime import timedelta
from uuid import uuid4

import bcrypt
from cryptography.fernet import Fernet, InvalidToken
from jose import JWTError, jwt

from app.core.config import get_settings
from app.core.utils import utcnow

ALGORITHM = "HS256"
TOTP_PERIOD = 30
TOTP_DIGITS = 6


# --------------------------------------------------------------------------- passwords
def _prehash(password: str) -> bytes:
    # SHA-256 pre-hash removes bcrypt's 72-byte limitation without weakening entropy.
    return base64.b64encode(hashlib.sha256(password.encode("utf-8")).digest())


def hash_password(password: str) -> str:
    rounds = get_settings().bcrypt_rounds
    return bcrypt.hashpw(_prehash(password), bcrypt.gensalt(rounds=rounds)).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    if not password_hash:
        return False
    try:
        return bcrypt.checkpw(_prehash(password), password_hash.encode("utf-8"))
    except ValueError:
        return False


def validate_password_strength(password: str) -> None:
    from app.core.errors import AppError

    if len(password) < 8:
        raise AppError(422, "weak_password", "Password must be at least 8 characters long.")
    if password.lower() in {"password", "12345678", "password1", "qwerty123"}:
        raise AppError(422, "weak_password", "Choose a less common password.")
    if not any(c.isalpha() for c in password) or not any(c.isdigit() for c in password):
        raise AppError(422, "weak_password", "Password must contain at least one letter and one number.")


# --------------------------------------------------------------------------- JWT
def create_access_token(user_id: str, extra: dict | None = None) -> str:
    settings = get_settings()
    now = utcnow()
    payload = {
        "sub": str(user_id),
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=settings.access_token_expire_minutes)).timestamp()),
        "jti": str(uuid4()),
    }
    if extra:
        payload.update(extra)
    return jwt.encode(payload, settings.secret_key, algorithm=ALGORITHM)


def create_mfa_token(user_id: str) -> str:
    settings = get_settings()
    now = utcnow()
    payload = {
        "sub": str(user_id),
        "type": "mfa",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=5)).timestamp()),
    }
    return jwt.encode(payload, settings.secret_key, algorithm=ALGORITHM)


def decode_token(token: str, expected_type: str = "access") -> dict:
    from app.core.errors import AppError

    settings = get_settings()
    try:
        payload = jwt.decode(token, settings.secret_key, algorithms=[ALGORITHM])
    except JWTError:
        raise AppError(401, "invalid_token", "Token is invalid or has expired.")
    if payload.get("type") != expected_type:
        raise AppError(401, "invalid_token", "Unexpected token type.")
    return payload


# --------------------------------------------------------------------------- encryption at rest
def _derived_fernet() -> Fernet:
    settings = get_settings()
    digest = hashlib.sha256((settings.secret_key + ":aust-fernet").encode()).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def _fernet() -> Fernet:
    settings = get_settings()
    key = settings.encryption_key.strip()
    if key:
        try:
            return Fernet(key.encode())
        except Exception:
            # A malformed ENCRYPTION_KEY (for example an unquoted inline comment) must
            # not take the platform down; fall back to the SECRET_KEY-derived key.
            return _derived_fernet()
    return _derived_fernet()


def encrypt_secret(plaintext: str | None) -> str | None:
    if not plaintext:
        return None
    return _fernet().encrypt(plaintext.encode()).decode()


def decrypt_secret(ciphertext: str | None) -> str | None:
    if not ciphertext:
        return None
    try:
        return _fernet().decrypt(ciphertext.encode()).decode()
    except InvalidToken:
        return None


def mask_secret(value: str | None) -> str | None:
    if not value:
        return None
    if len(value) <= 8:
        return "••••••••"
    return value[:4] + "••••••••" + value[-4:]


# --------------------------------------------------------------------------- TOTP (RFC 6238)
def generate_totp_secret() -> str:
    import os

    return base64.b32encode(os.urandom(20)).decode("ascii").rstrip("=")


def _totp_code(secret: str, counter: int, digits: int = TOTP_DIGITS) -> str:
    padded = secret + "=" * ((8 - len(secret) % 8) % 8)
    key = base64.b32decode(padded.upper())
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = (struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF) % (10**digits)
    return str(code_int).zfill(digits)


def totp_now(secret: str, at: float | None = None) -> str:
    counter = int((at if at is not None else time.time()) // TOTP_PERIOD)
    return _totp_code(secret, counter)


def verify_totp(secret: str, code: str, window: int = 1) -> bool:
    if not secret or not code:
        return False
    code = code.strip().replace(" ", "")
    counter = int(time.time() // TOTP_PERIOD)
    for delta in range(-window, window + 1):
        if hmac.compare_digest(_totp_code(secret, counter + delta), code):
            return True
    return False


def totp_uri(secret: str, account_email: str, issuer: str = "AUST Innovation") -> str:
    from urllib.parse import quote

    label = quote(f"{issuer}:{account_email}")
    return f"otpauth://totp/{label}?secret={secret}&issuer={quote(issuer)}&algorithm=SHA1&digits={TOTP_DIGITS}&period={TOTP_PERIOD}"
