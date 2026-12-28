"""Background worker entry point: `python -m app.worker`.

Polls the database-backed job queue for AI evaluations, email delivery and push notifications.
In production run one or more replicas independently of the API containers.
"""
from __future__ import annotations

import logging
import signal
import time

from app.core.database import get_session_factory
from app.services.job_runner import run_pending_jobs

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("aust.worker")

_running = True


def _stop(*_args):
    global _running
    _running = False


def main() -> None:
    signal.signal(signal.SIGINT, _stop)
    signal.signal(signal.SIGTERM, _stop)
    # Fail fast if the database is not reachable.
    db = get_session_factory()()
    db.close()
    logger.info("AUST worker started (database queue polling every 2s)")
    while _running:
        try:
            processed = run_pending_jobs(limit=10)
            if processed:
                logger.info("Processed %s job(s)", processed)
        except Exception as exc:  # keep the worker alive across transient failures
            logger.exception("Worker loop error: %s", exc)
        time.sleep(2)
    logger.info("AUST worker stopped")


if __name__ == "__main__":
    main()
