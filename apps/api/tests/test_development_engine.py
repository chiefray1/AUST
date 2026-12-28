"""Acceptance scenarios: the 10-stage innovation development engine."""

from __future__ import annotations

from conftest import API, ok
from helpers import (
    SUBMISSION_TEXT,
    complete_stage,
    create_project,
    list_assignments,
    list_milestones,
    project_detail,
    project_stages,
    upload_document,
)


def _stage1_ready_assignments(api, pid):
    return [a for a in list_assignments(api, pid, "student") if a["stage_number"] == 1]


def _submit_assignment(api, assignment_id, who="student", content=SUBMISSION_TEXT, document_ids=None):
    payload = {"content": content}
    if document_ids:
        payload["document_ids"] = document_ids
    return ok(api.post(f"{API}/assignments/{assignment_id}/submissions", who, json=payload), 201)


def test_stage_submission_gate_and_full_stage_lifecycle(api):
    project = create_project(api)
    pid = project["id"]
    stages = project_stages(api, pid)
    assert len(stages) == 10
    # Submitting the stage immediately is blocked by missing required assignments and milestones
    blocked = api.post(f"{API}/projects/{pid}/stages/1/submit", "student")
    assert blocked.status_code == 409
    detail = blocked.json()["detail"]
    assert detail["code"] == "stage_requirements_incomplete"
    assert len(detail["fields"]["missing_assignments"]) >= 1
    assert len(detail["fields"]["pending_milestones"]) >= 1
    # Locked future stage cannot be submitted
    locked = api.post(f"{API}/projects/{pid}/stages/2/submit", "student")
    assert locked.status_code == 409
    # Other student cannot submit
    assert api.post(f"{API}/projects/{pid}/stages/1/submit", "student2").status_code == 404
    # Supervisor cannot submit on behalf of the student (not a member)
    assert api.post(f"{API}/projects/{pid}/stages/1/submit", "supervisor").status_code == 403

    # ---------------------------------------------------------------- assignment submission → revision → approval
    assignments = [a for a in list_assignments(api, pid, "student") if a["stage_number"] == 1 and a["is_required"]]
    assert assignments
    first = assignments[0]
    doc = upload_document(api, "student", pid, filename="stage1-evidence.txt", content=b"Evidence for the assignment submission.", stage_number=1)
    sub_v1 = _submit_assignment(api, first["id"], content="Initial version of the assignment submission for review.", document_ids=[doc["id"]])
    assert sub_v1["version"] == 1 and sub_v1["status"] == "submitted"
    assert sub_v1["ai_evaluation_queued"] is True
    assert [d["id"] for d in sub_v1["documents"]] == [doc["id"]]
    # The eager background job produced a provisional (non-official) AI evaluation record
    sub_fetched = ok(api.get(f"{API}/submissions/{sub_v1['id']}", "student"))
    assert sub_fetched["ai_evaluation"] is not None
    assert sub_fetched["ai_evaluation"]["assessment_id"]
    assert sub_fetched["ai_evaluation"].get("mode")
    assert sub_fetched["ai_evaluation"].get("provisional_notice") or sub_fetched["ai_evaluation"].get("mode")
    assert any(a["status"] == "ai_suggested" for a in sub_fetched["ai_assessments"])
    # A new submission while one is pending is rejected
    pending = api.post(f"{API}/assignments/{first['id']}/submissions", "student", json={"content": "Another submission while the first is awaiting review."})
    assert pending.status_code == 409
    # Validation: empty submission
    other = assignments[1] if len(assignments) > 1 else None
    if other:
        empty = api.post(f"{API}/assignments/{other['id']}/submissions", "student", json={"content": ""})
        assert empty.status_code == 422
    # Other student / mentor cannot review; supervisors can
    assert api.post(f"{API}/submissions/{sub_v1['id']}/review", "student2", json={"decision": "approved"}).status_code == 404
    assert api.post(f"{API}/submissions/{sub_v1['id']}/review", "mentor", json={"decision": "approved"}).status_code == 404
    # Revision request requires notes
    no_notes = api.post(f"{API}/submissions/{sub_v1['id']}/review", "supervisor", json={"decision": "revision_requested"})
    assert no_notes.status_code == 422
    revised = ok(api.post(f"{API}/submissions/{sub_v1['id']}/review", "supervisor", json={"decision": "revision_requested", "notes": "Add measured evidence and a clearer customer segment."}))
    assert revised["status"] == "revision_requested"
    # Student is notified about the review outcome
    notes = ok(api.get(f"{API}/notifications", "student"))
    assert any(n["type"] == "submission_reviewed" for n in notes["items"])
    # Stage still blocked: the latest submission is in revision_requested
    assert api.post(f"{API}/projects/{pid}/stages/1/submit", "student").status_code == 409
    # Resubmission creates v2 and can be approved
    sub_v2 = _submit_assignment(api, first["id"], content=SUBMISSION_TEXT + " Revised with interviewed farmer evidence and segment details.")
    assert sub_v2["version"] == 2
    approved_sub = ok(api.post(f"{API}/submissions/{sub_v2['id']}/review", "supervisor", json={"decision": "approved", "notes": "Well evidenced."}))
    assert approved_sub["status"] == "approved"
    # Reviewing the same submission again fails
    assert api.post(f"{API}/submissions/{sub_v2['id']}/review", "supervisor", json={"decision": "approved"}).status_code == 409
    # Versions are retained
    versions = ok(api.get(f"{API}/assignments/{first['id']}/submissions", "student"))
    assert len(versions) == 2
    # Feedback entry created for the review
    feedback = ok(api.get(f"{API}/projects/{pid}/feedback", "student"))
    assert any(f["feedback_type"] == "revision_request" for f in feedback)
    # Remaining required assignments are submitted and approved
    for a in assignments[1:]:
        s = _submit_assignment(api, a["id"], content=SUBMISSION_TEXT + f" Deliverable for {a['title']}.")
        ok(api.post(f"{API}/submissions/{s['id']}/review", "supervisor", json={"decision": "approved", "notes": "Approved."}))
    # Stage still blocked: milestones are pending
    still_blocked = api.post(f"{API}/projects/{pid}/stages/1/submit", "student")
    assert still_blocked.status_code == 409
    assert still_blocked.json()["detail"]["fields"]["missing_assignments"] == []

    # ---------------------------------------------------------------- milestone lifecycle
    milestones = [m for m in list_milestones(api, pid, "student") if m["stage_number"] == 1]
    assert milestones
    m0 = milestones[0]
    submitted_m = ok(api.post(f"{API}/milestones/{m0['id']}/submit", "student", json={"note": "Concept document attached."}))
    assert submitted_m["status"] == "submitted"
    # Student cannot approve their own milestone
    assert api.post(f"{API}/milestones/{m0['id']}/approve", "student", json={"note": "self"}).status_code == 403
    changed = ok(api.post(f"{API}/milestones/{m0['id']}/request-revision", "supervisor", json={"notes": "Clarify the assumptions section."}))
    assert changed["status"] == "revision_requested"
    ok(api.post(f"{API}/milestones/{m0['id']}/submit", "student", json={"note": "Assumptions clarified."}))
    m0_done = ok(api.post(f"{API}/milestones/{m0['id']}/approve", "supervisor", json={"note": "Approved."}))
    assert m0_done["status"] == "approved"
    for m in milestones[1:]:
        ok(api.post(f"{API}/milestones/{m['id']}/submit", "student", json={"note": "Ready for review."}))
        ok(api.post(f"{API}/milestones/{m['id']}/approve", "supervisor", json={"note": "Approved."}))

    # ---------------------------------------------------------------- stage submit & approve
    submitted_stage = ok(api.post(f"{API}/projects/{pid}/stages/1/submit", "student"))
    assert submitted_stage["status"] == "submitted"
    # Student cannot approve
    assert api.post(f"{API}/projects/{pid}/stages/1/approve", "student", json={"notes": "approve me"}).status_code == 403
    # Mentor cannot approve (no approve permission; unassigned mentor cannot even see the project → 404)
    assert api.post(f"{API}/projects/{pid}/stages/1/approve", "mentor", json={"notes": "approve"}).status_code in (403, 404)
    # Assigned mentor still cannot approve a stage
    ok(api.post(f"{API}/projects/{pid}/mentors", "chancellor", json={"mentor_id": api.tokens["mentor"]["user"]["id"]}), 201)
    assert api.post(f"{API}/projects/{pid}/stages/1/approve", "mentor", json={"notes": "approve"}).status_code == 403
    # Panel member is not on this project → 404
    assert api.post(f"{API}/projects/{pid}/stages/1/approve", "panel", json={"notes": "approve"}).status_code == 404
    result = ok(api.post(f"{API}/projects/{pid}/stages/1/approve", "supervisor", json={"notes": "Stage 1 completed successfully."}))
    assert result["stage"]["status"] == "approved"
    assert result["project"]["current_stage"] == 2
    assert result["project"]["stage_status"] == "active"
    assert result["project"]["progress_percent"] > 0
    stages = project_stages(api, pid)
    assert stages[0]["status"] == "approved" and stages[1]["status"] == "active"
    # Stage 2 template work has been instantiated on approval
    assert len([a for a in list_assignments(api, pid, "student") if a["stage_number"] == 2]) >= 1
    assert len([m for m in list_milestones(api, pid, "student") if m["stage_number"] == 2]) >= 1
    # Approving an already approved stage fails
    assert api.post(f"{API}/projects/{pid}/stages/1/approve", "supervisor", json={"notes": "again"}).status_code == 409
    # Notifications and passport entries recorded
    assert any(n["type"] == "stage_submitted" for n in ok(api.get(f"{API}/notifications", "supervisor"))["items"])
    assert any(n["type"] == "stage_approved" for n in ok(api.get(f"{API}/notifications", "student"))["items"])
    passport = ok(api.get(f"{API}/passport/me", "student"))
    entries = passport["entries"] if isinstance(passport.get("entries"), list) else ok(api.get(f"{API}/passport/me", "student")).get("entries", [])
    assert any(e.get("entry_type") == "stage_completion" for e in (passport.get("entries") or []))
    # Audit log records stage approval
    logs = ok(api.get(f"{API}/admin/audit-logs?action=stage.approved", "admin"))
    assert logs["total"] >= 1


def test_stage_approval_requires_milestone_approval_with_override(api):
    project = create_project(api)
    pid = project["id"]
    # Submit all required assignments and approve them
    for a in [a for a in list_assignments(api, pid, "student") if a["stage_number"] == 1 and a["is_required"]]:
        s = _submit_assignment(api, a["id"])
        ok(api.post(f"{API}/submissions/{s['id']}/review", "supervisor", json={"decision": "approved"}))
    # Submit all milestones but only approve the first one
    milestones = [m for m in list_milestones(api, pid, "student") if m["stage_number"] == 1]
    for m in milestones:
        ok(api.post(f"{API}/milestones/{m['id']}/submit", "student", json={"note": "Submitted."}))
    ok(api.post(f"{API}/milestones/{milestones[0]['id']}/approve", "supervisor", json={"note": "First approved."}))
    stage = ok(api.post(f"{API}/projects/{pid}/stages/1/submit", "student"))
    assert stage["status"] == "submitted"
    # Supervisor cannot force-approve without the override permission
    assert api.post(f"{API}/projects/{pid}/stages/1/approve", "supervisor", json={"notes": "ok", "force": True, "reason": "Students are waiting"}).status_code == 403
    # Normal approval blocked while milestones are unapproved
    blocked = api.post(f"{API}/projects/{pid}/stages/1/approve", "supervisor", json={"notes": "ok"})
    assert blocked.status_code == 409
    assert blocked.json()["detail"]["code"] == "milestones_not_approved"
    # Chancellor has override, but must supply a reason
    no_reason = api.post(f"{API}/projects/{pid}/stages/1/approve", "chancellor", json={"force": True})
    assert no_reason.status_code == 422
    # Chancellor with force + reason succeeds, is audited, and records the override note
    forced = ok(
        api.post(
            f"{API}/projects/{pid}/stages/1/approve",
            "chancellor",
            json={"force": True, "reason": "External deadline requires stage progression.", "notes": "Approved with exception."},
        )
    )
    assert forced["stage"]["status"] == "approved"
    assert "Override" in (forced["stage"].get("decision_notes") or "")
    assert forced["project"]["current_stage"] == 2
    logs = ok(api.get(f"{API}/admin/audit-logs?action=stage.approved", "admin"))
    assert any((item.get("meta") or {}).get("force") is True for item in logs["items"]), logs["items"][:2]


def test_stage_revision_request_cycle(api):
    project = create_project(api)
    pid = project["id"]
    for a in [a for a in list_assignments(api, pid, "student") if a["stage_number"] == 1 and a["is_required"]]:
        s = _submit_assignment(api, a["id"])
        ok(api.post(f"{API}/submissions/{s['id']}/review", "supervisor", json={"decision": "approved"}))
    for m in [m for m in list_milestones(api, pid, "student") if m["stage_number"] == 1]:
        ok(api.post(f"{API}/milestones/{m['id']}/submit", "student", json={"note": "Submitted."}))
        ok(api.post(f"{API}/milestones/{m['id']}/approve", "supervisor", json={"note": "Approved."}))
    ok(api.post(f"{API}/projects/{pid}/stages/1/submit", "student"))
    # Revision requires notes
    assert api.post(f"{API}/projects/{pid}/stages/1/request-revision", "supervisor", json={"notes": ""}).status_code == 422
    revised = ok(api.post(f"{API}/projects/{pid}/stages/1/request-revision", "supervisor", json={"notes": "Add a clearer competitor comparison."}))
    assert revised["status"] == "revision_requested"
    detail = project_detail(api, pid, "student")
    assert detail["stage_status"] == "revision_requested"
    # Revision feedback visible to the team
    feedback = ok(api.get(f"{API}/projects/{pid}/feedback", "student"))
    assert any(f["feedback_type"] == "revision_request" for f in feedback)
    # Student resubmits after revision (requirements still valid)
    again = ok(api.post(f"{API}/projects/{pid}/stages/1/submit", "student"))
    assert again["status"] == "submitted"
    approved = ok(api.post(f"{API}/projects/{pid}/stages/1/approve", "supervisor", json={"notes": "Now complete."}))
    assert approved["stage"]["status"] == "approved"


def test_customize_stage_add_milestones_and_assignments(api):
    project = create_project(api)
    pid = project["id"]
    # Students cannot customize
    assert api.post(f"{API}/projects/{pid}/stages/1/customize", "student", json={"custom_requirements": ["Extra"]}).status_code == 403
    # Supervisor customises stage 1 and adds a custom milestone
    res = ok(
        api.post(
            f"{API}/projects/{pid}/stages/1/customize",
            "supervisor",
            json={
                "custom_requirements": ["Attach a signed letter from a partner cooperative"],
                "add_milestone": {"title": "Partner cooperative letter secured", "description": "Signed letter of intent from one cooperative."},
            },
        )
    )
    assert "Attach a signed letter from a partner cooperative" in res["stage"]["custom_requirements"]
    custom_milestone = res["milestone"]
    assert custom_milestone and custom_milestone["is_custom"] is True
    # Custom assignment added by supervisor
    added = ok(
        api.post(
            f"{API}/projects/{pid}/assignments",
            "supervisor",
            json={"stage_number": 1, "title": "Farmer interview synthesis", "description": "Summarise 10 farmer interviews.", "is_required": True},
        ),
        201,
    )
    assert added["stage_number"] == 1 and added["is_required"] is True
    # Students cannot add assignments
    assert api.post(f"{API}/projects/{pid}/assignments", "student", json={"title": "Self-added"}).status_code == 403
    # Complete everything for stage 1 including the custom items
    for a in [a for a in list_assignments(api, pid, "student") if a["stage_number"] == 1 and a["is_required"]]:
        s = _submit_assignment(api, a["id"], content=SUBMISSION_TEXT + f" ({a['title']})")
        ok(api.post(f"{API}/submissions/{s['id']}/review", "supervisor", json={"decision": "approved"}))
    ms = [m for m in list_milestones(api, pid, "student") if m["stage_number"] == 1]
    assert any(m["id"] == custom_milestone["id"] for m in ms)
    for m in ms:
        ok(api.post(f"{API}/milestones/{m['id']}/submit", "student", json={"note": "Done."}))
        ok(api.post(f"{API}/milestones/{m['id']}/approve", "supervisor", json={"note": "Approved."}))
    stage = ok(api.post(f"{API}/projects/{pid}/stages/1/submit", "student"))
    assert stage["status"] == "submitted"
    approved = ok(api.post(f"{API}/projects/{pid}/stages/1/approve", "supervisor", json={"notes": "Approved."}))
    assert approved["project"]["current_stage"] == 2
    # Passport recorded a verified stage-completion entry for stage 1
    passport = ok(api.get(f"{API}/passport/me", "student"))
    assert any(e["entry_type"] == "stage_completion" and e.get("stage_number") == 1 for e in passport.get("entries", []))


def test_reopen_approved_stage_and_reapprove(api):
    project = create_project(api)
    pid = project["id"]
    complete_stage(api, pid, 1)
    assert project_detail(api, pid, "student")["current_stage"] == 2
    # Only staff with approve permission can reopen
    assert api.post(f"{API}/projects/{pid}/stages/1/reopen", "student", json={"notes": "please"}).status_code == 403
    reopened = ok(api.post(f"{API}/projects/{pid}/stages/1/reopen", "chancellor", json={"notes": "Assessment panel found a gap in the problem evidence."}))
    reopened_stage = reopened.get("stage") or reopened
    assert reopened_stage["status"] == "revision_requested"
    proj = reopened.get("project") or project_detail(api, pid, "student")
    assert proj["current_stage"] == 1
    # Student can resubmit the reopened stage (requirements are still satisfied)
    resubmitted = ok(api.post(f"{API}/projects/{pid}/stages/1/submit", "student"))
    assert resubmitted["status"] == "submitted"
    approved = ok(api.post(f"{API}/projects/{pid}/stages/1/approve", "supervisor", json={"notes": "Re-approved after revision."}))
    assert approved["project"]["current_stage"] == 2
    # Reopen non-approved stage fails
    assert api.post(f"{API}/projects/{pid}/stages/2/reopen", "chancellor", json={"notes": "nope"}).status_code == 409


def test_ten_stage_journey_completes_project(api):
    """Acceptance: a student can progress through all ten stages to project completion."""
    project = create_project(api)
    pid = project["id"]
    for stage_number in range(1, 11):
        result = complete_stage(api, pid, stage_number)
        assert result["status"] == "approved"
        detail = project_detail(api, pid, "student")
        if stage_number < 10:
            assert detail["status"] == "active"
            assert detail["current_stage"] == stage_number + 1
    final = project_detail(api, pid, "student")
    assert final["status"] == "completed"
    assert final["progress_percent"] == 100 or final["progress_percent"] == 100.0
    assert final["stages_summary"]["approved"] == 10
    assert final["completed_at"] is not None
    # Completed project blocks further stage submissions and new submissions
    stages = project_stages(api, pid)
    assert all(s["status"] == "approved" for s in stages)
    assert api.post(f"{API}/projects/{pid}/stages/10/submit", "student").status_code == 409
    # Passport contains verified stage-completion entries for all ten stages
    passport = ok(api.get(f"{API}/passport/me", "student"))
    stage_entries = [e for e in passport["entries"] if e["entry_type"] == "stage_completion"]
    # seeded project may also have entries (none approved), so exactly 10 for this student
    assert len(stage_entries) == 10
    assert all(e["verified"] is True for e in stage_entries)
    # Supervisors and chancellors were notified of completion
    assert any(n["type"] == "project_completed" for n in ok(api.get(f"{API}/notifications", "supervisor"))["items"])
    assert any(n["type"] == "project_completed" for n in ok(api.get(f"{API}/notifications", "chancellor"))["items"])
