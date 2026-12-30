// Oberfläche: Hash-Routing, Erfassung und Auswertung. Statistikfunktionen kommen aus stats.js.
const $main = document.getElementById('main');
let games = [];
let game = null;
let allGames = []; // vollständige Spiele, neueste zuerst; nur für spielübergreifende Ansichten geladen
let session = { admin: false, name: '' };
let navigationId = 0; // Späte Antworten dürfen keine neuere Ansicht überschreiben.
let busy = false; // verhindert parallele Speichervorgänge (Doppeltipp)
let selected = null; // ausgewählter Spieler in der Erfassung
let lastNextPoint = 0;
const redo = {}; // Wiederholen-Stapel je Punkt-ID, nur für die laufende Sitzung

const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const fmtDate = (d) => (d ? d.split('-').reverse().join('.') : '');
const fmtScore = (pair) => pair ? pair.join(':') : '–';
const playerById = (id, g = game) => g.players.find((p) => p.id === id);
const positionSuffix = (p) => p.position ? ` (${p.position})` : '';
const playerLabel = (p) => p.name + positionSuffix(p);
const byDate = (a, b) => b.date.localeCompare(a.date);
const isMe = (name) => !!session.name && nameKey(name) === nameKey(session.name);
const markName = (name) => isMe(name) ? `<mark class="me">${esc(name)}</mark>` : esc(name);
const scoreLevel = () => game.scoreLevel ?? 'amateur';
const actionText = (a) => `${markName(playerById(a.player)?.name ?? '?')} – ${a.type}: ${resultLabel(a.type, a.result)}`;
const usedPlayers = () => new Set(game.sets.flatMap((s) => s.points.flatMap((p) => p.actions.map((a) => a.player))));

function route() {
  const page = location.hash.match(/^#\/(me|players|compare|settings|report)(?:\/([^/]+))?(?:\/([^/]+))?$/);
  if (page) return { page: page[1], args: page.slice(2) };
  const m = location.hash.match(/^#\/g\/([\w-]+)(?:\/s\/([\w-]+))?(\/stats(?:\/p\/([\w-]+))?(\?from=match)?)?$/);
  return m ? { gid: m[1], sid: m[2], stats: !!m[3], pid: m[4], fromMatch: !!m[5] } : {};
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
function update(change) {
  const draft = JSON.parse(JSON.stringify(game));
  change(draft);
  return save('PUT', `/api/games/${draft.id}`, draft);
}

async function save(method, url, body) {
  if (busy) return false;
  const view = navigationId;
  busy = true;
  document.body.classList.add('busy');
  let current = game;
  try {
    current = await api(method, url, body);
    return view === navigationId;
  } catch (e) {
    if (e.status === 401) session.admin = false;
    alert(e.message);
    if (e.status === 409 && view === navigationId) {
      try {
        current = await api('GET', `/api/games/${game.id}`);
      } catch (reloadError) {
        alert(reloadError.message);
      }
    }
    return false;
  } finally {
    busy = false;
    document.body.classList.remove('busy');
    if (view === navigationId) {
      const renamed = current.name !== game.name;
      game = current;
      if (renamed) renderRecentGames();
      render();
    }
  }
}

async function navigate() {
  const view = ++navigationId;
  selected = null;
  localStorage.setItem('lastRoute', location.hash);
  const r = route();
  const loadList = !r.gid || !games.some((g) => g.id === r.gid);
  $main.inert = true;
  try {
    const [list, current, full, user] = await Promise.all([
      loadList ? api('GET', '/api/games') : games,
      r.gid ? api('GET', `/api/games/${r.gid}`) : null,
      r.page ? api('GET', '/api/games?full=1') : [],
      api('GET', '/api/session'),
    ]);
    if (view !== navigationId) return;
    games = list;
    game = current;
    allGames = full.sort(byDate);
    session = user;
  } catch (e) {
    if (view !== navigationId) return;
    $main.innerHTML = `<p class="error">${esc(e.message)}</p><a class="btn" href="#/">Zur Übersicht</a>`;
    return;
  } finally {
    if (view === navigationId) $main.inert = false;
  }
  renderRecentGames();
  render();
  window.scrollTo(0, 0);
}

function renderRecentGames() {
  const summary = game && games.find((g) => g.id === game.id);
  if (summary) summary.name = game.name;
  const recent = [...games].sort(byDate).slice(0, 3);
  document.getElementById('recentGames').innerHTML = recent.map((g) => `
    <a href="#/g/${g.id}" title="${esc(g.name)}" ${g.id === game?.id ? 'aria-current="location"' : ''}>
      <span>${esc(g.name)}</span>${g.date ? `<small>${fmtDate(g.date)}</small>` : ''}
    </a>`).join('');
}

function render() {
  const r = route();
  $main.classList.toggle('report', !!r.stats || (!!r.page && r.page !== 'settings'));
  if (r.page) return pages[r.page](...r.args);
  if (!r.gid) return renderHome();
  const set = r.sid && currentSet();
  if (r.sid && !set) {
    $main.innerHTML = `<p class="error">Satz nicht gefunden.</p><a class="btn" href="#/g/${game.id}">Zum Spiel</a>`;
    return;
  }
  if (r.pid) return renderPlayerTrend(set, r.pid);
  if (r.stats) return renderStats(set);
  if (set) return renderSet(set);
  renderGame();
}

function homeGame(g) {
  const counts = emptyCounts();
  for (const a of g.actionCounts) countAction(counts, a, a.count);
  const score = matchScore(counts, SCORE_LEVELS[g.scoreLevel], TEAM_FOCUS);
  return `<a class="item home-game" href="#/g/${g.id}">
    <div><b>${esc(g.name)}</b><br><span>${fmtDate(g.date)} · ${g.sets} ${g.sets === 1 ? 'Satz' : 'Sätze'}</span></div>
    ${score === null ? '' : `<span class="home-score">Score <strong>${score}</strong>/100</span>`}
  </a>`;
}

const loginHint = '<p class="muted">Nur Ansicht. Zum Bearbeiten in den <a href="#/settings">Einstellungen</a> als Admin anmelden.</p>';

function renderHome() {
  const now = new Date();
  const today = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  $main.innerHTML = `
    <h1>Volleyball-Tracker</h1>
    <div class="menu">
      <a class="btn" href="#/me">Meine Stats</a>
      <a class="btn" href="#/players">Alle Spieler</a>
      <a class="btn" href="#/compare">Spiele vergleichen</a>
      <a class="btn" href="#/settings">Einstellungen</a>
    </div>
    ${session.admin ? `<form id="newGame" class="stack">
      <input name="name" placeholder="Spielname, z. B. TSG – SC Potsdam" maxlength="80" required>
      <input name="date" type="date" value="${today}" aria-label="Datum (optional)">
      <button class="primary">Neues Spiel anlegen</button>
    </form>` : loginHint}
    <h2>Spiele</h2>
    ${games.map(homeGame).join('') || '<p class="muted">Noch keine Spiele vorhanden.</p>'}`;
}

function positionButtons(player) {
  const label = player ? `Position von ${player.name}` : 'Position des neuen Spielers';
  return `<div class="positions" role="group" aria-label="${esc(label)}">
    ${Object.entries(POSITIONS).map(([code, pos]) =>
      `<button type="button" data-do="position" data-id="${player?.id ?? ''}" value="${code}"
        aria-pressed="${player?.position === code}" title="${pos.name}">${code}</button>`).join('')}
  </div>`;
}

function renderGame(editName = false) {
  const used = usedPlayers();
  const base = `#/g/${game.id}`;
  const { results } = scoreProgress(game.sets);
  const others = games.filter((g) => g.id !== game.id).sort(byDate);
  const { admin } = session;
  $main.innerHTML = `
    ${editName ? `<form id="renameGame" class="stack">
      <label for="gameName">Spielname</label>
      <input id="gameName" name="name" value="${esc(game.name)}" maxlength="80" required pattern=".*\\S.*">
      <div class="grid2">
        <button class="primary">Speichern</button>
        <button type="button" data-do="cancel">Abbrechen</button>
      </div>
    </form>` : `<div class="row game-title">
      <h1 class="grow">${esc(game.name)}</h1>
      ${admin ? '<button data-do="renameGame">Umbenennen</button>' : ''}
    </div>`}
    <p class="muted">${fmtDate(game.date)}</p>
    <h2>Sätze</h2>
    ${game.sets.map((s, i) => `
      <div class="row">
        <a class="item grow" href="${base}/s/${s.id}"><b>Satz ${i + 1} · ${fmtScore(results[i])}</b><span>${s.status === 'open' ? 'läuft' : 'beendet'} · ${playedPoints(s).length} Ballwechsel</span></a>
        <a class="btn" href="${base}/s/${s.id}/stats">Auswertung</a>
        ${admin ? `<button class="danger" data-do="deleteSet" data-id="${s.id}" aria-label="Satz ${i + 1} löschen" title="Satz löschen">🗑</button>` : ''}
      </div>`).join('')}
    ${!admin ? loginHint : game.sets.length >= 5 ? '<p class="muted">Maximal 5 Sätze erreicht.</p>'
      : game.players.length ? `<button class="primary wide" data-do="newSet">Satz ${game.sets.length + 1} starten</button>`
      : '<p class="muted">Zuerst Spieler anlegen, dann einen Satz starten.</p>'}
    ${game.sets.length ? `<a class="btn wide" href="${base}/stats">Spielauswertung</a>` : ''}
    ${admin ? gameSettings(used, others) : `<p class="muted">Vergleichsniveau: ${SCORE_LEVELS[scoreLevel()].name}</p>
    <h2>Spieler</h2>
    ${game.players.map((p) => `<div class="log">${markName(p.name)}${positionSuffix(p)}</div>`).join('') || '<p class="muted">Noch keine Spieler.</p>'}`}`;
}

function gameSettings(used, others) {
  return `<label class="score-level">Vergleichsniveau für dieses Spiel
      <select id="scoreLevel">
        ${Object.entries(SCORE_LEVELS).map(([key, level]) =>
          `<option value="${key}" ${scoreLevel() === key ? 'selected' : ''}>${level.name}</option>`).join('')}
      </select>
    </label>
    <h2>Spieler</h2>
    <p class="muted">Position antippen, zum Abwählen erneut antippen.</p>
    ${game.players.map((p) => `
      <div class="row player-edit">
        <input class="grow${isMe(p.name) ? ' me' : ''}" value="${esc(p.name)}" maxlength="40" data-rename="${p.id}" aria-label="Spielername">
        ${positionButtons(p)}
        <button data-do="removePlayer" data-id="${p.id}" ${used.has(p.id) ? 'disabled' : ''}>Entfernen</button>
      </div>`).join('')}
    <form id="addPlayer" class="row player-edit">
      <input class="grow" name="name" placeholder="Name" maxlength="40" required>
      ${positionButtons()}
      <button class="primary">Hinzufügen</button>
    </form>
    ${others.length ? `<label class="score-level">Spieler aus anderem Spiel übernehmen
      <select id="copyPlayers">
        <option value="">Spiel wählen …</option>
        ${others.map((g) => `<option value="${g.id}">${esc(g.name)}${g.date ? ` (${fmtDate(g.date)})` : ''}</option>`).join('')}
      </select>
    </label>` : ''}
    ${used.size ? '<p class="muted">Spieler mit erfassten Aktionen können umbenannt, aber nicht entfernt werden.</p>' : ''}
    <h2>Spiel löschen</h2>
    <button class="danger wide" data-do="deleteGame">🗑 Gesamtes Spiel löschen</button>`;
}

// Anordnung der Ergebnis-Buttons: bestes Ergebnis links, Fehler rechts; null = freier Platz.
const BUTTON_LAYOUT = {
  Annahme: ACTIONS.Annahme,
  Abwehr: ['Abwehrkontakt', null, 'Abwehrfehler'],
  Block: ['Blockpunkt', 'Blockberührung', 'Blockfehler'],
  Zuspiel: ACTIONS.Zuspiel,
  Aufschlag: ['Ass', 'Normal', 'Fehler'],
  Angriff: ['Mit Punktgewinn', 'Angriff Ohne Punkt', 'geblockt', 'Fehler'],
};
const GOOD_RESULTS = ['Perfekt', 'Positiv', 'Blockfrei', 'Fehlerfrei', 'Abwehrkontakt'];
const OUTSIDE_ORDER = ['Abwehr', 'Angriff', 'Block', 'Annahme', 'Aufschlag', 'Zuspiel'];
const CATEGORY_ORDER = {
  Z: ['Zuspiel', 'Abwehr', 'Block', 'Annahme', 'Aufschlag', 'Angriff'],
  L: ['Abwehr', 'Annahme', 'Zuspiel', 'Block', 'Aufschlag', 'Angriff'],
  AA: OUTSIDE_ORDER,
  DA: OUTSIDE_ORDER,
  MB: ['Angriff', 'Block', 'Abwehr', 'Annahme', 'Zuspiel', 'Aufschlag'],
};
const byName = (a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' });

function resultClass(type, result) {
  if ((POINT_RESULTS[type] || []).includes(result) || GOOD_RESULTS.includes(resultLabel(type, result))) return 'good';
  return POINT_ERRORS[type]?.includes(result) ? 'bad' : 'neutral';
}

// true = Punkt für uns, false = für den Gegner, undefined = Ballwechsel läuft weiter.
function pointOutcome({ type, result }) {
  if (POINT_RESULTS[type]?.includes(result)) return true;
  if (POINT_ERRORS[type]?.includes(result)) return false;
}

// Erste Aktion nach unserem Punkt ist der Aufschlag, nach einem Gegnerpunkt die Annahme.
function categoryOrder(set, player) {
  const order = CATEGORY_ORDER[player?.position] ?? Object.keys(BUTTON_LAYOUT);
  const previous = set.points.at(-2);
  if (currentPoint().actions.length || previous?.won === undefined) return order;
  const first = previous.won ? 'Aufschlag' : 'Annahme';
  return [first, ...order.filter((type) => type !== first)];
}

function renderSet(set) {
  const no = game.sets.indexOf(set) + 1;
  const score = fmtScore(scoreProgress([set]).points);
  let html = `<nav><a href="#/g/${game.id}">← Spiel</a><b>Satz ${no}</b><a href="#/g/${game.id}/s/${set.id}/stats">Auswertung</a></nav>`;
  if (set.status === 'closed' || !session.admin) {
    const closed = set.status === 'closed';
    $main.innerHTML = html + `
      <p class="notice">Satz ${closed ? 'beendet' : 'läuft'} · Wir : Gegner <b>${score}</b> · ${closed ? 'schreibgeschützt' : 'nur Ansicht'}</p>
      ${session.admin ? '<button class="wide" data-do="reopen">Satz wieder öffnen</button>' : loginHint}
      <h2>Verlauf</h2>
      ${playedPoints(set).map((p, i) => `<div class="log"><b>Punkt ${i + 1}${p.won === undefined ? '' : p.won ? ' · Wir' : ' · Gegner'}:</b> ${p.actions.map(actionText).join(' · ') || '<span class="muted">keine Aktion</span>'}</div>`).join('')}`;
    return;
  }
  const point = currentPoint();
  html += `<div class="point">Punkt ${set.points.length} · Wir : Gegner <b>${score}</b></div>`;
  if (selected) {
    const player = playerById(selected);
    html += `<div class="panel">
      <div class="panel-head"><b>${esc(player?.name)}</b><button data-do="cancel">Abbrechen</button></div>
      ${categoryOrder(set, player).map((type) => [type, BUTTON_LAYOUT[type]]).map(([type, slots]) => `
        <div class="cat"><span>${type}${type === 'Zuspiel' ? ' · Fehler nur bei direktem Punktverlust' : ''}</span><div class="results" style="grid-template-columns: repeat(${slots.length}, minmax(0, 1fr))">
          ${slots.map((r) => (r ? `<button class="${resultClass(type, r)}" data-do="add" data-type="${type}" data-result="${r}">${resultLabel(type, r).replace(/(Abwehr|Block|Punkt)(?=[a-zäöü])/, '$1&shy;')}</button>` : '<i></i>')).join('')}
        </div></div>`).join('')}
    </div>`;
  } else {
    html += `<div class="players">${[...game.players].sort(byName).map((p) =>
      `<button data-do="select" data-id="${p.id}" class="${p.position ? `pos-${p.position}` : ''}${isMe(p.name) ? ' me' : ''}">${esc(p.name)}</button>`).join('')}</div>`;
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
    <button class="wide" data-do="deleteLastPoint" ${set.points.length > 1 ? '' : 'disabled'}>🗑 Letzten Ballwechsel löschen</button>
    <button class="danger wide" data-do="endSet">Satz beenden</button>`;
  $main.innerHTML = html;
}

// ---------- Auswertung ----------
function statsUrl(set, pid) {
  const r = route();
  const fromMatch = set && r.stats && (r.fromMatch || r.sid !== set.id);
  return `#/g/${game.id}${set ? `/s/${set.id}` : ''}/stats${pid ? `/p/${pid}` : ''}${fromMatch ? '?from=match' : ''}`;
}
const scopeName = (set) => set ? `Satz ${game.sets.indexOf(set) + 1}` : 'Gesamtes Spiel';
const playerLink = (set, p) => `<a href="${statsUrl(set, p.id)}" title="${esc(playerLabel(p))}"><span>${esc(p.name)}</span>${esc(positionSuffix(p))}</a>`;
const displayValue = (v) => v === 0 || v === '0%' ? '.' : v;
const efficiencyLegend = 'Effizienz (Eff%) = (Erfolge − Fehler) / Kontakte. Erfolge sind Punkte, positive oder perfekte Annahmen und fehlerfreie Abwehrkontakte.';
const chartModeKey = () => route().pid ? 'playerStackedCharts' : 'teamStackedCharts';
const stackedCharts = () => localStorage.getItem(chartModeKey()) !== 'false';
const chartLegend = (stacked) => stacked
  ? 'Die Flächen zeigen die bisherigen Anteile je Aktion: Grün = positiv, Grau = neutral, Rot = Fehler. Dunkelgrün ist in pos% enthalten.'
  : 'Die Linien zeigen die bisherigen Quoten ab dem ersten Kontakt. Bei zwei Quoten ist die zweite Linie orange gestrichelt.';
const trendLegend = () => `Die P-F-Linie zeigt die Bilanz aus direkten Punkten minus Fehlern ab 0.
  <span class="chart-legend">${chartLegend(stackedCharts())}</span>`;

function toggleSwitch(id, label, checked) {
  return `<label class="chart-switch no-print">
    ${label}
    <input type="checkbox" role="switch" id="${id}" ${checked ? 'checked' : ''}>
    <span aria-hidden="true"></span>
  </label>`;
}
const chartSwitch = () => toggleSwitch('stackedCharts', 'Gestapelte Diagramme', stackedCharts());

const serveEff = (a) => percentage(a.Ass - a.Fehler, total(a));
const attackCols = {
  tot: total, err: (a) => a.Fehler, blo: (a) => a.geblockt, pt: (a) => a['Mit Punktgewinn'],
  'pt%': (a) => formatPct(attackPointRate(a)),
  'Eff%': (a) => formatPct(attackEff(a)),
};
const reportGroups = [
  ['Punkte', { pt: pointsOf, err: errorsOf, 'P-F': balanceOf }],
  ['Aufschlag', { tot: total, err: (a) => a.Fehler, pt: (a) => a.Ass }],
  ['Annahme', { tot: total, err: (a) => a.Fehler, neu: (a) => a.Neutral, 'prf%': (a) => formatPct(receptionPerfect(a)), 'pos%': (a) => formatPct(receptionPos(a)) }],
  ['Angriff', attackCols],
  ['Abwehr', { tot: total, err: (a) => a.Abwehrfehler, 'pos%': (a) => formatPct(defensePos(a)) }],
  ['Block', { tot: total, err: (a) => a.Blockfehler, pt: (a) => a.Blockpunkt }],
];

function scopeLinks(set) {
  return `<div class="chips">${[null, ...game.sets].map((s) =>
    `<a class="btn" ${s === (set || null) ? 'aria-current="page"' : ''} href="${statsUrl(s)}">${scopeName(s)}</a>`).join('')}</div>`;
}

const byBalance = (a, b) => balanceOf(b.c) - balanceOf(a.c);
const playerRows = (st, link) => st.players.map((p) => ({ ...p, label: link(p), me: isMe(p.name) }));
const tableRow = (r, cells) => `<tr${r.me ? ' class="me"' : ''}><th scope="row">${r.label}</th>${cells}</tr>`;

// `participation`: zusätzliche Spalten zur Teilnahme, z. B. gespielte Sätze.
function reportTable(title, rows, team, { first = 'Spieler', participation } = {}) {
  const groups = participation ? [['Teilnahme', participation], ...reportGroups] : reportGroups;
  const source = (r, type) => ({ Teilnahme: r, Punkte: r.c })[type] ?? r.c[type];
  const row = (r) => tableRow(r, groups.map(([type, cols]) =>
    Object.values(cols).map((fn, i) => `<td${i ? '' : ' class="divider"'}>${displayValue(fn(source(r, type)))}</td>`).join('')).join(''));
  return `<div class="scroll"><table aria-label="${esc(title)}">
    <thead><tr><th>${esc(title)}</th>${groups.map(([name, cols]) =>
      `<th class="divider" colspan="${Object.keys(cols).length}" scope="colgroup">${name}</th>`).join('')}</tr>
    <tr><th>${first}</th>${groups.map(([, cols]) => Object.keys(cols).map((h, i) =>
      `<th scope="col"${i ? '' : ' class="divider"'}>${h}</th>`).join('')).join('')}</tr></thead>
    <tbody>${rows.map(row).join('')}</tbody>
    <tfoot>${row({ ...team, label: 'Ges.', me: false })}</tfoot>
  </table></div>`;
}

function simpleTable(title, cols, rows, team, emptyText) {
  const row = (r) => tableRow(r, Object.values(cols).map((fn) => `<td>${fn(r)}</td>`).join(''));
  const heads = Object.keys(cols);
  return `<div class="scroll"><table aria-label="${title}">
    <thead><tr><th>${title}</th>${heads.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row).join('') || `<tr><td colspan="${heads.length + 1}">${emptyText}</td></tr>`}</tbody>
    ${rows.length ? `<tfoot>${row({ ...team, label: 'Ges.', me: false })}</tfoot>` : ''}
  </table></div>`;
}

const settingCols = {
  tot: (r) => total(r.c.Zuspiel), Blockfrei: (r) => r.c.Zuspiel.Blockfrei, Fehlerfrei: (r) => r.c.Zuspiel.Fehlerfrei,
  err: (r) => r.c.Zuspiel.Fehler,
  'prf%': (r) => formatPct(settingPerfect(r.c.Zuspiel)), 'pos%': (r) => formatPct(settingPos(r.c.Zuspiel)),
  'Zus→Ang': followUpRate('Zuspiel', 'attack'), 'Zus→Pkt.': followUpRate('Zuspiel', 'point'),
};
const settingTable = (rows, team) =>
  simpleTable('Zuspiel', settingCols, rows.filter((r) => total(r.c.Zuspiel)), team, 'Keine Zuspiele erfasst.');

const advancedCols = {
  'Ann→Ang': followUpRate('Annahme', 'attack'), 'Abw→Ang': followUpRate('Abwehr', 'attack'),
  'Abw→Zus': followUpRate('Abwehr', 'set'), 'Ann→Zus': followUpRate('Annahme', 'set'),
};
const advancedLegend = 'Anteil der Annahmen (Ann) bzw. Abwehraktionen (Abw), auf die im selben Ballbesitz ein Zuspiel (Zus) oder Angriff (Ang) der Mannschaft folgt, egal durch welchen Spieler.';
const advancedStats = () => localStorage.getItem('advancedStats') === 'true';

function advancedTable(rows, team) {
  const relevant = rows.filter((r) => total(r.c.Annahme) || total(r.c.Abwehr));
  return simpleTable('Erweitert', advancedCols, relevant, team, 'Keine Annahmen oder Abwehraktionen erfasst.');
}

function advancedSection(rows, team) {
  return `${toggleSwitch('advancedStats', 'Erweiterte Kennzahlen', advancedStats())}
    <div id="advancedTable" ${advancedStats() ? '' : 'hidden'}>
      ${advancedTable(rows, team)}
      <p class="legend">${advancedLegend}</p>
    </div>`;
}

function trendSvg(label, setEnds, [min, max], percent, draw) {
  const last = setEnds.at(-1);
  const step = Math.max(1, Math.ceil((max - min) / 4));
  const low = Math.floor(min / step) * step;
  const high = Math.ceil(max / step) * step;
  const fmt = (v) => percent ? formatPct(v) : v;
  const x = (i) => +(36 + 308 * i / last).toFixed(2);
  const y = (v) => +(118 - 104 * (v - low) / (high - low)).toFixed(2);
  const grid = [];
  if (setEnds.length > 1) {
    setEnds.forEach((end, i) => {
      const start = setEnds[i - 1] ?? 0;
      if (start === end) return;
      const width = x(end) - x(start);
      if (start) grid.push(`<path d="M${x(start)} 14v104" stroke="#475569" stroke-dasharray="3 3"/>`);
      if (width >= 34) grid.push(`<text x="${x(start) + width / 2}" y="10" text-anchor="middle">Satz ${i + 1}</text>`);
    });
  }
  for (let v = low; v <= high; v += step) {
    grid.push(`<path d="M36 ${y(v)}H344" stroke="#64748b" stroke-opacity=".25"/>
      <text x="32" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`);
  }
  const ticks = Math.min(4, last);
  for (let i = 0; i <= ticks; i++) {
    const n = Math.round(last * i / ticks);
    grid.push(`<text x="${x(n)}" y="136" text-anchor="middle">${n}</text>`);
  }
  return `<svg viewBox="0 0 362 162" role="img" aria-label="${label}, ${last} Ballwechsel">
    ${draw(x, y)}${grid.join('')}<text x="190" y="155" text-anchor="middle">Ballwechsel</text>
  </svg>`;
}

function lineChart(title, lines, setEnds, range, percent = false, contacts) {
  const labels = lines.map((line) => line.label);
  const svg = trendSvg(`${title}: ${labels.join(', ')}`, setEnds, range, percent, (x, y) => {
    const zero = range[0] < 0 ? `<path d="M36 ${y(0)}H344" stroke="#475569" stroke-width="1.5"/>` : '';
    const markers = contacts ?? (percent ? [setEnds.at(-1)] : []);
    return zero + lines.map(({ values }, i) => {
      const color = i ? '#b45309' : '#1d4ed8';
      const points = values.map((v, n) => v === null ? '' : `${x(n)},${y(v)}`).join(' ').trim();
      return `<polyline fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"
        ${i ? 'stroke-dasharray="5 3"' : ''} points="${points}"/>
        ${[...markers].map((n) => `<circle cx="${x(n)}" cy="${y(values[n])}" r="3" fill="${color}" stroke="white">
          <title>Ballwechsel ${n}: ${formatPct(values[n])}</title></circle>`).join('')}`;
    }).join('');
  });
  return `<figure class="curve"><figcaption>${title}${labels.map((label) => `<strong>${label}</strong>`).join('')}</figcaption>${svg}</figure>`;
}

function scoreChart({ us, opponent, setEnds, points }) {
  if (!points || us.length === 1) return '';
  return lineChart('Spielstand', [
    { label: `Wir ${points[0]}`, values: us },
    { label: `Gegner ${points[1]}`, values: opponent },
  ], setEnds, [0, Math.max(...points)]);
}

const bandColors = { best: '#127546', good: '#56bf84', neutral: '#c5cbd3', bad: '#f16b66', blocked: '#ba3545' };

function trendBands(type) {
  return BUTTON_LAYOUT[type].filter(Boolean).map((result) => {
    const key = resultLabel(type, result);
    if (key === 'Perfekt' || key === 'Blockfrei') return [key, 'best'];
    if (key === 'geblockt') return [key, 'blocked'];
    return [key, resultClass(type, result)];
  });
}

function stackedChart(type, summary, samples, setEnds, contacts) {
  const end = samples.at(-1);
  const bands = trendBands(type);
  const layers = stackLayers(samples, bands.map(([key]) => key));
  const first = samples.length - layers[0].length;
  // Gerundete Grenzen statt einzelner Anteile ergeben zusammen immer 100 %.
  const edges = layers.map((layer) => {
    const v = layer.at(-1);
    // Beim Aufschlag ist die ausgewiesene Fehlerquote die oberste Fläche.
    return type === 'Aufschlag' ? 100 - Math.round(100 - v) : Math.round(v);
  });
  const share = (i) => edges[i] - (edges[i - 1] ?? 0);
  const swatch = (color) => `<i style="background:${bandColors[color]}"></i>`;
  const legend = bands.map(([key, color], i) => `<span>${swatch(color)}${key} ${share(i)}%</span>`);
  // Annahme: Perfekt ist ein Teil von Positiv und liegt als unterste Fläche innerhalb von pos%.
  const nested = type === 'Annahme';
  if (nested) {
    legend.splice(0, 2,
      `<span><i style="background:linear-gradient(to top, ${bandColors.best} 50%, ${bandColors.good} 50%)"></i>Positiv ${edges[1]}%</span>`,
      `<span>${swatch('best')}davon Perfekt ${share(0)}%</span>`);
  }
  const svg = trendSvg(`${type}: ${summary}`, setEnds, [0, 100], true, (x, y) => {
    let bottom = [`${x(first)},${y(0)}`, `${x(samples.length)},${y(0)}`];
    const areas = layers.map((values, i) => {
      const [key, color] = bands[i];
      if (!end[key]) return '';
      // Die erste Beobachtung füllt ihren Ballwechsel auch bei nur einem Kontakt.
      const top = [values[0], ...values].map((v, j) => `${x(first + j)},${y(v)}`);
      const title = nested && key === 'Positiv'
        ? `Positiv: ${end.Perfekt + end.Positiv} von ${total(end)}, davon Perfekt ${end.Perfekt}`
        : nested && key === 'Perfekt' ? `Perfekt (Teil von Positiv): ${end[key]} von ${total(end)}`
        : `${key}: ${end[key]} von ${total(end)}`;
      const area = `<polygon fill="${bandColors[color]}" points="${top.join(' ')} ${bottom.reverse().join(' ')}">
        <title>${title}</title></polygon>`;
      bottom = top;
      return area;
    });
    const markers = type === 'Annahme' ? [...contacts].map((i) =>
      `<circle cx="${x(i)}" cy="${y(receptionPos(samples[i - 1]))}" r="2.5" fill="#14532d" stroke="white">
        <title>Ballwechsel ${i}: pos% ${formatPct(receptionPos(samples[i - 1]))} · prf% ${formatPct(receptionPerfect(samples[i - 1]))}</title></circle>`).join('') : '';
    return areas.join('') + markers;
  });
  return `<figure class="curve"><figcaption>${type}<strong>${summary}</strong></figcaption>${svg}<div class="curve-key">${legend.join('')}</div></figure>`;
}

const trendRates = {
  Annahme: { 'pos%': receptionPos, 'prf%': receptionPerfect },
  Aufschlag: { 'err%': (a) => percentage(a.Fehler, total(a)) },
  Angriff: { 'pt%': attackPointRate, 'Eff%': attackEff },
  Block: { 'pt%': blockPointRate, 'Eff%': blockEff },
  Abwehr: { 'pos%': defensePos },
  Zuspiel: { 'pos%': settingPos, 'prf%': settingPerfect },
};

const trendCurves = (trend, player) => Object.values(trendCharts(trend, player)).join('');

// Diagramme je Kategorie; ohne Kontakte ein leerer Eintrag.
function trendCharts({ balance, series, counts: c, setEnds, contacts }, player) {
  const stacked = stackedCharts();
  const final = balance.at(-1);
  const pf = lineChart('P-F', [{ label: `${final > 0 ? '+' : ''}${final}`, values: balance }],
    setEnds, [Math.min(-1, ...balance), Math.max(1, ...balance)]);
  const chart = (type, rates) => {
    const n = total(c[type]);
    if (!n || (type === 'Abwehr' && player?.position === 'MB')) return '';
    const prefix = type === 'Aufschlag' ? `${c[type].Fehler}/${n} · ` : '';
    const lines = Object.entries(rates).map(([name, measure]) => ({
      label: `${prefix}${name} ${formatPct(measure(c[type]))}`,
      values: stacked ? null : [null, ...series[type].map(measure)],
    }));
    if (stacked) return stackedChart(type, lines.map((line) => line.label).join(' · '), series[type], setEnds, contacts);
    const low = lines.some((line) => line.values.some((v) => v < 0)) ? -100 : 0;
    return lineChart(type, lines, setEnds, [low, 100], true, type === 'Annahme' && player ? contacts : null);
  };
  return { 'P-F': pf, ...Object.fromEntries(Object.entries(trendRates).map(([type, rates]) => [type, chart(type, rates)])) };
}

function changeChartMode(stacked) {
  localStorage.setItem(chartModeKey(), String(stacked));
  if (route().page) return render();
  $main.querySelector('.chart-legend').textContent = chartLegend(stacked);
  const player = playerById(route().pid);
  for (const panel of $main.querySelectorAll('.curves:not(.pies)')) {
    const sets = panel.dataset.set ? game.sets.filter((s) => s.id === panel.dataset.set) : game.sets;
    const score = player ? '' : scoreChart(scoreProgress(sets));
    panel.innerHTML = score + trendCurves(rallyTrend(sets, player?.id), player);
  }
}

const RADAR_LABELS = [[0, -53], [63, -23], [63, 23], [0, 59], [-63, 23], [-63, -23]];

const POSITION_COLORS = { MB: '#1d4ed8', AA: '#b45309', DA: '#7c3aed', Z: '#15803d', L: '#0891b2', '': '#94a3b8' };
const PLAYER_COLORS = ['#1d4ed8', '#b45309', '#15803d', '#7c3aed', '#be123c', '#0891b2', '#ca8a04', '#4d7c0f', '#c2410c'];

function pieChart(title, slices) {
  const sum = slices.reduce((s, x) => s + x.n, 0);
  const at = (share) => {
    const angle = 2 * Math.PI * share - Math.PI / 2;
    return `${+(45 * Math.cos(angle)).toFixed(2)} ${+(45 * Math.sin(angle)).toFixed(2)}`;
  };
  let before = 0, edge = 0;
  const parts = slices.map(({ label, n, color, me }) => {
    const from = before / sum;
    before += n;
    // Gerundete Grenzen statt einzelner Anteile ergeben zusammen immer 100 %.
    const pct = Math.round(100 * before / sum) - edge;
    edge += pct;
    const tip = `<title>${esc(label)}: ${n} von ${sum} (${pct}%)</title>`;
    const shape = n === sum ? `<circle r="45" fill="${color}">${tip}</circle>`
      : `<path d="M0 0L${at(from)}A45 45 0 ${n / sum > 0.5 ? 1 : 0} 1 ${at(before / sum)}Z" fill="${color}" stroke="white" stroke-width=".8">${tip}</path>`;
    return { shape, key: `<span${me ? ' class="me"' : ''}><i style="background:${color}"></i>${esc(label)} ${n} · ${pct}%</span>` };
  });
  return `<figure class="curve pie"><figcaption>${title}<strong>${sum} Angriffe</strong></figcaption>
    <div class="pie-body"><svg viewBox="-50 -50 100 100" role="img" aria-label="${title}">${parts.map((p) => p.shape).join('')}</svg>
    <div class="curve-key">${parts.map((p) => p.key).join('')}</div></div></figure>`;
}

// Passverteilung: Jeder Angriff zählt als Pass auf den Angreifer, auch ohne erfasstes Zuspiel.
function passCharts(players) {
  const attackers = players.map((p) => ({ ...p, n: total(p.c.Angriff) })).filter((p) => p.n)
    .sort((a, b) => b.n - a.n || byName(a, b));
  if (!attackers.length) return [];
  const byPosition = Object.entries(POSITION_COLORS).map(([code, color]) => ({
    label: code ? POSITIONS[code].name : 'ohne Position', color,
    n: attackers.filter((p) => (p.position ?? '') === code).reduce((s, p) => s + p.n, 0),
  })).filter((s) => s.n);
  const top = attackers.slice(0, attackers.length > PLAYER_COLORS.length ? PLAYER_COLORS.length - 1 : PLAYER_COLORS.length);
  const byPlayer = top.map((p, i) => ({ label: playerLabel(p), n: p.n, color: PLAYER_COLORS[i], me: isMe(p.name) }));
  const rest = attackers.slice(top.length).reduce((s, p) => s + p.n, 0);
  if (rest) byPlayer.push({ label: 'Übrige', n: rest, color: '#94a3b8' });
  return [pieChart('Nach Position', byPosition), pieChart('Nach Spieler', byPlayer)];
}

function passDistribution(players) {
  const pies = passCharts(players).join('');
  return pies && `<section class="team-trends"><h3>Passverteilung</h3><div class="curves pies">${pies}</div></section>`;
}

function radarChart(axes) {
  const r = 46;
  const point = (i, value) => {
    const angle = Math.PI / 3 * i - Math.PI / 2;
    return [r * value / 100 * Math.cos(angle), r * value / 100 * Math.sin(angle)].map((v) => +v.toFixed(1));
  };
  const ring = (value) => axes.map((_, i) => point(i, value).join(',')).join(' ');
  // Achsen ohne Kontakte laufen durch die Mitte, bekommen aber keinen Punkt und behalten „–“.
  const corners = axes.map(([, value], i) => point(i, value ?? 0));
  const measured = corners.filter((_, i) => axes[i][1] !== null);
  const label = ([name, value], i) => {
    const [x, y] = RADAR_LABELS[i];
    return i % 3 ? `<text x="${x}" y="${y - 4}">${name}</text><text x="${x}" y="${y + 8}">(${formatPct(value)})</text>`
      : `<text x="${x}" y="${y}">${name} (${formatPct(value)})</text>`;
  };
  return `<svg viewBox="-88 -65 176 130" role="img" aria-label="Positivität: ${axes.map(([name, value]) => `${name} ${formatPct(value)}`).join(', ')}">
    <g fill="none" stroke="#d1d5db">
      ${[25, 50, 75].map((v) => `<polygon points="${ring(v)}"/>`).join('')}
      ${axes.map((_, i) => `<path d="M0 0L${point(i, 100).join(' ')}"/>`).join('')}
    </g>
    <polygon fill="none" stroke="#bbb" stroke-width="1.5" points="${ring(100)}"/>
    <g class="ticks">${[25, 50, 75].map((v) => `<text x="2" y="${point(0, v)[1] + 2}">${v}</text>`).join('')}</g>
    ${measured.length ? `<polygon class="area" points="${corners.map((p) => p.join(',')).join(' ')}"/>` : ''}
    ${measured.map(([x, y]) => `<circle class="dot" cx="${x}" cy="${y}" r="2"/>`).join('')}
    ${axes.map(label).join('')}
  </svg>`;
}

const charts = (c, hideEmpty) => qualityCharts(c, hideEmpty).join('');

function qualityCharts(c, hideEmpty = false) {
  const axes = [
    ['Ang', attackPos(c.Angriff)], ['Auf', servePos(c.Aufschlag)], ['Ann', receptionPos(c.Annahme)],
    ['Abw', defensePos(c.Abwehr)], ['Blo', blockPos(c.Block)], ['Zus', settingPos(c.Zuspiel)],
  ];
  const eff = {
    Ang: attackEff(c.Angriff), Auf: serveEff(c.Aufschlag),
    Ann: receptionEff(c.Annahme), Abw: defenseEff(c.Abwehr),
    Blo: blockEff(c.Block), Zus: null,
  };
  const positivity = `<figure><div class="plot positivity">${radarChart(axes)}</div><figcaption>Positivität</figcaption></figure>`;
  const efficiency = `<figure><div class="plot efficiency">${Object.entries(eff).map(([type, value]) => {
      const n = value ?? 0;
      return `<div><span>${formatPct(value)}</span><div class="axis"><i style="height:${Math.abs(n) / 2}%;${n < 0 ? 'top:50%;background:#d83a32' : 'bottom:50%'}"></i></div>${type}</div>`;
    }).join('')}</div><figcaption>Effizienz</figcaption></figure>`;
  const hasValue = (values) => !hideEmpty || values.some((v) => v !== null);
  return [hasValue(axes.map(([, value]) => value)) ? positivity : '', hasValue(Object.values(eff)) ? efficiency : ''];
}

function scoreCard(counts, player) {
  const level = SCORE_LEVELS[scoreLevel()];
  const position = player && POSITIONS[player.position];
  const focus = player ? position?.focus : TEAM_FOCUS;
  const score = matchScore(counts, level, focus);
  if (score === null) return '';
  const title = player ? 'Spieler-Score' : 'Spiel-Score';
  const subtitle = player ? (position?.name ?? 'Ohne Position') : 'Mannschaft';
  const contacts = actionCount(counts);
  const arc = 'M10 62 A52 52 0 0 1 114 62';
  return `<div class="score-card">
    <svg class="gauge" viewBox="0 0 124 78" role="meter" aria-label="${title}"
         aria-valuemin="1" aria-valuemax="100" aria-valuenow="${score}">
      <path d="${arc}" stroke="#dbe3ef"/>
      <path d="${arc}" stroke="#1d4ed8" pathLength="100" stroke-dasharray="${score} 100"/>
      <line x1="62" y1="3" x2="62" y2="17" stroke="#475569" stroke-width="2"/>
      <text x="62" y="54">${score}</text><text class="scale" x="62" y="71">von 100</text>
    </svg>
    <div>
      <strong>${title} · ${subtitle}</strong>
      <div class="legend">${focus ? `Doppelt gewichtet: <b>${Object.keys(focus).join(', ')}</b>. Alle anderen Kontakte zählen einfach.` : 'Alle Kontakte zählen einfach.'}</div>
      <div class="legend">${level.name} · 50 = Richtwert${contacts < 5 ? ' · Wenige Kontakte' : ''}</div>
      <details class="legend no-print">
        <summary>Wie wird bewertet?</summary>
        <p>Jede erfasste Aktion zählt. Unvollständige Erfassung kann den Score verzerren.</p>
        <p>Volle Wertung für Punkte, perfekte Annahmen, Abwehrkontakte sowie blockfreie und fehlerfreie Zuspiele.
          Halbe Wertung für normale Aufschläge, positive Annahmen, Blockberührungen und Angriffe ohne Punkt.
          Neutrale Annahmen, Fehler und geblockte Angriffe erhalten keine Wertungspunkte.</p>
        <p>Eigenes Modell, kein Spielstand. 50 entspricht dem Vergleichswert für die erfassten Aktionen.
          Unter fünf Kontakten wird der Ausschlag gedämpft. Basis: Männer-VNL 2025 und eine Studie zur Zuspielqualität.
          Das gewählte Niveau nutzt ${Math.round(100 * level.factor)} % der Referenz. Die Abstufungen sind Schätzungen, keine Liganormen.
          Das Niveau lässt sich in der <a href="#/g/${game.id}">Spielansicht</a> ändern.</p>
      </details>
    </div>
  </div>`;
}

const participationLegend = '<b>Sätze</b> = Sätze mit mindestens einer erfassten Aktion des Spielers. Reine Einsätze ohne Aktion werden nicht erfasst.';

function renderStats(set) {
  const base = `#/g/${game.id}`;
  const scope = scopeName(set);
  const back = !set ? base : route().fromMatch ? statsUrl() : `${base}/s/${set.id}`;
  const hasData = hasActions(game, set) || scoreProgress(set ? [set] : game.sets).us.length > 1;
  $main.innerHTML = `<nav><a href="${back}">← Zurück</a>
    ${hasData ? `<button data-do="pdf" data-name="${esc(`${game.name} ${scope}`)}">Als PDF exportieren</button>` : ''}</nav>
    ${scopeLinks(set)}
    ${matchReport(set)}
    ${hasActions(game, set) ? statsLegend(!set) : ''}`;
}

// `full`: Fassung für den Gesamtbericht, immer mit erweiterten Kennzahlen und ohne Schalter.
function matchReport(set, full = false) {
  const sets = set ? [set] : game.sets;
  const st = computeStats(game.players, sets);
  const rows = playerRows(st, (p) => playerLink(set, p));
  const score = scoreProgress(sets);
  const scorePlot = scoreChart(score);
  const scope = scopeName(set);
  let html = `<header><div><h1>${set ? scope : esc(game.name)}</h1>
      <dl>${set ? `<dt>Spiel</dt><dd>${esc(game.name)}</dd>` : ''}
        <dt>Datum</dt><dd>${fmtDate(game.date) || '–'}</dd>
        <dt>Punkte (Wir : Gegner)</dt><dd><b>${fmtScore(score.points)}</b></dd>
        ${set ? '' : `<dt>Gewonnene Sätze</dt><dd>${fmtScore(score.setsWon)}</dd>`}
        <dt>Ballwechsel</dt><dd>${st.rallies}</dd><dt>Aktionen</dt><dd>${st.actions}</dd></dl></div>
      ${set ? '' : `<div class="scroll"><table><thead><tr><th>Satz</th><th>Wir : Gegner</th><th>Ballwechsel</th><th>Aktionen</th></tr></thead>
        <tbody>${game.sets.map((s, i) => `<tr><th><a href="${statsUrl(s)}">SATZ ${i + 1}</a></th>
        <td>${fmtScore(score.results[i])}</td><td>${playedPoints(s).length}</td>
        <td>${s.points.reduce((n, p) => n + p.actions.length, 0)}</td></tr>`).join('')}</tbody></table></div>`}
    </header>
    ${score.points ? '' : '<p class="muted">Spielstand unbekannt: Für frühere Ballwechsel fehlen Punktgewinner.</p>'}`;
  html += st.actions ? `
    ${set ? '' : scoreCard(st.team.c)}
    ${full ? '' : '<p class="muted no-print">Namen antippen für den Spielerverlauf. Weitere Spalten durch seitliches Scrollen.</p>'}
    ${reportTable(scope, [...rows].sort(byBalance), st.team, set ? {} : { participation: { Sätze: (r) => r.sets } })}
    <div class="breakdown">${settingTable(rows, st.team)}${charts(st.team.c)}</div>
    ${full ? advancedTable(rows, st.team) : advancedSection(rows, st.team)}` : '<p>Noch keine Aktionen erfasst.</p>';
  if (st.actions || scorePlot) html += `
    <details class="metrics" open><summary>Weitere Kennzahlen</summary>
      ${st.actions && !full ? chartSwitch() : ''}
      <p class="legend">${scorePlot ? `Der Spielstand zählt ab ${set ? 'Satzbeginn' : 'Spielbeginn'} nur entschiedene Ballwechsel.` : ''}
        ${st.actions ? trendLegend() : ''}
        ${sets.length > 1 ? 'Gestrichelte senkrechte Linien markieren die Satzgrenzen.' : ''}</p>
      <section class="team-trends"><h3>${scope}</h3><div class="curves" data-set="${set?.id ?? ''}">
        ${scorePlot}${st.actions ? trendCurves(rallyTrend(sets)) : ''}
      </div></section>
      ${passDistribution(st.players)}
    </details>`;
  return html;
}

function statsLegend(participation) {
  return `<h2>Legende</h2><ul class="legend">
      <li><b>tot</b> = Gesamtzahl · <b>pt</b> = Punkte (Ass, Angriffspunkt, Blockpunkt) · <b>err</b> = Fehler · <b>P-F</b> = Punkte − Fehler. Kein Spielstand.</li>
      <li><b>blo</b> = geblockt. Zählt bei Punkte als Fehler, im Angriff separat von err. <b>pt%</b> = pt / tot.</li>
      <li>${efficiencyLegend}</li>
      <li><b>Annahme:</b> neu = neutral · prf% = perfekt / tot · pos% = (perfekt + positiv) / tot. <b>.</b> = Null · <b>–</b> = nicht erfasst oder nicht berechenbar. Prozente gerundet.</li>
      <li><b>Abwehr:</b> pos% = (tot − err) / tot.</li>
      <li><b>Zuspiel:</b> prf% = blockfrei / tot · pos% = (blockfrei + fehlerfrei) / tot. Fehler = direkter Punktverlust allein durch das Zuspiel. Zus→Ang = Anteil der Zuspiele, auf die direkt ein Angriff folgt · Zus→Pkt. = Anteil, bei dem dieser Angriff punktet.</li>
      ${participation ? `<li>${participationLegend}</li>` : ''}
      <li><b>Passverteilung:</b> Anteil der Angriffe nach Position und nach Spieler. Jeder Angriff zählt als Pass auf den Angreifer, auch ohne erfasstes Zuspiel. Die Position ist die aktuell beim Spieler eingetragene.</li>
    </ul>`;
}

function playerOverview(set, player) {
  const trend = rallyTrend(set ? [set] : game.sets, player.id);
  const c = trend.counts;
  const actions = actionCount(c);
  if (!actions) return '<p class="muted">Keine Aktionen in diesem Spiel.</p>';
  return `${set ? '' : scoreCard(c, player)}
  <div class="breakdown player-summary">
    <dl>
      <dt>Ballwechsel</dt><dd>${trend.setEnds.at(-1)}</dd>
      <dt>Aktionen</dt><dd>${actions}</dd>
      <dt>Punkte (pt)</dt><dd>${pointsOf(c)}</dd>
      <dt>Fehler (err)</dt><dd>${errorsOf(c)}</dd>
      <dt>P-F</dt><dd>${balanceOf(c)}</dd>
    </dl>
    ${charts(c, true)}
  </div><div class="curves" data-set="${set?.id ?? ''}">${trendCurves(trend, player)}</div>`;
}

function playerIntervals(groups, max) {
  const interval = (g) => `<details class="interval">
    <summary><b>${g.start === g.end ? g.start : `${g.start}–${g.end}`}</b>
      <span class="bars" aria-hidden="true"><i style="width:${100 * g.pt / max}%"></i><i style="width:${100 * g.err / max}%"></i></span>
      <span>${g.pt}</span><span>${g.err}</span><span>${g.events.length}</span><span>${pct(g.err, g.events.length)}</span>
    </summary>
    ${g.events.map(({ number, action }) => `<div class="log ${resultClass(action.type, action.result)}">Ballwechsel ${number} · ${action.type}: ${resultLabel(action.type, action.result)}</div>`).join('') || '<p class="muted">Keine Aktion in diesem Abschnitt.</p>'}
  </details>`;
  return `<div class="trend">
    <p class="muted">Je fünf Ballwechsel antippen für einzelne Aktionen.</p>
    <p class="legend"><b class="pt-key">pt = Punkte</b> · <b class="err-key">err = Fehler inkl. Zuspielfehler</b> · tot = Aktionen · err% = err / tot.</p>
    <div class="trend-head"><span>Ballwechsel</span><span>pt</span><span>err</span><span>tot</span><span>err%</span></div>
    ${groups.map(interval).join('')}
  </div>`;
}

function renderPlayerTrend(sourceSet, pid) {
  const player = playerById(pid);
  const back = `<nav><a href="${statsUrl(sourceSet)}">← Auswertung</a></nav>`;
  if (!player) {
    $main.innerHTML = back + '<p class="error">Spieler nicht gefunden.</p>';
    return;
  }
  const sections = game.sets.map((set) => ({ set, groups: playerTrend(set, pid) }));
  const max = Math.max(1, ...sections.flatMap(({ groups }) => groups.map((g) => g.events.length)));
  $main.innerHTML = `${back}<h1>${markName(player.name)}${positionSuffix(player)} · Verlauf</h1><p>${esc(game.name)}</p>
    ${sections.some(({ groups }) => groups.some((g) => g.events.length)) ? chartSwitch() : ''}
    <section>
      <h2>Gesamtes Spiel</h2>
      <p class="legend">Die Diagramme zählen ab Spielbeginn, im aufgeklappten Satz ab Satzbeginn. Annahmen sind markiert.
        ${trendLegend()}
        Bei Angriff und Block: pt% = Punktquote. ${efficiencyLegend}</p>
      ${playerOverview(null, player)}
    </section>
    <h2>Einzelne Sätze</h2>
    ${sections.map(({ set, groups }) => `<details class="player-set">
      <summary>${scopeName(set)}</summary>
      ${groups.some((g) => g.events.length)
        ? playerOverview(set, player) + playerIntervals(groups, max)
        : '<p class="muted">Keine Aktionen in diesem Satz.</p>'}
    </details>`).join('')}`;
}

// ---------- Spielübergreifende Ansichten ----------
const homeLink = '<nav><a href="#/">← Übersicht</a></nav>';
const gameTitle = (g) => `<span class="game-name">${esc(g.name)}</span>${g.date ? `<small>${fmtDate(g.date)}</small>` : ''}`;
const hasActions = (g, set) => (set ? [set] : g.sets).some((s) => s.points.some((p) => p.actions.length));
const playableGames = () => allGames.filter((g) => hasActions(g) || scoreProgress(g.sets).us.length > 1);
const participationCols = { Spiele: (r) => r.games, Sätze: (r) => r.sets };

function renderAllPlayers(player) {
  if (player) return renderPerson(player, '<nav><a href="#/players">← Alle Spieler</a></nav>');
  const st = cumulativeStats(allGames);
  $main.innerHTML = `${homeLink}<h1>Alle Spieler</h1>
    ${st.actions ? `<p class="muted">Summen über ${st.team.games} ${st.team.games === 1 ? 'Spiel' : 'Spiele'} mit ${st.team.sets} ${st.team.sets === 1 ? 'Satz' : 'Sätzen'}. Namen antippen für die Werte je Spiel.</p>
    ${allPlayersReport(st)}
    <p class="legend">${participationLegend} ${mergeLegend}</p>`
    : '<p>Noch keine Aktionen erfasst.</p>'}`;
}

const mergeLegend = 'Spieler werden über ihren Namen zusammengeführt. Unterschiedliche Schreibweisen gelten als verschiedene Spieler.';

function allPlayersReport(st, full = false) {
  const rows = playerRows(st, (p) => `<a href="#/players/${encodeURIComponent(p.id)}" title="${esc(playerLabel(p))}"><span>${esc(p.name)}</span>${positionSuffix(p)}</a>`);
  return `${reportTable('Alle Spiele', [...rows].sort(byBalance), st.team, { participation: participationCols })}
    <div class="breakdown">${settingTable(rows, st.team)}${charts(st.team.c)}</div>
    ${full ? advancedTable(rows, st.team) : advancedSection(rows, st.team)}`;
}

function renderMe() {
  if (session.name) return renderPerson(encodeURIComponent(nameKey(session.name)), homeLink, session.name);
  $main.innerHTML = `${homeLink}<h1>Meine Stats</h1>
    <p>Trage zuerst deinen Namen ein, so wie er in den Spielen steht.</p><a class="btn primary" href="#/settings">Zu den Einstellungen</a>`;
}

// `id` ist der URL-kodierte Namensschlüssel, damit fehlerhafte Adressen nicht dekodiert werden müssen.
function renderPerson(id, nav, name = 'Spieler') {
  const find = (st) => st.players.find((p) => encodeURIComponent(p.id) === id);
  const sum = find(cumulativeStats(allGames));
  if (!sum?.sets) {
    $main.innerHTML = `${nav}<h1>${markName(sum?.name ?? name)}</h1><p>Für diesen Namen sind noch keine Aktionen erfasst.</p>
      <p class="muted">Der Name muss so geschrieben sein wie in den Spielen. Ändern in den <a href="#/settings">Einstellungen</a>.</p>`;
    return;
  }
  const rows = allGames.map((g) => {
    const row = find(cumulativeStats([g]));
    const pid = row && g.players.find((p) => nameKey(p.name) === row.id).id;
    return { ...row, label: `<a href="#/g/${g.id}/stats/p/${pid}" title="${esc(g.name)}">${gameTitle(g)}</a>` };
  }).filter((r) => r.sets);
  $main.innerHTML = `${nav}<h1>${markName(sum.name)}${positionSuffix(sum)} · Alle Spiele</h1>
    <div class="breakdown player-summary">
      <dl>
        <dt>Spiele</dt><dd>${sum.games}</dd><dt>Sätze</dt><dd>${sum.sets}</dd>
        <dt>Aktionen</dt><dd>${actionCount(sum.c)}</dd>
        <dt>Punkte (pt)</dt><dd>${pointsOf(sum.c)}</dd><dt>Fehler (err)</dt><dd>${errorsOf(sum.c)}</dd>
        <dt>P-F</dt><dd>${balanceOf(sum.c)}</dd>
      </dl>
      ${charts(sum.c, true)}
    </div>
    <p class="muted">Spiel antippen für den Verlauf mit allen Diagrammen.</p>
    ${reportTable('Je Spiel', rows, sum, { first: 'Spiel', participation: { Sätze: (r) => r.sets } })}
    <h2>Zuspiel</h2>${settingTable(rows, sum)}
    ${advancedSection(rows, sum)}
    <p class="legend">${participationLegend}</p>`;
}

const COMPARE_CHARTS = ['Positivität', 'Effizienz', 'Spielstand', 'P-F', ...Object.keys(trendRates),
  'Passverteilung nach Position', 'Passverteilung nach Spieler'];

function gameCharts(g) {
  const st = computeStats(g.players, g.sets);
  const result = { Spielstand: scoreChart(scoreProgress(g.sets)) };
  if (!st.actions) return result;
  [result.Positivität, result.Effizienz] = qualityCharts(st.team.c);
  Object.assign(result, trendCharts(rallyTrend(g.sets)));
  [result['Passverteilung nach Position'], result['Passverteilung nach Spieler']] = passCharts(st.players);
  return result;
}

// Eine Spalte je Spiel, eine Zeile je Diagramm: So stehen gleiche Diagramme immer nebeneinander.
function comparisonGrid(list) {
  const columns = list.map(gameCharts);
  return `<div class="compare" style="--games:${list.length}" tabindex="0" role="region" aria-label="Diagramme im Vergleich">
    ${list.map((g) => `<a class="compare-head" href="#/g/${g.id}/stats">${gameTitle(g)}</a>`).join('')}
    ${COMPARE_CHARTS.filter((key) => columns.some((c) => c[key])).map((key) =>
      columns.map((c) => c[key] || `<p class="compare-empty">${key}: keine Daten</p>`).join('')).join('')}
  </div>`;
}

function renderCompare(a, b) {
  const all = a === 'all';
  const playable = playableGames();
  const head = `${homeLink}<h1>Spiele vergleichen</h1><div class="chips">
    <a class="btn" href="#/compare" ${all ? '' : 'aria-current="page"'}>Zwei Spiele</a>
    <a class="btn" href="#/compare/all" ${all ? 'aria-current="page"' : ''}>Alle Spiele</a></div>`;
  if (playable.length < (all ? 1 : 2)) {
    $main.innerHTML = `${head}<p>Dafür ${all ? 'ist noch kein Spiel' : 'sind mindestens zwei Spiele'} mit erfassten Daten nötig.</p>`;
    return;
  }
  const chartInfo = `<h2>Diagramme</h2>${chartSwitch()}<p class="legend">${trendLegend()} Gestrichelte senkrechte Linien markieren die Satzgrenzen. Seitlich scrollen für weitere Spiele.</p>`;
  if (!all) {
    const first = playable.find((g) => g.id === a) ?? playable[0];
    const second = playable.find((g) => g.id === b) ?? playable.find((g) => g !== first);
    const select = (key, label, current) => `<label class="score-level">${label}<select data-compare="${key}">
      ${playable.map((g) => `<option value="${g.id}" ${g === current ? 'selected' : ''}>${esc(g.name)}${g.date ? ` (${fmtDate(g.date)})` : ''}</option>`).join('')}
    </select></label>`;
    $main.innerHTML = `${head}<div class="grid2">${select('a', 'Spiel links', first)}${select('b', 'Spiel rechts', second)}</div>
      ${chartInfo}${comparisonGrid([first, second])}`;
    return;
  }
  $main.innerHTML = `${head}<p class="muted">Neuestes Spiel zuerst. Spiele ohne erfasste Daten fehlen.</p>
    ${allGamesReport(playable)}
    ${chartInfo}${comparisonGrid(playable)}`;
}

function allGamesReport(list, full = false) {
  const { team } = cumulativeStats(list);
  const rows = list.map((g) => ({
    ...cumulativeStats([g]).team, label: `<a href="#/g/${g.id}/stats" title="${esc(g.name)}">${gameTitle(g)}</a>`,
  }));
  return `${reportTable('Mannschaft', rows, team, { first: 'Spiel', participation: { Sätze: (r) => r.sets } })}
    <h2>Zuspiel</h2>${settingTable(rows, team)}
    ${full ? `<h2>Erweiterte Kennzahlen</h2>${advancedTable(rows, team)}` : advancedSection(rows, team)}`;
}

// Die Spielauswertung arbeitet mit dem geöffneten Spiel, deshalb wird es hier kurz gesetzt.
function fullMatchReport(g) {
  const before = game;
  game = g;
  try {
    return matchReport(null, true);
  } finally {
    game = before;
  }
}

function renderFullReport() {
  const list = playableGames();
  const back = '<a href="#/settings">← Einstellungen</a>';
  if (!list.length) {
    $main.innerHTML = `<nav>${back}</nav><h1>Gesamtbericht</h1><p>Noch keine Daten erfasst.</p>`;
    return;
  }
  const st = cumulativeStats(list);
  const today = new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  $main.innerHTML = `<nav>${back}<button data-do="pdf" data-name="Volleyball Gesamtbericht ${today}">Als PDF exportieren</button></nav>
    ${chartSwitch()}
    <h1>Gesamtbericht</h1>
    <p class="muted">Stand ${today} · Spiele: ${list.length} · Sätze: ${st.team.sets} · Aktionen: ${st.actions}</p>
    ${st.actions ? `<h2>Alle Spieler</h2>${allPlayersReport(st, true)}` : ''}
    <section class="report-part"><h1>Alle Spiele</h1>${allGamesReport(list, true)}</section>
    ${list.map((g) => `<section class="report-part">${fullMatchReport(g)}</section>`).join('')}
    <section class="report-part">${statsLegend(true)}
      <ul class="legend"><li><b>Erweitert:</b> ${advancedLegend}</li><li>${mergeLegend}</li></ul></section>`;
}

function renderSettings() {
  const names = cumulativeStats(allGames).players.sort(byName);
  const known = names.some((p) => isMe(p.name));
  $main.innerHTML = `${homeLink}<h1>Einstellungen</h1>
    <h2>Mein Name</h2>
    <form id="myName" class="stack">
      <input name="name" list="knownNames" value="${esc(session.name)}" maxlength="40" placeholder="Name wie in den Spielen" aria-label="Mein Name" autocomplete="off">
      <datalist id="knownNames">${names.map((p) => `<option value="${esc(p.name)}">`).join('')}</datalist>
      <button class="primary">Name speichern</button>
    </form>
    <p class="muted">${!session.name ? 'Dein Name wird überall hervorgehoben und für „Meine Stats“ verwendet. Er wird nur als Cookie in diesem Browser gespeichert.'
      : `Gespeichert: ${markName(session.name)}${known ? '' : ' · Dieser Name kommt noch in keinem Spiel vor.'} Zum Entfernen das Feld leeren und speichern.`}</p>
    <h2>Gesamtbericht</h2>
    <p class="muted">Alle Spieler und alle Spiele mit allgemeinen und erweiterten Kennzahlen sowie allen Diagrammen je Spiel in einer PDF-Datei.</p>
    ${playableGames().length ? '<button class="wide" data-do="fullReport">Gesamtbericht als PDF exportieren</button>' : '<p>Noch keine Daten erfasst.</p>'}
    <h2>Admin</h2>
    ${session.admin ? '<p>Angemeldet. Du kannst Spiele bearbeiten.</p><button data-do="logout">Abmelden</button>' : `<form id="login" class="stack">
      <input name="username" placeholder="Benutzername" aria-label="Benutzername" autocomplete="username" autocapitalize="none" required>
      <input name="password" type="password" placeholder="Passwort" aria-label="Passwort" autocomplete="current-password" required>
      <button class="primary">Anmelden</button>
    </form>`}`;
}

const pages = { me: renderMe, players: renderAllPlayers, compare: renderCompare, settings: renderSettings, report: renderFullReport };

async function changeSession(url, body) {
  const view = navigationId;
  try {
    Object.assign(session, await api('POST', url, body));
  } catch (e) {
    return alert(e.message);
  }
  if (view === navigationId) render();
}

// Ohne `won` fragt der Dialog nach dem Gewinner. Mit `won` folgt der Gewinner aus der letzten Aktion.
function askPointWinner(endSet, won) {
  const set = currentSet();
  const point = currentPoint();
  const canSkip = endSet && set.points.length > 1 && point.won === undefined && !point.actions.length;
  const dialog = document.createElement('dialog');
  dialog.className = 'winner-dialog';
  dialog.setAttribute('aria-labelledby', 'winner-title');
  dialog.innerHTML = won === undefined ? `<form method="dialog">
    <div class="muted">${scopeName(set)}${endSet ? ' beenden' : ''} · Punkt ${set.points.length}</div>
    <h2 id="winner-title">Punkt gewonnen?</h2>
    ${point.won === undefined ? '' : `<p>Bisher gewertet für: ${point.won ? 'Wir' : 'Gegner'}</p>`}
    <div class="grid2"><button class="good" value="yes">Ja</button><button class="bad" value="no">Nein</button></div>
    ${canSkip ? '<button class="wide" value="skip">Ohne weiteren Punkt beenden</button>' : ''}
    <button class="wide" value="cancel">Abbrechen</button>
  </form>` : `<form method="dialog">
    <div class="muted">${scopeName(set)} · Punkt ${set.points.length}</div>
    <h2 id="winner-title">Punkt vorbei?</h2>
    <p>${actionText(point.actions.at(-1))}<br>→ Punkt für <b>${won ? 'Wir' : 'Gegner'}</b></p>
    <button class="wide big ${won ? 'good' : 'bad'}" value="${won ? 'yes' : 'no'}">Ja, nächster Punkt</button>
    <button class="wide" value="cancel">Nein, weiter erfassen</button>
  </form>`;
  dialog.addEventListener('click', (e) => {
    // Der zweite Tipp auf „Nächster Punkt“ kann schon auf einem Ja/Nein-Button landen.
    if (e.detail > 1) e.preventDefault();
  });
  dialog.addEventListener('close', async () => {
    dialog.remove();
    const choice = dialog.returnValue;
    if (!choice || choice === 'cancel' || !game || currentSet() !== set) return;
    selected = null;
    if (!endSet) lastNextPoint = Date.now();
    if (await update((g) => {
      const draft = currentSet(g);
      if (choice === 'skip') draft.points.pop();
      else currentPoint(g).won = choice === 'yes';
      if (endSet) draft.status = 'closed';
      else draft.points.push({ id: uid(), actions: [] });
    })) window.scrollTo(0, 0);
  });
  $main.append(dialog);
  dialog.showModal();
}

// ---------- Ereignisse ----------
const actions = {
  renameGame() {
    renderGame(true);
    const input = document.getElementById('gameName');
    input.focus();
    input.select();
  },
  async newSet() {
    const set = { id: uid(), status: 'open', points: [{ id: uid(), actions: [] }] };
    if (await update((g) => g.sets.push(set))) location.hash = `#/g/${game.id}/s/${set.id}`;
  },
  deleteSet({ id }) {
    const no = game.sets.findIndex((s) => s.id === id) + 1;
    if (!confirm(`Satz ${no} löschen? Er wird nirgends mehr angezeigt oder gezählt. Spätere Sätze rücken in der Nummerierung nach.`)) return;
    save('DELETE', `/api/games/${game.id}/sets/${id}`, { rev: game.rev });
  },
  async deleteGame() {
    const sets = game.sets.length;
    if (!confirm(`Gesamtes Spiel „${game.name}“ mit ${sets} ${sets === 1 ? 'Satz' : 'Sätzen'} löschen? Es wird nirgends mehr angezeigt und zählt in keiner Statistik mehr.`)) return;
    if (await save('DELETE', `/api/games/${game.id}`, { rev: game.rev })) location.hash = '#/';
  },
  logout() { changeSession('/api/logout', {}); },
  removePlayer({ id }) {
    update((g) => { g.players = g.players.filter((p) => p.id !== id); });
  },
  position({ id }, button) {
    const pressed = button.getAttribute('aria-pressed') !== 'true';
    for (const option of button.parentElement.children) {
      option.setAttribute('aria-pressed', pressed && option === button);
    }
    if (id) update((g) => { playerById(id, g).position = pressed ? button.value : ''; });
  },
  select({ id }) { selected = id; render(); },
  cancel() { selected = null; render(); },
  async add({ type, result }) {
    const pointId = currentPoint().id;
    const action = { id: uid(), player: selected, type, result, ts: Date.now() };
    selected = null;
    redo[pointId] = [];
    if (!(await update((g) => currentPoint(g).actions.push(action)))) return;
    const won = pointOutcome(action);
    if (won !== undefined && currentPoint().actions.at(-1)?.id === action.id) askPointWinner(false, won);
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
  nextPoint() {
    if (Date.now() - lastNextPoint < 1000) return; // Doppeltipp auch nach schnellem Speichern ignorieren
    askPointWinner(false);
  },
  endSet() {
    askPointWinner(true);
  },
  // Entfernt den zuletzt abgeschlossenen Ballwechsel; der laufende Punkt bleibt erhalten.
  async deleteLastPoint() {
    const set = currentSet();
    if (set.points.length < 2) return;
    const last = set.points[set.points.length - 2];
    const no = set.points.length - 1;
    const summary = [
      last.won === undefined ? '' : last.won ? 'Punkt für Wir' : 'Punkt für Gegner',
      last.actions.map((a) => `${playerById(a.player)?.name ?? '?'} – ${a.type}: ${resultLabel(a.type, a.result)}`).join('\n'),
    ].filter(Boolean).join('\n');
    if (!confirm(`Ballwechsel ${no} löschen?${summary ? `\n\n${summary}` : ''}`)) return;
    if (await update((g) => {
      const draft = currentSet(g);
      draft.points = draft.points.filter((p) => p.id !== last.id);
    })) delete redo[last.id];
  },
  // Ohne Umweg über `hashchange`, damit der Druckdialog noch zum Antippen gehört (nötig für Safari).
  fullReport() {
    history.pushState(null, '', '#/report');
    render();
    window.scrollTo(0, 0);
    $main.querySelector('[data-do="pdf"]').click();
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
  if (el && !el.disabled && !busy) actions[el.dataset.do](el.dataset, el);
});

document.addEventListener('submit', async (e) => {
  if (e.target.method === 'dialog') return;
  e.preventDefault();
  const form = new FormData(e.target);
  if (e.target.id === 'myName') return changeSession('/api/name', { name: form.get('name') });
  if (e.target.id === 'login') return changeSession('/api/login', Object.fromEntries(form));
  const name = form.get('name').trim();
  if (!name || busy) return;
  if (e.target.id === 'newGame') {
    game = { id: uid(), rev: 0, name, date: e.target.date.value, players: [], sets: [] };
    if (await update(() => {})) location.hash = `#/g/${game.id}`;
  } else if (e.target.id === 'renameGame') {
    if (name === game.name) return render();
    await update((g) => { g.name = name; });
  } else if (e.target.id === 'addPlayer') {
    const position = e.target.querySelector('.positions [aria-pressed="true"]')?.value ?? '';
    if (await update((g) => g.players.push({ id: uid(), name, position }))) document.querySelector('#addPlayer input').focus();
  }
});

// Übernimmt Namen und Positionen; Spieler mit bereits vorhandenem Namen werden übersprungen.
async function copyPlayers(gid) {
  if (!gid || busy) return;
  const view = navigationId;
  let source;
  try {
    source = await api('GET', `/api/games/${gid}`);
  } catch (e) {
    alert(e.message);
    return render();
  }
  if (view !== navigationId) return;
  const known = new Set(game.players.map((p) => nameKey(p.name)));
  const copies = source.players.filter((p) => !known.has(nameKey(p.name)))
    .map((p) => ({ id: uid(), name: p.name, position: p.position ?? '' }));
  if (!copies.length) {
    alert('Alle Spieler dieses Spiels sind bereits vorhanden.');
    return render();
  }
  update((g) => g.players.push(...copies));
}

document.addEventListener('change', (e) => {
  if (e.target.id === 'stackedCharts') return changeChartMode(e.target.checked);
  if (e.target.id === 'advancedStats') {
    localStorage.setItem('advancedStats', String(e.target.checked));
    document.getElementById('advancedTable').hidden = !e.target.checked;
    return;
  }
  if (e.target.dataset.compare) {
    const [a, b] = $main.querySelectorAll('[data-compare]');
    // Dasselbe Spiel auf beiden Seiten gewählt: Seiten tauschen.
    if (a.value === b.value) (e.target === a ? b : a).value = e.target.querySelector('[selected]').value;
    location.hash = `#/compare/${a.value}/${b.value}`;
    return;
  }
  if (e.target.id === 'scoreLevel') return update((g) => { g.scoreLevel = e.target.value; });
  if (e.target.id === 'copyPlayers') return copyPlayers(e.target.value);
  const id = e.target.dataset.rename;
  if (!id) return;
  const name = e.target.value.trim();
  if (name) update((g) => { playerById(id, g).name = name; });
  else render();
});

// Beim Start (z. B. vom Home-Bildschirm) die zuletzt offene Ansicht wiederherstellen.
if (!location.hash) history.replaceState(null, '', localStorage.getItem('lastRoute') || '#/');
window.addEventListener('hashchange', navigate);
navigate();
