import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './db.js';
import { logger } from './logger.js';

async function main() {
  const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    logger.info({ file }, 'applying migration');
    await pool.query(readFileSync(join(dir, file), 'utf8'));
  }
  await pool.end();
  logger.info('migrations complete');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});