from __future__ import annotations
import json
import logging
import queue
import signal
import sys
import time

from ..config import Config
from ..db import Database
from .runner import CertPatrolRunner

log = logging.getLogger("ct-source.worker")

_shutdown = False


def _handle_sig(signum, frame):
    global _shutdown
    log.info("signal %s, shutting down", signum)
    _shutdown = True


def _drain_queue(runner: CertPatrolRunner, batch: list[tuple], max_wait: float) -> None:
    """Vide la queue du runner vers `batch` sans bloquer plus de max_wait secondes."""
    deadline = time.monotonic() + max_wait
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return
        try:
            item = runner.queue.get(timeout=min(remaining, 0.5))
        except queue.Empty:
            return
        batch.append((
            "certpatrol",
            json.dumps({"domain": item.domain}, ensure_ascii=False),
        ))


def _flush(db: Database, batch: list[tuple]) -> None:
    if not batch:
        return
    with db.transaction() as cur:
        cur.executemany(
            "INSERT INTO discovery_sources (source_type, payload) VALUES (%s, %s)",
            batch,
        )
    log.info("flushed %d CT domains", len(batch))
    batch.clear()


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
        stream=sys.stdout,
    )
    cfg = Config.from_env()
    signal.signal(signal.SIGTERM, _handle_sig)
    signal.signal(signal.SIGINT, _handle_sig)

    runner = CertPatrolRunner(
        pattern=cfg.ct_pattern,
        checkpoint_prefix="opensphere-ct",
    )
    runner.start()
    db = Database(cfg.database_url)

    batch: list[tuple] = []
    last_flush = time.monotonic()

    log.info(
        "ct-source worker starting (batch=%d flush=%.1fs pattern=%r)",
        cfg.ct_batch_size, cfg.ct_flush_seconds, cfg.ct_pattern,
    )

    try:
        while not _shutdown:
            # Récupère au moins 1 item ou attend jusqu'à 1 s
            try:
                item = runner.queue.get(timeout=1.0)
                batch.append((
                    "certpatrol",
                    json.dumps({"domain": item.domain}, ensure_ascii=False),
                ))
            except queue.Empty:
                pass

            # Complète le batch sans bloquer
            _drain_queue(runner, batch, max_wait=0.2)

            should_flush = batch and (
                len(batch) >= cfg.ct_batch_size
                or (time.monotonic() - last_flush) >= cfg.ct_flush_seconds
            )
            if should_flush:
                try:
                    _flush(db, batch)
                except Exception:
                    log.exception("flush failed, keeping %d items", len(batch))
                finally:
                    last_flush = time.monotonic()
    finally:
        # Dernier flush avant sortie
        if batch:
            try:
                _flush(db, batch)
            except Exception:
                log.exception("final flush failed, %d items lost", len(batch))
        runner.stop()
        db.close()
        log.info("ct-source worker stopped")


if __name__ == "__main__":
    main()