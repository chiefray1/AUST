from __future__ import annotations

import uuid
from datetime import timedelta

from fastapi import BackgroundTasks
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.utils import utcnow
from app.models.ai import Job


def enqueue(
    db: Session,
    job_type: str,
    payload: dict | None = None,
    background_tasks: BackgroundTasks | None = None,
    delay_seconds: int = 0,
    max_attempts: int = 3,
) -> Job:
    job = Job(
        job_type=job_type,
        payload=payload or {},
        run_after=utcnow() + timedelta(seconds=delay_seconds),
        max_attempts=max_attempts,
    )
    db.add(job)
    db.flush()
    if get_settings().eager_jobs and background_tasks is not None:
        from app.services.job_runner import run_job_by_id

        background_tasks.add_task(run_job_by_id, job.id)
    return job


def job_id(job: Job) -> uuid.UUID:
    return job.id
