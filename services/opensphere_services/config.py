from __future__ import annotations
import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Config:
    database_url: str
    opensearch_url: str
    log_level: str
    poll_interval_seconds: float
    batch_size: int
    max_html_bytes: int
    web_index: str
    ct_pattern: str
    ct_batch_size: int
    ct_flush_seconds: float

    @classmethod
    def from_env(cls) -> "Config":
        return cls(
            database_url=_req("DATABASE_URL"),
            opensearch_url=os.environ.get("OPENSEARCH_URL", "http://localhost:9200"),
            log_level=os.environ.get("LOG_LEVEL", "INFO"),
            poll_interval_seconds=float(os.environ.get("POLL_INTERVAL", "2.0")),
            batch_size=int(os.environ.get("BATCH_SIZE", "20")),
            max_html_bytes=int(os.environ.get("MAX_HTML_BYTES", str(5 * 1024 * 1024))),
            web_index=os.environ.get("WEB_INDEX", "opensphere_web"),
            ct_pattern=os.environ.get("CT_PATTERN", r"^([a-z0-9-]+\.)+[a-z]{2,}$"),
            ct_batch_size=int(os.environ.get("CT_BATCH_SIZE", "50")),
            ct_flush_seconds=float(os.environ.get("CT_FLUSH_SECONDS", "5")),
        )


def _req(name: str) -> str:
    v = os.environ.get(name)
    if not v:
        raise RuntimeError(f"missing env {name}")
    return v