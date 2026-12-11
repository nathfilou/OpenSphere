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
    requestedTypes: string[],
    leaseSeconds: number,
  ): Promise<Task | null> {
    // 1. Charge le profil de l'agent + settings
    const { rows: caps } = await this.db.query<{
      network_mbps: number | null;
      cpu_score: number | null;
      force_task_types: string[] | null;
      disabled: boolean | null;
    }>(
      `SELECT
         COALESCE(s.network_override_mbps, c.network_mbps) AS network_mbps,
         COALESCE(s.cpu_score_override,   c.cpu_score)     AS cpu_score,
         s.force_task_types,
         s.disabled
       FROM agent_capabilities c
       LEFT JOIN agent_settings s ON s.agent_id = c.agent_id
       WHERE c.agent_id = $1`,
      [agentId],
    );
    if (caps.length === 0) return null;
    const profile = caps[0];
    if (profile.disabled) return null;

    const agentNet = profile.network_mbps ?? 100;
    const agentCpu = profile.cpu_score ?? 100;

    // 2. Types autorisés : override manuel OU tous les profils activés
    let allowedTypes: string[];
    if (profile.force_task_types && profile.force_task_types.length > 0) {
      allowedTypes = profile.force_task_types;
    } else if (requestedTypes.length > 0) {
      allowedTypes = requestedTypes;
    } else {
      const { rows } = await this.db.query<{ task_type: string }>(
        `SELECT task_type FROM task_profiles WHERE enabled = true`,
      );
      allowedTypes = rows.map((r) => r.task_type);
    }
    if (allowedTypes.length === 0) return null;

    // 3. Récupère les besoins des types autorisés
    const { rows: taskProfiles } = await this.db.query<{
      task_type: string;
      network_mbps_min: number;
      cpu_score_min: number;
      weight_network: number;
      weight_cpu: number;
    }>(
      `SELECT task_type, network_mbps_min, cpu_score_min, weight_network, weight_cpu
       FROM task_profiles WHERE enabled = true AND task_type = ANY($1::text[])`,
      [allowedTypes],
    );
    if (taskProfiles.length === 0) return null;

    // 4. Calcule l'affinité par type
    const affinityByType = new Map<string, number>();
    for (const tp of taskProfiles) {
      const needNet = Math.max(1, tp.network_mbps_min);
      const needCpu = Math.max(1, tp.cpu_score_min);
      const netRatio = agentNet / needNet;
      const cpuRatio = agentCpu / needCpu;
      const affinity = Math.pow(netRatio, tp.weight_network) * Math.pow(cpuRatio, tp.weight_cpu);
      affinityByType.set(tp.task_type, Math.max(0.1, Math.min(10, affinity)));
    }

    // 5. Candidats (60 max)
    const typesList = Array.from(affinityByType.keys());
    const { rows: candidates } = await this.db.query<{
      id: string; type: string; priority: number; age_seconds: number;
    }>(
      `SELECT id, type, priority,
              EXTRACT(EPOCH FROM (now() - created_at))::float AS age_seconds
       FROM tasks
       WHERE state = 'PENDING'
         AND not_before <= now()
         AND type = ANY($1::text[])
       ORDER BY priority DESC, created_at ASC
       LIMIT 60`,
      [typesList],
    );
    if (candidates.length === 0) return null;

    // 6. Tirage pondéré : weight = 1.5^(priority+aging) × affinity
    let bestId: string | null = null;
    let bestKey = Infinity;
    for (const row of candidates) {
      const affinity = affinityByType.get(row.type) ?? 1;
      const effective = row.priority + Math.min(row.age_seconds / 21600, 24);
      const weight = Math.pow(1.5, effective) * affinity;
      const key = -Math.log(Math.random()) / weight;
      if (key < bestKey) { bestKey = key; bestId = row.id; }
    }
    if (!bestId) return null;

    // 7. UPDATE atomique
    const reserved = await this.db.query<Task>(
      `UPDATE tasks
       SET state = 'RESERVED', agent_id = $1,
           lease_expires_at = now() + ($2 || ' seconds')::interval,
           attempts = attempts + 1, updated_at = now()
       WHERE id = $3 AND state = 'PENDING'
       RETURNING id, type, priority, payload, attempts`,
      [agentId, leaseSeconds, bestId],
    );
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