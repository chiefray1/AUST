from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, Float, ForeignKey, Integer, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.core.utils import utcnow
from app.models.base import JSONType, TimestampMixin, UUIDMixin


class ProjectDiscussion(Base, UUIDMixin):
    __tablename__ = "project_discussions"

    project_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    author_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"))
    body: Mapped[str] = mapped_column(Text, nullable=False)
    parent_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("project_discussions.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    author: Mapped["User"] = relationship("User", lazy="selectin")


class MessageThread(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "message_threads"

    subject: Mapped[str] = mapped_column(String(300), nullable=False)
    project_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="SET NULL"), index=True)
    created_by: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"))
    last_message_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    participants: Mapped[list["MessageThreadParticipant"]] = relationship(
        "MessageThreadParticipant", back_populates="thread", cascade="all, delete-orphan", lazy="selectin"
    )
    creator: Mapped["User"] = relationship("User", foreign_keys=[created_by], lazy="selectin")
    project: Mapped["Project | None"] = relationship("Project", lazy="selectin")


class MessageThreadParticipant(Base):
    __tablename__ = "message_thread_participants"

    thread_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("message_threads.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True, index=True)
    last_read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    thread: Mapped["MessageThread"] = relationship("MessageThread", back_populates="participants")
    user: Mapped["User"] = relationship("User", lazy="selectin")


class Message(Base, UUIDMixin):
    __tablename__ = "messages"

    thread_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("message_threads.id", ondelete="CASCADE"), index=True)
    sender_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"))
    body: Mapped[str] = mapped_column(Text, nullable=False)
    document_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("documents.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    sender: Mapped["User"] = relationship("User", lazy="selectin")


class MentorshipSession(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "mentorship_sessions"

    project_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    requested_by: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"))
    mentor_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    agenda: Mapped[str | None] = mapped_column(Text)
    scheduled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    duration_minutes: Mapped[int] = mapped_column(Integer, default=30, nullable=False)
    meeting_link: Mapped[str | None] = mapped_column(String(500))
    location: Mapped[str | None] = mapped_column(String(300))
    status: Mapped[str] = mapped_column(String(24), default="requested", nullable=False)  # requested | scheduled | completed | cancelled | rescheduled
    notes: Mapped[str | None] = mapped_column(Text)

    project: Mapped["Project"] = relationship("Project", lazy="selectin")
    mentor: Mapped["User"] = relationship("User", foreign_keys=[mentor_id], lazy="selectin")
    requester: Mapped["User"] = relationship("User", foreign_keys=[requested_by], lazy="selectin")


class ContributionRecord(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "contribution_records"

    project_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    stage_number: Mapped[int | None] = mapped_column(Integer)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    hours: Mapped[float | None] = mapped_column(Float)
    contribution_percent: Mapped[float | None] = mapped_column(Float)
    source: Mapped[str] = mapped_column(String(24), default="student", nullable=False)  # student | supervisor
    recorded_by: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    user: Mapped["User"] = relationship("User", foreign_keys=[user_id], lazy="selectin")
