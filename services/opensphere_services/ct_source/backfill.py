# services/opensphere_services/ct_source/backfill.py
from __future__ import annotations
import logging
import requests

log = logging.getLogger("ct-source.backfill")

CRTSH_TEMPLATE = "https://crt.sh/?q=%25.{domain}&output=json"


def fetch_subdomains(domain: str, timeout: float = 30.0) -> set[str]:
    url = CRTSH_TEMPLATE.format(domain=domain)
    try:
        resp = requests.get(url, timeout=timeout, headers={"User-Agent": "OpenSphereBot/0.1"})
        resp.raise_for_status()
        records = resp.json()
    except Exception as e:
        log.warning("crt.sh failed for %s: %s", domain, e)
        return set()

    out: set[str] = set()
    for rec in records:
        name_value = rec.get("name_value") or ""
        common = rec.get("common_name") or ""
        for line in (name_value + "\n" + common).splitlines():
            host = line.strip().lower().lstrip("*.").rstrip(".")
            if host:
                out.add(host)
    return out