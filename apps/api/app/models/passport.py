from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.constants import PassportVisibility
from app.core.database import Base
from app.core.utils import utcnow
from app.models.base import JSONType, TimestampMixin, UUIDMixin


class InnovationPassport(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "innovation_passports"

    student_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), unique=True, index=True)
    passport_number: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    headline: Mapped[str | None] = mapped_column(String(300))
    bio: Mapped[str | None] = mapped_column(Text)
    visibility: Mapped[str] = mapped_column(String(16), default=PassportVisibility.PRIVATE, nullable=False)  # private | link | public
    share_token: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    student: Mapped["User"] = relationship("User", lazy="selectin")
    entries: Mapped[list["PassportEntry"]] = relationship(
        "PassportEntry", back_populates="passport", cascade="all, delete-orphan", lazy="selectin",
        order_by="desc(PassportEntry.occurred_on)",
    )


class PassportEntry(Base, UUIDMixin):
    __tablename__ = "passport_entries"

    passport_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("innovation_passports.id", ondelete="CASCADE"), index=True)
    entry_type: Mapped[str] = mapped_column(String(40), nullable=False)
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    project_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="SET NULL"), index=True)
    stage_number: Mapped[int | None] = mapped_column(Integer)
    evidence_document_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("documents.id", ondelete="SET NULL"))
    verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    verification_code: Mapped[str | None] = mapped_column(String(48), unique=True, index=True)
    issued_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    meta: Mapped[dict] = mapped_column(JSONType, default=dict)
    occurred_on: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    is_public: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    passport: Mapped["InnovationPassport"] = relationship("InnovationPassport", back_populates="entries")
