import { renderSystem, updateCharts } from './views/system.js';
import { renderMachines } from './views/machines.js';
import { renderTasks } from './views/tasks.js';
import { renderPipeline } from './views/pipeline.js';
import { renderDiscovery } from './views/discovery.js';
import { renderQuality } from './views/quality.js';
import { initLogs } from './views/logs.js';
import { pushPoint } from './charts.js';

const $ = (id) => document.getElementById(id);

const state = {
  view: 'overview',
  system: null,
  stats: null,
  lastStatsSnapshot: null,
  lastTs: 0,
  es: null,
};

const TITLES = {
  overview: "Vue d'ensemble",
  machines: 'Machines',
  tasks: 'Tâches',
  pipeline: 'Pipeline',
  discovery: 'Découverte',
  quality: 'Qualité',
  logs: 'Logs',
};

function setView(name) {
  state.view = name;
  document.querySelectorAll('.view').forEach((v) => {
    v.hidden = v.id !== 'view-' + name;
  });
  document.querySelectorAll('.nav-item').forEach((a) => {
    a.classList.toggle('active', a.dataset.view === name);
  });
  const t = $('view-title');
  if (t) t.textContent = TITLES[name] || name;
  if (name === 'logs') initLogs();
  renderAll();
}

function renderAll() {
  if (!state.stats) return;
  const { stats } = state;

  if (state.view === 'overview') {
    if (state.system) renderSystem(state.system);
    const byState = {};
    stats.tasks.forEach((r) => { byState[r.state] = r.n; });
    if (state.lastStatsSnapshot && state.lastTs) {
      const now = Date.now();
      const dt = (now - state.lastTs) / 1000;
      if (dt > 0) {
        const done = (byState.DONE || 0) - (state.lastStatsSnapshot.DONE || 0);
        const disc = stats.discovery.consumed - state.lastStatsSnapshot.consumed;
        pushPoint('tasks', Math.max(0, done / dt));
        pushPoint('disc', Math.max(0, disc / dt));
      }
    }
    state.lastTs = Date.now();
    state.lastStatsSnapshot = { DONE: byState.DONE || 0, consumed: stats.discovery.consumed };
    updateCharts();
  } else if (state.view === 'machines') {
    renderMachines(stats);
  } else if (state.view === 'tasks') {
    renderTasks(stats);
  } else if (state.view === 'pipeline') {
    renderPipeline(stats);
  } else if (state.view === 'discovery') {
    renderDiscovery(stats);
  } else if (state.view === 'quality') {
    renderQuality(stats);
  }
}

function connect() {
  if (state.es) state.es.close();
  const es = new EventSource('/admin/api/stream');
  state.es = es;
  es.onopen = () => {
    const l = $('live');
    if (l) {
      l.textContent = '● en direct';
      l.className = 'live-pill';
    }
  };
  es.onerror = () => {
    const l = $('live');
    if (l) {
      l.textContent = '● hors ligne';
      l.className = 'live-pill off';
    }
  };
  es.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.system) {
        state.system = msg.system;
        pushPoint('cpu', msg.system.cpu.pct);
        pushPoint('mem', msg.system.mem.pct);
      }
      if (msg.stats) state.stats = msg.stats;
      renderAll();
    } catch (err) {
      console.error(err);
    }
  };
}

function initNav() {
  document.querySelectorAll('.nav-item').forEach((a) => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      setView(a.dataset.view);
      history.replaceState(null, '', '#' + a.dataset.view);
    });
  });
  const initial = location.hash.replace('#', '') || 'overview';
  setView(initial);
}

function tickClock() {
  const c = $('clock');
  if (c) c.textContent = new Date().toLocaleTimeString();
}

setInterval(tickClock, 1000);
tickClock();

window.addEventListener('resize', () => {
  renderAll();
});

initNav();
connect();