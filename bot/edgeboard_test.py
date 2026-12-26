"""Run: python3 bot/edgeboard_test.py   (no network, no credits)"""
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


def pick(pid, week, team):
    return {"id": f"2026-{week}-{pid}-receptions~safe", "name": pid, "team": team, "side": "Over", "line": 3.5, "stat": "receptions", "conf": .8, "safe": True}


class Weekly(unittest.TestCase):
    def setUp(self):
        schedule = [game(16, "GB", "CHI", "2026-12-25", "3"), game(16, "TB", "ATL", "2026-12-27", "7"), game(17, "TB", "GB", "2027-01-03")]
        stats = [stat("00-1", 16, "TB", 5), stat("00-2", 16, "TB", 1), stat("00-4", 16, "GB", 4)]
        self.S = E.Season(2026, schedule, stats, [], [])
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
        self.S = E.Season(2026, [game(16, "TB", "ATL", "2026-12-27")], [], [], [])
        out = E.merge(self.state, self.S, 16, self.new(16, "00-9"), "x", datetime(2026, 12, 26, tzinfo=timezone.utc))
        self.assertEqual([g["id"] for g in out["games"]], ["a", "n"])
        self.assertEqual({c["name"] for c in out["results"]}, {"00-4", "00-9"})

    def test_quiet_when_no_game_is_near(self):
        self.assertEqual(E.next_week(self.S, datetime(2027, 1, 1, tzinfo=timezone.utc)), 17)
        self.assertIsNone(E.next_week(self.S, datetime(2027, 3, 1, tzinfo=timezone.utc)))


if __name__ == "__main__":
    unittest.main()
