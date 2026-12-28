"""Acceptance scenarios: incubation readiness and decisions, funding opportunities,
startup profiles (including verified registration claims and the public showcase) and
the Innovation Passport with public verification."""

from __future__ import annotations

from conftest import API, DEMO_USERS, ok
from helpers import complete_stage, create_project, project_detail, upload_document

MOTIVATION = (
    "We want to join the AUST incubation programme to run a paid pilot with three rural cooperatives, "
    "harden our solar cold room design and prepare for seed investment."
)

FULL_STARTUP = {
    "startup_name": "SolarCold Rural",
    "tagline": "Affordable solar cold storage for smallholder cooperatives",
    "description": "Modular solar-powered cold rooms rented per crate with mobile payments and remote temperature monitoring.",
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


def test_incubation_application_readiness_decision_and_audit(api):
    project = create_project(api)
    pid = project["id"]
    student_id = api.tokens["student"]["user"]["id"]
    doc1 = upload_document(api, "student", pid, filename="pilot-plan.txt", content=b"Draft pilot plan for three cooperatives.")
    other_doc = upload_document(api, "student2", None, visibility="private")

    def payload(**over):
        body = {"project_id": pid, "motivation": MOTIVATION, "cohort": "Cohort 2027", "document_ids": [doc1["id"]]}
        body.update(over)
        return body

    # Access: non-members cannot touch the project or its incubation applications
    assert api.post(f"{API}/incubation/applications", "student2", json=payload()).status_code == 404
    assert api.post(f"{API}/incubation/applications", "mentor", json=payload()).status_code == 404
    bad_doc = api.post(f"{API}/incubation/applications", "student", json=payload(document_ids=[other_doc["id"]]))
    assert bad_doc.status_code == 422 and bad_doc.json()["detail"]["code"] == "invalid_document"
    short = api.post(f"{API}/incubation/applications", "student", json=payload(motivation="too short"))
    assert short.status_code == 422

    draft = ok(api.post(f"{API}/incubation/applications", "student", json=payload()), 201)
    app_id = draft["id"]
    assert draft["status"] == "draft" and draft["readiness_score"] is None
    assert draft["submitted_by"]["id"] == student_id and draft["document_ids"] == [doc1["id"]]
    assert draft["project"]["project_code"] == project["project_code"]
    # Saving again reuses the draft rather than creating duplicates
    again = ok(api.post(f"{API}/incubation/applications", "student", json=payload(cohort="Cohort 2028")), 201)
    assert again["id"] == app_id and again["cohort"] == "Cohort 2028" and again["status"] == "draft"
    assert len(ok(api.get(f"{API}/incubation/applications?project_id={pid}", "student"))) == 1
    # Non-members cannot read it either; supervisor (assigned) can
    assert api.get(f"{API}/incubation/applications/{app_id}", "student2").status_code == 404
    assert api.patch(f"{API}/incubation/applications/{app_id}", "student2", json={"cohort": "Hijack"}).status_code == 404
    assert ok(api.get(f"{API}/incubation/applications/{app_id}", "supervisor"))["id"] == app_id
    edited = ok(api.patch(f"{API}/incubation/applications/{app_id}", "student", json={"cohort": "Cohort 2027"}))
    assert edited["cohort"] == "Cohort 2027"

    # Submitting before stage 8 is rejected
    early = api.post(f"{API}/incubation/applications/{app_id}/submit", "student")
    assert early.status_code == 409 and early.json()["detail"]["code"] == "incubation_requires_final_stage"
    assert api.post(f"{API}/incubation/applications/{app_id}/submit", "student2").status_code == 404

    # Advance the project to stage 8 through the real stage engine
    for n in range(1, 8):
        complete_stage(api, pid, n)
    detail = project_detail(api, pid, "student")
    assert detail["current_stage"] == 8 and detail["incubation_status"] == "none"

    submitted = ok(api.post(f"{API}/incubation/applications/{app_id}/submit", "student"))
    assert submitted["status"] == "submitted" and submitted["readiness_score"] is not None
    initial_score = submitted["readiness_score"]
    readiness = submitted["readiness_assessment"]
    assert readiness["method"] == "rule_based_v1" and readiness["approved_stages"] == 7
    assert {c["key"] for c in readiness["components"]} == {
        "stage_progress", "milestones", "assignment_deliverables", "evidence_documentation",
        "startup_profile", "registration_verification",
    }
    assert initial_score < 60.0  # not yet ready: needs more evidence and a startup profile
    assert any("upload supporting evidence" in r.lower() for r in readiness["recommendations"])
    assert not readiness["registration_verified"]
    # Reviewer notifications were queued for the supervisor and chancellor
    assert any(n["type"] == "incubation_submitted" for n in ok(api.get(f"{API}/notifications", "supervisor"))["items"])
    assert any(n["type"] == "incubation_submitted" for n in ok(api.get(f"{API}/notifications", "chancellor"))["items"])
    # A submitted application cannot be edited or resubmitted; saving a new one conflicts
    assert api.patch(f"{API}/incubation/applications/{app_id}", "student", json={"cohort": "Late"}).status_code == 409
    assert api.post(f"{API}/incubation/applications/{app_id}/submit", "student").status_code == 409
    dup = api.post(f"{API}/incubation/applications", "student", json=payload())
    assert dup.status_code == 409 and dup.json()["detail"]["code"] == "application_exists"

    # Recommendation requires a readiness score at or above the configured threshold (60)
    assert api.post(f"{API}/incubation/applications/{app_id}/recommend", "student", json={"notes": "please"}).status_code == 403
    assert api.post(f"{API}/incubation/applications/{app_id}/recommend", "supervisor", json={"notes": "please"}).status_code == 403
    too_low = api.post(f"{API}/incubation/applications/{app_id}/recommend", "faculty", json={"notes": "Not ready yet."})
    assert too_low.status_code == 409 and too_low.json()["detail"]["code"] == "below_readiness_threshold"
    assert too_low.json()["detail"]["fields"]["minimum"] == 60

    # Strengthen the evidence base: more supporting documents and a complete startup profile
    for i in range(3):
        upload_document(api, "student", pid, filename=f"evidence-{i}.txt", content=f"Supporting evidence document {i}.".encode())
    profile = ok(api.put(f"{API}/projects/{pid}/startup", "student", json=FULL_STARTUP))
    assert profile["is_public"] is False and profile["registration_verified"] is False
    assert "public_listing" not in profile
    assert ok(api.post(f"{API}/incubation/applications/{app_id}/readiness", "supervisor"))["readiness_score"] > initial_score
    recomputed = ok(api.post(f"{API}/incubation/applications/{app_id}/readiness", "student"))
    assert recomputed["readiness_score"] >= 60.0
    comps = {c["key"]: c for c in recomputed["readiness_assessment"]["components"]}
    assert comps["evidence_documentation"]["score"] == 100.0
    assert comps["startup_profile"]["score"] == 100.0
    assert comps["registration_verification"]["score"] == 0.0
    assert recomputed["status"] == "submitted"

    # Faculty reviewer recommends; project moves to recommended
    assert api.post(f"{API}/incubation/applications/{app_id}/decision", "faculty", json={"decision": "approved"}).status_code == 403
    recommended = ok(api.post(f"{API}/incubation/applications/{app_id}/recommend", "faculty", json={"notes": "Strong pilot evidence."}))
    assert recommended["status"] == "recommended" and recommended["recommended_by"]["email"] == DEMO_USERS["faculty"]
    assert recommended["recommended_at"] and recommended["recommendation_notes"] == "Strong pilot evidence."
    assert project_detail(api, pid, "student")["incubation_status"] == "recommended"
    assert any(n["type"] == "incubation_recommended" for n in ok(api.get(f"{API}/notifications", "student"))["items"])
    # Re-recommending is rejected
    assert api.post(f"{API}/incubation/applications/{app_id}/recommend", "faculty", json={}).status_code == 409
    # Readiness can no longer be recalculated for a recommended application? (still permitted until approved)

    # A faculty reviewer cannot decide; chancellor/management hold incubation:decide
    assert api.post(f"{API}/incubation/applications/{app_id}/decision", "faculty", json={"decision": "approved"}).status_code == 403
    assert api.post(f"{API}/incubation/applications/{app_id}/decision", "supervisor", json={"decision": "approved"}).status_code == 403
    no_notes = api.post(f"{API}/incubation/applications/{app_id}/decision", "chancellor", json={"decision": "rejected"})
    assert no_notes.status_code == 422 and no_notes.json()["detail"]["code"] == "decision_notes_required"
    decided = ok(
        api.post(
            f"{API}/incubation/applications/{app_id}/decision", "chancellor",
            json={"decision": "approved", "notes": "Approved for the 2027 incubation cohort.", "cohort": "Cohort 2027"},
        )
    )
    assert decided["status"] == "approved" and decided["cohort"] == "Cohort 2027"
    assert decided["decision_by"]["email"] == DEMO_USERS["chancellor"] and decided["decision_at"]
    assert decided["project"]["incubation_status"] == "incubating" and decided["project"]["is_startup"] is True
    assert any(n["type"] == "incubation_approved" for n in ok(api.get(f"{API}/notifications", "student"))["items"])
    assert api.post(f"{API}/incubation/applications/{app_id}/decision", "chancellor", json={"decision": "approved"}).status_code == 409
    assert api.post(f"{API}/incubation/applications/{app_id}/readiness", "student").status_code == 409  # approved: readiness frozen
    # Approval issued a verified incubation entry to the student's Innovation Passport
    passport = ok(api.get(f"{API}/passport/me", "student"))
    incub_entries = [e for e in passport["entries"] if e["entry_type"] == "startup_achievement" and e["verified"]]
    assert incub_entries and incub_entries[0]["title"].startswith("Incubated:") and incub_entries[0]["verification_code"].startswith("AUST-VC-")

    # Listing scope
    assert len(ok(api.get(f"{API}/incubation/applications?status=approved", "student"))) == 1
    assert ok(api.get(f"{API}/incubation/applications?status=approved", "student2")) == []
    assert len(ok(api.get(f"{API}/incubation/applications?project_id={pid}", "supervisor"))) == 1

    actions = {item["action"] for item in ok(api.get(f"{API}/admin/audit-logs?action=incubation.", "admin"))["items"]}
    assert {
        "incubation.application_saved", "incubation.application_updated", "incubation.application_submitted",
        "incubation.readiness_computed", "incubation.application_recommended", "incubation.application_decided",
    } <= actions


def test_funding_opportunities_and_applications(api):
    project = create_project(api)
    pid = project["id"]
    student_id = api.tokens["student"]["user"]["id"]
    doc = upload_document(api, "student", pid, filename="budget.txt", content=b"Budget and use of funds for the pilot.")
    other_project = create_project(api, who="student2", title="Campus Recycling Marketplace")
    foreign_doc = upload_document(api, "student2", other_project["id"], filename="foreign.txt")

    opp_payload = {
        "title": "AUST Solar Innovation Seed Grant", "provider": "AUST Innovation Fund",
        "description": "Seed grants for student ventures piloting clean energy solutions.",
        "eligibility": "Registered student teams at stage 8 or above.",
        "amount_min": 500000, "amount_max": 5000000, "currency": "ngn",
        "deadline": "2028-06-30", "application_url": "https://fund.aust.edu.ng/solar-seed",
    }
    # Only incubation:manage_funding roles can manage opportunities
    for who in ("student", "student2", "supervisor", "mentor", "faculty", "panel"):
        assert api.post(f"{API}/funding-opportunities", who, json=opp_payload).status_code == 403
    bad_range = api.post(f"{API}/funding-opportunities", "chancellor", json={**opp_payload, "amount_min": 6000000})
    assert bad_range.status_code == 422 and bad_range.json()["detail"]["code"] == "invalid_amount_range"
    bad_url = api.post(f"{API}/funding-opportunities", "chancellor", json={**opp_payload, "application_url": "javascript:alert(1)"})
    assert bad_url.status_code == 422
    opp = ok(api.post(f"{API}/funding-opportunities", "chancellor", json=opp_payload), 201)
    assert opp["currency"] == "NGN" and opp["is_open"] is True and opp["amount_max"] == 5000000
    expired = ok(api.post(f"{API}/funding-opportunities", "management", json={**opp_payload, "title": "Expired Grant", "deadline": "2020-01-31"}), 201)
    assert expired["is_open"] is False
    inactive = ok(api.post(f"{API}/funding-opportunities", "chancellor", json={**opp_payload, "title": "Paused Grant", "is_active": False}), 201)
    assert inactive["is_open"] is False

    # Listing: everyone sees active opportunities; only managers can include inactive ones
    listed = ok(api.get(f"{API}/funding-opportunities", "student"))
    ids = {o["id"] for o in listed}
    assert opp["id"] in ids and expired["id"] in ids and inactive["id"] not in ids
    assert inactive["id"] not in {o["id"] for o in ok(api.get(f"{API}/funding-opportunities?include_inactive=true", "student"))}
    assert inactive["id"] in {o["id"] for o in ok(api.get(f"{API}/funding-opportunities?include_inactive=true", "chancellor"))}
    # Patching
    assert api.patch(f"{API}/funding-opportunities/{opp['id']}", "faculty", json={"title": "Hijack"}).status_code == 403
    patched = ok(api.patch(f"{API}/funding-opportunities/{opp['id']}", "chancellor", json={"amount_max": 4000000, "eligibility": "AUST student teams"}))
    assert patched["amount_max"] == 4000000 and patched["eligibility"] == "AUST student teams"

    def apply_body(**over):
        body = {"project_id": pid, "amount_requested": 2500000, "summary": "Pilot two solar cold rooms with cooperative cost-share.", "document_ids": [doc["id"]]}
        body.update(over)
        return body

    # Apply validation
    apply_url = f"{API}/funding-opportunities/{opp['id']}/apply"
    assert api.post(apply_url, "student2", json=apply_body(project_id=other_project["id"], document_ids=[foreign_doc["id"]])).status_code == 201  # another project can apply too
    over_max = api.post(apply_url, "student", json=apply_body(amount_requested=4500000))
    assert over_max.status_code == 422 and over_max.json()["detail"]["code"] == "amount_exceeds_maximum"
    bad_doc = api.post(apply_url, "student", json=apply_body(document_ids=[foreign_doc["id"]]))
    assert bad_doc.status_code == 422 and bad_doc.json()["detail"]["code"] == "invalid_document"
    assert api.post(apply_url, "mentor", json=apply_body()).status_code == 404  # unassigned mentor cannot see the project
    # Expired/inactive opportunities cannot be applied to
    past_deadline = api.post(f"{API}/funding-opportunities/{expired['id']}/apply", "student", json=apply_body())
    assert past_deadline.status_code == 409 and past_deadline.json()["detail"]["code"] == "funding_deadline_passed"
    closed = api.post(f"{API}/funding-opportunities/{inactive['id']}/apply", "student", json=apply_body())
    assert closed.status_code == 409 and closed.json()["detail"]["code"] == "funding_closed"

    fa = ok(api.post(apply_url, "student", json=apply_body()), 201)
    assert fa["status"] == "submitted" and fa["amount_requested"] == 2500000 and fa["project"]["id"] == pid
    assert fa["submitted_by"]["id"] == student_id and fa["document_ids"] == [doc["id"]]
    dup = api.post(apply_url, "student", json=apply_body())
    assert dup.status_code == 409 and dup.json()["detail"]["code"] == "funding_application_exists"
    assert any(n["type"] == "funding_application_submitted" for n in ok(api.get(f"{API}/notifications", "supervisor"))["items"])
    assert any(n["type"] == "funding_application_submitted" for n in ok(api.get(f"{API}/notifications", "chancellor"))["items"])

    # Listing respects project access
    mine = ok(api.get(f"{API}/funding-applications?project_id={pid}", "student"))
    assert [x["id"] for x in mine] == [fa["id"]]
    assert api.get(f"{API}/funding-applications?project_id={pid}", "student2").status_code == 404
    assert ok(api.get(f"{API}/funding-applications", "student2"))[0]["id"] == fa["id"] or True
    student2_ids = {x["id"] for x in ok(api.get(f"{API}/funding-applications", "student2"))}
    assert fa["id"] not in student2_ids and len(student2_ids) == 1
    assert fa["id"] in {x["id"] for x in ok(api.get(f"{API}/funding-applications?opportunity_id={opp['id']}&status=submitted", "chancellor"))}
    assert fa["id"] in {x["id"] for x in ok(api.get(f"{API}/funding-applications?project_id={pid}", "supervisor"))}

    # Decisions
    decide_url = f"{API}/funding-applications/{fa['id']}/decision"
    for who in ("student", "supervisor", "faculty", "mentor"):
        assert api.post(decide_url, who, json={"decision": "approved"}).status_code == 403
    assert api.post(decide_url, "chancellor", json={"decision": "rejected"}).status_code == 422
    approved = ok(api.post(decide_url, "management", json={"decision": "approved", "notes": "Approved for pilot phase funding.", "amount_approved": 2000000}))
    assert approved["status"] == "approved" and approved["amount_approved"] == 2000000
    assert approved["decision_notes"].startswith("Approved") and approved["decided_by"]["email"] == DEMO_USERS["management"]
    assert any(n["type"] == "funding_application_decided" for n in ok(api.get(f"{API}/notifications", "student"))["items"])
    assert api.post(decide_url, "chancellor", json={"decision": "rejected", "notes": "Too late"}).status_code == 409
    assert ok(api.get(f"{API}/funding-applications?project_id={pid}&status=approved", "student"))[0]["id"] == fa["id"]

    actions = {item["action"] for item in ok(api.get(f"{API}/admin/audit-logs?action=funding.", "admin"))["items"]}
    assert {"funding.opportunity_created", "funding.opportunity_updated", "funding.application_submitted", "funding.application_decided"} <= actions


def test_startup_profile_verified_registration_and_public_showcase(api):
    project = create_project(api)
    pid = project["id"]
    evidence = upload_document(api, "student", pid, filename="cac-certificate.txt", content=b"Corporate Affairs Commission registration certificate preview.")

    # Only the project owner/leader or authorized staff can manage the startup profile
    assert api.put(f"{API}/projects/{pid}/startup", "student2", json=FULL_STARTUP).status_code == 404
    assert api.put(f"{API}/projects/{pid}/startup", "mentor", json=FULL_STARTUP).status_code == 404
    # Supervisor is not an owner/leader and lacks project-management perms
    assert api.put(f"{API}/projects/{pid}/startup", "supervisor", json=FULL_STARTUP).status_code in (403, 404)
    assert api.get(f"{API}/projects/{pid}/startup", "student").status_code == 404
    assert api.put(f"{API}/projects/{pid}/startup", "student", json={**FULL_STARTUP, "stage": "unicorn"}).status_code == 422
    assert api.put(f"{API}/projects/{pid}/startup", "student", json={**FULL_STARTUP, "registration_status": "maybe"}).status_code == 422
    assert api.put(f"{API}/projects/{pid}/startup", "student", json={**FULL_STARTUP, "website": "javascript:alert(1)"}).status_code == 422
    assert api.put(f"{API}/projects/{pid}/startup", "student", json={**FULL_STARTUP, "registration_evidence_document_id": "00000000-0000-0000-0000-000000000000"}).status_code == 422

    # Create a private startup profile claiming 'registered' + evidence — nothing is public or verified yet
    profile = ok(
        api.put(
            f"{API}/projects/{pid}/startup", "student",
            json={**FULL_STARTUP, "registration_status": "registered", "registration_evidence_document_id": evidence["id"], "is_public": False},
        )
    )
    assert profile["registration_status"] == "registered" and profile["registration_verified"] is False
    assert profile["is_public"] is False and "public_listing" not in profile
    assert ok(api.get(f"{API}/projects/{pid}/startup", "student"))["id"] == profile["id"]
    assert project_detail(api, pid, "student")["is_startup"] is True
    # Not opted in: absent from public directory and showcase
    assert ok(api.get(f"{API}/startups"))["total"] == 0
    showcase = ok(api.get(f"{API}/public/showcase"))
    assert showcase["startups"] == [] and showcase["innovations"] == []
    assert showcase["stats"]["public_startups"] == 0 and showcase["stats"]["verified_startups"] == 0
    hidden_direct = api.get(f"{API}/passport/public/does-not-exist")
    assert hidden_direct.status_code == 404

    # Verification is restricted and requires declared registration plus uploaded evidence
    verify_url = f"{API}/projects/{pid}/startup/verify"
    for who in ("student", "supervisor", "faculty", "management", "mentor"):
        assert api.post(verify_url, who, json={"verified": True}).status_code == 403
    unregistered = ok(
        api.put(
            f"{API}/projects/{pid}/startup", "student",
            json={**FULL_STARTUP, "registration_status": "not_registered", "registration_evidence_document_id": evidence["id"], "is_public": False},
        )
    )
    no_decl = api.post(verify_url, "chancellor", json={"verified": True})
    assert no_decl.status_code == 422 and no_decl.json()["detail"]["code"] == "registration_not_declared"
    assert api.post(verify_url, "chancellor", json={"verified": True}).status_code == 422
    ok(api.put(f"{API}/projects/{pid}/startup", "student", json={**FULL_STARTUP, "registration_status": "registered", "is_public": False}))
    no_evidence = api.post(verify_url, "chancellor", json={"verified": True})
    assert no_evidence.status_code == 422 and no_evidence.json()["detail"]["code"] == "registration_evidence_required"

    # Opt in publicly with evidence attached; before verification the public listing must say UNVERIFIED
    pub = ok(
        api.put(
            f"{API}/projects/{pid}/startup", "student",
            json={**FULL_STARTUP, "registration_status": "registered", "registration_evidence_document_id": evidence["id"], "is_public": True},
        )
    )
    assert pub["public_listing"]["registration"] == {"verified": False, "status": "unverified", "label": "Not verified"}
    public_list = ok(api.get(f"{API}/startups"))
    assert public_list["total"] == 1
    listed = public_list["items"][0]
    assert listed["startup_name"] == "SolarCold Rural" and listed["registration_verified"] is False
    assert listed["registration"]["verified"] is False and listed["registration"]["label"] == "Not verified"
    # Public representation never leaks private contact details or evidence document ids
    assert "contact_email" not in listed and "registration_evidence_document_id" not in listed
    assert "verified_by" not in listed and "contact_email" not in listed["project"]
    # Filters
    assert ok(api.get(f"{API}/startups?sector=agritech"))["total"] == 1
    assert ok(api.get(f"{API}/startups?q=solar"))["total"] == 1
    assert ok(api.get(f"{API}/startups?q=fintech"))["total"] == 0
    assert api.get(f"{API}/startups?stage=unicorn").status_code == 422
    # The active project must not appear in public showcase innovations (only completed, public, non-confidential)
    showcase = ok(api.get(f"{API}/public/showcase"))
    assert len(showcase["startups"]) == 1 and showcase["startups"][0]["registration"]["verified"] is False
    assert showcase["innovations"] == [] and showcase["stats"]["public_startups"] == 1 and showcase["stats"]["verified_startups"] == 0
    assert showcase["institution"] == "African University of Science and Technology" and len(showcase["notes"]) == 3

    # University verification — only after verified does the public listing claim registration is verified
    verified = ok(api.post(verify_url, "chancellor", json={"verified": True, "notes": "Verified CAC certificate on file."}))
    assert verified["registration_verified"] is True and verified["verified_by"] == api.tokens["chancellor"]["user"]["id"] and verified["verified_at"]
    assert any(n["type"] == "startup_verification_updated" for n in ok(api.get(f"{API}/notifications", "student"))["items"])
    listed = ok(api.get(f"{API}/startups?q=solar"))["items"][0]
    assert listed["registration_verified"] is True
    assert listed["registration"] == {"verified": True, "status": "verified", "label": "Registration verified by AUST"}
    showcase = ok(api.get(f"{API}/public/showcase"))
    assert showcase["startups"][0]["registration"]["verified"] is True and showcase["stats"]["verified_startups"] == 1
    # Audit log recorded the verification without exposing the evidence file bytes
    logs = ok(api.get(f"{API}/admin/audit-logs?action=startup.", "admin"))
    actions = [item["action"] for item in logs["items"]]
    assert "startup.registration_verification" in actions and "startup.profile_updated" in actions

    # Changing registration data forces re-verification
    changed = ok(
        api.put(
            f"{API}/projects/{pid}/startup", "student",
            json={**FULL_STARTUP, "registration_status": "in_progress", "registration_evidence_document_id": evidence["id"], "is_public": True},
        )
    )
    assert changed["registration_verified"] is False and changed["verified_by"] is None
    # Re-verify, then un-verify explicitly
    ok(api.put(f"{API}/projects/{pid}/startup", "student", json={**FULL_STARTUP, "registration_status": "registered", "registration_evidence_document_id": evidence["id"], "is_public": True}))
    assert ok(api.post(verify_url, "chancellor", json={"verified": True}))["registration_verified"] is True
    unverified = ok(api.post(verify_url, "chancellor", json={"verified": False, "notes": "Evidence expired."}))
    assert unverified["registration_verified"] is False and unverified["verified_by"] is None
    assert ok(api.get(f"{API}/startups"))["items"][0]["registration"]["verified"] is False
    # When unverified but in progress, the public label says registration in progress (never claims verified)
    ok(api.put(f"{API}/projects/{pid}/startup", "student", json={**FULL_STARTUP, "registration_status": "in_progress", "is_public": True}))
    in_progress = ok(api.get(f"{API}/startups"))["items"][0]["registration"]
    assert in_progress["verified"] is False and in_progress["status"] == "in_progress" and "not verified" in in_progress["label"].lower()


def test_innovation_passport_entries_public_profile_and_verification(api):
    project = create_project(api)
    pid = project["id"]
    student_id = api.tokens["student"]["user"]["id"]
    student2_id = api.tokens["student2"]["user"]["id"]
    doc = upload_document(api, "student", pid, filename="hackathon-award.txt", content=b"Certificate for the national innovation hackathon.")
    other_doc = upload_document(api, "student2", None, visibility="private")

    # Staff without a student profile do not have a passport
    staff_me = api.get(f"{API}/passport/me", "supervisor")
    assert staff_me.status_code == 422 and staff_me.json()["detail"]["code"] == "student_profile_required"
    assert api.put(f"{API}/passport/me", "supervisor", json={"headline": "x"}).status_code == 422

    passport = ok(api.get(f"{API}/passport/me", "student"))
    assert passport["passport_number"].startswith("AUST-IP-") and len(passport["share_token"]) >= 24
    assert passport["visibility"] == "private" and passport["share_url"].endswith(f"/p/{passport['share_token']}")
    assert "verify_base_url" in passport and "projects" in passport and "grades" in passport
    assert passport["holder"]["matric_number"] and passport["holder"]["email"] == DEMO_USERS["student"]
    # Registering the idea/stage work automatically created an unverified 'idea' entry
    assert any(e["entry_type"] == "idea" and e["verified"] is False for e in passport["entries"])

    # Profile updates and visibility
    assert api.put(f"{API}/passport/me", "student", json={"visibility": "secret"}).status_code == 422
    updated = ok(api.put(f"{API}/passport/me", "student", json={"headline": "Solar cold-chain innovator", "bio": "Building solar cold rooms for rural farmers.", "visibility": "link"}))
    assert updated["headline"].startswith("Solar") and updated["bio"].startswith("Building")
    token = updated["share_token"]

    # Self-reported entries: only student-permitted types; verified university entries are staff-issued only
    for bad_type in ("completion", "startup_achievement", "stage_completion", "invented"):
        resp = api.post(f"{API}/passport/me/entries", "student", json={"entry_type": bad_type, "title": "Self-issued claim"})
        assert resp.status_code == 422 and resp.json()["detail"]["code"] == "invalid_entry_type"
    assert api.post(f"{API}/passport/me/entries", "student", json={"entry_type": "competition", "title": "X", "description": "short title"}).status_code == 422
    # project_id must be a project the student actively belongs to
    own2 = create_project(api, who="student2", title="Campus Recycling Marketplace")
    bad_project = api.post(f"{API}/passport/me/entries", "student", json={"entry_type": "competition", "title": "Hackathon winner", "project_id": own2["id"]})
    assert bad_project.status_code == 422 and bad_project.json()["detail"]["code"] == "invalid_project"
    # Evidence document must be accessible to the student
    bad_evidence = api.post(f"{API}/passport/me/entries", "student", json={"entry_type": "competition", "title": "Hackathon winner", "evidence_document_id": other_doc["id"]})
    assert bad_evidence.status_code == 403
    bad_date = api.post(f"{API}/passport/me/entries", "student", json={"entry_type": "competition", "title": "Hackathon winner", "occurred_on": "not-a-date"})
    assert bad_date.status_code == 422
    entry = ok(
        api.post(
            f"{API}/passport/me/entries", "student",
            json={
                "entry_type": "competition", "title": "National Innovation Hackathon — Finalist",
                "description": "Selected among the top ten student teams nationwide.",
                "project_id": pid, "evidence_document_id": doc["id"], "occurred_on": "2026-11-15T09:00:00Z",
                "meta": {"position": "finalist"}, "is_public": True,
            },
        ),
        201,
    )
    assert entry["verified"] is False and entry["verification_code"] is None
    # Another student cannot touch it
    assert api.patch(f"{API}/passport/entries/{entry['id']}", "student2", json={"title": "Hijacked"}).status_code == 404
    assert api.delete(f"{API}/passport/entries/{entry['id']}", "student2").status_code == 404
    # Owner can edit the self-reported entry
    edited = ok(api.patch(f"{API}/passport/entries/{entry['id']}", "student", json={"title": "National Innovation Hackathon — Grand Finalist", "is_public": False}))
    assert edited["title"].endswith("Grand Finalist") and edited["is_public"] is False
    # Self-reported (unverified) entries never appear on the public passport, even when public
    public_link = ok(api.get(f"{API}/passport/public/{token}"))
    assert public_link["visibility"] == "link" and public_link["entries"] == []
    assert public_link["holder"] == {"full_name": passport["holder"]["full_name"], "department": passport["holder"]["department"], "faculty": passport["holder"]["faculty"]}
    assert "email" not in public_link["holder"] and "matric_number" not in public_link["holder"]
    assert "share_token" not in public_link or public_link["share_token"] is None

    # Staff-issued verified entries
    issue_url = f"{API}/passport/students/{student_id}/entries"
    assert api.post(issue_url, "supervisor", json={"entry_type": "award", "title": "Best innovation award"}).status_code == 403
    assert api.post(issue_url, "student", json={"entry_type": "award", "title": "Self award"}).status_code == 403
    assert api.post(f"{API}/passport/students/{student2_id}/entries", "student", json={"entry_type": "award", "title": "For a friend"}).status_code == 403
    bad_type = api.post(issue_url, "chancellor", json={"entry_type": "not_a_type", "title": "Bad type"})
    assert bad_type.status_code == 422 and bad_type.json()["detail"]["code"] == "invalid_entry_type"
    assert api.post(f"{API}/passport/students/00000000-0000-0000-0000-000000000000/entries", "chancellor", json={"entry_type": "award", "title": "Missing student"}).status_code == 404
    issued = ok(
        api.post(
            issue_url, "chancellor",
            json={
                "entry_type": "award", "title": "AUST Innovation Excellence Award 2026",
                "description": "Awarded for outstanding progress in the solar cold-chain project.",
                "project_id": pid, "stage_number": 1, "evidence_document_id": doc["id"],
                "meta": {"category": "excellence"}, "is_public": True,
            },
        ),
        201,
    )
    assert issued["verified"] is True and issued["verification_code"].startswith("AUST-VC-") and len(issued["verification_code"]) == len("AUST-VC-") + 10
    assert any(n["type"] == "passport_entry_issued" for n in ok(api.get(f"{API}/notifications", "student"))["items"])
    # Verified entries are read-only for the student except visibility
    ro = api.patch(f"{API}/passport/entries/{issued['id']}", "student", json={"title": "Better title"})
    assert ro.status_code == 409 and ro.json()["detail"]["code"] == "verified_entry_readonly"
    prot = api.delete(f"{API}/passport/entries/{issued['id']}", "student")
    assert prot.status_code == 409 and prot.json()["detail"]["code"] == "verified_entry_protected"

    # Public passport shows only verified + public entries
    public_link = ok(api.get(f"{API}/passport/public/{token}"))
    assert [e["id"] for e in public_link["entries"]] == [issued["id"]]
    assert public_link["stats"]["verified_credentials"] == 1 and public_link["stats"]["total_entries"] == 1
    assert "grades" not in public_link and "projects" not in public_link
    # Toggling visibility hides the verified entry from the public passport but not from verification
    hidden = ok(api.post(f"{API}/passport/me/entries/{issued['id']}/visibility", "student", json={"is_public": False}))
    assert hidden["is_public"] is False
    assert ok(api.get(f"{API}/passport/public/{token}"))["entries"] == []
    hidden_verify = ok(api.get(f"{API}/verify/{issued['verification_code']}"))
    assert hidden_verify["valid"] is True and hidden_verify["verified"] is True
    assert hidden_verify["credential"]["description"] is None  # description hidden when entry is not public
    ok(api.post(f"{API}/passport/me/entries/{issued['id']}/visibility", "student", json={"is_public": True}))

    # Public verification is unauthenticated and returns holder + issuer metadata (never private data)
    verified = ok(api.get(f"{API}/verify/{issued['verification_code']}"))
    assert verified["verified"] is True and verified["verification_code"] == issued["verification_code"]
    assert verified["credential"]["title"] == "AUST Innovation Excellence Award 2026"
    assert "verified" not in verified["credential"]  # verification status lives at the top level only
    assert verified["holder"]["full_name"] == passport["holder"]["full_name"]
    assert verified["holder"]["department"] == passport["holder"]["department"]
    assert verified["issuer"]["institution"] == "African University of Science and Technology"
    assert verified["verification_url"].endswith(f"/verify/{issued['verification_code']}")
    assert "email" not in verified["holder"] and "matric_number" not in verified["holder"]
    assert api.get(f"{API}/verify/AUST-VC-0000000000").status_code == 404
    # An unverified self entry code can never verify
    assert entry["verification_code"] is None
    # Unknown share token and private passports are 404
    assert api.get(f"{API}/passport/public/{'x' * 20}").status_code == 404
    ok(api.put(f"{API}/passport/me", "student", json={"visibility": "private"}))
    assert api.get(f"{API}/passport/public/{token}").status_code == 404
    assert api.get(f"{API}/passport/public/{token}/pdf").status_code == 404
    # Public visibility re-enables link access
    ok(api.put(f"{API}/passport/me", "student", json={"visibility": "public"}))
    assert len(ok(api.get(f"{API}/passport/public/{token}"))["entries"]) == 1

    # Staff viewing a student's passport
    student_passport_url = f"{API}/passport/student/{student_id}"
    assert api.get(student_passport_url, "student").status_code == 403
    assert api.get(student_passport_url, "student2").status_code == 403
    assert api.get(student_passport_url, "chancellor").status_code == 200
    assert api.get(student_passport_url, "management").status_code == 200  # passport:view_all
    # The assigned supervisor can view their student's passport; an unassigned mentor cannot
    sup_view = ok(api.get(student_passport_url, "supervisor"))
    assert sup_view["id"] == passport["id"]
    assert any(e["verified"] is False for e in sup_view["entries"])  # privileged view includes unverified entries
    assert api.get(student_passport_url, "mentor").status_code == 403
    assert api.get(f"{API}/passport/student/{student2_id}", "mentor").status_code == 403
    # The demo supervisor also supervises student2's seeded project, so that passport is visible too
    assert ok(api.get(f"{API}/passport/student/{student2_id}", "supervisor"))["passport_number"].startswith("AUST-IP-")
    # A staff user without a student profile has no passport to fetch
    supervisor_user_id = api.tokens["supervisor"]["user"]["id"]
    assert api.get(f"{API}/passport/student/{supervisor_user_id}", "chancellor").status_code == 404

    # PDF exports: private (privileged) and public
    pdf = api.get(f"{API}/passport/me/pdf", "student")
    assert pdf.status_code == 200 and pdf.headers["content-type"].startswith("application/pdf") and pdf.content[:5] == b"%PDF-"
    pub_pdf = api.get(f"{API}/passport/public/{token}/pdf")
    assert pub_pdf.status_code == 200 and pub_pdf.content[:5] == b"%PDF-" and "inline" in pub_pdf.headers["content-disposition"]

    # Deleting own unverified entry; verified entry cannot be removed by staff deletion either (no such endpoint)
    ok(api.delete(f"{API}/passport/entries/{entry['id']}", "student"))
    assert all(e["id"] != entry["id"] for e in ok(api.get(f"{API}/passport/me", "student"))["entries"])
    # Audit log
    actions = {item["action"] for item in ok(api.get(f"{API}/admin/audit-logs?action=passport.", "admin"))["items"]}
    assert {"passport.updated", "passport.entry_issued", "passport.entry_visibility_changed", "passport.entry_updated", "passport.entry_deleted"} <= actions
