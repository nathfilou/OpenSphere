import { runDiscoveryCycle } from './consumer.js';
import { config } from '../config.js';
import { logger } from '../logger.js';

export function startDiscoveryRunner(): NodeJS.Timeout | null {
  if (!config.discovery.enabled) {
    logger.info('discovery runner disabled by config');
    return null;
  }
  let busy = false;

  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await runDiscoveryCycle();
    } catch (e) {
      logger.error({ err: e }, 'discovery cycle threw');
    } finally {
      busy = false;
    }
  };

  const t = setInterval(tick, config.discovery.intervalMs);
  t.unref();
  logger.info(
    { intervalMs: config.discovery.intervalMs, batch: config.discovery.batchSize },
    'discovery runner started',
  );
  return t;
}