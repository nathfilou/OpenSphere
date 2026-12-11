BEGIN;

-- Score CPU de l'agent (0..1000). Permet de comparer les machines.
ALTER TABLE agent_capabilities ADD COLUMN IF NOT EXISTS cpu_score INTEGER NOT NULL DEFAULT 100;

CREATE TABLE IF NOT EXISTS task_profiles (
  task_type TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  network_mbps_min INTEGER NOT NULL DEFAULT 0,
  cpu_score_min INTEGER NOT NULL DEFAULT 0,
  weight_network REAL NOT NULL DEFAULT 1.0,
  weight_cpu REAL NOT NULL DEFAULT 1.0,
  enabled BOOLEAN NOT NULL DEFAULT true
);

INSERT INTO task_profiles (task_type, label, network_mbps_min, cpu_score_min, weight_network, weight_cpu) VALUES
  ('fetch_url',        'Fetch HTML (bande passante)',   10, 20,  3.0, 0.5),
  ('discovery_domain', 'DNS discovery (léger)',          1,  0,  0.5, 1.0),
  ('extract_local',    'Extraction locale (CPU)',        0, 40,  0.1, 3.0)
ON CONFLICT (task_type) DO NOTHING;

GRANT SELECT, INSERT, UPDATE, DELETE ON task_profiles TO opensphere_central;
GRANT SELECT ON task_profiles TO opensphere_python;

COMMIT;