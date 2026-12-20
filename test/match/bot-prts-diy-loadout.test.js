// test/match/bot-prts-diy-loadout.test.js — (fork) PRTS's custom (自选) loadouts: one pool, a loadout per match seed and
// seat (server/match/botPrtsMacro.js PRTS_DIY_POOL, prtsDiyLoadout, prtsDiyPicksFor; playbook DR7 / DR7b). Match setup
// only: no prep, no battle.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateDiyPicks } from '../../shared/diy.js';
import { KITTED_CHARS } from '../../server/sim/content/kits/index.js';
import { finishRecord, installRecorder } from '../../server/match/records.js';
import {
  PRTS_DIY_ALL_SLOTS,
  PRTS_DIY_POOL,
  PRTS_DIY_T6_SLOTS,
  prtsDiyLoadout,
  prtsDiyPicksFor,
  prtsDiyRanked,
  prtsDiySkillFor,
} from '../../server/match/botPrtsMacro.js';
import { createRng, deriveSeed } from '../../server/sim/rng.js';
import { DATA, makeMatch } from './harness.js';

/**
 * The skills agreed with the owner on 2026-12-20 (playbook DR7b), 0-based: S2 = 1, S3 = 2. Logos (char_4133_logos)
 * left the pool on the owner's decision of the same day.
 */
const AGREED = Object.freeze({
  char_1050_chen3: [2], // Ch'en the Dawnstreak
  char_4152_morphs: [2], // Morpheus
  char_4247_oxi: [2], // Talulah
  char_1035_wisdel: [2], // Wiš'adel
  char_4182_oblvns: [2], // Sakiko Togawa
  char_1052_kalts2: [1], // Kal'tsit Esperanta
  char_4231_clemnt: [1, 2], // Clementia
  char_1015_aglna2: [1, 2], // Angelina the Mellow Wish
});
const LOGOS = 'char_4133_logos';
/** The picks the owner asked to be measured in both tier 6 slots (2026-12-20). */
const BOTH_T6 = Object.freeze(['char_4247_oxi', 'char_1052_kalts2', 'char_4231_clemnt', 'char_1015_aglna2']);
const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
const botSeats = (n) => Array.from({ length: n }, (_, i) => ({ seat: i, playerId: `ai_${i}`, name: `AI-${i + 1}`, isBot: true, connected: true }));
const setupMatch = (o) => makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, botStrategy: 'prts', ...o });
const loadouts = (m) => m.order.map((ps) => ps.diy);
/** The alliances a match switched off (MatchCore.js setup), as prtsDiyPicksFor reads them. */
const offOf = (m) => [...m.disabledBonds, ...m.staticInactiveBonds];

test('PRTS custom picks: the pool is the eight agreed picks with the agreed skill rules', () => {
  assert.deepEqual(Object.fromEntries(PRTS_DIY_POOL.map((e) => [e.charId, [...e.skills]])), AGREED);
  assert.ok(!PRTS_DIY_POOL.some((e) => e.charId === LOGOS), 'Logos is not in the pool');
  for (const e of PRTS_DIY_POOL) {
    assert.ok(e.tableSlots.length > 0, `${e.charId}: measured in some slot`);
    assert.ok(e.tableSlots.every((s) => PRTS_DIY_ALL_SLOTS.includes(s)), `${e.charId}: table slots are custom slots`);
    assert.ok(e.tableSlots.some((s) => PRTS_DIY_T6_SLOTS.includes(s)), `${e.charId}: measured in a tier 6 slot`);
  }
  for (const charId of BOTH_T6) {
    const e = PRTS_DIY_POOL.find((x) => x.charId === charId);
    assert.ok(PRTS_DIY_T6_SLOTS.every((s) => e.tableSlots.includes(s)), `${charId}: measured in both tier 6 slots`);
  }
});

test('PRTS custom picks: the same seed and seat give the same loadout', () => {
  for (const seed of [42, 1]) {
    const a = setupMatch({ seed, seats: botSeats(4) });
    const b = setupMatch({ seed, seats: botSeats(4) });
    try {
      assert.deepEqual(loadouts(a.m), loadouts(b.m), `seed ${seed}`);
      for (const ps of a.m.order) {
        assert.deepEqual(ps.diy, prtsDiyPicksFor(a.m, ps.seat, PRTS_DIY_T6_SLOTS), `seed ${seed} seat ${ps.seat}: the tactic's answer`);
      }
    } finally {
      a.m.dispose();
      b.m.dispose();
    }
  }
});

test('PRTS custom picks: over 40 seeds both skills of the two even-odds picks occur, the fixed ones never move', () => {
  const counts = {};
  for (const seed of SEEDS) {
    for (const e of PRTS_DIY_POOL) {
      const s = prtsDiySkillFor(seed, e);
      assert.ok(AGREED[e.charId].includes(s), `seed ${seed}: ${e.charId} S${s + 1} is not an agreed skill`);
      const key = `${e.charId}:${s}`;
      counts[key] = (counts[key] || 0) + 1;
    }
  }
  for (const [charId, skills] of Object.entries(AGREED)) {
    if (skills.length === 1) {
      assert.equal(counts[`${charId}:${skills[0]}`], SEEDS.length, `${charId} always takes its agreed skill`);
      continue;
    }
    // even odds: seeds 1-40 give Clementia S2 24 / S3 16 and Angelina the Mellow Wish S2 14 / S3 26
    for (const s of skills) {
      assert.ok((counts[`${charId}:${s}`] || 0) >= 8, `${charId} S${s + 1} occurs (${counts[`${charId}:${s}`] || 0} of ${SEEDS.length})`);
    }
  }
  // the fielded loadouts of real matches carry the same skills
  for (const seed of [42, 1, 7]) {
    const h = setupMatch({ seed, seats: botSeats(4) });
    try {
      for (const ps of h.m.order) {
        for (const p of Object.values(ps.diy)) {
          const e = PRTS_DIY_POOL.find((x) => x.charId === p.charId);
          assert.equal(p.skillIndex, prtsDiySkillFor(seed, e), `seed ${seed} seat ${ps.seat}: ${p.charId}`);
          assert.equal(p.uniEquipId, e.uniEquipId, `seed ${seed} seat ${ps.seat}: ${p.charId} keeps her module`);
        }
      }
    } finally {
      h.m.dispose();
    }
  }
});

test('PRTS custom picks: every loadout passes the slot rules, holds no operator twice and one pick per core alliance', () => {
  const h = setupMatch({ seed: 5, seats: botSeats(4) });
  try {
    const gd = h.m.gd;
    const coreOf = (charId) => prtsDiyRanked(5, gd).find((r) => r.entry.charId === charId).core;
    for (const seed of SEEDS.slice(0, 12)) {
      for (const slots of [PRTS_DIY_T6_SLOTS, PRTS_DIY_ALL_SLOTS]) {
        const seen = new Set();
        for (let seat = 0; seat < 4; seat++) {
          const picks = prtsDiyLoadout({ seed, seat, teamSeats: [0, 1, 2, 3], slots, gd });
          const where = `seed ${seed} seat ${seat} (${slots.length} slots)`;
          assert.deepEqual(Object.keys(picks), [...slots], `${where}: every slot filled, in slot order`);
          const res = validateDiyPicks(picks, { data: { chess: DATA.chess, backups: DATA.backups }, kitted: KITTED_CHARS });
          assert.equal(res.ok, true, `${where}: ${JSON.stringify(res)}`);
          const ids = Object.values(picks).map((p) => p.charId);
          assert.equal(new Set(ids).size, ids.length, `${where}: one owned operator fills one slot`);
          const cores = ids.flatMap(coreOf);
          assert.equal(new Set(cores).size, cores.length, `${where}: at most one pick per core alliance`);
          for (const id of ids) seen.add(id);
        }
        assert.equal(seen.size, Math.min(PRTS_DIY_POOL.length, 4 * slots.length), `seed ${seed}: the team spreads the pool`);
      }
    }
  } finally {
    h.m.dispose();
  }
});

test('PRTS custom picks: a human seat under AI control keeps its own picks, and the PRTS seats draft without it', () => {
  const human = Object.freeze({
    chess_char_6_diy1_a: { charId: 'char_4182_oblvns', skillIndex: 0, uniEquipId: 'uniequip_002_oblvns' },
    chess_char_6_diy2_a: { charId: 'char_4231_clemnt', skillIndex: 0, uniEquipId: null },
  });
  const seats = [{ seat: 0, playerId: 'p_0', name: 'P0', isBot: false, connected: true, diy: human }, ...botSeats(4).slice(1)];
  const h = setupMatch({ seed: 42, seats });
  try {
    const ps = h.m.order[0];
    const off = offOf(h.m);
    const hers = prtsDiyLoadout({ seed: 42, seat: 0, teamSeats: [0, 1, 2, 3], slots: PRTS_DIY_T6_SLOTS, gd: h.m.gd, off });
    assert.notDeepEqual(hers, human, 'precondition: her own loadout for the seat would differ');
    h.m.setAutoplay(ps, true);
    assert.ok(ps.autoplay, 'the seat is under AI control');
    assert.equal(h.m.botFor(ps)?.id, 'prts', 'PRTS plays it');
    assert.deepEqual(ps.diy, human, 'the human\'s picks, skills included');
    for (const bot of h.m.order.slice(1)) {
      const expect = prtsDiyLoadout({ seed: 42, seat: bot.seat, teamSeats: [1, 2, 3], slots: PRTS_DIY_T6_SLOTS, gd: h.m.gd, off });
      assert.deepEqual(bot.diy, expect, `seat ${bot.seat}: drafted among the three PRTS seats only`);
    }
  } finally {
    h.m.dispose();
  }
});

test('PRTS custom picks: the recorded loadout is the one fielded, skill included', () => {
  const h = setupMatch({ seed: 42, seats: botSeats(4) });
  try {
    installRecorder(h.m);
    const record = finishRecord(h.m, null);
    for (const ps of h.m.order) {
      const setup = record.seats.find((s) => s.seat === `s${ps.seat}`)?.setup;
      assert.deepEqual(setup?.diy, JSON.parse(JSON.stringify(ps.diy)), `seat ${ps.seat}: the record's custom picks`);
      for (const [slot, p] of Object.entries(setup.diy)) {
        for (const id of [slot, h.m.gd.chess(slot).goldenId]) {
          const rec = ps.gd.chess(id);
          assert.equal(rec.charId, p.charId, `seat ${ps.seat} ${id}: the operator`);
          assert.equal(rec.skill.skillId, rec.skills[p.skillIndex].skillId, `seat ${ps.seat} ${id}: the recorded skill is the fielded one`);
        }
      }
    }
  } finally {
    h.m.dispose();
  }
});

// ---- the match's bans steer the draft (the owner's decision of 2026-12-20) ----

/**
 * The draft before bans steered it (botPrtsMacro.js prtsDiyLoadout as committed before 2026-12-20, on today's pool):
 * untaken fitting picks in rank order, else any fitting pick in rank order; measured slots first. The reference for
 * "nothing banned plays as before".
 */
function draftWithoutBans({ seed, seat, teamSeats, slots, gd }) {
  const team = [...new Set([...teamSeats, seat])].sort((a, b) => a - b);
  const ranked = prtsDiyRanked(seed, gd);
  const start = Math.floor(createRng(deriveSeed((Number(seed) >>> 0) || 1, 'prts-diy-order'))() * team.length);
  const forward = team.map((_, i) => team[(start + i) % team.length]);
  const held = new Map(team.map((s) => [s, []]));
  const taken = new Set();
  for (let round = 0; round < slots.length; round++) {
    for (const s of round % 2 ? [...forward].reverse() : forward) {
      const mine = held.get(s);
      const fits = (r) => !mine.some((x) => x.entry.charId === r.entry.charId)
        && !r.core.some((b) => mine.some((x) => x.core.includes(b)));
      const pick = ranked.find((r) => fits(r) && !taken.has(r.entry.charId)) ?? ranked.find(fits);
      if (pick) {
        mine.push(pick);
        taken.add(pick.entry.charId);
      }
    }
  }
  const out = {};
  const rest = [];
  for (const r of held.get(seat)) {
    const slot = slots.find((id) => !(id in out) && r.entry.tableSlots.includes(id));
    if (slot) {
      out[slot] = { charId: r.entry.charId, skillIndex: r.skillIndex, uniEquipId: r.entry.uniEquipId };
    } else {
      rest.push(r);
    }
  }
  for (const r of rest) {
    out[slots.find((id) => !(id in out))] = { charId: r.entry.charId, skillIndex: r.skillIndex, uniEquipId: r.entry.uniEquipId };
  }
  return Object.fromEntries(slots.filter((id) => id in out).map((id) => [id, out[id]]));
}

/** Every seat's T6 loadout of a four-seat PRTS team for a seed and ban list. */
const teamT6 = (seed, gd, off) => [0, 1, 2, 3].map((seat) => prtsDiyLoadout({ seed, seat, teamSeats: [0, 1, 2, 3], slots: PRTS_DIY_T6_SLOTS, gd, off }));

test('PRTS custom picks: Logos is never drafted, in any slot set or seed', () => {
  const h = setupMatch({ seed: 5, seats: botSeats(4) });
  try {
    for (const seed of SEEDS) {
      for (const slots of [PRTS_DIY_T6_SLOTS, PRTS_DIY_ALL_SLOTS]) {
        for (let seat = 0; seat < 4; seat++) {
          const picks = prtsDiyLoadout({ seed, seat, teamSeats: [0, 1, 2, 3], slots, gd: h.m.gd });
          assert.ok(Object.values(picks).every((p) => p.charId !== LOGOS), `seed ${seed} seat ${seat}`);
        }
      }
    }
  } finally {
    h.m.dispose();
  }
});

test('PRTS custom picks: with nothing banned, the loadouts are the draft of before on the eight picks', () => {
  const h = setupMatch({ seed: 5, seats: botSeats(4) });
  try {
    const gd = h.m.gd;
    for (const seed of SEEDS) {
      for (const teamSeats of [[0], [0, 1], [0, 1, 2], [0, 1, 2, 3]]) {
        for (const seat of teamSeats) {
          const opts = { seed, seat, teamSeats, slots: PRTS_DIY_T6_SLOTS, gd };
          assert.deepEqual({ ...prtsDiyLoadout({ ...opts, off: [] }) }, draftWithoutBans(opts), `seed ${seed} team ${teamSeats} seat ${seat}`);
        }
      }
    }
  } finally {
    h.m.dispose();
  }
});

test('PRTS custom picks: a banned alliance\'s pick is never drafted while other picks remain', () => {
  const h = setupMatch({ seed: 5, seats: botSeats(4) });
  try {
    const gd = h.m.gd;
    const ranked = prtsDiyRanked(5, gd);
    const cores = [...new Set(ranked.flatMap((r) => r.core))].sort();
    assert.ok(cores.length >= 4, `precondition: the pool has core alliance picks (${cores})`);
    const coreOf = (charId) => ranked.find((r) => r.entry.charId === charId).core;
    for (const bond of cores) {
      for (const seed of SEEDS.slice(0, 12)) {
        const team = teamT6(seed, gd, [bond]);
        const ids = team.flatMap((picks) => Object.values(picks).map((p) => p.charId));
        assert.equal(ids.length, 8, `${bond} seed ${seed}: every slot filled`);
        assert.ok(ids.every((id) => !coreOf(id).includes(bond)), `${bond} seed ${seed}: no ${bond} pick (${ids})`);
        // seven picks are left for eight slots: the one shared pick has no core alliance
        const shared = ids.filter((id, i) => ids.indexOf(id) !== i);
        assert.equal(shared.length, 1, `${bond} seed ${seed}: one pick shared`);
        assert.deepEqual(coreOf(shared[0]), [], `${bond} seed ${seed}: the shared pick ${shared[0]} has no core alliance`);
      }
    }
  } finally {
    h.m.dispose();
  }
});

test('PRTS custom picks: the fallback order when many alliances are banned', () => {
  const h = setupMatch({ seed: 5, seats: botSeats(4) });
  try {
    const gd = h.m.gd;
    const ranked = prtsDiyRanked(5, gd);
    const coreOf = (charId) => ranked.find((r) => r.entry.charId === charId).core;
    const cores = [...new Set(ranked.flatMap((r) => r.core))].sort();
    const noCore = ranked.filter((r) => r.core.length === 0).map((r) => r.entry.charId).sort();
    assert.ok(noCore.length >= 2, `precondition: picks with no core alliance (${noCore})`);
    for (const seed of SEEDS.slice(0, 12)) {
      // all but one core alliance banned: the one core pick left goes to one seat, every shared pick has no core alliance
      const keep = cores[seed % cores.length];
      const team = teamT6(seed, gd, cores.filter((b) => b !== keep));
      const ids = team.flatMap((picks) => Object.values(picks).map((p) => p.charId));
      assert.equal(ids.length, 8, `seed ${seed}: every slot filled`);
      assert.ok(ids.every((id) => coreOf(id).length === 0 || coreOf(id).includes(keep)), `seed ${seed}: only the ${keep} pick and no-alliance picks (${ids})`);
      const sharedIds = new Set(ids.filter((id, i) => ids.indexOf(id) !== i));
      assert.ok([...sharedIds].every((id) => coreOf(id).length === 0), `seed ${seed}: shared picks have no core alliance (${[...sharedIds]})`);
      assert.ok(ids.some((id) => coreOf(id).includes(keep)), `seed ${seed}: the ${keep} pick still fielded`);
      // every core alliance banned: only no-alliance picks, all of them fielded
      const none = teamT6(seed, gd, cores).flatMap((picks) => Object.values(picks).map((p) => p.charId));
      assert.ok(none.every((id) => coreOf(id).length === 0), `seed ${seed}: only no-alliance picks (${none})`);
      assert.deepEqual([...new Set(none)].sort(), noCore, `seed ${seed}: every no-alliance pick fielded`);
      // every alliance of every pick off (no real match bans 协防; the last step): a full loadout from what is left,
      // the draft of no bans
      const all = [...new Set(ranked.flatMap((r) => r.bonds))];
      assert.deepEqual(teamT6(seed, gd, all), teamT6(seed, gd, []), `seed ${seed}: anything left, in rank order`);
    }
  } finally {
    h.m.dispose();
  }
});

test('PRTS custom picks: the same seed and bans give the same loadouts, and a real match fields no banned pick', () => {
  const h = setupMatch({ seed: 5, seats: botSeats(4) });
  try {
    const gd = h.m.gd;
    for (const seed of SEEDS.slice(0, 8)) {
      const off = ['victoriaShip', 'yanShip'];
      assert.deepEqual(teamT6(seed, gd, off), teamT6(seed, gd, [...off].reverse()), `seed ${seed}: the ban order does not matter`);
      assert.deepEqual(teamT6(seed, gd, off), teamT6(seed, gd, off), `seed ${seed}: the same answer twice`);
    }
  } finally {
    h.m.dispose();
  }
  // a seed whose drawn bans hit a pick of the pool: no seat holds it, and every slotted pick has its stock
  let hit = 0;
  for (const seed of SEEDS.slice(0, 16)) {
    const m = setupMatch({ seed, seats: botSeats(4) }).m;
    try {
      const off = new Set(offOf(m));
      const ranked = prtsDiyRanked(seed, m.gd);
      const bannedIds = ranked.filter((r) => r.core.length > 0 && r.core.every((b) => off.has(b))).map((r) => r.entry.charId);
      if (bannedIds.length) {
        hit++;
      }
      for (const ps of m.order) {
        const ids = Object.values(ps.diy).map((p) => p.charId);
        assert.equal(ids.length, 2, `seed ${seed} seat ${ps.seat}: two tier 6 picks`);
        assert.ok(ids.every((id) => !bannedIds.includes(id)), `seed ${seed} seat ${ps.seat}: no banned pick (${ids}; banned ${bannedIds})`);
        assert.deepEqual([...ps.diyBanned], [], `seed ${seed} seat ${ps.seat}: every slotted pick has stock`);
        assert.deepEqual(ps.diy, prtsDiyPicksFor(m, ps.seat, PRTS_DIY_T6_SLOTS), `seed ${seed} seat ${ps.seat}: the tactic's answer`);
      }
    } finally {
      m.dispose();
    }
  }
  assert.ok(hit > 0, 'some seed bans an alliance of the pool');
});
