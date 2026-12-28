from __future__ import annotations

import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.serializers import assessment_out, iso, user_brief
from app.api.utils import get_or_404
from app.core.audit import record_audit
from app.core.deps import get_current_user, get_db
from app.core.errors import AppError, forbidden, not_found, unprocessable
from app.core.permissions import expand_permissions, has_perm, primary_role
from app.models.ai import AIAgent, AIConversation, AIMessage
from app.models.auth import User
from app.services.access import can_view_ai, get_project
from app.services.ai_service import analyze_project_idea, chat, search_library, usage_summary

router = APIRouter(prefix="/ai", tags=["AI mentorship"])


def agent_brief(a: AIAgent) -> dict:
    return {
        "id": str(a.id), "key": a.key, "name": a.name, "description": a.description,
        "allowed_stages": a.allowed_stages or [], "order_index": a.order_index,
    }


def message_out(m: AIMessage) -> dict:
    return {
        "id": str(m.id), "conversation_id": str(m.conversation_id), "role": m.role, "content": m.content,
        "agent_key": m.agent_key, "provider": m.provider, "model": m.model,
        "prompt_tokens": m.prompt_tokens, "completion_tokens": m.completion_tokens, "total_tokens": m.total_tokens,
        "cost_estimate": m.cost_estimate, "latency_ms": m.latency_ms, "citations": m.citations or [], "meta": m.meta or {},
        "created_at": iso(m.created_at),
    }


def conversation_out(db: Session, c: AIConversation) -> dict:
    last = db.query(AIMessage).filter(AIMessage.conversation_id == c.id).order_by(AIMessage.created_at.desc()).first()
    count = db.query(func.count(AIMessage.id)).filter(AIMessage.conversation_id == c.id).scalar() or 0
    return {
        "id": str(c.id), "project_id": str(c.project_id), "user_id": str(c.user_id),
        "agent": agent_brief(c.agent) if c.agent else None, "title": c.title, "stage_number": c.stage_number,
        "is_archived": c.is_archived, "message_count": count,
        "last_message": {"role": last.role, "excerpt": (last.content or "")[:180], "created_at": iso(last.created_at)} if last else None,
        "last_message_at": iso(c.last_message_at), "created_at": iso(c.created_at),
    }


@router.get("/agents")
def list_agents(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    agents = db.query(AIAgent).filter(AIAgent.is_active.is_(True)).order_by(AIAgent.order_index).all()
    return [agent_brief(a) for a in agents]


@router.get("/conversations")
def list_conversations(project_id: str | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    q = db.query(AIConversation).filter(AIConversation.user_id == user.id)
    if project_id:
        project = get_project(db, user, project_id)
        q = q.filter(AIConversation.project_id == project.id)
    rows = q.order_by(AIConversation.last_message_at.desc().nullslast(), AIConversation.created_at.desc()).limit(100).all()
    return [conversation_out(db, c) for c in rows]


class ConversationIn(BaseModel):
    project_id: uuid.UUID
    title: str | None = Field(default=None, max_length=200)
    agent_key: str | None = None


@router.post("/conversations", status_code=201)
def create_conversation(payload: ConversationIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, payload.project_id)
    if not can_view_ai(db, user, project):
        raise not_found("Project")
    agent = None
    if payload.agent_key:
        agent = db.query(AIAgent).filter(AIAgent.key == payload.agent_key, AIAgent.is_active.is_(True)).first()
        if agent is None:
            raise unprocessable("Unknown or inactive AI agent.", "invalid_agent")
    if agent is None:
        agent = db.query(AIAgent).filter(AIAgent.is_active.is_(True)).order_by(AIAgent.order_index).first()
    if agent is None:
        raise AppError(500, "agents_not_seeded", "No AI agents are configured. Run the seed command.")
    c = AIConversation(project_id=project.id, user_id=user.id, agent_id=agent.id, title=(payload.title or None), stage_number=project.current_stage)
    db.add(c)
    db.flush()
    db.commit()
    db.refresh(c)
    return conversation_out(db, c)


def _conversation_access(db: Session, user: User, conversation_id: str, *, write: bool = False):
    from app.models.projects import Project

    c = get_or_404(db, AIConversation, conversation_id, "Conversation")
    project = db.get(Project, c.project_id)
    if project is None:
        raise not_found("Conversation")
    if c.user_id == user.id:
        try:
            project = get_project(db, user, project.id)
        except AppError:
            raise not_found("Conversation")
        return c, project
    if not write and has_perm(user, "ai:view_conversations"):
        project = get_project(db, user, project.id)
        return c, project
    raise not_found("Conversation")


@router.get("/conversations/{conversation_id}/messages")
def list_messages(conversation_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c, project = _conversation_access(db, user, conversation_id)
    rows = db.query(AIMessage).filter(AIMessage.conversation_id == c.id).order_by(AIMessage.created_at.asc()).all()
    return {"conversation": conversation_out(db, c), "messages": [message_out(m) for m in rows]}


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=6000)
    agent_key: str | None = None


def _chat_response(result: dict) -> dict:
    outcome = result["outcome"]
    return {
        "conversation": conversation_out(result.get("_db"), result["conversation"]) if result.get("_db") else {
            "id": str(result["conversation"].id), "project_id": str(result["conversation"].project_id),
            "user_id": str(result["conversation"].user_id), "title": result["conversation"].title,
            "agent": agent_brief(result["agent"]), "stage_number": result["conversation"].stage_number,
        },
        "user_message": message_out(result["user_message"]),
        "message": message_out(result["message"]),
        "agent": agent_brief(result["agent"]),
        "routing": "explicit" if result["message"].meta.get("routing") == "explicit" else "auto",
        "mode": outcome["mode"],
        "provider": outcome["provider"],
        "model": outcome["model"],
        "status": outcome["status"],
        "fallback_reason": outcome.get("fallback_reason"),
        "citations": outcome.get("citations") or [],
        "usage": {
            "prompt_tokens": outcome["prompt_tokens"], "completion_tokens": outcome["completion_tokens"],
            "total_tokens": outcome["prompt_tokens"] + outcome["completion_tokens"], "cost_estimate": outcome["cost"],
            "latency_ms": outcome["latency_ms"],
        },
        "created_conversation": result.get("created_conversation", False),
        "context_summary": {
            "pending_assignments": result["context"].get("pending_assignments", []),
            "pending_milestones": result["context"].get("pending_milestones", []),
            "library_sources": [h.get("title") for h in result["context"].get("library", [])],
        },
    }


@router.post("/conversations/{conversation_id}/messages")
def send_message(conversation_id: str, payload: ChatIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c, project = _conversation_access(db, user, conversation_id, write=True)
    if c.is_archived:
        raise unprocessable("This conversation is archived.", "conversation_archived")
    if payload.agent_key:
        agent = db.query(AIAgent).filter(AIAgent.key == payload.agent_key, AIAgent.is_active.is_(True)).first()
        if agent is None:
            raise unprocessable("Unknown or inactive AI agent.", "invalid_agent")
    result = chat(db, project, user, payload.message, conversation=c, agent_key=payload.agent_key, background_tasks=background_tasks)
    record_audit(db, user, "ai.message_sent", "ai_conversation", c.id, {
        "project_id": str(project.id), "agent_key": result["agent"].key, "mode": result["outcome"]["mode"],
        "provider": result["outcome"]["provider"], "total_tokens": result["outcome"]["prompt_tokens"] + result["outcome"]["completion_tokens"],
    }, request)
    db.commit()
    db.refresh(result["message"])
    result["_db"] = db
    return _chat_response(result)


@router.post("/projects/{project_id}/analyze", status_code=201)
def analyze_project(project_id: str, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    is_member = any(m.is_active and m.user_id == user.id for m in project.members)
    if not (is_member or has_perm(user, "ai:view_conversations")):
        raise forbidden("You cannot run AI analysis on this project.")
    assessment = analyze_project_idea(db, project, background_tasks=background_tasks, actor=user, conversation_user_id=user.id if is_member else project.owner_id)
    record_audit(db, user, "ai.idea_analysis_requested", "project", project.id, {"assessment_id": str(assessment.id) if assessment else None}, request)
    db.commit()
    db.refresh(assessment)
    msg = (
        db.query(AIMessage)
        .join(AIConversation, AIMessage.conversation_id == AIConversation.id)
        .filter(AIConversation.project_id == project.id, AIMessage.agent_key == "idea_analyst")
        .order_by(AIMessage.created_at.desc())
        .first()
    )
    msg_meta = (msg.meta or {}) if msg is not None else {}
    data = assessment_out(assessment)
    data.update({
        "mode": msg_meta.get("mode", "local"),
        "provider": msg.provider if msg is not None else "local",
        "advisory_only": True,
        "disclaimer": "AI analysis is advisory only. It is never an official grade and requires human academic judgement.",
    })
    return data


@router.post("/projects/{project_id}/agents/{agent_key}")
def consult_agent(project_id: str, agent_key: str, payload: ChatIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project = get_project(db, user, project_id)
    if not can_view_ai(db, user, project):
        raise not_found("Project")
    agent = db.query(AIAgent).filter(AIAgent.key == agent_key, AIAgent.is_active.is_(True)).first()
    if agent is None:
        raise not_found("AI agent")
    result = chat(db, project, user, payload.message, conversation=None, agent_key=agent_key, background_tasks=background_tasks)
    record_audit(db, user, "ai.agent_consulted", "project", project.id, {"agent_key": agent_key, "mode": result["outcome"]["mode"], "provider": result["outcome"]["provider"]}, request)
    db.commit()
    db.refresh(result["message"])
    result["_db"] = db
    return _chat_response(result)


class LibrarySearchIn(BaseModel):
    query: str = Field(min_length=2, max_length=500)
    limit: int = Field(default=8, ge=1, le=20)
    stage_number: int | None = Field(default=None, ge=1, le=10)


@router.post("/library/search")
def search_library_endpoint(payload: LibrarySearchIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if not has_perm(user, "library:view"):
        raise forbidden("You do not have access to the knowledge library.")
    results = search_library(db, user, payload.query, limit=payload.limit, stage_number=payload.stage_number)
    return {"query": payload.query, "count": len(results), "results": results}


@router.get("/usage")
def my_usage(days: int = Query(30, ge=1, le=365), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return usage_summary(db, user.id, days)
