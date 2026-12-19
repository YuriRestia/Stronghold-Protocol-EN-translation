// (fork) PRTS measures her own operators (server/match/botPrtsUnitProfile.js): real probe battles on the data's
// reference stage, no fake sim. Every operator here is chosen by a data criterion, never by name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOLD_STEPS,
  clearPrtsUnitProfiles,
  prtsBoardNeeds,
  prtsBossBenchmarks,
  prtsDamageVs,
  prtsDataContext,
  prtsSupportedHold,
  prtsUnitJobs,
  prtsUnitProfile,
} from '../../server/match/botPrtsUnitProfile.js';
import { DATA, makeMatch } from './harness.js';
import { diyPickItems } from '../../tools/prts-unit-profiles.mjs';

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
  // the boss probe runs for the last band only (round 9 is not in it, phase 2 here)
  assert.equal(ps.boss, null, 'no boss readings before the last band');
  assert.equal(prtsUnitJobs(m, ps).dealsBoss, 0);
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

/** Her custom picks whose composed record's text (skill or talents, `description`) matches `re`, in key order. */
function picksByText(m, re, where = 'skill') {
  return diyPickItems(m.gd.raw).filter((d) => {
    const def = m.ds.getChess(d.slot, { diy: d.pick });
    const text = where === 'skill'
      ? String(def?.skill?.description || '')
      : (def?.talents || []).map((t) => t?.description || '').join('\n');
    return re.test(text);
  });
}

test('PRTS unit profile: the damage numbers come from a real-HP lane, and a single-target reading fights the lane\'s toughest enemy at real HP', () => {
  const { h, m } = seat();
  const sniper = first(pool().filter((c) => c.tier === 1 && c.profession === 'SNIPER'), (c) => c.stats.maxHp);
  const p = prtsUnitProfile(m, sniper.chessId, { round: 9, phase: 1 });
  assert.ok(p.lane && p.lane.realHp && p.single && p.single.realHp, 'the lane and single-target probes ran at real HP');
  assert.equal(p.dps, p.lane.total / Math.max(1, p.window - p.deal.t0), 'dps is the lane reading');
  assert.ok(p.lane.kills > 0, 'enemies die in the lane reading');
  // the single target: real scale (the round's HP multiplier, nowhere near the dummies' ×1000), one enemy key
  const data = DATA.enemies[p.stTarget.key]?.stats?.maxHp;
  assert.ok(data > 0 && p.stTarget.hp / data > 0.25 && p.stTarget.hp / data < 5, `${p.stTarget.key} at ${p.stTarget.hp} HP`);
  assert.ok(p.stDps > 0, 'it damaged the single target');
  const j = prtsUnitJobs(m, p);
  assert.ok(j.dealsSingle >= 0 && j.dealsSingle <= 1 && j.dealsSingleRank >= j.dealsSingle);
  // the single target read like the lane: its hits on the DEF / RES grids against the band's three standard targets; a
  // physical dealer loses to DEF, not to RES, and the job reads the plain target, not the one enemy's armour
  const v = p.stVs;
  assert.ok(v && v.plain.total > 0, 'the single target has a plain-target reading');
  assert.ok(v.highDef.total < v.plain.total, 'high DEF lowers a physical dealer\'s single-target reading');
  assert.equal(v.highRes.total, v.plain.total, 'high RES leaves it as it is');
  assert.ok(Math.abs(j.dealsSingleRank - (v.plain.total * 30) / p.stTarget.hp) < 1e-9, 'dealsSingle reads the plain target');
  h.m.dispose();
});

test('PRTS unit profile: the position comes from the real-HP lane runs, and the operator is hit (a when-hit skill casts)', () => {
  const { h, m } = seat();
  // by data: the lowest-tier operator (then id) whose skill charges when it takes damage (data skill spType)
  const rec = first(pool().filter((c) => c.skill?.spType === 'INCREASE_WHEN_TAKEN_DAMAGE' && c.stats.blockCnt > 0), (c) => c.tier);
  assert.ok(rec, 'the data has a blocker with a hurt-charged skill');
  const p = prtsUnitProfile(m, rec.chessId, { round: 13, phase: 1 });
  // both positions run at real HP; the chosen one is the profile's lane, its dummy twin the deal
  assert.ok(p.laneFront && p.laneBehind && p.laneFront.realHp && p.laneBehind.realHp, 'a lane run in each position');
  assert.equal(p.position.from, 'lane');
  const plain = (d) => prtsDamageVs(d, p.targets.plain.def, p.targets.plain.res).total;
  assert.equal(p.position.front.dps, plain(p.laneFront));
  assert.equal(p.position.behind.dps, plain(p.laneBehind));
  assert.equal(p.position.front.dummyDps, plain(p.front), 'the dummies\' number stays beside it');
  const best = plain(p.laneFront) > plain(p.laneBehind) ? 'front' : 'behind';
  assert.equal(p.position.best, best);
  assert.equal(p.lane, best === 'front' ? p.laneFront : p.laneBehind);
  assert.equal(p.deal.place, p.lane.place, 'the dummy reading is of the same position');
  // hittable, never falling: blocking it takes hits, its hurt-charged skill fires (0 casts while it was invulnerable)
  assert.ok(p.laneFront.taken > 0, 'it took damage blocking');
  assert.ok(p.laneFront.skill.casts > 0, `its hurt-charged skill cast (${p.laneFront.skill.state})`);
  h.m.dispose();
});

test('PRTS unit profile: the boss probe fights each of the data\'s leaders with its escorts at one seat\'s pool, last band only', () => {
  const { h, m } = seat();
  const sniper = first(pool().filter((c) => c.tier === 1 && c.profession === 'SNIPER'), (c) => c.stats.maxHp);
  // the data's hardest co-op mode: type MULTI, the last in sortId order
  const modes = Object.entries(DATA.config.modes).filter(([, md]) => md.type === 'MULTI' && md.inScope !== false && Number.isInteger(md.bossRound));
  const [modeId, mode] = modes.sort((a, b) => a[1].sortId - b[1].sortId || (a[0] < b[0] ? -1 : 1)).pop();
  const fields = [];
  const real = m.newBattle.bind(m);
  m.newBattle = (opts, o) => {
    if (opts.bossId) fields.push(opts);
    return real(opts, o);
  };
  // the benchmark flags as the table's last-band context carries them: every leader a benchmark but the first ordinary
  // one in id order (data-flag based: the ranks must leave a flagged leader out and keep its row)
  const bosses = Object.values(DATA.bosses);
  const flagged = bosses.filter((b) => !b.hidden).map((b) => b.bossId).sort()[0];
  const bossBench = {
    refs: {}, min: 0.5,
    bosses: Object.fromEntries(bosses.map((b) => [b.bossId, { ratio: b.bossId === flagged ? 0.1 : 1, benchmark: b.bossId !== flagged, by: {} }])),
  };
  const p = prtsUnitProfile(m, sniper.chessId, { round: 13, context: { ...prtsDataContext(m.gd), bossBench } });
  assert.equal(fields.length, bosses.length, 'one fight per leader');
  for (const b of bosses) {
    const f = fields.find((x) => x.bossId === b.bossId);
    const tpl = b.templates[modeId];
    assert.ok(f && f.modeId === modeId && f.round === tpl.round && f.waveId === tpl.template, `${b.bossId} on its own template`);
    assert.equal(f.kind, b.hidden ? 'hidden' : 'boss');
    // the pool: the table value of one seat, never multiplied
    assert.equal(f.sharedBoss.maxHp, b.bloodPoint[mode.difficulty], `${b.bossId} pool`);
    const lead = f.spawns.find((s) => s.tag === 'boss');
    assert.equal(lead.enemyKey, b.enemyKey);
    assert.equal(lead.mods.hpMul, undefined, 'the leader takes no HP multiplier (its HP is the pool)');
    for (const e of b.escortsByTemplate[tpl.template] || []) assert.ok(f.spawns.some((s) => s.enemyKey === e.key), `${b.bossId} escort ${e.key}`);
    assert.ok(Number.isFinite(p.boss.bosses[b.bossId].dps));
  }
  assert.ok(Object.values(p.boss.bosses).some((x) => x.dps > 0 && x.share > 0), 'it damaged a leader');
  const j = prtsUnitJobs(m, p);
  assert.ok(j.bossRank > 0 && j.dealsBoss === Math.min(1, j.bossRank) && j.hiddenRank >= 0);
  // the flagged leader: a per-leader row, out of the rank (the draw-weighted mean of the benchmark leaders)
  const rows = p.boss.bosses;
  assert.ok(rows[flagged] && rows[flagged].benchmark === false && Number.isFinite(rows[flagged].rank), `${flagged} keeps its row`);
  const ordinary = Object.values(rows).filter((x) => !x.hidden && x.benchmark);
  const mean = ordinary.reduce((n, x) => n + x.weight * x.rank, 0) / ordinary.reduce((n, x) => n + x.weight, 0);
  assert.ok(Math.abs(p.boss.rank - mean) < 1e-12, 'the rank reads the benchmark leaders only');
  h.m.dispose();
});

test('PRTS unit profile: the boss benchmarks fight every leader with the data\'s plain physical and arts dealers', () => {
  const { h, m } = seat();
  const v = prtsBossBenchmarks(m);
  assert.ok(v && v.refs.phys && v.refs.arts, 'two reference dealers');
  assert.equal(DATA.chess[v.refs.phys].dmgType, 'phys');
  assert.equal(DATA.chess[v.refs.arts].dmgType, 'arts');
  assert.deepEqual(Object.keys(v.bosses).sort(), Object.keys(DATA.bosses).sort(), 'one entry per leader');
  for (const [id, b] of Object.entries(v.bosses)) {
    const seen = Object.values(b.by).map((x) => x.ratio).filter((x) => x != null);
    assert.equal(b.ratio, seen.length ? Math.min(...seen) : null, `${id}: the lower reference ratio`);
    assert.equal(b.benchmark, b.ratio != null && b.ratio >= v.min, `${id}: benchmark = ratio at least ${v.min}`);
  }
  // a plain armoured leader reads 1 for a reference (only its DEF / RES between the hits and its HP)
  assert.ok(Object.values(v.bosses).some((b) => Object.values(b.by).some((x) => x.ratio != null && Math.abs(x.ratio - 1) < 1e-9)));
  h.m.dispose();
});

/** Battles a profile builds, by `fieldId` (the summons' hold runs say 'probe-summons'). */
function countFields(m) {
  const n = {};
  const real = m.newBattle.bind(m);
  m.newBattle = (opts, o) => {
    n[opts.fieldId] = (n[opts.fieldId] || 0) + 1;
    return real(opts, o);
  };
  return n;
}

test('PRTS unit profile: a summoner\'s blocking summons hold the lane with no wall; a non-summoner runs no extra battle', () => {
  const { h, m } = seat();
  // by data: the first custom pick whose skill text summons a number of units at once
  const pick = picksByText(m, /立即召唤\d+只/)[0];
  assert.ok(pick, 'the data has a skill that summons several units at once');
  const n = countFields(m);
  const p = prtsUnitProfile(m, pick.slot, { round: 13, phase: 1, diy: pick.pick });
  assert.ok(p.lane.summonsMade > 0, 'it fielded summons in the lane run');
  assert.ok(p.summonHold && p.summonHold.wall === false && p.summonHold.realHp, 'the no-wall lane run happened');
  // the no-wall run, and its reference (the standard blocker alone) unless an earlier summoner of this band cached it
  assert.ok(n['probe-summons'] >= 1 && n['probe-summons'] <= 2, `${n['probe-summons']} no-wall battles`);
  assert.ok(p.summonHold.summonBlocked > 0 && p.summonHold.summonsMax > 0, 'its summons blocked enemies');
  assert.ok(p.summonRef && p.summonRef.blocked > 0, 'the standard blocker blocked alone in that lane');
  const j = prtsUnitJobs(m, p);
  assert.ok(j.holdsBySummons > 0, `holdsBySummons ${j.holdsBySummons}`);
  assert.equal(j.holdsBySummons, Math.min(1, p.summonHold.summonBlocked / (2 * p.summonRef.blocked)));
  // a unit with no summon in its lane run: 0, and no no-wall battle
  h.m.dispose();
  const s2 = seat();
  const sniper = first(pool().filter((c) => c.tier === 1 && c.profession === 'SNIPER' && !(s2.m.gd.placeableTokens(c.chessId) || []).length), (c) => c.stats.maxHp);
  const n2 = countFields(s2.m);
  const q = prtsUnitProfile(s2.m, sniper.chessId, { round: 13, phase: 1 });
  assert.equal(q.lane.summonsMade, 0);
  assert.equal(q.summonHold, null);
  assert.equal(n2['probe-summons'] ?? 0, 0, 'no extra battle');
  assert.equal(prtsUnitJobs(s2.m, q).holdsBySummons, 0);
  s2.h.m.dispose();
});

test('PRTS unit profile: a percent-of-HP dealer is rechecked at real HP whatever its damage type', () => {
  const { h, m } = seat();
  // by data: the first custom pick whose skill text deals a share of the target's HP as physical or arts damage
  const pick = picksByText(m, /(当前|最大)生命值\d+(\.\d+)?%的(法术|物理)伤害/)[0];
  assert.ok(pick, 'the data has a percent-of-HP physical or arts skill');
  const def = m.ds.getChess(pick.slot, { diy: pick.pick });
  const type = /%的法术伤害/.test(def.skill.description) ? 'arts' : 'phys';
  const p = prtsUnitProfile(m, pick.slot, { round: 13, phase: 1, diy: pick.pick });
  assert.ok(p.skill.casts > 0, 'the skill ran');
  assert.ok(p.hpCheck.scaledTypes.includes(type), `${type} read HP-scaled (${p.hpCheck.scaledTypes})`);
  assert.ok(p.dps * 10 < p.dummyDps, `the lane reading (${Math.round(p.dps)}) is not the dummies' (${Math.round(p.dummyDps)})`);
  assert.ok(p.vs.plain.total * 10 < p.dummyDps, 'the DEF / RES readings follow the lane level');
  h.m.dispose();
});

test('PRTS unit profile: an operator that summons on an enemy knock-down fields more summons when enemies die', () => {
  const { h, m } = seat();
  // by data: the first custom pick whose talent text summons when an enemy is knocked down, on a skill whose own text
  // summons nothing (so only knock-downs make summons)
  const pick = picksByText(m, /(被击倒|倒下)[^。；]{0,16}召唤/, 'talents')
    .find((d) => !/召唤/.test(String(m.ds.getChess(d.slot, { diy: d.pick })?.skill?.description || '')));
  assert.ok(pick, 'the data has a knock-down summoner');
  const p = prtsUnitProfile(m, pick.slot, { round: 13, phase: 1, diy: pick.pick });
  assert.ok(p.lane.summonsMade > p.deal.summonsMade, `summons: ${p.lane.summonsMade} with real HP, ${p.deal.summonsMade} on immortal dummies`);
  h.m.dispose();
});

test('PRTS unit profile: the uncapped numbers order two dealers the clamped job ties', () => {
  // two profiles that both remove the lane's HP flow (deals 1) but differ at the top hold step and on the single target
  const base = { window: 60, pressure: { hpFlow: 500, meanHp: 1000 }, stTarget: { key: 'x', hp: 30000 } };
  const a = { ...base, dps: 600, topDps: 1800, stDps: 900 };
  const b = { ...base, dps: 520, topDps: 900, stDps: 1500 };
  const ja = prtsUnitJobs(null, a);
  const jb = prtsUnitJobs(null, b);
  assert.equal(ja.deals, 1);
  assert.equal(jb.deals, 1);
  assert.ok(ja.dealsTopRank > jb.dealsTopRank, 'the top hold step orders the area dealers');
  assert.equal(ja.dealsSingle, 0.9);
  assert.equal(jb.dealsSingle, 1);
  assert.ok(jb.dealsSingleRank > 1 && jb.dealsSingleRank > ja.dealsSingleRank, 'the uncapped single-target number orders them');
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
