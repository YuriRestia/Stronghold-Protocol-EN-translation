// server/match/botPrtsRetrigger.js — PRTS re-trigger engine (crew-docs/PRTS-playbook.md rows 8c, 8d).
//
// A re-trigger source fires other operators' when-obtained traits again: a strategy buff (Suzuran's strategy band_lisa,
// data/bands.json round_start_activate_char_chess_effect_in_board) or an operator trait (Suzuran the operator,
// data/garrisons.json garrison_60_a / 60_b). The trait reader (botPrtsTraits.js seatEngine, engineBuyValue) says which
// sources a seat has, which owned operator each one fires and what that pays. This module turns that into play:
//   prtsEngineState     the seat's engine now: the operator in the trigger position and the re-trigger operators;
//   prtsEngineSync      writes the engine's uids to the seat state (botPrtsRoles.js engineKeepUids: sale-locked);
//   engineFixedTiles    the tiles the trigger rules pick (a layout constraint the arrangement's candidates respect);
//   enforceEngineLayout the post-rehearsal swaps that put the engine on those tiles, unless her LP is in danger;
//   prtsEngineFollowThrough the free units each round: kept as merge progress toward an elite she uses, else sold
//                       before the buys (so their funds are spent that prep).
// No operator is named here: every rule is read from the data through the trait reader.
// Pure ESM (browser Worker safe): relative imports only, no Math.random, no Node built-ins.

import { legalTiles, parseKey, placeClass, tileKey } from './board.js';
import { frontOf } from '../sim/dir.js';
import { emitPrtsTrace, gdOf, isHealerRec, prtsSecondList, prtsState, tryAction } from './botPrtsMacro.js';
import { prtsDesignatedPolicy } from './botPrtsPolicy.js';
import { isSaleLocked, prtsLpDanger } from './botPrtsRoles.js';
import { classifyEngineRole, copyFrontOperators, grantedBases, retriggerTable, seatEngine, traitsOf } from './botPrtsTraits.js';

const DIR_ORDER = Object.freeze(['UP', 'DOWN', 'RIGHT', 'LEFT']);
// the most characters of the trace line (bounded diagnostics)
const TRACE_MAX = 200;

/** A minimal trait-reader context for this seat (the reader needs gd; the rest of buildContext is optional there). */
function readerCtx(m, ps, ctx) {
  return ctx && ctx.gd ? ctx : { gd: gdOf(m, ps) };
}

function pieceOf(ps, uid) {
  return ps.allChess().find((p) => p.uid === uid) || null;
}

function boardKeyOf(ps, uid) {
  for (const [k, p] of ps.board.entries()) {
    if (p?.uid === uid) return k;
  }
  return null;
}

/**
 * The seat's engine now: `plan` (seatEngine), `engine` the owned operator the sources fire most ({ uid, id, v }, or
 * null), `retriggers` the owned re-trigger operators whose best target is that operator, `band` the strategy's sources,
 * `active` (a source and a target before the boss round), `lpDanger` (botPrtsRoles.js prtsLpDanger).
 */
export function prtsEngineState(m, ps, ctx = null) {
  const rc = readerCtx(m, ps, ctx);
  const gd = rc.gd;
  const plan = seatEngine(m, ps, rc);
  const band = plan.sources.filter((s) => s.source === 'band');
  const engine = plan.targets[0] || null;
  const retriggers = plan.fired.filter((f) => f.source.source === 'operator' && f.targets.length)
    .map((f) => ({ uid: f.source.uid, id: f.source.chessId, count: f.source.count, targets: f.targets }));
  const active = !!engine && plan.sources.length > 0 && m.round < gd.bossRound;
  const lpDanger = prtsLpDanger(m, ps) && !prtsDesignatedPolicy(m, ps).keepsEngineThroughTeamLpDip(m, ps);
  return { plan, band, engine, retriggers, active, lpDanger };
}

/**
 * Writes the engine's uids to the seat's PRTS state (`engineKeep`): the operator the sources fire and the re-trigger
 * operators that fire it. botPrtsRoles.js saleLockedUids reads them, so every PRTS sale routine keeps them while the
 * engine runs. Returns the engine state.
 */
export function prtsEngineSync(m, ps, ctx = null) {
  const st = prtsEngineState(m, ps, ctx);
  const rc = readerCtx(m, ps, ctx);
  const gd = rc.gd;
  const keepDip = prtsDesignatedPolicy(m, ps).keepsEngineThroughTeamLpDip(m, ps);
  const uids = [];
  const addUid = (uid) => {
    if (uid != null && !uids.includes(uid)) uids.push(uid);
  };
  if (st.active) {
    addUid(st.engine.uid);
    for (const r of st.retriggers) {
      addUid(r.uid);
      for (const t of r.targets) {
        addUid(t.uid);
      }
    }
  }
  if ((st.active || (keepDip && m.round < gd.bossRound)) && typeof ps?.allChess === 'function') {
    const owned = ps.allChess().filter((p) => p?.kind === 'chess');
    const table = retriggerTable(gd);
    const retriggerBases = new Set(table.operators.map((s) => gd.baseIdOf(s.chessId)));
    const obtainBases = new Set(table.obtain.map((id) => gd.baseIdOf(id)));
    const copyOps = copyFrontOperators(gd);
    const copyStartBases = new Set(copyOps.prepStart);
    const copyEndBases = new Set(copyOps.prepEnd);
    const hasObtain = owned.some((p) => obtainBases.has(gd.baseIdOf(p.id)));
    const hasPrepStartTrigger = st.band.length > 0 || owned.some((p) => {
      if (retriggerBases.has(gd.baseIdOf(p.id))) return true;
      const rec = typeof gd?.chess === 'function' ? gd.chess(p.id) : null;
      return !!rec && traitsOf(gd, rec).some(
        (t) => t.event === 'prepStart' && t.kind !== 'none' && t.rule !== 'copyFront',
      );
    });
    const hasPrepEndPrinter = owned.some((p) => {
      const rec = typeof gd?.chess === 'function' ? gd.chess(p.id) : null;
      if (!rec) return false;
      if (classifyEngineRole(gd, rec).isEnginePrinter) return true;
      return traitsOf(gd, rec).some(
        (t) => t.kind === 'stacks' && t.event === 'prepEnd' && t.counter === 'obtained' && t.inBoard,
      );
    });
    const focusBond = prtsState(ps).focus ?? null;
    const focusActive = !!focusBond && !!ps.bonds?.[focusBond]?.active;
    const hasInBattleStacker = owned.some((p) => {
      const rec = typeof gd?.chess === 'function' ? gd.chess(p.id) : null;
      if (!rec) return false;
      const tag = classifyEngineRole(gd, rec);
      if (tag.isInBattle && tag.targetEngineBonds.some((b) => !!ps.bonds?.[b]?.active)) {
        return true;
      }
      if (focusActive && traitsOf(gd, rec).some((t) => t.kind === 'battleStacks' && t.bonds.includes(focusBond))) {
        return true;
      }
      return false;
    });
    const needsEnginePrinterKeep = (rec) => {
      const tag = classifyEngineRole(gd, rec);
      if (!tag.isEnginePrinter) return false;
      return tag.targetEngineBonds.some((bondId) => {
        if (!ps.bonds?.[bondId]?.active) return false;
        const bondRec = typeof gd.bond === 'function' ? gd.bond(bondId) : gd.bonds?.[bondId];
        const milestones = Array.isArray(bondRec?.layerMilestones) ? bondRec.layerMilestones : [];
        const topMs = milestones.reduce((mx, ms) => Math.max(mx, Number(ms?.layer ?? 0) || 0), 0) || 150;
        const curLayers = ps.layers?.[bondId] ?? ps.bonds?.[bondId]?.layers ?? 0;
        return curLayers < topMs;
      });
    };
    for (const p of owned) {
      const base = gd.baseIdOf(p.id);
      const rec = typeof gd?.chess === 'function' ? gd.chess(p.id) : null;
      const tag = rec ? classifyEngineRole(gd, rec) : null;
      if (hasObtain && retriggerBases.has(base)) addUid(p.uid);
      if (hasPrepStartTrigger && copyStartBases.has(base)) addUid(p.uid);
      if (hasPrepEndPrinter && copyEndBases.has(base)) addUid(p.uid);
      if (rec && needsEnginePrinterKeep(rec)) addUid(p.uid);
      if (tag?.isBattleStackDoubler && hasInBattleStacker) addUid(p.uid);
    }
  }
  prtsState(ps).engineKeep = { round: m.round, uids };
  return st;
}

/** The board operator the strategy's round-start trigger picks on `board` ('r,c' → piece): bands/meta.js's sort. */
export function bandTargetOn(gd, board) {
  const cands = [];
  for (const [k, p] of board.entries()) {
    if (p?.kind !== 'chess') continue;
    const rec = gd.chess(p.id);
    if (!(rec?.garrisonIds || []).some((gid) => gd.garrison(gid)?.eventType === 'SERVER_GAIN')) continue;
    const [row, col] = parseKey(k);
    cands.push({ uid: p.uid, row, col });
  }
  cands.sort((a, b) => (b.col - a.col) || (a.row - b.row));
  return cands[0] || null;
}

/**
 * The deploy tiles the strategy's rule would pick before tile `key` (a higher column, or the same column and a lower
 * row): the arrangement keeps them free of other pieces, so the engine stays the pick whatever stands around it.
 */
export function tilesBeforeBandTile(ps, key) {
  const [er, ec] = parseKey(key);
  const out = new Set();
  for (const [r, c] of legalTiles(ps.deployMap(), 'all')) {
    if (c > ec || (c === ec && r < er)) out.add(tileKey(r, c));
  }
  return out;
}

/** The legal tile the strategy's rule picks first: the highest column, then the lowest row. */
function bandTile(ps, rec) {
  let best = null;
  let order = -Infinity;
  for (const [r, c] of legalTiles(ps.deployMap(), placeClass(ps, rec))) {
    const o = c * 100 - r;
    if (o > order) {
      order = o;
      best = [r, c];
    }
  }
  return best;
}

/**
 * The layout constraint of the engine for the pieces `chosen` (the lineup): [{ uid, key, dir }]. With a strategy
 * source the engine operator takes the tile its rule picks first (bandTile); each fielded re-trigger operator stands
 * one tile behind the engine, facing it (frontOf: its count tiles in front, nearest first, so the engine is the first
 * one), and with a count of 2 or more its next target goes on the next tile in front when that tile is legal and the
 * strategy's pick stays the engine. Without a strategy source the engine keeps its tile of `plan` (a layout of the
 * same lineup), else its board tile. Empty when the engine is not in the lineup or the engine is inactive.
 */
export function engineFixedTiles(m, ps, chosen, { st = prtsEngineState(m, ps), plan = null } = {}) {
  const gd = gdOf(m, ps);
  if (!st.active) return [];
  const inLineup = new Map(chosen.map((p) => [p.uid, p]));
  const engine = inLineup.get(st.engine.uid);
  if (!engine) return [];
  const map = ps.deployMap();
  const legalFor = (p) => new Set(legalTiles(map, placeClass(ps, gd.chess(p.id))).map(([r, c]) => tileKey(r, c)));
  const out = [];
  const taken = new Set();
  let engineTile;
  if (st.band.length) engineTile = bandTile(ps, gd.chess(engine.id));
  else {
    const cur = plan?.get?.(engine.uid) || boardKeyOf(ps, engine.uid);
    engineTile = cur ? parseKey(cur) : null;
  }
  if (!engineTile) return [];
  const eKey = tileKey(engineTile[0], engineTile[1]);
  out.push({ uid: engine.uid, key: eKey, dir: st.band.length ? 'LEFT' : (plan?.dirs?.get?.(engine.uid) || engine.dir || 'RIGHT') });
  taken.add(eKey);
  for (const r of st.retriggers) {
    const rp = inLineup.get(r.uid);
    if (!rp || !r.targets.some((t) => t.uid === engine.uid)) continue;
    const legal = legalFor(rp);
    for (const d of DIR_ORDER) {
      const [br, bc] = frontOf(engineTile[0], engineTile[1], d, -1);
      const bKey = tileKey(br, bc);
      if (!legal.has(bKey) || taken.has(bKey)) continue;
      out.push({ uid: rp.uid, key: bKey, dir: d });
      taken.add(bKey);
      const second = r.count >= 2 ? r.targets.find((t) => t.uid !== engine.uid && inLineup.has(t.uid)) : null;
      if (second) {
        const [sr, sc] = frontOf(br, bc, d, 2);
        const sKey = tileKey(sr, sc);
        const sp = inLineup.get(second.uid);
        // the strategy's pick must stay the engine: a second target there only when it sorts after the engine tile
        const sortsAfter = !st.band.length || sc < engineTile[1] || (sc === engineTile[1] && sr > engineTile[0]);
        if (sortsAfter && !taken.has(sKey) && legalFor(sp).has(sKey)) {
          out.push({ uid: sp.uid, key: sKey, dir: d });
          taken.add(sKey);
        }
      }
      break;
    }
  }
  return out;
}

function roleSafe(m, ps, a, b, { isBlockerRec, hitsFlyRec, flyTotal = 0 }) {
  const gd = gdOf(m, ps);
  const ra = gd.chess(a.id);
  const rb = gd.chess(b.id);
  if (isBlockerRec(ra) !== isBlockerRec(rb)) return false;
  if (isHealerRec(ra) !== isHealerRec(rb)) return false;
  if (flyTotal > 0 && hitsFlyRec(ra) !== hitsFlyRec(rb)) return false;
  return true;
}

/**
 * Moves board piece `uid` to tile `key` facing `dir`; a piece already there is swapped onto the mover's tile (keeping
 * its own facing) when that tile is legal for it and the two are role-safe. True when the mover stands there after.
 */
function moveOnto(m, ps, uid, key, dir, roles) {
  const gd = gdOf(m, ps);
  const mover = pieceOf(ps, uid);
  const from = boardKeyOf(ps, uid);
  if (!mover || !from) return false;
  const [r, c] = parseKey(key);
  if (from === key) {
    if ((mover.dir || 'RIGHT') !== dir) tryAction(() => ps.move(uid, { area: 'board', row: r, col: c }, dir));
    return true;
  }
  const there = ps.board.get(key) || null;
  if (there && there.kind !== 'chess') return false;
  if (there) {
    const legalBack = legalTiles(ps.deployMap(), placeClass(ps, gd.chess(there.id))).some(([rr, cc]) => tileKey(rr, cc) === from);
    if (!legalBack || !roleSafe(m, ps, mover, there, roles)) return false;
  }
  const thereDir = there?.dir || 'RIGHT';
  if (!tryAction(() => ps.move(uid, { area: 'board', row: r, col: c }, dir))) return false;
  if (there && boardKeyOf(ps, there.uid) === from) {
    const [fr, fc] = parseKey(from);
    tryAction(() => ps.move(there.uid, { area: 'board', row: fr, col: fc }, thereDir));
  }
  return boardKeyOf(ps, uid) === key;
}

/**
 * The post-rehearsal step of the engine (generalises the old band_lisa swap): when the engine runs and her LP is not
 * in danger, the fielded engine operator is put on the tile the strategy's rule picks (swapping role-safe with the
 * piece there) and each fielded re-trigger operator onto a free or role-safe tile behind it, facing it. With her LP in
 * danger the rehearsed layout stays (the constraint is dropped). `roles`: { isBlockerRec, hitsFlyRec, flyTotal }.
 * Returns { moved, dropped, engineAt, behind } for the trace.
 */
export function enforceEngineLayout(m, ps, roles) {
  const out = { moved: 0, dropped: null, engineAt: null, behind: [] };
  const st = prtsEngineState(m, ps);
  if (!st.active) return out;
  const engineKey = boardKeyOf(ps, st.engine.uid);
  if (!engineKey) {
    out.dropped = 'engine not fielded';
    return out;
  }
  if (st.lpDanger) {
    out.dropped = 'LP in danger';
    return out;
  }
  const gd = gdOf(m, ps);
  const chosen = [...ps.board.values()].filter((p) => p?.kind === 'chess');
  // the engine tile first: with a strategy source, its rule's pick among the current board
  const takeBandTile = () => {
    if (!st.band.length) return;
    const pick = bandTargetOn(gd, ps.board);
    if (pick && pick.uid !== st.engine.uid) {
      const pickKey = tileKey(pick.row, pick.col);
      if (moveOnto(m, ps, st.engine.uid, pickKey, 'LEFT', roles)) out.moved++;
    }
  };
  takeBandTile();
  const eKey = boardKeyOf(ps, st.engine.uid);
  if (!eKey) return out;
  const [er, ec] = parseKey(eKey);
  out.engineAt = eKey;
  for (const r of st.retriggers) {
    const rp = chosen.find((p) => p.uid === r.uid);
    if (!rp || !r.targets.some((t) => t.uid === st.engine.uid)) continue;
    const rKey = boardKeyOf(ps, rp.uid);
    const [fr, fc] = frontOf(...parseKey(rKey), rp.dir || 'RIGHT', 1);
    if (tileKey(fr, fc) === eKey) {
      out.behind.push(rp.uid);
      continue;
    }
    const legal = new Set(legalTiles(ps.deployMap(), placeClass(ps, gd.chess(rp.id))).map(([a, b]) => tileKey(a, b)));
    for (const d of DIR_ORDER) {
      const [br, bc] = frontOf(er, ec, d, -1);
      const bKey = tileKey(br, bc);
      if (!legal.has(bKey)) continue;
      const there = ps.board.get(bKey);
      if (there && st.band.length && there.uid === st.engine.uid) continue;
      if (moveOnto(m, ps, rp.uid, bKey, d, roles)) {
        out.moved++;
        out.behind.push(rp.uid);
        break;
      }
    }
  }
  // the strategy's pick must still be the engine after the moves (a piece swapped out may have taken a tile it sorts
  // first on): one more try, then the trace says so
  if (st.band.length) {
    let pick = bandTargetOn(gd, ps.board);
    if (pick && pick.uid !== st.engine.uid) {
      takeBandTile();
      pick = bandTargetOn(gd, ps.board);
    }
    if (pick && pick.uid !== st.engine.uid) out.dropped = 'trigger tile taken';
    out.engineAt = boardKeyOf(ps, st.engine.uid);
  }
  return out;
}

/**
 * The free units of the engine (row 8d step 4): every operator a source granted since her last prep ended (not on her
 * seen list, botPrts.js finishLayout), of a base the engine's obtain traits grant, still in the hand or temp row. Kept
 * when another normal copy of that base is owned and the base is one she uses (a copy fielded, or one of its alliances
 * her focus, second or active): merge progress toward an elite she plays (a third copy merges on arrival; a pair waits,
 * botPrtsMacro.js prtsHoldMerge), and when a hand slot is free for it. Otherwise sold now, before the buy passes, so its
 * funds are spent this prep. Never a sale-locked piece or one `isProtected` keeps. Returns { kept, sold }.
 */
export function prtsEngineFollowThrough(m, ps, { isProtected = () => false } = {}) {
  const out = { kept: [], sold: [] };
  if (!ps?.allChess) return out;
  const gd = gdOf(m, ps);
  const st = prtsEngineState(m, ps);
  if (!st.active) return out;
  const seen = prtsState(ps).seen;
  if (!Array.isArray(seen)) return out;
  const grants = new Set();
  for (const f of st.plan.fired) {
    for (const t of f.targets) {
      for (const b of grantedBases(gd, gd.chess(t.id))) grants.add(b);
    }
  }
  if (!grants.size) return out;
  const focus = prtsState(ps).focus ?? null;
  const seconds = prtsSecondList(prtsState(ps));
  const boardBases = new Set([...ps.board.values()].filter((p) => p?.kind === 'chess').map((p) => gd.baseIdOf(p.id)));
  const fresh = [...(ps.hand || []), ...(ps.temp || [])]
    .filter((p) => p?.kind === 'chess' && !seen.includes(p.uid) && !gd.isGolden(p.id) && grants.has(gd.baseIdOf(p.id)));
  for (const p of fresh) {
    const base = gd.baseIdOf(p.id);
    const others = ps.allChess().filter((q) => q.uid !== p.uid && !gd.isGolden(q.id) && gd.baseIdOf(q.id) === base).length;
    const bonds = gd.chess(p.id)?.bonds || [];
    const uses = boardBases.has(base) || bonds.some((b) => b === focus || seconds.includes(b) || ps.bonds?.[b]?.active);
    const inHand = (ps.hand || []).some((q) => q?.uid === p.uid);
    const room = inHand || (ps.hand || []).some((q) => q == null);
    if (others >= 1 && uses && room && gd.goldenIdOf(base)) {
      out.kept.push(p.uid);
      continue;
    }
    if (isSaleLocked(m, ps, p) || isProtected(m, ps, p)) continue;
    if (tryAction(() => ps.sell(p.uid))) out.sold.push(p.uid);
  }
  return out;
}

const nameOf = (gd, id) => gd.chess(id)?.appellation || id;

/**
 * One bounded thoughts-panel line (m.onBotTrace, stage ENGINE) per call: the engine operator, where it stands, what a
 * round of re-triggers gives, and the re-trigger operators behind it; or why the layout rule was dropped.
 */
export function traceEngine(m, ps, st, layout = null, follow = null) {
  if (!m?.onBotTrace || m._botPrtsPlanning || !st?.active) return;
  const gd = gdOf(m, ps);
  const e = st.engine;
  const units = st.plan.fired.reduce((s, f) => s + f.targets.filter((t) => t.uid === e.uid).length, 0);
  const where = layout?.engineAt ? (st.band.length ? 'at trigger tile' : `at ${layout.engineAt}`) : 'not fielded';
  const behind = (layout?.behind || []).map((uid) => nameOf(gd, pieceOf(ps, uid)?.id)).join(', ');
  let reason = `engine: ${nameOf(gd, e.id)} ${where}, fired ${units}x per round, +${st.plan.perRound.toFixed(1)} funds per round`;
  if (behind) reason += `, ${behind} behind`;
  if (layout?.dropped) reason += `; layout rule dropped (${layout.dropped})`;
  if (follow && (follow.kept.length || follow.sold.length)) reason += `; free units kept ${follow.kept.length}, sold ${follow.sold.length}`;
  emitPrtsTrace(m, ps, { stage: 'ENGINE', goal: 'Re-trigger engine', reason: reason.slice(0, TRACE_MAX) });
}
