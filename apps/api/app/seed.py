"""Idempotent database seeding for the AUST Innovation & Startup Development Ecosystem.

Usage (from apps/api):
    python -m app.seed --core                 # permissions, roles, settings, categories, grade scale, rubric, stage templates, AI agents & providers
    python -m app.seed --core --admin         # also create the first super administrator from FIRST_ADMIN_EMAIL / FIRST_ADMIN_PASSWORD
    python -m app.seed --demo                 # core + development-only demo data (refused when APP_ENV=production)

Every step is safe to re-run: existing rows are preserved and only missing rows are created.
"""

from __future__ import annotations

import argparse
import os
import sys
import uuid
from datetime import date

import app.models  # noqa: F401  (register all ORM models)
from app.core.ai_defaults import DEFAULT_AI_AGENTS
from app.core.config import get_settings
from app.core.constants import PROJECT_CATEGORIES, ROLE_LABELS, RoleName
from app.core.database import Base, get_engine, get_session_factory
from app.core.defaults import DEFAULT_SETTINGS
from app.core.permissions import PERMISSIONS, ROLE_PERMISSIONS
from app.core.security import encrypt_secret, hash_password, validate_password_strength
from app.core.stage_templates import DEFAULT_GRADE_SCALE, DEFAULT_RUBRIC, STAGE_TEMPLATES
from app.models.ai import AIAgent, AIProvider
from app.models.assessment import AssessmentRubric, GradeScaleBand, RubricCriterion
from app.models.auth import Permission, Role, RolePermission, SystemSetting, User, UserRole
from app.models.development import StageTemplate
from app.models.projects import Idea, Project, ProjectCategory
from app.models.university import (
    AcademicProgramme,
    AcademicSession,
    Department,
    Faculty,
    Semester,
    StaffProfile,
    StudentProfile,
)
from app.services import notifications as notify_svc
from app.services.passport_service import ensure_passport
from app.services.project_service import create_project_from_idea

WILDCARD_PERMISSION = ("*", "Full platform access (super administrator).")
DEMO_EMAIL_DOMAIN = "demo.aust.edu.ng"


def _out(message: str) -> None:
    print(message, flush=True)


# =========================================================================== core
def seed_core(db) -> dict:
    created: dict[str, int] = {}

    # ---------------------------------------------------------------- permissions
    catalogue: dict[str, str] = dict(PERMISSIONS)
    catalogue[WILDCARD_PERMISSION[0]] = WILDCARD_PERMISSION[1]
    existing_perms = {p.code: p for p in db.query(Permission).all()}
    n = 0
    for code, description in catalogue.items():
        perm = existing_perms.get(code)
        if perm is None:
            perm = Permission(code=code, description=description)
            db.add(perm)
            existing_perms[code] = perm
            n += 1
        else:
            perm.description = description
    db.flush()
    created["permissions"] = n

    # ---------------------------------------------------------------- roles
    existing_roles = {r.name: r for r in db.query(Role).all()}
    n = 0
    for role_name in ROLE_PERMISSIONS:
        if role_name not in existing_roles:
            role = Role(
                name=role_name,
                label=ROLE_LABELS.get(role_name, role_name.replace("_", " ").title()),
                description=f"{ROLE_LABELS.get(role_name, role_name.replace('_', ' ').title())} role in the AUST innovation ecosystem.",
                is_system=True,
            )
            db.add(role)
            existing_roles[role_name] = role
            n += 1
    db.flush()
    created["roles"] = n

    # ---------------------------------------------------------------- role permissions
    existing_links = {(rp.role_id, rp.permission_id) for rp in db.query(RolePermission).all()}
    n = 0
    for role_name, perm_codes in ROLE_PERMISSIONS.items():
        role = existing_roles[role_name]
        for code in perm_codes:
            perm = existing_perms.get(code)
            if perm is None:
                continue
            key = (role.id, perm.id)
            if key not in existing_links:
                db.add(RolePermission(role_id=role.id, permission_id=perm.id))
                existing_links.add(key)
                n += 1
    db.flush()
    created["role_permissions"] = n

    # ---------------------------------------------------------------- system settings
    existing_setting_keys = {row[0] for row in db.query(SystemSetting.key).all()}
    n = 0
    for key, (default, description) in DEFAULT_SETTINGS.items():
        if key not in existing_setting_keys:
            db.add(SystemSetting(key=key, value=default, description=description))
            n += 1
    db.flush()
    created["settings"] = n

    # ---------------------------------------------------------------- project categories
    existing_slugs = {row[0] for row in db.query(ProjectCategory.slug).all()}
    n = 0
    for name, slug, description in PROJECT_CATEGORIES:
        if slug not in existing_slugs:
            db.add(ProjectCategory(name=name, slug=slug, description=description, is_active=True))
            n += 1
    db.flush()
    created["project_categories"] = n

    # ---------------------------------------------------------------- grade scale
    n = 0
    if db.query(GradeScaleBand).count() == 0:
        for band in DEFAULT_GRADE_SCALE:
            db.add(
                GradeScaleBand(
                    name="AUST Standard", letter=band["letter"], min_percentage=band["min_percentage"],
                    max_percentage=band["max_percentage"], grade_point=band["grade_point"],
                    order_index=band["order_index"], is_active=True,
                )
            )
            n += 1
    db.flush()
    created["grade_bands"] = n

    # ---------------------------------------------------------------- default rubric
    n = 0
    rubric = db.query(AssessmentRubric).filter(AssessmentRubric.name == DEFAULT_RUBRIC["name"]).first()
    if rubric is None:
        rubric = AssessmentRubric(
            name=DEFAULT_RUBRIC["name"], description=DEFAULT_RUBRIC["description"],
            total_points=float(DEFAULT_RUBRIC.get("total_points", 100.0)), version=1, is_active=True,
        )
        db.add(rubric)
        db.flush()
        for index, criterion in enumerate(DEFAULT_RUBRIC["criteria"]):
            db.add(
                RubricCriterion(
                    rubric_id=rubric.id, key=criterion["key"], name=criterion["name"],
                    description=criterion.get("description"), weight=float(criterion.get("weight", 10.0)),
                    max_score=100.0, stage_numbers=criterion.get("stage_numbers") or [],
                    order_index=index + 1,
                )
            )
        n += 1
    if db.query(AssessmentRubric).filter(AssessmentRubric.is_active.is_(True), AssessmentRubric.id != rubric.id).first() is None:
        rubric.is_active = True
    db.flush()
    created["rubrics"] = n

    # ---------------------------------------------------------------- stage templates (10-stage journey)
    existing_stage_numbers = {row[0] for row in db.query(StageTemplate.stage_number).all()}
    n = 0
    for template in STAGE_TEMPLATES:
        if template["stage_number"] in existing_stage_numbers:
            continue
        db.add(
            StageTemplate(
                stage_number=template["stage_number"], name=template["name"], description=template.get("description"),
                learning_objectives=template.get("learning_objectives") or [],
                completion_criteria=template.get("completion_criteria") or [],
                default_assignments=template.get("default_assignments") or [],
                default_milestones=template.get("default_milestones") or [],
                is_active=True,
            )
        )
        n += 1
    db.flush()
    created["stage_templates"] = n

    # ---------------------------------------------------------------- AI agents
    existing_agent_keys = {row[0] for row in db.query(AIAgent.key).all()}
    n = 0
    for agent in DEFAULT_AI_AGENTS:
        if agent["key"] in existing_agent_keys:
            continue
        db.add(
            AIAgent(
                key=agent["key"], name=agent["name"], description=agent.get("description"),
                system_prompt=agent["system_prompt"], temperature=agent.get("temperature"),
                allowed_stages=agent.get("allowed_stages") or [], keywords=agent.get("keywords") or [],
                order_index=int(agent.get("order_index", 0)), is_active=True,
            )
        )
        n += 1
    db.flush()
    created["ai_agents"] = n

    # ---------------------------------------------------------------- AI providers
    settings = get_settings()
    n = 0
    local = db.query(AIProvider).filter(AIProvider.name == "local").first()
    if local is None:
        local = AIProvider(
            name="local", provider_type="local_deterministic", is_active=True, is_default=False,
            default_model="aust-deterministic-coach", max_output_tokens=1500, temperature=0.0,
            config={"note": "Built-in deterministic coaching engine. No external calls, no API key required."},
        )
        db.add(local)
        n += 1
    openrouter = db.query(AIProvider).filter(AIProvider.name == "openrouter").first()
    if openrouter is None:
        openrouter = AIProvider(
            name="openrouter", provider_type="openrouter", base_url=settings.openrouter_base_url,
            default_model=settings.openrouter_default_model,
            fallback_model=settings.openrouter_default_model,
            api_key_encrypted=encrypt_secret(settings.openrouter_api_key) if settings.openrouter_api_key else None,
            is_active=bool(settings.openrouter_api_key), is_default=False,
            max_output_tokens=1500, temperature=0.4,
            monthly_token_budget=settings.ai_monthly_token_budget,
            config={"note": "OpenAI-compatible LLM provider through OpenRouter. Requires OPENROUTER_API_KEY."},
        )
        db.add(openrouter)
        n += 1
    elif settings.openrouter_api_key and not openrouter.api_key_encrypted:
        openrouter.api_key_encrypted = encrypt_secret(settings.openrouter_api_key)
    db.flush()

    active_default = (
        db.query(AIProvider)
        .filter(AIProvider.is_active.is_(True), AIProvider.is_default.is_(True))
        .first()
    )
    if active_default is None:
        preferred = (settings.ai_default_provider or "local").strip().lower()
        target = local
        if preferred == "openrouter" and openrouter.is_active:
            target = openrouter
        db.query(AIProvider).update({"is_default": False}, synchronize_session=False)
        target.is_default = True
    db.flush()
    created["ai_providers"] = n

    db.commit()
    return created


# =========================================================================== admin
def seed_admin(db) -> bool:
    settings = get_settings()
    email = (settings.first_admin_email or "").strip().lower()
    password = settings.first_admin_password or ""
    if not email:
        _out("Skipping administrator: FIRST_ADMIN_EMAIL is not set.")
        return False
    if not password:
        _out(
            "Skipping administrator: set FIRST_ADMIN_PASSWORD (and optionally FIRST_ADMIN_EMAIL, "
            "FIRST_ADMIN_NAME) in the environment, then re-run `python -m app.seed --core --admin`."
        )
        return False
    validate_password_strength(password)
    role = db.query(Role).filter(Role.name == RoleName.SUPER_ADMIN).first()
    if role is None:
        raise RuntimeError("Core roles are not seeded. Run `python -m app.seed --core` first.")
    user = db.query(User).filter(User.email == email).first()
    changed = False
    if user is None:
        user = User(
            email=email, password_hash=hash_password(password),
            full_name=(settings.first_admin_name or "System Administrator").strip(),
            is_active=True, is_verified=True,
        )
        db.add(user)
        db.flush()
        changed = True
        _out(f"Created super administrator {email}.")
    else:
        _out(f"Administrator account {email} already exists; password left unchanged.")
    link = db.query(UserRole).filter(UserRole.user_id == user.id, UserRole.role_id == role.id).first()
    if link is None:
        db.add(UserRole(user_id=user.id, role_id=role.id))
        changed = True
        _out("Assigned the super_admin role.")
    if changed:
        from app.core.audit import record_audit

        record_audit(db, None, "seed.admin_ensured", "user", user.id, {"email": email})
    db.commit()
    return True


# =========================================================================== demo (development only)
def _demo_user(db, *, email: str, full_name: str, roles: list[str], password: str) -> User:
    role_map = {r.name: r for r in db.query(Role).all()}
    user = db.query(User).filter(User.email == email).first()
    if user is None:
        user = User(email=email, password_hash=hash_password(password), full_name=full_name, is_active=True, is_verified=True)
        db.add(user)
        db.flush()
    for role_name in roles:
        role = role_map.get(role_name)
        if role is None:
            continue
        if db.query(UserRole).filter(UserRole.user_id == user.id, UserRole.role_id == role.id).first() is None:
            db.add(UserRole(user_id=user.id, role_id=role.id))
    db.flush()
    return user


def seed_demo(db) -> None:
    settings = get_settings()
    if settings.app_env.strip().lower() not in {"development", "dev", "local", "test"}:
        raise SystemExit("--demo is only allowed when APP_ENV=development (refusing to seed demo data in production).")
    password = os.environ.get("DEMO_PASSWORD", "DemoPass!2026")
    validate_password_strength(password)

    # ---------------------------------------------------------------- academic structure
    faculty = db.query(Faculty).filter(Faculty.code == "FCAS").first()
    if faculty is None:
        faculty = Faculty(
            name="Faculty of Computing & Applied Sciences", code="FCAS",
            description="Demonstration faculty for the AUST innovation ecosystem.", is_active=True,
        )
        db.add(faculty)
        db.flush()
    departments: dict[str, Department] = {}
    for name, code in [("Computer Science", "CSC"), ("Software Engineering", "SEN")]:
        dept = db.query(Department).filter(Department.code == code).first()
        if dept is None:
            dept = Department(
                faculty_id=faculty.id, name=name, code=code,
                description=f"{name} department (demo data).", is_active=True,
            )
            db.add(dept)
            db.flush()
        departments[code] = dept
    programmes: dict[str, AcademicProgramme] = {}
    for name, code, dept_code, level, years in [
        ("BSc Computer Science", "CSC-UG", "CSC", "undergraduate", 4),
        ("MSc Software Engineering", "SEN-PG", "SEN", "postgraduate", 2),
    ]:
        prog = db.query(AcademicProgramme).filter(AcademicProgramme.code == code).first()
        if prog is None:
            prog = AcademicProgramme(
                department_id=departments[dept_code].id, name=name, code=code, level=level,
                duration_years=years, is_active=True,
            )
            db.add(prog)
            db.flush()
        programmes[code] = prog

    session = db.query(AcademicSession).filter(AcademicSession.name == "2026/2027").first()
    if session is None:
        session = AcademicSession(
            name="2026/2027", start_date=date(2026, 9, 1), end_date=date(2027, 7, 31),
            is_current=True, status="active",
        )
        db.query(AcademicSession).update({"is_current": False}, synchronize_session=False)
        db.add(session)
        db.flush()
    semesters = {}
    for name, seq, start, end, current in [
        ("First Semester 2026/2027", 1, date(2026, 9, 1), date(2027, 1, 31), True),
        ("Second Semester 2026/2027", 2, date(2027, 2, 1), date(2027, 7, 31), False),
    ]:
        sem = db.query(Semester).filter(Semester.session_id == session.id, Semester.sequence == seq).first()
        if sem is None:
            sem = Semester(
                session_id=session.id, name=name, sequence=seq, start_date=start, end_date=end,
                is_current=current, is_locked=False,
            )
            db.add(sem)
            db.flush()
        semesters[seq] = sem
    if not db.get(SystemSetting, "academic.current_session_id") or db.get(SystemSetting, "academic.current_session_id").value is None:
        from app.core.settings_service import set_setting

        set_setting(db, "academic.current_session_id", str(session.id))
        set_setting(db, "academic.current_semester_id", str(semesters[1].id))
    db.flush()

    # ---------------------------------------------------------------- users
    prefix = DEMO_EMAIL_DOMAIN
    management = _demo_user(db, email=f"management@{prefix}", full_name="Dr. Amina Bello", roles=[RoleName.UNIVERSITY_MANAGEMENT], password=password)
    chancellor = _demo_user(db, email=f"chancellor@{prefix}", full_name="Prof. Chinedu Okafor", roles=[RoleName.IDEA_CHANCELLOR], password=password)
    faculty_admin = _demo_user(db, email=f"faculty@{prefix}", full_name="Dr. Funmilayo Adeyemi", roles=[RoleName.FACULTY_ADMIN], password=password)
    supervisor = _demo_user(db, email=f"supervisor@{prefix}", full_name="Dr. Ibrahim Musa", roles=[RoleName.DEPARTMENTAL_SUPERVISOR], password=password)
    mentor = _demo_user(db, email=f"mentor@{prefix}", full_name="Mrs. Grace Nwosu", roles=[RoleName.EXTERNAL_MENTOR], password=password)
    panel = _demo_user(db, email=f"panel@{prefix}", full_name="Prof. Samuel Eze", roles=[RoleName.ASSESSMENT_PANEL], password=password)
    student = _demo_user(db, email=f"student@{prefix}", full_name="Chiamaka Obi", roles=[RoleName.STUDENT], password=password)
    student2 = _demo_user(db, email=f"student2@{prefix}", full_name="Tunde Adebayo", roles=[RoleName.STUDENT], password=password)

    staff_profiles = [
        (faculty_admin, "AUST-STF-DEMO-001", "CSC", "Faculty Administrator"),
        (supervisor, "AUST-STF-DEMO-002", "CSC", "Senior Lecturer"),
        (mentor, "AUST-STF-DEMO-003", "SEN", "Industry Mentor"),
        (panel, "AUST-STF-DEMO-004", "SEN", "Professor"),
        (chancellor, "AUST-STF-DEMO-005", "CSC", "Director, Innovation Centre"),
    ]
    for user, staff_number, dept_code, title in staff_profiles:
        if getattr(user, "staff_profile", None) is None:
            db.add(
                StaffProfile(
                    user_id=user.id, staff_number=staff_number, department_id=departments[dept_code].id,
                    faculty_id=faculty.id, title=title, specializations=["innovation", "entrepreneurship"],
                )
            )
    for user, matric, prog_code in [(student, "AUST/DEMO/0001", "CSC-UG"), (student2, "AUST/DEMO/0002", "SEN-PG")]:
        if getattr(user, "student_profile", None) is None:
            db.add(
                StudentProfile(
                    user_id=user.id, matric_number=matric, programme_id=programmes[prog_code].id,
                    department_id=departments[programmes[prog_code].department_id == departments["CSC"].id and "CSC" or "SEN"].id,
                    faculty_id=faculty.id, level=programmes[prog_code].level, admission_year=2026,
                    current_session_id=session.id, status="active",
                )
            )
    db.flush()
    for user in (student, student2):
        db.refresh(user)
        ensure_passport(db, user.id)
    db.flush()

    # ---------------------------------------------------------------- sample idea / project (via the real service)
    if db.query(Project).filter(Project.owner_id == student.id).first() is None:
        db.refresh(student)
        if getattr(student, "student_profile", None) is None:
            raise RuntimeError("Demo student profile was not created.")
        category = db.query(ProjectCategory).filter(ProjectCategory.slug == "technology").first()
        if category is not None:
            idea = Idea(
                title="Smart Campus Energy Monitoring Platform",
                category_id=category.id,
                problem_statement=(
                    "University campuses waste significant electricity because faults, unauthorized appliances and "
                    "after-hours usage go unnoticed until bills arrive. Facility teams lack real-time visibility per building."
                ),
                proposed_solution=(
                    "An IoT sensor and dashboard platform that monitors energy use per building and classroom, sends "
                    "alerts for anomalies and gives facility managers weekly savings recommendations."
                ),
                target_audience="University facility managers, campus administrators and student hostels.",
                expected_impact="Reduce campus energy waste by up to 25% and lower monthly utility costs.",
                existing_alternatives="Manual meter readings and generic building management systems that are expensive to retrofit.",
                differentiation="Low-cost retrofit sensors with AI anomaly detection tailored to African university campuses.",
                required_resources="IoT sensors, cloud hosting, facility team partnership, pilot buildings.",
                technical_requirements="LoRaWAN or Wi-Fi sensors, MQTT ingestion, time-series database, web dashboard.",
                expected_timeline="10 months across the 10 innovation stages.",
                is_team=True, visibility="private", confidentiality_level="standard", ip_declaration=True,
                status="draft", submitted_by=student.id,
                problem_statement_meta=None,
            ) if False else Idea(
                title="Smart Campus Energy Monitoring Platform",
                category_id=category.id,
                problem_statement=(
                    "University campuses waste significant electricity because faults, unauthorized appliances and "
                    "after-hours usage go unnoticed until bills arrive. Facility teams lack real-time visibility per building."
                ),
                proposed_solution=(
                    "An IoT sensor and dashboard platform that monitors energy use per building and classroom, sends "
                    "alerts for anomalies and gives facility managers weekly savings recommendations."
                ),
                target_audience="University facility managers, campus administrators and student hostels.",
                expected_impact="Reduce campus energy waste by up to 25% and lower monthly utility costs.",
                existing_alternatives="Manual meter readings and generic building management systems that are expensive to retrofit.",
                differentiation="Low-cost retrofit sensors with AI anomaly detection tailored to African university campuses.",
                required_resources="IoT sensors, cloud hosting, facility team partnership, pilot buildings.",
                technical_requirements="LoRaWAN or Wi-Fi sensors, MQTT ingestion, time-series database, web dashboard.",
                expected_timeline="10 months across the 10 innovation stages.",
                is_team=True, visibility="private", confidentiality_level="standard", ip_declaration=True,
                status="draft", submitted_by=student.id,
            )
            db.add(idea)
            db.flush()
            project = create_project_from_idea(db, idea, student)
            _out(f"Created demo idea and project {project.project_code} (owner: {student.email}).")

    # ---------------------------------------------------------------- sample funding opportunity
    from app.models.incubation import FundingOpportunity

    if db.query(FundingOpportunity).count() == 0:
        db.add(
            FundingOpportunity(
                title="AUST Student Innovation Seed Fund 2026",
                provider="AUST Innovation Centre",
                description="Seed grants for validated student innovation projects entering incubation.",
                eligibility="Teams with an incubation-ready project and approved Stage 8 readiness assessment.",
                amount_min=250000, amount_max=2000000, currency="NGN",
                deadline=date(2027, 3, 31), is_active=True, created_by=chancellor.id,
            )
        )

    db.commit()
    _out("Demo data ready (development only).")
    _out(f"Demo accounts (password: {password}):")
    for label, email in [
        ("University management", f"management@{prefix}"),
        ("Idea Chancellor", f"chancellor@{prefix}"),
        ("Faculty admin", f"faculty@{prefix}"),
        ("Departmental supervisor", f"supervisor@{prefix}"),
        ("External mentor", f"mentor@{prefix}"),
        ("Assessment panel", f"panel@{prefix}"),
        ("Student 1 (project owner)", f"student@{prefix}"),
        ("Student 2", f"student2@{prefix}"),
    ]:
        _out(f"  - {label}: {email}")


# =========================================================================== CLI
def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Seed the AUST Innovation & Startup Development Ecosystem database.")
    parser.add_argument("--core", action="store_true", help="Seed permissions, roles, settings, categories, rubric, stages and AI defaults.")
    parser.add_argument("--admin", action="store_true", help="Create the first super administrator from environment variables.")
    parser.add_argument("--demo", action="store_true", help="Seed development-only demo data (implies --core).")
    args = parser.parse_args(argv)
    if not (args.core or args.admin or args.demo):
        args.core = True

    settings = get_settings()
    engine = get_engine()
    if settings.database_url.startswith("sqlite"):
        Base.metadata.create_all(bind=engine)
    SessionLocal = get_session_factory()
    db = SessionLocal()
    try:
        if args.core or args.demo:
            created = seed_core(db)
            _out("Core seed complete: " + ", ".join(f"{k} +{v}" for k, v in created.items()))
        if args.admin:
            seed_admin(db)
        if args.demo:
            seed_demo(db)
    finally:
        db.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
