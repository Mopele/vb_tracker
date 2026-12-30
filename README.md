# Volleyball-Tracker

Kleine Web-App zum Erfassen und Auswerten von Volleyballspielen auf dem iPhone. Es gibt ein Flask-Backend, eine JSON-Datei als Speicher und ein Frontend aus reinem HTML/CSS/JS.

## Architektur

- **Backend** ([app.py](app.py)): Spiele laufen über `GET /api/games` (mit `?full=1` samt allen Sätzen), `GET /api/games/<id>`, `PUT /api/games/<id>`, `DELETE /api/games/<id>` und `DELETE /api/games/<id>/sets/<satz>`. Für Anmeldung und Namen gibt es `GET /api/session`, `POST /api/login`, `POST /api/logout` und `POST /api/name`. Beim Speichern sendet der Client immer das ganze Spiel. Der Server prüft alles und speichert dann atomar: erst in eine temporäre Datei, dann `fsync` und `os.replace`. Eine Datei-Sperre verhindert gleichzeitige Schreibzugriffe.
- **Konfliktschutz**: Jedes Spiel hat einen Zähler `rev`. Ein Speichern mit veralteter `rev` wird mit 409 abgelehnt. Das verhindert doppelte Speicherungen durch schnelles Mehrfachtippen und gegenseitiges Überschreiben bei zwei Geräten.
- **Admin-Login**: Lesen darf jeder. Jeder schreibende Zugriff auf Spiele verlangt auf dem Server ein signiertes Login-Cookie (`HttpOnly`, 30 Tage gültig). Der Schlüssel dafür entsteht beim ersten Start als `secret_key` im Datenverzeichnis.
- **Frontend** ([static/](static)): Das Routing läuft über den URL-Hash (`#/g/<spiel>/s/<satz>`). Nach einem Reload oder einem Start vom Home-Bildschirm öffnet sich die zuletzt genutzte Ansicht wieder. [stats.js](static/stats.js) berechnet den Spielstand aus den Punktgewinnern und die Bewertungen aus den Aktionen, der Position und dem Vergleichsniveau. Für die Startseite liefert `GET /api/games` das Vergleichsniveau und nach Typ und Ergebnis zusammengefasste Aktionen (`actionCounts`). Es werden keine Kennzahlen gespeichert.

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

Die Datei wird beim Speichern als UTF-8 mit zwei Leerzeichen Einrückung pro Ebene geschrieben. Bereits vorhandene kompakte Dateien werden beim nächsten Speichern automatisch formatiert.

```json
{"games": [{"id": "…", "rev": 3, "name": "TSG – SC", "date": "2026-12-12",
  "scoreLevel": "amateur", "players": [{"id": "…", "name": "Luka", "position": "AA"}],
  "sets": [{"id": "…", "status": "open|closed",
    "points": [{"id": "…", "won": true, "actions": [
      {"id": "…", "player": "<Spieler-ID>", "type": "Angriff", "result": "Mit Punktgewinn", "ts": 1765540000000}]}]}]}]}
```

Ein gelöschtes Spiel oder ein gelöschter Satz bekommt zusätzlich `"deleted": true`. Alle Daten bleiben in der Datei, der Server liefert sie aber nicht mehr aus. Zum Wiederherstellen den Dienst stoppen und das Feld in der JSON-Datei entfernen. Nach dem Wiederherstellen eines Satzes darf das Spiel höchstens 5 sichtbare Sätze haben.

Die Reihenfolge der Sätze, Punkte und Aktionen ist die Reihenfolge in den Listen. Daraus ergeben sich auch die Satz- und Punktnummern (Index + 1). So können Nummern und Daten nicht auseinanderlaufen.

### Was der Server prüft

- Admin-Anmeldung für jede Änderung an Spielen (sonst 401)
- maximal 5 Sätze, gelöschte zählen nicht mit
- jeder Satz hat mindestens Punkt 1
- optionales `won` pro Ballwechsel: `true` = eigener Punkt, `false` = Punkt für den Gegner. Bei laufenden Ballwechseln und in älteren Spielen kann das Feld fehlen.
- optionale Spielerposition `MB`, `AA`, `Z`, `L` oder `DA`; eine leere Auswahl entfernt die Position
- Vergleichsniveau `scoreLevel`: `amateur` (Standard, auch bei alten Spielen), `club`, `elite` oder `off` (kein Score)
- nur bekannte Aktionstypen und Ergebnisse
- Aktionen dürfen nur auf vorhandene Spieler verweisen. Deshalb kann ein Spieler mit Aktionen nicht entfernt werden, auch wenn sie in einem gelöschten Satz liegen.
- IDs müssen eindeutig sein
- Längen- und Datumsformat
- beendete Sätze sind schreibgeschützt, bis sie wieder geöffnet werden
- Sätze verschwinden nur über den Lösch-Endpunkt, nicht durch Weglassen beim Speichern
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

### Admin-Zugang ändern

Voreingestellt sind Benutzername `admin` und Passwort `admin`. **Ist die App aus dem Internet erreichbar, solltest du das Passwort ändern**, sonst kann praktisch jeder die Daten bearbeiten. Trage dazu in der systemd-Unit unter `[Service]` eigene Werte ein:

```ini
Environment=VB_ADMIN_USER=admin
Environment=VB_ADMIN_PASSWORD=EIGENES_PASSWORT
```

Danach `sudo systemctl daemon-reload && sudo systemctl restart vb-tracker`. Nach einer Änderung müssen sich alle Geräte neu anmelden.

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

Zum Ändern des Spielnamens das Spiel öffnen, neben dem Titel auf **Umbenennen** tippen, den neuen Namen eingeben (1–80 Zeichen) und **Speichern** wählen. Das geht auch nach Satzende.

**Einstellungen** (über die Startseite):
- **Admin**: Ohne Anmeldung zeigt die App alles nur an. Anlegen, Erfassen, Ändern und Löschen erscheinen erst nach dem Login.
- **Mein Name**: Der Name wird in Tabellen, Verlauf, Erfassung und Passverteilung hervorgehoben. Groß- und Kleinschreibung ist egal, sonst muss er wie in den Spielen geschrieben sein. Er liegt als Cookie im Browser (ein Jahr) und braucht keine Anmeldung.

1. **Startseite**: Spiel mit Name und optionalem Datum anlegen oder ein vorhandenes öffnen. Bei aktivem Vergleichsniveau steht ab der ersten Aktion neben dem Spiel derselbe Mannschafts-Score (1–100) wie in der Spielauswertung.
2. **Spiel**: Spieler hinzufügen, umbenennen (Feld ändern) oder entfernen (nur ohne Aktionen). Die Position beim Anlegen auswählen oder jederzeit neben dem Namen ändern, auch nach Satzende. Die Tasten stehen für MB (Mittelblocker), AA (Außenangreifer), Z (Zuspieler), DA (Diagonalangreifer) und L (Libero). Die gewählte Position ist grün. Erneutes Antippen entfernt die Auswahl. Das Kürzel erscheint hinter dem Namen in den Auswertungstabellen und im Spielerverlauf. Unter **Spieler aus anderem Spiel übernehmen** ein früheres Spiel wählen: Dessen Spieler werden samt Positionen kopiert. Namen, die schon vorhanden sind, werden übersprungen. Das Vergleichsniveau lässt sich pro Spiel ändern. „Kein Score“ blendet die Bewertung für Mannschaft und Spieler auch im PDF aus. Sätze starten (max. 5), öffnen, auswerten und über 🗑 nach einer Rückfrage löschen. Die übrigen Sätze rücken in der Nummerierung nach. Ganz unten lässt sich nach einer Rückfrage das gesamte Spiel löschen.
3. **Erfassung**:
   - Tippe auf einen Spieler. Dann öffnen sich alle sechs Kategorien mit ihren Ergebnissen. Ein Tipp auf ein Ergebnis fügt die Aktion sofort zum aktuellen Punkt hinzu.
   - Die Spieler stehen alphabetisch. Libero (L) ist hellblau, Zuspieler (Z) hellgrün und Außenangreifer (AA) hellgrau hinterlegt.
   - Die Kategorien sind nach Position sortiert: **Z** Zuspiel, Abwehr, Block, Annahme, Aufschlag, Angriff · **L** Abwehr, Annahme, Zuspiel, Block, Aufschlag, Angriff · **AA/DA** Abwehr, Angriff, Block, Annahme, Aufschlag, Zuspiel · **MB** Angriff, Block, Abwehr, Annahme, Zuspiel, Aufschlag. Ohne Position gilt Annahme, Abwehr, Block, Zuspiel, Aufschlag, Angriff. Bei der ersten Aktion eines Punkts steht nach unserem Punkt **Aufschlag** oben, nach einem Gegnerpunkt **Annahme**. Im ersten Punkt eines Satzes gilt die Reihenfolge der Position.
   - Die Farben zeigen die Bewertung: grün = gut, rot = Fehler, grau = neutral. Bei der Annahme: Perfekt | Positiv | Neutral | Fehler. Beim Angriff: Mit Punktgewinn | Angriff Ohne Punkt | geblockt | Fehler.
   - Beim Zuspiel: Blockfrei | Fehlerfrei | Fehler. Nur wenn das Zuspiel selbst unmittelbar den Punkt kostet, wählst du Fehler. Ein späterer Angriffsfehler ist kein Zuspielfehler.
   - **Rückgängig** und **Wiederholen** wirken nur auf die Aktionen des aktuellen Punkts.
   - **Nächster Punkt** fragt „Punkt gewonnen?“. **Ja** gibt uns einen Punkt, **Nein** dem Gegner, auch ohne erfasste Spieleraktion. **Abbrechen** lässt den Ballwechsel offen. Erst nach der Auswahl wird der Punktgewinner zusammen mit dem nächsten Eingabeplatz gespeichert.
   - Entscheidet eine Aktion den Punkt (Ass, Angriffs- oder Blockpunkt für uns, jeder Fehler und „geblockt“ für den Gegner), fragt die App sofort „Punkt vorbei?“. **Ja, nächster Punkt** wertet den Punkt für die angezeigte Seite und öffnet den nächsten. **Nein, weiter erfassen** lässt den Ballwechsel offen.
   - **Satz beenden** fragt ebenfalls nach dem letzten Punktgewinner. Ist der nächste Punkt schon geöffnet, aber noch leer, kannst du **Ohne weiteren Punkt beenden** wählen. Der beendete Satz zeigt den Verlauf schreibgeschützt. Nach dem Wiederöffnen kannst du den letzten Punkt bestätigen oder korrigieren, ohne ihn doppelt zu zählen.

Jede Aktion wird sofort gespeichert. Ein Reload verliert nichts.

4. **Auswertung**: Die Übersicht für Spiel und Satz verwendet die Spaltengruppen der [PDF-Vorlage](prompt/example_analysis.pdf). Auf dem Handy seitlich scrollen; die Spielernamen bleiben mit ihrer Position einzeilig sichtbar. Bei Platzmangel wird nur der Name gekürzt. Antippen öffnet den Spielerverlauf mit dem vollständigen Namen.
   - **Zurück** führt aus einer Satzauswertung wieder zu „Gesamtes Spiel“, wenn du den Satz dort ausgewählt hast. Öffnest du die Auswertung aus der Satzerfassung, kommst du wieder zur Erfassung.
   - **Spielstand (Wir : Gegner)**: Die Übersicht zeigt die Punkte pro Satz und insgesamt sowie die gewonnenen, beendeten Sätze. Unter „Weitere Kennzahlen“ zeigen zwei Linien die tatsächlichen Punkte: Wir (blau) und Gegner (orange gestrichelt). Im gesamten Spiel werden sie über alle Sätze addiert, im einzelnen Satz beginnen sie bei 0:0. Das funktioniert auch ohne Spieleraktionen und bei „Kein Score“.
   - Fehlt für einen abgeschlossenen Ballwechsel der Punktgewinner, ist der betreffende Spielstand unbekannt (`–`). Für diesen Zeitraum wird keine Spielstandskurve gezeichnet. Die Aktionsstatistik bleibt verfügbar.
   - **P-F** zeigt für Mannschaft und Spieler die laufende Bilanz als einzelne Linie: direkte Punkte minus Fehler. Sie startet bei 0 und kann unter die Nulllinie fallen. Neutrale Aktionen verändern die Bilanz nicht.
   - **Gestapelte Diagramme**: Unter „Weitere Kennzahlen“ und im Spielerverlauf gibt es jeweils einen Schalter. **Ein** (Standard) zeigt gestapelte Flächen, **Aus** die Quoten aller erfassten Kategorien als Linien. Spielstand und P-F bleiben Linien. Der Browser merkt sich die Auswahl für Mannschaft und Spieler getrennt auf dem Gerät. Sie gilt jeweils für das gesamte Spiel und die einzelnen Sätze, auch beim PDF-Export.
   - **Gestapelte Flächen** für Mannschaft und Spieler zeigen die bisherigen Anteile je Aktionskategorie. Jeder Stapel ergibt 100 %. Grün = positiv, Grau = neutral, Rot = Fehler. Bei Annahme und Zuspiel ist Dunkelgrün (perfekt bzw. blockfrei) Teil von `pos%`, wird aber nur einmal gestapelt. Die Annahme-Legende zeigt deshalb **Positiv** inklusive Perfekt (= `pos%`) und darunter **davon Perfekt** (= `prf%`). Die Abwehr hat nur Kontakt und Fehler.
   - Die Anteile beginnen mit dem ersten Kontakt der jeweiligen Art und bleiben ohne weitere Kontakte unverändert. Gestrichelte senkrechte Linien markieren die Satzgrenzen. Die Legende zeigt die Anteile am Ende des gewählten Zeitraums. Sie werden über die Grenzen der Farbflächen gerundet, damit ihre Summe 100 % bleibt.
      - **Passverteilung**: Unter „Weitere Kennzahlen“ zeigen zwei Kreisdiagramme, wie sich die Angriffe auf Positionen und auf Spieler verteilen, jeweils für das gesamte Spiel oder den gewählten Satz. Jeder Angriff zählt als Pass auf den Angreifer, auch ohne erfasstes Zuspiel. Maßgeblich ist die aktuell eingetragene Position, Spieler ohne Position erscheinen als „ohne Position“. Ab zehn Angreifern werden die kleinsten unter „Übrige“ zusammengefasst.
   - **Erweiterte Kennzahlen**: Der Schalter blendet eine Tabelle mit Ann→Ang, Abw→Ang, Abw→Zus und Ann→Zus ein. Der Browser merkt sich die Auswahl. Die Definitionen stehen unter [Folgeaktionen](#folgeaktionen).
5. **Spielerverlauf**: Ein Tipp auf einen Namen zeigt zuerst das gesamte Spiel. Die Kurven laufen über alle Ballwechsel ohne Neustart an Satzgrenzen. Darunter lassen sich mehrere Sätze unabhängig auf- und zuklappen. Im einzelnen Satz beginnen alle Werte wieder bei null, Quoten erst mit dem ersten Kontakt.
   - Die Ansicht zeigt die persönliche Punktebilanz (`P-F`) sowie Positivität und Effizienz wie in der Mannschaftsauswertung. Diagramme ohne passende Kontakte im jeweiligen Zeitraum entfallen.
   - Die Kurven zeigen Annahme und Zuspiel (je `pos%` und `prf%`, bei Annahme mit markierten Kontakten), Aufschlagfehlerquote, Angriff und Block (je `pt%` und `Eff%`) sowie Abwehr (`pos%`). Bei Angriff und Block ist `pt%` die Zahl der direkten Punkte geteilt durch alle Kontakte der jeweiligen Art. Bei Mittelblockern entfällt nur die persönliche Abwehrkurve. Ihre Abwehraktionen zählen weiterhin in Statistik und Score.
   - Im aufgeklappten Satz zeigen Balken Punkte (grün) und Fehler (rot) in Abschnitten von fünf Ballwechseln. Der letzte Abschnitt kann kürzer sein. `err%` bezieht sich auf alle Aktionen dieses Spielers im Abschnitt, nicht auf die Zahl der Ballwechsel. Abschnitt antippen, um die einzelnen Aktionen mit Ballwechselnummer zu sehen.
6. **PDF-Export**: In jeder Auswertung (Satz oder ganzes Spiel) gibt es „Als PDF exportieren“. Der Button öffnet den Druckdialog des Browsers mit einer eigenen Drucklayout-Ansicht (A4, ohne Navigation und Buttons). Der Dateiname wird aus Spiel und Satz vorgeschlagen. Eine Bibliothek ist dafür nicht nötig.
   - **Gesamtbericht**: Unter **Einstellungen** erzeugt „Gesamtbericht als PDF exportieren“ eine einzige Datei im selben Layout: alle Spieler (kumuliert), alle Spiele als Tabelle, danach jedes Spiel ab einer neuen Seite mit Tabellen und allen Diagrammen. Die erweiterten Kennzahlen sind immer enthalten, unabhängig vom Schalter. Einzelne Sätze und Spielerverläufe sind nicht enthalten, Spiele ohne Daten fehlen. Nach dem Druckdialog bleibt der Bericht als Vorschau offen, dort lässt sich auch die Diagrammart umschalten. Eine Anmeldung ist nicht nötig.
   - **iPhone**: Drucken → oben auf „Teilen“ → „In Dateien sichern“.
   - **Mac/PC**: Ziel „Als PDF speichern“ wählen.

7. **Meine Stats**: Summen und Werte je Spiel für den eingetragenen Namen. Ein Tipp auf ein Spiel öffnet den Spielerverlauf.
8. **Alle Spieler**: Kumulierte Werte über alle Spiele mit Anzahl der Spiele und Sätze. Ein Tipp auf einen Namen zeigt dessen Werte je Spiel. Spieler werden über den Namen zusammengeführt: Unterschiedliche Schreibweisen gelten als verschiedene Spieler, gleiche Namen als derselbe.
9. **Spiele vergleichen**: **Zwei Spiele** stellt Positivität, Effizienz und alle Diagramme aus „Weitere Kennzahlen“ nebeneinander. **Alle Spiele** zeigt sie für jedes Spiel, das neueste ganz links, dazu die Mannschaftswerte aller Spiele als Tabelle. Spiele ohne erfasste Daten fehlen. Auf dem Handy seitlich scrollen.

## Spieler- und Spiel-Score (1–100)

Die Anzeige im Spielerverlauf bewertet alle Aktionen des Spielers über das gesamte Spiel. Die Spielauswertung bewertet die **gesammelten Mannschaftsaktionen**, nicht den Durchschnitt der Spielerscores. **50** entspricht dem Richtwert für die erfasste Mischung an Kontakten. Ohne Aktionen gibt es keine Bewertung. Auch beim Import zählen alle vorhandenen Kontakte: Wer nur Fehler und keine normalen Aufschläge oder fehlerfreien Zuspiele einträgt, verzerrt den Score.

Dies ist ein eigenes Vergleichsmodell, **kein offizielles Rating, Spielstand oder Maß für die Siegchance**. Die Punktgewinner beeinflussen diese Bewertung nicht. Als Standard gilt **Herren – Amateur / unterste Liga** (80 % der Referenz), daneben gibt es Verein / fortgeschritten (90 %) und Spitzenniveau (100 %). Die Abstufungen sind Modellannahmen, keine gemessenen Normwerte deutscher Amateurklassen. Die Berechnung läuft lokal, ohne Netzabfrage oder Versand von Spieldaten.

- **Kontaktwert**: 1 für Ass, Angriffspunkt, Blockpunkt, perfekte Annahme, Abwehrkontakt sowie blockfreies oder fehlerfreies Zuspiel. 0,5 für normalen Aufschlag, Angriff ohne Punkt, Blockberührung oder positive Annahme. 0 für neutrale Annahmen, Fehler und geblockte Angriffe.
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
| Annahme | tot · err · neu · prf% · pos% |
| Angriff | tot · err · blo · pt · pt% · Eff% |
| Abwehr | tot · err · pos% |
| Block | tot · err · pt |

`tot` = Gesamtzahl, `blo` = geblockt, `pt%` = Punktquote, `Eff%` = Effizienz. Ein Punkt (`.`) steht in der Haupttabelle für null, `–` für nicht erfasste oder nicht berechenbare Werte. Das Netzdiagramm „Positivität“ zeigt wie die Vorlage eine Fläche über alle sechs Kategorien: `pos%` für Annahme, Abwehr und Zuspiel. Für Angriff, Aufschlag und Block gibt es nur im Diagramm eine vereinfachte Quote ohne Fehler, weil `+` und `-` nicht getrennt erfasst werden: Angriff = (Mit Punktgewinn + Ohne Punkt) / tot, Aufschlag = (Ass + Normal) / tot, Block = (Blockpunkt + Blockberührung) / tot. Kategorien ohne Kontakte zeigen `–` und liegen in der Mitte, ohne Punkt.

Die Vorlage bewertet mit `++ + - / =` (`=` = Fehler, `/` beim Angriff = geblockt). Die Formeln habe ich an den Zahlen der PDF nachgerechnet. Beispiel Luka, Angriff Eff. = (27 − 5) / 59 = 37 %. „Geblockt“ wird dort bei der Effizienz nicht abgezogen, zählt aber in der Punktespalte als Fehler.

| Meine Kategorie | PDF-Klasse | Kennzahlen in der App |
|---|---|---|
| Aufschlag: Ass / Fehler / Normal | `++` / `=` / `+ - /` (nicht unterscheidbar) | pt, err, Fehlerquote, **Eff. = (Ass − Fehler) / Ges.** wie in der PDF |
| Annahme: Perfekt / Positiv / Neutral / Fehler | `++` / `+` / `- /` / `=` | neu = Neutral, **pos% = (Perfekt + Positiv) / tot**, **prf% = Perfekt / tot**, **Eff. = (Perfekt + Positiv − Fehler) / tot** |
| Angriff: Mit Punktgewinn / Fehler / geblockt / Angriff Ohne Punkt | `++` / `=` / `/` / `+ -` | **Pkt. % = Punkt / Ges.**, **Eff. = (Punkt − Fehler) / Ges.** wie in der PDF |
| Abwehr: Abwehrfehler / Abwehrkontakt | `=` / `++ + - /` | tot, err, **pos% = (tot − err) / tot**, **Eff. = (Abwehrkontakte − Abwehrfehler) / tot** |
| Block: Blockpunkt / Blockfehler / Blockberührung | `++` / `=` / Rest | pt, err, **pt% = Blockpunkte / tot**, **Eff. = (Punkt − Fehler) / Ges.** |
| Zuspiel: Blockfrei / Fehlerfrei / Fehler | eigene Bewertung | tot, Blockfrei, Fehlerfrei, err, **prf% = Blockfrei / tot**, **pos% = (Blockfrei + Fehlerfrei) / tot** |

Im Balkendiagramm „Effizienz“ zählen bei der Annahme wie in der PDF perfekte und positive Annahmen als Erfolg. Bei der Abwehr unterscheidet die App nur Kontakt und Fehler. Sie wertet deshalb jeden fehlerfreien Kontakt als Erfolg, während die PDF dafür nur `++` und `+` zählt.

Bei Annahme und Zuspiel enthält `pos%` immer `prf%`. Beispiel: Je eine perfekte, positive, neutrale und fehlerhafte Annahme ergeben 25 % perfekt und 50 % positiv. Neutral zählt zur Gesamtzahl, aber weder als Erfolg noch als Fehler.

Für die Kompatibilität mit bestehenden Spielen bleiben die bisherigen Annahme-Codes im JSON unverändert: `Positiv` steht für **Perfekt**, `Neutral` für **Positiv**, `Fehler` für **Fehler**. Der neue Code `Spielbar` steht für **Neutral**. Erfassung, Verlauf und Auswertung verwenden dieselbe Zuordnung.

- **Punkte (pt)** = Ass + Mit Punktgewinn + Blockpunkt.
- **Fehler unter Punkte (err)** = Annahme-, Zuspiel-, Aufschlag-, Angriffs-, Abwehr- und Blockfehler sowie „geblockt“.
- **P−F** = Punkte − Fehler. Die Haupttabelle ist pro Satz und für das gesamte Spiel absteigend nach P−F sortiert. Bei Gleichstand bleibt die Reihenfolge der Spielerliste erhalten.

Die Werte zählen Aktionen und sind kein Spielstand: Mehrere Aktionen in einem Ballwechsel bleiben mehrere Aktionen, und Gegnerfehler werden nicht erfasst.

**Zuspiel**: Die Tabelle zeigt nur Spieler mit erfassten Zuspielen im ausgewählten Zeitraum. `tot` = Blockfrei + Fehlerfrei + Fehler. Auch in älteren Spielen zählen Zuspielfehler als direkter Punktverlust in `err`, `P-F` und den roten Balken des Spielerverlaufs. Beim Block umfasst `tot` Blockpunkte, Blockfehler und Blockberührungen.

Die Mannschaftszeile summiert dieselben Ereignisse wie die Spielerzeilen und stimmt deshalb immer mit deren Summe überein. Prozente werden gerundet. Ist der Nenner 0, erscheint „–“.

**Sätze**: Aufstellungen werden nicht erfasst. Als teilgenommen zählt ein Satz, in dem der Spieler mindestens eine Aktion hat.

### Folgeaktionen

Die Quoten zeigen, wie oft auf den Kontakt eines Spielers im selben Ballbesitz eine Aktion der **Mannschaft** folgt, egal durch welchen Spieler. Nenner sind alle erfassten Kontakte der ersten Art, auch Fehler.

| Kennzahl | Zählt, wenn |
|---|---|
| Ann→Zus, Abw→Zus | die nächste Aktion ein Zuspiel ist |
| Ann→Ang, Abw→Ang | ein Angriff folgt, direkt oder nach Zuspiel |
| Zus→Ang | die nächste Aktion ein Angriff ist |
| Zus→Pkt. | dieser Angriff „Mit Punktgewinn“ ist |

Jede andere Aktion dazwischen (z. B. eine weitere Abwehr) gilt als neuer Ballbesitz. Die Werte setzen voraus, dass alle Aktionen in der richtigen Reihenfolge erfasst sind. Wurden nur Zuspielfehler eingetragen, stehen dort 0 %.

**Nicht berechnet**: automatisches Spielende, Dauer, Notizen und „Allgemein“-Punkte bzw. -Fehler. Ebenso nicht berechnet:
- Positivität von Aufschlag, Angriff und Block in den Tabellen (braucht die Trennung von `+` und `-`; das Netzdiagramm nutzt eine vereinfachte Quote)
- Effizienz des Zuspiels
- Rotationen, Feldpositionen innerhalb eines Ballwechsels und Angriffsverteilungen

## Annahmen (konservativ gewählt)

- Undo/Redo: „Rückgängig“ entfernt die letzte Aktion des aktuellen Punkts aus den gespeicherten Daten. Der Redo-Verlauf gilt nur für die laufende Browser-Sitzung und den aktuellen Punkt. Nach einem Reload oder „Nächster Punkt“ ist er leer. Rückgängig wirkt nicht über die Punktgrenze hinweg.
- Der leere Eingabeplatz nach „Nächster Punkt“ zählt noch nicht als Ballwechsel. Sobald Aktionen erfasst sind, zählen sie für die Aktionsstatistik. Der Spielstand ändert sich erst mit Ja oder Nein.
- „Nächster Punkt“ ignoriert einen erneuten Tipp innerhalb von 1 Sekunde (Doppeltipp-Schutz). Zusätzlich lehnt der Server veraltete Revisionen ab.
- Mehrere Sätze dürfen gleichzeitig offen sein. Gelöschte Spiele und Sätze lassen sich nur in der JSON-Datei wiederherstellen, während der Dienst gestoppt ist.
- Die Aktionsdefinitionen stehen in [app.py](app.py) (Validierung) und [static/stats.js](static/stats.js) (Oberfläche). Wer sie ändert, muss beide Stellen anpassen.

## Geprüft

- **Automatisch** ([test_app.py](test_app.py)):
  - Schreibzugriffe nur mit Login, falsche Zugangsdaten und gefälschtes Cookie
  - Name als Cookie, auch mit Umlauten und Sonderzeichen
  - gelöschte Sätze und Spiele sind ausgeblendet, bleiben aber in der Datei und lassen sich nicht überschreiben
  - leere Daten
  - gruppierte Aktionszahlen für den Home-Score und Abschalten der Bewertung
  - Punktgewinner speichern, ungültige Werte ablehnen, Schreibschutz beendeter Sätze
  - Position und Vergleichsniveau nach Satzende ändern, Position zurücksetzen
  - mehrere Aktionen desselben Spielers pro Punkt in richtiger Reihenfolge
  - alle Annahme- und Zuspielergebnisse speichern und wieder laden
  - doppelte bzw. veraltete Requests (409)
  - Satzlimit 5
  - Schreibschutz beendeter Sätze und Wiederöffnen
  - fehlerhafte Eingaben ändern die Datei nicht
  - beschädigte Datei wird nicht überschrieben
  - Spieler entfernen
- **Im Browser** (iPhone-Viewport 390×844):
  - An- und Abmelden, abgelaufene Anmeldung während der Erfassung, reine Ansicht ohne Login
  - eigener Name hervorgehoben, Meine Stats, Alle Spieler, beide Vergleiche
  - Folgeaktionen an einem nachgerechneten Beispiel
  - Spiel und Spieler anlegen
  - Positionen und Vergleichsniveau auswählen und nach einem Reload ändern, Spieler- und Spiel-Score prüfen
  - Home-Score mit der Spielauswertung vergleichen und bei „Kein Score“ ausblenden
  - Blockberührung + Angriff desselben Spielers in einem Punkt
  - Undo/Redo
  - Doppeltipp auf „Nächster Punkt“ erzeugt nur einen Punkt
  - Reload setzt am selben Punkt mit denselben Aktionen fort
  - Punktgewinn Ja/Nein und Abbrechen, Satz mit oder ohne weiteren Punkt beenden, Wiederöffnen
  - „Punkt vorbei?“ nach punktentscheidenden Aktionen (Ja und Nein), keine Abfrage nach neutralen Aktionen
  - Spieler alphabetisch und nach Position eingefärbt, Kategorien nach Position und nach Punktgewinn oder -verlust sortiert
  - Netzdiagramm für Mannschaft und Spieler mit fehlenden Kategorien
  - 5 Sätze, danach kein weiterer Satz möglich
  - Satz- und Spielauswertung (Summen, Verlauf, Annahmen und Zuspiel)
  - Spielstand über mehrere Sätze, fehlende Punktgewinner in älteren Spielen, gestapelte Prozentflächen
  - Diagrammwechsel für Mannschaft und Spieler, getrennte Einstellungen nach einem Reload
