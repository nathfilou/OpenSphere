BEGIN;

ALTER TABLE quality_results ADD COLUMN IF NOT EXISTS score REAL NOT NULL DEFAULT 1.0;
ALTER TABLE quality_results ADD COLUMN IF NOT EXISTS duplicate_of BIGINT REFERENCES urls(id);

-- ON CONFLICT (url_id) exige une contrainte UNIQUE. La PK de 002 est sur id, pas url_id.
DO $$ BEGIN
  ALTER TABLE quality_results ADD CONSTRAINT quality_results_url_id_key UNIQUE (url_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

COMMIT;