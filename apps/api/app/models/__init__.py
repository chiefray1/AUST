from app.core.database import Base
from app.models.ai import (
    AIAgent,
    AIConversation,
    AIMessage,
    AIProvider,
    AIUsageRecord,
    Job,
    ProjectKnowledge,
)
from app.models.assessment import (
    Assessment,
    AssessmentRubric,
    Grade,
    GradeAppeal,
    GradeModeration,
    GradeScaleBand,
    RubricCriterion,
)
from app.models.auth import (
    AuditLog,
    PasswordResetToken,
    Permission,
    RefreshToken,
    Role,
    RolePermission,
    SystemSetting,
    User,
    UserRole,
)
from app.models.collaboration import (
    ContributionRecord,
    MentorshipSession,
    Message,
    MessageThread,
    MessageThreadParticipant,
    ProjectDiscussion,
)
from app.models.comms import EmailOutbox, Notification, NotificationPreference, PushToken
from app.models.development import (
    Assignment,
    Document,
    Feedback,
    Milestone,
    ProjectStage,
    ResearchSource,
    StageTemplate,
    Submission,
    SubmissionDocument,
    Task,
)
from app.models.incubation import (
    FundingApplication,
    FundingOpportunity,
    IncubationApplication,
    InvestorInterest,
    StartupProfile,
)
from app.models.library import LibraryChunk, LibraryResource
from app.models.passport import InnovationPassport, PassportEntry
from app.models.projects import (
    Idea,
    Project,
    ProjectCategory,
    ProjectMember,
    ProjectOwnership,
    TeamInvitation,
)
from app.models.university import (
    AcademicProgramme,
    AcademicSession,
    Department,
    Faculty,
    MentorAssignment,
    Semester,
    StaffProfile,
    StudentProfile,
    SupervisorAssignment,
)

__all__ = [
    "Base", "User", "Role", "Permission", "RolePermission", "UserRole", "RefreshToken",
    "PasswordResetToken", "AuditLog", "SystemSetting", "Faculty", "Department",
    "AcademicProgramme", "AcademicSession", "Semester", "StudentProfile", "StaffProfile",
    "SupervisorAssignment", "MentorAssignment", "ProjectCategory", "Idea", "Project",
    "ProjectMember", "ProjectOwnership", "TeamInvitation", "StageTemplate", "ProjectStage",
    "Assignment", "Milestone", "Task", "Submission", "SubmissionDocument", "Document",
    "Feedback", "ResearchSource", "AIProvider", "AIAgent", "AIConversation", "AIMessage",
    "ProjectKnowledge", "AIUsageRecord", "Job", "AssessmentRubric", "RubricCriterion",
    "Assessment", "Grade", "GradeModeration", "GradeAppeal", "GradeScaleBand",
    "ProjectDiscussion", "MessageThread", "MessageThreadParticipant", "Message",
    "MentorshipSession", "ContributionRecord", "LibraryResource", "LibraryChunk",
    "IncubationApplication", "FundingOpportunity", "FundingApplication", "StartupProfile",
    "InvestorInterest", "InnovationPassport", "PassportEntry", "Notification",
    "NotificationPreference", "PushToken", "EmailOutbox",
]
