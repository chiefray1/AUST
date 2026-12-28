from __future__ import annotations

import smtplib
import uuid
from datetime import timedelta
from email.message import EmailMessage
from typing import Callable

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_session_factory
from app.core.utils import utcnow
from app.models.ai import Job
from app.models.comms import EmailOutbox, PushToken


def _job_ai_idea_assessment(db: Session, payload: dict) -> dict:
    from app.models.projects import Project
    from app.services.ai_service import analyze_project_idea

    project = db.get(Project, uuid.UUID(payload["project_id"]))
    if project is None:
        return {"skipped": "project_not_found"}
    assessment = analyze_project_idea(db, project, background_tasks=None)
    return {"assessment_id": str(assessment.id) if assessment else None}


def _job_ai_submission_evaluation(db: Session, payload: dict) -> dict:
    from app.models.development import Submission
    from app.services.ai_service import evaluate_submission

    submission = db.get(Submission, uuid.UUID(payload["submission_id"]))
    if submission is None:
        return {"skipped": "submission_not_found"}
    assessment = evaluate_submission(db, submission, background_tasks=None)
    return {"assessment_id": str(assessment.id) if assessment else None}


def _job_send_email(db: Session, payload: dict) -> dict:
    outbox = db.get(EmailOutbox, uuid.UUID(payload["outbox_id"]))
    if outbox is None:
        return {"skipped": "outbox_not_found"}
    if outbox.status in {"sent", "skipped"}:
        return {"status": outbox.status}
    settings = get_settings()
    if not settings.smtp_host:
        outbox.status = "skipped"
        outbox.provider = None
        outbox.error = "SMTP is not configured; email was not sent."
        return {"status": "skipped", "reason": "smtp_not_configured"}
    try:
        msg = EmailMessage()
        msg["Subject"] = outbox.subject
        msg["From"] = settings.smtp_from
        msg["To"] = outbox.to_email
        msg.set_content(outbox.body_text or outbox.subject)
        if outbox.body_html:
            msg.add_alternative(outbox.body_html, subtype="html")
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=20) as server:
            if settings.smtp_use_tls:
                server.starttls()
            if settings.smtp_username:
                server.login(settings.smtp_username, settings.smtp_password)
            server.send_message(msg)
        outbox.status = "sent"
        outbox.provider = "smtp"
        outbox.sent_at = utcnow()
        outbox.error = None
        return {"status": "sent"}
    except Exception as exc:
        outbox.status = "failed"
        outbox.provider = "smtp"
        outbox.error = f"{type(exc).__name__}: {str(exc)[:300]}"
        raise


def _job_send_push(db: Session, payload: dict) -> dict:
    import httpx

    settings = get_settings()
    if settings.push_provider != "expo":
        return {"skipped": "push_provider_not_configured"}
    user_id = uuid.UUID(payload["user_id"])
    tokens = db.query(PushToken).filter(PushToken.user_id == user_id, PushToken.is_active.is_(True)).all()
    if not tokens:
        return {"skipped": "no_devices"}
    messages = [
        {"to": t.token, "title": payload.get("title", "AUST Innovation"), "body": payload.get("body", ""), "data": payload.get("data", {}), "sound": "default"}
        for t in tokens
    ]
    with httpx.Client(timeout=15.0) as client:
        resp = client.post(settings.expo_push_url, json=messages, headers={"Accept": "application/json"})
    if resp.status_code >= 300:
        raise RuntimeError(f"Expo push failed with HTTP {resp.status_code}: {resp.text[:200]}")
    return {"status": "sent", "devices": len(messages)}


HANDLERS: dict[str, Callable[[Session, dict], dict]] = {
    "ai_idea_assessment": _job_ai_idea_assessment,
    "ai_submission_evaluation": _job_ai_submission_evaluation,
    "send_email": _job_send_email,
    "send_push": _job_send_push,
}


def run_job(job: Job, db: Session) -> dict:
    """Execute a job in the given session. Caller is responsible for committing job status."""
    handler = HANDLERS.get(job.job_type)
    if handler is None:
        raise RuntimeError(f"Unknown job type: {job.job_type}")
    return handler(db, job.payload or {})


def run_job_by_id(job_id) -> None:
    uid = job_id if isinstance(job_id, uuid.UUID) else uuid.UUID(str(job_id))
    session_factory = get_session_factory()
    db = session_factory()
    try:
        job = db.get(Job, uid)
        if job is None or job.status not in {"queued"}:
            return
        job.status = "running"
        job.attempts = (job.attempts or 0) + 1
        job.started_at = utcnow()
        db.commit()
        try:
            result = run_job(job, db)
            job = db.get(Job, uid)
            job.status = "completed"
            job.finished_at = utcnow()
            job.error = None
            job.payload = {**(job.payload or {}), "_result": result}
            db.commit()
        except Exception as exc:
            db.rollback()
            job = db.get(Job, uid)
            if job is None:
                return
            job.error = f"{type(exc).__name__}: {str(exc)[:1500]}"
            if (job.attempts or 0) < (job.max_attempts or 3):
                job.status = "queued"
                job.run_after = utcnow() + timedelta(seconds=30 * (job.attempts or 1))
            else:
                job.status = "failed"
                job.finished_at = utcnow()
            db.commit()
    finally:
        db.close()


def run_pending_jobs(limit: int = 20) -> int:
    session_factory = get_session_factory()
    db = session_factory()
    try:
        now = utcnow()
        jobs = (
            db.query(Job).filter(Job.status == "queued", Job.run_after <= now)
            .order_by(Job.created_at.asc()).limit(limit).all()
        )
        ids = [j.id for j in jobs]
    finally:
        db.close()
    for jid in ids:
        run_job_by_id(jid)
    return len(ids)
