// PRTS trait reader (server/match/botPrtsTraits.js; crew-docs/PRTS-playbook.md rows 6h2, 6h3, 6j, 6j2): what each
// event pays, read from data/garrisons.json and data/bonds.json, the buy-and-sell rule (taken only above break-even)
// and the value of a stack supplier by what its stacks reach on her board. Operators by id; names from
// data/i18n/en.json in the comments only.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { allianceRow } from '../../server/match/botPrtsAllianceTable.js';
import {
  buildContext,
  findCycleCandidate,
  isBlockerRec,
  NEED_JOB_WORTH,
  prtsBuyScore,
  prtsNeedGain,
} from '../../server/match/botPrtsEconomy.js';
import { fieldModel, LayoutPlan } from '../../server/match/bot.js';
import { legalTiles, placeClass, tileKey } from '../../server/match/board.js';
import { findBestPrtsShopItem, peekSameBondResult } from '../../server/match/botPrtsItems.js';
import {
  drainKnockouts,
  drainPerSecond,
  drainStackGain,
  expectedKnockouts,
  respawnSeconds,
} from '../../server/match/botPrtsKnockouts.js';
import { prtsDefeatStackerPlan, prtsRedeployerPlan, prtsRefinedPlans } from '../../server/match/botPrtsPlacement.js';
import { projectionReach, prtsStackProjection } from '../../server/match/botPrtsStackProjection.js';
import { buildNormalWave } from '../../server/match/waves.js';
import { frontOf } from '../../server/sim/dir.js';
import { prtsUnitRow } from '../../server/match/botPrtsUnitProfile.js';
import {
  allianceDamageMul,
  allianceEffectValues,
  allianceEventEffects,
  allianceGainFor,
  classifyTraitTable,
  compareSupplyLines,
  copyFrontOperators,
  defeatStackTraits,
  enablerDeals,
  engineTarget,
  expectedRoundCounters,
  neighbourStackTraits,
  obtainRepeat,
  POINTS_PER_FUND,
  prtsNoteBattleGains,
  recurringSupply,
  stackSupplyPoints,
  SUPPLY_SHARED_W,
  traitBuyValues,
  traitsOf,
} from '../../server/match/botPrtsTraits.js';
import { prtsEngineState, prtsEngineSync } from '../../server/match/botPrtsRetrigger.js';
import { canHoldEngineBridges, naturalInfiniteSteps, scoreCycleShopSlot } from '../../server/match/botPrtsEngine.js';
import { prtsState } from '../../server/match/botPrtsMacro.js';
import { DATA, give, legalTileFor, makeMatch } from './harness.js';

const GREYY = 'chess_char_1_14_a'; // Agile; garrison_67_a: on sale +1 fund at the next prep
const TEXAS = 'chess_char_1_08_a'; // Siracusa, Solo; garrison_120_a: on sale a free refresh
const PROVENCE = 'chess_char_1_07_a'; // Siracusa; garrison_113_a: on obtain a free refresh
const VULPISFOGLIA = 'chess_char_3_18_a'; // Siracusa, Swift; garrison_71_a: on obtain +6 to her own alliances
const TIPPI = 'chess_char_2_13_a'; // Swift, Agile; garrison_80_a: on entering prep +2 to her own active alliances
const LAPPLAND = 'chess_char_2_16_a'; // Siracusa; garrison_123_a: first manual refresh of the round, +4 Siracusa
const GRAIN_BUDS = 'chess_char_2_04_a'; // Yan, Agile; garrison_31_a: prep end, +1 active Yan per operator obtained
const ASTGENNE = 'chess_char_6_16_a'; // garrison_121_a: prep end, +2 active Agile / Arcane per 3 funds spent
const SWIRE_WIT = 'chess_char_3_04_a'; // Swire the Elegant Wit, Yan / Investor; garrison_98_a: prep end +1 fund
const FLAMETAIL = 'chess_char_4_19_a'; // garrison_149_a: on obtain one operator of pool_char_pinus
const ARCHETTO = 'chess_char_3_21_a'; // Laterano, Agile; garrison_150_a: on entering prep +3 to active alliances
const INSIDER = 'chess_char_1_01_a'; // Laterano, Swift
const WILD_MANE = 'chess_char_1_19_a'; // Kazimierz, Swift
const LISKARM = 'chess_char_1_20_a';
const CAPER = 'chess_char_1_09_a';
const PROVENCE_ELITE = 'chess_char_1_07_b';
const UNDERFLOW = 'chess_char_1_04_a';
const INDIGO = 'chess_char_1_17_a';
const COMMUNICATOR = 'chess_item_2_06_e_a'; // Simple Communicator: a random operator sharing an alliance with the carrier

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

/** A co-op ABYSS match of PRTS seats with seat 0 emptied and set to `round` / `level` / `funds`. */
function seat(seed, { round, level, funds }) {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed, seats: botSeats(4), botStrategy: 'prts' });
  h.start();
  h.toPrep(1);
  const gd = h.m.gd;
  const p0 = h.m.order[0];
  h.m.round = round;
  h.m.disabledBonds = [];
  p0.bandId = 'band_justin';
  p0.lp = 25;
  for (const q of [...p0.board.values(), ...p0.hand, ...(p0.temp || [])]) {
    if (q?.kind === 'chess') p0.sell(q.uid);
    else if (q?.kind === 'item') p0.destroy(q.uid);
  }
  p0.hand.fill(null);
  p0.temp.fill(null);
  p0.offers = [];
  p0.shop.level = level;
  p0.shop.freeRefreshes = 0;
  p0.shop.frozen = false;
  p0.botStrategyState = { prts: { role: 'anchor', foresight: true } };
  p0.funds = funds;
  const setShop = (chessIds = [], itemId = null) => {
    const { chess, item } = gd.shopSlots(level);
    const slot = (kind, id) => (id ? {
      kind, id, basePrice: kind === 'chess' ? gd.chessPrice(id) : gd.itemPrice(id), frozen: false, sold: false,
    } : null);
    p0.shop.slots = [
      ...Array.from({ length: chess }, (_, i) => slot('chess', chessIds[i] ?? null)),
      ...Array.from({ length: item }, () => slot('item', itemId)),
    ];
    p0.shop.layout = { chess, item };
  };
  const field = (ids) => {
    for (const id of ids) give(h.m, p0, id, 'board', legalTileFor(h.m, p0, id));
    p0.recompute();
  };
  // operators whose traits act only in battle and do not scale with stacks, outside the alliances named here
  const plainTier = (tier, avoid = []) => Object.keys(DATA.chess).filter((id) => gd.tierOf(id) === tier
    && !gd.isGolden(id) && !gd.chess(id)?.diyFor && h.m.pool.left(gd.baseIdOf(id)) >= 3
    && traitsOf(gd, gd.chess(id)).every((t) => t.event === 'battle' && t.kind === 'combat')
    && !(gd.chess(id)?.bonds || []).some((b) => avoid.includes(b)));
  return { h, gd, p0, setShop, field, plainTier };
}

const kinds = (gd, id) => traitsOf(gd, gd.chess(id)).map((t) => `${t.event}:${t.kind}${t.counter ? `/${t.counter}` : ''}`);

test('PRTS traits: the reader classifies real traits by event and reward from the data (row 6h3)', () => {
  const { h, gd } = seat(40001, { round: 3, level: 2, funds: 0 });
  try {
    assert.deepEqual(kinds(gd, GREYY), ['sell:funds'], 'Greyy pays a fund next prep on sale');
    assert.equal(traitsOf(gd, gd.chess(GREYY))[0].amount, 1);
    assert.deepEqual(kinds(gd, TEXAS), ['sell:refresh'], 'Texas: a free refresh on sale');
    assert.deepEqual(kinds(gd, PROVENCE), ['obtain:refresh'], 'Provence: a free refresh on obtain');
    const vulp = traitsOf(gd, gd.chess(VULPISFOGLIA))[0];
    assert.deepEqual([vulp.event, vulp.kind, vulp.target, vulp.amount, vulp.requireActive], ['obtain', 'stacks', 'own', 6, false],
      'Vulpisfoglia: +6 stacks to her own alliances on obtain, no activation needed');
    const tippi = traitsOf(gd, gd.chess(TIPPI))[0];
    assert.deepEqual([tippi.event, tippi.kind, tippi.target, tippi.amount, tippi.requireActive, tippi.inBoard],
      ['prepStart', 'stacks', 'own', 2, true, true], 'Tippi: +2 to her own active alliances each prep, on the board');
    const lapp = traitsOf(gd, gd.chess(LAPPLAND))[0];
    assert.deepEqual([lapp.event, lapp.kind, lapp.amount, lapp.nthRefresh, lapp.bonds], ['refresh', 'stacks', 4, 1, ['siracusaShip']],
      'Lappland: a refresh-rewarding trait');
    assert.deepEqual(kinds(gd, GRAIN_BUDS), ['prepEnd:stacks/obtained'], 'Grain Buds counts operators obtained');
    assert.deepEqual(kinds(gd, ASTGENNE), ['prepEnd:stacks/spent'], 'Astgenne counts funds spent');
    const swire = traitsOf(gd, gd.chess(SWIRE_WIT))[0];
    assert.deepEqual([swire.event, swire.kind, swire.handIfActive], ['prepEnd', 'funds', ['yanShip', 'investShip']],
      'an Investor member: a fund each prep end, in the hand only with Yan or Investor active');
    assert.deepEqual(kinds(gd, FLAMETAIL), ['obtain:unit'], 'Flametail: an operator on obtain');

    // the alliances' own event effects (data/bonds.json buffs)
    const fx = allianceEventEffects(gd);
    assert.ok(fx.some((e) => e.bond === 'investShip' && e.kind === 'repeat' && e.atLayers === 0 && e.times === 2));
    assert.ok(fx.some((e) => e.bond === 'investShip' && e.kind === 'repeat' && e.atLayers === 100 && e.times === 3));
    assert.ok(fx.some((e) => e.bond === 'visiShip' && e.kind === 'funds' && e.every === 10 && e.amount === 2));
    assert.ok(fx.some((e) => e.bond === 'visiShip' && e.kind === 'price' && e.bb.layer2 === 150));

    const table = classifyTraitTable(gd);
    for (const k of ['obtain:funds', 'obtain:refresh', 'obtain:stacks', 'obtain:unit', 'obtain:item', 'sell:funds',
      'sell:refresh', 'sell:offer', 'prepStart:stacks', 'prepEnd:stacks', 'prepEnd:funds', 'refresh:stacks',
      'prepEnd:stacks/obtained', 'prepEnd:stacks/spent']) {
      assert.ok(table[k] > 0, `${k} is read for some operator: ${JSON.stringify(table)}`);
    }
  } finally {
    h.m.dispose();
  }
});

test('PRTS traits: a neighbour trait feeds the operator in front or behind; projected and laid out (UV30)', () => {
  const { h, gd, p0 } = seat(40001, { round: 10, level: 5, funds: 0 });
  try {
    // the reader, from the records: every SERVER_ADD_BOND_POSITION trait, its side from bbStr.dir and its amount
    // bb.count (server/sim/content/garrisons/meta.js:203-216)
    let read = 0;
    for (const id of Object.keys(DATA.chess)) {
      const rec = gd.chess(id);
      const recs = (rec?.garrisonIds || []).map((g) => gd.garrison(g)).filter((g) => g?.effectKey === 'SERVER_ADD_BOND_POSITION');
      assert.deepEqual(neighbourStackTraits(gd, rec).map((t) => [t.side, t.amount]),
        recs.map((g) => [g.bbStr?.dir === 'behind' ? -1 : 1, Number(g.bb?.count)]), id);
      read += recs.length;
    }
    assert.ok(read > 0, 'some operator holds one');
    // no trait that makes stacks, normal and elite (so only the neighbour bonus differs below)
    const plain = (id) => [id, gd.goldenIdOf(gd.baseIdOf(id))].every((x) => !x || !gd.chess(x)
      || traitsOf(gd, gd.chess(x)).every((t) => !['stacks', 'battleStacks', 'grant'].includes(t.kind)));
    const usable = (id) => gd.chess(id) && !gd.isGolden(id) && !gd.chess(id).diyFor && !gd.chess(id).isHidden && plain(id);
    const map = p0.deployMap();
    const tiles = (id) => legalTiles(map, placeClass(p0, gd.chess(id))).map(([r, c]) => tileKey(r, c));
    // Archetto (front, prep start, +3; her elite +6) and an Agile member she can stand in front of it
    const [holder] = neighbourStackTraits(gd, gd.chess(ARCHETTO));
    assert.equal(holder.side, 1);
    const member = gd.bond('skillfulShip').members.filter((id) => id !== ARCHETTO && usable(id)).sort()[0];
    const other = Object.keys(DATA.chess).filter((id) => usable(id) && !(gd.chess(id).bonds || []).includes('skillfulShip')
      && (gd.chess(id).bonds || []).length > 0).sort()[0];
    assert.ok(member && other, 'a plain Agile member and a plain operator of another alliance');
    // the projection counts it a prep (the boss round's prep included) when the lineup gives it an Agile neighbour
    const ctx = { gd };
    const fed = prtsStackProjection(h.m, p0, ctx, 'skillfulShip', { lineup: [{ id: ARCHETTO }, { id: member }] });
    const none = prtsStackProjection(h.m, p0, ctx, 'skillfulShip', { lineup: [{ id: ARCHETTO }, { id: other }] });
    assert.ok(fed.boss - none.boss >= holder.amount * fed.battles.length - 1e-9,
      `${fed.boss} vs ${none.boss}: +${holder.amount} for each of ${fed.battles.length} preps at least`);
    assert.ok(fed.sources.some((s) => s.id === ARCHETTO && s.from === 'neighbour'), 'credited to the holder');
    assert.ok(!none.sources.some((s) => s.from === 'neighbour'), 'no Agile neighbour, no bonus');

    // the layout: a plan with the member off the holder's fed tile gets a refined copy with it there
    h.m.wave = buildNormalWave(gd, h.m.rngWaves, h.m.factions, 10);
    give(h.m, p0, ARCHETTO, 'board', legalTileFor(h.m, p0, ARCHETTO));
    give(h.m, p0, member, 'board', legalTileFor(h.m, p0, member));
    p0.recompute();
    const pieces = [...p0.board.values()].filter((p) => p.kind === 'chess');
    const a = pieces.find((p) => p.id === ARCHETTO);
    const b = pieces.find((p) => p.id === member);
    const memberTiles = new Set(tiles(member));
    // a holder tile and facing whose fed tile the member may stand on, the member placed elsewhere
    let spot = null;
    for (const k of tiles(ARCHETTO)) {
      for (const dir of ['RIGHT', 'LEFT', 'UP', 'DOWN']) {
        const [r, c] = k.split(',').map(Number);
        const f = tileKey(...frontOf(r, c, dir, holder.side));
        const away = [...memberTiles].find((x) => x !== f && x !== k);
        if (!spot && memberTiles.has(f) && away) spot = { k, dir, f, away };
      }
    }
    assert.ok(spot, 'a legal fed tile for the member');
    const plan = new LayoutPlan([[a.uid, spot.k], [b.uid, spot.away]]);
    plan.dirs.set(a.uid, spot.dir);
    plan.dirs.set(b.uid, 'RIGHT');
    const refined = prtsRefinedPlans(h.m, p0, pieces, plan);
    assert.ok(refined.some((pl) => pl.get(b.uid) === tileKey(...frontOf(...pl.get(a.uid).split(',').map(Number),
      pl.dirOf(a.uid), holder.side))), 'a refined copy stands the member on the fed tile');
  } finally {
    h.m.dispose();
  }
});

test('PRTS layout: the jumpers-off-the-lanes copy exists exactly with an alliance that jumps; lanes keep a stayer (UV30)', () => {
  const { h, gd, p0 } = seat(40001, { round: 10, level: 5, funds: 0 });
  try {
    h.m.wave = buildNormalWave(gd, h.m.rngWaves, h.m.factions, 10);
    const map = p0.deployMap();
    const lanes = fieldModel(h.m, p0, false).routes.filter((rt) => !rt.fly).map((rt) => new Set(rt.tiles));
    const onLane = (k) => lanes.some((l) => l.has(k));
    const tilesOf = (id) => legalTiles(map, placeClass(p0, gd.chess(id))).map(([r, c]) => tileKey(r, c));
    const normal = (id) => gd.chess(id) && !gd.isGolden(id) && !gd.chess(id).diyFor && !gd.chess(id).isHidden;
    const melee = (id) => placeClass(p0, gd.chess(id)) === 'melee' && isBlockerRec(gd.chess(id));
    // the alliances by their table rows: one whose redeploy is a jump, one whose redeploy follows a knock-out
    const byCause = (cause) => Object.keys(DATA.bonds).find((b) => allianceRow(b)?.redeploys?.cause === cause
      && gd.bond(b)?.thresholds?.[0] === 2);
    const jumpBond = byCause('jump');
    const exitBond = byCause('exit');
    assert.ok(jumpBond && exitBond, 'a jumping and a knock-out alliance with a threshold of 2 in the table');
    const membersOf = (b) => gd.bond(b).members.filter((id) => normal(id) && melee(id)).sort();
    const others = Object.keys(DATA.chess).filter((id) => normal(id) && melee(id)
      && !(gd.chess(id).bonds || []).some((b) => allianceRow(b)?.redeploys)).sort();
    // a plan: `lane` ids on lane tiles from the objective back, `back` ids on legal tiles off the lanes
    const build = (laneIds, backIds) => {
      const pieces = [];
      const plan = new LayoutPlan();
      const used = new Set();
      let uid = 9000;
      const place = (id, wantLane) => {
        const k = tilesOf(id).filter((t) => !used.has(t) && onLane(t) === wantLane)
          .sort((a, b) => (wantLane ? b.localeCompare(a) : a.localeCompare(b)))[0];
        assert.ok(k, `${id}: a legal ${wantLane ? 'lane' : 'off-lane'} tile`);
        used.add(k);
        const p = { uid: uid++, kind: 'chess', id, items: [] };
        pieces.push(p);
        plan.set(p.uid, k);
        plan.dirs.set(p.uid, 'LEFT');
      };
      for (const id of laneIds) place(id, true);
      for (const id of backIds) place(id, false);
      return { pieces, plan };
    };
    const jumpers = membersOf(jumpBond).slice(0, 2);
    const stayers = others.slice(0, 2);
    assert.equal(jumpers.length, 2);
    assert.equal(stayers.length, 2);
    // two jumping members on the lanes, the stayers behind: a copy, every operator on a legal tile of its own, the
    // jumpers off the lanes, and no lane whose blockers are all jumpers
    const { pieces, plan } = build(jumpers, stayers);
    const copy = prtsRedeployerPlan(h.m, p0, pieces, plan);
    assert.ok(copy, 'a copy with jumpers on the lanes');
    const keys = [...copy.values()];
    assert.equal(new Set(keys).size, keys.length, 'one operator a tile');
    const byUid = new Map(pieces.map((p) => [p.uid, p]));
    for (const [uid, k] of copy) assert.ok(tilesOf(byUid.get(uid).id).includes(k), `${byUid.get(uid).id} legal at ${k}`);
    const isJumper = (uid) => jumpers.includes(byUid.get(uid).id);
    for (const [uid, k] of copy) if (isJumper(uid)) assert.ok(!onLane(k), `jumper ${byUid.get(uid).id} off the lanes (${k})`);
    for (const lane of lanes) {
      const blockers = [...copy].filter(([, k]) => lane.has(k)).map(([u]) => u);
      if (blockers.length) assert.ok(blockers.some((u) => !isJumper(u)), 'a lane keeps a blocker who stays');
    }
    // one member only: the alliance is not active, nobody jumps, no copy
    const one = build([jumpers[0]], [stayers[0]]);
    assert.equal(prtsRedeployerPlan(h.m, p0, one.pieces, one.plan), null, 'no active jumping alliance, no copy');
    // a knock-out redeployer stays in the fight: two members of that alliance on the lanes give no copy
    const exits = membersOf(exitBond).filter((id) => !(gd.chess(id).bonds || []).includes(jumpBond)).slice(0, 2);
    assert.equal(exits.length, 2);
    const ko = build(exits, stayers);
    assert.equal(prtsRedeployerPlan(h.m, p0, ko.pieces, ko.plan), null, 'a knock-out redeployer is left where it stands');
  } finally {
    h.m.dispose();
  }
});

// UV31: the operators whose own knock-out gives stacks, the alliance that redeploys a knocked-out ground operator and
// the item that drains its carrier, all found from the records (nothing named)
const SELF_DEAD = 'act1autochess_gar_event_selfdead';
const exitBondOf = () => Object.keys(DATA.bonds).find((b) => allianceRow(b)?.redeploys?.cause === 'exit');
const drainItemOf = () => Object.keys(DATA.items).filter((id) => drainPerSecond(DATA.items[id]) > 0 && !DATA.items[id].isGolden)
  .sort()[0];

test('PRTS traits: a knock-out stack trait is read from the records, per knock-out, uncapped (UV31 step 1)', () => {
  const { h, gd } = seat(40001, { round: 10, level: 5, funds: 0 });
  try {
    let holders = 0;
    for (const id of Object.keys(DATA.chess)) {
      const rec = gd.chess(id);
      const recs = (rec?.garrisonIds || []).map((g) => gd.garrison(g))
        .filter((g) => g?.eventType === 'IN_BATTLE' && g.bbStr?.key === SELF_DEAD);
      const read = defeatStackTraits(gd, rec);
      assert.deepEqual(read.map((t) => [t.bonds, t.perKo]),
        recs.map((g) => [String(g.bbStr.bond_id).split(','), Number(g.bb.bond_add_count)]), id);
      for (const t of read) assert.equal(t.cap, null, `${id}: no cap per battle in the data`);
      if (read.length) holders++;
    }
    assert.ok(holders > 0, 'some operator gains stacks when knocked out');
    // the drain item: periodic_damage bb.damage a second (server/sim/content/items/battle.js:420-424)
    const drain = drainItemOf();
    assert.ok(drain, 'an item drains its carrier');
    const buff = DATA.items[drain].buffs.find((b) => b.bbStr?.key === 'periodic_damage');
    assert.equal(drainPerSecond(DATA.items[drain]), buff.bb.damage);
  } finally {
    h.m.dispose();
  }
});

test('PRTS knock-outs: lives in a battle with the immediate redeploy and the game\'s own (UV31 step 2)', () => {
  // a life longer than the battle: none; no life known: none
  assert.equal(expectedKnockouts(100, 90, 0.5, 16), 0);
  assert.equal(expectedKnockouts(null, 90, 0.5, 16), 0);
  // certain redeploy: every life that fits
  assert.equal(expectedKnockouts(20, 90, 1, 16), 4);
  // the game's own redeploy after 16 s: knock-outs at 20, 56 (and 92 > 90): two
  assert.equal(expectedKnockouts(20, 90, 0, 16), 2);
  // more chance, more knock-outs, never more than certain
  const a = expectedKnockouts(20, 90, 0.5, 16);
  assert.ok(a >= 2 && a <= 4, `${a}`);
  // no game redeploy: a miss ends the battle (1 + p + p² + p³)
  assert.ok(Math.abs(expectedKnockouts(20, 90, 0.5) - 1.875) < 1e-9);
  // a drain of 60 a second on 1200 HP: a life of 20 s at most; with no measured life the knock-outs it adds are all
  const d = drainKnockouts({ hp: 1200, drain: 60, seconds: 90, p: 1, respawn: 16 });
  assert.deepEqual([d.with, d.without, d.added], [4, 0, 4]);
  // a measured life shorter than the drain's adds nothing
  assert.equal(drainKnockouts({ hp: 1200, drain: 60, seconds: 90, p: 1, life: 10, respawn: 16 }).added, 0);
});

/** An exit alliance's knock-out stacker (a ground member whose knock-out feeds it) and another ground member. */
function exitPair(gd, p0) {
  const exitBond = exitBondOf();
  const normal = (id) => gd.chess(id) && !gd.isGolden(id) && !gd.chess(id).diyFor && !gd.chess(id).isHidden;
  const melee = (id) => gd.chess(id).position === 'MELEE' && placeClass(p0, gd.chess(id)) === 'melee';
  const members = gd.bond(exitBond).members.filter((id) => normal(id) && melee(id)).sort();
  const feeds = (id) => defeatStackTraits(gd, gd.chess(id)).some((t) => t.bonds.includes(exitBond));
  return { exitBond, stacker: members.find(feeds), other: members.find((id) => !feeds(id)) };
}

/** Every tile of the lanes, in lane order, each once. */
const allLaneTiles = (lanes) => [...new Set(lanes.flatMap((l) => l.tiles))];

test('PRTS layout: a knock-out stacker stands where the wave reaches it first while the exit alliance is active (UV31 step 3)', (t) => {
  const { h, gd, p0 } = seat(40001, { round: 10, level: 5, funds: 0 });
  try {
    h.m.wave = buildNormalWave(gd, h.m.rngWaves, h.m.factions, 10);
    const { stacker, other } = exitPair(gd, p0);
    assert.ok(stacker && other, 'a stacker and another ground member of the exit alliance');
    const map = p0.deployMap();
    const tilesOf = (id) => new Set(legalTiles(map, placeClass(p0, gd.chess(id))).map(([r, c]) => tileKey(r, c)));
    // Rebuilt 2026-12-20 for LAY1 with the same intent (the stacker moves forward on its own lane): routes with the same
    // tiles are one lane, and the stacker starts on its lane's last legal tile that no other lane crosses (a tile
    // several lanes cross now moves only by a trade with a blocker, checked below)
    const routes = fieldModel(h.m, p0, false).routes.filter((rt) => !rt.fly && rt.tiles.length);
    const lanes = [...new Map(routes.map((rt) => [rt.tiles.join(' '), rt])).values()];
    const crossed = (k) => lanes.filter((l) => l.tiles.includes(k)).length;
    const st = tilesOf(stacker);
    const own = (l) => l.tiles.filter((k) => st.has(k) && crossed(k) === 1);
    const lane = lanes.find((l) => own(l).length >= 2);
    assert.ok(lane, 'a ground lane with two legal tiles for the stacker that only it crosses');
    const laneTiles = own(lane);
    const back = laneTiles[laneTiles.length - 1];
    const allLane = new Set(lanes.flatMap((l) => l.tiles));
    const off = [...tilesOf(other)].filter((k) => !allLane.has(k)).sort()[0];
    assert.ok(off, 'an off-lane tile for the other member');
    const pieces = [{ uid: 9100, kind: 'chess', id: stacker, items: [] }, { uid: 9101, kind: 'chess', id: other, items: [] }];
    const build = (withOther) => {
      const plan = new LayoutPlan([[9100, back], ...(withOther ? [[9101, off]] : [])]);
      plan.dirs.set(9100, 'LEFT');
      if (withOther) plan.dirs.set(9101, 'LEFT');
      return plan;
    };
    const copy = prtsDefeatStackerPlan(h.m, p0, pieces, build(true));
    assert.ok(copy, 'a copy with the exit alliance active');
    const at = copy.get(9100);
    assert.ok(lane.tiles.indexOf(at) < lane.tiles.indexOf(back), `forward on its lane: ${back} -> ${at}`);
    assert.ok(st.has(at), 'a legal tile');
    assert.equal(copy.get(9101), off, 'the other member stays');
    // alone, the exit alliance is not active (and not in her plan): no copy
    assert.equal(prtsDefeatStackerPlan(h.m, p0, pieces.slice(0, 1), build(false)), null, 'no exit alliance, no copy');
    // LAY1: on a tile several lanes cross, the stacker moves forward only by trading with a blocker, who holds that tile
    // the lane the copy moves it along: the busiest one through its tile (the routes' counts summed per lane)
    const load = (l) => routes.filter((rt) => rt.tiles.join(' ') === l.tiles.join(' ')).reduce((s, rt) => s + rt.n, 0);
    const busiest = lanes.slice().sort((a, b) => (load(b) - load(a)) || (a.tiles.join(' ') < b.tiles.join(' ') ? -1 : 1));
    const both = (k) => st.has(k) && tilesOf(other).has(k);
    const shared = allLaneTiles(lanes).filter((k) => both(k) && crossed(k) > 1).at(-1);
    const along = shared ? busiest.find((l) => l.tiles.includes(shared)) : null;
    const ahead = along?.tiles.find((k) => both(k) && crossed(k) === 1);
    t.diagnostic(`shared-tile trade checked: ${!!(ahead && along.tiles.indexOf(ahead) < along.tiles.indexOf(shared))}`);
    if (ahead && along.tiles.indexOf(ahead) < along.tiles.indexOf(shared)) {
      const two = (otherAt) => {
        const plan = new LayoutPlan([[9100, shared], [9101, otherAt]]);
        plan.dirs.set(9100, 'LEFT');
        plan.dirs.set(9101, 'LEFT');
        return plan;
      };
      const traded = prtsDefeatStackerPlan(h.m, p0, pieces, two(ahead));
      assert.ok(traded, 'a trade with the blocker ahead');
      assert.equal(traded.get(9100), ahead, 'the stacker takes the blocker\'s tile');
      assert.equal(traded.get(9101), shared, 'the blocker holds the shared tile');
      assert.equal(prtsDefeatStackerPlan(h.m, p0, pieces, two(off)), null, 'no blocker ahead: the shared tile stays held');
    }
  } finally {
    h.m.dispose();
  }
});

test('PRTS items: a drain item is valued on a knock-out stacker by the knock-outs it adds, and bought for it (UV31 step 5)', () => {
  const { h, gd, p0, setShop } = seat(40001, { round: 10, level: 5, funds: 30 });
  try {
    h.m.wave = buildNormalWave(gd, h.m.rngWaves, h.m.factions, 10);
    const { exitBond, stacker, other } = exitPair(gd, p0);
    const drain = drainItemOf();
    give(h.m, p0, stacker, 'board', legalTileFor(h.m, p0, stacker));
    give(h.m, p0, other, 'board', legalTileFor(h.m, p0, other));
    p0.recompute();
    assert.ok(p0.bonds[exitBond]?.active, 'the exit alliance is active');
    const pieceOf = (id) => [...p0.board.values()].find((p) => p.id === id);
    const rec = gd.chess(stacker);
    const g = drainStackGain(h.m, p0, gd, pieceOf(stacker), gd.item(drain));
    // the knock-outs it adds (no measured life yet: all of them) × the stacks a knock-out gives the active alliances
    const per = defeatStackTraits(gd, rec).reduce((s, t) => s + t.bonds.filter((b) => p0.bonds[b]?.active).length * t.perKo, 0);
    const k = drainKnockouts({
      hp: rec.stats.maxHp, drain: drainPerSecond(gd.item(drain)), seconds: h.m.wave.timeLimit,
      p: Math.min(1, gd.bond(exitBond).bb.base_prob + gd.bond(exitBond).bb.prob_per_stack * (p0.layers[exitBond] || 0)),
      respawn: respawnSeconds(rec),
    });
    assert.ok(g.stacks > 0, `stacks a battle (${g.stacks})`);
    assert.ok(Math.abs(g.stacks - k.added * per) < 1e-9, `${g.stacks} = ${k.added} knock-outs × ${per}`);
    assert.equal(drainStackGain(h.m, p0, gd, pieceOf(other), gd.item(drain)).stacks, 0, 'no knock-out trait, no gain');
    // the shop: bought for the stacker in the combat-gear band (60 + tier)
    setShop([], drain);
    const best = findBestPrtsShopItem(h.m, p0);
    assert.ok(best, 'the drain item is wanted');
    assert.equal(p0.shop.slots[best.slotIdx].id, drain);
    assert.equal(best.priority, 60 + (gd.item(drain).tier || 1));
    // without the exit alliance the drain is the cost it was: no gain
    p0.sell(pieceOf(other).uid);
    p0.recompute();
    assert.equal(drainStackGain(h.m, p0, gd, pieceOf(stacker), gd.item(drain)).stacks, 0, 'no exit alliance, no gain');
  } finally {
    h.m.dispose();
  }
});

test('PRTS traits: a buy-and-sell is taken only above break-even (rows 6h2, 6h3)', () => {
  const { h, gd, p0, setShop, field } = seat(40002, { round: 5, level: 3, funds: 8 });
  try {
    setShop([GREYY]);
    const slot = p0.shop.slots[0];
    assert.equal(p0.priceOf(slot), 2);
    const even = traitBuyValues(h.m, p0, buildContext(h.m, p0), GREYY, 2);
    assert.equal(even.buySell, 0, 'Greyy at 2: the sale (1) and the next fund (1) break even');
    assert.equal(findCycleCandidate(h.m, p0, buildContext(h.m, p0)), -1, 'break-even is not taken');
    slot.basePrice = 1;
    assert.equal(traitBuyValues(h.m, p0, buildContext(h.m, p0), GREYY, 1).buySell, 1);
    assert.equal(findCycleCandidate(h.m, p0, buildContext(h.m, p0)), 0, 'at price 1 it pays a fund');

    // Investor repeats obtain traits (effectsMeta.js investRepeat): Provence's free refresh twice pays, Greyy's sale
    // trait is not repeated
    p0.bonds.investShip = { count: 3, active: true, tier: 1, layers: 0 };
    assert.equal(obtainRepeat(gd, p0), 2);
    assert.ok(traitBuyValues(h.m, p0, buildContext(h.m, p0), PROVENCE, 2).buySell > 0, 'Provence under Investor');
    assert.equal(traitBuyValues(h.m, p0, buildContext(h.m, p0), GREYY, 2).buySell, 0, 'Greyy under Investor still even');
    delete p0.bonds.investShip;
    assert.equal(traitBuyValues(h.m, p0, buildContext(h.m, p0), PROVENCE, 2).buySell, 0, 'Provence alone breaks even');

    // stacks on obtain count by what they reach: Vulpisfoglia's +6 to Siracusa and Swift
    const before = traitBuyValues(h.m, p0, buildContext(h.m, p0), VULPISFOGLIA, 3);
    assert.ok(!(before.buySell > 0), `no active Siracusa or Swift: nothing reached (${before.buySell})`);
    field([TEXAS, LAPPLAND, PROVENCE, INSIDER, WILD_MANE]);
    assert.ok(p0.bonds.siracusaShip?.active && p0.bonds.swiftShip?.active);
    const after = traitBuyValues(h.m, p0, buildContext(h.m, p0), VULPISFOGLIA, 3);
    const stackFunds = after.rewards.filter((r) => r.kind === 'stacks' && r.on === 'obtain');
    assert.deepEqual(stackFunds.map((r) => [r.bond, r.amount]).sort(), [['siracusaShip', 6], ['swiftShip', 6]]);
    assert.ok(after.buySell > 0, `Siracusa (3 fielded) and Swift (2 fielded) make it pay: ${after.buySell}`);
    setShop([VULPISFOGLIA]);
    assert.equal(findCycleCandidate(h.m, p0, buildContext(h.m, p0)), 0, 'and the cycle takes it');
  } finally {
    h.m.dispose();
  }
});

test('PRTS traits: a stack supplier for an alliance with no source outscores an equal unit, by what it unlocks (rows 6j, 6j2)', () => {
  const { h, gd, p0, field, plainTier } = seat(40003, { round: 4, level: 2, funds: 9 });
  try {
    field([GREYY, INSIDER]);
    const ctx0 = buildContext(h.m, p0);
    // "equal" by data: the same price and the same merge count (gd.mergeCount); an operator that merges from fewer
    // copies (Kazemaru, 2) is worth a pair ticket from its first copy, a value Tippi's supply is not measured against.
    // Kazemaru is the only plain tier 2 operator in the data, so the plain units of her price at her tier or above
    // (tier 3 also costs 3: Meteor) stand in; a higher tier at the same price is no weaker a comparison
    const avoid = ['skillfulShip', 'swiftShip'];
    const plain = [...plainTier(2, avoid), ...plainTier(3, avoid)].filter((id) => gd.chessPrice(id) === gd.chessPrice(TIPPI)
      && gd.mergeCount(id) === gd.mergeCount(TIPPI));
    assert.ok(plain.length, 'a plain operator of tier 2 or above, of the same price and merge count');
    const plainBest = Math.max(...plain.map((id) => prtsBuyScore(h.m, p0, id, ctx0)));
    const s0 = stackSupplyPoints(h.m, p0, ctx0, TIPPI);
    assert.ok(s0.points > 0 && s0.bonds.every((b) => b.sole), `Tippi supplies Agile and Swift, no other source: ${JSON.stringify(s0)}`);
    assert.ok(prtsBuyScore(h.m, p0, TIPPI, ctx0) > plainBest, 'over every plain unit of her price');

    // more fielded units the stacks reach: worth more
    field([WILD_MANE]);
    const s1 = stackSupplyPoints(h.m, p0, buildContext(h.m, p0), TIPPI);
    const swift = (s) => s.bonds.find((b) => b.bond === 'swiftShip').points;
    assert.ok(swift(s1) > swift(s0), `a third Swift unit fielded: ${swift(s0)} -> ${swift(s1)}`);

    // another owned source of Agile (Archetto, +3 each prep to her own active alliances): Tippi's Agile supply is no
    // longer the only one (the shared weight), while each stack is worth more: one more fielded Agile unit, and the two
    // sources reach Agile's 40-stack milestone (data/bonds.json skillfulShip layerMilestones) before the boss round
    const agile = (s) => s.bonds.find((b) => b.bond === 'skillfulShip');
    field([ARCHETTO]);
    const s2 = stackSupplyPoints(h.m, p0, buildContext(h.m, p0), TIPPI);
    assert.ok(agile(s1).sole && !agile(s2).sole, 'shared after Archetto');
    assert.ok(agile(s2).fundsPerStack > agile(s1).fundsPerStack, `${agile(s1).fundsPerStack} -> ${agile(s2).fundsPerStack}`);
    assert.ok(Math.abs(agile(s2).points - agile(s2).stacks * agile(s2).fundsPerStack * POINTS_PER_FUND * SUPPLY_SHARED_W) < 1e-9);

    // a supplier whose stacks cannot work here (Grain Buds stacks an active Yan only) supplies nothing
    assert.equal(stackSupplyPoints(h.m, p0, buildContext(h.m, p0), GRAIN_BUDS).points, 0);
  } finally {
    h.m.dispose();
  }
});

test('PRTS traits: round 4 of the recorded seed-42 match, seat s0: the lines her logic finds (rows 6j, 6j2)', (t) => {
  // I:/Downloads/coop-ABYSS-seed-42.json.gz, round 4, seat s0, the shop after the paid refresh: Lappland, Tippi, Grain
  // Buds, Greyy and the Simple Communicator, 7 funds, shop level 2; Siracusa 4 stacks, Swift 2; she then bought and
  // sold Greyy, bought Lappland and Grain Buds and turned Agile on with no way to stack it
  const { h, gd, p0, setShop, field } = seat(42, { round: 4, level: 2, funds: 7 });
  try {
    field([INSIDER, PROVENCE_ELITE, TEXAS, GREYY, WILD_MANE, LAPPLAND, CAPER, LISKARM]);
    for (const id of [UNDERFLOW, INDIGO]) give(h.m, p0, id, 'hand');
    p0.layers.siracusaShip = 4;
    p0.layers.swiftShip = 2;
    p0.recompute();
    setShop([LAPPLAND, TIPPI, GRAIN_BUDS, GREYY], COMMUNICATOR);
    const ctx = buildContext(h.m, p0);
    const nm = (id) => gd.chess(id)?.appellation ?? id;
    const score = (id) => prtsBuyScore(h.m, p0, id, ctx);
    const tippi = stackSupplyPoints(h.m, p0, ctx, TIPPI);
    t.diagnostic(`buy scores: ${[LAPPLAND, TIPPI, GRAIN_BUDS, GREYY].map((id) => `${nm(id)} ${score(id).toFixed(1)}`).join(', ')}`);
    t.diagnostic(`Tippi supply ${tippi.points.toFixed(1)}: ${tippi.bonds.map((b) => `${b.bond} ${b.stacks} stacks x ${b.fundsPerStack.toFixed(2)}`).join(', ')}`);
    assert.ok(tippi.bonds.some((b) => b.bond === 'skillfulShip') && tippi.bonds.some((b) => b.bond === 'swiftShip'),
      'Tippi turns Agile on and stacks it and Swift');
    assert.ok(score(TIPPI) > score(GRAIN_BUDS), 'Tippi over Grain Buds, whose trait needs Yan');
    assert.equal(findCycleCandidate(h.m, p0, ctx), -1, 'no buy-and-sell of Greyy at break-even');

    // the Communicator line and the unit cards, compared by the same logic
    const rec = gd.item(COMMUNICATOR);
    const lines = [];
    for (const piece of p0.allChess()) {
      const id = peekSameBondResult(h.m, p0, piece);
      if (id) lines.push({ id, price: gd.itemPrice(COMMUNICATOR), via: `Communicator on ${nm(piece.id)}` });
    }
    for (const id of [LAPPLAND, TIPPI, GRAIN_BUDS, GREYY]) lines.push({ id, price: gd.chessPrice(id), via: 'card' });
    const ranked = compareSupplyLines(h.m, p0, ctx, lines);
    t.diagnostic(`lines: ${ranked.slice(0, 5).map((l) => `${l.via} -> ${nm(l.id)} ${l.points.toFixed(1)} - ${l.price}`).join('; ')}`);
    assert.ok(rec && ranked[0].points > 0, 'the best line supplies stacks');
    assert.ok(ranked.some((l) => l.via === 'card' && l.id === TIPPI && l.net > 0), 'the Tippi card is a line');
  } finally {
    h.m.dispose();
  }
});

// Kjerag fixtures (data/chess.json bonds include kjeragShip): the three battle stack sources and the members around them
const PRAMANIX = 'chess_char_3_14_a'; // garrison_28_a: an enemy in range enters freeze, 50%: Kjerag +1, no cap
const SILVERASH = 'chess_char_4_22_a'; // garrison_28_a, same trait
const REIGNFROST = 'chess_char_5_14_a'; // garrison_126_a: hands garrison_29_a (60%, cap 200) to the Kjerag in front
const DEGENBRECHER = 'chess_char_6_19_a'; // garrison_155_a: on deploy +8 to her own active alliances, at most 24
const MATTERHORN = 'chess_char_1_02_a';
const CLIFFHEART = 'chess_char_2_03_a';
const SNOW_HUNTER = 'chess_char_3_11_a';
const GNOSIS = 'chess_char_4_13_a'; // profile rows: suppliesStatus.freeze > 0 in every band

test('PRTS traits: uncapped and handed-on battle stack traits supply their alliance (UV1, alliance step 1)', () => {
  const { h, gd, p0, field } = seat(40007, { round: 10, level: 5, funds: 0 });
  try {
    const kj = 'kjeragShip';
    const supplyOf = (id) => recurringSupply(h.m, p0, buildContext(h.m, p0), gd.chess(id)).get(kj) || 0;
    // the readings the data gives
    const pram = traitsOf(gd, gd.chess(PRAMANIX))[0];
    assert.deepEqual([pram.kind, pram.cap, pram.prob, pram.perEvent, pram.status], ['battleStacks', null, 0.5, 1, 'freeze']);
    const rf = traitsOf(gd, gd.chess(REIGNFROST))[0];
    assert.deepEqual([rf.kind, rf.checkBond, rf.grants?.kind, rf.grants?.bonds, rf.grants?.prob, rf.grants?.cap],
      ['grant', [kj], 'battleStacks', [kj], 0.6, 200], 'Reignfrost hands the 60% freeze trait to a Kjerag member');

    // Kjerag on (3 members) without a freeze supplier and no battle yet: the default finds no freeze, so 0
    field([MATTERHORN, CLIFFHEART, SNOW_HUNTER]);
    assert.ok(p0.bonds[kj]?.active, 'Kjerag is active');
    for (const id of [PRAMANIX, SILVERASH, REIGNFROST]) assert.equal(supplyOf(id), 0, `${id}: no freeze on her board`);

    // with Gnosis (measured freeze) fielded: one freeze entry per battle by default, × the trait's chance
    field([GNOSIS]);
    assert.equal(supplyOf(PRAMANIX), 0.5);
    assert.equal(supplyOf(SILVERASH), 0.5);
    assert.equal(supplyOf(REIGNFROST), 0.6, 'the handed trait, for one receiver');
    for (const id of [PRAMANIX, SILVERASH, REIGNFROST]) {
      assert.ok(stackSupplyPoints(h.m, p0, buildContext(h.m, p0), id).points > 0, `${id} is valued as a Kjerag source`);
    }
    // a trait on deploy reads one deploy a battle × its gain, up to its cap (playbook UV23: a battle deploys each
    // fielded unit once unless something redeploys it): Degenbrecher +8, not her cap of 24. (Rebuilt 2026-12-20: it
    // asserted the cap, the reading the owner ruled wrong; the intent, how a capped battle trait reads, is kept.)
    assert.equal(supplyOf(DEGENBRECHER), 8);

    // her last battle measured Kjerag +30 with Degenbrecher, Pramanix and SilverAsh as event sources: a deploy trait is
    // an event source like the others now, so 30 / 3 = 10 each (each under its cap); the planner's rehearsal of this
    // round takes precedence once noted
    h.m.lastResults = new Map([[p0.playerId, {
      layerGains: { [kj]: 30 },
      unitStats: [PRAMANIX, SILVERASH, DEGENBRECHER, GNOSIS].map((defId, i) => ({ uid: i + 1, defId, kind: 'op' })),
    }]]);
    assert.equal(supplyOf(PRAMANIX), 10);
    assert.equal(supplyOf(REIGNFROST), 10);
    assert.equal(supplyOf(DEGENBRECHER), 10, 'the measured share, under its cap of 24');
    prtsNoteBattleGains(h.m, p0, {
      layerGains: { [kj]: 8 },
      pp: { unitStats: [PRAMANIX, REIGNFROST, MATTERHORN].map((defId, i) => ({ uid: i + 1, defId, kind: 'op' })) },
    });
    assert.equal(supplyOf(SILVERASH), 4, 'this round\'s rehearsal: 8 stacks over 2 sources');
    assert.equal(supplyOf(DEGENBRECHER), 4, 'the same share a source, up to its cap');
  } finally {
    h.m.dispose();
  }
});

test('PRTS traits: an alliance effect\'s numbers at her stack level, from data/bonds.json (alliance step 2)', () => {
  const { h, gd, p0, field } = seat(40008, { round: 10, level: 5, funds: 0 });
  try {
    const close = (a, b) => Math.abs(a - b) < 1e-9;
    // data/bonds.json kjeragShip: base_ex_damage_scale 1.35 + ex_damage_scale_per_stack 0.01 · L; storm 20 + 0.1 · L
    const kj = allianceEffectValues(gd, 'kjeragShip', 60);
    assert.ok(close(kj[0].value, 1.95) && kj[0].base === 'base_ex_damage_scale', JSON.stringify(kj));
    assert.ok(close(kj[1].value, 26), JSON.stringify(kj));
    // victoriaShip: base_damage_scale 1.25 + damage_scale_per_stack 0.008 · L
    assert.ok(close(allianceEffectValues(gd, 'victoriaShip', 25)[0].value, 1.45));
    // an alliance with no stack-dependent display value (investShip) gives none
    assert.deepEqual(allianceEffectValues(gd, 'investShip', 50), []);

    field([MATTERHORN, CLIFFHEART, SNOW_HUNTER]);
    p0.layers.kjeragShip = 40;
    const ctx = buildContext(h.m, p0);
    const g = allianceGainFor(h.m, p0, ctx, PRAMANIX, 'kjeragShip');
    assert.deepEqual([g.member, g.active, g.layers, g.reach], [true, true, 40, 'read']);
    assert.ok(close(g.values[0].value, 1.75));
    const off = allianceGainFor(h.m, p0, ctx, GREYY, 'kjeragShip');
    assert.deepEqual([off.member, off.values.length, off.damageMul], [false, 0, 1], 'a non-member receives nothing');
  } finally {
    h.m.dispose();
  }
});

/** Normal pool operators with a profile row this round, by their alliances and the statuses their row supplies. */
function byStatus(gd, round, { bond = null, notBond = null, supplies = null, lacks = null }) {
  return Object.keys(DATA.chess).filter((id) => {
    const rec = gd.chess(id);
    if (!rec || gd.isGolden(id) || rec.diyFor) return false;
    if (bond && !(rec.bonds || []).includes(bond)) return false;
    if (notBond && (rec.bonds || []).includes(notBond)) return false;
    const row = prtsUnitRow(gd, id, { round });
    if (!row) return false;
    const s = row.suppliesStatus || {};
    if (supplies && !supplies.some((k) => s[k] > 0)) return false;
    if (lacks && lacks.some((k) => s[k] > 0)) return false;
    return true;
  });
}

test('PRTS traits: the multiplier a member receives follows the table\'s condition (alliance step 2)', () => {
  const { h, gd, p0, field } = seat(40009, { round: 10, level: 5, funds: 0 });
  try {
    const close = (a, b) => Math.abs(a - b) < 1e-9;
    const kj = 'kjeragShip';
    // three Kjerag members whose rows put neither cold nor freeze on enemies, and a freeze supplier of no Kjerag
    const members = byStatus(gd, 10, { bond: kj, lacks: ['cold', 'freeze'] }).slice(0, 3);
    const freezer = byStatus(gd, 10, { notBond: kj, supplies: ['freeze'] })[0];
    assert.equal(members.length, 3);
    assert.ok(freezer, 'the data has a freeze supplier outside Kjerag');
    field(members);
    p0.layers[kj] = 60;
    assert.ok(p0.bonds[kj]?.active && p0.bonds[kj].tier === 1, 'Kjerag on at its first tier');
    // data/bonds.json kjeragShip: base_damage_scale 1.25; base_ex_damage_scale 1.35 + 0.01 · 60 against cold / frozen
    const without = allianceGainFor(h.m, p0, buildContext(h.m, p0), members[0], kj);
    assert.ok(close(without.damageMul, 1.25), `no supplier fielded: ${without.damageMul}`);
    field([freezer]);
    const ctx = buildContext(h.m, p0);
    const met = allianceGainFor(h.m, p0, ctx, members[0], kj);
    assert.ok(close(met.damageMul, 1.95), `a freeze supplier fielded: ${met.damageMul}`);
    assert.equal(met.received.effects[1].cover, 1);
    assert.equal(met.received.effects[0].cover, 0, 'the 1.25 is replaced, not stacked');
    // the supplier itself is no member: nothing
    assert.equal(allianceGainFor(h.m, p0, ctx, freezer, kj).damageMul, 1);
    // forcing the condition off gives the base again (the enabler reading's comparison)
    const off = allianceDamageMul(h.m, p0, ctx, members[0], { assume: { status: { cold: false, freeze: false } } });
    assert.ok(close(off.byBond[kj].dmgMul, 1.25));
  } finally {
    h.m.dispose();
  }
});

/** The battle stack traits of an operator that fire on an enemy entering `status` (read by the trait reader). */
const makesOn = (gd, id, status) => traitsOf(gd, gd.chess(id)).some((t) => t.kind === 'battleStacks' && t.status === status);

test('PRTS traits: a freeze supplier is worth what it switches on for Kjerag, counted once (alliance step 3)', (t) => {
  // round 13 (the profile table's last band): the cheap Kjerag members' measured deals are small, her damage is short
  const R = 13;
  let kjeragValue;
  const { h, gd, p0, field } = seat(40010, { round: R, level: 5, funds: 0 });
  try {
    const kj = 'kjeragShip';
    const close = (a, b) => Math.abs(a - b) < 1e-9;
    const dealsAt = (id) => Number(prtsUnitRow(gd, id, { round: R })?.jobs?.deals) || 0;
    // fixtures from the data: Kjerag members with no cold / freeze of their own, the stack makers among them first
    const plain = byStatus(gd, R, { bond: kj, lacks: ['cold', 'freeze'] });
    const makers = plain.filter((id) => makesOn(gd, id, 'freeze'));
    const members = [...makers, ...plain.filter((id) => !makers.includes(id))].slice(0, 3);
    const spare = plain.find((id) => !members.includes(id));
    const freezer = byStatus(gd, R, { notBond: kj, supplies: ['freeze'] })[0];
    const memberFreezer = byStatus(gd, R, { bond: kj, supplies: ['freeze'] })[0];
    const tier = gd.tierOf(freezer);
    // a same-tier non-member with no cold / freeze, sharing no alliance with the supplier, the closest solo deals
    const twin = byStatus(gd, R, { notBond: kj, lacks: ['cold', 'freeze'] })
      .filter((id) => gd.tierOf(id) === tier
        && !(gd.chess(id).bonds || []).some((b) => (gd.chess(freezer).bonds || []).includes(b)))
      .sort((a, b) => Math.abs(dealsAt(a) - dealsAt(freezer)) - Math.abs(dealsAt(b) - dealsAt(freezer)))[0];
    assert.ok(makers.length >= 1 && spare && freezer && memberFreezer && twin, 'fixtures found');
    field(members);
    p0.layers[kj] = 60;
    let ctx = buildContext(h.m, p0);
    assert.ok(ctx.needs?.deficit?.deals > 0, `her damage is short: ${JSON.stringify(ctx.needs && {
      need: ctx.needs.need, supply: ctx.needs.supply, members })}`);

    // 3b: the freeze supplier switches 1.25 -> 1.95 on the fielded members' deals; nothing of its own
    const fg = prtsNeedGain(h.m, p0, ctx, freezer);
    const expect = members.reduce((s, id) => s + dealsAt(id) * (1.95 - 1.25), 0);
    assert.ok(close(fg.deals.enables, expect), `enabler deals ${fg.deals.enables} = ${expect}`);
    assert.ok(close(fg.deals.own, dealsAt(freezer)), 'its own deals at x1: it is no member');
    // no double count: one deals line, never more than the deficit
    assert.ok(fg.points <= NEED_JOB_WORTH * ctx.needs.deficit.deals + 1e-9);
    // the stacks its freeze lets the makers make, as stack points (first supplier only)
    const sp = stackSupplyPoints(h.m, p0, ctx, freezer);
    assert.ok(sp.bonds.some((b) => b.bond === kj && b.enables && b.points > 0), JSON.stringify(sp.bonds));
    const vFreezer = prtsBuyScore(h.m, p0, freezer, ctx);
    const vTwin = prtsBuyScore(h.m, p0, twin, ctx);
    t.diagnostic(`freezer ${vFreezer.toFixed(1)} vs twin ${vTwin.toFixed(1)}; need ${fg.points.toFixed(1)}, `
      + `stacks ${sp.points.toFixed(1)}`);
    assert.ok(vFreezer > vTwin + 10, 'the freeze supplier is valued well above a same-tier non-member');
    kjeragValue = vFreezer;

    // a member supplier: its own deals carry its own condition (x1.95), the others' gain is the enabler part
    const mg = prtsNeedGain(h.m, p0, ctx, memberFreezer);
    assert.ok(close(mg.deals.own, dealsAt(memberFreezer) * 1.95), `member supplier own ${mg.deals.own}`);
    assert.ok(close(mg.deals.enables, expect), 'its own deals are not in the enabler part');

    // a member's worth rises with the multiplier once a supplier is fielded
    const before = prtsNeedGain(h.m, p0, ctx, spare).deals.own;
    field([freezer]);
    ctx = buildContext(h.m, p0);
    const after = prtsNeedGain(h.m, p0, ctx, spare).deals.own;
    assert.ok(close(before, dealsAt(spare) * 1.25) && close(after, dealsAt(spare) * 1.95), `${before} -> ${after}`);
    // a second supplier is worth less than the first: half the switch, no stacks
    const second = enablerDeals(h.m, p0, ctx, memberFreezer);
    assert.ok(second.deals < fg.deals.enables && close(second.deals, expect / 2), `second ${second.deals}`);
    assert.ok(!stackSupplyPoints(h.m, p0, ctx, memberFreezer).bonds.some((b) => b.enables), 'no stacks for the second');
  } finally {
    h.m.dispose();
  }

  // the same supplier on a board with no Kjerag member switches nothing on and is worth less
  const s2 = seat(40011, { round: R, level: 5, funds: 0 });
  try {
    const gd = s2.gd;
    const kj = 'kjeragShip';
    const freezer = byStatus(gd, R, { notBond: kj, supplies: ['freeze'] })[0];
    // three units of no Kjerag and none of the supplier's alliances, with small measured deals like the members above
    const others = byStatus(gd, R, { notBond: kj, lacks: ['cold', 'freeze'] })
      .filter((id) => gd.tierOf(id) <= 3 && Number(prtsUnitRow(gd, id, { round: R })?.jobs?.deals) < 0.1
        && !(gd.chess(id).bonds || []).some((b) => (gd.chess(freezer).bonds || []).includes(b)))
      .slice(0, 3);
    s2.field(others);
    const ctx = buildContext(s2.h.m, s2.p0);
    assert.equal(enablerDeals(s2.h.m, s2.p0, ctx, freezer).deals, 0);
    assert.ok(!stackSupplyPoints(s2.h.m, s2.p0, ctx, freezer).bonds.some((b) => b.enables));
    const plainValue = prtsBuyScore(s2.h.m, s2.p0, freezer, ctx);
    t.diagnostic(`freezer on a board with no Kjerag member ${plainValue.toFixed(1)} (Kjerag board ${kjeragValue.toFixed(1)})`);
    assert.ok(plainValue < kjeragValue, 'worth less where it switches nothing on');
  } finally {
    s2.h.m.dispose();
  }
});

test('PRTS traits: an item-granting trait enables an item-conditioned alliance (alliance step 3)', () => {
  const { h, gd, p0, field } = seat(40012, { round: 10, level: 5, funds: 0 });
  try {
    // the alliance whose table condition needs the receiver to carry an item, and an operator whose trait grants one
    const vb = Object.keys(DATA.bonds).find((b) => (allianceRow(b)?.effects || [])
      .some((e) => e.condition.type === 'carriesItem' && e.tier === 1 && e.kind === 'dmgMul'));
    const th = gd.bond(vb).thresholds[0];
    const members = Object.keys(DATA.chess).filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor
      && (gd.chess(id).bonds || []).includes(vb) && Number(prtsUnitRow(gd, id, { round: 10 })?.jobs?.deals) > 0)
      .slice(0, th);
    const granter = Object.keys(DATA.chess).find((id) => !gd.isGolden(id) && !(gd.chess(id).bonds || []).includes(vb)
      && traitsOf(gd, gd.chess(id)).some((x) => x.kind === 'item' && x.event === 'obtain'));
    assert.ok(vb && members.length === th && granter, 'fixtures found');
    field(members);
    assert.ok(p0.bonds[vb]?.active);
    const e = enablerDeals(h.m, p0, buildContext(h.m, p0), granter);
    assert.ok(e.deals > 0 && e.parts.some((p) => p.bond === vb && p.condition === 'carriesItem' && p.covers >= 1),
      JSON.stringify(e.parts));
  } finally {
    h.m.dispose();
  }
});

// ---- UV29: an alliance's stacks projected to the boss round (server/match/botPrtsStackProjection.js) ---------------

const AYERSCARPE = 'chess_char_3_02_a'; // Agile; garrison_47_a: prep end, +3 to her own active alliances and the one in front

test('PRTS stack projection: it grows with the rounds left and with the sources, the same twice (UV29)', () => {
  const { h, gd, p0, field } = seat(777, { round: 10, level: 5, funds: 0 });
  try {
    field([ARCHETTO]);
    const ctx = { gd };
    const at10 = prtsStackProjection(h.m, p0, ctx, 'skillfulShip');
    assert.equal(at10.battles.length, gd.bossRound - 10 + 1, 'one entry a battle left, the boss round included');
    assert.ok(at10.boss > at10.now, `a source makes stacks: ${at10.now} -> ${at10.boss}`);
    assert.deepEqual(prtsStackProjection(h.m, p0, ctx, 'skillfulShip'), at10, 'the same state, the same projection');
    // a source the lineup fields adds its stacks from this prep (garrison_80_a: +2 on entering each prep)
    const more = prtsStackProjection(h.m, p0, ctx, 'skillfulShip', { lineup: [{ id: TIPPI, owned: false }] });
    assert.ok(more.boss > at10.boss, `with a second source ${more.boss} above ${at10.boss}`);
    // measured stacks a battle on top (a redeploy's): every battle before the boss round adds them
    const extra = prtsStackProjection(h.m, p0, ctx, 'skillfulShip', { perBattle: 5 });
    assert.ok(Math.abs(extra.boss - at10.boss - 5 * at10.preps) < 1e-9, 'perBattle × the battles before the boss round');
    // more rounds left, more stacks by the boss round
    h.m.round = 6;
    const at6 = prtsStackProjection(h.m, p0, ctx, 'skillfulShip');
    assert.ok(at6.boss > at10.boss, `from round 6 ${at6.boss} above from round 10 ${at10.boss}`);
    // the battles never go down and the mean sits between the first and the last
    assert.ok(at6.battles.every((x, i) => i === 0 || x >= at6.battles[i - 1]));
    assert.ok(at6.mean >= at6.battles[0] && at6.mean <= at6.boss);
  } finally {
    h.m.dispose();
  }
});

test('PRTS stack projection: a milestone is reached only when the sources support it; counters read a typical prep (UV29)', () => {
  const { h, gd, p0, field } = seat(777, { round: 4, level: 5, funds: 0 });
  try {
    const ctx = { gd };
    const ms = gd.bond('skillfulShip').bb.power_bond_stack_cnt;
    // no source of its own and none off the board in the pool for the alliance: it stays where it is
    const none = prtsStackProjection(h.m, p0, ctx, 'emptyShip');
    assert.equal(none.boss, none.now, 'no source, no growth');
    assert.equal(projectionReach(none, 1), -1);
    // two Agile sources fielded from round 4 pass the 40-stack milestone before the boss round
    field([ARCHETTO, AYERSCARPE]);
    const two = prtsStackProjection(h.m, p0, ctx, 'skillfulShip');
    const at = projectionReach(two, ms);
    assert.ok(at > 0 && at < two.battles.length, `reached at battle ${at} of ${two.battles.length}: ${two.battles.join(', ')}`);
    assert.ok(two.battles[at - 1] < ms && two.battles[at] >= ms);
    // a counter trait (garrison_121_a: 2 stacks per 3 funds spent at prep end) reads her income as funds spent, where
    // the reader of this round reads the funds spent so far (none at the start of the prep)
    const { h: h2, gd: gd2, p0: s2, field: field2 } = seat(777, { round: 10, level: 6, funds: 0 });
    try {
      field2([ASTGENNE]);
      const now = recurringSupply(h2.m, s2, { gd: gd2 }, gd2.chess(ASTGENNE)).get('skillfulShip') || 0;
      const proj = prtsStackProjection(h2.m, s2, { gd: gd2 }, 'skillfulShip');
      const perPrep = Math.floor(gd2.income(10) / 3) * 2;
      assert.equal(now, 0, 'nothing spent yet this prep');
      assert.ok(proj.battles[0] - proj.now >= perPrep, `a typical prep: at least ${perPrep} (${proj.battles[0] - proj.now})`);
    } finally {
      h2.m.dispose();
    }
  } finally {
    h.m.dispose();
  }
});

test('PRTS stack projection: fresh R10 Dusk seat projects substantial Yan and Arcane stacks and values counter makers at prep start (UV29)', () => {
  const DUSK = 'chess_char_5_12_a'; // Yan, Arcane; garrison_119_a: prep end, +2 active Yan / Arcane per operator obtained
  const { h, gd, p0, field } = seat(777, { round: 10, level: 5, funds: 0 });
  try {
    p0.stats = { ...(p0.stats || {}), buys: 0, refreshes: 0 };
    field([DUSK]);

    const counters = expectedRoundCounters(h.m, p0, gd);
    assert.equal(counters.spent, gd.income(10));
    assert.equal(counters.refreshes, 0, 'never fabricate refreshes when none occurred');
    assert.ok(counters.obtained > 2.4 && counters.obtained < 3.5, `expected ~2.5-3 buys/prep on 12g L5, got ${counters.obtained}`);

    // Yan is inactive with only Dusk fielded, so prep-start supply points for Dusk and Grain Buds are 0.
    assert.equal(p0.bonds.yanShip?.active, false, 'yanShip inactive with only Dusk');
    assert.equal(stackSupplyPoints(h.m, p0, buildContext(h.m, p0), DUSK).points, 0, 'Dusk supply is 0 while Yan is inactive');
    assert.equal(stackSupplyPoints(h.m, p0, buildContext(h.m, p0), GRAIN_BUDS).points, 0, 'Grain Buds supply is 0 while Yan is inactive');

    // Projection uses litContext + expectedRoundCounters, so fresh R10 Dusk projects substantial Yan and Arcane stacks.
    const yanProj = prtsStackProjection(h.m, p0, { gd }, 'yanShip');
    const arcProj = prtsStackProjection(h.m, p0, { gd }, 'arcaneShip');
    assert.ok(yanProj.boss > 15, `yanShip boss projection should be > 15 (got ${yanProj.boss})`);
    assert.ok(arcProj.boss > 15, `arcaneShip boss projection should be > 15 (got ${arcProj.boss})`);

    // Activate Yan: prep-start supply points must be > 0 before the first buy of the round (ps.round.gainedChess === 0).
    const yanThreshold = gd.bond('yanShip').thresholds[0];
    const yanFillers = gd.bond('yanShip').members
      .filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor && id !== DUSK && id !== GRAIN_BUDS)
      .slice(0, Math.max(0, yanThreshold - 1));
    field(yanFillers);
    assert.equal(p0.bonds.yanShip?.active, true, 'yanShip active once threshold is met');
    assert.equal(p0.round?.gainedChess ?? 0, 0, 'still at prep start before first buy');
    assert.ok(stackSupplyPoints(h.m, p0, buildContext(h.m, p0), DUSK).points > 0, 'Dusk supply > 0 when Yan is active');
    assert.ok(stackSupplyPoints(h.m, p0, buildContext(h.m, p0), GRAIN_BUDS).points > 0, 'Grain Buds supply > 0 when Yan is active');
    assert.equal(recurringSupply(h.m, p0, buildContext(h.m, p0), gd.chess(DUSK)).get('yanShip') || 0, 0,
      'direct recurringSupply with counters = null stays raw (0 at prep start)');
  } finally {
    h.m.dispose();
  }
});

test('expectedRoundCounters skips m.pool.entries when buys > 0', () => {
  let poolAccessed = false;
  const mockMatch = {
    round: 6,
    pool: {
      get entries() {
        poolAccessed = true;
        throw new Error('m.pool.entries should not be accessed when buys > 0');
      },
    },
  };
  const mockPs = {
    stats: { buys: 15, refreshes: 5 },
    shop: { level: 4 },
    round: { spent: 0 },
  };
  const mockGd = {
    income: () => 9,
  };
  const counters = expectedRoundCounters(mockMatch, mockPs, mockGd);
  assert.equal(poolAccessed, false, 'did not touch m.pool.entries');
  assert.deepEqual(counters, {
    spent: 9,
    refreshes: 5 / 5,
    obtained: 15 / 5,
  });
});

test('PRTS stack projection models Suzuran re-triggers and Saria copyFront cleanly without recursion', () => {
  const { h, gd, p0 } = seat(40099, { round: 10, level: 5, funds: 12 });
  try {
    const DUSK = 'chess_char_5_12_a'; // yanShip, arcaneShip; prepEnd round_gain_char ×2
    const SARIA = 'chess_char_5_11_a'; // copyFront prepEnd
    const SUZURAN = 'chess_char_5_10_a'; // SERVER_TRIGGER_ANOTHER SERVER_GAIN
    const YAN_OBTAIN = 'chess_char_4_17_a'; // SERVER_GAIN +8 own (yanShip)

    const baseYan = prtsStackProjection(h.m, p0, { gd }, 'yanShip', {
      lineup: [{ id: DUSK }, { id: YAN_OBTAIN }],
    });
    const rigYan = prtsStackProjection(h.m, p0, { gd }, 'yanShip', {
      lineup: [{ id: DUSK }, { id: YAN_OBTAIN }, { id: SARIA }, { id: SUZURAN }],
    });
    assert.ok(Number.isFinite(rigYan.boss) && Number.isFinite(rigYan.mean), 'projection stays finite');
    assert.ok(rigYan.boss > baseYan.boss, `expected rig boss ${rigYan.boss} > base ${baseYan.boss}`);
    assert.ok(rigYan.sources.some((s) => s.from === 'retrigger'), 'Suzuran re-trigger credited');
    assert.ok(rigYan.sources.some((s) => s.from === 'copyFront'), 'Saria copyFront credited');

    // Two copiers together must never recurse or produce NaN/Infinity.
    const twoCopiers = prtsStackProjection(h.m, p0, { gd }, 'yanShip', {
      lineup: [{ id: DUSK }, { id: SARIA }, { id: 'chess_char_5_11_b' }],
    });
    assert.ok(Number.isFinite(twoCopiers.boss));
  } finally {
    h.m.dispose();
  }
});

test('HY4 copyFrontOperators detects Ptilopsis (prepStart) and Saria (prepEnd) from game data', () => {
  const { h, gd } = seat(40101, { round: 8, level: 4, funds: 12 });
  try {
    const ops = copyFrontOperators(gd);
    assert.ok(ops.prepStart.includes('chess_char_4_21_a'), 'Ptilopsis detected in prepStart');
    assert.ok(ops.prepEnd.includes('chess_char_5_11_a'), 'Saria detected in prepEnd');
    assert.ok(ops.all.includes('chess_char_4_21_a') && ops.all.includes('chess_char_5_11_a'), 'both in all');
    assert.equal(ops.all.length, new Set(ops.all).size, 'all is deduplicated');
    assert.deepEqual(copyFrontOperators(null), { prepStart: [], prepEnd: [], all: [] });
  } finally {
    h.m.dispose();
  }
});

test('HY4 keeps engine active through teammate LP dip on Investor Hyper, shuts down at lp < 10', () => {
  const { h, gd, p0 } = seat(40102, { round: 8, level: 4, funds: 15, players: 4 });
  try {
    const MOUNTAIN = 'chess_char_5_17_a'; // investShip, prepEnd round_gain_char
    const SUZURAN = 'chess_char_5_10_a'; // prepStart trigger
    const PTILOPSIS = 'chess_char_4_21_a'; // prepStart copyFront
    const SARIA = 'chess_char_5_11_a'; // prepEnd copyFront
    // Activate Investor (3 distinct investShip members) + own obtain target + engine pieces
    const invMembers = gd.bond('investShip').members
      .filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor && id !== MOUNTAIN)
      .slice(0, Math.max(0, gd.bond('investShip').thresholds[0] - 1));
    const given = [];
    for (const id of [MOUNTAIN, ...invMembers, FLAMETAIL, SUZURAN, PTILOPSIS, SARIA]) {
      const p = give(h.m, p0, id, { area: 'hand' });
      given.push(p);
    }
    p0.recompute();
    assert.equal(p0.bonds.investShip?.active, true, 'Investor active');

    // Designate seat 0 as hyper, pull teammates down so team avgLp < 16 while seat 0 holds lp = 16
    prtsState(p0).role = 'hyper';
    p0.bandId = 'band_lisa';
    p0.lp = 16;
    for (let i = 1; i < h.m.order.length; i++) {
      h.m.order[i].lp = 6;
    }

    const stDip = prtsEngineState(h.m, p0, { gd });
    assert.equal(stDip.active, true, 'engine active at lp=16');
    assert.equal(stDip.lpDanger, false, 'lpDanger suppressed by keepsEngineThroughTeamLpDip');
    assert.equal(canHoldEngineBridges(h.m, p0, { role: 'hyper', forBuy: true }), true, 'bridge holding allowed at lp=16 despite team dip');
    assert.ok(engineTarget(h.m, p0, { gd }) !== null || stDip.active, 'engineTarget not killed by team LP dip');

    // prtsEngineSync protects owned Suzuran and Saria, but NOT Ptilopsis when Suzuran is the only SERVER_PREP_START op.
    prtsEngineSync(h.m, p0, { gd });
    let keepUids = prtsState(p0).engineKeep.uids;
    for (const base of [SUZURAN, SARIA]) {
      const piece = p0.allChess().find((p) => gd.baseIdOf(p.id) === base);
      assert.ok(piece && keepUids.includes(piece.uid), `engineKeep includes ${base}`);
    }
    const ptilo = p0.allChess().find((p) => gd.baseIdOf(p.id) === PTILOPSIS);
    assert.ok(ptilo && !keepUids.includes(ptilo.uid), `engineKeep excludes ${PTILOPSIS} without non-retrigger prepStart op`);
    // Adding a real SERVER_PREP_START stack supplier (Archetto) brings Ptilopsis into engineKeep.
    give(h.m, p0, 'chess_char_3_21_a', { area: 'hand' });
    prtsEngineSync(h.m, p0, { gd });
    keepUids = prtsState(p0).engineKeep.uids;
    assert.ok(keepUids.includes(ptilo.uid), `engineKeep includes ${PTILOPSIS} once Archetto is owned`);

    // Drop own LP below 10 -> shutdown
    p0.lp = 9;
    const stLow = prtsEngineState(h.m, p0, { gd });
    assert.equal(stLow.lpDanger, true, 'lpDanger restored at lp < 10');
    assert.equal(canHoldEngineBridges(h.m, p0, { role: 'hyper', forBuy: true }), false, 'bridge holding blocked at lp < 10');
    assert.equal(engineTarget(h.m, p0, { gd }), null, 'engineTarget returns null at lp < 10');
  } finally {
    h.m.dispose();
  }
});

test('HY4 scoreCycleShopSlot allows break-even cycling with Investor + Mountain < 100L and rejects Anchors / negative cash', () => {
  const { h, gd, p0 } = seat(40103, { round: 8, level: 4, funds: 12, players: 4 });
  try {
    const MOUNTAIN = 'chess_char_5_17_a';
    const invMembers = gd.bond('investShip').members
      .filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor && id !== MOUNTAIN)
      .slice(0, Math.max(0, gd.bond('investShip').thresholds[0] - 1));
    for (const id of [MOUNTAIN, ...invMembers]) give(h.m, p0, id, { area: 'hand' });
    p0.recompute();
    p0.layers.investShip = 30;
    p0.lp = 20;
    assert.equal(p0.bonds.investShip?.active, true, 'Investor active');

    // Greyy costs 2 and pays 1 sale + 1 next-prep fund = exact break-even cashBack == basePrice (2).
    const greyySlot = { kind: 'chess', id: GREYY, basePrice: 2, price: 2, sold: false };
    const negSlot = { kind: 'chess', id: INSIDER, basePrice: 3, price: 3, sold: false };

    prtsState(p0).role = 'hyper';
    p0.bandId = 'band_jesica';
    const hyperGreyy = scoreCycleShopSlot(h.m, p0, gd, greyySlot, 2, 0, false, 0);
    assert.ok(hyperGreyy > 0, `expected break-even cycle allowed on Hyper w/ Mountain <100L (got ${hyperGreyy})`);
    assert.equal(scoreCycleShopSlot(h.m, p0, gd, negSlot, 2, 0, false, 0), -1, 'negative-cash cycle still rejected');

    // Anchor must reject the same break-even cycle.
    prtsState(p0).role = 'anchor';
    p0.bandId = 'band_chiave';
    assert.equal(scoreCycleShopSlot(h.m, p0, gd, greyySlot, 2, 0, false, 0), -1, 'break-even cycle rejected on Anchor');
  } finally {
    h.m.dispose();
  }
});

test('Pillar 1b: naturalInfiniteSteps hunts Ptilopsis for non-Suzuran SERVER_PREP_START at 9/10 hand and calls freeHandRoom at 10/10', () => {
  const { h, gd, p0, setShop } = seat(40104, { round: 8, level: 4, funds: 20 });
  try {
    const TEXAS_ALTER = 'chess_char_4_16_a'; // SERVER_PREP_START (not Suzuran)
    const PTILOPSIS = 'chess_char_4_21_a'; // copyFront prepStart
    const MOUNTAIN = 'chess_char_5_17_a';
    const invMembers = gd.bond('investShip').members
      .filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor && id !== MOUNTAIN)
      .slice(0, Math.max(0, gd.bond('investShip').thresholds[0] - 1));
    for (const id of [MOUNTAIN, ...invMembers, TEXAS_ALTER]) {
      give(h.m, p0, id, 'hand');
    }
    const fillerIds = Object.keys(DATA.chess).filter((id) => !gd.isGolden(id) && !gd.chess(id)?.diyFor
      && ![MOUNTAIN, ...invMembers, TEXAS_ALTER, PTILOPSIS].includes(id)
      && gd.tierOf(id) === 1);
    let fIdx = 0;
    while (p0.hand.filter(Boolean).length < 9 && fIdx < fillerIds.length) {
      give(h.m, p0, fillerIds[fIdx++], 'hand');
    }
    p0.recompute();
    prtsState(p0).role = 'hyper';
    prtsState(p0).designatedRole = 'hyper';
    p0.lp = 20;
    p0.shop.freeRefreshes = 0;
    assert.equal(p0.bonds.investShip?.active, true, 'Investor active');
    assert.equal(p0.hand.filter((x) => !x).length, 1, 'hand at 9/10 (1 free slot)');

    setShop([PTILOPSIS]);
    let roomCalls = 0;
    const gen9 = naturalInfiniteSteps(h.m, p0, {
      maxActions: 2,
      reserve: 0,
      freeHandRoom: () => {
        roomCalls++;
        return false;
      },
    });
    gen9.next();
    assert.ok(p0.allChess().some((q) => gd.baseIdOf(q.id) === PTILOPSIS), 'bought Ptilopsis at 9/10 hand with Texas Alter');
    assert.equal(roomCalls, 0, 'did not call freeHandRoom while hand had a free slot');

    // Now test 10/10 hand calls freeHandRoom once to make space and buy.
    p0.sell(p0.allChess().find((q) => gd.baseIdOf(q.id) === PTILOPSIS).uid);
    const fillerSet = new Set(fillerIds);
    while (p0.hand.filter(Boolean).length < 10 && fIdx < fillerIds.length) {
      give(h.m, p0, fillerIds[fIdx++], 'hand');
    }
    p0.recompute();
    assert.equal(p0.hand.filter((x) => !x).length, 0, 'hand at 10/10 (full)');
    setShop([PTILOPSIS]);
    const gen10 = naturalInfiniteSteps(h.m, p0, {
      maxActions: 2,
      reserve: 0,
      freeHandRoom: () => {
        roomCalls++;
        const victim = p0.hand.find((q) => q && fillerSet.has(q.id));
        return victim ? !!p0.sell(victim.uid) : false;
      },
    });
    gen10.next();
    assert.equal(roomCalls, 1, 'called freeHandRoom once at 10/10 hand');
    assert.ok(p0.allChess().some((q) => gd.baseIdOf(q.id) === PTILOPSIS), 'bought Ptilopsis after freeHandRoom freed a slot');
  } finally {
    h.m.dispose();
  }
});
