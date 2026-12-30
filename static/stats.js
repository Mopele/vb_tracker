// Aktionsdefinitionen und Statistik. Muss mit ACTIONS in app.py übereinstimmen.
const ACTIONS = {
  Annahme: ['Positiv', 'Neutral', 'Spielbar', 'Fehler'],
  Abwehr: ['Abwehrfehler', 'Abwehrkontakt'],
  Block: ['Blockpunkt', 'Blockfehler', 'Blockberührung'],
  Zuspiel: ['Blockfrei', 'Fehlerfrei', 'Fehler'],
  Aufschlag: ['Ass', 'Fehler', 'Normal'],
  Angriff: ['Angriff Ohne Punkt', 'Mit Punktgewinn', 'Fehler', 'geblockt'],
};
// „Neutral“ ist im Speicher bereits durch die bisherige positive Annahme belegt.
const RECEPTION_LABELS = { Positiv: 'Perfekt', Neutral: 'Positiv', Spielbar: 'Neutral', Fehler: 'Fehler' };
const resultLabel = (type, result) => type === 'Annahme' ? RECEPTION_LABELS[result] : result;
const POINT_RESULTS = { Aufschlag: ['Ass'], Angriff: ['Mit Punktgewinn'], Block: ['Blockpunkt'] };
const POINT_ERRORS = {
  Annahme: ['Fehler'], Abwehr: ['Abwehrfehler'], Block: ['Blockfehler'],
  Zuspiel: ['Fehler'], Aufschlag: ['Fehler'], Angriff: ['Fehler', 'geblockt'],
};

function emptyCounts() {
  const c = {};
  for (const [type, results] of Object.entries(ACTIONS)) {
    c[type] = {};
    for (const r of results) c[type][resultLabel(type, r)] = 0;
  }
  return c;
}

function countAction(counts, action, amount = 1) {
  counts[action.type][resultLabel(action.type, action.result)] += amount;
}

const total = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);
const sumOf = (c, map) => Object.entries(map).reduce((s, [t, rs]) => s + rs.reduce((x, r) => x + c[t][r], 0), 0);
// Wie in der Vorlage auch negative halbe Prozentpunkte von null weg runden.
const percentage = (n, d) => d > 0 ? Math.sign(n) * Math.round((100 * Math.abs(n)) / d) : null;
const formatPct = (value) => value === null ? '–' : `${value}%`;
const pct = (n, d) => formatPct(percentage(n, d));
const receptionPos = (a) => percentage(a.Perfekt + a.Positiv, total(a));
const receptionPerfect = (a) => percentage(a.Perfekt, total(a));
const receptionEff = (a) => percentage(a.Perfekt + a.Positiv - a.Fehler, total(a));
const defensePos = (a) => {
  const tot = total(a);
  return percentage(tot - a.Abwehrfehler, tot);
};
const defenseEff = (a) => percentage(a.Abwehrkontakt - a.Abwehrfehler, total(a));
const successfulSettings = (a) => a.Blockfrei + a.Fehlerfrei;
const settingPos = (a) => percentage(successfulSettings(a), total(a));
const settingPerfect = (a) => percentage(a.Blockfrei, total(a));
const attackPointRate = (a) => percentage(a['Mit Punktgewinn'], total(a));
const attackEff = (a) => percentage(a['Mit Punktgewinn'] - a.Fehler, total(a));
const blockPointRate = (a) => percentage(a.Blockpunkt, total(a));
const blockEff = (a) => percentage(a.Blockpunkt - a.Blockfehler, total(a));
// Nur fürs Netzdiagramm: Ohne Trennung von „+“ und „−“ zählt jeder Kontakt ohne Fehler als positiv.
const attackPos = (a) => percentage(a['Mit Punktgewinn'] + a['Angriff Ohne Punkt'], total(a));
const servePos = (a) => percentage(a.Ass + a.Normal, total(a));
const blockPos = (a) => percentage(a.Blockpunkt + a.Blockberührung, total(a));
const actionCount = (c) => Object.values(c).reduce((s, counts) => s + total(counts), 0);
const pointsOf = (c) => sumOf(c, POINT_RESULTS);
const errorsOf = (c) => sumOf(c, POINT_ERRORS);
const balanceOf = (c) => pointsOf(c) - errorsOf(c);

const SCORE_LEVELS = {
  amateur: { name: 'Herren – Amateur / unterste Liga', factor: 0.8 },
  club: { name: 'Herren – Verein / fortgeschritten', factor: 0.9 },
  elite: { name: 'Herren – Spitzenniveau', factor: 1 },
  off: { name: 'Kein Score', factor: null },
};

// Kontaktwerte, keine Punktquoten. VNL 2025 und Zuspielstudie: Herleitung in der README.
const TEAM_FOCUS = { Angriff: 0.6661, Block: 0.3841, Aufschlag: 0.4307 };
const SCORE_REFERENCE = { ...TEAM_FOCUS, Annahme: 0.5795, Abwehr: 0.755, Zuspiel: 0.835 };
const POSITIONS = {
  MB: { name: 'Mittelblocker', focus: { Angriff: 0.7326, Block: 0.3967 } },
  AA: { name: 'Außenangreifer', focus: { Angriff: 0.6479, Annahme: 0.5731 } },
  Z: { name: 'Zuspieler', focus: { Zuspiel: SCORE_REFERENCE.Zuspiel } },
  DA: { name: 'Diagonalangreifer', focus: { Angriff: 0.6604, Aufschlag: 0.4111 } },
  L: { name: 'Libero', focus: { Annahme: 0.6004, Abwehr: 0.7404 } },
};

function matchScore(c, level, focus = {}) {
  if (level.factor === null) return null;
  const values = {
    Angriff: c.Angriff['Mit Punktgewinn'] + c.Angriff['Angriff Ohne Punkt'] / 2,
    Block: c.Block.Blockpunkt + c.Block.Blockberührung / 2,
    Aufschlag: c.Aufschlag.Ass + c.Aufschlag.Normal / 2,
    Annahme: c.Annahme.Perfekt + c.Annahme.Positiv / 2,
    Abwehr: c.Abwehr.Abwehrkontakt,
    Zuspiel: successfulSettings(c.Zuspiel),
  };
  let actual = 0, target = 0, maximum = 0, contacts = 0;
  for (const [type, reference] of Object.entries(SCORE_REFERENCE)) {
    const n = total(c[type]);
    const weight = type in focus ? 2 : 1;
    contacts += n;
    actual += weight * values[type];
    target += weight * n * (focus[type] ?? reference) * level.factor;
    maximum += weight * n;
  }
  if (!contacts) return null;
  // 1 = Minimum, 50 = Vergleichswert, 100 = Maximum. Einzelkontakte nicht überbewerten.
  const gap = actual - target;
  const offset = gap < 0 ? 49 * gap / target : 50 * gap / (maximum - target);
  return Math.round(50 + offset * Math.min(1, contacts / 5));
}

// Der leere Eingabeplatz nach „Nächster Punkt“ ist noch kein Ballwechsel.
function playedPoints(set) {
  const last = set.points.at(-1);
  return set.status === 'open' && last && last.won === undefined && !last.actions.length
    ? set.points.slice(0, -1) : set.points;
}

function scoreProgress(sets) {
  const us = [0], opponent = [0], setEnds = [], results = [];
  const wins = [0, 0];
  for (const set of sets) {
    const start = us.length - 1;
    let unknown = false;
    for (const [i, point] of set.points.entries()) {
      if (point.won === undefined) {
        // Nur der letzte Ballwechsel im offenen Satz darf noch unentschieden sein.
        if (set.status === 'closed' || i < set.points.length - 1) unknown = true;
        continue;
      }
      us.push(us.at(-1) + (point.won ? 1 : 0));
      opponent.push(opponent.at(-1) + (point.won ? 0 : 1));
    }
    const a = us.at(-1) - us[start], b = opponent.at(-1) - opponent[start];
    results.push(unknown ? null : [a, b]);
    setEnds.push(us.length - 1);
    if (set.status === 'closed' && !unknown && a !== b) wins[a > b ? 0 : 1]++;
  }
  return {
    us, opponent, setEnds, results,
    points: results.includes(null) ? null : [us.at(-1), opponent.at(-1)],
    setsWon: results.some((r, i) => !r && sets[i].status === 'closed') ? null : wins,
  };
}

function rallyTrend(sets, playerId) {
  const counts = emptyCounts();
  const balance = [0];
  const series = {};
  for (const type of Object.keys(ACTIONS)) series[type] = [];
  const setEnds = [];
  const contacts = new Set();
  for (const set of sets) {
    for (const point of playedPoints(set)) {
      for (const a of point.actions) {
        if (playerId && a.player !== playerId) continue;
        countAction(counts, a);
        if (playerId && a.type === 'Annahme') contacts.add(balance.length);
      }
      balance.push(balanceOf(counts));
      for (const [type, results] of Object.entries(counts)) series[type].push({ ...results });
    }
    setEnds.push(balance.length - 1);
  }
  return { balance, series, counts, setEnds, contacts };
}

// Oberkanten aus den ungerundeten, disjunkten Anteilen bilden, nicht aus überlappenden Quoten.
function stackLayers(samples, keys) {
  const layers = keys.map(() => []);
  for (const sample of samples) {
    const n = total(sample);
    if (!n) continue;
    let sum = 0;
    keys.forEach((key, i) => {
      sum += sample[key];
      layers[i].push(100 * sum / n);
    });
  }
  return layers;
}

function playerTrend(set, playerId) {
  const groups = [];
  const played = playedPoints(set);
  for (let i = 0; i < played.length; i += 5) {
    const counts = emptyCounts();
    const events = [];
    const points = played.slice(i, i + 5);
    points.forEach((p, offset) => {
      for (const a of p.actions) {
        if (a.player !== playerId) continue;
        countAction(counts, a);
        events.push({ number: i + offset + 1, action: a });
      }
    });
    groups.push({ start: i + 1, end: i + points.length, events, pt: pointsOf(counts), err: errorsOf(counts) });
  }
  return groups;
}

const emptyFollowUps = () => ({
  Annahme: { set: 0, attack: 0 }, Abwehr: { set: 0, attack: 0 }, Zuspiel: { attack: 0, point: 0 },
});

// Folgeaktionen der eigenen Mannschaft im selben Ballbesitz, egal durch welchen Spieler.
// Zwischen Annahme/Abwehr und Angriff darf nur Zuspiel liegen; alles andere ist ein neuer Ballbesitz.
function countFollowUps(followUps, actions, i) {
  const counts = followUps[actions[i].type];
  if (!counts) return;
  const next = actions[i + 1];
  if (actions[i].type === 'Zuspiel') {
    if (next?.type !== 'Angriff') return;
    counts.attack++;
    if (POINT_RESULTS.Angriff.includes(next.result)) counts.point++;
    return;
  }
  if (next?.type === 'Zuspiel') counts.set++;
  if (actions.slice(i + 1).find((a) => a.type !== 'Zuspiel')?.type === 'Angriff') counts.attack++;
}

// Quote der Folgeaktion `key` an allen Kontakten der Art `type`.
const followUpRate = (type, key) => (row) => pct(row.followUps[type][key], total(row.c[type]));

function computeStats(players, sets) {
  const emptyRow = () => ({ c: emptyCounts(), followUps: emptyFollowUps(), sets: 0 });
  const rows = new Map(players.map((p) => [p.id, { ...p, ...emptyRow() }]));
  const team = { name: 'Mannschaft', ...emptyRow() };
  let rallies = 0;
  let actions = 0;
  for (const set of sets) {
    // Aufstellungen werden nicht erfasst: Teilgenommen hat, wer im Satz mindestens eine Aktion hat.
    const active = new Set();
    for (const point of playedPoints(set)) {
      rallies++;
      point.actions.forEach((a, i) => {
        actions++;
        active.add(a.player);
        for (const row of [rows.get(a.player), team]) {
          countAction(row.c, a);
          countFollowUps(row.followUps, point.actions, i);
        }
      });
    }
    for (const id of active) rows.get(id).sets++;
    if (active.size) team.sets++;
  }
  return { rallies, actions, players: [...rows.values()], team };
}

// Spieler haben in jedem Spiel eine andere ID. Über Spiele hinweg verbindet sie nur der Name.
const nameKey = (name) => name.trim().toLocaleLowerCase('de');

// Statistik über mehrere Spiele. Name und Position stammen aus dem ersten Spiel der Liste (neuestes zuerst).
function cumulativeStats(games) {
  const players = new Map();
  const sets = [];
  let played = 0;
  for (const g of games) {
    const keys = new Map(g.players.map((p) => [p.id, nameKey(p.name)]));
    for (const p of g.players) {
      const key = keys.get(p.id);
      if (!players.has(key)) players.set(key, { id: key, name: p.name, position: '', games: 0 });
      players.get(key).position ||= p.position ?? '';
    }
    const active = new Set();
    for (const set of g.sets) {
      sets.push({ ...set, points: set.points.map((point) => ({
        ...point,
        actions: point.actions.map((a) => {
          active.add(keys.get(a.player));
          return { ...a, player: keys.get(a.player) };
        }),
      })) });
    }
    for (const key of active) players.get(key).games++;
    if (active.size) played++;
  }
  const st = computeStats([...players.values()], sets);
  st.team.games = played;
  return st;
}
