import { pool } from '../db.js';

export type TaskRow = { state: string; n: number };
export type TaskTypeRow = { type: string; state: string; n: number };
export type QualityRow = { verdict: string; n: number };
export type DiscoveryStats = { pending: number; consumed: number; total: number };
export type ContentStats = {
  urls: number;
  pages: number;
  domains: number;
  links: number;
  outbox_quality_pending: number;
  outbox_index_pending: number;
  outbox_applied: number;
  outbox_dropped: number;
};
export type AgentRow = {
  id: string;
  agent_type: string;
  status: string;
  last_heartbeat_at: string | null;
  age_seconds: number;
};

export type StatsSnapshot = {
  tasks: TaskRow[];
  taskTypes: TaskTypeRow[];
  quality: QualityRow[];
  discovery: DiscoveryStats;
  domains: TaskRow[];
  domainsTotal: number;
  content: ContentStats;
  agents: AgentRow[];
  counters: Record<string, number>;
};

export async function readStats(): Promise<StatsSnapshot> {
  const client = await pool.connect();
  try {
    const [tasks, taskTypes, quality, discovery, domains, domainsTotal,
           content, agents, counters] = await Promise.all([
      client.query<TaskRow>(
        `SELECT state, count(*)::int AS n FROM tasks GROUP BY state ORDER BY state`,
      ),
      client.query<TaskTypeRow>(
        `SELECT type, state, count(*)::int AS n FROM tasks
         GROUP BY type, state ORDER BY type, state`,
      ),
      client.query<QualityRow>(
        `SELECT verdict, count(*)::int AS n FROM quality_results
         GROUP BY verdict ORDER BY verdict`,
      ),
      client.query<DiscoveryStats>(
        `SELECT count(*) FILTER (WHERE last_used_at IS NULL)::int AS pending,
                count(*) FILTER (WHERE last_used_at IS NOT NULL)::int AS consumed,
                count(*)::int AS total FROM discovery_sources`,
      ),
      client.query<TaskRow>(
        `SELECT state, count(*)::int AS n FROM discovered_domains
         GROUP BY state ORDER BY state`,
      ),
      client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM discovered_domains`,
      ),
      client.query<ContentStats>(
        `SELECT
           (SELECT count(*)::int FROM urls) AS urls,
           (SELECT count(*)::int FROM pages) AS pages,
           (SELECT count(*)::int FROM domains) AS domains,
           (SELECT count(*)::int FROM links) AS links,
           (SELECT count(*)::int FROM index_outbox WHERE state='pending_quality' AND applied_at IS NULL) AS outbox_quality_pending,
           (SELECT count(*)::int FROM index_outbox WHERE state='pending_index' AND applied_at IS NULL) AS outbox_index_pending,
           (SELECT count(*)::int FROM index_outbox WHERE applied_at IS NOT NULL) AS outbox_applied,
           (SELECT count(*)::int FROM index_outbox WHERE state='dropped') AS outbox_dropped`,
      ),
      client.query<AgentRow>(
        `SELECT id, agent_type, status, last_heartbeat_at,
                COALESCE(EXTRACT(EPOCH FROM (now() - last_heartbeat_at))::int, 0) AS age_seconds
         FROM agents ORDER BY registered_at DESC LIMIT 20`,
      ),
      client.query<{ key: string; value: string }>(
        `SELECT key, value FROM stats_counters ORDER BY key`,
      ),
    ]);

    return {
      tasks: tasks.rows,
      taskTypes: taskTypes.rows,
      quality: quality.rows,
      discovery: discovery.rows[0],
      domains: domains.rows,
      domainsTotal: domainsTotal.rows[0].n,
      content: content.rows[0],
      agents: agents.rows,
      counters: Object.fromEntries(counters.rows.map((r) => [r.key, Number(r.value)])),
    };
  } finally {
    client.release();
  }
}