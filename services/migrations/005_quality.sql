BEGIN;

CREATE TABLE IF NOT EXISTS quality_results (
  url_id BIGINT PRIMARY KEY REFERENCES urls(id) ON DELETE CASCADE,
  verdict TEXT NOT NULL CHECK (verdict IN ('usable','weak','duplicate','spam','uncertain')),
  score REAL NOT NULL DEFAULT 1.0,
  reasons JSONB NOT NULL DEFAULT '{}',
  duplicate_of BIGINT REFERENCES urls(id),
  evaluated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_quality_verdict ON quality_results(verdict);

ALTER TABLE index_outbox
  ADD COLUMN IF NOT EXISTS state TEXT NOT NULL DEFAULT 'pending_index'
  CHECK (state IN ('pending_quality','pending_index','dropped'));

CREATE INDEX IF NOT EXISTS idx_outbox_state
  ON index_outbox(state) WHERE applied_at IS NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON quality_results TO opensphere_python;
GRANT SELECT ON quality_results TO opensphere_central;

COMMIT;