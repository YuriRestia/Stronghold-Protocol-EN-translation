// server/match/results.js — settlement (RESULT): per-player results, titles (评语), trophies and rewards
// (DESIGN §6.1, research 06 §10.4–§10.6, data/config.json titles/titleRule/trophies/rewards).
//
// roundsPassed (per player): eliminated in round k ⇒ k − 1; alive at the end ⇒ bossRound on a win (+1 when the
// Hidden Core was cleared), bossRound − 1 when the Final Assault was lost. Rewards and trophies follow each player's
// OWN rounds passed (research 06 §6 / §10.4): the Hidden-Core trophy row and a row's `victory` only for the players
// still in at the end — a teammate eliminated (or departed) earlier keeps the table value of its own rounds.
// Titles: every config.titles entry (with data/tuning.json `titles` overrides, gamedata.js) has { stat, rule:
// 'max'|'min', onlyOnWin? }. 'max' titles: candidates are the players with a positive stat, ranked high → low.
// 'min' titles (坚若磐石 "目标生命值损失最少" = least LP lost): every player still alive at the end is a candidate,
// ranked low → high (the eliminated lost everything). Candidates are ranked by the player's rank for that stat
// (0 = best), then by closeness to the best value, then title order, then seat; greedy assignment gives each player
// ≤ 1 title and uses each title ≤ once (config.titleRule [ASSUMED]).

import { bondList } from './bondsMeta.js';
import { aceOf } from '../../shared/resultAce.js';
import { boardOrder } from './board.js';

const STAT_OF = {
  bossDamage: (ps) => ps.stats.bossDamage,
  activatedLayers: (ps) => ps.activatedLayers(),
  lpRemaining: (ps) => (ps.alive ? Math.max(0, ps.lpAtFinal ?? ps.lp) : 0),
  lpLost: (ps) => Math.max(0, Number(ps.stats.lpLost) || 0),
  merges: (ps) => ps.stats.merges,
  itemsEquipped: (ps) => ps.stats.itemsEquipped,
  fundsSpent: (ps) => ps.stats.gold,
};

export function assignTitles(gd, players, victory) {
  const titles = Array.isArray(gd.titles) ? gd.titles : Array.isArray(gd.config.titles) ? gd.config.titles : [];
  const cands = [];
  titles.forEach((t, ti) => {
    if (!t || typeof t.stat !== 'string' || !Object.hasOwn(STAT_OF, t.stat)) return;
    if (t.onlyOnWin && !victory) return;
    if (t.rule === 'min') {
      const vals = players.filter((ps) => ps.alive).map((ps) => ({ ps, v: Math.max(0, Number(STAT_OF[t.stat](ps)) || 0) }));
      if (!vals.length) return;
      const best = Math.min(...vals.map((x) => x.v));
      const sorted = vals.slice().sort((a, b) => a.v - b.v);
      for (const { ps, v } of vals) cands.push({ ps, t, ti, rank: sorted.findIndex((x) => x.v === v), rel: (best + 1) / (v + 1) });
      return;
    }
    const vals = players.map((ps) => ({ ps, v: Number(STAT_OF[t.stat](ps)) || 0 }));
    const best = Math.max(0, ...vals.map((x) => x.v));
    if (best <= 0) return;
    const sorted = vals.slice().sort((a, b) => b.v - a.v);
    for (const { ps, v } of vals) {
      if (v <= 0) continue;
      const rank = sorted.findIndex((x) => x.v === v);
      cands.push({ ps, t, ti, rank, rel: v / best });
    }
  });
  cands.sort((a, b) => a.rank - b.rank || b.rel - a.rel || a.ti - b.ti || a.ps.seat - b.ps.seat);
  const out = new Map();
  const used = new Set();
  for (const c of cands) {
    if (out.has(c.ps.playerId) || used.has(c.t.id)) continue;
    out.set(c.ps.playerId, { id: c.t.id, name: c.t.name, picId: c.t.picId, text: c.t.text });
    used.add(c.t.id);
  }
  return out;
}

function trophiesFor(gd, roundsPassed, hiddenCleared) {
  const tr = gd.config.trophies;
  if (!tr || gd.isSolo) return 0;
  let n = 0;
  if (Array.isArray(tr.byRoundsPassed)) {
    for (const row of tr.byRoundsPassed) {
      if (roundsPassed <= row.maxRound) { n = Number(row[gd.difficulty]) || 0; break; }
    }
  }
  if (hiddenCleared && tr.hiddenCore && Number.isFinite(tr.hiddenCore[gd.difficulty])) n = tr.hiddenCore[gd.difficulty];
  return n;
}

function rewardFor(gd, roundsPassed) {
  const rw = gd.config.rewards;
  if (!rw || !Array.isArray(rw.baseByRoundsPassed)) return 0;
  const row = rw.baseByRoundsPassed.filter((r) => r.round <= roundsPassed).pop();
  if (!row) return 0;
  const df = (rw.difficultyFactor && rw.difficultyFactor[gd.difficulty]) || 1;
  const mf = (rw.modeFactor && rw.modeFactor[gd.isSolo ? 'SINGLE' : 'MULTI']) || 1;
  return Math.round(row.count * df * mf);
}

/**
 * (fork) The alternate result background (m.result.altArt, cosmetic only): a match with the chance (every
 * ALT_ART_EVERY-th match this server process created, Match.serverMatchNo, or one in a room picked with
 * scripts/announce.mjs --pick, Match.altArtChance) that reached the Hidden Core, with ALT_ART_CHAR on a final board.
 */
export const ALT_ART_EVERY = 10;

/**
 * Why a match has the chance, or null (the lobby asks once, when the match starts).
 * @param {number} serverMatchNo @param {boolean} [picked] the room was picked with scripts/announce.mjs --pick
 * @returns {'picked' | 'every' | null}
 */
export function altArtChance(serverMatchNo, picked = false) {
  if (picked) return 'picked';
  return serverMatchNo > 0 && serverMatchNo % ALT_ART_EVERY === 0 ? 'every' : null;
}
const ALT_ART_CHAR = /^char_\d+_kalts\d*$/;

/** @param {any} gd @param {{ id: string, diy?: { charId: string } }} e a result lineup entry */
function isAltArtUnit(gd, e) {
  const charId = e.diy?.charId || gd.chess(e.id)?.charId || '';
  return ALT_ART_CHAR.test(charId);
}

/**
 * @param {import('./Match.js').Match} m
 * @param {boolean} hiddenReached
 * @param {{ lineup: any[] }[]} rows the result rows (lineup = the final board)
 */
export function altArtResult(m, hiddenReached, rows) {
  const chance = m.altArtChance !== undefined ? m.altArtChance : altArtChance(m.serverMatchNo);
  if (!hiddenReached || !chance) return false;
  return rows.some((row) => row.lineup.some((e) => isAltArtUnit(m.gd, e)));
}

/**
 * A player's final lineup as m.result carries it (`players[].lineup`): the board's chess in board order.
 * @param {any} gd @param {any} ps PlayerState
 */
export function resultLineup(gd, ps) {
  return boardOrder(ps.board).filter((x) => x.piece.kind === 'chess').map(({ r, c, piece }) => {
    const e = { id: piece.id, golden: gd.isGolden(piece.id), tier: gd.tierOf(piece.id), row: r, col: c, items: (piece.items || []).map((i) => i.id) };
    // 0.2.0 自选编队: a DIY slot's pick — the result screen names and draws the operator (shared/diy.js diyRecord)
    const pick = typeof ps.diyPickOf === 'function' ? ps.diyPickOf(piece.id) : null;
    if (pick) e.diy = { charId: pick.charId, skillIndex: pick.skillIndex, uniEquipId: pick.uniEquipId };
    // 0.2.0 补位: a chess this player fielded as its stand-in — the result screen draws the stand-in (the owner's recall
    // of the official mode, 2026-10-06); `standInFor` = the replaced operator's charId, like the sim's UnitInfo
    const si = typeof ps.fieldsStandIn === 'function' && ps.fieldsStandIn(piece.id) ? gd.standIn(piece.id) : null;
    if (si && si.standInFor) e.standInFor = si.standInFor;
    return e;
  });
}

/**
 * (fork) m.public `ending` (views.js): set once the last battle is over and RESULT follows the settlement pause. `aces`:
 * each player's result-card ace (shared/resultAce.js, the unit m.result's lineup will name) without its tile and items,
 * so the page can load that card's animated illustration during the pause (crew-docs l2d-art-proposal D6 / D10). Bots
 * included: the page decides what an AI seat's card shows. Once per match, about 60 B a player.
 * @param {import('./Match.js').Match} m
 */
export function endingView(m) {
  const aces = {};
  for (const ps of m.players.values()) {
    const a = aceOf(resultLineup(m.gd, ps));
    if (!a) continue;
    const e = { id: a.id, golden: a.golden };
    if (a.diy) e.diy = { charId: a.diy.charId };
    if (a.standInFor) e.standInFor = a.standInFor;
    aces[ps.playerId] = e;
  }
  return { aces };
}

/**
 * @param {import('./Match.js').Match} m
 * @param {{ victory: boolean, hiddenReached: boolean, hiddenCleared: boolean, reason: string }} outcome
 */
export function buildResult(m, outcome) {
  const gd = m.gd;
  const { victory, hiddenReached, hiddenCleared } = outcome;
  const players = [...m.players.values()].sort((a, b) => a.seat - b.seat);
  const titles = assignTitles(gd, players.filter(ps => !Number.isInteger(ps.aiTakeoverRound)), victory);
  const teamRounds = victory ? gd.bossRound + (hiddenCleared ? 1 : 0) : Math.max(0, Math.min(m.round, gd.bossRound) - 1);
  const rows = players.map((ps) => {
    const roundsPassed = !ps.alive && ps.eliminatedRound != null ? Math.max(0, ps.eliminatedRound - 1) : teamRounds;
    const lineup = resultLineup(gd, ps);
    // the team's clear counts for the players still in; an eliminated / departed teammate did not pass the boss round
    const cleared = victory && ps.alive;
    return {
      playerId: ps.playerId,
      seat: ps.seat,
      name: ps.name,
      isBot: ps.isBot,
      // (fork) the profile icon (shared/avatars.js), only when set: every other result keeps its shape
      ...(ps.avatar ? { avatar: ps.avatar } : {}),
      ...(Number.isInteger(ps.aiTakeoverRound) ? { aiTakeoverRound: ps.aiTakeoverRound } : {}),
      left: ps.left,
      alive: ps.alive,
      victory: cleared,
      roundsPassed,
      creditedKills: ps.creditedKills,
      eliminatedRound: ps.eliminatedRound,
      lp: Math.max(0, ps.lp),
      bandId: ps.bandId,
      lineup,
      // (fork, #192) only when a 自选 operator was fielded in some battle, so every other payload keeps its shape
      ...(ps.diyEver?.size ? { customSeen: [...ps.diyEver].sort() } : {}),
      bonds: bondList(gd, ps.bonds).filter((b) => b.active || b.layers > 0),
      stats: {
        dmgDealt: Math.round(ps.stats.dmgDealt), kills: ps.stats.kills, leaks: ps.stats.leaks, gold: ps.stats.gold,
        refreshes: ps.stats.refreshes, merges: ps.stats.merges, itemsEquipped: ps.stats.itemsEquipped,
        bossDamage: Math.round(ps.stats.bossDamage), activatedLayers: ps.activatedLayers(), lpLost: ps.stats.lpLost,
        perfectRounds: ps.stats.perfectRounds,
        manualRefreshes: ps.stats.manualRefreshes, operatorBuys: ps.stats.operatorBuys,
        // rlbot #197 I2: per-operator Final Assault / Hidden Core damage, only when a boss round was fought
        ...(ps.stats.faUnitStats.length ? { faUnitStats: ps.stats.faUnitStats } : {}),
      },
      title: m.test === true || Number.isInteger(ps.aiTakeoverRound) ? null : titles.get(ps.playerId) ?? null,
      trophies: m.test === true || Number.isInteger(ps.aiTakeoverRound) ? 0 : trophiesFor(gd, roundsPassed, cleared && hiddenCleared),
      reward: m.test === true || Number.isInteger(ps.aiTakeoverRound) ? 0 : rewardFor(gd, roundsPassed),
    };
  });
  const out = {
    t: 'm.result',
    victory,
    roundsPassed: teamRounds,
    hiddenReached,
    hiddenCleared,
    // (fork) only when it fires, so every other payload (and the golden matches) keeps its shape
    ...(altArtResult(m, hiddenReached, rows) ? { altArt: true } : {}),
    // (fork) One for All (match/oneForAll.js): the stats page keeps it as its own mode; absent otherwise
    ...(m.oneForAll ? { mode: 'oneForAll' } : {}),
    ...(m.challengeResult ? { challengeResult: m.challengeResult } : {}),
    reason: outcome.reason,
    // the merged Final Assault pool (null before round 14); players[].lp are the alive players' shares of it
    teamLp: m.teamLp != null ? Math.max(0, Math.round(m.teamLp)) : null,
    modeId: m.modeId,
    difficulty: m.difficulty,
    stageId: m.stageId,
    // a non-default official version's match (DESIGN §35.23): its registry id — the page records and draws the settlement
    // with that version even when it never saw the room (the lobby's replay after a kick / grace timeout); absent for
    // the default, so its result stays byte-identical
    ...(m.version ? { version: m.version } : {}),
    bossId: m.bossId,
    hiddenBossId: m.hiddenBossId,
    seed: m.seed,
    durationMs: Math.max(0, m.sched.now() - m.startedAt),
    // (fork, #192) only when the Final Assault was fought, so every other payload keeps its shape
    ...(Number.isFinite(m.finalAssaultSec) ? { bossSeconds: m.finalAssaultSec } : {}),
    players: rows,
  };
  // A test match is marked on the settlement the replay stores. The keys are absent otherwise, so a normal
  // result stays byte-identical. Test results award nothing and are never persisted by the client.
  if (m.test === true) {
    out.test = true;
    out.testActions = m.testActions | 0;
    if (m.testReplayable === false) out.testReplayable = false;
  }
  return out;
}
