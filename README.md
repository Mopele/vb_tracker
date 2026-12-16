# Volleyball-Tracker

Kleine Web-App zum Erfassen und Auswerten von Volleyballspielen auf dem iPhone. Es gibt ein Flask-Backend, eine JSON-Datei als Speicher und ein Frontend aus reinem HTML/CSS/JS.

## Architektur

- **Backend** ([app.py](app.py)): Es gibt drei JSON-Endpunkte: `GET /api/games`, `GET /api/games/<id>` und `PUT /api/games/<id>`. Der Client sendet immer das ganze Spiel. Der Server prüft alles und speichert dann atomar: erst in eine temporäre Datei, dann `fsync` und `os.replace`. Eine Datei-Sperre verhindert gleichzeitige Schreibzugriffe.
- **Konfliktschutz**: Jedes Spiel hat einen Zähler `rev`. Ein Speichern mit veralteter `rev` wird mit 409 abgelehnt. Das verhindert doppelte Speicherungen durch schnelles Mehrfachtippen und gegenseitiges Überschreiben bei zwei Geräten.
- **Frontend** ([static/](static)): Das Routing läuft über den URL-Hash (`#/g/<spiel>/s/<satz>`). Nach einem Reload oder einem Start vom Home-Bildschirm öffnet sich die zuletzt genutzte Ansicht wieder. [stats.js](static/stats.js) berechnet die Statistik aus den Aktionen, die Scores zusätzlich anhand von Position und Vergleichsniveau. Es werden keine Kennzahlen gespeichert.

```
vb_tracker/
├── app.py                    Flask-Backend, Validierung, JSON-Speicherung
├── requirements.txt          Flask, gunicorn
├── test_app.py               Backend-Tests (unittest)
├── static/
│   ├── index.html            Einstiegsseite + PWA-Metadaten
│   ├── app.js                Oberfläche (Erfassung, Auswertung)
│   ├── stats.js              Aktionsdefinitionen + Statistik
│   ├── style.css
│   ├── manifest.webmanifest
│   └── icon.png              512×512 App-Icon
├── deploy/
│   ├── vb-tracker.service    systemd-Unit
│   └── Caddyfile             Reverse-Proxy-Beispiel
└── data/                     nur lokale Entwicklung (wird automatisch angelegt)
```

### Datenmodell (`games.json`)

```json
{"games": [{"id": "…", "rev": 3, "name": "TSG – SC", "date": "2026-12-12",
  "scoreLevel": "amateur", "players": [{"id": "…", "name": "Luka", "position": "AA"}],
  "sets": [{"id": "…", "status": "open|closed",
    "points": [{"id": "…", "actions": [
      {"id": "…", "player": "<Spieler-ID>", "type": "Angriff", "result": "Mit Punktgewinn", "ts": 1765540000000}]}]}]}]}
```

Die Reihenfolge der Sätze, Punkte und Aktionen ist die Reihenfolge in den Listen. Daraus ergeben sich auch die Satz- und Punktnummern (Index + 1). So können Nummern und Daten nicht auseinanderlaufen.

### Was der Server prüft

- maximal 5 Sätze
- jeder Satz hat mindestens Punkt 1
- optionale Spielerposition `MB`, `AA`, `Z`, `L` oder `DA`; eine leere Auswahl entfernt die Position
- Vergleichsniveau `scoreLevel`: `amateur` (Standard, auch bei alten Spielen), `club`, `elite` oder `off` (kein Score)
- nur bekannte Aktionstypen und Ergebnisse
- Aktionen dürfen nur auf vorhandene Spieler verweisen. Deshalb kann ein Spieler mit Aktionen nicht entfernt werden.
- IDs müssen eindeutig sein
- Längen- und Datumsformat
- beendete Sätze sind schreibgeschützt, bis sie wieder geöffnet werden
- Sätze können nicht gelöscht werden
- Anfragen über 2 MB werden abgelehnt

Ist ein Request fehlerhaft, bleibt die Datei unverändert. Ist die Datei selbst beschädigt, antwortet der Server mit 500 und überschreibt sie nicht.

## Lokal starten (Windows, macOS oder Linux)

```bash
python -m venv venv
venv/bin/pip install -r requirements.txt        # Windows: venv\Scripts\pip
venv/bin/python app.py                          # http://127.0.0.1:8000
venv/bin/python -m unittest test_app.py         # Tests
```

## Deployment auf dem Raspberry Pi (Raspberry Pi OS)

Annahmen: Der Benutzer heißt `pi` und das Projekt liegt in `/home/pi/vb_tracker`. Bei einem anderen Benutzer ersetzt du `pi` in [deploy/vb-tracker.service](deploy/vb-tracker.service).

**1. Dateien kopieren** (vom eigenen Rechner aus, im Projektordner):

```bash
ssh pi@raspberrypi.local "mkdir -p ~/vb_tracker"
scp -r app.py requirements.txt static deploy pi@raspberrypi.local:~/vb_tracker/
```

**2. Auf dem Pi einrichten und kurz testen:**

```bash
sudo apt update && sudo apt install -y python3-venv
cd ~/vb_tracker
python3 -m venv venv
venv/bin/pip install -r requirements.txt
VB_DATA_DIR=/tmp/vbtest venv/bin/gunicorn -b 127.0.0.1:8000 app:app   # Test, mit Strg+C beenden
# in zweitem Terminal: curl http://127.0.0.1:8000/api/games   ->  []
```

**3. Als Dienst starten** (startet bei jedem Neustart automatisch):

```bash
sudo cp deploy/vb-tracker.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now vb-tracker
systemctl status vb-tracker
```

**4. HTTPS mit Caddy:** Voraussetzung ist ein DNS-Eintrag von `MEINE_DOMAIN` auf deine öffentliche IP. Am Router werden die Ports 80 und 443 an den Pi weitergeleitet.

```bash
sudo apt install -y caddy
sudo nano /etc/caddy/Caddyfile   # Inhalt aus deploy/Caddyfile einfügen, MEINE_DOMAIN ersetzen
sudo systemctl reload caddy
```

Caddy holt das Zertifikat automatisch. Läuft dein vorhandener Caddy auf einem anderen Rechner, gibt es zwei Änderungen:
- In der Service-Datei bindest du gunicorn an die LAN-IP des Pi, z. B. `--bind 192.168.1.20:8000`.
- Im Caddyfile steht dann `reverse_proxy 192.168.1.20:8000`.

Flask selbst ist nie direkt öffentlich erreichbar.

**5. iPhone:** Öffne `https://MEINE_DOMAIN` in Safari und wähle Teilen → „Zum Home-Bildschirm“.

### Datenablage, Backup, Updates

- **Datenablage**: Die Daten liegen dauerhaft in `/var/lib/vb_tracker/games.json`. systemd legt das Verzeichnis über `StateDirectory` an. Es liegt bewusst außerhalb des Codeordners.
- **Backup** (jederzeit möglich, die Datei wird nur atomar ersetzt):

  ```bash
  mkdir -p ~/vb-backups && cp /var/lib/vb_tracker/games.json ~/vb-backups/games-$(date +%F).json
  # täglich automatisch: crontab -e
  0 3 * * * cp /var/lib/vb_tracker/games.json /home/pi/vb-backups/games-$(date +\%F).json
  ```

  Zum Wiederherstellen: `sudo systemctl stop vb-tracker`, die Datei nach `/var/lib/vb_tracker/games.json` kopieren und dann `sudo systemctl start vb-tracker`.
- **Update ohne Datenverlust**: Kopiere die geänderten Dateien wie in Schritt 1 und starte dann `sudo systemctl restart vb-tracker`. Hat sich `requirements.txt` geändert, führst du vorher `venv/bin/pip install -r requirements.txt` aus. Die Daten werden dabei nicht berührt. Der Browser prüft statische Dateien bei jedem Laden neu (`max-age=0`).

Ressourcen: Es laufen ein gunicorn-Worker mit 4 Threads, etwa 30–40 MB RAM. Kein Service Worker, kein Hintergrundjob.

## Bedienung

Die obere Navigationsleiste bleibt beim Scrollen sichtbar. Links führt **Home** zur Startseite, rechts öffnen die drei neuesten Spiele nach Spieldatum direkt die jeweilige Spielansicht. Bei gleichem Datum steht das zuletzt angelegte Spiel zuerst. Spiele ohne Datum folgen nach den datierten Spielen.

1. **Startseite**: Spiel mit Name und optionalem Datum anlegen oder ein vorhandenes öffnen.
2. **Spiel**: Spieler hinzufügen, umbenennen (Feld ändern) oder entfernen (nur ohne Aktionen). Die Position beim Anlegen auswählen oder jederzeit neben dem Namen ändern, auch nach Satzende. Die Tasten stehen für MB (Mittelblocker), AA (Außenangreifer), Z (Zuspieler), DA (Diagonalangreifer) und L (Libero). Die gewählte Position ist grün. Erneutes Antippen entfernt die Auswahl. Das Kürzel erscheint hinter dem Namen in den Auswertungstabellen und im Spielerverlauf. Das Vergleichsniveau lässt sich pro Spiel ändern. „Kein Score“ blendet die Bewertung für Mannschaft und Spieler auch im PDF aus. Sätze starten (max. 5), öffnen und auswerten.
3. **Erfassung**:
   - Tippe auf einen Spieler. Dann öffnen sich alle sechs Kategorien mit ihren Ergebnissen. Ein Tipp auf ein Ergebnis fügt die Aktion sofort zum aktuellen Punkt hinzu.
   - Die Farben zeigen die Bewertung: grün = gut, rot = Fehler, grau = neutral. Bei der Annahme: Perfekt | Positiv | Fehler. Beim Angriff: Mit Punktgewinn | Angriff Ohne Punkt | geblockt | Fehler.
   - **Rückgängig** und **Wiederholen** wirken nur auf die Aktionen des aktuellen Punkts.
   - **Nächster Punkt** funktioniert auch ohne Aktion.
   - **Satz beenden** fragt vorher nach. Ein beendeter Satz zeigt seinen Verlauf schreibgeschützt und kann wieder geöffnet werden.

Jede Aktion wird sofort gespeichert. Ein Reload verliert nichts.

4. **Auswertung**: Die Übersicht für Spiel und Satz verwendet die Spaltengruppen der [PDF-Vorlage](prompt/example_analysis.pdf). Auf dem Handy seitlich scrollen; die Spielernamen bleiben mit ihrer Position einzeilig sichtbar. Bei Platzmangel wird nur der Name gekürzt. Antippen öffnet den Spielerverlauf mit dem vollständigen Namen.
   - **Zurück** führt aus einer Satzauswertung wieder zu „Gesamtes Spiel“, wenn du den Satz dort ausgewählt hast. Öffnest du die Auswertung aus der Satzerfassung, kommst du wieder zur Erfassung.
   - „Weitere Kennzahlen“ zeigt vier Diagramme: Punkte minus Fehler, Annahme (`pos%` und `prf%`), Aufschlagfehlerquote (Fehler / alle erfassten Aufschläge einschließlich Normal und Ass) und Abwehr (`pos%`). Bei „Gesamtes Spiel“ laufen alle Ballwechsel fortlaufend über die Satzgrenzen hinweg. Weiße und graue Bereiche markieren die Sätze entsprechend ihrer Länge. Bei Auswahl eines Satzes beginnt die Berechnung mit dessen erstem Ballwechsel. Quoten werden ab der ersten passenden Aktion kumuliert. Ohne neue Aktion bleibt der Wert unverändert.
5. **Spielerverlauf**: Ein Tipp auf einen Namen zeigt zuerst das gesamte Spiel. Die Kurven laufen über alle Ballwechsel ohne Neustart an Satzgrenzen. Darunter lassen sich mehrere Sätze unabhängig auf- und zuklappen. Im einzelnen Satz beginnen alle Werte wieder bei null, Quoten erst mit dem ersten Kontakt.
   - Die Ansicht zeigt die persönliche Punktebilanz (`P-F`) sowie Positivität und Effizienz wie in der Mannschaftsauswertung. Diagramme ohne passende Kontakte im jeweiligen Zeitraum entfallen.
   - Die Kurven zeigen Annahme (`pos%`, `prf%`, mit markierten Kontakten), Aufschlagfehlerquote, Angriff und Block (je `pt%` und `Eff%`), Abwehr und Zuspiel (je `pos%`). Bei Angriff und Block ist `pt%` die Zahl der direkten Punkte geteilt durch alle Kontakte der jeweiligen Art. Bei Mittelblockern entfällt nur die persönliche Abwehrkurve. Ihre Abwehraktionen zählen weiterhin in Statistik und Score.
   - Im aufgeklappten Satz zeigen Balken Punkte (grün) und Fehler (rot) in Abschnitten von fünf Ballwechseln. Der letzte Abschnitt kann kürzer sein. `err%` bezieht sich auf alle Aktionen dieses Spielers im Abschnitt, nicht auf die Zahl der Ballwechsel. Abschnitt antippen, um die einzelnen Aktionen mit Ballwechselnummer zu sehen.
6. **PDF-Export**: In jeder Auswertung (Satz oder ganzes Spiel) gibt es „Als PDF exportieren“. Der Button öffnet den Druckdialog des Browsers mit einer eigenen Drucklayout-Ansicht (A4, ohne Navigation und Buttons). Der Dateiname wird aus Spiel und Satz vorgeschlagen. Eine Bibliothek ist dafür nicht nötig.
   - **iPhone**: Drucken → oben auf „Teilen“ → „In Dateien sichern“.
   - **Mac/PC**: Ziel „Als PDF speichern“ wählen.

## Spieler- und Spiel-Score (1–100)

Die Anzeige im Spielerverlauf bewertet alle Aktionen des Spielers über das gesamte Spiel. Die Spielauswertung bewertet die **gesammelten Mannschaftsaktionen**, nicht den Durchschnitt der Spielerscores. **50** entspricht dem Richtwert für die erfasste Mischung an Kontakten. Ohne Aktionen gibt es keine Bewertung. Auch beim Import zählen alle vorhandenen Kontakte: Wer nur Fehler und keine normalen Aufschläge oder fehlerfreien Zuspiele einträgt, verzerrt den Score.

Dies ist ein eigenes Vergleichsmodell, **kein offizielles Rating, Spielstand oder Maß für die Siegchance**. Die Daten enthalten keine Gegneraktionen oder Ballwechselgewinner. Als Standard gilt **Herren – Amateur / unterste Liga** (80 % der Referenz), daneben gibt es Verein / fortgeschritten (90 %) und Spitzenniveau (100 %). Die Abstufungen sind Modellannahmen, keine gemessenen Normwerte deutscher Amateurklassen. Die Berechnung läuft lokal, ohne Netzabfrage oder Versand von Spieldaten.

- **Kontaktwert**: 1 für Ass, Angriffspunkt, Blockpunkt, perfekte Annahme, Abwehrkontakt oder fehlerfreies Zuspiel. 0,5 für normalen Aufschlag, Angriff ohne Punkt, Blockberührung oder positive Annahme. 0 für Fehler und geblockte Angriffe. Ein Zuspielfehler beeinflusst die Qualität, nicht `P-F`.
- **Gewichte**: Die folgenden Schwerpunkte stehen direkt neben dem Score und zählen doppelt, alle anderen Kontakte einfach. Ohne Position zählt jeder Kontakt einfach. Für Kategorien außerhalb des Schwerpunkts gelten die allgemeinen Referenzen.

| Profil | Referenz des Kontaktwerts vor Niveauanpassung |
|---|---|
| Allgemein | Angriff 0,6661 · Block 0,3841 · Aufschlag 0,4307 · Annahme 0,5795 · Abwehr 0,7550 · Zuspiel 0,8350 |
| Mannschaft | Angriff, Block und Aufschlag wie allgemein |
| MB | Angriff 0,7326 · Block 0,3967 |
| AA | Angriff 0,6479 · Annahme 0,5731 |
| Z | Zuspiel 0,8350 |
| L | Annahme 0,6004 · Abwehr 0,7404 |
| DA | Angriff 0,6604 · Aufschlag 0,4111 |

**Skalierung**: `A` ist die gewichtete Summe der Kontaktwerte, `R` die gewichtete Summe der zugehörigen Referenzen mal Niveaufaktor und `M` die Summe der Gewichte. Zwischen `(0, 1)`, `(R, 50)` und `(M, 100)` wird linear interpoliert. Bei weniger als fünf Kontakten wird die Abweichung von 50 mit `Anzahl / 5` multipliziert. Erst am Ende wird auf eine ganze Zahl gerundet.

### Herkunft der Richtwerte

- [Volleyball World: Männer-VNL 2025, Kader](https://www.volleyballworld.com/volleyball/competitions/volleyball-nations-league/2025/teams/men), [Spielerstatistiken](https://www.volleyballworld.com/volleyball/competitions/volleyball-nations-league/2025/player-statistics/men) und [Teamstatistiken](https://www.volleyballworld.com/volleyball/competitions/volleyball-nations-league/2025/team-statistics/men): 335 gelistete Spieler aus 18 Teams nach Land und Name den Kaderpositionen zugeordnet. Summen pro Rolle bzw. über alle Teams, nicht Mittelwerte der Spielerquoten. Für Angriff, Block, Aufschlag und Annahme: `(Erfolge + 0,5 × übrige Versuche ohne Fehler) / alle Versuche`. Beispiel MB im Angriff: `(2406 + 0,5 × 1340) / 4199 ≈ 0,7326`. Für die Abwehr: `1 − Errors / Total`. Die Einteilung in der App ist vereinfacht, insbesondere bei Annahme und Abwehr.
- [González-Silva et al. (2020), Tabelle 5](https://doi.org/10.3389/fpsyg.2020.00222): Nach positiver Annahme waren 46,9 % der Zuspiele gut und 36,6 % perfekt. Diese 83,5 % dienen als Näherung für die hier erfasste Zuspielqualität, nicht als Quote aller Zuspiele oder als Anteil ohne technischen Punktverlust.
- Die [Befragung von 20 Volleyballtrainern](https://doi.org/10.14198/jhse.2023.182.10) unterscheidet Punkte, Fehler und weitergespielte Aktionen. Eine [Auswertung von 208 Männer-VNL-Spielen](https://doi.org/10.55860/nf5xy697) vergleicht unter anderem Angriffs-, Block- und Aufschlagpunkte von Gewinnern und Verlierern. Diese Arbeiten motivieren die Auswahl der Kennzahlen, nicht die konkrete Gewichtung oder die 1–100-Skala.

## Statistik-Zuordnung zur PDF-Vorlage

| Gruppe | Spalten in der Übersicht |
|---|---|
| Punkte | pt · err · P-F |
| Aufschlag | tot · err · pt |
| Annahme | tot · err · prf% · pos% |
| Angriff | tot · err · blo · pt · pt% · Eff% |
| Abwehr | tot · err · pos% |
| Block | tot · err · pt |

`tot` = Gesamtzahl, `blo` = geblockt, `pt%` = Punktquote, `Eff%` = Effizienz. Ein Punkt (`.`) steht in der Haupttabelle für null, `–` für nicht erfasste oder nicht berechenbare Werte. Das Netzdiagramm zeigt `pos%` für Annahme, Abwehr und Zuspiel.

Die Vorlage bewertet mit `++ + - / =` (`=` = Fehler, `/` beim Angriff = geblockt). Die Formeln habe ich an den Zahlen der PDF nachgerechnet. Beispiel Luka, Angriff Eff. = (27 − 5) / 59 = 37 %. „Geblockt“ wird dort bei der Effizienz nicht abgezogen, zählt aber in der Punktespalte als Fehler.

| Meine Kategorie | PDF-Klasse | Kennzahlen in der App |
|---|---|---|
| Aufschlag: Ass / Fehler / Normal | `++` / `=` / `+ - /` (nicht unterscheidbar) | pt, err, Fehlerquote, **Eff. = (Ass − Fehler) / Ges.** wie in der PDF |
| Annahme: Perfekt / Positiv / Fehler | `++` / `+` / `=` | **pos% = (Perfekt + Positiv) / tot**, **prf% = Perfekt / tot**, **Eff. = (Perfekt + Positiv − Fehler) / tot** |
| Angriff: Mit Punktgewinn / Fehler / geblockt / Angriff Ohne Punkt | `++` / `=` / `/` / `+ -` | **Pkt. % = Punkt / Ges.**, **Eff. = (Punkt − Fehler) / Ges.** wie in der PDF |
| Abwehr: Abwehrfehler / Abwehrkontakt | `=` / `++ + - /` | tot, err, **pos% = (tot − err) / tot**, **Eff. = (Abwehrkontakte − Abwehrfehler) / tot** |
| Block: Blockpunkt / Blockfehler / Blockberührung | `++` / `=` / Rest | pt, err, **pt% = Blockpunkte / tot**, **Eff. = (Punkt − Fehler) / Ges.** |
| Zuspiel: Fehler / Fehlerfrei | eigene Qualitätsbewertung | tot, err, **pos% = Fehlerfrei / tot** |

Im Balkendiagramm „Effizienz“ zählen bei der Annahme wie in der PDF perfekte und positive Annahmen als Erfolg. Bei der Abwehr unterscheidet die App nur Kontakt und Fehler. Sie wertet deshalb jeden fehlerfreien Kontakt als Erfolg, während die PDF dafür nur `++` und `+` zählt.

Für die Kompatibilität mit bestehenden Spielen bleiben die Annahme-Codes im JSON unverändert: `Positiv` steht für **Perfekt**, `Neutral` für **Positiv**, `Fehler` für **Fehler**. Erfassung, Verlauf und Auswertung verwenden dieselbe Zuordnung.

- **Punkte (pt)** = Ass + Mit Punktgewinn + Blockpunkt.
- **Fehler unter Punkte (err)** = Annahme-, Aufschlag-, Angriffs-, Abwehr- und Blockfehler sowie „geblockt“.
- **P−F** = Punkte − Fehler. Die Haupttabelle ist pro Satz und für das gesamte Spiel absteigend nach P−F sortiert. Bei Gleichstand bleibt die Reihenfolge der Spielerliste erhalten.

Die Werte zählen Aktionen und sind kein Spielstand: Mehrere Aktionen in einem Ballwechsel bleiben mehrere Aktionen, und Gegnerfehler werden nicht erfasst.

**Zuspiel**: Die Tabelle zeigt nur Spieler mit erfassten Zuspielen im ausgewählten Zeitraum. `tot` = Fehler + Fehlerfrei. Ein Zuspielfehler ist kein Punktverlust und geht weder in `err` der Punktespalte noch in die Punktebilanz oder die roten Balken des Spielerverlaufs ein. Beim Block umfasst `tot` Blockpunkte, Blockfehler und Blockberührungen.

Die Mannschaftszeile summiert dieselben Ereignisse wie die Spielerzeilen und stimmt deshalb immer mit deren Summe überein. Prozente werden gerundet. Ist der Nenner 0, erscheint „–“.

**Nicht berechnet, weil nicht erfasst**: Spielstand, Satzergebnis, Satz- oder Spielsieger, Dauer, Notizen und „Allgemein“-Punkte bzw. -Fehler. Ebenso nicht berechnet:
- Positivität von Aufschlag, Angriff und Block (braucht die Trennung von `+` und `-`)
- Effizienz des Zuspiels
- Rotationen, Feldpositionen innerhalb eines Ballwechsels und Angriffsverteilungen

## Annahmen (konservativ gewählt)

- Undo/Redo: „Rückgängig“ entfernt die letzte Aktion des aktuellen Punkts aus den gespeicherten Daten. Der Redo-Verlauf gilt nur für die laufende Browser-Sitzung und den aktuellen Punkt. Nach einem Reload oder „Nächster Punkt“ ist er leer. Rückgängig wirkt nicht über die Punktgrenze hinweg.
- „Satz beenden“ behält den aktuellen Punkt, auch wenn er leer ist (Ballwechsel ohne Aktion).
- „Nächster Punkt“ ignoriert einen erneuten Tipp innerhalb von 1 Sekunde (Doppeltipp-Schutz). Zusätzlich lehnt der Server veraltete Revisionen ab.
- Mehrere Sätze dürfen gleichzeitig offen sein. Satz- und Spiellöschen gibt es bewusst nicht. Bei Bedarf bearbeitest du dafür die JSON-Datei, während der Dienst gestoppt ist.
- Die Aktionsdefinitionen stehen in [app.py](app.py) (Validierung) und [static/stats.js](static/stats.js) (Oberfläche). Wer sie ändert, muss beide Stellen anpassen.

## Geprüft

- **Automatisch** ([test_app.py](test_app.py)):
  - leere Daten
  - Position und Vergleichsniveau nach Satzende ändern, Position zurücksetzen
  - mehrere Aktionen desselben Spielers pro Punkt in richtiger Reihenfolge
  - doppelte bzw. veraltete Requests (409)
  - Satzlimit 5
  - Schreibschutz beendeter Sätze und Wiederöffnen
  - fehlerhafte Eingaben ändern die Datei nicht
  - beschädigte Datei wird nicht überschrieben
  - Spieler entfernen
- **Im Browser** (iPhone-Viewport 390×844):
  - Spiel und Spieler anlegen
  - Positionen und Vergleichsniveau auswählen und nach einem Reload ändern, Spieler- und Spiel-Score prüfen
  - Blockberührung + Angriff desselben Spielers in einem Punkt
  - Undo/Redo
  - Doppeltipp auf „Nächster Punkt“ erzeugt nur einen Punkt
  - Reload setzt am selben Punkt mit denselben Aktionen fort
  - Satz beenden (mit Bestätigung), Verlauf, Wiederöffnen
  - 5 Sätze, danach kein weiterer Satz möglich
  - Satz- und Spielauswertung (Summen, Verlauf, Annahmen und Zuspiel)
