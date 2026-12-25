// server/match/records.js — (fork, GitHub #32) the anonymous match record: what one finished match leaves for analysis
// when the server owner turns records on (SP_RECORDS, server/records.js writes the file). Built inside the match (a match
// host has no file access) and handed to the lobby as `summary.record` (settle.js finish); never sent to a client.
//
// installRecorder(m) observes the match without changing it (no rng draw, no state written; off ⇒ not installed at all):
//   * actions — every state change a seat made, human or bot (`bot: 1` for an AI seat, a human under AI 托管 or one who
//     left), in order: buy / refresh / freeze / levelUp / sell / move / equip / art / destroy / unequip / reward (the
//     PlayerState actions), card (机变), band, choice (教鞭), offer / offerRefresh (plugin windows), autoplay. A refused
//     action is not recorded. No time and no clicks: only the order (the owner's call on #32).
//   * observations in the same list — `shop` (every roll of a seat's shop: round start, refresh, effects; after a refresh
//     also the slots its effects left, `after: 'refresh'`, when they differ from the roll: GitHub #90) and `gain` (a
//     piece a seat got outside its own action: round rewards, cards, bands, items; inside an action it is the action's `got`).
//   * AI seats played in a browser (botExecution 'host') draw from streams of their own (match/botTasks.js): `task` in the
//     same list where such a turn got its streams (`ph` the phase), and `st: 1` on everything that ran on them. (fork) A PRTS
//     seat's final batch adds `rehearsal` { candidates, completed, choice, simulated, pooled?, probes? }: what its window
//     simulated and chose, and (`probes` { asked, completed, passes, ms, changed }) what its buy probes asked of the page's
//     pool and got back (docs/host-browser-bots.md B14; an observation, no action to replay). Human seats send none.
//   * rounds — at each SETTLE, per seat: LP, shop level, funds, board value, units, elites, bonds and tiers, layers, items,
//     leaks (botbench's row, tools/botbench.mjs); a round without a SETTLE gets one too: `noSettle: true` when the next
//     round starts (the Final Assault won goes straight to the Hidden Core), `final: true` for the round the match ended in
//     (a final boss or hidden round ends without a SETTLE; GitHub #59).
//   * setup — per seat, what the seat brought into the match (GitHub #104: a replay rebuilds the match from its seed and
//     these): the operator loadout and 潜能 / 练度 (`loadout`, `ops`), the 补位 list (`notOwned`) and the 自选 picks
//     (`diy`); empty ones left out. A loadout changed in the match (Match.setLoadout) is an action, `loadout`.
//   * battles — every field's BattleSpec (server/sim/spec.js: deterministic, so the spec replays the battle) with the
//     digest of the result the match used (resultDigest) and each seat's killed / total / leaks / perfect.
//   * detail mode (`installRecorder(m, { detail: true })`; only the bot benchmark turns it on, tools/botbench.mjs
//     --records: the live server and the replay never do, so their records are unchanged) adds, and marks the record
//     `detail: 1`:
//       - per round row and seat: `fundsIn` { reason: Funds } — every Funds credit since the last row by its source (the
//         `reason` of PlayerEconomy addFunds / addPendingFunds; a round start's pending Funds under the reasons they were
//         earned with, 'other' for an unlabelled one); `bench` / `benchItems` — the ids of the operators / items in the
//         hand and the temporary hand, sorted; `role` { designated, effective } for a PRTS bot seat (its stored
//         botStrategyState.prts as the round's prep left it, read at the round's first battle; botPrtsRoles.js).
//       - per battle: `time` (game s) and `end` (cleared / timeout / forced) of the result the match used; a normal
//         battle's out[seat] `bounties` { total, killed } (bounty enemies scheduled / not leaked or left unspawned;
//         absent without one); a boss / hidden field's `boss` { hp, max, won, dmg: { seat: leader damage } } at the end of
//         the fight (its `out` stays null when the server ran it: FieldRunner, no _fieldDone); a 联防 battle's
//         `uniteLeaks` [{ from, enemyKey, n, killed, bounty? }] (the enemies each leaker handed in, grouped by key, how many
//         the helpers killed, the bounty coins they carried) and `paid` { seat: coins the helper earned there }.
// finishRecord(m, summary) returns the record with every playerId replaced by its seat id (`s0`…`s3`).
// Never in a record: names, playerIds, room code, IP addresses, tokens, device details, times of day, emotes, chat, the
// "report a problem" text (test/match/records.test.js checks the record of a match for them).

import { resultDigest } from '../sim/spec.js';
import { PHASE } from '../../shared/constants.js';
import { designatedPrtsRole, effectivePrtsRole } from './botPrtsRoles.js';

export const RECORD_VERSION = 1;

/** PlayerState actions: name → (ps, args) → fields to record, read BEFORE the call (ids that the action may consume). */
const PS_ACTIONS = {
  buy: (ps, [slot]) => { const s = ps.shop.slots[slot]; return { a: 'buy', slot, id: s ? s.id : null, price: s ? ps.priceOf(s) : null }; },
  // rlbot #197: price, so a per-round/per-game Funds total (buy + non-free refresh + levelUp) can be read from a record
  refresh: (ps) => { const free = ps.shop.freeRefreshes > 0; return { a: 'refresh', free, price: free ? 0 : ps.gd.refreshPrice }; },
  freeze: (ps) => ({ a: 'freeze', on: !ps.shop.frozen }),
  levelUp: (ps) => ({ a: 'levelUp', to: ps.shop.level + 1, price: Math.max(0, ps.shop.upgradePrice) }),
  sell: (ps, [uid]) => ({ a: 'sell', uid, id: pieceId(ps, uid) }),
  move: (ps, [uid, to, dir]) => ({ a: 'move', uid, id: pieceId(ps, uid), to: to ?? null, ...(dir != null ? { dir } : {}) }),
  equip: (ps, [itemUid, targetUid, replaceUid]) => ({ a: 'equip', item: pieceId(ps, itemUid), itemUid, uid: targetUid, id: pieceId(ps, targetUid), ...(replaceUid != null ? { replace: replaceUid } : {}) }),
  useArt: (ps, [itemUid, row, col, dir]) => ({ a: 'art', item: pieceId(ps, itemUid), itemUid, row, col, ...(dir != null ? { dir } : {}) }),
  destroy: (ps, [uid]) => ({ a: 'destroy', uid, id: pieceId(ps, uid) }),
  unequip: (ps, [itemUid]) => ({ a: 'unequip', item: pieceId(ps, itemUid), itemUid }),
  pickReward: (ps, [idx]) => { const o = ps.offers[0]; return { a: 'reward', idx, offer: o ? o.slots.map((s) => (s ? s.id : null)) : null, source: o?.source ?? null }; },
};

const pieceId = (ps, uid) => { try { const loc = ps.find(uid); return loc ? loc.piece.id : null; } catch { return null; } };
const ok = (res) => !(res && typeof res === 'object' && res.error);
/**
 * Put a recording wrapper on one seat. Not enumerable: botWorld.js encodeSeat sends every own enumerable field of a seat
 * to the browser that plays the AIs, and a function there cannot be sent (on 2026-12-11 no AI acted while records were on).
 */
const wrapSeat = (ps, name, value) => Object.defineProperty(ps, name, { value, writable: true, configurable: true, enumerable: false });

/**
 * @param {any} m the Match
 * @param {{ detail?: boolean }} [opts] `detail`: the bot benchmark's extra fields (header)
 */
export function installRecorder(m, { detail = false } = {}) {
  const rec = { actions: [], rounds: [], battles: [], setup: new Map() };
  m._record = rec;
  for (const ps of m.players.values()) rec.setup.set(ps.playerId, seatSetup(ps));
  let streams = 0; // > 0 while an AI seat's own streams are in place (below)
  const base = (ps) => ({ r: m.round, s: `s${ps.seat}`, ...(ps.botControlled ? { bot: 1 } : {}), ...(streams ? { st: 1 } : {}) });
  if (m.seatStreams) {
    const newBotTask = m.newBotTask;
    m.newBotTask = function (ps) {
      rec.actions.push({ ...base(ps), a: 'task', ph: m.phase });
      return newBotTask.call(this, ps);
    };
    const withSeatStreams = m.withSeatStreams;
    m.withSeatStreams = function (task, fn) {
      streams++;
      try { return withSeatStreams.call(this, task, fn); } finally { streams--; }
    };
    // (fork) a PRTS seat's rehearsal mark (match/botTasks.js rehearsalMark, docs/host-browser-bots.md B14): which candidates
    // the live window simulated and which it chose, so a re-run can rehearse exactly those (at most 64 indices)
    const noteBotRehearsal = m._noteBotRehearsal;
    if (typeof noteBotRehearsal === 'function') {
      m._noteBotRehearsal = function (ps, task, raw) {
        const mark = noteBotRehearsal.call(this, ps, task, raw);
        if (mark) rec.actions.push({ ...base(ps), a: 'rehearsal', ...mark });
        return mark;
      };
    }
  }
  // one action at a time per seat: an action's nested calls (a buy that merges, a sell that stows) are part of it
  const open = new Map();
  const act = (ps, entry, run) => {
    if (open.has(ps)) return run();
    const e = { ...base(ps), ...entry };
    const at = rec.actions.length;
    rec.actions.push(e);
    open.set(ps, e);
    let res;
    try { res = run(); } finally { open.delete(ps); }
    if (!ok(res) && rec.actions[at] === e) rec.actions.splice(at, 1);
    return res;
  };
  /** A `shop` observation: every roll, and after a refresh the slots its effects left when they differ (`after`). */
  const lastShop = new Map();
  const logShop = (ps, after = null, always = false) => {
    const ids = ps.shop.slots.map((s) => (s ? s.id : null));
    const key = ids.join(',');
    if (!always && lastShop.get(ps) === key) return;
    lastShop.set(ps, key);
    rec.actions.push({ ...base(ps), a: 'shop', lvl: ps.shop.level, ids, ...(after ? { after } : {}) });
  };
  for (const ps of m.players.values()) {
    for (const [name, read] of Object.entries(PS_ACTIONS)) {
      const fn = ps[name];
      if (typeof fn !== 'function') continue;
      wrapSeat(ps, name, function (...args) {
        // a preview copy (preview.js: Object.create(ps)) inherits the wrapper; only the seat itself is recorded
        if (this !== ps) return fn.apply(this, args);
        let entry;
        try { entry = read(ps, args); } catch { entry = { a: name }; }
        const res = act(ps, entry, () => fn.apply(this, args));
        // GitHub #90: the roll is logged before the refresh's own effects (onRefresh: Du Yaoye's Yan offers …) change the
        // slots; log the shop the player then saw, when it differs
        if (name === 'refresh') logShop(ps, 'refresh');
        return res;
      });
    }
    const roll = ps.rollShop;
    wrapSeat(ps, 'rollShop', function (...args) {
      const res = roll.apply(this, args);
      if (this === ps) logShop(ps, null, true);
      return res;
    });
    for (const name of ['acquireChess', 'acquireItem']) {
      const fn = ps[name];
      wrapSeat(ps, name, function (id, o = {}) {
        const piece = fn.call(this, id, o);
        if (this !== ps || !piece) return piece;
        const got = { id: piece.id ?? id, uid: piece.uid ?? null };
        const e = open.get(ps);
        if (e) (e.got ||= []).push(got);
        else rec.actions.push({ ...base(ps), a: 'gain', ...got, src: o.source ?? null });
        return piece;
      });
    }
  }
  const wrapM = (name, read) => {
    const fn = m[name];
    if (typeof fn !== 'function') return;
    m[name] = function (ps, ...args) {
      if (this !== m || !ps || !m.players.has(ps.playerId)) return fn.call(this, ps, ...args);
      return act(ps, read(ps, args), () => fn.call(this, ps, ...args));
    };
  };
  // the drafts: the appliers, so a timed-out turn and a bot's pick are recorded like a human's
  const applied = (name, entry, picked) => {
    const fn = m[name];
    if (typeof fn !== 'function') return;
    m[name] = function (ps, ...args) {
      if (this !== m || !ps || !m.players.has(ps.playerId)) return fn.call(this, ps, ...args);
      const e = { ...base(ps), ...entry(ps, args) };
      const at = rec.actions.length;
      rec.actions.push(e);
      open.set(ps, e);
      try { return fn.call(this, ps, ...args); } finally {
        open.delete(ps);
        const p = picked(ps);
        if (p == null) { if (rec.actions[at] === e) rec.actions.splice(at, 1); } else Object.assign(e, p);
      }
    };
  };
  applied('_applyCard', (ps, [idx]) => { const c = m.sp?.cards?.[idx]; return { a: 'card', idx, id: c?.id ?? null, kind: c?.kind ?? null, ...(c?.enemyKey ? { enemyKey: c.enemyKey } : {}) }; },
    (ps) => (m.sp && m.sp.picks[ps.playerId] != null ? {} : null));
  applied('_applyBand', () => ({ a: 'band' }), (ps) => (m.draft && m.draft.picks[ps.playerId] ? { id: m.draft.picks[ps.playerId] } : null));
  wrapM('pickPersonalChoice', (ps, [idx]) => { const c = ps.personalChoice?.cards?.[idx]; return { a: 'choice', idx, id: c ? (c.effectId ?? c.id ?? null) : null }; });
  wrapM('requestOffer', (ps, [offerId, idx]) => ({ a: 'offer', offerId, idx }));
  wrapM('requestOfferRefresh', (ps, [offerId, idx]) => ({ a: 'offerRefresh', offerId, idx }));
  wrapM('setAutoplay', (ps, [on]) => ({ a: 'autoplay', on: !!on }));
  // the loadout set in the match (INFO_CHECK, or PREP with prepLoadout): the arguments as sent (GitHub #104)
  const setLoadout = m.setLoadout;
  if (typeof setLoadout === 'function') {
    m.setLoadout = function (playerId, loadout, ops) {
      const ps = this === m ? m.players.get(playerId) : null;
      if (!ps) return setLoadout.apply(this, arguments);
      return act(ps, { a: 'loadout', loadout: loadout ?? null, ...(ops !== undefined ? { ops } : {}) }, () => setLoadout.apply(this, arguments));
    };
  }

  // every field: its spec when it is made, its outcome when it is done
  const ccField = m._ccField;
  const byField = new WeakMap();
  m._ccField = function (o) {
    const f = ccField.call(this, o);
    const b = { r: m.round, kind: f.kind, field: f.fieldId, spec: f.spec, digest: null, out: null };
    rec.battles.push(b);
    byField.set(f, b);
    if (rec.detail) rec.detail.fieldMade(f, b);
    return f;
  };
  const fieldDone = m._fieldDone;
  m._fieldDone = function (f) {
    const res = fieldDone.call(this, f);
    const b = f && byField.get(f);
    if (b && f.result && b.out == null) {
      b.result = f.result; // digested after the ids become seat ids (finishRecord): a replay of the record runs with those
      b.synthetic = !!f.result.synthetic;
      const out = {};
      for (const [pid, p] of Object.entries(f.result.perPlayer || {})) {
        const leaked = (p.leaked || []).filter((l) => l && l.counted !== false);
        out[pid] = { killed: p.killed | 0, total: p.total | 0, leaks: leaked.length, perfect: !!p.perfect };
      }
      b.out = out;
      if (rec.detail) rec.detail.fieldDone(f, b);
    }
    return res;
  };
  if (detail) rec.detail = installDetail(m, byField);

  const settle = m.settle;
  m.settle = function (...args) {
    const res = settle.apply(this, args);
    try { rec.rounds.push(roundRow(m, rec.detail)); } catch (e) { m.reportError?.('record round', e); }
    return res;
  };
  // a round left without a SETTLE when the next one starts (the Final Assault won: straight to the Hidden Core, bossRounds.js)
  const startRound = m.startRound;
  m.startRound = function (...args) {
    if (m.round >= 1 && (!rec.rounds.length || rec.rounds[rec.rounds.length - 1].r !== m.round)) {
      try { rec.rounds.push({ ...roundRow(m, rec.detail), noSettle: true }); } catch (e) { m.reportError?.('record round', e); }
    }
    return startRound.apply(this, args);
  };
  return rec;
}

/** Add `n` to `map.get(key)[reason]`. */
const addTo = (map, key, reason, n) => {
  const o = map.get(key) ?? {};
  o[reason] = (o[reason] ?? 0) + n;
  map.set(key, o);
};

/** A battle time in game seconds, to the hundredth (a 1/30 s tick count otherwise prints 16 digits). */
const gameSec = (t) => (Number.isFinite(t) ? Math.round(t * 100) / 100 : null);

/** The bounty coins a scheduled spawn or a leak carries (fields.js resultBounds reads spawns the same way). */
const spawnBounty = (s) => Math.max(Number(s?.bounty?.coins) || 0, Number(s?.mods?.bountyCoins) || 0);
const leakIsBounty = (l) => !!l && !!l.mods && (l.mods.bountyId != null || Number(l.mods.bountyCoins) > 0);

/**
 * A normal battle's bounty enemies: `total` scheduled, `killed` = not leaked and not left unspawned (an unspawned
 * entry carries no mods: one of a bounty spawn's keys counts). Null without one.
 */
function bountyCount(spec, res, pid) {
  const keys = new Set();
  let total = 0;
  for (const s of (spec && spec.spawns) || []) {
    if (!(spawnBounty(s) > 0)) continue;
    total += Math.max(1, Math.floor(Number(s.count) || 1));
    keys.add(s.enemyKey);
  }
  if (!total) return null;
  const pp = res.perPlayer && res.perPlayer[pid];
  let lost = ((pp && pp.leaked) || []).filter(leakIsBounty).length;
  lost += (res.unspawned || []).filter((u) => u && keys.has(u.enemyKey)).length;
  return { total, killed: Math.max(0, total - lost) };
}

/**
 * A 联防 battle's enemies by leaker and key: how many were handed in, how many the helpers killed (not among the
 * survivors unite.js uniteSurvivors bills: counted leaks of the field, unspawned entries), the bounty coins they carried.
 */
function uniteLeaks(sent, res) {
  const survived = new Map();
  const survive = (from, key) => survived.set(`${from}|${key}`, (survived.get(`${from}|${key}`) || 0) + 1);
  for (const pp of Object.values(res.perPlayer || {})) {
    for (const l of (pp && pp.leaked) || []) if (l && l.counted !== false && !l.uniteRuntime && l.sourcePlayerId) survive(l.sourcePlayerId, l.enemyKey);
  }
  for (const u of res.unspawned || []) if (u && u.sourcePlayerId) survive(u.sourcePlayerId, u.enemyKey);
  const groups = new Map();
  for (const l of sent) {
    const k = `${l.from}|${l.enemyKey}`;
    const g = groups.get(k) ?? { from: l.from, enemyKey: l.enemyKey, n: 0, killed: 0 };
    g.n++;
    if (l.bounty > 0) g.bounty = (g.bounty ?? 0) + l.bounty;
    groups.set(k, g);
  }
  for (const [k, g] of groups) g.killed = Math.max(0, g.n - (survived.get(k) || 0));
  return [...groups.values()];
}

/** A PRTS bot seat's stored roles (botPrtsMacro.js syncPrtsState), read only; null for every other seat. */
function prtsRoles(m, ps) {
  const st = ps.botStrategyState && ps.botStrategyState.prts;
  if (!st || typeof st !== 'object' || (!st.designatedRole && !st.role)) return null;
  return { designated: designatedPrtsRole(m, ps), effective: effectivePrtsRole(m, ps, { rawRole: st.role ?? null }) };
}

/**
 * Detail mode (header): the observers of the bot benchmark's extra fields. Like the rest of the recorder it draws no rng
 * and writes no match state; its seat wrappers are not enumerable (wrapSeat).
 * @param {any} m the Match @param {WeakMap<object, object>} byField field → its battle entry
 */
function installDetail(m, byField) {
  const fundsIn = new Map(); // seat → { reason: Funds } since its last round row
  const pendingBy = new Map(); // seat → { reason: Funds } waiting for the next round start
  const roles = new Map(); // seat → its PRTS roles, read at the round's first battle
  let rolesRound = -1;
  const sent = new WeakMap(); // 联防 battle entry → the enemies the leakers handed in

  /** A round start's pending Funds under the reasons they were earned with (any rest: 'pending'). */
  const payPending = (ps, n) => {
    let left = n;
    for (const [reason, v] of Object.entries(pendingBy.get(ps) ?? {})) {
      const take = Math.min(left, v);
      if (take > 0) addTo(fundsIn, ps, reason, take);
      left -= take;
    }
    pendingBy.delete(ps);
    if (left > 0) addTo(fundsIn, ps, 'pending', left);
  };
  for (const ps of m.players.values()) {
    const addFunds = ps.addFunds;
    wrapSeat(ps, 'addFunds', function (n, o) {
      const got = addFunds.call(this, n, o);
      if (this !== ps || !(got > 0)) return got;
      const reason = (o && o.reason) || 'other';
      if (reason === 'pending') payPending(ps, got);
      else addTo(fundsIn, ps, reason, got);
      return got;
    });
    const addPending = ps.addPendingFunds;
    wrapSeat(ps, 'addPendingFunds', function (n, o) {
      const got = addPending.call(this, n, o);
      if (this === ps && got > 0) addTo(pendingBy, ps, (o && o.reason) || 'other', got);
      return got;
    });
  }

  /** Battle time and end of the result the match used. */
  const putEnd = (b, res) => {
    b.time = gameSec(res.time);
    b.end = res.reason ?? null;
  };
  // a boss / hidden round's end: a field the server ran (FieldRunner) never reaches _fieldDone, so the results are read
  // as the match itself reads them (each once: the match's own resultOf, memoised for this call)
  const finishFinal = m._finishFinal;
  if (typeof finishFinal === 'function') {
    m._finishFinal = function (hidden, resultOf) {
      const live = this === m && m.phase === (hidden ? PHASE.HIDDEN_CORE : PHASE.FINAL_ASSAULT);
      const pool = m.bossPool;
      const won = live && pool ? (m._finalEnding ? m._finalEnding === 'cleared' : pool.hp <= 0) : null;
      const seen = new Map();
      const read = (f) => {
        if (!seen.has(f)) seen.set(f, resultOf(f));
        return seen.get(f);
      };
      const res = finishFinal.call(this, hidden, live ? read : resultOf);
      if (live && pool) {
        for (const [f, r] of seen) {
          const b = byField.get(f);
          if (!b || !r) continue;
          if (b.time == null) putEnd(b, r);
          const dmg = {};
          for (const [pid, pp] of Object.entries(r.perPlayer || {})) dmg[pid] = Math.round(Number(pp && pp.bossDamage) || 0);
          b.boss = { hp: pool.hp, max: pool.maxHp, won, dmg };
        }
      }
      return res;
    };
  }

  return {
    fieldMade(f, b) {
      if (rolesRound !== m.round) {
        rolesRound = m.round;
        roles.clear();
        for (const ps of m.players.values()) {
          const r = prtsRoles(m, ps);
          if (r) roles.set(ps, r);
        }
      }
      const plan = m.unitePlan;
      if (f.kind === 'unite' && plan && Array.isArray(plan.leaked)) {
        sent.set(b, plan.leaked.map((l) => ({ from: l.sourcePlayerId, enemyKey: l.enemyKey, bounty: (l.bounty && l.bounty.coins) || 0 })));
      }
    },
    fieldDone(f, b) {
      const res = f.result;
      putEnd(b, res);
      if (f.kind === 'normal') {
        for (const pid of Object.keys(b.out)) {
          const n = bountyCount(f.spec, res, pid);
          if (n) b.out[pid].bounties = n;
        }
      }
      if (f.kind === 'unite' && sent.has(b)) {
        b.uniteLeaks = uniteLeaks(sent.get(b), res);
        const paid = {};
        for (const [pid, pp] of Object.entries(res.perPlayer || {})) if (pp && pp.coins > 0) paid[pid] = pp.coins;
        b.paid = paid;
      }
    },
    seatRow(ps) {
      const bench = [], benchItems = [];
      for (const p of [...ps.hand, ...ps.temp]) {
        if (p && p.kind === 'chess') bench.push(p.id);
        else if (p && p.kind === 'item') benchItems.push(p.id);
      }
      const row = { fundsIn: fundsIn.get(ps) ?? {}, bench: bench.sort(), benchItems: benchItems.sort() };
      fundsIn.delete(ps);
      if (rolesRound === m.round && roles.has(ps)) row.role = roles.get(ps);
      return row;
    },
  };
}

/**
 * One SETTLE row: each seat's state after the round's LP loss (botbench's per-round row plus funds and bond ids).
 * @param {any} m @param {any} [detail] installDetail's hooks (detail mode): their fields go last in each seat's row
 */
function roundRow(m, detail = null) {
  const seats = {};
  for (const ps of m.order) {
    let value = 0, elites = 0, items = 0;
    const units = [];
    for (const p of ps.board.values()) {
      if (p.kind !== 'chess') continue;
      const golden = m.gd.isGolden(p.id);
      if (golden) elites++;
      value += m.gd.chessPrice(m.gd.baseIdOf(p.id)) * (golden ? m.gd.goldenCopies : 1);
      items += (p.items || []).length;
      units.push(p.id);
    }
    // rlbot #197 I5: the exact Stacks count and member count per alliance (not just its threshold tier), for the goal tracker
    const bonds = Object.entries(ps.bonds || {}).filter(([, b]) => b && b.active).map(([id, b]) => ({ id, tier: b.tier || 0, layers: b.layers || 0, count: b.count || 0 }));
    seats[ps.playerId] = {
      lp: ps.lp, alive: ps.alive, level: ps.shop.level, funds: ps.funds, deployed: ps.deployCount, value, elites, items,
      units: units.sort(), bonds, layers: ps.activatedLayers(), band: ps.bandId ?? null,
    };
    if (detail) Object.assign(seats[ps.playerId], detail.seatRow(ps));
  }
  return { r: m.round, ...(m.teamLp != null ? { teamLp: m.teamLp } : {}), seats };
}

/**
 * The finished record (settle.js finish): the match's own fields, the outcome, and the observations above — every
 * playerId replaced by its seat id. Null when the match did not record.
 * @param {any} m @param {any} summary the onEnd summary (results.js buildResult minus `t`)
 */
export function finishRecord(m, summary) {
  const rec = m._record;
  if (!rec) return null;
  // the round the match ended in: a final boss / hidden round finishes without a SETTLE, and a match can end mid-round
  if (m.round >= 1 && (!rec.rounds.length || rec.rounds[rec.rounds.length - 1].r !== m.round)) {
    try { rec.rounds.push({ ...roundRow(m, rec.detail), final: true }); } catch (e) { m.reportError?.('record round', e); }
  }
  const seatOf = new Map([...m.players.values()].map((ps) => [ps.playerId, `s${ps.seat}`]));
  const players = (summary && Array.isArray(summary.players) ? summary.players : []);
  const raw = {
    v: RECORD_VERSION,
    ...(rec.detail ? { detail: 1 } : {}),
    mode: m.mode, difficulty: m.difficulty, modeId: m.modeId,
    lobbyRules: m.lobbyRules ?? {},
    rules: m.rules ?? null,
    ...(m.awarded ? { awarded: { ...m.awarded } } : {}),
    ...(m.awardNotes ? { awardNotes: structuredClone(m.awardNotes) } : {}),
    cs: m.cs ?? null,
    seed: m.seed >>> 0,
    bossRound: m.gd.bossRound, hiddenRound: m.gd.hiddenRound ?? null,
    seats: [...m.players.values()].sort((a, b) => a.seat - b.seat).map((ps) => {
      const row = players.find((p) => p.playerId === ps.playerId);
      return {
        seat: `s${ps.seat}`, human: !ps.isBot, band: ps.bandId ?? null, roundsPassed: row ? row.roundsPassed : null,
        left: !!ps.left, autoplay: !!ps.autoplay, title: row?.title?.id ?? null, stats: row?.stats ?? null,
        ...(rec.setup?.get(ps.playerId) ? { setup: rec.setup.get(ps.playerId) } : {}),
        // (fork, GitHub #118) only for a player who set a public name and turned it on; every other seat stays anonymous
        ...(ps.publicName ? { name: ps.publicName } : {}),
      };
    }),
    result: summary ? { victory: !!summary.victory, reason: summary.reason ?? null, roundsPassed: summary.roundsPassed ?? 0, hiddenReached: !!summary.hiddenReached, hiddenCleared: !!summary.hiddenCleared, teamLp: summary.teamLp ?? null } : null,
    rounds: rec.rounds,
    actions: rec.actions,
    battles: rec.battles,
  };
  const anon = anonymize(raw, seatOf);
  for (const b of anon.battles) {
    if (b.result) b.digest = resultDigest(b.result).hash;
    delete b.result;
  }
  return anon;
}

/** A seat's setup (GitHub #104): its loadout, 潜能 / 练度, 补位 list and 自选 picks as the match accepted them; null when all are empty (bots). */
function seatSetup(ps) {
  const out = {};
  const put = (k, v) => { if (v && (Array.isArray(v) ? v.length : Object.keys(v).length)) out[k] = JSON.parse(JSON.stringify(v)); };
  put('loadout', ps.loadout);
  put('ops', ps.ops);
  put('notOwned', ps.standIns);
  put('diy', ps.diy);
  return Object.keys(out).length ? out : null;
}

/** A JSON copy of `value` with each playerId (`p_` + 10 hex, `ai_` + 8 hex: never part of other text) replaced. */
export function anonymize(value, seatOf) {
  let json = JSON.stringify(value);
  for (const [pid, seat] of seatOf) json = json.split(pid).join(seat);
  return JSON.parse(json);
}
