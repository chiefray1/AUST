"""Admin command centre: shared oversight dashboard for super admins and the Idea Chancellor."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from uuid import UUID

from conftest import API, DEMO_USERS, ok
from helpers import SUBMISSION_TEXT, complete_stage, create_project, list_assignments

CRITERIA = [
    ("originality", 10),
    ("research", 15),
    ("business_model", 10),
    ("product_design", 20),
    ("prototype", 15),
    ("testing", 10),
    ("progress", 10),
    ("presentation", 10),
]


def _scores(value: float = 82.0):
    return [{"criterion_key": key, "score": value, "comment": f"Assessed {key} at {value}%."} for key, _ in CRITERIA]


def test_admin_overview_access_and_capability_scoping(api):
    # Only administrators and the Idea Chancellor may open the command centre
    for who in ("student", "student2", "supervisor", "mentor", "panel", "faculty", "management"):
        resp = api.get(f"{API}/admin/overview", who)
        assert resp.status_code == 403, (who, resp.status_code)
    assert api.get(f"{API}/admin/overview").status_code == 401

    # Role permissions include the dedicated dashboard permission for the Chancellor only
    from app.core.permissions import PERMISSIONS, ROLE_PERMISSIONS

    assert "admin:dashboard" in PERMISSIONS
    assert "admin:dashboard" in ROLE_PERMISSIONS["idea_chancellor"]
    for role in ("student", "departmental_supervisor", "external_mentor", "assessment_panel", "faculty_admin", "university_management"):
        assert "admin:dashboard" not in ROLE_PERMISSIONS[role]

    admin = ok(api.get(f"{API}/admin/overview", "admin"))
    chancellor = ok(api.get(f"{API}/admin/overview", "chancellor"))

    for view in (admin, chancellor):
        assert view["generated_at"]
        assert view["viewer"]["id"] and view["viewer"]["full_name"] and view["viewer"]["email"]
        assert isinstance(view["kpis"], dict) and isinstance(view["queues"], dict)
        assert set(view["queues"]) == {
            "ideas", "stages", "assessments", "grades", "appeals", "incubation", "funding", "startups", "at_risk_projects",
        }
        for key, queue in view["queues"].items():
            assert set(queue) == {"count", "items"}, key
            assert isinstance(queue["count"], int) and isinstance(queue["items"], list)
            assert len(queue["items"]) <= 6
        expected_kpis = {
            "users_total", "users_active", "students_total", "staff_total", "ideas_total", "ideas_pending",
            "projects_total", "projects_active", "projects_at_risk", "projects_incubating", "stages_pending",
            "assessments_pending", "grades_draft", "grades_approved", "grades_published", "appeals_open",
            "incubation_open", "incubation_awaiting_decision", "funding_open", "startups_total", "startups_verified",
            "startups_pending_verification", "library_published", "library_drafts",
        }
        assert expected_kpis <= set(view["kpis"])
        assert all(isinstance(view["kpis"][key], int) and view["kpis"][key] >= 0 for key in expected_kpis)
        assert view["kpis"]["users_active"] <= view["kpis"]["users_total"]
        assert view["kpis"]["students_total"] >= 2 and view["kpis"]["users_total"] >= 9
        assert "session" in view["current_term"] and "semester" in view["current_term"]
        assert "semester_locked" in view["current_term"]

    # Super administrator: platform capabilities + audit activity
    assert admin["viewer"]["is_super_admin"] is True
    assert admin["viewer"]["role"] == "super_admin"
    for cap in ("settings", "users", "roles", "org", "audit", "ai_configure", "health", "overview", "export"):
        assert admin["capabilities"][cap] is True, cap
    assert isinstance(admin["recent_activity"], list)

    # Idea Chancellor: operational oversight capabilities, never platform admin or audit log
    assert chancellor["viewer"]["is_super_admin"] is False
    assert chancellor["viewer"]["role"] == "idea_chancellor"
    assert chancellor["viewer"]["role_label"] == "Idea Chancellor"
    for cap in ("settings", "users", "roles", "org", "audit", "ai_configure", "health"):
        assert chancellor["capabilities"][cap] is False, cap
    for cap in (
        "overview", "rubrics", "ideas_review", "projects", "assignments", "grades", "appeals",
        "incubation", "funding", "startups", "library", "library_manage", "passport", "analytics", "export",
    ):
        assert chancellor["capabilities"][cap] is True, cap
    assert chancellor["recent_activity"] == []

    # Admin-only endpoints remain forbidden for the Chancellor
    for path in ("/admin/settings", "/admin/health", "/admin/jobs", "/admin/audit-logs", "/admin/stage-templates", "/admin/ai-agents", "/admin/ai-usage/summary"):
        assert api.get(f"{API}{path}", "chancellor").status_code == 403, path


def test_admin_overview_queues_track_live_workflow(api, db_session):
    k0 = ok(api.get(f"{API}/admin/overview", "chancellor"))["kpis"]

    # --- Idea and submitted stage queues ------------------------------------------------
    project = create_project(api)
    pid = project["id"]
    complete_stage(api, pid, 1, approve_stage=False)

    view = ok(api.get(f"{API}/admin/overview", "chancellor"))
    assert view["kpis"]["ideas_pending"] == k0["ideas_pending"] + 1
    assert view["kpis"]["stages_pending"] == k0["stages_pending"] + 1
    ideas_q = view["queues"]["ideas"]
    assert ideas_q["count"] == view["kpis"]["ideas_pending"]
    idea_item = next(i for i in ideas_q["items"] if i["title"] == project["title"])
    assert idea_item["status"] == "submitted" and idea_item["submitted_by"]["email"] == DEMO_USERS["student"]
    stage_item = next(i for i in view["queues"]["stages"]["items"] if i["project_id"] == pid)
    assert stage_item["project_code"] == project["project_code"] and stage_item["stage_number"] == 1
    assert stage_item["owner"]["email"] == DEMO_USERS["student"]

    # Approving the stage clears it from the pending queue
    ok(api.post(f"{API}/projects/{pid}/stages/1/approve", "supervisor", json={"notes": "Stage 1 approved."}))
    cleared = ok(api.get(f"{API}/admin/overview", "chancellor"))
    assert cleared["kpis"]["stages_pending"] == k0["stages_pending"]
    assert all(i["project_id"] != pid for i in cleared["queues"]["stages"]["items"])

    # --- At-risk projects: overdue pending milestone ------------------------------------
    overdue_date = (datetime.now(timezone.utc) - timedelta(days=3)).isoformat()
    ok(
        api.post(
            f"{API}/projects/{pid}/milestones",
            "chancellor",
            json={"title": "Overdue pilot readiness review", "stage_number": 2, "due_date": overdue_date},
        ),
        201,
    )
    risk_view = ok(api.get(f"{API}/admin/overview", "chancellor"))
    assert risk_view["kpis"]["projects_at_risk"] == k0["projects_at_risk"] + 1
    risk_q = risk_view["queues"]["at_risk_projects"]
    assert risk_q["count"] == risk_view["kpis"]["projects_at_risk"]
    risk_item = next(i for i in risk_q["items"] if i["project_id"] == pid)
    assert risk_item["project_code"] == project["project_code"]
    assert risk_item["overdue_milestones"] >= 1 and risk_item["earliest_due_at"]

    # --- Assessment -> grade -> publication -> appeal lifecycle -------------------------
    project2 = create_project(api, who="student2", title="Campus Water Quality Sentinel")
    pid2 = project2["id"]
    subs = []
    for a in [a for a in list_assignments(api, pid2, "student2") if a["stage_number"] == 1 and a["is_active"] and a["is_required"]]:
        subs.append(
            ok(
                api.post(f"{API}/assignments/{a['id']}/submissions", "student2", json={"content": SUBMISSION_TEXT + f" ({a['title']})"}),
                201,
            )
        )
    assessment = ok(api.post(f"{API}/submissions/{subs[0]['id']}/assessments", "supervisor", json={"scores": _scores()}), 201)

    a_view = ok(api.get(f"{API}/admin/overview", "chancellor"))
    assert a_view["kpis"]["assessments_pending"] == k0["assessments_pending"] + 1
    assert any(
        i["id"] == assessment["id"] and i["project_id"] == pid2 and i["status"] == "submitted"
        for i in a_view["queues"]["assessments"]["items"]
    )
    ok(api.post(f"{API}/assessments/{assessment['id']}/approve", "chancellor"))
    a_done = ok(api.get(f"{API}/admin/overview", "chancellor"))
    assert a_done["kpis"]["assessments_pending"] == k0["assessments_pending"]
    assert all(i["id"] != assessment["id"] for i in a_done["queues"]["assessments"]["items"])

    grade = ok(api.post(f"{API}/projects/{pid2}/grades/compute", "chancellor"))["grades"][0]
    g_draft = ok(api.get(f"{API}/admin/overview", "chancellor"))
    assert g_draft["kpis"]["grades_draft"] == k0["grades_draft"] + 1
    g_item = next(i for i in g_draft["queues"]["grades"]["items"] if i["id"] == grade["id"])
    assert g_item["status"] == "draft" and g_item["student"]["email"] == DEMO_USERS["student2"]

    ok(api.post(f"{API}/grades/{grade['id']}/approve", "chancellor"))
    g_approved = ok(api.get(f"{API}/admin/overview", "chancellor"))
    assert g_approved["kpis"]["grades_draft"] == k0["grades_draft"]
    assert g_approved["kpis"]["grades_approved"] == k0["grades_approved"] + 1
    assert next(i for i in g_approved["queues"]["grades"]["items"] if i["id"] == grade["id"])["status"] == "approved"

    ok(api.post(f"{API}/grades/{grade['id']}/publish", "chancellor"))
    g_published = ok(api.get(f"{API}/admin/overview", "chancellor"))
    assert g_published["kpis"]["grades_published"] == k0["grades_published"] + 1
    assert all(i["id"] != grade["id"] for i in g_published["queues"]["grades"]["items"])

    appeal = ok(
        api.post(
            f"{API}/grades/{grade['id']}/appeals",
            "student2",
            json={"reason": "Requesting a re-check of the testing criterion evidence."},
        ),
        201,
    )
    appeal_open = ok(api.get(f"{API}/admin/overview", "chancellor"))
    assert appeal_open["kpis"]["appeals_open"] == k0["appeals_open"] + 1
    assert any(
        i["id"] == appeal["id"] and i["project_id"] == pid2 and i["student"]["email"] == DEMO_USERS["student2"]
        for i in appeal_open["queues"]["appeals"]["items"]
    )
    ok(api.post(f"{API}/appeals/{appeal['id']}/resolve", "chancellor", json={"decision": "rejected", "resolution": "Reviewed; published marks stand."}))
    appeal_done = ok(api.get(f"{API}/admin/overview", "chancellor"))
    assert appeal_done["kpis"]["appeals_open"] == k0["appeals_open"]
    assert all(i["id"] != appeal["id"] for i in appeal_done["queues"]["appeals"]["items"])

    # --- Funding, startup verification and incubation queues ---------------------------
    opp = ok(
        api.post(
            f"{API}/funding-opportunities",
            "chancellor",
            json={
                "title": "AUST Seed Fund 2027",
                "provider": "AUST Innovation Fund",
                "description": "Seed grants for student ventures.",
                "amount_min": 100000,
                "amount_max": 2000000,
                "deadline": (date.today() + timedelta(days=30)).isoformat(),
            },
        ),
        201,
    )
    fa = ok(
        api.post(
            f"{API}/funding-opportunities/{opp['id']}/apply",
            "student2",
            json={"project_id": pid2, "amount_requested": 500000, "summary": "Pilot deployment funding for three campus sites."},
        ),
        201,
    )
    ok(
        api.put(
            f"{API}/projects/{pid2}/startup",
            "chancellor",
            json={
                "startup_name": "AquaSentinel",
                "tagline": "Real-time campus water quality monitoring",
                "description": "IoT sensors and dashboards for campus water safety.",
                "sector": "cleantech",
                "stage": "validation",
                "registration_status": "registered",
                "traction": {},
                "funding_raised": 0,
                "team_size": 3,
                "is_public": False,
            },
        )
    )

    # Incubation submission requires a stage-8 project; insert a recommended application
    # directly for queue verification (the incubation workflow itself is covered elsewhere).
    from app.models.incubation import IncubationApplication

    inc = IncubationApplication(
        project_id=UUID(pid2),
        submitted_by=UUID(api.tokens["student2"]["user"]["id"]),
        status="recommended",
        motivation="Join the AUST incubation programme to pilot campus water monitoring units.",
        readiness_score=72.5,
        readiness_assessment={},
    )
    db_session.add(inc)
    db_session.commit()

    ops_view = ok(api.get(f"{API}/admin/overview", "chancellor"))
    assert ops_view["kpis"]["funding_open"] == k0["funding_open"] + 1
    funding_item = next(i for i in ops_view["queues"]["funding"]["items"] if i["id"] == fa["id"])
    assert funding_item["opportunity_title"] == "AUST Seed Fund 2027" and funding_item["project_id"] == pid2
    assert funding_item["amount_requested"] == 500000 and funding_item["status"] == "submitted"
    assert ops_view["kpis"]["incubation_open"] == k0["incubation_open"] + 1
    assert ops_view["kpis"]["incubation_awaiting_decision"] == k0["incubation_awaiting_decision"] + 1
    inc_item = next(i for i in ops_view["queues"]["incubation"]["items"] if i["project_id"] == pid2)
    assert inc_item["status"] == "recommended" and inc_item["readiness_score"] == 72.5
    assert ops_view["kpis"]["startups_pending_verification"] == k0["startups_pending_verification"] + 1
    startup_item = next(i for i in ops_view["queues"]["startups"]["items"] if i["project_id"] == pid2)
    assert startup_item["startup_name"] == "AquaSentinel" and startup_item["evidence_attached"] is False

    # --- Recent audit activity is exposed to super admins only -------------------------
    admin_view = ok(api.get(f"{API}/admin/overview", "admin"))
    assert admin_view["viewer"]["is_super_admin"] is True
    assert 1 <= len(admin_view["recent_activity"]) <= 8
    actions = {i["action"] for i in admin_view["recent_activity"]}
    assert actions & {"idea.submitted", "stage.submitted", "grade.published", "funding.application_submitted", "milestone.created"}
    assert all(i["id"] and i["created_at"] for i in admin_view["recent_activity"])
    assert ok(api.get(f"{API}/admin/overview", "chancellor"))["recent_activity"] == []


def test_non_super_admin_cannot_escalate_or_modify_super_admin(api, db_session):
    from app.models.auth import Permission, Role, RolePermission

    # Simulate delegated user/role management granted to a non-super-admin role
    faculty_role = db_session.query(Role).filter(Role.name == "faculty_admin").one()
    for code in ("users:manage", "roles:manage"):
        perm = db_session.query(Permission).filter(Permission.code == code).one()
        exists = (
            db_session.query(RolePermission)
            .filter(RolePermission.role_id == faculty_role.id, RolePermission.permission_id == perm.id)
            .first()
        )
        if exists is None:
            db_session.add(RolePermission(role_id=faculty_role.id, permission_id=perm.id))
    db_session.commit()

    admin_id = api.tokens["admin"]["user"]["id"]
    student2_id = api.tokens["student2"]["user"]["id"]

    assert api.patch(f"{API}/users/{admin_id}", "faculty", json={"full_name": "Hijacked Admin"}).status_code == 403
    assert api.post(f"{API}/users/{admin_id}/reset-password", "faculty", json={}).status_code == 403
    assert api.delete(f"{API}/users/{admin_id}", "faculty").status_code == 403
    assert api.post(f"{API}/users/{admin_id}/roles", "faculty", json={"roles": ["student"]}).status_code == 403
    assert api.post(f"{API}/users/{student2_id}/roles", "faculty", json={"roles": ["student", "super_admin"]}).status_code == 403
    assert api.post(f"{API}/users", "faculty", json={"email": "escalate@demo.aust.edu.ng", "full_name": "Escalate", "roles": ["super_admin"]}).status_code == 403

    # Delegated role management still works for non-privileged roles; super admin is unaffected
    changed = api.post(f"{API}/users/{student2_id}/roles", "faculty", json={"roles": ["student", "departmental_supervisor"]})
    assert changed.status_code == 200, changed.text
    assert api.patch(f"{API}/users/{student2_id}", "admin", json={"phone": "+2348000000099"}).status_code == 200
