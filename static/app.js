// Oberfläche: Hash-Routing, Erfassung und Auswertung. Statistikfunktionen kommen aus stats.js.
const $main = document.getElementById('main');
let games = [];
let game = null;
let busy = false; // verhindert parallele Speichervorgänge (Doppeltipp)
let selected = null; // ausgewählter Spieler in der Erfassung
let lastNextPoint = 0;
const redo = {}; // Wiederholen-Stapel je Punkt-ID, nur für die laufende Sitzung

const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const fmtDate = (d) => (d ? d.split('-').reverse().join('.') : '');
const playerName = (id) => (game.players.find((p) => p.id === id) || {}).name;
const actionText = (a) => `${esc(playerName(a.player))} – ${a.type}: ${a.result}`;
const usedPlayers = () => new Set(game.sets.flatMap((s) => s.points.flatMap((p) => p.actions.map((a) => a.player))));

function route() {
  const m = location.hash.match(/^#\/g\/([\w-]+)(?:\/s\/([\w-]+))?(\/stats)?$/);
  return m ? { gid: m[1], sid: m[2], stats: !!m[3] } : {};
}
const currentSet = (g = game) => g.sets.find((s) => s.id === route().sid);
const currentPoint = (g = game) => currentSet(g).points[currentSet(g).points.length - 1];

async function api(method, url, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Serverfehler (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Änderung auf einer Kopie ausführen, speichern und erst nach Erfolg übernehmen.
async function update(change) {
  if (busy) return false;
  busy = true;
  document.body.classList.add('busy');
  const draft = JSON.parse(JSON.stringify(game));
  change(draft);
  try {
    game = await api('PUT', `/api/games/${draft.id}`, draft);
    return true;
  } catch (e) {
    alert(e.message);
    if (e.status === 409) game = await api('GET', `/api/games/${draft.id}`).catch(() => game);
    return false;
  } finally {
    busy = false;
    document.body.classList.remove('busy');
    render();
  }
}

async function navigate() {
  selected = null;
  localStorage.setItem('lastRoute', location.hash);
  const r = route();
  try {
    if (r.gid) game = await api('GET', `/api/games/${r.gid}`);
    else games = await api('GET', '/api/games');
  } catch (e) {
    $main.innerHTML = `<p class="error">${esc(e.message)}</p><a class="btn" href="#/">Zur Übersicht</a>`;
    return;
  }
  render();
  window.scrollTo(0, 0);
}

function render() {
  const r = route();
  if (!r.gid) return renderHome();
  const set = r.sid && currentSet();
  if (r.sid && !set) {
    $main.innerHTML = `<p class="error">Satz nicht gefunden.</p><a class="btn" href="#/g/${game.id}">Zum Spiel</a>`;
    return;
  }
  if (r.stats) return renderStats(set);
  if (set) return renderSet(set);
  renderGame();
}

function renderHome() {
  const now = new Date();
  const today = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  $main.innerHTML = `
    <h1>Volleyball-Tracker</h1>
    <form id="newGame" class="stack">
      <input name="name" placeholder="Spielname, z. B. TSG – SC Potsdam" maxlength="80" required>
      <input name="date" type="date" value="${today}" aria-label="Datum (optional)">
      <button class="primary">Neues Spiel anlegen</button>
    </form>
    <h2>Spiele</h2>
    ${games.map((g) => `<a class="item" href="#/g/${g.id}"><b>${esc(g.name)}</b><span>${fmtDate(g.date)} · ${g.sets} ${g.sets === 1 ? 'Satz' : 'Sätze'}</span></a>`).join('')
      || '<p class="muted">Noch keine Spiele vorhanden.</p>'}`;
}

function renderGame() {
  const used = usedPlayers();
  const base = `#/g/${game.id}`;
  $main.innerHTML = `
    <nav><a href="#/">← Spiele</a></nav>
    <h1>${esc(game.name)}</h1>
    <p class="muted">${fmtDate(game.date)}</p>
    <h2>Sätze</h2>
    ${game.sets.map((s, i) => `
      <div class="row">
        <a class="item grow" href="${base}/s/${s.id}"><b>Satz ${i + 1}</b><span>${s.status === 'open' ? 'läuft' : 'beendet'} · ${s.points.length} ${s.points.length === 1 ? 'Punkt' : 'Punkte'}</span></a>
        <a class="btn" href="${base}/s/${s.id}/stats">Auswertung</a>
      </div>`).join('')}
    ${game.sets.length >= 5 ? '<p class="muted">Maximal 5 Sätze erreicht.</p>'
      : game.players.length ? `<button class="primary wide" data-do="newSet">Satz ${game.sets.length + 1} starten</button>`
      : '<p class="muted">Zuerst Spieler anlegen, dann einen Satz starten.</p>'}
    ${game.sets.length ? `<a class="btn wide" href="${base}/stats">Spielauswertung</a>` : ''}
    <h2>Spieler</h2>
    ${game.players.map((p) => `
      <div class="row">
        <input class="grow" value="${esc(p.name)}" maxlength="40" data-rename="${p.id}" aria-label="Spielername">
        <button data-do="removePlayer" data-id="${p.id}" ${used.has(p.id) ? 'disabled' : ''}>Entfernen</button>
      </div>`).join('')}
    <form id="addPlayer" class="row">
      <input class="grow" name="name" placeholder="Name" maxlength="40" required>
      <button class="primary">Hinzufügen</button>
    </form>
    ${used.size ? '<p class="muted">Spieler mit erfassten Aktionen können umbenannt, aber nicht entfernt werden.</p>' : ''}`;
}

// Anordnung der Ergebnis-Buttons: links gut, Mitte neutral, rechts Fehler; null = freier Platz.
const BUTTON_LAYOUT = {
  Annahme: ['Positiv', 'Neutral', 'Fehler'],
  Abwehr: ['Abwehrkontakt', null, 'Abwehrfehler'],
  Block: ['Blockpunkt', 'Blockberührung', 'Blockfehler'],
  Zuspiel: ['Fehlerfrei', null, 'Fehler'],
  Aufschlag: ['Ass', 'Normal', 'Fehler'],
  Angriff: ['Mit Punktgewinn', 'Angriff Ohne Punkt', 'geblockt', 'Fehler'],
};
const GOOD_RESULTS = ['Positiv', 'Fehlerfrei', 'Abwehrkontakt'];

function resultClass(type, result) {
  if ((POINT_RESULTS[type] || []).includes(result) || GOOD_RESULTS.includes(result)) return 'good';
  return ERROR_RESULTS[type].includes(result) ? 'bad' : 'neutral';
}

function renderSet(set) {
  const no = game.sets.indexOf(set) + 1;
  let html = `<nav><a href="#/g/${game.id}">← Spiel</a><b>Satz ${no}</b><a href="#/g/${game.id}/s/${set.id}/stats">Auswertung</a></nav>`;
  if (set.status === 'closed') {
    $main.innerHTML = html + `
      <p class="notice">Satz beendet · ${set.points.length} Punkte erfasst · schreibgeschützt</p>
      <button class="wide" data-do="reopen">Satz wieder öffnen</button>
      <h2>Verlauf</h2>
      ${set.points.map((p, i) => `<div class="log"><b>Punkt ${i + 1}:</b> ${p.actions.map(actionText).join(' · ') || '<span class="muted">keine Aktion</span>'}</div>`).join('')}`;
    return;
  }
  const point = currentPoint();
  html += `<div class="point">Punkt <b>${set.points.length}</b></div>`;
  if (selected) {
    html += `<div class="panel">
      <div class="panel-head"><b>${esc(playerName(selected))}</b><button data-do="cancel">Abbrechen</button></div>
      ${Object.entries(BUTTON_LAYOUT).map(([type, slots]) => `
        <div class="cat"><span>${type}</span><div class="results" style="grid-template-columns: repeat(${slots.length}, minmax(0, 1fr))">
          ${slots.map((r) => (r ? `<button class="${resultClass(type, r)}" data-do="add" data-type="${type}" data-result="${r}">${r.replace(/(Abwehr|Block|Punkt)(?=[a-zäöü])/, '$1&shy;')}</button>` : '<i></i>')).join('')}
        </div></div>`).join('')}
    </div>`;
  } else {
    html += `<div class="players">${game.players.map((p) => `<button data-do="select" data-id="${p.id}">${esc(p.name)}</button>`).join('')}</div>`;
  }
  html += point.actions.length
    ? `<ol class="actions">${point.actions.map((a) => `<li>${actionText(a)}</li>`).join('')}</ol>`
    : '<p class="muted">Noch keine Aktion in diesem Punkt.</p>';
  html += `
    <div class="grid2">
      <button data-do="undo" ${point.actions.length ? '' : 'disabled'}>↶ Rückgängig</button>
      <button data-do="redo" ${(redo[point.id] || []).length ? '' : 'disabled'}>↷ Wiederholen</button>
    </div>
    <button class="primary big wide" data-do="nextPoint">Nächster Punkt →</button>
    <button class="danger wide" data-do="endSet">Satz beenden</button>`;
  $main.innerHTML = html;
}

// ---------- Auswertung ----------
const col = (type, label, fn) => [label, (c) => fn(c[type], total(c[type]))];
const catTable = (type, metrics) => ({
  title: type,
  count: (c) => total(c[type]),
  cols: [...ACTIONS[type].map((r) => [r, (c) => c[type][r]]), ['Ges.', (c) => total(c[type])], ...metrics.map((m) => col(type, ...m))],
});
const TABLES = [
  {
    title: 'Punkte (aus Aktionen)',
    count: (c) => Object.values(c).reduce((s, x) => s + total(x), 0),
    cols: [
      ['Punkte', (c) => sumOf(c, POINT_RESULTS)],
      ['Fehler', (c) => sumOf(c, ERROR_RESULTS)],
      ['P−F', (c) => sumOf(c, POINT_RESULTS) - sumOf(c, ERROR_RESULTS)],
      ['Aktionen', (c) => Object.values(c).reduce((s, x) => s + total(x), 0)],
    ],
  },
  catTable('Aufschlag', [['Ass %', (x, t) => pct(x.Ass, t)], ['Fehler %', (x, t) => pct(x.Fehler, t)], ['Eff. %', (x, t) => pct(x.Ass - x.Fehler, t)]]),
  catTable('Annahme', [['Pos. %', (x, t) => pct(x.Positiv, t)], ['Fehler %', (x, t) => pct(x.Fehler, t)]]),
  catTable('Angriff', [['Pkt. %', (x, t) => pct(x['Mit Punktgewinn'], t)], ['Eff. %', (x, t) => pct(x['Mit Punktgewinn'] - x.Fehler, t)]]),
  catTable('Abwehr', [['Fehler %', (x, t) => pct(x.Abwehrfehler, t)]]),
  catTable('Block', [['Eff. %', (x, t) => pct(x.Blockpunkt - x.Blockfehler, t)]]),
  catTable('Zuspiel', [['Fehler %', (x, t) => pct(x.Fehler, t)]]),
];

function tableHtml(title, cols, rows, sumRow, first = 'Spieler') {
  return `<h2>${title}</h2><div class="scroll"><table>
    <tr><th>${first}</th>${cols.map(([h]) => `<th>${h}</th>`).join('')}</tr>
    ${rows.map((r) => `<tr><td>${esc(r.name)}</td>${cols.map(([, f]) => `<td>${f(r.c)}</td>`).join('')}</tr>`).join('')}
    <tr class="sum"><td>${esc(sumRow.name)}</td>${cols.map(([, f]) => `<td>${f(sumRow.c)}</td>`).join('')}</tr>
  </table></div>`;
}

function renderStats(set) {
  const st = computeStats(game.players, set ? [set] : game.sets);
  const base = `#/g/${game.id}`;
  const scope = set ? `Satz ${game.sets.indexOf(set) + 1}` : 'Gesamtes Spiel';
  let html = `<nav><a href="${set ? `${base}/s/${set.id}` : base}">← Zurück</a><b>${scope}</b><span></span></nav>
    <h1 class="print-only">${esc(game.name)} – ${scope}${game.date ? ` · ${fmtDate(game.date)}` : ''}</h1>
    <p class="muted">${esc(game.name)} · ${st.rallies} Ballwechsel erfasst · ${st.actions} Aktionen.
    Spielstand und Satzsieger werden nicht erfasst und daher nicht angezeigt.</p>
    ${st.actions ? `<button class="wide no-print" data-do="pdf" data-name="${esc(`${game.name} ${scope}`)}">Als PDF exportieren</button>` : ''}`;
  if (!set && game.sets.length) {
    html += `<div class="chips">${game.sets.map((s, i) => `<a class="btn" href="${base}/s/${s.id}/stats">Satz ${i + 1}</a>`).join('')}</div>`;
  }
  if (!st.actions) {
    $main.innerHTML = html + '<p>Noch keine Aktionen erfasst.</p>';
    return;
  }
  for (const t of TABLES) {
    if (!t.count(st.team.c)) continue;
    html += tableHtml(t.title, t.cols, st.players.filter((p) => t.count(p.c)), st.team);
    if (t.title === 'Angriff') {
      const wrap = (name, a) => ({ name, c: { Angriff: a } });
      const ctx = Object.entries(CONTEXTS).map(([k, name]) => wrap(name, st.attacks[k]));
      html += tableHtml('Angriff nach Situation', t.cols, ctx, wrap('Alle Angriffe', st.team.c.Angriff), 'Situation');
    }
  }
  html += `<h2>Legende</h2><ul class="legend">
    <li><b>Punkte</b> = Ass + Mit Punktgewinn + Blockpunkt. <b>Fehler</b> = alle Fehler, Abwehrfehler, Blockfehler und „geblockt“. Das ist kein Spielstand: Gegnerfehler werden nicht erfasst.</li>
    <li><b>Aufschlag Eff. %</b> = (Ass − Fehler) / Ges. &nbsp; <b>Angriff Eff. %</b> = (Mit Punktgewinn − Fehler) / Ges. &nbsp; <b>Block Eff. %</b> = (Blockpunkt − Blockfehler) / Ges. – wie in der Vorlage.</li>
    <li><b>Annahme Pos. %</b> = Positiv / Ges.; Positiv steht für „++“ und „+“ der Vorlage.</li>
    <li><b>Angriff nach Situation</b>: letzte Annahme bzw. Abwehrkontakt vor dem Angriff im selben Punkt; ohne Zuordnung, wenn keine erfasst wurde.</li>
    <li>Nicht berechenbar, da nicht erfasst: Spielstand, Satzsieger, Dauer, Annahme perfekt %, Positivität von Aufschlag, Abwehr, Block, Zuspiel und Angriff, Effizienz von Annahme, Abwehr und Zuspiel, Rotationen und Verteilungen.</li>
    <li>Prozentwerte gerundet; „–“ wenn keine Aktion vorliegt.</li>
  </ul>`;
  $main.innerHTML = html;
}

// ---------- Ereignisse ----------
const actions = {
  async newSet() {
    const set = { id: uid(), status: 'open', points: [{ id: uid(), actions: [] }] };
    if (await update((g) => g.sets.push(set))) location.hash = `#/g/${game.id}/s/${set.id}`;
  },
  removePlayer({ id }) {
    update((g) => { g.players = g.players.filter((p) => p.id !== id); });
  },
  select({ id }) { selected = id; render(); },
  cancel() { selected = null; render(); },
  add({ type, result }) {
    const pointId = currentPoint().id;
    const action = { id: uid(), player: selected, type, result, ts: Date.now() };
    selected = null;
    redo[pointId] = [];
    update((g) => currentPoint(g).actions.push(action));
  },
  async undo() {
    const point = currentPoint();
    const last = point.actions[point.actions.length - 1];
    if (last && (await update((g) => currentPoint(g).actions.pop()))) {
      (redo[point.id] = redo[point.id] || []).push(last);
      render();
    }
  },
  async redo() {
    const stack = redo[currentPoint().id] || [];
    const action = stack[stack.length - 1];
    if (action && (await update((g) => currentPoint(g).actions.push(action)))) {
      stack.pop();
      render();
    }
  },
  async nextPoint() {
    if (Date.now() - lastNextPoint < 1000) return; // Doppeltipp auch nach schnellem Speichern ignorieren
    lastNextPoint = Date.now();
    if (await update((g) => currentSet(g).points.push({ id: uid(), actions: [] }))) window.scrollTo(0, 0);
  },
  endSet() {
    if (busy || !confirm(`Satz ${game.sets.indexOf(currentSet()) + 1} wirklich beenden?`)) return;
    update((g) => { currentSet(g).status = 'closed'; });
  },
  // Druckdialog des Browsers; dort "Als PDF sichern". Der Titel wird als Dateiname vorgeschlagen.
  pdf({ name }) {
    const title = document.title;
    document.title = name.replace(/[\\/:*?"<>|]/g, '-');
    window.addEventListener('afterprint', () => { document.title = title; }, { once: true });
    window.print();
  },
  reopen() {
    update((g) => { currentSet(g).status = 'open'; });
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-do]');
  if (el && !el.disabled && !busy) actions[el.dataset.do](el.dataset);
});

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = new FormData(e.target).get('name').trim();
  if (!name || busy) return;
  if (e.target.id === 'newGame') {
    game = { id: uid(), rev: 0, name, date: e.target.date.value, players: [], sets: [] };
    if (await update(() => {})) location.hash = `#/g/${game.id}`;
  } else if (e.target.id === 'addPlayer') {
    if (await update((g) => g.players.push({ id: uid(), name }))) document.querySelector('#addPlayer input').focus();
  }
});

document.addEventListener('change', (e) => {
  const id = e.target.dataset.rename;
  if (!id) return;
  const name = e.target.value.trim();
  if (name) update((g) => { g.players.find((p) => p.id === id).name = name; });
  else render();
});

// Beim Start (z. B. vom Home-Bildschirm) die zuletzt offene Ansicht wiederherstellen.
if (!location.hash) history.replaceState(null, '', localStorage.getItem('lastRoute') || '#/');
window.addEventListener('hashchange', navigate);
navigate();
