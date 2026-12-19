// server/match/botPrtsWave.js — (fork) PRTS reads the coming wave (crew-docs/PRTS-playbook.md rows 6a and 6l): a
// read-only summary of the round's enemies for her layout candidates. It reads only what the bot already sees for its
// field model: the wave preview (`m.wave.spawns`, the list `fieldModel` traces) and the enemy records
// (`data/enemies.json`). Nothing is simulated here; the rehearsal still judges every layout.
// Pure ESM (browser Worker safe).

/** Per match: the summary of the last round asked for (one per round; the wave preview does not change in a prep). */
const memo = new WeakMap();

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * The death hazard of an enemy record: the area it leaves where it is knocked out, or null. Read from the record's
 * talent blackboard: 萨卡兹枯朽战士 / 组长 (`enemy_1267_nhpbr`, `_2`) 【污染秽蚀】 "被击倒时释放污染秽蚀，使周围我方持续损失
 * 生命", `PollutedDie.projectile_range` (tiles) and `PollutedDie.projectile_life_time` (s) (data/enemies.json `talents.bb`;
 * the sim's own reading: server/sim/content/enemies/archetypes.js `pollution`). The other death effects of the data name no
 * area: 烹泉's `DeadBoom` (duration and attack speed only) and the `DeadSpawn` / `DeathRattle` / `Summon` enemies, which
 * leave enemies, not ground; they are not hazards here.
 */
function deathHazard(rec) {
  const bb = rec?.talents?.bb || {};
  const radius = num(bb['PollutedDie.projectile_range']);
  if (!(radius > 0)) return null;
  return { radius, seconds: num(bb['PollutedDie.projectile_life_time']) };
}

/**
 * The round's enemies as the layout reads them, per enemy key (the wave preview's spawns, `tag: 'part'` left out like
 * fieldModel does):
 *   ranged   [{ key, reach, count }]  `applyWay` RANGED or ALL with a `stats.rangeRadius` above 0 (tiles): it hits allies
 *                                     at that distance (萨卡兹枯朽战车 2.2, 萨卡兹王庭军精锐术师 2.5)
 *   hazards  [{ key, radius, seconds, count }]  deathHazard
 *   flying   [{ key, count }]          `stats.motion` FLY
 *   armour   [{ key, def, res, count }] every enemy's DEF / RES (the record's stats), highest DEF first
 * `reach` / `hazardRadius`: the largest of each (0 when none); `groundReach` / `flyReach`: ranged reach by motion.
 * A round without a wave preview (a boss round) reads as empty.
 */
export function prtsWaveSummary(m, ps = null) {
  const wave = m?.wave;
  const spawns = Array.isArray(wave?.spawns) ? wave.spawns : [];
  const key = `${m?.round}|${wave ? wave.templateId : 'none'}|${spawns.map((s) => `${s?.enemyKey}:${s?.count}:${s?.tag || ''}`).join(',')}`;
  const hit = m && memo.get(m);
  if (hit && hit.key === key) return hit.value;
  const gd = ps?.gd || m?.gd;
  const per = new Map();
  for (const s of spawns) {
    if (!s || s.tag === 'part' || typeof s.enemyKey !== 'string') continue;
    const e = gd?.enemy?.(s.enemyKey);
    if (!e) continue;
    const a = per.get(s.enemyKey) || { rec: e, count: 0 };
    a.count += Math.max(1, Math.floor(num(s.count)) || 1);
    per.set(s.enemyKey, a);
  }
  const ranged = [];
  const hazards = [];
  const flying = [];
  const armour = [];
  let groundReach = 0;
  let flyReach = 0;
  for (const [k, { rec, count }] of per) {
    const st = rec.stats || {};
    const fly = st.motion === 'FLY' || rec.isFlyEnemy === true;
    const reach = num(st.rangeRadius);
    if ((rec.applyWay === 'RANGED' || rec.applyWay === 'ALL') && reach > 0) {
      ranged.push({ key: k, reach, count, fly });
      if (fly) flyReach = Math.max(flyReach, reach);
      else groundReach = Math.max(groundReach, reach);
    }
    const hz = deathHazard(rec);
    if (hz) hazards.push({ key: k, ...hz, count });
    if (fly) flying.push({ key: k, count });
    armour.push({ key: k, def: num(st.def), res: num(st.res), count });
  }
  armour.sort((a, b) => b.def - a.def || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const value = Object.freeze({
    ranged, hazards, flying, armour,
    reach: Math.max(groundReach, flyReach), groundReach, flyReach,
    hazardRadius: hazards.reduce((x, h) => Math.max(x, h.radius), 0),
  });
  if (m) memo.set(m, { key, value });
  return value;
}
