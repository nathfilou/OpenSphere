import Fastify from 'fastify';
import { config } from './config.js';
import { logger } from './logger.js';
import { registerOsnpRoutes } from './osnp/routes.js';
import { registerAdminRoutes } from './admin/routes.js';
import { startDiscoveryRunner } from './discovery/runner.js';
import { TaskManager } from './tasks/manager.js';
import { pool } from './db.js';

const app = Fastify({
  logger,
  bodyLimit: 6 * 1024 * 1024,
  trustProxy: true,
});

app.get('/health', async () => ({ status: 'ok', version: '0.1.0' }));

app.get('/osnp/v1/version', async () => ({
  min: config.osnpMinVersion,
  max: config.osnpMaxVersion,
}));

// Pas de `await` : Fastify queue les plugins et les traite tous au `listen()`.
app.register(registerOsnpRoutes);

if (config.admin.enabled) {
  app.register(registerAdminRoutes);
  logger.info({ logsDir: config.admin.logsDir }, 'admin dashboard enabled');
}

const taskManager = new TaskManager();
const discoveryInterval = startDiscoveryRunner();

setInterval(async () => {
  try {
    const r = await pool.query(
      `UPDATE agents SET status = 'offline'
       WHERE status = 'online'
         AND last_heartbeat_at < now() - ($1 || ' seconds')::interval`,
      [config.heartbeatTimeoutSeconds],
    );
    if ((r.rowCount ?? 0) > 0) logger.info({ offline: r.rowCount }, 'agents swept to offline');
  } catch (e) {
    logger.error({ err: e }, 'agent sweep failed');
  }
}, 30_000).unref();

process.on('SIGTERM', async () => {
  if (discoveryInterval) clearInterval(discoveryInterval);
  await app.close();
  await pool.end();
  process.exit(0);
});

await app.listen({ port: config.port, host: '0.0.0.0' });
logger.info({ port: config.port }, 'central listening');