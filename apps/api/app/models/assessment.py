from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.constants import AssessmentStatus, GradeStatus
from app.core.database import Base
from app.core.utils import utcnow
from app.models.base import JSONType, TimestampMixin, UUIDMixin


class AssessmentRubric(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "assessment_rubrics"

    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    total_points: Mapped[float] = mapped_column(Float, default=100.0, nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    academic_session_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("academic_sessions.id", ondelete="SET NULL"))
    created_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))

    criteria: Mapped[list["RubricCriterion"]] = relationship(
        "RubricCriterion", back_populates="rubric", cascade="all, delete-orphan", lazy="selectin", order_by="RubricCriterion.order_index"
    )


class RubricCriterion(Base, UUIDMixin):
    __tablename__ = "rubric_criteria"
    __table_args__ = (UniqueConstraint("rubric_id", "key", name="uq_rubric_criterion_key"),)

    rubric_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("assessment_rubrics.id", ondelete="CASCADE"), index=True)
    key: Mapped[str] = mapped_column(String(60), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    weight: Mapped[float] = mapped_column(Float, nullable=False)  # percentage weight
    max_score: Mapped[float] = mapped_column(Float, default=100.0, nullable=False)
    stage_numbers: Mapped[list] = mapped_column(JSONType, default=list)
    order_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    rubric: Mapped["AssessmentRubric"] = relationship("AssessmentRubric", back_populates="criteria")


class Assessment(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "assessments"

    project_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    submission_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("submissions.id", ondelete="CASCADE"), index=True)
    rubric_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("assessment_rubrics.id", ondelete="RESTRICT"))
    stage_number: Mapped[int | None] = mapped_column(Integer, index=True)
    assessor_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), index=True)
    assessor_type: Mapped[str] = mapped_column(String(24), nullable=False)  # ai | supervisor | panel
    scores: Mapped[list] = mapped_column(JSONType, default=list)  # [{criterion_key, score, max_score, comment}]
    total_score: Mapped[float | None] = mapped_column(Float)  # out of 100 weighted
    percentage: Mapped[float | None] = mapped_column(Float)
    letter_grade: Mapped[str | None] = mapped_column(String(8))
    strengths: Mapped[str | None] = mapped_column(Text)
    weaknesses: Mapped[str | None] = mapped_column(Text)
    missing_requirements: Mapped[str | None] = mapped_column(Text)
    recommendations: Mapped[str | None] = mapped_column(Text)
    comments: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(24), default=AssessmentStatus.SUBMITTED, nullable=False, index=True)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    approved_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    project: Mapped["Project"] = relationship("Project", lazy="selectin")
    rubric: Mapped["AssessmentRubric"] = relationship("AssessmentRubric", lazy="selectin")
    assessor: Mapped["User | None"] = relationship("User", foreign_keys=[assessor_id], lazy="selectin")
    submission: Mapped["Submission | None"] = relationship("Submission", lazy="selectin")


class Grade(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "grades"

    project_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    student_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    academic_session_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("academic_sessions.id", ondelete="SET NULL"))
    semester_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("semesters.id", ondelete="SET NULL"), index=True)
    rubric_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("assessment_rubrics.id", ondelete="SET NULL"))
    total_score: Mapped[float | None] = mapped_column(Float)
    percentage: Mapped[float | None] = mapped_column(Float)
    letter_grade: Mapped[str | None] = mapped_column(String(8))
    grade_point: Mapped[float | None] = mapped_column(Float)
    completeness: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    status: Mapped[str] = mapped_column(String(24), default=GradeStatus.DRAFT, nullable=False, index=True)
    computed_from: Mapped[dict] = mapped_column(JSONType, default=dict)
    computed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    approved_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    published_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    project: Mapped["Project"] = relationship("Project", lazy="selectin")
    student: Mapped["User"] = relationship("User", foreign_keys=[student_id], lazy="selectin")
    semester: Mapped["Semester | None"] = relationship("Semester", lazy="selectin")


class GradeModeration(Base, UUIDMixin):
    __tablename__ = "grade_moderations"

    grade_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("grades.id", ondelete="CASCADE"), index=True)
    moderator_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"))
    previous_percentage: Mapped[float | None] = mapped_column(Float)
    new_percentage: Mapped[float | None] = mapped_column(Float)
    previous_letter: Mapped[str | None] = mapped_column(String(8))
    new_letter: Mapped[str | None] = mapped_column(String(8))
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    moderator: Mapped["User"] = relationship("User", lazy="selectin")


class GradeAppeal(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "grade_appeals"

    grade_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("grades.id", ondelete="CASCADE"), index=True)
    student_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    evidence: Mapped[list] = mapped_column(JSONType, default=list)
    status: Mapped[str] = mapped_column(String(24), default="submitted", nullable=False)
    resolution: Mapped[str | None] = mapped_column(Text)
    resolved_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class GradeScaleBand(Base, UUIDMixin):
    __tablename__ = "grade_scale_bands"

    name: Mapped[str] = mapped_column(String(80), default="AUST Standard", nullable=False)
    min_percentage: Mapped[float] = mapped_column(Float, nullable=False)
    max_percentage: Mapped[float] = mapped_column(Float, nullable=False)
    letter: Mapped[str] = mapped_column(String(8), nullable=False)
    grade_point: Mapped[float] = mapped_column(Float, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    order_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
