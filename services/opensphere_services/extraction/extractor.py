from __future__ import annotations
import hashlib
import logging
from dataclasses import dataclass, field

import trafilatura
from selectolax.lexbor import LexborHTMLParser as HTMLParser
from w3lib.url import canonicalize_url
from py3langid.langid import LanguageIdentifier, MODEL_FILE
from urllib.parse import urlparse, urlunparse

log = logging.getLogger(__name__)

_identifier = LanguageIdentifier.from_model_file(MODEL_FILE, norm_probs=True)


@dataclass
class ExtractedLink:
    href: str
    text: str | None
    rel: str | None
    nofollow: bool
    internal: bool


@dataclass
class ExtractedPage:
    url: str
    canonical_url: str
    domain: str
    title: str | None
    description: str | None
    text: str
    lang: str | None
    content_hash: str
    links: list[ExtractedLink] = field(default_factory=list)

def _canonicalize(url: str) -> str:
    """Canonisation cohérente avec _domain_of : hostname minuscule, sans www.,
    fragment supprimé, paramètres triés, path préservé."""
    canon = canonicalize_url(url, keep_blank_values=False, keep_fragments=False)
    parsed = urlparse(canon)
    host = (parsed.hostname or "").lower()
    if host.startswith("www."):
        host = host[4:]
    netloc = host
    if parsed.port:
        netloc = f"{host}:{parsed.port}"
    return urlunparse(parsed._replace(netloc=netloc))


def extract(html: str, url: str) -> ExtractedPage:
    canonical = _canonicalize(url)
    domain = _domain_of(canonical)

    tree = HTMLParser(html)

    title = _title(tree)
    description = _meta_description(tree)
    text = _main_text(html)
    lang = _detect_lang(text) if text else None
    content_hash = hashlib.sha256(html.encode("utf-8", errors="ignore")).hexdigest()

    links = _extract_links(tree, canonical, domain)

    return ExtractedPage(
        url=url,
        canonical_url=canonical,
        domain=domain,
        title=title,
        description=description,
        text=text or "",
        lang=lang,
        content_hash=content_hash,
        links=links,
    )


def _title(tree: HTMLParser) -> str | None:
    node = tree.css_first("title")
    if node is not None and node.text():
        return node.text().strip()[:512]
    h1 = tree.css_first("h1")
    if h1 is not None and h1.text():
        return h1.text().strip()[:512]
    return None


def _meta_description(tree: HTMLParser) -> str | None:
    for node in tree.css("meta"):
        name = (node.attrs.get("name") or "").lower()
        prop = (node.attrs.get("property") or "").lower()
        if name == "description" or prop == "og:description":
            content = node.attrs.get("content")
            if content:
                return content.strip()[:2048]
    return None


def _main_text(html: str) -> str:
    try:
        extracted = trafilatura.extract(
            html,
            include_links=False,
            include_comments=False,
            include_tables=False,
            favor_precision=True,
        )
        return (extracted or "").strip()
    except Exception as e:  # trafilatura can throw on malformed HTML
        log.warning("trafilatura failed: %s", e)
        return ""


def _detect_lang(text: str) -> str | None:
    if len(text) < 20:
        return None
    try:
        lang, prob = _identifier.classify(text[:5000])
        return lang if prob > 0.5 else None
    except Exception:
        return None


def _extract_links(tree: HTMLParser, base_url: str, base_domain: str) -> list[ExtractedLink]:
    from urllib.parse import urljoin, urlparse

    out: list[ExtractedLink] = []
    seen: set[str] = set()

    for node in tree.css("a[href]"):
        href = node.attrs.get("href")
        if not href:
            continue
        href = href.strip()
        if not href or href.startswith(("javascript:", "mailto:", "tel:", "data:")):
            continue
        absolute = urljoin(base_url, href)
        try:
            canon = canonicalize_url(absolute, keep_blank_values=False, keep_fragments=False)
        except Exception:
            continue
        if canon in seen:
            continue
        seen.add(canon)
        parsed = urlparse(canon)
        if parsed.scheme not in ("http", "https"):
            continue
        link_domain = (parsed.hostname or "").lower()
        rel = node.attrs.get("rel")
        text = (node.text() or "").strip()[:256] if node.text() else None
        out.append(
            ExtractedLink(
                href=canon,
                text=text,
                rel=rel,
                nofollow="nofollow" in (rel or "").lower(),
                internal=link_domain == base_domain,
            )
        )
        if len(out) >= 2000:  # safety cap
            break
    return out


def _domain_of(url: str) -> str:
    return (urlparse(url).hostname or "").lower()