import { randomUUID } from 'node:crypto';
import os from 'node:os';

const CENTRAL = process.env.CENTRAL_URL ?? 'http://localhost:8080';
const BOOTSTRAP = process.env.BOOTSTRAP_SECRET ?? 'change-me-in-production';
const AGENT_TASK_TYPES = ['fetch_url', 'discovery_domain'];
const LEASE_SECONDS = 120;

type Envelope = {
  osnp_version: string;
  message_id: string;
  type: string;
  agent_id?: string;
  task_id?: string;
  attempt?: number;
  timestamp: string;
  payload?: Record<string, unknown>;
};

function envelope(type: string, extra: Partial<Envelope> = {}): Envelope {
  return {
    osnp_version: '1.0',
    message_id: randomUUID(),
    type,
    timestamp: new Date().toISOString(),
    ...extra,
  };
}

let token = '';
let agentId = '';

async function register() {
  const body = envelope('register', {
    payload: {
      agent_type: 'node',
      agent_version: '0.1.0',
      osnp_version: '1.0',
      capabilities: {
        cpu_count: os.cpus().length,
        ram_mb: Math.round(os.totalmem() / 1024 / 1024),
        disk_mb: 10_000,
        concurrency_max: CONCURRENCY,
        task_types: AGENT_TASK_TYPES,
        os: process.platform,
      },
    },
  });
  const res = await fetch(`${CENTRAL}/osnp/v1/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-bootstrap-token': BOOTSTRAP },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`register failed: ${res.status} ${await res.text()}`);
  const json = (await res.json()) as Envelope & { payload: { token: string } };
  token = json.payload.token;
  agentId = json.agent_id!;
  console.log('registered as', agentId);
}

async function heartbeat() {
  const body = envelope('heartbeat', {
    agent_id: agentId,
    payload: { tasks_in_progress: 0, load: { cpu: os.loadavg()[0] } },
  });
  const res = await fetch(`${CENTRAL}/osnp/v1/heartbeat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) console.warn('heartbeat failed', res.status);
}

function sanitizeText(s: string): string {
  // Strip null bytes et C0 controls (sauf tab, LF, CR) : Postgres jsonb les rejette.
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

async function executeFetch(task: Envelope) {
  const taskId = task.task_id!;
  const attempt = task.attempt!;
  await acceptTask(taskId);
  const url = (task.payload as { data: { url: string } }).data.url;
  const MAX_BYTES = 1_500_000;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': 'OpenSphereBot/0.1 (+https://opensphere.example/bot)' },
    });
    clearTimeout(timeout);
    let html = await res.text();
    if (html.length > MAX_BYTES) html = html.slice(0, MAX_BYTES);
    html = sanitizeText(html);
    await submitResult(taskId, attempt, 'success', {
      url,
      http_status: res.status,
      content_type: res.headers.get('content-type'),
      html,
      bytes: html.length,
      content_hash: await hash(html),
    });
  } catch (e: any) {
    const code = e?.name === 'AbortError' ? 'FETCH_TIMEOUT' : 'FETCH_ERROR';
    await submitError(taskId, attempt, code, true);
  }
}

async function pickTask(): Promise<Envelope | null> {
  const res = await fetch(`${CENTRAL}/osnp/v1/task/pick`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ task_types: AGENT_TASK_TYPES }),
  });
  if (res.status === 204) return null;
  if (!res.ok) {
    console.warn('pick failed', res.status);
    return null;
  }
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
      agent_id: agentId,
      task_id: taskId,
      attempt,
      payload: { status, data },
    })),
  });
  if (!res.ok) console.warn('result failed', res.status, await res.text());
}

async function submitError(taskId: string, attempt: number, code: string, retryable: boolean) {
  const res = await fetch(`${CENTRAL}/osnp/v1/task/${taskId}/error`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(envelope('task_error', {
      agent_id: agentId,
      task_id: taskId,
      attempt,
      payload: { code, retryable },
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
    const timeout = setTimeout(() => controller.abort(), 20_000);
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': 'OpenSphereBot/0.1 (+https://opensphere.example/bot)' },
    });
    clearTimeout(timeout);
    let html = await res.text();
    let truncated = false;
    if (html.length > MAX_BYTES) {
      html = html.slice(0, MAX_BYTES);
      truncated = true;
    }
    await submitResult(taskId, attempt, 'success', {
      url,
      http_status: res.status,
      content_type: res.headers.get('content-type'),
      html,
      truncated,
      bytes: html.length,
      content_hash: await hash(html),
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
    domain,
    checked_at: new Date().toISOString(),
    dns: {},
    http: {},
  };

  // DNS — IPv4 + IPv6 en parallèle
  const dns = await import('node:dns/promises');
  const [v4, v6] = await Promise.allSettled([dns.resolve4(domain), dns.resolve6(domain)]);
  if (v4.status === 'fulfilled') result.dns.ipv4 = v4.value;
  if (v6.status === 'fulfilled') result.dns.ipv6 = v6.value;

  if (!result.dns.ipv4 && !result.dns.ipv6) {
    await submitResult(taskId, attempt, 'success', { ...result, state: 'unreachable', reason: 'no_dns' });
    return;
  }

  // HTTP/HTTPS — HTTPS d'abord, puis HTTP si échec
  let state = 'unreachable';
  for (const scheme of ['https', 'http'] as const) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      const res = await fetch(`${scheme}://${domain}/`, {
        signal: controller.signal,
        redirect: 'follow',
        headers: { 'user-agent': 'OpenSphereBot/0.1 (+https://opensphere.example/bot)' },
      });
      clearTimeout(timeout);
      result.http = {
        scheme,
        status: res.status,
        content_type: res.headers.get('content-type'),
        final_url: res.url,
      };
      if (res.status >= 200 && res.status < 400) {
        state = 'live';
        break;
      }
    } catch {
      /* on tente le scheme suivant */
    }
  }

  await submitResult(taskId, attempt, 'success', { ...result, state });
}

async function hash(input: string): Promise<string> {
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(input).digest('hex');
}

const CONCURRENCY = Number(process.env.AGENT_CONCURRENCY ?? 2);

async function worker(id: number) {
  while (true) {
    try {
      const task = await pickTask();
      if (!task) {
        await new Promise((r) => setTimeout(r, 1_000));
        continue;
      }
      const type = (task.payload as { type: string }).type;
      if (type === 'fetch_url') await executeFetch(task);
      else if (type === 'discovery_domain') await executeDiscoveryDomain(task);
      else await submitError(task.task_id!, task.attempt!, 'INVALID_TASK', false);
    } catch (e) {
      console.error(`[worker ${id}] loop error`, e);
      await new Promise((r) => setTimeout(r, 2_000));
    }
  }
}

async function main() {
  await register();
  setInterval(() => heartbeat().catch(console.warn), 30_000);
  console.log(`starting ${CONCURRENCY} workers`);
  await Promise.all(Array.from({ length: CONCURRENCY }, (_, i) => worker(i)));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});