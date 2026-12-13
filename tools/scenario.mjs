// (fork) Scenario tests for the bot bench (Fish's TODO, 2026-11-12: "Set up a scenario where the game already starts
// with 1 Muelsyse (or gifts it on round 7), to see if the bots know how to scale from there"; "Other scenario tests,
// which make it possible to test if a tactic is useful even if it would only be relevant to 5% of games happening by
// chance"). A scenario gives the bot seats operators, items or funds at the start of a round's prep, after the prep's
// own start effects and before any bot acts, through the game's own gain path (on-gain traits fire, pool copies are
// taken). botbench --scenario FILE; the same scenario on the same seeds makes paired comparisons of tactics in it.
//
// FILE (JSON):
//   { "id": "muelsyse-r7",
//     "gifts": [
//       { "round": 7, "chess": "chess_char_6_11_a" },          an operator (normal; an elite id gives the elite)
//       { "round": 5, "item": "chess_item_6_09_e_a", "count": 2 },  items
//       { "round": 3, "funds": 10 },                            funds (any amount)
//       { "round": 13, "layers": "bond_id", "count": 150 },   add 150 layers to an Alliance at once
//                                                              ("layers": "*" = every Alliance of the match's pool)
//       { "round": 13, "level": 8 },                           raise the shop level to 8 (paid with its own price)
//       { "round": 13, "board": [ { "chess": "chess_char_2_02_a", "row": 9, "col": 3, "dir": "RIGHT", "items": ["chess_item_…"] } ], "hold": true },
//                                                              a whole board: each operator bought on the pool, put on that tile and equipped
//                                                              (optional "hold": true keeps the bot's prep from modifying the gifted board that round)
//       { "round": 7, "chess": "…", "seats": [0] } ] }          only these seats (default: every bot seat)
//
// Optional "jump": { "round": 13 } starts the match at that round (the earlier rounds and their settlements are skipped: a
// synthetic start state, so say so when reporting; the gifts of that round land in its prep).
//
// Optional "stage": "act1autochess_m03" and "boss": "boss_5" pin the layout and the final boss (the seed decides otherwise), so a
// board is benched on one layout against one boss.
//
// Optional "diy": custom operators (自选) for the bot seats, which the bots never pick themselves. `{ "tier": 6, "index": 0,
// "charId": "char_2012_typhon", "skillIndex": 2, "uniEquipId": "uniequip_fishw_typhon" }` fills the tier's index-th slot
// (data order); a Mod Z / W id works as the module. A gift `{ "round": 6, "diy": 0, "elite": true }` then gives the
// first `diy` entry's piece (its promoted form with `elite`; the module only works on that form).

import { diySlotIds, diySlot } from '../shared/diy.js';
import { modZOf } from '../shared/modZ.js';
import { normalizeRules } from '../shared/rules.js';
import { layerCapOf } from '../shared/constants.js';
import { defineBotStrategy } from '../server/match/botStrategyContract.js';

const KINDS = ['chess', 'item', 'funds', 'diy', 'layers', 'level', 'board'];
const DIRS = new Set(['UP', 'DOWN', 'LEFT', 'RIGHT']);

/** Checks a scenario object; throws on a mistake (so a typo never runs a whole bench as a plain one). */
export function parseScenario(raw, gd = null) {
  const s = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!s || typeof s !== 'object' || !Array.isArray(s.gifts) || !s.gifts.length) throw new Error('scenario: needs a non-empty "gifts" list');
  const gifts = s.gifts.map((g, i) => {
    const kinds = KINDS.filter((k) => g[k] != null);
    if (kinds.length !== 1) throw new Error(`scenario gift ${i}: give exactly one of ${KINDS.join(' / ')}`);
    const round = Number(g.round);
    if (!Number.isInteger(round) || round < 1 || round > 30) throw new Error(`scenario gift ${i}: bad round ${g.round}`);
    const count = g.count == null ? 1 : Number(g.count);
    if (!Number.isInteger(count) || count < 1 || count > (g.layers != null ? 999 : 20)) throw new Error(`scenario gift ${i}: bad count ${g.count}`);
    const seats = g.seats == null || g.seats === 'all' ? 'all' : g.seats;
    if (seats !== 'all' && !(Array.isArray(seats) && seats.every((x) => Number.isInteger(x) && x >= 0))) throw new Error(`scenario gift ${i}: bad seats`);
    const kind = kinds[0];
    if (kind === 'diy') {
      if (!Number.isInteger(g.diy) || g.diy < 0 || g.diy >= (Array.isArray(s.diy) ? s.diy.length : 0)) throw new Error(`scenario gift ${i}: "diy" must index the scenario's diy list`);
    } else if (kind === 'funds') {
      if (!Number.isInteger(g.funds) || g.funds < 1 || g.funds > 1e6) throw new Error(`scenario gift ${i}: bad funds ${g.funds}`);
    } else if (kind === 'board') {
      if (!Array.isArray(g.board) || !g.board.length || g.board.length > 30) throw new Error(`scenario gift ${i}: "board" needs 1 to 30 entries`);
      g.board.forEach((e, j) => {
        if (!e || typeof e.chess !== 'string' || !Number.isInteger(e.row) || !Number.isInteger(e.col) || (e.items != null && !Array.isArray(e.items))) throw new Error(`scenario gift ${i} board ${j}: needs chess, row, col (items optional)`);
        if (e.dir != null && !DIRS.has(e.dir)) throw new Error(`scenario gift ${i} board ${j}: bad dir ${e.dir}`);
        if (gd && !gd.chess(e.chess)) throw new Error(`scenario gift ${i} board ${j}: unknown operator ${e.chess}`);
        for (const it of e.items ?? []) if (gd && !gd.item(it)) throw new Error(`scenario gift ${i} board ${j}: unknown item ${it}`);
      });
    } else if (kind === 'level') {
      if (!Number.isInteger(g.level) || g.level < 2 || g.level > (gd?.maxShopLevel ?? 20)) throw new Error(`scenario gift ${i}: bad shop level ${g.level}`);
    } else if (gd) {
      if (kind === 'layers' && g.layers !== '*' && !gd.bond(g.layers)) throw new Error(`scenario gift ${i}: unknown Alliance ${g.layers}`);
      if (kind === 'chess' && !gd.chess(g.chess)) throw new Error(`scenario gift ${i}: unknown operator ${g.chess}`);
      if (kind === 'item' && !gd.item(g.item)) throw new Error(`scenario gift ${i}: unknown item ${g.item}`);
    }
    return Object.freeze({ round, kind, id: kind === 'funds' ? null : g[kind], funds: kind === 'funds' ? g.funds : 0, count, seats, elite: g.elite === true, hold: g.hold === true, board: kind === 'board' ? Object.freeze(g.board.map((e) => Object.freeze({ chess: e.chess, row: e.row, col: e.col, dir: e.dir ?? 'RIGHT', items: Object.freeze([...(e.items ?? [])]) }))) : null });
  });
  const jump = s.jump == null ? null : Object.freeze({ round: Number(s.jump.round) });
  if (jump && (!Number.isInteger(jump.round) || jump.round < 2 || jump.round > 30)) throw new Error(`scenario: bad jump round ${s.jump.round}`);
  const diy = (Array.isArray(s.diy) ? s.diy : []).map((d, i) => {
    if (!d || ![5, 6].includes(d.tier) || !Number.isInteger(d.index ?? 0) || typeof d.charId !== 'string') throw new Error(`scenario diy ${i}: needs tier 5 or 6, charId and (optionally) index`);
    return Object.freeze({ tier: d.tier, index: d.index ?? 0, charId: d.charId, skillIndex: Number.isInteger(d.skillIndex) ? d.skillIndex : 0, uniEquipId: d.uniEquipId ?? null });
  });
  if (gd && s.stage != null && !gd.stage(s.stage)) throw new Error(`scenario: unknown stage ${s.stage}`);
  if (gd && s.boss != null && !gd.raw.bosses?.[s.boss]) throw new Error(`scenario: unknown boss ${s.boss}`);
  return Object.freeze({ id: String(s.id || 'scenario'), gifts: Object.freeze(gifts), jump, diy: Object.freeze(diy), stage: s.stage ?? null, boss: s.boss ?? null });
}

/** A gifted board: each operator comes through the pool path, is put on its tile and gets its items. All-or-nothing in the log. */
function placeBoard(ps, entries) {
  let all = true;
  for (const e of entries) {
    const got = ps.acquireChess(e.chess, { source: 'scenario' });
    const q = got && typeof got === 'object' ? (got.piece ?? got) : null;
    const uid = q?.uid ?? null;
    if (uid == null || !ps.move(uid, { area: 'board', row: e.row, col: e.col }, e.dir)?.ok) { all = false; continue; }
    for (const it of e.items) {
      const item = ps.acquireItem(it, { source: 'scenario', requirePool: false });
      const iu = item && typeof item === 'object' ? (item.piece ?? item).uid : null;
      if (iu == null || !ps.equip(iu, uid)?.ok) all = false;
    }
  }
  return all;
}

/**
 * Installs the scenario on a match: its gifts land in each round's prep right after Match.enterPrep (the prep's start
 * effects ran; the bots' preps are only scheduled). Returns a log array of what was given ({ round, seat, kind, id, ok }).
 */
export function applyScenario(m, scenario) {
  const log = [];
  // the custom operators: the slots (data order within a tier), set before the first prep like a human's picks
  const slotOf = new Map();
  if (scenario.diy.length) {
    const ids = diySlotIds(m.data);
    const picks = {};
    scenario.diy.forEach((d, i) => {
      const inTier = ids.filter((id) => diySlot(id, m.data)?.tier === d.tier);
      const slot = inTier[d.index];
      if (!slot) throw new Error(`scenario diy ${i}: no tier ${d.tier} slot ${d.index}`);
      picks[slot] = { charId: d.charId, skillIndex: d.skillIndex, uniEquipId: d.uniEquipId };
      slotOf.set(i, diySlot(slot, m.data));
    });
    const off = new Set([...(m.disabledBonds || []), ...(m.staticInactiveBonds || [])]);
    // a Mod Z / W is equipped by the room's `modZ` rule (a pick naming one the room has not turned on gets the operator's first module)
    const mz = [...new Set(scenario.diy.map((d) => d.uniEquipId).filter((id) => modZOf(id)))];
    if (mz.length) m.lobbyRules = normalizeRules({ ...m.lobbyRules, modZ: [...new Set([...(m.lobbyRules.modZ || []), ...mz])] });
    for (const ps of m.order) {
      if (!ps.isBot) continue;
      // setDiy refuses bot seats (bots field no custom piece in the game); the bench lifts that for this one call
      const was = ps.isBot;
      ps.isBot = false;
      try { if (!ps.setDiy(picks, m.diyKitted ? { kitted: m.diyKitted } : undefined)) throw new Error('scenario diy: the picks were refused (see the match log)'); } finally { ps.isBot = was; }
      ps.initDiyStock(off);
    }
  }
  if (scenario.stage) {
    m.stageId = scenario.stage; m.stage = m.gd.stage(scenario.stage); m._botPath = null;
    for (const ps of m.players.values()) ps.invalidateDeployMap();
  }
  if (scenario.boss) m.bossId = scenario.boss;
  // jump: the match starts at that round, skipping the earlier rounds and their settlements (a synthetic start state)
  if (scenario.jump) {
    const startRound = m.startRound.bind(m);
    let jumped = false;
    m.startRound = (r, after) => (!jumped && r === 1 ? (jumped = true, startRound(scenario.jump.round, after)) : startRound(r, after));
  }
  // hold: keep the bot's prep from overwriting a gifted board on that round
  const held = new Set();
  if (scenario.gifts.some((g) => g.kind === 'board' && g.hold)) {
    const wrap = (s) => defineBotStrategy({
      id: s.id,
      base: s,
      *prepBegin(mm, ps, opts) {
        if (held.has(`${mm.round}:${ps.seat}`)) return null;
        return yield* s.prepBegin(mm, ps, opts);
      },
      *prepEnd(mm, ps, job) {
        if (held.has(`${mm.round}:${ps.seat}`)) return;
        return yield* s.prepEnd(mm, ps, job);
      },
    });
    if (m.bot) m.bot = wrap(m.bot);
    if (m.seatBots) m.seatBots = Object.freeze(Object.fromEntries(Object.entries(m.seatBots).map(([seat, s]) => [seat, wrap(s)])));
  }
  const enterPrep = m.enterPrep.bind(m);
  m.enterPrep = (...a) => {
    const r = enterPrep(...a);
    for (const g of scenario.gifts) {
      if (g.round !== m.round) continue;
      for (const ps of m.alivePlayers()) {
        if (!ps.isBot || (g.seats !== 'all' && !g.seats.includes(ps.seat))) continue;
        // layers: `count` is the number of layers added at once; level: the shop level to reach (paid with its own price)
        for (let k = 0; k < (g.kind === 'layers' ? 1 : g.count); k++) {
          let ok;
          if (g.kind === 'funds') { ps.funds += g.funds; ok = true; }
          else if (g.kind === 'layers') {
            const cap = layerCapOf(m.lobbyRules);
            const ids = g.id === '*' ? (ps.gd.bondIds ?? Object.keys(ps.gd._bonds)).filter((b) => !(m.disabledBonds ?? []).includes(b)) : [g.id];
            ok = ids.every((b) => {
              const before = ps.layers[b] ?? 0;
              ps.addLayers(b, g.count, { reason: 'scenario' });
              return (ps.layers[b] ?? 0) >= Math.min(cap, before + g.count);
            });
          }
          else if (g.kind === 'level') { ok = true; while (ok && ps.shop.level < g.id) { ps.funds += Math.max(0, ps.shop.upgradePrice); ok = ps.levelUp()?.ok === true; } }
          else if (g.kind === 'board') { ok = placeBoard(ps, g.board); if (g.hold) held.add(`${m.round}:${ps.seat}`); }
          else if (g.kind === 'chess') ok = !!ps.acquireChess(g.id, { source: 'scenario' });
          else if (g.kind === 'diy') { const sl = slotOf.get(g.id); ok = !!(sl && ps.acquireChess(g.elite ? sl.goldenId : sl.baseId, { source: 'scenario' })); }
          else ok = !!ps.acquireItem(g.id, { source: 'scenario', requirePool: false });
          log.push({ round: m.round, seat: ps.seat, kind: g.kind, id: g.id, ok });
        }
        ps.recompute();
      }
    }
    return r;
  };
  return log;
}
