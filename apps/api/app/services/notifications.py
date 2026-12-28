from __future__ import annotations

import uuid

from fastapi import BackgroundTasks
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.jobs import enqueue
from app.core.settings_service import get_bool
from app.models.auth import User
from app.models.comms import EmailOutbox, Notification, NotificationPreference, PushToken


def get_preferences(db: Session, user_id: uuid.UUID) -> NotificationPreference:
    pref = db.query(NotificationPreference).filter(NotificationPreference.user_id == user_id).first()
    if pref is None:
        pref = NotificationPreference(user_id=user_id)
        db.add(pref)
        db.flush()
    return pref


def _resolve_user(db: Session, user) -> User | None:
    if isinstance(user, User):
        return user
    try:
        return db.get(User, uuid.UUID(str(user)))
    except (ValueError, TypeError):
        return None


def notify(
    db: Session,
    user,
    type: str,
    title: str,
    body: str | None = None,
    link: str | None = None,
    data: dict | None = None,
    email: bool = False,
    background_tasks: BackgroundTasks | None = None,
) -> Notification | None:
    target = _resolve_user(db, user)
    if target is None or not target.is_active or target.deleted_at is not None:
        return None
    pref = get_preferences(db, target.id)
    if type in (pref.muted_types or []):
        return None
    notification = None
    if pref.in_app_enabled:
        notification = Notification(
            user_id=target.id, type=type, title=title[:200], body=body, link=link, data=data or {}
        )
        db.add(notification)
        db.flush()

    if email and pref.email_enabled and get_bool(db, "notifications.email_enabled"):
        outbox = EmailOutbox(
            to_email=target.email,
            subject=title[:300],
            body_text=body or title,
            body_html=None,
            template=type,
            status="queued",
        )
        db.add(outbox)
        db.flush()
        enqueue(db, "send_email", {"outbox_id": str(outbox.id)}, background_tasks)

    settings = get_settings()
    if pref.push_enabled and get_bool(db, "notifications.push_enabled") and settings.push_provider != "none":
        has_tokens = (
            db.query(PushToken.id)
            .filter(PushToken.user_id == target.id, PushToken.is_active.is_(True))
            .first()
            is not None
        )
        if has_tokens and notification is not None:
            enqueue(
                db,
                "send_push",
                {"user_id": str(target.id), "title": title[:120], "body": (body or "")[:200], "data": {"link": link or ""}},
                background_tasks,
            )
    return notification


def notify_many(
    db: Session,
    users,
    type: str,
    title: str,
    body: str | None = None,
    link: str | None = None,
    data: dict | None = None,
    email: bool = False,
    background_tasks: BackgroundTasks | None = None,
) -> list[Notification]:
    sent: list[Notification] = []
    seen: set[uuid.UUID] = set()
    for user in users:
        uid = user.id if isinstance(user, User) else uuid.UUID(str(user))
        if uid in seen:
            continue
        seen.add(uid)
        n = notify(db, uid, type, title, body, link, data, email=email, background_tasks=background_tasks)
        if n is not None:
            sent.append(n)
    return sent
