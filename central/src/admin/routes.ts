import { readFile, readdir, stat } from 'node:fs/promises';
import { join, resolve, basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { readSystem } from './system.js';
import { readStats } from './stats.js';
import { logger } from '../logger.js';
import { config } from '../config.js';
import { pool } from '../db.js';

const LOG_NAME_RE = /^[a-z0-9_-]+$/i;
const MAX_LOG_BYTES = 512 * 1024;
const PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url));

const STATIC_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
};

async function safeLogPath(name: string): Promise<string | null> {
  if (!LOG_NAME_RE.test(name)) return null;
  const dir = resolve(config.admin.logsDir);
  const path = join(dir, name + '.log');
  if (!path.startsWith(dir + '/')) return null;
  try { await stat(path); return path; } catch { return null; }
}

async function tailFile(path: string, maxBytes = MAX_LOG_BYTES): Promise<string> {
  const buf = await readFile(path);
  return buf.slice(Math.max(0, buf.length - maxBytes)).toString('utf8');
}

export async function registerAdminRoutes(app: FastifyInstance) {
  // Page principale : sert index.html depuis public/
  app.get('/admin', async (_req, reply) => {
    const html = await readFile(join(PUBLIC_DIR, 'index.html'), 'utf8');
    reply.header('content-type', 'text/html; charset=utf-8');
    return html;
  });

  // Assets statiques sous public/
  app.get('/admin/static/*', async (req, reply) => {
    const raw = (req.params as { '*': string })['*'];
    if (!raw || raw.includes('..') || raw.startsWith('/')) {
      return reply.code(400).send({ error: 'bad path' });
    }
    const ext = extname(raw).toLowerCase();
    if (!(ext in STATIC_EXT)) return reply.code(404).send({ error: 'not found' });

    const full = resolve(PUBLIC_DIR, raw);
    if (!full.startsWith(PUBLIC_DIR)) return reply.code(400).send({ error: 'bad path' });

    try {
      const data = await readFile(full);
      reply.header('content-type', STATIC_EXT[ext]);
      reply.header('cache-control', 'no-cache');
      return data;
    } catch {
      return reply.code(404).send({ error: 'not found' });
    }
  });

  app.get('/admin/api/system', async () => readSystem());
  app.get('/admin/api/stats', async () => readStats());

  app.get('/admin/api/logs', async () => {
    try {
      const files = await readdir(config.admin.logsDir);
      return files
        .filter((f) => f.endsWith('.log'))
        .map((f) => basename(f, '.log'))
        .sort();
    } catch (e) {
      logger.warn({ err: e }, 'readdir logs failed');
      return [];
    }
  });

  app.get('/admin/api/logs/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    const path = await safeLogPath(name);
    if (!path) return reply.code(404).send({ error: 'log not found' });
    try {
      const content = await tailFile(path);
      reply.header('content-type', 'text/plain; charset=utf-8');
      return content;
    } catch (e) {
      return reply.code(500).send({ error: 'read failed' });
    }
  });

  app.patch('/admin/api/agents/:id/settings', async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as {
      force_task_types?: string[] | null;
      concurrency_override?: number | null;
      network_override_mbps?: number | null;
      cpu_score_override?: number | null;
      disabled?: boolean;
      note?: string | null;
    };
    await pool.query(
      `INSERT INTO agent_settings
       (agent_id, force_task_types, concurrency_override, network_override_mbps,
        cpu_score_override, disabled, note, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7, now())
       ON CONFLICT (agent_id) DO UPDATE SET
         force_task_types = EXCLUDED.force_task_types,
         concurrency_override = EXCLUDED.concurrency_override,
         network_override_mbps = EXCLUDED.network_override_mbps,
         cpu_score_override = EXCLUDED.cpu_score_override,
         disabled = EXCLUDED.disabled,
         note = EXCLUDED.note,
         updated_at = now()`,
      [
        id, b.force_task_types ?? null, b.concurrency_override ?? null,
        b.network_override_mbps ?? null, b.cpu_score_override ?? null,
        b.disabled ?? false, b.note ?? null,
      ],
    );
    return { ok: true };
  });

  app.get('/admin/api/task-profiles', async () => {
    const { rows } = await pool.query(
      `SELECT task_type, label FROM task_profiles WHERE enabled = true ORDER BY task_type`,
    );
    return rows;
  });

  app.get('/admin/api/stream', async (req, reply) => {
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      'connection': 'keep-alive',
      'x-accel-buffering': 'no',
    });

    let closed = false;
    req.raw.on('close', () => { closed = true; });

    const send = async () => {
      if (closed) return;
      try {
        const [system, stats] = await Promise.all([readSystem(), readStats()]);
        raw.write(`data: ${JSON.stringify({ system, stats })}\n\n`);
      } catch (e) {
        raw.write(`event: error\ndata: ${JSON.stringify({ message: String(e) })}\n\n`);
      }
    };

    await send();
    const interval = setInterval(send, 2000);
    req.raw.on('close', () => {
      clearInterval(interval);
      try { raw.end(); } catch { /* ignore */ }
    });
  });
}