from __future__ import annotations

import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.serializers import iso, notification_out, project_brief
from app.api.utils import get_or_404
from app.core.config import get_settings
from app.core.deps import get_current_user, get_db
from app.core.errors import not_found, unprocessable
from app.core.utils import ensure_utc, utcnow
from app.models.auth import User
from app.models.collaboration import MentorshipSession
from app.models.comms import Notification, NotificationPreference, PushToken
from app.models.development import Assignment, Milestone, Task
from app.models.incubation import FundingOpportunity
from app.models.projects import Project, ProjectMember
from app.services import notifications as notify_svc
from app.services.project_service import latest_submissions_map

router = APIRouter(tags=["Notifications & calendar"])


# =========================================================================== notifications
@router.get("/notifications")
def list_notifications(
    unread_only: bool = False,
    type_filter: str | None = Query(None, alias="type"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    q = db.query(Notification).filter(Notification.user_id == user.id)
    if unread_only:
        q = q.filter(Notification.is_read.is_(False))
    if type_filter:
        q = q.filter(Notification.type == type_filter)
    total = q.count()
    rows = q.order_by(Notification.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()
    unread = db.query(func.count(Notification.id)).filter(
        Notification.user_id == user.id, Notification.is_read.is_(False)
    ).scalar() or 0
    return {
        "items": [notification_out(n) for n in rows],
        "total": total, "page": page, "page_size": page_size,
        "pages": max(1, -(-total // page_size)) if total else 0,
        "unread_count": unread,
    }


@router.post("/notifications/{notification_id}/read")
def mark_notification_read(notification_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    n = get_or_404(db, Notification, notification_id, "Notification")
    if n.user_id != user.id:
        raise not_found("Notification")
    if not n.is_read:
        n.is_read = True
        n.read_at = utcnow()
        db.commit()
        db.refresh(n)
    return notification_out(n)


@router.post("/notifications/read-all")
def mark_all_notifications_read(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    now = utcnow()
    updated = (
        db.query(Notification)
        .filter(Notification.user_id == user.id, Notification.is_read.is_(False))
        .update({"is_read": True, "read_at": now}, synchronize_session=False)
    )
    db.commit()
    return {"message": "All notifications marked as read.", "updated": updated}


# =========================================================================== preferences
def preferences_out(pref: NotificationPreference) -> dict:
    settings = get_settings()
    return {
        "email_enabled": pref.email_enabled,
        "push_enabled": pref.push_enabled,
        "in_app_enabled": pref.in_app_enabled,
        "muted_types": pref.muted_types or [],
        "delivery_channels": {
            "in_app": True,
            "email": bool(settings.smtp_host),
            "push": settings.push_provider != "none",
        },
        "notes": {
            "email": "Email notifications are only delivered when the SMTP integration is configured."
            if not settings.smtp_host else "Email delivery is configured.",
            "push": "Push notifications are only delivered when a push provider is configured."
            if settings.push_provider == "none" else "Push delivery is configured.",
        },
    }


@router.get("/notifications/preferences")
def get_notification_preferences(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    pref = notify_svc.get_preferences(db, user.id)
    db.commit()
    db.refresh(pref)
    return preferences_out(pref)


class PreferencesIn(BaseModel):
    email_enabled: bool | None = None
    push_enabled: bool | None = None
    in_app_enabled: bool | None = None
    muted_types: list[str] | None = Field(default=None, max_length=80)


@router.put("/notifications/preferences")
def update_notification_preferences(payload: PreferencesIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    pref = notify_svc.get_preferences(db, user.id)
    data = payload.model_dump(exclude_unset=True)
    if "muted_types" in data and data["muted_types"] is not None:
        clean: list[str] = []
        for raw in data["muted_types"]:
            t = str(raw).strip()[:60]
            if t and t not in clean:
                clean.append(t)
        pref.muted_types = clean
    for field in ("email_enabled", "push_enabled", "in_app_enabled"):
        if field in data and data[field] is not None:
            setattr(pref, field, bool(data[field]))
    db.commit()
    db.refresh(pref)
    return preferences_out(pref)


# =========================================================================== push devices
def device_out(d: PushToken) -> dict:
    return {
        "id": str(d.id), "token": d.token, "platform": d.platform, "device_name": d.device_name,
        "is_active": d.is_active, "created_at": iso(d.created_at), "updated_at": iso(d.updated_at),
    }


class DeviceIn(BaseModel):
    token: str = Field(min_length=8, max_length=300)
    platform: str = "android"
    device_name: str | None = Field(default=None, max_length=160)


@router.get("/devices")
def list_devices(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.query(PushToken).filter(PushToken.user_id == user.id).order_by(PushToken.updated_at.desc()).all()
    settings = get_settings()
    return {
        "devices": [device_out(d) for d in rows],
        "push_configured": settings.push_provider != "none",
    }


@router.post("/devices", status_code=201)
def register_device(payload: DeviceIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if payload.platform not in {"android", "ios"}:
        raise unprocessable("platform must be 'android' or 'ios'.", "invalid_platform")
    token = payload.token.strip()
    existing = db.query(PushToken).filter(PushToken.token == token).first()
    if existing is not None:
        existing.user_id = user.id
        existing.platform = payload.platform
        existing.device_name = payload.device_name
        existing.is_active = True
        device = existing
    else:
        device = PushToken(user_id=user.id, token=token, platform=payload.platform, device_name=payload.device_name, is_active=True)
        db.add(device)
    db.commit()
    db.refresh(device)
    settings = get_settings()
    out = device_out(device)
    out["push_configured"] = settings.push_provider != "none"
    return out


@router.delete("/devices/{token}")
def unregister_device(token: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    device = db.query(PushToken).filter(PushToken.token == token, PushToken.user_id == user.id).first()
    if device is None:
        raise not_found("Device")
    device.is_active = False
    db.commit()
    return {"message": "Device unregistered."}


# =========================================================================== calendar
def _parse_dt(value: str | None, label: str) -> datetime | None:
    if not value:
        return None
    try:
        return ensure_utc(datetime.fromisoformat(value.replace("Z", "+00:00")))
    except ValueError:
        raise unprocessable(f"{label} must be an ISO-8601 datetime.", "invalid_datetime")


@router.get("/me/calendar")
def my_calendar(
    start: str | None = None,
    end: str | None = None,
    include_funding: bool = False,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    range_start = _parse_dt(start, "start")
    range_end = _parse_dt(end, "end")
    if range_start is not None and range_end is not None and range_end < range_start:
        raise unprocessable("end must be after start.", "invalid_range")

    def in_range(dt: datetime | None) -> bool:
        if dt is None:
            return False
        d = ensure_utc(dt)
        if range_start is not None and d < range_start:
            return False
        if range_end is not None and d > range_end:
            return False
        return True

    items: list[dict] = []

    def add(kind: str, ident, title: str, due: datetime | None, *, project: Project | None = None,
            status: str | None = None, link: str | None = None, meta: dict | None = None):
        if due is None or not in_range(due):
            return
        items.append({
            "id": str(ident), "kind": kind, "title": title, "due_at": iso(due), "status": status,
            "project_id": str(project.id) if project else None,
            "project_title": project.title if project else None,
            "project_code": project.project_code if project else None,
            "link": link, "meta": meta or {},
        })

    member_project_ids = [
        row[0] for row in db.query(ProjectMember.project_id).filter(
            ProjectMember.user_id == user.id, ProjectMember.is_active.is_(True)
        ).all()
    ]
    projects = {p.id: p for p in db.query(Project).filter(Project.id.in_(member_project_ids)).all()} if member_project_ids else {}
    if projects:
        assignments = (
            db.query(Assignment)
            .filter(Assignment.project_id.in_(list(projects.keys())), Assignment.is_active.is_(True))
            .all()
        )
        latest_by_project: dict[uuid.UUID, dict] = {}
        for a in assignments:
            if a.due_date is None:
                continue
            project = projects[a.project_id]
            if a.project_id not in latest_by_project:
                latest_by_project[a.project_id] = latest_submissions_map(db, a.project_id)
            latest = latest_by_project[a.project_id].get(a.id)
            if latest is not None and latest.status in {"submitted", "under_review", "approved"}:
                continue
            status = latest.status if latest is not None else "todo"
            add(
                "assignment", a.id, a.title, a.due_date, project=project, status=status,
                link=f"/app/projects/{project.id}?tab=assignments", meta={"stage_number": a.stage_number, "required": a.is_required},
            )
        milestones = db.query(Milestone).filter(Milestone.project_id.in_(list(projects.keys()))).all()
        for m in milestones:
            if m.status in {"approved"}:
                continue
            p = projects[m.project_id]
            add(
                "milestone", m.id, m.title, m.due_date, project=p, status=m.status,
                link=f"/app/projects/{p.id}?tab=roadmap", meta={"stage_number": m.stage_number},
            )
        for p in projects.values():
            if p.status in {"completed", "archived", "withdrawn"}:
                continue
            stage = next((s for s in p.stages if s.stage_number == p.current_stage), None)
            if stage is not None and stage.due_date is not None and stage.status in {"active", "revision_requested"}:
                add(
                    "stage_deadline", stage.id, f"Stage {stage.stage_number}: {stage.name}", stage.due_date,
                    project=p, status=stage.status, link=f"/app/projects/{p.id}",
                )
    tasks = (
        db.query(Task)
        .filter(Task.assigned_to == user.id, Task.status.in_(["todo", "in_progress"]), Task.due_date.is_not(None))
        .all()
    )
    task_projects: dict[uuid.UUID, Project] = {}
    for t in tasks:
        if t.project_id not in task_projects:
            task_projects[t.project_id] = projects.get(t.project_id) or db.get(Project, t.project_id)
        p = task_projects[t.project_id]
        if p is None:
            continue
        add(
            "task", t.id, t.title, t.due_date, project=p, status=t.status,
            link=f"/app/projects/{p.id}?tab=tasks", meta={"priority": t.priority, "stage_number": t.stage_number},
        )
    sessions = (
        db.query(MentorshipSession)
        .filter(
            (MentorshipSession.requested_by == user.id) | (MentorshipSession.mentor_id == user.id),
            MentorshipSession.status.in_(["requested", "scheduled", "rescheduled"]),
        )
        .all()
    )
    session_projects: dict[uuid.UUID, Project | None] = {}
    for s in sessions:
        if s.project_id not in session_projects:
            session_projects[s.project_id] = projects.get(s.project_id) or db.get(Project, s.project_id)
        p = session_projects[s.project_id]
        counterpart = s.mentor if s.mentor_id != user.id else s.requester
        add(
            "mentorship_session", s.id, s.title, s.scheduled_at, project=p, status=s.status,
            link="/app/mentorship",
            meta={"duration_minutes": s.duration_minutes, "with": counterpart.full_name if counterpart else None, "location": s.location},
        )
    if include_funding:
        opportunities = db.query(FundingOpportunity).filter(FundingOpportunity.is_active.is_(True)).all()
        for o in opportunities:
            if o.deadline is None:
                continue
            due = datetime(o.deadline.year, o.deadline.month, o.deadline.day, 23, 59, tzinfo=ensure_utc(utcnow()).tzinfo)
            add(
                "funding_deadline", o.id, f"{o.title} — {o.provider}", due, status="open",
                link="/app/incubation", meta={"currency": o.currency, "amount_max": o.amount_max},
            )
    items.sort(key=lambda i: ensure_utc(datetime.fromisoformat(i["due_at"])))
    counts: dict[str, int] = {}
    for item in items:
        counts[item["kind"]] = counts.get(item["kind"], 0) + 1
    return {
        "range": {"start": iso(range_start), "end": iso(range_end)},
        "generated_at": iso(utcnow()),
        "count": len(items),
        "counts": counts,
        "items": items,
    }
