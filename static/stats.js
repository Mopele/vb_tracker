// Aktionsdefinitionen und Statistik. Muss mit ACTIONS in app.py übereinstimmen.
const ACTIONS = {
  Annahme: ['Positiv', 'Fehler', 'Neutral'],
  Abwehr: ['Abwehrfehler', 'Abwehrkontakt'],
  Block: ['Blockpunkt', 'Blockfehler', 'Blockberührung'],
  Zuspiel: ['Fehler', 'Fehlerfrei'],
  Aufschlag: ['Ass', 'Fehler', 'Normal'],
  Angriff: ['Angriff Ohne Punkt', 'Mit Punktgewinn', 'Fehler', 'geblockt'],
};
// Die Speicherwerte bleiben für bestehende Spiele und das Backend unverändert.
const RECEPTION_LABELS = { Positiv: 'Perfekt', Neutral: 'Positiv', Fehler: 'Fehler' };
const resultLabel = (type, result) => type === 'Annahme' ? RECEPTION_LABELS[result] : result;
// Zuspielfehler bewerten die Qualität, nicht den Punktverlust.
const POINT_RESULTS = { Aufschlag: ['Ass'], Angriff: ['Mit Punktgewinn'], Block: ['Blockpunkt'] };
const POINT_ERRORS = {
  Annahme: ['Fehler'], Abwehr: ['Abwehrfehler'], Block: ['Blockfehler'],
  Aufschlag: ['Fehler'], Angriff: ['Fehler', 'geblockt'],
};

function emptyCounts() {
  const c = {};
  for (const [type, results] of Object.entries(ACTIONS)) {
    c[type] = {};
    for (const r of results) c[type][resultLabel(type, r)] = 0;
  }
  return c;
}

function countAction(counts, action) {
  counts[action.type][resultLabel(action.type, action.result)]++;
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
const settingPos = (a) => percentage(a.Fehlerfrei, total(a));
const attackPointRate = (a) => percentage(a['Mit Punktgewinn'], total(a));
const attackEff = (a) => percentage(a['Mit Punktgewinn'] - a.Fehler, total(a));
const blockPointRate = (a) => percentage(a.Blockpunkt, total(a));
const blockEff = (a) => percentage(a.Blockpunkt - a.Blockfehler, total(a));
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
    Zuspiel: c.Zuspiel.Fehlerfrei,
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

function rallyTrend(sets, playerId) {
  const counts = emptyCounts();
  const balance = [0];
  const setEnds = [];
  const contacts = playerId ? new Set() : null;
  const line = (label, measure, markers) => ({ label, measure, contacts: markers, values: [null] });
  const rates = [
    { type: 'Annahme', lines: [line('pos%', receptionPos, contacts), line('prf%', receptionPerfect, contacts)] },
    { type: 'Aufschlag', lines: [line('err%', (a) => percentage(a.Fehler, total(a)))] },
  ];
  if (playerId) {
    rates.push(
      { type: 'Angriff', lines: [line('pt%', attackPointRate), line('Eff%', attackEff)] },
      { type: 'Block', lines: [line('pt%', blockPointRate), line('Eff%', blockEff)] },
    );
  }
  rates.push({ type: 'Abwehr', lines: [line('pos%', defensePos)] });
  if (playerId) rates.push({ type: 'Zuspiel', lines: [line('pos%', settingPos)] });
  for (const set of sets) {
    for (const point of set.points) {
      for (const a of point.actions) {
        if (playerId && a.player !== playerId) continue;
        countAction(counts, a);
        if (contacts && a.type === 'Annahme') contacts.add(balance.length);
      }
      balance.push(balanceOf(counts));
      for (const { type, lines } of rates) {
        for (const series of lines) series.values.push(series.measure(counts[type]));
      }
    }
    setEnds.push(balance.length - 1);
  }
  return { balance, rates, counts, setEnds };
}

function playerTrend(set, playerId) {
  const groups = [];
  for (let i = 0; i < set.points.length; i += 5) {
    const counts = emptyCounts();
    const events = [];
    const points = set.points.slice(i, i + 5);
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

function computeStats(players, sets) {
  const rows = new Map(players.map((p) => [p.id, { ...p, c: emptyCounts() }]));
  const team = { name: 'Mannschaft', c: emptyCounts() };
  let rallies = 0;
  let actions = 0;
  for (const set of sets) {
    for (const point of set.points) {
      rallies++;
      for (const a of point.actions) {
        actions++;
        countAction(rows.get(a.player).c, a);
        countAction(team.c, a);
      }
    }
  }
  return { rallies, actions, players: [...rows.values()], team };
}
