// Aktionsdefinitionen und Statistik. Muss mit ACTIONS in app.py übereinstimmen.
const ACTIONS = {
  Annahme: ['Positiv', 'Fehler', 'Neutral'],
  Abwehr: ['Abwehrfehler', 'Abwehrkontakt'],
  Block: ['Blockpunkt', 'Blockfehler', 'Blockberührung'],
  Zuspiel: ['Fehler', 'Fehlerfrei'],
  Aufschlag: ['Ass', 'Fehler', 'Normal'],
  Angriff: ['Angriff Ohne Punkt', 'Mit Punktgewinn', 'Fehler', 'geblockt'],
};
// Direkter Punktgewinn bzw. Fehler (wie Spalte "Punkte" der PDF; "geblockt" zählt dort als Fehler).
const POINT_RESULTS = { Aufschlag: ['Ass'], Angriff: ['Mit Punktgewinn'], Block: ['Blockpunkt'] };
const ERROR_RESULTS = {
  Annahme: ['Fehler'], Abwehr: ['Abwehrfehler'], Block: ['Blockfehler'],
  Zuspiel: ['Fehler'], Aufschlag: ['Fehler'], Angriff: ['Fehler', 'geblockt'],
};
const CONTEXTS = { annPos: 'Nach Annahme Positiv', annNeu: 'Nach Annahme Neutral', abw: 'Nach Abwehrkontakt', none: 'Ohne Zuordnung' };

function emptyCounts() {
  const c = {};
  for (const [type, results] of Object.entries(ACTIONS)) {
    c[type] = {};
    for (const r of results) c[type][r] = 0;
  }
  return c;
}

const total = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);
const sumOf = (c, map) => Object.entries(map).reduce((s, [t, rs]) => s + rs.reduce((x, r) => x + c[t][r], 0), 0);
const pct = (n, d) => (d > 0 ? Math.round((100 * n) / d) + '%' : '–');

function computeStats(players, sets) {
  const rows = new Map(players.map((p) => [p.id, { name: p.name, c: emptyCounts() }]));
  const team = { name: 'Mannschaft', c: emptyCounts() };
  const attacks = {};
  for (const k of Object.keys(CONTEXTS)) attacks[k] = emptyCounts().Angriff;
  let rallies = 0;
  let actions = 0;
  for (const set of sets) {
    for (const point of set.points) {
      rallies++;
      // Angriffskontext = letzte Annahme/Abwehr seit dem letzten eigenen Angriff im selben Ballwechsel.
      let context = 'none';
      for (const a of point.actions) {
        actions++;
        rows.get(a.player).c[a.type][a.result]++;
        team.c[a.type][a.result]++;
        if (a.type === 'Annahme') context = { Positiv: 'annPos', Neutral: 'annNeu' }[a.result] || 'none';
        if (a.type === 'Abwehr') context = a.result === 'Abwehrkontakt' ? 'abw' : 'none';
        if (a.type === 'Angriff') {
          attacks[context][a.result]++;
          context = 'none';
        }
      }
    }
  }
  return { rallies, actions, players: [...rows.values()], team, attacks };
}
