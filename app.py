"""Volleyball-Tracker: kleines Flask-Backend, speichert alle Spiele in einer JSON-Datei."""
import hashlib
import hmac
import json
import os
import re
import secrets
import threading
from collections import Counter
from contextlib import contextmanager
from datetime import timedelta

from flask import Flask, jsonify, request, session

try:
    import fcntl  # Linux/Raspberry Pi: Dateisperre auch über Prozessgrenzen
except ImportError:  # Windows-Entwicklung
    fcntl = None

# Muss mit den Definitionen in static/stats.js übereinstimmen.
POSITIONS = ("MB", "AA", "Z", "DA", "L")
SCORE_LEVELS = ("amateur", "club", "elite", "off")
ACTIONS = {
    "Annahme": ["Positiv", "Neutral", "Spielbar", "Fehler"],
    "Abwehr": ["Abwehrfehler", "Abwehrkontakt"],
    "Block": ["Blockpunkt", "Blockfehler", "Blockberührung"],
    "Zuspiel": ["Blockfrei", "Fehlerfrei", "Fehler"],
    "Aufschlag": ["Ass", "Fehler", "Normal"],
    "Angriff": ["Angriff Ohne Punkt", "Mit Punktgewinn", "Fehler", "geblockt"],
}
MAX_SETS = 5
MAX_PLAYERS = 30
MAX_POINTS = 300
MAX_ACTIONS = 60
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,40}$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

DATA_DIR = os.environ.get("VB_DATA_DIR", os.path.join(os.path.dirname(os.path.abspath(__file__)), "data"))
DATA_FILE = os.path.join(DATA_DIR, "games.json")
_lock = threading.Lock()

ADMIN_USER = os.environ.get("VB_ADMIN_USER", "admin")
ADMIN_PASSWORD = os.environ.get("VB_ADMIN_PASSWORD", "admin")
NAME_COOKIE = "player_name"
YEAR = 365 * 24 * 3600

app = Flask(__name__, static_folder="static", static_url_path="/static")
app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 0  # Browser prüft nach Updates immer auf neue Dateien
app.config["MAX_CONTENT_LENGTH"] = 2 * 1024 * 1024
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(days=30)


def signing_key():
    """Schlüssel für das Login-Cookie: bleibt über Neustarts gleich, ändert sich mit den Zugangsdaten."""
    path = os.path.join(DATA_DIR, "secret_key")
    os.makedirs(DATA_DIR, exist_ok=True)
    try:
        with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
            f.write(secrets.token_hex(32))
    except FileExistsError:
        pass
    with open(path) as f:
        secret = f.read().strip()
    if not secret:
        raise RuntimeError(f"{path} ist leer. Datei löschen und neu starten.")
    return hmac.new(secret.encode(), f"{ADMIN_USER}\0{ADMIN_PASSWORD}".encode(), hashlib.sha256).digest()


app.secret_key = signing_key()


class Invalid(Exception):
    pass


@contextmanager
def locked():
    """Exklusiver Zugriff auf die Datendatei (Threads und Prozesse)."""
    with _lock:
        os.makedirs(DATA_DIR, exist_ok=True)
        with open(DATA_FILE + ".lock", "a") as lock_file:
            if fcntl:
                fcntl.flock(lock_file, fcntl.LOCK_EX)
            yield


def load():
    # Eine beschädigte Datei führt bewusst zu einem Fehler statt zum Überschreiben.
    try:
        with open(DATA_FILE, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return {"games": []}


def save(data):
    tmp = DATA_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, DATA_FILE)


def obj(v, what):
    if not isinstance(v, dict):
        raise Invalid(f"{what}: Objekt erwartet")
    return v


def items(v, max_len, what):
    if not isinstance(v, list):
        raise Invalid(f"{what}: Liste erwartet")
    if len(v) > max_len:
        raise Invalid(f"{what}: maximal {max_len} erlaubt")
    return [obj(x, what) for x in v]


def text(v, max_len, what):
    if not isinstance(v, str) or not v.strip() or len(v.strip()) > max_len:
        raise Invalid(f"{what}: 1–{max_len} Zeichen erforderlich")
    return v.strip()


def new_id(v, seen):
    if not isinstance(v, str) or not ID_RE.match(v) or v in seen:
        raise Invalid("Ungültige oder doppelte ID")
    seen.add(v)
    return v


def visible_sets(game):
    return [s for s in game["sets"] if not s.get("deleted")]


def find_game(data, gid):
    return next((g for g in data["games"] if g["id"] == gid and not g.get("deleted")), None)


def public_game(game):
    """Spiel ohne gelöschte Sätze, wie es die Oberfläche sieht."""
    return {**game, "sets": visible_sets(game)}


def clean_game(g, old):
    """Prüft ein vollständiges Spiel und gibt eine bereinigte Kopie zurück."""
    obj(g, "Spiel")
    deleted = [(i, s) for i, s in enumerate(old["sets"]) if s.get("deleted")] if old else []
    seen = {x["id"] for _, s in deleted for x in [s, *s["points"], *(a for p in s["points"] for a in p["actions"])]}
    date = g.get("date", "")
    if not isinstance(date, str) or (date and not DATE_RE.match(date)):
        raise Invalid("Datum: Format JJJJ-MM-TT")
    level = g.get("scoreLevel", "amateur")
    if level not in SCORE_LEVELS:
        raise Invalid("Unbekanntes Vergleichsniveau")
    players = []
    for p in items(g.get("players"), MAX_PLAYERS, "Spieler"):
        player = {"id": new_id(p.get("id"), seen), "name": text(p.get("name"), 40, "Spielername")}
        position = p.get("position", "")
        if position != "":
            if position not in POSITIONS:
                raise Invalid("Unbekannte Spielerposition")
            player["position"] = position
        players.append(player)
    player_ids = {p["id"] for p in players}
    if any(a["player"] not in player_ids for _, s in deleted for p in s["points"] for a in p["actions"]):
        raise Invalid("Spieler hat Aktionen in einem gelöschten Satz und kann nicht entfernt werden")
    old_sets = {s["id"]: s for s in visible_sets(old)} if old else {}

    sets = []
    for s in items(g.get("sets"), MAX_SETS, "Sätze"):
        if s.get("status") not in ("open", "closed"):
            raise Invalid("Satzstatus ungültig")
        points = []
        for p in items(s.get("points"), MAX_POINTS, "Punkte"):
            actions = []
            for a in items(p.get("actions"), MAX_ACTIONS, "Aktionen"):
                if a.get("player") not in player_ids:
                    raise Invalid("Aktion verweist auf unbekannten Spieler")
                if a.get("result") not in ACTIONS.get(a.get("type"), []):
                    raise Invalid("Unbekannte Aktion oder Ergebnis")
                ts = a.get("ts")
                if not isinstance(ts, int) or isinstance(ts, bool) or ts < 0:
                    raise Invalid("Zeitstempel ungültig")
                actions.append({"id": new_id(a.get("id"), seen), "player": a["player"],
                                "type": a["type"], "result": a["result"], "ts": ts})
            point = {"id": new_id(p.get("id"), seen), "actions": actions}
            if "won" in p:
                if not isinstance(p["won"], bool):
                    raise Invalid("Punktgewinn: Ja oder Nein erwartet")
                point["won"] = p["won"]
            points.append(point)
        if not points:
            raise Invalid("Ein Satz braucht mindestens Punkt 1")
        clean = {"id": new_id(s.get("id"), seen), "status": s["status"], "points": points}
        before = old_sets.get(clean["id"])
        if before and before["status"] == "closed" and before["points"] != points:
            raise Invalid("Beendeter Satz ist schreibgeschützt")
        sets.append(clean)

    if set(old_sets) - {s["id"] for s in sets}:
        raise Invalid("Sätze dürfen nicht entfernt werden")
    # Gelöschte Sätze kennt der Client nicht. Sie bleiben an ihrer bisherigen Stelle gespeichert.
    for i, s in deleted:
        sets.insert(i, s)
    return {"name": text(g.get("name"), 80, "Spielname"), "date": date, "scoreLevel": level,
            "players": players, "sets": sets}


@app.get("/")
def index():
    return app.send_static_file("index.html")


@app.get("/manifest.webmanifest")
def manifest():
    return app.send_static_file("manifest.webmanifest"), {"Content-Type": "application/manifest+json"}


def game_summary(game):
    level = game.get("scoreLevel", "amateur")
    sets = visible_sets(game)
    counts = Counter()
    if level != "off":
        counts.update((a["type"], a["result"]) for s in sets
                      for p in s["points"] for a in p["actions"])
    return {
        "id": game["id"], "name": game["name"], "date": game["date"], "sets": len(sets),
        "scoreLevel": level,
        "actionCounts": [{"type": t, "result": r, "count": n} for (t, r), n in counts.items()],
    }


@app.before_request
def require_admin():
    """Jeder schreibende Zugriff braucht das Login, außer den ausdrücklich freigegebenen."""
    if request.method in ("GET", "HEAD", "OPTIONS") or request.endpoint in ("login", "logout", "set_name"):
        return None
    if not session.get("admin"):
        return jsonify(error="Bitte zuerst in den Einstellungen als Admin anmelden."), 401
    return None


def json_body():
    body = request.get_json(silent=True)
    return body if isinstance(body, dict) else {}


@app.get("/api/session")
def get_session():
    return jsonify(admin=bool(session.get("admin")), name=request.cookies.get(NAME_COOKIE, ""))


@app.post("/api/login")
def login():
    body = json_body()
    checks = [hmac.compare_digest(str(body.get(key, "")).encode(), expected.encode())
              for key, expected in (("username", ADMIN_USER), ("password", ADMIN_PASSWORD))]
    if not all(checks):
        return jsonify(error="Benutzername oder Passwort ist falsch."), 401
    session.permanent = True
    session["admin"] = True
    return jsonify(admin=True)


@app.post("/api/logout")
def logout():
    session.clear()
    return jsonify(admin=False)


# Der Server setzt das Cookie, weil Safari per JavaScript gesetzte Cookies nach 7 Tagen löscht.
@app.post("/api/name")
def set_name():
    name = json_body().get("name")
    if not isinstance(name, str) or len(name.strip()) > 40:
        return jsonify(error="Name: maximal 40 Zeichen"), 400
    name = name.strip()
    res = jsonify(name=name)
    if name:
        res.set_cookie(NAME_COOKIE, name, max_age=YEAR, samesite="Lax", httponly=True)
    else:
        res.delete_cookie(NAME_COOKIE, samesite="Lax", httponly=True)
    return res


@app.get("/api/games")
def list_games():
    with locked():
        games = [g for g in load()["games"] if not g.get("deleted")]
    view = public_game if request.args.get("full") else game_summary
    return jsonify([view(g) for g in reversed(games)])


@app.get("/api/games/<gid>")
def get_game(gid):
    with locked():
        game = find_game(load(), gid)
    return jsonify(public_game(game)) if game else (jsonify(error="Spiel nicht gefunden"), 404)


@app.put("/api/games/<gid>")
def put_game(gid):
    body = request.get_json(silent=True)
    with locked():
        data = load()
        index = next((i for i, g in enumerate(data["games"]) if g["id"] == gid), None)
        old = data["games"][index] if index is not None else None
        if old and old.get("deleted"):
            return jsonify(error="Das Spiel wurde gelöscht."), 404
        try:
            if not ID_RE.match(gid):
                raise Invalid("Ungültige Spiel-ID")
            obj(body, "Spiel")
            if body.get("rev") != (old["rev"] if old else 0):
                return jsonify(error="Das Spiel wurde inzwischen geändert. Ansicht wird neu geladen."), 409
            game = {"id": gid, "rev": (old["rev"] if old else 0) + 1, **clean_game(body, old)}
        except Invalid as e:
            return jsonify(error=str(e)), 400
        if old:
            data["games"][index] = game
        else:
            data["games"].append(game)
        save(data)
    return jsonify(public_game(game))


@app.delete("/api/games/<gid>")
def delete_game(gid):
    """Blendet ein Spiel dauerhaft aus. Die erfassten Daten bleiben mit deleted=true erhalten."""
    with locked():
        data = load()
        game = find_game(data, gid)
        if not game:
            return jsonify(error="Spiel nicht gefunden"), 404
        if json_body().get("rev") != game["rev"]:
            return jsonify(error="Das Spiel wurde inzwischen geändert. Ansicht wird neu geladen."), 409
        game["deleted"] = True
        game["rev"] += 1
        save(data)
    return jsonify(public_game(game))


@app.delete("/api/games/<gid>/sets/<sid>")
def delete_set(gid, sid):
    """Blendet einen Satz dauerhaft aus. Die erfassten Daten bleiben mit deleted=true erhalten."""
    with locked():
        data = load()
        game = find_game(data, gid)
        target = next((s for s in visible_sets(game) if s["id"] == sid), None) if game else None
        if not target:
            return jsonify(error="Satz nicht gefunden"), 404
        if json_body().get("rev") != game["rev"]:
            return jsonify(error="Das Spiel wurde inzwischen geändert. Ansicht wird neu geladen."), 409
        target["deleted"] = True
        game["rev"] += 1
        save(data)
    return jsonify(public_game(game))


@app.errorhandler(413)
def too_large(_):
    return jsonify(error="Anfrage zu groß"), 413


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8001, debug=True)
