const $ = (id) => document.getElementById(id);
const initials = (id) => id.slice(0, 2).toUpperCase();

let TASK_TYPES = [];
let editingAgent = null;

async function loadTaskTypes() {
  if (TASK_TYPES.length) return TASK_TYPES;
  try {
    TASK_TYPES = await fetch('/admin/api/task-profiles').then((r) => r.json());
  } catch { TASK_TYPES = []; }
  return TASK_TYPES;
}

function machineCard(a) {
  const isOnline = a.status === 'online' && a.age_seconds < 120;
  const statusClass = isOnline ? 'on' : a.status === 'disabled' ? 'dis' : 'off';
  const statusLabel = isOnline ? 'online' : a.status === 'disabled' ? 'disabled' : 'offline';
  const done = a.tasks_done_1h ?? 0;
  const failed = a.tasks_failed_1h ?? 0;
  const total1h = done + failed;
  const successRate = total1h > 0 ? (100 * done / total1h) : 100;
  const cpuLoad = a.last_cpu_load ?? null;
  const tasksInProgress = a.last_tasks_in_progress ?? 0;
  const os = a.os ?? '—';
  const cpu = a.cpu_count ?? '?';
  const ram = a.ram_mb ? Math.round(a.ram_mb / 1024) + 'G' : '?';
  const net = a.network_mbps ? a.network_mbps + 'M' : '—';
  const cpuS = a.cpu_score ?? 100;
  const displayName = a.label ?? a.id.slice(0, 8);
  const noteBadge = a.note ? `<span class="badge dis" title="${a.note}">note</span>` : '';
  const disabledBadge = a.disabled ? '<span class="badge off">désactivé</span>' : '';

  return `
    <div class="machine">
      <div class="avatar">${initials(a.id)}</div>
      <div class="info">
        <div class="name" title="${a.id}">${displayName} ${noteBadge} ${disabledBadge}</div>
        <div class="meta">
          <span>${a.agent_type}</span><span>${os}</span>
          <span>${cpu}c · ${ram} · ${net}</span>
          <span>cpu:${cpuS}</span>
        </div>
      </div>
      <div class="right">
        <span class="badge ${statusClass}">${statusLabel}</span>
        <div class="metric">${a.age_seconds}s</div>
        <button class="chip" data-edit="${a.id}">⚙ configurer</button>
      </div>
      <div style="grid-column:1/-1;display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-top:4px">
        <div class="stat"><div class="n">${done}</div><div class="l">tâches 1h</div></div>
        <div class="stat ${successRate < 90 ? 'warn' : 'ok'}"><div class="n">${successRate.toFixed(0)}%</div><div class="l">succès</div></div>
        <div class="stat"><div class="n">${tasksInProgress}</div><div class="l">en cours</div></div>
        <div class="stat"><div class="n">${a.tasks_done_total}</div><div class="l">total</div></div>
      </div>
      <div style="grid-column:1/-1">
        <div class="row"><span class="k">charge CPU rapportée</span><span class="v">${cpuLoad != null ? cpuLoad.toFixed(2) : '—'}</span></div>
        <div class="bar"><i style="width:${cpuLoad != null ? Math.min(100, cpuLoad * 100 / Math.max(cpu, 1)) : 0}%"></i></div>
      </div>
    </div>`;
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
      <div class="panel-head"><h2>Machines actives (${online.length})</h2></div>
      <div class="machine-grid">
        ${online.length ? online.map(machineCard).join('') : '<div class="empty">aucune machine en ligne</div>'}
      </div>
    </section>
    ${offline.length ? `
    <section class="panel wide">
      <div class="panel-head"><h2>Machines hors ligne (${offline.length})</h2></div>
      <table>
        <thead><tr><th>Agent</th><th>Type</th><th>OS</th><th>État</th><th class="num">Heartbeat</th><th class="num">Tâches 1h</th></tr></thead>
        <tbody>${offline.map((a) => `
          <tr>
            <td class="mono">${a.label ?? a.id.slice(0, 8)}</td>
            <td>${a.agent_type}</td>
            <td class="dim">${a.os ?? '—'}</td>
            <td><span class="badge off">offline</span></td>
            <td class="num dim">${a.age_seconds > 3600 ? Math.round(a.age_seconds / 3600) + 'h' : Math.round(a.age_seconds / 60) + 'm'}</td>
            <td class="num">${a.tasks_done_1h + a.tasks_failed_1h}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </section>` : ''}
    <div id="agent-modal"></div>`;

  view.querySelectorAll('[data-edit]').forEach((btn) => {
    btn.addEventListener('click', () => openAgentModal(btn.dataset.edit, stats.agents));
  });
}

async function openAgentModal(agentId, agents) {
  const a = agents.find((x) => x.id === agentId);
  if (!a) return;
  const types = await loadTaskTypes();
  const selected = new Set(a.force_task_types ?? []);

  const modal = $('agent-modal');
  modal.innerHTML = `
    <div style="position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:1000;display:flex;align-items:center;justify-content:center" id="modal-bg">
      <div style="background:var(--bg-panel);border:1px solid var(--border);border-radius:var(--radius);padding:20px;min-width:480px;max-width:560px">
        <h2 style="margin:0 0 16px;font-size:14px">${a.label ?? a.id}</h2>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px 20px;margin-bottom:16px;font-size:12px;color:var(--text-dim)">
          <div>CPU détecté : <b style="color:var(--text)">${a.cpu_score ?? 100}</b></div>
          <div>Réseau détecté : <b style="color:var(--text)">${a.network_mbps ?? '?'} Mbps</b></div>
          <div>Cœurs : <b style="color:var(--text)">${a.cpu_count ?? '?'}</b></div>
          <div>RAM : <b style="color:var(--text)">${a.ram_mb ? Math.round(a.ram_mb / 1024) + ' GB' : '?'}</b></div>
        </div>

        <label style="display:block;margin-bottom:8px;font-size:12px;color:var(--text-dim)">
          Task types (vide = auto selon affinité)
        </label>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px">
          ${types.map((t) => `
            <button class="chip ${selected.has(t.task_type) ? 'on' : ''}" data-tt="${t.task_type}">
              ${t.label || t.task_type}
            </button>`).join('')}
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px">
          <div>
            <label style="font-size:11px;color:var(--text-dim)">Concurrency override</label>
            <input type="number" id="m-conc" placeholder="auto (${a.concurrency_override ?? '—'})"
                   value="${a.concurrency_override ?? ''}" min="1" max="64"
                   style="width:100%;background:#0d1015;border:1px solid var(--border);color:var(--text);padding:6px;border-radius:4px;font-family:inherit;font-size:12px">
          </div>
          <div>
            <label style="font-size:11px;color:var(--text-dim)">Network override (Mbps)</label>
            <input type="number" id="m-net" placeholder="auto (${a.network_mbps ?? '?'})"
                   value="${a.network_override_mbps ?? ''}" min="1"
                   style="width:100%;background:#0d1015;border:1px solid var(--border);color:var(--text);padding:6px;border-radius:4px;font-family:inherit;font-size:12px">
          </div>
          <div>
            <label style="font-size:11px;color:var(--text-dim)">CPU score override</label>
            <input type="number" id="m-cpu" placeholder="auto (${a.cpu_score ?? 100})"
                   value="${a.cpu_score_override ?? ''}" min="1" max="1000"
                   style="width:100%;background:#0d1015;border:1px solid var(--border);color:var(--text);padding:6px;border-radius:4px;font-family:inherit;font-size:12px">
          </div>
          <div>
            <label style="font-size:11px;color:var(--text-dim)">Note</label>
            <input type="text" id="m-note" placeholder="ex: VPS scaleway"
                   value="${a.note ?? ''}"
                   style="width:100%;background:#0d1015;border:1px solid var(--border);color:var(--text);padding:6px;border-radius:4px;font-family:inherit;font-size:12px">
          </div>
        </div>

        <label style="display:flex;align-items:center;gap:8px;font-size:12px;margin-bottom:16px">
          <input type="checkbox" id="m-disabled" ${a.disabled ? 'checked' : ''}>
          Désactiver cet agent (finit les tâches en cours puis ne reçoit plus rien)
        </label>

        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button class="chip" id="m-cancel">Annuler</button>
          <button class="chip on" id="m-save">Enregistrer</button>
        </div>
      </div>
    </div>`;

  modal.querySelectorAll('[data-tt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.tt;
      if (selected.has(t)) { selected.delete(t); btn.classList.remove('on'); }
      else { selected.add(t); btn.classList.add('on'); }
    });
  });

  $('m-cancel').onclick = () => { modal.innerHTML = ''; };
  $('modal-bg').onclick = (e) => { if (e.target.id === 'modal-bg') modal.innerHTML = ''; };

  $('m-save').onclick = async () => {
    const body = {
      force_task_types: selected.size > 0 ? Array.from(selected) : null,
      concurrency_override: Number($('m-conc').value) || null,
      network_override_mbps: Number($('m-net').value) || null,
      cpu_score_override: Number($('m-cpu').value) || null,
      disabled: $('m-disabled').checked,
      note: $('m-note').value || null,
    };
    const r = await fetch(`/admin/api/agents/${a.id}/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (r.ok) {
      modal.innerHTML = '';
    } else {
      alert('erreur : ' + await r.text());
    }
  };
}