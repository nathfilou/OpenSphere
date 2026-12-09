-- OpenSphere — coordination schema (owned by central Node.js)
BEGIN;

DO $$ BEGIN
  CREATE ROLE opensphere_central LOGIN PASSWORD 'central_dev';
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE ROLE opensphere_python LOGIN PASSWORD 'python_dev';
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

GRANT CONNECT ON DATABASE opensphere TO opensphere_central, opensphere_python;
GRANT USAGE ON SCHEMA public TO opensphere_central, opensphere_python;

CREATE TABLE IF NOT EXISTS agents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_type TEXT NOT NULL CHECK (agent_type IN ('python','docker','node')),
  osnp_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'online'
    CHECK (status IN ('online','offline','disabled')),
  location_hint TEXT,
  score REAL NOT NULL DEFAULT 0,
  last_heartbeat_at TIMESTAMPTZ,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  disabled_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_agents_status ON agents(status);
CREATE INDEX IF NOT EXISTS idx_agents_heartbeat ON agents(last_heartbeat_at DESC);

CREATE TABLE IF NOT EXISTS agent_credentials (
  agent_id UUID PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  rotated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS agent_capabilities (
  agent_id UUID PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
  cpu_count INTEGER NOT NULL,
  ram_mb INTEGER NOT NULL,
  disk_mb INTEGER NOT NULL,
  network_mbps REAL,
  concurrency_max INTEGER NOT NULL DEFAULT 1,
  task_types TEXT[] NOT NULL DEFAULT '{}',
  os TEXT,
  agent_version TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type TEXT NOT NULL,
  priority SMALLINT NOT NULL DEFAULT 5,
  state TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (state IN ('PENDING','RESERVED','RUNNING','DONE','FAILED','EXPIRED','CANCELLED')),
  payload JSONB NOT NULL DEFAULT '{}',
  agent_id UUID REFERENCES agents(id),
  lease_expires_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  not_before TIMESTAMPTZ NOT NULL DEFAULT now(),
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tasks_pick
  ON tasks(state, not_before, priority DESC) WHERE state='PENDING';
CREATE INDEX IF NOT EXISTS idx_tasks_lease
  ON tasks(lease_expires_at) WHERE state IN ('RESERVED','RUNNING');

CREATE TABLE IF NOT EXISTS task_results (
  id BIGSERIAL PRIMARY KEY,
  task_id UUID NOT NULL REFERENCES tasks(id),
  attempt INTEGER NOT NULL,
  status TEXT NOT NULL,
  payload JSONB,
  metrics JSONB,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (task_id, attempt)
);

CREATE TABLE IF NOT EXISTS rate_limits (
  domain TEXT PRIMARY KEY,
  tokens REAL NOT NULL DEFAULT 1,
  refilled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  concurrency INTEGER NOT NULL DEFAULT 2,
  last_backoff_at TIMESTAMPTZ,
  retry_after_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crawl_policies (
  domain TEXT PRIMARY KEY,
  robots_txt TEXT,
  disallow_paths TEXT[],
  allow_paths TEXT[],
  crawl_delay_seconds REAL,
  noindex BOOLEAN NOT NULL DEFAULT false,
  last_fetched_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS discovery_sources (
  id BIGSERIAL PRIMARY KEY,
  source_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS watch_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  target_url TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('page','dns','tls','availability')),
  state TEXT NOT NULL DEFAULT 'active'
    CHECK (state IN ('active','paused','deleted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_watch_target ON watch_items(target_url)
  WHERE state='active';

CREATE TABLE IF NOT EXISTS audit_log (
  id BIGSERIAL PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  details JSONB,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON
  agents, agent_credentials, agent_capabilities, tasks, task_results,
  rate_limits, crawl_policies, discovery_sources, watch_items, audit_log
TO opensphere_central;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO opensphere_central;
GRANT SELECT ON task_results TO opensphere_python;

COMMIT;