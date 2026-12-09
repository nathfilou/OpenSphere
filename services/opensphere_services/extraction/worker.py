from __future__ import annotations
import json
import logging
import signal
import sys
import time

from ..config import Config
from ..db import Database
from .extractor import extract
from .storage import persist_extraction

log = logging.getLogger("extraction-worker")

_shutdown = False


def _handle_sig(signum, frame):
    global _shutdown
    log.info("signal %s, shutting down", signum)
    _shutdown = True


def claim_batch(db: Database, batch_size: int) -> list[dict]:
    with db.transaction() as cur:
        cur.execute(
            """
            SELECT tr.task_id, tr.attempt, tr.payload, tr.received_at
            FROM task_results tr
            WHERE tr.received_at > now() - interval '24 hours'
              AND tr.status = 'success'
              AND tr.payload->>'html' IS NOT NULL
              AND NOT EXISTS (
                SELECT 1 FROM extraction_jobs ej
                WHERE ej.task_id = tr.task_id AND ej.attempt = tr.attempt
              )
            ORDER BY tr.received_at ASC
            LIMIT %s
            FOR UPDATE OF tr SKIP LOCKED
            """,
            [batch_size],
        )
        candidates = cur.fetchall()

        claimed = []
        for c in candidates:
            cur.execute(
                """
                INSERT INTO extraction_jobs (task_id, attempt, state)
                VALUES (%s, %s, 'claimed')
                ON CONFLICT DO NOTHING
                RETURNING task_id
                """,
                [c["task_id"], c["attempt"]],
            )
            if cur.fetchone() is not None:
                claimed.append(c)
        return claimed


def process_one(db: Database, cfg: Config, row: dict) -> None:
    task_id = row["task_id"]
    attempt = row["attempt"]
    try:
        data = payload.get("data", {})
        html = data.get("html")
        url = data.get("url")
        payload = row["payload"] if isinstance(row["payload"], dict) else json.loads(row["payload"])
        html = payload.get("html")
        url = payload.get("url")

        if not html or not url:
            raise ValueError("missing html or url in task_result")

        if len(html) > cfg.max_html_bytes:
            raise ValueError(f"html exceeds max bytes ({len(html)} > {cfg.max_html_bytes})")

        page = extract(html, url)

        with db.transaction() as cur:
            persist_extraction(cur, page)
            cur.execute(
                """
                UPDATE extraction_jobs
                SET state = 'done', done_at = now()
                WHERE task_id = %s AND attempt = %s
                """,
                [task_id, attempt],
            )

        log.info(
            "extracted task=%s attempt=%s url=%s links=%d title=%r",
            task_id, attempt, page.canonical_url, len(page.links), page.title,
        )
    except Exception as e:
        log.exception("extraction failed task=%s attempt=%s: %s", task_id, attempt, e)
        with db.transaction() as cur:
            cur.execute(
                """
                UPDATE extraction_jobs
                SET state = 'failed', done_at = now(), error = %s
                WHERE task_id = %s AND attempt = %s
                """,
                [str(e)[:2000], task_id, attempt],
            )


def recover_stale(db: Database) -> None:
    try:
        with db.transaction() as cur:
            cur.execute(
                """
                DELETE FROM extraction_jobs
                WHERE state = 'claimed'
                  AND claimed_at < now() - interval '5 minutes'
                """
            )
            if cur.rowcount:
                log.info("requeued %d stale extraction claims", cur.rowcount)
    except Exception:
        log.exception("recover_stale failed")


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
        stream=sys.stdout,
    )
    cfg = Config.from_env()
    signal.signal(signal.SIGTERM, _handle_sig)
    signal.signal(signal.SIGINT, _handle_sig)

    db = Database(cfg.database_url)
    log.info("extraction worker starting (poll=%.1fs batch=%d)", cfg.poll_interval_seconds, cfg.batch_size)

    while not _shutdown:
        try:
            recover_stale(db)
            batch = claim_batch(db, cfg.batch_size)
            for row in batch:
                if _shutdown:
                    break
                process_one(db, cfg, row)
            if not batch:
                time.sleep(cfg.poll_interval_seconds)
        except Exception:
            log.exception("worker loop error")
            db.close()
            time.sleep(5)

    db.close()
    log.info("extraction worker stopped")


if __name__ == "__main__":
    main()