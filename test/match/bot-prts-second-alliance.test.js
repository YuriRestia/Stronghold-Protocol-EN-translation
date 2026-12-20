// PRTS second alliances chosen by value (server/match/botPrtsSecondAlliance.js; crew-docs/PRTS-playbook.md row UV19).
// The players' pairings are a guideline, kept here as a fixture of preferred and pointless pairs and asserted only as
// "preferred ranks above pointless", never as exact picks (the owner's correction, 2026-12-20). Alliances by id; the
// English names (data/i18n/en.json) are in the comments only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { buildPrtsRoundPlan, prtsState } from '../../server/match/botPrtsMacro.js';
import { prtsCenterpiece, prtsSecondAlliances, secondAllianceWorth } from '../../server/match/botPrtsSecondAlliance.js';
import { recurringSupply } from '../../server/match/botPrtsTraits.js';
import { makeMatch } from './harness.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// The players' answers (I:/ClaudeCrew/9 questions.txt, question 1), core alliance → second alliances. `preferred`:
// named as the pick or "nice"; `weak`: named as cope, not necessary or outclassed (still not a mistake: "No one will say
// no to more benefits"); `pointless`: the owner's own examples of a benefit the core cannot use. `unvalued`: a preferred
// pair whose benefit the reading does not value yet (the reason in the value).
const PAIRINGS = Object.freeze({
  // Kjerag: Agile or Swift, Arcane for Pramanix the Prerita, Foresight / Marvel fine; Swift + Precision outclassed
  kjeragShip: {
    preferred: ['skillfulShip', 'swiftShip', 'arcaneShip', 'visiShip', 'miraShip'],
    weak: ['preciShip'],
  },
  // Yan: anything that makes money, Arcane, Agile; Raid with Yan is pointless (the owner)
  yanShip: {
    preferred: ['arcaneShip', 'skillfulShip', 'visiShip', 'miraShip', 'investShip'],
    pointless: ['raidShip'],
    unvalued: { investShip: "Investor's obtain-trait repeat is not valued by the second-alliance reading" },
  },
  // Victoria: Agile, Arcane and Precision nice; Raid and Swift as main second alliances are cope
  victoriaShip: { preferred: ['skillfulShip', 'arcaneShip', 'preciShip'], weak: ['raidShip', 'swiftShip'] },
  // Kazimierz: the economy branch (Investor, Kjerag, Swift, 50 Raid, Foresight) and the Raid / Resilient branch
  kazimierzShip: { preferred: ['raidShip', 'indomShip', 'investShip', 'kjeragShip', 'swiftShip', 'visiShip'] },
  // Ægir: Agile or Raid; Resilient only with an early Specter the Unchained; Arcane not necessary; Durable early only
  egirShip: { preferred: ['skillfulShip', 'raidShip'], weak: ['arcaneShip', 'indomShip', 'steadShip'] },
  // Siracusa: Swift and either Kjerag, Victoria or Arcane as a damage amp
  siracusaShip: { preferred: ['swiftShip', 'kjeragShip', 'victoriaShip', 'arcaneShip'] },
  // Sargon: Precision, Swift, Arcane; Agile adds little (the core gives attack speed); Raid is pointless (the owner)
  sargonShip: { preferred: ['preciShip', 'swiftShip', 'arcaneShip'], weak: ['skillfulShip'], pointless: ['raidShip'] },
});

// "At or near zero": the worth of a pointless pair, in buy-score points (a deals unit is 16 points, NEED_JOB_WORTH)
const NEAR_ZERO = 0.5;

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

/** A co-op ABYSS match of PRTS seats with seat 0 emptied, at `round`, nothing banned. */
function seat(seed, { round = 10, level = 5 } = {}) {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed, seats: botSeats(4), botStrategy: 'prts' });
  h.start();
  h.toPrep(1);
  const p0 = h.m.order[0];
  h.m.round = round;
  h.m.disabledBonds = [];
  for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
    if (q?.kind === 'chess') p0.sell(q.uid);
    else if (q?.kind === 'item') p0.destroy(q.uid);
  }
  p0.shop.level = level;
  p0.botStrategyState = { prts: { role: 'anchor', foresight: true } };
  return { h, m: h.m, gd: h.m.gd, p0 };
}

/**
 * Takes out of the pool every member of `bondId` whose traits supply it stacks (recurringSupply with the alliance
 * lit): the alliance then has no way to gain stacks (playbook UV1), so only its base benefit is left to read.
 */
function withoutStackSources(m, gd, ps, bondId) {
  const lit = { gd, owned: { bases: new Set(), counts: new Map([[bondId, 99]]) } };
  const sources = new Set((gd.bond(bondId).members || [])
    .filter((id) => (recurringSupply(m, ps, lit, gd.chess(id)).get(bondId) || 0) > 0)
    .map((id) => gd.baseIdOf(id)));
  for (const [id, e] of m.pool.entries) {
    if (sources.has(gd.baseIdOf(id))) e.left = 0;
  }
  return sources;
}

const worthOf = (read, id) => read.ranked.find((o) => o.id === id)?.worth ?? null;

test('PRTS second alliance: preferred pairs rank above the pointless ones (players\' pairings, a guideline)', (t) => {
  for (const seed of [777, 42]) {
    const { m, gd, p0 } = seat(seed);
    try {
      // Raid with no way to gain stacks: its benefit is moving idle members next to enemies (a reposition), and the
      // 50-stack attack speed it gives every operator stays out of reach
      withoutStackSources(m, gd, p0, 'raidShip');
      for (const [core, pairs] of Object.entries(PAIRINGS)) {
        const read = prtsSecondAlliances(m, p0, core);
        const row = read.ranked.map((o) => `${o.id} ${o.worth.toFixed(1)}`).join(', ');
        t.diagnostic(`seed ${seed} ${core}: picked ${read.picked.join('/') || 'none'}; ${row}`);
        for (const bad of pairs.pointless || []) {
          const low = worthOf(read, bad) ?? 0;
          assert.ok(low <= NEAR_ZERO, `${core} + ${bad} is pointless: worth ${low} at or near zero`);
          for (const good of pairs.preferred) {
            if (pairs.unvalued?.[good]) continue;
            const w = worthOf(read, good);
            assert.ok(w != null && w > low, `${core}: ${good} (${w}) ranks above ${bad} (${low})`);
          }
        }
      }
    } finally {
      m.dispose();
    }
  }
});

test('PRTS second alliance: Sargon ranks Swift above Agile at the same stacks (the core already gives attack speed)', () => {
  const { m, p0 } = seat(777);
  try {
    // both at the stacks of their own milestone (data/bonds.json power_bond_stack_cnt 40 for both): Agile's attack
    // speed reaches more tiles, Swift's SP on skill end reaches every operator and so more Sargon skill starts
    p0.layers.swiftShip = 40;
    p0.layers.skillfulShip = 40;
    const read = prtsSecondAlliances(m, p0, 'sargonShip');
    const swift = worthOf(read, 'swiftShip');
    const agile = worthOf(read, 'skillfulShip');
    assert.ok(swift > agile, `Swift ${swift} above Agile ${agile}`);
    // the reason is the owner's: Sargon gives attack speed at face value, so more of it is discounted
    assert.ok(read.centerpiece.supply.aspd > 0, 'Sargon gives attack speed');
  } finally {
    m.dispose();
  }
});

test('PRTS second alliance: Kjerag takes Agile, Precision and Swift as a positive benefit', () => {
  for (const seed of [777, 42]) {
    const { m, p0 } = seat(seed);
    try {
      const cp = prtsCenterpiece(m, p0, 'kjeragShip');
      for (const id of ['skillfulShip', 'preciShip', 'swiftShip']) {
        const r = secondAllianceWorth(m, p0, cp, id, { slots: 2 });
        assert.ok(r.best && r.best.benefit > 0 && r.best.worth > 0, `seed ${seed} Kjerag + ${id}: ${JSON.stringify(r.best)}`);
      }
    } finally {
      m.dispose();
    }
  }
});

test('PRTS second alliance: the same state gives the same list', () => {
  const runs = [0, 1].map(() => {
    const { m, p0 } = seat(777);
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
  const { m, p0 } = seat(777);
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
  const { m, p0 } = seat(777, { round: 6 });
  try {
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

test('PRTS second alliance: no alliance id in the decision module, and the fixed order is gone', () => {
  const src = readFileSync(path.join(ROOT, 'server/match/botPrtsSecondAlliance.js'), 'utf8');
  const code = src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(/['"`][A-Za-z]+Ship['"`]/.test(code), false, 'no alliance id literal');
  assert.equal(/chess_char_|band_[a-z]/.test(code), false, 'no operator or strategy id');
  const macro = readFileSync(path.join(ROOT, 'server/match/botPrtsMacro.js'), 'utf8');
  assert.equal(/ADDON_ENGINE_ORDER/.test(macro), false, 'the fixed second-alliance order is retired');
});
