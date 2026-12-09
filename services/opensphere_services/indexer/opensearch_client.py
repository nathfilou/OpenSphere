from __future__ import annotations
import logging

from opensearchpy import OpenSearch, NotFoundError

log = logging.getLogger(__name__)

WEB_MAPPING = {
    "settings": {"number_of_shards": 1, "number_of_replicas": 0},
    "mappings": {
        "properties": {
            "url": {"type": "keyword"},
            "domain": {"type": "keyword"},
            "title": {"type": "text", "analyzer": "standard"},
            "description": {"type": "text"},
            "text": {"type": "text"},
            "lang": {"type": "keyword"},
            "content_hash": {"type": "keyword"},
            "version": {"type": "integer"},
            "indexed_at": {"type": "date"},
        }
    },
}


def make_client(url: str) -> OpenSearch:
    return OpenSearch(
        hosts=[url],
        use_ssl=url.startswith("https://"),
        verify_certs=False,
        ssl_show_warn=False,
        timeout=30,
        max_retries=3,
        retry_on_timeout=True,
    )


def ensure_web_index(client: OpenSearch, index: str) -> None:
    if client.indices.exists(index=index):
        return
    log.info("creating opensearch index %s", index)
    client.indices.create(index=index, body=WEB_MAPPING)


def upsert_doc(client: OpenSearch, index: str, doc_id: str, doc: dict) -> None:
    client.index(index=index, id=doc_id, body=doc, refresh=False)


def delete_doc(client: OpenSearch, index: str, doc_id: str) -> None:
    try:
        client.delete(index=index, id=doc_id, refresh=False)
    except NotFoundError:
        pass