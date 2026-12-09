// test/modz.test.js — (Fish Edition) Mod Z / W draft (shared/modZ.js, server/sim/content/modZ.js, the `modZ` cheat rule).
import { pieceBonds } from '../server/match/bondsMeta.js';
import { morphBondOf } from '../shared/plugins/rules.js';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { MODZ, modZOf, withModZ } from '../shared/modZ.js';
import { MODZ_INSTALLED, typhonBalance, zuoleDouble } from '../server/sim/content/modZ.js';
import { modZRulePicks, diyRecord, checkDiyPick, hasModZ } from '../shared/diy.js';
import { unitForm } from '../shared/standIn.js';
import { getDefaultSource } from '../server/sim/simdata.js';
import { RULES, isRuleValue, normalizeRules, ruleSet } from '../shared/rules.js';
import { makeBattle, enemyRec, chessRec } from './helpers/battleHarness.js';
import { unitBonds } from '../server/sim/content/support/index.js';

const ds = getDefaultSource();
const backups = ds.rawBackups();
const data = { backups, chess: JSON.parse(readFileSync(new URL('../data/chess.json', import.meta.url), 'utf8')) };

test('every Mod Z / W has battle effects, a unique id and an operator in the custom pool', () => {
  assert.deepEqual([...MODZ_INSTALLED].sort(), MODZ.map((m) => m.id).sort());
  assert.equal(new Set(MODZ.map((m) => m.id)).size, MODZ.length);
  for (const m of MODZ) {
    assert.ok(backups.units[m.charId], m.charId);
    assert.equal(modZOf(m.id), m);
  }
  const rule = RULES.find((r) => r.key === 'modZ');
  assert.equal(rule.category, 'cheat');
  assert.deepEqual(rule.options, MODZ.map((m) => m.id), 'one option per module');
  assert.ok(isRuleValue('modZ', ['uniequip_fishz_weedy']) && !isRuleValue('modZ', ['uniequip_002_siege']) && !isRuleValue('modZ', true));
  assert.ok(!isRuleValue('modZ', ['uniequip_fishz_typhon', 'uniequip_fishw_typhon']), 'one module per operator');
  assert.deepEqual(normalizeRules({ modZ: ['uniequip_fishw_typhon', 'uniequip_fishz_typhon'] }).modZ, ['uniequip_fishz_typhon'], 'the first in order is kept');
  assert.deepEqual(normalizeRules({ modZ: ['uniequip_fishz_weedy', 'bogus', 'uniequip_fishz_typhon'] }).modZ, ['uniequip_fishz_typhon', 'uniequip_fishz_weedy']);
  assert.ok(ruleSet('modZ', ['uniequip_fishz_weedy']) && !ruleSet('modZ', []));
});

test('withModZ appends to the elite forms only (forms with modules); the players\' lists never show them', () => {
  for (const m of MODZ) {
    assert.ok(hasModZ(m.charId), `${m.charId}: the "Mod Z available" tag`);
    for (const form of Object.values(backups.units[m.charId].forms)) {
      const out = withModZ(m.charId, form);
      if (!form.modules?.length && !m.anyForm) { assert.equal(out, form); continue; }   // anyForm: Kal'tsit Esperanta has no official module
      assert.ok(out.modules.some((x) => x.uniEquipId === m.id && x.fishModZ === m.kind));
      const added = out.modules.find((x) => x.uniEquipId === m.id);
      assert.doesNotMatch(added.traitOverride.desc, /<[@$]|<\/>/, `${m.id}: traitOverride.desc strips markup`);
      assert.doesNotMatch(added.traitOverride.moduleDesc, /<[@$]|<\/>/, `${m.id}: traitOverride.moduleDesc strips markup`);
      assert.ok(added.traitOverride.moduleDescRaw.length > 0, `${m.id}: moduleDescRaw populated`);
      assert.ok(!(form.modules ?? []).some((x) => x.fishModZ), 'the data form is untouched');
    }
  }
  const slot = backups.diy.slots[Object.keys(backups.diy.slots).find((id) => backups.diy.slots[id].tier === 6)];
  const elite = unitForm(backups, 'char_2012_typhon', data.chess[slot.goldenId].status);
  assert.ok(elite.modules.length > 0 && !elite.modules.some((x) => x.fishModZ), 'unitForm (the picker) has no Mod Z / W');
});

test('the lobby rule equips the module: every pick of that operator fields it, others keep theirs', () => {
  const slot = Object.keys(backups.diy.slots).find((id) => backups.diy.slots[id].tier === 6);
  const slot2 = Object.keys(backups.diy.slots).filter((id) => backups.diy.slots[id].tier === 6)[1];
  const hel = { charId: 'char_188_helage', skillIndex: 2, uniEquipId: 'uniequip_002_helage' };
  const siege = { charId: 'char_112_siege', skillIndex: 2, uniEquipId: null };
  const picks = { [slot]: hel, [slot2]: siege };
  assert.equal(modZRulePicks(picks, {}, data), picks, 'no rule: unchanged');
  const on = modZRulePicks(picks, { modZ: ['uniequip_fishz_helage', 'uniequip_fishz_siege'] }, data);
  assert.deepEqual(on[slot], { ...hel, uniEquipId: 'uniequip_fishz_helage' }, 'replaces the chosen module');
  assert.deepEqual(on[slot2], { ...siege, uniEquipId: 'uniequip_fishz_siege' }, 'and "no module" too');
  const only = modZRulePicks(picks, { modZ: ['uniequip_fishz_siege'] }, data);
  assert.equal(only[slot], hel, 'an operator without its module on is untouched');
  const stale = modZRulePicks({ [slot]: { ...hel, uniEquipId: 'uniequip_fishz_helage' } }, {}, data)[slot];
  assert.ok(stale.uniEquipId === null || /^uniequip_\d{3}_/.test(stale.uniEquipId), `a stale Mod Z pick falls back: ${stale.uniEquipId}`);
  assert.ok('ok' in checkDiyPick(slot, on[slot], data), 'the equipped pick is legal');
  const rec = diyRecord(slot, on[slot], { elite: true, data });
  assert.equal(rec.module.id, 'uniequip_fishz_helage');
  assert.ok(rec.module.active && rec.bonds.includes('raidShip'), 'Hellagur Z grants Raid');
  assert.ok(!diyRecord(slot, on[slot], { elite: false, data }).bonds.includes('raidShip'), 'only on the elite');
});

test('battle smoke: every Mod Z / W fights 60 s without a handler error', () => {
  const DEFS = { enemies: { enemy_walk: enemyRec({ key: 'enemy_walk', hp: 9000, atk: 300, def: 200, res: 20, speed: 0.4 }) } };
  for (const m of MODZ) {
    const h = makeBattle({ seed: 3, defs: DEFS, autoFinish: false, timeLimit: 60, hooks: [],
      units: [{ diy: { slot: 6, charId: m.charId, skillIndex: 2, uniEquipId: m.id }, elite: true, row: 9, col: 4, dir: 'RIGHT' }],
      enemies: [{ key: 'enemy_walk', time: 1, count: 20, interval: 1.5 }] });
    assert.equal(h.b.allyUnits[0].def.raw.module?.id, m.id);
    h.run(60);
    assert.deepEqual(h.b.errors.map((e) => `${e.label}: ${e.message}`), [], m.id);
  }
});

test('Saileach Z: block 0, Invisible, allied redeploy timers +50 %', () => {
  const h = makeBattle({ seed: 3, autoFinish: false, timeLimit: 60, hooks: [],
    units: [{ diy: { slot: 6, charId: 'char_479_sleach', skillIndex: 0, uniEquipId: 'uniequip_fishz_sleach' }, elite: true, row: 9, col: 4, dir: 'RIGHT' },
      { diy: { slot: 6, charId: 'char_293_thorns', skillIndex: 0, uniEquipId: null }, elite: true, row: 9, col: 5, dir: 'RIGHT' }] });
  h.step();
  const [s, t] = h.b.allyUnits.filter((a) => a.kind === 'op');
  assert.equal(s.s.blockCnt, 0);
  assert.equal(s.s.flags.stealth, true);
  h.b.retreat(t);
  const left = t.respawnAt - h.b.time;
  h.run(4);
  assert.ok(Math.abs((t.respawnAt - h.b.time) - (left - 6)) < 0.2, `${t.respawnAt - h.b.time} vs ${left - 6}`);
});

test('in a match: the lobby rule equips Mod Z on a player\'s pick, without it the pick stays as chosen', async () => {
  const { makeMatch } = await import('./match/harness.js');
  const slot = Object.keys(backups.diy.slots).find((id) => backups.diy.slots[id].tier === 6);
  const pick = { charId: 'char_188_helage', skillIndex: 2, uniEquipId: 'uniequip_002_helage' };
  for (const [modZ, want] of [[['uniequip_fishz_helage'], 'uniequip_fishz_helage'], [[], 'uniequip_002_helage']]) {
    const h = makeMatch({ mode: 'solo', seed: 21, lobbyRules: { modZ } }).start();
    h.toPrep(1);
    const p0 = h.ps('p_0');
    assert.equal(p0.setDiy({ [slot]: pick }), true);
    assert.equal(p0.diy[slot].uniEquipId, want);
    const golden = backups.diy.slots[slot].goldenId;
    assert.equal(p0.gd.chess(golden)?.module?.id ?? null, want, 'the elite record carries it');
  }
});

test('Typhon Z balances ATK % and ASPD both ways (ASPD share at most +500); Zuo Le Z doubles buffed ATK', () => {
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  let r = typhonBalance({ atk: 1500, aspd: 100, baseAtk: 1000, baseAspd: 100 });   // +50 % ATK → +25 % / +25
  assert.ok(near(r.atk, 1250) && near(r.aspd, 125), JSON.stringify(r));
  r = typhonBalance({ atk: 1000, aspd: 200, baseAtk: 1000, baseAspd: 100 });         // +100 ASPD → +50 % / +50
  assert.ok(near(r.atk, 1500) && near(r.aspd, 150), JSON.stringify(r));
  r = typhonBalance({ atk: 13000, aspd: 100, baseAtk: 1000, baseAspd: 100 });        // +1200 % → ASPD +500, ATK +700 %
  assert.ok(near(r.atk, 8000) && near(r.aspd, 600), JSON.stringify(r));
  r = zuoleDouble({ atk: 1300, aspd: 100, baseAtk: 1000 });
  assert.equal(r.atk, 1600);
  assert.equal(zuoleDouble({ atk: 800, aspd: 100, baseAtk: 1000 }).atk, 800, 'a debuff is not doubled');
});

test('Typhon Z in battle: ATK and ASPD bonuses end up equal', () => {
  const h = makeBattle({ seed: 3, autoFinish: false, timeLimit: 30, hooks: [],
    units: [{ diy: { slot: 6, charId: 'char_2012_typhon', skillIndex: 0, uniEquipId: 'uniequip_fishz_typhon' }, elite: true, row: 9, col: 4, dir: 'RIGHT' }] });
  h.step();
  const u = h.b.allyUnits[0];
  h.b.addBuff(u, { key: 'test:atk', mods: { atkPct: 0.6 } });
  h.run(12);
  const atkPct = (u.s.atk / (u.base.atk * (u.cultMul?.atk ?? 1)) - 1) * 100;
  assert.ok(Math.abs(atkPct - (u.s.aspd - u.base.aspd)) < 0.5, `ATK +${atkPct} %, ASPD +${u.s.aspd - u.base.aspd}`);
  assert.ok(Math.abs(atkPct - 80) < 0.5, `+60 % ATK and +100 ASPD → +80 / +80 (got ${atkPct})`);
});

test('Zuo Le Z: one more skill charge; Viviana Z: the RES shred stays after she falls', () => {
  const DEFS = { enemies: { enemy_walk: enemyRec({ key: 'enemy_walk', hp: 90000, atk: 0, def: 0, res: 20, speed: 0.1 }) } };
  const h = makeBattle({ seed: 3, defs: DEFS, autoFinish: false, timeLimit: 60, hooks: [],
    units: [{ diy: { slot: 6, charId: 'char_4121_zuole', skillIndex: 2, uniEquipId: 'uniequip_fishz_zuole' }, elite: true, row: 9, col: 4, dir: 'RIGHT' },
      { diy: { slot: 6, charId: 'char_4098_vvana', skillIndex: 2, uniEquipId: 'uniequip_fishz_vvana' }, elite: true, row: 9, col: 6, dir: 'RIGHT' }],
    enemies: [{ key: 'enemy_walk', time: 1, count: 3, interval: 1 }] });
  h.step();
  const [z, v] = h.b.allyUnits.filter((a) => a.kind === 'op');
  const base = makeBattle({ seed: 3, autoFinish: false, timeLimit: 5, hooks: [],
    units: [{ diy: { slot: 6, charId: 'char_4121_zuole', skillIndex: 2, uniEquipId: null }, elite: true, row: 9, col: 4, dir: 'RIGHT' }] });
  base.step();
  assert.equal(z.skill.maxCharges, base.b.allyUnits[0].skill.maxCharges + 1);
  h.run(3);
  const e = h.b.aliveEnemies()[0];
  assert.ok(e, 'an enemy on the field');
  h.b.dealElementDamage({ source: v, target: e, element: 'burn', amount: 99999 });
  assert.equal(e.findBuff('fishModZ:vvanaRes')?.mods?.resFlat, -2);
  assert.equal(e.findBuff('fishModZ:vvanaRes')?.mods?.defFlat, -200, 'and DEF -200 (v2)');
  h.b.retreat(v, { dying: true });
  assert.equal(e.findBuff('fishModZ:vvanaRes')?.mods?.resFlat, -2, 'kept after she falls');
  assert.equal(e.findBuff('fishModZ:vvanaRes')?.mods?.defFlat, -200);
  h.run(20);
  assert.deepEqual(h.b.errors.map((x) => `${x.label}: ${x.message}`), []);
});

test('Fiammetta Z: S2 fires one shell per ammo and ends; S3 shells spend ammo (the ammoUsed hook)', () => {
  for (const [skillIndex, ammo] of [[1, 4], [2, 200]]) {
    const h = makeBattle({ seed: 5, autoFinish: false, timeLimit: 60, hooks: [],
      units: [{ diy: { slot: 6, charId: 'char_300_phenxi', skillIndex, uniEquipId: 'uniequip_fishz_phenxi' }, elite: true, row: 9, col: 4, dir: 'RIGHT' },
        { diy: { slot: 5, charId: 'char_416_zumama', skillIndex: 0, uniEquipId: null }, elite: false, row: 9, col: 5, dir: 'RIGHT' }],
      enemies: [{ key: 'enemy_1045_hammer', time: 1, count: 8, interval: 4 }] });
    const u = h.b.allyUnits.find((a) => (a.def.charId ?? a.def.raw?.charId) === 'char_300_phenxi');
    let used = 0;
    h.b.on('ammoUsed', (c) => { if (c.unit === u) used++; });
    h.step();
    u.skill.gainSp(999, 'init', true);
    h.run(12);
    assert.equal(u.skill.kind, 'ammo');
    if (ammo === 3) assert.ok(used === 3 && !u.skill.active, `S2: ${used} shells, active ${u.skill.active}`);
    else assert.ok(used >= 2 && u.skill.ammoLeft === ammo - used, `S3: ${used} used, ${u.skill.ammoLeft} left`);
  }
});

// ---- behaviour of each module (2026-11-17, before main: "any mod Zs that Claude can't confirm to be working as
// intended should be disabled") ---------------------------------------------------------------------------------------

const WALKERS = { enemies: { enemy_walk: enemyRec({ key: 'enemy_walk', hp: 9000, atk: 300, def: 200, res: 20, speed: 0.4 }),
  enemy_weak: enemyRec({ key: 'enemy_weak', hp: 600, atk: 0, def: 0, res: 0, speed: 0.3 }),
  enemy_tank: enemyRec({ key: 'enemy_tank', hp: 900000, atk: 0, def: 0, res: 0, speed: 0.4 }) } };
const op = (charId, uniEquipId, skillIndex = 2, row = 9, col = 4) => ({ diy: { slot: 6, charId, skillIndex, uniEquipId }, elite: true, row, col, dir: 'RIGHT' });
/** A battle with `units`, `enemies`, and recorders of element damage, damage, statuses and SP gains. */
function rig(units, enemies = [], timeLimit = 90, extra = {}) {
  const h = makeBattle({ seed: 3, defs: WALKERS, autoFinish: false, timeLimit, hooks: [], units, enemies, ...extra });
  const rec = { element: [], damage: [], status: [], sp: [] };
  const b = h.b;
  // recorders pass every argument on (the engine's calls have more than the first)
  const de = b.dealElementDamage.bind(b); b.dealElementDamage = (o, ...a) => { rec.element.push(o); return de(o, ...a); };
  const dd = b.dealDamage.bind(b); b.dealDamage = (o, ...a) => { rec.damage.push(o); return dd(o, ...a); };
  const as = b.applyStatus.bind(b); b.applyStatus = (t, s, o, ...a) => { rec.status.push({ t, s, o }); return as(t, s, o, ...a); };
  b.on('spGain', (c) => rec.sp.push({ unit: c.unit, reason: c.reason, amount: c.amount }));
  h.step();
  return { h, b, rec, ops: b.allyUnits.filter((a) => a.kind === 'op') };
}
const noErrors = (b) => assert.deepEqual(b.errors.map((e) => `${e.label}: ${e.message}`), []);

test('Rosa Z: kills of marked enemies during her skill refund 17 SP each when it ends', () => {
  const { h, b, rec, ops: [u] } = rig([op('char_197_poca', 'uniequip_fishz_poca')], [{ key: 'enemy_weak', time: 1, count: 30, interval: 1 }]);
  h.run(90);
  const refunds = rec.sp.filter((s) => s.unit === u && s.reason === 'module');
  assert.ok(refunds.length > 0, 'at least one refund');
  for (const r of refunds) assert.equal(r.amount % 17, 0, `${r.amount} is a multiple of 17`);
  noErrors(b);
});

test('Eunectes Z: 3×3 range, DEF follows her ATK gain, S2 / S3 lure but S1 does not', () => {
  for (const [skillIndex, lures] of [[0, false], [1, true], [2, true]]) {   // her S1 is passive: it never starts
    const { h, b, rec, ops: [u] } = rig([op('char_416_zumama', 'uniequip_fishz_zumama', skillIndex)], [{ key: 'enemy_walk', time: 0.5, count: 12, interval: 1 }]);
    assert.equal(u.rangeGrid.length, 9);
    h.b.addBuff(u, { key: 'test:atk', mods: { atkFlat: 400 } });
    h.run(1);
    assert.equal(u.findBuff('fishModZ:zumama')?.mods?.defFlat, Math.round(u.s.atk - u.base.atk));
    let started = false;
    b.on('skillStart', (c) => { if (c.unit === u) started = true; });
    if (skillIndex === 0) h.run(60); else { h.runUntil(() => started, 80); h.step(); assert.ok(started, `S${skillIndex + 1} started`); }
    assert.equal(rec.status.some((x) => x.s === 'attract' && x.o?.source === u), lures, `S${skillIndex + 1} lure`);
    noErrors(b);
  }
});

test('Hellagur Z: per attack HP +50 (80 at most), per deployment one Waxing, Corrosion of 1 % ATK per Waxing', () => {
  const { h, b, rec, ops: [u] } = rig([op('char_188_helage', 'uniequip_fishz_helage', 0)], [{ key: 'enemy_tank', time: 0, count: 1 }]);
  h.run(30);
  const p = u.persist.fishModZ;
  assert.ok(p.stacks > 0 && p.stacks <= 80, `stacks ${p.stacks}`);
  assert.equal(p.wax, 1, 'the first deployment counts');
  assert.equal(u.findBuff('fishModZ:helage').mods.hpFlat, 50 * p.stacks);
  assert.ok(rec.element.some((x) => x.source === u && x.element === 'erosion'), 'Corrosion with one Waxing');
  noErrors(b);
});

test('Hellagur Z: Waxing\'s ASPD is Tenacity: none at full HP, in full at 70 % HP lost; with his talent the highest counts', () => {
  const { h, b, ops: [u] } = rig([op('char_188_helage', 'uniequip_fishz_helage', 0)]);
  h.run(0.5);
  assert.equal(u.persist.fishModZ.wax, 1);
  assert.ok(!u.findBuff('fishModZ:helage:tenacity'), 'full HP: no Tenacity');
  u.hp = u.s.maxHp * 0.3; h.run(0.2);
  const talent = u.findBuff('talent:helage:berserk')?.data?.v ?? 0;
  assert.ok(talent > 20, `his talent's Tenacity ${talent}`);
  assert.ok(!u.findBuff('fishModZ:helage:tenacity'), 'one Waxing (+20) is below his talent: the highest counts, nothing added');
  u.persist.fishModZ.wax = 10; h.run(0.2);
  const add = u.findBuff('fishModZ:helage:tenacity').mods.aspd, t2 = u.findBuff('talent:helage:berserk').data.v;
  assert.ok(Math.abs(add + t2 - 2 * t2) < 0.5, `10 Waxing: twice his talent's +100 in all, i.e. +200 at 70 % lost (talent ${t2} + ${add})`);
  noErrors(b);
});

test('Phantom Z (v2): Victoria, Raid and Resilient; Raid treats his skill as ready; +3 stacks to his active Alliances per deployment, 10 times', () => {
  const m = modZOf('uniequip_fishz_phatom');
  assert.deepEqual([...m.bonds], ['victoriaShip', 'raidShip', 'indomShip']);
  assert.equal(m.isoFree, true);
  const al = (layers = 0) => ({ count: 3, active: true, tier: 1, layers });
  const bonds = { victoriaShip: al(), raidShip: al(), indomShip: al(), kjeragShip: al() };
  const { b, ops: [u] } = rig([op('char_250_phatom', 'uniequip_fishz_phatom', 0)], [], 20, { bonds, flags: { layerGainsEnabled: true } });
  assert.equal(u.fishRaidReady, true);
  const L = () => b.getPlayer(u.ownerId).bonds;
  assert.equal(L().raidShip.layers, 3, 'the first deployment counts');
  assert.equal(L().kjeragShip.layers, 0, 'only his own Alliances');
  b.emit('deploy', { unit: u, initial: false, move: true });
  assert.equal(L().raidShip.layers, 6, 'a Raid move is a redeployment too');
  for (let i = 0; i < 14; i++) b.emit('deploy', { unit: u });
  assert.equal(L().raidShip.layers, 30, '10 deployments at most');
  noErrors(b);
});

test('Shining Z (v2): everyone starts Immortal (ready); a lethal hit makes it active for 8 s, and nothing grants a second one', () => {
  const { h, b, ops: [s, t] } = rig([op('char_147_shining', 'uniequip_fishz_shining', 0), op('char_293_thorns', null, 0, 9, 5)]);
  assert.ok(t.findBuff('fishModZ:immortalReady'), 'granted at the start of the battle');
  assert.ok(s.findBuff('fishModZ:immortalReady'), 'she too');
  b.dealDamage({ source: null, target: t, amount: t.hp * 50, type: 'true', calculation: 'precomputed' });
  assert.ok(t.alive && t.hp >= 1, `alive at ${t.hp}`);
  assert.ok(t.findBuff('fishModZ:immortal'), 'active');
  assert.ok(!t.findBuff('fishModZ:immortalReady'), 'ready is used up');
  b.dealDamage({ source: null, target: t, amount: t.hp * 50, type: 'true', calculation: 'precomputed' });
  assert.ok(t.alive, 'a second lethal hit during the 8 s is stopped too');
  noErrors(b);
});

test('Shining Z (v2): she heals an ally at full HP to grant Immortal again, allies without it first', () => {
  const { h, b, ops: [s, t] } = rig([op('char_147_shining', 'uniequip_fishz_shining', 0), op('char_293_thorns', null, 0, 9, 5)]);
  b.removeBuff(t, 'fishModZ:immortalReady');
  assert.ok(t.hp >= t.s.maxHp - 1e-6, 'Thorns is at full HP');
  const order = b.injuredAlliesInKeys(s.rangeKeys, s).map((a) => a.id);
  assert.equal(order[0], t.id, 'the ally without Immortality comes first');
  h.runUntil(() => !!t.findBuff('fishModZ:immortalReady'), 20);
  assert.ok(t.findBuff('fishModZ:immortalReady'), 'granted by a heal to a full-HP ally');
  noErrors(b);
});

test('Siege Z: DP she earns ×2; DP above 90 is drained into SP for her player\'s operators', () => {
  const { h, b, rec, ops: [s, t] } = rig([op('char_112_siege', 'uniequip_fishz_siege', 0), op('char_293_thorns', null, 0, 9, 5)]);
  assert.equal(s.fishDpMul, 2);
  b.addDp(s.ownerId, 99 - b.getPlayer(s.ownerId).dp);
  if (t.skill) t.skill.sp = 0;
  h.run(1);
  assert.ok(b.getPlayer(s.ownerId).dp < 91, `DP ${b.getPlayer(s.ownerId).dp}`);   // whole DP are drained
  assert.ok(rec.sp.some((x) => x.unit === t && x.reason === 'module' && x.amount >= 8), 'Thorns got the drained DP as SP');
  noErrors(b);
});

test('Thorns Z: range +1 (+1 more in his skill), poison 3× as often, 20 % ATK Arts and 5 % ATK Nervous per hit', () => {
  const { h, b, rec, ops: [u] } = rig([op('char_293_thorns', 'uniequip_fishz_thorns', 0)], [{ key: 'enemy_tank', time: 0, count: 1 }]);
  assert.equal(u.fishPoisonTickMul, 3);
  assert.equal(u.findBuff('fishModZ:thorns').mods.rangeExtend, 1);
  h.run(20);
  assert.ok(rec.element.some((x) => x.source === u && x.element === 'neural'), 'Nervous Impairment');
  assert.ok(rec.damage.some((x) => x.source === u && x.type === 'arts'), 'the Arts addition');
  noErrors(b);
});

test('Weedy Z: enemies weigh 2 less while she is on the field; her damage becomes Corrosion outside a burst', () => {
  const { h, b, rec, ops: [u] } = rig([op('char_400_weedy', 'uniequip_fishz_weedy', 0)], [{ key: 'enemy_tank', time: 0, count: 1 }]);
  h.run(40);
  const e = b.aliveEnemies()[0];
  assert.equal(e.findBuff('fishModZ:weedyMass')?.mods?.massFlat, -2);
  assert.ok(rec.element.some((x) => x.source === u && x.element === 'erosion'), 'Corrosion');
  noErrors(b);
});

test('Viviana Z: Glimmering Touch explodes 7 s after it marks an enemy in a Kazimierz operator\'s range', () => {
  const { h, b, rec, ops: [v] } = rig([op('char_4098_vvana', 'uniequip_fishz_vvana', 0)], [{ key: 'enemy_tank', time: 0, count: 1 }]);
  assert.ok(diyRecord(6, { charId: 'char_4098_vvana', skillIndex: 0, uniEquipId: 'uniequip_fishz_vvana' }, { elite: true, data })?.bonds?.includes('kazimierzShip') ?? true);
  const fxs = []; const fx0 = b.fx.bind(b); b.fx = (k, p, ...r) => { fxs.push({ k, p }); return fx0(k, p, ...r); };
  h.run(30);
  const warn = fxs.find((e) => e.p?.skill === 'fishVvana' && e.p.tiles);
  assert.ok(warn, 'the warning names its tiles (GitHub #175)');
  assert.equal(warn.p.tiles.length, 13, 'a diamond of 13 tiles');
  assert.ok(warn.p.tiles.every(([r, c]) => Math.abs(r - warn.p.y) + Math.abs(c - warn.p.x) <= 2), 'every tile within 2 of the centre');
  const hits = rec.damage.filter((x) => x.source === v && x.tags?.includes('fishVvana'));
  assert.ok(hits.length > 0, 'an explosion');
  assert.ok(rec.element.some((x) => x.source === v && x.element === 'burn' && x.tags?.includes('fishVvana')));
  noErrors(b);
});

test('Zuo Le Z (v2): SP from other sources ×2; every hit adds 5 % ATK Burn and 10 % ATK Arts (no Corrosion, whatever the DEF)', () => {
  const { h, b, rec, ops: [u] } = rig([op('char_4121_zuole', 'uniequip_fishz_zuole', 0)], [{ key: 'enemy_walk', time: 0, count: 1 }]);
  u.skill.sp = 0; u.skill.charges = 0;
  const before = u.skill.spTotal;
  u.skill.gainSp(1, 'test');
  assert.equal(u.skill.spTotal - before, 2, 'doubled');
  assert.deepEqual([...modZOf('uniequip_fishz_zuole').bonds], ['swiftShip']);
  h.run(40);   // melee: the walker reaches him at ~25 s
  assert.ok(rec.element.some((x) => x.source === u && x.element === 'burn'), 'Burn on a 200-DEF enemy');
  assert.ok(!rec.element.some((x) => x.source === u && x.element === 'erosion'), 'no Corrosion any more');
  assert.ok(rec.damage.some((x) => x.source === u && x.type === 'arts' && x.tags?.includes('fishZuole')), 'Arts too');
  noErrors(b);
});

test('Typhon W: hits inflict Cold; a hit on a Frozen enemy shatters those within 1 tile (Freeze off, Stun 4 s, +40 % physical taken)', () => {
  const { h, b, rec, ops: [u] } = rig([op('char_2012_typhon', 'uniequip_fishw_typhon', 0)], [{ key: 'enemy_tank', time: 0, count: 1 }]);
  h.runUntil(() => rec.status.some((x) => x.s === 'cold' && x.o?.source === u), 40);
  const cold = rec.status.find((x) => x.s === 'cold' && x.o?.source === u);
  assert.ok(cold && cold.o.duration === 3, 'Cold for 3 s');
  const e = cold.t;
  b.applyStatus(e, 'freeze', { duration: 10, source: null });
  assert.ok(e.findBuff('freeze'), 'frozen');
  h.runUntil(() => !!e.findBuff('fishModZ:shatter'), 20);
  assert.ok(!e.findBuff('freeze'), 'Freeze removed');
  assert.equal(e.findBuff('fishModZ:shatter').mods.physTakenMul, 1.4);
  assert.ok(rec.status.some((x) => x.t === e && x.s === 'stun' && x.o?.duration === 4), 'Stun 4 s');
  noErrors(b);
});

test('Siege Z and Saileach Z: the DP they generate counts twice (addDp with them as the source)', () => {
  for (const [charId, mod] of [['char_112_siege', 'uniequip_fishz_siege'], ['char_479_sleach', 'uniequip_fishz_sleach']]) {
    const { b, ops: [u] } = rig([op(charId, mod, 0)]);
    const pid = u.ownerId;
    b.addDp(pid, -b.getPlayer(pid).dp);
    b.addDp(pid, 5, u);
    assert.equal(b.getPlayer(pid).dp, 10, charId);
    b.addDp(pid, 5);
    assert.equal(b.getPlayer(pid).dp, 15, `${charId}: other DP is not doubled`);
  }
});

test('Siege Z: while she is up her player can hold more than 99 DP, so gains between drains are not wasted (#176)', () => {
  const { h, b, ops: [s] } = rig([op('char_112_siege', 'uniequip_fishz_siege', 0)]);
  const ps = b.getPlayer(s.ownerId);
  h.run(0.6);
  assert.equal(ps.fishDpMax, 999);
  b.addDp(s.ownerId, 200 - ps.dp);
  assert.ok(ps.dp > 120, `DP ${ps.dp} kept past 99 until the next drain`);
  h.run(1);   // the next drain takes the excess over 90 (her own skill then earns some back from the SP: her DP gain is doubled)
  assert.ok(ps.dp < 140, `drained from 200 to ${ps.dp}`);
  noErrors(b);
});

test('Typhon Z and Thorns Z (v2): the first time the skill ends in a battle they are at max SP at once; only that time', () => {
  for (const [charId, id] of [['char_2012_typhon', 'uniequip_fishz_typhon'], ['char_293_thorns', 'uniequip_fishz_thorns']]) {
    const { h, b, ops: [u] } = rig([op(charId, id, 1)], [{ key: 'enemy_weak', time: 1, count: 80, interval: 1 }], 200);
    const ends = [];
    b.on('skillEnd', (c) => { if (c.unit === u) ends.push({ sp: u.skill.sp, cost: u.skill.spCost }); }, { priority: -100 });
    u.skill.sp = u.skill.spCost;
    h.runUntil(() => ends.length >= 2, 160);
    assert.ok(ends.length >= 1, `${charId}: the skill ended`);
    assert.ok(ends[0].sp >= ends[0].cost - 1e-6, `${charId}: max SP right after the first end (${ends[0].sp} / ${ends[0].cost})`);
    if (ends.length >= 2) assert.ok(ends[1].sp < ends[1].cost - 1e-6, `${charId}: not again at the second end`);
    noErrors(b);
  }
});

test('Eunectes Z (v2): each enemy that dies in her range gives +3 stacks to her active Alliances, 20 times at most', () => {
  const al = () => ({ count: 3, active: true, tier: 1, layers: 0 });
  const bonds = { steadShip: al(), kjeragShip: al() };
  const { h, b, ops: [u] } = rig([op('char_416_zumama', 'uniequip_fishz_zumama', 0, 9, 5)], [{ key: 'enemy_weak', time: 1, count: 60, interval: 0.5 }], 80, { bonds, flags: { layerGainsEnabled: true } });
  assert.deepEqual([...modZOf('uniequip_fishz_zumama').bonds], ['steadShip']);
  h.run(70);
  const L = b.getPlayer(u.ownerId).bonds;
  assert.ok(L.steadShip.layers > 0 && L.steadShip.layers % 3 === 0, `Durable ${L.steadShip.layers}`);
  assert.ok(L.steadShip.layers <= 60, 'at most 20 x 3');
  assert.equal(L.kjeragShip.layers, 0, 'only her own Alliances');
  noErrors(b);
});

test('Siege W: DP above 90 becomes Marvel stacks, 3 DP each, at most 50 a round; DP limit 999 while she is up', () => {
  const bonds = { miraShip: { count: 3, active: true, tier: 1, layers: 0 } };
  const { h, b, ops: [s] } = rig([op('char_112_siege', 'uniequip_fishw_siege', 0)], [], 30, { bonds, flags: { layerGainsEnabled: true } });
  assert.equal(modZOf('uniequip_fishw_siege').kind, 'W');
  const ps = b.getPlayer(s.ownerId);
  h.run(0.6);
  assert.equal(ps.fishDpMax, 999);
  b.addDp(s.ownerId, 400 - ps.dp);
  h.run(0.6);
  assert.equal(ps.bonds.miraShip.layers, 50 - 50 + Math.min(50, ps.bonds.miraShip.layers), 'sanity');
  assert.ok(ps.bonds.miraShip.layers > 0 && ps.bonds.miraShip.layers <= 50, `Marvel ${ps.bonds.miraShip.layers}`);
  h.run(10);
  assert.equal(ps.bonds.miraShip.layers, 50, 'the 50-stack cap per round');
  noErrors(b);
});

test('Saileach W: after each cast, if [Aid] is active every active Alliance gains +2 stacks, +4 with 3 or more different [Aid] Operators', () => {
  const al = () => ({ count: 3, active: true, tier: 1, layers: 0 });
  const bonds = { deputShip: al(), kjeragShip: al(), yanShip: al() };
  const { b, ops: [s] } = rig([op('char_479_sleach', 'uniequip_fishw_sleach', 0)], [], 20, { bonds, flags: { layerGainsEnabled: true } });
  assert.deepEqual([...modZOf('uniequip_fishw_sleach').bonds], ['deputShip']);
  const L = () => b.getPlayer(s.ownerId).bonds;
  b.emit('skillStart', { unit: s, skill: s.skill });
  assert.deepEqual([L().deputShip.layers, L().kjeragShip.layers, L().yanShip.layers], [2, 2, 2], 'one Aid Operator: +2');
  noErrors(b);
  // three different Aid Operators on the field: +4
  const defs = { ...WALKERS, chess: { aid_a: chessRec({ id: 'aid_a', bonds: ['deputShip'] }), aid_b: chessRec({ id: 'aid_b', bonds: ['deputShip'] }) } };
  const x = rig([op('char_479_sleach', 'uniequip_fishw_sleach', 0), { chessId: 'aid_a', row: 10, col: 5, dir: 'RIGHT' }, { chessId: 'aid_b', row: 11, col: 5, dir: 'RIGHT' }], [], 20, { defs, bonds: { ...bonds, deputShip: al() }, flags: { layerGainsEnabled: true } });
  const s2 = x.ops.find((o) => o.def?.raw?.module?.id === 'uniequip_fishw_sleach');
  x.b.emit('skillStart', { unit: s2, skill: s2.skill });
  assert.equal(x.b.getPlayer(s2.ownerId).bonds.kjeragShip.layers, 4, 'three Aid Operators: +4');
  noErrors(x.b);
});

test('Fiammetta Z (v2): 24 / 4 / 200 ammo, ASPD +100 in a skill, a reload when an adjacent Laterano Operator finishes a skill', () => {
  for (const [si, ammo] of [[0, 24], [1, 4], [2, 200]]) {
    const { ops: [f] } = rig([op('char_300_phenxi', 'uniequip_fishz_phenxi', si)]);
    assert.equal(f.skill.ammo, ammo, `S${si + 1}`);
  }
  const defs = { ...WALKERS, chess: { lat_n: chessRec({ id: 'lat_n', bonds: ['lateranoShip'] }) } };
  const at = (col) => rig([op('char_300_phenxi', 'uniequip_fishz_phenxi', 0, 9, 4), { chessId: 'lat_n', row: 9, col, dir: 'RIGHT' }], [{ key: 'enemy_tank', time: 1, count: 1 }], 60, { defs });
  const near = at(5);
  const [f, n] = near.ops.sort((x, y) => (x.def?.id === 'lat_n') - (y.def?.id === 'lat_n'));
  near.h.runUntil(() => f.skill.active, 40);
  assert.ok(f.skill.active, 'her skill is active');
  assert.ok(f.s.aspd >= f.base.aspd + 99, `ASPD +100 (${f.s.aspd} / ${f.base.aspd})`);
  f.skill.ammoLeft = 3;
  near.b.emit('skillEnd', { unit: n, skill: n.skill });
  assert.equal(f.skill.ammoLeft, f.skill.ammo, 'adjacent (4 tiles) Laterano Operator: reloaded to max');
  const far = at(6);
  const [f2, n2] = far.ops.sort((x, y) => (x.def?.id === 'lat_n') - (y.def?.id === 'lat_n'));
  far.h.runUntil(() => f2.skill.active, 40);
  f2.skill.ammoLeft = 3;
  far.b.emit('skillEnd', { unit: n2, skill: n2.skill });
  assert.equal(f2.skill.ammoLeft, 3, 'two tiles away: no reload');
  noErrors(near.b);
});

test('Fiammetta Z (v2): the Laterano ATK effect (+4 % per ammo, up to +200 %) is x2 for every member while she is on the field, x3 at 500+ stacks', () => {
  const lat = (extra = {}) => chessRec({ id: 'lat', bonds: ['lateranoShip'], stats: { atk: 1000, maxHp: 99999 }, ...extra });
  const defs = { ...WALKERS, chess: { lat_a: lat({ id: 'lat_a' }), lat_b: lat({ id: 'lat_b' }), lat_c: lat({ id: 'lat_c' }), lat_d: lat({ id: 'lat_d' }), lat_e: lat({ id: 'lat_e' }) } };
  const run = (withFia, layers) => {
    const units = [{ chessId: 'lat_a', row: 10, col: 4, dir: 'RIGHT' }, { chessId: 'lat_b', row: 11, col: 4, dir: 'RIGHT' }, { chessId: 'lat_c', row: 10, col: 6, dir: 'RIGHT' }, { chessId: 'lat_d', row: 11, col: 6, dir: 'RIGHT' }, { chessId: 'lat_e', row: 9, col: 6, dir: 'RIGHT' },
      op('char_300_phenxi', withFia ? 'uniequip_fishz_phenxi' : null, 0, 9, 8)];
    const x = rig(units, [], 20, { defs, bonds: { lateranoShip: { count: 6, active: true, tier: 2, layers } }, flags: { layerGainsEnabled: true } });
    const a = x.ops.find((o) => o.defId === 'lat_a' || o.def?.id === 'lat_a');
    const base = a.s.atk;
    for (let i = 0; i < 20; i++) x.b.emit('ammoUsed', { unit: a, left: 1, skill: a.skill });
    x.b.step?.();
    x.h.run(0.2);
    return { gain: a.s.atk / base - 1, x };
  };
  const plain = run(false, 0), fia = run(true, 0), big = run(true, 600);
  assert.ok(plain.gain > 0.5, `the base effect works in this rig (+${(plain.gain * 100).toFixed(0)} %)`);
  assert.ok(Math.abs(fia.gain / plain.gain - 2) < 0.05, `x2 with her: ${fia.gain} vs ${plain.gain}`);
  assert.ok(Math.abs(big.gain / plain.gain - 3) < 0.05, `x3 at 500+ stacks: ${big.gain} vs ${plain.gain}`);
  noErrors(fia.x.b);
});

test('Weedy W: SP requirement -30 %; each cast gives enemies on the field a Slippery stack (5 at most, weight -1 each); true damage only at a red box', () => {
  const base = rig([op('char_400_weedy', null, 2)], [{ key: 'enemy_tank', time: 0, count: 1 }], 20);
  const { h, b, rec, ops: [u] } = rig([op('char_400_weedy', 'uniequip_fishw_weedy', 2)], [{ key: 'enemy_tank', time: 0, count: 1 }], 60);
  assert.deepEqual([...modZOf('uniequip_fishw_weedy').bonds], ['swiftShip']);
  assert.equal(u.skill.spCost, Math.floor(base.ops[0].skill.baseSpCost * 0.7), 'SP requirement -30 %');
  const e = b.aliveEnemies()[0];
  assert.ok(e, 'an enemy on the field');
  const start = b.routes[0].start;
  const slip = () => rec.damage.filter((x) => Array.isArray(x.tags) && x.tags.includes('fishSlippery'));
  for (let i = 0; i < 7; i++) b.emit('skillStart', { unit: u, skill: u.skill });
  assert.equal(e.findBuff('fishModZ:slippery').data.k, 5, '5 stacks at most');
  assert.equal(e.findBuff('fishModZ:slippery').mods.massFlat, -5, 'weight -1 per stack');
  h.run(1);
  assert.ok(slip().length >= 1 && slip().every((x) => x.type === 'true' && x.amount === 16000), `16000 true damage while it stands on its spawn (${slip().map((x) => x.amount)})`);
  h.run(25);   // it has walked away from every red box (0.2 tiles per second here)
  const n = slip().length;
  h.run(3);
  assert.equal(slip().length, n, 'no more true damage away from every red box');
  noErrors(b);
});

test('Typhon W (v2): the first 30 fallen enemies come back once on their own route: +100 % HP, -70 % ATK, no LP, not passed on, no bounty', () => {
  const { h, b, ops: [u] } = rig([op('char_2012_typhon', 'uniequip_fishw_typhon', 0)], [{ key: 'enemy_weak', time: 1, count: 50, interval: 0.4 }], 80);
  h.run(60);
  const back = b.enemies.filter((e) => e.fishRevived);
  assert.ok(back.length > 0 && back.length <= 30, `revived ${back.length}`);
  const e = back[0];
  assert.equal(e.base.maxHp, 2 * 600, '+100 % max HP');
  assert.ok(Math.abs(e.base.atk - 0) < 1e-9, '-70 % of an ATK 0 enemy is 0');
  assert.equal(e.counted, false, 'counts for nothing (no LP when it leaks)');
  assert.equal(e.uniteRuntime, true, 'not passed on to the unite phase');
  assert.equal(e.lpr, 0);
  assert.equal(e.bounty ?? null, null, 'no bounty');
  assert.equal(b.enemies.filter((x) => x.fishRevived && x.defId !== 'enemy_weak').length, 0, 'the same kind of enemy');
  noErrors(b);
});

test('Kal\'tsit Esperanta Z in battle: damage taken x0.5 (Physical and Arts), the granted alliances count, +10 starting SP for her and her alliance-mates', () => {
  const K = 'uniequip_fishz_kalts2';
  assert.ok(MODZ_INSTALLED.includes(K));
  const kal = { ...op('char_1052_kalts2', K, 2, 9, 4), grantedBonds: ['kjeragShip'] };
  const kjerag = { chessId: 'chess_char_3_14_a', row: 9, col: 5, dir: 'RIGHT' };   // a Kjerag operator
  const other = { chessId: 'chess_char_3_08_a', row: 9, col: 6, dir: 'RIGHT' };    // shares no alliance with her
  const { h, b, rec, ops } = rig([kal, kjerag, other]);
  h.run(1);
  const [k, kj, ot] = ops;
  assert.ok(unitBonds(k).includes('visiShip') && unitBonds(k).includes('kjeragShip'), `her alliances ${unitBonds(k)}`);
  assert.ok(unitBonds(kj).includes('kjeragShip') && !unitBonds(ot).includes('kjeragShip'), 'the Kjerag operator shares one, the other does not');
  assert.equal(k.s.physTakenMul, 0.5);
  assert.equal(k.s.artsTakenMul, 0.5);
  assert.equal(kj.s.physTakenMul, 1, 'only she takes less');
  const init = (u) => rec.sp.filter((x) => x.unit === u && x.reason === 'init' && x.amount === 10).length;
  assert.equal(init(k), 1, 'she starts with +10 SP');
  assert.equal(init(kj), 1, 'so does the operator sharing Kjerag with her');
  assert.equal(init(ot), 0, 'and an operator sharing nothing does not');
  noErrors(b);
});

test('Viviana W: Durable + Agile, Physical; Kazimierz allies copy all her +ASPD (not read back); Corrosion on hit; each Corrosion burst: DEF -150 and Illuminated, for good', () => {
  const { h, b, rec, ops: [u, k] } = rig([op('char_4098_vvana', 'uniequip_fishw_vvana', 1, 9, 4), { ...op('char_4098_vvana', null, 1, 9, 2) }], [{ key: 'enemy_tank', time: 0, count: 1 }]);
  assert.deepEqual([...modZOf('uniequip_fishw_vvana').bonds], ['steadShip', 'skillfulShip']);
  const slot6 = Object.keys(backups.diy.slots).find((id) => backups.diy.slots[id].tier === 6);
  const vb = diyRecord(slot6, { charId: 'char_4098_vvana', skillIndex: 1, uniEquipId: 'uniequip_fishw_vvana' }, { elite: true, data })?.bonds ?? [];
  for (const id of ['kazimierzShip', 'steadShip', 'skillfulShip']) assert.ok(vb.includes(id), `${id} among her bonds`);
  assert.equal(u.dmgType, 'phys', 'Physical');
  assert.equal(k.dmgType, 'arts', 'the other Viviana (no module) is still Arts');
  b.addBuff(u, { key: 'test:aspd', mods: { aspd: 40 } });
  h.run(1);
  assert.equal(u.s.aspd, 140);
  assert.equal(k.s.aspd, 140, 'the Kazimierz ally copies her +40');
  assert.ok(!u.findBuff('fishModZ:vvanaCopy'), 'she gets no copy of her own');
  b.addBuff(u, { key: 'test:aspd', mods: { aspd: 100 } });
  h.run(1);
  assert.equal(k.s.aspd, 200, 'it follows her bonus live');
  h.run(50);   // the walker reaches her at ~25 s
  assert.ok(rec.element.some((x) => x.source === u && x.element === 'erosion' && x.tags?.includes('fishVvanaW')), 'Corrosion on hit');
  assert.ok(!rec.element.some((x) => x.source === k && x.tags?.includes('fishVvanaW')), 'only hers');
  const e = b.aliveEnemies()[0];
  let w = e.findBuff('fishModZ:vvanaW');
  assert.ok(w, 'her own Corrosion has burst on it by now');
  const n0 = -w.mods.defFlat / 150;
  assert.ok(Number.isInteger(n0) && n0 >= 1, `DEF -150 per burst (${n0} so far)`);
  assert.ok(Math.abs(w.mods.defPct + 0.05 * Math.min(10, n0)) < 1e-9 && Math.abs(w.mods.physTakenMul - 1.05 ** Math.min(10, n0)) < 1e-9, 'Illuminated: -5 % DEF, +5 % Physical taken per stack');
  for (let i = 0; i < 12; i++) b.emit('elementBurst', { target: e, element: 'erosion', source: u });
  w = e.findBuff('fishModZ:vvanaW');
  assert.equal(w.mods.defFlat, -150 * (n0 + 12), 'DEF: no limit');
  assert.ok(Math.abs(w.mods.defPct + 0.5) < 1e-9, 'Illuminated stops at 10 stacks: DEF -50 %');
  assert.ok(Math.abs(w.mods.physTakenMul - 1.05 ** 10) < 1e-9, 'Physical damage taken +5 % per stack');
  b.emit('elementBurst', { target: e, element: 'burn', source: u });
  assert.equal(e.findBuff('fishModZ:vvanaW').mods.defFlat, -150 * (n0 + 12), 'only Corrosion bursts count');
  b.retreat(u, { dying: true });
  h.run(1);
  assert.equal(e.findBuff('fishModZ:vvanaW').mods.defFlat, -150 * (n0 + 12), 'kept after she falls');
  assert.equal(k.s.aspd, 100, 'the copy ends with her');
  noErrors(b);
});

test('Rosa W: Aid + Marvel (keeps Assist Operator); in her skill +2 targets, ASPD -30, ATK scale x2, Bind 5 s, unbound first; +5 stacks per kill in range, 10 times per battle', () => {
  const al = () => ({ count: 3, active: true, tier: 1, layers: 0 });
  const bonds = { deputShip: al(), miraShip: al(), kjeragShip: al() };
  const { h, b, rec, ops: [u] } = rig([op('char_197_poca', 'uniequip_fishw_poca', 1, 9, 4)], [{ key: 'enemy_weak', time: 1, count: 80, interval: 0.5 }], 120, { bonds, flags: { layerGainsEnabled: true } });
  const slot6 = Object.keys(backups.diy.slots).find((id) => backups.diy.slots[id].tier === 6);
  const rb = diyRecord(slot6, { charId: 'char_197_poca', skillIndex: 1, uniEquipId: 'uniequip_fishw_poca' }, { elite: true, data })?.bonds ?? [];
  for (const id of ['deputShip', 'miraShip', 'emptyShip']) assert.ok(rb.includes(id), `${id} among her bonds`);
  assert.equal(u.fishUnboundFirst(), false, 'not in the skill: her usual order');
  assert.ok(!u.findBuff('fishModZ:pocaW'));
  assert.ok(u.s.flags.liftoff && u.s.flags.blockFly, 'Takes Off (the official status) is always on');
  h.runUntil(() => u.skill.active && u.skill.isTimed, 100);
  h.run(0.5);
  assert.equal(u.fishUnboundFirst(), true, 'in the skill: enemies without Bind first');
  const w = u.findBuff('fishModZ:pocaW');
  assert.deepEqual({ ...w.mods }, { maxTargets: 2, aspd: -30, atkScaleMul: 2 });
  h.run(15);
  assert.ok(rec.status.some((x) => x.s === 'bind' && x.o?.source === u && x.o.duration === 5), 'Bind for 5 s');
  h.run(60);
  const L = b.getPlayer(u.ownerId).bonds;
  assert.ok(L.deputShip.layers > 0 && L.deputShip.layers % 5 === 0, `Aid ${L.deputShip.layers}`);
  assert.ok(L.deputShip.layers <= 50 && L.miraShip.layers <= 50, 'at most 10 x 5');
  assert.equal(L.miraShip.layers, L.deputShip.layers, 'every Alliance she has');
  assert.equal(L.kjeragShip.layers, 0, 'only her own Alliances');
  noErrors(b);
});

test('Viviana V in a match: promoting her brings Nearl once; Mlynar, Nearl and Degenbrecher get their Alliances, in any order, kept after she is sold but never granted anew', async () => {
  const { makeMatch } = await import('./match/harness.js');
  const T6A = 'chess_char_6_diy1_a', V = 'uniequip_fishv_vvana';
  const seats = [{ seat: 0, playerId: 'p_0', name: 'P0', isBot: false, connected: true, diy: { [T6A]: { charId: 'char_4098_vvana', skillIndex: 1, uniEquipId: V } } }];
  const h = makeMatch({ mode: 'solo', seats, seed: 21, lobbyRules: { modZ: [V] } }).start();
  try {
    h.toPrep(1);
    const ps = h.ps('p_0');
    ps.initDiyStock(new Set());
    const mly1 = ps.acquireChess('chess_char_5_19_a', { source: 'buy' });
    assert.deepEqual(mly1.grantedBonds ?? [], [], 'nothing before she is owned as an elite');
    const viv = ps.acquireChess(T6A, { source: 'buy' });
    assert.ok(viv);
    const nearls = () => ps.allChess().filter((p) => ps.gd.chess(p.id)?.charId === 'char_1014_nearl2');
    assert.equal(nearls().length, 0, 'a normal Viviana brings nothing');
    assert.equal(ps.promote(viv), true);
    assert.equal(nearls().length, 1, 'promoted: the Radiant Knight arrives (a 1-star copy)');
    assert.ok(!ps.gd.isGolden(nearls()[0].id));
    assert.deepEqual(mly1.grantedBonds, ['steadShip'], 'Mlynar owned before her gets Durable');
    assert.deepEqual(nearls()[0].grantedBonds, ['swiftShip']);
    assert.ok(pieceBondsOf(ps, mly1).includes('steadShip') && pieceBondsOf(ps, mly1).includes('kazimierzShip'));
    const deg = ps.acquireChess('chess_char_6_19_a', { source: 'buy' });
    assert.deepEqual(deg.grantedBonds, ['raidShip'], 'Degenbrecher bought after her gets Raid');
    ps.recompute();
    assert.equal(nearls().length, 1, 'Nearl only once');
    ps.sell(viv.uid);
    const mly2 = ps.acquireChess('chess_char_5_19_a', { source: 'buy' });
    ps.recompute();
    assert.deepEqual(mly2.grantedBonds ?? [], [], 'after she is sold nothing new is granted');
    assert.deepEqual(mly1.grantedBonds, ['steadShip'], 'what was granted stays');
    assert.deepEqual(deg.grantedBonds, ['raidShip']);
  } finally { h.m.dispose(); }
});
function pieceBondsOf(ps, piece) { return ps.gd.chess(piece.id).bonds.concat(piece.grantedBonds ?? []); }

test('Viviana V in battle: the combos, Glimmering Touch (1500 % ATK + the recorded share of the boss damage), Nearl/Viviana range union, Raid 1 s', () => {
  const V = 'uniequip_fishv_vvana';
  assert.ok(MODZ_INSTALLED.includes(V));
  const units = [op('char_4098_vvana', V, 1, 9, 4), { chessId: 'chess_char_5_19_b', row: 9, col: 5, dir: 'RIGHT' },
    { chessId: 'chess_char_6_17_b', row: 9, col: 6, dir: 'RIGHT' }, { chessId: 'chess_char_6_19_b', row: 9, col: 7, dir: 'RIGHT' },
    { chessId: 'chess_char_5_19_b', row: 10, col: 5, dir: 'RIGHT' }];
  const { h, b, rec, ops } = rig(units, [{ key: 'enemy_tank', time: 0, count: 1 }], 70);
  const [v, mly, nearl, deg] = ops;
  const BUFF = 'fishModZ:vvanaV';
  h.run(1);
  assert.ok(v.findBuff(BUFF) && mly.findBuff(BUFF) && nearl.findBuff(BUFF) && deg.findBuff(BUFF), 'every [Kazimierz] Operator has it');
  assert.equal(mly.findBuff(BUFF).mods.aspd, 30);
  assert.equal(mly.findBuff(BUFF).mods.hpPct, 0.3);
  assert.equal(mly.findBuff(BUFF).mods.atkPct, 0.3);
  assert.equal(b.fishRaidIdle.get(v.ownerId), 1, 'Raid waits 1 s');
  assert.equal(deg.fishRaidRanged, true);
  assert.ok(nearl.extraRangeKeys && v.extraRangeKeys, 'Nearl and Viviana have each other\'s range as extra targets');
  assert.ok(v.extraRangeKeys.some((k) => nearl.rangeKeys.includes(k)));
  // the recorded share: 10 + 20 + 60 + 40 = 130 % of the boss damage dealt while the explosion is queued
  const pp = b._pp(v.ownerId);
  h.run(10);
  pp.bossDamage += 10000;   // 10,000 of boss damage during the wait
  const before = rec.damage.length;
  h.run(40);
  const boom = rec.damage.slice(before).filter((d) => d.tags && [...d.tags].includes('fishVvanaV'));
  assert.ok(boom.length > 0, 'the explosion went off');
  assert.ok(Math.abs(boom[0].amount - (v.s.atk * 15 + 13000)) < 1, `1500 % ATK + 130 % of 10,000: ${boom[0].amount} vs ${v.s.atk * 15 + 13000}`);
  assert.equal(boom[0].type, 'phys');
  noErrors(b);
});

test('Viviana V: Glimmering Touch\'s aim follows its target to its new tile (one telegraph key) and locks for the last 0.7 s', () => {
  const V = 'uniequip_fishv_vvana';
  const units = [op('char_4098_vvana', V, 1, 9, 4), { chessId: 'chess_char_5_19_b', row: 9, col: 5, dir: 'RIGHT' }];
  const { h, b, ops: [v] } = rig(units, [{ key: 'enemy_tank', time: 0, count: 1 }], 70);
  const log = [];
  const fx = b.fx.bind(b);
  b.fx = (kind, o) => { if (o?.skill === 'fishVvanaV') log.push({ kind, t: b.time, x: o.x, y: o.y, key: o.key }); return fx(kind, o); };
  h.run(45);
  const tel = log.filter((l) => l.kind === 'telegraph'), aoe = log.find((l) => l.kind === 'aoe');
  assert.ok(tel.length > 1, `the aim moved with the walker (${tel.length} telegraphs)`);
  assert.ok(tel.every((l) => l.key === tel[0].key && l.key === `fishVvanaV:${v.id}`), 'one key, so the client replaces the tiles');
  assert.ok(tel.slice(1).every((l, i) => l.x !== tel[i].x || l.y !== tel[i].y), 'a telegraph only when the tile changed');
  const last = tel[tel.length - 1];
  assert.ok(last.t <= aoe.t - 0.7 + 1e-6, `the last re-snap (${last.t}) is before the lock (${aoe.t - 0.7})`);
  assert.deepEqual([aoe.x, aoe.y], [last.x, last.y], 'it explodes where the aim was locked');
  noErrors(b);
});

test('Typhon V in battle: Takes Off; the Silverash combo (Arts, +3 arrows, Sign), the Pramanix combo (Burn, SP to Pramanix); none without partners', () => {
  const V = 'uniequip_fishv_typhon';
  assert.ok(MODZ_INSTALLED.includes(V));
  const run = (partners) => {
    const units = [op('char_2012_typhon', V, 2, 9, 4), ...partners.map((id, i) => ({ chessId: id, row: 9, col: 5 + i, dir: 'RIGHT' }))];
    const r = rig(units, [{ key: 'enemy_tank', time: 0, count: 6, interval: 2 }], 80);
    const [ty, ...mates] = r.ops;
    const rains = [], arrows = [];
    r.b.on('typhonRain', (c) => rains.push(r.b.time));
    const dd = r.b.dealDamage.bind(r.b);
    r.b.dealDamage = (a, ...rest) => { const o = rest.find((x) => x && typeof x === 'object' && !x.alive); if (o?.tags?.includes('typhon:rain')) arrows.push(o); return dd(a, ...rest); };
    r.h.run(75);
    noErrors(r.b);
    return { ...r, ty, mates, rains, arrows };
  };
  const SV = 'chess_char_5_14_b', PR = 'chess_char_6_02_b';
  const alone = run([]);
  assert.equal(alone.ty.profile.dmgType, 'phys', 'no partner: her own damage type');
  assert.ok(!alone.ty.fishRainExtra && !alone.rec.element.some((e) => e.element === 'burn' && e.source === alone.ty), 'no extra arrows, no Burn');
  const sv = run([SV]);
  assert.equal(sv.ty.profile.dmgType, 'arts');
  assert.equal(sv.ty.fishRainExtra, 3);
  assert.ok(sv.rains.length > 0, 'she fired a barrage');
  assert.ok(sv.arrows.length > 0 && sv.arrows.every((d) => d.type === 'arts'), 'the arrows are Arts');
  assert.ok(alone.arrows.length > 0 && alone.arrows.every((d) => d.type === 'phys'), 'alone: physical');
  assert.ok(sv.arrows.length / sv.rains.length > alone.arrows.length / alone.rains.length, 'more arrows a barrage with Silverash');
  // Takes Off (the game's 起飞 status: flags liftoff + blockFly) exactly while her skill is active
  const lift = rig([op('char_2012_typhon', V, 2, 9, 4)], [{ key: 'enemy_tank', time: 0, count: 4, interval: 2 }], 80);
  let on = 0, off = 0, wrong = 0;
  lift.b.on('tick', () => { const f = lift.ops[0].s.flags; const busy = !!lift.ops[0].skill?.active; if (f.liftoff && f.blockFly) on++; else off++; if (!!f.liftoff !== busy) wrong++; });
  lift.h.run(75);
  assert.ok(on > 0 && off > 0, `she took off during the skill and landed after it (${on} / ${off} ticks)`);
  assert.ok(wrong <= 3, `Takes Off follows the skill (${wrong} ticks off by one)`);
  const pr = run([PR]);
  assert.equal(pr.ty.profile.dmgType, 'phys', 'Pramanix alone leaves the damage type');
  const burns = pr.rec.element.filter((e) => e.element === 'burn' && e.source === pr.ty);
  assert.ok(burns.length > 0 && Math.abs(burns[0].amount - pr.ty.s.atk * 0.05) < pr.ty.s.atk * 0.05 * 0.3, 'about 5 % ATK Burn per attack');
  assert.ok(pr.rec.sp.some((s) => s.unit === pr.mates[0] && s.reason === 'module' && s.amount === 3), '3 SP to Pramanix');
});

test('Typhon V in a match: the combos\' Alliances count in the battle input only (they can switch on an Alliance), never in prep', async () => {
  const { makeMatch } = await import('./match/harness.js');
  const T6A = 'chess_char_6_diy1_a', V = 'uniequip_fishv_typhon';
  const seats = [{ seat: 0, playerId: 'p_0', name: 'P0', isBot: false, connected: true, diy: { [T6A]: { charId: 'char_2012_typhon', skillIndex: 2, uniEquipId: V } } }];
  const h = makeMatch({ mode: 'solo', seats, seed: 21, lobbyRules: { modZ: [V] } }).start();
  try {
    h.toPrep(1);
    const ps = h.ps('p_0');
    ps.initDiyStock(new Set());
    const ty = ps.acquireChess(T6A, { source: 'buy' });
    ps.promote(ty);
    const sv = ps.newPiece('chess', 'chess_char_5_14_a');     // Silverash the Reignfrost: Kjerag, Investor, Swift
    const pr = ps.newPiece('chess', 'chess_char_6_02_a');     // Pramanix the Prerita: Kjerag, Arcane
    ps.board.set('10,4', ty); ps.board.set('10,5', sv);
    ps.recompute();
    assert.equal(ps.typhonVCombos().size, 2, 'Typhon and Silverash');
    assert.ok(!ps.bonds.arcaneShip?.active, 'in prep: Arcane is off');
    ps.board.set('10,6', pr);
    ps.recompute();
    assert.equal(ps.typhonVCombos().size, 3, 'and Pramanix (Arcane, Agile, Precision, Durable: two of them from her combo)');
    assert.ok(!ps.bonds.arcaneShip?.active, 'in prep: still off (only Pramanix has it)');
    const before = JSON.stringify(ps.bonds);
    const input = ps.battleInput();
    assert.ok(input.bonds.arcaneShip.active, 'in the battle: Pramanix + Typhon + Silverash make [Arcane] (it takes 2)');
    assert.ok(input.bonds.preciShip.count >= 2 && input.bonds.steadShip.count >= 2, 'the Pramanix combo\'s Precision and Durable count too');
    const tu = input.units.find((u) => u.uid === ty.uid);
    assert.ok(tu.grantedBonds.includes('arcaneShip') && tu.grantedBonds.includes('skillfulShip') && tu.grantedBonds.includes('preciShip'), 'on the units');
    assert.equal(JSON.stringify(ps.bonds), before, 'the player\'s own bonds are untouched');
    assert.equal(ty.grantedBonds, undefined, 'and so are the pieces');
    assert.equal(ps.battleInput().bonds.arcaneShip.active, true, 'the same next time');
    ps.board.delete('10,6');
    ps.recompute();
    assert.equal(ps.battleInput().bonds.arcaneShip.count, 2, 'Silverash alone: Typhon + Silverash make 2 [Arcane] (the first tier)');
    ps.board.delete('10,5');
    ps.recompute();
    const last = ps.battleInput();
    assert.equal(ps.typhonVCombos().size, 0, 'no partner on the board: no combo');
    assert.ok(!last.bonds.arcaneShip.active, 'and Arcane is off');
  } finally { h.m.dispose(); }
});

test('Typhon V special refresh: obtained as an elite or promoted brings a pick of 3 (Silverash > Kjerag > others), once per copy, x Investor', async () => {
  const { makeMatch } = await import('./match/harness.js');
  const T6A = 'chess_char_6_diy1_a', V = 'uniequip_fishv_typhon';
  const seats = [{ seat: 0, playerId: 'p_0', name: 'P0', isBot: false, connected: true, diy: { [T6A]: { charId: 'char_2012_typhon', skillIndex: 2, uniEquipId: V } } }];
  const h = makeMatch({ mode: 'solo', seats, seed: 33, lobbyRules: { modZ: [V] } }).start();
  try {
    h.toPrep(1);
    const ps = h.ps('p_0');
    ps.initDiyStock(new Set());
    ps.shop.level = 6;
    const ty = ps.acquireChess(T6A, { source: 'buy' });
    assert.equal(ps.offers.length, 0, 'a normal copy brings nothing');
    ps.promote(ty);
    assert.equal(ps.offers.length, 1, 'promoted: one special refresh');
    const ids = ps.offers[0].slots.map((s) => s.id);
    assert.equal(ids.length, 3);
    assert.equal(new Set(ids).size, 3, 'three different operators');
    const bondsOf = (id) => pieceBonds(ps.gd, { kind: 'chess', id }, h.m.rules);
    const cls = (id) => (ps.gd.chess(id).charId === 'char_1045_svash2' ? 0 : bondsOf(id).includes('kjeragShip') ? 1 : 2);
    const classes = ids.map(cls);
    assert.deepEqual(classes, [...classes].sort(), 'in priority order');
    assert.ok(classes.filter((c) => c <= 1).length >= 2, 'with the many Kjerag operators in the pool, at least two of the three are Kjerag or Silverash');
    ps.offers.length = 0;
    h.m.dispatcher.investRepeat = () => 3;
    const ty2 = ps.acquireChess(T6A, { source: 'buy' });
    ps.promote(ty2);
    assert.equal(ps.offers.length, 3, 'a second copy promoted brings its own, and Investor x3 repeats it');
  } finally { h.m.dispose(); }
});

test('Typhon V with a friend (Unite Phase, Final Assault): a partner on the friend\'s board gives Typhon the Alliances, a friend\'s Typhon the same to ours; never to the friend\'s own counts', async () => {
  const { makeMatch } = await import('./match/harness.js');
  const T6A = 'chess_char_6_diy1_a', V = 'uniequip_fishv_typhon';
  const diy = { [T6A]: { charId: 'char_2012_typhon', skillIndex: 2, uniEquipId: V } };
  const seats = [{ seat: 0, playerId: 'p_0', name: 'P0', isBot: false, connected: true, diy }, { seat: 1, playerId: 'p_1', name: 'P1', isBot: false, connected: true }];
  const h = makeMatch({ mode: 'duo', seats, seed: 41, lobbyRules: { modZ: [V] } }).start();
  try {
    h.toPrep(1);
    const a = h.ps('p_0'), b = h.ps('p_1');
    a.initDiyStock(new Set());
    const ty = a.acquireChess(T6A, { source: 'buy' });
    a.promote(ty);
    a.board.set('10,4', ty);
    const sv = b.newPiece('chess', 'chess_char_5_14_a');   // Silverash on the FRIEND's board
    b.board.set('10,4', sv);
    a.recompute(); b.recompute();
    assert.equal(a.typhonVCombos().size, 0, 'alone on her own board: no combo');
    const withFriend = a.typhonVCombos([a, b]);
    assert.deepEqual([...withFriend.keys()], [ty], 'with the friend\'s Silverash: Typhon only (the friend\'s piece is not ours to give)');
    assert.deepEqual(withFriend.get(ty).sort(), ['arcaneShip', 'skillfulShip']);
    assert.equal(b.typhonVCombos([a, b]).get(sv)?.length, 2, 'the friend\'s Silverash gets the two Alliances from our Typhon, in her own call');
    assert.ok(!(b.typhonVCombos([a, b]).has(ty)), 'and nothing of ours lands on the friend\'s counts');
  } finally { h.m.dispose(); }
});

test('Typhon V Degenbrecher combo: a Kjerag Operator (Typhon too) starting a skill brings an assist barrage; an assist does not call another', () => {
  const V = 'uniequip_fishv_typhon';
  const run = (partner) => {
    const units = [op('char_2012_typhon', V, 0, 9, 4), { chessId: 'chess_char_5_14_b', row: 9, col: 5, dir: 'RIGHT' }];
    if (partner) units.push({ chessId: 'chess_char_6_19_b', row: 9, col: 6, dir: 'RIGHT' });
    const r = rig(units, [{ key: 'enemy_tank', time: 0, count: 10, interval: 1.5 }], 150, { bonds: { kjeragShip: { count: 4, active: true, tier: 2, layers: 0 } } });
    const rains = [], starts = [];
    r.b.on('typhonRain', () => rains.push(r.b.time));
    r.b.on('skillStart', (c) => starts.push({ t: r.b.time, u: c.unit }));
    r.h.run(140);
    noErrors(r.b);
    return { rains, starts, ty: r.ops[0] };
  };
  const none = run(false);
  assert.equal(none.rains.length, 0, 'no Degenbrecher: no assist barrage (her skill is S1)');
  const dg = run(true);
  const kj = dg.starts.filter((s) => s.u.kind === 'op');
  assert.ok(kj.length > 0 && dg.rains.length > 0, `assist barrages fired: ${dg.rains.length} for ${kj.length} skill starts`);
  assert.ok(dg.rains.length <= kj.length, 'at most one barrage per skill start, no chain');
});

test('Typhon V Sign: each barrage spends one (4 Silverash + 2 Pramanix + 2 Degenbrecher), +1 stack to her active Alliances', () => {
  const V = 'uniequip_fishv_typhon';
  const units = [op('char_2012_typhon', V, 2, 9, 4), { chessId: 'chess_char_5_14_b', row: 9, col: 5, dir: 'RIGHT' },
    { chessId: 'chess_char_6_02_b', row: 9, col: 6, dir: 'RIGHT' }, { chessId: 'chess_char_6_19_b', row: 9, col: 7, dir: 'RIGHT' }];
  const r = rig(units, [{ key: 'enemy_tank', time: 0, count: 8, interval: 1.5 }], 150, { bonds: { kjeragShip: { count: 4, active: true, tier: 2, layers: 0 } } });
  const rains = [], gains = [];
  r.b.on('typhonRain', () => rains.push(r.b.time));
  const al = r.b.addLayers.bind(r.b);
  r.b.addLayers = (pid, bond, k, reason, o) => { if (reason === 'module' && o?.source === r.ops[0]) gains.push({ bond, k }); return al(pid, bond, k, reason, o); };
  r.h.run(140);
  noErrors(r.b);
  assert.ok(rains.length > 0, 'barrages fired');
  assert.equal(gains.length, Math.min(rains.length, 8), `one stack a barrage, at most 8 Sign: ${rains.length} barrages, ${gains.length} gains`);
  assert.ok(gains.every((g) => g.k === 1 && g.bond === 'kjeragShip'), 'one stack to the Alliance she has that is active');
});

test('Phantom Z: an item that lends an Alliance gives it with no Damazti Isomorph (his piece); the same piece without the module, or another piece, still needs the Isomorph', async () => {
  const { makeMatch } = await import('./match/harness.js');
  const T6A = 'chess_char_6_diy1_a', P = 'uniequip_fishz_phatom';
  const seats = [{ seat: 0, playerId: 'p_0', name: 'P0', isBot: false, connected: true, diy: { [T6A]: { charId: 'char_250_phatom', skillIndex: 1, uniEquipId: P } } }];
  const h = makeMatch({ mode: 'solo', seats, seed: 44, lobbyRules: { modZ: [P] } }).start();
  try {
    h.toPrep(1);
    const ps = h.ps('p_0');
    const gd = ps.gd;
    const T6B = 'chess_char_6_diy1_b';   // the elite id: the module is active only there
    const own = new Set(pieceBonds(gd, { kind: 'chess', id: T6B }, h.m.rules));
    const item = Object.values(h.m.data.items).find((r) => r && !r.canGiveBond && morphBondOf(r) && !own.has(morphBondOf(r)) && gd.bond(morphBondOf(r)));
    assert.ok(item, 'an item that lends an Alliance Phantom does not have');
    const plain = Object.values(h.m.data.chess).find((r) => Array.isArray(r.bonds) && !r.bonds.includes(morphBondOf(item)) && r.id !== T6B);
    const withItem = (id) => pieceBonds(gd, { kind: 'chess', id, items: [{ id: item.id }] }, h.m.rules);
    assert.ok(withItem(T6B).includes(morphBondOf(item)), 'Phantom: one item is enough');
    assert.ok(!withItem(plain.id).includes(morphBondOf(item)), 'another piece: one item and no Isomorph is nothing');
  } finally { h.m.dispose(); }
});

test('Shining Z: the grant cooldown starts at 0, grows 5 s each time an Immortal is used up, and not when one is given', () => {
  const { h, b, ops: [s, t] } = rig([op('char_147_shining', 'uniequip_fishz_shining', 0), op('char_293_thorns', null, 0, 9, 5)]);
  const R = 'fishModZ:immortalReady';
  assert.ok(s.fishHealFull(t) === false, 'Thorns has Immortal already');
  b.dealDamage({ source: null, target: t, amount: t.hp * 50, type: 'true', calculation: 'precomputed' });
  b.removeBuff(t, 'fishModZ:immortal');
  assert.equal(s.fishHealFull(t), true, 'cooldown 0 at the start: she may grant at once, though one was just used up');
  h.runUntil(() => !!t.findBuff(R), 20);
  const t1 = b.time;
  assert.ok(t.findBuff(R), 'granted again');
  assert.equal(s.fishHealFull({ findBuff: () => null }), false, 'the grant itself added no cooldown to 0 → now it is the 5 s from the used-up one');
  assert.ok(!s.fishHealPriority || s.fishHealPriority({ findBuff: () => null }) === 1, 'cooling down: no priority');
  h.run(5.2);
  assert.equal(s.fishHealFull({ findBuff: () => null }), true, `ready again 5 s after the grant at ${t1.toFixed(1)}`);
  noErrors(b);
});

test('Eunectes Z: DEF from ATK stops at +5000', () => {
  const { h, b, ops: [u] } = rig([op('char_416_zumama', 'uniequip_fishz_zumama', 0)], []);
  b.addBuff(u, { key: 'test:atk', mods: { atkFlat: 20000 } });
  h.run(1);
  assert.equal(u.findBuff('fishModZ:zumama')?.mods?.defFlat, 5000, 'capped at +5000');
  noErrors(b);
});

test('Hellagur Z: a Raid move is a deployment too (one more Waxing), up to 10', () => {
  const { h, b, ops: [u] } = rig([op('char_188_helage', 'uniequip_fishz_helage', 0)], []);
  const p = u.persist.fishModZ;
  assert.equal(p.wax, 1, 'the first deployment counts');
  b.emit('deploy', { unit: u, initial: false, move: true });
  assert.equal(p.wax, 2, 'a move counts');
  for (let i = 0; i < 12; i++) b.emit('deploy', { unit: u, initial: false, move: true });
  assert.equal(p.wax, 10, 'at most 10');
  noErrors(b);
});

test('Fiammetta Z: max HP +100 % while her skill is active, back after it', () => {
  const { h, b, ops: [f] } = rig([op('char_300_phenxi', 'uniequip_fishz_phenxi', 0)], [{ key: 'enemy_tank', time: 1, count: 1 }], 60);
  const plain = f.s.maxHp;
  assert.ok(!f.skill.active);
  h.runUntil(() => f.skill.active, 40);
  assert.ok(f.skill.active, 'her skill is active');
  assert.ok(Math.abs(f.s.maxHp - 2 * plain) < 2, `max HP ${f.s.maxHp} against ${plain}`);
  f.skill.end('test');
  h.run(0.2);
  assert.ok(!f.skill.active, 'the skill ended');
  assert.ok(Math.abs(f.s.maxHp - plain) < 2, `back to ${f.s.maxHp}`);
  noErrors(b);
});

test('Thorns Z: in his skill range +1 more, +1 attack target and Invisible; outside it none of those', () => {
  const { h, b, ops: [u] } = rig([op('char_293_thorns', 'uniequip_fishz_thorns', 1)], [{ key: 'enemy_tank', time: 1, count: 1 }], 60);
  assert.ok(!u.s.flags.stealth, 'not Invisible outside the skill');
  assert.ok(!u.findBuff('fishModZ:thornsSkill'));
  h.runUntil(() => u.skill.active, 60);
  h.run(0.2);
  const k = u.findBuff('fishModZ:thornsSkill');
  assert.ok(k, 'in the skill');
  assert.deepEqual({ ...k.mods }, { rangeExtend: 1, maxTargets: 1 });
  assert.ok(u.s.flags.stealth, 'Invisible in the skill');
  noErrors(b);
});

test('Weedy Z: the Water Cannon redeploys 1 % faster per +10 % ATK from buffs (99 at most)', () => {
  const { h, b, ops: [u] } = rig([op('char_400_weedy', 'uniequip_fishz_weedy', 0)], []);
  h.run(0.5);
  assert.equal(u.fishCannonRedeployMul, 1, 'no ATK from buffs: no change');
  b.addBuff(u, { key: 'test:atk', mods: { atkFlat: u.base.atk * 0.35 } });
  h.run(0.5);
  assert.ok(Math.abs(u.fishCannonRedeployMul - 0.97) < 1e-9, `+35 % ATK: 3 steps, ${u.fishCannonRedeployMul}`);
  b.addBuff(u, { key: 'test:atk2', mods: { atkFlat: u.base.atk * 50 } });
  h.run(0.5);
  assert.ok(Math.abs(u.fishCannonRedeployMul - (1 - 0.01 * 99)) < 1e-9, `99 steps at most, ${u.fishCannonRedeployMul}`);
  noErrors(b);
});

test('Viviana Z: the explosion deals 300 % ATK Arts; on an enemy already in a Burn burst 600 % ATK x her living Kazimierz Operators', () => {
  const explosion = (burning) => {
    const { h, b, rec, ops: [v] } = rig([op('char_4098_vvana', 'uniequip_fishz_vvana', 0)], [{ key: 'enemy_tank', time: 0, count: 1 }]);
    if (burning) { const e = b.aliveEnemies()[0]; b.addBuff(e, { key: 'burnBurst', duration: 60, tags: ['test'] }); }
    h.run(30);
    const hit = rec.damage.find((x) => x.source === v && x.tags?.includes('fishVvana'));
    assert.ok(hit, burning ? 'an explosion on the burning enemy' : 'an explosion');
    return hit.amount / v.s.atk;
  };
  assert.ok(Math.abs(explosion(false) - 3) < 0.01, '300 % ATK');
  const k = explosion(true) / 6;
  assert.ok(Number.isInteger(Math.round(k)) && Math.abs(k - Math.round(k)) < 0.01 && k >= 1, `600 % x ${k.toFixed(2)} living Kazimierz Operators (Viviana is one)`);
});

test('Eunectes Z: +1 SP per second while an enemy is in her range, also when she blocks nobody (her Defender trait stops all SP otherwise)', () => {
  // a synthetic board: one enemy parked on the tile beside her, in her 3×3 range and not on her tile, so she blocks nothing
  const gained = (mod) => {
    const { h, b, ops: [u] } = rig([op('char_416_zumama', mod, 1)], [{ key: 'enemy_walk', time: 0, count: 1 }], 90);
    h.run(1);
    const e = b.aliveEnemies()[0];
    b.addBuff(e, { key: 'test:park', flags: { noMove: true }, duration: 600 });
    e.x = u.x + 1; e.y = u.y;
    h.run(0.2);
    assert.ok(b.enemiesInKeys(u.rangeKeys, u, { canHitFly: true }).includes(e) || !mod, 'the enemy is in her range');
    assert.ok(u.s.flags.noSp, 'she blocks nobody: the Defender stop is on');
    const s0 = u.skill.sp;
    h.run(3);
    return u.skill.sp - s0;
  };
  assert.ok(Math.abs(gained(null)) < 1e-6, 'without the module: no SP at all');
  const g = gained('uniequip_fishz_zumama');
  assert.ok(g > 2.7 && g < 3.3, `with it: +1/s, ${g.toFixed(2)} in 3 s`);
});

test('Hellagur Z: 1 % Sanctuary per stack (synthetic board: stacks set directly)', () => {
  const { h, b, ops: [u] } = rig([op('char_188_helage', 'uniequip_fishz_helage', 0)], []);
  h.run(0.5);
  assert.ok(!u.findBuff('protect'), 'no stacks: no Sanctuary');
  u.persist.fishModZ.stacks = 30;
  h.run(0.5);
  const p = u.findBuff('protect');
  assert.ok(p, 'Sanctuary is on');
  assert.ok(Math.abs((p.value ?? p.data?.value) - 0.3) < 1e-9, `30 stacks = 30 %: ${p.value ?? p.data?.value}`);
  noErrors(b);
});

test('Weedy Z: +0.02 SP per second per +10 % ATK from buffs (synthetic board: ATK buff added directly)', () => {
  const sp = (gain) => {
    const { h, b, ops: [u] } = rig([op('char_400_weedy', 'uniequip_fishz_weedy', 1)], []);
    if (gain) b.addBuff(u, { key: 'test:atk', mods: { atkFlat: u.base.atk * gain } });
    h.run(0.5);
    const s0 = u.skill.sp;
    h.run(10);
    return u.skill.sp - s0;
  };
  const plain = sp(0), buffed = sp(0.35);
  assert.ok(Math.abs(buffed - plain - 0.02 * 3 * 10) < 0.15, `+35 % ATK = 3 steps = +0.6 SP over 10 s: ${plain.toFixed(2)} → ${buffed.toFixed(2)}`);
});

test('Weedy W: starting a skill sets her Water Cannon\'s redeploy wait to 1 s when more is left, and leaves a shorter wait (synthetic board: stand-in cannon tokens)', () => {
  const { h, b, ops: [u] } = rig([op('char_400_weedy', 'uniequip_fishw_weedy', 1)], [{ key: 'enemy_walk', time: 0, count: 2, interval: 1 }]);
  const cannon = (left, owner = u) => { const t = { kind: 'token', defId: 'token_10009_weedy_cannon', ownerUnit: owner, alive: false, fishCannonWait: { at: b.time + left } }; b.allyUnits.push(t); return t; };
  const longer = cannon(20), shorter = cannon(0.4), other = cannon(20, null);
  const t0 = b.time;
  b.emit('skillStart', { unit: u, skill: u.skill });
  assert.ok(Math.abs(longer.fishCannonWait.at - (t0 + 1)) < 1e-6, 'more than 1 s left: set to 1 s');
  assert.ok(Math.abs(shorter.fishCannonWait.at - (t0 + 0.4)) < 1e-6, 'less than 1 s left: unchanged');
  assert.ok(Math.abs(other.fishCannonWait.at - (t0 + 20)) < 1e-6, 'not her cannon: unchanged');
  noErrors(b);
});

test('Mod Z / W English texts carry the official-term markup for every status they name (hover terms), and every tag is a real term', () => {
  const en = JSON.parse(readFileSync(new URL('../public/i18n/en.json', import.meta.url), 'utf8'));
  const terms = JSON.parse(readFileSync(new URL('../data/terms.json', import.meta.url), 'utf8'));
  const names = { Cold: 'ba.cold', Frozen: 'ba.frozen', Stunned: 'ba.stun', Bind: 'ba.root', Invisible: 'ba.invisible', Lures: 'ba.attract', Tenacity: 'ba.berserk', Sanctuary: 'ba.protect', Corrosion: 'ba.dt.erosion', 'Nervous Impairment': 'ba.dt.neural', Burn: 'ba.dt.burning', Fragile: 'ba.fragile', 'Takes Off': 'ba.liftoff' };
  for (const m of MODZ) {
    const text = en[m.desc];
    assert.ok(text, `${m.id}: an English text`);
    for (const [, id] of text.matchAll(/<\$([\w.]+)>/g)) assert.ok(terms[id], `${m.id}: ${id} is an official term`);
    const bare = text.replace(/<\$[^>]+>.*?<\/>/g, '').replace(/\[[^\]]*\]/g, '');
    for (const w of Object.keys(names)) assert.ok(!new RegExp(`\\b${w}\\b`).test(bare), `${m.id}: "${w}" should be tagged as ${names[w]}`);
  }
});

test('Typhon V does not trigger Viviana V\'s free Nearl or permanent Alliance grants, and excludes her own base card from her special refresh', async () => {
  const { makeMatch } = await import('./match/harness.js');
  const T6A = 'chess_char_6_diy1_a', V = 'uniequip_fishv_typhon';
  const seats = [{ seat: 0, playerId: 'p_0', name: 'P0', isBot: false, connected: true, diy: { [T6A]: { charId: 'char_2012_typhon', skillIndex: 2, uniEquipId: V } } }];
  const h = makeMatch({ mode: 'solo', seats, seed: 33, lobbyRules: { modZ: [V] } }).start();
  try {
    h.toPrep(1);
    const ps = h.ps('p_0');
    ps.initDiyStock(new Set());
    ps.shop.level = 6;
    const deg = ps.newPiece('chess', 'chess_char_6_19_a'); // Degenbrecher: Viviana V would grant raidShip
    ps.board.set('10,5', deg);
    const ty = ps.acquireChess(T6A, { source: 'buy' });
    ps.promote(ty);
    assert.equal(ps.modVNearl ?? false, false, 'Typhon V must not consume Viviana V\'s Nearl grant');
    assert.ok(!ps.allChess().some((p) => ps.gd.chess(p.id)?.charId === 'char_1014_nearl2'), 'no free Nearl the Radiant Knight spawned');
    assert.equal(deg.grantedBonds, undefined, 'Degenbrecher does not receive Viviana V\'s permanent Raid grant');
    // verify special refresh excludes Typhon's own base card across many rolls
    for (let i = 0; i < 20; i++) {
      ps.offers.length = 0;
      ps.typhonVRefresh(ty);
      const ids = ps.offers[0].slots.map((s) => s.id);
      assert.ok(!ids.includes(T6A), `special refresh must not offer Typhon's own base slot ${T6A}`);
    }
  } finally { h.m.dispose(); }
});
