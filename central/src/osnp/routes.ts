import { randomUUID, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { logger } from '../logger.js';
import { config } from '../config.js';
import { validateMessage } from './schemas.js';
import { authenticateAgent, hashToken } from './auth.js';
import { TaskManager } from '../tasks/manager.js';

const taskManager = new TaskManager();

function envelope(type: string, extra: Record<string, unknown> = {}) {
  return {
    osnp_version: '1.0',
    message_id: randomUUID(),
    type,
    timestamp: new Date().toISOString(),
    ...extra,
  };
}

export async function registerOsnpRoutes(app: FastifyInstance) {
  app.post('/osnp/v1/register', async (req, reply) => {
    const bootstrap = req.headers['x-bootstrap-token'];
    if (bootstrap !== config.bootstrapSecret) {
      return reply.code(401).send({ error: 'invalid bootstrap token' });
    }
    const result = validateMessage(req.body);
    if (!result.ok) return reply.code(400).send({ error: 'invalid message', details: result.errors });
    const p = result.value.payload as Record<string, any>;

    const token = randomBytes(32).toString('hex');
    const tokenHash = hashToken(token);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const agent = await client.query<{ id: string }>(
        `INSERT INTO agents (agent_type, osnp_version, location_hint, last_heartbeat_at, label, hostname, username)
         VALUES ($1, $2, $3, now(), $4, $5, $6) RETURNING id`,
        [
          p.agent_type, p.osnp_version, p.location_hint ?? null,
          p.label ?? null, p.hostname ?? null, p.username ?? null,
        ],
      );
      const agentId = agent.rows[0].id;

      await client.query(
        `INSERT INTO agent_credentials (agent_id, token_hash) VALUES ($1, $2)`,
        [agentId, tokenHash],
      );

      const c = p.capabilities;
      await client.query(
        `INSERT INTO agent_capabilities
         (agent_id, cpu_count, ram_mb, disk_mb, network_mbps, concurrency_max, task_types, os, agent_version, cpu_score)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [agentId, c.cpu_count, c.ram_mb, c.disk_mb, c.network_mbps ?? 100,
         c.concurrency_max, c.task_types, c.os ?? null, c.agent_version ?? null, c.cpu_score ?? 100],
      );

      // Configuration effective (override si présent dans agent_settings)
      const settings = await client.query<{
        force_task_types: string[] | null;
        concurrency_override: number | null;
      }>(
        `SELECT force_task_types, concurrency_override FROM agent_settings WHERE agent_id = $1`,
        [agentId],
      );

      await client.query('COMMIT');
      const s = settings.rows[0];
      return reply.send(envelope('register_ack', {
        agent_id: agentId,
        payload: {
          token,
          lease_seconds: config.taskLeaseSeconds,
          heartbeat_seconds: 15,
          concurrency: s?.concurrency_override ?? c.concurrency_max,
          task_types: s?.force_task_types ?? c.task_types,
        },
      }));
    } catch (e) {
      await client.query('ROLLBACK');
      logger.error({ err: e }, 'register failed');
      return reply.code(500).send({ error: 'register failed' });
    } finally {
      client.release();
    }
  });

  app.post('/osnp/v1/heartbeat', async (req, reply) => {
    const agent = await authenticateAgent(req);
    const result = validateMessage(req.body);
    if (!result.ok) return reply.code(400).send({ error: 'invalid message', details: result.errors });
    const p = (result.value.payload ?? {}) as {
      tasks_in_progress?: number;
      load?: { cpu?: number };
    };
    const cpuLoad = typeof p.load?.cpu === 'number' ? p.load.cpu : null;
    const tasksInProgress = typeof p.tasks_in_progress === 'number' ? p.tasks_in_progress : null;
    await pool.query(
      `UPDATE agents
      SET last_heartbeat_at = now(),
          status = 'online',
          last_cpu_load = COALESCE($2, last_cpu_load),
          last_tasks_in_progress = COALESCE($3, last_tasks_in_progress)
      WHERE id = $1`,
      [agent.id, cpuLoad, tasksInProgress],
    );
    return reply.send(envelope('heartbeat_ack', { agent_id: agent.id }));
  });

  app.post('/osnp/v1/task/pick', async (req, reply) => {
    const agent = await authenticateAgent(req);
    const body = req.body as { task_types?: string[] } | undefined;
    const taskTypes = body?.task_types ?? [];
    const task = await taskManager.pickAndReserve(agent.id, taskTypes, config.taskLeaseSeconds);
    if (!task) return reply.code(204).send();
    return reply.send(envelope('task_offer', {
      agent_id: agent.id,
      task_id: task.id,
      attempt: task.attempts,
      payload: {
        type: task.type,
        priority: task.priority,
        data: task.payload,
        lease_seconds: config.taskLeaseSeconds,
      },
    }));
  });

  app.post('/osnp/v1/task/:id/accept', async (req, reply) => {
    const agent = await authenticateAgent(req);
    await taskManager.markRunning(req.params.id, agent.id);
    return reply.send(envelope('task_accept_ack', { task_id: req.params.id }));
  });

  app.post('/osnp/v1/task/:id/result', async (req, reply) => {
    const agent = await authenticateAgent(req);
    const result = validateMessage(req.body);
    if (!result.ok) return reply.code(400).send({ error: 'invalid message', details: result.errors });
    const m = result.value;
    if (!m.task_id || !m.attempt) return reply.code(400).send({ error: 'missing task_id/attempt' });
    if (m.task_id !== req.params.id) return reply.code(400).send({ error: 'task_id mismatch' });
    const p = m.payload as { status: 'success' | 'partial' | 'failure'; data: Record<string, unknown>; metrics?: Record<string, unknown> };
    await taskManager.completeTask(m.task_id, agent.id, m.attempt, p.status, p.data, p.metrics);
    return reply.send(envelope('task_result_ack', { task_id: m.task_id }));
  });

  app.post('/osnp/v1/task/:id/error', async (req, reply) => {
    const agent = await authenticateAgent(req);
    const result = validateMessage(req.body);
    if (!result.ok) return reply.code(400).send({ error: 'invalid message', details: result.errors });
    const m = result.value;
    if (!m.task_id || !m.attempt) return reply.code(400).send({ error: 'missing task_id/attempt' });
    if (m.task_id !== req.params.id) return reply.code(400).send({ error: 'task_id mismatch' });
    const p = m.payload as { code: string; retryable: boolean; detail?: string };
    await taskManager.failTask(m.task_id, agent.id, m.attempt, p.code, p.retryable, p.detail);
    return reply.send(envelope('task_error_ack', { task_id: m.task_id }));
  });
}