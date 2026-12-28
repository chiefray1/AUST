from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.core.utils import utcnow
from app.models.base import JSONType, TimestampMixin, UUIDMixin


class LibraryResource(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "library_resources"

    title: Mapped[str] = mapped_column(String(300), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(60), default="learning_material", nullable=False, index=True)
    external_url: Mapped[str | None] = mapped_column(String(800))
    document_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("documents.id", ondelete="SET NULL"))
    tags: Mapped[list] = mapped_column(JSONType, default=list)
    allowed_roles: Mapped[list] = mapped_column(JSONType, default=list)  # empty = all authenticated roles
    stage_numbers: Mapped[list] = mapped_column(JSONType, default=list)  # empty = all stages
    is_published: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    uploaded_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    chunks: Mapped[list["LibraryChunk"]] = relationship(
        "LibraryChunk", back_populates="resource", cascade="all, delete-orphan", order_by="LibraryChunk.chunk_index"
    )
    document: Mapped["Document | None"] = relationship("Document", lazy="selectin")


class LibraryChunk(Base, UUIDMixin):
    __tablename__ = "library_chunks"
    __table_args__ = (UniqueConstraint("resource_id", "chunk_index", name="uq_library_chunk"),)

    resource_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("library_resources.id", ondelete="CASCADE"), index=True)
    chunk_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    embedding: Mapped[list | None] = mapped_column(JSONType)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    resource: Mapped["LibraryResource"] = relationship("LibraryResource", back_populates="chunks")
