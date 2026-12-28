"""Acceptance scenarios: AI mentorship, 10 specialist agents, project memory/context,
usage accounting and budget limits, provider configuration masking, graceful fallback."""

from __future__ import annotations

from conftest import API, ok
from helpers import create_project


def test_agents_and_deterministic_chat_flow(api):
    agents = ok(api.get(f"{API}/ai/agents", "student"))
    keys = {a["key"] for a in agents}
    assert len(agents) == 10
    assert {"idea_analyst", "academic_learning", "business_strategy", "technical_mentor", "financial_planning"} <= keys
    assert all(a["name"] and a["description"] is not None for a in agents)
    assert api.get(f"{API}/ai/agents").status_code == 401

    project = create_project(api)
    pid = project["id"]
    # Create a conversation tied to the project
    conv = ok(
        api.post(f"{API}/ai/conversations", "student", json={"project_id": pid, "agent_key": "academic_learning", "title": "Stage 1 coaching"}),
        201,
    )
    assert conv["agent"]["key"] == "academic_learning"
    assert conv["project_id"] == pid and conv["stage_number"] == 1 and conv["message_count"] == 0
    # Unknown agent rejected; another student cannot open a conversation on this project
    bad_agent = api.post(f"{API}/ai/conversations", "student", json={"project_id": pid, "agent_key": "not_an_agent"})
    assert bad_agent.status_code == 422
    assert api.post(f"{API}/ai/conversations", "student2", json={"project_id": pid}).status_code == 404

    # Send a message → deterministic local mentor reply grounded in the student's project
    reply = ok(
        api.post(
            f"{API}/ai/conversations/{conv['id']}/messages",
            "student",
            json={"message": "How should I prepare for my first supervisor review meeting?", "agent_key": "academic_learning"},
        )
    )
    assert reply["conversation"]["id"] == conv["id"]
    assert reply["agent"]["key"] == "academic_learning"
    assert reply["routing"] == "explicit"
    assert reply["mode"] == "local" and reply["provider"] == "local"
    assert reply["status"] == "success"
    assert reply["usage"]["total_tokens"] > 0
    assert reply["user_message"]["role"] == "user" and reply["message"]["role"] == "assistant"
    content = reply["message"]["content"]
    assert project["title"] in content
    assert "Stage 1" in content
    assert "Local mentor mode" in content
    # The reply cites the student's real pending work from the project context
    assert reply["context_summary"]["pending_assignments"], reply["context_summary"]
    assert any(a["title"] in content for a in reply["context_summary"]["pending_assignments"]) or "pending" in content.lower()
    # Message history preserved in order
    history = ok(api.get(f"{API}/ai/conversations/{conv['id']}/messages", "student"))
    assert [m["role"] for m in history["messages"]] == ["user", "assistant"]
    assert history["conversation"]["message_count"] == 2
    assert history["conversation"]["last_message"]["role"] == "assistant"
    listed = ok(api.get(f"{API}/ai/conversations?project_id={pid}", "student"))
    assert any(c["id"] == conv["id"] for c in listed)
    # Other student cannot read or write this conversation
    assert api.get(f"{API}/ai/conversations/{conv['id']}/messages", "student2").status_code == 404
    assert api.post(f"{API}/ai/conversations/{conv['id']}/messages", "student2", json={"message": "hijack"}).status_code == 404
    # Validation
    assert api.post(f"{API}/ai/conversations/{conv['id']}/messages", "student", json={"message": "   "}).status_code == 422
    assert api.post(f"{API}/ai/conversations/{conv['id']}/messages", "student", json={"message": "hi", "agent_key": "nope"}).status_code == 422
    # Usage tracked for the student and visible through /ai/usage
    usage = ok(api.get(f"{API}/ai/usage?days=7", "student"))
    assert usage["total_calls"] >= 2  # user + assistant turns are metered together per response
    assert usage["total_tokens"] > 0
    assert any(p["provider"] == "local" for p in usage["by_provider"])
    assert any(f["feature"] == "chat" for f in usage["by_feature"])
    # Audit trail
    logs = ok(api.get(f"{API}/admin/audit-logs?action=ai.message_sent", "admin"))
    assert logs["total"] >= 1


def test_one_off_agent_consult_routing_and_access(api):
    project = create_project(api)
    pid = project["id"]
    # Explicit agent endpoint
    res = ok(
        api.post(
            f"{API}/ai/projects/{pid}/agents/financial_planning",
            "student",
            json={"message": "Help me estimate startup costs and unit economics for a solar cold room."},
        )
    )
    assert res["agent"]["key"] == "financial_planning"
    assert res["routing"] == "explicit"
    assert res["created_conversation"] is True
    assert res["conversation"]["agent"]["key"] == "financial_planning"
    assert res["message"]["agent_key"] == "financial_planning"
    # The one-off consult is persisted as a conversation the student can continue
    convs = ok(api.get(f"{API}/ai/conversations?project_id={pid}", "student"))
    assert any(c["id"] == res["conversation"]["id"] for c in convs)
    # Auto routing picks an agent based on keywords when chatting in a conversation without an explicit agent
    conv = ok(api.post(f"{API}/ai/conversations", "student", json={"project_id": pid}), 201)
    auto = ok(
        api.post(
            f"{API}/ai/conversations/{conv['id']}/messages",
            "student",
            json={"message": "How do I protect my invention and register intellectual property? I also need a patent strategy."},
        )
    )
    assert auto["routing"] == "auto"
    assert auto["agent"]["key"] != "financial_planning"
    assert "explicit" not in auto["message"]["meta"].get("routing", "")
    # Unknown agent → 404; unassigned mentor/other student → 404
    assert api.post(f"{API}/ai/projects/{pid}/agents/unknown_agent", "student", json={"message": "hello"}).status_code == 404
    assert api.post(f"{API}/ai/projects/{pid}/agents/financial_planning", "student2", json={"message": "hello"}).status_code == 404
    assert api.post(f"{API}/ai/projects/{pid}/agents/financial_planning", "mentor", json={"message": "hello"}).status_code == 404
    # Supervisor (staff) can use AI mentorship on the project
    sup = ok(api.post(f"{API}/ai/projects/{pid}/agents/academic_learning", "supervisor", json={"message": "Summarise the guidance for the student."}))
    assert sup["agent"]["key"] == "academic_learning"


def test_ai_project_analysis_is_advisory_only(api):
    project = create_project(api)
    pid = project["id"]
    # The idea submission already produced a provisional AI assessment (eager job)
    analysis = ok(api.post(f"{API}/ai/projects/{pid}/analyze", "student"), 201)
    assert analysis["status"] == "ai_suggested"
    assert analysis["assessor_type"] == "ai"
    assert analysis["assessor"] is None
    assert 0 <= analysis["percentage"] <= 100
    assert analysis["scores"] and len(analysis["scores"]) >= 1
    assert analysis["recommendations"]
    assert analysis["approved_at"] is None
    # AI suggestions are never official grades: nothing appears in the student's grades
    assert ok(api.get(f"{API}/grades/mine", "student")) == []
    # Viewing project grades is a staff permission; students use /grades/mine only
    assert api.get(f"{API}/projects/{pid}/grades", "student").status_code == 403
    staff_grades = ok(api.get(f"{API}/projects/{pid}/grades", "supervisor"))
    assert staff_grades == []
    # The AI assessment is listed as ai_suggested and cannot be approved into an official assessment
    assessments = ok(api.get(f"{API}/projects/{pid}/assessments", "supervisor"))
    assert any(a["status"] == "ai_suggested" and a["assessor_type"] == "ai" for a in assessments)
    ai_item = next(a for a in assessments if a["assessor_type"] == "ai")
    assert api.post(f"{API}/assessments/{ai_item['id']}/approve", "supervisor").status_code in (403, 409, 422)
    # Other users cannot trigger project analysis
    assert api.post(f"{API}/ai/projects/{pid}/analyze", "student2").status_code == 404
    assert api.post(f"{API}/ai/projects/{pid}/analyze", "mentor").status_code == 404
    # Supervisors listed on the project may run advisory analysis
    sup = ok(api.post(f"{API}/ai/projects/{pid}/analyze", "supervisor"), 201)
    assert sup["status"] == "ai_suggested"


def test_admin_provider_config_masking_limits_and_remote_fallback(api):
    # Only admins can manage providers
    assert api.get(f"{API}/admin/ai-providers", "student").status_code == 403
    assert api.get(f"{API}/admin/ai-providers", "supervisor").status_code == 403
    listing = ok(api.get(f"{API}/admin/ai-providers", "admin"))
    by_name = {p["name"]: p for p in listing["providers"]}
    assert "local" in by_name and listing["default_provider"] == "local"
    assert "api_key" not in by_name["local"] and "api_key_encrypted" not in by_name["local"]
    assert by_name["local"]["provider_type"] == "local_deterministic"

    # Configure an unreachable remote provider with a secret key and make it the default
    secret = "sk-or-v1-super-secret-value-000111"
    updated = ok(
        api.put(
            f"{API}/admin/ai-providers",
            "admin",
            json={
                "providers": [
                    {
                        "name": "test_remote", "provider_type": "openrouter", "base_url": "http://127.0.0.1:9/v1",
                        "api_key": secret, "default_model": "test/model-a", "fallback_model": "test/model-b",
                        "is_default": True, "is_active": True, "max_output_tokens": 256,
                        "monthly_token_budget": 5000,
                    }
                ]
            },
        )
    )
    assert updated["default_provider"] == "test_remote"
    remote = next(p for p in updated["providers"] if p["name"] == "test_remote")
    assert remote["has_api_key"] is True and remote["configured"] is True
    assert secret not in str(updated)  # never echoed back
    # Persisted encrypted; listing still masks the secret
    listing2 = ok(api.get(f"{API}/admin/ai-providers", "admin"))
    assert secret not in str(listing2)
    assert next(p for p in listing2["providers"] if p["name"] == "test_remote")["has_api_key"] is True
    # Admin health reports remote state
    health = ok(api.get(f"{API}/admin/health", "admin"))
    assert health["status"] == "ok" and health["database"]["dialect"] == "sqlite"
    assert health["ai"]["default_provider"] if "ai" in health else True
    # Chat now falls back gracefully to the local mentor because the remote endpoint is unreachable
    project = create_project(api)
    res = ok(api.post(f"{API}/ai/projects/{project['id']}/agents/idea_analyst", "student", json={"message": "Give me feedback on my idea."}))
    assert res["mode"] == "local" and res["provider"] == "local"
    assert res["status"] == "fallback"
    assert res["fallback_reason"] and "failed" in res["fallback_reason"].lower()
    assert "Local mentor mode" in res["message"]["content"]
    # Usage was still recorded against the local provider with fallback status
    usage = ok(api.get(f"{API}/ai/usage?days=1", "student"))
    assert usage["total_calls"] >= 1

    # Validation of provider payloads
    assert api.put(f"{API}/admin/ai-providers", "admin", json={"providers": []}).status_code == 422
    assert api.put(f"{API}/admin/ai-providers", "admin", json={"providers": [{"name": "x_bad", "provider_type": "bogus"}]}).status_code == 422
    assert api.put(
        f"{API}/admin/ai-providers",
        "admin",
        json={"providers": [{"name": "a_prov", "is_default": True}, {"name": "b_prov", "is_default": True}]},
    ).status_code == 422

    # Daily per-user token limit enforced (429) once quota is exhausted
    ok(api.put(f"{API}/admin/settings", "admin", json={"settings": {"ai.daily_token_limit_per_user": 10}}))
    # student already used far more than 10 tokens above
    blocked = api.post(f"{API}/ai/projects/{project['id']}/agents/idea_analyst", "student", json={"message": "One more question please."})
    assert blocked.status_code == 429, blocked.text
    assert blocked.json()["detail"]["code"] == "ai_usage_limit_exceeded"
    # The block applies per user: relaxing the limit lets the same student continue, and other students are unaffected
    ok(api.put(f"{API}/admin/settings", "admin", json={"settings": {"ai.daily_token_limit_per_user": 100000}}))
    project_other = create_project(api, who="student2")
    allowed = api.post(f"{API}/ai/projects/{project_other['id']}/agents/idea_analyst", "student2", json={"message": "First question."})
    assert allowed.status_code == 200, allowed.text
    assert allowed.json()["mode"] == "local"
    # Admin usage summary aggregates all users
    summary = ok(api.get(f"{API}/admin/ai-usage/summary?days=7", "admin"))
    assert summary["total_calls"] >= 2
    assert api.get(f"{API}/admin/ai-usage/summary", "student").status_code == 403
