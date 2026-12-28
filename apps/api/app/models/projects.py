from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, Float, ForeignKey, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.constants import IdeaStatus, IncubationStatus, ProjectStatus, StageStatus, Visibility
from app.core.database import Base
from app.core.utils import utcnow
from app.models.base import JSONType, TimestampMixin, UUIDMixin


class ProjectCategory(Base, UUIDMixin):
    __tablename__ = "project_categories"

    name: Mapped[str] = mapped_column(String(160), unique=True, nullable=False)
    slug: Mapped[str] = mapped_column(String(160), unique=True, nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class Idea(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "ideas"

    title: Mapped[str] = mapped_column(String(300), nullable=False)
    category_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("project_categories.id", ondelete="RESTRICT"), index=True)
    problem_statement: Mapped[str | None] = mapped_column(Text)
    proposed_solution: Mapped[str | None] = mapped_column(Text)
    target_audience: Mapped[str | None] = mapped_column(Text)
    expected_impact: Mapped[str | None] = mapped_column(Text)
    existing_alternatives: Mapped[str | None] = mapped_column(Text)
    differentiation: Mapped[str | None] = mapped_column(Text)
    required_resources: Mapped[str | None] = mapped_column(Text)
    technical_requirements: Mapped[str | None] = mapped_column(Text)
    expected_timeline: Mapped[str | None] = mapped_column(String(200))
    is_team: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    supporting_document_ids: Mapped[list] = mapped_column(JSONType, default=list)
    visibility: Mapped[str] = mapped_column(String(24), default=Visibility.PRIVATE, nullable=False)
    confidentiality_level: Mapped[str] = mapped_column(String(24), default="standard", nullable=False)
    ip_declaration: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    status: Mapped[str] = mapped_column(String(24), default=IdeaStatus.DRAFT, nullable=False, index=True)
    submitted_by: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), index=True)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    review_notes: Mapped[str | None] = mapped_column(Text)
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    category: Mapped["ProjectCategory"] = relationship("ProjectCategory", lazy="selectin")
    submitter: Mapped["User"] = relationship("User", foreign_keys=[submitted_by], lazy="selectin")


class Project(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "projects"

    project_code: Mapped[str] = mapped_column(String(32), unique=True, index=True, nullable=False)
    idea_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("ideas.id", ondelete="SET NULL"), unique=True)
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    category_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("project_categories.id", ondelete="RESTRICT"), index=True)
    owner_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), index=True)
    department_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("departments.id", ondelete="RESTRICT"), index=True)
    faculty_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("faculties.id", ondelete="RESTRICT"), index=True)
    status: Mapped[str] = mapped_column(String(24), default=ProjectStatus.ACTIVE, nullable=False, index=True)
    current_stage: Mapped[int] = mapped_column(default=1, nullable=False)
    stage_status: Mapped[str] = mapped_column(String(24), default=StageStatus.ACTIVE, nullable=False)
    progress_percent: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    summary: Mapped[str | None] = mapped_column(Text)
    visibility: Mapped[str] = mapped_column(String(24), default=Visibility.PRIVATE, nullable=False)
    confidentiality_level: Mapped[str] = mapped_column(String(24), default="standard", nullable=False)
    incubation_status: Mapped[str] = mapped_column(String(24), default=IncubationStatus.NONE, nullable=False, index=True)
    is_startup: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    start_date: Mapped[date] = mapped_column(Date, default=lambda: utcnow().date(), nullable=False)
    target_end_date: Mapped[date | None] = mapped_column(Date)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    category: Mapped["ProjectCategory"] = relationship("ProjectCategory", lazy="selectin")
    owner: Mapped["User"] = relationship("User", foreign_keys=[owner_id], lazy="selectin")
    idea: Mapped["Idea | None"] = relationship("Idea", foreign_keys=[idea_id], lazy="selectin")
    department: Mapped["Department"] = relationship("Department", lazy="selectin")
    faculty: Mapped["Faculty"] = relationship("Faculty", lazy="selectin")
    members: Mapped[list["ProjectMember"]] = relationship(
        "ProjectMember", back_populates="project", cascade="all, delete-orphan", lazy="selectin", order_by="ProjectMember.joined_at"
    )
    ownership: Mapped["ProjectOwnership | None"] = relationship(
        "ProjectOwnership", back_populates="project", uselist=False, cascade="all, delete-orphan", lazy="selectin"
    )
    stages: Mapped[list["ProjectStage"]] = relationship(
        "ProjectStage", back_populates="project", cascade="all, delete-orphan", order_by="ProjectStage.stage_number"
    )


class ProjectMember(Base, UUIDMixin):
    __tablename__ = "project_members"
    __table_args__ = (UniqueConstraint("project_id", "user_id", name="uq_project_member"),)

    project_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(24), default="member", nullable=False)  # owner | leader | member
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    project: Mapped["Project"] = relationship("Project", back_populates="members")
    user: Mapped["User"] = relationship("User", lazy="selectin")


class ProjectOwnership(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "project_ownership"

    project_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), unique=True)
    owner_type: Mapped[str] = mapped_column(String(24), default="student", nullable=False)  # student | university | joint
    student_share: Mapped[float] = mapped_column(Float, default=100.0, nullable=False)
    university_share: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    ip_notes: Mapped[str | None] = mapped_column(Text)
    agreement_document_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("documents.id", ondelete="SET NULL"))
    recorded_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))

    project: Mapped["Project"] = relationship("Project", back_populates="ownership")


class TeamInvitation(Base, UUIDMixin):
    __tablename__ = "team_invitations"

    project_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    invited_email: Mapped[str] = mapped_column(String(255), index=True, nullable=False)
    invited_user_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    role: Mapped[str] = mapped_column(String(24), default="member", nullable=False)
    token_hash: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="pending", nullable=False)  # pending | accepted | declined | cancelled | expired
    invited_by: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    project: Mapped["Project"] = relationship("Project", lazy="selectin")
