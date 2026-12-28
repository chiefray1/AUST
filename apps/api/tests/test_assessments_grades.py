"""Acceptance scenarios: rubrics, assessment submission/approval, AI-suggestion guard,
grade computation, moderation, publication, appeals and semester locking."""

from __future__ import annotations

from conftest import API, ok
from helpers import (
    SUBMISSION_TEXT,
    complete_stage,
    create_project,
    list_assignments,
    list_milestones,
    project_detail,
)

ALL_CRITERIA = [
    ("originality", 10),
    ("research", 15),
    ("business_model", 10),
    ("product_design", 20),
    ("prototype", 15),
    ("testing", 10),
    ("progress", 10),
    ("presentation", 10),
]


def _scores(value=80.0, criteria=None):
    return [{"criterion_key": k, "score": value, "comment": f"Assessed {k} at {value}%."} for k, _ in (criteria or ALL_CRITERIA)]


def _submit_assignments(api, pid, stage_number=1, who="student"):
    subs = []
    for a in [a for a in list_assignments(api, pid, who) if a["stage_number"] == stage_number and a["is_active"] and a["is_required"]]:
        if a.get("latest_submission") is None:
            s = ok(api.post(f"{API}/assignments/{a['id']}/submissions", who, json={"content": SUBMISSION_TEXT + f" ({a['title']})"}), 201)
            subs.append(s)
    return subs


def _make_current_semester(api, admin="admin"):
    sessions = ok(api.get(f"{API}/university/sessions", admin))
    session = next(s for s in sessions if s["is_current"])
    semesters = ok(api.get(f"{API}/university/semesters?session_id={session['id']}", admin))
    semester = next(m for m in semesters if m["is_current"])
    return session, semester


def test_rubric_and_grade_scale_configuration(api):
    # Every authenticated user can read the active rubric and grade scale
    rubric = ok(api.get(f"{API}/rubrics", "student"))[0]
    expected = {k: w for k, w in ALL_CRITERIA}
    assert {c["key"]: c["weight"] for c in rubric["criteria"]} == expected
    assert sum(c["weight"] for c in rubric["criteria"]) == 100
    assert rubric["is_active"] is True
    scale = ok(api.get(f"{API}/grade-scale", "student"))
    assert [b["letter"] for b in scale["bands"]] == ["F", "E", "D", "C", "B", "A"] or {b["letter"] for b in scale["bands"]} == {"A", "B", "C", "D", "E", "F"}

    # Students and supervisors cannot manage rubrics or the grade scale
    payload = {"name": "Custom Rubric v2", "criteria": [{"key": "alpha", "name": "Alpha", "weight": 50}, {"key": "beta", "name": "Beta", "weight": 50}]}
    assert api.post(f"{API}/rubrics", "student", json=payload).status_code == 403
    assert api.post(f"{API}/rubrics", "supervisor", json=payload).status_code == 403
    assert api.put(f"{API}/grade-scale", "student", json={"bands": [{"letter": "A", "min_percentage": 70, "max_percentage": 100, "grade_point": 5}]}).status_code == 403

    # Validation: weights must sum to 100; keys must be unique
    bad = api.post(f"{API}/rubrics", "chancellor", json={"name": "Bad Weight", "criteria": [{"key": "alpha", "name": "Alpha", "weight": 60}]})
    assert bad.status_code == 422 and bad.json()["detail"]["code"] == "invalid_weights"
    dup = api.post(
        f"{API}/rubrics", "chancellor",
        json={"name": "Dup Keys", "criteria": [{"key": "alpha", "name": "Alpha", "weight": 50}, {"key": "alpha", "name": "Again", "weight": 50}]},
    )
    assert dup.status_code == 422 and dup.json()["detail"]["code"] == "duplicate_criterion_key"

    created = ok(
        api.post(
            f"{API}/rubrics",
            "chancellor",
            json={
                "name": "Custom Rubric v2",
                "description": "Two-criterion pilot rubric",
                "criteria": [
                    {"key": "alpha", "name": "Alpha", "weight": 40, "stage_numbers": [1, 2]},
                    {"key": "beta", "name": "Beta", "weight": 60, "stage_numbers": [3]},
                ],
            },
        ),
        201,
    )
    assert created["version"] == rubric["version"] + 1
    assert created["is_active"] is False and [c["key"] for c in created["criteria"]] == ["alpha", "beta"]
    # Non-active rubric can be edited; editing the active rubric is forbidden
    renamed = ok(api.patch(f"{API}/rubrics/{created['id']}", "chancellor", json={"description": "Updated description"}))
    assert renamed["description"] == "Updated description"
    assert api.patch(f"{API}/rubrics/{rubric['id']}", "chancellor", json={"name": "Hack"}).status_code == 409
    # Activate: only one rubric active at a time, students see only the active one
    active = ok(api.post(f"{API}/rubrics/{created['id']}/activate", "chancellor"))
    assert active["is_active"] is True
    student_rubrics = ok(api.get(f"{API}/rubrics", "student"))
    assert [r["id"] for r in student_rubrics] == [created["id"]]
    assert api.patch(f"{API}/rubrics/{created['id']}", "chancellor", json={"name": "Should fail"}).status_code == 409
    # Staff with approval rights can see the full version history
    all_rubrics = ok(api.get(f"{API}/rubrics", "chancellor"))
    assert len(all_rubrics) == 2

    # Grade scale validation
    overlap = api.put(
        f"{API}/grade-scale", "chancellor",
        json={"bands": [
            {"letter": "A", "min_percentage": 60, "max_percentage": 100, "grade_point": 5},
            {"letter": "B", "min_percentage": 50, "max_percentage": 65, "grade_point": 4},
        ]},
    )
    assert overlap.status_code == 422 and overlap.json()["detail"]["code"] == "overlapping_bands"
    inverted = api.put(f"{API}/grade-scale", "chancellor", json={"bands": [{"letter": "A", "min_percentage": 80, "max_percentage": 70, "grade_point": 5}]})
    assert inverted.status_code == 422 and inverted.json()["detail"]["code"] == "invalid_band"
    new_bands = [
        {"letter": "A", "min_percentage": 70, "max_percentage": 100, "grade_point": 5.0, "name": "Excellent"},
        {"letter": "B", "min_percentage": 60, "max_percentage": 69.99, "grade_point": 4.0},
        {"letter": "C", "min_percentage": 50, "max_percentage": 59.99, "grade_point": 3.0},
        {"letter": "F", "min_percentage": 0, "max_percentage": 49.99, "grade_point": 0.0},
    ]
    updated = ok(api.put(f"{API}/grade-scale", "chancellor", json={"bands": new_bands}))
    letters = {b["letter"] for b in updated["bands"]}
    assert letters == {"A", "B", "C", "F"}
    assert next(b for b in updated["bands"] if b["letter"] == "A")["name"] == "Excellent"
    logs = ok(api.get(f"{API}/admin/audit-logs?action=assessment.", "admin"))
    assert logs["total"] >= 4


def test_assessment_grade_lifecycle_moderation_and_appeals(api):
    project = create_project(api)
    pid = project["id"]
    student_id = api.tokens["student"]["user"]["id"]
    subs = _submit_assignments(api, pid)
    assert len(subs) == 2
    sub1, sub2 = subs

    # ---------------------------------------------------------------- AI suggestions are advisory only
    assessments = ok(api.get(f"{API}/projects/{pid}/assessments", "supervisor"))
    ai_items = [a for a in assessments if a["assessor_type"] == "ai"]
    assert len(ai_items) >= 2 and all(a["status"] == "ai_suggested" for a in ai_items)
    ai_id = ai_items[0]["id"]
    edit_ai = api.patch(f"{API}/assessments/{ai_id}", "supervisor", json={"comments": "making it official"})
    assert edit_ai.status_code == 409 and edit_ai.json()["detail"]["code"] == "ai_suggestion_not_editable"
    approve_ai = api.post(f"{API}/assessments/{ai_id}/approve", "chancellor")
    assert approve_ai.status_code == 409 and approve_ai.json()["detail"]["code"] == "ai_suggestion_cannot_be_approved"
    assert api.post(f"{API}/assessments/{ai_id}/reject", "chancellor", json={"reason": "nope"}).status_code == 409
    # Students cannot view the assessment workspace or submit assessments
    assert api.get(f"{API}/projects/{pid}/assessments", "student").status_code == 403
    assert api.post(f"{API}/submissions/{sub1['id']}/assessments", "student", json={"scores": _scores()}).status_code == 403
    assert api.post(f"{API}/submissions/{sub1['id']}/assessments", "mentor", json={"scores": _scores()}).status_code == 404

    # ---------------------------------------------------------------- supervisor assessment
    bad_criteria = api.post(
        f"{API}/submissions/{sub1['id']}/assessments", "supervisor",
        json={"scores": [{"criterion_key": "not_a_criterion", "score": 10}]},
    )
    assert bad_criteria.status_code == 422 and bad_criteria.json()["detail"]["code"] == "unknown_criteria"
    empty_scores = api.post(f"{API}/submissions/{sub1['id']}/assessments", "supervisor", json={"scores": []})
    assert empty_scores.status_code == 422
    a1 = ok(
        api.post(
            f"{API}/submissions/{sub1['id']}/assessments",
            "supervisor",
            json={
                "scores": _scores(80.0),
                "strengths": "Clear problem framing and strong evidence.",
                "weaknesses": "Pricing assumptions need validation.",
                "recommendations": "Run five more interviews with cooperative treasurers.",
                "comments": "Solid stage-1 deliverable.",
            },
        ),
        201,
    )
    assert a1["assessor_type"] == "supervisor" and a1["status"] == "submitted"
    assert a1["percentage"] == 80.0 and a1["total_score"] == 80.0 and a1["letter_grade"] == "A"
    assert a1["assessor"]["id"] == api.tokens["supervisor"]["user"]["id"]
    assert {s["criterion_key"] for s in a1["scores"]} == {k for k, _ in ALL_CRITERIA}
    assert a1["approved_at"] is None
    # The assessor may edit while provisional
    edited = ok(api.patch(f"{API}/assessments/{a1['id']}", "supervisor", json={"comments": "Solid stage-1 deliverable (edited)."}))
    assert edited["comments"].endswith("(edited).") and edited["percentage"] == 80.0
    # Another staff member cannot edit someone else's provisional assessment
    assert api.patch(f"{API}/assessments/{a1['id']}", "chancellor", json={"comments": "not mine"}).status_code == 403
    # The submission moved to under_review
    sub_after = ok(api.get(f"{API}/submissions/{sub1['id']}", "student"))
    assert sub_after["status"] == "under_review"
    assert any(a["id"] == a1["id"] for a in sub_after["ai_assessments"])

    # Second submission: supervisor assessment rejected by chancellor
    a2 = ok(api.post(f"{API}/submissions/{sub2['id']}/assessments", "supervisor", json={"scores": _scores(50.0, ALL_CRITERIA[:2])}), 201)
    assert a2["percentage"] == 50.0 and a2["status"] == "submitted"
    rejected = ok(api.post(f"{API}/assessments/{a2['id']}/reject", "chancellor", json={"reason": "Please score every criterion and add evidence-based comments."}))
    assert rejected["status"] == "rejected"
    assert any(n["type"] == "assessment_rejected" for n in ok(api.get(f"{API}/notifications", "supervisor"))["items"])
    assert api.post(f"{API}/assessments/{a2['id']}/approve", "chancellor").status_code == 409

    # ---------------------------------------------------------------- grade computation before & after approval
    assert api.post(f"{API}/projects/{pid}/grades/compute", "student").status_code == 403
    assert api.post(f"{API}/projects/{pid}/grades/compute", "mentor").status_code in (403, 404)
    draft_before = ok(api.post(f"{API}/projects/{pid}/grades/compute", "chancellor"))
    assert len(draft_before["grades"]) == 1
    g0 = draft_before["grades"][0]
    assert g0["student_id"] == student_id and g0["status"] == "draft"
    assert g0["completeness"] < 100.0  # only progress auto-fill, no approved assessments yet
    incomplete = api.post(f"{API}/grades/{g0['id']}/approve", "chancellor")
    assert incomplete.status_code == 409 and incomplete.json()["detail"]["code"] == "grade_incomplete"

    # Approve the supervisor assessment → provisional becomes official evidence for the draft grade
    assert api.post(f"{API}/assessments/{a1['id']}/approve", "student").status_code == 403
    approved_a1 = ok(api.post(f"{API}/assessments/{a1['id']}/approve", "chancellor"))
    assert approved_a1["status"] == "approved" and approved_a1["approved_by"]
    assert api.patch(f"{API}/assessments/{a1['id']}", "supervisor", json={"comments": "late edit"}).status_code == 409
    assert api.post(f"{API}/assessments/{a1['id']}/approve", "chancellor").status_code == 409

    recomputed = ok(api.post(f"{API}/projects/{pid}/grades/compute", "chancellor"))
    g = recomputed["grades"][0]
    assert g["id"] == g0["id"]  # draft grade updated in place, not duplicated
    assert g["percentage"] == 80.0 and g["total_score"] == 80.0 and g["letter_grade"] == "A" and g["grade_point"] == 5.0
    assert g["completeness"] == 100.0
    assert set(g["computed_from"]["criteria"].keys()) == {k for k, _ in ALL_CRITERIA}
    assert g["computed_from"]["assessments_used"]["originality"] == [a1["id"]]
    assert g["computed_from"]["criteria"]["originality"]["score"] == 80.0
    assert g["computed_from"]["criteria"]["originality"]["weight"] == 10.0

    # Only draft grades can be approved; publication requires approval
    assert ok(api.get(f"{API}/grades/mine", "student")) == []
    approved_g = ok(api.post(f"{API}/grades/{g['id']}/approve", "chancellor"))
    assert approved_g["status"] == "approved" and approved_g["approved_by"]
    assert api.post(f"{API}/grades/{g['id']}/approve", "chancellor").status_code == 409
    # Appeals are only possible once a grade is published
    early = api.post(f"{API}/grades/{g['id']}/appeals", "student", json={"reason": "I believe my score is too low."})
    assert early.status_code == 409 and early.json()["detail"]["code"] == "grade_not_published"
    # Student still cannot see unpublished grades
    assert ok(api.get(f"{API}/grades/mine", "student")) == []
    # Supervisor cannot publish; faculty/chancellor can
    assert api.post(f"{API}/grades/{g['id']}/publish", "supervisor").status_code == 403
    published = ok(api.post(f"{API}/grades/{g['id']}/publish", "chancellor"))
    assert published["status"] == "published" and published["published_at"]
    assert api.post(f"{API}/grades/{g['id']}/publish", "chancellor").status_code == 409
    mine = ok(api.get(f"{API}/grades/mine", "student"))
    assert len(mine) == 1 and mine[0]["id"] == g["id"] and mine[0]["percentage"] == 80.0
    assert ok(api.get(f"{API}/grades/mine", "student2")) == []
    assert any(n["type"] == "grade_published" for n in ok(api.get(f"{API}/notifications", "student"))["items"])
    # Recomputing after publication skips the published grade (no silent overwrite)
    again = ok(api.post(f"{API}/projects/{pid}/grades/compute", "chancellor"))
    assert again["grades"] == [] and again["skipped"][0]["reason"] == "grade_published"
    # Staff grade listing + access control
    assert api.get(f"{API}/grades", "student").status_code == 403
    listed = ok(api.get(f"{API}/grades?project_id={pid}&status=published", "chancellor"))
    assert listed["total"] == 1 and listed["items"][0]["id"] == g["id"]

    # ---------------------------------------------------------------- moderation with audit trail
    assert api.post(f"{API}/grades/{g['id']}/moderate", "student", json={"new_percentage": 95, "reason": "please"}).status_code == 403
    assert api.post(f"{API}/grades/{g['id']}/moderate", "supervisor", json={"new_percentage": 95, "reason": "please"}).status_code == 403
    assert api.post(f"{API}/grades/{g['id']}/moderate", "chancellor", json={"new_percentage": 90, "reason": "no"}).status_code == 422
    moderated = ok(api.post(f"{API}/grades/{g['id']}/moderate", "chancellor", json={"new_percentage": 88.5, "reason": "Second examiner review confirmed stronger research evidence."}))
    assert moderated["percentage"] == 88.5 and moderated["letter_grade"] == "A"
    assert moderated["moderations"][0]["previous_percentage"] == 80.0 and moderated["moderations"][0]["new_percentage"] == 88.5
    assert moderated["status"] == "published"
    assert any(n["type"] == "grade_updated" for n in ok(api.get(f"{API}/notifications", "student"))["items"])
    assert ok(api.get(f"{API}/grades/mine", "student"))[0]["percentage"] == 88.5

    # ---------------------------------------------------------------- appeals workflow
    short = api.post(f"{API}/grades/{g['id']}/appeals", "student", json={"reason": "too low"})
    assert short.status_code == 422
    assert api.post(f"{API}/grades/{g['id']}/appeals", "student2", json={"reason": "Not my grade but trying anyway."}).status_code == 404
    appeal = ok(
        api.post(
            f"{API}/grades/{g['id']}/appeals",
            "student",
            json={"reason": "The prototype testing evidence in stage 3 was not fully counted.", "evidence": ["evidence-link-1"]},
        ),
        201,
    )
    assert appeal["status"] == "submitted" and appeal["grade"]["id"] == g["id"]
    dup_appeal = api.post(f"{API}/grades/{g['id']}/appeals", "student", json={"reason": "Second appeal while the first is still open."})
    assert dup_appeal.status_code == 409 and dup_appeal.json()["detail"]["code"] == "appeal_already_open"
    assert api.get(f"{API}/appeals", "student").status_code == 403
    assert api.get(f"{API}/appeals", "supervisor").status_code == 403
    appeals = ok(api.get(f"{API}/appeals?status=submitted", "chancellor"))
    assert appeals["total"] == 1 and appeals["items"][0]["id"] == appeal["id"]
    assert any(n["type"] == "grade_appeal_submitted" for n in ok(api.get(f"{API}/notifications", "chancellor"))["items"])
    # Only the chancellor (appeals manager) resolves; resolution needs a reason and valid decision
    assert api.post(f"{API}/appeals/{appeal['id']}/resolve", "supervisor", json={"decision": "accepted", "resolution": "ok"}).status_code == 403
    assert api.post(f"{API}/appeals/{appeal['id']}/resolve", "chancellor", json={"decision": "maybe", "resolution": "Invalid decision"}).status_code == 422
    resolved = ok(
        api.post(
            f"{API}/appeals/{appeal['id']}/resolve",
            "chancellor",
            json={"decision": "accepted", "resolution": "Re-marked testing evidence and adjusted the grade.", "new_percentage": 92.0},
        )
    )
    assert resolved["status"] == "accepted" and resolved["resolved_by"] == api.tokens["chancellor"]["user"]["id"]
    assert ok(api.get(f"{API}/grades/mine", "student"))[0]["percentage"] == 92.0
    assert any(n["type"] == "grade_appeal_resolved" for n in ok(api.get(f"{API}/notifications", "student"))["items"])
    assert api.post(f"{API}/appeals/{appeal['id']}/resolve", "chancellor", json={"decision": "rejected", "resolution": "Already resolved"}).status_code == 409

    # Significant actions are all in the audit log
    for action in (
        "assessment.submitted", "assessment.approved", "assessment.rejected", "grades.computed",
        "grade.approved", "grade.published", "grade.moderated", "grade.appeal_submitted", "grade.appeal_resolved",
    ):
        logs = ok(api.get(f"{API}/admin/audit-logs?action={action}", "admin"))
        assert logs["total"] >= 1, action


def test_semester_lock_freezes_grades_until_unlocked(api):
    session, semester = _make_current_semester(api)
    assert session["is_current"] is True and semester["is_current"] is True and semester["is_locked"] is False
    project = create_project(api)
    pid = project["id"]
    subs = _submit_assignments(api, pid)
    a1 = ok(api.post(f"{API}/submissions/{subs[0]['id']}/assessments", "supervisor", json={"scores": _scores(75.0)}), 201)
    ok(api.post(f"{API}/assessments/{a1['id']}/approve", "chancellor"))
    computed = ok(api.post(f"{API}/projects/{pid}/grades/compute", "chancellor"))
    g = computed["grades"][0]
    assert g["semester_id"] == semester["id"] and g["academic_session_id"] == session["id"]
    assert g["semester"] == semester["name"]
    ok(api.post(f"{API}/grades/{g['id']}/approve", "chancellor"))
    ok(api.post(f"{API}/grades/{g['id']}/publish", "chancellor"))

    # Only administrators can lock/unlock
    assert api.post(f"{API}/university/semesters/{semester['id']}/lock", "chancellor").status_code == 403
    assert api.post(f"{API}/university/semesters/{semester['id']}/lock", "supervisor").status_code == 403
    locked = ok(api.post(f"{API}/university/semesters/{semester['id']}/lock", "admin"))
    assert locked["is_locked"] is True and locked["grades_locked"] == 1 and locked["locked_at"]
    assert api.post(f"{API}/university/semesters/{semester['id']}/lock", "admin").status_code == 409
    assert api.patch(f"{API}/university/semesters/{semester['id']}", "admin", json={"name": "Renamed"}).status_code == 409

    # Published grades in the locked semester are frozen
    mine = ok(api.get(f"{API}/grades/mine", "student"))
    assert mine[0]["status"] == "locked" and len(mine) == 1
    locked_grade = ok(api.get(f"{API}/grades?project_id={pid}", "chancellor"))["items"][0]
    assert locked_grade["status"] == "locked" and locked_grade["locked_at"]
    # Assessment and grade mutations are rejected while the current semester is locked
    blocked_cases = [
        ("post", f"{API}/projects/{pid}/grades/compute", "chancellor", None),
        ("post", f"{API}/grades/{g['id']}/moderate", "chancellor", {"new_percentage": 85, "reason": "Trying to change a locked grade."}),
        ("post", f"{API}/submissions/{subs[1]['id']}/assessments", "supervisor", {"scores": _scores(70.0)}),
        ("post", f"{API}/assessments/{a1['id']}/reject", "chancellor", {"reason": "too late"}),
    ]
    for method, url, who, body in blocked_cases:
        resp = getattr(api, method)(url, who, **({"json": body} if body is not None else {}))
        assert resp.status_code == 409, f"{url}: {resp.status_code} {resp.text[:200]}"
        assert resp.json()["detail"]["code"] == "semester_locked", resp.text[:200]

    # Appeals remain possible on locked grades, and a successful appeal cannot mutate a locked grade
    appeal = ok(api.post(f"{API}/grades/{g['id']}/appeals", "student", json={"reason": "The testing evidence was underscored in my view."}), 201)
    locked_change = api.post(
        f"{API}/appeals/{appeal['id']}/resolve", "chancellor",
        json={"decision": "accepted", "resolution": "Raise to 85 after review.", "new_percentage": 85},
    )
    assert locked_change.status_code == 409 and locked_change.json()["detail"]["code"] == "grade_locked"
    # The appeal can still be resolved without altering the frozen numeric grade
    resolved = ok(
        api.post(
            f"{API}/appeals/{appeal['id']}/resolve", "chancellor",
            json={"decision": "rejected", "resolution": "Reviewed by the panel; the original grade stands."},
        )
    )
    assert resolved["status"] == "rejected"
    assert ok(api.get(f"{API}/grades/mine", "student"))[0]["percentage"] == 75.0

    # Unlock restores published status and re-enables moderation
    unlocked = ok(api.post(f"{API}/university/semesters/{semester['id']}/unlock", "admin"))
    assert unlocked["is_locked"] is False and unlocked["grades_unlocked"] == 1
    assert api.post(f"{API}/university/semesters/{semester['id']}/unlock", "admin").status_code == 409
    assert ok(api.get(f"{API}/grades/mine", "student"))[0]["status"] == "published"
    moderated = ok(api.post(f"{API}/grades/{g['id']}/moderate", "chancellor", json={"new_percentage": 86, "reason": "Post-unlock moderation after review."}))
    assert moderated["percentage"] == 86.0 and moderated["status"] == "published"
    logs = ok(api.get(f"{API}/admin/audit-logs?action=org.semester_", "admin"))
    assert logs["total"] >= 2
    actions = {item["action"] for item in logs["items"]}
    assert {"org.semester_locked", "org.semester_unlocked"} <= actions


def test_panel_gets_access_from_stage_eight_and_submits_panel_assessment(api):
    project = create_project(api)
    pid = project["id"]
    # Panel cannot see early-stage projects
    assert api.get(f"{API}/projects/{pid}", "panel").status_code == 404
    assert api.get(f"{API}/projects/{pid}/assessments", "panel").status_code == 404
    # Advance through stages 1-7 to reach stage 8
    for stage_number in range(1, 8):
        complete_stage(api, pid, stage_number)
    detail = project_detail(api, pid, "student")
    assert detail["current_stage"] == 8 and detail["status"] == "active"
    # Panel now sees the project and its assessments/submissions
    panel_detail = project_detail(api, pid, "panel")
    assert panel_detail["id"] == pid
    assert panel_detail["viewer"]["can_grade"] is True
    assert panel_detail["viewer"]["can_review"] is True
    subs = _submit_assignments(api, pid, stage_number=8)
    assert subs, "stage 8 should have at least one required assignment"

    # Panel submits a panel assessment; supervisors are notified for approval
    pa = ok(api.post(f"{API}/submissions/{subs[0]['id']}/assessments", "panel", json={"scores": _scores(85.0), "comments": "Panel review of the business model."}), 201)
    assert pa["assessor_type"] == "panel" and pa["status"] == "submitted" and pa["percentage"] == 85.0
    assert any(n["type"] == "assessment_submitted" for n in ok(api.get(f"{API}/notifications", "supervisor"))["items"])
    # Panel assessment requires approval (it stays provisional until then and is not counted in grades)
    draft = ok(api.post(f"{API}/projects/{pid}/grades/compute", "chancellor"))["grades"][0]
    used = draft["computed_from"].get("assessments_used") or {}
    assert pa["id"] not in [aid for ids in used.values() for aid in ids]
    approved = ok(api.post(f"{API}/assessments/{pa['id']}/approve", "supervisor"))
    assert approved["status"] == "approved"
    recomputed = ok(api.post(f"{API}/projects/{pid}/grades/compute", "chancellor"))["grades"][0]
    assert pa["id"] in recomputed["computed_from"]["assessments_used"].get("originality", [])
    assert recomputed["computed_from"]["criteria"]["originality"]["score"] == 85.0
