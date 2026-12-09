import os from 'node:os';
import { statfs } from 'node:fs/promises';

let prevCpu = os.cpus().map((c) => ({ ...c.times }));

export type SystemSnapshot = {
  ts: number;
  cpu: {
    pct: number;
    cores: number;
    model: string;
    load1: number;
    load5: number;
    load15: number;
  };
  mem: { total: number; used: number; free: number; pct: number };
  disk: { total: number; used: number; free: number } | null;
  uptime: number;
  proc: { nodeVersion: string; pid: number; rss: number; heapUsed: number };
};

export async function readSystem(): Promise<SystemSnapshot> {
  const now = Date.now();
  const cpus = os.cpus();

  let totalIdle = 0;
  let totalTick = 0;
  cpus.forEach((c, i) => {
    const p = prevCpu[i] ?? c.times;
    totalIdle += c.times.idle - p.idle;
    totalTick +=
      c.times.user + c.times.nice + c.times.sys + c.times.irq + c.times.idle -
      (p.user + p.nice + p.sys + p.irq + p.idle);
  });
  prevCpu = cpus.map((c) => ({ ...c.times }));
  const cpuPct = totalTick > 0 ? 100 * (1 - totalIdle / totalTick) : 0;

  const memTotal = os.totalmem();
  const memFree = os.freemem();

  let disk: SystemSnapshot['disk'] = null;
  try {
    const st = await statfs('/');
    const total = st.bsize * st.blocks;
    const free = st.bsize * st.bfree;
    disk = { total, used: total - free, free };
  } catch {
    disk = null;
  }

  const load = os.loadavg();
  const mem = process.memoryUsage();

  return {
    ts: now,
    cpu: {
      pct: Math.round(cpuPct * 10) / 10,
      cores: cpus.length,
      model: cpus[0]?.model ?? '',
      load1: load[0],
      load5: load[1],
      load15: load[2],
    },
    mem: {
      total: memTotal,
      used: memTotal - memFree,
      free: memFree,
      pct: Math.round((1 - memFree / memTotal) * 1000) / 10,
    },
    disk,
    uptime: os.uptime(),
    proc: {
      nodeVersion: process.version,
      pid: process.pid,
      rss: mem.rss,
      heapUsed: mem.heapUsed,
    },
  };
}