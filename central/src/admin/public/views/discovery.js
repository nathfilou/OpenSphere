const $ = (id) => document.getElementById(id);

export function renderDiscovery(stats) {
  const view = $('view-discovery');
  if (!view) return;

  const live = stats.domains.find((r) => r.state === 'live')?.n ?? 0;
  const queued = stats.domains.find((r) => r.state === 'queued')?.n ?? 0;
  const unreachable = stats.domains.find((r) => r.state === 'unreachable')?.n ?? 0;

  view.innerHTML = `
    <section class="panel wide">
      <div class="panel-head"><h2>Sources CertPatrol</h2></div>
      <div class="stat-grid">
        <div class="stat warn"><div class="n">${stats.discovery.pending.toLocaleString()}</div><div class="l">En attente</div></div>
        <div class="stat ok"><div class="n">${stats.discovery.consumed.toLocaleString()}</div><div class="l">Consommées</div></div>
        <div class="stat info"><div class="n">${stats.discovery.total.toLocaleString()}</div><div class="l">Total</div></div>
      </div>
    </section>

    <section class="panel wide">
      <div class="panel-head"><h2>Domaines découverts</h2></div>
      <div class="stat-grid">
        <div class="stat info"><div class="n">${stats.domainsTotal.toLocaleString()}</div><div class="l">Total</div></div>
        <div class="stat ok"><div class="n">${live.toLocaleString()}</div><div class="l">Live</div></div>
        <div class="stat warn"><div class="n">${queued.toLocaleString()}</div><div class="l">En attente</div></div>
        <div class="stat err"><div class="n">${unreachable.toLocaleString()}</div><div class="l">Inaccessibles</div></div>
      </div>
      <table style="margin-top:8px">
        <thead><tr><th>État</th><th class="num">N</th></tr></thead>
        <tbody>
          ${stats.domains.map((r) => `
            <tr><td class="dim">${r.state}</td><td class="num">${r.n.toLocaleString()}</td></tr>
          `).join('') || '<tr><td colspan="2" class="empty">aucun domaine</td></tr>'}
        </tbody>
      </table>
    </section>
  `;
}