from __future__ import annotations
import json
import logging
from typing import Any

from .extractor import ExtractedPage

log = logging.getLogger(__name__)


def persist_extraction(cur, page: ExtractedPage) -> int:
    """Écrit domains/urls/pages/page_versions/links/index_outbox de façon idempotente.
    Retourne url_id."""

    # 1. domain
    cur.execute(
        """
        INSERT INTO domains (domain) VALUES (%s)
        ON CONFLICT (domain) DO UPDATE SET last_crawl = now()
        RETURNING id
        """,
        [page.domain],
    )
    domain_id = cur.fetchone()["id"]

    # 2. url
    cur.execute(
        """
        INSERT INTO urls (url_canonical, url_hash, domain_id, state, last_crawl)
        VALUES (%s, %s, %s, 'INDEXED', now())
        ON CONFLICT (url_hash) DO UPDATE
          SET state = 'INDEXED', last_crawl = now()
        RETURNING id
        """,
        [page.canonical_url, _sha(page.canonical_url), domain_id],
    )
    url_id = cur.fetchone()["id"]

    # 3. page — versioning
    cur.execute(
        "SELECT content_hash, indexed_version FROM pages WHERE url_id = %s FOR UPDATE",
        [url_id],
    )
    existing = cur.fetchone()

    is_new_version = existing is None or existing["content_hash"] != page.content_hash
    if existing is None:
        cur.execute(
            """
            INSERT INTO pages
              (url_id, title, description, text_extracted, lang, content_hash, indexed_version)
            VALUES (%s, %s, %s, %s, %s, %s, 1)
            """,
            [url_id, page.title, page.description, page.text, page.lang, page.content_hash],
        )
        version = 1
    elif is_new_version:
        version = existing["indexed_version"] + 1
        cur.execute(
            """
            UPDATE pages
            SET title = %s, description = %s, text_extracted = %s,
                lang = %s, content_hash = %s, indexed_version = %s, updated_at = now()
            WHERE url_id = %s
            """,
            [page.title, page.description, page.text,
             page.lang, page.content_hash, version, url_id],
        )
    else:
        version = existing["indexed_version"]
        cur.execute(
            "UPDATE pages SET updated_at = now() WHERE url_id = %s", [url_id]
        )

    if is_new_version:
        cur.execute(
            """
            INSERT INTO page_versions (url_id, version, content_hash)
            VALUES (%s, %s, %s)
            ON CONFLICT (url_id, version) DO NOTHING
            """,
            [url_id, version, page.content_hash],
        )

    # 5. index_outbox — upsert idempotent
    cur.execute(
        """
        VALUES ('upsert', 'opensphere_web', %s, %s)
        INSERT INTO index_outbox (op, target_index, doc_id, payload, state)
        """,
        [
            str(url_id),
            json.dumps(
                {
                    "url": page.canonical_url,
                    "domain": page.domain,
                    "title": page.title,
                    "description": page.description,
                    "text": page.text,
                    "lang": page.lang,
                    "content_hash": page.content_hash,
                    "version": version,
                    "indexed_at": _now_iso(cur),
                }
            ),
        ],
    )

    return url_id


def _sha(text: str) -> str:
    import hashlib

    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _now_iso(cur) -> str:
    cur.execute("SELECT to_char(now(), 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS ts")
    return cur.fetchone()["ts"]