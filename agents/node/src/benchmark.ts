import os from 'node:os';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const CACHE_PATH = join(homedir(), '.opensphere-agent.json');
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

type Cache = { network_mbps: number; cpu_score: number; at: number };

function readCache(): Cache | null {
  try {
    if (!existsSync(CACHE_PATH)) return null;
    const raw = JSON.parse(readFileSync(CACHE_PATH, 'utf8')) as Cache;
    if (Date.now() - raw.at > CACHE_TTL_MS) return null;
    return raw;
  } catch {
    return null;
  }
}

function writeCache(c: Cache) {
  try { writeFileSync(CACHE_PATH, JSON.stringify(c)); } catch { /* ignore */ }
}

export function benchmarkCpu(): number {
  // 3 passes, on prend la médiane pour stabiliser
  const scores: number[] = [];
  for (let pass = 0; pass < 3; pass++) {
    const t0 = performance.now();
    let x = 0.0;
    for (let i = 0; i < 3_000_000; i++) x += Math.sin(x) * Math.cos(i) + Math.sqrt(i);
    const ms = performance.now() - t0;
    // Baseline ~800 ms sur Codespace 2c = score 100
    scores.push((800 / ms) * 100);
  }
  scores.sort((a, b) => a - b);
  return Math.max(10, Math.min(1000, Math.round(scores[1])));
}

export async function measureNetwork(): Promise<number> {
  // Télécharge 2 MB depuis un CDN public, mesure le débit
  const url = 'https://speed.cloudflare.com/__down?bytes=2000000';
  const timeout = 15_000;
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), timeout);
    const t0 = performance.now();
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return 100;
    const buf = await res.arrayBuffer();
    clearTimeout(t);
    const seconds = (performance.now() - t0) / 1000;
    if (seconds <= 0 || buf.byteLength === 0) return 100;
    const mbps = (buf.byteLength * 8) / (seconds * 1_000_000);
    return Math.max(1, Math.min(10_000, Math.round(mbps)));
  } catch {
    return 100;
  }
}

export async function getHardwareProfile(): Promise<{ cpu_score: number; network_mbps: number }> {
  const cached = readCache();
  if (cached) return { cpu_score: cached.cpu_score, network_mbps: cached.network_mbps };

  console.log('[bench] measuring CPU...');
  const cpu_score = benchmarkCpu();
  console.log(`[bench] cpu_score = ${cpu_score}`);

  console.log('[bench] measuring network (~2 MB)...');
  const network_mbps = await measureNetwork();
  console.log(`[bench] network = ${network_mbps} Mbps`);

  writeCache({ cpu_score, network_mbps, at: Date.now() });
  return { cpu_score, network_mbps };
}