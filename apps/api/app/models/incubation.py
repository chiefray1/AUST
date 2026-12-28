from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.constants import IncubationApplicationStatus
from app.core.database import Base
from app.core.utils import utcnow
from app.models.base import JSONType, TimestampMixin, UUIDMixin


class IncubationApplication(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "incubation_applications"

    project_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    submitted_by: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"))
    status: Mapped[str] = mapped_column(String(24), default=IncubationApplicationStatus.DRAFT, nullable=False, index=True)
    motivation: Mapped[str | None] = mapped_column(Text)
    readiness_summary: Mapped[str | None] = mapped_column(Text)
    readiness_score: Mapped[float | None] = mapped_column(Float)
    readiness_assessment: Mapped[dict] = mapped_column(JSONType, default=dict)
    document_ids: Mapped[list] = mapped_column(JSONType, default=list)
    recommended_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    recommended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    recommendation_notes: Mapped[str | None] = mapped_column(Text)
    decision_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    decision_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decision_notes: Mapped[str | None] = mapped_column(Text)
    cohort: Mapped[str | None] = mapped_column(String(80))

    project: Mapped["Project"] = relationship("Project", lazy="selectin")
    submitter: Mapped["User"] = relationship("User", foreign_keys=[submitted_by], lazy="selectin")


class FundingOpportunity(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "funding_opportunities"

    title: Mapped[str] = mapped_column(String(300), nullable=False)
    provider: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    eligibility: Mapped[str | None] = mapped_column(Text)
    amount_min: Mapped[float | None] = mapped_column(Float)
    amount_max: Mapped[float | None] = mapped_column(Float)
    currency: Mapped[str] = mapped_column(String(8), default="NGN", nullable=False)
    deadline: Mapped[date | None] = mapped_column(Date)
    application_url: Mapped[str | None] = mapped_column(String(800))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))


class FundingApplication(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "funding_applications"

    opportunity_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("funding_opportunities.id", ondelete="CASCADE"), index=True)
    project_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    submitted_by: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"))
    status: Mapped[str] = mapped_column(String(24), default="submitted", nullable=False)  # submitted | under_review | approved | rejected
    amount_requested: Mapped[float | None] = mapped_column(Float)
    summary: Mapped[str | None] = mapped_column(Text)
    document_ids: Mapped[list] = mapped_column(JSONType, default=list)
    decision_notes: Mapped[str | None] = mapped_column(Text)
    decided_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    opportunity: Mapped["FundingOpportunity"] = relationship("FundingOpportunity", lazy="selectin")
    project: Mapped["Project"] = relationship("Project", lazy="selectin")


class StartupProfile(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "startup_profiles"

    project_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), unique=True)
    startup_name: Mapped[str] = mapped_column(String(240), nullable=False)
    tagline: Mapped[str | None] = mapped_column(String(300))
    description: Mapped[str | None] = mapped_column(Text)
    sector: Mapped[str | None] = mapped_column(String(120))
    stage: Mapped[str] = mapped_column(String(32), default="idea", nullable=False)  # idea | validation | mvp | launched | growth
    registration_status: Mapped[str] = mapped_column(String(32), default="not_registered", nullable=False)  # not_registered | in_progress | registered
    registration_evidence_document_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("documents.id", ondelete="SET NULL"))
    registration_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    verified_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    website: Mapped[str | None] = mapped_column(String(500))
    contact_email: Mapped[str | None] = mapped_column(String(255))
    traction: Mapped[dict] = mapped_column(JSONType, default=dict)
    funding_raised: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    team_size: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    is_public: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    project: Mapped["Project"] = relationship("Project", lazy="selectin")


class InvestorInterest(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "investor_interests"

    project_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    organization_name: Mapped[str] = mapped_column(String(240), nullable=False)
    contact_name: Mapped[str | None] = mapped_column(String(200))
    contact_email: Mapped[str] = mapped_column(String(255), nullable=False)
    interest_type: Mapped[str] = mapped_column(String(32), default="investment", nullable=False)  # investment | partnership | grant | research
    message: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(24), default="new", nullable=False)  # new | screening | meeting | closed
    created_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))

    project: Mapped["Project"] = relationship("Project", lazy="selectin")
