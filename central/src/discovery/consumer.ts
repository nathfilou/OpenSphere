import { parse as parseDomain } from 'tldts';
import { pool } from '../db.js';
import { config } from '../config.js';
import { logger } from '../logger.js';

export type CycleResult = {
  processed: number;
  created: number;
  rejected: number;
  duplicates: number;
  skippedNoSource: number;
};

const DOMAIN_MAX_LEN = 253;

/**
 * Normalise un domaine en eTLD+1. Refuse si ce n'est pas un hostname valide.
 * - minuscule, sans point final
 * - rejette si la longueur dépasse 253
 * - rejette si tldts ne trouve pas de suffixe public
 * - retourne toujours le eTLD+1 (cohérent avec CertPatrol --etld1)
 */
export function normalizeDomain(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase().replace(/\.$/, '');
  if (!trimmed || trimmed.length > DOMAIN_MAX_LEN) return null;
  if (trimmed.includes(' ')) return null;
  const parsed = parseDomain(trimmed, { allowPrivateDomains: true, validateHostname: true });
  if (!parsed.domain || !parsed.publicSuffix || !parsed.isIcann && !parsed.isPrivate) {
    return null;
  }
  return parsed.domain;
}

export async function runDiscoveryCycle(): Promise<CycleResult> {
  if (!config.discovery.enabled) {
    return { processed: 0, created: 0, rejected: 0, duplicates: 0, skippedNoSource: 0 };
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: pending } = await client.query<{
      id: number;
      source_type: string;
      payload: { domain?: unknown };
    }>(
      `SELECT id, source_type, payload
       FROM discovery_sources
       WHERE last_used_at IS NULL
         AND source_type = ANY($1::text[])
       ORDER BY id ASC
       LIMIT $2
       FOR UPDATE SKIP LOCKED`,
      [config.discovery.sources, config.discovery.batchSize],
    );

    if (pending.length === 0) {
      await client.query('COMMIT');
      return { processed: 0, created: 0, rejected: 0, duplicates: 0, skippedNoSource: 0 };
    }

    // Normalisation + dédup en mémoire sur ce batch
    const candidates = new Map<string, string>(); // domain -> source_type
    const rejected: string[] = [];
    let inMemoryDuplicates = 0;
    for (const row of pending) {
      const n = normalizeDomain(row.payload?.domain);
      if (!n) {
        rejected.push(String(row.payload?.domain ?? `row:${row.id}`));
        continue;
      }
      if (candidates.has(n)) {
        inMemoryDuplicates++;
        continue;
      }
      candidates.set(n, row.source_type);
    }

    const domainList = [...candidates.keys()];
    let created = 0;
    let dbDuplicates = 0;

    if (domainList.length > 0) {
      const sourceOf = candidates;

      // 1. Marquer discovered_domains (idempotent)
      const inserted = await client.query<{ domain: string }>(
        `INSERT INTO discovered_domains (domain, source, state)
         SELECT d, s, 'queued'
         FROM UNNEST($1::text[], $2::text[]) AS t(d, s)
         ON CONFLICT (domain) DO NOTHING
         RETURNING domain`,
        [
          domainList,
          domainList.map((d) => sourceOf.get(d) ?? 'unknown'),
        ],
      );
      const fresh = new Set(inserted.rows.map((r) => r.domain));
      dbDuplicates = domainList.length - fresh.size;

      // 2. Créer une tâche par domaine vraiment nouveau
      for (const domain of fresh) {
        const res = await client.query(
          `INSERT INTO tasks (type, priority, payload, idempotency_key)
           VALUES ('discovery_domain', $1, $2, $3)
           ON CONFLICT (idempotency_key) DO NOTHING
           RETURNING id`,
          [
            config.discovery.taskPriority,
            JSON.stringify({ domain }),
            `discovery_domain:${domain}`,
          ],
        );
        if ((res.rowCount ?? 0) > 0) created++;
      }
    }

    // 3. Marquer les sources comme consommées
    await client.query(
      `UPDATE discovery_sources SET last_used_at = now() WHERE id = ANY($1::bigint[])`,
      [pending.map((r) => r.id)],
    );

    // 4. Stats cumulatives
    await client.query(
      `INSERT INTO stats_counters (key, value) VALUES
         ('discovery.ct.processed', $1),
         ('discovery.ct.created',   $2),
         ('discovery.ct.rejected',  $3),
         ('discovery.ct.duplicates',$4)
       ON CONFLICT (key) DO UPDATE
       SET value = stats_counters.value + EXCLUDED.value, updated_at = now()`,
      [pending.length, created, rejected.length, inMemoryDuplicates + dbDuplicates],
    );

    await client.query('COMMIT');

    if (rejected.length > 0) {
      logger.debug({ rejected: rejected.slice(0, 5) }, 'discovery: rejected domains (sample)');
    }
    if (created > 0 || rejected.length > 0) {
      logger.info(
        { processed: pending.length, created, duplicates, rejected: rejected.length },
        'discovery cycle',
      );
    }
    return {
      processed: pending.length,
      created,
      rejected: rejected.length,
      duplicates: inMemoryDuplicates + dbDuplicates,
      skippedNoSource: 0,
    };
  } catch (e) {
    await client.query('ROLLBACK');
    logger.error({ err: e }, 'discovery cycle failed');
    throw e;
  } finally {
    client.release();
  }
}