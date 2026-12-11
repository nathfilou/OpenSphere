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
  quality_total: number;
};
export type AgentRow = {
  id: string;
  agent_type: string;
  status: string;
  last_heartbeat_at: string | null;
  age_seconds: number;
  last_cpu_load: number | null;
  last_tasks_in_progress: number | null;
  tasks_done_1h: number;
  tasks_failed_1h: number;
  tasks_done_total: number;
  cpu_count: number | null;
  ram_mb: number | null;
  os: string | null;
  agent_version: string | null;
  location_hint: string | null;
  label: string | null;
  hostname: string | null;
  username: string | null;
  network_mbps: number | null;
  cpu_score: number | null;
  force_task_types: string[] | null;
  concurrency_override: number | null;
  network_override_mbps: number | null;
  cpu_score_override: number | null;
  disabled: boolean | null;
  note: string | null;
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
           (SELECT count(*)::int FROM index_outbox WHERE state='dropped') AS outbox_dropped,
           (SELECT count(*)::int FROM quality_results) AS quality_total`,
      ),
      client.query<AgentRow>(
        `SELECT
           a.id, a.agent_type, a.status, a.last_heartbeat_at, a.label,
           a.hostname, a.username,
           COALESCE(EXTRACT(EPOCH FROM (now() - a.last_heartbeat_at))::int, 0) AS age_seconds,
           a.last_cpu_load, a.last_tasks_in_progress,
           COALESCE((SELECT count(*)::int FROM tasks t
                     WHERE t.agent_id = a.id AND t.state = 'DONE'
                       AND t.updated_at > now() - interval '1 hour'), 0) AS tasks_done_1h,
           COALESCE((SELECT count(*)::int FROM tasks t
                     WHERE t.agent_id = a.id AND t.state = 'FAILED'
                       AND t.updated_at > now() - interval '1 hour'), 0) AS tasks_failed_1h,
           COALESCE((SELECT count(*)::int FROM tasks t
                     WHERE t.agent_id = a.id AND t.state = 'DONE'), 0) AS tasks_done_total,
           c.cpu_count, c.ram_mb, c.os, c.agent_version, c.network_mbps, c.cpu_score,
           s.force_task_types, s.concurrency_override, s.network_override_mbps,
           s.cpu_score_override, s.disabled, s.note
         FROM agents a
         LEFT JOIN agent_capabilities c ON c.agent_id = a.id
         LEFT JOIN agent_settings s ON s.agent_id = a.id
         ORDER BY a.last_heartbeat_at DESC NULLS LAST
         LIMIT 50`,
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