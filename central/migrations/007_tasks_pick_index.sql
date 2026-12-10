BEGIN;

-- Index partiel qui couvre exactement la requête de pick :
-- priority DESC + created_at ASC sur les seules tâches PENDING.
-- La formule de score est calculée en JS, pas en SQL, pour que l'index soit utilisable.
CREATE INDEX IF NOT EXISTS idx_tasks_pick_priority_age
  ON tasks(priority DESC, created_at ASC)
  WHERE state = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_task_results_received_recent
  ON task_results(received_at)
  WHERE status = 'success';

COMMIT;