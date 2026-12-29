"""Updates the picks and results on /edgeboard/ (Python standard library only).

  python3 bot/edgeboard.py                  get new lines (12 Parlay credits), grade old picks, write the page
  python3 bot/edgeboard.py --board F.json   the same, from saved lines (no credits)
  python3 bot/edgeboard.py --results        grade finished games only, from free stats (no credits)
  python3 bot/edgeboard.py --dry            check the schedule and the free stats only (no credits, no changes)

The Parlay key comes from PARLAY_API_KEY, or this environment's network adds it. It is never printed or saved.
Exit codes: 0 page updated (or dry run fine), 3 nothing to do (no credits spent), anything else = failed, page unchanged.
"""
import csv
import io
import json
import math
import os
import re
import sys
import tempfile
import time
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from statistics import median
from zoneinfo import ZoneInfo

PAGE = Path(__file__).resolve().parent.parent / "edgeboard"
STATE = PAGE / "app" / "state.json"
NFL = "https://github.com/nflverse/nflverse-data/releases/download"
PARLAY = "https://parlay-api.com/v1/sports/americanfootball_nfl/props"
SAVED = Path(tempfile.gettempdir()) / "edgeboard-board.json"  # so a failed run can be repeated without paying again
MARKETS = ("player_pass_yds", "player_rush_yds", "player_reception_yds", "player_receptions")
NAMES = {
    "player_pass_yds": "pass_yds", "player_passing_yards": "pass_yds", "prophetx_player_total_passing_yards": "pass_yds",
    "player_rush_yds": "rush_yds", "player_rush_yards": "rush_yds", "player_rushing_yards": "rush_yds",
    "prophetx_player_total_rushing_yards": "rush_yds",
    "player_reception_yds": "rec_yds", "player_rec_yds": "rec_yds", "player_receiving_yards": "rec_yds",
    "player_receiving_yds": "rec_yds", "prophetx_player_total_receiving_yards": "rec_yds",
    "player_receptions": "receptions",
}
CALL_AT, SAFE_AT, MIN_BOOKS, SAFE_PER_GAME = 0.60, 0.80, 3, 6
MY_TEAMS = {"TB", "GB", "LAC", "LA", "SF"}
NOT_PRICED = {"prizepicks", "pick6"}  # these list placeholder prices
STAKE = 5             # test dollars on each parlay
PARLAY_MIN_YARDS = 10  # lower yards lines won 80-82% when rated 85% (2022-2026): one quiet game loses them
LEG_PAY = 0.915       # PrizePicks pays 37.5x on six standard picks: 0.915 of a fair price for each pick
sys.path.insert(0, str(Path(__file__).resolve().parent))
from edgeboard_checks import check  # noqa: E402

CENTRAL, EASTERN = ZoneInfo("America/Chicago"), ZoneInfo("America/New_York")
# stat: label, stats column, positions, smallest usual line, spread of results, usual-line formula, chances column and word
STATS = {
    "pass_yds": ("pass yards", "passing_yards", {"QB"}, 140, (3.651692778966878, 0.8747226913134989),
                 (2.9872238204692265, 0.15, 0.3004989222779011), "attempts", "pass attempts"),
    "rush_yds": ("rush yards", "rushing_yards", {"RB"}, 20, (1.623983770169869, 0.5091658024869561),
                 (-0.19768762565827988, 0.2, 0.8175562209612972), "carries", "carries"),
    "rec_yds": ("receiving yards", "receiving_yards", {"WR", "TE", "RB"}, 15, (1.790540959870584, 0.5316749028474858),
                (-0.05482745804455988, 0.0, 0.9609005765313512), "targets", "targets"),
    "receptions": ("receptions", "receptions", {"WR", "TE", "RB"}, 1.5, (-0.7035807223117745, 0.4675409185477636),
                   (0.1590733365667361, 0.0, 0.8615031116054246), "targets", "targets"),
}


# ---------- chances ----------
def gamma_cdf(a, x):
    if x <= 0:
        return 0.0
    lead = math.exp(-x + a * math.log(x) - math.lgamma(a))
    if x < a + 1:
        term = total = 1 / a
        n = a
        for _ in range(500):
            n += 1
            term *= x / n
            total += term
            if term < total * 1e-13:
                break
        return total * lead
    b = x + 1 - a
    c, d = 1e300, 1 / b
    f = d
    for i in range(1, 500):
        an = -i * (i - a)
        b += 2
        d = 1 / ((an * d + b) or 1e-300)
        c = (b + an / c) or 1e-300
        f *= d * c
        if abs(d * c - 1) < 1e-13:
            break
    return 1 - lead * f


def over_chance(key, line, mean):
    a, b = STATS[key][4]
    cv2 = (math.exp(a) * mean ** -b) ** 2
    if key != "receptions":
        return 1 - gamma_cdf(1 / cv2, line / (mean * cv2))
    n = 1 / max(0.02, cv2)
    p = n / (n + mean)
    return 1 - sum(math.exp(math.lgamma(i + n) - math.lgamma(n) - math.lgamma(i + 1) + n * math.log(p) + i * math.log1p(-p))
                   for i in range(math.floor(line) + 1))


def fair_over(key, line, mean):
    """Chance of the Over with ties left out. Receiving yards are pulled toward even, because receivers have more
    near-zero games than the curve expects (fitted on 2022-2024 games, checked on 2025-2026)."""
    chance = raw_over(key, line, mean)
    if key != "rec_yds" or not 0 < chance < 1:
        return chance
    return 1 / (1 + ((1 - chance) / chance) ** 0.89)


def raw_over(key, line, mean):
    if key != "receptions" or line != int(line):
        return over_chance(key, line, mean)
    over, under = over_chance(key, line + 0.5, mean), 1 - over_chance(key, line - 0.5, mean)
    return over / (over + under)


def solve(f, lo, hi, steps=40):
    """Where the rising function f turns true."""
    for _ in range(steps):
        mid = (lo + hi) / 2
        lo, hi = (lo, mid) if f(mid) else (mid, hi)
    return (lo + hi) / 2


def middle(key, mean):
    """The expected number: half the results land above it and half below."""
    if key != "receptions":
        return round(solve(lambda x: over_chance(key, x, mean) <= 0.5, 0.0, mean * 4 + 20))
    below = 0.0
    for i in range(40):
        upto = 1 - over_chance(key, i, mean)
        if upto >= 0.5:
            return max(0.0, round(i - 0.5 + (0.5 - below) / max(upto - below, 1e-9), 1))
        below = upto
    return round(mean, 1)


# ---------- lines ----------
def norm(name):
    words = "".join(c for c in name.lower() if c.isalpha() or c == " ").split()
    return " ".join(w for w in words if w not in ("jr", "sr", "ii", "iii", "iv", "v"))


def implied(odds):
    return -odds / (100 - odds) if odds < 0 else 100 / (odds + 100)


def read_lines(rows):
    """Standard PrizePicks lines, easier PrizePicks lines, and the average result the sportsbooks expect."""
    standard, easy, books, memo = {}, defaultdict(set), defaultdict(lambda: defaultdict(list)), {}
    for r in rows:
        key = NAMES.get(r.get("market_key"))
        if not key or r.get("period", "FULL") != "FULL" or r.get("line") is None:
            continue
        line, book = float(r["line"]), r.get("bookmaker")
        who, clean = (norm(r["player"]), key), (norm(re.sub(r"\s*\([A-Z]{2,3}\)$", "", r["player"])), key)
        if book == "prizepicks" and r.get("odds_type") == "standard" and (who not in standard or r["last_update"] > standard[who]["at"]):
            standard[who] = {"line": line, "at": r["last_update"], "kick": r.get("commence_time") or "",
                             "status": ((r.get("injury") or {}).get("status") or "").lower()}
        if "&" in (r.get("market") or ""):
            continue  # combined stats filed under one stat
        if book == "prizepicks" and r.get("odds_type") == "goblin" and "over" in (r.get("allowed_sides") or ["over"]):
            easy[clean].add(line)
        if book not in NOT_PRICED and r.get("over_price") and r.get("under_price"):
            a, b = implied(r["over_price"]), implied(r["under_price"])
            over = a / (a + b)
            if 0.3 <= over <= 0.7:
                k = (key, line, round(over, 3))
                if k not in memo:
                    memo[k] = solve(lambda m: over_chance(key, line, m) >= k[2], 0.05, line * 4 + 10, 30)
                books[clean][book].append(memo[k])
    expected = {k: (median(median(v) for v in b.values()), len(b)) for k, b in books.items() if len(b) >= MIN_BOOKS}
    return standard, easy, expected


# ---------- free NFL data ----------
def get(url, headers=None, timeout=60):
    for wait in (3, 10, 0):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "edgeboard", **(headers or {})}), timeout=timeout) as r:
                return r.read().decode("utf-8")
        except urllib.error.HTTPError as e:
            if e.code < 500 or not wait:
                raise SystemExit(f"{url.split('?')[0]} answered {e.code}")
        except OSError as e:
            if not wait:
                raise SystemExit(f"{url.split('?')[0]} failed: {type(e).__name__}")
        time.sleep(wait)


def table(path):
    return list(csv.DictReader(io.StringIO(get(f"{NFL}/{path}"))))


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


class Season:
    def __init__(self, season, schedule=None, stats=None, old=None, injuries=None, snaps=None):
        self.season = season
        self.games = [g for g in (schedule or table("schedules/games.csv")) if int(g["season"]) == season and g["game_type"] != "PRE" and g["gametime"]]
        self.now = self.players(stats if stats is not None else table(f"stats_player/stats_player_week_{season}.csv"))
        self.old = self.players(old if old is not None else table(f"stats_player/stats_player_week_{season - 1}.csv"))
        self.injuries = injuries if injuries is not None else table(f"injuries/injuries_{season}.csv")
        snaps = snaps if snaps is not None else table(f"snap_counts/snap_counts_{season}.csv")
        self.snap_teams = {(r["team"], int(r["week"])) for r in snaps}
        self.on_field = {(r["team"], int(r["week"]), norm(r["player"])) for r in snaps if num(r["offense_snaps"]) > 0}
        self.snaps = {(r["team"], int(r["week"]), norm(r["player"])): num(r.get("offense_pct")) for r in snaps if num(r["offense_snaps"]) > 0}
        self.allowed, self.quarterbacks = defaultdict(float), {}
        for pid, log in self.now.items():
            for g in log:
                if g["position_group"] == "QB" and num(g["attempts"]) > self.quarterbacks.get((g["team"], g["week"]), ("", -1))[1]:
                    self.quarterbacks[(g["team"], g["week"])] = (pid, num(g["attempts"]))
                for key, s in STATS.items():
                    self.allowed[(g["opponent_team"], g["week"], g["position_group"], key)] += num(g[s[1]])

    @staticmethod
    def players(rows):
        out = defaultdict(list)
        for r in rows:
            if r["player_id"]:
                r["week"] = int(r["week"])
                out[r["player_id"]].append(r)
        for log in out.values():
            log.sort(key=lambda g: g["week"])
        return out

    def kick(self, g):
        return datetime.fromisoformat(f"{g['gameday']}T{g['gametime']}").replace(tzinfo=EASTERN).astimezone(timezone.utc)

    def defense(self, opp, week, pos, key):
        """What this opponent allows to the position, compared with the league: 1.10 = 10% more."""
        each = lambda team: [self.allowed[(team, w, pos, key)] for w in weeks[team]]
        weeks = defaultdict(set)
        for (team, w, _p, _k) in self.allowed:
            if w < week:
                weeks[team].add(w)
        mine, league = each(opp), [v for t in weeks for v in each(t)]
        if len(mine) < 3 or not sum(league):
            return 1.0
        return (sum(mine) / len(mine)) / (sum(league) / len(league))


    def facts(self, pid, nm, team, opp, week, key, pos, status, game):
        """What is going on around this player, for the checks in edgeboard_checks.py."""
        weeks = sorted(w for (t, w) in self.quarterbacks if t == team and w < week)
        report = {norm(r["full_name"]): r for r in self.injuries if r["team"] == team and int(r["week"]) == week}
        rows = {g["week"] for g in self.now.get(pid, []) if g["team"] == team}
        missed = 0
        for w in reversed(weeks):
            if w in rows or (team, w, nm) in self.on_field or (team, w) not in self.snap_teams:
                break
            missed += 1
        seen = [self.snaps[(team, w, nm)] for w in weeks if (team, w, nm) in self.snaps]
        last = self.snaps.get((team, weeks[-1], nm)) if weeks else None
        usual = seen[-6:-1]
        side = "home" if game["home_team"] == team else "away"
        starters = [self.quarterbacks[(team, w)][0] for w in weeks]
        qb = game.get(f"{side}_qb_id") or (starters[-1] if starters else "")
        most = max(set(starters), key=starters.count) if starters else qb
        corners = sum(1 for r in self.injuries if r["team"] == opp and int(r["week"]) == week and r["position"] == "CB"
                      and (r["report_status"] or "").lower() in ("out", "doubtful"))
        return check(key, pos, status, (report.get(nm) or {}).get("practice_status") or "", missed,
                     bool(last is not None and len(usual) >= 3 and last < sum(usual) / len(usual) / 2), starters.count(pid), pid == most,
                     starters.count(qb) if len(starters) >= 3 else None, corners,
                     None if game.get("location") == "Neutral" else side == "home", game["roof"] in ("dome", "closed") if game.get("roof") else None, week)


# ---------- picks ----------
def usual_line(key, log):
    c, avg = STATS[key][5], lambda v: sum(v) / len(v)
    log = [max(0, v) for v in log]
    return math.floor(max(math.exp(c[0] + c[1] * math.log(avg(log[-3:]) + 1) + c[2] * math.log(avg(log) + 1)) - 1, 0)) + 0.5


def why(lead, key, log, uses, number, ratio, opp, pos):
    label, word, avg = STATS[key][0], STATS[key][7], lambda v: sum(v) / len(v)
    out = [lead, f"Average: {avg(log):.1f} {label} this season. Last three: {', '.join(f'{v:.0f}' for v in log[-3:])}."]
    if len(uses) >= 5:
        a, b = avg(uses[-3:]), avg(uses)
        trend = "up from" if a > b * 1.15 else "down from" if a < b * 0.85 else "close to"
        out.append(f"{a:.1f} {word} a game lately, {trend} {b:.1f} for the season.")
    if avg(log) > number * 1.2:
        out.append("A few big games raise the average. The model uses the middle result.")
    if abs(ratio - 1) >= 0.08:
        out.append(f"The {opp} allow {abs(ratio - 1) * 100:.0f}% {'more' if ratio > 1 else 'fewer'} {label} to {pos}s than the average team.")
    return out


def score_team(S, week, team, opp, opp_name, kick, lines, game, facts):
    standard, easy, expected = lines
    hurt = {norm(r["full_name"]): (r["report_status"] or "").lower() for r in S.injuries if r["team"] == team and int(r["week"]) == week}
    played = [w for (t, w) in S.quarterbacks if t == team and w < week]
    qb = S.quarterbacks[(team, max(played))][0] if played else None
    for pid, games in S.now.items():
        before = [g for g in games if g["week"] < week]
        if not before or before[-1]["team"] != team or before[-1]["week"] < week - 3:
            continue
        name, pos = before[-1]["player_display_name"], before[-1]["position_group"]
        mine = [g for g in before if g["team"] == team]
        for key, (label, col, positions, smallest, _s, _u, use, _w) in STATS.items():
            who = (norm(name), key)
            q = standard.get(who)
            if not q or who not in expected or pos not in positions or (key == "pass_yds" and pid != qb):
                continue
            if q["kick"] and abs((datetime.fromisoformat(q["kick"].replace("Z", "+00:00")) - kick).total_seconds()) > 86400:
                continue  # the line is for another week
            log = [num(g[col]) for g in mine]
            base = log if len(log) >= 3 else [num(g[col]) for g in S.old.get(pid, [])][-6:] + log
            if len(base) < 3 or usual_line(key, base) < smallest:
                continue
            status = hurt.get(who[0]) or q["status"]
            status = status if status in ("questionable", "doubtful", "out") else ""
            mean, books = expected[who]
            over, number = fair_over(key, q["line"], mean), middle(key, mean)
            side, conf = ("Over", over) if over > 0.5 else ("Under", 1 - over)
            reasons = why(f"Prices from {books} sportsbooks put the {side} at {conf * 100:.0f}%.", key, log,
                          [num(g[use]) for g in mine], number, S.defense(opp, week, pos, key), opp_name, pos)
            row = {"id": f"{S.season}-{week}-{pid}-{key}", "name": name, "team": team, "key": key, "stat": label, "line": q["line"],
                   "number": number, "status": status, "games": len(log), "last": [round(v) for v in log[-6:]], "why": reasons}
            if status in ("out", "doubtful"):
                game["skips"].append({**row, "skip": f"{name} is listed as {status}."})
                continue
            factor, avoid, warnings, notes = S.facts(pid, who[0], team, opp, week, key, pos, status, facts)
            reasons = reasons[:1] + warnings + reasons[1:] + notes
            row = {**row, "why": reasons, **({"warn": True} if warnings else {})}
            fits = [(line, c) for line in easy.get(who, ()) if (c := fair_over(key, line, mean * factor)) >= SAFE_AT]
            if fits and avoid:
                game["skips"].append({**row, "skip": f"{name} {avoid}"})
                fits = []
            if fits:
                line, chance = max(fits)
                game["calls"].append({**row, "id": row["id"] + "~safe", "line": line, "side": "Over", "conf": round(chance, 3), "safe": True,
                                      "why": [f"Prices from {books} sportsbooks put this Over at {chance * 100:.0f}%{', after I lowered it for his injury' if factor < 1 else ''}.",
                                              "This is an easier PrizePicks line (goblin), so it pays less. "
                                              f"Two picks like this must pay more than {1 / chance ** 2:.1f}x to make money."] + reasons[1:]})
            if conf >= CALL_AT:
                game["calls"].append({**row, "side": side, "conf": round(conf, 3)})
            else:
                game["numbers"].append(row)


def keep_safest(calls):
    """Standard calls, plus the best easier line per player, up to SAFE_PER_GAME a game."""
    best = {}
    for p in sorted((p for p in calls if p.get("safe")), key=lambda p: -p["conf"]):
        best.setdefault(p["name"], p)
    return [p for p in calls if not p.get("safe")] + list(best.values())[:SAFE_PER_GAME]


def build(S, week, rows, teams, now):
    lines, games = read_lines(rows), []
    for g in S.games:
        kick = S.kick(g)
        if int(g["week"]) != week or kick <= now:
            continue
        home, away = g["home_team"], g["away_team"]
        game = {"id": g["game_id"], "home": home, "away": away, "kick": kick.isoformat(), "final": False, "mine": bool({home, away} & MY_TEAMS),
                "prime": g["gametime"] >= "19:00" or datetime.fromisoformat(g["gameday"]).weekday() in (0, 3, 4), "calls": [], "numbers": [], "skips": []}
        for team, opp in ((away, home), (home, away)):
            score_team(S, week, team, opp, teams[opp], kick, lines, game, g)
        game["calls"] = keep_safest(game["calls"])
        for part in ("calls", "numbers", "skips"):
            game[part].sort(key=lambda p: (-(p.get("conf") or 0), p["name"]))
        if game["calls"] or game["numbers"]:
            games.append(game)
    return games, max((q["at"] for q in lines[0].values()), default=None)


def grade(S, results):
    """Marks each waiting pick won, lost, tie or void once its stats are in."""
    final = {(int(g["week"]), t) for g in S.games if g["result"] not in ("", "NA") for t in (g["home_team"], g["away_team"])}
    has_stats = {(g["team"], g["week"]) for log in S.now.values() for g in log}
    for c in results:
        if c["result"] or not c["id"].startswith(f"{S.season}-"):
            continue
        key = next(k for k in STATS if c["id"].split("~")[0].endswith("-" + k))
        pid = c["id"].split("~")[0][len(f"{S.season}-{c['week']}-"):-len(key) - 1]
        row = next((g for g in S.now.get(pid, []) if g["week"] == c["week"]), None)
        played = (c["team"], c["week"], norm(c["name"])) in S.on_field  # on the field without a catch or carry counts as 0
        if row or played:
            got = num(row[STATS[key][1]]) if row else 0.0
            c["actual"] = int(got) if got == int(got) else got
            c["result"] = "tie" if got == c["line"] else "won" if (got > c["line"]) == (c["side"] == "Over") else "lost"
        elif (c["week"], c["team"]) in final and (c["team"], c["week"]) in has_stats & S.snap_teams:
            c["result"] = "void"


def merge(state, S, week, games, lines_at, now):
    """The new state: this week's picks, with games that already started kept as they were, and every graded pick."""
    same = state["week"] == week and state["season"] == S.season
    kept = [g for g in state["games"] if datetime.fromisoformat(g["kick"]) <= now] if same else []
    results = state["results"] if state["season"] == S.season else []
    playing = {p["id"] for g in state["games"] for p in g["calls"]} - {p["id"] for g in kept for p in g["calls"]} if same else set()
    results = [c for c in results if c["id"] not in playing or c["result"]]
    for g in games:
        for p in g["calls"]:
            results.append({**{k: p[k] for k in ("id", "name", "team", "side", "line", "stat", "conf")}, "safe": p.get("safe", False), "week": week,
                            "mine": g["mine"], "title": f"{state['teams'][g['away']]} at {state['teams'][g['home']]}", "result": None, "actual": None})
    grade(S, results)
    results.sort(key=lambda c: -c["week"])
    return {**state, "season": S.season, "week": week, "games": sorted(kept + games, key=lambda g: (g["kick"], not g["mine"], g["id"])),
            "results": results, "made_at": now.isoformat(), "lines_at": lines_at,
            "reviews": [] if any(c["result"] in ("won", "lost") for c in results) else state["reviews"]}


def pays(legs):
    """Estimated payout. The price feed has no PrizePicks payouts, so this is a fair price less PrizePicks' usual cut."""
    out = 1.0
    for p in legs:
        out *= LEG_PAY / p["conf"]
    return round(out, 2)


def choose_parlays(state, now, games_left):
    """Two 3-pick parlays and one 6-pick for the week, strongest picks first, one per team,
    without yards lines under 10. Chosen once and never changed."""
    if any(p["week"] == state["week"] and p["season"] == state["season"] for p in state.get("parlays", [])):
        return []
    pool = [(p, g) for g in state["games"] if datetime.fromisoformat(g["kick"]) > now for p in g["calls"] if p.get("safe") and not p["status"] and not p.get("warn")]
    pool.sort(key=lambda x: (-x[0]["conf"], x[0]["name"]))
    if len({p["team"] for p, _ in pool}) < 12 and games_left > 6:
        return []  # most lines are not out yet, so wait for the next update
    pool = [(p, g) for p, g in pool if not ("yards" in p["stat"] and p["line"] < PARLAY_MIN_YARDS)]

    def take(n, used):
        legs, teams = [], set(used)
        for p, g in pool:
            if len(legs) < n and p["team"] not in teams:
                teams.add(p["team"])
                legs.append({**{k: p[k] for k in ("id", "name", "team", "side", "line", "stat", "conf")}, "week": state["week"], "kick": g["kick"],
                             "title": f"{state['teams'][g['away']]} at {state['teams'][g['home']]}", "result": None, "actual": None})
        return legs if len(legs) == n else None

    out, used = [], set()
    for n in (3, 3, 6):
        legs = take(n, used) or (take(n, ()) if n == 6 else None)  # late in the playoffs the 6-pick has to share teams
        if legs:
            used |= {p["team"] for p in legs}
            out.append({"id": f"{state['season']}-{state['week']}-{len(out) + 1}", "season": state["season"], "week": state["week"], "made_at": now.isoformat(),
                        "legs": legs, "chance": round(math.prod(p["conf"] for p in legs), 3), "stake": STAKE, "pays": pays(legs), "result": None, "back": None})
    return out


def grade_parlays(S, parlays):
    """A parlay loses with its first lost pick. Ties and players who did not play drop out, and the payout shrinks."""
    for x in parlays:
        if x["season"] != S.season:
            continue
        grade(S, x["legs"])
        if x["result"]:
            continue
        done, live = [p["result"] for p in x["legs"]], [p for p in x["legs"] if p["result"] not in ("tie", "void")]
        if "lost" in done:
            x["result"], x["back"] = "lost", 0
        elif None not in done:
            x["result"] = "won" if len(live) > 1 else "void"
            x["pays"] = pays(live) if len(live) > 1 else 1
            x["back"] = round(x["stake"] * x["pays"], 2)


def stamp(html, week, now):
    """Puts the week and the date into the page text."""
    day = now.astimezone(CENTRAL)
    for mark, text in (("week", str(week)), ("saved", f"{day:%A, %B} {day.day}, {day.year}"), ("short", f"{day:%b} {day.day}")):
        html, n = re.subn(rf'(<span data-{mark}>)[^<]*(</span>)', rf"\g<1>{text}\g<2>", html)
        if not n:
            raise SystemExit(f"The page has no data-{mark} mark.")
    return html


def next_week(S, now):
    """The first week with a game that has not started, if it starts within six days."""
    ahead = [(S.kick(g), int(g["week"])) for g in S.games if S.kick(g) > now]
    return min(ahead)[1] if ahead and min(ahead)[0] < now + timedelta(days=6) else None


def results_only():
    """Marks finished games and grades their picks. Uses only free data."""
    state = json.loads(STATE.read_text(encoding="utf-8"))
    if all(c["result"] for c in state["results"] + state.get("parlays", [])):
        print("Every pick has a result. Nothing changed.")
        return 3
    S = Season(state["season"], old=[], injuries=[])
    before = json.dumps(state)
    grade(S, state["results"])
    grade_parlays(S, state.get("parlays", []))
    if any(c["result"] in ("won", "lost") for c in state["results"]):
        state["reviews"] = []
    n = lambda r: sum(c["result"] == r for c in state["results"])
    print(f"Graded picks: {n('won')} won, {n('lost')} lost, {n(None)} waiting.")
    if json.dumps(state) == before:
        print("No new results. Nothing changed.")
        return 3
    STATE.write_text(json.dumps(state, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    return 0


def main(args):
    if "--results" in args:
        return results_only()
    now = datetime.now(timezone.utc)
    if "--now" in args:
        now = datetime.fromisoformat(args[args.index("--now") + 1])
    state = json.loads(STATE.read_text(encoding="utf-8"))
    season = now.year if now.month >= 5 else now.year - 1
    schedule = table("schedules/games.csv")
    probe = Season(season, schedule, [], [], [], [])
    week = next_week(probe, now)
    if week is None:
        print("No NFL game in the next six days. Nothing spent, nothing changed.")
        return 3
    S = Season(season, schedule)
    print(f"Week {week}: {sum(int(g['week']) == week and S.kick(g) > now for g in S.games)} games left to play, stats for {len(S.now)} players.")
    if "--dry" in args:
        print("Dry run: the free data is fine. No credits spent, nothing changed.")
        return 0
    if "--board" in args:
        rows = json.loads(Path(args[args.index("--board") + 1]).read_text(encoding="utf-8"))
    elif SAVED.exists() and time.time() - SAVED.stat().st_mtime < 6 * 3600:
        rows = json.loads(SAVED.read_text(encoding="utf-8"))
        print("Using the lines from the last six hours. No credits spent.")
    else:
        key, rows = os.environ.get("PARLAY_API_KEY", "added-by-network"), []
        for market in MARKETS:
            rows += json.loads(get(f"{PARLAY}?markets={market}&limit=10000", {"X-API-Key": key}))
        SAVED.write_text(json.dumps(rows), encoding="utf-8")
        print(f"{len(rows)} prices received for 12 credits.")
    games, lines_at = build(S, week, rows, state["teams"], now)
    calls = sum(len(g["calls"]) for g in games)
    if not calls:
        print("The lines gave no calls. The page is unchanged.")
        return 1
    state = merge(state, S, week, games, lines_at, now)
    left = sum(int(g["week"]) == week and S.kick(g) > now for g in S.games)
    state["parlays"] = choose_parlays(state, now, left) + state.get("parlays", [])
    grade_parlays(S, state["parlays"])
    page = PAGE / "index.html"
    html = stamp(page.read_text(encoding="utf-8"), week, now)
    STATE.write_text(json.dumps(state, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    page.write_text(html, encoding="utf-8")
    n = lambda r: sum(c["result"] == r for c in state["results"])
    print(f"Page updated: Week {week}, {calls} new calls in {len(games)} games. All graded picks: {n('won')} won, {n('lost')} lost, {n(None)} waiting.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
