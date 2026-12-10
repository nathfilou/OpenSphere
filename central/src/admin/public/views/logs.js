const $ = (id) => document.getElementById(id);

let currentLog = null;
let currentLevel = 'all';
let refreshTimer = null;

function classify(line) {
  if (/ERROR|Error|Traceback|✖/.test(line)) return 'e';
  if (/WARN|Warn|⚠/.test(line)) return 'w';
  return 'i';
}

function paint(text) {
  const view = $('log-view');
  if (!view) return;
  view.innerHTML = '';
  const frag = document.createDocumentFragment();
  text.split('\n').forEach((line) => {
    const cls = classify(line);
    if (currentLevel === 'warn' && cls !== 'w') return;
    if (currentLevel === 'err' && cls !== 'e') return;
    const s = document.createElement('span');
    s.textContent = line + '\n';
    s.className = cls;
    frag.appendChild(s);
  });
  view.appendChild(frag);
  view.scrollTop = view.scrollHeight;
}

function loadLog(name) {
  if (!name) return;
  currentLog = name;
  document.querySelectorAll('[data-log]').forEach((b) => {
    b.classList.toggle('on', b.dataset.log === name);
  });
  fetch('/admin/api/logs/' + encodeURIComponent(name) + '?tail=300')
    .then((r) => (r.ok ? r.text() : Promise.reject(r.status)))
    .then(paint)
    .catch((e) => {
      const v = $('log-view');
      if (v) v.textContent = 'erreur: ' + e;
    });
}

export function initLogs() {
  const view = $('view-logs');
  if (!view) return;
  if (view.dataset.ready === '1') return;
  view.dataset.ready = '1';

  view.innerHTML = `
    <section class="panel wide">
      <div class="panel-head">
        <h2>Logs</h2>
        <div class="filters" id="log-level-filter">
          <button data-level="all" class="on">tout</button>
          <button data-level="warn">warn</button>
          <button data-level="err">err</button>
        </div>
      </div>
      <div class="log-toolbar" id="log-tabs"></div>
      <div class="log-view" id="log-view">chargement…</div>
    </section>
  `;

  document.querySelectorAll('#log-level-filter button').forEach((b) => {
    b.addEventListener('click', () => {
      currentLevel = b.dataset.level;
      document.querySelectorAll('#log-level-filter button').forEach((x) => {
        x.classList.toggle('on', x.dataset.level === currentLevel);
      });
      if (currentLog) loadLog(currentLog);
    });
  });

  fetch('/admin/api/logs')
    .then((r) => r.json())
    .then((names) => {
      const tabs = $('log-tabs');
      tabs.innerHTML = names.map((n) => `<button data-log="${n}">${n}</button>`).join('');
      document.querySelectorAll('#log-tabs button').forEach((b) => {
        b.addEventListener('click', () => loadLog(b.dataset.log));
      });
      if (names.length) loadLog(names[0]);
    })
    .catch(() => {
      const tabs = $('log-tabs');
      if (tabs) tabs.textContent = 'logs indisponibles';
    });

  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = setInterval(() => {
    if (currentLog) loadLog(currentLog);
  }, 3000);
}