const $ = (id) => document.getElementById(id);

export function renderQuality(stats) {
  const view = $('view-quality');
  if (!view) return;

  const total = stats.quality.reduce((a, r) => a + r.n, 0);

  view.innerHTML = `
    <section class="panel wide">
      <div class="panel-head"><h2>Verdicts (${total.toLocaleString()} pages évaluées)</h2></div>
      ${total === 0 ? '<div class="empty">aucune page n\'a encore été évaluée</div>' : `
      <table>
        <thead><tr><th>Verdict</th><th class="num">N</th><th class="num">%</th><th>Distribution</th></tr></thead>
        <tbody>
          ${stats.quality.map((r) => {
            const pct = total ? (100 * r.n / total) : 0;
            return `
              <tr>
                <td><span class="badge ${r.verdict}">${r.verdict}</span></td>
                <td class="num">${r.n.toLocaleString()}</td>
                <td class="num">${pct.toFixed(1)}%</td>
                <td><div class="bar" style="margin:0"><i style="width:${pct}%"></i></div></td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
      `}
    </section>

    <section class="panel wide">
      <div class="panel-head"><h2>Légende</h2></div>
      <div style="display:grid;gap:8px;font-size:12px;color:var(--text-dim)">
        <div><span class="badge usable">usable</span> — page indexable, score ≥ 0.35</div>
        <div><span class="badge weak">weak</span> — contenu court ou score faible, indexable mais déclassé</div>
        <div><span class="badge duplicate">duplicate</span> — doublon proche (SimHash), rattaché à l'original</div>
        <div><span class="badge spam">spam</span> — contenu vide, link farm ou keywords spam</div>
        <div><span class="badge uncertain">uncertain</span> — cas incertain, conservé temporairement</div>
      </div>
    </section>
  `;
}