"""The 15 mandatory acceptance scenarios, each exercised end-to-end through the real HTTP API.

Scenarios:
 01 Account security: JWT/refresh rotation, MFA, RBAC and protected endpoints
 02 Idea registration → project workspace, stages, supervisor, ownership, AI job
 03 AI mentor: 10 agents, project-aware chat, local deterministic mode, advisory-only output
 04 Supervision: assigned-scope visibility, mentor assignment, revision/resubmission cycle
 05 Development engine: stage gates, revision cycle, full ten-stage completion
 06 Academic assessment: AI suggestions advisory only, human approval, grade publication
 07 Moderation, appeals and semester locking (frozen grades, accepted appeals)
 08 Team collaboration: invitations, discussions, threads, mentorship sessions, contributions
 09 Research library: manager-only authoring, role/stage visibility, RAG search, downloads
 10 Incubation: stage-8 gate, readiness scoring, recommendation and final decision
 11 Funding opportunities/applications and honest startup registration verification
 12 Innovation Passport: verified credentials, public share visibility, verification and PDFs
 13 Notifications, preferences, push devices and unified calendar
 14 Analytics: student summary, department scope, university overview, CSV/XLSX/PDF exports
 15 Administration: settings, stage templates, AI agents, jobs, health and audit trail
"""

from __future__ import annotations

import io
from datetime import datetime, timezone

from conftest import API, DEMO_PASSWORD, DEMO_USERS, ok
from helpers import (
    SUBMISSION_TEXT,
    complete_stage,
    create_idea,
    create_project,
    first_category_id,
    list_assignments,
    list_milestones,
    project_detail,
    project_stages,
    submit_idea,
    upload_document,
)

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

MOTIVATION = (
    "We want to join the AUST incubation programme to pilot our solar cold room with rural farmer "
    "cooperatives, validate unit economics and prepare a seed funding application."
)

STARTUP = {
    "startup_name": "SolarCold Rural",
    "tagline": "Affordable solar cold storage for smallholder cooperatives",
    "description": "Modular solar-powered cold rooms rented per crate with mobile payments and remote monitoring.",
    "sector": "agritech",
    "stage": "mvp",
    "registration_status": "not_registered",
    "website": "https://solarcold.example.org",
    "contact_email": "team@solarcold.example.org",
    "traction": {"pilot_cooperatives": 2, "crates_stored": 480},
    "funding_raised": 250000,
    "team_size": 3,
    "is_public": False,
}


def _scores(value: float = 80.0):
    return [{"criterion_key": key, "score": value, "comment": f"Assessed {key} at {value}%."} for key, _ in CRITERIA]


def _submit_stage1_assignments(api, pid, who="student"):
    subs = []
    for a in [a for a in list_assignments(api, pid, who) if a["stage_number"] == 1 and a["is_active"] and a["is_required"]]:
        if a.get("latest_submission") is None:
            subs.append(ok(api.post(f"{API}/assignments/{a['id']}/submissions", who, json={"content": SUBMISSION_TEXT + f" ({a['title']})"}), 201))
    return subs


def _current_semester(api):
    session = next(s for s in ok(api.get(f"{API}/university/sessions", "admin")) if s["is_current"])
    semester = next(m for m in ok(api.get(f"{API}/university/semesters?session_id={session['id']}", "admin")) if m["is_current"])
    return session, semester


def _publish_grade(api, score=80.0):
    project = create_project(api)
    pid = project["id"]
    subs = _submit_stage1_assignments(api, pid)
    assessment = ok(api.post(f"{API}/submissions/{subs[0]['id']}/assessments", "supervisor", json={"scores": _scores(score)}), 201)
    ok(api.post(f"{API}/assessments/{assessment['id']}/approve", "chancellor"))
    computed = ok(api.post(f"{API}/projects/{pid}/grades/compute", "chancellor"))
    grade = computed["grades"][0]
    ok(api.post(f"{API}/grades/{grade['id']}/approve", "chancellor"))
    published = ok(api.post(f"{API}/grades/{grade['id']}/publish", "chancellor"))
    return pid, subs, assessment, grade["id"], published


# --------------------------------------------------------------------------- 01
def test_scenario_01_account_security_rbac_and_sessions(api):
    from app.core.security import totp_now

    # Unauthenticated access is rejected; bad credentials rejected without leaking details
    assert api.get(f"{API}/auth/me").status_code == 401
    assert api.get(f"{API}/projects").status_code == 401
    bad = api.post(f"{API}/auth/login", json={"email": DEMO_USERS["student"], "password": "WrongPass!2026"})
    assert bad.status_code == 401 and bad.json()["detail"]["code"] == "invalid_credentials"

    # Login returns roles + expanded permissions from the database
    login = api.post(f"{API}/auth/login", json={"email": DEMO_USERS["student"], "password": DEMO_PASSWORD})
    data = ok(login)
    assert data["user"]["role"] == "student" and data["user"]["permissions"]
    assert set(data["user"]["role_names"]) == {"student"}
    access, refresh = data["access_token"], data["refresh_token"]
    me = ok(api.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {access}"}))
    assert me["email"] == DEMO_USERS["student"] and me["student_profile"]["matric_number"]

    # Refresh tokens rotate; replaying a consumed token fails; logout revokes the family
    rotated = ok(api.post(f"{API}/auth/refresh", json={"refresh_token": refresh}))
    assert rotated["refresh_token"] != refresh and rotated["access_token"]
    assert api.post(f"{API}/auth/refresh", json={"refresh_token": refresh}).status_code == 401
    ok(api.post(f"{API}/auth/logout", json={"refresh_token": rotated["refresh_token"]}))
    assert api.post(f"{API}/auth/refresh", json={"refresh_token": rotated["refresh_token"]}).status_code == 401

    # MFA enrolment (TOTP) for a separate account: login becomes a two-step exchange
    setup = ok(api.post(f"{API}/auth/mfa/setup", "student2"))
    assert setup["secret"] and setup["otpauth_uri"].startswith("otpauth://totp/")
    assert ok(api.post(f"{API}/auth/mfa/enable", "student2", json={"code": totp_now(setup["secret"])}))["mfa_enabled"] is True
    step = ok(api.post(f"{API}/auth/login", json={"email": DEMO_USERS["student2"], "password": DEMO_PASSWORD}))
    assert step["mfa_required"] is True and "access_token" not in step
    assert api.post(f"{API}/auth/mfa/verify", json={"mfa_token": step["mfa_token"], "code": "000000"}).status_code in (401, 422)
    session = ok(api.post(f"{API}/auth/mfa/verify", json={"mfa_token": step["mfa_token"], "code": totp_now(setup["secret"])}))
    assert session["access_token"] and session["user"]["mfa_enabled"] is True
    assert api.post(f"{API}/auth/mfa/setup", "student2").status_code == 409

    # RBAC: students cannot reach staff/admin modules; roles are not self-assignable
    for url in ("/admin/settings", "/admin/audit-logs", "/admin/health", "/users", "/analytics/overview", "/grades"):
        assert api.get(f"{API}{url}", "student").status_code == 403, url
    assert api.post(f"{API}/library/resources", "student", json={"title": "Fake", "category": "template", "description": "x"}).status_code == 403
    assert api.post(f"{API}/incubation/applications", "mentor", json={"project_id": "00000000-0000-0000-0000-000000000000", "motivation": MOTIVATION}).status_code == 404
    # Staff cannot submit student ideas
    assert api.post(f"{API}/ideas", "supervisor", json={"title": "Staff idea", "category_id": first_category_id(api), "problem_statement": "x" * 60}).status_code == 403


# --------------------------------------------------------------------------- 02
def test_scenario_02_idea_registration_creates_project_workspace(api):
    support = upload_document(api, "student", None, filename="market-notes.txt", content=b"Interview notes from twelve smallholder farmers.", visibility="private")
    draft = create_idea(api, supporting_document_ids=[support["id"]], visibility="private", confidentiality_level="confidential")
    assert draft["status"] == "draft" and draft["supporting_document_ids"] == [support["id"]]
    assert api.get(f"{API}/ideas/{draft['id']}", "student2").status_code == 404
    patched = ok(api.patch(f"{API}/ideas/{draft['id']}", "student", json={"expected_timeline": "Ten months with a cooperative pilot in month six."}))
    assert patched["expected_timeline"].startswith("Ten months")

    result = submit_idea(api, draft["id"])
    project = result["project"]
    pid = project["id"]
    assert result["idea"]["status"] == "submitted" and result["ai_analysis_queued"] is True
    assert project["project_code"].startswith("AUST-") and project["current_stage"] == 1 and project["stage_status"] == "active"
    assert api.post(f"{API}/ideas/{draft['id']}/submit", "student").status_code == 409
    assert api.patch(f"{API}/ideas/{draft['id']}", "student", json={"title": "Changed after submit"}).status_code == 409

    stages = project_stages(api, pid)
    assert len(stages) == 10 and stages[0]["status"] == "active" and all(s["status"] == "locked" for s in stages[1:])
    assert stages[0]["learning_objectives"] and stages[0]["completion_criteria"]
    assignments = [a for a in list_assignments(api, pid) if a["stage_number"] == 1]
    assert assignments and any(a["is_required"] for a in assignments)
    assert [m for m in list_milestones(api, pid) if m["stage_number"] == 1]
    detail = project_detail(api, pid, "student")
    assert detail["viewer"]["is_member"] is True
    assert any(m["role"] == "owner" and m["user_id"] == api.tokens["student"]["user"]["id"] for m in detail["members"])
    assert detail["supervisors"][0]["supervisor"]["email"] == DEMO_USERS["supervisor"]
    assert detail["ownership"]["owner_type"] in {"student", "joint", "university"}
    assert detail["idea"]["confidentiality_level"] == "confidential"
    # Confidential ideas are never leaked to the public showcase
    assert ok(api.get(f"{API}/public/showcase"))["innovations"] == []
    assert any(p["id"] == pid for p in ok(api.get(f"{API}/projects?q={project['project_code']}", "student"))["items"])


# --------------------------------------------------------------------------- 03
def test_scenario_03_ai_mentor_is_project_aware_and_advisory_only(api):
    project = create_project(api)
    pid = project["id"]
    agents = ok(api.get(f"{API}/ai/agents", "student"))
    assert len(agents) == 10 and {"idea_analyst", "technical_mentor", "business_strategy"} <= {a["key"] for a in agents}
    # Idea analysis already created a conversation + metered local usage; run a refresh analysis too
    conversations = ok(api.get(f"{API}/ai/conversations?project_id={pid}", "student"))
    assert conversations
    analysis = ok(api.post(f"{API}/ai/projects/{pid}/analyze", "student"))
    assert analysis["mode"] == "local" and analysis["advisory_only"] is True
    assert "never" in analysis["disclaimer"].lower() or "advisory" in analysis["disclaimer"].lower()

    conv = ok(api.post(f"{API}/ai/conversations", "student", json={"project_id": pid, "agent_key": "academic_learning", "title": "Stage 1 coaching"}), 201)
    reply = ok(
        api.post(
            f"{API}/ai/conversations/{conv['id']}/messages", "student",
            json={"message": "How should I prepare for my first supervisor review meeting?", "agent_key": "academic_learning"},
        )
    )
    assert reply["mode"] == "local" and reply["provider"] == "local" and reply["routing"] == "explicit"
    assert reply["message"]["role"] == "assistant" and reply["usage"]["total_tokens"] > 0
    content = reply["message"]["content"]
    assert "Local mentor mode" in content and project["title"] in content
    assert reply["context_summary"]["pending_assignments"]
    history = ok(api.get(f"{API}/ai/conversations/{conv['id']}/messages", "student"))
    assert [m["role"] for m in history["messages"]] == ["user", "assistant"]
    # Auto-routing without an explicit agent key and one-off agent consult endpoint
    auto = ok(api.post(f"{API}/ai/conversations/{conv['id']}/messages", "student", json={"message": "Draft a short update for my supervisor."}))
    assert auto["routing"] == "auto" and auto["message"]["content"]
    one_off = ok(api.post(f"{API}/ai/projects/{pid}/agents/financial_planning", "student", json={"message": "Outline our initial unit economics."}))
    assert one_off["agent"]["key"] == "financial_planning" and one_off["mode"] == "local"
    # Conversations and AI usage are private to the owner/authorised project participants
    assert api.get(f"{API}/ai/conversations/{conv['id']}/messages", "student2").status_code == 404
    assert api.post(f"{API}/ai/conversations/{conv['id']}/messages", "student2", json={"message": "hi"}).status_code == 404
    usage = ok(api.get(f"{API}/ai/usage?days=7", "student"))
    assert usage["total_calls"] >= 2 and usage["total_tokens"] > 0 and any(p["provider"] == "local" for p in usage["by_provider"])
    # AI never creates official assessments or grades during chat/analysis
    assert ok(api.get(f"{API}/grades/mine", "student")) == []
    # Students cannot reach the assessment workspace; AI suggestions remain advisory
    assert api.get(f"{API}/projects/{pid}/assessments", "student").status_code == 403
    ok(api.post(f"{API}/ai/projects/{pid}/analyze", "student"))
    ai_items = [a for a in ok(api.get(f"{API}/projects/{pid}/assessments", "supervisor")) if a["assessor_type"] == "ai"]
    for suggestion in ai_items:
        assert suggestion["status"] == "ai_suggested"
        assert api.post(f"{API}/assessments/{suggestion['id']}/approve", "chancellor").status_code == 409
        assert api.patch(f"{API}/assessments/{suggestion['id']}", "supervisor", json={"comments": "Promote me"}).status_code == 409
    # Audit trail records AI messages
    assert ok(api.get(f"{API}/admin/audit-logs?action=ai.message_sent", "admin"))["total"] >= 1


# --------------------------------------------------------------------------- 04
def test_scenario_04_supervision_scope_and_revision_cycle(api):
    project = create_project(api)
    pid = project["id"]
    mentor_id = api.tokens["mentor"]["user"]["id"]
    supervisor_id = api.tokens["supervisor"]["user"]["id"]

    # Assigned supervisor sees the project; unassigned mentor and panel do not
    sup_detail = project_detail(api, pid, "supervisor")
    assert sup_detail["viewer"]["is_supervisor"] is True and sup_detail["viewer"]["can_review"] is True
    assert api.get(f"{API}/projects/{pid}", "mentor").status_code == 404
    assert api.get(f"{API}/projects/{pid}", "panel").status_code == 404
    # Only authorised roles can assign mentors/supervisors
    assert api.post(f"{API}/projects/{pid}/mentors", "student", json={"mentor_id": mentor_id}).status_code == 403
    assigned = ok(api.post(f"{API}/projects/{pid}/mentors", "chancellor", json={"mentor_id": mentor_id, "scope_notes": "Go-to-market mentoring"}), 201)
    assert assigned["mentor"]["email"] == DEMO_USERS["mentor"]
    assert api.get(f"{API}/projects/{pid}", "mentor").status_code == 200
    assert api.get(f"{API}/projects/{pid}", "student2").status_code == 404
    # The supervisor can leave feedback visible to the team and mentor can comment
    fb = ok(api.post(f"{API}/projects/{pid}/feedback", "mentor", json={"comment": "Validate willingness to pay with two cooperatives first."}), 201)
    assert fb["author"]["email"] == DEMO_USERS["mentor"]
    assert any(f["id"] == fb["id"] for f in ok(api.get(f"{API}/projects/{pid}/feedback", "student")))

    # Submission revision cycle: submit → revision requested → resubmit → approved
    assignment = next(a for a in list_assignments(api, pid) if a["stage_number"] == 1 and a["is_required"])
    sub1 = ok(api.post(f"{API}/assignments/{assignment['id']}/submissions", "student", json={"content": SUBMISSION_TEXT}), 201)
    assert sub1["version"] == 1 and sub1["status"] == "submitted"
    assert api.post(f"{API}/submissions/{sub1['id']}/review", "supervisor", json={"decision": "revision_requested", "notes": ""}).status_code == 422
    revised = ok(api.post(f"{API}/submissions/{sub1['id']}/review", "supervisor", json={"decision": "revision_requested", "notes": "Add two more farmer interviews and a cost table."}))
    assert revised["status"] == "revision_requested"
    assert any(n["type"] == "submission_reviewed" for n in ok(api.get(f"{API}/notifications", "student"))["items"])
    assert api.post(f"{API}/assignments/{assignment['id']}/submissions", "student2", json={"content": "Unauthorised non-member submission."}).status_code == 404
    sub2 = ok(api.post(f"{API}/assignments/{assignment['id']}/submissions", "student", json={"content": SUBMISSION_TEXT + " Added interviews and cost table."}), 201)
    assert sub2["version"] == 2
    approved = ok(api.post(f"{API}/submissions/{sub2['id']}/review", "supervisor", json={"decision": "approved", "notes": "Strong revision."}))
    assert approved["status"] == "approved"
    # Mentor (assigned, not the supervisor) cannot review academic submissions
    sub3_resp = api.post(f"{API}/assignments/{assignment['id']}/submissions", "student", json={"content": SUBMISSION_TEXT + " Another update."})
    if sub3_resp.status_code == 201:
        assert api.post(f"{API}/submissions/{sub3_resp.json()['id']}/review", "mentor", json={"decision": "approved"}).status_code in (403, 404)
    # Removing the mentor revokes access
    ok(api.delete(f"{API}/projects/{pid}/mentors/{assigned['id']}", "chancellor"))
    assert api.get(f"{API}/projects/{pid}", "mentor").status_code == 404
    assert any(s["supervisor"]["id"] == supervisor_id for s in ok(api.get(f"{API}/projects/{pid}/supervisors", "chancellor")))


# --------------------------------------------------------------------------- 05
def test_scenario_05_stage_gates_revision_and_full_ten_stage_journey(api):
    project = create_project(api)
    pid = project["id"]
    # Submitting the stage before required deliverables are done is blocked
    premature = api.post(f"{API}/projects/{pid}/stages/1/submit", "student")
    assert premature.status_code == 409

    _submit_stage1_assignments(api, pid)
    for m in [m for m in list_milestones(api, pid) if m["stage_number"] == 1]:
        ok(api.post(f"{API}/milestones/{m['id']}/submit", "student", json={"note": "Milestone deliverable ready."}))
        ok(api.post(f"{API}/milestones/{m['id']}/approve", "supervisor", json={"note": "Milestone approved."}))
    submitted = ok(api.post(f"{API}/projects/{pid}/stages/1/submit", "student"))
    assert submitted["status"] == "submitted"
    # Supervisor requests a revision, student resubmits and supervisor approves
    assert api.post(f"{API}/projects/{pid}/stages/1/request-revision", "supervisor", json={"notes": ""}).status_code == 422
    revised = ok(api.post(f"{API}/projects/{pid}/stages/1/request-revision", "supervisor", json={"notes": "Add a clearer competitor comparison."}))
    assert revised["status"] == "revision_requested"
    assert any(f["feedback_type"] == "revision_request" for f in ok(api.get(f"{API}/projects/{pid}/feedback", "student")))
    assert api.post(f"{API}/projects/{pid}/stages/1/approve", "supervisor", json={"notes": "Too early"}).status_code == 409
    assert ok(api.post(f"{API}/projects/{pid}/stages/1/submit", "student"))["status"] == "submitted"
    approved = ok(api.post(f"{API}/projects/{pid}/stages/1/approve", "supervisor", json={"notes": "Stage 1 complete."}))
    assert approved["stage"]["status"] == "approved"
    assert any(n["type"] == "stage_approved" for n in ok(api.get(f"{API}/notifications", "student"))["items"])

    # Drive the remaining nine stages through the same gate
    for stage_number in range(2, 11):
        complete_stage(api, pid, stage_number)
    detail = project_detail(api, pid, "student")
    assert detail["current_stage"] == 10 and detail["stage_status"] == "approved"
    assert detail["status"] == "completed" and detail["progress_percent"] == 100.0 and detail["completed_at"]
    stages = project_stages(api, pid)
    assert all(s["status"] == "approved" for s in stages)
    # The completed journey generated verified stage achievements in the student's passport
    passport = ok(api.get(f"{API}/passport/me", "student"))
    assert sum(1 for e in passport["entries"] if e["entry_type"] == "stage_completion" and e["verified"]) == 10


# --------------------------------------------------------------------------- 06
def test_scenario_06_academic_assessment_integrity_and_grade_publication(api):
    project = create_project(api)
    pid = project["id"]
    student_id = api.tokens["student"]["user"]["id"]
    subs = _submit_stage1_assignments(api, pid)
    assert len(subs) >= 1

    # AI suggestions exist but cannot be edited, approved or rejected into official records
    ai_items = [a for a in ok(api.get(f"{API}/projects/{pid}/assessments", "supervisor")) if a["assessor_type"] == "ai"]
    assert ai_items, "idea/stage AI evaluation should produce advisory suggestions"
    for ai in ai_items:
        assert ai["status"] == "ai_suggested"
        assert api.post(f"{API}/assessments/{ai['id']}/approve", "chancellor").status_code == 409
        assert api.patch(f"{API}/assessments/{ai['id']}", "supervisor", json={"comments": "x"}).status_code == 409
    # Students never grade themselves
    assert api.post(f"{API}/submissions/{subs[0]['id']}/assessments", "student", json={"scores": _scores()}).status_code == 403

    # Supervisor submits a human assessment; it remains provisional until approved by an authorised approver
    a1 = ok(api.post(f"{API}/submissions/{subs[0]['id']}/assessments", "supervisor", json={"scores": _scores(80.0), "strengths": "Clear evidence.", "comments": "Solid stage-1 deliverable."}), 201)
    assert a1["assessor_type"] == "supervisor" and a1["status"] == "submitted" and a1["percentage"] == 80.0
    draft = ok(api.post(f"{API}/projects/{pid}/grades/compute", "chancellor"))["grades"][0]
    assert draft["status"] == "draft" and draft["completeness"] < 100.0
    incomplete = api.post(f"{API}/grades/{draft['id']}/approve", "chancellor")
    assert incomplete.status_code == 409 and incomplete.json()["detail"]["code"] == "grade_incomplete"
    assert api.post(f"{API}/assessments/{a1['id']}/approve", "supervisor").status_code == 403
    approved_a = ok(api.post(f"{API}/assessments/{a1['id']}/approve", "chancellor"))
    assert approved_a["status"] == "approved" and api.patch(f"{API}/assessments/{a1['id']}", "supervisor", json={"comments": "late"}).status_code == 409

    recomputed = ok(api.post(f"{API}/projects/{pid}/grades/compute", "chancellor"))
    grade = recomputed["grades"][0]
    assert grade["id"] == draft["id"] and grade["percentage"] == 80.0 and grade["completeness"] == 100.0
    assert set(grade["computed_from"]["criteria"].keys()) == {k for k, _ in CRITERIA}
    assert grade["student_id"] == student_id
    # Draft/approved grades are invisible to students; only published grades appear
    assert ok(api.get(f"{API}/grades/mine", "student")) == []
    assert ok(api.post(f"{API}/grades/{grade['id']}/approve", "chancellor"))["status"] == "approved"
    assert ok(api.get(f"{API}/grades/mine", "student")) == []
    assert api.post(f"{API}/grades/{grade['id']}/publish", "supervisor").status_code == 403
    published = ok(api.post(f"{API}/grades/{grade['id']}/publish", "chancellor"))
    assert published["status"] == "published" and published["published_at"]
    mine = ok(api.get(f"{API}/grades/mine", "student"))
    assert [g["id"] for g in mine] == [grade["id"]] and mine[0]["letter_grade"] == "A"
    assert ok(api.get(f"{API}/grades/mine", "student2")) == []
    assert any(n["type"] == "grade_published" for n in ok(api.get(f"{API}/notifications", "student"))["items"])
    # Published grades are immutable to recomputation
    again = ok(api.post(f"{API}/projects/{pid}/grades/compute", "chancellor"))
    assert again["grades"] == [] and again["skipped"][0]["reason"] == "grade_published"
    # Student sees their published grade in the passport too
    passport = ok(api.get(f"{API}/passport/me", "student"))
    assert any(g["percentage"] == 80.0 for g in passport["grades"])
    # Audit trail for human decisions
    actions = {a["action"] for a in ok(api.get(f"{API}/admin/audit-logs?action=assessment.", "admin"))["items"]}
    assert {"assessment.submitted", "assessment.approved"} <= actions
    grade_actions = {a["action"] for a in ok(api.get(f"{API}/admin/audit-logs?action=grade", "admin"))["items"]}
    assert {"grades.computed", "grade.approved", "grade.published"} <= grade_actions


# --------------------------------------------------------------------------- 07
def test_scenario_07_moderation_appeals_and_semester_lock(api):
    session, semester = _current_semester(api)
    pid, subs, assessment, grade_id, published = _publish_grade(api, 80.0)

    # Moderation adjusts a published grade with a mandatory reason and audit trail
    assert api.post(f"{API}/grades/{grade_id}/moderate", "student", json={"new_percentage": 95, "reason": "please raise"}).status_code == 403
    assert api.post(f"{API}/grades/{grade_id}/moderate", "chancellor", json={"new_percentage": 95, "reason": "no"}).status_code == 422
    moderated = ok(api.post(f"{API}/grades/{grade_id}/moderate", "chancellor", json={"new_percentage": 88.5, "reason": "Second examiner verified stronger research evidence."}))
    assert moderated["percentage"] == 88.5 and moderated["moderations"][0]["previous_percentage"] == 80.0
    assert any(n["type"] == "grade_updated" for n in ok(api.get(f"{API}/notifications", "student"))["items"])

    # Appeal: only the grade owner, only published grades, one open appeal at a time
    assert api.post(f"{API}/grades/{grade_id}/appeals", "student2", json={"reason": "Not my grade but appealing anyway."}).status_code == 404
    appeal = ok(api.post(f"{API}/grades/{grade_id}/appeals", "student", json={"reason": "The testing evidence in stage 3 was not fully counted.", "evidence": ["evidence-link-1"]}), 201)
    assert appeal["status"] == "submitted"
    assert api.post(f"{API}/grades/{grade_id}/appeals", "student", json={"reason": "A second open appeal should be rejected."}).status_code == 409
    assert api.get(f"{API}/appeals", "student").status_code == 403
    listed = ok(api.get(f"{API}/appeals?status=submitted", "chancellor"))
    assert listed["total"] == 1 and listed["items"][0]["id"] == appeal["id"]
    assert api.post(f"{API}/appeals/{appeal['id']}/resolve", "supervisor", json={"decision": "accepted", "resolution": "Not my call."}).status_code == 403
    resolved = ok(api.post(f"{API}/appeals/{appeal['id']}/resolve", "chancellor", json={"decision": "accepted", "resolution": "Re-marked testing evidence and adjusted the grade.", "new_percentage": 92.0}))
    assert resolved["status"] == "accepted" and ok(api.get(f"{API}/grades/mine", "student"))[0]["percentage"] == 92.0
    assert any(n["type"] == "grade_appeal_resolved" for n in ok(api.get(f"{API}/notifications", "student"))["items"])

    # Semester locking (admin only) freezes all grades in the current semester
    assert api.post(f"{API}/university/semesters/{semester['id']}/lock", "chancellor").status_code == 403
    locked = ok(api.post(f"{API}/university/semesters/{semester['id']}/lock", "admin"))
    assert locked["is_locked"] is True and locked["grades_locked"] == 1
    assert api.post(f"{API}/university/semesters/{semester['id']}/lock", "admin").status_code == 409
    assert ok(api.get(f"{API}/grades/mine", "student"))[0]["status"] == "locked"
    blocked = api.post(f"{API}/grades/{grade_id}/moderate", "chancellor", json={"new_percentage": 60, "reason": "Trying to change a locked grade."})
    assert blocked.status_code == 409 and blocked.json()["detail"]["code"] == "semester_locked"
    assert api.post(f"{API}/projects/{pid}/grades/compute", "chancellor").status_code == 409
    # Appeals remain possible on locked grades, but a numeric change cannot mutate a frozen grade
    locked_appeal = ok(api.post(f"{API}/grades/{grade_id}/appeals", "student", json={"reason": "Requesting a review of the frozen grade result."}), 201)
    frozen = api.post(f"{API}/appeals/{locked_appeal['id']}/resolve", "chancellor", json={"decision": "accepted", "resolution": "Adjust after lock lifts.", "new_percentage": 95})
    assert frozen.status_code == 409 and frozen.json()["detail"]["code"] == "grade_locked"
    ok(api.post(f"{API}/appeals/{locked_appeal['id']}/resolve", "chancellor", json={"decision": "rejected", "resolution": "Reviewed; the grade of 92 stands."}))
    # Unlock restores published status and unlocks mutations
    unlocked = ok(api.post(f"{API}/university/semesters/{semester['id']}/unlock", "admin"))
    assert unlocked["is_locked"] is False and unlocked["grades_unlocked"] == 1
    assert ok(api.get(f"{API}/grades/mine", "student"))[0]["status"] == "published"
    assert ok(api.post(f"{API}/grades/{grade_id}/moderate", "chancellor", json={"new_percentage": 90, "reason": "Post-unlock moderation adjustment."}))["percentage"] == 90.0
    lock_actions = {a["action"] for a in ok(api.get(f"{API}/admin/audit-logs?action=org.semester_", "admin"))["items"]}
    assert {"org.semester_locked", "org.semester_unlocked"} <= lock_actions


# --------------------------------------------------------------------------- 08
def test_scenario_08_team_collaboration_mentorship_and_research(api):
    project = create_project(api)
    pid = project["id"]
    student_id = api.tokens["student"]["user"]["id"]
    student2_id = api.tokens["student2"]["user"]["id"]
    mentor_id = api.tokens["mentor"]["user"]["id"]
    doc = upload_document(api, "student", pid, filename="interview-guide.txt", content=b"Interview guide used with cooperative treasurers.")
    ok(api.post(f"{API}/projects/{pid}/mentors", "chancellor", json={"mentor_id": mentor_id}), 201)

    # Team invitation requires acceptance by the invited user
    invite = ok(api.post(f"{API}/projects/{pid}/members/invitations", "student", json={"email": DEMO_USERS["student2"], "role": "member"}), 201)
    assert api.get(f"{API}/projects/{pid}", "student2").status_code == 404
    assert api.post(f"{API}/invitations/{invite['token']}/accept", "mentor").status_code == 403
    assert any(i["id"] == invite["id"] for i in ok(api.get(f"{API}/invitations/mine", "student2")))
    assert ok(api.post(f"{API}/invitations/{invite['token']}/accept", "student2"))["role"] == "member"
    assert project_detail(api, pid, "student2")["viewer"]["is_member"] is True
    assert api.post(f"{API}/invitations/{invite['token']}/accept", "student2").status_code == 409

    # Discussions: member posts, colleague replies, outsider cannot read, author deletes own post
    root = ok(api.post(f"{API}/projects/{pid}/discussions", "student", json={"body": "Let us split customer interviews across the two cooperatives."}), 201)
    reply = ok(api.post(f"{API}/projects/{pid}/discussions", "student2", json={"body": "I will cover the northern cooperative this week.", "parent_id": root["id"]}), 201)
    discussion_list = ok(api.get(f"{API}/projects/{pid}/discussions", "student2"))
    assert len(discussion_list) == 2 and any(d["id"] == reply["id"] for d in discussion_list)
    assert api.post(f"{API}/projects/{pid}/discussions", "student", json={"body": "Cross-project reply", "parent_id": "00000000-0000-0000-0000-000000000000"}).status_code == 422
    assert api.delete(f"{API}/discussions/{root['id']}", "student2").status_code == 403
    ok(api.delete(f"{API}/discussions/{reply['id']}", "student2"))

    # Secure message threads: subject + participants, read tracking, document attachments
    thread = ok(
        api.post(
            f"{API}/threads", "student",
            json={"subject": "Pilot logistics", "participant_ids": [student2_id, mentor_id], "project_id": pid, "body": "Sharing the interview guide.", "document_id": doc["id"]},
        ),
        201,
    )
    assert {p["user"]["id"] for p in thread["participants"]} == {student_id, student2_id, mentor_id}
    # The other participant sees the unread message; posting a reply is treated as reading it
    student2_threads = ok(api.get(f"{API}/threads?project_id={pid}", "student2"))
    assert student2_threads["total"] == 1 and student2_threads["items"][0]["unread_count"] >= 1
    msg = ok(api.post(f"{API}/threads/{thread['id']}/messages", "student2", json={"body": "Reviewed the guide — adding a price sensitivity section."}), 201)
    assert msg["document_id"] is None
    opened = ok(api.get(f"{API}/threads/{thread['id']}/messages", "student2"))
    assert len(opened["messages"]) == 2 and opened["thread"]["unread_count"] == 0
    student_threads = ok(api.get(f"{API}/threads?project_id={pid}", "student"))
    assert student_threads["items"][0]["unread_count"] >= 1
    assert api.get(f"{API}/threads/{thread['id']}/messages", "panel").status_code == 404
    assert api.get(f"{API}/threads/{thread['id']}/messages", "student").status_code == 200  # creator sees all messages
    assert api.post(f"{API}/threads", "student", json={"subject": "Only me", "participant_ids": [], "project_id": pid}).status_code == 422

    # Mentorship session request → mentor confirms/completes; students cannot book unassigned outsiders
    future = "2027-05-10T14:00:00Z"
    session = ok(api.post(f"{API}/mentorship-sessions", "student", json={"project_id": pid, "mentor_id": mentor_id, "title": "Pilot design review", "agenda": "Review cold room layout.", "scheduled_at": future, "duration_minutes": 45}), 201)
    assert session["status"] == "requested"
    assert api.post(f"{API}/mentorship-sessions", "student", json={"project_id": pid, "mentor_id": api.tokens["panel"]["user"]["id"], "title": "Wrong mentor", "scheduled_at": future}).status_code == 422
    assert api.post(f"{API}/mentorship-sessions", "student", json={"project_id": pid, "mentor_id": mentor_id, "title": "Past session", "scheduled_at": "2020-01-01T10:00:00Z"}).status_code == 422
    updated = ok(api.patch(f"{API}/mentorship-sessions/{session['id']}", "mentor", json={"status": "completed", "notes": "Agreed on layout changes and next prototype tests."}))
    assert updated["status"] == "completed" and updated["notes"].startswith("Agreed")
    assert any(s["id"] == session["id"] for s in ok(api.get(f"{API}/mentorship-sessions?project_id={pid}", "student")))

    # Contributions: students record their own; supervisor records for a specific member
    own = ok(api.post(f"{API}/projects/{pid}/contributions", "student", json={"summary": "Led customer discovery interviews and synthesis.", "stage_number": 1, "hours": 12, "contribution_percent": 55}), 201)
    assert own["source"] == "student" and own["user"]["id"] == student_id
    assert api.post(f"{API}/projects/{pid}/contributions", "student", json={"user_id": student2_id, "summary": "Trying to record for someone else."}).status_code == 403
    recorded = ok(api.post(f"{API}/projects/{pid}/contributions", "supervisor", json={"user_id": student2_id, "summary": "Built the interview guide and synthesis matrix.", "stage_number": 1, "hours": 8, "contribution_percent": 45}), 201)
    assert recorded["source"] == "supervisor" and recorded["user"]["id"] == student2_id
    contributions = ok(api.get(f"{API}/projects/{pid}/contributions", "student2"))
    assert len(contributions) == 2 and any(c["id"] == recorded["id"] for c in contributions)

    # Risk & IP administration, scholarly sources and timeline
    ownership = ok(api.put(f"{API}/projects/{pid}/ownership", "student", json={"owner_type": "joint", "student_share": 70, "university_share": 30, "ip_notes": "Joint IP with revenue share."}))
    assert ownership["owner_type"] == "joint" and ownership["student_share"] == 70
    assert api.put(f"{API}/projects/{pid}/ownership", "student", json={"owner_type": "joint", "student_share": 80, "university_share": 50}).status_code == 422
    source = ok(api.post(f"{API}/projects/{pid}/sources", "student", json={"title": "Solar cold chain review", "authors": "Okafor et al.", "year": 2024, "source_type": "journal_article", "url": "https://example.org/paper"}), 201)
    assert source["verification_status"] == "student_provided"
    assert ok(api.patch(f"{API}/sources/{source['id']}", "supervisor", json={"verification_status": "verified_by_supervisor"}))["verification_status"] == "verified_by_supervisor"
    timeline = ok(api.get(f"{API}/projects/{pid}/timeline", "student"))
    assert len(timeline) >= 1


# --------------------------------------------------------------------------- 09
def test_scenario_09_research_library_visibility_search_and_download(api):
    cats = {c["key"] for c in ok(api.get(f"{API}/library/categories", "student"))}
    assert {"learning_material", "research_paper", "template", "case_study", "guideline", "video"} <= cats
    payload = {
        "title": "Prototype validation canvas",
        "description": "A canvas for planning prototype validation experiments with real users.",
        "category": "template",
        "tags": ["prototype", "validation"],
    }
    assert api.post(f"{API}/library/resources", "student", json=payload).status_code == 403
    assert api.post(f"{API}/library/resources", "chancellor", json={**payload, "category": "made_up"}).json()["detail"]["code"] == "invalid_category"
    assert api.post(f"{API}/library/resources", "chancellor", json={**payload, "external_url": "javascript:alert(1)"}).status_code == 422
    template = ok(api.post(f"{API}/library/resources", "chancellor", json=payload), 201)
    assert template["category"] == "template" and template["chunk_count"] >= 1 and template["chunks_indexed"] == template["chunk_count"]

    uploaded = ok(
        api.post(
            f"{API}/library/resources", "chancellor",
            data={
                "title": "Financial modelling workbook guide",
                "description": "Step-by-step guide for building a startup financial model with unit economics and payback.",
                "category": "learning_material", "tags": "finance,unit economics",
                "allowed_roles": "student,external_mentor", "stage_numbers": "7,8", "is_published": "true",
            },
            files={"file": ("financial-model-guide.txt", b"Unit economics guide: calculate contribution margin, CAC, LTV and payback period for your venture.", "text/plain")},
        ),
        201,
    )
    assert uploaded["document_id"] and uploaded["stage_numbers"] == [7, 8]
    assert set(uploaded["allowed_roles"]) == {"student", "external_mentor"}
    restricted = ok(
        api.post(
            f"{API}/library/resources", "chancellor",
            json={"title": "Mentor-only coaching playbook", "description": "Coaching questions for mentors running prototype review sessions.", "category": "guideline", "allowed_roles": ["external_mentor"]},
        ),
        201,
    )
    draft = ok(api.post(f"{API}/library/resources", "chancellor", json={"title": "Unpublished incubation handbook", "description": "Internal draft handbook not yet approved for students.", "category": "guideline", "is_published": False}), 201)

    # Visibility: role + stage restrictions + publication state
    assert api.get(f"{API}/library/resources/{restricted['id']}", "student").status_code == 404
    assert api.get(f"{API}/library/resources/{restricted['id']}", "mentor").status_code == 200
    assert api.get(f"{API}/library/resources/{draft['id']}", "student").status_code == 404
    assert api.get(f"{API}/library/resources/{draft['id']}", "chancellor").status_code == 200
    student_list = ok(api.get(f"{API}/library/resources", "student"))
    ids = {r["id"] for r in student_list}
    assert template["id"] in ids and uploaded["id"] in ids and restricted["id"] not in ids and draft["id"] not in ids
    assert uploaded["id"] not in {r["id"] for r in ok(api.get(f"{API}/library/resources?stage_number=2", "student"))}
    assert uploaded["id"] in {r["id"] for r in ok(api.get(f"{API}/library/resources?stage_number=8", "student"))}

    # Download serves the uploaded bytes for authorised users
    download = api.get(f"{API}/library/resources/{uploaded['id']}/download", "student")
    assert download.status_code == 200 and b"Unit economics guide" in download.content
    assert api.get(f"{API}/library/resources/{restricted['id']}/download", "student").status_code == 404
    assert api.get(f"{API}/library/resources/{template['id']}/download", "student").status_code == 404  # description-only resource

    # RAG-style search returns only resources visible to the caller and can be stage-filtered
    search = ok(api.post(f"{API}/ai/library/search", "student", json={"query": "unit economics payback CAC LTV", "stage_number": 8}))
    assert search["count"] >= 1 and any(r["resource_id"] == uploaded["id"] for r in search["results"])
    assert all(r["resource_id"] != restricted["id"] and r["resource_id"] != draft["id"] for r in search["results"])
    mentor_search = ok(api.get(f"{API}/library/search?q=coaching+prototype+review", "mentor"))
    assert any(r["resource_id"] == restricted["id"] for r in mentor_search["results"])
    assert api.get(f"{API}/library/search?q=a", "student").status_code == 422

    # Patching re-indexes and is audited; deleting removes the resource from search
    updated = ok(api.patch(f"{API}/library/resources/{template['id']}", "chancellor", json={"description": "Updated canvas covering pricing experiments, interviews and prototype tests."}))
    assert updated["chunks_indexed"] >= 1
    assert api.delete(f"{API}/library/resources/{template['id']}", "chancellor").status_code in (200, 204)
    assert api.get(f"{API}/library/resources/{template['id']}", "chancellor").status_code == 404
    actions = {a["action"] for a in ok(api.get(f"{API}/admin/audit-logs?action=library.", "admin"))["items"]}
    assert {"library.resource_created", "library.resource_updated", "library.resource_deleted"} <= actions


# --------------------------------------------------------------------------- 10
def test_scenario_10_incubation_readiness_recommendation_and_approval(api):
    project = create_project(api)
    pid = project["id"]
    doc1 = upload_document(api, "student", pid, filename="pilot-plan.txt", content=b"Draft pilot plan for three cooperatives.")
    body = {"project_id": pid, "motivation": MOTIVATION, "cohort": "Cohort 2027", "document_ids": [doc1["id"]]}

    # Only active project members can apply; mentor is unassigned and cannot even see the project
    assert api.post(f"{API}/incubation/applications", "student2", json=body).status_code == 404
    assert api.post(f"{API}/incubation/applications", "mentor", json=body).status_code == 404
    draft = ok(api.post(f"{API}/incubation/applications", "student", json=body), 201)
    app_id = draft["id"]
    assert draft["status"] == "draft" and draft["readiness_score"] is None
    # Saving again reuses the draft rather than duplicating it
    again = ok(api.post(f"{API}/incubation/applications", "student", json={**body, "cohort": "Cohort 2028"}), 201)
    assert again["id"] == app_id and again["cohort"] == "Cohort 2028"
    ok(api.patch(f"{API}/incubation/applications/{app_id}", "student", json={"cohort": "Cohort 2027"}))
    # The stage gate blocks premature submission
    early = api.post(f"{API}/incubation/applications/{app_id}/submit", "student")
    assert early.status_code == 409 and early.json()["detail"]["code"] == "incubation_requires_final_stage"

    # Advance through stages 1–7 (project enters stage 8)
    for stage_number in range(1, 8):
        complete_stage(api, pid, stage_number)
    assert project_detail(api, pid, "student")["current_stage"] == 8
    submitted = ok(api.post(f"{API}/incubation/applications/{app_id}/submit", "student"))
    assert submitted["status"] == "submitted" and submitted["readiness_score"] is not None
    initial = submitted["readiness_score"]
    readiness = submitted["readiness_assessment"]
    assert readiness["method"] == "rule_based_v1" and readiness["approved_stages"] == 7
    assert {c["key"] for c in readiness["components"]} == {"stage_progress", "milestones", "assignment_deliverables", "evidence_documentation", "startup_profile", "registration_verification"}
    assert initial < 60.0 and not readiness["registration_verified"] and readiness["recommendations"]
    # Reviewers were notified; duplicate applications are blocked while submitted
    assert any(n["type"] == "incubation_submitted" for n in ok(api.get(f"{API}/notifications", "supervisor"))["items"])
    assert any(n["type"] == "incubation_submitted" for n in ok(api.get(f"{API}/notifications", "chancellor"))["items"])
    assert api.post(f"{API}/incubation/applications", "student", json=body).status_code == 409
    assert api.patch(f"{API}/incubation/applications/{app_id}", "student", json={"cohort": "Late edit"}).status_code == 409

    # Strengthen evidence and startup profile, recompute readiness
    for i in range(3):
        upload_document(api, "student", pid, filename=f"evidence-{i}.txt", content=f"Supporting evidence document {i}.".encode())
    profile = ok(api.put(f"{API}/projects/{pid}/startup", "student", json=STARTUP))
    assert profile["registration_verified"] is False and "public_listing" not in profile
    adjusted = ok(api.post(f"{API}/incubation/applications/{app_id}/readiness", "supervisor"))
    assert adjusted["readiness_score"] > initial and adjusted["readiness_score"] >= 60.0
    comps = {c["key"]: c for c in adjusted["readiness_assessment"]["components"]}
    assert comps["evidence_documentation"]["score"] == 100.0 and comps["startup_profile"]["score"] == 100.0 and comps["registration_verification"]["score"] == 0.0

    # Recommendation requires incubation:review and threshold; faculty/management/chancellor can review
    assert api.post(f"{API}/incubation/applications/{app_id}/recommend", "student", json={"notes": "please"}).status_code == 403
    assert api.post(f"{API}/incubation/applications/{app_id}/recommend", "supervisor", json={"notes": "please"}).status_code == 403
    assert api.post(f"{API}/incubation/applications/{app_id}/decision", "faculty", json={"decision": "approved"}).status_code == 403
    recommended = ok(api.post(f"{API}/incubation/applications/{app_id}/recommend", "faculty", json={"notes": "Strong pilot evidence and a credible team."}))
    assert recommended["status"] == "recommended" and recommended["recommended_by"]["email"] == DEMO_USERS["faculty"]
    assert project_detail(api, pid, "student")["incubation_status"] == "recommended"
    assert any(n["type"] == "incubation_recommended" for n in ok(api.get(f"{API}/notifications", "student"))["items"])
    assert api.post(f"{API}/incubation/applications/{app_id}/recommend", "faculty", json={}).status_code == 409

    # Final decision requires incubation:decide (chancellor/management); rejection needs notes
    assert api.post(f"{API}/incubation/applications/{app_id}/decision", "supervisor", json={"decision": "approved"}).status_code == 403
    assert api.post(f"{API}/incubation/applications/{app_id}/decision", "chancellor", json={"decision": "rejected"}).json()["detail"]["code"] == "decision_notes_required"
    decided = ok(api.post(f"{API}/incubation/applications/{app_id}/decision", "chancellor", json={"decision": "approved", "notes": "Approved for the 2027 incubation cohort.", "cohort": "Cohort 2027"}))
    assert decided["status"] == "approved" and decided["project"]["incubation_status"] == "incubating" and decided["project"]["is_startup"] is True
    assert any(n["type"] == "incubation_approved" for n in ok(api.get(f"{API}/notifications", "student"))["items"])
    assert api.post(f"{API}/incubation/applications/{app_id}/decision", "chancellor", json={"decision": "approved"}).status_code == 409
    assert api.post(f"{API}/incubation/applications/{app_id}/readiness", "student").status_code == 409
    # Approval issued a verified passport achievement
    assert any(e["entry_type"] == "startup_achievement" and e["verified"] and e["title"].startswith("Incubated:") for e in ok(api.get(f"{API}/passport/me", "student"))["entries"])
    actions = {a["action"] for a in ok(api.get(f"{API}/admin/audit-logs?action=incubation.", "admin"))["items"]}
    assert {"incubation.application_saved", "incubation.application_submitted", "incubation.readiness_computed", "incubation.application_recommended", "incubation.application_decided"} <= actions


# --------------------------------------------------------------------------- 11
def test_scenario_11_funding_and_startup_verification_honesty(api):
    project = create_project(api)
    pid = project["id"]
    doc = upload_document(api, "student", pid, filename="budget.txt", content=b"Budget and use of funds for the pilot.")

    # Funding opportunities are managed by authorised staff only
    opp_payload = {"title": "AUST Solar Innovation Seed Grant", "provider": "AUST Innovation Fund", "description": "Seed grants for student clean-energy ventures.", "amount_min": 500000, "amount_max": 5000000, "currency": "ngn", "deadline": "2028-06-30", "application_url": "https://fund.aust.edu.ng/solar-seed"}
    assert api.post(f"{API}/funding-opportunities", "student", json=opp_payload).status_code == 403
    assert api.post(f"{API}/funding-opportunities", "supervisor", json=opp_payload).status_code == 403
    bad_range = api.post(f"{API}/funding-opportunities", "chancellor", json={**opp_payload, "amount_min": 6000000})
    assert bad_range.status_code == 422 and bad_range.json()["detail"]["code"] == "invalid_amount_range"
    opp = ok(api.post(f"{API}/funding-opportunities", "chancellor", json=opp_payload), 201)
    assert opp["currency"] == "NGN" and opp["is_open"] is True
    expired = ok(api.post(f"{API}/funding-opportunities", "chancellor", json={**opp_payload, "title": "Expired Grant", "deadline": "2020-01-31"}), 201)
    assert expired["is_open"] is False
    assert opp["id"] in {o["id"] for o in ok(api.get(f"{API}/funding-opportunities", "student"))}
    assert api.patch(f"{API}/funding-opportunities/{opp['id']}", "faculty", json={"title": "Hijack"}).status_code == 403
    assert ok(api.patch(f"{API}/funding-opportunities/{opp['id']}", "chancellor", json={"amount_max": 4000000}))["amount_max"] == 4000000

    body = {"project_id": pid, "amount_requested": 2500000, "summary": "Pilot two solar cold rooms with cooperative cost-share.", "document_ids": [doc["id"]]}
    apply_url = f"{API}/funding-opportunities/{opp['id']}/apply"
    assert api.post(apply_url, "student", json={**body, "amount_requested": 4500000}).json()["detail"]["code"] == "amount_exceeds_maximum"
    assert api.post(apply_url, "student2", json=body).status_code == 404
    assert api.post(f"{API}/funding-opportunities/{expired['id']}/apply", "student", json=body).json()["detail"]["code"] == "funding_deadline_passed"
    fa = ok(api.post(apply_url, "student", json=body), 201)
    assert fa["status"] == "submitted" and fa["amount_requested"] == 2500000
    assert api.post(apply_url, "student", json=body).status_code == 409
    assert any(n["type"] == "funding_application_submitted" for n in ok(api.get(f"{API}/notifications", "chancellor"))["items"])
    assert [x["id"] for x in ok(api.get(f"{API}/funding-applications?project_id={pid}", "student"))] == [fa["id"]]
    assert api.get(f"{API}/funding-applications?project_id={pid}", "student2").status_code == 404
    decide_url = f"{API}/funding-applications/{fa['id']}/decision"
    for who in ("student", "supervisor", "faculty"):
        assert api.post(decide_url, who, json={"decision": "approved"}).status_code == 403
    approved = ok(api.post(decide_url, "management", json={"decision": "approved", "notes": "Approved for pilot phase funding.", "amount_approved": 2000000}))
    assert approved["status"] == "approved" and approved["amount_approved"] == 2000000
    assert any(n["type"] == "funding_application_decided" for n in ok(api.get(f"{API}/notifications", "student"))["items"])
    assert api.post(decide_url, "chancellor", json={"decision": "rejected", "notes": "Too late"}).status_code == 409
    funding_actions = {a["action"] for a in ok(api.get(f"{API}/admin/audit-logs?action=funding.", "admin"))["items"]}
    assert {"funding.opportunity_created", "funding.application_submitted", "funding.application_decided"} <= funding_actions

    # Startup profile: registration is never claimed verified until university staff verify evidence
    evidence = upload_document(api, "student", pid, filename="cac-certificate.txt", content=b"Corporate Affairs Commission registration certificate preview.")
    assert api.put(f"{API}/projects/{pid}/startup", "student2", json=STARTUP).status_code == 404
    assert api.put(f"{API}/projects/{pid}/startup", "student", json={**STARTUP, "stage": "unicorn"}).status_code == 422
    assert api.put(f"{API}/projects/{pid}/startup", "student", json={**STARTUP, "website": "javascript:alert(1)"}).status_code == 422
    profile = ok(api.put(f"{API}/projects/{pid}/startup", "student", json={**STARTUP, "registration_status": "registered", "registration_evidence_document_id": evidence["id"], "is_public": True}))
    assert profile["registration_verified"] is False and profile["public_listing"]["registration"]["verified"] is False
    assert profile["public_listing"]["registration"]["label"] == "Not verified"
    public = ok(api.get(f"{API}/startups"))
    assert public["total"] == 1 and public["items"][0]["registration"]["verified"] is False
    assert "contact_email" not in public["items"][0] and "registration_evidence_document_id" not in public["items"][0]
    assert ok(api.get(f"{API}/public/showcase"))["stats"]["verified_startups"] == 0

    verify_url = f"{API}/projects/{pid}/startup/verify"
    for who in ("student", "supervisor", "faculty", "management"):
        assert api.post(verify_url, who, json={"verified": True}).status_code == 403
    ok(api.put(f"{API}/projects/{pid}/startup", "student", json={**STARTUP, "registration_status": "not_registered", "registration_evidence_document_id": evidence["id"], "is_public": True}))
    assert api.post(verify_url, "chancellor", json={"verified": True}).json()["detail"]["code"] == "registration_not_declared"
    ok(api.put(f"{API}/projects/{pid}/startup", "student", json={**STARTUP, "registration_status": "registered", "is_public": True}))
    assert api.post(verify_url, "chancellor", json={"verified": True}).json()["detail"]["code"] == "registration_evidence_required"
    ok(api.put(f"{API}/projects/{pid}/startup", "student", json={**STARTUP, "registration_status": "registered", "registration_evidence_document_id": evidence["id"], "is_public": True}))
    verified = ok(api.post(verify_url, "chancellor", json={"verified": True, "notes": "Verified CAC certificate on file."}))
    assert verified["registration_verified"] is True and verified["verified_by"] == api.tokens["chancellor"]["user"]["id"]
    listed = ok(api.get(f"{API}/startups?q=solar"))["items"][0]
    assert listed["registration"] == {"verified": True, "status": "verified", "label": "Registration verified by AUST"}
    showcase = ok(api.get(f"{API}/public/showcase"))
    assert showcase["stats"]["verified_startups"] == 1 and showcase["startups"][0]["registration"]["verified"] is True
    # Changing registration data forces re-verification (never stale verification)
    changed = ok(api.put(f"{API}/projects/{pid}/startup", "student", json={**STARTUP, "registration_status": "in_progress", "is_public": True}))
    assert changed["registration_verified"] is False and ok(api.get(f"{API}/startups"))["items"][0]["registration"]["verified"] is False


# --------------------------------------------------------------------------- 12
def test_scenario_12_innovation_passport_public_share_verification_and_pdf(api):
    project = create_project(api)
    pid = project["id"]
    student_id = api.tokens["student"]["user"]["id"]
    doc = upload_document(api, "student", pid, filename="award-letter.txt", content=b"Certificate for the national innovation hackathon.")

    passport = ok(api.get(f"{API}/passport/me", "student"))
    assert passport["passport_number"].startswith("AUST-IP-") and passport["visibility"] == "private"
    assert len(passport["share_token"]) >= 24 and passport["share_url"].endswith(f"/p/{passport['share_token']}")
    assert api.get(f"{API}/passport/me", "supervisor").status_code == 422  # staff have no student passport
    token = passport["share_token"]
    # Private passport share links are hidden (404) from the public
    assert api.get(f"{API}/passport/public/{token}").status_code == 404
    assert api.get(f"{API}/passport/public/{token}/pdf").status_code == 404
    updated = ok(api.put(f"{API}/passport/me", "student", json={"headline": "Solar cold-chain innovator", "bio": "Building solar cold rooms for rural farmers.", "visibility": "link"}))
    assert updated["visibility"] == "link"

    # Self-reported entries: allowed types only, unverified, evidence must be accessible, owner-only edits
    for bad_type in ("completion", "startup_achievement", "invented"):
        assert api.post(f"{API}/passport/me/entries", "student", json={"entry_type": bad_type, "title": "Self-issued claim"}).json()["detail"]["code"] == "invalid_entry_type"
    other = create_project(api, who="student2", title="Campus Recycling Marketplace")
    assert api.post(f"{API}/passport/me/entries", "student", json={"entry_type": "competition", "title": "Hackathon finalist", "project_id": other["id"]}).json()["detail"]["code"] == "invalid_project"
    own = ok(
        api.post(
            f"{API}/passport/me/entries", "student",
            json={"entry_type": "competition", "title": "National Innovation Hackathon — Finalist", "description": "Selected among the top ten student teams nationwide.", "project_id": pid, "evidence_document_id": doc["id"], "occurred_on": "2026-11-15T09:00:00Z", "is_public": True},
        ),
        201,
    )
    assert own["verified"] is False and own["verification_code"] is None
    assert api.patch(f"{API}/passport/entries/{own['id']}", "student2", json={"title": "Hijacked"}).status_code == 404
    assert ok(api.patch(f"{API}/passport/entries/{own['id']}", "student", json={"title": "National Innovation Hackathon — Grand Finalist"}))["title"].endswith("Grand Finalist")
    # Unverified self entries never appear on the public passport
    public = ok(api.get(f"{API}/passport/public/{token}"))
    assert public["entries"] == [] and "email" not in public["holder"] and "share_token" not in public

    # Staff-issued verified credentials: only passport:issue roles, read-only for the student
    issue_url = f"{API}/passport/students/{student_id}/entries"
    assert api.post(issue_url, "supervisor", json={"entry_type": "award", "title": "Best innovation award"}).status_code == 403
    assert api.post(issue_url, "student", json={"entry_type": "award", "title": "Self award"}).status_code == 403
    assert api.post(issue_url, "chancellor", json={"entry_type": "award", "title": "A"}).status_code == 422
    issued = ok(
        api.post(
            issue_url, "chancellor",
            json={"entry_type": "award", "title": "AUST Innovation Excellence Award 2026", "description": "Awarded for outstanding progress in the solar cold-chain project.", "project_id": pid, "stage_number": 1, "evidence_document_id": doc["id"], "is_public": True},
        ),
        201,
    )
    assert issued["verified"] is True and issued["verification_code"].startswith("AUST-VC-") and len(issued["verification_code"]) == len("AUST-VC-") + 10
    assert any(n["type"] == "passport_entry_issued" for n in ok(api.get(f"{API}/notifications", "student"))["items"])
    assert api.patch(f"{API}/passport/entries/{issued['id']}", "student", json={"title": "Better title"}).json()["detail"]["code"] == "verified_entry_readonly"
    assert api.delete(f"{API}/passport/entries/{issued['id']}", "student").json()["detail"]["code"] == "verified_entry_protected"

    # Public passport shows verified + public entries; hiding the entry removes it from the share page
    assert [e["id"] for e in ok(api.get(f"{API}/passport/public/{token}"))["entries"]] == [issued["id"]]
    ok(api.post(f"{API}/passport/me/entries/{issued['id']}/visibility", "student", json={"is_public": False}))
    assert ok(api.get(f"{API}/passport/public/{token}"))["entries"] == []
    hidden_verify = ok(api.get(f"{API}/verify/{issued['verification_code']}"))
    assert hidden_verify["valid"] is True and hidden_verify["credential"]["description"] is None
    ok(api.post(f"{API}/passport/me/entries/{issued['id']}/visibility", "student", json={"is_public": True}))

    # Unauthenticated public verification reveals credential/holder/issuer but no private data
    verified = ok(api.get(f"{API}/verify/{issued['verification_code']}"))
    assert verified["verified"] is True and verified["credential"]["title"] == "AUST Innovation Excellence Award 2026"
    assert verified["holder"]["full_name"] == passport["holder"]["full_name"] and verified["holder"]["department"]
    assert verified["issuer"]["institution"] == "African University of Science and Technology"
    assert verified["verification_url"].endswith(f"/verify/{issued['verification_code']}")
    assert "email" not in verified["holder"] and "matric_number" not in verified["holder"] and "verified" not in verified["credential"]
    assert api.get(f"{API}/verify/AUST-VC-0000000000").status_code == 404

    # Access to staff view and PDF exports
    student_passport_url = f"{API}/passport/student/{student_id}"
    assert api.get(student_passport_url, "student").status_code == 403
    assert api.get(student_passport_url, "chancellor").status_code == 200
    assert ok(api.get(student_passport_url, "supervisor"))["id"] == passport["id"]
    assert api.get(student_passport_url, "mentor").status_code == 403
    pdf = api.get(f"{API}/passport/me/pdf", "student")
    assert pdf.status_code == 200 and pdf.headers["content-type"].startswith("application/pdf") and pdf.content[:5] == b"%PDF-"
    pub_pdf = api.get(f"{API}/passport/public/{token}/pdf")
    assert pub_pdf.status_code == 200 and pub_pdf.content[:5] == b"%PDF-"
    # Own unverified entry can be deleted; verified staff-issued entry cannot
    ok(api.delete(f"{API}/passport/entries/{own['id']}", "student"))
    assert all(e["id"] != own["id"] for e in ok(api.get(f"{API}/passport/me", "student"))["entries"])
    assert api.delete(f"{API}/passport/entries/{issued['id']}", "student").status_code == 409
    actions = {a["action"] for a in ok(api.get(f"{API}/admin/audit-logs?action=passport.", "admin"))["items"]}
    assert {"passport.updated", "passport.entry_issued", "passport.entry_visibility_changed", "passport.entry_deleted"} <= actions


# --------------------------------------------------------------------------- 13
def test_scenario_13_notifications_preferences_devices_and_calendar(api):
    project = create_project(api)
    pid = project["id"]
    # Project submission notified the assigned supervisor and chancellor
    inbox = ok(api.get(f"{API}/notifications", "supervisor"))
    assert inbox["total"] >= 1 and inbox["unread_count"] >= 1
    assert any(n["type"] == "idea_submitted" for n in inbox["items"])
    assert all(n["type"] == "idea_submitted" for n in ok(api.get(f"{API}/notifications?type=idea_submitted", "supervisor"))["items"])
    first = inbox["items"][0]
    assert api.post(f"{API}/notifications/{first['id']}/read", "student").status_code == 404  # not the owner
    assert ok(api.post(f"{API}/notifications/{first['id']}/read", "supervisor"))["is_read"] is True
    assert ok(api.post(f"{API}/notifications/read-all", "supervisor"))["updated"] >= 1
    assert ok(api.get(f"{API}/notifications?unread_only=true", "supervisor"))["total"] == 0

    # Preferences are honest about unconfigured delivery channels and are per-user
    prefs = ok(api.get(f"{API}/notifications/preferences", "student"))
    assert prefs["delivery_channels"] == {"in_app": True, "email": False, "push": False}
    updated = ok(api.put(f"{API}/notifications/preferences", "student", json={"email_enabled": False, "push_enabled": False, "muted_types": ["idea_submitted", "idea_submitted"]}))
    assert updated["email_enabled"] is False and updated["muted_types"] == ["idea_submitted"]
    assert ok(api.get(f"{API}/notifications/preferences", "supervisor"))["email_enabled"] is True

    # Push device registration (for the mobile app) + ownership transfer + unregister
    assert api.post(f"{API}/devices", "student", json={"token": "push-token-xyz", "platform": "windows", "device_name": "PC"}).status_code == 422
    registered = ok(api.post(f"{API}/devices", "student", json={"token": "push-token-acceptance", "platform": "android", "device_name": "Pixel 8"}), 201)
    assert registered["is_active"] is True and registered["push_configured"] is False
    assert [d["token"] for d in ok(api.get(f"{API}/devices", "student"))["devices"]] == ["push-token-acceptance"]
    moved = ok(api.post(f"{API}/devices", "student2", json={"token": "push-token-acceptance", "platform": "ios", "device_name": "iPhone"}), 201)
    assert moved["id"] == registered["id"] and moved["platform"] == "ios"
    assert api.delete(f"{API}/devices/push-token-acceptance", "student").status_code == 404
    ok(api.delete(f"{API}/devices/push-token-acceptance", "student2"))

    # Unified calendar aggregates assignments, milestones, tasks, mentorship sessions and funding deadlines
    due = "2027-04-15T10:00:00Z"
    assignment = ok(api.post(f"{API}/projects/{pid}/assignments", "chancellor", json={"title": "Customer interview synthesis", "stage_number": 1, "due_date": due}), 201)
    milestone = ok(api.post(f"{API}/projects/{pid}/milestones", "chancellor", json={"title": "Pilot readiness review", "stage_number": 1, "due_date": due}), 201)
    student_id = api.tokens["student"]["user"]["id"]
    task = ok(api.post(f"{API}/projects/{pid}/tasks", "student", json={"title": "Recruit pilot cooperative", "due_date": "2027-04-10T09:00:00Z", "assigned_to": student_id}), 201)
    session = ok(api.post(f"{API}/mentorship-sessions", "student", json={"project_id": pid, "mentor_id": api.tokens["mentor"]["user"]["id"], "title": "Pilot design review", "scheduled_at": "2027-04-12T14:00:00Z", "duration_minutes": 45}), 201)
    opp = ok(api.post(f"{API}/funding-opportunities", "chancellor", json={"title": "Seed round", "provider": "AUST Fund", "deadline": "2027-04-20"}), 201)

    cal = ok(api.get(f"{API}/me/calendar", "student"))
    assert {"stage_deadline", "assignment", "milestone", "task", "mentorship_session"} <= {i["kind"] for i in cal["items"]}
    assert any(i["id"] == assignment["id"] for i in cal["items"]) and any(i["id"] == milestone["id"] for i in cal["items"])
    assert any(i["id"] == task["id"] and i["link"].endswith("?tab=tasks") for i in cal["items"])
    assert any(i["id"] == session["id"] for i in cal["items"])
    ranged = ok(api.get(f"{API}/me/calendar?start=2027-04-11T00:00:00Z&end=2027-04-30T23:59:59Z&include_funding=true", "student"))
    assert {i["kind"] for i in ranged["items"]} == {"assignment", "milestone", "mentorship_session", "funding_deadline"}
    assert any(i["id"] == opp["id"] for i in ranged["items"])
    assert api.get(f"{API}/me/calendar?start=2027-04-20T00:00:00Z&end=2027-04-01T00:00:00Z", "student").json()["detail"]["code"] == "invalid_range"
    assert api.get(f"{API}/me/calendar?start=not-a-date", "student").json()["detail"]["code"] == "invalid_datetime"
    # Completing a task removes it from the calendar; another student cannot see this project's items
    assert api.patch(f"{API}/tasks/{task['id']}", "student", json={"status": "completed"}).status_code == 200
    assert all(i["id"] != task["id"] for i in ok(api.get(f"{API}/me/calendar", "student"))["items"])
    assert all(i["project_id"] != pid for i in ok(api.get(f"{API}/me/calendar", "student2"))["items"])


# --------------------------------------------------------------------------- 14
def test_scenario_14_role_scoped_analytics_and_report_exports(api):
    project = create_project(api)
    complete_stage(api, project["id"], 1)

    # Student personal summary
    summary = ok(api.get(f"{API}/analytics/my-summary", "student"))
    assert summary["user"]["email"] == DEMO_USERS["student"] and summary["projects_count"] >= 1
    mine = next(p for p in summary["projects"] if p["project"]["id"] == project["id"])
    assert mine["stages_approved"] == 1 and "ai_usage" in summary and "passport" in summary
    assert api.get(f"{API}/analytics/my-summary", "supervisor").status_code == 403
    assert api.get(f"{API}/analytics/overview", "student").status_code == 403
    assert api.get(f"{API}/analytics/departments", "student").status_code == 403
    assert api.get(f"{API}/analytics/overview", "supervisor").status_code == 403

    # University-wide overview for chancellor/management/admin
    overview = ok(api.get(f"{API}/analytics/overview", "chancellor"))
    assert overview["projects"]["total"] >= 2 and overview["users"]["total"] >= 9
    assert {"stages", "assessments", "grades", "incubation", "mentorship", "collaboration", "library", "passport", "appeals", "ai_usage", "trends"} <= set(overview)
    assert overview["projects"]["by_stage"]["1"] >= 1 and len(overview["users"]["by_role"]) == 8
    assert ok(api.get(f"{API}/analytics/overview", "management"))["users"]["total"] == overview["users"]["total"]

    # Department analytics are scoped to faculty/department for faculty & supervisors
    for who in ("mentor", "panel"):
        assert api.get(f"{API}/analytics/departments", who).status_code == 403
    sup_depts = ok(api.get(f"{API}/analytics/departments", "supervisor"))
    assert sup_depts["scope"] in {"restricted", "all"} and sup_depts["count"] >= 1
    all_depts = ok(api.get(f"{API}/analytics/departments", "chancellor"))
    assert all_depts["scope"] == "all" and all_depts["count"] >= 1
    dept_id = all_depts["items"][0]["id"]
    detail = ok(api.get(f"{API}/analytics/departments/{dept_id}", "chancellor"))
    assert detail["id"] == dept_id and "projects_total" in detail and "programmes" in detail
    assert api.get(f"{API}/analytics/departments/00000000-0000-0000-0000-000000000000", "chancellor").status_code == 404
    sessions = ok(api.get(f"{API}/analytics/sessions", "chancellor"))
    assert sessions["count"] >= 1 and any(s["is_current"] for s in sessions["items"])
    supervisors = ok(api.get(f"{API}/analytics/supervisors", "chancellor"))
    assert any(s["supervisor"]["email"] == DEMO_USERS["supervisor"] for s in supervisors["items"])
    assert api.get(f"{API}/analytics/sessions", "student").status_code == 403

    # Exports: permission-checked, real CSV/XLSX/PDF, audited
    assert api.get(f"{API}/analytics/export?report=departments&format=csv", "student").status_code == 403
    assert api.get(f"{API}/analytics/export?report=departments&format=csv", "supervisor").status_code == 403
    assert api.get(f"{API}/analytics/export?report=overview&format=csv", "faculty").status_code == 403
    for fmt, prefix, ctype in (
        ("csv", None, "text/csv"),
        ("xlsx", b"PK\x03\x04", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
        ("pdf", b"%PDF-", "application/pdf"),
    ):
        resp = api.get(f"{API}/analytics/export?report=overview&format={fmt}", "chancellor")
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith(ctype)
        assert "attachment" in resp.headers.get("content-disposition", "") and f".{fmt}" in resp.headers["content-disposition"]
        if prefix:
            assert resp.content.startswith(prefix)
        else:
            text = resp.content.decode("utf-8-sig")
            assert "Total users" in text and "Projects" in text
    from openpyxl import load_workbook

    workbook = load_workbook(io.BytesIO(api.get(f"{API}/analytics/export?report=grades&format=xlsx", "management").content))
    assert workbook.sheetnames and workbook[workbook.sheetnames[0]].max_row >= 1
    assert api.get(f"{API}/analytics/export?report=departments&format=csv", "faculty").status_code == 200
    assert api.get(f"{API}/analytics/export?report=nope&format=csv", "chancellor").status_code == 422
    assert ok(api.get(f"{API}/admin/audit-logs?action=analytics.exported", "admin"))["total"] >= 5


# --------------------------------------------------------------------------- 15
def test_scenario_15_admin_configuration_and_audit_trail(api):
    # Admin-only console endpoints reject every other role
    for path in ("/admin/settings", "/admin/health", "/admin/jobs", "/admin/audit-logs", "/admin/stage-templates", "/admin/ai-agents"):
        for who in ("student", "supervisor", "faculty", "chancellor", "management"):
            assert api.get(f"{API}{path}", who).status_code == 403, (path, who)
    assert api.get(f"{API}/admin/ai-usage/summary", "chancellor").status_code == 403

    # Settings validation + persistence + safe public projection
    settings = ok(api.get(f"{API}/admin/settings", "admin"))["settings"]
    keys = {s["key"] for s in settings}
    assert {"incubation.min_readiness_score", "projects.stage_duration_days", "auth.allow_student_self_registration", "ai.default_provider"} <= keys
    assert api.put(f"{API}/admin/settings", "admin", json={"settings": {"not.real": 1}}).json()["detail"]["code"] == "unknown_setting"
    assert api.put(f"{API}/admin/settings", "admin", json={"settings": {"auth.allow_student_self_registration": "yes"}}).json()["detail"]["code"] == "invalid_setting_value"
    changed = ok(api.put(f"{API}/admin/settings", "admin", json={"settings": {"incubation.min_readiness_score": 65, "projects.stage_duration_days": 45}}))
    assert set(changed["updated"]) == {"incubation.min_readiness_score", "projects.stage_duration_days"}
    current = {s["key"]: s["value"] for s in ok(api.get(f"{API}/admin/settings", "admin"))["settings"]}
    assert current["incubation.min_readiness_score"] == 65 and current["projects.stage_duration_days"] == 45
    public = ok(api.get(f"{API}/public/config"))
    assert public["min_incubation_score"] == 65 and "secret" not in str(public).lower() and "settings" not in public
    fresh = create_project(api, who="student2", title="Fresh Project With Configured Duration")
    stages = project_stages(api, fresh["id"], "student2")
    due = datetime.fromisoformat(stages[0]["due_date"].replace("Z", "+00:00"))
    assert 43 <= (due - datetime.now(timezone.utc)).days <= 45

    # Stage templates are editable configuration, not code
    templates = ok(api.get(f"{API}/admin/stage-templates", "admin"))
    assert [t["stage_number"] for t in templates] == list(range(1, 11))
    patched = ok(api.patch(f"{API}/admin/stage-templates/1", "admin", json={"description": "Clarify the problem, customer segment and evidence of demand.", "learning_objectives": ["Problem discovery", "Customer interviews"]}))
    assert patched["stage_number"] == 1 and set(patched["updated"]) == {"description", "learning_objectives"}
    assert api.patch(f"{API}/admin/stage-templates/1", "chancellor", json={"description": "Hijack"}).status_code == 403
    assert api.patch(f"{API}/admin/stage-templates/99", "admin", json={"description": "Missing stage description."}).status_code == 404
    saved = next(t for t in ok(api.get(f"{API}/admin/stage-templates", "admin")) if t["stage_number"] == 1)
    assert saved["learning_objectives"] == ["Problem discovery", "Customer interviews"]

    # AI agent configuration (provider keys are never exposed)
    agents = ok(api.get(f"{API}/admin/ai-agents", "admin"))
    assert len(agents) >= 10 and any(a["key"] == "idea_analyst" for a in agents)
    created = ok(api.post(f"{API}/admin/ai-agents", "admin", json={"key": "grant_writer", "name": "Grant Writing Coach", "description": "Helps draft grant narratives.", "system_prompt": "You help students write honest grant applications.", "temperature": 0.3, "allowed_stages": [8, 9], "keywords": ["grant", "funding"]}), 201)
    assert created["key"] == "grant_writer" and created["allowed_stages"] == [8, 9]
    assert api.post(f"{API}/admin/ai-agents", "admin", json={"key": "grant_writer", "name": "Dup", "system_prompt": "A sufficiently long duplicate agent prompt."}).status_code == 409
    patched_agent = ok(api.patch(f"{API}/admin/ai-agents/{created['id']}", "admin", json={"name": "Grant & Proposal Coach", "is_active": False, "temperature": 0.2}))
    assert patched_agent["name"] == "Grant & Proposal Coach" and patched_agent["is_active"] is False
    assert all(a["key"] != "grant_writer" for a in ok(api.get(f"{API}/ai/agents", "student")))
    providers = ok(api.get(f"{API}/admin/ai-providers", "admin"))
    assert "api_key" not in str(providers).lower() or "api_key_encrypted" not in str(providers).lower()

    # Jobs execute inline in eager mode and are observable; health reports honest integration state
    project = create_project(api)
    jobs = ok(api.get(f"{API}/admin/jobs", "admin"))
    assert jobs["total"] >= 1 and "ai_idea_assessment" in {j["job_type"] for j in jobs["items"]}
    assert ok(api.get(f"{API}/admin/jobs?status=failed", "admin"))["items"] == []
    health = ok(api.get(f"{API}/admin/health", "admin"))
    assert health["status"] == "ok" and health["database"]["dialect"] == "sqlite" and health["database"]["projects"] >= 1
    assert health["integrations"]["ai"]["name"] == "local"
    assert health["integrations"]["smtp_email"]["configured"] is False and health["integrations"]["push_notifications"]["configured"] is False
    assert health["integrations"]["qdrant"]["configured"] is False and "ai_usage_30d" in health
    usage = ok(api.get(f"{API}/admin/ai-usage/summary?days=7", "admin"))
    assert usage["period_days"] == 7 and usage["total_calls"] >= 1 and usage["total_tokens"] >= 1

    # Append-only audit trail with filters and metadata
    logs = ok(api.get(f"{API}/admin/audit-logs?action=admin.settings_updated", "admin"))
    assert logs["total"] >= 1 and logs["items"][0]["actor_id"] == api.tokens["admin"]["user"]["id"]
    assert set(logs["items"][0]["meta"]["keys"]) == {"incubation.min_readiness_score", "projects.stage_duration_days"}
    assert logs["items"][0]["ip_address"] is not None and logs["items"][0]["created_at"]
    by_actor = ok(api.get(f"{API}/admin/audit-logs?actor_id={api.tokens['admin']['user']['id']}&action=admin.", "admin"))
    assert by_actor["total"] >= 1 and all(i["actor_id"] == api.tokens["admin"]["user"]["id"] for i in by_actor["items"])
    by_entity = ok(api.get(f"{API}/admin/audit-logs?entity_type=project&entity_id={project['id']}", "admin"))
    assert by_entity["total"] >= 1 and all(i["entity_id"] == project["id"] for i in by_entity["items"])
    assert ok(api.get(f"{API}/admin/audit-logs?action=definitely.not.real", "admin"))["total"] == 0
    # Audit logging never stores passwords or raw tokens
    everything = api.get(f"{API}/admin/audit-logs?page_size=100", "admin")
    assert everything.status_code == 200
    text = everything.text.lower()
    assert "password_hash" not in text and "refresh_token" not in text
