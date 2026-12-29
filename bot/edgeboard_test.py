"""Run: python3 bot/edgeboard_test.py   (no network, no credits)"""
import json
import unittest
from datetime import datetime, timezone

import edgeboard as E

T = {"TB": "Buccaneers", "ATL": "Falcons", "GB": "Packers", "CHI": "Bears"}


def game(week, away, home, day, result="", clock="13:00"):
    return {"season": "2026", "game_type": "REG", "week": str(week), "gameday": day, "gametime": clock, "away_team": away,
            "home_team": home, "game_id": f"2026_{week}_{away}_{home}", "result": result}


def stat(pid, week, team, catches):
    return {"player_id": pid, "week": str(week), "team": team, "opponent_team": "X", "position_group": "WR", "player_display_name": pid,
            "attempts": "0", "carries": "0", "targets": "5", "passing_yards": "0", "rushing_yards": "0", "receiving_yards": "9", "receptions": str(catches)}


NAMES = {"00-1": "Ann One", "00-2": "Bo Two", "00-3": "Cy Three", "00-4": "Di Four"}


def pick(pid, week, team):
    return {"id": f"2026-{week}-{pid}-receptions~safe", "name": NAMES.get(pid, pid), "team": team, "side": "Over", "line": 3.5, "stat": "receptions", "conf": .8, "safe": True}


class Weekly(unittest.TestCase):
    def setUp(self):
        schedule = [game(16, "GB", "CHI", "2026-12-25", "3"), game(16, "TB", "ATL", "2026-12-27", "7"), game(17, "TB", "GB", "2027-01-03")]
        stats = [stat("00-1", 16, "TB", 5), stat("00-2", 16, "TB", 1), stat("00-4", 16, "GB", 4)]
        snaps = [{"team": t, "week": "16", "player": NAMES.get(p, p), "offense_snaps": n} for t, p, n in (("TB", "00-1", "50"), ("GB", "00-4", "40"), ("TB", "Al Blank", "31"))]
        self.S = E.Season(2026, schedule, stats, [], [], snaps)
        waiting = [{**pick(p, 16, t), "week": 16, "mine": True, "title": "", "result": None, "actual": None}
                   for p, t in (("00-1", "TB"), ("00-2", "TB"), ("00-3", "TB"), ("00-4", "GB"))]
        self.state = {"season": 2026, "week": 16, "teams": T, "results": waiting, "reviews": ["old"], "games": [
            {"id": "a", "home": "CHI", "away": "GB", "kick": "2026-12-25T18:00:00+00:00", "mine": True, "calls": [pick("00-4", 16, "GB")]},
            {"id": "b", "home": "ATL", "away": "TB", "kick": "2026-12-27T18:00:00+00:00", "mine": True, "calls": [pick(p, 16, "TB") for p in ("00-1", "00-2", "00-3")]}]}

    def new(self, week, pid):
        return [{"id": "n", "home": "GB", "away": "TB", "kick": "2027-01-03T18:00:00+00:00", "mine": True, "calls": [pick(pid, week, "TB")]}]

    def test_next_week_grades_the_last_one(self):
        out = E.merge(self.state, self.S, 17, self.new(17, "00-1"), "x", datetime(2027, 1, 2, tzinfo=timezone.utc))
        self.assertEqual({c["id"][:12]: c["result"] for c in out["results"]},
                         {"2026-17-00-1": None, "2026-16-00-1": "won", "2026-16-00-2": "lost", "2026-16-00-3": "void", "2026-16-00-4": "won"})
        self.assertEqual([g["id"] for g in out["games"]], ["n"])

    def test_same_week_keeps_started_games_and_replaces_the_rest(self):
        self.S = E.Season(2026, [game(16, "TB", "ATL", "2026-12-27")], [], [], [], [])
        out = E.merge(self.state, self.S, 16, self.new(16, "00-9"), "x", datetime(2026, 12, 26, tzinfo=timezone.utc))
        self.assertEqual([g["id"] for g in out["games"]], ["a", "n"])
        self.assertEqual({c["name"] for c in out["results"]}, {"Di Four", "00-9"})

    def test_on_the_field_without_a_catch_is_a_loss(self):
        c = {**pick("00-7", 16, "TB"), "name": "Al Blank", "week": 16, "result": None, "actual": None}
        E.grade(self.S, [c])
        self.assertEqual((c["result"], c["actual"]), ("lost", 0))

    def test_receiving_yards_are_less_sure(self):
        self.assertLess(E.fair_over("rec_yds", 19.5, 50), E.raw_over("rec_yds", 19.5, 50))
        self.assertEqual(E.fair_over("rush_yds", 19.5, 50), E.raw_over("rush_yds", 19.5, 50))

    def test_parlays(self):
        T = [chr(65 + i) * 2 for i in range(12)]
        calls = lambda t: [{**pick("00-" + t, 17, t), "status": "", "conf": .8 + ord(t[0]) / 1000}]
        state = {"season": 2026, "week": 17, "teams": {t: t for t in T}, "games": [
            {"home": a, "away": b, "kick": "2027-01-03T18:00:00+00:00", "calls": calls(a) + calls(b)} for a, b in zip(T[::2], T[1::2])]}
        now = datetime(2027, 1, 2, tzinfo=timezone.utc)
        out = E.choose_parlays(state, now, 6)
        self.assertEqual([len(p["legs"]) for p in out], [3, 3, 6])
        self.assertEqual(len({l["team"] for p in out for l in p["legs"]}), 12)
        self.assertEqual(E.choose_parlays({**state, "parlays": out}, now, 6), [])
        low = json.loads(json.dumps(state))
        low["games"][0]["calls"][0].update(stat="receiving yards", line=9.5, conf=.99)
        low["games"][1]["calls"][0].update(stat="receiving yards", line=10.5, conf=.98)
        legs = [l for p in E.choose_parlays(low, now, 6) for l in p["legs"]]
        self.assertNotIn(9.5, [l["line"] for l in legs])
        self.assertEqual(legs[0]["line"], 10.5)
        for p, results in zip(out, (["won"] * 3, ["won", "void", "won"], ["won", "lost"] + [None] * 4)):
            for l, r in zip(p["legs"], results):
                l["result"] = r
        E.grade_parlays(self.S, out)
        self.assertEqual([p["result"] for p in out], ["won", "won", "lost"])
        self.assertEqual(out[0]["back"], round(5 * out[0]["pays"], 2))
        self.assertLess(out[1]["pays"], out[0]["pays"])
        self.assertEqual(out[2]["back"], 0)

    def test_checks(self):
        from edgeboard_checks import check
        self.assertEqual(check("rec_yds", "WR", "questionable")[0], .92)
        self.assertEqual(check("rec_yds", "WR", "questionable", missed=1)[0], .80)
        self.assertEqual(check("rec_yds", "WR", practice="Did Not Participate In Practice")[0], .80)
        self.assertEqual(check("rec_yds", "WR", practice="Full Participation in Practice")[:3], (1.0, "", []))
        self.assertTrue(check("rush_yds", "RB", missed=1)[2])
        self.assertTrue(check("pass_yds", "QB", starts=1, regular=False)[1])
        self.assertFalse(check("pass_yds", "QB", starts=1, regular=True)[1])
        self.assertTrue(check("rec_yds", "WR", week=18)[2])

    def test_a_missed_game_is_seen(self):
        g = {"home_team": "TB", "roof": "dome"}
        self.S.quarterbacks = {("TB", 15): ("00-1", 30), ("TB", 16): ("00-1", 30)}
        self.S.snap_teams = {("TB", 15), ("TB", 16)}
        back = self.S.facts("00-7", "al blank", "TB", "GB", 17, "rec_yds", "WR", "", g)
        self.assertEqual(back[2], [])
        self.assertIn("first game back", self.S.facts("00-8", "not there", "TB", "GB", 17, "rec_yds", "WR", "", g)[2][0])

    def test_quiet_when_no_game_is_near(self):
        self.assertEqual(E.next_week(self.S, datetime(2027, 1, 1, tzinfo=timezone.utc)), 17)
        self.assertIsNone(E.next_week(self.S, datetime(2027, 3, 1, tzinfo=timezone.utc)))


if __name__ == "__main__":
    unittest.main()
