from __future__ import annotations

import uuid
from datetime import datetime

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.api.serializers import iso, project_brief, user_brief
from app.api.utils import clean_url, get_or_404, page_params, paginate, parse_uuid
from app.core.audit import record_audit
from app.core.deps import get_current_user, get_db
from app.core.errors import conflict, forbidden, not_found, unprocessable
from app.core.permissions import has_perm, role_names
from app.core.utils import ensure_utc, utcnow
from app.models.auth import User
from app.models.collaboration import (
    ContributionRecord,
    MentorshipSession,
    Message,
    MessageThread,
    MessageThreadParticipant,
    ProjectDiscussion,
)
from app.models.development import Document
from app.models.projects import Project, ProjectMember
from app.services import notifications as notify_svc
from app.services.access import (
    accessible_project_ids,
    can_review_project,
    can_view_document,
    can_view_project,
    get_project,
    is_chancellor,
    is_member,
    is_mentor,
    is_supervisor,
    member_user_ids,
    mentor_user_ids,
    supervisor_user_ids,
)

router = APIRouter(tags=["Collaboration"])

MENTOR_ROLES = {"external_mentor", "departmental_supervisor", "idea_chancellor", "faculty_admin", "super_admin"}
SESSION_STATUSES = {"requested", "scheduled", "completed", "cancelled", "rescheduled"}


# =========================================================================== helpers
def _require_project_member(db: Session, user: User, project: Project) -> None:
    if not is_member(db, user, project.id):
        raise forbidden("Only active project members can perform this action.")


def _can_moderate_project(db: Session, user: User, project: Project) -> bool:
    return bool(
        is_supervisor(db, user, project.id)
        or is_mentor(db, user, project.id)
        or can_review_project(db, user, project)
        or is_chancellor(user)
    )


def _can_schedule(user: User) -> bool:
    return has_perm(user, "supervision:schedule") or has_perm(user, "projects:view_all")


def _can_participate(db: Session, user: User, project: Project) -> bool:
    return bool(
        is_member(db, user, project.id)
        or is_supervisor(db, user, project.id)
        or is_mentor(db, user, project.id)
        or _can_moderate_project(db, user, project)
    )


# =========================================================================== discussions
def discussion_out(d: ProjectDiscussion) -> dict:
    return {
        "id": str(d.id),
        "project_id": str(d.project_id),
        "author": user_brief(d.author),
        "body": d.body,
        "parent_id": str(d.parent_id) if d.parent_id else None,
        "created_at": iso(d.created_at),
    }


@router.get("/projects/{project_id}/discussions")
def list_discussions(project_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    rows = (
        db.query(ProjectDiscussion)
        .filter(ProjectDiscussion.project_id == project.id)
        .order_by(ProjectDiscussion.created_at.asc())
        .all()
    )
    return [discussion_out(d) for d in rows]


class DiscussionIn(BaseModel):
    body: str = Field(min_length=1, max_length=8000)
    parent_id: uuid.UUID | None = None


@router.post("/projects/{project_id}/discussions", status_code=201)
def create_discussion(
    project_id: str,
    payload: DiscussionIn,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = get_project(db, user, project_id)
    if not _can_participate(db, user, project):
        raise forbidden("Only project members, supervisors, mentors and reviewers can post discussions.")
    if payload.parent_id is not None:
        parent = db.get(ProjectDiscussion, payload.parent_id)
        if parent is None or parent.project_id != project.id:
            raise unprocessable("parent_id must reference a discussion on this project.", "invalid_parent")
    discussion = ProjectDiscussion(
        project_id=project.id, author_id=user.id, body=payload.body.strip(), parent_id=payload.parent_id
    )
    db.add(discussion)
    db.flush()
    record_audit(db, user, "discussion.created", "project", project.id, {"discussion_id": str(discussion.id)}, request)
    targets = [uid for uid in member_user_ids(db, project.id) + supervisor_user_ids(db, project.id) + mentor_user_ids(db, project.id) if uid != user.id]
    notify_svc.notify_many(
        db, targets, "discussion_posted", "New discussion post",
        f"{user.full_name} posted in '{project.title}': {discussion.body[:220]}",
        link=f"/app/projects/{project.id}?tab=discussions",
        data={"project_id": str(project.id), "discussion_id": str(discussion.id)},
        background_tasks=background_tasks,
    )
    db.commit()
    db.refresh(discussion)
    return discussion_out(discussion)


@router.delete("/discussions/{discussion_id}")
def delete_discussion(discussion_id: str, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    discussion = get_or_404(db, ProjectDiscussion, discussion_id, "Discussion")
    project = get_project(db, user, discussion.project_id)
    if discussion.author_id != user.id and not _can_moderate_project(db, user, project) and not has_perm(user, "projects:manage_assignments"):
        raise forbidden("Only the author or authorized staff can delete this post.")
    record_audit(db, user, "discussion.deleted", "project", project.id, {"discussion_id": str(discussion.id)}, request)
    db.delete(discussion)
    db.commit()
    return {"message": "Discussion post deleted."}


# =========================================================================== direct message threads
def _participant(thread: MessageThread, user_id: uuid.UUID) -> MessageThreadParticipant | None:
    return next((p for p in thread.participants if p.user_id == user_id), None)


def thread_out(db: Session, thread: MessageThread, viewer: User) -> dict:
    last = (
        db.query(Message).filter(Message.thread_id == thread.id).order_by(Message.created_at.desc()).first()
    )
    me = _participant(thread, viewer.id)
    last_read = ensure_utc(me.last_read_at) if me is not None and me.last_read_at else None
    unread_q = db.query(func.count(Message.id)).filter(Message.thread_id == thread.id, Message.sender_id != viewer.id)
    if last_read is not None:
        unread_q = unread_q.filter(Message.created_at > last_read)
    unread = unread_q.scalar() or 0
    msg_count = db.query(func.count(Message.id)).filter(Message.thread_id == thread.id).scalar() or 0
    return {
        "id": str(thread.id),
        "subject": thread.subject,
        "project_id": str(thread.project_id) if thread.project_id else None,
        "project": project_brief(thread.project) if thread.project else None,
        "created_by": user_brief(thread.creator),
        "participants": [
            {"user": user_brief(p.user), "last_read_at": iso(p.last_read_at)} for p in thread.participants if p.user is not None
        ],
        "last_message": {
            "id": str(last.id), "sender": user_brief(last.sender), "excerpt": last.body[:200], "created_at": iso(last.created_at),
        } if last else None,
        "message_count": msg_count,
        "unread_count": unread,
        "last_message_at": iso(thread.last_message_at),
        "created_at": iso(thread.created_at),
        "updated_at": iso(thread.updated_at),
    }


def message_out(m: Message) -> dict:
    return {
        "id": str(m.id), "thread_id": str(m.thread_id), "sender": user_brief(m.sender), "sender_id": str(m.sender_id),
        "body": m.body, "document_id": str(m.document_id) if m.document_id else None, "created_at": iso(m.created_at),
    }


@router.get("/threads")
def list_threads(
    project_id: str | None = None,
    page_data: tuple[int, int] = Depends(page_params),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    page, page_size = page_data
    q = (
        db.query(MessageThread)
        .join(MessageThreadParticipant, MessageThreadParticipant.thread_id == MessageThread.id)
        .filter(MessageThreadParticipant.user_id == user.id)
    )
    if project_id:
        project = get_project(db, user, project_id)
        q = q.filter(MessageThread.project_id == project.id)
    total = q.count()
    rows = (
        q.order_by(MessageThread.last_message_at.desc().nullslast(), MessageThread.created_at.desc())
        .offset((page - 1) * page_size).limit(page_size).all()
    )
    return {
        "items": [thread_out(db, t, user) for t in rows],
        "total": total, "page": page, "page_size": page_size, "pages": max(1, -(-total // page_size)) if total else 0,
    }


class ThreadIn(BaseModel):
    subject: str = Field(min_length=3, max_length=200)
    participant_ids: list[uuid.UUID] = Field(default_factory=list)
    project_id: uuid.UUID | None = None
    body: str | None = Field(default=None, max_length=8000)
    document_id: uuid.UUID | None = None


@router.post("/threads", status_code=201)
def create_thread(
    payload: ThreadIn,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = None
    if payload.project_id is not None:
        project = get_project(db, user, payload.project_id)
    elif not (_can_schedule(user) or has_perm(user, "projects:review") or has_perm(user, "projects:manage_assignments")):
        raise unprocessable("Students must attach a project to start a new message thread.", "project_required")
    participant_ids: list[uuid.UUID] = []
    for raw in [user.id, *payload.participant_ids]:
        if raw not in participant_ids:
            participant_ids.append(raw)
    if len(participant_ids) < 2:
        raise unprocessable("Add at least one other participant to the thread.", "participants_required")
    people: dict[uuid.UUID, User] = {}
    for uid in participant_ids:
        person = db.get(User, uid)
        if person is None or not person.is_active or person.deleted_at is not None:
            raise unprocessable("Every participant must be an active user.", "invalid_participant", fields={"user_id": str(uid)})
        if project is not None and person.id != user.id and not can_view_project(db, person, project):
            raise unprocessable(
                "All participants must be able to access the selected project.", "participant_no_project_access",
                fields={"user_id": str(uid)},
            )
        people[uid] = person
    if payload.document_id is not None:
        doc = db.get(Document, payload.document_id)
        if doc is None or doc.deleted_at is not None or not can_view_document(db, user, doc):
            raise unprocessable("The attached document is not accessible.", "invalid_document")
    thread = MessageThread(
        subject=payload.subject.strip(), project_id=project.id if project else None, created_by=user.id,
    )
    db.add(thread)
    db.flush()
    now = utcnow()
    for uid in participant_ids:
        db.add(MessageThreadParticipant(thread_id=thread.id, user_id=uid, last_read_at=now if uid == user.id else None))
    first = None
    if payload.body and payload.body.strip():
        first = Message(thread_id=thread.id, sender_id=user.id, body=payload.body.strip(), document_id=payload.document_id)
        db.add(first)
        thread.last_message_at = now
    db.flush()
    record_audit(db, user, "thread.created", "message_thread", thread.id, {
        "project_id": str(project.id) if project else None, "participants": [str(p) for p in participant_ids], "has_message": first is not None,
    }, request)
    if first is not None or True:
        others = [people[uid] for uid in participant_ids if uid != user.id]
        notify_svc.notify_many(
            db, others, "message_thread_created", "New message thread",
            f"{user.full_name} started '{thread.subject}'" + (f": {first.body[:200]}" if first else "."),
            link=f"/app/messages/{thread.id}",
            data={"thread_id": str(thread.id), "project_id": str(project.id) if project else None},
            email=True, background_tasks=background_tasks,
        )
    db.commit()
    db.refresh(thread)
    return thread_out(db, thread, user)


def _thread_for_user(db: Session, user: User, thread_id: str) -> tuple[MessageThread, MessageThreadParticipant]:
    thread = get_or_404(db, MessageThread, thread_id, "Thread")
    me = _participant(thread, user.id)
    if me is None:
        raise not_found("Thread")
    return thread, me


@router.get("/threads/{thread_id}/messages")
def list_thread_messages(thread_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    thread, me = _thread_for_user(db, user, thread_id)
    me.last_read_at = utcnow()
    db.commit()
    rows = db.query(Message).filter(Message.thread_id == thread.id).order_by(Message.created_at.asc()).all()
    return {"thread": thread_out(db, thread, user), "messages": [message_out(m) for m in rows]}


class MessageIn(BaseModel):
    body: str = Field(min_length=1, max_length=8000)
    document_id: uuid.UUID | None = None


@router.post("/threads/{thread_id}/messages", status_code=201)
def send_thread_message(
    thread_id: str,
    payload: MessageIn,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    thread, me = _thread_for_user(db, user, thread_id)
    if payload.document_id is not None:
        doc = db.get(Document, payload.document_id)
        if doc is None or doc.deleted_at is not None or not can_view_document(db, user, doc):
            raise unprocessable("The attached document is not accessible.", "invalid_document")
        if doc.project_id is not None and thread.project_id is not None and doc.project_id != thread.project_id:
            raise unprocessable("The attached document belongs to a different project.", "invalid_document")
    now = utcnow()
    message = Message(thread_id=thread.id, sender_id=user.id, body=payload.body.strip(), document_id=payload.document_id)
    db.add(message)
    thread.last_message_at = now
    me.last_read_at = now
    db.flush()
    record_audit(db, user, "thread.message_sent", "message_thread", thread.id, {"message_id": str(message.id)}, request)
    others = [p.user for p in thread.participants if p.user_id != user.id and p.user is not None]
    notify_svc.notify_many(
        db, others, "message_received", f"New message in '{thread.subject}'",
        f"{user.full_name}: {message.body[:240]}",
        link=f"/app/messages/{thread.id}", data={"thread_id": str(thread.id), "message_id": str(message.id)},
        email=True, background_tasks=background_tasks,
    )
    db.commit()
    db.refresh(message)
    return message_out(message)


# =========================================================================== mentorship sessions
def session_out(s: MentorshipSession) -> dict:
    return {
        "id": str(s.id),
        "project_id": str(s.project_id),
        "project": project_brief(s.project) if s.project else None,
        "requested_by": user_brief(s.requester),
        "mentor": user_brief(s.mentor),
        "title": s.title,
        "agenda": s.agenda,
        "scheduled_at": iso(s.scheduled_at),
        "duration_minutes": s.duration_minutes,
        "meeting_link": s.meeting_link,
        "location": s.location,
        "status": s.status,
        "notes": s.notes,
        "created_at": iso(s.created_at),
        "updated_at": iso(s.updated_at),
    }


def _is_session_mentor(user: User) -> bool:
    return bool(set(role_names(user)) & MENTOR_ROLES)


def _is_session_party(db: Session, user: User, s: MentorshipSession, project: Project) -> bool:
    if user.id in {s.requested_by, s.mentor_id}:
        return True
    if is_supervisor(db, user, project.id) or is_chancellor(user):
        return True
    return has_perm(user, "supervision:schedule") and can_view_project(db, user, project)


@router.get("/mentorship-sessions")
def list_mentorship_sessions(
    project_id: str | None = None,
    status_filter: str | None = Query(None, alias="status"),
    mine: bool = False,
    upcoming: bool = False,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    q = db.query(MentorshipSession)
    if project_id:
        project = get_project(db, user, project_id)
        q = q.filter(MentorshipSession.project_id == project.id)
    else:
        ids = accessible_project_ids(db, user)
        if ids is not None:
            if not ids:
                return []
            q = q.filter(MentorshipSession.project_id.in_(list(ids)))
    if status_filter:
        q = q.filter(MentorshipSession.status == status_filter)
    if mine:
        q = q.filter(or_(MentorshipSession.requested_by == user.id, MentorshipSession.mentor_id == user.id))
    if upcoming:
        q = q.filter(
            MentorshipSession.scheduled_at >= utcnow(),
            MentorshipSession.status.in_(["requested", "scheduled", "rescheduled"]),
        )
    rows = q.order_by(MentorshipSession.scheduled_at.asc()).limit(300).all()
    return [session_out(s) for s in rows]


class SessionIn(BaseModel):
    project_id: uuid.UUID
    mentor_id: uuid.UUID
    title: str = Field(min_length=3, max_length=300)
    agenda: str | None = Field(default=None, max_length=4000)
    scheduled_at: datetime
    duration_minutes: int = Field(default=30, ge=15, le=240)
    meeting_link: str | None = None
    location: str | None = Field(default=None, max_length=300)


@router.post("/mentorship-sessions", status_code=201)
def create_mentorship_session(
    payload: SessionIn,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = get_project(db, user, payload.project_id)
    if not _can_participate(db, user, project):
        raise forbidden("Only project members, supervisors, mentors and reviewers can schedule mentorship sessions.")
    mentor = db.get(User, payload.mentor_id)
    if mentor is None or not mentor.is_active or mentor.deleted_at is not None:
        raise unprocessable("Select an active user as mentor.", "invalid_mentor")
    assigned = is_mentor(db, mentor, project.id) or is_supervisor(db, mentor, project.id)
    if not assigned and not _is_session_mentor(mentor):
        raise unprocessable("The selected user is not an assigned mentor, supervisor or eligible mentor-role staff member.", "invalid_mentor")
    when = ensure_utc(payload.scheduled_at)
    if when is None or when <= utcnow():
        raise unprocessable("scheduled_at must be a future date and time.", "invalid_schedule")
    link = clean_url(payload.meeting_link)
    status = "scheduled" if user.id == mentor.id else "requested"
    session = MentorshipSession(
        project_id=project.id, requested_by=user.id, mentor_id=mentor.id, title=payload.title.strip(),
        agenda=payload.agenda, scheduled_at=when, duration_minutes=payload.duration_minutes,
        meeting_link=link, location=payload.location, status=status,
    )
    db.add(session)
    db.flush()
    counterpart = mentor.id if user.id != mentor.id else user.id
    record_audit(db, user, "mentorship_session.created", "mentorship_session", session.id, {
        "project_id": str(project.id), "mentor_id": str(mentor.id), "scheduled_at": when.isoformat(), "status": status,
    }, request)
    notify_svc.notify(
        db, counterpart, "mentorship_session_created", "Mentorship session " + status,
        f"{user.full_name} {('requested' if status == 'requested' else 'scheduled')} '{session.title}' for '{project.title}' on {when.strftime('%Y-%m-%d %H:%M UTC')}.",
        link="/app/mentorship", data={"session_id": str(session.id), "project_id": str(project.id)},
        email=True, background_tasks=background_tasks,
    )
    db.commit()
    db.refresh(session)
    return session_out(session)


class SessionPatch(BaseModel):
    title: str | None = Field(default=None, min_length=3, max_length=300)
    agenda: str | None = None
    scheduled_at: datetime | None = None
    duration_minutes: int | None = Field(default=None, ge=15, le=240)
    meeting_link: str | None = None
    location: str | None = None
    status: str | None = None
    notes: str | None = None


@router.patch("/mentorship-sessions/{session_id}")
def update_mentorship_session(
    session_id: str,
    payload: SessionPatch,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    session = get_or_404(db, MentorshipSession, session_id, "Mentorship session")
    project = get_project(db, user, session.project_id)
    if not _is_session_party(db, user, session, project):
        raise forbidden("Only the requester, mentor, supervisor or authorized staff can update this session.")
    data = payload.model_dump(exclude_unset=True)
    if "status" in data and data["status"] is not None and data["status"] not in SESSION_STATUSES:
        raise unprocessable("Invalid session status.", "invalid_status")
    if data.get("scheduled_at") is not None:
        when = ensure_utc(data["scheduled_at"])
        if when is None or when <= utcnow():
            raise unprocessable("scheduled_at must be a future date and time.", "invalid_schedule")
        data["scheduled_at"] = when
        if "status" not in data and session.status in {"requested", "scheduled", "rescheduled"}:
            data["status"] = "rescheduled"
    if "meeting_link" in data:
        data["meeting_link"] = clean_url(data["meeting_link"])
    for field in ("title", "agenda", "scheduled_at", "duration_minutes", "meeting_link", "location", "status", "notes"):
        if field in data:
            value = data[field]
            if field == "title" and value is not None:
                value = value.strip()
            setattr(session, field, value)
    record_audit(db, user, "mentorship_session.updated", "mentorship_session", session.id, {
        "project_id": str(project.id), "fields": sorted(data.keys()), "status": session.status,
    }, request)
    other = session.mentor_id if user.id == session.requested_by else session.requested_by
    if other != user.id:
        notify_svc.notify(
            db, other, "mentorship_session_updated", "Mentorship session updated",
            f"'{session.title}' for '{project.title}' is now {session.status}. Scheduled for {ensure_utc(session.scheduled_at).strftime('%Y-%m-%d %H:%M UTC')}.",
            link="/app/mentorship", data={"session_id": str(session.id), "project_id": str(project.id)},
            email=True, background_tasks=background_tasks,
        )
    db.commit()
    db.refresh(session)
    return session_out(session)


# =========================================================================== contributions
def contribution_out(c: ContributionRecord) -> dict:
    return {
        "id": str(c.id),
        "project_id": str(c.project_id),
        "user_id": str(c.user_id),
        "user": user_brief(c.user),
        "stage_number": c.stage_number,
        "summary": c.summary,
        "hours": c.hours,
        "contribution_percent": c.contribution_percent,
        "source": c.source,
        "recorded_by": str(c.recorded_by),
        "created_at": iso(c.created_at),
    }


@router.get("/projects/{project_id}/contributions")
def list_contributions(project_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    rows = (
        db.query(ContributionRecord)
        .filter(ContributionRecord.project_id == project.id)
        .order_by(ContributionRecord.created_at.desc())
        .all()
    )
    return [contribution_out(c) for c in rows]


class ContributionIn(BaseModel):
    user_id: uuid.UUID | None = None
    stage_number: int | None = Field(default=None, ge=1, le=10)
    summary: str = Field(min_length=3, max_length=4000)
    hours: float | None = Field(default=None, ge=0, le=10000)
    contribution_percent: float | None = Field(default=None, ge=0, le=100)


@router.post("/projects/{project_id}/contributions", status_code=201)
def add_contribution(
    project_id: str,
    payload: ContributionIn,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = get_project(db, user, project_id)
    staff = _can_moderate_project(db, user, project) or has_perm(user, "projects:approve_milestone")
    if not (is_member(db, user, project.id) or staff):
        raise forbidden("Only project members, supervisors, mentors and reviewers can record contributions.")
    target_id = payload.user_id or user.id
    if target_id != user.id and not staff:
        raise forbidden("Only supervisors, mentors and reviewers can record contributions for other members.")
    member = (
        db.query(ProjectMember)
        .filter(ProjectMember.project_id == project.id, ProjectMember.user_id == target_id, ProjectMember.is_active.is_(True))
        .first()
    )
    if member is None:
        raise unprocessable("Contributions can only be recorded for active project members.", "invalid_member")
    source = "supervisor" if (target_id != user.id or (staff and not is_member(db, user, project.id))) else "student"
    record = ContributionRecord(
        project_id=project.id, user_id=target_id, stage_number=payload.stage_number or project.current_stage,
        summary=payload.summary.strip(), hours=payload.hours, contribution_percent=payload.contribution_percent,
        source=source, recorded_by=user.id,
    )
    db.add(record)
    db.flush()
    record_audit(db, user, "contribution.recorded", "project", project.id, {
        "contribution_id": str(record.id), "user_id": str(target_id), "source": source,
    }, request)
    if target_id != user.id:
        notify_svc.notify(
            db, target_id, "contribution_recorded", "Contribution recorded",
            f"{user.full_name} recorded a contribution for you on '{project.title}': {record.summary[:200]}",
            link=f"/app/projects/{project.id}?tab=team",
            data={"project_id": str(project.id), "contribution_id": str(record.id)},
            background_tasks=background_tasks,
        )
    db.commit()
    db.refresh(record)
    return contribution_out(record)
