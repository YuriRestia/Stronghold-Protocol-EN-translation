// PRTS second alliances chosen by value (server/match/botPrtsSecondAlliance.js; crew-docs/PRTS-playbook.md rows UV19 to
// UV27). The fixture is the share of each core's seats with a second alliance active at round 13 in 255 clean human
// games (the match records of playbook row UV26), checked against her own reading on a typical board of that core,
// never a list in her logic. Alliances by id; the English names (data/i18n/en.json) are in the comments only.
//
// Rebuilt 2026-12-20 on the records (it used to read a few players' answers): the old preferred-above-pointless test
// took Raid's stack sources out of the pool, which hid the fault the owner ruled on (UV22); here they stay in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { FIELD, canPlace, placeClass, tileKey } from '../../server/match/board.js';
import { buildPrtsRoundPlan, prtsState } from '../../server/match/botPrtsMacro.js';
import { prtsSecondAlliances, secondAllianceWorth, prtsCenterpiece } from '../../server/match/botPrtsSecondAlliance.js';
import {
  expectedRefund,
  refundOutcomes,
  skillCycle,
  skillUptimeGain,
} from '../../server/match/botPrtsSkillUptime.js';
import { allianceGainFor, allianceReceived, recurringSupply } from '../../server/match/botPrtsTraits.js';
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
const NOT_REACHED = Object.freeze({
  // UV28: the projected Swift stacks stay under its 40-stack milestone at round 10, so the refund reaches Swift's own
  // members only (1 to 3 of a core's board); and the committed table has no skill cycle yet (version 11 rebuild)
  'sargonShip+swiftShip': 'below the 40-stack milestone the SP refund reaches only the few Swift members',
  'kjeragShip+swiftShip': 'below the 40-stack milestone the SP refund reaches only the few Swift members',
  'kazimierzShip+swiftShip': 'below the 40-stack milestone the SP refund reaches only the few Swift members',
  'siracusaShip+swiftShip': 'below the 40-stack milestone the SP refund reaches only the few Swift members',
  'kjeragShip+skillfulShip': "Raid's measured 50-stack attack speed buys more attack speed per slot (UV22 rule) on two seeds",
  'kazimierzShip+raidShip': 'the probe measures few jumps, and below 110 stacks the opening deploys fill the ATK cap',
  'kazimierzShip+indomShip': 'the probe measures knock-outs on one seed of three only',
  'egirShip+indomShip': 'an Ægir board has no effect on deploy: a redeploy is only survival, which is not valued here',
  'siracusaShip+miraShip': "Foresight's funds per slot displace it on two seeds; its refresh chance is not valued",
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
      if (share >= 50) assert.ok(worthOf(yan, id) > raid, `seed ${seed} Yan: ${id} above Raid (${raid})`);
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

test('PRTS second alliance: a table without the skill cycle keeps the extra-casts reading (UV28 fallback)', () => {
  const now = swiftRead(777, 'sargonShip', undefined, DATA.bonds.swiftShip.bb.power_bond_stack_cnt);
  assert.equal(now.swift.parts.spUptime, 0, 'no unit read on a cycle');
  assert.ok(now.swift.parts.spCasts > 0, 'the reading before UV28');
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
  // a table without the cycle: the refund stays not valued, as before
  const before = run(undefined, bb.power_bond_stack_cnt);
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
    assert.ok(anchor && hyper && hyper.kinds.funds > anchor.kinds.funds, 'a hyper counts the funds over the preps left');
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
    assert.ok(after.kinds.funds > before.kinds.funds, `the discount counts: ${before.kinds.funds} -> ${after.kinds.funds}`);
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

test('PRTS second alliance: no alliance id in the decision modules, and the fixed order is gone', () => {
  for (const file of ['server/match/botPrtsSecondAlliance.js', 'server/match/botPrtsRedeploy.js', 'server/match/botPrtsSkillUptime.js']) {
    const src = readFileSync(path.join(ROOT, file), 'utf8');
    const code = src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.equal(/['"`][A-Za-z]+Ship['"`]/.test(code), false, `${file}: no alliance id literal`);
    assert.equal(/chess_char_|band_[a-z]|enemy_\d|boss_\d/.test(code), false, `${file}: no operator, strategy, enemy or boss id`);
  }
  const macro = readFileSync(path.join(ROOT, 'server/match/botPrtsMacro.js'), 'utf8');
  assert.equal(/ADDON_ENGINE_ORDER/.test(macro), false, 'the fixed second-alliance order is retired');
});
