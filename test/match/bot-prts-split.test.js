// (fork) The PRTS split (crew-docs/PRTS-split-design.md): the salvaged pieces (server/match/botPrtsPrepEnd.js,
// botPrtsPager.js, botPrtsOdds.js, copies of legacy rules) and the cut itself (package 1c): the sealed `prts` profile,
// one PRTS owner per decision point, no legacy code or legacy seat state, the planner's base branch, a human seat handed
// to the AI. Kept apart from the long bot-prts.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bountyKillChance, faItemMods } from '../../server/match/bot.js';
import { profileOf } from '../../server/match/botTactics.js';
import { PRTS_BOT, PRTS_MAX_REFRESHES } from '../../server/match/botPrts.js';
import { fundsReserveOf, prtsState } from '../../server/match/botPrtsMacro.js';

/** A human's saved tier 6 custom loadout (data, as the room sends it): Talulah S3 and Ch'en the Dawnstreak S3. */
const HUMAN_T6_PICKS = Object.freeze({
  chess_char_6_diy1_a: { charId: 'char_4247_oxi', skillIndex: 2, uniEquipId: null },
  chess_char_6_diy2_a: { charId: 'char_1050_chen3', skillIndex: 2, uniEquipId: 'uniequip_002_chen3' },
});
import {
  prtsBuyLoopSteps,
  prtsHandStuck,
  prtsMainBuySteps,
  prtsNativeSellJunk,
  prtsPrepPreamble,
} from '../../server/match/botPrtsEconomy.js';
import { equipPrtsItemsFull } from '../../server/match/botPrtsItems.js';
import { cloneShadowForPlan, runPrtsBaseBranch } from '../../server/match/botPrtsPlanner.js';
import { customKeepUids, effectivePrtsRole } from '../../server/match/botPrtsRoles.js';
import {
  prtsCellTarget,
  prtsFinalAssaultHunt,
  prtsFreeHandSlot,
  prtsPrepState,
  prtsResolveTemp,
} from '../../server/match/botPrtsPrepEnd.js';
import {
  isKjeragMemberId,
  isPagerSeat,
  pagerKeepUids,
  pagerOfferPick,
  pagerRefreshWanted,
  pagerShowsMissing,
  prtsBuyMissingKjerag,
  prtsPagerFreeze,
} from '../../server/match/botPrtsPager.js';
import { prtsBountyKillChance } from '../../server/match/botPrtsOdds.js';
import { DATA, checkInvariants, chessOfTier, give, giveItem, legalTileFor, makeMatch } from './harness.js';

/** A solo match with one human seat at its round-1 prep (no bot prep runs on it). */
function soloSeat({ difficulty = 'NORMAL', seed = 7 } = {}) {
  const h = makeMatch({ mode: 'solo', difficulty, fake: true, seed });
  h.start();
  h.toPrep(1);
  return { h, m: h.m, ps: h.m.order[0], gd: h.m.gd };
}

/** Sells and destroys everything the seat holds. */
function clearSeat(ps) {
  for (const q of [...ps.board.values(), ...ps.hand, ...ps.temp]) {
    if (q?.kind === 'chess') ps.sell(q.uid);
    else if (q?.kind === 'item') ps.destroy(q.uid);
  }
  ps.hand.fill(null);
  ps.temp.fill(null);
  ps.recompute();
}

const effectOf = (rec) => (rec && Array.isArray(rec.buffs) && rec.buffs[0] ? rec.buffs[0].key : '');
const itemWhere = (pred) => Object.values(DATA.items).find((rec) => rec && pred(rec))?.itemId
  ?? Object.keys(DATA.items).find((id) => pred(DATA.items[id]));
const owns = (ps, piece) => ps.allChess().some((q) => q.uid === piece.uid) || [...ps.hand, ...ps.temp].includes(piece);

/** Distinct normal chess of `tier` whose base the seat does not hold yet, dealers only when `dealer`. */
function freshChess(gd, tier, n, { dealer = false } = {}) {
  const out = chessOfTier(tier, (c) => !c.diyFor && (!dealer || (c.attackKind !== 'none' && c.dmgType !== 'heal'
    && c.attackKind !== 'heal')));
  assert.ok(out.length >= n, `tier ${tier}: ${out.length} chess`);
  return out.slice(0, n);
}

test('PRTS temp row: emptied, protected piece to hand, mutation cell kept', () => {
  const { h, m, ps, gd } = soloSeat();
  try {
    clearSeat(ps);
    assert.equal(ps.botStrategyState?.prts, undefined, 'a seat without PRTS state');
    for (const id of freshChess(gd, 1, ps.hand.length)) give(m, ps, id, 'hand');
    const [protId, plainId] = freshChess(gd, 2, 2);
    const cellId = itemWhere((rec) => effectOf(rec) === 'char_chess_transformation_equip');
    const junkId = itemWhere((rec) => rec.itemType === 'EQUIP' && !!faItemMods(rec));
    assert.ok(cellId && junkId, 'a mutation cell and a plain equipment item exist');
    const prot = give(m, ps, protId, 'temp');
    const cell = giveItem(m, ps, cellId, 'temp');
    const junk = giveItem(m, ps, junkId, 'temp');
    const plain = give(m, ps, plainId, 'temp');
    const isProtected = (_m, _ps, p) => p.uid === prot.uid;

    prtsResolveTemp(m, ps, { isProtected });

    assert.ok(ps.tempEmpty, 'the temp row is empty');
    assert.ok(ps.hand.includes(prot), 'the protected chess went to the hand');
    assert.ok(ps.hand.includes(cell), 'the mutation cell was kept in the hand');
    assert.ok(!ps.hand.includes(junk) && !ps.temp.includes(junk), 'a plain item is destroyed');
    assert.ok(!owns(ps, plain) || ps.hand.includes(plain), 'the unprotected chess was sold or took a freed slot');
    assert.equal(ps.botStrategyState.prts.prep.round, m.round, 'the PRTS prep state is created on demand');
  } finally { h.m.dispose(); }
});

test('PRTS free hand slot: Art destroyed before a sale, locked pieces never sold', () => {
  const { h, m, ps, gd } = soloSeat();
  try {
    const artId = itemWhere((rec) => Array.isArray(rec.buffs) && rec.buffs.some((b) => b && b.key === 'trap_create_self_choice'));
    assert.ok(artId, 'a bounty Art exists');
    const fill = (n) => freshChess(gd, 1, n).map((id) => give(m, ps, id, 'hand'));

    // a bounty Art goes first: no operator is sold
    clearSeat(ps);
    const chess = fill(ps.hand.length - 1);
    const art = giveItem(m, ps, artId, 'hand');
    assert.equal(prtsFreeHandSlot(m, ps), true);
    assert.ok(!ps.hand.includes(art), 'the Art is destroyed');
    assert.ok(chess.every((p) => ps.hand.includes(p)), 'no operator sold');

    // a human seat under AI control keeps its Art: a bench operator is sold instead
    clearSeat(ps);
    const mine = fill(ps.hand.length - 1);
    const humanArt = giveItem(m, ps, artId, 'hand');
    ps.autoplay = true;
    assert.equal(prtsFreeHandSlot(m, ps), true);
    ps.autoplay = false;
    assert.ok(ps.hand.includes(humanArt), 'the human\'s Art stays');
    assert.equal(mine.filter((p) => ps.hand.includes(p)).length, mine.length - 1, 'one operator sold');

    // every piece protected: nothing is sold; one left unprotected: only that one goes
    clearSeat(ps);
    const locked = fill(ps.hand.length);
    assert.equal(prtsFreeHandSlot(m, ps, { isProtected: () => true }), false);
    assert.ok(locked.every((p) => ps.hand.includes(p)), 'no locked piece sold');
    const free = locked[locked.length - 1];
    assert.equal(prtsFreeHandSlot(m, ps, { isProtected: (_m, _ps, p) => p.uid !== free.uid }), true);
    assert.ok(!ps.hand.includes(free) && locked.slice(0, -1).every((p) => ps.hand.includes(p)), 'only the unprotected one sold');
  } finally { h.m.dispose(); }
});

test('PRTS Final Assault hunt: bench sold except keeps, damage items bought and placed by leader damage', () => {
  const { h, m, ps, gd } = soloSeat();
  try {
    clearSeat(ps);
    m.round = gd.bossRound;
    // a strong dealer A and a weak one B on the board
    const [strongId] = freshChess(gd, 5, 1, { dealer: true });
    const [weakId] = freshChess(gd, 1, 1, { dealer: true });
    const strong = give(m, ps, strongId, 'board', legalTileFor(m, ps, strongId));
    const weak = give(m, ps, weakId, 'board', legalTileFor(m, ps, weakId));
    // the bench: a plain single (sold), an elite (kept), a protected piece (kept)
    const [soldId, protId] = freshChess(gd, 2, 2);
    const eliteId = Object.keys(DATA.chess).find((id) => DATA.chess[id].isGolden && DATA.chess[id].visible
      && (DATA.chess[id].tier || 1) <= 2 && !DATA.chess[id].diyFor);
    const single = give(m, ps, soldId, 'hand');
    const elite = give(m, ps, eliteId, 'hand');
    const prot = give(m, ps, protId, 'hand');
    // one attack item in the shop, exactly affordable (no fund left for a refresh)
    const itemId = itemWhere((rec) => rec.itemType === 'EQUIP' && (faItemMods(rec)?.atk || 0) > 0 && !rec.giveBondId);
    assert.ok(itemId, 'an attack item exists');
    const price = gd.item(itemId).price || 1;
    ps.shop.slots = ps.shop.slots.map((_, i) => (i === 0
      ? { id: itemId, kind: 'item', basePrice: price, frozen: false, sold: false }
      : null));
    ps.shop.freeRefreshes = 0;
    ps.funds = price;
    // this prep's rehearsal measured the weak dealer doing nearly all the leader damage
    ps._botFaLead = { round: m.round, lead: new Map([[weak.uid, 1000], [strong.uid, 1]]) };
    const isProtected = (_m, _ps, p) => p.uid === prot.uid;

    assert.equal(prtsFinalAssaultHunt(m, ps, { isProtected }), true);
    assert.ok(!owns(ps, single), 'the plain single is sold');
    assert.ok(ps.hand.includes(elite) && ps.hand.includes(prot), 'the elite and the protected piece stay');
    assert.ok((weak.items || []).some((it) => it.id === itemId), 'the item went to the leader-damage carrier');
    assert.ok(!(strong.items || []).some((it) => it.id === itemId));
    assert.equal(prtsPrepState(m, ps).faHuntDone, true);
    assert.equal(prtsFinalAssaultHunt(m, ps, { isProtected }), false, 'once per prep');

    // without a rehearsal measurement PRTS's own boss score picks the stronger dealer
    const held = giveItem(m, ps, itemId, 'hand');
    ps.botStrategyState.prts.prep = null;
    ps._botFaLead = null;
    ps.funds = 0;
    prtsFinalAssaultHunt(m, ps, { isProtected });
    // (a second copy merges with the equipped one into the upgraded item, on the new carrier: PlayerState.equip)
    const baseOf = (id) => gd.item(id)?.baseId;
    assert.ok(!ps.hand.includes(held), 'the held item was equipped');
    assert.ok((strong.items || []).some((it) => baseOf(it.id) === baseOf(itemId)), 'the held item went to the stronger dealer');
  } finally { h.m.dispose(); }
});

test('PRTS mutation cell target: protected pieces and pairs never take it', () => {
  const { h, m, ps, gd } = soloSeat();
  try {
    clearSeat(ps);
    const [lowId] = freshChess(gd, 1, 1);
    const [highId, pairId] = freshChess(gd, 3, 2);
    const low = give(m, ps, lowId, 'hand');
    const high = give(m, ps, highId, 'hand');
    give(m, ps, pairId, 'hand');
    give(m, ps, pairId, 'hand');
    assert.equal(prtsCellTarget(m, ps)?.uid, high.uid, 'the highest tier single first');
    assert.equal(prtsCellTarget(m, ps, { isProtected: (_m, _ps, p) => p.uid === high.uid })?.uid, low.uid);
  } finally { h.m.dispose(); }
});

test('PRTS Jessica: buys a missing Kjerag member before a refresh, freezes one it cannot pay', () => {
  const { h, m, ps, gd } = soloSeat({ difficulty: 'ABYSS', seed: 11 });
  try {
    clearSeat(ps);
    ps.bandId = 'band_jesica';
    m.round = 2;
    const members = Object.keys(DATA.chess).filter((id) => DATA.chess[id].visible && !DATA.chess[id].isGolden
      && !DATA.chess[id].diyFor && isKjeragMemberId(gd, id))
      .sort((a, b) => (gd.tierOf(a) || 1) - (gd.tierOf(b) || 1) || a.localeCompare(b));
    assert.ok(members.length >= 3, 'three Kjerag members');
    const [ownedId, missingId, laterId] = members;
    const first = give(m, ps, ownedId, 'hand');
    assert.equal(isPagerSeat(m, ps), true, 'the solo Abyss Jessica seat builds Kjerag');
    assert.deepEqual([...pagerKeepUids(m, ps)], [first.uid], 'the last copy of an owned member is kept');
    const slot = (id, basePrice) => ({ id, kind: 'chess', basePrice, frozen: false, sold: false });
    const filler = freshChess(gd, 1, 1).find((id) => !isKjeragMemberId(gd, id));
    assert.equal(pagerOfferPick(m, ps, { slots: [slot(filler, 1), slot(missingId, 1)] }), 1, 'an offer\'s missing member');

    // the shop shows a missing member: no hunt refresh, the member is bought
    ps.shop.slots = ps.shop.slots.map((_, i) => (i === 0 ? slot(filler, 1) : i === 1 ? slot(missingId, gd.chessPrice(missingId)) : null));
    ps.shop.level = 1;
    ps.shop.upgradePrice = 0;
    ps.funds = 20;
    assert.equal(pagerShowsMissing(m, ps), true);
    assert.equal(pagerRefreshWanted(m, ps), false, 'no refresh while the shop shows a missing member');
    assert.equal(prtsBuyMissingKjerag(m, ps), 1);
    assert.ok(ps.allChess().some((q) => gd.baseIdOf(q.id) === gd.baseIdOf(missingId)), 'the missing member was bought');
    assert.equal(pagerShowsMissing(m, ps), false);

    // one it cannot pay: not bought, the shop is frozen for the next round
    ps.shop.slots = ps.shop.slots.map((_, i) => (i === 0 ? slot(laterId, gd.chessPrice(laterId)) : null));
    ps.funds = 0;
    assert.equal(prtsBuyMissingKjerag(m, ps), 0);
    assert.equal(prtsPagerFreeze(m, ps), true);
    assert.equal(ps.shop.frozen, true);
  } finally { h.m.dispose(); }
});

test('PRTS bounty odds equal legacy\'s on fixed boards', () => {
  const { h, m, ps, gd } = soloSeat({ seed: 3 });
  try {
    clearSeat(ps);
    const keys = Object.keys(DATA.enemies).filter((k) => DATA.enemies[k]?.stats).slice(0, 40);
    assert.ok(keys.length >= 10, 'enemies with stats');
    const compare = (label) => {
      for (const enemyKey of keys) {
        const card = { enemyKey };
        assert.equal(prtsBountyKillChance(m, ps, card), bountyKillChance(m, ps, card), `${label} ${enemyKey}`);
      }
    };
    compare('empty board');
    for (const id of [...freshChess(gd, 1, 2, { dealer: true }), ...freshChess(gd, 3, 2, { dealer: true })]) {
      const at = legalTileFor(m, ps, id);
      if (at) give(m, ps, id, 'board', at);
    }
    assert.ok(ps.board.size >= 2, 'a board of dealers');
    compare('round 1');
    m.round = 7;
    compare('round 7');
    assert.equal(prtsBountyKillChance(m, ps, { enemyKey: 'no_such_enemy' }), 0.5);
  } finally { h.m.dispose(); }
});

// ---- package 1c: the cut ----

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i,
  playerId: `ai_${i}`,
  name: `AI${i}`,
  isBot: true,
  connected: true,
}));

/** The legacy seat fields the cut must never write on a seat PRTS plays (design 1c tripwire). */
const LEGACY_SEAT_FIELDS = ['_botFocus', '_botFocusId', '_botFaHunt', '_botPagerHunt', '_botSeenUids'];

/** Setter traps on every seat: a write to one of LEGACY_SEAT_FIELDS is recorded (reads see undefined). */
function trapLegacyWrites(m) {
  const writes = [];
  for (const ps of m.order) {
    for (const key of LEGACY_SEAT_FIELDS) {
      Object.defineProperty(ps, key, {
        configurable: true,
        enumerable: false,
        get: () => undefined,
        set: () => {
          writes.push(`seat ${ps.seat} R${m.round} ${key}`);
        },
      });
    }
  }
  return writes;
}

/** Every decision point counted 0 times, the shape of m._botSealedMisses a tool opts into. */
const noMisses = (misses) => Object.entries(misses).filter(([, n]) => n > 0);

let coopRun = null;

/**
 * One fake-battle coop4:ABYSS `prts` match with the hook trace, the sealed-miss counter and the legacy-field traps on,
 * played once and shared by the tests below (the trace changes no action: bot-prts.test.js "PRTS lineup trace").
 */
function playCoopRun() {
  if (coopRun) return coopRun;
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 10005, seats: botSeats(4), botStrategy: 'prts' });
  try {
    const trace = [];
    const misses = {};
    h.m._prtsTrace = trace;
    h.m._botSealedMisses = misses;
    const writes = trapLegacyWrites(h.m);
    h.start();
    const ended = h.runToEnd();
    checkInvariants(h.m);
    coopRun = { ended, trace, misses, writes, errors: [...h.logs.error], rounds: h.m.round };
    return coopRun;
  } finally {
    h.m.dispose();
  }
}

test('PRTS split: the prts profile is sealed, made only of PRTS owners, with no legacy decision import', () => {
  const profile = profileOf('prts');
  assert.equal(profile.sealed, true, 'the prts profile is sealed (base none)');
  assert.equal(profile.tunables, null, 'no legacy tunable');
  assert.deepEqual(profile.tactics.map((e) => e.tactic),
    ['prts-draft', 'prts-diy-t6', 'prts-economy', 'prts-items', 'prts-placement']);
  assert.equal(PRTS_BOT.id, 'prts');
  assert.equal(PRTS_MAX_REFRESHES, 24);

  // no PRTS tactic hands a point on, and no PRTS file reaches legacy's decision code (design section 3, 1c)
  const read = (name) => readFileSync(new URL(`../../server/match/${name}`, import.meta.url), 'utf8');
  // the code without its comments
  const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
  assert.ok(!/ctx\.next\(/.test(code(read('botPrts.js'))), 'no ctx.next() in botPrts.js');
  const REMOVED = ['bondPlan', 'buyLoopSteps', 'equipItems', 'bountyKillChance', 'coopAltLineups', 'faDamageLineups',
    'itemTarget', 'cellTarget'];
  for (const name of ['botPrts.js', 'botPrtsEconomy.js', 'botPrtsMacro.js', 'botPrtsItems.js', 'botPrtsPlacement.js',
    'botPrtsPlanner.js', 'botPrtsEngine.js', 'botPrtsForesight.js', 'botPrtsRoles.js', 'botPrtsPrepEnd.js',
    'botPrtsPager.js', 'botPrtsOdds.js', 'botPrtsRoleBase.js', 'botPrtsRoleAnchor.js', 'botPrtsRoleHyper.js',
    'botPrtsPolicy.js']) {
    const src = read(name);
    const fromBot = [...src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'\.\/bot\.js'/g)]
      .flatMap((mm) => mm[1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0]).filter(Boolean));
    for (const r of REMOVED) assert.ok(!fromBot.includes(r), `${name} imports legacy ${r}`);
    assert.ok(!/ps\.isBot && !ps\.autoplay|!ps\??\.isBot \|\| ps\.autoplay/.test(src), `${name} still gates on bot seats only`);
  }
});

test('PRTS split: a full co-op and solo match records zero sealed misses', (t) => {
  const run = playCoopRun();
  assert.ok(run.ended, 'the co-op match ended');
  assert.deepEqual(run.errors, [], 'no errors');
  assert.deepEqual(noMisses(run.misses), [], 'no decision point reached the sealed bottom (co-op)');
  t.diagnostic(`co-op: ${run.rounds} rounds`);

  const h = makeMatch({ mode: 'solo', difficulty: 'ABYSS', fake: true, seed: 101, seats: botSeats(1), botStrategy: 'prts' });
  try {
    const misses = {};
    h.m._botSealedMisses = misses;
    h.start();
    h.runToEnd();
    checkInvariants(h.m);
    assert.deepEqual(h.logs.error, [], 'no errors (solo)');
    assert.deepEqual(noMisses(misses), [], 'no decision point reached the sealed bottom (solo)');
    assert.ok(h.m.order[0].botStrategyState?.prts?.round >= 1, 'the solo seat built its own plan');
  } finally {
    h.m.dispose();
  }
});

test('PRTS split: a full match never writes legacy seat state', () => {
  const run = playCoopRun();
  assert.ok(run.ended);
  assert.deepEqual(run.writes, [], `no write to ${LEGACY_SEAT_FIELDS.join(', ')}`);
});

test('PRTS split: hook counters read 100% prts', () => {
  const run = playCoopRun();
  const hooks = run.trace.filter((e) => e.k === 'hook');
  assert.ok(hooks.length > 0, 'the trace has hook entries');
  const notPrts = hooks.filter((e) => e.who !== 'prts');
  assert.deepEqual(notPrts.slice(0, 5), [], `every hook entry reads who: prts (${notPrts.length} do not)`);
  assert.ok(hooks.every((e) => typeof e.why === 'string' && e.why.length > 0), 'every entry says why');
  assert.ok(hooks.every((e) => e.d === undefined), 'no legacy part in any call');
  const points = new Set(hooks.map((e) => e.h));
  for (const h of ['pickBand', 'prepPreamble', 'takeOffers', 'sellJunk', 'buyLoopSteps:fill', 'buyLoopSteps:main',
    'levelUp', 'levelUp:spare', 'planSpendSteps', 'spendDown', 'maybeFreeze', 'equipItems', 'arrangeSteps',
    'arrangeSteps:final', 'resolveTemp', 'finishLayout']) {
    assert.ok(points.has(h), `the trace has ${h} entries`);
  }
  assert.deepEqual(run.trace.filter((e) => e.k === 'lsale' || e.k === 'lbuy').slice(0, 3), [],
    'no sale or purchase outside a PRTS owner');
  const focus = run.trace.filter((e) => e.k === 'focus');
  assert.ok(focus.length > 0 && focus.every((e) => e.source === 'prts plan' || e.source === 'none'),
    'the focus comes from her own plan');
  assert.ok(run.trace.filter((e) => e.k === 'plan').every((e) => e.best !== 'legacy-safe'), 'no legacy-safe branch');
});

/** The PlayerState actions a planner tape records (botPrtsPlanner.js TAPED_OPS), wrapped on `ps` into `tape`. */
function recordOps(ps) {
  const tape = [];
  for (const op of ['buy', 'sell', 'refresh', 'levelUp', 'pickReward', 'pickChoice', 'equip', 'unequip', 'useArt',
    'destroy', 'freeze']) {
    const orig = ps[op];
    if (typeof orig !== 'function') continue;
    ps[op] = (...args) => {
      const res = orig.apply(ps, args);
      if (res?.ok) tape.push(`${op} ${JSON.stringify(args)}`);
      return res;
    };
  }
  return tape;
}

test('PRTS split: planner base branch takes the same actions as the live main pass', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'ABYSS', fake: true, seed: 10005, seats: botSeats(4), botStrategy: 'prts' });
  try {
    h.start();
    h.toPrep(8);
    let compared = 0;
    for (const ps of h.m.order) {
      if (!ps.alive || ps.ready) continue;
      ps.funds = Math.max(ps.funds, 20);
      prtsPrepPreamble(h.m, ps);
      const opts = {
        role: effectivePrtsRole(h.m, ps, { rawRole: ps.botStrategyState.prts.role }),
        reserve: fundsReserveOf(h.m, ps),
        useForesight: true,
        maxRefreshes: PRTS_MAX_REFRESHES,
      };
      const { sm, sps } = cloneShadowForPlan(h.m, ps);
      const shadowTape = recordOps(sps);
      runPrtsBaseBranch(sm, sps, opts);
      const liveTape = recordOps(ps);
      const steps = prtsMainBuySteps(h.m, ps, opts);
      for (let r = steps.next(); !r.done; r = steps.next());
      assert.ok(liveTape.length > 0, `seat ${ps.seat}: the main pass acted`);
      assert.deepEqual(shadowTape, liveTape, `seat ${ps.seat}: the base branch is the live main pass`);
      compared++;
      break;
    }
    assert.equal(compared, 1, 'a seat was compared');
    checkInvariants(h.m);
  } finally {
    h.m.dispose();
  }
});

test('PRTS split: full hand of locked pieces spends no funds on refreshes', () => {
  const play = (locked) => {
    const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', fake: true, seed: 31, seats: botSeats(4), botStrategy: 'prts' });
    try {
      h.start();
      h.toPrep(5);
      const { m } = h;
      const ps = m.order[0];
      clearSeat(ps);
      const gd = m.gd;
      const ids = chessOfTier(1, (c) => !c.diyFor).concat(chessOfTier(2, (c) => !c.diyFor));
      // a full board and a full hand of single copies, nothing shown in the shop merges with them
      for (const id of ids) {
        if (ps.deployCount >= ps.deployCap) break;
        const at = legalTileFor(m, ps, id);
        if (at) give(m, ps, id, 'board', at);
      }
      const used = new Set(ps.allChess().map((q) => gd.baseIdOf(q.id)));
      for (const id of ids) {
        if (!ps.hand.includes(null)) break;
        if (!used.has(gd.baseIdOf(id))) {
          give(m, ps, id, 'hand');
          used.add(gd.baseIdOf(id));
        }
      }
      ps.recompute();
      assert.equal(ps.hand.includes(null), false, 'precondition: the hand is full');
      ps.funds = 30;
      ps.shop.freeRefreshes = 0;
      ps.offers = [];
      const handUids = ps.hand.filter(Boolean).map((q) => q.uid);
      if (locked) {
        // this prep's protection holds every hand piece (planProtected reads the round plan the preamble builds)
        ps._advisorBought = { round: m.round, uids: new Set(handUids), refreshStart: 0 };
        prtsPrepPreamble(m, ps);
        assert.equal(prtsHandStuck(m, ps), true, 'precondition: the hand is stuck');
      }
      const refreshes = ps.stats.refreshes;
      const steps = PRTS_BOT.prepBegin(m, ps, {});
      for (let r = steps.next(); !r.done; r = steps.next());
      if (locked) assert.ok(handUids.every((uid) => ps.find(uid)), 'no locked piece was sold');
      return ps.stats.refreshes - refreshes;
    } finally {
      h.m.dispose();
    }
  };
  assert.ok(play(false) > 0, 'control: with sellable hand pieces the prep pays for refreshes');
  assert.equal(play(true), 0, 'a full hand of locked pieces: no paid refresh');
});

// ---- owner's decision 7a.1: a human seat handed to the AI is played by PRTS ----

test('PRTS split: a human seat handed to the AI mid-match is played by PRTS with zero sealed misses', () => {
  const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', fake: true, seed: 31, humans: 1, bots: 3, botStrategy: 'prts' });
  try {
    const trace = [];
    const misses = {};
    h.m._prtsTrace = trace;
    h.m._botSealedMisses = misses;
    const writes = trapLegacyWrites(h.m);
    h.start();
    h.toPrep(4);
    const human = h.m.order.find((ps) => !ps.isBot);
    assert.ok(human && !human.ready, 'the human seat is in its prep');
    assert.equal(human.botStrategyState?.prts?.round, undefined, 'precondition: no PRTS plan on the human seat yet');
    const from = trace.length;
    h.m.handle(human.playerId, { t: 'g.autoplay', on: true });
    h.runToEnd();
    checkInvariants(h.m);
    assert.deepEqual(h.logs.error, []);
    assert.deepEqual(noMisses(misses), [], 'no sealed miss');
    assert.deepEqual(writes, [], 'no legacy seat state written');
    assert.ok(human.botStrategyState.prts.round > 4, 'PRTS kept the seat\'s plan round after round');
    const own = trace.slice(from).filter((e) => e.k === 'hook' && e.s === human.seat);
    assert.ok(own.some((e) => e.h === 'prepPreamble' && e.r === 4), 'the takeover prep starts with her preamble');
    assert.ok(own.some((e) => e.h === 'buyLoopSteps:main'), 'she plays its economy');
    assert.ok(own.every((e) => e.who === 'prts'), 'every decision on the seat is PRTS\'s');
  } finally {
    h.m.dispose();
  }
});

test('PRTS split: a taken-over seat keeps its protected pieces in the first prep', () => {
  const custom = 'chess_char_6_diy1_a';
  const play = (benchFirst) => {
    const seats = [
      { seat: 0, playerId: 'p_0', name: 'P0', isBot: false, connected: true, diy: HUMAN_T6_PICKS },
      ...botSeats(4).slice(1),
    ];
    const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', fake: true, seed: 31, seats, botStrategy: 'prts' });
    try {
      const trace = [];
      h.m._prtsTrace = trace;
      h.start();
      h.toPrep(5);
      const { m } = h;
      const ps = m.order[0];
      const gd = ps.gd;
      assert.ok(gd.chess(custom)?.diyFor, 'precondition: the human seat has the custom tier 6 operator');
      clearSeat(ps);
      // a full board of tier 6 elites and a bench of five more, which outrank the benched piece in the bench budget
      const elites = chessOfTier(6, (c) => !c.diyFor).map((c) => gd.chess(c)?.goldenId).filter(Boolean);
      for (const id of elites) {
        if (ps.deployCount >= ps.deployCap) break;
        const at = legalTileFor(m, ps, id);
        if (at) give(m, ps, id, 'board', at);
      }
      const benchIds = elites.filter((id) => ![...ps.board.values()].some((q) => q.id === id)).slice(0, 5);
      assert.equal(benchIds.length, 5, 'five more tier 6 elites');
      const piece = give(m, ps, benchFirst, 'hand');
      for (const id of benchIds) give(m, ps, id, 'hand');
      ps.recompute();
      ps.funds = 0;
      const from = trace.length;
      m.handle(ps.playerId, { t: 'g.autoplay', on: true });
      h.run(() => ps.ready || h.ended != null);
      assert.ok(ps.ready, 'the AI finished the takeover prep');
      const own = trace.slice(from).filter((e) => e.k === 'hook' && e.s === ps.seat && e.r === m.round);
      assert.equal(own[0]?.h, 'prepPreamble', 'her plan and protection come before any other decision of the prep');
      assert.equal(ps.botStrategyState.prts.round, m.round, 'the preamble built her plan from the seat as it stood');
      return { kept: !!ps.find(piece.uid), locked: customKeepUids(m, ps).has(piece.uid) };
    } finally {
      h.m.dispose();
    }
  };
  const plain = chessOfTier(6, (c) => !c.diyFor).find((id) => id !== custom);
  const control = play(plain);
  assert.equal(control.kept, false, 'control: a plain benched tier 6 operator is sold by the bench budget');
  const res = play(custom);
  assert.equal(res.locked, true, 'the custom tier 6 operator is locked on the human seat handed to the AI');
  assert.equal(res.kept, true, 'and kept through the takeover prep');
});

// ---- defects found after the cut (crew-docs/PRTS-cut-diagnosis.md) ----

// the bonds whose count includes the hand (data/bonds.json countMode BOARD_AND_DECK)
const HAND_BONDS = ['visiShip', 'miraShip', 'investShip'];
const plainDealer = (c) => c.attackKind !== 'none' && c.attackKind !== 'heal' && c.dmgType !== 'heal'
  && !(c.bonds || []).some((b) => HAND_BONDS.includes(b));

test('PRTS cut fix: a Projection the priority pass leaves never goes to an elite carrier', () => {
  const { h, m, ps, gd } = soloSeat();
  try {
    clearSeat(ps);
    // round 9: the priority pass (equipDoctorsProjection) waits for a tier 5 operator, the remaining-items pass places it
    // once a tier 4 normal one is deployed
    m.round = 9;
    const projId = itemWhere((rec) => effectOf(rec) === 'use_equip_upgrade_char');
    assert.ok(projId, 'a Doctor\'s Projection exists');
    const eliteId = gd.chess(chessOfTier(3, plainDealer)[0])?.goldenId;
    const [normalId] = chessOfTier(4, plainDealer);
    assert.ok(eliteId && normalId, 'a tier 3 elite dealer and a tier 4 dealer exist');
    const elite = give(m, ps, eliteId, 'board', legalTileFor(m, ps, eliteId));
    const normal = give(m, ps, normalId, 'board', legalTileFor(m, ps, normalId));
    const proj = giveItem(m, ps, projId, 'hand');
    ps.recompute();

    equipPrtsItemsFull(m, ps);

    // the engine refuses a Projection on an elite (builtinMeta.js use_equip_upgrade_char: BAD_TARGET 'already elite'),
    // so an elite pick leaves it in the hand for the battle
    assert.ok(!ps.hand.includes(proj) && !ps.temp.includes(proj), 'the Projection was used');
    assert.ok(gd.isGolden(ps.find(normal.uid)?.piece?.id), 'the normal operator was promoted');
    assert.ok(ps.find(elite.uid), 'the elite is untouched');
  } finally { h.m.dispose(); }
});

test('PRTS cut fix: the bench sale sells a hand-counted bond member at 0 stacks with no stack source (UV33b)', () => {
  const { h, m, ps } = soloSeat();
  try {
    clearSeat(ps);
    // round 7 (before the singles sale of round 9), shop level 5 (tier 3 is below the keep tier), LP below the engine
    // bridge lock. Neither benched Visionary member (3_03 Swire, 3_14 Pramanix) nor the 8 fielded T5s generate Foresight
    // stacks (0 stacks/round).
    m.round = 7;
    ps.shop.level = 5;
    ps.lp = 10;
    for (const id of chessOfTier(5, plainDealer)) {
      if (ps.deployCount >= ps.deployCap) break;
      const at = legalTileFor(m, ps, id);
      if (at) give(m, ps, id, 'board', at);
    }
    assert.equal(ps.deployCount, ps.deployCap, 'a full board of tier 5 dealers');
    const visi = ['chess_char_3_03_a', 'chess_char_3_14_a'].map((id) => give(m, ps, id, 'hand'));
    ps.recompute();
    assert.ok(ps.bonds.visiShip?.active, 'precondition: Visionary active through the hand');

    prtsNativeSellJunk(m, ps, { role: 'anchor' });

    assert.ok(visi.some((p) => !ps.find(p.uid)), 'UV33b: 0-stack Visionary with no stack source may be sold');
    assert.equal(Boolean(ps.bonds.visiShip?.active), false, 'Visionary drops once its unstacked fodder is sold');
  } finally { h.m.dispose(); }
});

test('PRTS cut fix: the buy loop\'s hand shed keeps a piece gained since the last prep end', () => {
  const { h, m, ps } = soloSeat();
  try {
    clearSeat(ps);
    m.round = 7;
    ps.funds = 0;
    ps.lp = 10;
    // a crowded hand (nine tier 3 pieces seen at the last prep end) and one tier 1 piece gained after it (as at SETTLE),
    // none of them bought this round
    const seenPieces = chessOfTier(3, plainDealer).slice(0, ps.hand.length - 1).map((id) => give(m, ps, id, 'hand'));
    const late = give(m, ps, chessOfTier(1, plainDealer)[0], 'hand');
    for (const p of [...seenPieces, late]) p.boughtRound = m.round - 1;
    prtsState(ps).seen = seenPieces.map((p) => p.uid);
    ps.recompute();

    const steps = prtsBuyLoopSteps(m, ps, { fillOnly: true, maxRefreshes: 0 });
    // loop-cap: the loop's own pass limit bounds the generator
    for (let step = steps.next(); !step.done; step = steps.next());

    assert.ok(ps.find(late.uid), 'the piece gained since the last prep end stays');
    assert.equal(seenPieces.filter((p) => ps.find(p.uid)).length, seenPieces.length - 1, 'a seen piece went instead');
  } finally { h.m.dispose(); }
});
