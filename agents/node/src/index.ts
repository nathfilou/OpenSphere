import { existsSync } from 'node:fs';
if (existsSync('.env')) process.loadEnvFile('.env');

import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { getHardwareProfile } from './benchmark.js';

const CENTRAL = process.env.CENTRAL_URL ?? 'http://localhost:8080';
const BOOTSTRAP = process.env.BOOTSTRAP_SECRET ?? 'change-me-in-production';
const CONCURRENCY = Number(process.env.AGENT_CONCURRENCY ?? 8);
const TASK_TYPES = ['fetch_url', 'discovery_domain'];   // l'agent accepte tout ; le central filtre

type Envelope = {
  osnp_version: string; message_id: string; type: string;
  agent_id?: string; task_id?: string; attempt?: number;
  timestamp: string; payload?: Record<string, unknown>;
};

function envelope(type: string, extra: Partial<Envelope> = {}): Envelope {
  return {
    osnp_version: '1.0', message_id: randomUUID(), type,
    timestamp: new Date().toISOString(), ...extra,
  };
}

function sanitizeText(s: string): string {
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

async function sha(input: string): Promise<string> {
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(input).digest('hex');
}

let token = '';
let agentId = '';
let inProgress = 0;
let effectiveConcurrency = CONCURRENCY;
let effectiveTaskTypes = TASK_TYPES;

async function register() {
  const hostname = os.hostname();
  const username = process.env.USER ?? process.env.USERNAME ?? 'unknown';
  const label = `${username}@${hostname}`;
  const hw = await getHardwareProfile();

  const body = envelope('register', {
    payload: {
      agent_type: 'node',
      agent_version: '0.2.0',
      osnp_version: '1.0',
      label,
      hostname,
      username,
      capabilities: {
        cpu_count: os.cpus().length,
        ram_mb: Math.round(os.totalmem() / 1024 / 1024),
        disk_mb: 10_000,
        concurrency_max: CONCURRENCY,
        task_types: TASK_TYPES,
        os: process.platform,
        network_mbps: hw.network_mbps,
        cpu_score: hw.cpu_score,
      },
    },
  });

  const res = await fetch(`${CENTRAL}/osnp/v1/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-bootstrap-token': BOOTSTRAP },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`register failed: ${res.status} ${await res.text()}`);
  const json = (await res.json()) as Envelope & {
    payload: { token: string; concurrency?: number; task_types?: string[] };
  };
  token = json.payload.token;
  agentId = json.agent_id!;
  effectiveConcurrency = json.payload.concurrency ?? CONCURRENCY;
  effectiveTaskTypes = json.payload.task_types ?? TASK_TYPES;
  console.log(`registered as ${label} (${agentId.slice(0, 8)}) cpu=${hw.cpu_score} net=${hw.network_mbps}Mbps conc=${effectiveConcurrency}`);
}

async function heartbeat() {
  const body = envelope('heartbeat', {
    agent_id: agentId,
    payload: { tasks_in_progress: inProgress, load: { cpu: os.loadavg()[0] } },
  });
  const res = await fetch(`${CENTRAL}/osnp/v1/heartbeat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) console.warn('heartbeat failed', res.status);
}

async function pickTask(): Promise<Envelope | null> {
  const res = await fetch(`${CENTRAL}/osnp/v1/task/pick`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ task_types: effectiveTaskTypes }),
  });
  if (res.status === 204) return null;
  if (!res.ok) { console.warn('pick failed', res.status); return null; }
  return (await res.json()) as Envelope;
}

async function acceptTask(taskId: string) {
  await fetch(`${CENTRAL}/osnp/v1/task/${taskId}/accept`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(envelope('task_accept', { agent_id: agentId, task_id: taskId })),
  });
}

async function submitResult(taskId: string, attempt: number, status: 'success' | 'failure', data: Record<string, unknown>) {
  const res = await fetch(`${CENTRAL}/osnp/v1/task/${taskId}/result`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(envelope('task_result', {
      agent_id: agentId, task_id: taskId, attempt, payload: { status, data },
    })),
  });
  if (!res.ok) console.warn('result failed', res.status, await res.text());
}

async function submitError(taskId: string, attempt: number, code: string, retryable: boolean) {
  const res = await fetch(`${CENTRAL}/osnp/v1/task/${taskId}/error`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(envelope('task_error', {
      agent_id: agentId, task_id: taskId, attempt, payload: { code, retryable },
    })),
  });
  if (!res.ok) console.warn('error report failed', res.status);
}

async function executeFetch(task: Envelope) {
  const taskId = task.task_id!;
  const attempt = task.attempt!;
  await acceptTask(taskId);
  const url = (task.payload as { data: { url: string } }).data.url;
  const MAX_BYTES = 1_500_000;
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 20_000);
    const res = await fetch(url, {
      signal: controller.signal, redirect: 'follow',
      headers: { 'user-agent': 'OpenSphereBot/0.2 (+https://opensphere.cc.cd/bot)' },
    });
    clearTimeout(t);
    let html = await res.text();
    if (html.length > MAX_BYTES) html = html.slice(0, MAX_BYTES);
    html = sanitizeText(html);
    await submitResult(taskId, attempt, 'success', {
      url, http_status: res.status, content_type: res.headers.get('content-type'),
      html, bytes: html.length, content_hash: await sha(html),
    });
  } catch (e: any) {
    const code = e?.name === 'AbortError' ? 'FETCH_TIMEOUT' : 'FETCH_ERROR';
    await submitError(taskId, attempt, code, true);
  }
}

async function executeDiscoveryDomain(task: Envelope) {
  const taskId = task.task_id!;
  const attempt = task.attempt!;
  await acceptTask(taskId);
  const domain = (task.payload as { data: { domain: string } }).data.domain;
  const result: Record<string, any> = {
    domain, checked_at: new Date().toISOString(), dns: {}, http: {},
  };

  const dns = await import('node:dns/promises');
  const [v4, v6] = await Promise.allSettled([dns.resolve4(domain), dns.resolve6(domain)]);
  if (v4.status === 'fulfilled') result.dns.ipv4 = v4.value;
  if (v6.status === 'fulfilled') result.dns.ipv6 = v6.value;

  if (!result.dns.ipv4 && !result.dns.ipv6) {
    await submitResult(taskId, attempt, 'success', { ...result, state: 'unreachable', reason: 'no_dns' });
    return;
  }

  let state = 'unreachable';
  for (const scheme of ['https', 'http'] as const) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 5_000);
      const res = await fetch(`${scheme}://${domain}/`, {
        signal: controller.signal, redirect: 'follow',
        headers: { 'user-agent': 'OpenSphereBot/0.2 (+https://opensphere.cc.cd/bot)' },
      });
      clearTimeout(t);
      result.http = {
        scheme, status: res.status,
        content_type: res.headers.get('content-type'), final_url: res.url,
      };
      if (res.status >= 200 && res.status < 400) { state = 'live'; break; }
    } catch { /* next scheme */ }
  }
  await submitResult(taskId, attempt, 'success', { ...result, state });
}

async function worker(id: number) {
  let emptyRounds = 0;
  while (true) {
    try {
      if (inProgress >= effectiveConcurrency) {
        await new Promise((r) => setTimeout(r, 50));
        continue;
      }
      const task = await pickTask();
      if (!task) {
        emptyRounds++;
        // Backoff adaptatif : 100ms → 200ms → 500ms → 1s (max), reset au premier succès
        const delay = emptyRounds < 3 ? 100 * emptyRounds : Math.min(1000, 200 * emptyRounds);
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      emptyRounds = 0;
      inProgress++;
      try {
        const type = (task.payload as { type: string }).type;
        if (type === 'fetch_url') await executeFetch(task);
        else if (type === 'discovery_domain') await executeDiscoveryDomain(task);
        else await submitError(task.task_id!, task.attempt!, 'INVALID_TASK', false);
      } finally {
        inProgress--;
      }
    } catch (e) {
      console.error(`[worker ${id}] loop error`, e);
      await new Promise((r) => setTimeout(r, 2_000));
    }
  }
}

async function main() {
  await register();
  setInterval(() => heartbeat().catch(console.warn), 15_000);
  console.log(`starting ${effectiveConcurrency} workers`);
  await Promise.all(Array.from({ length: effectiveConcurrency }, (_, i) => worker(i)));
}

main().catch((e) => { console.error(e); process.exit(1); });