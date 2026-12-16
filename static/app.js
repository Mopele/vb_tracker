// Oberfläche: Hash-Routing, Erfassung und Auswertung. Statistikfunktionen kommen aus stats.js.
const $main = document.getElementById('main');
let games = [];
let game = null;
let navigationId = 0; // Späte Antworten dürfen keine neuere Ansicht überschreiben.
let busy = false; // verhindert parallele Speichervorgänge (Doppeltipp)
let selected = null; // ausgewählter Spieler in der Erfassung
let lastNextPoint = 0;
const redo = {}; // Wiederholen-Stapel je Punkt-ID, nur für die laufende Sitzung

const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const fmtDate = (d) => (d ? d.split('-').reverse().join('.') : '');
const playerById = (id, g = game) => g.players.find((p) => p.id === id);
const positionSuffix = (p) => p.position ? ` (${p.position})` : '';
const playerLabel = (p) => p.name + positionSuffix(p);
const scoreLevel = () => game.scoreLevel ?? 'amateur';
const actionText = (a) => `${esc(playerById(a.player)?.name)} – ${a.type}: ${resultLabel(a.type, a.result)}`;
const usedPlayers = () => new Set(game.sets.flatMap((s) => s.points.flatMap((p) => p.actions.map((a) => a.player))));

function route() {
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
async function update(change) {
  if (busy) return false;
  const view = navigationId;
  busy = true;
  document.body.classList.add('busy');
  const draft = JSON.parse(JSON.stringify(game));
  change(draft);
  let current = game;
  try {
    current = await api('PUT', `/api/games/${draft.id}`, draft);
    return view === navigationId;
  } catch (e) {
    alert(e.message);
    if (e.status === 409 && view === navigationId) {
      try {
        current = await api('GET', `/api/games/${draft.id}`);
      } catch (reloadError) {
        alert(reloadError.message);
      }
    }
    return false;
  } finally {
    busy = false;
    document.body.classList.remove('busy');
    if (view === navigationId) {
      game = current;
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
    const [list, current] = await Promise.all([
      loadList ? api('GET', '/api/games') : games,
      r.gid ? api('GET', `/api/games/${r.gid}`) : null,
    ]);
    if (view !== navigationId) return;
    games = list;
    game = current;
  } catch (e) {
    if (view !== navigationId) return;
    $main.innerHTML = `<p class="error">${esc(e.message)}</p><a class="btn" href="#/">Zur Übersicht</a>`;
    return;
  } finally {
    if (view === navigationId) $main.inert = false;
  }
  renderRecentGames(r.gid);
  render();
  window.scrollTo(0, 0);
}

function renderRecentGames(gid) {
  const recent = [...games].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3);
  document.getElementById('recentGames').innerHTML = recent.map((g) => `
    <a href="#/g/${g.id}" title="${esc(g.name)}" ${g.id === gid ? 'aria-current="location"' : ''}>
      <span>${esc(g.name)}</span>${g.date ? `<small>${fmtDate(g.date)}</small>` : ''}
    </a>`).join('');
}

function render() {
  const r = route();
  $main.classList.toggle('report', !!r.stats);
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

function positionButtons(player) {
  const label = player ? `Position von ${player.name}` : 'Position des neuen Spielers';
  return `<div class="positions" role="group" aria-label="${esc(label)}">
    ${Object.entries(POSITIONS).map(([code, pos]) =>
      `<button type="button" data-do="position" data-id="${player?.id ?? ''}" value="${code}"
        aria-pressed="${player?.position === code}" title="${pos.name}">${code}</button>`).join('')}
  </div>`;
}

function renderGame() {
  const used = usedPlayers();
  const base = `#/g/${game.id}`;
  $main.innerHTML = `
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
    <label class="score-level">Vergleichsniveau für dieses Spiel
      <select id="scoreLevel">
        ${Object.entries(SCORE_LEVELS).map(([key, level]) =>
          `<option value="${key}" ${scoreLevel() === key ? 'selected' : ''}>${level.name}</option>`).join('')}
      </select>
    </label>
    <h2>Spieler</h2>
    <p class="muted">Position antippen, zum Abwählen erneut antippen.</p>
    ${game.players.map((p) => `
      <div class="row player-edit">
        <input class="grow" value="${esc(p.name)}" maxlength="40" data-rename="${p.id}" aria-label="Spielername">
        ${positionButtons(p)}
        <button data-do="removePlayer" data-id="${p.id}" ${used.has(p.id) ? 'disabled' : ''}>Entfernen</button>
      </div>`).join('')}
    <form id="addPlayer" class="row player-edit">
      <input class="grow" name="name" placeholder="Name" maxlength="40" required>
      ${positionButtons()}
      <button class="primary">Hinzufügen</button>
    </form>
    ${used.size ? '<p class="muted">Spieler mit erfassten Aktionen können umbenannt, aber nicht entfernt werden.</p>' : ''}`;
}

// Anordnung der Ergebnis-Buttons: bestes Ergebnis links, Fehler rechts; null = freier Platz.
const BUTTON_LAYOUT = {
  Annahme: ['Positiv', 'Neutral', 'Fehler'],
  Abwehr: ['Abwehrkontakt', null, 'Abwehrfehler'],
  Block: ['Blockpunkt', 'Blockberührung', 'Blockfehler'],
  Zuspiel: ['Fehlerfrei', null, 'Fehler'],
  Aufschlag: ['Ass', 'Normal', 'Fehler'],
  Angriff: ['Mit Punktgewinn', 'Angriff Ohne Punkt', 'geblockt', 'Fehler'],
};
const GOOD_RESULTS = ['Perfekt', 'Positiv', 'Fehlerfrei', 'Abwehrkontakt'];

function resultClass(type, result) {
  if ((POINT_RESULTS[type] || []).includes(result) || GOOD_RESULTS.includes(resultLabel(type, result))) return 'good';
  return result === 'Fehler' || POINT_ERRORS[type]?.includes(result) ? 'bad' : 'neutral';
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
      <div class="panel-head"><b>${esc(playerById(selected)?.name)}</b><button data-do="cancel">Abbrechen</button></div>
      ${Object.entries(BUTTON_LAYOUT).map(([type, slots]) => `
        <div class="cat"><span>${type}</span><div class="results" style="grid-template-columns: repeat(${slots.length}, minmax(0, 1fr))">
          ${slots.map((r) => (r ? `<button class="${resultClass(type, r)}" data-do="add" data-type="${type}" data-result="${r}">${resultLabel(type, r).replace(/(Abwehr|Block|Punkt)(?=[a-zäöü])/, '$1&shy;')}</button>` : '<i></i>')).join('')}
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
function statsUrl(set, pid) {
  const r = route();
  const fromMatch = set && r.stats && (r.fromMatch || r.sid !== set.id);
  return `#/g/${game.id}${set ? `/s/${set.id}` : ''}/stats${pid ? `/p/${pid}` : ''}${fromMatch ? '?from=match' : ''}`;
}
const scopeName = (set) => set ? `Satz ${game.sets.indexOf(set) + 1}` : 'Gesamtes Spiel';
const playerLink = (set, p) => `<a href="${statsUrl(set, p.id)}" title="${esc(playerLabel(p))}"><span>${esc(p.name)}</span>${esc(positionSuffix(p))}</a>`;
const displayValue = (v) => v === 0 || v === '0%' ? '.' : v;
const efficiencyLegend = 'Effizienz (Eff%) = (Erfolge − Fehler) / Kontakte. Erfolge sind Punkte, positive oder perfekte Annahmen und fehlerfreie Abwehrkontakte.';
const serveEff = (a) => percentage(a.Ass - a.Fehler, total(a));
const attackCols = {
  tot: total, err: (a) => a.Fehler, blo: (a) => a.geblockt, pt: (a) => a['Mit Punktgewinn'],
  'pt%': (a) => formatPct(attackPointRate(a)),
  'Eff%': (a) => formatPct(attackEff(a)),
};
const reportGroups = [
  ['Punkte', { pt: pointsOf, err: errorsOf, 'P-F': balanceOf }],
  ['Aufschlag', { tot: total, err: (a) => a.Fehler, pt: (a) => a.Ass }],
  ['Annahme', { tot: total, err: (a) => a.Fehler, 'prf%': (a) => formatPct(receptionPerfect(a)), 'pos%': (a) => formatPct(receptionPos(a)) }],
  ['Angriff', attackCols],
  ['Abwehr', { tot: total, err: (a) => a.Abwehrfehler, 'pos%': (a) => formatPct(defensePos(a)) }],
  ['Block', { tot: total, err: (a) => a.Blockfehler, pt: (a) => a.Blockpunkt }],
];

function scopeLinks(set) {
  return `<div class="chips">${[null, ...game.sets].map((s) =>
    `<a class="btn" ${s === (set || null) ? 'aria-current="page"' : ''} href="${statsUrl(s)}">${scopeName(s)}</a>`).join('')}</div>`;
}

function reportTable(st, set) {
  const players = [...st.players].sort((a, b) => balanceOf(b.c) - balanceOf(a.c));
  const row = (name, c) => `<tr><th scope="row">${name}</th>${reportGroups.map(([type, cols]) =>
    Object.values(cols).map((fn, i) => `<td${i ? '' : ' class="divider"'}>${displayValue(fn(type === 'Punkte' ? c : c[type]))}</td>`).join('')
  ).join('')}</tr>`;
  return `<div class="scroll"><table aria-label="${scopeName(set)}">
    <thead><tr><th>${scopeName(set)}</th>${reportGroups.map(([name, cols]) =>
      `<th class="divider" colspan="${Object.keys(cols).length}" scope="colgroup">${name}</th>`).join('')}</tr>
    <tr><th>Spieler</th>${reportGroups.map(([, cols]) => Object.keys(cols).map((h, i) =>
      `<th scope="col"${i ? '' : ' class="divider"'}>${h}</th>`).join('')).join('')}</tr></thead>
    <tbody>${players.map((p) => row(playerLink(set, p), p.c)).join('')}</tbody>
    <tfoot>${row('Ges.', st.team.c)}</tfoot>
  </table></div>`;
}

function settingTable(st, set) {
  const players = st.players.filter((p) => total(p.c.Zuspiel));
  const row = (label, a) => `<tr><th scope="row">${label}</th><td>${total(a)}</td><td>${a.Fehler}</td><td>${formatPct(settingPos(a))}</td></tr>`;
  return `<div class="scroll"><table aria-label="Zuspiel">
    <thead><tr><th>Zuspiel</th><th>tot</th><th>err</th><th>pos%</th></tr></thead>
    <tbody>${players.map((p) => row(playerLink(set, p), p.c.Zuspiel)).join('')
      || '<tr><td colspan="4">Keine Zuspiele erfasst.</td></tr>'}</tbody>
    ${players.length ? `<tfoot>${row('Ges.', st.team.c.Zuspiel)}</tfoot>` : ''}
  </table></div>`;
}

function trendChart(title, lines, setEnds, percent = false) {
  const last = lines[0].values.length - 1;
  const data = lines.flatMap((line) => line.values).filter((v) => v !== null);
  if (!data.length) {
    return `<figure class="curve"><figcaption>${title}</figcaption><p class="muted">Keine Daten erfasst.</p></figure>`;
  }
  const min = percent ? (data.some((v) => v < 0) ? -100 : 0) : Math.min(...data);
  const max = percent ? 100 : Math.max(...data);
  const step = Math.max(1, Math.ceil((max - min) / 4));
  const low = min === max ? -1 : Math.floor(min / step) * step;
  const high = min === max ? 1 : Math.ceil(max / step) * step;
  const fmt = (v) => percent ? formatPct(v) : v;
  const x = (i) => 36 + 308 * i / last;
  const y = (v) => 14 + 104 * (high - v) / (high - low);
  const grid = [];
  if (setEnds.length > 1) {
    setEnds.forEach((end, i) => {
      const start = setEnds[i - 1] ?? 0;
      const width = x(end) - x(start);
      grid.push(`<rect x="${x(start)}" y="14" width="${width}" height="104" fill="${i % 2 ? '#e6e6e6' : '#fff'}">
        <title>Satz ${i + 1}: Ballwechsel ${start + 1}–${end}</title></rect>`);
      if (width >= 34) grid.push(`<text x="${x(start) + width / 2}" y="10" text-anchor="middle">Satz ${i + 1}</text>`);
    });
  }
  for (let v = low; v <= high; v += step) {
    grid.push(`<path d="M36 ${y(v)}H344" stroke="${v ? '#e2e8f0' : '#94a3b8'}"/>
      <text x="32" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`);
  }
  const ticks = Math.min(4, last);
  for (let i = 0; i <= ticks; i++) {
    const n = Math.round(last * i / ticks);
    grid.push(`<text x="${x(n)}" y="136" text-anchor="middle">${n}</text>`);
  }
  const labels = lines.map(({ values, label }) =>
    `${label ? `${label} ` : ''}${!percent && values[last] > 0 ? '+' : ''}${fmt(values[last])}`);
  const paths = lines.map(({ values, contacts }, index) => {
    const color = index ? '#b45309' : '#1d4ed8';
    const points = values.map((v, i) => v === null ? '' : `${x(i)},${y(v)}`).join(' ').trim();
    const markers = contacts || (percent ? [last] : []);
    return `<polyline fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"
        ${index ? 'stroke-dasharray="5 3"' : ''} points="${points}"/>
      ${[...markers].map((i) => `<circle cx="${x(i)}" cy="${y(values[i])}" r="${contacts ? 2.5 : 3.5}" fill="${color}" stroke="white">
        <title>Ballwechsel ${i}: ${fmt(values[i])}</title></circle>`).join('')}`;
  });
  return `<figure class="curve">
    <figcaption>${title}${labels.map((label) => `<strong>${label}</strong>`).join('')}</figcaption>
    <svg viewBox="0 0 362 162" role="img" aria-label="${title}: ${last} Ballwechsel, ${labels.join(', ')}">
      ${grid.join('')}<text x="190" y="155" text-anchor="middle">Ballwechsel</text>${paths.join('')}
    </svg>
  </figure>`;
}

function trendCurves({ balance, rates, counts, setEnds }, player) {
  return `<div class="curves">
    ${trendChart('P-F', [{ values: balance }], setEnds)}
    ${rates.map(({ type, lines }) => {
      const n = total(counts[type]);
      if (player && !n) return '';
      if (type === 'Abwehr' && player?.position === 'MB') return '';
      if (type === 'Aufschlag') {
        return trendChart('Aufschlagfehler', [{ label: `${counts.Aufschlag.Fehler}/${n} ·`, values: lines[0].values }], setEnds, true);
      }
      return trendChart(type, lines, setEnds, true);
    }).join('')}
  </div>`;
}

function charts(c, hideEmpty = false) {
  const pos = receptionPos(c.Annahme);
  const defense = defensePos(c.Abwehr);
  const setting = settingPos(c.Zuspiel);
  const marker = (value, dx, dy) => value === null ? '' : `
    <path stroke="#ed7110" stroke-width="3" d="M0 0L${dx * value / 100} ${dy * value / 100}"/>
    <circle fill="#ed7110" cx="${dx * value / 100}" cy="${dy * value / 100}" r="4"/>`;
  const eff = {
    Ang: attackEff(c.Angriff), Auf: serveEff(c.Aufschlag),
    Ann: receptionEff(c.Annahme), Abw: defenseEff(c.Abwehr),
    Blo: blockEff(c.Block), Zus: null,
  };
  const positivity = `<figure><div class="plot positivity">
      <svg viewBox="-88 -65 176 130" role="img" aria-label="Positivität: Annahme ${formatPct(pos)}, Abwehr ${formatPct(defense)}, Zuspiel ${formatPct(setting)}">
        <g fill="none" stroke="#ccc">
          ${[1, .75, .5, .25].map((s) => `<polygon transform="scale(${s})" points="0,-46 40,-23 40,23 0,46 -40,23 -40,-23"/>`).join('')}
          <path d="M0 -46V46 M-40 -23L40 23 M-40 23L40 -23"/>
        </g>
        <text y="-53">Ang (–)</text><text x="63" y="-22">Auf (–)</text>
        <text x="63" y="22">Ann</text><text x="63" y="34">(${formatPct(pos)})</text>
        <text y="59">Abw (${formatPct(defense)})</text><text x="-63" y="26">Blo (–)</text>
        <text x="-63" y="-26">Zus</text><text x="-63" y="-14">(${formatPct(setting)})</text>
        ${marker(pos, 40, 23)}${marker(defense, 0, 46)}${marker(setting, -40, -23)}
      </svg>
    </div><figcaption>Positivität</figcaption></figure>`;
  const efficiency = `<figure><div class="plot efficiency">${Object.entries(eff).map(([type, value]) => {
      const n = value ?? 0;
      return `<div><span>${formatPct(value)}</span><div class="axis"><i style="height:${Math.abs(n) / 2}%;${n < 0 ? 'top:50%;background:#d83a32' : 'bottom:50%'}"></i></div>${type}</div>`;
    }).join('')}</div><figcaption>Effizienz</figcaption></figure>`;
  const hasValue = (values) => !hideEmpty || values.some((v) => v !== null);
  return (hasValue([pos, defense, setting]) ? positivity : '') + (hasValue(Object.values(eff)) ? efficiency : '');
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
        <p>Volle Wertung für Punkte, perfekte Annahmen, Abwehrkontakte und fehlerfreie Zuspiele.
          Halbe Wertung für normale Aufschläge, positive Annahmen, Blockberührungen und Angriffe ohne Punkt.
          Fehler und geblockte Angriffe erhalten keine Wertungspunkte. Zuspielfehler bleiben ohne Einfluss auf P-F.</p>
        <p>Eigenes Modell, kein Spielstand. 50 entspricht dem Vergleichswert für die erfassten Aktionen.
          Unter fünf Kontakten wird der Ausschlag gedämpft. Basis: Männer-VNL 2025 und eine Studie zur Zuspielqualität.
          Das gewählte Niveau nutzt ${Math.round(100 * level.factor)} % der Referenz. Die Abstufungen sind Schätzungen, keine Liganormen.
          Das Niveau lässt sich in der <a href="#/g/${game.id}">Spielansicht</a> ändern.</p>
      </details>
    </div>
  </div>`;
}

function renderStats(set) {
  const sets = set ? [set] : game.sets;
  const st = computeStats(game.players, sets);
  const base = `#/g/${game.id}`;
  const scope = scopeName(set);
  const back = !set ? base : route().fromMatch ? statsUrl() : `${base}/s/${set.id}`;
  let html = `<nav><a href="${back}">← Zurück</a>
    ${st.actions ? `<button data-do="pdf" data-name="${esc(`${game.name} ${scope}`)}">Als PDF exportieren</button>` : ''}</nav>
    ${scopeLinks(set)}
    <header><div><h1>${set ? scope : esc(game.name)}</h1>
      <dl>${set ? `<dt>Spiel</dt><dd>${esc(game.name)}</dd>` : ''}
        <dt>Datum</dt><dd>${fmtDate(game.date) || '–'}</dd>
        <dt>Ballwechsel</dt><dd>${st.rallies}</dd><dt>Aktionen</dt><dd>${st.actions}</dd></dl></div>
      ${set ? '' : `<div class="scroll"><table><thead><tr><th>Satz</th><th>Ballwechsel</th><th>Aktionen</th></tr></thead>
        <tbody>${game.sets.map((s, i) => `<tr><th><a href="${statsUrl(s)}">SATZ ${i + 1}</a></th>
        <td>${s.points.length}</td><td>${s.points.reduce((n, p) => n + p.actions.length, 0)}</td></tr>`).join('')}</tbody></table></div>`}
    </header>`;
  if (!st.actions) {
    $main.innerHTML = html + '<p>Noch keine Aktionen erfasst.</p>';
    return;
  }
  $main.innerHTML = html + `
    ${set ? '' : scoreCard(st.team.c)}
    <p class="muted no-print">Namen antippen für den Spielerverlauf. Weitere Spalten durch seitliches Scrollen.</p>
    ${reportTable(st, set)}
    <div class="breakdown">${settingTable(st, set)}${charts(st.team.c)}</div>
    <details class="metrics" open><summary>Weitere Kennzahlen</summary>
      <p class="legend">Ab ${set ? 'Satzbeginn' : 'Spielbeginn'}: Punkte minus Fehler (P-F), Annahmequote, Aufschlagfehlerquote und Abwehrquote (pos%).
        Die Quoten beginnen mit der ersten erfassten Aktion der jeweiligen Art.
        ${sets.length > 1 ? 'Weiße und graue Flächen markieren die Sätze.' : ''}</p>
      <section class="team-trends"><h3>${scope}</h3>${trendCurves(rallyTrend(sets))}</section>
    </details>
    <h2>Legende</h2><ul class="legend">
      <li><b>tot</b> = Gesamtzahl · <b>pt</b> = Punkte (Ass, Angriffspunkt, Blockpunkt) · <b>err</b> = Fehler · <b>P-F</b> = Punkte − Fehler. Kein Spielstand.</li>
      <li><b>blo</b> = geblockt. Zählt bei Punkte als Fehler, im Angriff separat von err. <b>pt%</b> = pt / tot.</li>
      <li>${efficiencyLegend}</li>
      <li><b>Annahme:</b> pos% = positiv und perfekt · prf% = nur perfekt. <b>.</b> = Null · <b>–</b> = nicht erfasst oder nicht berechenbar. Prozente gerundet.</li>
      <li><b>Abwehr:</b> pos% = (tot − err) / tot.</li>
      <li><b>Zuspiel:</b> pos% = fehlerfreie Zuspiele / tot. Zuspielfehler zählen nicht als Punktverlust.</li>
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
      <dt>Ballwechsel</dt><dd>${trend.balance.length - 1}</dd>
      <dt>Aktionen</dt><dd>${actions}</dd>
      <dt>Punkte (pt)</dt><dd>${pointsOf(c)}</dd>
      <dt>Fehler (err)</dt><dd>${errorsOf(c)}</dd>
      <dt>P-F</dt><dd>${balanceOf(c)}</dd>
    </dl>
    ${charts(c, true)}
  </div>${trendCurves(trend, player)}`;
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
    <p class="legend"><b class="pt-key">pt = Punkte</b> · <b class="err-key">err = Fehler ohne Zuspielfehler</b> · tot = Aktionen · err% = err / tot.</p>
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
  $main.innerHTML = `${back}<h1>${esc(playerLabel(player))} · Verlauf</h1><p>${esc(game.name)}</p>
    <section>
      <h2>Gesamtes Spiel</h2>
      <p class="legend">Die Kurven zählen ab Spielbeginn, im aufgeklappten Satz ab Satzbeginn. Annahmen sind markiert.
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

// ---------- Ereignisse ----------
const actions = {
  async newSet() {
    const set = { id: uid(), status: 'open', points: [{ id: uid(), actions: [] }] };
    if (await update((g) => g.sets.push(set))) location.hash = `#/g/${game.id}/s/${set.id}`;
  },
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
  if (el && !el.disabled && !busy) actions[el.dataset.do](el.dataset, el);
});

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = new FormData(e.target);
  const name = form.get('name').trim();
  if (!name || busy) return;
  if (e.target.id === 'newGame') {
    game = { id: uid(), rev: 0, name, date: e.target.date.value, players: [], sets: [] };
    if (await update(() => {})) location.hash = `#/g/${game.id}`;
  } else if (e.target.id === 'addPlayer') {
    const position = e.target.querySelector('.positions [aria-pressed="true"]')?.value ?? '';
    if (await update((g) => g.players.push({ id: uid(), name, position }))) document.querySelector('#addPlayer input').focus();
  }
});

document.addEventListener('change', (e) => {
  if (e.target.id === 'scoreLevel') return update((g) => { g.scoreLevel = e.target.value; });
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
