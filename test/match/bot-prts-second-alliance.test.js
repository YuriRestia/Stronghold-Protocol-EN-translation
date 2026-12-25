// PRTS second alliances chosen by value (server/match/botPrtsSecondAlliance.js; crew-docs/PRTS-playbook.md rows UV19 to
// UV27). The fixture is the share of each core's seats with a second alliance active at round 13 in 255 clean human
// games (the match records of playbook row UV26), checked against her own reading on a typical board of that core,
// never a list in her logic. Alliances by id; the English names (data/i18n/en.json) are in the comments only.
//
// Rebuilt 2026-12-20 on the records (it used to read a few players' answers): the old preferred-above-pointless test
// took Raid's stack sources out of the pool, which hid the fault the owner ruled on (UV22); here they stay in.
// UV29 (2026-12-20): stack effects are read at the stacks projected battle by battle to the boss round
// (server/match/botPrtsStackProjection.js); UV22 / UV23: the redeploy probe's comparison and its battle budget.
// UV30 (2026-12-20): the probe and its with/without pair run on the round's real battle (her field seed, wave and
// bounties, her layout planner's layout), read the same prep, for its own battle; the neighbour trait is projected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { FIELD, canPlace, placeClass, tileKey } from '../../server/match/board.js';
import { allianceRow } from '../../server/match/botPrtsAllianceTable.js';
import { scoreForesightSlot } from '../../server/match/botPrtsForesight.js';
import { buildPrtsRoundPlan, ownedBandSummary, prtsState } from '../../server/match/botPrtsMacro.js';
import { ANCHOR_POLICY, HYPER_POLICY } from '../../server/match/botPrtsPolicy.js';
import {
  PROBE_BATTLES_PER_PREP,
  prtsProbeBattles,
  prtsProbeBattlesRun,
  prtsRedeployProbe,
} from '../../server/match/botPrtsRedeploy.js';
import {
  prtsCenterpiece,
  prtsSecondAlliances,
  secondAllianceWorth,
} from '../../server/match/botPrtsSecondAlliance.js';
import {
  expectedRefund,
  refundOutcomes,
  skillCycle,
  skillCycleFacts,
  skillUptimeGain,
} from '../../server/match/botPrtsSkillUptime.js';
import { allianceGainFor, allianceReceived, defeatStackTraits, eventFunds, recurringSupply } from '../../server/match/botPrtsTraits.js';
import { runSteps } from '../../server/match/bot.js';
import { prtsArrangeSteps, prtsDefeatStackerPlan } from '../../server/match/botPrtsPlacement.js';
import { rehearsalCap, rehearsalOutcome, RehearsalScore } from '../../server/sim/rehearsal.js';
import { PRTS_UNIT_PROFILE_VERSION, prtsUnitRow } from '../../server/match/botPrtsUnitProfile.js';
import { buildNormalWave } from '../../server/match/waves.js';
import { DATA, makeMatch } from './harness.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// Share (%) of the core's seats with the second alliance active at round 13 (playbook UV26). Yan: Arcane, Agile,
// Investor, Foresight, Raid, Swift, Precision; Sargon: Precision, Swift, Agile, Marvel, Arcane, Raid; Kjerag: Agile,
// Swift, Investor, Foresight, Arcane, Precision, Marvel; Laterano: Agile, Precision, Foresight, Arcane, Swift; Victoria:
// Agile, Foresight, Arcane, Investor, Precision, Swift, Raid; Kazimierz: Raid, Resilient, Swift, Investor, Foresight,
// Precision; Ægir: Raid, Resilient, Arcane, Agile; Siracusa: Marvel, Swift, Arcane, Investor, Raid.
const RECORDS = Object.freeze({
  yanShip: { arcaneShip: 71, skillfulShip: 70, investShip: 67, visiShip: 39, raidShip: 6, swiftShip: 4, preciShip: 1 },
  sargonShip: { preciShip: 84, swiftShip: 59, skillfulShip: 24, miraShip: 16, arcaneShip: 4, raidShip: 3 },
  kjeragShip: {
    skillfulShip: 83, swiftShip: 56, investShip: 52, visiShip: 40, arcaneShip: 30, preciShip: 19, miraShip: 17,
  },
  lateranoShip: { skillfulShip: 84, preciShip: 75, visiShip: 65, arcaneShip: 30, swiftShip: 23 },
  victoriaShip: {
    skillfulShip: 67, visiShip: 38, arcaneShip: 30, investShip: 28, preciShip: 19, swiftShip: 7, raidShip: 3,
  },
  kazimierzShip: { raidShip: 95, indomShip: 58, swiftShip: 50, investShip: 41, visiShip: 26, preciShip: 25 },
  egirShip: { raidShip: 63, indomShip: 55, arcaneShip: 39, skillfulShip: 25 },
  siracusaShip: { miraShip: 85, swiftShip: 67, arcaneShip: 37, investShip: 37, raidShip: 13 },
});

// 50%+ pairings her honest reading does not reach on two of the three seeds (the brief's rule: the assertion is left
// out, not the formula bent). Each is reported with its reason and printed by the fixture test.
// Moved out by UV29 (2026-12-20, the stacks projected to the boss round): Sargon, Kjerag, Kazimierz and Siracusa with
// Swift, Kjerag with Agile, Kazimierz with Resilient.
const NOT_REACHED = Object.freeze({
  // the fixture's Kazimierz board starts at 0 stacks on round 10: its projection reaches about 50 by the boss round, so
  // the opening deploys fill the ATK cap (0.5 + 0.01 · L, under 8 × 0.2 below 110) and a jump adds no ATK; at the stacks
  // a Kazimierz board holds by then it does (the UV23 test below)
  'kazimierzShip+raidShip': 'from 0 stacks at round 10 the projection stays under 110, where the opening deploys fill the cap',
  // UV31 (2026-12-20) took Ægir and Kazimierz with Resilient out of this list: Resilient's redeploy is read for every
  // ground operator from the knock-outs of her real battle with the game's own redeploy time, its SP on a knock-out as
  // skill uptime, and the knock-out stack traits' stacks enter the projection
  // AN4 (2026-12-21) took Siracusa with Marvel (miraShip) out of this list: its free-refresh chain and refresh-stacking
  // core synergy now score clearly positive on all three seeds (12.4 / 20.6 / 20.6).
  // UV32 (2026-12-21): an unactivated economy alliance must pay back its activation cost after assembly delay; on this
  // round 10 anchor fixture with 0 Investor members owned and no fund-granting obtain traits, its repeat benefit does
  // not cover the two missing members and search cost (marked late)
  'yanShip+investShip': 'UV32 payback: at round 10 with 0 Investor members owned and 0 econFunds, repeat stacks do not repay activation cost',
  'kjeragShip+investShip': 'UV32 payback: at round 10 with 0 Investor members owned and 0 econFunds, repeat stacks do not repay activation cost',
});

const SEEDS = [777, 42, 1234];
// "Clearly positive": above three times the near-zero band, in buy-score points (a deals unit is 16 points)
const NEAR_ZERO = 0.5;
const CLEAR = 3 * NEAR_ZERO;
const ROUND = 10;

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

/** First free legal board tile for a chess (reading order), or null. */
function freeTile(m, ps, chessId) {
  const pos = placeClass(ps, m.gd.chess(chessId));
  const map = ps.deployMap();
  for (let r = FIELD.r1; r >= FIELD.r0; r--) {
    for (let c = FIELD.c0; c <= FIELD.c1; c++) {
      if (!ps.board.has(tileKey(r, c)) && canPlace(map, pos, r, c)) return [r, c];
    }
  }
  return null;
}

/**
 * A co-op ABYSS match of PRTS seats (real sim battles: the redeploy probe needs them) at round 10 with that round's wave,
 * nothing banned, seat 0 emptied and given a typical board of `core`: its members by measured deals, as many as its top
 * threshold that fits the board, placed on the board (so the core is active and its stack sources read).
 */
function seat(seed, core = null, { role = 'anchor', data = undefined } = {}) {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: false, seed, seats: botSeats(4), botStrategy: 'prts', data });
  h.start();
  h.toPrep(1);
  const m = h.m;
  const gd = m.gd;
  const p0 = m.order[0];
  m.round = ROUND;
  m.disabledBonds = [];
  m.wave = buildNormalWave(gd, m.rngWaves, m.factions, ROUND);
  for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
    if (q?.kind === 'chess') p0.sell(q.uid);
    else if (q?.kind === 'item') p0.destroy(q.uid);
  }
  p0.shop.level = 5;
  p0.botStrategyState = { prts: { role, foresight: true } };
  if (core) {
    const top = Math.max(...gd.bond(core).thresholds.filter((t) => t <= 8));
    const members = gd.bond(core).members
      .filter((id) => !gd.chess(id)?.isGolden && !gd.chess(id)?.diyFor)
      .map((id) => ({ id, deals: prtsUnitRow(gd, id, { round: ROUND })?.jobs?.deals || 0 }))
      .sort((a, b) => (b.deals - a.deals) || (a.id < b.id ? -1 : 1))
      .slice(0, top);
    for (const { id } of members) {
      const piece = p0.newPiece('chess', id, { poolCopies: 0 });
      const at = freeTile(m, p0, id);
      if (at) p0.board.set(tileKey(at[0], at[1]), piece);
      else p0.hand[p0.hand.findIndex((x) => x == null)] = piece;
    }
    p0.recompute();
  }
  return { h, m, gd, p0 };
}

const worthOf = (read, id) => read.ranked.find((o) => o.id === id)?.worth ?? null;

/** A constructed skill cycle (botPrtsUnitProfile.js skillCycleOf's cell): a 30 SP, 10 s timed skill on 1 SP a second. */
const CYCLE = Object.freeze({
  kind: 'duration', spType: 'time', cost: 30, charges: 1, manual: 0, castAttack: 0,
  dur: 10, spRate: 1, atkRate: 1, uptime: 0.25, casts: 2,
});

/**
 * UV28 tests: the committed table read as the current version with the constructed cycle on every row, and each row's
 * damage split in and out of skill around its measured average at that cycle's uptime (0.25): `gap` true, 2.5× the
 * average in skill and 0.5× out of it (0.25 × 2.5 + 0.75 × 0.5 = 1); false, flat (the same in and out). Every other
 * cell stays as measured.
 */
function cycleData(gap) {
  const t = DATA['prts-unit-profiles'];
  const added = ['skillCycle', 'hpsInSkill', 'hpsOutSkill'].filter((c) => !t.cols.includes(c));
  const cols = [...t.cols, ...added];
  const at = Object.fromEntries(cols.map((c, i) => [c, i]));
  const rows = t.rows.map((r) => {
    const x = [...r, ...added.map(() => null)];
    const dps = Number(x[at.dps]) || 0;
    x[at.dpsInSkill] = gap ? dps * 2.5 : dps;
    x[at.dpsOutSkill] = gap ? dps * 0.5 : dps;
    x[at.skillCycle] = { ...CYCLE };
    x[at.hpsInSkill] = 0;
    x[at.hpsOutSkill] = 0;
    return x;
  });
  return { ...DATA, 'prts-unit-profiles': { ...t, version: PRTS_UNIT_PROFILE_VERSION, cols, rows } };
}
const GAP_DATA = cycleData(true);
const FLAT_DATA = cycleData(false);

/**
 * The committed table read as version 10 (before UV28): the skill cycle and the healing split columns taken out, every
 * other cell as measured. The UV28 fallback tests read it, whichever version is committed.
 */
function v10Data() {
  const t = DATA['prts-unit-profiles'];
  const drop = new Set(['skillCycle', 'hpsInSkill', 'hpsOutSkill']);
  const keep = t.cols.map((c, i) => [c, i]).filter(([c]) => !drop.has(c));
  const rows = t.rows.map((r) => keep.map(([, i]) => r[i]));
  return { ...DATA, 'prts-unit-profiles': { ...t, version: 10, cols: keep.map(([c]) => c), rows } };
}
const V10_DATA = v10Data();

/** Swift's reading for core `core` on seed `seed` with `data`, Swift's stacks at `layers` (null: as projected). */
function swiftRead(seed, core, data, layers = null) {
  const { m, p0 } = seat(seed, core, { data });
  try {
    if (layers != null) p0.layers.swiftShip = layers;
    const r = prtsSecondAlliances(m, p0, core);
    return { r, swift: r.ranked.find((o) => o.id === 'swiftShip') || null };
  } finally {
    m.dispose();
  }
}

/** Her reading of every core on every seed (one match per core and seed). */
const readings = new Map();
function readingsFor(seed) {
  if (readings.has(seed)) return readings.get(seed);
  const out = {};
  for (const core of Object.keys(RECORDS)) {
    const { m, p0 } = seat(seed, core);
    try {
      out[core] = prtsSecondAlliances(m, p0, core);
    } finally {
      m.dispose();
    }
  }
  readings.set(seed, out);
  return out;
}

test('PRTS second alliance: every pairing at 50% or more of the records scores clearly positive on two seeds', (t) => {
  for (const [core, shares] of Object.entries(RECORDS)) {
    for (const [id, share] of Object.entries(shares)) {
      if (share < 50) continue;
      const worths = SEEDS.map((s) => worthOf(readingsFor(s)[core], id) ?? 0);
      const key = `${core}+${id}`;
      t.diagnostic(`${key} (${share}%): ${worths.map((w) => w.toFixed(1)).join(' / ')}${NOT_REACHED[key] ? ` (not reached: ${NOT_REACHED[key]})` : ''}`);
      if (NOT_REACHED[key]) continue;
      const clear = worths.filter((w) => w > CLEAR).length;
      assert.ok(clear >= 2, `${key} (${share}%) clearly positive on two seeds: ${worths.join(', ')}`);
    }
  }
});

test('PRTS second alliance: a pairing at 6% or less of the records is at or near zero and never picked', () => {
  // with Raid's stack sources left in the pool (its in-battle stack makers can reach its 50-stack milestone)
  const low = [['sargonShip', 'raidShip'], ['victoriaShip', 'raidShip'], ['sargonShip', 'arcaneShip']];
  for (const seed of SEEDS) {
    const r = readingsFor(seed);
    for (const [core, id] of low) {
      const w = worthOf(r[core], id) ?? 0;
      assert.ok(w <= NEAR_ZERO, `seed ${seed} ${core} + ${id}: worth ${w} at or near zero`);
      assert.ok(!r[core].picked.includes(id), `seed ${seed} ${core} + ${id} not picked`);
    }
    // Yan with Raid: its one Raid member's landing buff (a member of both) gives a little, so the band is not met
    // (reported); it is never picked and stays below every pairing the records show at 50% or more
    const yan = r.yanShip;
    const raid = worthOf(yan, 'raidShip') ?? 0;
    assert.ok(!yan.picked.includes('raidShip'), `seed ${seed} Yan + Raid not picked`);
    for (const [id, share] of Object.entries(RECORDS.yanShip)) {
      if (share >= 50 && !NOT_REACHED[`yanShip+${id}`]) {
        assert.ok(worthOf(yan, id) > raid, `seed ${seed} Yan: ${id} above Raid (${raid})`);
      }
    }
  }
});

test('PRTS second alliance: Sargon reads Precision above Agile, and Swift above Agile once Swift can be stacked', () => {
  for (const seed of SEEDS) {
    const r = readingsFor(seed).sargonShip;
    assert.ok(worthOf(r, 'preciShip') > worthOf(r, 'skillfulShip'), `seed ${seed}: Precision above Agile`);
    // the core already gives attack speed at face value, so more of it is discounted
    assert.ok(r.centerpiece.supply.aspd > 0, 'Sargon gives attack speed');
  }
  const { m, p0 } = seat(777, 'sargonShip');
  try {
    // Swift at its milestone (data/bonds.json power_bond_stack_cnt 40): its SP on skill end reaches every operator
    p0.layers.swiftShip = m.gd.bond('swiftShip').bb.power_bond_stack_cnt;
    const r = prtsSecondAlliances(m, p0, 'sargonShip');
    assert.ok(worthOf(r, 'swiftShip') > worthOf(r, 'skillfulShip'),
      `stackable Swift ${worthOf(r, 'swiftShip')} above Agile ${worthOf(r, 'skillfulShip')}`);
  } finally {
    m.dispose();
  }
});

// ---- UV28: SP refunded on skill end as skill uptime (server/match/botPrtsSkillUptime.js) ----------------------------

/** Constructed cycle facts (skillCycleFacts' shape) around a 30 SP, 10 s timed skill on 1 SP a second. */
const facts = (o = {}) => ({
  kind: 'duration', cost: 30, charges: 1, manual: false, castAttack: false, dur: 10, spRate: 1, atkRate: 1,
  dps: 100, dpsIn: 250, dpsOut: 50, perCast: 0, hps: 0, hpsIn: 0, hpsOut: 0, ...o,
});
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);

test('PRTS skill uptime: no refund adds nothing, a refund of the cost reaches the ceiling (UV28)', () => {
  const f = facts();
  const none = skillUptimeGain(f, []);
  assert.equal(none.damage, 0);
  assert.deepEqual(none.uptime, [0.25, 0.25], 'cycle 10 s in skill + 30 s charge');
  // the whole cost back on every end: the skill is up all the time (skills.js: no SP while it runs, so 10 s of 10 s)
  const full = skillUptimeGain(f, [{ p: 1, sp: 30 }]);
  close(full.uptime[1], 1, 'uptime at its ceiling');
  close(full.damage, (0.75 * 200) / 100, '(1 − 0.25) × (250 − 50) over 100');
  // SP above the cost is lost (gainSp stops at a full charge): more than the cost changes nothing
  assert.deepEqual(skillUptimeGain(f, [{ p: 1, sp: 99 }]), { ...full, refund: 30 });
  // a chance: the expected charge shortens by p × SP (renewal: 10 / (10 + 30 − 0.5 × 12))
  close(skillCycle(f, [{ p: 0.5, sp: 12 }]).uptime, 10 / 34, 'half a 12 SP refund');
  // two rolls of one skill end (a member at the milestone), each capped together at the cost
  close(expectedRefund([{ p: 0.5, sp: 12 }, { p: 0.5, sp: 15 }], 20), 0.25 * 12 + 0.25 * 15 + 0.25 * 20, 'E[min(Σ, cost)]');
  close(refundOutcomes([{ p: 0.5, sp: 12 }, { p: 0.5, sp: 15 }], 20).reduce((s, o) => s + o.prob, 0), 1, 'outcomes sum to 1');
});

test('PRTS skill uptime: what the sim does not refund adds nothing, and each kind keeps its rules (UV28)', () => {
  const roll = [{ p: 1, sp: 30 }];
  // passive (no SP), toggle (ends only on death, never refunded), no SP cost (never recharges), no measured charge
  for (const o of [{ kind: 'passive' }, { kind: 'toggle' }, { cost: 0 }, { spRate: 0 }, { dur: 0 }]) {
    assert.equal(skillUptimeGain(facts(o), roll).damage, 0, JSON.stringify(o));
  }
  assert.equal(skillUptimeGain(null, roll), null, 'no facts: the caller keeps its reading without the model');
  // a skill that deals less in skill than out of it gains no damage from more uptime
  assert.equal(skillUptimeGain(facts({ dpsIn: 20, dpsOut: 120 }), roll).damage, 0);
  // an official MANUAL skill: its automatic casts wait AUTO_OP_COOLDOWN (3 s) after the last (skills.js opReadyAt)
  close(skillCycle(facts({ manual: true, dur: 1 }), roll).uptime, 1 / 3, 'a 1 s manual skill is up a third at most');
  // ammo: timed like a duration, on its measured seconds per cast
  close(skillCycle(facts({ kind: 'ammo', dur: 6 }), []).uptime, 6 / 36, 'ammo on its seconds per cast');
  // a cast skill (instant / charges): extra casts × damage per cast, less the attack the cast takes the place of; its
  // casts wait one attack interval at least (activate nextCastAt, GitHub #298)
  for (const kind of ['instant', 'charges']) {
    const f = facts({ kind, cost: 10, dur: 0, atkRate: 1, castAttack: true, perCast: 300, dps: 80, dpsOut: 50 });
    const g = skillUptimeGain(f, [{ p: 1, sp: 10 }]);
    close(g.damage, ((1 - 0.1) * (300 - 50)) / 80, `${kind}: 0.1 → 1 cast a second`);
    close(g.casts, 9, `${kind}: ten times the casts`);
  }
  // an attack-SP skill reads its measured SP per second (the attacks off the skill), the same maths
  close(skillCycle(facts({ spType: 'attack', spRate: 0.5 }), []).uptime, 10 / 70, 'attack SP at 0.5 a second');
});

test('PRTS second alliance: high in-skill carriers make Swift worth more than flat ones; the receivers follow the milestone (UV28)', () => {
  const ms = DATA.bonds.swiftShip.bb.power_bond_stack_cnt;
  const gap = swiftRead(777, 'sargonShip', GAP_DATA, ms);
  const flat = swiftRead(777, 'sargonShip', FLAT_DATA, ms);
  assert.ok(gap.swift.parts.spUptime > 0 && gap.swift.parts.spCasts === 0, 'read on the measured cycle');
  assert.ok(gap.swift.worth > CLEAR, `gap carriers: Swift clearly positive (${gap.swift.worth})`);
  assert.ok(gap.swift.worth > flat.swift.worth, `gap ${gap.swift.worth} above flat ${flat.swift.worth}`);
  // once stackable, Swift above Agile on the uptime reading too
  assert.ok(gap.swift.worth > worthOf(gap.r, 'skillfulShip'), 'Swift above Agile');
  // below the milestone only Swift's members are reached; at it, every unit of the board
  const low = swiftRead(777, 'sargonShip', GAP_DATA, 0);
  assert.ok(low.swift.parts.spUptime < gap.swift.parts.spUptime,
    `members only below ${ms} (${low.swift.parts.spUptime}), every unit at it (${gap.swift.parts.spUptime})`);
});

test('PRTS second alliance: pure healer with hpsInSkill > hpsOutSkill earns positive sp worth from refund uptime (UV28)', () => {
  const t = DATA['prts-unit-profiles'];
  const at = Object.fromEntries(t.cols.map((c, i) => [c, i]));
  const rows = t.rows.map((r) => {
    const x = [...r];
    x[at.dps] = 0;
    x[at.dpsInSkill] = 0;
    x[at.dpsOutSkill] = 0;
    x[at.hps] = 100;
    x[at.hpsInSkill] = 250;
    x[at.hpsOutSkill] = 50;
    x[at.jobs] = { ...(x[at.jobs] || {}), deals: 0, heals: 100 };
    x[at.skillCycle] = { ...CYCLE };
    return x;
  });
  const healerData = { ...DATA, 'prts-unit-profiles': { ...t, version: PRTS_UNIT_PROFILE_VERSION, rows } };
  const ms = DATA.bonds.swiftShip.bb.power_bond_stack_cnt;
  const read = swiftRead(777, 'sargonShip', healerData, ms);
  assert.ok(read.swift.parts.spUptime > 0, 'healer read on its measured skill cycle');
  assert.ok(read.swift.parts.heal > 0, `pure healer earns positive heal uptime worth (${read.swift.parts.heal})`);
  assert.ok(read.swift.kinds.sp > 0, `heal uptime contributes to sp kind worth (${read.swift.kinds.sp})`);
});

test('PRTS second alliance: aspd alliance scores higher on attack-SP carriers than time-SP carriers (UV28)', () => {
  const aspdData = (spType) => {
    const t = DATA['prts-unit-profiles'];
    const at = Object.fromEntries(t.cols.map((c, i) => [c, i]));
    const rows = t.rows.map((r) => {
      const x = [...r];
      const dps = Number(x[at.dps]) || 0;
      x[at.dpsInSkill] = dps * 2.5;
      x[at.dpsOutSkill] = dps * 0.5;
      x[at.skillCycle] = { ...CYCLE, spType };
      return x;
    });
    return { ...DATA, 'prts-unit-profiles': { ...t, version: PRTS_UNIT_PROFILE_VERSION, rows } };
  };
  const readAgile = (spType) => {
    const { m, p0 } = seat(777, 'yanShip', { data: aspdData(spType) });
    try {
      const r = prtsSecondAlliances(m, p0, 'yanShip');
      return r.ranked.find((o) => o.id === 'skillfulShip') || null;
    } finally {
      m.dispose();
    }
  };
  const atk = readAgile('attack');
  const time = readAgile('time');
  assert.ok(atk && time, 'Agile candidate evaluated under both SP types');
  assert.ok(atk.parts.damage > time.parts.damage,
    `attack-SP damage gain (${atk.parts.damage}) above time-SP (${time.parts.damage})`);
  assert.ok(atk.worth > time.worth,
    `attack-SP worth (${atk.worth}) strictly above time-SP (${time.worth})`);
});

test('PRTS skill uptime: duration fallback from rec.skill.duration restores timed heal gain (UV28 fix #1)', () => {
  const row = {
    skillCycle: { ...CYCLE, dur: null },
    dps: 0, dpsInSkill: 0, dpsOutSkill: 0, skillDmgPerCast: 0,
    hps: 100, hpsInSkill: 250, hpsOutSkill: 50,
  };
  const withoutRec = skillCycleFacts(row);
  assert.equal(withoutRec.dur, 0, 'without rec, dur stays 0');
  assert.equal(skillUptimeGain(withoutRec, [{ p: 1, sp: 30 }]).heal, 0, 'dur 0 still yields no heal gain');
  const withRec = skillCycleFacts(row, { skill: { duration: 10 } });
  assert.equal(withRec.dur, 10, 'duration skill falls back to rec.skill.duration');
  const g = skillUptimeGain(withRec, [{ p: 1, sp: 30 }]);
  assert.ok(g.heal > 0, `restored duration yields positive heal gain (${g.heal})`);
  close(g.heal, (0.75 * 200) / (0.25 * 250 + 0.75 * 50), 'steady-state timed heal gain');
});

test('PRTS skill uptime: steady-state baseDps avoids initialSp dilution (UV28 fix #2)', () => {
  // Steady-state baseDps = 0.25 * 250 + 0.75 * 50 = 100; inflated f.dps = 180 (e.g. high initialSp)
  const f = facts({ dps: 180, dpsIn: 250, dpsOut: 50 });
  const g = skillUptimeGain(f, [{ p: 1, sp: 30 }]);
  const expected = (0.75 * (250 - 50)) / 100;
  close(g.damage, expected, 'uses steady-state baseDps instead of inflated f.dps');
  assert.ok(g.damage > (0.75 * (250 - 50)) / 180, 'strictly larger than initialSp-diluted denominator');
});

test('PRTS skill uptime & second alliance: charge healers earn heal and non-DPS support earns utility (UV28 fix #3b)', () => {
  const chargeHealer = facts({
    kind: 'charges', cost: 10, dur: 0, atkRate: 1,
    dps: 0, dpsIn: 0, dpsOut: 0, perCast: 0,
    hps: 100, hpsIn: 220, hpsOut: 40,
  });
  const hg = skillUptimeGain(chargeHealer, [{ p: 1, sp: 10 }]);
  assert.ok(hg.heal > 0, `charge healer gains positive heal (${hg.heal})`);
  close(hg.heal, hg.casts * ((100 - 40) / 100), 'charge heal scales by skill heal share');
  assert.equal(hg.utility, hg.casts, 'cast skill utility equals extra casts');

  const t = DATA['prts-unit-profiles'];
  const at = Object.fromEntries(t.cols.map((c, i) => [c, i]));
  const rows = t.rows.map((r) => {
    const x = [...r];
    x[at.dps] = 0;
    x[at.dpsInSkill] = 0;
    x[at.dpsOutSkill] = 0;
    x[at.hps] = 0;
    x[at.hpsInSkill] = 0;
    x[at.hpsOutSkill] = 0;
    x[at.jobs] = { ...(x[at.jobs] || {}), deals: 0, heals: 0, support: 1, control: 0 };
    x[at.skillCycle] = { ...CYCLE };
    return x;
  });
  const supData = { ...DATA, 'prts-unit-profiles': { ...t, version: PRTS_UNIT_PROFILE_VERSION, rows } };
  const ms = DATA.bonds.swiftShip.bb.power_bond_stack_cnt;
  const read = swiftRead(777, 'sargonShip', supData, ms);
  assert.ok((read.swift.parts.utility || 0) > 0, `support unit earns positive utility (${read.swift.parts.utility})`);
  assert.ok((read.swift.kinds.sp || 0) > 0, `utility contributes to kinds.sp (${read.swift.kinds.sp})`);
});

test('PRTS second alliance: a table without the skill cycle keeps the extra-casts reading (UV28 fallback)', () => {
  // rebuilt 2026-12-20 with the same intent: the committed table is version 11 now, so the table without the cycle is
  // constructed (V10_DATA) rather than read from the commit
  const now = swiftRead(777, 'sargonShip', V10_DATA, DATA.bonds.swiftShip.bb.power_bond_stack_cnt);
  assert.equal(now.swift.parts.spUptime, 0, 'no unit read on a cycle');
  assert.ok(now.swift.parts.spCasts > 0, 'the reading before UV28');
  assert.equal(now.swift.parts.heal || 0, 0, 'fallback reading adds no heal worth');
  assert.ok(now.swift.worth > worthOf(now.r, 'skillfulShip'), 'stackable Swift above Agile as before');
  // the same state on the cycle table twice gives the same list
  const a = swiftRead(42, 'sargonShip', GAP_DATA, 20);
  const b = swiftRead(42, 'sargonShip', GAP_DATA, 20);
  assert.deepEqual(b.r.ranked, a.r.ranked);
  assert.deepEqual(b.r.picked, a.r.picked);
});

test('PRTS traits: a Swift member\'s received multiplier carries its uptime; non-members only at the milestone (UV28)', () => {
  const bb = DATA.bonds.swiftShip.bb;
  const run = (data, layers) => {
    const { m, gd, p0 } = seat(777, null, { data });
    try {
      // two Swift members (its first threshold) and one operator of no Swift, on the board
      const pool = (pred) => gd.bond('swiftShip').members.concat(Object.keys(DATA.chess))
        .filter((id, i, a) => a.indexOf(id) === i && gd.chess(id) && !gd.chess(id).isGolden && !gd.chess(id).isHidden
          && !gd.chess(id).diyFor && !gd.chess(id).isDiy && gd.chess(id).visible !== false)
        .filter(pred).sort();
      const members = pool((id) => gd.chess(id)?.bonds?.includes('swiftShip')).slice(0, 2);
      const other = pool((id) => gd.chess(id)?.chessType !== 'TOKEN' && !(gd.chess(id)?.bonds || []).includes('swiftShip')
        && (gd.chess(id)?.bonds || []).length > 0)[0];
      for (const id of [...members, other]) {
        const at = freeTile(m, p0, id);
        p0.board.set(tileKey(at[0], at[1]), p0.newPiece('chess', id, { poolCopies: 0 }));
      }
      p0.recompute();
      p0.layers.swiftShip = layers;
      const ctx = { gd };
      return {
        member: allianceReceived(m, p0, ctx, members[0], 'swiftShip').parts.spMul,
        other: allianceReceived(m, p0, ctx, other, 'swiftShip').parts.spMul,
        gain: allianceGainFor(m, p0, ctx, members[0], 'swiftShip').damageMul,
      };
    } finally {
      m.dispose();
    }
  };
  const low = run(GAP_DATA, 0);
  const high = run(GAP_DATA, bb.power_bond_stack_cnt);
  assert.ok(low.member > 1, `a member's uptime below the milestone (${low.member})`);
  assert.equal(low.other, 1, 'a non-member gets nothing below the milestone');
  assert.ok(high.other > 1, `every operator at the milestone (${high.other})`);
  assert.ok(high.member > low.member, 'a member rolls both at the milestone');
  assert.ok(low.gain > 1, 'the member worth reads it (allianceGainFor damageMul)');
  // a table without the cycle (constructed: the committed one is version 11 since 2026-12-20): the refund stays not
  // valued, as before
  const before = run(V10_DATA, bb.power_bond_stack_cnt);
  assert.equal(before.member, 1);
  assert.equal(before.other, 1);
});

test('PRTS second alliance: a redeploy is a deploy (UV23)', () => {
  const { m, gd, p0 } = seat(777, 'kazimierzShip');
  try {
    // a stack trait on deploy reads by deploys × gain (one deploy a battle unless something redeploys), not at its cap
    const lit = { gd, owned: { bases: new Set(), counts: new Map([['kazimierzShip', 99]]) } };
    for (const id of gd.bond('kazimierzShip').members) {
      const rec = gd.chess(id);
      for (const g of (rec?.garrisonIds || []).map((x) => gd.garrison(x))) {
        if (g?.bbStr?.key !== 'act2autochess_gar_event_onstart' || !g.bb?.max_add_count_per_battle) continue;
        const gain = recurringSupply(m, p0, lit, rec).get('kazimierzShip') || 0;
        if (!(rec.bonds.includes('kazimierzShip'))) continue;
        assert.ok(gain <= g.bb.bond_add_count + 1e-9, `${id}: ${gain} at one deploy, not the cap ${g.bb.max_add_count_per_battle}`);
      }
    }
    // a redeploying candidate's deploy benefit comes from measured redeploys on her board
    const r = prtsSecondAlliances(m, p0, 'kazimierzShip');
    for (const o of r.ranked) {
      if ((o.kinds.deploy || 0) > 0) assert.ok(o.parts.redeploys > 0, `${o.id}: deploy benefit with measured redeploys`);
    }
    assert.ok(r.ranked.some((o) => (o.kinds.deploy || 0) > 0 || o.parts.displaced?.deploy), 'a redeploy benefit is read');
  } finally {
    m.dispose();
  }
});

test('PRTS second alliance: an anchor ranks economy after the combat alliances its carriers use; a hyper may not', () => {
  for (const seed of SEEDS) {
    for (const [core, r] of Object.entries(readingsFor(seed))) {
      const lastCombat = r.ranked.reduce((i, o, j) => (!o.economy && o.worth > 0 && o.parts.damage + o.parts.link > 0 ? j : i), -1);
      r.ranked.forEach((o, j) => {
        if (o.economy) assert.ok(j > lastCombat, `seed ${seed} ${core}: economy ${o.id} after every combat candidate`);
      });
    }
  }
  // the same seat as a hyper counts the payout over the preps left (UV24): Foresight is worth more there
  const a = seat(42, 'kjeragShip');
  const b = seat(42, 'kjeragShip', { role: 'hyper' });
  try {
    const anchor = prtsSecondAlliances(a.m, a.p0, 'kjeragShip').ranked.find((o) => o.id === 'visiShip');
    const hyper = prtsSecondAlliances(b.m, b.p0, 'kjeragShip').ranked.find((o) => o.id === 'visiShip');
    assert.ok(anchor && hyper && hyper.kinds.economy > anchor.kinds.economy, 'a hyper counts the economy over the preps left');
  } finally {
    a.m.dispose();
    b.m.dispose();
  }
});

test('PRTS second alliance: Foresight\'s stack-gated step is read with its 2 members (UV27)', () => {
  const { m, gd, p0 } = seat(777, 'lateranoShip');
  try {
    const cp = prtsCenterpiece(m, p0, 'lateranoShip');
    const first = gd.bond('visiShip').thresholds[0];
    p0.stats.buys = 2 * (ROUND - 1);
    const before = secondAllianceWorth(m, p0, cp, 'visiShip', { slots: 2 }).best;
    // its stacks at the milestone that takes the discount off every operator's price (bb.layer2)
    p0.layers.visiShip = gd.bond('visiShip').bb.layer2;
    const after = secondAllianceWorth(m, p0, cp, 'visiShip', { slots: 2 }).best;
    assert.equal(after.tier, 1);
    assert.equal(after.bridges.length + after.members.length, first, 'the step needs no more members');
    assert.ok(after.kinds.economy > before.kinds.economy, `the discount counts: ${before.kinds.economy} -> ${after.kinds.economy}`);
  } finally {
    m.dispose();
  }
});

test('PRTS second alliance: a pivot follows the reading, and a pick she has not bought into keeps no place (UV25)', () => {
  const { m, p0 } = seat(777, 'kjeragShip');
  try {
    const plain = prtsSecondAlliances(m, p0, 'kjeragShip');
    // last round's list held the lowest positive candidate; she owns none of its outsiders, so nothing holds it
    const low = plain.ranked.filter((o) => o.worth > 0).at(-1)?.id;
    const held = prtsSecondAlliances(m, p0, 'kjeragShip', { prev: [low] });
    assert.deepEqual(held.picked, plain.picked, 'no margin without owned outsiders');
    // the round plan rebuilds the list each prep: an old second alliance the reading drops loses its priority
    prtsState(p0).focus = 'kjeragShip';
    prtsState(p0).seconds = ['steadShip'];
    const plan = buildPrtsRoundPlan(m, p0);
    const st = prtsState(p0);
    if (!st.seconds.includes('steadShip')) {
      assert.ok(!(plan?.plan?.bonds || []).some((b) => b.id === 'steadShip'), 'the dropped alliance is not planned');
    }
  } finally {
    m.dispose();
  }
});

test('PRTS second alliance: the same state gives the same list', () => {
  const runs = [0, 1].map(() => {
    const { m, p0 } = seat(777, 'kjeragShip');
    try {
      p0.layers.kjeragShip = 30;
      const a = prtsSecondAlliances(m, p0, 'kjeragShip');
      const b = prtsSecondAlliances(m, p0, 'kjeragShip');
      assert.deepEqual(b.ranked, a.ranked, 'two reads of one state');
      assert.deepEqual(b.picked, a.picked);
      return { ranked: a.ranked, picked: a.picked };
    } finally {
      m.dispose();
    }
  });
  assert.deepEqual(runs[1], runs[0], 'two matches of one seed');
});

test('PRTS second alliance: a banned alliance is never read or chosen', () => {
  const { m, p0 } = seat(777, 'kjeragShip');
  try {
    const before = prtsSecondAlliances(m, p0, 'kjeragShip');
    assert.ok(before.picked.length > 0, 'something is picked unbanned');
    const banned = before.picked[0];
    m.disabledBonds = [banned];
    const after = prtsSecondAlliances(m, p0, 'kjeragShip');
    assert.ok(!after.ranked.some((o) => o.id === banned), `${banned} is not read`);
    assert.ok(!after.picked.includes(banned), `${banned} is not picked`);
    // the round plan and the sync drop it too
    prtsState(p0).seconds = [banned];
    buildPrtsRoundPlan(m, p0);
    assert.ok(!prtsState(p0).seconds.includes(banned));
  } finally {
    m.dispose();
  }
});

test('PRTS second alliance: the round plan keeps the list, the first as `second`, each at priority 2, and a trace line', () => {
  const { m, p0 } = seat(777, null);
  try {
    m.round = 6;
    const lines = [];
    m.onBotTrace = () => {};
    m.recordBotTrace = (ps, e) => {
      if (ps === p0) lines.push(e);
    };
    const plan = buildPrtsRoundPlan(m, p0);
    const st = prtsState(p0);
    assert.ok(Array.isArray(st.seconds));
    assert.equal(st.second, st.seconds[0] ?? null);
    const second = lines.find((e) => e.stage === 'SECOND');
    assert.ok(second && /core /.test(second.reason), `trace: ${JSON.stringify(second)}`);
    const focusOwned = st.focus ? p0.allChess().filter((p) => (m.gd.chess(p.id)?.bonds || []).includes(st.focus)).length : 0;
    const planned = (plan?.plan?.bonds || []).filter((b) => b.priority === 2).map((b) => b.id);
    if (focusOwned >= 3) assert.deepEqual(planned, st.seconds);
    else assert.deepEqual(planned, []);
  } finally {
    m.dispose();
  }
});

// ---- UV29: an alliance is an investment; UV23 at the projected stacks; UV22 measured --------------------------------

test('PRTS second alliance: Kjerag reads Agile clearly positive and above Raid on three seeds (UV29)', () => {
  for (const seed of SEEDS) {
    const r = readingsFor(seed).kjeragShip;
    const agile = r.ranked.find((o) => o.id === 'skillfulShip');
    const raid = worthOf(r, 'raidShip') ?? 0;
    assert.ok(agile && agile.worth > CLEAR, `seed ${seed}: Agile clearly positive (${agile?.worth})`);
    assert.ok(agile.worth > raid, `seed ${seed}: Agile ${agile.worth} above Raid ${raid}`);
    // read at the stacks projected to the boss round, not at the stacks held now (the fixture's board starts at 0)
    assert.ok(agile.boss > agile.layers && agile.layers > 0, `seed ${seed}: projected ${agile.layers} on average, ${agile.boss} by the boss`);
  }
});

test('PRTS second alliance: Swift reaches its milestone with its stack sources, then pays on uptime (UV29, UV28)', () => {
  const ms = DATA.bonds.swiftShip.bb.power_bond_stack_cnt;
  // seeds 42 and 1234 field Swift with two of its stack sources for Sargon (seed 777's pool reads a weaker option)
  for (const seed of [42, 1234]) {
    for (const data of [GAP_DATA, undefined]) {
      const { swift } = swiftRead(seed, 'sargonShip', data);
      assert.ok(swift && swift.boss >= ms, `seed ${seed}: Swift projected past ${ms} by the boss round (${swift?.boss})`);
      assert.ok(swift.worth > CLEAR, `seed ${seed}: Swift clearly positive (${swift.worth})`);
    }
  }
});

test('PRTS second alliance: past the opening deploys\' cap Raid and Resilient pay for Kazimierz; neither displaces the other with room for both (UV23)', () => {
  const read = (seed, layers) => {
    const { m, p0 } = seat(seed, 'kazimierzShip');
    try {
      // the stacks a Kazimierz board holds past 110, where the opening deploys stop filling the cap (core.js:704-717)
      p0.layers.kazimierzShip = layers;
      // two more board slots: room for Raid's and Resilient's outsiders together
      p0.deployCapBonus = 2;
      return prtsSecondAlliances(m, p0, 'kazimierzShip');
    } finally {
      m.dispose();
    }
  };
  // Rebuilt 2026-12-20 for UV30 with the same intent (past the cap the redeploys pay, neither displaces the other):
  // the counts are her real battle's now, and on her own layout of this wave Resilient's members are barely knocked out
  // (0, 0.5 and 0.3 redeploys a battle on the three seeds), so "Resilient clearly positive on two seeds" and "she takes
  // both" were premises of the stand-in layout; Resilient's deploy benefit is now checked against its own redeploys
  let raidPicked = 0;
  for (const seed of SEEDS) {
    const high = read(seed, 300);
    const low = read(seed, 0);
    const raid = high.ranked.find((o) => o.id === 'raidShip');
    const indom = high.ranked.find((o) => o.id === 'indomShip');
    assert.ok(raid.worth > CLEAR, `seed ${seed}: Raid clearly positive past the cap (${raid.worth})`);
    const lowRaid = low.ranked.find((o) => o.id === 'raidShip');
    assert.ok((raid.kinds.deploy || 0) > (lowRaid?.kinds.deploy || 0),
      `seed ${seed}: Raid's deploy benefit grows with the core's stacks (${lowRaid?.kinds.deploy} -> ${raid.kinds.deploy})`);
    for (const o of [raid, indom]) {
      assert.ok(!o.parts.displaced?.deploy || !['raidShip', 'indomShip'].includes(o.parts.displaced.deploy),
        `seed ${seed}: ${o.id} keeps its deploy benefit with room for both`);
    }
    // past the cap a measured redeploy pays: Resilient's deploy benefit is there exactly when it redeploys
    assert.equal((indom.kinds.deploy || 0) > 0, (indom.parts.redeploys || 0) > 0,
      `seed ${seed}: Resilient's deploy benefit ${indom.kinds.deploy} on ${indom.parts.redeploys} redeploys`);
    if (high.picked.includes('raidShip')) raidPicked++;
  }
  assert.equal(raidPicked, SEEDS.length, 'with room for both, she takes Raid on every seed');
});

test('PRTS second alliance: Siracusa with Raid is small: at the projected stacks the deploy buff outlasts the battle (UV23)', () => {
  const bb = DATA.bonds.siracusaShip.bb;
  for (const seed of SEEDS) {
    const r = readingsFor(seed).siracusaShip;
    const raid = r.ranked.find((o) => o.id === 'raidShip');
    // Bound re-set 2026-12-20 by the lead (was CLEAR): the redeploy count now comes from the round's real battle, and
    // Raid's landing buff alone reads 1.58 on seed 1234. "Small" stays under a fifth of a deals unit (16 points); the
    // UV23 claim itself is the timed-refresh assertion below, unchanged.
    const small = 2 * CLEAR;
    assert.ok(!raid || raid.worth <= small, `seed ${seed}: Siracusa + Raid at most ${small} (${raid?.worth})`);
    // the fixture's board starts at 0 stacks: early on a redeploy refreshes a little (timedRefresh), at the stacks it
    // fights at on average and at the boss round the buff outlasts a battle (the probe's run about 77 to 102 s here)
    const proj = r.centerpiece.projection;
    for (const L of [proj.layers, proj.boss]) {
      const seconds = bb.base_duration + bb.duration_per_stack * L;
      assert.ok(seconds > 105, `seed ${seed}: ${seconds} s of buff at ${L} stacks`);
    }
    assert.ok(!raid || (raid.parts.timed || 0) < CLEAR, `seed ${seed}: the timed refresh is small (${raid?.parts.timed})`);
  }
});

// Rebuilt 2026-12-20 for UV30 with the same intent (the probe returns leaks and losses and is cached): the with/without
// pair is gone (the owner's ruling, "drop the pair, fix the layout"); the probe is the round's real battle.
test('PRTS second alliance: the redeploy probe is the round\'s real battle, cached and deterministic (UV23, UV30)', () => {
  const measure = () => {
    const { m, gd, p0 } = seat(777, 'kazimierzShip');
    try {
      const carriers = prtsCenterpiece(m, p0, 'kazimierzShip').carriers.map((u) => u.id);
      const raiders = gd.bond('raidShip').members.filter((id) => !gd.chess(id)?.isGolden && !gd.chess(id)?.diyFor
        && !carriers.some((c) => gd.baseIdOf(c) === gd.baseIdOf(id))).slice(0, 1);
      const ids = [...carriers.slice(0, 7), ...raiders];
      // the battle on the field seed of the round and seat, as her rehearsal builds a candidate (bot.js candidateOpts:
      // Match._normalOpts with `preview`)
      const seeds = [];
      const orig = m.newBattle.bind(m);
      m.newBattle = (o, x) => {
        if (o?.fieldId === 'probe-redeploy') seeds.push(o.seed);
        return orig(o, x);
      };
      const before = prtsProbeBattlesRun();
      const a = prtsRedeployProbe(m, p0, { ids });
      assert.ok(a && a.measured, 'the probe ran');
      const ran = prtsProbeBattlesRun() - before;
      assert.ok(ran === 1 || ran === 0, `one battle, or none when this data source measured it (${ran})`);
      const fieldSeed = m._normalOpts(p0, { preview: true }).seed;
      assert.ok(seeds.every((s) => s === fieldSeed), `the round's field seed ${fieldSeed}: ${seeds.join(', ')}`);
      assert.ok(Number.isInteger(a.leaks) && Number.isInteger(a.lost), 'leaks and losses counted');
      // the same prep again: cached, no battle
      assert.equal(prtsRedeployProbe(m, p0, { ids }), a);
      assert.equal(prtsProbeBattlesRun() - before, ran, 'cached');
      return { leaks: a.leaks, lost: a.lost, units: [...a.units] };
    } finally {
      m.dispose();
    }
  };
  // deterministic: a second match of the same seed measures the same battle
  assert.deepEqual(measure(), measure());
});

// Rebuilt 2026-12-20 for UV30 with the same intent (the battle cap, a second reading runs none): the pair and the
// survival kind are gone; kept pairs of an older memo are dropped.
test('PRTS second alliance: no with/without pair counts; the probe battles stay within the cap (UV22, UV30)', () => {
  for (const core of ['kazimierzShip', 'kjeragShip', 'siracusaShip']) {
    const { m, p0 } = seat(777, core);
    try {
      const ran = prtsProbeBattlesRun();
      const first = prtsSecondAlliances(m, p0, core);
      const used = prtsProbeBattles(p0, m.round);
      assert.ok(used <= PROBE_BATTLES_PER_PREP, `${core}: ${used} battles at most ${PROBE_BATTLES_PER_PREP}`);
      assert.equal(prtsProbeBattlesRun() - ran, used, 'every battle counted on the seat');
      // the structural worth only: no survival kind
      for (const o of first.ranked) assert.ok(!('survival' in o.kinds) && o.parts.survival == null, `${core}: ${o.id} no pair`);
      // a second reading of the same prep runs none and reads the same
      const again = prtsSecondAlliances(m, p0, core);
      assert.equal(prtsProbeBattlesRun() - ran, used, `${core}: the second reading runs no battle`);
      assert.deepEqual(again.ranked, first.ranked);
    } finally {
      m.dispose();
    }
  }
  // pairs kept by an older version's memo change nothing
  const run = (pairs) => {
    const { m, p0 } = seat(777, 'kazimierzShip');
    try {
      if (pairs) prtsState(p0).redeployMemo = { raidShip: { w: [], d: pairs.map((r) => ({ r, lk: 1, ls: 0 })) } };
      const r = prtsSecondAlliances(m, p0, 'kazimierzShip');
      return { raid: r.ranked.find((o) => o.id === 'raidShip'), memo: prtsState(p0).redeployMemo?.raidShip };
    } finally {
      m.dispose();
    }
  };
  const fresh = run(null);
  const old = run([7, 8, 9]);
  assert.deepEqual(old.raid, fresh.raid, 'old kept pairs are not read');
  assert.equal(old.memo?.d, undefined, 'and are dropped from the memo');
});

test('PRTS skill uptime: SP a second while charging shortens the charge only (UV31)', () => {
  // the constructed 30 SP, 10 s skill on 1 SP a second: a cycle of 40 s (uptime 0.25); 1 SP a second more halves the
  // charge (10 + 30 / 2 = 25 s, uptime 0.4); none changes nothing
  const f = { ...CYCLE, dps: 1, dpsIn: 2.5, dpsOut: 0.5, perCast: 0, hps: 0, hpsIn: 0, hpsOut: 0 };
  assert.equal(skillCycle(f, []).cycle, 40);
  assert.equal(skillCycle(f, [], { rate: 1 }).cycle, 25);
  const g = skillUptimeGain(f, [], { rate: 1 });
  assert.ok(Math.abs(g.damage - (0.4 - 0.25) * 2) < 1e-9, `extra uptime × the gap: ${g.damage}`);
  assert.equal(skillUptimeGain(f, [], { rate: 0 }).damage, 0);
});

test('PRTS second alliance: an exit redeploy is read from her real battle\'s knock-outs (UV31)', () => {
  const exitBond = Object.keys(DATA.bonds).find((b) => allianceRow(b)?.redeploys?.cause === 'exit');
  for (const seed of SEEDS) {
    const r = readingsFor(seed).kazimierzShip;
    const o = r.ranked.find((x) => x.id === exitBond);
    assert.ok(o, `seed ${seed}: the exit alliance is read`);
    // the probe's knock-outs of her ground operators, and the redeploys they give at the projected chance
    assert.ok(o.parts.knockouts > 0, `seed ${seed}: knock-outs measured (${o.parts.knockouts})`);
    assert.ok(o.parts.redeploys > 0, `seed ${seed}: redeploys read (${o.parts.redeploys})`);
    // knock-out stacks to the alliance itself enter its projection: the boss round's stacks are above none
    if (o.parts.koStacks > 0) assert.ok(o.boss > 0, `seed ${seed}: ${o.parts.koStacks} stacks a battle reach the boss round (${o.boss})`);
    // the SP on a knock-out is read only from the tier that has it
    if (o.tier < 2) assert.equal(o.parts.koSp || 0, 0, `seed ${seed}: no knock-out SP below its tier`);
  }
});

// UV31 step 4b: the Kazimierz board of seed 777 at round 10 with Resilient active (its 6 strongest members by deals, a
// ground Resilient member whose knock-out gives stacks, another ground Resilient member), her real candidate list at a
// count of 8, every candidate simulated once (7 battles). The legacy order's pick and score are pinned to what the
// rehearsal module of the commit before this change gave on these battles (I:/ClaudeCrew/work/lead-prts/uv31/m2.txt).
test('PRTS rehearsal: the legacy order picks as before; her order takes the forward-stacker copy (UV31)', () => {
  const seed = 777;
  const core = 'kazimierzShip';
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: false, seed, seats: botSeats(4), botStrategy: 'prts' });
  h.start();
  h.toPrep(1);
  const m = h.m;
  try {
    const gd = m.gd;
    const p0 = m.order[0];
    m.round = ROUND;
    m.disabledBonds = [];
    m.wave = buildNormalWave(gd, m.rngWaves, m.factions, ROUND);
    for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
      if (q?.kind === 'chess') p0.sell(q.uid);
      else if (q?.kind === 'item') p0.destroy(q.uid);
    }
    p0.shop.level = 5;
    p0.botStrategyState = { prts: { role: 'anchor', foresight: true } };
    const exitBond = Object.keys(DATA.bonds).find((b) => allianceRow(b)?.redeploys?.cause === 'exit');
    const normal = (id) => gd.chess(id) && !gd.isGolden(id) && !gd.chess(id).diyFor && !gd.chess(id).isHidden;
    const feeds = (id) => defeatStackTraits(gd, gd.chess(id)).length > 0;
    const exitMembers = gd.bond(exitBond).members.filter((id) => normal(id) && gd.chess(id).position === 'MELEE').sort();
    const inCore = (id) => ((gd.chess(id).bonds || []).includes(core) ? 1 : 0);
    const stacker = exitMembers.filter(feeds).sort((a, b) => inCore(b) - inCore(a))[0];
    const other = exitMembers.find((id) => id !== stacker && gd.baseIdOf(id) !== gd.baseIdOf(stacker));
    const members = gd.bond(core).members
      .filter((id) => normal(id) && gd.baseIdOf(id) !== gd.baseIdOf(stacker) && gd.baseIdOf(id) !== gd.baseIdOf(other))
      .map((id) => ({ id, deals: prtsUnitRow(gd, id, { round: ROUND })?.jobs?.deals || 0 }))
      .sort((a, b) => (b.deals - a.deals) || (a.id < b.id ? -1 : 1)).slice(0, 6).map((x) => x.id);
    for (const id of [...members, stacker, other]) {
      const piece = p0.newPiece('chess', id, { poolCopies: 0 });
      const at = freeTile(m, p0, id);
      if (at) p0.board.set(tileKey(at[0], at[1]), piece);
      else p0.hand[p0.hand.findIndex((x) => x == null)] = piece;
    }
    p0.recompute();
    m.botRehearsal = 8;
    const job = runSteps(prtsArrangeSteps(m, p0, { final: true, defer: true }));
    const limits = job.limits || {};
    assert.ok(limits.lossExempt, 'her limits carry the loss exemption');
    assert.equal(JSON.stringify(limits.lossExempt).length, 54, 'its size in the task');
    const sig = (pl) => [...pl.entries()].sort((a, b) => a[0] - b[0]).map(([u, k]) => `${u}@${k}:${pl.dirOf(u)}`).join(' ');
    const copy = prtsDefeatStackerPlan(m, p0, job.chosen, job.plans[0]);
    const copyIdx = copy ? job.plans.findIndex((pl) => sig(pl) === sig(copy)) : -1;
    assert.ok(copyIdx > 0, 'the forward-stacker copy is a candidate');
    const outcomes = job.inputs.map((input) => {
      const b = m.newBattle(input, { preview: true });
      const cap = rehearsalCap(m.wave.timeLimit);
      for (let t = 0; t < cap && !b.finished; t++) b.step();
      if (!b.finished) b.forceEnd('timeout');
      return rehearsalOutcome(b, p0.playerId);
    });
    const score = (order, exempt) => {
      const s = new RehearsalScore(p0.playerId, { order, lossExempt: exempt });
      outcomes.forEach((o, i) => s.note({ kind: o.kind, timeLimit: o.timeLimit ?? undefined, result: () => o.result }, i));
      return s;
    };
    // the legacy order: the choice and the score of before
    const legacy = score(null, null);
    assert.equal(legacy.index, 6);
    assert.equal(legacy.score, 26.179297368421054);
    // her order with her exemption takes the forward-stacker copy (it knocked out twice, ended with none down, gained
    // more stacks); ranked by every knock-out, as before, it was candidate 0
    assert.equal(limits.order, 'unite');
    assert.equal(score(limits.order, limits.lossExempt).index, copyIdx);
  } finally {
    m.dispose();
  }
});

test('PRTS second alliance: no alliance id in the decision modules, and the fixed order is gone', () => {
  for (const file of ['server/match/botPrtsSecondAlliance.js', 'server/match/botPrtsRedeploy.js', 'server/match/botPrtsSkillUptime.js',
    'server/match/botPrtsStackProjection.js', 'server/match/botPrtsKnockouts.js']) {
    const src = readFileSync(path.join(ROOT, file), 'utf8');
    const code = src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.equal(/['"`][A-Za-z]+Ship['"`]/.test(code), false, `${file}: no alliance id literal`);
    assert.equal(/chess_char_|band_[a-z]|enemy_\d|boss_\d/.test(code), false, `${file}: no operator, strategy, enemy or boss id`);
  }
  const macro = readFileSync(path.join(ROOT, 'server/match/botPrtsMacro.js'), 'utf8');
  assert.equal(/ADDON_ENGINE_ORDER/.test(macro), false, 'the fixed second-alliance order is retired');
});

test('UV9: MANI is valued positively when unlocking a core tier, and non-positive when it cannot', () => {
  // sargonShip thresholds are [3, 6], deployCap = 8.
  // With 5 native members on board (tier 1), Muelsyse (maniShip) unlocks tier 2 via +1 harmony.
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: false, seed: 90101, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    h.toPrep(1);
    const m = h.m;
    const gd = m.gd;
    const p0 = m.order[0];
    m.round = ROUND;
    m.disabledBonds = [];
    m.wave = buildNormalWave(gd, m.rngWaves, m.factions, ROUND);
    for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
      if (q?.kind === 'chess') p0.sell(q.uid);
      else if (q?.kind === 'item') p0.destroy(q.uid);
    }
    p0.shop.level = 5;
    p0.botStrategyState = { prts: { role: 'anchor', foresight: true } };

    const sargonMembers = gd.bond('sargonShip').members
      .filter((id) => !gd.chess(id)?.isGolden && !gd.chess(id)?.diyFor)
      .slice(0, 6);
    assert.equal(sargonMembers.length, 6, 'need 6 distinct sargonShip members');

    const place = (id) => {
      const piece = p0.newPiece('chess', id, { poolCopies: 0 });
      const at = freeTile(m, p0, id);
      if (at) p0.board.set(tileKey(at[0], at[1]), piece);
      else p0.hand[p0.hand.findIndex((x) => x == null)] = piece;
      return piece;
    };

    for (let i = 0; i < 5; i++) place(sargonMembers[i]);
    // Restrict pool so prtsCenterpiece only sees the 5 owned Sargon members + Muelsyse (maniShip)
    const allowedBases = new Set([...sargonMembers.slice(0, 5), 'chess_char_6_11_a'].map((id) => gd.baseIdOf(id)));
    for (const [base, entry] of m.pool.entries) {
      if (!allowedBases.has(base)) entry.left = 0;
    }
    p0.recompute();

    const readUnlock = prtsSecondAlliances(m, p0, 'sargonShip');
    const maniUnlock = readUnlock.ranked.find((o) => o.id === 'maniShip');
    assert.ok(maniUnlock, 'maniShip should be evaluated with 5/6 Sargon members and 3 free slots');
    assert.ok(maniUnlock.kinds.memberCount > 0, `expected memberCount benefit > 0, got ${JSON.stringify(maniUnlock.kinds)}`);
    assert.ok(maniUnlock.worth > 0, `expected maniShip worth > 0 when unlocking tier 2, got ${maniUnlock.worth}`);

    // Add 6th native member: Sargon is now already at tier 2 (max tier), so MANI unlocks no higher tier.
    place(sargonMembers[5]);
    const entry6 = m.pool.entries.get(gd.baseIdOf(sargonMembers[5]));
    if (entry6) entry6.left = 1;
    p0.recompute();

    const readFull = prtsSecondAlliances(m, p0, 'sargonShip');
    const maniFull = readFull.ranked.find((o) => o.id === 'maniShip');
    assert.ok(maniFull, 'maniShip still evaluated with 6/6 Sargon members');
    assert.equal(maniFull.kinds.memberCount || 0, 0, 'no memberCount benefit when core cannot reach a higher tier');
    assert.ok(maniFull.worth <= 0, `expected maniShip worth <= 0 when core is at max tier, got ${maniFull.worth}`);
    assert.equal(readFull.picked.includes('maniShip'), false, 'maniShip not picked when it unlocks no tier');
  } finally {
    h.m.dispose();
  }
});

test('UV9: prtsCenterpiece factors bondCountBonus and morphed immigrants into core tier', () => {
  const { h, m, gd, p0 } = seat(90102, null, { role: 'anchor' });
  try {
    const sargonMembers = gd.bond('sargonShip').members
      .filter((id) => !gd.chess(id)?.isGolden && !gd.chess(id)?.diyFor)
      .slice(0, 5);
    const allowedBases = new Set(sargonMembers.map((id) => gd.baseIdOf(id)));
    for (const [base, entry] of m.pool.entries) {
      if (!allowedBases.has(base)) entry.left = 0;
    }
    for (const id of sargonMembers) {
      const piece = p0.newPiece('chess', id, { poolCopies: 0 });
      const at = freeTile(m, p0, id);
      if (at) p0.board.set(tileKey(at[0], at[1]), piece);
    }
    p0.bondCountBonus = { sargonShip: 0 };
    p0.recompute();
    assert.equal(prtsCenterpiece(m, p0, 'sargonShip').tier, 1, '5 members without bonus is tier 1');

    p0.bondCountBonus = { sargonShip: 1 };
    assert.equal(prtsCenterpiece(m, p0, 'sargonShip').tier, 2, '5 members with bondCountBonus +1 reaches tier 2');

    // Remove bonus, add a morphed non-member wearing Sargon emblem -> immigrant counts as 6th member.
    p0.bondCountBonus = {};
    const outsiderId = Object.keys(DATA.chess).find((id) => {
      const r = gd.chess(id);
      return r && !r.isGolden && !r.diyFor && !(r.bonds || []).includes('sargonShip')
        && !(r.bonds || []).some((b) => gd.bond(b)?.activeType === 'MANI');
    });
    const outsider = p0.newPiece('chess', outsiderId, { poolCopies: 0 });
    outsider.items = [
      p0.newPiece('item', 'chess_item_6_09_e_a', { poolCopies: 0 }),
      p0.newPiece('item', 'chess_item_2_04_e_a', { poolCopies: 0 }),
    ];
    p0.hand[0] = outsider;
    p0.recompute();

    const cp = prtsCenterpiece(m, p0, 'sargonShip');
    assert.ok(cp.fieldable.some((u) => u.base === gd.baseIdOf(outsiderId) && u.immigrant), 'morphed outsider appears as immigrant');
    assert.equal(cp.tier, 2, '5 native + 1 morphed immigrant reaches tier 2');
    const summary = ownedBandSummary(m, p0);
    assert.equal(summary.counts.get('sargonShip'), 6, 'ownedBandSummary counts the morphed immigrant');
  } finally {
    h.m.dispose();
  }
});

test('AN4: miraShip scores positive on healthy and leaking Siracusa anchors while investShip stays blocked on leaking Yan', () => {
  const healthy = seat(777, 'siracusaShip', { role: 'anchor' });
  try {
    const read = prtsSecondAlliances(healthy.m, healthy.p0, 'siracusaShip');
    const mira = read.ranked.find((o) => o.id === 'miraShip');
    assert.ok(mira && mira.worth > CLEAR, `expected healthy Siracusa miraShip > ${CLEAR}, got ${mira?.worth}`);
    assert.ok((mira.kinds?.stacks || 0) > 0, 'miraShip credits refresh-stacking core synergy into kinds.stacks');
    assert.equal(mira.economy, false, 'miraShip on a refresh-stacking core is not econ-only');
  } finally {
    healthy.h.m.dispose();
  }

  const leaking = seat(777, 'siracusaShip', { role: 'anchor' });
  try {
    leaking.m.lastResults = new Map([[leaking.p0.playerId, { leaked: [{ enemyKey: 'enemy_1001_liskam' }] }]]);
    const read = prtsSecondAlliances(leaking.m, leaking.p0, 'siracusaShip');
    const mira = read.ranked.find((o) => o.id === 'miraShip');
    assert.ok(mira && mira.worth > CLEAR, `expected leaking Siracusa miraShip unblocked (> ${CLEAR}), got ${mira?.worth}`);
  } finally {
    leaking.h.m.dispose();
  }

  const leakYan = seat(777, 'yanShip', { role: 'anchor' });
  try {
    leakYan.m.lastResults = new Map([[leakYan.p0.playerId, { leaked: [{ enemyKey: 'enemy_1001_liskam' }] }]]);
    const read = prtsSecondAlliances(leakYan.m, leakYan.p0, 'yanShip');
    const inv = read.ranked.find((o) => o.id === 'investShip');
    assert.ok(inv && inv.worth <= 0, `expected investShip on leaking Yan anchor blocked (<= 0), got ${inv?.worth}`);
  } finally {
    leakYan.h.m.dispose();
  }
});

test('HY7: Yan hyper values investShip positively and not late; miraShip sees Provence free refreshes and own refresh stackers', () => {
  const yanHyper = seat(777, 'yanShip', { role: 'hyper' });
  try {
    const { m, gd, p0 } = yanHyper;
    p0.stats = { ...p0.stats, refreshes: 27, buys: 54 };
    const suzuran = p0.newPiece('chess', 'chess_char_5_10_a', { poolCopies: 0 });
    const at = freeTile(m, p0, 'chess_char_5_10_a');
    p0.board.set(tileKey(at[0], at[1]), suzuran);
    p0.recompute();
    const read = prtsSecondAlliances(m, p0, 'yanShip');
    const inv = read.ranked.find((o) => o.id === 'investShip');
    assert.ok(inv && inv.worth > 0, `expected Yan hyper investShip worth > 0, got ${inv?.worth}`);
    assert.equal(inv.late, false, 'expected Yan hyper investShip not marked late');
    assert.ok(!read.late.includes('investShip'), 'investShip not in late list on Yan hyper');
    assert.ok(gd.bond('investShip'), 'investShip exists');
  } finally {
    yanHyper.h.m.dispose();
  }

  // miraShip sees Provence free refreshes fired by Suzuran's seatEngine.
  const withoutProv = seat(777, 'siracusaShip', { role: 'hyper' });
  const withProv = seat(777, 'siracusaShip', { role: 'hyper' });
  try {
    const readBase = prtsSecondAlliances(withoutProv.m, withoutProv.p0, 'siracusaShip');
    const miraBase = readBase.ranked.find((o) => o.id === 'miraShip');

    for (const id of ['chess_char_5_10_a', 'chess_char_1_07_a']) {
      const p = withProv.p0.newPiece('chess', id, { poolCopies: 0 });
      const at = freeTile(withProv.m, withProv.p0, id);
      if (at) withProv.p0.board.set(tileKey(at[0], at[1]), p);
    }
    withProv.p0.recompute();
    const readProv = prtsSecondAlliances(withProv.m, withProv.p0, 'siracusaShip');
    const miraProv = readProv.ranked.find((o) => o.id === 'miraShip');
    assert.ok(
      miraProv && miraBase && miraProv.parts.econFunds > miraBase.parts.econFunds,
      `expected Provence+Suzuran econFunds ${miraProv?.parts.econFunds} > base ${miraBase?.parts.econFunds}`,
    );
  } finally {
    withoutProv.h.m.dispose();
    withProv.h.m.dispose();
  }

  // coreRefreshStacks accepts target === 'own' (source check avoids fragile global GameData mutation).
  const saSrc = readFileSync(new URL('../../server/match/botPrtsSecondAlliance.js', import.meta.url), 'utf8');
  assert.match(saSrc, /const targetsFocus = t\.target === 'own'\s*\?\s*bonds\.includes\(focus\)/, 'coreRefreshStacks accepts target === own');
});

test('Slice 4b: Hyper economy buckets, inactive Yan repeat valuation, cheapest tie-break, pinning, and Anchor parity', () => {
  // (a) R7 Yan hyper with yanShip inactive still scores investShip raw repeat benefit positively and pins it when paybackPreps >= 2.
  const r7 = seat(777, null, { role: 'hyper' });
  try {
    const { m, gd, p0 } = r7;
    m.round = 7;
    m.wave = buildNormalWave(gd, m.rngWaves, m.factions, 7);
    const yanMembers = gd.bond('yanShip').members
      .filter((id) => !gd.chess(id)?.isGolden && !gd.chess(id)?.diyFor)
      .slice(0, 2); // below yanShip threshold -> inactive
    for (const id of yanMembers) {
      const p = p0.newPiece('chess', id, { poolCopies: 0 });
      const at = freeTile(m, p0, id);
      if (at) p0.board.set(tileKey(at[0], at[1]), p);
    }
    p0.stats = { ...p0.stats, refreshes: 18, buys: 36 };
    const suzuran = p0.newPiece('chess', 'chess_char_5_10_a', { poolCopies: 0 });
    const sAt = freeTile(m, p0, 'chess_char_5_10_a');
    if (sAt) p0.board.set(tileKey(sAt[0], sAt[1]), suzuran);
    p0.recompute();
    assert.equal(!!p0.bonds?.yanShip?.active, false, 'yanShip must be inactive for test (a)');

    const read = prtsSecondAlliances(m, p0, 'yanShip');
    const inv = read.ranked.find((o) => o.id === 'investShip');
    assert.ok(inv, 'investShip evaluated on R7 inactive Yan hyper');
    const raw = (inv.parts?.econ || 0) + (inv.parts?.econStacks || 0);
    assert.ok(raw > 0, `expected raw investShip repeat/econ benefit > 0 with yanShip inactive, got ${raw}`);
    assert.ok((read.paybackPreps?.investShip ?? 0) >= 2, `expected paybackPreps >= 2 at R7, got ${read.paybackPreps?.investShip}`);

    buildPrtsRoundPlan(m, p0);
    const seconds = prtsState(p0).seconds || [];
    assert.equal(seconds[0], 'investShip', `expected investShip pinned first on R7 Yan hyper, got ${JSON.stringify(seconds)}`);
  } finally {
    r7.h.m.dispose();
  }

  // (b) byCheapest beats bySupply when both clamp to equal worth (benefit = 0).
  const cheap = seat(777, 'yanShip', { role: 'hyper' });
  try {
    const { m, gd, p0 } = cheap;
    m.round = 12;
    m.wave = buildNormalWave(gd, m.rngWaves, m.factions, 12);
    p0.stats = { ...p0.stats, refreshes: 0, buys: 0 };
    p0.recompute();
    const cp = prtsCenterpiece(m, p0, 'yanShip');
    const res = secondAllianceWorth(m, p0, cp, 'investShip', { slots: 4 });
    assert.ok(res.best, 'investShip option exists at R12');
    const need = res.best.members.length;
    const bridgeBases = new Set(res.best.bridges.map((id) => gd.baseIdOf(id)));
    const cheapestPrices = gd.bond('investShip').members
      .filter((id) => !gd.chess(id)?.isGolden && !gd.chess(id)?.diyFor
        && !bridgeBases.has(gd.baseIdOf(id)) && m.pool.left(gd.baseIdOf(id)) > 0)
      .map((id) => gd.chessPrice(id))
      .sort((a, b) => a - b)
      .slice(0, need);
    const chosenPrices = res.best.members.map((id) => gd.chessPrice(id)).sort((a, b) => a - b);
    const sum = (arr) => arr.reduce((s, v) => s + v, 0);
    assert.equal(sum(chosenPrices), sum(cheapestPrices), `expected cheapest members ${chosenPrices} (sum ${sum(cheapestPrices)}), got ${res.best.members}`);
  } finally {
    cheap.h.m.dispose();
  }

  // (c) visiShip does NOT displace investShip on Hyper.
  const hyperInv = seat(777, 'yanShip', { role: 'hyper' });
  try {
    const { m, p0 } = hyperInv;
    p0.stats = { ...p0.stats, refreshes: 27, buys: 54 };
    p0.layers.visiShip = 160;
    const suzuran = p0.newPiece('chess', 'chess_char_5_10_a', { poolCopies: 0 });
    const at = freeTile(m, p0, 'chess_char_5_10_a');
    if (at) p0.board.set(tileKey(at[0], at[1]), suzuran);
    p0.recompute();
    const read = prtsSecondAlliances(m, p0, 'yanShip');
    const inv = read.ranked.find((o) => o.id === 'investShip');
    assert.ok(inv, 'investShip evaluated on Hyper alongside visiShip');
    assert.equal(inv.parts?.displaced?.economy_repeat, undefined, 'visiShip must not displace investShip economy_repeat on Hyper');
    assert.ok((inv.kinds?.economy_repeat || 0) > 0, `expected investShip kinds.economy_repeat > 0, got ${JSON.stringify(inv.kinds)}`);
  } finally {
    hyperInv.h.m.dispose();
  }

  // (d) Provence-owned Hyper does NOT have miraShip displaced by visiShip or investShip.
  const hyperMira = seat(777, 'siracusaShip', { role: 'hyper' });
  try {
    const { m, p0 } = hyperMira;
    p0.stats = { ...p0.stats, refreshes: 20, buys: 50 };
    p0.layers.visiShip = 160;
    p0.layers.miraShip = 120;
    for (const id of ['chess_char_5_10_a', 'chess_char_1_07_a']) {
      const p = p0.newPiece('chess', id, { poolCopies: 0 });
      const at = freeTile(m, p0, id);
      if (at) p0.board.set(tileKey(at[0], at[1]), p);
    }
    p0.recompute();
    const read = prtsSecondAlliances(m, p0, 'siracusaShip');
    const mira = read.ranked.find((o) => o.id === 'miraShip');
    assert.ok(mira, 'miraShip evaluated on Provence-owned Hyper');
    assert.equal(mira.parts?.displaced?.economy_refresh, undefined, 'miraShip economy_refresh must not be displaced on Hyper');
    assert.ok((mira.kinds?.economy_refresh || 0) > 0, `expected miraShip kinds.economy_refresh > 0, got ${JSON.stringify(mira.kinds)}`);
  } finally {
    hyperMira.h.m.dispose();
  }

  // (e) Anchor keeps shared 'economy' bucket, 0 engineFreeRefreshesPerPrep, and exact t.amount * times * gd.refreshPrice in eventFunds.
  const anchorBase = seat(777, 'siracusaShip', { role: 'anchor' });
  const anchorProv = seat(777, 'siracusaShip', { role: 'anchor' });
  try {
    const readBase = prtsSecondAlliances(anchorBase.m, anchorBase.p0, 'siracusaShip');
    const miraBase = readBase.ranked.find((o) => o.id === 'miraShip');
    assert.ok(miraBase, 'miraShip evaluated on Anchor');
    assert.equal(miraBase.kinds?.economy_refresh, undefined, 'Anchor must use shared economy bucket, not economy_refresh');
    assert.equal(miraBase.kinds?.economy_repeat, undefined, 'Anchor must not use economy_repeat');

    for (const id of ['chess_char_5_10_a', 'chess_char_1_07_a']) {
      const p = anchorProv.p0.newPiece('chess', id, { poolCopies: 0 });
      const at = freeTile(anchorProv.m, anchorProv.p0, id);
      if (at) anchorProv.p0.board.set(tileKey(at[0], at[1]), p);
    }
    anchorProv.p0.recompute();
    const readProv = prtsSecondAlliances(anchorProv.m, anchorProv.p0, 'siracusaShip');
    const miraProv = readProv.ranked.find((o) => o.id === 'miraShip');
    assert.ok(miraProv, 'miraShip evaluated on Anchor with Provence + Suzuran');
    assert.equal(
      miraProv.parts?.econFunds,
      miraBase.parts?.econFunds,
      `Anchor engineFreeRefreshesPerPrep must be 0 (${miraProv.parts?.econFunds} === ${miraBase.parts?.econFunds})`,
    );

    // eventFunds on Anchor returns exact t.amount * times * gd.refreshPrice even with miraShip active at 100 layers.
    const { m, gd, p0 } = anchorProv;
    p0.bondCountBonus.miraShip = 4;
    p0.layers.miraShip = 100;
    p0.recompute();
    const provRec = gd.chess('chess_char_1_07_a');
    const refRes = eventFunds(m, p0, { gd }, provRec, 'obtain').rewards.filter((r) => r.kind === 'refresh');
    assert.ok(refRes.length > 0, 'Provence has refresh obtain reward');
    for (const r of refRes) {
      assert.equal(r.funds, r.amount * Math.max(0, gd.refreshPrice), `Anchor refresh reward must not chain (${r.funds} vs ${r.amount * gd.refreshPrice})`);
    }
  } finally {
    anchorBase.h.m.dispose();
    anchorProv.h.m.dispose();
  }
});

test('Slice 5a + Bucket 1: Hyper foresight pieces #1/#2 >= 92 vs Anchor 0, and Anchor prefersCheaperEconomyCommit === false', () => {
  const s = seat(777, 'yanShip', { role: 'hyper' });
  try {
    const { m, gd, p0 } = s;
    m.round = 6;
    const invOp = (gd.bond('investShip')?.members || []).find((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor);
    assert.ok(invOp, 'found investShip member');
    const slot = { kind: 'chess', id: invOp, basePrice: gd.chessPrice(invOp) };
    const hyperRead = scoreForesightSlot(m, p0, gd, slot, {
      role: 'hyper',
      focus: 'yanShip',
      ownedCounts: new Map(),
      ownedInvestBases: new Set(),
      ownedSwire304: 0,
    });
    const anchorRead = scoreForesightSlot(m, p0, gd, slot, {
      role: 'anchor',
      focus: 'yanShip',
      ownedCounts: new Map(),
      ownedInvestBases: new Set(),
      ownedSwire304: 0,
    });
    assert.ok(hyperRead && hyperRead.score >= 92, `expected Hyper piece #1 score >= 92, got ${hyperRead?.score}`);
    assert.equal(anchorRead, null, 'Anchor must not override unowned engine piece #1 as a snipe');

    const secondBase = (gd.bond('investShip')?.members || [])
      .map((id) => gd.baseIdOf(id))
      .find((b) => b !== gd.baseIdOf(invOp));
    const hyperRead2 = scoreForesightSlot(m, p0, gd, slot, {
      role: 'hyper',
      focus: 'yanShip',
      ownedCounts: new Map(),
      ownedInvestBases: new Set([secondBase]),
      ownedSwire304: 0,
    });
    assert.ok(hyperRead2 && hyperRead2.score >= 92, `expected Hyper piece #2 score >= 92, got ${hyperRead2?.score}`);
    assert.equal(HYPER_POLICY.prefersCheaperEconomyCommit(m, p0), true);
    assert.equal(ANCHOR_POLICY.prefersCheaperEconomyCommit(m, p0), false);
  } finally {
    s.h.m.dispose();
  }
});
