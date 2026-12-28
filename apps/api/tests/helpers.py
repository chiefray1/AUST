"""Reusable API workflow helpers for the acceptance test-suite."""

from __future__ import annotations

from conftest import API, ok

IDEA_BASE = {
    "title": "Solar-Powered Cold Storage for Rural Farmers",
    "problem_statement": "Smallholder farmers lose up to forty percent of their tomato and pepper harvest because there is no affordable cold storage near rural markets.",
    "proposed_solution": "A modular solar-powered cold room with pay-as-you-store mobile payments, remote temperature monitoring and cooperative bulk booking for farmer clusters.",
    "target_audience": "Smallholder vegetable farmers, rural agricultural cooperatives and off-grid market associations.",
    "expected_impact": "Cut post-harvest losses by half, raise farmer incomes by a third and reduce diesel use in rural cold chains.",
    "existing_alternatives": "Diesel generators, expensive imported cold rooms and middlemen who buy produce at very low farm-gate prices.",
    "differentiation": "Solar-hybrid cooling with cooperative pay-per-crate pricing and GSM fallback monitoring tailored to low-connectivity rural areas.",
    "required_resources": "Cold room components, solar panels and batteries, pilot cooperative, mobile money merchant account.",
    "technical_requirements": "Solar photovoltaic system, thermal storage cells, IoT temperature controller, USSD and mobile payment integration.",
    "expected_timeline": "Ten months across the ten innovation stages, with a pilot in month six.",
    "is_team": True,
    "ip_declaration": True,
    "visibility": "private",
    "confidentiality_level": "standard",
}


def categories(api, who="student"):
    return ok(api.get(f"{API}/university/categories", who))


def first_category_id(api, who="student") -> str:
    return categories(api, who)[0]["id"]


def create_idea(api, who="student", **overrides) -> dict:
    payload = dict(IDEA_BASE)
    payload["category_id"] = first_category_id(api, who)
    payload.update(overrides)
    return ok(api.post(f"{API}/ideas", who, json=payload), 201)


def submit_idea(api, idea_id: str, who="student") -> dict:
    return ok(api.post(f"{API}/ideas/{idea_id}/submit", who))


def create_project(api, who="student", **overrides) -> dict:
    """Create an idea and submit it, returning the created project brief."""
    idea = create_idea(api, who=who, **overrides)
    result = submit_idea(api, idea["id"], who=who)
    return result["project"]


def upload_document(api, who, project_id: str | None = None, *, filename="concept-note.txt", content=b"Concept note for the innovation project.", title=None, category="general", visibility="team", stage_number=None):
    data = {"category": category, "visibility": visibility}
    if project_id:
        data["project_id"] = project_id
    if title:
        data["title"] = title
    if stage_number is not None:
        data["stage_number"] = str(stage_number)
    return ok(
        api.post(
            f"{API}/documents",
            who,
            data=data,
            files={"file": (filename, content, "text/plain")},
        ),
        201,
    )


def project_stages(api, project_id: str, who="student") -> list[dict]:
    return ok(api.get(f"{API}/projects/{project_id}/stages", who))["stages"]


def project_detail(api, project_id: str, who="student") -> dict:
    return ok(api.get(f"{API}/projects/{project_id}", who))


def list_assignments(api, project_id: str, who="student", stage_number: int | None = None) -> list[dict]:
    url = f"{API}/projects/{project_id}/assignments"
    if stage_number is not None:
        url += f"?stage_number={stage_number}"
    return ok(api.get(url, who))


def list_milestones(api, project_id: str, who="student", stage_number: int | None = None) -> list[dict]:
    url = f"{API}/projects/{project_id}/milestones"
    if stage_number is not None:
        url += f"?stage_number={stage_number}"
    return ok(api.get(url, who))


def list_tasks(api, project_id: str, who="student", stage_number: int | None = None) -> list[dict]:
    url = f"{API}/projects/{project_id}/tasks"
    if stage_number is not None:
        url += f"?stage_number={stage_number}"
    return ok(api.get(url, who))


SUBMISSION_TEXT = (
    "This submission documents the team's completed work for this stage requirement, including the problem evidence, "
    "the proposed approach, assumptions tested, results so far and a clear plan for the next iteration."
)


def complete_stage(api, project_id: str, stage_number: int, *, student="student", supervisor="supervisor", approve_stage: bool = True):
    """Drive a stage through the full compliant lifecycle.

    1. Submit every active required assignment.
    2. Approve (or submit) each milestone.
    3. Submit the stage and approve it as the supervisor.
    """
    assignments = [a for a in list_assignments(api, project_id, student) if a["stage_number"] == stage_number and a.get("is_active", True)]
    submissions = []
    for a in assignments:
        if a["is_required"] and (not a.get("latest_submission") or a["latest_submission"]["status"] in {"revision_requested", "rejected"}):
            sub = ok(
                api.post(
                    f"{API}/assignments/{a['id']}/submissions",
                    student,
                    json={"content": SUBMISSION_TEXT + f" (Assignment: {a['title']})"},
                ),
                201,
            )
            submissions.append(sub)
    milestones = [m for m in list_milestones(api, project_id, student) if m["stage_number"] == stage_number]
    for m in milestones:
        if m["status"] == "pending":
            ok(api.post(f"{API}/milestones/{m['id']}/submit", student, json={"note": "Milestone deliverable attached and ready for review."}))
            ok(api.post(f"{API}/milestones/{m['id']}/approve", supervisor, json={"note": "Milestone reviewed and approved."}))
        elif m["status"] == "submitted":
            ok(api.post(f"{API}/milestones/{m['id']}/approve", supervisor, json={"note": "Milestone reviewed and approved."}))
    stage = ok(api.post(f"{API}/projects/{project_id}/stages/{stage_number}/submit", student))
    assert stage["status"] == "submitted"
    if approve_stage:
        approved = ok(api.post(f"{API}/projects/{project_id}/stages/{stage_number}/approve", supervisor, json={"notes": "Stage work approved."}))
        assert approved["stage"]["status"] == "approved"
        return approved["stage"]
    return stage
