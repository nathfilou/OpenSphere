-- OpenSphere — extraction queue state (owned by Python services)
BEGIN;

CREATE TABLE IF NOT EXISTS extraction_jobs (
  task_id UUID NOT NULL,
  attempt INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'claimed'
    CHECK (state IN ('claimed','done','failed')),
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_at TIMESTAMPTZ,
  error TEXT,
  PRIMARY KEY (task_id, attempt)
);

CREATE INDEX IF NOT EXISTS idx_extraction_jobs_claimed
  ON extraction_jobs(claimed_at) WHERE state = 'claimed';

GRANT SELECT, INSERT, UPDATE, DELETE ON extraction_jobs TO opensphere_python;
GRANT SELECT, INSERT, UPDATE, DELETE ON extraction_jobs TO opensphere_central;

-- Python needs to read task_results; central owns writes (GRANT fait en 001)
GRANT SELECT ON task_results TO opensphere_python;

COMMIT;