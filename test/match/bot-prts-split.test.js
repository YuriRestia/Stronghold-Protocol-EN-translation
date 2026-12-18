// (fork) The PRTS split's salvaged pieces (server/match/botPrtsPrepEnd.js, botPrtsPager.js, botPrtsOdds.js): copies of
// legacy rules, not wired into the prts profile yet. Kept apart from the long bot-prts.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bountyKillChance, faItemMods } from '../../server/match/bot.js';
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
import { DATA, chessOfTier, give, giveItem, legalTileFor, makeMatch } from './harness.js';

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
