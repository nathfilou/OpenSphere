import { readFile, readdir, stat } from 'node:fs/promises';
import { join, resolve, basename } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { readSystem } from './system.js';
import { readStats } from './stats.js';
import { logger } from '../logger.js';
import { config } from '../config.js';

const LOG_NAME_RE = /^[a-z0-9_-]+$/i;
const MAX_LOG_BYTES = 512 * 1024;

async function safeLogPath(name: string): Promise<string | null> {
  if (!LOG_NAME_RE.test(name)) return null;
  const dir = resolve(config.admin.logsDir);
  const path = join(dir, name + '.log');
  if (!path.startsWith(dir + '/')) return null;
  try {
    await stat(path);
    return path;
  } catch {
    return null;
  }
}

async function tailFile(path: string, maxBytes = MAX_LOG_BYTES): Promise<string> {
  const buf = await readFile(path);
  return buf.slice(Math.max(0, buf.length - maxBytes)).toString('utf8');
}

export async function registerAdminRoutes(app: FastifyInstance) {
  app.get('/admin', async (_req, reply) => {
    const html = await readFile(new URL('./dashboard.html', import.meta.url), 'utf8');
    reply.header('content-type', 'text/html; charset=utf-8');
    return html;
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
      logger.warn({ err: e, name }, 'read log failed');
      return reply.code(500).send({ error: 'read failed' });
    }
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