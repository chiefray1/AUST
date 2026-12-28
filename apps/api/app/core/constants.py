"""Domain vocabularies stored as validated strings (portable across PG/SQLite)."""

from __future__ import annotations


class RoleName:
    SUPER_ADMIN = "super_admin"
    UNIVERSITY_MANAGEMENT = "university_management"
    IDEA_CHANCELLOR = "idea_chancellor"
    FACULTY_ADMIN = "faculty_admin"
    DEPARTMENTAL_SUPERVISOR = "departmental_supervisor"
    EXTERNAL_MENTOR = "external_mentor"
    ASSESSMENT_PANEL = "assessment_panel"
    STUDENT = "student"

    PRIVILEGED = {SUPER_ADMIN, UNIVERSITY_MANAGEMENT, IDEA_CHANCELLOR, FACULTY_ADMIN}


ROLE_LABELS = {
    RoleName.SUPER_ADMIN: "Super Administrator",
    RoleName.UNIVERSITY_MANAGEMENT: "University Management",
    RoleName.IDEA_CHANCELLOR: "Idea Chancellor",
    RoleName.FACULTY_ADMIN: "Faculty Administrator",
    RoleName.DEPARTMENTAL_SUPERVISOR: "Departmental Supervisor",
    RoleName.EXTERNAL_MENTOR: "External Mentor",
    RoleName.ASSESSMENT_PANEL: "Assessment Panel",
    RoleName.STUDENT: "Student",
}


class AcademicLevel:
    UNDERGRADUATE = "undergraduate"
    POSTGRADUATE = "postgraduate"
    RESEARCH = "research"
    ALL = {UNDERGRADUATE, POSTGRADUATE, RESEARCH}


class ProjectStatus:
    ACTIVE = "active"
    ON_HOLD = "on_hold"
    COMPLETED = "completed"
    INCUBATED = "incubating"
    WITHDRAWN = "withdrawn"
    ARCHIVED = "archived"


class StageStatus:
    LOCKED = "locked"
    ACTIVE = "active"
    SUBMITTED = "submitted"
    REVISION_REQUESTED = "revision_requested"
    APPROVED = "approved"


class MilestoneStatus:
    PENDING = "pending"
    SUBMITTED = "submitted"
    APPROVED = "approved"
    REVISION_REQUESTED = "revision_requested"


class TaskStatus:
    TODO = "todo"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class SubmissionStatus:
    SUBMITTED = "submitted"
    UNDER_REVIEW = "under_review"
    APPROVED = "approved"
    REVISION_REQUESTED = "revision_requested"
    REJECTED = "rejected"


class IdeaStatus:
    DRAFT = "draft"
    SUBMITTED = "submitted"
    UNDER_REVIEW = "under_review"
    APPROVED = "approved"
    CHANGES_REQUESTED = "changes_requested"


class AssessmentStatus:
    AI_SUGGESTED = "ai_suggested"
    SUBMITTED = "submitted"
    APPROVED = "approved"
    REJECTED = "rejected"


class AssessorType:
    AI = "ai"
    SUPERVISOR = "supervisor"
    PANEL = "panel"


class GradeStatus:
    DRAFT = "draft"
    APPROVED = "approved"
    PUBLISHED = "published"
    LOCKED = "locked"


class AppealStatus:
    SUBMITTED = "submitted"
    UNDER_REVIEW = "under_review"
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    WITHDRAWN = "withdrawn"


class Visibility:
    PRIVATE = "private"
    TEAM = "team"
    SUPERVISORS = "supervisors"
    UNIVERSITY = "university"
    PUBLIC = "public"


class DocumentVisibility:
    PRIVATE = "private"
    TEAM = "team"
    SUPERVISORS = "supervisors"
    UNIVERSITY = "university"


class PassportVisibility:
    PRIVATE = "private"
    LINK = "link"
    PUBLIC = "public"


class IncubationStatus:
    NONE = "none"
    RECOMMENDED = "recommended"
    INCUBATING = "incubating"


class IncubationApplicationStatus:
    DRAFT = "draft"
    SUBMITTED = "submitted"
    UNDER_REVIEW = "under_review"
    RECOMMENDED = "recommended"
    APPROVED = "approved"
    REJECTED = "rejected"
    INCUBATING = "incubating"
    WITHDRAWN = "withdrawn"


class FeedbackType:
    COMMENT = "comment"
    CORRECTION = "correction"
    APPROVAL = "approval"
    REVISION_REQUEST = "revision_request"
    RECOMMENDATION = "recommendation"
    SYSTEM = "system"


class ConfidentialityLevel:
    STANDARD = "standard"
    CONFIDENTIAL = "confidential"
    HIGHLY_CONFIDENTIAL = "highly_confidential"


PROJECT_CATEGORIES = [
    ("Business & Entrepreneurship", "business", "Commercial ventures and business model innovations."),
    ("Technology & Software", "technology", "Software products, AI systems, platforms and digital tools."),
    ("Scientific Research", "scientific-research", "Research-driven scientific discoveries and studies."),
    ("Engineering Innovation", "engineering", "Hardware, civil, electrical, mechanical and systems engineering."),
    ("Agricultural Innovation", "agriculture", "Agri-tech, food systems and farming solutions."),
    ("Healthcare Innovation", "healthcare", "Medical devices, health services and public health."),
    ("Educational Innovation", "education", "Learning technologies and pedagogical innovations."),
    ("Social Impact", "social-impact", "Social enterprises and community development projects."),
    ("Intellectual Property", "intellectual-property", "Patentable concepts, designs and creative IP."),
    ("Other Approved Innovation", "other", "Other innovation concepts approved by the university."),
]
