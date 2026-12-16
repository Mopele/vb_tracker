# Volleyball-Tracker

Kleine Web-App zum Erfassen und Auswerten von Volleyballspielen auf dem iPhone. Es gibt ein Flask-Backend, eine JSON-Datei als Speicher und ein Frontend aus reinem HTML/CSS/JS.

## Architektur

- **Backend** ([app.py](app.py)): Es gibt drei JSON-Endpunkte: `GET /api/games`, `GET /api/games/<id>` und `PUT /api/games/<id>`. Der Client sendet immer das ganze Spiel. Der Server prüft alles und speichert dann atomar: erst in eine temporäre Datei, dann `fsync` und `os.replace`. Eine Datei-Sperre verhindert gleichzeitige Schreibzugriffe.
- **Konfliktschutz**: Jedes Spiel hat einen Zähler `rev`. Ein Speichern mit veralteter `rev` wird mit 409 abgelehnt. Das verhindert doppelte Speicherungen durch schnelles Mehrfachtippen und gegenseitiges Überschreiben bei zwei Geräten.
- **Frontend** ([static/](static)): Das Routing läuft über den URL-Hash (`#/g/<spiel>/s/<satz>`). Nach einem Reload oder einem Start vom Home-Bildschirm öffnet sich die zuletzt genutzte Ansicht wieder. [stats.js](static/stats.js) berechnet die Statistik nur aus den gespeicherten Aktionen. Es werden keine Kennzahlen gespeichert.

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
  "players": [{"id": "…", "name": "Luka"}],
  "sets": [{"id": "…", "status": "open|closed",
    "points": [{"id": "…", "actions": [
      {"id": "…", "player": "<Spieler-ID>", "type": "Angriff", "result": "Mit Punktgewinn", "ts": 1765540000000}]}]}]}]}
```

Die Reihenfolge der Sätze, Punkte und Aktionen ist die Reihenfolge in den Listen. Daraus ergeben sich auch die Satz- und Punktnummern (Index + 1). So können Nummern und Daten nicht auseinanderlaufen.

### Was der Server prüft

- maximal 5 Sätze
- jeder Satz hat mindestens Punkt 1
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

1. **Startseite**: Spiel mit Name und optionalem Datum anlegen oder ein vorhandenes öffnen.
2. **Spiel**: Spieler hinzufügen, umbenennen (Feld ändern) oder entfernen (nur ohne Aktionen). Sätze starten (max. 5), öffnen und auswerten.
3. **Erfassung**:
   - Tippe auf einen Spieler. Dann öffnen sich alle sechs Kategorien mit ihren Ergebnissen. Ein Tipp auf ein Ergebnis fügt die Aktion sofort zum aktuellen Punkt hinzu.
   - Die Farben zeigen die Bewertung: grün = gut, rot = Fehler, grau = neutral. Die Anordnung ist fest: links gut, Mitte neutral, rechts Fehler. Beim Angriff: Mit Punktgewinn | Angriff Ohne Punkt | geblockt | Fehler.
   - **Rückgängig** und **Wiederholen** wirken nur auf die Aktionen des aktuellen Punkts.
   - **Nächster Punkt** funktioniert auch ohne Aktion.
   - **Satz beenden** fragt vorher nach. Ein beendeter Satz zeigt seinen Verlauf schreibgeschützt und kann wieder geöffnet werden.

Jede Aktion wird sofort gespeichert. Ein Reload verliert nichts.

4. **PDF-Export**: In jeder Auswertung (Satz oder ganzes Spiel) gibt es „Als PDF exportieren“. Der Button öffnet den Druckdialog des Browsers mit einer eigenen Drucklayout-Ansicht (A4, ohne Navigation und Buttons). Der Dateiname wird aus Spiel und Satz vorgeschlagen. Eine Bibliothek ist dafür nicht nötig.
   - **iPhone**: Drucken → oben auf „Teilen“ → „In Dateien sichern“.
   - **Mac/PC**: Ziel „Als PDF speichern“ wählen.

## Statistik-Zuordnung zur PDF-Vorlage

Die Vorlage bewertet mit `++ + - / =` (`=` = Fehler, `/` beim Angriff = geblockt). Die Formeln habe ich an den Zahlen der PDF nachgerechnet. Beispiel Luka, Angriff Eff. = (27 − 5) / 59 = 37 %. „Geblockt“ wird dort bei der Effizienz nicht abgezogen, zählt aber in der Punktespalte als Fehler.

| Meine Kategorie | PDF-Klasse | Kennzahlen in der App |
|---|---|---|
| Aufschlag: Ass / Fehler / Normal | `++` / `=` / `+ - /` (nicht unterscheidbar) | Ass %, Fehler %, **Eff. = (Ass − Fehler) / Ges.** wie in der PDF |
| Annahme: Positiv / Fehler / Neutral | `++ +` / `=` / `- /` | **Pos. % = Positiv / Ges.**, Fehler % |
| Angriff: Mit Punktgewinn / Fehler / geblockt / Angriff Ohne Punkt | `++` / `=` / `/` / `+ -` | **Pkt. % = Punkt / Ges.**, **Eff. = (Punkt − Fehler) / Ges.** wie in der PDF |
| Abwehr: Abwehrfehler / Abwehrkontakt | `=` / `++ + - /` | Fehler % |
| Block: Blockpunkt / Blockfehler / Blockberührung | `++` / `=` / Rest | pt, err, **Eff. = (Punkt − Fehler) / Ges.** |
| Zuspiel: Fehler / Fehlerfrei | `=` / Rest | Fehler % |

- **Punkte (pt)** = Ass + Mit Punktgewinn + Blockpunkt.
- **Fehler (err)** = alle Fehler-Ergebnisse: Annahme, Aufschlag, Zuspiel und Angriff „Fehler“, dazu Abwehrfehler, Blockfehler und „geblockt“.
- **P−F** = Punkte − Fehler.

So setzt sich auch die Punktespalte der PDF zusammen (nachgeprüft an Luka, Anton und Jonas). Die Werte zählen Aktionen und sind kein Spielstand: Mehrere Aktionen in einem Ballwechsel bleiben mehrere Aktionen, und Gegnerfehler werden nicht erfasst.

**Angriff nach Situation** entspricht „Nach Ann.“ und „Nach Abw.“ der PDF. Maßgeblich ist die letzte Annahme (Positiv/Neutral) bzw. der letzte Abwehrkontakt vor dem Angriff im selben Punkt. Nach einem Angriff wird die Zuordnung zurückgesetzt. Angriffe ohne vorher erfasste Annahme oder Abwehr erscheinen als „Ohne Zuordnung“. So ergibt die Summe immer alle Angriffe. Positiv/Neutral entspricht näherungsweise den Gruppen `(++ +)` bzw. `(- /)` der PDF.

Die Mannschaftszeile summiert dieselben Ereignisse wie die Spielerzeilen und stimmt deshalb immer mit deren Summe überein. Prozente werden gerundet. Ist der Nenner 0, erscheint „–“.

**Nicht berechnet, weil nicht erfasst**: Spielstand, Satzergebnis, Satz- oder Spielsieger, Dauer, Notizen und „Allgemein“-Punkte bzw. -Fehler. Ebenso nicht berechnet:
- Annahme perfekt % (prf%, braucht `++`)
- Positivität von Aufschlag, Angriff, Abwehr, Block und Zuspiel (braucht die Trennung von `+` und `-`)
- Effizienz von Annahme, Abwehr und Zuspiel (braucht `-`)
- Rotationen, Positionen und Angriffsverteilungen

## Annahmen (konservativ gewählt)

- Undo/Redo: „Rückgängig“ entfernt die letzte Aktion des aktuellen Punkts aus den gespeicherten Daten. Der Redo-Verlauf gilt nur für die laufende Browser-Sitzung und den aktuellen Punkt. Nach einem Reload oder „Nächster Punkt“ ist er leer. Rückgängig wirkt nicht über die Punktgrenze hinweg.
- „Satz beenden“ behält den aktuellen Punkt, auch wenn er leer ist (Ballwechsel ohne Aktion).
- „Nächster Punkt“ ignoriert einen erneuten Tipp innerhalb von 1 Sekunde (Doppeltipp-Schutz). Zusätzlich lehnt der Server veraltete Revisionen ab.
- Mehrere Sätze dürfen gleichzeitig offen sein. Satz- und Spiellöschen gibt es bewusst nicht. Bei Bedarf bearbeitest du dafür die JSON-Datei, während der Dienst gestoppt ist.
- Die Aktionsdefinitionen stehen in [app.py](app.py) (Validierung) und [static/stats.js](static/stats.js) (Oberfläche). Wer sie ändert, muss beide Stellen anpassen.

## Geprüft

- **Automatisch** ([test_app.py](test_app.py)):
  - leere Daten
  - mehrere Aktionen desselben Spielers pro Punkt in richtiger Reihenfolge
  - doppelte bzw. veraltete Requests (409)
  - Satzlimit 5
  - Schreibschutz beendeter Sätze und Wiederöffnen
  - fehlerhafte Eingaben ändern die Datei nicht
  - beschädigte Datei wird nicht überschrieben
  - Spieler entfernen
- **Im Browser** (iPhone-Viewport 390×844):
  - Spiel und Spieler anlegen
  - Blockberührung + Angriff desselben Spielers in einem Punkt
  - Undo/Redo
  - Doppeltipp auf „Nächster Punkt“ erzeugt nur einen Punkt
  - Reload setzt am selben Punkt mit denselben Aktionen fort
  - Satz beenden (mit Bestätigung), Verlauf, Wiederöffnen
  - 5 Sätze, danach kein weiterer Satz möglich
  - Satz- und Spielauswertung (Summen und Situationszuordnung von Hand nachgerechnet)
