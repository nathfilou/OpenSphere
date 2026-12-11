BEGIN;

ALTER TABLE agents ADD COLUMN IF NOT EXISTS label TEXT;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS hostname TEXT;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS username TEXT;

ALTER TABLE agent_capabilities ADD COLUMN IF NOT EXISTS cpu_score INTEGER NOT NULL DEFAULT 100;

CREATE TABLE IF NOT EXISTS agent_settings (
  agent_id UUID PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
  force_task_types TEXT[],
  concurrency_override INTEGER,
  network_override_mbps INTEGER,
  cpu_score_override INTEGER,
  disabled BOOLEAN NOT NULL DEFAULT false,
  note TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON agent_settings TO opensphere_central;
GRANT SELECT ON agent_settings TO opensphere_python;

COMMIT;