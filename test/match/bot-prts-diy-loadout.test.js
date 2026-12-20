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
import { DATA, makeMatch } from './harness.js';

/** The skills agreed with the owner on 2026-12-20 (playbook DR7b), 0-based: S2 = 1, S3 = 2. */
const AGREED = Object.freeze({
  char_1050_chen3: [2], // Ch'en the Dawnstreak
  char_4152_morphs: [2], // Morpheus
  char_4247_oxi: [2], // Talulah
  char_1035_wisdel: [2], // Wiš'adel
  char_4133_logos: [2], // Logos
  char_4182_oblvns: [2], // Sakiko Togawa
  char_1052_kalts2: [1], // Kal'tsit Esperanta
  char_4231_clemnt: [1, 2], // Clementia
  char_1015_aglna2: [1, 2], // Angelina the Mellow Wish
});
const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
const botSeats = (n) => Array.from({ length: n }, (_, i) => ({ seat: i, playerId: `ai_${i}`, name: `AI-${i + 1}`, isBot: true, connected: true }));
const setupMatch = (o) => makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, botStrategy: 'prts', ...o });
const loadouts = (m) => m.order.map((ps) => ps.diy);

test('PRTS custom picks: the pool is the nine agreed picks with the agreed skill rules', () => {
  assert.deepEqual(Object.fromEntries(PRTS_DIY_POOL.map((e) => [e.charId, [...e.skills]])), AGREED);
  for (const e of PRTS_DIY_POOL) {
    assert.ok(e.tableSlots.length > 0, `${e.charId}: measured in some slot`);
    assert.ok(e.tableSlots.every((s) => PRTS_DIY_ALL_SLOTS.includes(s)), `${e.charId}: table slots are custom slots`);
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
    const hers = prtsDiyLoadout({ seed: 42, seat: 0, teamSeats: [0, 1, 2, 3], slots: PRTS_DIY_T6_SLOTS, gd: h.m.gd });
    assert.notDeepEqual(hers, human, 'precondition: her own loadout for the seat would differ');
    h.m.setAutoplay(ps, true);
    assert.ok(ps.autoplay, 'the seat is under AI control');
    assert.equal(h.m.botFor(ps)?.id, 'prts', 'PRTS plays it');
    assert.deepEqual(ps.diy, human, 'the human\'s picks, skills included');
    for (const bot of h.m.order.slice(1)) {
      const expect = prtsDiyLoadout({ seed: 42, seat: bot.seat, teamSeats: [1, 2, 3], slots: PRTS_DIY_T6_SLOTS, gd: h.m.gd });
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
