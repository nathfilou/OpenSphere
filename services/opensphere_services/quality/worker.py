from __future__ import annotations
import logging
import signal
import sys
import time

from ..config import Config
from ..db import Database
from .heuristics import evaluate
from .simhash import simhash, hamming

log = logging.getLogger("quality-worker")
_shutdown = False
SIMHASH_THRESHOLD = 3


def _handle_sig(signum, frame):
    global _shutdown
    log.info("signal %s, shutting down", signum)
    _shutdown = True


def claim_batch(db: Database, batch_size: int) -> list[dict]:
    with db.transaction() as cur:
        cur.execute(
            """
            SELECT p.url_id, p.title, p.description, p.text_extracted, p.simhash
            FROM pages p
            LEFT JOIN quality_results qr ON qr.url_id = p.url_id
            WHERE qr.url_id IS NULL
            ORDER BY p.url_id ASC
            LIMIT %s
            FOR UPDATE OF p SKIP LOCKED
            """,
            [batch_size],
        )
        return cur.fetchall()


def find_duplicate(cur, simhash_value: int, url_id: int) -> int | None:
    if simhash_value == 0:
        return None
    cur.execute(
        """
        SELECT qr.url_id, p.simhash
        FROM quality_results qr
        JOIN pages p ON p.url_id = qr.url_id
        WHERE qr.verdict = 'usable'
          AND p.simhash IS NOT NULL
          AND p.url_id <> %s
        ORDER BY qr.evaluated_at DESC
        LIMIT 200
        """,
        [url_id],
    )
    for row in cur.fetchall():
        if hamming(simhash_value, row["simhash"]) <= SIMHASH_THRESHOLD:
            return row["url_id"]
    return None


def process_one(db: Database, row: dict) -> None:
    url_id = row["url_id"]
    text = row["text_extracted"] or ""
    try:
        sh = simhash(text)
        with db.transaction() as cur:
            cur.execute(
                "SELECT count(*) AS n FROM links WHERE from_url_id = %s", [url_id]
            )
            link_count = cur.fetchone()["n"]
            cur.execute(
                "SELECT p.simhash FROM pages p WHERE p.url_id = %s", [url_id]
            )
            cur.execute(
                "UPDATE pages SET simhash = %s WHERE url_id = %s", [sh, url_id]
            )
            dup = find_duplicate(cur, sh, url_id)
            signal_ = evaluate(
                text=text,
                title=row["title"],
                description=row["description"],
                link_count=link_count,
                domain_link_ratio=0.0,
                duplicate_of=dup,
            )
            cur.execute(
                """
                INSERT INTO quality_results (url_id, verdict, score, reasons, duplicate_of)
                VALUES (%s, %s, %s, %s, %s)
                ON CONFLICT (url_id) DO UPDATE
                SET verdict = EXCLUDED.verdict,
                    score = EXCLUDED.score,
                    reasons = EXCLUDED.reasons,
                    duplicate_of = EXCLUDED.duplicate_of,
                    evaluated_at = now()
                """,
                [url_id, signal_.verdict, signal_.score,
                 _json(signal_.reasons), dup],
            )
            new_state = (
                "pending_index"
                if signal_.verdict in ("usable", "weak", "uncertain")
                else "dropped"
            )
            cur.execute(
                """
                UPDATE index_outbox SET state = %s
                WHERE doc_id = %s AND state = 'pending_quality'
                """,
                [new_state, str(url_id)],
            )
        log.info("quality url_id=%s verdict=%s score=%.2f", url_id, signal_.verdict, signal_.score)
    except Exception as e:
        log.exception("quality failed url_id=%s: %s", url_id, e)


def _json(obj) -> str:
    import json
    return json.dumps(obj, ensure_ascii=False)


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
    log.info("quality worker starting (batch=%d)", cfg.batch_size)
    while not _shutdown:
        try:
            batch = claim_batch(db, cfg.batch_size)
            for row in batch:
                if _shutdown:
                    break
                process_one(db, row)
            if not batch:
                time.sleep(cfg.poll_interval_seconds)
        except Exception:
            log.exception("worker loop error")
            db.close()
            time.sleep(5)
    db.close()
    log.info("quality worker stopped")


if __name__ == "__main__":
    main()