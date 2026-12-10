import { drawSpark, getHistory } from '../charts.js';

const $ = (id) => document.getElementById(id);

function fmtBytes(n) {
  if (n == null) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return n.toFixed(n >= 100 || i === 0 ? 0 : 1) + ' ' + u[i];
}

function fmtDuration(s) {
  if (s == null) return '—';
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return d + 'j ' + h + 'h';
  if (h) return h + 'h ' + m + 'm';
  return m + 'm';
}

function setBar(id, pct, warn = 70, err = 90) {
  const el = $(id);
  if (!el) return;
  el.firstElementChild.style.width = Math.min(100, pct) + '%';
  el.className = 'bar' + (pct >= err ? ' err' : pct >= warn ? ' warn' : '');
}

export function renderSystem(s) {
  if (!$('view-overview').querySelector('.panel')) {
    $('view-overview').innerHTML = `
      <section class="panel">
        <div class="panel-head"><h2>Système</h2></div>
        <div class="row"><span class="k">CPU</span><span class="v" id="sys-cpu">—</span></div>
        <div class="bar" id="sys-cpu-bar"><i></i></div>
        <div class="row"><span class="k">RAM</span><span class="v" id="sys-mem">—</span></div>
        <div class="bar" id="sys-mem-bar"><i></i></div>
        <div class="row"><span class="k">Disque</span><span class="v" id="sys-disk">—</span></div>
        <div class="bar" id="sys-disk-bar"><i></i></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px 16px;margin-top:10px">
          <div class="row"><span class="k">cœurs</span><span class="v" id="sys-cores">—</span></div>
          <div class="row"><span class="k">load 1m</span><span class="v" id="sys-load">—</span></div>
          <div class="row"><span class="k">uptime</span><span class="v" id="sys-uptime">—</span></div>
          <div class="row"><span class="k">node rss</span><span class="v" id="sys-rss">—</span></div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>Débit (2 min)</h2></div>
        <canvas class="spark" id="spark-tasks"></canvas>
        <canvas class="spark" id="spark-disc"></canvas>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:8px">
          <div class="stat info"><div class="n" id="rate-tasks">—</div><div class="l">tâches/s</div></div>
          <div class="stat info"><div class="n" id="rate-disc">—</div><div class="l">découvertes/s</div></div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>Ressources (2 min)</h2></div>
        <canvas class="spark" id="spark-cpu"></canvas>
        <canvas class="spark" id="spark-mem"></canvas>
      </section>
    `;
  }

  $('sys-cpu').textContent = s.cpu.pct.toFixed(1) + ' %';
  $('sys-cpu').className = 'v' + (s.cpu.pct > 90 ? ' err' : s.cpu.pct > 70 ? ' warn' : '');
  setBar('sys-cpu-bar', s.cpu.pct);

  $('sys-mem').textContent = s.mem.pct.toFixed(1) + ' % (' + fmtBytes(s.mem.used) + ' / ' + fmtBytes(s.mem.total) + ')';
  $('sys-mem').className = 'v' + (s.mem.pct > 90 ? ' err' : s.mem.pct > 75 ? ' warn' : '');
  setBar('sys-mem-bar', s.mem.pct);

  if (s.disk) {
    const dp = 100 * s.disk.used / s.disk.total;
    $('sys-disk').textContent = dp.toFixed(1) + ' % (' + fmtBytes(s.disk.used) + ' / ' + fmtBytes(s.disk.total) + ')';
    setBar('sys-disk-bar', dp);
  } else {
    $('sys-disk').textContent = 'n/a';
  }

  $('sys-cores').textContent = s.cpu.cores;
  $('sys-load').textContent = s.cpu.load1.toFixed(2);
  $('sys-load').className = 'v' + (s.cpu.load1 > s.cpu.cores ? ' warn' : '');
  $('sys-uptime').textContent = fmtDuration(s.uptime);
  $('sys-rss').textContent = fmtBytes(s.proc.rss);
}

export function updateCharts(prevDone, prevDisc, stats) {
  const now = Date.now();
  const cpuHist = getHistory('cpu');
  const memHist = getHistory('mem');
  const taskHist = getHistory('tasks');
  const discHist = getHistory('disc');

  drawSpark($('spark-cpu'), cpuHist, '#4f9dff');
  drawSpark($('spark-mem'), memHist, '#3fb950');
  drawSpark($('spark-tasks'), taskHist, '#d29922');
  drawSpark($('spark-disc'), discHist, '#a371f7');

  const lastTasks = taskHist[taskHist.length - 1] ?? 0;
  const lastDisc = discHist[discHist.length - 1] ?? 0;
  const tEl = $('rate-tasks');
  const dEl = $('rate-disc');
  if (tEl) tEl.textContent = lastTasks.toFixed(1);
  if (dEl) dEl.textContent = lastDisc.toFixed(1);

  const qTasks = document.getElementById('q-tasks');
  const qDisc = document.getElementById('q-disc');
  if (qTasks) qTasks.textContent = lastTasks.toFixed(1);
  if (qDisc) qDisc.textContent = lastDisc.toFixed(1);
}