const $ = (id) => document.getElementById(id);

function initials(id) {
  return id.slice(0, 2).toUpperCase();
}

function machineCard(a) {
  const isOnline = a.status === 'online' && a.age_seconds < 120;
  const statusClass = isOnline ? 'on' : a.status === 'disabled' ? 'dis' : 'off';
  const statusLabel = isOnline ? 'online' : a.status === 'disabled' ? 'disabled' : 'offline';
  const total = a.tasks_done_total ?? 0;
  const done = a.tasks_done_1h ?? 0;
  const failed = a.tasks_failed_1h ?? 0;
  const total1h = done + failed;
  const successRate = total1h > 0 ? (100 * done / total1h) : 100;
  const cpuLoad = a.last_cpu_load ?? null;
  const tasksInProgress = a.last_tasks_in_progress ?? 0;

  const os = a.os ?? '—';
  const cpu = a.cpu_count ?? '?';
  const ram = a.ram_mb ? Math.round(a.ram_mb / 1024) + 'G' : '?';
  const loc = a.location_hint ?? '';

  return `
    <div class="machine">
      <div class="avatar">${initials(a.id)}</div>
      <div class="info">
        <div class="name" title="${a.id}">${a.id.slice(0, 8)}${loc ? ' · ' + loc : ''}</div>
        <div class="meta">
          <span>${a.agent_type}</span>
          <span>${os}</span>
          <span>${cpu}c · ${ram}</span>
          <span>${a.agent_version ?? ''}</span>
        </div>
      </div>
      <div class="right">
        <span class="badge ${statusClass}">${statusLabel}</span>
        <div class="metric">${a.age_seconds}s</div>
      </div>
      <div class="info" style="grid-column:1/-1;display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-top:4px">
        <div><div class="stat"><div class="n">${done}</div><div class="l">tâches 1h</div></div></div>
        <div><div class="stat ${successRate < 90 ? 'warn' : 'ok'}"><div class="n">${successRate.toFixed(0)}%</div><div class="l">succès</div></div></div>
        <div><div class="stat"><div class="n">${tasksInProgress}</div><div class="l">en cours</div></div></div>
        <div><div class="stat"><div class="n">${total}</div><div class="l">total</div></div></div>
      </div>
      <div style="grid-column:1/-1">
        <div class="row"><span class="k">charge CPU rapportée</span><span class="v">${cpuLoad != null ? cpuLoad.toFixed(2) : '—'}</span></div>
        <div class="bar"><i style="width:${cpuLoad != null ? Math.min(100, cpuLoad * 100 / Math.max(cpu, 1)) : 0}%"></i></div>
      </div>
    </div>
  `;
}

export function renderMachines(stats) {
  const view = $('view-machines');
  if (!view) return;

  const online = stats.agents.filter((a) => a.status === 'online' && a.age_seconds < 120);
  const offline = stats.agents.filter((a) => a.status !== 'online' || a.age_seconds >= 120);

  const nav = $('nav-agents-count');
  if (nav) nav.textContent = online.length;

  const q = $('q-agents');
  if (q) q.textContent = online.length + '/' + stats.agents.length;

  view.innerHTML = `
    <section class="panel wide">
      <div class="panel-head">
        <h2>Machines actives (${online.length})</h2>
      </div>
      <div class="machine-grid">
        ${online.length
          ? online.map(machineCard).join('')
          : '<div class="empty">aucune machine en ligne</div>'}
      </div>
    </section>

    ${offline.length ? `
    <section class="panel wide">
      <div class="panel-head">
        <h2>Machines hors ligne (${offline.length})</h2>
      </div>
      <table>
        <thead><tr><th>ID</th><th>Type</th><th>OS</th><th>État</th><th class="num">Dernier heartbeat</th><th class="num">Tâches 1h</th></tr></thead>
        <tbody>
          ${offline.map((a) => `
            <tr>
              <td class="mono">${a.id.slice(0, 8)}</td>
              <td>${a.agent_type}</td>
              <td class="dim">${a.os ?? '—'}</td>
              <td><span class="badge off">offline</span></td>
              <td class="num dim">${a.age_seconds > 3600 ? Math.round(a.age_seconds / 3600) + 'h' : Math.round(a.age_seconds / 60) + 'm'}</td>
              <td class="num">${a.tasks_done_1h + a.tasks_failed_1h}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </section>
    ` : ''}
  `;
}