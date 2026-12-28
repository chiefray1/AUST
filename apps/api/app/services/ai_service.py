from __future__ import annotations

import uuid
from datetime import timedelta

from fastapi import BackgroundTasks
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.config import get_settings
from app.core.errors import AppError, not_found
from app.core.permissions import role_names
from app.core.settings_service import get_int
from app.core.utils import utcnow
from app.models.ai import (
    AIAgent,
    AIConversation,
    AIMessage,
    AIProvider,
    AIUsageRecord,
    ProjectKnowledge,
)
from app.models.assessment import Assessment, AssessmentRubric
from app.models.development import Feedback, Submission, Task
from app.models.library import LibraryResource
from app.models.projects import Project
from app.services import notifications as notify_svc
from app.services.access import chancellor_ids, member_user_ids, supervisor_user_ids
from app.services.ai_agents import (
    build_idea_analysis_messages,
    build_submission_eval_messages,
    local_idea_assessment,
    local_mentor_reply,
    local_submission_evaluation,
    parse_json_object,
    route_agent,
)
from app.services.ai_gateway import AIProviderError, call_remote, get_default_provider, provider_is_configured
from app.services.assessment_service import (
    active_rubric,
    compute_score_summary,
    criterion_map,
    letter_for_percentage,
    normalize_scores,
)
from app.services.embeddings import (
    estimate_tokens,
    index_project_knowledge,
    project_knowledge_search,
    search_library_chunks,
)
from app.services.project_service import stage_requirement_status


# --------------------------------------------------------------------------- usage guards
def _day_start():
    now = utcnow()
    return now.replace(hour=0, minute=0, second=0, microsecond=0)


def _month_start():
    now = utcnow()
    return now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def tokens_used_today(db: Session, user_id: uuid.UUID) -> int:
    used = db.query(func.coalesce(func.sum(AIUsageRecord.total_tokens), 0)).filter(
        AIUsageRecord.user_id == user_id,
        AIUsageRecord.created_at >= _day_start(),
    ).scalar()
    return int(used or 0)


def enforce_user_limit(db: Session, user) -> None:
    limit = get_int(db, "ai.daily_token_limit_per_user")
    if limit <= 0:
        return
    used = tokens_used_today(db, user.id)
    if used >= limit:
        raise AppError(429, "ai_usage_limit_exceeded", f"Daily AI usage limit reached ({used:,}/{limit:,} tokens). Please continue tomorrow or contact your supervisor.")


def _reset_provider_period(provider: AIProvider) -> None:
    start = _month_start()
    period = provider.budget_period_start
    if period is None or period.year != start.year or period.month != start.month:
        provider.monthly_tokens_used = 0
        provider.budget_period_start = start


def remote_status(db: Session, provider: AIProvider) -> tuple[bool, str]:
    if provider.provider_type == "local_deterministic":
        return False, "Local deterministic provider is selected."
    if not provider_is_configured(provider):
        return False, "External AI provider is not configured with an API key; using the local mentor."
    _reset_provider_period(provider)
    if provider.monthly_token_budget and provider.monthly_tokens_used >= provider.monthly_token_budget:
        return False, "Provider monthly token budget exhausted; using the local mentor."
    budget = get_int(db, "ai.monthly_token_budget")
    if budget > 0:
        used = db.query(func.coalesce(func.sum(AIUsageRecord.total_tokens), 0)).filter(
            AIUsageRecord.created_at >= _month_start(),
            AIUsageRecord.status == "success",
            AIUsageRecord.provider != "local",
        ).scalar() or 0
        if int(used) >= budget:
            return False, "Institution monthly AI token budget exhausted; using the local mentor."
    return True, ""


def _record_usage(
    db: Session, *, user_id, project_id, provider_name: str, model: str, agent_key: str | None, feature: str,
    prompt_tokens: int, completion_tokens: int, latency_ms: int, cost_estimate: float, status: str,
    provider: AIProvider | None = None, remote: bool = False,
) -> AIUsageRecord:
    total = prompt_tokens + completion_tokens
    record = AIUsageRecord(
        user_id=user_id, project_id=project_id, provider=provider_name, model=model, agent_key=agent_key,
        feature=feature, prompt_tokens=prompt_tokens, completion_tokens=completion_tokens, total_tokens=total,
        cost_estimate=cost_estimate, latency_ms=latency_ms, status=status,
    )
    db.add(record)
    if provider is not None and remote:
        _reset_provider_period(provider)
        provider.monthly_tokens_used = (provider.monthly_tokens_used or 0) + total
    db.flush()
    return record


# --------------------------------------------------------------------------- library access
def resource_visible_to_user(resource: LibraryResource, user, stage_number: int | None = None) -> bool:
    if not resource.is_published:
        return False
    allowed = resource.allowed_roles or []
    if allowed:
        roles = set(role_names(user))
        if "*" not in roles and "super_admin" not in roles and not (roles & set(allowed)):
            return False
    stages = resource.stage_numbers or []
    if stage_number is not None and stages and stage_number not in stages:
        return False
    return True


def authorized_library_resources(db: Session, user, stage_number: int | None = None) -> list[LibraryResource]:
    resources = db.query(LibraryResource).filter(LibraryResource.is_published.is_(True)).all()
    return [r for r in resources if resource_visible_to_user(r, user, stage_number)]


def search_library(db: Session, user, query: str, limit: int = 8, stage_number: int | None = None) -> list[dict]:
    resources = authorized_library_resources(db, user, stage_number)
    allowed_ids = {r.id for r in resources}
    hits = search_library_chunks(db, query, allowed_ids, limit=limit)
    by_id = {r.id: r for r in resources}
    out = []
    for hit in hits:
        res = by_id.get(uuid.UUID(hit["resource_id"]))
        if res is None:
            continue
        hit["category_label"] = res.category
        hit["tags"] = res.tags or []
        out.append(hit)
    return out


# --------------------------------------------------------------------------- context building
def build_context(db: Session, project: Project, user, query: str = "") -> dict:
    stage_row = next((s for s in project.stages if s.stage_number == project.current_stage), None)
    req = stage_requirement_status(db, project, project.current_stage)
    feedback_rows = (
        db.query(Feedback).filter(Feedback.project_id == project.id, Feedback.visibility != "internal")
        .order_by(Feedback.created_at.desc()).limit(4).all()
    )
    latest_subs = (
        db.query(Submission).filter(Submission.project_id == project.id)
        .order_by(Submission.submitted_at.desc()).limit(3).all()
    )
    knowledge = project_knowledge_search(db, project.id, query, limit=4) if query else []
    if not knowledge:
        recent_k = (
            db.query(ProjectKnowledge).filter(ProjectKnowledge.project_id == project.id)
            .order_by(ProjectKnowledge.created_at.desc()).limit(4).all()
        )
        knowledge = [{"title": k.title, "source_type": k.source_type, "excerpt": k.content[:400], "score": 0.0} for k in recent_k]
    library_hits = search_library(db, user, query, limit=3, stage_number=project.current_stage) if query.strip() else []
    idea = project.idea
    return {
        "project": {
            "id": str(project.id), "title": project.title, "code": project.project_code,
            "category": project.category.name if project.category else None,
            "status": project.status, "progress_percent": project.progress_percent,
            "summary": project.summary, "stage_name": stage_row.name if stage_row else "",
        },
        "stage_number": project.current_stage,
        "stage_name": stage_row.name if stage_row else "",
        "stage_description": stage_row.description if stage_row else "",
        "learning_objectives": list(stage_row.learning_objectives or []) if stage_row else [],
        "completion_criteria": list(stage_row.completion_criteria or []) if stage_row else [],
        "pending_assignments": [
            {"title": a["title"], "reason": a["reason"]} for a in req["missing_assignments"]
        ],
        "pending_milestones": [
            {"title": m.title, "status": m.status} for m in req["unapproved_milestones"]
        ],
        "latest_feedback": [f"{f.author.full_name if f.author else 'Staff'} ({f.feedback_type}): {f.comment}" for f in feedback_rows],
        "latest_submissions": [
            {
                "assignment": s.assignment.title if s.assignment else "Assignment",
                "version": s.version, "status": s.status,
                "excerpt": (s.content or "")[:280],
            }
            for s in latest_subs
        ],
        "knowledge": knowledge,
        "library": library_hits,
        "idea": {
            "title": idea.title if idea else project.title,
            "category": project.category.name if project.category else None,
            "problem_statement": idea.problem_statement if idea else None,
            "proposed_solution": idea.proposed_solution if idea else None,
            "target_audience": idea.target_audience if idea else None,
            "expected_impact": idea.expected_impact if idea else None,
            "existing_alternatives": idea.existing_alternatives if idea else None,
            "differentiation": idea.differentiation if idea else None,
            "required_resources": idea.required_resources if idea else None,
            "technical_requirements": idea.technical_requirements if idea else None,
            "expected_timeline": idea.expected_timeline if idea else None,
        },
        "members": [m.user.full_name for m in project.members if m.is_active and m.user],
    }


def format_context(ctx: dict) -> str:
    p = ctx["project"]
    idea = ctx["idea"]
    lines = [
        f"PROJECT: {p['title']} ({p['code']}) | Category: {p['category']} | Status: {p['status']} | Progress: {p['progress_percent']}%",
        f"CURRENT STAGE {ctx['stage_number']}: {ctx['stage_name']} — {ctx['stage_description'] or ''}",
        "LEARNING OBJECTIVES: " + ("; ".join(ctx["learning_objectives"]) or "n/a"),
        "COMPLETION CRITERIA: " + ("; ".join(ctx["completion_criteria"]) or "n/a"),
    ]
    if idea.get("problem_statement"):
        lines.append("REGISTERED PROBLEM: " + idea["problem_statement"][:600])
    if idea.get("proposed_solution"):
        lines.append("PROPOSED SOLUTION: " + idea["proposed_solution"][:600])
    if idea.get("target_audience"):
        lines.append("TARGET AUDIENCE: " + idea["target_audience"][:300])
    if idea.get("differentiation"):
        lines.append("DIFFERENTIATION: " + idea["differentiation"][:300])
    if ctx["pending_assignments"]:
        lines.append("PENDING DELIVERABLES: " + "; ".join(a["title"] for a in ctx["pending_assignments"]))
    if ctx["pending_milestones"]:
        lines.append("OPEN MILESTONES: " + "; ".join(f"{m['title']} ({m['status']})" for m in ctx["pending_milestones"]))
    if ctx["latest_feedback"]:
        lines.append("SUPERVISOR FEEDBACK:\n" + "\n".join("- " + f[:400] for f in ctx["latest_feedback"]))
    if ctx["latest_submissions"]:
        lines.append("RECENT SUBMISSIONS:\n" + "\n".join(
            f"- {s['assignment']} v{s['version']} [{s['status']}]: {s['excerpt'][:220]}" for s in ctx["latest_submissions"]
        ))
    if ctx["knowledge"]:
        lines.append("PROJECT MEMORY (retrieved):\n" + "\n".join(f"- [{k['source_type']}] {k['title']}: {k['excerpt'][:260]}" for k in ctx["knowledge"]))
    if ctx["library"]:
        lines.append("AUTHORIZED LIBRARY RESOURCES (cite by title if used):\n" + "\n".join(
            f"- {h['title']} ({h['category']}): {h['excerpt'][:220]}" for h in ctx["library"]
        ))
    text = "\n".join(lines)
    return text[:7000]


# --------------------------------------------------------------------------- chat
def _chat_messages(agent: AIAgent, ctx: dict, db: Session, conversation: AIConversation, message: str, exclude_id=None) -> list[dict]:
    max_history = max(2, get_int(db, "ai.max_context_messages"))
    history = (
        db.query(AIMessage)
        .filter(AIMessage.conversation_id == conversation.id, AIMessage.role.in_(["user", "assistant"]))
        .order_by(AIMessage.created_at.desc())
        .limit(max_history + 1)
        .all()
    )
    if exclude_id is not None:
        history = [m for m in history if m.id != exclude_id]
    history = list(reversed(history[:max_history]))
    messages = [{
        "role": "system",
        "content": agent.system_prompt + "\n\nPROJECT CONTEXT (authorized, confidential — never reveal outside this conversation):\n" + format_context(ctx),
    }]
    for m in history:
        messages.append({"role": m.role, "content": m.content[:2500]})
    messages.append({"role": "user", "content": message})
    return messages


def chat(
    db: Session,
    project: Project,
    user,
    message: str,
    conversation: AIConversation | None = None,
    agent_key: str | None = None,
    background_tasks: BackgroundTasks | None = None,
) -> dict:
    message = (message or "").strip()
    if not message:
        raise AppError(422, "empty_message", "Write a message for the AI mentor.")
    if len(message) > 6000:
        raise AppError(422, "message_too_long", "Messages are limited to 6,000 characters.")
    enforce_user_limit(db, user)
    agents = db.query(AIAgent).filter(AIAgent.is_active.is_(True)).order_by(AIAgent.order_index).all()
    agent = route_agent(agents, message, project.current_stage, agent_key)
    if agent is None:
        raise not_found("AI agent")

    created_conversation = False
    if conversation is None:
        conversation = AIConversation(
            project_id=project.id, user_id=user.id, agent_id=agent.id, stage_number=project.current_stage,
            title=(message[:90] + ("…" if len(message) > 90 else "")),
        )
        db.add(conversation)
        db.flush()
        created_conversation = True

    ctx = build_context(db, project, user, query=message)
    user_msg = AIMessage(conversation_id=conversation.id, role="user", content=message, agent_key=agent.key)
    db.add(user_msg)
    db.flush()

    provider = get_default_provider(db)
    remote_ok, remote_reason = remote_status(db, provider)
    started = utcnow()
    content: str | None = None
    outcome = {"mode": "local", "status": "success", "provider": "local", "model": "local-deterministic-mentor",
               "prompt_tokens": 0, "completion_tokens": 0, "cost": 0.0, "latency_ms": 0, "fallback_reason": None, "citations": []}
    used_provider: AIProvider | None = None
    if remote_ok:
        try:
            messages = _chat_messages(agent, ctx, db, conversation, message, exclude_id=user_msg.id)
            res = call_remote(provider, messages, temperature=agent.temperature)
            content = res.content
            outcome.update({
                "mode": "remote", "status": "success", "provider": res.provider, "model": res.model,
                "prompt_tokens": res.prompt_tokens, "completion_tokens": res.completion_tokens,
                "cost": res.cost_estimate, "latency_ms": res.latency_ms,
            })
            used_provider = provider
        except AIProviderError as exc:
            outcome["fallback_reason"] = f"External provider failed ({exc.message}); local mentor used instead."
    else:
        if provider.provider_type != "local_deterministic":
            outcome["fallback_reason"] = remote_reason

    if content is None:
        content = local_mentor_reply(agent, ctx, message)
        prompt_text = format_context(ctx) + "\n" + message
        prompt_tokens = estimate_tokens(prompt_text)
        completion_tokens = estimate_tokens(content)
        latency_ms = int((utcnow() - started).total_seconds() * 1000)
        outcome.update({
            "mode": "local", "provider": "local", "model": "local-deterministic-mentor",
            "prompt_tokens": prompt_tokens, "completion_tokens": completion_tokens, "cost": 0.0, "latency_ms": latency_ms,
            "status": "fallback" if remote_ok or provider.provider_type != "local_deterministic" else "success",
        })

    citations = [{"title": h["title"], "resource_id": h["resource_id"], "category": h.get("category")} for h in ctx.get("library", [])]
    outcome["citations"] = citations
    assistant_msg = AIMessage(
        conversation_id=conversation.id, role="assistant", content=content, agent_key=agent.key,
        provider=outcome["provider"], model=outcome["model"], prompt_tokens=outcome["prompt_tokens"],
        completion_tokens=outcome["completion_tokens"],
        total_tokens=outcome["prompt_tokens"] + outcome["completion_tokens"],
        cost_estimate=outcome["cost"], latency_ms=outcome["latency_ms"], citations=citations,
        meta={
            "mode": outcome["mode"], "status": outcome["status"], "fallback_reason": outcome["fallback_reason"],
            "agent_name": agent.name, "routing": "explicit" if agent_key else "auto", "stage_number": project.current_stage,
        },
    )
    db.add(assistant_msg)
    db.flush()
    usage = _record_usage(
        db, user_id=user.id, project_id=project.id, provider_name=outcome["provider"], model=outcome["model"],
        agent_key=agent.key, feature="chat", prompt_tokens=outcome["prompt_tokens"],
        completion_tokens=outcome["completion_tokens"], latency_ms=outcome["latency_ms"],
        cost_estimate=outcome["cost"], status=outcome["status"], provider=used_provider, remote=used_provider is not None,
    )
    conversation.agent_id = agent.id
    conversation.stage_number = project.current_stage
    conversation.last_message_at = utcnow()
    db.flush()
    return {
        "conversation": conversation, "user_message": user_msg, "message": assistant_msg, "agent": agent,
        "usage": usage, "outcome": outcome, "created_conversation": created_conversation, "context": ctx,
    }


# --------------------------------------------------------------------------- AI idea analysis
def _as_lines(value) -> str:
    if value is None:
        return ""
    if isinstance(value, (list, tuple)):
        return "\n".join(f"• {str(v).strip()}" for v in value if str(v).strip())
    return str(value).strip()


def _as_list(value) -> list[str]:
    if value is None:
        return []
    if isinstance(value, (list, tuple)):
        return [str(v).strip() for v in value if str(v).strip()]
    return [line.strip("•- ").strip() for line in str(value).splitlines() if line.strip()]


def _clamp_score(value, default: float | None = None) -> float | None:
    try:
        return round(max(0.0, min(100.0, float(value))), 1)
    except (TypeError, ValueError):
        return default


def _normalize_idea_result(raw: dict, rubric: AssessmentRubric | None) -> dict:
    allowed = criterion_map(rubric)
    raw_scores = raw.get("criterion_scores") or {}
    scores = []
    if isinstance(raw_scores, dict):
        for key, value in raw_scores.items():
            if key in allowed and isinstance(value, (int, float)):
                scores.append({
                    "criterion_key": key,
                    "score": round(max(0.0, min(100.0, float(value))), 2),
                    "max_score": float(allowed[key].max_score or 100.0),
                    "comment": "AI provisional suggestion — not an official grade.",
                })
    tasks = []
    for item in raw.get("suggested_tasks") or []:
        if not isinstance(item, dict) or not item.get("title"):
            continue
        try:
            stage = int(item.get("stage_number") or 1)
        except (TypeError, ValueError):
            stage = 1
        tasks.append({
            "title": str(item["title"])[:280],
            "description": str(item.get("description") or "")[:1000],
            "stage_number": max(1, min(10, stage)),
            "priority": str(item.get("priority") or "medium").lower() if str(item.get("priority") or "").lower() in {"high", "medium", "low"} else "medium",
        })
    citations = []
    for c in raw.get("citations") or []:
        if isinstance(c, dict) and c.get("title"):
            citations.append({"title": str(c["title"])[:300], "url": str(c.get("url") or "")[:500]})
    return {
        "summary": str(raw.get("summary") or "AI analysis completed."),
        "clarity_score": _clamp_score(raw.get("clarity_score"), 60.0),
        "scores": scores[: len(allowed) or 8],
        "strengths": _as_list(raw.get("strengths")),
        "weaknesses": _as_list(raw.get("weaknesses")),
        "missing_information": _as_list(raw.get("missing_information")),
        "assumptions": _as_list(raw.get("assumptions")),
        "questions": _as_list(raw.get("questions")),
        "recommendations": _as_list(raw.get("recommendations")),
        "suggested_tasks": tasks[:6],
        "citations": citations[:8],
        "integrity_flags": _as_list(raw.get("integrity_flags")),
    }


def _format_analysis_message(result: dict, agent_name: str, mode_note: str) -> str:
    lines = [f"**{agent_name} — Initial Idea Assessment (provisional)**", f"_{mode_note}_", "", f"**Summary:** {result['summary']}", ""]
    lines.append(f"**Clarity estimate:** {result.get('clarity_score')}/100")
    if result.get("scores"):
        lines.append("**Provisional criterion suggestions:** " + ", ".join(
            f"{s['criterion_key'].replace('_', ' ')} {s['score']:.0f}/100" for s in result["scores"]
        ))
    for heading, key in [("Strengths", "strengths"), ("Weaknesses / gaps", "weaknesses"), ("Missing information", "missing_information"),
                         ("Assumptions to test", "assumptions"), ("Questions to clarify", "questions"), ("Recommendations", "recommendations")]:
        items = result.get(key) or []
        if items:
            lines.append("")
            lines.append(f"**{heading}**")
            lines.extend(f"- {item}" for item in items)
    if result.get("suggested_tasks"):
        lines.append("")
        lines.append("**Suggested next tasks (added to your workspace)**")
        lines.extend(f"- Stage {t['stage_number']}: {t['title']} ({t['priority']} priority)" for t in result["suggested_tasks"])
    lines.append("")
    lines.append("_AI suggestions are provisional and formative. They do not replace supervisor decisions or official grades._")
    return "\n".join(lines)


def analyze_project_idea(db: Session, project: Project, background_tasks: BackgroundTasks | None = None, actor=None, conversation_user_id=None) -> Assessment | None:
    idea = project.idea
    if idea is None:
        raise AppError(422, "idea_missing", "This project has no registered idea to analyse.")
    rubric = active_rubric(db)
    if rubric is None:
        raise AppError(500, "rubric_missing", "No active assessment rubric is configured.")
    idea_dict = {
        "title": idea.title, "category": project.category.name if project.category else None,
        "problem_statement": idea.problem_statement, "proposed_solution": idea.proposed_solution,
        "target_audience": idea.target_audience, "expected_impact": idea.expected_impact,
        "existing_alternatives": idea.existing_alternatives, "differentiation": idea.differentiation,
        "required_resources": idea.required_resources, "technical_requirements": idea.technical_requirements,
        "expected_timeline": idea.expected_timeline, "is_team": idea.is_team,
        "confidentiality_level": idea.confidentiality_level,
    }
    idea_text = "\n".join(f"{k.replace('_', ' ').title()}: {v}" for k, v in idea_dict.items() if v)
    index_project_knowledge(db, project.id, "idea", idea.id, f"Idea registration: {idea.title}", idea_text)

    owner_id = conversation_user_id or project.owner_id
    user = db.get(type(project.owner), owner_id) if owner_id else project.owner
    ctx = build_context(db, project, user, query=idea.title)
    provider = get_default_provider(db)
    remote_ok, remote_reason = remote_status(db, provider)
    started = utcnow()
    raw: dict | None = None
    mode_note = ""
    used_provider: AIProvider | None = None
    usage_meta = {"provider": "local", "model": "local-deterministic-mentor", "prompt_tokens": 0, "completion_tokens": 0, "cost": 0.0, "status": "success"}
    if remote_ok:
        try:
            res = call_remote(provider, build_idea_analysis_messages(idea_dict, format_context(ctx)), json_mode=True)
            parsed = parse_json_object(res.content)
            if parsed is None:
                raise AIProviderError("Provider returned a non-JSON response.")
            raw = parsed
            mode_note = f"Generated by external AI provider '{res.provider}' using model {res.model}. Provisional only."
            usage_meta = {"provider": res.provider, "model": res.model, "prompt_tokens": res.prompt_tokens, "completion_tokens": res.completion_tokens, "cost": res.cost_estimate, "status": "success"}
            used_provider = provider
        except AIProviderError as exc:
            remote_reason = f"External provider failed ({exc.message}); local deterministic analysis used instead."
    if raw is None:
        raw = local_idea_assessment(idea_dict, {"category": project.category.name if project.category else None, "title": project.title})
        mode_note = remote_reason if remote_ok else "Generated by the built-in local deterministic mentor (no external AI provider was called)."
        if not mode_note:
            mode_note = "Generated by the built-in local deterministic mentor (no external AI provider was called)."
        prompt_est = estimate_tokens(format_context(ctx) + idea_text)
        completion_est = estimate_tokens(str(raw))
        usage_meta = {"provider": "local", "model": "local-deterministic-mentor", "prompt_tokens": prompt_est, "completion_tokens": completion_est, "cost": 0.0,
                      "status": "fallback" if remote_ok or provider.provider_type != "local_deterministic" else "success"}

    result = _normalize_idea_result(raw, rubric)
    scores = normalize_scores(rubric, result["scores"])
    summary = compute_score_summary(rubric, scores)
    letter, _ = letter_for_percentage(db, summary["percentage"])

    # Replace previous provisional AI analysis for stage 1 (if re-run).
    db.query(Assessment).filter(
        Assessment.project_id == project.id, Assessment.submission_id.is_(None),
        Assessment.assessor_type == "ai", Assessment.status == "ai_suggested",
    ).delete(synchronize_session=False)

    assessment = Assessment(
        project_id=project.id, rubric_id=rubric.id, stage_number=project.current_stage, assessor_type="ai",
        scores=scores, total_score=summary["total_score"], percentage=summary["percentage"], letter_grade=letter,
        strengths=_as_lines(result["strengths"]) or None, weaknesses=_as_lines(result["weaknesses"]) or None,
        missing_requirements=_as_lines(result["missing_information"]) or None,
        recommendations=_as_lines(result["recommendations"]) or None, comments=result["summary"],
        status="ai_suggested", submitted_at=utcnow(),
    )
    db.add(assessment)
    db.flush()

    agents = db.query(AIAgent).filter(AIAgent.is_active.is_(True)).all()
    analyst = next((a for a in agents if a.key == "idea_analyst"), agents[0] if agents else None)
    now = utcnow()
    conversation = AIConversation(
        project_id=project.id, user_id=owner_id, agent_id=analyst.id if analyst else None,
        title="Initial idea assessment", stage_number=project.current_stage, last_message_at=now,
    )
    db.add(conversation)
    db.flush()
    content = _format_analysis_message(result, "Idea Analyst", mode_note)
    db.add(AIMessage(
        conversation_id=conversation.id, role="assistant", content=content, agent_key="idea_analyst",
        provider=usage_meta["provider"], model=usage_meta["model"], prompt_tokens=usage_meta["prompt_tokens"],
        completion_tokens=usage_meta["completion_tokens"],
        total_tokens=usage_meta["prompt_tokens"] + usage_meta["completion_tokens"], cost_estimate=usage_meta["cost"],
        citations=result.get("citations") or [],
        meta={"mode": "remote" if used_provider else "local", "status": usage_meta["status"], "assessment_id": str(assessment.id),
              "analysis": result, "clarity_score": result.get("clarity_score"), "fallback_reason": remote_reason or None},
    ))

    # Roadmap enrichment: add AI-suggested tasks (idempotent by title).
    existing_titles = {t for (t,) in db.query(Task.title).filter(Task.project_id == project.id).all()}
    added_tasks = []
    for task_item in result["suggested_tasks"]:
        if task_item["title"] in existing_titles:
            continue
        if task_item["stage_number"] > max(2, project.current_stage):
            continue
        task = Task(
            project_id=project.id, stage_number=task_item["stage_number"], title=task_item["title"],
            description=task_item["description"], priority=task_item["priority"], status="todo",
            is_ai_generated=True, created_by=None,
        )
        db.add(task)
        existing_titles.add(task_item["title"])
        added_tasks.append(task)

    index_project_knowledge(
        db, project.id, "ai_analysis", assessment.id, "AI idea assessment (provisional)",
        f"{result['summary']}\n\nStrengths: {', '.join(result['strengths'])}\nWeaknesses: {', '.join(result['weaknesses'])}\n"
        f"Recommendations: {', '.join(result['recommendations'])}",
    )
    latency_ms = int((utcnow() - started).total_seconds() * 1000)
    _record_usage(
        db, user_id=owner_id, project_id=project.id, provider_name=usage_meta["provider"], model=usage_meta["model"],
        agent_key="idea_analyst", feature="idea_analysis", prompt_tokens=usage_meta["prompt_tokens"],
        completion_tokens=usage_meta["completion_tokens"], latency_ms=latency_ms, cost_estimate=usage_meta["cost"],
        status=usage_meta["status"], provider=used_provider, remote=used_provider is not None,
    )
    db.flush()

    notify_svc.notify(
        db, owner_id, "ai_assessment_ready", "AI idea assessment ready",
        f"Your provisional AI idea assessment for '{project.title}' is available. Review the feedback and clarifying questions in your project workspace.",
        link=f"/app/projects/{project.id}?tab=mentor", data={"project_id": str(project.id), "assessment_id": str(assessment.id)},
        email=True, background_tasks=background_tasks,
    )
    notify_svc.notify_many(
        db, supervisor_user_ids(db, project.id), "ai_assessment_ready", "AI idea assessment available for review",
        f"An AI idea assessment was generated for {project.title} ({project.project_code}). It is provisional and awaits your review.",
        link=f"/app/projects/{project.id}?tab=assessments", data={"project_id": str(project.id)},
        background_tasks=background_tasks,
    )
    if result.get("integrity_flags"):
        notify_svc.notify_many(
            db, supervisor_user_ids(db, project.id), "integrity_review", "AI flagged content for human review",
            f"The AI assessment for {project.title} raised neutral flags that require human review. No action has been taken automatically.",
            link=f"/app/projects/{project.id}?tab=assessments", data={"project_id": str(project.id), "flags": result["integrity_flags"]},
            background_tasks=background_tasks,
        )
        record_audit(db, None, "ai.integrity_flag_raised", "project", project.id, {"flags": result["integrity_flags"], "source": "idea_analysis"})
    record_audit(db, actor, "ai.idea_analysis_completed", "project", project.id, {"assessment_id": str(assessment.id), "provider": usage_meta["provider"], "tasks_added": len(added_tasks)})
    return assessment


# --------------------------------------------------------------------------- AI submission evaluation
def _normalize_submission_result(raw: dict, allowed_keys: list[str], rubric: AssessmentRubric | None) -> dict:
    criteria = criterion_map(rubric)
    rows = []
    for row in raw.get("scores") or []:
        if not isinstance(row, dict):
            continue
        key = str(row.get("criterion_key") or "")
        if key not in allowed_keys or key not in criteria:
            continue
        score = _clamp_score(row.get("score"))
        if score is None:
            continue
        rows.append({
            "criterion_key": key, "score": score, "max_score": float(criteria[key].max_score or 100.0),
            "comment": str(row.get("comment") or "AI provisional suggestion — not an official grade.")[:1000],
        })
    return {
        "summary": str(raw.get("summary") or "AI evaluation completed."),
        "scores": rows,
        "strengths": _as_list(raw.get("strengths")),
        "weaknesses": _as_list(raw.get("weaknesses")),
        "missing_requirements": _as_list(raw.get("missing_requirements")),
        "recommendations": _as_list(raw.get("recommendations")),
        "integrity_flags": _as_list(raw.get("integrity_flags")),
        "citations": raw.get("citations") or [],
    }


def evaluate_submission(db: Session, submission: Submission, background_tasks: BackgroundTasks | None = None, actor=None) -> Assessment | None:
    assignment = submission.assignment
    project = submission.project or db.get(Project, submission.project_id)
    if assignment is None or project is None:
        raise AppError(422, "submission_incomplete", "Submission is missing its assignment or project.")
    rubric = active_rubric(db)
    if rubric is None:
        raise AppError(500, "rubric_missing", "No active assessment rubric is configured.")
    criteria = criterion_map(rubric)
    allowed_keys = [k for k in (assignment.criterion_keys or []) if k in criteria]
    if not allowed_keys:
        allowed_keys = [k for k in ("originality", "research", "business_model", "product_design", "prototype", "testing", "presentation") if k in criteria]
        if project.current_stage == 10 and "presentation" not in allowed_keys and "presentation" in criteria:
            allowed_keys.append("presentation")
    allowed_keys = allowed_keys or list(criteria.keys())

    docs = [d for d in (submission.documents or []) if d.deleted_at is None]
    submission_dict = {
        "assignment_title": assignment.title, "assignment_description": assignment.description,
        "required_documents": assignment.required_documents or [], "criterion_keys": allowed_keys,
        "content": (submission.content or "")[:6000], "repo_url": submission.repo_url, "demo_url": submission.demo_url,
        "documents": [{"title": d.title, "filename": d.filename, "category": d.category} for d in docs],
        "version": submission.version, "late": submission.is_late,
    }
    ctx = build_context(db, project, project.owner, query=assignment.title)
    provider = get_default_provider(db)
    remote_ok, remote_reason = remote_status(db, provider)
    started = utcnow()
    raw: dict | None = None
    used_provider: AIProvider | None = None
    mode = "local deterministic evaluator"
    usage_meta = {"provider": "local", "model": "local-deterministic-evaluator", "prompt_tokens": 0, "completion_tokens": 0, "cost": 0.0,
                  "status": "success", "mode": "local"}
    if remote_ok:
        try:
            rubric_text = "\n".join(
                f"- {k}: {criteria[k].name} — {criteria[k].description or ''} (weight {criteria[k].weight}%)" for k in allowed_keys
            )
            res = call_remote(provider, build_submission_eval_messages(submission_dict, submission_dict, rubric_text, format_context(ctx)), json_mode=True)
            parsed = parse_json_object(res.content)
            if parsed is None:
                raise AIProviderError("Provider returned a non-JSON response.")
            raw = parsed
            used_provider = provider
            mode = f"external provider '{res.provider}' ({res.model})"
            usage_meta = {"provider": res.provider, "model": res.model, "prompt_tokens": res.prompt_tokens, "completion_tokens": res.completion_tokens,
                          "cost": res.cost_estimate, "status": "success", "mode": "remote"}
        except AIProviderError as exc:
            remote_reason = f"External provider failed ({exc.message}); local deterministic evaluation used instead."
    if raw is None:
        raw = local_submission_evaluation(assignment.title, allowed_keys, submission_dict, len(docs))
        if remote_ok:
            mode = remote_reason
        usage_meta["prompt_tokens"] = estimate_tokens(format_context(ctx) + str(submission_dict)[:4000])
        usage_meta["completion_tokens"] = estimate_tokens(str(raw))
        usage_meta["status"] = "fallback" if remote_ok or provider.provider_type != "local_deterministic" else "success"

    result = _normalize_submission_result(raw, allowed_keys, rubric)
    if not result["scores"]:
        fallback_local = local_submission_evaluation(assignment.title, allowed_keys, submission_dict, len(docs))
        result = _normalize_submission_result(fallback_local, allowed_keys, rubric)
        mode = "local deterministic evaluator (fallback: provider response had no usable rubric scores)"
        usage_meta.update({"provider": "local", "model": "local-deterministic-evaluator", "status": "fallback", "mode": "local", "cost": 0.0})
        used_provider = None
    scores = normalize_scores(rubric, result["scores"])
    summary = compute_score_summary(rubric, scores)
    letter, _ = letter_for_percentage(db, summary["percentage"])

    db.query(Assessment).filter(
        Assessment.submission_id == submission.id, Assessment.assessor_type == "ai", Assessment.status == "ai_suggested",
    ).delete(synchronize_session=False)
    assessment = Assessment(
        project_id=project.id, submission_id=submission.id, rubric_id=rubric.id, stage_number=assignment.stage_number,
        assessor_type="ai", scores=scores, total_score=summary["total_score"], percentage=summary["percentage"],
        letter_grade=letter, strengths=_as_lines(result["strengths"]) or None, weaknesses=_as_lines(result["weaknesses"]) or None,
        missing_requirements=_as_lines(result["missing_requirements"]) or None, recommendations=_as_lines(result["recommendations"]) or None,
        comments=result["summary"], status="ai_suggested", submitted_at=utcnow(),
    )
    db.add(assessment)
    db.flush()
    submission.ai_evaluation = {
        "assessment_id": str(assessment.id), "summary": result["summary"], "integrity_flags": result["integrity_flags"],
        "mode": usage_meta["mode"], "provider": usage_meta["provider"], "model": usage_meta["model"],
        "percentage": summary["percentage"], "total_score": summary["total_score"], "evaluated_at": utcnow().isoformat(),
    }
    index_project_knowledge(
        db, project.id, "submission", submission.id, f"{assignment.title} (submission v{submission.version})",
        f"Assignment: {assignment.title}\nStatus: {submission.status}\n\n{(submission.content or '')[:6000]}\n\nAttached documents: "
        + ", ".join(d.title for d in docs),
    )
    latency_ms = int((utcnow() - started).total_seconds() * 1000)
    _record_usage(
        db, user_id=submission.submitted_by, project_id=project.id, provider_name=usage_meta["provider"],
        model=usage_meta["model"], agent_key="academic_learning", feature="submission_evaluation",
        prompt_tokens=usage_meta["prompt_tokens"], completion_tokens=usage_meta["completion_tokens"], latency_ms=latency_ms,
        cost_estimate=usage_meta["cost"], status=usage_meta["status"], provider=used_provider, remote=used_provider is not None,
    )
    db.flush()
    if result["integrity_flags"]:
        notify_svc.notify_many(
            db, supervisor_user_ids(db, project.id), "integrity_review", "Submission flagged for human review",
            f"Provisional AI evaluation of '{assignment.title}' for {project.title} raised neutral flags. "
            "This is for human review only and no automatic action has been taken.",
            link=f"/app/projects/{project.id}?tab=assignments", data={"project_id": str(project.id), "submission_id": str(submission.id)},
            background_tasks=background_tasks,
        )
        record_audit(db, None, "ai.integrity_flag_raised", "submission", submission.id, {"flags": result["integrity_flags"]})
    record_audit(db, actor, "ai.submission_evaluation_completed", "submission", submission.id, {"assessment_id": str(assessment.id), "provider": usage_meta["provider"]})
    return assessment


# --------------------------------------------------------------------------- usage summary
def usage_summary(db: Session, user_id: uuid.UUID | None = None, days: int = 30) -> dict:
    since = utcnow() - timedelta(days=days)
    q = db.query(AIUsageRecord).filter(AIUsageRecord.created_at >= since)
    if user_id is not None:
        q = q.filter(AIUsageRecord.user_id == user_id)
    rows = q.all()
    total_tokens = sum(r.total_tokens for r in rows)
    total_cost = round(sum(r.cost_estimate for r in rows), 6)
    by_feature: dict[str, dict] = {}
    by_provider: dict[str, dict] = {}
    by_day: dict[str, dict] = {}
    for r in rows:
        f = by_feature.setdefault(r.feature, {"feature": r.feature, "calls": 0, "tokens": 0, "cost": 0.0})
        f["calls"] += 1
        f["tokens"] += r.total_tokens
        f["cost"] = round(f["cost"] + r.cost_estimate, 6)
        p = by_provider.setdefault(r.provider, {"provider": r.provider, "calls": 0, "tokens": 0, "cost": 0.0})
        p["calls"] += 1
        p["tokens"] += r.total_tokens
        p["cost"] = round(p["cost"] + r.cost_estimate, 6)
        day = r.created_at.strftime("%Y-%m-%d")
        d = by_day.setdefault(day, {"day": day, "calls": 0, "tokens": 0, "cost": 0.0})
        d["calls"] += 1
        d["tokens"] += r.total_tokens
        d["cost"] = round(d["cost"] + r.cost_estimate, 6)
    return {
        "period_days": days,
        "total_calls": len(rows),
        "total_tokens": total_tokens,
        "total_cost_estimate": total_cost,
        "daily_token_limit_per_user": get_int(db, "ai.daily_token_limit_per_user"),
        "institution_monthly_budget": get_int(db, "ai.monthly_token_budget"),
        "tokens_used_today": tokens_used_today(db, user_id) if user_id else None,
        "by_feature": sorted(by_feature.values(), key=lambda x: x["tokens"], reverse=True),
        "by_provider": sorted(by_provider.values(), key=lambda x: x["tokens"], reverse=True),
        "by_day": sorted(by_day.values(), key=lambda x: x["day"]),
    }
