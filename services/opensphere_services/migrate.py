from __future__ import annotations
import logging
from pathlib import Path

from .config import Config
from .db import Database

log = logging.getLogger(__name__)


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    cfg = Config.from_env()
    db = Database(cfg.database_url)

    migrations_dir = Path(__file__).resolve().parent.parent / "migrations"
    files = sorted(migrations_dir.glob("*.sql"))
    if not files:
        log.warning("no migrations found in %s", migrations_dir)
        return

    with db.cursor() as cur:
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS schema_migrations (
              filename TEXT PRIMARY KEY,
              applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
        cur.execute("COMMIT")

    for path in files:
        with db.cursor() as cur:
            cur.execute(
                "SELECT 1 FROM schema_migrations WHERE filename = %s", [path.name]
            )
            if cur.fetchone():
                log.info("skip %s (already applied)", path.name)
                cur.execute("COMMIT")
                continue
            log.info("applying %s", path.name)
            cur.execute(path.read_text(encoding="utf-8"))
            cur.execute(
                "INSERT INTO schema_migrations (filename) VALUES (%s)", [path.name]
            )
            cur.execute("COMMIT")


if __name__ == "__main__":
    main()