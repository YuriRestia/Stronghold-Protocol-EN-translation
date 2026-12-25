// Early and mid game section of the botbench sweep summary.
//
// Two halves:
//   * prepStatsOf(full, maxRound): a SMALL per-round, per-seat aggregate of what one seat did in each prep (shop
//     refreshes, purchases, sales, own battle clear time), read from the match's own record (server/match/records.js).
//     tools/botbench.mjs stores it in the shard result as `prepStats`, so the summary job does not need the full records.
//   * renderEarlyMid(suites): the markdown section, one table for rounds 1-5 and one for rounds 6-10, a column per bot.
//     The CI summary job calls the CLI: node tools/botbench-earlymid.mjs merged_groups.json bot1,bot2 >> summary.md
//   * (fork) renderDiyPicks(suites, names): per bot, a row per custom (自选) pick and skill the seats held (botbench rows
//     `diy`), how many seats and how many of those matches cleared the first area (won the Final Assault).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const EARLY = Object.freeze({ from: 1, to: 5 });
export const MID = Object.freeze({ from: 6, to: 10 });
const MAX_ROUND = MID.to;

/**
 * Per prep and seat, rounds 1..maxRound only (at most 4 seats x 10 rounds of a few numbers each).
 * paid / free: shop refreshes; wasted: refreshes after the seat's last purchase of that prep (none followed by a buy);
 * bought / sold: units and items taken from or sold to the shop; rebought: ids both bought and sold in the same prep;
 * clear: seconds the seat's own battle lasted, or null.
 */
export function prepStatsOf(full, maxRound = MAX_ROUND) {
  const byKey = new Map();
  const slot = (r, s) => {
    const key = `${r}:${s}`;
    if (!byKey.has(key)) {
      byKey.set(key, { round: r, seat: s, paid: 0, free: 0, wasted: 0, bought: 0, sold: 0, rebought: 0, clear: null, boughtIds: [], soldIds: [], lastBuy: -1, refreshAt: [] });
    }
    return byKey.get(key);
  };
  (full.actions || []).forEach((a, i) => {
    if (!a || a.bot == null || !(a.r >= 1 && a.r <= maxRound) || typeof a.s !== 'string') return;
    const seat = Number(a.s.slice(1));
    if (!Number.isInteger(seat)) return;
    if (a.a === 'refresh') {
      const e = slot(a.r, seat);
      if (a.free) e.free++;
      else e.paid++;
      e.refreshAt.push(i);
    } else if (a.a === 'buy') {
      const e = slot(a.r, seat);
      e.bought++;
      e.boughtIds.push(a.id);
      e.lastBuy = i;
    } else if (a.a === 'sell') {
      const e = slot(a.r, seat);
      e.sold++;
      e.soldIds.push(a.id);
    }
  });
  for (const b of full.battles || []) {
    if (!b || b.kind !== 'normal' || !(b.r >= 1 && b.r <= maxRound)) continue;
    const m = /^n:s(\d+)$/.exec(b.field || '');
    if (!m || typeof b.time !== 'number') continue;
    slot(b.r, Number(m[1])).clear = b.time;
  }
  const out = [];
  for (const e of byKey.values()) {
    const wasted = e.refreshAt.filter((i) => i > e.lastBuy).length;
    const left = [...e.boughtIds];
    let rebought = 0;
    for (const id of e.soldIds) {
      const at = left.indexOf(id);
      if (at >= 0) {
        left.splice(at, 1);
        rebought++;
      }
    }
    out.push({ round: e.round, seat: e.seat, paid: e.paid, free: e.free, wasted, bought: e.bought, sold: e.sold, rebought, clear: e.clear });
  }
  return out.sort((a, b) => a.round - b.round || a.seat - b.seat);
}

const seatOfPid = (pid) => {
  const m = /(\d+)$/.exec(String(pid));
  return m ? Number(m[1]) : null;
};
const avg = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const f = (x, d = 2) => (x == null ? 'n/a' : x.toFixed(d));
const pct = (x) => (x == null ? 'n/a' : `${(100 * x).toFixed(1)}%`);

/** The numbers of one bot over one phase: every value is a number or null (nothing to measure). */
export function phaseMetrics(rows, phase) {
  const seatRounds = []; // one entry per seat that fought in a round of the phase
  const ends = []; // the seats at the phase's last round
  const firstElite = [];
  let seats = 0;
  const preps = [];
  for (const m of rows) {
    const stats = new Map((m.prepStats || []).map((p) => [`${p.round}:${p.seat}`, p]));
    const eliteRound = new Map();
    for (const row of m.rounds || []) {
      for (const [pid, p] of Object.entries(row.players || {})) {
        const seat = seatOfPid(pid);
        if ((p.elites || 0) > 0 && !eliteRound.has(seat)) eliteRound.set(seat, row.round);
        if (row.round < phase.from || row.round > phase.to) continue;
        if (p.leaks != null && p.total != null) seatRounds.push({ ...p, round: row.round });
        const st = stats.get(`${row.round}:${seat}`);
        if (st && p.leaks != null) preps.push({ ...st, lost: p.lost });
        if (row.round === phase.to) ends.push(p);
      }
    }
    const players = new Set();
    for (const row of m.rounds || []) {
      for (const pid of Object.keys(row.players || {})) players.add(seatOfPid(pid));
    }
    seats += players.size;
    for (const [, r] of eliteRound) firstElite.push(r);
  }
  const clears = preps.filter((p) => p.clear != null).map((p) => p.clear);
  return {
    seatRounds: seatRounds.length,
    perfect: seatRounds.length ? seatRounds.filter((p) => !p.leaks).length / seatRounds.length : null,
    leaks: avg(seatRounds.map((p) => p.leaks || 0)),
    lpEnd: avg(ends.map((p) => p.lp)),
    alive: ends.length ? ends.filter((p) => p.alive).length / ends.length : null,
    unspent: avg(seatRounds.filter((p) => p.lost != null).map((p) => p.lost)),
    paid: avg(preps.map((p) => p.paid)),
    free: avg(preps.map((p) => p.free)),
    wasted: avg(preps.map((p) => p.wasted)),
    rebought: preps.reduce((s, p) => s + p.rebought, 0),
    prepsMeasured: preps.length,
    level: avg(ends.map((p) => p.level)),
    value: avg(ends.map((p) => p.value)),
    elite: avg(firstElite.filter((r) => r <= phase.to)),
    eliteShare: seats ? firstElite.filter((r) => r <= phase.to).length / seats : null,
    clear: avg(clears),
    clearN: clears.length,
  };
}

const LABELS = (phase) => [
  ['Seat-rounds measured', (m) => String(m.seatRounds)],
  ['Rounds cleared with no leaks', (m) => pct(m.perfect)],
  ['Leaks per round (own field)', (m) => f(m.leaks)],
  [`Life points after round ${phase.to}`, (m) => f(m.lpEnd, 1)],
  [`Seats still alive after round ${phase.to}`, (m) => pct(m.alive)],
  ['Funds left unspent at the end of prep', (m) => f(m.unspent)],
  ['Paid refreshes per round', (m) => f(m.paid)],
  ['Free refreshes per round', (m) => f(m.free)],
  ['Refreshes with no purchase after them, per round', (m) => f(m.wasted)],
  ['Units bought and sold again in the same prep (total)', (m) => (m.prepsMeasured ? String(m.rebought) : 'n/a')],
  [`Shop level after round ${phase.to}`, (m) => f(m.level)],
  [`Board value after round ${phase.to}`, (m) => f(m.value, 1)],
  [`Seats with a merged (elite) unit by round ${phase.to}`, (m) => pct(m.eliteShare)],
  ['Average round of the first merged unit', (m) => f(m.elite, 1)],
  ['Average clear time of own battle (s)', (m) => (m.clearN ? f(m.clear, 1) : 'n/a')],
];

/** suites: [{ suite, bots: [{ bot, rows }] }] -> markdown lines. */
export function renderEarlyMid(suites) {
  const out = ['### Early and mid game', ''];
  out.push('Per seat and round, from the start of the match. Early = rounds 1-5, mid = rounds 6-10. "n/a" = not recorded in these results.', '');
  for (const { suite, bots } of suites) {
    // (fork) botbench --max-round: say where the matches stopped; rounds after it have nothing to measure (n/a)
    const cut = [...new Set(bots.flatMap((b) => b.rows).filter((r) => r && r.stoppedAfter != null).map((r) => r.stoppedAfter))].sort((a, b) => a - b);
    for (const [title, phase] of [['Early game (rounds 1-5)', EARLY], ['Mid game (rounds 6-10)', MID]]) {
      out.push(`#### ${suite}: ${title}${cut.length ? ` (stopped after round ${cut.join(' / ')})` : ''}`, '');
      out.push(`| metric | ${bots.map((b) => b.bot).join(' | ')} |`);
      out.push(`|---|${bots.map(() => '---:').join('|')}|`);
      const per = bots.map((b) => phaseMetrics(b.rows, phase));
      for (const [label, fn] of LABELS(phase)) out.push(`| ${label} | ${per.map(fn).join(' | ')} |`);
      out.push('');
    }
  }
  return out;
}

const TOUCH = 'band_amedic';
const BAND_ROUND = MID.to; // the strategy table reads life points and survival after round 10

/**
 * Per strategy (band id) of one bot's `topteams` matches: seats that played it, average life points and share alive after
 * round 10 (matches that never reached round 10 add nothing), and the final-area clear rate of the teams containing it
 * (truncated matches have no win and are left out). Also the same numbers for teams with and without Touch.
 */
export function topTeamsBreakdown(rows) {
  const blank = () => ({ seats: 0, lp: [], alive: 0, aliveN: 0, teams: 0, fa: 0, faN: 0, hyper: 0, roleN: 0 });
  const bands = new Map();
  const touch = { with: blank(), without: blank() };
  for (const r of rows) {
    if (!r) continue;
    const byPid = new Map((r.players || []).filter((p) => p.band).map((p) => [p.pid, p.band]));
    const end = (r.rounds || []).find((x) => x.round === BAND_ROUND);
    const decided = r.stoppedAfter == null; // a truncated match has no win
    const group = touch[[...byPid.values()].includes(TOUCH) ? 'with' : 'without'];
    group.teams++;
    if (decided) { group.faN++; if (r.victory) group.fa++; }
    for (const [pid, band] of byPid) {
      const g = bands.get(band) ?? blank();
      bands.set(band, g);
      g.seats++;
      // the seat's designated PRTS role at its first recorded round (botbench rows `role`; older rows have none)
      const role = (r.rounds || []).find((x) => x.players?.[pid]?.role)?.players[pid].role;
      if (role) {
        g.roleN++;
        if (role === 'hyper') g.hyper++;
      }
      const p = end?.players?.[pid];
      if (p) {
        g.lp.push(p.lp);
        g.aliveN++;
        if (p.alive) g.alive++;
        group.lp.push(p.lp);
        group.aliveN++;
        if (p.alive) group.alive++;
      }
    }
    for (const band of new Set(byPid.values())) {
      const g = bands.get(band);
      g.teams++;
      if (decided) { g.faN++; if (r.victory) g.fa++; }
    }
  }
  return { bands, touch };
}

/**
 * The topteams strategy section. suites: as renderEarlyMid; names: band id -> English name (ids without one print as the id).
 * Returns [] when there is no topteams suite.
 */
export function renderTopTeams(suites, names = {}) {
  const shown = suites.filter((s) => s.suite === 'topteams');
  if (!shown.length) return [];
  const label = (id) => (names[id] ? `${id} (${names[id]})` : id);
  const out = ['### topteams: per strategy', ''];
  out.push(`Seats that played the strategy; share of them PRTS designated hyper (first recorded round); life points and share alive after round ${BAND_ROUND} (those seats); final-area clear rate of the teams that contained it. "n/a" = not recorded or the run stopped before.`, '');
  for (const { bots } of shown) {
    for (const { bot, rows } of bots) {
      const { bands, touch } = topTeamsBreakdown(rows);
      const cut = [...new Set(rows.filter((r) => r && r.stoppedAfter != null).map((r) => r.stoppedAfter))].sort((a, b) => a - b);
      out.push(`#### ${bot}${cut.length ? ` (stopped after round ${cut.join(' / ')})` : ''}`, '');
      out.push(`| strategy | seats | hyper | LP r${BAND_ROUND} | alive r${BAND_ROUND} | FA clear (teams) |`, '|---|---:|---:|---:|---:|---:|');
      const ranked = [...bands].sort((a, b) => b[1].seats - a[1].seats || (a[0] < b[0] ? -1 : 1));
      for (const [id, g] of ranked) {
        const hyper = g.roleN ? `${g.hyper}/${g.roleN} (${pct(g.hyper / g.roleN)})` : 'n/a';
        out.push(`| ${label(id)} | ${g.seats} | ${hyper} | ${f(avg(g.lp), 1)} | ${pct(g.aliveN ? g.alive / g.aliveN : null)} | ${g.faN ? `${g.fa}/${g.faN} (${pct(g.fa / g.faN)})` : 'n/a'} |`);
      }
      out.push('');
      const row = (g) => `teams ${g.teams}, LP r${BAND_ROUND} ${f(avg(g.lp), 1)}, alive ${pct(g.aliveN ? g.alive / g.aliveN : null)}, FA ${g.faN ? `${g.fa}/${g.faN} (${pct(g.fa / g.faN)})` : 'n/a'}`;
      out.push(`With ${label(TOUCH)}: ${row(touch.with)}. Without: ${row(touch.without)}.`, '');
    }
  }
  return out;
}

/** At most this many custom pick rows per bot (9 picks × 3 skills fit). */
const DIY_ROWS_MAX = 32;

/**
 * (fork) Per custom pick and skill of one bot's rows (botbench `diy`: pid -> [[slot, charId, skillIndex], …]): the seats
 * that held it and, of those, the seats whose match cleared the first area (`victory`; a match stopped by --max-round has
 * no win and is left out of that count, `decided`). Map key `<charId>:<skillIndex>`.
 * @param {object[]} rows
 * @returns {Map<string, { charId: string, skillIndex: number, seats: number, decided: number, cleared: number }>}
 */
export function diyPickBreakdown(rows) {
  const out = new Map();
  for (const r of rows) {
    if (!r || !r.diy) continue;
    const decided = r.stoppedAfter == null;
    for (const picks of Object.values(r.diy)) {
      for (const [, charId, skillIndex] of Array.isArray(picks) ? picks : []) {
        const key = `${charId}:${skillIndex}`;
        const g = out.get(key) ?? { charId, skillIndex, seats: 0, decided: 0, cleared: 0 };
        out.set(key, g);
        g.seats++;
        if (decided) {
          g.decided++;
          if (r.victory) g.cleared++;
        }
      }
    }
  }
  return out;
}

/**
 * (fork) The custom pick section: per suite and bot with any `diy` rows, a table of pick (English name), skill (S1..S3),
 * seats and first-area clears of those seats' matches. names: charId -> English name (ids without one print as the id).
 * Returns [] when no row carries custom picks.
 */
export function renderDiyPicks(suites, names = {}) {
  const out = [];
  for (const { suite, bots } of suites) {
    for (const { bot, rows } of bots) {
      const picks = [...diyPickBreakdown(rows).values()]
        .sort((a, b) => b.seats - a.seats || (a.charId < b.charId ? -1 : a.charId > b.charId ? 1 : a.skillIndex - b.skillIndex))
        .slice(0, DIY_ROWS_MAX);
      if (!picks.length) continue;
      if (!out.length) {
        out.push('### Custom picks', '');
        out.push('Per custom pick and the skill it fielded: the seats that held it and how many of those seats\' matches cleared the first area (won the Final Assault). "n/a" = every such match stopped early.', '');
      }
      out.push(`#### ${suite}: ${bot}`, '', '| pick | skill | seats | first area cleared |', '|---|---|---:|---:|');
      for (const g of picks) {
        const name = names[g.charId] ? `${names[g.charId]} (${g.charId})` : g.charId;
        out.push(`| ${name} | S${g.skillIndex + 1} | ${g.seats} | ${g.decided ? `${g.cleared}/${g.decided} (${pct(g.cleared / g.decided)})` : 'n/a'} |`);
      }
      out.push('');
    }
  }
  return out;
}

/**
 * charId -> English name of the custom-pick operators: data/backups.json `units` (the operator's Chinese name) and
 * data/i18n/en.json `names`; ids with no entry are left out (the summary then prints the id).
 */
export function operatorNames(root = new URL('../', import.meta.url)) {
  const units = JSON.parse(readFileSync(new URL('data/backups.json', root), 'utf8')).units || {};
  const en = JSON.parse(readFileSync(new URL('data/i18n/en.json', root), 'utf8')).names || {};
  return Object.fromEntries(Object.entries(units).filter(([, u]) => en[u?.name]).map(([id, u]) => [id, en[u.name]]));
}

/** band id -> English name from data/bands.json + data/i18n/en.json (`names`, a zh -> en map); ids with no entry are left out. */
export function bandNames(root = new URL('../', import.meta.url)) {
  const bands = JSON.parse(readFileSync(new URL('data/bands.json', root), 'utf8'));
  const en = JSON.parse(readFileSync(new URL('data/i18n/en.json', root), 'utf8')).names || {};
  return Object.fromEntries(Object.entries(bands).filter(([, b]) => en[b?.name]).map(([id, b]) => [id, en[b.name]]));
}

// CLI: node tools/botbench-earlymid.mjs merged_groups.json bot1,bot2   (prints the sections)
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const groups = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const bots = String(process.argv[3] || '').split(',').filter(Boolean);
  const suites = groups.map((g) => ({
    suite: g.suite,
    bots: bots.map((bot, i) => ({ bot, rows: JSON.parse(readFileSync(g.paths[i], 'utf8')) })),
  }));
  process.stdout.write(`\n${renderEarlyMid(suites).join('\n')}\n`);
  const top = renderTopTeams(suites, bandNames());
  if (top.length) process.stdout.write(`\n${top.join('\n')}\n`);
  const diy = renderDiyPicks(suites, operatorNames());
  if (diy.length) process.stdout.write(`\n${diy.join('\n')}\n`);
}
