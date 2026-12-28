"""Acceptance scenarios: authentication, token lifecycle, RBAC and university administration."""

from __future__ import annotations

import io
import uuid

from conftest import API, ADMIN_EMAIL, ADMIN_PASSWORD, DEMO_PASSWORD, DEMO_USERS, ok


def test_public_health_and_config_without_auth(client):
    health = ok(client.get("/health"))
    assert health["status"] == "ok"
    ready = client.get("/health/ready")
    assert ready.status_code == 200
    assert ready.json()["checks"]["database"]["ok"] is True
    # Versioned health endpoints
    assert client.get(f"{API}/health").status_code == 200
    config = ok(client.get(f"{API}/public/config"))
    assert config["self_registration_enabled"] is True
    assert config["stage_count"] == 10
    assert "roles" in config and "student" in config["roles"]
    # never leaks secrets
    assert "secret" not in str(config).lower()


def test_protected_endpoint_requires_authentication(client):
    resp = client.get(f"{API}/auth/me")
    assert resp.status_code == 401
    assert resp.json()["detail"]["code"] == "not_authenticated"
    resp = client.get(f"{API}/auth/me", headers={"Authorization": "Bearer not-a-real-token"})
    assert resp.status_code == 401


def test_login_returns_profile_roles_and_permissions(api):
    data = api.tokens["student"]
    assert data["user"]["role"] == "student"
    assert "projects:view_own" in data["user"]["permissions"]
    me = ok(api.get(f"{API}/auth/me", "student"))
    assert me["email"] == DEMO_USERS["student"]
    assert me["student_profile"]["matric_number"] == "AUST/DEMO/0001"
    # Wrong password
    bad = api.post(f"{API}/auth/login", json={"email": DEMO_USERS["student"], "password": "WrongPass123"})
    assert bad.status_code == 401
    assert bad.json()["detail"]["code"] == "invalid_credentials"


def test_profile_update_trims_fields_and_audits(api):
    updated = ok(
        api.patch(
            f"{API}/auth/me",
            "student",
            json={"full_name": "  Updated Student  ", "phone": "  +234 800 000 0000  "},
        )
    )
    assert updated["full_name"] == "Updated Student"
    assert updated["phone"] == "+234 800 000 0000"
    # An empty/whitespace phone clears the optional field.
    cleared = ok(api.patch(f"{API}/auth/me", "student", json={"phone": "   "}))
    assert cleared["phone"] is None
    assert cleared["full_name"] == "Updated Student"
    # Empty payloads and whitespace-only names are rejected.
    assert api.patch(f"{API}/auth/me", "student", json={}).status_code == 422
    assert api.patch(f"{API}/auth/me", "student", json={"full_name": "  "}).status_code == 422
    logs = ok(api.get(f"{API}/admin/audit-logs?action=auth.profile_updated", "admin"))
    assert logs["total"] >= 2


def test_refresh_token_rotation_and_logout(api):
    login = api.post(f"{API}/auth/login", json={"email": DEMO_USERS["student"], "password": DEMO_PASSWORD}).json()
    first_refresh = login["refresh_token"]
    rotated = api.post(f"{API}/auth/refresh", json={"refresh_token": first_refresh})
    data = ok(rotated)
    assert data["refresh_token"] != first_refresh
    assert data["access_token"]
    # Re-using the old refresh token must fail (rotation / reuse detection)
    reused = api.post(f"{API}/auth/refresh", json={"refresh_token": first_refresh})
    assert reused.status_code == 401, reused.text
    # Logout revokes the family
    out = api.post(f"{API}/auth/logout", json={"refresh_token": data["refresh_token"]})
    assert out.status_code in (200, 204)
    after = api.post(f"{API}/auth/refresh", json={"refresh_token": data["refresh_token"]})
    assert after.status_code == 401


def test_password_change_and_login_with_new_password(api):
    client = api.client
    reg = client.post(
        f"{API}/auth/register",
        json={
            "email": "new.student@example.com",
            "password": "StartPass123",
            "full_name": "New Student",
            "matric_number": "AUST/NEW/1001",
            "programme_id": ok(api.get(f"{API}/university/programmes", "student"))[0]["id"],
            "level": "undergraduate",
            "admission_year": 2026,
        },
    )
    created = ok(reg, 201)
    assert created["user"]["role"] == "student"
    token = created["access_token"]
    me = ok(client.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {token}"}))
    assert me["student_profile"]["matric_number"] == "AUST/NEW/1001"
    # duplicate registration rejected
    dup = client.post(
        f"{API}/auth/register",
        json={
            "email": "new.student@example.com",
            "password": "StartPass123",
            "full_name": "New Student",
            "matric_number": "AUST/NEW/1002",
            "programme_id": ok(api.get(f"{API}/university/programmes", "student"))[0]["id"],
        },
    )
    assert dup.status_code == 409
    # weak password rejected
    weak = client.post(
        f"{API}/auth/register",
        json={
            "email": "weak.student@example.com",
            "password": "password",
            "full_name": "Weak Student",
            "matric_number": "AUST/NEW/1003",
            "programme_id": ok(api.get(f"{API}/university/programmes", "student"))[0]["id"],
        },
    )
    assert weak.status_code == 422
    # change password
    changed = client.post(
        f"{API}/auth/change-password",
        headers={"Authorization": f"Bearer {token}"},
        json={"current_password": "StartPass123", "new_password": "RotatedPass456"},
    )
    assert changed.status_code == 200, changed.text
    old = client.post(f"{API}/auth/login", json={"email": "new.student@example.com", "password": "StartPass123"})
    assert old.status_code == 401
    new = client.post(f"{API}/auth/login", json={"email": "new.student@example.com", "password": "RotatedPass456"})
    assert new.status_code == 200


def test_mfa_setup_enable_and_verify(api):
    from app.core.security import totp_now

    # Use student2 so the shared student session is untouched
    setup = ok(api.post(f"{API}/auth/mfa/setup", "student2"))
    secret = setup["secret"]
    assert setup["otpauth_uri"].startswith("otpauth://totp/")
    enabled = ok(api.post(f"{API}/auth/mfa/enable", "student2", json={"code": totp_now(secret)}))
    assert enabled["mfa_enabled"] is True
    login = api.post(f"{API}/auth/login", json={"email": DEMO_USERS["student2"], "password": DEMO_PASSWORD})
    data = ok(login)
    assert data["mfa_required"] is True and "access_token" not in data
    bad = api.post(f"{API}/auth/mfa/verify", json={"mfa_token": data["mfa_token"], "code": "000000"})
    assert bad.status_code in (401, 422), bad.text
    verified = ok(api.post(f"{API}/auth/mfa/verify", json={"mfa_token": data["mfa_token"], "code": totp_now(secret)}))
    assert verified["access_token"]
    assert verified["user"]["mfa_enabled"] is True
    # Setup endpoint must not expose the secret again once enabled
    again = api.post(f"{API}/auth/mfa/setup", "student2")
    assert again.status_code == 409, again.text


def test_student_cannot_access_admin_or_other_roles_endpoints(api):
    for method, path in [
        ("get", f"{API}/analytics/overview"),
        ("get", f"{API}/admin/settings"),
        ("get", f"{API}/admin/audit-logs"),
        ("get", f"{API}/users"),
        ("post", f"{API}/university/faculties"),
        ("get", f"{API}/grades"),
        ("get", f"{API}/ideas"),
        ("get", f"{API}/appeals"),
    ]:
        kwargs = {"json": {"name": "X", "code": "X"}} if method == "post" else {}
        resp = getattr(api, method)(path, "student", **kwargs)
        assert resp.status_code == 403, f"{method} {path}: {resp.status_code} {resp.text[:200]}"


def test_role_permission_catalogue_and_admin_audit(api):
    roles = ok(api.get(f"{API}/roles", "admin"))
    names = {r["name"] for r in roles}
    assert {"super_admin", "university_management", "idea_chancellor", "faculty_admin", "departmental_supervisor", "external_mentor", "assessment_panel", "student"} <= names
    perms = ok(api.get(f"{API}/permissions", "admin"))
    codes = {p["code"] for p in perms}
    assert {"users:manage", "projects:approve_milestone", "assessments:publish", "passport:issue", "analytics:export"} <= codes
    logs = ok(api.get(f"{API}/admin/audit-logs?action=auth.login", "admin"))
    assert logs["total"] >= 1
    assert any(item["action"] == "auth.login" for item in logs["items"])


def test_admin_creates_user_and_assigns_roles(api):
    dept = ok(api.get(f"{API}/university/departments", "admin"))[0]
    programmes = ok(api.get(f"{API}/university/programmes?department_id={dept['id']}&active_only=true", "admin"))
    payload = {
        "email": "lecturer.new@example.com",
        "full_name": "Dr. New Lecturer",
        "roles": ["departmental_supervisor"],
        "staff_number": "AUST-STF-9001",
        "department_id": dept["id"],
        "title": "Lecturer",
    }
    created = ok(api.post(f"{API}/users", "admin", json=payload), 201)
    assert created["role"] == "departmental_supervisor"
    assert created["staff_profile"]["staff_number"] == "AUST-STF-9001"
    assert created["staff_profile"]["department_id"] == dept["id"]
    # new user can log in with the returned temporary password
    assert created.get("temporary_password")
    login = api.post(f"{API}/auth/login", json={"email": "lecturer.new@example.com", "password": created["temporary_password"]})
    assert login.status_code == 200
    # assign an additional role
    updated = ok(api.post(f"{API}/users/{created['id']}/roles", "admin", json={"roles": ["departmental_supervisor", "assessment_panel"]}))
    assert set(updated["role_names"]) == {"departmental_supervisor", "assessment_panel"}
    # admin reset password
    reset = ok(api.post(f"{API}/users/{created['id']}/reset-password", "admin", json={}))
    assert reset.get("temporary_password")
    # non-admin cannot create users
    assert api.post(f"{API}/users", "faculty", json={"email": "x@example.com", "full_name": "X", "roles": ["student"]}).status_code == 403


def test_admin_csv_import_students(api):
    prog = ok(api.get(f"{API}/university/programmes", "admin"))[0]
    csv_content = (
        "kind,email,full_name,matric_or_staff_number,programme_or_department_code,level,title,roles,phone\n"
        "student,import.one@example.com,Import One,AUST/IMP/0001," + prog["code"] + ",undergraduate,,student,+2348000000001\n"
        "student,import.two@example.com,Import Two,AUST/IMP/0002," + prog["code"] + ",undergraduate,,student,\n"
        "student,import.one@example.com,Duplicate,AUST/IMP/0003," + prog["code"] + ",undergraduate,,student,\n"
    )
    resp = api.post(
        f"{API}/users/import",
        "admin",
        data={"kind": "student"},
        files={"file": ("students.csv", io.BytesIO(csv_content.encode()), "text/csv")},
    )
    data = ok(resp)
    assert data["created_count"] == 2, data
    assert data["error_count"] == 1
    assert "email already exists" in data["errors"][0]["error"]
    temp_password = data["created"][0]["temporary_password"]
    login = api.post(f"{API}/auth/login", json={"email": "import.one@example.com", "password": temp_password})
    assert login.status_code == 200, login.text
    template = api.get(f"{API}/users/import/template", "admin")
    assert template.status_code == 200
    assert "matric_or_staff_number" in template.text
    # Staff import with explicit roles
    csv_staff = (
        "kind,email,full_name,matric_or_staff_number,programme_or_department_code,level,title,roles,phone\n"
        "staff,staff.import@example.com,Dr. Imported Staff,AUST-STF-7701,CSC,,Senior Lecturer,departmental_supervisor,\n"
    )
    staff_resp = api.post(
        f"{API}/users/import",
        "admin",
        data={"kind": "staff"},
        files={"file": ("staff.csv", io.BytesIO(csv_staff.encode()), "text/csv")},
    )
    staff_data = ok(staff_resp)
    assert staff_data["created_count"] == 1, staff_data


def test_admin_settings_update_audited_and_public_config_reflects(api):
    settings = ok(api.get(f"{API}/admin/settings", "admin"))
    by_key = {s["key"]: s for s in settings["settings"]}
    assert by_key["auth.allow_student_self_registration"]["value"] is True
    updated = ok(
        api.put(
            f"{API}/admin/settings",
            "admin",
            json={"settings": {"auth.allow_student_self_registration": False}},
        )
    )
    assert "auth.allow_student_self_registration" in updated["updated"]
    settings_after = {s["key"]: s for s in ok(api.get(f"{API}/admin/settings", "admin"))["settings"]}
    assert settings_after["auth.allow_student_self_registration"]["value"] is False
    config = ok(api.get(f"{API}/public/config"))
    assert config["self_registration_enabled"] is False
    # unknown setting / wrong type rejected
    bad = api.put(f"{API}/admin/settings", "admin", json={"settings": {"nope": 1}})
    assert bad.status_code == 422
    bad2 = api.put(f"{API}/admin/settings", "admin", json={"settings": {"auth.allow_student_self_registration": "yes"}})
    assert bad2.status_code == 422
    # registration is now blocked
    resp = api.post(
        f"{API}/auth/register",
        json={
            "email": "blocked.student@example.com",
            "password": "StartPass123",
            "full_name": "Blocked Student",
            "matric_number": "AUST/IMP/9999",
            "programme_id": ok(api.get(f"{API}/university/programmes", "student"))[0]["id"],
        },
    )
    assert resp.status_code in (403, 404, 422), resp.text
    logs = ok(api.get(f"{API}/admin/audit-logs?action=admin.settings_updated", "admin"))
    assert logs["total"] >= 1


def test_university_structure_crud_and_tree(api):
    faculty = ok(api.post(f"{API}/university/faculties", "admin", json={"name": "Faculty of Engineering", "code": "FOE"}), 201)
    dept = ok(
        api.post(f"{API}/university/departments", "admin", json={"faculty_id": faculty["id"], "name": "Mechanical Engineering", "code": "MEE"}),
        201,
    )
    prog = ok(
        api.post(
            f"{API}/university/programmes",
            "admin",
            json={"department_id": dept["id"], "name": "BEng Mechanical Engineering", "code": "MEE-UG", "level": "undergraduate", "duration_years": 5},
        ),
        201,
    )
    tree = ok(api.get(f"{API}/university/tree", "student"))
    target = next(f for f in tree if f["id"] == faculty["id"])
    assert any(d["id"] == dept["id"] and any(p["id"] == prog["id"] for p in d["programmes"]) for d in target["departments"])
    # duplicate code rejected
    dup = api.post(f"{API}/university/faculties", "admin", json={"name": "Another", "code": "FOE"})
    assert dup.status_code == 409
    # faculty admin cannot manage org structure
    assert api.post(f"{API}/university/faculties", "faculty", json={"name": "Nope", "code": "NOPE"}).status_code == 403
    assert api.post(f"{API}/university/faculties", "student", json={"name": "Nope", "code": "NOPE2"}).status_code == 403


def test_sessions_and_semesters_activate_and_lock(api):
    sessions = ok(api.get(f"{API}/university/sessions", "admin"))
    assert len(sessions) >= 1
    current = next(s for s in sessions if s["is_current"])
    sems = ok(api.get(f"{API}/university/semesters?session_id={current['id']}", "admin"))
    assert len(sems) >= 1
    semester = sems[0]
    locked = ok(api.post(f"{API}/university/semesters/{semester['id']}/lock", "admin"))
    assert locked["is_locked"] is True
    unlocked = ok(api.post(f"{API}/university/semesters/{semester['id']}/unlock", "admin"))
    assert unlocked["is_locked"] is False
    assert api.post(f"{API}/university/semesters/{semester['id']}/lock", "student").status_code == 403


def test_rate_limit_middleware(api):
    # Rate limiting is disabled in the test environment by default; verify limiter primitive directly.
    from app.core.ratelimit import _MemoryLimiter

    limiter = _MemoryLimiter()
    allowed = [limiter.allow("k", 3, 60)[0] for _ in range(4)]
    assert allowed == [True, True, True, False]
