import { existsSync } from 'node:fs';
import { join } from 'node:path';

if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env: ${name}`);
  return v;
}

export const config = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 8080),
  logLevel: process.env.LOG_LEVEL ?? 'info',
  databaseUrl: required('DATABASE_URL'),
  osnpMinVersion: process.env.OSNP_MIN_VERSION ?? '1.0',
  osnpMaxVersion: process.env.OSNP_MAX_VERSION ?? '1.0',
  taskLeaseSeconds: Number(process.env.TASK_LEASE_SECONDS ?? 120),
  heartbeatTimeoutSeconds: Number(process.env.HEARTBEAT_TIMEOUT_SECONDS ?? 90),
  bootstrapSecret: required('BOOTSTRAP_SECRET'),

  discovery: {
    enabled: process.env.DISCOVERY_ENABLED !== 'false',
    batchSize: Number(process.env.DISCOVERY_BATCH_SIZE ?? 500),
    intervalMs: Number(process.env.DISCOVERY_INTERVAL_MS ?? 1000),
    taskPriority: Number(process.env.DISCOVERY_TASK_PRIORITY ?? 3),
    sources: (process.env.DISCOVERY_SOURCES ?? 'certpatrol,crtsh,seed')
      .split(',').map((s) => s.trim()).filter(Boolean),
  },

  admin: {
    enabled: process.env.ADMIN_ENABLED !== 'false',
    logsDir: process.env.LOGS_DIR ?? join(process.cwd(), '..', 'logs'),
  },
};