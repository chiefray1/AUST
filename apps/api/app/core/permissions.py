from __future__ import annotations

from app.core.constants import RoleName

# --------------------------------------------------------------------------- catalogue
PERMISSIONS: dict[str, str] = {
    "users:manage": "Create, update and deactivate user accounts; import students and staff.",
    "roles:manage": "Assign and revoke roles.",
    "org:manage": "Configure faculties, departments, programmes, academic sessions and semesters.",
    "settings:manage": "Configure platform-wide settings.",
    "audit:view": "View the institutional audit log.",
    "admin:dashboard": "Access the administration command centre and institution-wide oversight queues.",
    "admin:health": "View system health, jobs and AI usage summaries.",
    "ai:configure": "Configure AI providers, budgets and agents.",
    "analytics:view_university": "View university-wide innovation and assessment analytics.",
    "analytics:view_department": "View departmental or faculty analytics.",
    "analytics:view_own": "View personal performance analytics.",
    "analytics:export": "Export reports as CSV, Excel or PDF.",
    "projects:view_all": "View every project in the university.",
    "projects:view_faculty": "View projects in the administrator's faculty.",
    "projects:view_assigned": "View projects to which the user is assigned as supervisor or mentor.",
    "projects:view_own": "View projects the user participates in.",
    "projects:view_panel": "View projects in the final assessment stage for panel review.",
    "projects:manage_assignments": "Assign supervisors and mentors to projects.",
    "projects:review": "Review ideas, submissions and stage work, and provide feedback.",
    "projects:approve_milestone": "Approve submitted milestones and stages.",
    "projects:override_milestone": "Override pending milestones when approving a stage (audited).",
    "projects:customize_stage": "Customise project stages, assignments and milestones.",
    "projects:archive": "Archive or withdraw projects.",
    "projects:recommend_incubation": "Recommend a project for incubation review.",
    "documents:view_all": "Download any project document (except private documents of others).",
    "library:view": "Access the Research & Knowledge Centre.",
    "library:manage": "Publish, edit and index library resources.",
    "ai:view_conversations": "Inspect AI mentor conversations for authorized projects.",
    "assessments:grade_supervisor": "Grade submissions as a supervisor or the Idea Chancellor.",
    "assessments:grade_panel": "Grade final projects as an assessment panel member.",
    "assessments:approve": "Approve submitted assessments and computed grades.",
    "assessments:moderate": "Moderate approved grades with a recorded reason.",
    "assessments:publish": "Publish approved grades to students.",
    "assessments:view_all": "View assessments and grades across authorized scopes.",
    "assessments:manage_rubrics": "Create and activate assessment rubrics.",
    "assessments:manage_appeals": "Resolve grade appeals.",
    "grades:view_own": "View own academic grades.",
    "incubation:review": "Review incubation applications and recommend readiness.",
    "incubation:decide": "Approve or reject incubation and funding applications.",
    "incubation:manage": "Manage incubation pipeline, startups and investor interests.",
    "incubation:manage_funding": "Create and manage funding opportunities.",
    "startups:verify": "Verify startup registration evidence.",
    "passport:issue": "Issue verified Innovation Passport entries, certificates and awards.",
    "passport:verify": "Verify university-issued innovation credentials.",
    "passport:view_all": "View student Innovation Passports (non-public content).",
    "supervision:schedule": "Schedule and manage mentorship sessions.",
}

# --------------------------------------------------------------------------- role mapping
ROLE_PERMISSIONS: dict[str, list[str]] = {
    RoleName.STUDENT: [
        "projects:view_own",
        "analytics:view_own",
        "grades:view_own",
        "library:view",
    ],
    RoleName.DEPARTMENTAL_SUPERVISOR: [
        "projects:view_assigned",
        "projects:review",
        "projects:approve_milestone",
        "projects:customize_stage",
        "projects:recommend_incubation",
        "supervision:schedule",
        "assessments:grade_supervisor",
        "assessments:approve",
        "analytics:view_department",
        "library:view",
        "ai:view_conversations",
    ],
    RoleName.EXTERNAL_MENTOR: [
        "projects:view_assigned",
        "supervision:schedule",
        "library:view",
    ],
    RoleName.ASSESSMENT_PANEL: [
        "projects:view_panel",
        "projects:review",
        "assessments:grade_panel",
        "assessments:approve",
        "assessments:view_all",
        "library:view",
    ],
    RoleName.FACULTY_ADMIN: [
        "projects:view_faculty",
        "projects:review",
        "projects:recommend_incubation",
        "analytics:view_department",
        "analytics:export",
        "assessments:approve",
        "assessments:moderate",
        "assessments:publish",
        "assessments:view_all",
        "ai:view_conversations",
        "incubation:review",
        "library:view",
    ],
    RoleName.IDEA_CHANCELLOR: [
        "admin:dashboard",
        "projects:view_all",
        "projects:review",
        "projects:manage_assignments",
        "projects:approve_milestone",
        "projects:override_milestone",
        "projects:customize_stage",
        "projects:archive",
        "projects:recommend_incubation",
        "documents:view_all",
        "analytics:view_university",
        "analytics:view_department",
        "analytics:export",
        "assessments:grade_supervisor",
        "assessments:approve",
        "assessments:moderate",
        "assessments:publish",
        "assessments:view_all",
        "assessments:manage_rubrics",
        "assessments:manage_appeals",
        "ai:view_conversations",
        "incubation:review",
        "incubation:decide",
        "incubation:manage",
        "incubation:manage_funding",
        "startups:verify",
        "passport:issue",
        "passport:view_all",
        "passport:verify",
        "library:view",
        "library:manage",
        "supervision:schedule",
    ],
    RoleName.UNIVERSITY_MANAGEMENT: [
        "projects:view_all",
        "analytics:view_university",
        "analytics:view_department",
        "analytics:export",
        "assessments:view_all",
        "incubation:review",
        "incubation:decide",
        "incubation:manage",
        "incubation:manage_funding",
        "passport:view_all",
        "library:view",
    ],
    RoleName.SUPER_ADMIN: ["*"],
}


def expand_permissions(user) -> set[str]:
    perms: set[str] = set()
    for role in getattr(user, "roles", []) or []:
        for perm in getattr(role, "permissions", []) or []:
            if perm.code == "*":
                return {"*"}
            perms.add(perm.code)
    return perms


def role_names(user) -> list[str]:
    return [r.name for r in (getattr(user, "roles", []) or [])]


def primary_role(user) -> str | None:
    order = [
        RoleName.SUPER_ADMIN,
        RoleName.IDEA_CHANCELLOR,
        RoleName.UNIVERSITY_MANAGEMENT,
        RoleName.FACULTY_ADMIN,
        RoleName.DEPARTMENTAL_SUPERVISOR,
        RoleName.ASSESSMENT_PANEL,
        RoleName.EXTERNAL_MENTOR,
        RoleName.STUDENT,
    ]
    names = set(role_names(user))
    for name in order:
        if name in names:
            return name
    return next(iter(names), None)


def has_perm(user, *required: str) -> bool:
    perms = expand_permissions(user)
    if "*" in perms:
        return True
    return all(p in perms for p in required)
