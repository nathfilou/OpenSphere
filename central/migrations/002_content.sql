-- OpenSphere — content schema (owned by Python services)
BEGIN;

CREATE TABLE IF NOT EXISTS domains (
  id BIGSERIAL PRIMARY KEY,
  domain TEXT NOT NULL UNIQUE,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_crawl TIMESTAMPTZ,
  tls_info JSONB,
  ipv4 INET,
  ipv6 INET,
  asn INTEGER,
  host_provider TEXT,
  priority REAL NOT NULL DEFAULT 0.5,
  change_rate REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS urls (
  id BIGSERIAL PRIMARY KEY,
  url_canonical TEXT NOT NULL,
  url_hash TEXT NOT NULL UNIQUE,
  domain_id BIGINT NOT NULL REFERENCES domains(id),
  state TEXT NOT NULL DEFAULT 'NEW'
    CHECK (state IN ('NEW','QUEUED','CRAWLING','INDEXED','UNAVAILABLE','BLOCKED','DELETED')),
  priority REAL NOT NULL DEFAULT 0.5,
  backoff_until TIMESTAMPTZ,
  last_crawl TIMESTAMPTZ,
  last_modified_detected TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_urls_state ON urls(state, priority DESC);

CREATE TABLE IF NOT EXISTS pages (
  id BIGSERIAL PRIMARY KEY,
  url_id BIGINT NOT NULL UNIQUE REFERENCES urls(id),
  title TEXT,
  description TEXT,
  text_extracted TEXT,
  lang TEXT,
  content_hash TEXT,
  simhash BIGINT,
  quality_score REAL,
  indexed_version INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS page_versions (
  id BIGSERIAL PRIMARY KEY,
  url_id BIGINT NOT NULL REFERENCES urls(id),
  version INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  change_summary TEXT,
  kept BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (url_id, version)
);

CREATE TABLE IF NOT EXISTS links (
  id BIGSERIAL PRIMARY KEY,
  from_url_id BIGINT NOT NULL REFERENCES urls(id),
  to_url_canonical TEXT NOT NULL,
  rel TEXT,
  nofollow BOOLEAN NOT NULL DEFAULT false,
  internal BOOLEAN NOT NULL DEFAULT false,
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_links_from ON links(from_url_id);
CREATE INDEX IF NOT EXISTS idx_links_to ON links(to_url_canonical);

CREATE TABLE IF NOT EXISTS media_assets (
  id BIGSERIAL PRIMARY KEY,
  url TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('image','video')),
  page_id BIGINT REFERENCES pages(id),
  alt TEXT, width INTEGER, height INTEGER, mime TEXT
);

CREATE TABLE IF NOT EXISTS quality_results (
  id BIGSERIAL PRIMARY KEY,
  url_id BIGINT NOT NULL REFERENCES urls(id),
  verdict TEXT NOT NULL
    CHECK (verdict IN ('usable','weak','duplicate','spam','uncertain')),
  reasons JSONB,
  evaluated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS index_outbox (
  id BIGSERIAL PRIMARY KEY,
  op TEXT NOT NULL CHECK (op IN ('upsert','delete')),
  target_index TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  applied_at TIMESTAMPTZ,
  attempt INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_outbox_pending
  ON index_outbox(created_at) WHERE applied_at IS NULL;

CREATE TABLE IF NOT EXISTS watch_events (
  id BIGSERIAL PRIMARY KEY,
  watch_id UUID NOT NULL REFERENCES watch_items(id),
  event_type TEXT NOT NULL,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  diff_summary JSONB
);

CREATE TABLE IF NOT EXISTS network_measurements (
  id BIGSERIAL PRIMARY KEY,
  agent_id UUID NOT NULL REFERENCES agents(id),
  target TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('icmp','tcp','https','dns','traceroute')),
  metrics JSONB NOT NULL,
  measured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  location_hint TEXT
);
CREATE INDEX IF NOT EXISTS idx_net_meas_target
  ON network_measurements(target, measured_at DESC);

CREATE TABLE IF NOT EXISTS network_aggregates (
  id BIGSERIAL PRIMARY KEY,
  target TEXT NOT NULL,
  region TEXT NOT NULL,
  metric TEXT NOT NULL,
  p50 REAL, p95 REAL,
  samples INTEGER NOT NULL,
  window_end TIMESTAMPTZ NOT NULL,
  UNIQUE (target, region, metric, window_end)
);

CREATE TABLE IF NOT EXISTS stats_counters (
  key TEXT PRIMARY KEY,
  value BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Python owns content tables
GRANT SELECT, INSERT, UPDATE, DELETE ON
  domains, urls, pages, page_versions, links, media_assets,
  quality_results, index_outbox, watch_events, network_measurements,
  network_aggregates, stats_counters
TO opensphere_python;
GRANT SELECT ON agents, watch_items TO opensphere_python;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO opensphere_python;

-- Central reads content tables (no writes)
GRANT SELECT ON
  domains, urls, pages, page_versions, links, media_assets,
  quality_results, index_outbox, watch_events, network_measurements,
  network_aggregates, stats_counters
TO opensphere_central;

COMMIT;