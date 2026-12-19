// (fork) PRTS measures her own operators (server/match/botPrtsUnitProfile.js): real probe battles on the data's
// reference stage, no fake sim. Every operator here is chosen by a data criterion, never by name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOLD_STEPS,
  clearPrtsUnitProfiles,
  prtsBoardNeeds,
  prtsDamageVs,
  prtsDataContext,
  prtsSupportedHold,
  prtsUnitJobs,
  prtsUnitProfile,
} from '../../server/match/botPrtsUnitProfile.js';
import { DATA, makeMatch } from './harness.js';

function seat() {
  const h = makeMatch({ mode: 'solo', seed: 7 });
  h.start();
  h.toPrep(2);
  return { h, m: h.m };
}

const pool = () => Object.values(DATA.chess).filter((c) => !c.isGolden && !c.isHidden && c.visible !== false && !c.isDiy);
const first = (list, key) => [...list].sort((a, b) => key(a) - key(b) || (a.chessId < b.chessId ? -1 : 1))[0];

test('PRTS unit profile: the same operator measures the same twice, from scratch', () => {
  const { h, m } = seat();
  const rec = first(pool().filter((c) => c.tier === 1), (c) => -c.stats.atk);
  const a = prtsUnitProfile(m, rec.chessId, { round: 2 });
  clearPrtsUnitProfiles(m);
  const b = prtsUnitProfile(m, rec.chessId, { round: 2 });
  assert.ok(a && b && a !== b, 'measured twice');
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.ok(a.deal && a.ladder && a.support && a.answers, 'the deal, hold, support and answers probes ran');
  h.m.dispose();
});

test('PRTS unit profile: a sturdy melee blocker out-holds a frail ranged unit; damage reads DEF and RES by type', () => {
  const { h, m } = seat();
  // tier 1, by data: the TANK with the most DEF, and the SNIPER with the least HP
  const tank = first(pool().filter((c) => c.tier === 1 && c.profession === 'TANK' && c.position === 'MELEE'), (c) => -c.stats.def);
  const sniper = first(pool().filter((c) => c.tier === 1 && c.profession === 'SNIPER'), (c) => c.stats.maxHp);
  const pt = prtsUnitProfile(m, tank.chessId, { round: 9 });
  const ps = prtsUnitProfile(m, sniper.chessId, { round: 9 });
  assert.ok(prtsUnitJobs(m, pt).holds > prtsUnitJobs(m, ps).holds, `${tank.chessId} holds over ${sniper.chessId}`);
  // the ladder: rungs in HOLD_STEPS order, every rung but the last held, the last one not (or the top rung held)
  const rungs = pt.ladder.rungs;
  assert.deepEqual(rungs.map((r) => r.step), HOLD_STEPS.slice(0, rungs.length));
  assert.ok(rungs.slice(0, -1).every((r) => r.held));
  assert.ok(!rungs[rungs.length - 1].held || rungs.length === HOLD_STEPS.length);
  assert.equal(pt.ladder.held, rungs.filter((r) => r.held).length);
  assert.ok(prtsUnitJobs(m, pt).solo < 1 || pt.ladder.held === HOLD_STEPS.length, 'solo is not saturated below the top rung');
  // the supported hold: the same pair behind both, the wall absorbs and blocks
  assert.ok(pt.supported && ps.supported, 'both have a supported ladder');
  assert.deepEqual([pt.context.healer, pt.context.dealer], [ps.context.healer, ps.context.dealer], 'one standard pair for all');
  const r0 = pt.supported.rungs[0];
  assert.ok(r0.absorbed > 0 && r0.absorbed >= r0.taken, 'absorbed = HP lost + what DEF / RES took off');
  assert.ok(r0.blockSeconds > 0);
  // a physical dealer loses to DEF and not to RES (the sim's formula on its own hits)
  assert.ok(ps.deal.dmg.phys > 0 && ps.deal.dmg.arts === 0);
  assert.ok(prtsDamageVs(ps, 1000, 0).total < prtsDamageVs(ps, 0, 0).total);
  assert.equal(prtsDamageVs(ps, 0, 60).total, prtsDamageVs(ps, 0, 0).total);
  h.m.dispose();
});

test('PRTS unit profile: a healer heals several hurt allies and keeps the standard blocker standing longer', () => {
  const { h, m } = seat();
  const medic = first(pool().filter((c) => c.profession === 'MEDIC' && c.attackKind === 'heal' && c.tier <= 2), (c) => -c.stats.atk);
  const p = prtsUnitProfile(m, medic.chessId, { round: 9 });
  assert.ok(p.base.blockerFell != null, 'the support step is one where the blocker alone falls');
  assert.equal(p.support.patients, 2, 'two hurt allies besides the blocker');
  assert.ok(p.hps > 0 && p.support.healTargets >= 2, `${medic.chessId} healed ${p.support.healTargets} allies`);
  assert.ok(p.blockerGain > 0, 'the blocker stands longer beside the healer');
  assert.ok(p.seen.healsAllies);
  const heals = prtsUnitJobs(m, p).heals;
  assert.ok(heals > 0 && heals < 1, `heals ${heals} is measured against a demand it does not saturate`);
  h.m.dispose();
});

test('PRTS unit profile: a healing summon is placed over the hurt allies and its healing counts for its owner', () => {
  const { h, m } = seat();
  // by data: an operator whose placeable summon heals (gamedata placeableTokens, token attack kind 'heal')
  const owner = first(pool().filter((c) => (m.gd.placeableTokens(c.chessId) || []).some((t) => m.gd.token(t.tokenId)?.attackKind === 'heal')), (c) => c.tier);
  assert.ok(owner, 'the data has an operator with a healing summon');
  const p = prtsUnitProfile(m, owner.chessId, { round: 9, phase: 1 });
  const bySummon = Object.values(p.support.bySummon).reduce((n, v) => n + v, 0);
  assert.ok(bySummon > 0, `${owner.chessId}'s summon healed`);
  assert.ok(p.summonHps > 0 && p.hps > p.summonHps, 'counted in the owner\'s heals, the summon share shown');
  h.m.dispose();
});

test('PRTS unit profile: a unit that cannot be healed gets no healing from the reference healer, and self-healing is not healing allies', () => {
  const { h, m } = seat();
  // by data: the lowest-tier TANK whose trait says it cannot be healed by allies
  const rec = first(pool().filter((c) => c.profession === 'TANK' && /无法被友方角色治疗|不成为其他角色的治疗目标/.test(c.trait?.desc || '')), (c) => c.tier);
  const hold = prtsSupportedHold(m, rec.chessId, { round: 9 });
  assert.ok(hold.supported.rungs.length > 0);
  assert.equal(hold.supported.healedByOthers, 0, `${rec.chessId} took no heal from the pair (sim: noHeal)`);
  // a unit that is healed: the same pair heals it (the probe can see healing at all)
  const plainTank = prtsDataContext(m.gd).blocker;
  assert.ok(prtsSupportedHold(m, plainTank, { round: 9 }).supported.healedByOthers > 0, `${plainTank} was healed by the pair`);
  const p = prtsUnitProfile(m, rec.chessId, { round: 2, phase: 1 });
  assert.equal(p.mech.trait.healsAllies, false, 'its "cannot be healed" clause is no ally healing');
  h.m.dispose();
});

test('PRTS unit profile: the data context\'s standard pair is plain', () => {
  const { h, m } = seat();
  const ctx = prtsDataContext(m.gd);
  const dealer = DATA.chess[ctx.dealer];
  assert.ok(dealer && dealer.attackKind === 'ranged' && !(dealer.tokens || []).length && !dealer.targetPriority);
  assert.equal(ctx.roles.dealer.extras, 0);
  assert.equal(ctx.roles.healer.extras, 0);
  h.m.dispose();
});

test('PRTS unit profile: a 自选 slot is profiled by the operator in it; board needs total the fielded jobs', () => {
  const { h, m } = seat();
  const ops = DATA.backups?.diy?.operators || {};
  const slot = Object.keys(DATA.backups?.diy?.slots || {}).sort()[0];
  // the first pick of a profession the sim composes for the slot (simdata getChess(slot, { diy }))
  const composes = (id) => {
    try {
      return !!m.ds.getChess(slot, { diy: { charId: id } });
    } catch {
      return false;
    }
  };
  const byProf = (prof) => Object.keys(ops).sort().find((id) => ops[id]?.profession === prof && composes(id));
  const medicId = byProf('MEDIC');
  const guardId = byProf('WARRIOR');
  assert.ok(slot && medicId && guardId, 'data has a slot and both picks');
  const a = prtsUnitProfile(m, slot, { round: 2, diy: { charId: medicId } });
  const b = prtsUnitProfile(m, slot, { round: 2, diy: { charId: guardId } });
  assert.equal(a.mech.profession, 'MEDIC');
  assert.equal(b.mech.profession, 'WARRIOR');
  assert.notEqual(a.dps, b.dps);
  const ps = m.order[0];
  const needs = prtsBoardNeeds(m, ps, { round: 2 });
  assert.equal(needs.units.length, [...ps.board.values()].filter((p) => p?.kind === 'chess').length);
  for (const k of ['holds', 'heals', 'deals', 'reaches', 'control', 'support']) assert.ok(Number.isFinite(needs.totals[k]));
  h.m.dispose();
});
