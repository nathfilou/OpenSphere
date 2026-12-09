from __future__ import annotations
import logging
import time
from contextlib import contextmanager
from typing import Iterator

import psycopg
from psycopg.rows import dict_row

log = logging.getLogger(__name__)


class Database:
    """Connexion simple, reconnectée à la demande. Un worker = une connexion."""

    def __init__(self, dsn: str) -> None:
        self.dsn = dsn
        self._conn: psycopg.Connection | None = None

    def connect(self) -> psycopg.Connection:
        if self._conn is None or self._conn.closed:
            self._conn = psycopg.connect(self.dsn, row_factory=dict_row, autocommit=False)
            log.info("db connected")
        return self._conn

    def close(self) -> None:
        if self._conn and not self._conn.closed:
            self._conn.close()
        self._conn = None

    @contextmanager
    def cursor(self) -> Iterator[psycopg.Cursor]:
        for attempt in range(3):
            try:
                conn = self.connect()
                with conn.cursor() as cur:
                    yield cur
                return
            except (psycopg.OperationalError, psycopg.InterfaceError) as e:
                log.warning("db error (%s), reconnect attempt %d", e, attempt + 1)
                self.close()
                time.sleep(1.0 * (attempt + 1))
        raise RuntimeError("db cursor: retries exhausted")

    @contextmanager
    def transaction(self) -> Iterator[psycopg.Cursor]:
        with self.cursor() as cur:
            cur.execute("BEGIN")
            try:
                yield cur
                cur.execute("COMMIT")
            except Exception:
                cur.execute("ROLLBACK")
                raise