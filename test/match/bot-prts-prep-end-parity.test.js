// Targeted parity tests for evalPrtsPrepEndExact (server/match/botPrtsPlacement.js) against real Match.endPrep().
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  evalPrtsPrepEndExact,
  getPrtsPrepEndBuildDiag,
  prepEndEquivKey,
  rehearsePrtsBossWithPrepEnd,
  resetPrtsPrepEndBuildDiag,
} from '../../server/match/botPrtsPlacement.js';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Match } from '../../server/match/Match.js';
import { VirtualScheduler } from '../../server/match/scheduler.js';
import { getData } from '../../server/data.js';
import { legalTiles, placeClass, tileKey } from '../../server/match/board.js';
import { createRng } from '../../server/sim/rng.js';
import { buildNormalWave } from '../../server/match/waves.js';
import { DATA, give, giveItem, makeMatch } from './harness.js';

const DUSK = 'chess_char_5_12_a';
const ASTGENNE_ELITE = 'chess_char_6_16_b';
const SARIA = 'chess_char_5_11_a';
const SWIRE_ELITE = 'chess_char_3_03_b';
const GRAIN_BUDS = 'chess_char_2_04_a';
const AROMA = 'chess_char_4_10_a';
const DAMAZTI = 'chess_item_6_09_e_a';
const YANESE_DAGGER = 'chess_item_3_04_e_a';

function place(m, ps, id, at, dir = 'RIGHT') {
  const piece = give(m, ps, id, 'board', at);
  piece.dir = dir;
  return piece;
}

const botSeats = (n) => Array.from({ length: n }, (_, i) => ({
  seat: i, playerId: `ai_${i}`, name: `AI${i}`, isBot: true, connected: true,
}));

function activeLayersOf(ps) {
  let total = 0;
  for (const [k, b] of Object.entries(ps.bonds || {})) {
    if (b?.active) total += Number(ps.layers?.[k]) || 0;
  }
  return total;
}

function totalLayersOf(ps) {
  return Object.values(ps.layers || {}).reduce((acc, n) => acc + (Number(n) || 0), 0);
}

function clearSeat(ps) {
  for (const q of [...ps.board.values(), ...ps.hand, ...(ps.temp || [])]) {
    if (q?.kind === 'chess') ps.sell(q.uid);
    else if (q?.kind === 'item') ps.destroy(q.uid);
  }
  ps.hand.fill(null);
  ps.temp.fill(null);
  ps.offers = [];
  ps.recompute();
}

function makePrepSeat({ round, bossRound = false }) {
  const h = makeMatch({
    mode: 'coop', difficulty: 'ABYSS', seed: 30301, seats: botSeats(4), botStrategy: 'prts', botRehearsal: 6, data: DATA,
  });
  h.start();
  h.toPrep(1);
  const m = h.m;
  const gd = m.gd;
  const p0 = m.order[0];
  m.round = round;
  if (bossRound) {
    m.wave = null;
  } else {
    m.wave = buildNormalWave(gd, createRng(91), m.factions || [], m.round);
  }
  m.disabledBonds = [];
  p0.bandId = 'band_lisa';
  p0.lp = 20;
  p0.shop.level = 6;
  clearSeat(p0);
  return { h, m, gd, p0 };
}

function assertMatchesRealPrepEnd(m, ps, shadow, label) {
  assert.ok(shadow, `${label}: shadow must be non-null`);
  m.dispatch(ps, 'onPrepEnd', { round: m.round });
  ps.endPrep();
  const realLayers = { ...(ps.layers || {}) };
  const realActive = activeLayersOf(ps);
  const realTotal = totalLayersOf(ps);
  const realFunds = Number(ps.funds) || 0;

  assert.deepEqual(shadow.layers, realLayers, `${label}: per-bond layers must match real endPrep`);
  assert.equal(shadow.activeLayers, realActive, `${label}: activeLayers must match real endPrep`);
  assert.equal(shadow.totalLayers, realTotal, `${label}: totalLayers must match real endPrep`);
  assert.equal(shadow.funds, realFunds, `${label}: funds must match real endPrep`);
}

test('evalPrtsPrepEndExact matches real endPrep on normal round with Dusk + Saria facing Dusk', () => {
  const { m, p0 } = makePrepSeat({ round: 12, bossRound: false });
  p0.funds = 7;
  p0.layers.yanShip = 200;
  p0.layers.arcaneShip = 80;
  p0.round.gainedChess = 15;
  p0.round.spent = 24;

  const t1 = [12, 4];
  const t2 = [12, 3];
  place(m, p0, DUSK, t1, 'RIGHT');
  place(m, p0, SARIA, t2, 'RIGHT');
  place(m, p0, SWIRE_ELITE, [12, 7], 'RIGHT');
  place(m, p0, GRAIN_BUDS, [12, 8], 'RIGHT');
  place(m, p0, AROMA, [11, 7], 'RIGHT');
  p0.recompute();

  const shadow = evalPrtsPrepEndExact(m, p0);
  assert.ok(shadow.layers.yanShip > 200, 'Dusk + Saria must add Yan layers');
  assertMatchesRealPrepEnd(m, p0, shadow, 'normal R12 Dusk+Saria');
});

test('evalPrtsPrepEndExact matches real endPrep on boss and hidden rounds with *Astgenne + Saria + items', () => {
  for (const kind of ['boss', 'hidden']) {
    const tmp = makePrepSeat({ round: 12, bossRound: true });
    const targetRound = kind === 'boss' ? tmp.gd.bossRound : tmp.gd.hiddenRound;
    tmp.m.round = targetRound;
    tmp.m.wave = null;
    const { m, p0 } = tmp;

    p0.funds = 12;
    p0.layers.yanShip = 650;
    p0.layers.arcaneShip = 330;
    p0.layers.skillfulShip = 145;
    p0.round.gainedChess = 26;
    p0.round.spent = 92;

    const t1 = [12, 4];
    const t2 = [12, 3];
    const ast = place(m, p0, ASTGENNE_ELITE, t1, 'RIGHT');
    place(m, p0, SARIA, t2, 'RIGHT');
    place(m, p0, GRAIN_BUDS, [12, 7], 'RIGHT');
    place(m, p0, AROMA, [12, 8], 'RIGHT');
    const dam = giveItem(m, p0, DAMAZTI, 'hand');
    const dag = giveItem(m, p0, YANESE_DAGGER, 'hand');
    p0.equip(dam.uid, ast.uid);
    p0.equip(dag.uid, ast.uid);
    p0.recompute();

    const shadow = evalPrtsPrepEndExact(m, p0);
    assert.ok(shadow.layers.skillfulShip > 145, `${kind}: *Astgenne + Saria must add Agile stacks`);
    assert.ok(shadow.layers.arcaneShip > 330, `${kind}: *Astgenne + Saria must add Arcane stacks`);
    assertMatchesRealPrepEnd(m, p0, shadow, `${kind} R${targetRound} *Astgenne+Saria`);
  }
});

test('evalPrtsPrepEndExact invalidates memo when ps.round.spent changes', () => {
  const { m, gd, p0 } = makePrepSeat({ round: 15, bossRound: true });
  m.round = gd.hiddenRound;
  m.wave = null;

  p0.funds = 0;
  p0.layers.arcaneShip = 200;
  p0.layers.skillfulShip = 100;
  p0.round.spent = 30;
  const t1 = [12, 4];
  const t2 = [12, 3];
  place(m, p0, ASTGENNE_ELITE, t1, 'RIGHT');
  place(m, p0, SARIA, t2, 'RIGHT');
  place(m, p0, GRAIN_BUDS, [12, 7], 'RIGHT');
  place(m, p0, AROMA, [12, 8], 'RIGHT');
  p0.recompute();

  const low = evalPrtsPrepEndExact(m, p0);
  p0.round.spent = 90;
  const high = evalPrtsPrepEndExact(m, p0);

  assert.ok(high.layers.skillfulShip > low.layers.skillfulShip, 'higher spent must yield strictly more Agile layers');
  assert.ok(high.layers.arcaneShip > low.layers.arcaneShip, 'higher spent must yield strictly more Arcane layers');
  assertMatchesRealPrepEnd(m, p0, high, 'memo invalidation spent=90');
});

function buildFullHandHiddenSeat() {
  const { m, gd, p0 } = makePrepSeat({ round: 15, bossRound: true });
  m.round = gd.hiddenRound;
  m.wave = null;
  p0.funds = 0;
  p0.layers.yanShip = 999;
  p0.layers.arcaneShip = 200;
  p0.layers.skillfulShip = 386;
  p0.layers.investShip = 107;
  p0.round.gainedChess = 10;
  p0.round.spent = 12;

  const ast = place(m, p0, ASTGENNE_ELITE, [12, 3], 'RIGHT');
  const reserved = new Set(['12,3', '12,4', '11,3']);
  const placeFree = (id) => {
    const tiles = legalTiles(p0.deployMap(), placeClass(p0, gd.chess(id)));
    const tile = tiles.find(([r, c]) => !reserved.has(tileKey(r, c)));
    assert.ok(tile, `found legal free tile for ${id}`);
    reserved.add(tileKey(tile[0], tile[1]));
    return place(m, p0, id, tile, 'RIGHT');
  };
  const d1 = placeFree(GRAIN_BUDS);
  const d2 = placeFree(AROMA);
  const d3 = placeFree('chess_char_3_04_b');
  const d4 = placeFree('chess_char_5_17_a');
  const d5 = placeFree('chess_char_5_14_a');
  const d6 = placeFree('chess_char_4_19_b');
  const d7 = placeFree('chess_char_3_21_b');

  const s1 = give(m, p0, SARIA, 'hand');
  const s2 = give(m, p0, SARIA, 'hand');
  for (let i = 0; i < 8; i++) {
    give(m, p0, 'chess_char_1_08_a', 'hand');
  }
  p0.recompute();
  assert.equal(p0.hand.filter(Boolean).length, 10, 'hand must be completely full (10/10)');
  return { m, gd, p0, ast, fielded: [d1, d2, d3, d4, d5, d6, d7], s1, s2 };
}

test('v2.5 Part B(1): full hand trial benching 1 piece and fielding 1 Saria on a different tile matches real endPrep', () => {
  const { m, p0, fielded, s1 } = buildFullHandHiddenSeat();
  const outPiece = fielded[0];
  const outLoc = p0.find(outPiece.uid);
  const [outR, outC] = outLoc.key.split(',').map(Number);
  const trial = new Map(p0.board);
  trial.delete(outLoc.key);
  trial.set('12,4', { ...s1, dir: 'LEFT' });

  const shadow = evalPrtsPrepEndExact(m, p0, trial);
  assert.ok(shadow && !shadow.cannotBuild, 'full-hand 1-swap trial must build cleanly');
  assert.ok(shadow.layers.skillfulShip > 386, 'Saria facing *Astgenne must boost Agile stacks');

  // Arrange real seat identically and verify exact parity.
  assert.equal(p0.move(s1.uid, { area: 'board', row: outR, col: outC }, 'LEFT').ok, true);
  assert.equal(p0.move(s1.uid, { area: 'board', row: 12, col: 4 }, 'LEFT').ok, true);
  assert.equal(p0.board.has(outLoc.key), false);
  assert.equal(p0.find(outPiece.uid)?.area, 'hand');
  assertMatchesRealPrepEnd(m, p0, shadow, 'v2.5 B(1) full-hand 1-for-1 relocate');
});

test('v2.5 Part B(2): full hand trial benching 2 pieces and fielding 2 Sarias on different tiles matches real endPrep', () => {
  const { m, p0, fielded, s1, s2 } = buildFullHandHiddenSeat();
  const loc1 = p0.find(fielded[0].uid);
  const loc2 = p0.find(fielded[1].uid);
  const [r1, c1] = loc1.key.split(',').map(Number);
  const [r2, c2] = loc2.key.split(',').map(Number);
  const trial = new Map(p0.board);
  trial.delete(loc1.key);
  trial.delete(loc2.key);
  trial.set('12,4', { ...s1, dir: 'LEFT' });
  trial.set('11,3', { ...s2, dir: 'DOWN' });

  const shadow = evalPrtsPrepEndExact(m, p0, trial);
  assert.ok(shadow && !shadow.cannotBuild, 'full-hand 2-swap trial must build cleanly');
  assert.ok(shadow.layers.skillfulShip > 386, '2 Sarias facing *Astgenne must boost Agile stacks');

  assert.equal(p0.move(s1.uid, { area: 'board', row: r1, col: c1 }, 'LEFT').ok, true);
  assert.equal(p0.move(s1.uid, { area: 'board', row: 12, col: 4 }, 'LEFT').ok, true);
  assert.equal(p0.move(s2.uid, { area: 'board', row: r2, col: c2 }, 'DOWN').ok, true);
  assert.equal(p0.move(s2.uid, { area: 'board', row: 11, col: 3 }, 'DOWN').ok, true);
  assertMatchesRealPrepEnd(m, p0, shadow, 'v2.5 B(2) full-hand 2-for-2 relocate');
});

test('v2.5 Part B(3): trial with 1 piece fewer than the seat matches real endPrep (free hand and full hand)', () => {
  // Full hand case (evicted piece overflows to temp in copy).
  const full = buildFullHandHiddenSeat();
  const outLoc = full.p0.find(full.fielded[0].uid);
  const fullTrial = new Map(full.p0.board);
  fullTrial.delete(outLoc.key);
  const fullShadow = evalPrtsPrepEndExact(full.m, full.p0, fullTrial);
  assert.ok(fullShadow && !fullShadow.cannotBuild, 'full-hand fewer-piece trial must build cleanly');
  full.p0.board.delete(outLoc.key);
  full.p0.stow(full.fielded[0], { allowTemp: true });
  full.p0.recompute();
  assertMatchesRealPrepEnd(full.m, full.p0, fullShadow, 'v2.5 B(3) full-hand fewer piece');

  // Free hand case.
  const free = makePrepSeat({ round: 15, bossRound: true });
  free.m.round = free.gd.hiddenRound;
  free.m.wave = null;
  const p1 = place(free.m, free.p0, ASTGENNE_ELITE, [12, 3], 'RIGHT');
  const p2 = place(free.m, free.p0, SARIA, [12, 4], 'LEFT');
  free.p0.layers.skillfulShip = 200;
  free.p0.round.spent = 12;
  free.p0.recompute();
  const freeTrial = new Map([[tileKey(12, 3), { ...p1, dir: 'RIGHT' }]]);
  const freeShadow = evalPrtsPrepEndExact(free.m, free.p0, freeTrial);
  assert.ok(freeShadow && !freeShadow.cannotBuild, 'free-hand fewer-piece trial must build cleanly');
  assert.equal(free.p0.move(p2.uid, { area: 'hand', idx: 0 }).ok, true);
  assertMatchesRealPrepEnd(free.m, free.p0, freeShadow, 'v2.5 B(3) free-hand fewer piece');
});

test('v2.5 Part B(4): impossible trials return cannotBuild and never pollute the memo', () => {
  const { m, gd, p0 } = makePrepSeat({ round: 15, bossRound: true });
  m.round = gd.hiddenRound;
  m.wave = null;
  p0.layers.skillfulShip = 200;

  const saria = place(m, p0, SARIA, [12, 4], 'RIGHT');
  // Tile [12, 2] is off the deployMap on seed 30301 (illegal tile for Saria).
  const illegalTile = [12, 2];
  assert.equal(p0._legal(saria, illegalTile[0], illegalTile[1]), false, 'tile [12,2] must be illegal for Saria');

  let botForCalls = 0;
  const origBotFor = m.botFor.bind(m);
  m.botFor = (p) => {
    botForCalls++;
    return origBotFor(p);
  };

  resetPrtsPrepEndBuildDiag();

  // 1) Illegal tile for Saria.
  const illegalBoard = new Map([[tileKey(illegalTile[0], illegalTile[1]), { ...saria, dir: 'RIGHT' }]]);
  const rIllegal = evalPrtsPrepEndExact(m, p0, illegalBoard);
  assert.equal(rIllegal.cannotBuild, true, 'illegal tile must return cannotBuild');
  assert.equal(rIllegal.activeLayers, undefined, 'cannotBuild must never carry a numeric score');

  // 2) Unknown UID.
  const unknownBoard = new Map([[tileKey(12, 4), { uid: 999999, kind: 'chess', id: SARIA, dir: 'RIGHT', items: [] }]]);
  const rUnknown = evalPrtsPrepEndExact(m, p0, unknownBoard);
  assert.equal(rUnknown.cannotBuild, true, 'unknown uid must return cannotBuild');

  // 3) Over deployCap.
  const legalAll = legalTiles(p0.deployMap(), 'melee');
  const overBoard = new Map();
  overBoard.set(tileKey(legalAll[0][0], legalAll[0][1]), { ...saria, dir: 'RIGHT' });
  for (let i = 1; i <= p0.deployCap; i++) {
    const extra = give(m, p0, 'chess_char_1_08_a', 'hand');
    overBoard.set(tileKey(legalAll[i][0], legalAll[i][1]), { ...extra, dir: 'RIGHT' });
  }
  const rOver = evalPrtsPrepEndExact(m, p0, overBoard);
  assert.equal(rOver.cannotBuild, true, 'over deployCap must return cannotBuild');

  const buildDiag = getPrtsPrepEndBuildDiag();
  assert.equal(buildDiag.count, 3, 'global build-failure counter must catch all 3 impossible trials');
  assert.deepEqual(
    buildDiag.samples.map((s) => s.reason),
    ['illegal_tile', 'missing_uid', 'over_deploy_cap'],
    'global build-failure samples must record exact reasons',
  );

  // Memo must not have cached any failure: evaluating a valid board afterwards must run botFor fresh.
  const callsBeforeValid = botForCalls;
  const validBoard = new Map([[tileKey(12, 4), { ...saria, dir: 'RIGHT' }]]);
  const rValid = evalPrtsPrepEndExact(m, p0, validBoard);
  assert.ok(rValid && !rValid.cannotBuild, 'valid board after impossible trials must evaluate cleanly');
  assert.ok(botForCalls > callsBeforeValid, 'valid board must compute fresh (no poisoned memo)');

  // Defect 10: mutating piece.id under the same uid produces a distinct prepEndEquivKey.
  const k1 = prepEndEquivKey(gd, p0, validBoard, [[tileKey(12, 4), { ...saria, id: SARIA }]]);
  const k2 = prepEndEquivKey(gd, p0, validBoard, [[tileKey(12, 4), { ...saria, id: 'chess_char_5_11_b' }]]);
  assert.notEqual(k1, k2, 'prepEndEquivKey must include piece.id');
});

test('Step U1 Part A: rehearsePrtsBossWithPrepEnd matches run 51890363980 on all 3 human R15 boards without mutating live seat', () => {
  const recDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../tools/tmp-prts-checkpoints/records');
  const expected = [
    { file: '5601840b9ba2.json.gz', seat: 's1', killTime: 4.867, ownBossDamage: 22477868, activeLayers: 3493 },
    { file: '85cc8284b80c.json.gz', seat: 's3', killTime: 10.9, ownBossDamage: 22800000, activeLayers: 4356 },
    { file: '0abc7250f0bf.json.gz', seat: 's2', killTime: 4.1, ownBossDamage: 28965911, activeLayers: 3470 },
  ];

  const PS_CALLS = {
    buy: (a) => ['buy', [a.slot]],
    refresh: () => ['refresh', []],
    freeze: () => ['freeze', []],
    levelUp: () => ['levelUp', []],
    sell: (a) => ['sell', [a.uid]],
    move: (a) => ['move', [a.uid, a.to, a.dir]],
    destroy: (a) => ['destroy', [a.uid]],
    equip: (a) => ['equip', a.replace != null ? [a.itemUid, a.uid, a.replace] : [a.itemUid, a.uid]],
    art: (a) => ['useArt', [a.itemUid, a.row, a.col, a.dir]],
    unequip: (a) => ['unequip', [a.itemUid]],
    reward: (a) => ['pickReward', [a.idx]],
  };

  for (const exp of expected) {
    const recPath = path.join(recDir, exp.file);
    assert.ok(fs.existsSync(recPath), `missing record ${recPath}`);
    const rec = JSON.parse(zlib.gunzipSync(fs.readFileSync(recPath)).toString('utf8'));
    const quiet = { info() {}, debug() {}, warn() {}, error() {} };
    const gd = getData({ log: quiet });
    const sched = new VirtualScheduler();
    const pid = (s) => `p_${Number(String(s).slice(1))}`;
    const targetPid = pid(exp.seat);
    const seats = rec.seats.map((s) => ({
      seat: Number(String(s.seat).slice(1)),
      playerId: pid(s.seat),
      name: s.seat,
      isBot: false,
      connected: true,
      ...(s.setup?.loadout ? { loadout: s.setup.loadout } : {}),
      ...(s.setup?.ops ? { ops: s.setup.ops } : {}),
      ...(s.setup?.notOwned ? { notOwned: s.setup.notOwned } : {}),
      ...(s.setup?.diy ? { diy: s.setup.diy } : {}),
    }));
    const m = new Match({
      roomCode: 'U1T',
      mode: rec.mode,
      difficulty: rec.difficulty,
      seats,
      seed: rec.seed,
      data: gd,
      log: quiet,
      scheduler: sched,
      lobbyRules: rec.lobbyRules ?? {},
      ...(rec.rules ? { rules: rec.rules } : {}),
      clientCombat: false,
      botStrategy: 'prts',
      botStrategySeats: {},
      botRehearsal: 40,
      send: () => true,
      broadcast: () => {},
      onEnd: () => {},
    });
    const recBattles = new Map();
    const battleSeatsByRound = new Map();
    for (const b of rec.battles || []) {
      if (b.kind === 'normal' && b.out) {
        if (!battleSeatsByRound.has(b.r)) battleSeatsByRound.set(b.r, new Set());
        for (const [s, o] of Object.entries(b.out)) {
          recBattles.set(`${b.r}:${s}`, o);
          battleSeatsByRound.get(b.r).add(s);
        }
      }
    }
    const recRoundRows = new Map((rec.rounds || []).filter((r) => !r.final && !r.noSettle).map((r) => [r.r, r]));
    let settleSyncedRound = 0;
    let leaveCheckedRound = 0;
    const origNewBattle = m.newBattle.bind(m);
    m.newBattle = (opts, meta) => {
      const b = origNewBattle(opts, meta);
      if (meta?.preview || opts?.kind !== 'normal' || m.round >= 15) return b;
      const fId = String(opts.fieldId || '');
      const matchPid = fId.startsWith('n:') ? fId.slice(2) : null;
      const ps = matchPid ? m.players.get(matchPid) : null;
      if (!ps) return b;
      const want = recBattles.get(`${m.round}:s${ps.seat}`);
      if (!want || want.perfect !== true || want.leaks !== 0) return b;
      const origRes = b.result.bind(b);
      b.result = () => {
        const res = origRes();
        const pp = res?.perPlayer?.[matchPid];
        if (!pp) return res;
        if ((pp.leaked || []).some((l) => l && l.counted !== false)) {
          let extraCoins = 0;
          for (const l of pp.leaked || []) {
            const bc = Number(l?.mods?.bountyCoins ?? l?.bounty?.coins ?? 0) || 0;
            if (bc > 0) extraCoins += Math.trunc(bc);
          }
          pp.leaked = [];
          pp.perfect = true;
          if (want.killed != null) {
            pp.killed = want.killed;
            if (typeof res.killed === 'number') res.killed = want.killed;
          }
          if (extraCoins > 0) pp.coins = (Number(pp.coins) || 0) + extraCoins;
        }
        return res;
      };
      return b;
    };
    let readyBefore = 0;
    let infoDone = false;
    const drive = (pred, maxSteps = 5e5) => {
      for (let i = 0; i < maxSteps; i++) {
        if (m.phase === 'SETTLE' && m.round < 15 && m.round > settleSyncedRound) {
          settleSyncedRound = m.round;
          const rr = recRoundRows.get(m.round)?.seats;
          if (rr) {
            for (const ps of m.players.values()) {
              const want = rr[`s${ps.seat}`];
              if (want && want.alive === true && ps.alive && ps.lp !== want.lp) ps.lp = want.lp;
            }
          }
        }
        if (pred()) return true;
        if (infoDone && m.phase === 'INFO_CHECK') {
          for (const ps of m.players.values()) {
            if (!ps.left && !ps.infoReady) m.handle(ps.playerId, { t: 'g.infoReady' });
          }
        }
        if (m.phase === 'PREP' && m.round < readyBefore && m.round > leaveCheckedRound) {
          leaveCheckedRound = m.round;
          const rr = recRoundRows.get(m.round)?.seats;
          const fought = battleSeatsByRound.get(m.round);
          if (rr) {
            for (const ps of m.players.values()) {
              const sk = `s${ps.seat}`;
              if (ps.alive && !ps.left && rr[sk]?.alive === false && !fought?.has(sk)) m.onLeave(ps.playerId);
            }
          }
        }
        for (const ps of m.players.values()) {
          if (!ps.left && m.phase === 'PREP' && m.round < readyBefore && ps.alive && !ps.ready) {
            if (!ps.tempEmpty) ps.resolveTemp();
            m.handle(ps.playerId, { t: 'g.ready', ready: true });
          }
        }
        if (pred()) return true;
        if (!sched.runNext()) return pred();
      }
      return pred();
    };
    const toRound = (r) => {
      readyBefore = r;
      return drive(() => m.round > r || (m.round === r && (m.phase === 'SP_DRAFT' || m.phase === 'PREP'))) && m.round === r;
    };
    const toPrep = (r) => {
      readyBefore = r;
      return drive(() => m.round > r || (m.round === r && m.phase === 'PREP')) && m.phase === 'PREP' && m.round === r;
    };
    m.start();
    const acts = rec.actions || [];
    const handledCardIdx = new Set();
    for (let i = 0; i < acts.length; i++) {
      if (handledCardIdx.has(i)) continue;
      const a = acts[i];
      if (a.r > 15) break;
      const ps = m.players.get(pid(a.s));
      if (!ps) continue;
      if (a.a === 'loadout' && a.r === 0) { m.setLoadout(ps.playerId, a.loadout, a.ops); continue; }
      if (!infoDone) infoDone = true;
      if (a.a === 'band') {
        drive(() => m.phase === 'BAND_DRAFT');
        let guard = 0;
        while (m.phase === 'BAND_DRAFT' && m.draftTurn() !== ps.playerId && guard++ < 8) {
          m.handle(m.draftTurn(), { t: 'g.bandSkip' });
        }
        m.handle(ps.playerId, { t: 'g.band', bandId: a.id });
      } else if (a.a === 'card') {
        readyBefore = a.r;
        drive(() => m.round > a.r || (m.phase === 'SP_DRAFT' && m.round === a.r));
        while (m.phase === 'SP_DRAFT' && m.round === a.r) {
          const turnPid = m.spTurn();
          if (!turnPid) break;
          const turnSeat = `s${m.players.get(turnPid)?.seat}`;
          let matchIdx = -1;
          for (let j = i; j < acts.length && acts[j].r === a.r; j++) {
            if (!handledCardIdx.has(j) && acts[j].a === 'card' && acts[j].s === turnSeat) { matchIdx = j; break; }
          }
          if (matchIdx < 0) break;
          const ca = acts[matchIdx];
          handledCardIdx.add(matchIdx);
          if (m.round <= 15 && ca.kind && ca.id && m.sp?.cards) {
            const curCard = m.sp.cards[ca.idx];
            if (!curCard || curCard.kind !== ca.kind || curCard.id !== ca.id) {
              if (ca.kind === 'item') {
                const ir = m.gd.item(ca.id);
                while (m.sp.cards.length <= ca.idx) m.sp.cards.push(null);
                m.sp.cards[ca.idx] = { idx: ca.idx, kind: 'item', family: 'shop', id: ca.id, name: ir?.name || ca.id, desc: '', tier: ir?.tier ?? null };
              } else if (ca.kind === 'bounty') {
                const bl = Array.isArray(m.gd.choices?.cards?.bounty) ? m.gd.choices.cards.bounty : [];
                const br = bl.find((c) => c.effectId === ca.id) || {};
                while (m.sp.cards.length <= ca.idx) m.sp.cards.push(null);
                m.sp.cards[ca.idx] = { ...br, idx: ca.idx, kind: 'bounty', family: 'bounty', id: ca.id };
              } else if (ca.kind === 'tactic') {
                const ef = m.gd.effect(ca.id);
                while (m.sp.cards.length <= ca.idx) m.sp.cards.push(null);
                m.sp.cards[ca.idx] = { idx: ca.idx, kind: 'tactic', family: 'tactic', id: ca.id, name: ef?.name || ca.id, desc: ef?.desc || '', team: !!ef?.team };
              }
            }
          }
          m.handle(turnPid, { t: 'g.choice', idx: ca.idx });
          drive(() => m.phase !== 'SP_DRAFT' || m.round !== a.r || m.spTurn() !== turnPid);
        }
      } else if (a.a === 'loadout') {
        toRound(a.r);
        m.setLoadout(ps.playerId, a.loadout, a.ops);
      } else if (PS_CALLS[a.a]) {
        toPrep(a.r);
        const [fn, args] = PS_CALLS[a.a](a);
        const findById = (wantId, { item = false } = {}) => {
          if (!wantId) return null;
          const pool = item
            ? [...(ps.hand || []), ...(ps.temp || [])].filter((p) => p?.kind === 'item')
            : ps.allChess().filter((p) => p?.kind === 'chess');
          return pool.find((p) => p.id === wantId) || null;
        };
        if (a.a === 'equip' && a.item) {
          if (!ps.find(args[0]) || ps.find(args[0]).piece?.id !== a.item) {
            const alt = findById(a.item, { item: true });
            if (alt) args[0] = alt.uid;
          }
          if (!ps.find(args[1]) || (a.id && ps.find(args[1]).piece?.id !== a.id)) {
            const alt = findById(a.id);
            if (alt) args[1] = alt.uid;
          }
        } else if (['sell', 'move', 'destroy', 'unequip'].includes(a.a) && a.id) {
          if (!ps.find(args[0]) || ps.find(args[0]).piece?.id !== a.id) {
            const alt = findById(a.id, { item: a.a === 'destroy' || a.a === 'unequip' });
            if (alt) args[0] = alt.uid;
          }
        }
        let res = ps[fn](...args);
        if (res?.error === 'NO_FUNDS' && ['buy', 'refresh', 'levelUp'].includes(a.a)) {
          const delta = (Number(a.price ?? 0) || 0) - ps.funds;
          if (delta > 0 && delta <= 6) { ps.funds += delta; ps[fn](...args); }
        }
      }
    }
    const tps = m.players.get(targetPid);
    const layersBefore = { ...(tps.layers || {}) };
    const fundsBefore = tps.funds;
    const post = evalPrtsPrepEndExact(m, tps, tps.board);
    const res = rehearsePrtsBossWithPrepEnd(m, tps, tps.board);
    assert.equal(res.verifiedPatch, true, `${exp.file}: verifiedPatch must be true`);
    assert.equal(res.activeLayers, post.activeLayers, `${exp.file}: activeLayers must equal prtsPrepEndState`);
    assert.equal(res.activeLayers, exp.activeLayers, `${exp.file}: activeLayers must match run 51890363980`);
    assert.equal(res.killed, true, `${exp.file}: must kill boss`);
    assert.equal(res.killTime, exp.killTime, `${exp.file}: killTime must match run 51890363980`);
    assert.equal(res.ownBossDamage, exp.ownBossDamage, `${exp.file}: ownBossDamage must match run 51890363980`);
    assert.deepEqual(tps.layers, layersBefore, `${exp.file}: live ps.layers must be untouched`);
    assert.equal(tps.funds, fundsBefore, `${exp.file}: live ps.funds must be untouched`);
    m.dispose();
  }
});
