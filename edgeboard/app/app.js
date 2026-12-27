"use strict";
{
const PREVIEW = document.documentElement.hasAttribute("data-preview");
const $ = id => document.getElementById(id);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const store = {
  get(k, d) { try { return localStorage.getItem("eb-" + k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("eb-" + k, v); } catch { /* private mode: keep going without saving */ } },
};
const LOOKS = [["drives-auto", "Drive list, matches your phone"], ["drives-light", "Drive list, light"], ["drives-dark", "Drive list, dark"], ["drives", "Drive list, green"], ["gameday", "Game day"], ["bigcard", "Big card"], ["wall", "Card wall"], ["broadcast", "Broadcast"], ["slip", "Pick slip"], ["wristband", "Wristband"], ["cards", "Trading cards"],
  ["field", "Field"], ["scoreboard", "Scoreboard"], ["quiet", "Quiet"]];
const COLOR = {ARI: "#97233f", ATL: "#a71930", BAL: "#241773", BUF: "#00338d", CAR: "#0085ca", CHI: "#0b162a", CIN: "#fb4f14",
  CLE: "#311d00", DAL: "#003594", DEN: "#fb4f14", DET: "#0076b6", GB: "#203731", HOU: "#03202f", IND: "#002c5f", JAX: "#006778",
  KC: "#e31837", LA: "#003594", LAC: "#0080c6", LV: "#1a1a1a", MIA: "#008e97", MIN: "#4f2683", NE: "#002244", NO: "#d3bc8d",
  NYG: "#0b2265", NYJ: "#125740", PHI: "#004c54", PIT: "#ffb612", SEA: "#002244", SF: "#aa0000", TB: "#d50a0a", TEN: "#4b92db", WAS: "#5a1414"};
const COLS = [["pass_yds", "Pass"], ["rush_yds", "Rush"], ["rec_yds", "Rec yds"], ["receptions", "Rec"]];
const TITLES = {calls: "Calls", numbers: "Exact numbers", parlays: "Parlays", results: "Results", setup: "Setup"};
const ALERTS = [["new", "New calls", "A player reaches 60% confidence"], ["moved", "Line moves", "PrizePicks changes the line on a call"],
  ["injury", "Injuries", "A player becomes questionable, doubtful or out"], ["kickoff", "Kickoff", "One hour before a game with calls"],
  ["results", "Results", "Each call is graded after its game"], ["all_games", "Include all games", "Off means only your five teams and prime time"]];

const PICKS = [["words", "Big words"], ["block", "Pick block"], ["sides", "Side colors"], ["top", "Top 5 first"], ["plain", "Original"]];
let pickStyle = store.get("picks", "words");
let S = null, picks = new Map(), look = store.get("chosen", ""), scope = store.get("scope", "mine"), alertsOn = false, armed = false;
if (!LOOKS.some(l => l[0] === look)) look = LOOKS[0][0];

// ---------- words ----------
const team = t => S.teams[t] || t;
const ink = c => { const n = parseInt(c.slice(1), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 140 ? "#111" : "#fff"; };
const paint = t => `--team:${COLOR[t] || "#333"};--on:${ink(COLOR[t] || "#333333")}`;
const pct = p => Math.round(p.conf * 100) + "%";
const when = iso => new Date(iso).toLocaleString([], {weekday: "short", hour: "numeric", minute: "2-digit"});
const match = g => `${team(g.away)} at ${team(g.home)}`;
const flag = p => (p.safe ? `<em class="easy">easier line</em> ` : "") + (p.status ? `<em class="flag">${esc(p.status)}</em>` : "");
const mineToo = () => PREVIEW || S.owner !== false;  // friends can look, only the owner can change things
const open = (p, cls, inner, style = "") => `<button class="pick ${cls} ${(p.side || "").toLowerCase()}" data-id="${esc(p.id)}" style="${style}">${inner}</button>`;
const games = () => S.games.filter(g => (PREVIEW ? g.calls.length + g.numbers.length : !g.final && new Date(g.kick) > Date.now() - 4 * 3600e3) && (scope === "all" || g.mine || g.prime));
const withCalls = () => games().filter(g => g.calls.length);

// ---------- the seven looks: each draws the same calls its own way ----------
const ARROW = '<svg class="arr" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1 19 11H14V19H6V11H1Z"/></svg>';
const turf = (p, side = "") => { const max = Math.max(p.line, p.number) * 1.35, a = p.line / max * 100, b = p.number / max * 100;
  return `<span class="turf" role="img" aria-label="Line ${p.line}. I expect ${p.number}.">${side ? `<i class="zone" style="${p.side === "Over" ? `left:${a}%;right:0` : `left:0;width:${a}%`}"></i><i class="word" style="${p.side === "Over" ? "right:7px" : b > 28 ? "left:9px" : `right:${100 - a + 3}%`}">${p.side}</i>` : ""}<i class="gain" style="left:${Math.min(a, b)}%;width:${Math.abs(a - b)}%;transform-origin:${b < a ? "left" : "right"}"></i><i class="marker" style="left:${a}%"></i><i class="ball" style="left:${b}%;--b:${b}"></i></span>`; };
const count = n => `<p class="count"><button class="back" aria-label="Previous card">‹</button><span>1 of ${n}</span><button class="fwd" aria-label="Next card">›</button></p>`;
const KEY = `<p class="key"><span class="k1">PrizePicks line</span><span class="k2">My number</span></p>`;
const DRAW = {
  // Even split: a lit scoreboard over each game's field, with the cards laid on the grass.
  gameday(gs) {
    return KEY + gs.map(g => `<section class="stadium"><div class="lights"><h2>${team(g.away)}<small>at</small>${team(g.home)}</h2><p><span>${when(g.kick)}</span><span>${g.calls.length} call${g.calls.length > 1 ? "s" : ""}</span></p></div>
      <div class="deck" tabindex="0" aria-label="Calls for ${match(g)}">${g.calls.map(p => open(p, "mini", `<span class="plate">${esc(p.name)}<small>${p.stat} ${flag(p)}</small></span>
        <strong><small>${p.side}</small>${p.line}</strong>${turf(p)}<span class="foot"><small>I expect ${p.number}</small><b class="led">${pct(p)}</b></span>`, paint(p.team))).join("")}</div>${g.calls.length > 1 ? count(g.calls.length) : ""}</section>`).join("");
  },
  // Cards lead: one large card per call. The picture is the field and the caption is the scoreboard.
  bigcard(gs) {
    const all = gs.flatMap(g => g.calls.map(p => [p, g])).sort((a, b) => b[0].conf - a[0].conf);
    return `<div class="deck" tabindex="0" aria-label="Calls, highest confidence first">${all.map(([p, g]) => open(p, "big", `<span class="plate">${esc(p.name)}<small>${team(p.team)}, ${p.stat} ${flag(p)}</small></span>
      <span class="scene"><span class="tags"><em>I expect ${p.number}</em><em>Line ${p.line}</em></span>${turf(p)}</span>
      <span class="panel"><span><small>${p.side}</small><b class="led">${p.line}</b></span><span><small>Confidence</small><b class="led">${pct(p)}</b></span></span>
      <small class="where">${match(g)}, ${when(g.kick)}</small>`, paint(p.team))).join("")}</div>${count(all.length)}`;
  },
  // Field leads: every call is one yard strip, tagged with a small player card and a lit percent.
  drives(gs) {
    const best = gs.flatMap(g => g.calls).sort((a, b) => b.conf - a.conf).slice(0, 5);
    const choose = PREVIEW ? `<div class="choose" role="group" aria-label="Ways to show the pick">${PICKS.map(([k, n], i) => `<button data-picks="${k}" aria-pressed="${k === pickStyle}">${k === "plain" ? "" : `<b>${i + 1}</b>`}${n}</button>`).join("")}</div>` : "";
    const top = pickStyle === "top" ? `<section class="top"><h2>Top ${best.length} picks</h2><ol>${best.map(p => `<li>${open(p, "best", `<strong>${ARROW}${p.side} ${p.line}</strong><b class="led">${pct(p)}</b><span>${esc(p.name)}<small>${team(p.team)}, ${p.stat} ${flag(p)}</small></span>`, paint(p.team))}</li>`).join("")}</ol></section><h2 class="rest">Every pick by game</h2>` : "";
    return choose + top + KEY + gs.map(g => `<section><h2 class="lights" style="--away:${COLOR[g.away]};--home:${COLOR[g.home]}"><span>${match(g)}</span><time>${when(g.kick)}</time></h2>
      ${g.calls.map(p => open(p, "strip" + (p.conf >= .75 ? " hot" : ""), `<span class="chip"><b>${esc(p.name.split(" ").filter(w => !/^(Jr|Sr|II|III|IV)\.?$/.test(w)).map(w => w[0]).join("").slice(0, 2))}</b><small>${p.team}</small></span>
        <span class="who">${esc(p.name)}<small>${p.stat} ${flag(p)}</small></span><b class="led">${pct(p)}</b>${turf(p, pickStyle === "sides")}<strong>${ARROW}<span>${p.side}</span> <span>${p.line}</span></strong><small class="mine">I expect ${p.number}</small>`, paint(p.team))).join("")}</section>`).join("");
  },
  // Scoreboard leads: a steel wall with two cards to a row, each with its own lit number and yard strip.
  wall(gs) {
    return KEY + gs.map(g => `<section class="steel"><h2><span>${match(g)}</span><time>${when(g.kick)}</time></h2><div class="pockets">
      ${g.calls.map(p => open(p, "pocket", `<span class="plate">${esc(p.name)}<small>${p.stat} ${flag(p)}</small></span><span class="panel"><small>${p.side}</small><b class="led">${p.line}</b></span>${turf(p)}<span class="foot"><small>I expect ${p.number}</small><b>${pct(p)}</b></span>`, paint(p.team))).join("")}</div></section>`).join("");
  },
  broadcast(gs) {
    const top = gs.flatMap(g => g.calls).sort((a, b) => b.conf - a.conf)[0];
    return open(top, "lead", `<small>Highest confidence</small><strong>${top.side} ${top.line}</strong>
        <span>${esc(top.name)}<br>${top.stat}</span><b>${pct(top)}</b>`, paint(top.team)) +
      gs.map(g => `<section><h2 class="bug"><span style="${paint(g.away)}">${team(g.away)}</span><span style="${paint(g.home)}">${team(g.home)}</span><time>${when(g.kick)}</time></h2>
        ${g.calls.map(p => open(p, "bar", `<strong>${p.side} ${p.line}</strong><span>${esc(p.name)}<small>${p.stat} ${flag(p)}</small></span><b>${pct(p)}</b>`, paint(p.team))).join("")}</section>`).join("");
  },
  slip(gs) {
    return gs.map(g => `<section class="paper"><h2>${match(g)}</h2><p>${when(g.kick)}</p>
      ${g.calls.map(p => open(p, "item", `<span>${esc(p.name)} ${flag(p)}</span><i></i><b>${pct(p)}</b><strong>${p.side.toUpperCase()} ${p.line} ${p.stat}</strong>`)).join("")}
      <p class="sum"><span>Calls on this slip</span><i></i><b>${g.calls.length}</b></p>
      <div class="code" aria-hidden="true"></div></section>`).join("");
  },
  wristband(gs) {
    return `<p class="key"><span>Colored: a call, with its confidence</span><span>Plain: my exact number</span></p>` + gs.map(g => {
      const all = [...g.calls, ...g.numbers, ...g.skips], rows = new Map();
      for (const p of all) { if (!rows.has(p.name)) rows.set(p.name, {team: p.team}); rows.get(p.name)[p.key] = p; }
      const best = r => Math.max(...COLS.map(([k]) => r[k]?.conf || 0));
      const list = [...rows].sort((a, b) => a[1].team.localeCompare(b[1].team) || best(b[1]) - best(a[1]));
      return `<section class="sheetlet"><h2>${match(g)} <time>${when(g.kick)}</time></h2><table><thead><tr><th>Player</th>${COLS.map(c => `<th>${c[1]}</th>`).join("")}</tr></thead><tbody>
        ${list.map(([n, r]) => `<tr><th style="${paint(r.team)}">${esc(n.replace(/^(\S)\S*\s/, "$1. "))}</th>${COLS.map(([k]) => {
          const p = r[k]; if (!p) return "<td></td>";
          if (p.skip) return `<td>${open(p, "none", "skip")}</td>`;
          return `<td class="${p.side ? k : ""}">${p.side ? open(p, "cell", `<strong>${p.side[0]} ${p.line}</strong><b>${pct(p)}</b>`) : open(p, "none", p.number)}</td>`;
        }).join("")}</tr>`).join("")}</tbody></table></section>`;
    }).join("");
  },
  cards(gs) {
    const all = gs.flatMap(g => g.calls.map(p => [p, g])).sort((a, b) => b[0].conf - a[0].conf);
    return `<div class="deck" tabindex="0" aria-label="Calls, highest confidence first">${all.map(([p, g], i) => open(p, "card",
      `<span class="top"><em>${team(p.team)}</em><b>${pct(p)}</b></span><strong><small>${p.side}</small>${p.line}</strong><span class="stat">${p.stat}</span>
       ${bars(p)}<span class="plate">${esc(p.name)}<small>${match(g)}, ${when(g.kick)}</small></span>`, paint(p.team))).join("")}</div>
      ${count(all.length)}`;
  },
  field(gs) {
    return `<p class="key"><span class="k1">PrizePicks line</span><span class="k2">My number</span></p>` + gs.map(g => `<section><h2>${match(g)} <time>${when(g.kick)}</time></h2>
      ${g.calls.map(p => { const max = Math.max(p.line, p.number) * 1.35, a = p.line / max * 100, b = p.number / max * 100;
        return open(p, "drive", `<span class="who">${esc(p.name)} <small>${p.stat} ${flag(p)}</small></span><b>${pct(p)}</b>
          <span class="turf"><i class="gain" style="left:${Math.min(a, b)}%;width:${Math.abs(a - b)}%;transform-origin:${b < a ? "left" : "right"}"></i><i class="marker" style="left:${a}%"></i><i class="ball" style="left:${b}%;--b:${b}"></i></span>
          <strong>${p.side} ${p.line}</strong><small class="mine">I expect ${p.number}</small>`); }).join("")}</section>`).join("");
  },
  scoreboard(gs) {
    return gs.map(g => `<section class="board"><h2><span>${team(g.away)}</span><span>${team(g.home)}</span></h2><p>${when(g.kick)}</p>
      ${g.calls.map(p => open(p, "row", `<span>${esc(p.name)}<small>${p.stat} ${flag(p)}</small></span><strong>${p.side} ${p.line}</strong><b>${pct(p).slice(0, -1)}</b>`)).join("")}</section>`).join("");
  },
  quiet(gs) {
    return gs.map(g => `<section><h2>${match(g)} <time>${when(g.kick)}</time></h2><div class="group">
      ${g.calls.map(p => open(p, "line", `<span>${esc(p.name)}<small>${p.stat} ${flag(p)}</small></span><strong>${p.side} ${p.line}</strong><b>${pct(p)}</b>`)).join("")}</div></section>`).join("");
  },
};

function bars(p) {
  if (!p.last.length) return "";
  const max = Math.max(p.line, ...p.last) * 1.1 || 1;
  return `<span class="bars" role="img" aria-label="Last ${p.last.length} games: ${p.last.join(", ")}. Line ${p.line}."><i class="at" style="bottom:${p.line / max * 100}%"></i>${
    p.last.map(v => `<i class="${v > p.line ? "hit" : ""}" style="height:${Math.max(3, Math.max(0, v) / max * 100)}%"><u>${v}</u></i>`).join("")}</span>`;
}

// ---------- the other sections ----------
const empty = (a, b) => `<div class="empty"><h2>${a}</h2><p>${b}</p></div>`;
const PAGE = {
  calls() {
    const gs = withCalls();
    if (!gs.length) return S.status === "starting" ? empty("Getting this week's lines", "The first load takes about a minute.")
      : empty("No calls right now", scope === "mine" ? "Look at Numbers for exact numbers, or show all games." : "Edgeboard checks again every 30 minutes.");
    return DRAW[look.split("-")[0]](gs) + `<p class="note">Confidence comes from sportsbook prices. Easier lines win more often but pay less, so a high win rate can still lose money.</p>`;
  },
  numbers() {
    const gs = games().filter(g => g.numbers.length || g.skips.length);
    if (!gs.length) return empty("No numbers right now", "Players appear here when PrizePicks posts their lines.");
    return `<p class="note">Below 60% confidence, you get the exact number I expect.</p>` + gs.map(g => `<section class="plain"><h2>${match(g)} <time>${when(g.kick)}</time></h2><div class="group">
      ${g.numbers.map(p => open(p, "line", `<span>${esc(p.name)}<small>${p.stat}, line ${p.line} ${flag(p)}</small></span><strong>${p.number}</strong>`)).join("")}
      ${g.skips.map(p => open(p, "line skip", `<span>${esc(p.name)}<small>${p.stat}. ${esc(p.skip)}</small></span><strong>Skip</strong>`)).join("")}</div></section>`).join("");
  },
  parlays() {
    const all = S.parlays || [], done = all.filter(p => p.result === "won" || p.result === "lost"), sum = f => done.reduce((a, p) => a + f(p), 0);
    const cash = v => `$${Math.abs(v).toFixed(2)}`, won = done.filter(p => p.result === "won").length, bet = sum(p => p.stake), back = sum(p => p.back), net = back - bet;
    if (!all.length) return empty("No parlays yet", "Each week gets two 3-pick parlays and one 6-pick. They appear when most lines are out.");
    const word = {won: "Won", lost: "Lost", tie: "Tie", void: "Did not play"};
    return (done.length ? `<div class="record"><strong>${won}–${done.length - won}</strong><p>${net < 0 ? "Down" : "Up"} ${cash(net)}. Test bets: ${cash(bet)}. Paid back: ${cash(back)}.</p></div>` : `<div class="record"><p>No parlay has finished yet.</p></div>`)
      + `<section class="plain"><p class="note">These are $5 test bets, not real money. PrizePicks payouts are not in the data, so each payout is an estimate. The picks lock before kickoff.</p></section>`
      + all.map(p => `<section class="plain"><h2>Week ${p.week}, ${p.legs.length} picks: ${word[p.result] || "waiting"}</h2>
        <p class="note">$${p.stake} ${p.result === "won" ? `paid back ${cash(p.back)}` : p.result === "lost" ? "lost" : `would pay back about ${cash(p.stake * p.pays)}`}. Chance to win: ${Math.round(p.chance * 100)}%.${p.rebuilt ? " I added this one after the early games, from picks saved before kickoff." : ""}</p>
        <div class="group">${p.legs.map(c => `<div class="line ${c.result || ""}"><span>${esc(c.name)}<small>${c.side} ${c.line} ${c.stat}, ${pct(c)}</small></span><strong>${word[c.result] || "Waiting"}</strong>${c.actual != null ? `<b>got ${c.actual}</b>` : ""}</div>`).join("")}</div></section>`).join("");
  },
  results() {
    const all = S.results.filter(c => scope === "all" || c.mine), done = all.filter(c => c.result), n = r => done.filter(c => c.result === r).length;
    const w = n("won"), l = n("lost");
    const part = (easy, name, need) => { const d = done.filter(c => !!c.safe === easy), a = d.filter(c => c.result === "won").length, b = d.filter(c => c.result === "lost").length; return a + b ? `<p>${name}: ${a}–${b}, ${Math.round(a / (a + b) * 100)}% won. ${need}</p>` : ""; };
    const head = w + l ? `<div class="record"><strong>${w}–${l}</strong>${part(true, "Easier lines", "These pay less, so check the payout.")}${part(false, "Standard lines", "PrizePicks needs about 55–58%.")}</div>`
      : empty("No results yet", `Edgeboard is tracking ${all.length} call${all.length === 1 ? "" : "s"}. It grades each one after its game, usually the next morning.`);
    const by = new Map(); for (const c of all) { const k = `Week ${c.week}: ${c.title}`; by.set(k, [...(by.get(k) || []), c]); }
    return review() + head + [...by].map(([k, cs]) => `<section class="plain"><h2>${esc(k)}</h2><div class="group">${cs.map(c => `<div class="line ${c.result || ""}"><span>${esc(c.name)}<small>${c.side} ${c.line} ${c.stat}, ${pct(c)}</small></span>
      <strong>${c.result === "won" ? "Won" : c.result === "lost" ? "Lost" : c.result === "tie" ? "Tie" : c.result === "void" ? "Did not play" : "Waiting"}</strong>${c.actual != null ? `<b>got ${c.actual}</b>` : ""}</div>`).join("")}</div></section>`).join("");
  },
  setup() {
    return `<section class="plain"><h2>Friends</h2><div class="group"><div class="line act"><span>Share my picks<small>Sends your five strongest picks as a message</small></span><button id="share" class="btn">Share</button></div></div></section>
      <section class="plain"><h2>How picks show on Drive list</h2><div class="group">${PICKS.map(([k, n]) => `<label class="line"><span>${n}</span><input type="radio" name="picks" id="k-${k}" value="${k}" ${k === pickStyle ? "checked" : ""}></label>`).join("")}</div></section>
      <section class="plain"><h2>Look</h2><div class="group"><label class="line"><span>Effects<small>Moving footballs, lights and cards</small></span><input type="checkbox" id="effects" ${effects ? "checked" : ""}></label>${LOOKS.map(([k, n]) => `<label class="line"><span>${n}</span><input type="radio" name="look" id="l-${k}" value="${k}" ${k === look ? "checked" : ""}></label>`).join("")}</div></section>
      `;
  },
};
const STAT = {receptions: "Receptions", rec_yds: "Receiving yards", rush_yds: "Rush yards", pass_yds: "Pass yards"};
/* The weekly review: what went wrong, from the play-by-play, and whether a new version earned its place. */
function review() {
  const all = S.reviews || [], r = all[0];
  if (!r && S.results.some(c => c.result)) return "";
  if (!r) return `<section class="plain"><h2>Weekly review</h2><p class="note">The first review comes after every game this week is final. It explains each miss and tests a new version.</p></section>`;
  const share = x => x.calls ? `${x.right} of ${x.calls} right (${Math.round(x.right / x.calls * 100)}%)` : "no calls";
  const won = all.reduce((a, x) => a + x.won, 0), n = all.reduce((a, x) => a + x.won + x.lost, 0), miss = r.misses.filter(m => scope === "all" || m.mine);
  const causes = Object.entries(r.misses.reduce((a, m) => ({...a, [m.cause]: (a[m.cause] || 0) + 1}), {})).sort((a, b) => b[1] - a[1]).slice(0, 3);
  return `<section class="plain review"><h2>Week ${r.week} review, version ${r.version}</h2>
    ${r.practice ? `<p class="tag">These calls use practice lines, not PrizePicks lines.</p>` : ""}
    ${n ? `<p class="goal"><b>${Math.round(won / n * 100)}% right</b> on ${n} calls. The goal is 65–85%.</p><div class="meter" aria-hidden="true"><i style="width:${won / n * 100}%"></i><u></u></div>` : `<p class="goal">No calls were saved for this week.</p>`}
    ${causes.length ? `<p>Most common reasons for a miss: ${causes.map(([c, k]) => `${c.toLowerCase()} (${k})`).join(", ")}.</p>` : ""}
    <p>${r.used.length ? `The new version did better for ${r.used.map(k => STAT[k].toLowerCase()).join(" and ")}, so the app now uses it there.` : "The new version did not do clearly better, so the app keeps the current model."}</p>
    <details><summary>Test results by stat</summary><div class="group">${Object.entries(r.notes).map(([k, x]) => `<div class="line"><span>${STAT[k]}<small>${x.before ? `Current: ${share(x.before)}. New: ${share(x.after)}.` : esc(x.why)}</small></span><strong>${x.kept ? "Kept" : "New"}</strong></div>`).join("")}</div></details>
    ${miss.length ? `<details open><summary>What went wrong (${miss.length})</summary><div class="group">${miss.map(m => `<div class="miss"><b>${esc(m.cause)}</b><span>${esc(m.name)}, ${m.side} ${m.line} ${m.stat}. Got ${m.actual}.</span><small>${esc(m.text)}</small></div>`).join("")}</div></details>` : ""}</section>`;
}
const ios = /iPhone|iPad/.test(navigator.userAgent), installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
function pushNote() {
  if (PREVIEW) return "This page is a preview. The real app sends alerts to your lock screen.";
  if (ios && !installed) return "First tap Share, then Add to Home Screen. Open Edgeboard from there and come back here.";
  if (!("PushManager" in window)) return "This browser cannot receive alerts. Open the app through its https Tailscale address.";
  if (Notification.permission === "denied") return "Alerts are blocked. Allow them for Edgeboard in your phone's settings.";
  return alertsOn ? "On" : "Off";
}

// ---------- motion ----------
const dark = matchMedia("(prefers-color-scheme: dark)"), calm = matchMedia("(prefers-reduced-motion: reduce)");
const night = () => { const t = document.documentElement.dataset.theme; return t ? t === "dark" : dark.matches; };
let effects = store.get("effects", "on") === "on", played = new Set(), before = new Map(), eyes = null;
const moving = () => effects && !calm.matches && "IntersectionObserver" in window;
function climb(el, from, to, end, ms = 700) {  // lights count up to a number
  const t0 = performance.now(), tick = t => { if (!el.isConnected) return; const k = Math.min(1, Math.max(0, (t - t0) / ms));
    el.textContent = Math.round(from + (to - from) * (1 - (1 - k) ** 3)) + end; if (k < 1) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}
/* Each row plays once when it scrolls into view. New data never replays a row; it only shows what changed. */
function animate() {
  eyes?.disconnect(); const on = moving(); document.body.classList.toggle("fx", on);
  const rows = document.querySelectorAll("main .strip, main .lights, main .line, main .best");
  if (on) {
    let wait = 0, last = 0;
    eyes = new IntersectionObserver(es => es.forEach(e => {
      if (!e.isIntersecting) return; const el = e.target; eyes.unobserve(el);
      const now = performance.now(); wait = now - last > 120 ? 0 : wait + 70; last = now;
      el.style.setProperty("--wait", Math.min(wait, 500) + "ms"); el.classList.add("go"); played.add(el.dataset.key);
      const led = el.matches(".strip") && el.querySelector(".led"); if (led) { led.textContent = "50%"; setTimeout(() => climb(led, 50, parseInt(led.dataset.to), "%"), Math.min(wait, 500) + 150); }
    }), {threshold: .15});
    rows.forEach((el, i) => { const p = picks.get(el.dataset.id); el.dataset.key = tab() + (el.matches(".best") ? "best" : "") + (el.dataset.id || "h" + el.textContent);
      const led = p && el.querySelector(".led"); if (led) led.dataset.to = pct(p);
      if (played.has(el.dataset.key)) el.classList.add("still"); else eyes.observe(el); });
    rows.forEach(el => { const p = picks.get(el.dataset.id), was = before.get(el.dataset.id), mark = el.querySelector(".marker");
      if (!p || !was || was.line === p.line || !mark) return;
      const max = Math.max(p.line, p.number) * 1.35, gap = (was.line - p.line) / max * mark.parentElement.clientWidth;
      mark.animate([{translate: `${gap}px 0`}, {translate: "0 0"}], {duration: 900, easing: "cubic-bezier(.3,1.4,.5,1)"}); el.classList.add("moved"); });
    const rec = document.querySelector(".record strong"); if (rec && !played.has("record")) { played.add("record"); const [w, l] = rec.textContent.split("–").map(Number); rec.innerHTML = "<span>0</span>–<span>0</span>"; climb(rec.children[0], 0, w, ""); climb(rec.children[1], 0, l, ""); }
  }
  before = new Map([...picks].map(([k, p]) => [k, {line: p.line}]));
}
const fresh = () => { played.clear(); before.clear(); };
async function shut() {
  const d = $("sheet"); if (!d.open) return;
  if (moving()) await d.animate([{translate: "0 0"}, {translate: "0 100%"}], {duration: 180, easing: "ease-in"}).finished.catch(() => {});
  d.close();
}

// ---------- drawing ----------
const tab = () => { const t = location.hash.slice(1); return PAGE[t] ? t : "calls"; };
function draw() {
  const [base, tone = ""] = look.split("-"); document.body.dataset.look = base; document.body.dataset.tone = tone === "auto" ? (night() ? "dark" : "light") : tone; document.body.dataset.tab = tab(); document.body.dataset.picks = pickStyle;
  document.querySelector("meta[name=theme-color]").content = getComputedStyle(document.body).backgroundColor;
  document.querySelector("nav").style.setProperty("--tab", Object.keys(PAGE).indexOf(tab()));
  document.querySelectorAll("nav a").forEach(a => a.hash === "#" + tab() ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  document.querySelectorAll("[data-scope]").forEach(b => b.setAttribute("aria-pressed", b.dataset.scope === scope));
  $("title").textContent = TITLES[tab()]; $("scope").hidden = tab() === "setup" || tab() === "parlays";
  if (!S) return;
  $("sub").textContent = [S.week ? `Week ${S.week}` : "", S.lines_at ? `PrizePicks lines from ${when(S.lines_at)}` : ""].filter(Boolean).join(". ");
  $("problem").hidden = !S.problem; $("problem").textContent = S.problem || "";
  picks = new Map(S.games.flatMap(g => [...g.calls, ...g.numbers, ...g.skips].map(p => [p.id, p])));
  $("main").innerHTML = PAGE[tab()]();
  document.querySelectorAll(".deck").forEach(deck => {
    const bar = deck.parentElement.querySelector(".count"), n = deck.children.length; if (!bar) return;
    const step = () => deck.children[1] ? deck.children[1].offsetLeft - deck.children[0].offsetLeft : 1;
    const at = () => deck.scrollLeft + deck.clientWidth >= deck.scrollWidth - 4 ? n - 1 : Math.round(deck.scrollLeft / step());
    const go = d => { const to = Math.max(0, Math.min(n - 1, Math.round(deck.scrollLeft / step()) + d)); deck.scrollTo({left: to * step(), behavior: "smooth"}); };
    deck.addEventListener("scroll", () => { bar.children[1].textContent = `${at() + 1} of ${n}`; }, {passive: true});
    bar.querySelector(".back").onclick = () => go(-1); bar.querySelector(".fwd").onclick = () => go(1);
    deck.addEventListener("keydown", e => { const d = {ArrowLeft: -1, ArrowRight: 1}[e.key]; if (d) { e.preventDefault(); go(d); } });
  });
  animate();
}
function show(p) {
  $("sheet").innerHTML = `<button class="x" id="shut">Close</button>
    <h2 id="sheetname">${esc(p.name)}</h2><p class="what">${team(p.team)}, ${p.stat} ${flag(p)}</p>
    <p class="call">${p.side ? `<strong>${p.side} ${p.line}</strong><b>${pct(p)} confidence</b>` : p.skip ? `<strong>Skip</strong><b>${esc(p.skip)}</b>` : `<strong>${p.number}</strong><b>PrizePicks line ${p.line}</b>`}</p>
    ${p.side ? `<p>I expect ${p.number} ${p.stat}.</p>` : ""}
    ${p.last.length ? `<h3>Last ${p.last.length} games</h3>${bars(p)}` : ""}
    <h3>Why</h3><ul>${p.why.map(w => `<li>${esc(w)}</li>`).join("")}${p.games < 5 ? `<li>Only ${p.games} game${p.games === 1 ? "" : "s"} with this team this season, so trust this less.</li>` : ""}</ul>`;
  $("sheet").showModal();
  const c = $("sheet").querySelector(".call b"); if (moving() && p.side) { const n = document.createElement("span"); c.textContent = " confidence"; c.prepend(n); climb(n, 50, Math.round(p.conf * 100), "%"); }
}
let timer; function toast(a, b = "") { const t = $("toast"); t.innerHTML = `<b>${esc(a)}</b>${esc(b)}`; t.hidden = false; clearTimeout(timer); timer = setTimeout(() => { t.hidden = true; }, 5000); }

// ---------- talking to the computer ----------
async function ask(path, body) {
  const r = await fetch(path, body === undefined ? {cache: "no-store"} : {method: "POST", headers: {"Content-Type": "application/json", "X-Edgeboard": "1"}, body: JSON.stringify(body)});
  const d = await r.json(); if (!r.ok) throw new Error(d.error || "The computer did not answer."); return d;
}
async function load() {
  try { S = await ask(PREVIEW ? "state.json" : "api/state"); draw(); if (S.status === "starting") setTimeout(load, 5000); }
  catch { if (!S) $("main").innerHTML = empty("Can't reach your computer", "Check that Tailscale is on, on this phone and on your computer. Then open this again."); else toast("Can't reach your computer", "These are the last lines you loaded."); }
}
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
async function togglePush() {
  if (PREVIEW) { const p = withCalls().flatMap(g => g.calls)[0]; return toast("1 new call", p ? `${p.name} ${p.side} ${p.line} ${p.stat}, ${pct(p)}` : "Edgeboard will tell you here."); }
  if ((ios && !installed) || !("PushManager" in window)) return toast("Alerts are not ready", pushNote());
  const reg = await navigator.serviceWorker.ready, had = await reg.pushManager.getSubscription();
  if (had && alertsOn) { await ask("api/phone/off", {endpoint: had.endpoint}); await had.unsubscribe(); alertsOn = false; return draw(); }
  if (await Notification.requestPermission() !== "granted") return draw();
  const {key} = await ask("api/push-key");
  if (had) await had.unsubscribe();
  const sub = await reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: unb64(key)});
  await ask("api/phone/on", sub.toJSON()); alertsOn = true; store.set("push", "1"); draw(); await ask("api/test", {});
}

// ---------- taps ----------
const setLook = l => { look = l; store.set("chosen", l); draw(); };
document.addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.scope) { scope = b.dataset.scope; store.set("scope", scope); fresh(); return draw(); }
  if (b.dataset.picks) { pickStyle = b.dataset.picks; store.set("picks", pickStyle); fresh(); draw(); return document.querySelector(`[data-picks="${pickStyle}"]`)?.focus({preventScroll: true}); }
  if (b.dataset.id) return show(picks.get(b.dataset.id));
  try {
    if (b.id === "push") { b.disabled = true; await togglePush(); }
    if (b.id === "share") {
      const best = withCalls().flatMap(g => g.calls).sort((x, y) => y.conf - x.conf).slice(0, 5);
      if (!best.length) return toast("No picks to share yet");
      const text = `Edgeboard picks, Week ${S.week}\n` + best.map(p => `${p.side} ${p.line} ${p.stat}: ${p.name}, ${pct(p)}${p.safe ? " (easier line, pays less)" : ""}`).join("\n") + `\nLines from ${when(S.lines_at)}. They may have changed.`;
      if (navigator.share) return await navigator.share({text}).catch(() => {});
      await navigator.clipboard.writeText(text); return toast("Picks copied", "Paste them into a message.");
    }
    if (b.id === "test") { await ask("api/test", {}); toast("Test sent", "It should arrive in a few seconds."); }
    if (b.id === "refresh") {
      if (PREVIEW) return toast("Preview only", "The real app gets new lines here.");
      if (!armed) { armed = true; b.textContent = "Use 12 credits"; setTimeout(() => { armed = false; if (b.isConnected) b.textContent = "Get lines"; }, 4000); return; }
      armed = false; b.disabled = true; b.textContent = "Getting lines"; b.classList.add("busy"); S = await ask("api/refresh", {}); draw(); toast("Lines updated");
    }
  } catch (err) { toast("That did not work", err.message); draw(); } finally { if (b.isConnected) b.disabled = false; }
});
document.addEventListener("change", async e => {
  const t = e.target;
  if (t.id === "effects") { effects = t.checked; store.set("effects", effects ? "on" : "off"); fresh(); return draw(); }
  if (t.name === "picks") { pickStyle = t.value; store.set("picks", pickStyle); fresh(); draw(); return $("k-" + pickStyle).focus(); }
  if (t.name === "look") { setLook(t.value); $("l-" + t.value).focus(); }
  if (t.dataset.alert) { S.alerts[t.dataset.alert] = t.checked; if (!PREVIEW) try { await ask("api/alerts", {[t.dataset.alert]: t.checked}); } catch (err) { t.checked = !t.checked; S.alerts[t.dataset.alert] = t.checked; toast("That did not save", err.message); } }
});
$("sheet").addEventListener("click", e => { if (e.target === $("sheet") || e.target.id === "shut") shut(); });
$("sheet").addEventListener("cancel", e => { e.preventDefault(); shut(); });
addEventListener("hashchange", () => { fresh(); scrollTo(0, 0); draw(); const m = $("main"); if (moving()) m.animate([{opacity: 0, translate: "0 10px"}, {opacity: 1, translate: "0 0"}], {duration: 220, easing: "ease-out"}); });
dark.addEventListener("change", draw); new MutationObserver(draw).observe(document.documentElement, {attributeFilter: ["data-theme"]});
document.addEventListener("visibilitychange", () => { if (!document.hidden && S && !PREVIEW) load(); });
if (!PREVIEW && "serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").then(async () => {
  const sub = await (await navigator.serviceWorker.ready).pushManager?.getSubscription(); alertsOn = !!sub;
  if (sub) ask("api/phone/on", sub.toJSON()).catch(() => {}); if (S) draw();
}).catch(() => {});
draw(); load();
}
