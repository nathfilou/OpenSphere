BEGIN;

ALTER TABLE agents ADD COLUMN IF NOT EXISTS last_cpu_load REAL;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS last_tasks_in_progress INT;

CREATE INDEX IF NOT EXISTS idx_tasks_agent_done_recent
  ON tasks(agent_id, updated_at DESC)
  WHERE state = 'DONE';

CREATE INDEX IF NOT EXISTS idx_tasks_agent_failed_recent
  ON tasks(agent_id, updated_at DESC)
  WHERE state = 'FAILED';

COMMIT;