from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.core.utils import utcnow
from app.models.base import JSONType, TimestampMixin, UUIDMixin


class Faculty(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "faculties"

    name: Mapped[str] = mapped_column(String(200), nullable=False)
    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class Department(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "departments"

    faculty_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("faculties.id", ondelete="RESTRICT"), index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    faculty: Mapped["Faculty"] = relationship("Faculty", lazy="selectin")


class AcademicProgramme(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "academic_programmes"

    department_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("departments.id", ondelete="RESTRICT"), index=True)
    name: Mapped[str] = mapped_column(String(240), nullable=False)
    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    level: Mapped[str] = mapped_column(String(32), default="undergraduate", nullable=False)
    duration_years: Mapped[int] = mapped_column(Integer, default=4, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    department: Mapped["Department"] = relationship("Department", lazy="selectin")


class AcademicSession(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "academic_sessions"

    name: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    is_current: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="active", nullable=False)  # planning | active | closed


class Semester(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "semesters"
    __table_args__ = (UniqueConstraint("session_id", "sequence", name="uq_semester_session_sequence"),)

    session_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("academic_sessions.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    sequence: Mapped[int] = mapped_column(Integer, nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    is_current: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_locked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    locked_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))

    session: Mapped["AcademicSession"] = relationship("AcademicSession", lazy="selectin")


class StudentProfile(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "student_profiles"

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), unique=True)
    matric_number: Mapped[str] = mapped_column(String(40), unique=True, index=True, nullable=False)
    programme_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("academic_programmes.id", ondelete="RESTRICT"), index=True)
    department_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("departments.id", ondelete="RESTRICT"), index=True)
    faculty_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("faculties.id", ondelete="RESTRICT"), index=True)
    level: Mapped[str] = mapped_column(String(32), default="undergraduate", nullable=False)
    admission_year: Mapped[int | None] = mapped_column(Integer)
    current_session_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("academic_sessions.id", ondelete="SET NULL"))
    status: Mapped[str] = mapped_column(String(24), default="active", nullable=False)  # active | graduated | withdrawn

    user: Mapped["User"] = relationship("User", back_populates="student_profile")
    programme: Mapped["AcademicProgramme"] = relationship("AcademicProgramme", lazy="selectin")
    department: Mapped["Department"] = relationship("Department", lazy="selectin")
    faculty: Mapped["Faculty"] = relationship("Faculty", lazy="selectin")
    current_session: Mapped["AcademicSession | None"] = relationship("AcademicSession", lazy="selectin")


class StaffProfile(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "staff_profiles"

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), unique=True)
    staff_number: Mapped[str] = mapped_column(String(40), unique=True, index=True, nullable=False)
    department_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("departments.id", ondelete="SET NULL"), index=True)
    faculty_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("faculties.id", ondelete="SET NULL"), index=True)
    title: Mapped[str | None] = mapped_column(String(120))
    specializations: Mapped[list] = mapped_column(JSONType, default=list)

    user: Mapped["User"] = relationship("User", back_populates="staff_profile")
    department: Mapped["Department | None"] = relationship("Department", lazy="selectin")
    faculty: Mapped["Faculty | None"] = relationship("Faculty", lazy="selectin")


class SupervisorAssignment(Base, UUIDMixin):
    __tablename__ = "supervisor_assignments"
    __table_args__ = (UniqueConstraint("project_id", "supervisor_id", name="uq_supervisor_project_user"),)

    project_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    supervisor_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(32), default="academic", nullable=False)  # academic | technical | industry
    assigned_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)
    assigned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    supervisor: Mapped["User"] = relationship("User", foreign_keys=[supervisor_id], lazy="selectin")


class MentorAssignment(Base, UUIDMixin):
    __tablename__ = "mentor_assignments"
    __table_args__ = (UniqueConstraint("project_id", "mentor_id", name="uq_mentor_project_user"),)

    project_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    mentor_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    assigned_by: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    scope_notes: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    assigned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    mentor: Mapped["User"] = relationship("User", foreign_keys=[mentor_id], lazy="selectin")
