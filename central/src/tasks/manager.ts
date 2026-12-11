import type pg from 'pg';
import { pool } from '../db.js';
import { logger } from '../logger.js';

export type Task = {
  id: string;
  type: string;
  priority: number;
  payload: Record<string, unknown>;
  attempts: number;
};

/**
 * Postgres jsonb rejette \u0000 et les caractères de contrôle C0 (sauf tab, LF, CR).
 * On nettoie récursivement avant sérialisation, en défense en profondeur :
 * l'agent sanitize déjà, mais un vieux client ou une régression pourrait
 * réintroduire des null bytes. Sans ce filtre, l'INSERT échoue en 22P05 et la
 * tâche boucle indéfiniment (lease → expire → retry → re-échec).
 */
function sanitizeJsonable(obj: unknown): unknown {
  if (typeof obj === 'string') {
    return obj.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  }
  if (Array.isArray(obj)) {
    return obj.map(sanitizeJsonable);
  }
  if (obj && typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = sanitizeJsonable(v);
    }
    return out;
  }
  return obj;
}

export class TaskManager {
  constructor(private readonly db: pg.Pool = pool) {}

  private async allowedTaskTypes(agentId: string, requested: string[]): Promise<string[]> {
    const { rows } = await this.db.query<{ task_type: string }>(
      `SELECT tp.task_type
       FROM task_profiles tp
       JOIN agent_capabilities c ON c.agent_id = $1
       WHERE tp.enabled = true
         AND tp.network_mbps_min <= COALESCE(c.network_mbps, 100)
         AND tp.cpu_score_min     <= COALESCE(c.cpu_score, 100)
         AND ($2::text[] = '{}' OR tp.task_type = ANY($2::text[]))`,
      [agentId, requested],
    );
    return rows.map((r) => r.task_type);
  }

  async pickAndReserve(
    agentId: string,
    taskTypes: string[],
    leaseSeconds: number,
  ): Promise<Task | null> {
    const allowed = await this.allowedTaskTypes(agentId, taskTypes);
    if (allowed.length === 0) return null;

    const candidates = await this.db.query<{
      id: string;
      priority: number;
      age_seconds: number;
    }>(
      `SELECT id, priority,
              EXTRACT(EPOCH FROM (now() - created_at))::float AS age_seconds
       FROM tasks
       WHERE state = 'PENDING'
         AND not_before <= now()
         AND type = ANY($1::text[])
       ORDER BY priority DESC, created_at ASC
       LIMIT 60`,
      [allowed],
    );

    if (candidates.rowCount === 0) return null;

    // 2. Tirage pondéré en JS sur ~60 candidats.
    let bestId: string | null = null;
    let bestKey = Infinity;
    for (const row of candidates.rows) {
      const effective = row.priority + Math.min(row.age_seconds / 21600, 24);
      const weight = Math.pow(1.5, effective);
      const key = -Math.log(Math.random()) / weight;
      if (key < bestKey) {
        bestKey = key;
        bestId = row.id;
      }
    }
    if (!bestId) return null;
    // 3. UPDATE atomique : garde state='PENDING' pour la race entre workers.
    const reserved = await this.db.query<Task>(
      `UPDATE tasks
       SET state = 'RESERVED',
           agent_id = $1,
           lease_expires_at = now() + ($2 || ' seconds')::interval,
           attempts = attempts + 1,
           updated_at = now()
       WHERE id = $3 AND state = 'PENDING'
       RETURNING id, type, priority, payload, attempts`,
      [agentId, leaseSeconds, bestId],
    );

    // 0 ligne = un autre worker a raflé la tâche entre la sélection et l'UPDATE.
    if (reserved.rowCount === 0) return null;
    return reserved.rows[0];
  }

  async markRunning(taskId: string, agentId: string): Promise<void> {
    await this.db.query(
      `UPDATE tasks
       SET state = 'RUNNING', updated_at = now()
       WHERE id = $1 AND agent_id = $2 AND state = 'RESERVED'`,
      [taskId, agentId],
    );
  }

  async completeTask(
    taskId: string,
    agentId: string,
    attempt: number,
    status: 'success' | 'partial' | 'failure',
    data: Record<string, unknown>,
    metrics?: Record<string, unknown>,
  ): Promise<void> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');

      const safeData = sanitizeJsonable(data) as Record<string, unknown>;
      const safeMetrics = metrics
        ? (sanitizeJsonable(metrics) as Record<string, unknown>)
        : null;

      const ins = await client.query(
        `INSERT INTO task_results (task_id, attempt, status, payload, metrics)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (task_id, attempt) DO NOTHING
         RETURNING id`,
        [
          taskId,
          attempt,
          status,
          JSON.stringify(safeData),
          safeMetrics ? JSON.stringify(safeMetrics) : null,
        ],
      );
      if (ins.rowCount === 0) {
        await client.query('ROLLBACK');
        return;
      }

      const taskRow = await client.query<{
        type: string;
        payload: { domain?: string };
      }>(
        `SELECT type, payload FROM tasks
         WHERE id = $1 AND agent_id = $2 FOR UPDATE`,
        [taskId, agentId],
      );

      await client.query(
        `UPDATE tasks
         SET state = $1, lease_expires_at = NULL, updated_at = now()
         WHERE id = $2 AND agent_id = $3`,
        [status === 'failure' ? 'FAILED' : 'DONE', taskId, agentId],
      );

      // Propagation : un domaine vivant crée automatiquement un fetch_url.
      // fetch_url est en priority 9, discovery_domain en 3 : avec la loterie
      // pondérée, fetch_url part en priorité sans affamer discovery_domain.
      if (taskRow.rows.length > 0 && taskRow.rows[0].type === 'discovery_domain') {
        const domain = taskRow.rows[0].payload?.domain;
        const newState = (safeData as { state?: string }).state;
        if (
          typeof domain === 'string' &&
          newState &&
          ['live', 'unreachable', 'invalid', 'deleted'].includes(newState)
        ) {
          await client.query(
            `UPDATE discovered_domains
             SET state = $1, updated_at = now()
             WHERE domain = $2`,
            [newState, domain],
          );

          if (newState === 'live') {
            const url = `https://${domain}/`;
            await client.query(
              `INSERT INTO tasks (type, priority, payload, idempotency_key)
               VALUES ('fetch_url', 9, $1, $2)
               ON CONFLICT (idempotency_key) DO NOTHING`,
              [JSON.stringify({ url }), `fetch_url:${url}`],
            );
          }
        }
      }

      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }

  async failTask(
    taskId: string,
    agentId: string,
    attempt: number,
    code: string,
    retryable: boolean,
    detail?: string,
  ): Promise<void> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{
        attempts: number;
        max_attempts: number;
      }>(
        `SELECT attempts, max_attempts FROM tasks
         WHERE id = $1 AND agent_id = $2 FOR UPDATE`,
        [taskId, agentId],
      );
      if (rows.length === 0) {
        await client.query('ROLLBACK');
        return;
      }
      const { attempts, max_attempts } = rows[0];
      const canRetry = retryable && attempts < max_attempts;
      const nextState = canRetry ? 'PENDING' : 'FAILED';
      const backoffSeconds = Math.min(3600, 10 * Math.pow(2, attempts - 1));

      await client.query(
        `UPDATE tasks
         SET state = $1,
             agent_id = NULL,
             lease_expires_at = NULL,
             not_before = CASE WHEN $1 = 'PENDING'
               THEN now() + ($2 || ' seconds')::interval
               ELSE not_before END,
             updated_at = now()
         WHERE id = $3`,
        [nextState, backoffSeconds, taskId],
      );

      // Sanitize ici aussi : un message d'erreur peut contenir un null byte
      // (ex : réponse HTTP binaire mal parsée), et l'INSERT échouerait en 22P05.
      const errorPayload = sanitizeJsonable({
        code,
        retryable,
        detail: detail ?? null,
      });

      await client.query(
        `INSERT INTO task_results (task_id, attempt, status, payload)
         VALUES ($1, $2, 'error', $3)
         ON CONFLICT (task_id, attempt) DO NOTHING`,
        [taskId, attempt, JSON.stringify(errorPayload)],
      );

      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }

  async expireLeases(): Promise<{ requeued: number; expired: number }> {
    const requeued = await this.db.query(
      `UPDATE tasks
       SET state = 'PENDING',
           agent_id = NULL,
           lease_expires_at = NULL,
           not_before = now() + (LEAST(3600, attempts * 10) || ' seconds')::interval,
           updated_at = now()
       WHERE state IN ('RESERVED','RUNNING')
         AND lease_expires_at < now()
         AND attempts < max_attempts`,
    );
    const expired = await this.db.query(
      `UPDATE tasks
       SET state = 'EXPIRED',
           agent_id = NULL,
           lease_expires_at = NULL,
           updated_at = now()
       WHERE state IN ('RESERVED','RUNNING')
         AND lease_expires_at < now()
         AND attempts >= max_attempts`,
    );
    return {
      requeued: requeued.rowCount ?? 0,
      expired: expired.rowCount ?? 0,
    };
  }
}