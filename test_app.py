"""Backend-Tests: python -m unittest test_app.py"""
import json
import os
import tempfile
import unittest

import app as tracker


def action(i, player="p1", type_="Angriff", result="Mit Punktgewinn"):
    return {"id": f"a{i}", "player": player, "type": type_, "result": result, "ts": 1}


def read_file():
    with open(tracker.DATA_FILE, "rb") as f:
        return f.read()


class TrackerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        tracker.DATA_DIR = self.tmp.name
        tracker.DATA_FILE = os.path.join(self.tmp.name, "games.json")
        self.client = tracker.app.test_client()

    def tearDown(self):
        self.tmp.cleanup()

    def put(self, game):
        return self.client.put(f"/api/games/{game['id']}", json=game)

    def create(self):
        game = {"id": "g1", "rev": 0, "name": "Test", "date": "2026-12-12",
                "players": [{"id": "p1", "name": "Luka"}, {"id": "p2", "name": "Jonas"}],
                "sets": [{"id": "s1", "status": "open", "points": [{"id": "pt1", "actions": []}]}]}
        res = self.put(game)
        self.assertEqual(res.status_code, 200, res.json)
        return res.json

    def test_empty_data(self):
        self.assertEqual(self.client.get("/api/games").json, [])

    def test_rename_preserves_closed_set_and_saves_readable_json(self):
        g = self.create()
        g["sets"][0]["points"][0].update(won=True, actions=[action(1)])
        g["sets"][0]["status"] = "closed"
        g = self.put(g).json
        name = "Köln – München"
        res = self.put({**g, "name": f"  {name}  "})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json, {**g, "name": name, "rev": g["rev"] + 1})
        self.assertEqual(self.client.get("/api/games").json[0]["name"], name)
        lines = read_file().decode("utf-8").splitlines()
        self.assertIn('  "games": [', lines)
        self.assertIn(f'      "name": "{name}",', lines)

    def test_game_list_groups_score_inputs_across_players_and_sets(self):
        g = self.create()
        g["scoreLevel"] = "club"
        g["sets"][0]["points"][0]["actions"] = [action(1)]
        g["sets"].append({"id": "s2", "status": "open", "points": [
            {"id": "pt2", "actions": [action(2, player="p2"), action(3, result="Fehler")]}]})
        g = self.put(g).json
        summary = self.client.get("/api/games").json[0]
        self.assertEqual(summary["scoreLevel"], "club")
        self.assertEqual(summary["sets"], 2)
        self.assertCountEqual(summary["actionCounts"], [
            {"type": "Angriff", "result": "Mit Punktgewinn", "count": 2},
            {"type": "Angriff", "result": "Fehler", "count": 1},
        ])
        g["scoreLevel"] = "off"
        self.assertEqual(self.put(g).status_code, 200)
        self.assertEqual(self.client.get("/api/games").json[0]["actionCounts"], [])

    def test_rally_winners_preserved_and_locked_with_closed_set(self):
        g = self.create()
        points = g["sets"][0]["points"]
        points.extend([{"id": "pt2", "actions": [], "won": True},
                       {"id": "pt3", "actions": [action(1)], "won": False}])
        g["sets"][0]["status"] = "closed"
        self.assertEqual(self.put(g).status_code, 200)
        stored = self.client.get("/api/games/g1").json
        self.assertEqual(stored["sets"][0]["points"], points)
        stored["sets"][0]["points"][2]["won"] = True
        self.assertEqual(self.put(stored).status_code, 400)

    def test_rally_winner_must_be_boolean_if_present(self):
        g = self.create()
        for value in (0, 1, None, "false", []):
            g["sets"][0]["points"][0]["won"] = value
            res = self.put(g)
            self.assertEqual(res.status_code, 400, value)
            self.assertIn("Punktgewinn", res.json["error"])

    def test_positions_and_score_level_can_change_after_closing_set(self):
        g = self.create()
        self.assertEqual(g["scoreLevel"], "amateur")
        self.assertNotIn("position", g["players"][0])
        g["players"][0]["position"] = "MB"
        g["sets"][0]["points"][0]["actions"] = [action(1)]
        g["sets"][0]["status"] = "closed"
        g = self.put(g).json
        self.assertEqual(g["players"][0]["position"], "MB")

        g["players"][0]["position"] = "AA"
        g["scoreLevel"] = "club"
        self.assertEqual(self.put(g).status_code, 200)
        stored = self.client.get("/api/games/g1").json
        self.assertEqual(stored["players"][0]["position"], "AA")
        self.assertEqual(stored["scoreLevel"], "club")
        self.assertEqual(stored["sets"], g["sets"])
        stored["players"][0]["position"] = ""
        stored["scoreLevel"] = "off"
        self.assertEqual(self.put(stored).status_code, 200)
        updated = self.client.get("/api/games/g1").json
        self.assertNotIn("position", updated["players"][0])
        self.assertEqual(updated["scoreLevel"], "off")
        self.assertEqual(updated["sets"], g["sets"])

    def test_multiple_actions_same_player_persist_in_order(self):
        g = self.create()
        g["sets"][0]["points"][0]["actions"] = [
            action(1, type_="Block", result="Blockberührung"), action(2)]
        g = self.put(g).json
        stored = json.loads(read_file().decode("utf-8"))["games"][0]
        self.assertEqual([a["id"] for a in stored["sets"][0]["points"][0]["actions"]], ["a1", "a2"])
        self.assertEqual(stored["rev"], 2)

    def test_reception_and_setting_results_round_trip(self):
        g = self.create()
        actions = [
            action(1, type_="Annahme", result="Positiv"),
            action(2, type_="Annahme", result="Neutral"),
            action(3, type_="Annahme", result="Spielbar"),
            action(4, type_="Annahme", result="Fehler"),
            action(5, type_="Zuspiel", result="Blockfrei"),
            action(6, type_="Zuspiel", result="Fehlerfrei"),
            action(7, type_="Zuspiel", result="Fehler"),
        ]
        g["sets"][0]["points"][0]["actions"] = actions
        self.assertEqual(self.put(g).status_code, 200)
        stored = self.client.get("/api/games/g1").json
        self.assertEqual(stored["sets"][0]["points"][0]["actions"], actions)

    def test_stale_or_duplicate_request_rejected(self):
        g = self.create()
        g["sets"][0]["points"].append({"id": "pt2", "actions": []})
        self.assertEqual(self.put(g).status_code, 200)
        g["sets"][0]["points"].append({"id": "pt3", "actions": []})
        self.assertEqual(self.put(g).status_code, 409)  # gleiche rev nochmal = Doppeltipp
        self.assertEqual(len(self.client.get("/api/games/g1").json["sets"][0]["points"]), 2)

    def test_max_five_sets(self):
        g = self.create()
        g["sets"] = [{"id": f"s{i}", "status": "open", "points": [{"id": f"pt{i}", "actions": []}]} for i in range(1, 7)]
        res = self.put(g)
        self.assertEqual(res.status_code, 400)
        self.assertIn("maximal 5", res.json["error"])

    def test_closed_set_is_read_only_until_reopened(self):
        g = self.create()
        g["sets"][0]["status"] = "closed"
        g = self.put(g).json
        g["sets"][0]["points"][0]["actions"].append(action(1))
        self.assertEqual(self.put(g).status_code, 400)
        g["sets"][0]["points"][0]["actions"] = []
        g["sets"][0]["status"] = "open"
        g = self.put(g).json
        g["sets"][0]["points"][0]["actions"].append(action(1))
        self.assertEqual(self.put(g).status_code, 200)

    def test_invalid_input_does_not_touch_file(self):
        g = self.create()
        g["sets"][0]["points"][0]["actions"] = [action(1)]
        g = self.put(g).json
        before = read_file()

        def variant(fn):
            copy = json.loads(json.dumps(g))
            fn(copy)
            return copy

        bad = [
            variant(lambda x: x.update(players=[{"id": "p2", "name": "Jonas"}])),  # Spieler hat Aktionen
            variant(lambda x: x.update(sets=[])),
            variant(lambda x: x.update(name=" ")),
            variant(lambda x: x.update(date="12.12.2026")),
            variant(lambda x: x["players"][0].update(position="OH")),
            variant(lambda x: x["players"][0].update(position=[])),
            variant(lambda x: x.update(scoreLevel="unknown")),
            variant(lambda x: x["sets"][0]["points"][0]["actions"].append(action(2, result="Super"))),
            variant(lambda x: x["sets"][0]["points"][0]["actions"].append(action(1))),  # doppelte ID
            variant(lambda x: x["sets"][0].update(points=[])),
        ]
        for body in bad:
            self.assertEqual(self.put(body).status_code, 400, body)
        self.assertEqual(self.client.put("/api/games/g1", data="kein json").status_code, 400)
        self.assertEqual(self.client.put("/api/games/bad.id", json=g).status_code, 400)
        self.assertEqual(read_file(), before)

    def test_unused_player_can_be_removed(self):
        g = self.create()
        g["players"] = g["players"][:1]
        self.assertEqual(self.put(g).status_code, 200)

    def test_corrupt_file_is_never_overwritten(self):
        with open(tracker.DATA_FILE, "w", encoding="utf-8") as f:
            f.write("{kaputt")
        game = {"id": "g9", "rev": 0, "name": "X", "date": "", "players": [], "sets": []}
        self.assertEqual(self.put(game).status_code, 500)
        self.assertEqual(read_file(), b"{kaputt")


if __name__ == "__main__":
    unittest.main()
