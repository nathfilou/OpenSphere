-- OpenSphere — découverte CertPatrol (owned by central)
BEGIN;

CREATE INDEX IF NOT EXISTS idx_discovery_sources_pending
  ON discovery_sources(created_at) WHERE last_used_at IS NULL;

CREATE TABLE IF NOT EXISTS discovered_domains (
  domain TEXT PRIMARY KEY,
  source TEXT,
  state TEXT NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued','live','unreachable','invalid','deleted')),
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_discovered_domains_state
  ON discovered_domains(state, discovered_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON discovered_domains TO opensphere_central;
GRANT SELECT ON discovered_domains TO opensphere_python;

COMMIT;