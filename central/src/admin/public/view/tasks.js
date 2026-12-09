const $ = (id) => document.getElementById(id);

export function renderTasks(stats) {
  const view = $('view-tasks');
  if (!view) return;

  const byState = {};
  stats.tasks.forEach((r) => { byState[r.state] = r.n; });

  const totalDone = byState.DONE || 0;
  const totalPending = byState.PENDING || 0;
  const totalRunning = (byState.RUNNING || 0) + (byState.RESERVED || 0);
  const totalFailed = (byState.FAILED || 0) + (byState.EXPIRED || 0);

  const q = $('q-queue');
  if (q) q.textContent = totalPending.toLocaleString();

  const taskTypeRows = stats.taskTypes.map((r) => `
    <tr>
      <td><span class="badge type">${r.type}</span></td>
      <td class="dim">${r.state}</td>
      <td class="num">${r.n.toLocaleString()}</td>
    </tr>
  `).join('') || '<tr><td colspan="3" class="empty">aucune tâche</td></tr>';

  view.innerHTML = `
    <section class="panel wide">
      <div class="panel-head"><h2>Résumé</h2></div>
      <div class="stat-grid">
        <div class="stat ok"><div class="n">${totalDone.toLocaleString()}</div><div class="l">Terminées</div></div>
        <div class="stat warn"><div class="n">${totalPending.toLocaleString()}</div><div class="l">En attente</div></div>
        <div class="stat info"><div class="n">${totalRunning.toLocaleString()}</div><div class="l">En cours</div></div>
        <div class="stat err"><div class="n">${totalFailed.toLocaleString()}</div><div class="l">Échouées</div></div>
      </div>
    </section>

    <section class="panel wide">
      <div class="panel-head"><h2>Par type et état</h2></div>
      <table>
        <thead><tr><th>Type</th><th>État</th><th class="num">N</th></tr></thead>
        <tbody>${taskTypeRows}</tbody>
      </table>
    </section>
  `;
}