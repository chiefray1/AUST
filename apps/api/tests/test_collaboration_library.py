"""Acceptance scenarios: collaboration (discussions, threads, mentorship, contributions) and the knowledge library."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from conftest import API, DEMO_USERS, ok
from helpers import create_project, upload_document


def _future(days: int = 3, hour: int = 10) -> str:
    dt = (datetime.now(timezone.utc) + timedelta(days=days)).replace(hour=hour, minute=0, second=0, microsecond=0)
    return dt.isoformat()


def _assign_mentor(api, pid):
    mentor_id = api.tokens["mentor"]["user"]["id"]
    ok(api.post(f"{API}/projects/{pid}/mentors", "chancellor", json={"mentor_id": mentor_id}), 201)
    return mentor_id


def test_project_discussions_and_permissions(api):
    project = create_project(api)
    pid = project["id"]
    _assign_mentor(api, pid)

    # Student starts a discussion; supervisor and mentor reply; nested reply supported
    root = ok(api.post(f"{API}/projects/{pid}/discussions", "student", json={"body": "Should we validate pricing with cooperatives before the pilot?"}), 201)
    assert root["parent_id"] is None and root["author"]["email"] == DEMO_USERS["student"]
    reply = ok(api.post(f"{API}/projects/{pid}/discussions", "supervisor", json={"body": "Yes, run five interviews first.", "parent_id": root["id"]}), 201)
    assert reply["parent_id"] == root["id"]
    ok(api.post(f"{API}/projects/{pid}/discussions", "mentor", json={"body": "I can introduce two cooperative treasurers."}), 201)

    # Invalid parent (not on this project) is rejected
    other_project = create_project(api, title="Campus Recycling Marketplace")
    other_post = ok(api.post(f"{API}/projects/{other_project['id']}/discussions", "student", json={"body": "Unrelated project thread."}), 201)
    bad_parent = api.post(f"{API}/projects/{pid}/discussions", "student", json={"body": "Cross-project reply attempt.", "parent_id": other_post["id"]})
    assert bad_parent.status_code == 422 and bad_parent.json()["detail"]["code"] == "invalid_parent"

    # Non-participants cannot see or post
    assert api.get(f"{API}/projects/{pid}/discussions", "student2").status_code == 404
    assert api.post(f"{API}/projects/{pid}/discussions", "student2", json={"body": "Sneaking in."}).status_code == 404
    assert api.post(f"{API}/projects/{pid}/discussions", "panel", json={"body": "Panel joins early."}).status_code == 404

    listed = ok(api.get(f"{API}/projects/{pid}/discussions", "student"))
    assert [d["id"] for d in listed][:2] == [root["id"], reply["id"]]
    assert len(listed) == 3
    # Notifications went to project members/supervisor/mentor (not the author)
    notes = ok(api.get(f"{API}/notifications", "supervisor"))["items"]
    assert any(n["type"] == "discussion_posted" and n["data"]["project_id"] == pid for n in notes)
    mentor_notes = ok(api.get(f"{API}/notifications", "mentor"))["items"]
    assert any(n["type"] == "discussion_posted" for n in mentor_notes)

    # Authors and moderators can delete; unrelated students cannot
    assert api.delete(f"{API}/discussions/{reply['id']}", "student2").status_code == 404
    assert api.delete(f"{API}/discussions/{reply['id']}", "student").status_code == 403
    follow_up = ok(api.post(f"{API}/projects/{pid}/discussions", "student", json={"body": "Follow-up question about timelines."}), 201)
    ok(api.delete(f"{API}/discussions/{reply['id']}", "supervisor"))
    ok(api.delete(f"{API}/discussions/{follow_up['id']}", "supervisor"))
    ok(api.delete(f"{API}/discussions/{root['id']}", "student"))
    remaining = ok(api.get(f"{API}/projects/{pid}/discussions", "mentor"))
    assert len(remaining) == 1
    logs = ok(api.get(f"{API}/admin/audit-logs?action=discussion.", "admin"))
    assert logs["total"] >= 6


def test_message_threads_read_tracking_and_document_attachments(api):
    project = create_project(api)
    pid = project["id"]
    mentor_id = _assign_mentor(api, pid)
    supervisor_id = api.tokens["supervisor"]["user"]["id"]
    student2_id = api.tokens["student2"]["user"]["id"]
    student_id = api.tokens["student"]["user"]["id"]

    doc = upload_document(api, "student", pid, filename="interview-notes.txt", content=b"Interview notes from five cooperative treasurers.")
    private_doc = upload_document(api, "student2", None, visibility="private", filename="private.txt")

    # A student cannot start a thread without a project
    no_project = api.post(f"{API}/threads", "student", json={"subject": "Question", "participant_ids": [supervisor_id], "body": "Hello"})
    assert no_project.status_code == 422 and no_project.json()["detail"]["code"] == "project_required"
    # Must add at least one other participant
    alone = api.post(f"{API}/threads", "student", json={"subject": "Talking to myself", "project_id": pid, "participant_ids": []})
    assert alone.status_code == 422 and alone.json()["detail"]["code"] == "participants_required"
    # Participants must be able to access the project (student2 cannot) and be active
    intruder = api.post(f"{API}/threads", "student", json={"subject": "Project sync", "project_id": pid, "participant_ids": [student2_id]})
    assert intruder.status_code == 422 and intruder.json()["detail"]["code"] == "participant_no_project_access"
    # Inaccessible document attachment is rejected
    bad_doc = api.post(
        f"{API}/threads", "student",
        json={"subject": "Project sync", "project_id": pid, "participant_ids": [supervisor_id], "body": "See attached.", "document_id": private_doc["id"]},
    )
    assert bad_doc.status_code == 422 and bad_doc.json()["detail"]["code"] == "invalid_document"

    thread = ok(
        api.post(
            f"{API}/threads", "student",
            json={
                "subject": "Cold room supplier shortlist", "project_id": pid,
                "participant_ids": [supervisor_id, mentor_id],
                "body": "Sharing interview notes for review.", "document_id": doc["id"],
            },
        ),
        201,
    )
    assert thread["subject"] == "Cold room supplier shortlist" and thread["project"]["id"] == pid
    assert {p["user"]["id"] for p in thread["participants"]} == {student_id, supervisor_id, mentor_id}
    assert thread["message_count"] == 1 and thread["last_message"]["excerpt"].startswith("Sharing interview notes")
    assert student_id in [p["user"]["id"] for p in thread["participants"]]

    # Participants see it with unread counts; non-participants get 404 and an empty list
    sup_threads = ok(api.get(f"{API}/threads?project_id={pid}", "supervisor"))
    assert len(sup_threads["items"]) == 1 and sup_threads["items"][0]["unread_count"] == 1
    assert sup_threads["items"][0]["message_count"] == 1
    assert ok(api.get(f"{API}/threads", "student2"))["items"] == []
    assert ok(api.get(f"{API}/threads", "panel"))["items"] == []
    assert api.get(f"{API}/threads/{thread['id']}/messages", "student2").status_code == 404
    assert api.post(f"{API}/threads/{thread['id']}/messages", "student2", json={"body": "Let me in."}).status_code == 404
    assert api.get(f"{API}/threads/{thread['id']}/messages", "panel").status_code == 404

    # Supervisor opens thread → read marker advances → unread 0, then replies
    opened = ok(api.get(f"{API}/threads/{thread['id']}/messages", "supervisor"))
    assert len(opened["messages"]) == 1 and opened["messages"][0]["document_id"] == doc["id"]
    sup_after = ok(api.get(f"{API}/threads?project_id={pid}", "supervisor"))["items"][0]
    assert sup_after["unread_count"] == 0
    reply = ok(api.post(f"{API}/threads/{thread['id']}/messages", "supervisor", json={"body": "Reviewed; let us discuss on Thursday."}), 201)
    assert reply["sender_id"] == supervisor_id and reply["document_id"] is None
    # Student now has 1 unread from supervisor
    stu_thread = ok(api.get(f"{API}/threads?project_id={pid}", "student"))["items"][0]
    assert stu_thread["unread_count"] == 1 and stu_thread["message_count"] == 2
    # A participant cannot attach a document they cannot access
    denied_attach = api.post(f"{API}/threads/{thread['id']}/messages", "supervisor", json={"body": "Attached.", "document_id": private_doc["id"]})
    assert denied_attach.status_code == 422 and denied_attach.json()["detail"]["code"] == "invalid_document"
    # Student can attach their own accessible document
    second_attach = ok(api.post(f"{API}/threads/{thread['id']}/messages", "student", json={"body": "Updated notes.", "document_id": doc["id"]}), 201)
    assert second_attach["document_id"] == doc["id"]
    log = ok(api.get(f"{API}/admin/audit-logs?action=thread.", "admin"))
    assert log["total"] >= 1

    # Staff may start direct threads without a project; students cannot
    staff_thread = ok(
        api.post(
            f"{API}/threads", "supervisor",
            json={"subject": "Panel scheduling", "participant_ids": [mentor_id], "body": "Are you available next week?"},
        ),
        201,
    )
    assert staff_thread["project_id"] is None
    assert ok(api.get(f"{API}/threads", "mentor"))["total"] >= 1


def test_mentorship_sessions_and_contributions(api):
    project = create_project(api)
    pid = project["id"]
    mentor_id = _assign_mentor(api, pid)
    supervisor_id = api.tokens["supervisor"]["user"]["id"]
    student_id = api.tokens["student"]["user"]["id"]
    student2_id = api.tokens["student2"]["user"]["id"]

    # Validation of scheduling
    past = api.post(
        f"{API}/mentorship-sessions", "student",
        json={"project_id": pid, "mentor_id": mentor_id, "title": "Past session", "scheduled_at": "2020-01-01T10:00:00Z"},
    )
    assert past.status_code == 422 and past.json()["detail"]["code"] == "invalid_schedule"
    not_mentor = api.post(
        f"{API}/mentorship-sessions", "student",
        json={"project_id": pid, "mentor_id": student2_id, "title": "Wrong mentor", "scheduled_at": _future()},
    )
    assert not_mentor.status_code == 422 and not_mentor.json()["detail"]["code"] == "invalid_mentor"
    assert api.post(
        f"{API}/mentorship-sessions", "student2",
        json={"project_id": pid, "mentor_id": mentor_id, "title": "Outsider request", "scheduled_at": _future()},
    ).status_code == 404

    # Student requests a session with the assigned mentor
    session = ok(
        api.post(
            f"{API}/mentorship-sessions", "student",
            json={
                "project_id": pid, "mentor_id": mentor_id, "title": "Pricing model review",
                "agenda": "Walk through cooperative pricing tiers and unit economics.",
                "scheduled_at": _future(4), "duration_minutes": 45, "meeting_link": "https://meet.example.org/aust-pricing",
            },
        ),
        201,
    )
    assert session["status"] == "requested" and session["requested_by"]["id"] == student_id and session["mentor"]["id"] == mentor_id
    assert any(n["type"] == "mentorship_session_created" for n in ok(api.get(f"{API}/notifications", "mentor"))["items"])

    # Mentor confirms (scheduled) and adds notes after; other students cannot see or alter
    assert api.patch(f"{API}/mentorship-sessions/{session['id']}", "student2", json={"status": "cancelled"}).status_code == 404
    confirmed = ok(api.patch(f"{API}/mentorship-sessions/{session['id']}", "mentor", json={"status": "scheduled"}))
    assert confirmed["status"] == "scheduled"
    assert any(n["type"] == "mentorship_session_updated" for n in ok(api.get(f"{API}/notifications", "student"))["items"])
    # Invalid status and past reschedule are rejected
    assert api.patch(f"{API}/mentorship-sessions/{session['id']}", "mentor", json={"status": "teleported"}).status_code == 422
    past_patch = api.patch(f"{API}/mentorship-sessions/{session['id']}", "mentor", json={"scheduled_at": "2021-05-05T09:00:00Z"})
    assert past_patch.status_code == 422 and past_patch.json()["detail"]["code"] == "invalid_schedule"
    # Rescheduling without explicit status moves to rescheduled
    moved = ok(api.patch(f"{API}/mentorship-sessions/{session['id']}", "student", json={"scheduled_at": _future(6)}))
    assert moved["status"] == "rescheduled"
    completed = ok(api.patch(f"{API}/mentorship-sessions/{session['id']}", "mentor", json={"status": "completed", "notes": "Agreed on three pricing tiers."}))
    assert completed["status"] == "completed" and completed["notes"].startswith("Agreed")

    # Supervisor (party on the project) can also schedule with the mentor directly → awaiting mentor confirmation
    by_staff = ok(
        api.post(
            f"{API}/mentorship-sessions", "supervisor",
            json={"project_id": pid, "mentor_id": mentor_id, "title": "Joint supervision check-in", "scheduled_at": _future(5)},
        ),
        201,
    )
    assert by_staff["status"] == "requested" and by_staff["requested_by"]["id"] == supervisor_id

    # Listing respects project access
    listed = ok(api.get(f"{API}/mentorship-sessions?project_id={pid}", "student"))
    assert len(listed) == 2
    assert api.get(f"{API}/mentorship-sessions?project_id={pid}", "student2").status_code == 404
    assert ok(api.get(f"{API}/mentorship-sessions?project_id={pid}&status=completed", "student"))[0]["id"] == session["id"]
    assert ok(api.get(f"{API}/mentorship-sessions?mine=true", "mentor")) and len(ok(api.get(f"{API}/mentorship-sessions?mine=true", "mentor"))) == 2
    by_student = ok(api.get(f"{API}/mentorship-sessions?mine=true", "student"))
    assert [s["id"] for s in by_student] == [session["id"]]
    assert len(ok(api.get(f"{API}/mentorship-sessions?upcoming=true", "student"))) == 1
    assert ok(api.get(f"{API}/mentorship-sessions", "student2")) == []

    # Contributions
    own = ok(
        api.post(f"{API}/projects/{pid}/contributions", "student", json={"summary": "Led customer discovery interviews with five cooperatives.", "hours": 6.5}),
        201,
    )
    assert own["user"]["id"] == student_id and own["source"] == "student" and own["stage_number"] == 1 and own["hours"] == 6.5
    assert api.post(f"{API}/projects/{pid}/contributions", "student2", json={"summary": "Trying to claim work."}).status_code == 404
    # Students cannot record contributions for other members or non-members
    other = api.post(f"{API}/projects/{pid}/contributions", "student", json={"user_id": supervisor_id, "summary": "Recording for staff."})
    assert other.status_code == 403
    not_member = api.post(f"{API}/projects/{pid}/contributions", "supervisor", json={"user_id": mentor_id, "summary": "Mentor is not a project member."})
    assert not_member.status_code == 422 and not_member.json()["detail"]["code"] == "invalid_member"
    # Supervisor records a contribution for the student
    recorded = ok(
        api.post(f"{API}/projects/{pid}/contributions", "supervisor", json={"user_id": student_id, "summary": "Strong interview synthesis presented in supervision.", "hours": 2, "contribution_percent": 60}),
        201,
    )
    assert recorded["user"]["id"] == student_id and recorded["source"] == "supervisor" and recorded["contribution_percent"] == 60.0
    assert any(n["type"] == "contribution_recorded" for n in ok(api.get(f"{API}/notifications", "student"))["items"])
    listed_c = ok(api.get(f"{API}/projects/{pid}/contributions", "student"))
    assert len(listed_c) == 2
    assert api.get(f"{API}/projects/{pid}/contributions", "student2").status_code == 404
    logs = ok(api.get(f"{API}/admin/audit-logs?action=contribution.", "admin"))
    assert logs["total"] >= 2
    session_logs = ok(api.get(f"{API}/admin/audit-logs?action=mentorship_session.", "admin"))
    assert session_logs["total"] >= 4


def test_library_resource_management_visibility_and_search(api):
    # Categories are readable by all authenticated users
    cats = ok(api.get(f"{API}/library/categories", "student"))
    keys = {c["key"] for c in cats}
    assert {"learning_material", "research_paper", "template", "case_study", "guideline", "video"} <= keys

    # Only library managers (chancellor/admin) can create/patch/delete
    payload = {"title": "Prototype validation canvas", "description": "A canvas for planning prototype validation experiments with real users.", "category": "template", "tags": ["prototype", "validation"]}
    for who in ("student", "supervisor", "mentor", "panel", "faculty"):
        assert api.post(f"{API}/library/resources", who, json=payload).status_code == 403
    bad_cat = api.post(f"{API}/library/resources", "chancellor", json={**payload, "category": "made_up"})
    assert bad_cat.status_code == 422 and bad_cat.json()["detail"]["code"] == "invalid_category"
    empty = api.post(f"{API}/library/resources", "chancellor", json={"title": "Nothing here", "category": "template", "description": ""})
    assert empty.status_code == 422 and empty.json()["detail"]["code"] == "empty_resource"
    bad_stage = api.post(f"{API}/library/resources", "chancellor", json={**payload, "stage_numbers": [11]})
    assert bad_stage.status_code == 422 and bad_stage.json()["detail"]["code"] == "invalid_stage"
    bad_role = api.post(f"{API}/library/resources", "chancellor", json={**payload, "allowed_roles": ["wizard"]})
    assert bad_role.status_code == 422 and bad_role.json()["detail"]["code"] == "invalid_role"
    bad_url = api.post(f"{API}/library/resources", "chancellor", json={**payload, "external_url": "javascript:alert(1)"})
    assert bad_url.status_code == 422

    # JSON-created resource with description is indexed for search
    template = ok(api.post(f"{API}/library/resources", "chancellor", json=payload), 201)
    assert template["category"] == "template" and template["is_published"] is True and template["chunk_count"] >= 1
    assert template["chunks_indexed"] == template["chunk_count"]
    assert template["uploaded_by"]["email"] == DEMO_USERS["chancellor"]

    # Multipart upload with a file, restricted to a stage and role
    uploaded = ok(
        api.post(
            f"{API}/library/resources", "chancellor",
            data={
                "title": "Financial modelling workbook guide",
                "description": "Step-by-step guide for building a startup financial model with unit economics.",
                "category": "learning_material", "tags": "finance,unit economics",
                "allowed_roles": "student,external_mentor", "stage_numbers": "7,8", "is_published": "true",
            },
            files={"file": ("financial-model-guide.txt", b"Unit economics guide: calculate contribution margin, CAC, LTV and payback period for your venture.", "text/plain")},
        ),
        201,
    )
    assert uploaded["document_id"] and uploaded["stage_numbers"] == [7, 8]
    assert set(uploaded["allowed_roles"]) == {"student", "external_mentor"} and uploaded["tags"] == ["finance", "unit economics"]
    guess = ok(
        api.post(
            f"{API}/library/resources", "chancellor",
            files={"file": ("brand-kit.txt", b"AUST Innovation brand kit with logo usage and colour palette for student teams.", "text/plain")},
            data={"title": "AUST Innovation brand kit", "category": "guideline", "allowed_roles": "student"},
        ),
        201,
    )
    assert guess["is_published"] is True  # default published when omitted

    # Role-restricted resource: only roles with library:view AND allowed_roles see it
    restricted = ok(
        api.post(
            f"{API}/library/resources", "chancellor",
            json={
                "title": "Mentor-only coaching playbook", "description": "Coaching questions for mentors running prototype review sessions.",
                "category": "guideline", "allowed_roles": ["external_mentor"],
            },
        ),
        201,
    )
    draft = ok(
        api.post(
            f"{API}/library/resources", "chancellor",
            json={"title": "Unpublished incubation draft", "description": "Internal draft not yet approved for students.", "category": "guideline", "is_published": False},
        ),
        201,
    )

    # Visibility in the listing
    student_list = ok(api.get(f"{API}/library/resources", "student"))
    student_ids = {r["id"] for r in student_list}
    assert {template["id"], uploaded["id"], guess["id"]} <= student_ids
    assert restricted["id"] not in student_ids and draft["id"] not in student_ids
    # Stage filter: student browsing stage 2 does not see the stage 7-8 resource
    stage2 = {r["id"] for r in ok(api.get(f"{API}/library/resources?stage_number=2", "student"))}
    assert uploaded["id"] not in stage2 and template["id"] in stage2
    # Category and text filters
    cat_filter = ok(api.get(f"{API}/library/resources?category=template", "student"))
    assert [r["id"] for r in cat_filter] == [template["id"]]
    q_filter = ok(api.get(f"{API}/library/resources?q=brand+kit", "student"))
    assert guess["id"] in {r["id"] for r in q_filter} and template["id"] not in {r["id"] for r in q_filter}
    # Mentor sees the mentor-only playbook, student does not; manager sees everything unless published_only
    assert restricted["id"] in {r["id"] for r in ok(api.get(f"{API}/library/resources", "mentor"))}
    mgr_all = ok(api.get(f"{API}/library/resources", "chancellor"))
    assert {restricted["id"], draft["id"]} <= {r["id"] for r in mgr_all}
    mgr_pub = ok(api.get(f"{API}/library/resources?published_only=true", "admin"))
    assert draft["id"] not in {r["id"] for r in mgr_pub}
    # Mentor role lacks library:manage so cannot use the manage bypass; details respect visibility with 404
    assert api.get(f"{API}/library/resources/{restricted['id']}", "student").status_code == 404
    assert ok(api.get(f"{API}/library/resources/{restricted['id']}", "mentor"))["id"] == restricted["id"]
    assert api.get(f"{API}/library/resources/{draft['id']}", "student").status_code == 404
    assert api.get(f"{API}/library/resources/00000000-0000-0000-0000-000000000000", "student").status_code == 404

    # Download: uploaded file content is retrievable, external URL redirects, description-only is 404
    dl = api.get(f"{API}/library/resources/{uploaded['id']}/download", "student")
    assert dl.status_code == 200 and b"contribution margin" in dl.content
    assert api.get(f"{API}/library/resources/{restricted['id']}/download", "student").status_code == 404
    assert api.get(f"{API}/library/resources/{template['id']}/download", "student").status_code == 404
    link_res = ok(api.post(f"{API}/library/resources", "chancellor", json={"title": "AUST entrepreneurship policy", "description": "Official policy document for venture formation.", "category": "guideline", "external_url": "https://www.aust.edu.ng/policies"}), 201)
    redirect = api.get(f"{API}/library/resources/{link_res['id']}/download", "student", follow_redirects=False)
    assert redirect.status_code == 302 and redirect.headers["location"] == "https://www.aust.edu.ng/policies"

    # Patching: only managers; title/description reindexes; invalid category/role rejected; student 403
    assert api.patch(f"{API}/library/resources/{template['id']}", "student", json={"title": "Hijacked"}).status_code == 403
    assert api.post(f"{API}/library/resources/{template['id']}/reindex", "student").status_code == 403
    assert api.delete(f"{API}/library/resources/{template['id']}", "student").status_code == 403
    renamed = ok(api.patch(f"{API}/library/resources/{template['id']}", "chancellor", json={"title": "Prototype validation canvas v2", "tags": ["prototype", "experiments"]}))
    assert renamed["title"] == "Prototype validation canvas v2" and "chunks_indexed" in renamed
    published = ok(api.patch(f"{API}/library/resources/{draft['id']}", "chancellor", json={"is_published": True}))
    assert published["is_published"] is True
    assert published["id"] in {r["id"] for r in ok(api.get(f"{API}/library/resources", "student"))}
    assert api.patch(f"{API}/library/resources/{template['id']}", "chancellor", json={"category": "nope"}).status_code == 422
    reindexed = ok(api.post(f"{API}/library/resources/{template['id']}/reindex", "chancellor"))
    assert reindexed["chunk_count"] >= 1

    # Search respects visibility and returns excerpts
    hits = ok(api.get(f"{API}/library/search?q=prototype+validation+experiments", "student"))
    assert hits["count"] >= 1 and hits["results"][0]["resource_id"] == template["id"]
    assert "excerpt" in hits["results"][0]
    restricted_hits = ok(api.get(f"{API}/library/search?q=coaching+questions+prototype+review", "student"))
    assert restricted["id"] not in {h["resource_id"] for h in restricted_hits["results"]}
    mentor_hits = ok(api.get(f"{API}/library/search?q=coaching+questions+mentors+prototype+review", "mentor"))
    assert restricted["id"] in {h["resource_id"] for h in mentor_hits["results"]}
    # AI library search endpoint mirrors access control
    ai_hits = ok(api.post(f"{API}/ai/library/search", "student", json={"query": "unit economics contribution margin"}))
    assert "results" in ai_hits
    assert api.get(f"{API}/library/search?q=a", "student").status_code == 422

    # Deletion and audit trail
    ok(api.delete(f"{API}/library/resources/{restricted['id']}", "chancellor"))
    assert api.get(f"{API}/library/resources/{restricted['id']}", "chancellor").status_code == 404
    logs = ok(api.get(f"{API}/admin/audit-logs?action=library.", "admin"))
    actions = {item["action"] for item in logs["items"]}
    assert {"library.resource_created", "library.resource_updated", "library.resource_deleted"} <= actions
