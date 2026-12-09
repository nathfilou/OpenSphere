from __future__ import annotations
import json
import logging
import signal
import sys
import time

from ..config import Config
from ..db import Database
from .opensearch_client import (
    make_client,
    ensure_web_index,
    upsert_doc,
    delete_doc,
)

log = logging.getLogger("indexer-worker")

_shutdown = False


def _handle_sig(signum, frame):
    global _shutdown
    log.info("signal %s, shutting down", signum)
    _shutdown = True


def claim_batch(db: Database, batch_size: int) -> list[dict]:
    with db.transaction() as cur:
        cur.execute(
            """
            SELECT id, op, target_index, doc_id, payload
            FROM index_outbox
            WHERE applied_at IS NULL AND state = 'pending_index'
            ORDER BY id ASC
            LIMIT %s
            FOR UPDATE SKIP LOCKED
            """,
            [batch_size],
        )
        return cur.fetchall()


def apply_one(db: Database, client, row: dict) -> None:
    outbox_id = row["id"]
    try:
        payload = row["payload"] if isinstance(row["payload"], dict) else json.loads(row["payload"])
        if row["op"] == "upsert":
            upsert_doc(client, row["target_index"], row["doc_id"], payload)
        elif row["op"] == "delete":
            delete_doc(client, row["target_index"], row["doc_id"])
        else:
            raise ValueError(f"unknown op {row['op']}")

        with db.transaction() as cur:
            cur.execute(
                """
                UPDATE index_outbox
                SET applied_at = now(), attempt = attempt + 1
                WHERE id = %s
                """,
                [outbox_id],
            )
        log.info("indexed outbox=%s op=%s doc=%s", outbox_id, row["op"], row["doc_id"])
    except Exception as e:
        log.exception("indexer failed outbox=%s: %s", outbox_id, e)
        try:
            with db.transaction() as cur:
                cur.execute(
                    """
                    UPDATE index_outbox
                    SET attempt = attempt + 1
                    WHERE id = %s
                    """,
                    [outbox_id],
                )
        except Exception:
            log.exception("failed to bump outbox attempt for %s", outbox_id)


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
    client = make_client(cfg.opensearch_url)
    ensure_web_index(client, cfg.web_index)
    log.info("indexer worker starting (index=%s)", cfg.web_index)

    while not _shutdown:
        try:
            batch = claim_batch(db, cfg.batch_size)
            for row in batch:
                if _shutdown:
                    break
                apply_one(db, client, row)
            if batch:
                client.indices.refresh(index=cfg.web_index)
            else:
                time.sleep(cfg.poll_interval_seconds)
        except Exception:
            log.exception("worker loop error")
            db.close()
            time.sleep(5)

    db.close()
    log.info("indexer worker stopped")


if __name__ == "__main__":
    main()