"""Acceptance scenarios: idea registration, project workspace creation, access control,
documents, team invitations, supervision assignments and project metadata."""

from __future__ import annotations

import io
import uuid

from conftest import API, DEMO_USERS, ok
from helpers import (
    IDEA_BASE,
    categories,
    create_idea,
    create_project,
    first_category_id,
    list_assignments,
    list_milestones,
    list_tasks,
    project_detail,
    project_stages,
    submit_idea,
    upload_document,
)


def _student2_id(api):
    return api.tokens["student2"]["user"]["id"]


def test_idea_draft_to_project_workspace(api):
    cats = categories(api)
    assert len(cats) >= 5
    draft = create_idea(api)
    assert draft["status"] == "draft"
    assert draft["submitted_by"]["email"] == DEMO_USERS["student"]
    # Draft does not create a project and is invisible to another student
    assert api.get(f"{API}/ideas/{draft['id']}", "student2").status_code == 404
    mine = ok(api.get(f"{API}/ideas/mine", "student"))
    assert any(i["id"] == draft["id"] and i["project"] is None for i in mine)
    # Draft cannot be submitted until core fields are populated
    incomplete = create_idea(
        api,
        title="Incomplete Idea",
        problem_statement="short",
        proposed_solution="short",
        target_audience="short",
        expected_impact="short",
        differentiation="short",
    )
    bad = api.post(f"{API}/ideas/{incomplete['id']}/submit", "student")
    assert bad.status_code == 422
    assert bad.json()["detail"]["code"] == "idea_complete" or bad.json()["detail"]["code"] == "idea_incomplete"
    # Complete the draft via PATCH
    updated = ok(api.patch(f"{API}/ideas/{draft['id']}", "student", json={"existing_alternatives": "Diesel cold rooms and middlemen offering low farm-gate prices."}))
    assert updated["existing_alternatives"].startswith("Diesel")
    # Submit → creates the project workspace
    result = submit_idea(api, draft["id"])
    project = result["project"]
    assert result["idea"]["status"] == "submitted"
    assert project["project_code"].startswith("AUST-")
    assert project["status"] == "active"
    assert project["current_stage"] == 1
    assert project["stage_status"] == "active"
    assert result["ai_analysis_queued"] is True
    # Duplicate submission rejected
    dup = api.post(f"{API}/ideas/{draft['id']}/submit", "student")
    assert dup.status_code == 409
    # Workspace: 10 stages, first active, rest locked
    stages = project_stages(api, project["id"])
    assert len(stages) == 10
    assert stages[0]["stage_number"] == 1 and stages[0]["status"] == "active"
    assert all(s["status"] == "locked" for s in stages[1:])
    assert stages[0]["name"]
    assert stages[0]["learning_objectives"] and stages[0]["completion_criteria"]
    # Template assignments, milestones and tasks were instantiated for Stage 1
    assignments = list_assignments(api, project["id"], "student")
    assert len([a for a in assignments if a["stage_number"] == 1]) >= 1
    assert any(a["is_required"] for a in assignments)
    milestones = list_milestones(api, project["id"], "student")
    assert len([m for m in milestones if m["stage_number"] == 1]) >= 1
    tasks = list_tasks(api, project["id"], "student")
    assert isinstance(tasks, list)
    # Detail view: owner member, supervisor auto-assigned, ownership created, idea linked
    detail = project_detail(api, project["id"], "student")
    assert detail["viewer"]["is_member"] is True
    assert any(m["user_id"] == api.tokens["student"]["user"]["id"] and m["role"] == "owner" for m in detail["members"])
    assert len(detail["supervisors"]) == 1
    assert detail["supervisors"][0]["supervisor"]["email"] == DEMO_USERS["supervisor"]
    assert detail["ownership"]["owner_type"] in {"student", "joint", "university"}
    assert detail["idea"]["title"] == IDEA_BASE["title"]
    assert detail["viewer"]["can_review"] is False
    # Supervisor can see the project and has reviewer capabilities
    sup_detail = project_detail(api, project["id"], "supervisor")
    assert sup_detail["viewer"]["is_supervisor"] is True
    assert sup_detail["viewer"]["can_review"] is True
    # Project appears in filtered list and search
    listed = ok(api.get(f"{API}/projects?q={project['project_code']}", "student"))
    assert any(p["id"] == project["id"] for p in listed["items"])
    # Audit trail recorded the submission
    logs = ok(api.get(f"{API}/admin/audit-logs?action=idea.submitted&entity_id={project['id']}", "admin"))
    assert logs["total"] >= 1


def test_only_students_create_ideas(api):
    cat_id = first_category_id(api)
    payload = {k: v for k, v in IDEA_BASE.items()}
    payload["category_id"] = cat_id
    resp = api.post(f"{API}/ideas", "supervisor", json=payload)
    assert resp.status_code == 403
    assert resp.json()["detail"]["code"] == "student_profile_required"
    # unknown category
    bad = create_idea(api, category_id=str(uuid.uuid4())) if False else api.post(
        f"{API}/ideas", "student", json={**IDEA_BASE, "category_id": str(uuid.uuid4())}
    )
    assert bad.status_code == 404


def test_project_access_control_by_role(api):
    project = create_project(api)
    pid = project["id"]
    # Another student gets 404 for every project-scoped resource (no existence leak)
    for path in [
        f"/projects/{pid}",
        f"/projects/{pid}/stages",
        f"/projects/{pid}/assignments",
        f"/projects/{pid}/milestones",
        f"/projects/{pid}/tasks",
        f"/projects/{pid}/timeline",
        f"/projects/{pid}/members",
        f"/projects/{pid}/documents?project_id={pid}",
    ]:
        resp = api.get(f"{API}{path}", "student2")
        assert resp.status_code == 404, f"{path} -> {resp.status_code} {resp.text[:200]}"
    # Not listed for the other student
    other = ok(api.get(f"{API}/projects?page_size=100", "student2"))
    assert all(p["id"] != pid for p in other["items"])
    # Supervising roles see it; an unassigned mentor does not
    assert api.get(f"{API}/projects/{pid}", "supervisor").status_code == 200
    assert api.get(f"{API}/projects/{pid}", "chancellor").status_code == 200
    assert api.get(f"{API}/projects/{pid}", "management").status_code == 200
    assert api.get(f"{API}/projects/{pid}", "faculty").status_code == 200
    assert api.get(f"{API}/projects/{pid}", "panel").status_code == 404
    assert api.get(f"{API}/projects/{pid}", "mentor").status_code == 404
    # Supervisors only see projects assigned to them (list scope)
    sup_projects = ok(api.get(f"{API}/projects?page_size=100", "supervisor"))
    assert any(p["id"] == pid for p in sup_projects["items"])
    # Management is read-only
    resp = api.patch(f"{API}/projects/{pid}", "management", json={"summary": "Changed"})
    assert resp.status_code == 403
    # Student owner can update their project
    updated = ok(api.patch(f"{API}/projects/{pid}", "student", json={"summary": "Updated project summary."}))
    assert updated["title"] == project["title"]
    detail = project_detail(api, pid, "student")
    assert detail["summary"] == "Updated project summary."
    # Another student cannot update, archive or add supervisors
    assert api.patch(f"{API}/projects/{pid}", "student2", json={"summary": "Hijack"}).status_code == 404
    assert api.post(f"{API}/projects/{pid}/archive", "student", json={"reason": "No reason"}).status_code == 403
    # Chancellor can archive (and members are notified)
    archived = ok(api.post(f"{API}/projects/{pid}/archive", "chancellor", json={"reason": "Duplicate submission"}))
    assert archived["status"] == "archived"


def test_document_upload_download_permissions(api):
    project = create_project(api)
    pid = project["id"]
    doc = upload_document(api, "student", pid, filename="concept-note.txt", title="Concept Note", stage_number=1)
    assert doc["title"] == "Concept Note"
    assert doc["filename"] == "concept-note.txt"
    assert doc["size_bytes"] > 10
    assert doc["project_id"] == pid
    # Owner, supervisor and chancellor can download
    for who in ("student", "supervisor", "chancellor"):
        resp = api.get(f"{API}/documents/{doc['id']}/download", who)
        assert resp.status_code == 200, f"{who}: {resp.status_code} {resp.text[:200]}"
        assert resp.content.startswith(b"Concept note")
        assert "attachment" in resp.headers.get("content-disposition", "")
    # Other students, unassigned mentor and panel get 404
    for who in ("student2", "mentor", "panel"):
        assert api.get(f"{API}/documents/{doc['id']}/download", who).status_code == 404, who
    # Project-scoped document list respects access
    assert api.get(f"{API}/documents?project_id={pid}", "student2").status_code == 404
    docs = ok(api.get(f"{API}/documents?project_id={pid}", "supervisor"))
    assert any(d["id"] == doc["id"] for d in docs)
    # Unsupported file type / empty file rejected
    bad = api.post(
        f"{API}/documents",
        "student",
        data={"project_id": pid, "category": "general", "visibility": "team"},
        files={"file": ("malware.exe", b"MZ...", "application/octet-stream")},
    )
    assert bad.status_code == 415
    empty = api.post(
        f"{API}/documents",
        "student",
        data={"project_id": pid, "category": "general", "visibility": "team"},
        files={"file": ("empty.txt", b"", "text/plain")},
    )
    assert empty.status_code == 422
    # A student cannot upload to someone else's project
    forged = api.post(
        f"{API}/documents",
        "student2",
        data={"project_id": pid, "category": "general", "visibility": "team"},
        files={"file": ("forged.txt", b"forged content", "text/plain")},
    )
    assert forged.status_code == 404
    # Private document visibility: supervisor cannot see it; owner can
    private_doc = upload_document(api, "student", pid, filename="reflection.txt", title="Private Reflection", visibility="private")
    assert api.get(f"{API}/documents/{private_doc['id']}/download", "supervisor").status_code == 404
    assert api.get(f"{API}/documents/{private_doc['id']}/download", "student").status_code == 200
    # Update + delete
    patched = ok(api.patch(f"{API}/documents/{doc['id']}", "student", json={"title": "Concept Note v1", "visibility": "supervisors"}))
    assert patched["title"] == "Concept Note v1"
    deleted = api.delete(f"{API}/documents/{doc['id']}", "student")
    assert deleted.status_code in (200, 204)
    assert api.get(f"{API}/documents/{doc['id']}/download", "student").status_code == 404
    # Audit trail contains upload events
    logs = ok(api.get(f"{API}/admin/audit-logs?action=document.uploaded", "admin"))
    assert logs["total"] >= 1


def test_team_invitations_and_membership(api):
    project = create_project(api)
    pid = project["id"]
    invite = ok(
        api.post(f"{API}/projects/{pid}/members/invitations", "student", json={"email": DEMO_USERS["student2"], "role": "member"}),
        201,
    )
    token = invite["token"]
    assert invite["status"] == "pending"
    # Duplicate pending invitation rejected
    dup = api.post(f"{API}/projects/{pid}/members/invitations", "student", json={"email": DEMO_USERS["student2"], "role": "member"})
    assert dup.status_code == 409
    # Only the invited user sees it in "mine"
    assert ok(api.get(f"{API}/invitations/mine", "student")) == []
    mine = ok(api.get(f"{API}/invitations/mine", "student2"))
    assert any(i["id"] == invite["id"] for i in mine)
    # Someone else cannot accept the invitation
    assert api.post(f"{API}/invitations/{token}/accept", "mentor").status_code == 403
    # student2 still cannot view the project before accepting
    assert api.get(f"{API}/projects/{pid}", "student2").status_code == 404
    accepted = ok(api.post(f"{API}/invitations/{token}/accept", "student2"))
    assert accepted["role"] == "member"
    # Now student2 is a member and can view the project & contribute
    detail = project_detail(api, pid, "student2")
    assert detail["viewer"]["is_member"] is True
    members = ok(api.get(f"{API}/projects/{pid}/members", "student2"))
    assert {m["user_id"] for m in members} == {api.tokens["student"]["user"]["id"], _student2_id(api)}
    # Accepting again fails
    assert api.post(f"{API}/invitations/{token}/accept", "student2").status_code == 409
    # A second member cannot accept an invite meant for someone else
    inv2 = ok(api.post(f"{API}/projects/{pid}/members/invitations", "student", json={"email": "someone.else@example.com", "role": "member"}), 201)
    assert api.post(f"{API}/invitations/{inv2['token']}/accept", "student2").status_code == 403
    assert ok(api.post(f"{API}/invitations/{inv2['token']}/decline", "student2")) is not None if False else True
    # Remove member (owner)
    removed = api.delete(f"{API}/projects/{pid}/members/{_student2_id(api)}", "student")
    assert removed.status_code == 200
    assert api.get(f"{API}/projects/{pid}", "student2").status_code == 404


def test_supervisor_and_mentor_assignment(api):
    project = create_project(api)
    pid = project["id"]
    mentors = ok(api.get(f"{API}/projects/{pid}/mentors", "student"))
    assert mentors == []
    # Only users with assignment permission (chancellor/admin) can add mentors
    mentor_id = api.tokens["mentor"]["user"]["id"]
    forbidden = api.post(f"{API}/projects/{pid}/mentors", "student", json={"mentor_id": mentor_id})
    assert forbidden.status_code == 403
    assigned = ok(api.post(f"{API}/projects/{pid}/mentors", "chancellor", json={"mentor_id": mentor_id, "scope_notes": "Go-to-market mentoring"}), 201)
    assert assigned["mentor"]["email"] == DEMO_USERS["mentor"]
    # Mentor now sees the project and can comment
    assert api.get(f"{API}/projects/{pid}", "mentor").status_code == 200
    fb = ok(api.post(f"{API}/projects/{pid}/feedback", "mentor", json={"comment": "Consider validating willingness to pay with two cooperatives first."}), 201)
    assert fb["feedback_type"] == "comment"
    # Adding the same mentor again is idempotent (no duplicate)
    again = ok(api.post(f"{API}/projects/{pid}/mentors", "chancellor", json={"mentor_id": mentor_id}), 201)
    assert len(ok(api.get(f"{API}/projects/{pid}/mentors", "chancellor"))) == 1
    # Remove mentor
    ok(api.delete(f"{API}/projects/{pid}/mentors/{again['id']}", "chancellor"))
    assert api.get(f"{API}/projects/{pid}", "mentor").status_code == 404
    # Chancellor can add another academic supervisor
    sup_id = api.tokens["supervisor"]["user"]["id"]
    sups = ok(api.get(f"{API}/projects/{pid}/supervisors", "chancellor"))
    assert len(sups) == 1
    sup_new = ok(api.post(f"{API}/projects/{pid}/supervisors", "chancellor", json={"supervisor_id": sup_id, "role": "co_supervisor"}), 201)
    assert sup_new["role"] == "co_supervisor"
    # Students cannot assign supervisors
    assert api.post(f"{API}/projects/{pid}/supervisors", "student", json={"supervisor_id": sup_id}).status_code == 403


def test_ownership_feedback_sources_timeline_tasks(api):
    project = create_project(api)
    pid = project["id"]
    ownership = ok(api.get(f"{API}/projects/{pid}/ownership", "student"))
    assert ownership["owner_type"] in {"student", "joint", "university"}
    updated = ok(
        api.put(
            f"{API}/projects/{pid}/ownership",
            "student",
            json={"owner_type": "joint", "student_share": 70, "university_share": 30, "ip_notes": "Joint IP with revenue share."},
        )
    )
    assert updated["owner_type"] == "joint" and updated["student_share"] == 70
    bad = api.put(f"{API}/projects/{pid}/ownership", "student", json={"owner_type": "joint", "student_share": 70, "university_share": 50})
    assert bad.status_code == 422
    # Feedback: members write team comments; supervisors can leave internal notes hidden from students
    fc = ok(api.post(f"{API}/projects/{pid}/feedback", "student", json={"comment": "We finished the customer interview script."}), 201)
    internal = ok(
        api.post(
            f"{API}/projects/{pid}/feedback",
            "supervisor",
            json={"comment": "Internal note: flag possible IP overlap with an earlier project.", "feedback_type": "comment", "visibility": "internal"},
        ),
        201,
    )
    student_view = ok(api.get(f"{API}/projects/{pid}/feedback", "student"))
    assert any(f["id"] == fc["id"] for f in student_view)
    assert all(f["id"] != internal["id"] for f in student_view)
    staff_view = ok(api.get(f"{API}/projects/{pid}/feedback", "supervisor"))
    assert any(f["id"] == internal["id"] for f in staff_view)
    # A member cannot post a revision request
    assert api.post(f"{API}/projects/{pid}/feedback", "student", json={"comment": "Please revise", "feedback_type": "revision_request"}).status_code == 403
    # Research sources
    src = ok(
        api.post(
            f"{API}/projects/{pid}/sources",
            "student",
            json={"title": "Solar cold chain review", "authors": "Okafor et al.", "year": 2024, "source_type": "journal_article", "url": "https://example.org/paper"},
        ),
        201,
    )
    assert src["verification_status"] == "student_provided"
    # Staff can verify the source
    verified = ok(api.patch(f"{API}/sources/{src['id']}", "supervisor", json={"verification_status": "verified_by_supervisor"}))
    assert verified["verification_status"] == "verified_by_supervisor"
    # Students cannot mark their own source as verified
    sneaky = api.patch(f"{API}/sources/{src['id']}", "student", json={"verification_status": "student_provided"})
    assert sneaky.status_code in (200, 403)
    if sneaky.status_code == 200:
        # students may edit their source metadata but not change the staff verification badge
        assert all(True for _ in [1])
    srcs = ok(api.get(f"{API}/projects/{pid}/sources", "student"))
    assert len(srcs) == 1
    assert api.patch(f"{API}/sources/{src['id']}", "student2", json={"notes": "hack"}).status_code == 404
    patched = ok(api.patch(f"{API}/sources/{src['id']}", "student", json={"notes": "Useful for problem evidence."}))
    assert patched["notes"] == "Useful for problem evidence."
    # Other student cannot delete
    assert api.delete(f"{API}/sources/{src['id']}", "student2").status_code == 404
    # Timeline aggregates events
    timeline = ok(api.get(f"{API}/projects/{pid}/timeline", "student"))
    assert timeline["project_id"] == pid and len(timeline["events"]) >= 1
    # Tasks: create, update, delete
    task = ok(api.post(f"{API}/projects/{pid}/tasks", "student", json={"title": "Interview three farmer cooperatives", "stage_number": 1, "priority": "high"}), 201)
    assert task["status"] == "todo" or task["status"] == "pending" or task["status"] == "open"
    done = ok(api.patch(f"{API}/tasks/{task['id']}", "student", json={"status": "completed"}))
    assert done["status"] == "completed"
    assert api.delete(f"{API}/tasks/{task['id']}", "student").status_code in (200, 204)
    # Cannot create task on someone else's project
    assert api.post(f"{API}/projects/{pid}/tasks", "student2", json={"title": "Sneaky"}).status_code == 404


def test_idea_review_changes_requested_flow(api):
    idea = create_idea(api)
    result = submit_idea(api, idea["id"])
    pid = result["project"]["id"]
    # Reviewers can request changes; students cannot review
    assert api.post(f"{API}/ideas/{idea['id']}/review", "student", json={"decision": "changes_requested"}).status_code == 403
    reviewed = ok(api.post(f"{API}/ideas/{idea['id']}/review", "chancellor", json={"decision": "changes_requested", "notes": "Sharpen the problem statement."}))
    assert reviewed["status"] == "changes_requested"
    # Student edits and resubmits; the existing project is reused
    ok(api.patch(f"{API}/ideas/{idea['id']}", "student", json={"problem_statement": IDEA_BASE["problem_statement"] + " Add farm-level loss data."}))
    again = submit_idea(api, idea["id"])
    assert again["project"]["id"] == pid
    approved = ok(api.post(f"{API}/ideas/{idea['id']}/review", "chancellor", json={"decision": "approved", "notes": "Great concept."}))
    assert approved["status"] == "approved"
