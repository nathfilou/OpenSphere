# OpenSphere Python services

## Prérequis

- Migrations central appliquées **avant** ce service (`cd central && npm run migrate`).
  Le schéma 003 dépend de `task_results` créé en 001.

## Vérifier l’état des migrations

docker compose exec postgres psql -U opensphere -d opensphere \
  -c "SELECT filename, applied_at FROM schema_migrations ORDER BY filename;"

Attendu : `003_extraction.sql` présent avec timestamp.

Deux workers indépendants :

- `opensphere-extraction-worker` — lit `task_results` (HTML renvoyé par les agents),
  extrait titre/description/texte/langue/liens, écrit `domains/urls/pages/links` et
  enfile `index_outbox`. Idempotent par `(task_id, attempt)` via `extraction_jobs`.
- `opensphere-indexer-worker` — consomme `index_outbox`, applique dans OpenSearch,
  marque `applied_at`. `FOR UPDATE SKIP LOCKED`, donc scalable horizontalement.

## Démarrage local

```bash
pip install -e '.[dev]'
export DATABASE_URL=postgres://opensphere:opensphere@localhost:5432/opensphere
export OPENSEARCH_URL=http://localhost:9200
opensphere-migrate
opensphere-extraction-worker &
opensphere-indexer-worker &