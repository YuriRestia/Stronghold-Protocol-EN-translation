// Pillar 1-l Hyper converter cash-out & Golden converter merging:
// (1) prtsChooseLineup fields Golden *Dusk + Astgenne Alter + Saria at LP=9 when unlocked,
// (2) protectPrtsEnginePieces protects Dusk, Astgenne Alter, and Saria above extra Swire Alter copies,
// (3) naturalInfiniteSteps buys copy #2 of Dusk / Astgenne Alter and a 2nd Saria even during hotSpin (freeHand = 3),
// (4) prtsEngineSync sale-locks R8+ unblocked converters.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { protectPrtsEnginePieces, prtsChooseLineup } from '../../server/match/botPrtsEconomy.js';
import { naturalInfiniteSteps } from '../../server/match/botPrtsEngine.js';
import { prtsEngineSync } from '../../server/match/botPrtsRetrigger.js';
import { prtsState } from '../../server/match/botPrtsMacro.js';
import {
  ASTGENNE_BASE,
  DUSK_BASE,
  MOUNTAIN_BASE,
  SARIA_BASE,
  SWIRE_ALTER_BASE,
} from '../../server/match/botPrtsRoles.js';
import { give, makeMatch } from './harness.js';

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i,
  playerId: `ai_${i}`,
  name: `AI${i}`,
  isBot: true,
  connected: true,
}));

function makeHyper(seed = 71, { round = 12, lp = 9, funds = 20, level = 6 } = {}) {
  const h = makeMatch({
    mode: 'coop',
    difficulty: 'ABYSS',
    fake: true,
    seed,
    seats: botSeats(4),
    botStrategy: 'prts',
  });
  h.start();
  h.toPrep(1);
  const m = h.m;
  const gd = m.gd;
  const ps = m.order[0];
  m.order[0].bandId = 'band_jesica';
  m.order[1].bandId = 'band_amedic';
  m.order[2].bandId = 'band_orchid';
  m.order[3].bandId = 'band_pepe';
  m.round = round;
  ps.lp = lp;
  ps.funds = funds;
  ps.shop.level = level;
  ps.shop.upgradePrice = 8;
  m.order[1].lp = 6;
  m.order[2].lp = 6;
  m.order[3].lp = 6;
  for (const p of ps.allChess()) {
    const loc = ps.find(p.uid);
    if (loc?.area === 'board') ps.board.delete(loc.key);
    else if (loc?.area === 'hand') ps.hand[loc.idx] = null;
    else if (loc?.area === 'temp') ps.temp[loc.idx] = null;
  }
  ps.bonds = {};
  ps.layers = {};
  m.disabledBonds = new Set();
  ps.botStrategyState = { prts: { role: 'hyper', designatedRole: 'hyper', focus: 'yanShip' } };
  ps.recompute();
  return { m, gd, ps };
}

function unlockInvest(m, ps, layers = 110) {
  give(m, ps, 'chess_char_1_16_a', 'hand'); // Tin Man
  give(m, ps, 'chess_char_2_19_a', 'hand'); // Kafka
  const mtn = give(m, ps, MOUNTAIN_BASE, 'hand');
  ps.recompute();
  ps.layers.investShip = layers;
  if (ps.bonds.investShip) {
    ps.bonds.investShip.active = true;
    ps.bonds.investShip.tier = layers >= 100 ? 2 : 1;
    ps.bonds.investShip.layers = layers;
  }
  return mtn;
}

test('Pillar 1-l: prtsChooseLineup fields Golden *Dusk + Astgenne Alter + Saria at LP=9 when unlocked', () => {
  const { m, gd, ps } = makeHyper(71, { round: 12, lp: 9, funds: 20, level: 6 });
  try {
    unlockInvest(m, ps, 110);
    const duskGold = give(m, ps, gd.goldenIdOf(DUSK_BASE), 'hand');
    const ast = give(m, ps, ASTGENNE_BASE, 'hand');
    const saria = give(m, ps, SARIA_BASE, 'hand');
    // Pad with plain filler units so board must choose carefully (deployCap = 8).
    give(m, ps, 'chess_char_1_01_a', 'hand');
    give(m, ps, 'chess_char_1_02_a', 'hand');
    give(m, ps, 'chess_char_1_03_a', 'hand');
    give(m, ps, 'chess_char_1_04_a', 'hand');
    give(m, ps, 'chess_char_1_05_a', 'hand');
    give(m, ps, 'chess_char_1_06_a', 'hand');
    give(m, ps, 'chess_char_1_07_a', 'hand');
    ps.round.gainedChess = 12;
    ps.round.spent = 24;
    ps.recompute();

    const { set } = prtsChooseLineup(m, ps);
    const uids = new Set(set.map((p) => p.uid));
    assert.ok(uids.has(duskGold.uid), 'Golden *Dusk should be fielded at LP=9 unlocked');
    assert.ok(uids.has(ast.uid), 'Astgenne Alter should be fielded at LP=9 unlocked');
    assert.ok(uids.has(saria.uid), 'Saria should be fielded alongside active converters at LP=9 unlocked');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-l: protectPrtsEnginePieces prioritizes Dusk, Astgenne Alter, and Saria above extra Swire Alter copies', () => {
  const { m, ps } = makeHyper(72, { round: 11, lp: 12, funds: 20, level: 6 });
  try {
    unlockInvest(m, ps, 110);
    // Activate visiShip as well (2 distinct visi bases) + 3 Swire Alter copies.
    give(m, ps, 'chess_char_5_21_a', 'board', [10, 4]); // Santalla
    give(m, ps, 'chess_char_1_11_a', 'board', [10, 5]); // Skgoat
    give(m, ps, SWIRE_ALTER_BASE, 'hand');
    give(m, ps, SWIRE_ALTER_BASE, 'hand');
    give(m, ps, SWIRE_ALTER_BASE, 'hand');
    const dusk = give(m, ps, DUSK_BASE, 'hand');
    const ast = give(m, ps, ASTGENNE_BASE, 'hand');
    const saria = give(m, ps, SARIA_BASE, 'hand');
    ps.recompute();
    ps.layers.investShip = 110;
    if (ps.bonds.investShip) {
      ps.bonds.investShip.active = true;
      ps.bonds.investShip.tier = 2;
      ps.bonds.investShip.layers = 110;
    }

    protectPrtsEnginePieces(m, ps, { role: 'hyper' });
    const kept = ps._advisorBought?.uids || new Set();
    assert.ok(kept.has(dusk.uid), 'Dusk must be protected above extra Swire Alter copies');
    assert.ok(kept.has(ast.uid), 'Astgenne Alter must be protected above extra Swire Alter copies');
    assert.ok(kept.has(saria.uid), 'Saria must be protected above extra Swire Alter copies');
  } finally {
    m.dispose();
  }
});

test('Pillar 1-l: naturalInfiniteSteps buys converter merge copy and 2nd Saria even during hotSpin with freeHand=3', () => {
  const cases = [
    { name: 'Dusk copy #2', owned: [DUSK_BASE], shopId: DUSK_BASE },
    { name: 'Astgenne Alter copy #2', owned: [ASTGENNE_BASE], shopId: ASTGENNE_BASE },
    { name: 'Saria copy #2', owned: [DUSK_BASE, SARIA_BASE], shopId: SARIA_BASE },
  ];
  for (const tc of cases) {
    const { m, gd, ps } = makeHyper(73, { round: 11, lp: 10, funds: 12, level: 6 });
    try {
      // 3 investShip bases in hand (unlocked 110L) + owned target(s) -> fill hand to exactly 3 free slots.
      unlockInvest(m, ps, 110);
      for (const id of tc.owned) give(m, ps, id, 'hand');
      while (ps.hand.filter((x) => !x).length > 3) {
        give(m, ps, 'chess_char_1_01_a', 'hand');
      }
      ps.recompute();
      ps.layers.investShip = 110;
      if (ps.bonds.investShip) {
        ps.bonds.investShip.active = true;
        ps.bonds.investShip.tier = 2;
        ps.bonds.investShip.layers = 110;
      }
      const price = gd.chessPrice(tc.shopId);
      ps.shop.slots = [
        { kind: 'chess', id: tc.shopId, price, basePrice: price, sold: false, frozen: false },
      ];
      ps.shop.freeRefreshes = 0;

      const beforeCount = ps.allChess().filter((p) => gd.baseIdOf(p.id) === tc.shopId).length;
      const gen = naturalInfiniteSteps(m, ps, { maxActions: 5, reserve: 0 });
      for (let i = 0; i < 4; i++) {
        if (gen.next().done) break;
      }
      const afterCount = ps.allChess().filter((p) => gd.baseIdOf(p.id) === tc.shopId).length;
      assert.ok(afterCount > beforeCount, `${tc.name} should be bought during hotSpin with freeHand=3`);
    } finally {
      m.dispose();
    }
  }
});

test('Pillar 1-l: prtsEngineSync sale-locks R8+ unblocked converters', () => {
  const { m, gd, ps } = makeHyper(74, { round: 10, lp: 12, funds: 20, level: 5 });
  try {
    unlockInvest(m, ps, 110);
    const dusk = give(m, ps, DUSK_BASE, 'hand');
    const ast = give(m, ps, ASTGENNE_BASE, 'hand');
    ps.recompute();

    prtsEngineSync(m, ps, { gd });
    const keepUids = prtsState(ps).engineKeep?.uids || [];
    assert.ok(keepUids.includes(dusk.uid), 'prtsEngineSync must sale-lock Dusk at R8+');
    assert.ok(keepUids.includes(ast.uid), 'prtsEngineSync must sale-lock Astgenne Alter at R8+');
  } finally {
    m.dispose();
  }
});
