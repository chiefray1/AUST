from __future__ import annotations

from sqlalchemy.orm import Session

from app.core.defaults import DEFAULT_SETTINGS
from app.models.auth import SystemSetting


def get_setting(db: Session, key: str, default=None):
    row = db.get(SystemSetting, key)
    if row is not None and row.value is not None:
        return row.value
    if key in DEFAULT_SETTINGS:
        return DEFAULT_SETTINGS[key][0]
    return default


def set_setting(db: Session, key: str, value, updated_by=None, description: str | None = None) -> SystemSetting:
    row = db.get(SystemSetting, key)
    if row is None:
        row = SystemSetting(key=key, description=description or (DEFAULT_SETTINGS.get(key) or (None, None))[1])
        db.add(row)
    row.value = value
    row.updated_by = updated_by
    return row


def get_bool(db: Session, key: str) -> bool:
    return bool(get_setting(db, key))


def get_int(db: Session, key: str) -> int:
    try:
        return int(get_setting(db, key))
    except (TypeError, ValueError):
        return int((DEFAULT_SETTINGS.get(key) or (0, ""))[0] or 0)


def all_settings(db: Session) -> dict:
    rows = {r.key: r for r in db.query(SystemSetting).all()}
    out: dict[str, dict] = {}
    for key, (default, desc) in DEFAULT_SETTINGS.items():
        row = rows.get(key)
        out[key] = {
            "key": key,
            "value": row.value if row is not None and row.value is not None else default,
            "description": desc,
            "updated_at": row.updated_at.isoformat() if row is not None and row.updated_at else None,
        }
    for key, row in rows.items():
        if key not in out:
            out[key] = {"key": key, "value": row.value, "description": row.description, "updated_at": None}
    return out


def public_config(db: Session) -> dict:
    from app.core.constants import ROLE_LABELS, RoleName

    return {
        "app_name": "AUST Innovation & Startup Development Ecosystem",
        "institution": "African University of Science and Technology",
        "self_registration_enabled": get_bool(db, "auth.allow_student_self_registration"),
        "roles": ROLE_LABELS,
        "privileged_roles": sorted(RoleName.PRIVILEGED),
        "require_mfa_for_privileged": get_bool(db, "security.require_mfa_for_privileged"),
        "stage_count": 10,
        "min_incubation_score": get_int(db, "incubation.min_readiness_score"),
    }
