const $ = (id) => document.getElementById(id);

export function renderPipeline(stats) {
  const view = $('view-pipeline');
  if (!view) return;

  const c = stats.content;

  view.innerHTML = `
    <section class="panel wide">
      <div class="panel-head"><h2>Contenu indexé</h2></div>
      <div class="stat-grid">
        <div class="stat info"><div class="n">${c.urls.toLocaleString()}</div><div class="l">URLs</div></div>
        <div class="stat info"><div class="n">${c.pages.toLocaleString()}</div><div class="l">Pages</div></div>
        <div class="stat info"><div class="n">${c.domains.toLocaleString()}</div><div class="l">Domaines</div></div>
        <div class="stat info"><div class="n">${c.links.toLocaleString()}</div><div class="l">Liens</div></div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>File d'indexation (outbox)</h2></div>
      <div class="row"><span class="k">attente qualité</span><span class="v ${c.outbox_quality_pending > 0 ? 'warn' : ''}">${c.outbox_quality_pending.toLocaleString()}</span></div>
      <div class="row"><span class="k">prêt à indexer</span><span class="v">${c.outbox_index_pending.toLocaleString()}</span></div>
      <div class="row"><span class="k">appliqués</span><span class="v ok">${c.outbox_applied.toLocaleString()}</span></div>
      <div class="row"><span class="k">écartés (spam/dup)</span><span class="v err">${c.outbox_dropped.toLocaleString()}</span></div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>Détails</h2></div>
      <div class="row"><span class="k">qualité totale</span><span class="v">${c.quality_total.toLocaleString()}</span></div>
      <div class="row"><span class="k">taux d'indexation</span><span class="v">${
        c.quality_total > 0
          ? (100 * c.outbox_applied / c.quality_total).toFixed(1) + ' %'
          : '—'
      }</span></div>
      <div class="row"><span class="k">taux de rejet</span><span class="v ${c.outbox_dropped > 0 ? 'err' : ''}">${
        c.quality_total > 0
          ? (100 * c.outbox_dropped / c.quality_total).toFixed(1) + ' %'
          : '—'
      }</span></div>
    </section>
  `;
}