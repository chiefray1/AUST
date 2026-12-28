"""Acceptance scenarios: notifications & calendar, role-scoped analytics/exports and admin operations."""

from __future__ import annotations

import io

from conftest import API, DEMO_USERS, ok
from helpers import complete_stage, create_project, project_detail, project_stages


def test_notifications_preferences_devices_and_calendar(api):
    project = create_project(api)
    pid = project["id"]
    other = create_project(api, who="student2", title="Campus Recycling Marketplace")

    # The idea submission flow generated in-app notifications for the supervisor and chancellor
    sup_inbox = ok(api.get(f"{API}/notifications", "supervisor"))
    assert sup_inbox["total"] >= 1 and sup_inbox["items"]
    assert sup_inbox["unread_count"] == sum(1 for n in sup_inbox["items"] if not n["is_read"])
    first = sup_inbox["items"][0]
    assert {"id", "type", "title", "body", "is_read", "created_at"} <= set(first)

    # Filtering and pagination
    assert ok(api.get(f"{API}/notifications?unread_only=true", "supervisor"))["total"] == sup_inbox["unread_count"]
    assert ok(api.get(f"{API}/notifications?page=1&page_size=1", "supervisor"))["page_size"] == 1
    classroom = ok(api.get(f"{API}/notifications?type=idea_submitted", "supervisor"))
    assert all(n["type"] == "idea_submitted" for n in classroom["items"])
    assert ok(api.get(f"{API}/notifications?type=does_not_exist", "supervisor"))["total"] == 0

    # A user can only mark their own notifications read
    assert api.post(f"{API}/notifications/{first['id']}/read", "student").status_code == 404
    marked = ok(api.post(f"{API}/notifications/{first['id']}/read", "supervisor"))
    assert marked["is_read"] is True and marked["read_at"]
    assert ok(api.get(f"{API}/notifications?unread_only=true", "supervisor"))["total"] == sup_inbox["unread_count"] - 1
    cleared = ok(api.post(f"{API}/notifications/read-all", "supervisor"))
    assert cleared["updated"] >= 1
    assert ok(api.get(f"{API}/notifications?unread_only=true", "supervisor"))["total"] == 0

    # Preferences are per-user; delivery channels reflect unconfigured integrations honestly
    prefs = ok(api.get(f"{API}/notifications/preferences", "student"))
    assert prefs["in_app_enabled"] is True and prefs["delivery_channels"] == {"in_app": True, "email": False, "push": False}
    assert "NOT configured" in prefs["notes"]["email"].upper() or "only delivered" in prefs["notes"]["email"]
    updated = ok(
        api.put(
            f"{API}/notifications/preferences", "student",
            json={"email_enabled": False, "push_enabled": False, "muted_types": ["idea_submitted", "idea_submitted", "library.updated"]},
        )
    )
    assert updated["email_enabled"] is False and updated["muted_types"] == ["idea_submitted", "library.updated"]
    assert ok(api.get(f"{API}/notifications/preferences", "supervisor"))["email_enabled"] is True  # unaffected

    # Push device registration
    bad = api.post(f"{API}/devices", "student", json={"token": "push-token-xyz", "platform": "windows", "device_name": "PC"})
    assert bad.status_code == 422 and bad.json()["detail"]["code"] in {"validation_error", "invalid_platform"}
    device = ok(api.post(f"{API}/devices", "student", json={"token": "push-token-abc", "platform": "android", "device_name": "Pixel 8"}), 201)
    assert device["token"] == "push-token-abc" and device["is_active"] is True and device["push_configured"] is False
    devices = ok(api.get(f"{API}/devices", "student"))
    assert [d["token"] for d in devices["devices"]] == ["push-token-abc"]
    # Re-registering the same token for another user transfers it; original owner can no longer remove it
    moved = ok(api.post(f"{API}/devices", "student2", json={"token": "push-token-abc", "platform": "ios", "device_name": "iPhone"}), 201)
    assert moved["platform"] == "ios" and moved["id"] == device["id"]
    assert api.delete(f"{API}/devices/push-token-abc", "student").status_code == 404
    assert ok(api.get(f"{API}/devices", "student"))["devices"] == []
    assert len(ok(api.get(f"{API}/devices", "student2"))["devices"]) == 1
    assert ok(api.delete(f"{API}/devices/push-token-abc", "student2"))["message"].startswith("Device")
    assert ok(api.get(f"{API}/devices", "student2"))["devices"][0]["is_active"] is False

    # Calendar aggregates assignments, milestones, stages, tasks, mentorship sessions and funding deadlines
    due = "2027-03-15T10:00:00Z"
    assignment = ok(api.post(f"{API}/projects/{pid}/assignments", "chancellor", json={"title": "Customer interview synthesis", "stage_number": 1, "due_date": due}), 201)
    milestone = ok(api.post(f"{API}/projects/{pid}/milestones", "chancellor", json={"title": "Pilot readiness review", "stage_number": 1, "due_date": due}), 201)
    student_id = api.tokens["student"]["user"]["id"]
    mentor_id = api.tokens["mentor"]["user"]["id"]
    task = ok(api.post(f"{API}/projects/{pid}/tasks", "student", json={"title": "Recruit pilot cooperative", "due_date": "2027-03-10T09:00:00Z", "assigned_to": student_id}), 201)
    session = ok(
        api.post(
            f"{API}/mentorship-sessions", "student",
            json={"project_id": pid, "mentor_id": mentor_id, "title": "Pilot design review", "scheduled_at": "2027-03-12T14:00:00Z", "duration_minutes": 45},
        ),
        201,
    )
    opp = ok(api.post(f"{API}/funding-opportunities", "chancellor", json={"title": "Seed round", "provider": "AUST Fund", "deadline": "2027-03-20"}), 201)

    default_cal = ok(api.get(f"{API}/me/calendar", "student"))
    kinds = {i["kind"] for i in default_cal["items"]}
    assert {"stage_deadline", "assignment", "milestone", "task", "mentorship_session"} <= kinds
    assert "funding_deadline" not in kinds
    assert default_cal["count"] == len(default_cal["items"]) and default_cal["counts"]["task"] == 1
    # Dates are sorted ascending
    dates = [i["due_at"] for i in default_cal["items"]]
    assert dates == sorted(dates)
    assert any(i["id"] == assignment["id"] and i["kind"] == "assignment" for i in default_cal["items"])
    assert any(i["id"] == milestone["id"] and i["kind"] == "milestone" for i in default_cal["items"])
    assert any(i["id"] == task["id"] and i["link"].endswith("?tab=tasks") for i in default_cal["items"])
    assert any(i["id"] == session["id"] and i["meta"]["with"] for i in default_cal["items"])
    # Range filter + funding deadlines
    ranged = ok(api.get(f"{API}/me/calendar?start=2027-03-11T00:00:00Z&end=2027-03-31T23:59:59Z&include_funding=true", "student"))
    assert {i["kind"] for i in ranged["items"]} == {"assignment", "milestone", "mentorship_session", "funding_deadline"}
    assert ranged["counts"]["funding_deadline"] >= 1
    assert any(i["kind"] == "funding_deadline" and i["id"] == opp["id"] for i in ranged["items"])
    bad_range = api.get(f"{API}/me/calendar?start=2027-03-20T00:00:00Z&end=2027-03-01T00:00:00Z", "student")
    assert bad_range.status_code == 422 and bad_range.json()["detail"]["code"] == "invalid_range"
    assert api.get(f"{API}/me/calendar?start=not-a-date", "student").json()["detail"]["code"] == "invalid_datetime"

    # Another student does not see this project's calendar entries; the mentor sees their session
    other_cal = ok(api.get(f"{API}/me/calendar", "student2"))
    assert all(i["project_id"] != pid for i in other_cal["items"])
    mentor_cal = ok(api.get(f"{API}/me/calendar", "mentor"))
    assert any(i["kind"] == "mentorship_session" and i["id"] == session["id"] for i in mentor_cal["items"])

    # Completed tasks drop off the calendar
    patched = api.patch(f"{API}/tasks/{task['id']}", "student", json={"status": "completed"})
    assert patched.status_code == 200, patched.text
    assert all(i["id"] != task["id"] for i in ok(api.get(f"{API}/me/calendar", "student"))["items"])


def test_analytics_role_scoping_and_exports(api):
    from app.core.permissions import ROLE_PERMISSIONS

    # Confirm the role matrix assumptions this test exercises
    assert "analytics:export" not in ROLE_PERMISSIONS["departmental_supervisor"]
    assert "analytics:view_department" in ROLE_PERMISSIONS["departmental_supervisor"]
    assert "analytics:export" in ROLE_PERMISSIONS["faculty_admin"]
    assert "analytics:view_university" in ROLE_PERMISSIONS["idea_chancellor"]
    assert "analytics:view_university" in ROLE_PERMISSIONS["university_management"]

    project = create_project(api)
    complete_stage(api, project["id"], 1)

    # Student summary
    summary = ok(api.get(f"{API}/analytics/my-summary", "student"))
    assert summary["projects_count"] >= 1 and summary["user"]["email"] == DEMO_USERS["student"]
    mine = [p for p in summary["projects"] if p["project"]["id"] == project["id"]]
    assert mine and mine[0]["stages_approved"] == 1 and mine[0]["pending_required_assignments"] >= 0
    assert "ai_usage" in summary and "passport" in summary and summary["published_grades_count"] == 0
    assert api.get(f"{API}/analytics/my-summary", "supervisor").status_code == 403
    assert ok(api.get(f"{API}/analytics/my-summary", "student2"))["projects_count"] == 0

    # University-wide overview is restricted to analytics:view_university
    for who in ("student", "student2", "supervisor", "mentor", "panel", "faculty"):
        assert api.get(f"{API}/analytics/overview", who).status_code == 403, who
    overview = ok(api.get(f"{API}/analytics/overview", "chancellor"))
    assert overview["projects"]["total"] >= 2 and overview["users"]["total"] >= 9
    assert len(overview["users"]["by_role"]) == 8
    for key in ("stages", "ideas", "assessments", "grades", "incubation", "mentorship", "collaboration", "library", "passport", "appeals", "ai_usage", "trends"):
        assert key in overview, key
    assert overview["projects"]["by_stage"]["1"] >= 1
    assert set(ok(api.get(f"{API}/analytics/overview", "management"))["projects"].keys()) >= {"total", "by_stage"}
    assert api.get(f"{API}/analytics/overview", "admin").status_code == 200

    # Department-scoped analytics require analytics:view_department (or university)
    for who in ("student", "mentor", "panel"):
        assert api.get(f"{API}/analytics/departments", who).status_code == 403
    sup_depts = ok(api.get(f"{API}/analytics/departments", "supervisor"))
    assert sup_depts["scope"] in ("restricted", "all") and sup_depts["count"] >= 1
    sup_dept_id = sup_depts["items"][0]["department"]["id"] if "department" in sup_depts["items"][0] else sup_depts["items"][0].get("id")
    assert sup_dept_id
    fac_depts = ok(api.get(f"{API}/analytics/departments", "faculty"))
    assert fac_depts["count"] >= 1
    all_depts = ok(api.get(f"{API}/analytics/departments", "chancellor"))
    assert all_depts["scope"] == "all" and all_depts["count"] >= sup_depts["count"]

    dept_id = all_depts["items"][0]["id"]
    detail = ok(api.get(f"{API}/analytics/departments/{dept_id}", "chancellor"))
    assert detail["id"] == dept_id and "projects_total" in detail and "programmes" in detail and "metrics" in detail
    assert api.get(f"{API}/analytics/departments/00000000-0000-0000-0000-000000000000", "chancellor").status_code == 404

    sessions = ok(api.get(f"{API}/analytics/sessions", "chancellor"))
    assert sessions["count"] >= 1
    assert any(s["is_current"] for s in sessions["items"]) and all("semester_count" in s and "avg_published_percentage" in s for s in sessions["items"])
    assert api.get(f"{API}/analytics/sessions", "student").status_code == 403
    supervisors = ok(api.get(f"{API}/analytics/supervisors", "chancellor"))
    assert supervisors["count"] >= 1 and any(s["supervisor"]["email"] == DEMO_USERS["supervisor"] for s in supervisors["items"])
    assert all("supervised_projects" in s and "pending_reviews" in s for s in supervisors["items"])
    assert api.get(f"{API}/analytics/supervisors", "student").status_code == 403

    # Exports are permission-checked, produce real files and are audited
    assert api.get(f"{API}/analytics/export?report=departments&format=csv", "student").status_code == 403
    assert api.get(f"{API}/analytics/export?report=departments&format=csv", "supervisor").status_code == 403
    assert api.get(f"{API}/analytics/export?report=overview&format=csv", "faculty").status_code == 403
    for fmt, prefix, ctype in (
        ("csv", None, "text/csv"),
        ("xlsx", b"PK\x03\x04", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
        ("pdf", b"%PDF-", "application/pdf"),
    ):
        resp = api.get(f"{API}/analytics/export?report=overview&format={fmt}", "chancellor")
        assert resp.status_code == 200, resp.text[:400]
        assert resp.headers["content-type"].startswith(ctype)
        assert "attachment" in resp.headers.get("content-disposition", "")
        assert f".{fmt}" in resp.headers.get("content-disposition", "")
        if prefix:
            assert resp.content.startswith(prefix)
        else:
            text = resp.content.decode("utf-8-sig")
            assert "Users" in text and "Total users" in text and "Projects" in text
    # Faculty can export department-scoped reports (and grades); management can export university overview
    fac_csv = api.get(f"{API}/analytics/export?report=departments&format=csv", "faculty")
    assert fac_csv.status_code == 200 and "text/csv" in fac_csv.headers["content-type"]
    grades_xlsx = api.get(f"{API}/analytics/export?report=grades&format=xlsx", "management")
    assert grades_xlsx.status_code == 200 and grades_xlsx.content.startswith(b"PK\x03\x04")
    # Read the XLSX workbook to prove it is valid, not an empty placeholder
    from openpyxl import load_workbook

    wb = load_workbook(io.BytesIO(grades_xlsx.content))
    assert wb.sheetnames and wb[wb.sheetnames[0]].max_row >= 1
    # Invalid parameters rejected by validation, unknown report rejected
    assert api.get(f"{API}/analytics/export?report=nope&format=csv", "chancellor").status_code == 422
    assert api.get(f"{API}/analytics/export?report=overview&format=docx", "chancellor").status_code == 422

    exports = ok(api.get(f"{API}/admin/audit-logs?action=analytics.exported", "admin"))
    assert exports["total"] >= 5
    meta = exports["items"][0]["meta"]
    assert {"report", "format", "rows"} <= set(meta)


def test_admin_console_settings_health_jobs_templates_and_audit(api):
    # Super-admin-only endpoints reject every other role
    admin_only = [
        ("get", "/admin/settings"),
        ("get", "/admin/health"),
        ("get", "/admin/jobs"),
        ("get", "/admin/audit-logs"),
        ("get", "/admin/stage-templates"),
        ("get", "/admin/ai-agents"),
    ]
    for method, path in admin_only:
        for who in ("student", "supervisor", "faculty", "chancellor", "management"):
            resp = getattr(api, method)(f"{API}{path}", who)
            assert resp.status_code == 403, (method, path, who, resp.status_code)
    for who in ("student", "supervisor", "chancellor"):
        assert api.get(f"{API}/admin/ai-usage/summary", who).status_code == 403

    # Settings catalogue and validation
    settings = ok(api.get(f"{API}/admin/settings", "admin"))["settings"]
    keys = {s["key"] for s in settings}
    assert {"incubation.min_readiness_score", "projects.stage_duration_days", "auth.allow_student_self_registration", "ai.default_provider"} <= keys
    assert all("value" in s and "description" in s for s in settings)
    unknown = api.put(f"{API}/admin/settings", "admin", json={"settings": {"not.a.real.setting": 1}})
    assert unknown.status_code == 422 and unknown.json()["detail"]["code"] == "unknown_setting"
    bad_bool = api.put(f"{API}/admin/settings", "admin", json={"settings": {"auth.allow_student_self_registration": "yes"}})
    assert bad_bool.status_code == 422 and bad_bool.json()["detail"]["code"] == "invalid_setting_value"
    bad_int = api.put(f"{API}/admin/settings", "admin", json={"settings": {"projects.stage_duration_days": "thirty"}})
    assert bad_int.status_code == 422
    changed = ok(api.put(f"{API}/admin/settings", "admin", json={"settings": {"incubation.min_readiness_score": 65, "projects.stage_duration_days": 45}}))
    assert set(changed["updated"]) == {"incubation.min_readiness_score", "projects.stage_duration_days"}
    current = {s["key"]: s["value"] for s in ok(api.get(f"{API}/admin/settings", "admin"))["settings"]}
    assert current["incubation.min_readiness_score"] == 65 and current["projects.stage_duration_days"] == 45
    # Public config exposes only safe fields
    public = ok(api.get(f"{API}/public/config"))
    assert public["min_incubation_score"] == 65 and public["stage_count"] == 10
    assert "secret" not in str(public).lower() and "database" not in str(public).lower() and "settings" not in public

    # Stage templates: 10 seeded, patch persists, invalid stage rejected
    templates = ok(api.get(f"{API}/admin/stage-templates", "admin"))
    assert len(templates) == 10 and [t["stage_number"] for t in templates] == list(range(1, 11))
    patched = ok(
        api.patch(
            f"{API}/admin/stage-templates/1", "admin",
            json={"description": "Clarify the problem, customer segment and evidence of demand.", "learning_objectives": ["Problem discovery", "Customer interviews"]},
        )
    )
    assert patched["stage_number"] == 1 and set(patched["updated"]) == {"description", "learning_objectives"}
    assert api.patch(f"{API}/admin/stage-templates/1", "chancellor", json={"description": "x"}).status_code == 403
    assert api.patch(f"{API}/admin/stage-templates/99", "admin", json={"description": "Valid description for missing stage."}).status_code == 404
    saved = next(t for t in ok(api.get(f"{API}/admin/stage-templates", "admin")) if t["stage_number"] == 1)
    assert saved["description"].startswith("Clarify the problem") and saved["learning_objectives"] == ["Problem discovery", "Customer interviews"]

    # AI agents: seeded 10, custom agent CRUD (create + patch; duplicate key rejected)
    agents = ok(api.get(f"{API}/admin/ai-agents", "admin"))
    assert len(agents) >= 10
    assert any(a["key"] == "idea_analyst" for a in agents)
    created = ok(
        api.post(
            f"{API}/admin/ai-agents", "admin",
            json={"key": "grant_writer", "name": "Grant Writing Coach", "description": "Helps draft grant narratives.", "system_prompt": "You help students write honest grant applications.", "temperature": 0.3, "allowed_stages": [8, 9], "keywords": ["grant", "funding"]},
        ),
        201,
    )
    assert created["key"] == "grant_writer" and created["allowed_stages"] == [8, 9]
    assert api.post(f"{API}/admin/ai-agents", "admin", json={"key": "grant_writer", "name": "Dup", "system_prompt": "A sufficiently long duplicate agent prompt."}).status_code == 409
    assert api.post(f"{API}/admin/ai-agents", "chancellor", json={"key": "nope", "name": "Nope", "system_prompt": "A sufficiently long agent prompt."}).status_code == 403
    patched_agent = ok(api.patch(f"{API}/admin/ai-agents/{created['id']}", "admin", json={"name": "Grant & Proposal Coach", "is_active": False, "temperature": 0.2}))
    assert patched_agent["name"] == "Grant & Proposal Coach" and patched_agent["is_active"] is False and patched_agent["temperature"] == 0.2
    assert all(a["key"] != "grant_writer" for a in ok(api.get(f"{API}/ai/agents", "student")))  # inactive hidden from users
    assert api.patch(f"{API}/admin/ai-agents/00000000-0000-0000-0000-000000000000", "admin", json={"name": "Ghost"}).status_code == 404

    # Jobs: EAGER_JOBS=true executes inline, history is visible to admin
    project = create_project(api)
    jobs = ok(api.get(f"{API}/admin/jobs", "admin"))
    assert jobs["total"] >= 1
    job_types = {j["job_type"] for j in jobs["items"]}
    assert "ai_idea_assessment" in job_types
    assert all(j["status"] in {"queued", "running", "succeeded", "failed", "completed"} for j in jobs["items"])
    assert ok(api.get(f"{API}/admin/jobs?status=failed", "admin"))["items"] == []

    # Admin health and AI usage summary
    health = ok(api.get(f"{API}/admin/health", "admin"))
    assert health["status"] == "ok" and health["database"]["dialect"] == "sqlite"
    assert health["database"]["projects"] >= 1 and health["storage"]["backend"] == "local"
    assert health["integrations"]["ai"]["name"] == "local"
    assert health["integrations"]["smtp_email"]["configured"] is False
    assert health["integrations"]["push_notifications"]["configured"] is False
    assert health["integrations"]["qdrant"]["configured"] is False
    assert "ai_usage_30d" in health and "rate_limit" in health
    usage = ok(api.get(f"{API}/admin/ai-usage/summary?days=7", "admin"))
    assert usage["period_days"] == 7 and usage["total_calls"] >= 1 and usage["total_tokens"] >= 1
    assert any(item["feature"] == "idea_assessment" for item in usage["by_feature"]) or usage["by_feature"]

    # Audit log filtering and metadata
    logs = ok(api.get(f"{API}/admin/audit-logs?action=admin.settings_updated", "admin"))
    assert logs["total"] >= 1
    entry = logs["items"][0]
    assert entry["action"] == "admin.settings_updated" and entry["actor_id"] == api.tokens["admin"]["user"]["id"]
    assert set(entry["meta"]["keys"]) == {"incubation.min_readiness_score", "projects.stage_duration_days"}
    assert "ip_address" in entry and entry["created_at"]
    by_actor = ok(api.get(f"{API}/admin/audit-logs?actor_id={api.tokens['admin']['user']['id']}&action=admin.", "admin"))
    assert all(i["actor_id"] == api.tokens["admin"]["user"]["id"] for i in by_actor["items"])
    by_entity = ok(api.get(f"{API}/admin/audit-logs?entity_type=project&entity_id={project['id']}", "admin"))
    assert by_entity["total"] >= 1 and all(i["entity_id"] == project["id"] for i in by_entity["items"])
    assert ok(api.get(f"{API}/admin/audit-logs?action=definitely.not.an.action", "admin"))["total"] == 0
    # Startup stage setting actually affects newly created projects
    fresh = create_project(api, who="student2", title="Fresh Project With Longer Stage")
    detail = project_detail(api, fresh["id"], "student2")
    stages = project_stages(api, fresh["id"], "student2")
    assert detail["current_stage"] == 1 and stages[0]["due_date"] is not None and len(stages) == 10
    from datetime import datetime, timezone

    due = datetime.fromisoformat(stages[0]["due_date"].replace("Z", "+00:00"))
    days = (due - datetime.now(timezone.utc)).days
    assert 43 <= days <= 45, days
