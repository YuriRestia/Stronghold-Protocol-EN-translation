// server/match/botPrtsUnitProfile.js — (fork) PRTS measures what one of her own operators is worth on a board: a
// two-layer profile, regenerable from data + sim with no manual edits, never its tier or class name (the same idea as
// botPrtsWave.js prtsEnemyTraits for enemies, and botPrtsProbe.js for buy choices). tools/prts-unit-profiles.mjs
// writes the whole pool into a table; live, a profile costs a few probe battles (changes/bot-prts.md).
//
// Layer 1, "how it works" (`mech`): mechanics read from the operator's own record by id (data/chess.json, or the 自选
// slot's composed def: simdata getChess(slot, { diy })) — subclass, attack kind, damage type, block count, range tiles,
// anti-air, target priority, its summons, its skill's SP data — and the facts its official trait / skill / talent text
// states (TRAIT_FACTS, STATED_CONDITIONS, DEPENDS_ON: read the way botPrtsWave.js TEXT_CLASSES reads enemy handbook
// lines), plus the mechanics only the sim shows (`seen`): its skill ran, it attacked at range while blocking nothing, it
// healed allies, it put a status on an enemy, it moved an enemy (Battle.displace), it gave other allies buffs or
// shields, it brought summons.
// Layer 2, "how strong it is": the measured numbers of the probe battles below.
//
// Where every number comes from:
//   * the stage: the data's reference stage (the active stage with the highest `weight`, then id; data/stages.json), its
//     own ground path (`groundPathsWithDevices`) from the round lane's gate to the objective, its deploy map; no stage
//     devices (its crates and its timed 寒冷 are the stage's, not the operator's);
//   * the pressure: the round band's own wave template (gd.roundCfg(r).template, data/waves.json) — its literal
//     placeholder enemies, the template's standard set — on ONE lane: the template's ground gate with the most enemies,
//     at the round's scale (gd.enemyScale, waves.js roundMods); the hold ladder multiplies the enemies' HP and ATK by
//     HOLD_STEPS; its most common flyer flies the same tiles;
//   * the operator: the real sim (Match.newBattle with `preview`), its kit live as in a match: SP gain, automatic casts,
//     the skill and module the record's default loadout plays (a bot's seat fields every operator that way, PlayerState
//     header "every operator of a bot is 潜能 6, 精英2 Lv.60"); the elite (`_b`) record for an elite;
//   * the window: at least two full skill cycles from the record's skill data (initSp → spCost at its SP rate, plus the
//     duration, twice), never under WINDOW_MIN nor over WINDOW_MAX (bot tuning).
//
// Probes (each one battle):
//   * "solo" ladder (self-sufficiency): the operator alone on the lane's block point, its kit live, the lane's enemies
//     killable, at HOLD_STEPS × the lane's HP and ATK, one step after the other until it falls or lets an enemy past.
//     Read per step: when it fell, leaks, blocked enemy-seconds, HP at the end; the highest step held. It rewards kill
//     speed and self-healing: "can it solo the lane", not "is it a wall".
//   * "supported" ladder (the hold): the operator on the block point with the standard pair behind it — the median
//     healer and the median back-line dealer of the measured table (prtsProfileContext), the same for every operator —
//     on the same ladder. Read per step: when it fell, leaks, blocked enemy-seconds, damage absorbed, enemy attacks that
//     reached the pair. `holds` comes from this one.
//   * "deal": an invulnerable, disarmed, silenced wall (the standard blocker) on the block point; the operator on its best
//     tile, hittable but never falling (keepStanding: hits land as in play, so damage-taken effects, hurt-SP and
//     when-hit skills run; a lethal hit is stopped at 1 HP by the sim's `fatal` hook and its HP is set back to full after
//     every tick — a plain write, no heal event); the lane's enemies (ground and air) at DEAL_HP_MUL × HP so nobody dies
//     and no damage is lost to overkill. Read: HP removed per damage type, per summon, from flyers, during and outside its
//     skill; every hit recomputed against DEF / RES grids with the sim's own formula; the target's state at each hit (a
//     status, an element burst) and who put it there; control time it put on enemies; element build-up and bursts;
//     enemies moved; hits it took. Run in two positions for one that can block: behind the wall, not blocking, its
//     blocked enemies in range; and on the lane in front of it, blocking. The dummies give the DEF / RES shape and the
//     conditions only: immortal enemies pile up at the wall all window (an area hit lands on a crowd no lane keeps), a
//     percent-of-HP hit reads ×DEAL_HP_MUL, and nothing dies, so kill-triggered kits never run.
//   * "lane" (the damage numbers and the position): the same tiles at the band's real HP, the lane's enemies dying and
//     arriving at the band's own spawn times; HP actually removed (overkill is not counted), knock-outs, counted leaks,
//     the enemies in its range (mean, max). Run in every position the deal probe ran (`laneBehind`, `laneFront`): the
//     one with the most plain-target damage is the profile's position and its lane; a dealer whose real-HP damage behind
//     is SHELTER_RATIO × its real-HP damage blocking is one to shelter (`position`; the dummies' numbers stay beside them
//     as `dummyDps`). Once more at LANE_TOP_STEP × HP in that position (`laneTop`, the uncapped rank). `hpCheck`: per
//     damage type the mean amount per hit on the dummies against the lane's — a type whose amount moved with the
//     target's HP is HP-scaled whatever its type — and the factor the dummy's grids are read at (prtsDamageVs).
//   * "single": the same tile, the lane's highest-HP enemy (data maxHp) alone at the band's real HP, a fresh copy
//     where it fell each time it is knocked out (at most SINGLE_KILLS_MAX): HP removed per second in and out of its
//     skill, knock-outs, the first one's time (percent-of-HP, execute thresholds and ramps act as in play); its hits on
//     DEF / RES grids, read against the band's plain / high-DEF / high-RES targets (`stVs`, prtsDamageVs).
//   * "boss" (the last band only, phase 2): per leader of data/bosses.json, the real boss fight of the data's hardest
//     co-op mode (bossSetup: the template of `templates[mode]`, built by waves.js buildBossWave as the match builds it,
//     escorts and parts included; the stage's boss half, `field: 'bossL'`; the pool of one seat, finalAssault.js
//     bossPoolHp, never multiplied), the standard wall on the escorts' lane, the operator on the tile kind of its
//     position, hittable but never falling. Read over BOSS_SECONDS: HP removed from the leader (in and out of its
//     skill), from its parts and from the escorts apart, the share of the pool removed, the statuses it put on the
//     leader (uptime) and the ones the leader refused, element build-up on it, casts, and its direct hits' armour ratio
//     (damage done / the same hits on the leader's plain DEF / RES). The damage ranks read only the benchmark leaders
//     (bossBenchmarks: the data's plain physical and arts dealers fight each leader once per data source; a leader
//     whose mechanics leave under BOSS_TAKEN_MIN of what its armour alone leaves is kept as a row, out of the ranks).
//   * "summons' hold" (only for an operator that fielded a summon in its lane run): the lane run again with no wall,
//     the operator in its position, hittable but never falling, its summons the only thing in the lane. Read in both
//     runs: enemy-seconds its summons blocked, most summons up at once, summons knocked out, leaks, the seconds the lane
//     held with no leak; `holdsBySummons` against the standard blocker alone in the same lane (summonHoldRef).
//   A hit counts in its skill while the skill runs or when the sim marks it as skill damage (`isSkill`: an instant cast,
//   the attack it charges, a counter it triggers).
//   * "answers": alone, invulnerable, no wall, against one enemy per wave trait (stealth, unblockable, flyer; keys of
//     botPrtsWave.js prtsEnemyTraits): damage to each, damage through stealth, 反隐 it applies (`answers`).
//   * "supplied deal" (only for an operator whose damage depends on a condition it does not create alone): the same with
//     a standard supplier of that condition fielded beside it (chooseSupplier: by data text, then verified to supply it).
//   * "support": the standard blocker (kit live, NOT protected) on the block point at the first ladder step the blocker
//     alone does not hold, PATIENTS more copies of it (disarmed, silenced, losing PATIENT_DRAIN of their HP per second,
//     never below 1) on the tiles in the operator's range, the operator beside them; and the same without the operator.
//     Read: effective healing on allies (actual HP restored — hook `hpChanged`, which a full-HP heal never fires, so no
//     overheal), per summon, allies reached, the blocker's time standing with and without it, buff-seconds and shields
//     it gave other allies.
// Jobs (0..1) are derived in prtsUnitJobs; the board's totals and its short job in prtsBoardNeeds. Nothing here decides a
// buy, a reward or a lineup yet.
// Pure ESM (browser Worker safe): no Node built-ins, no Math.random; a match without `newBattle` yields no profile.

import { TICK } from '../sim/constants.js';
import { mitigate } from '../sim/attack.js';
import { GEO } from '../../shared/constants.js';
import { FIELD, boardTileOf, buildDeployMap, canPlace, inField, positionClass, tileKey } from './board.js';
import { enemyStealthed } from '../sim/targeting.js';
import { rangeTiles } from './bot.js';
import { buildBossWave, leftFirstRoute, roundMods } from './waves.js';
import { bossPoolHp, SharedBossPool } from './finalAssault.js';
import { prtsEnemyTraits, prtsWaveRoutes } from './botPrtsWave.js';

/**
 * Version of the measurement: raise it whenever a probe, a constant or a derived number changes, so a precomputed table
 * (tools/prts-unit-profiles.mjs) built with an older one reads as stale (test/match/bot-prts-unit-table.test.js).
 */
// 7: the table also holds PRTS's own custom (自选) picks, every skill (prtsDiyKey rows; tools/prts-unit-profiles.mjs)
// 8: damage from real-HP lane readings (kills, leaks, crowd), a single-target reading, the HP check on every damage
//    type, instant skills' damage counted in skill, uncapped rank numbers, the 起飞 share (seen.groundEvades)
// 9: the position from real-HP lane runs, the operator hittable but never falling, the behind tile covers where the
//    wall's blocked enemies stand, the single target read on DEF / RES grids, the boss probe (last band)
// 10: the hold of a summoner's summons (`holdsBySummons`: a no-wall lane run for units that field a summon), the boss
//    damage ranks over the benchmark leaders only (bossBenchmarks: a leader whose mechanics take damage off stays a row)
// 11: columns added, nothing measured differently: the skill's cycle in the damage reading (`skillCycle`: kind, SP cost,
//    charges, seconds per cast, SP rate, attack rate; botPrtsSkillUptime.js) and the heal in / out of skill
export const PRTS_UNIT_PROFILE_VERSION = 11;

/**
 * The oldest table version this module still reads: every version since only added columns, so an older table's rows
 * hold the same numbers and lack the new cells (each reader of a new cell falls back to its reading without it). Raise
 * it to PRTS_UNIT_PROFILE_VERSION whenever a version changes a probe, a constant or a derived number.
 */
export const PRTS_UNIT_PROFILE_READS_FROM = 10;

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * The sim's base damage of one instance against target stats `ts` (attack/calculation.js calculateBaseDamage, rebuilt
 * on the public `mitigate` of sim/attack.js: the instance's and the source's DEF / RES penetration, then its own
 * multiplier and the source's dealt multipliers; 'resolved' damage as stated). Target-side taken multipliers are left
 * out: a standard target has none.
 */
function calculateBaseDamage(dmg, type, ts, ss, target) {
  let final = dmg.calculation === 'resolved' ? dmg.amount : mitigate(dmg.amount, type, ts, {
    defIgnorePct: num(dmg.defIgnorePct) + (ss ? num(ss.defIgnorePct) : 0),
    defIgnoreFlat: num(dmg.defIgnoreFlat) + (ss ? num(ss.defIgnoreFlat) : 0),
    resIgnorePct: num(dmg.resIgnorePct) + (ss ? num(ss.resIgnorePct) : 0),
    resIgnoreFlat: num(dmg.resIgnoreFlat) + (ss ? num(ss.resIgnoreFlat) : 0),
    elementalRes: type === 'elemental' ? num(target?.def?.epDamageResistance) : 0,
  });
  let mul = Number.isFinite(dmg.mul) ? dmg.mul : 1;
  if (ss && dmg.calculation !== 'resolved') {
    mul *= num(ss.dmgDealtMul ?? 1) * (type === 'phys' ? num(ss.physDealtMul ?? 1) : type === 'arts' ? num(ss.artsDealtMul ?? 1) : 1);
  }
  final *= mul;
  return final > 0 && Number.isFinite(final) ? final : 0;
}

const clamp01 = (x) => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));

/**
 * Round bands a profile is measured for: [first, last]. Bot tuning: the normal rounds of the data's modes are 1-13 (14+
 * are boss rounds and take the last band); the edges follow the scale steps of gd.enemyScale (1-3, 4-7, 8-10, 11-13).
 */
export const PRTS_PROFILE_BANDS = Object.freeze([[1, 3], [4, 7], [8, 10], [11, 13]]);
/**
 * The pressure ladder of the solo and the supported hold: multipliers on the lane enemies' HP and ATK (on top of the
 * round's scale). Bot tuning: step 1 is the band's own lane, the steps below it separate the units no band lane leaves
 * standing; 6 × is past what any round 13 lane sends (gd.enemyScale grows 0.75 → 1.87 HP over rounds 1-13).
 */
export const HOLD_STEPS = Object.freeze([0.5, 0.75, 1, 1.5, 2, 3, 4, 6]);
/**
 * Probe window bounds in game seconds (bot tuning). The lead's note puts typical normal-round clears at about 30-70 s in
 * rounds 1-10 [unverified: no sweep summary with clear times was found]; the window is two skill cycles inside them.
 */
const WINDOW_MIN = 30;
const WINDOW_MAX = 75;
/**
 * The supported hold's probe length, the same for every operator and the reference (bot tuning: WINDOW_MAX, which holds
 * two skill cycles of every operator by construction of windowOf).
 */
const SUPPORT_SECONDS = 75;
/** Windows are rounded up to this step so the blocker baselines are shared (bot tuning). */
const WINDOW_STEP = 5;
/** HP factor of the deal probe's enemies (bot tuning: nobody dies, no damage lost to overkill). */
const DEAL_HP_MUL = 1000;
/** Speed factor of the deal probe's flyers (bot tuning: they stay in reach a while). */
const AIR_SPEED_MUL = 0.5;
/** Flyers in the deal probe (bot tuning). */
const AIR_COUNT = 2;
/** The hold probe's block point: this lane tile from the gate (bot tuning, as botPrtsWave.js PROBE_ALLY_INDEX). */
const HOLD_INDEX = 3;
/** The deal / support probes' blocker stands here on the lane (bot tuning: lane in front of it for a melee dealer). */
const WALL_INDEX = 4;
/** Hurt allies of the support probe besides the blocker, and the share of their HP they lose per second (bot tuning). */
const PATIENTS = 2;
const PATIENT_DRAIN = 0.02;
/** Supplier candidates tried per condition at most (bot tuning). */
const SUPPLY_TRIES = 3;
/** Conditions measured with a supplier per operator at most (bot tuning). */
const SUPPLY_MAX = 2;
/**
 * A damage dealer to shelter: its damage behind a blocker is at least this many times its damage blocking (bot tuning).
 */
const SHELTER_RATIO = 1.5;
/**
 * A damage type counts as HP-scaled when its mean amount per hit on the ×DEAL_HP_MUL dummies is over this many times its
 * mean amount per hit at the band's real HP (bot tuning: damage computed from the target's HP; the pile of immortal
 * dummies changes how many hits land, not what one hit deals).
 */
const HP_SCALED_RATIO = 2;
/**
 * The lane reading's uncapped twin runs at the top hold step's enemy HP (HOLD_STEPS: "past what any round 13 lane
 * sends"), so a dealer that clears the band's own lane still shows how much more it could remove.
 */
const LANE_TOP_STEP = HOLD_STEPS[HOLD_STEPS.length - 1];
/**
 * The single-target reference (bot tuning): removing the single target's real HP once in this many seconds is a
 * single-target score of 1 (WINDOW_MIN, the shortest probe window).
 */
const SINGLE_KILL_SECONDS = WINDOW_MIN;
/** Fresh copies of the single target per probe at most (bot tuning: bounds the spawns). */
const SINGLE_KILLS_MAX = 64;
/**
 * The boss probe's length in game seconds, the same for every operator and leader so the shares of the pool compare
 * (bot tuning: WINDOW_MAX, two skill cycles of every operator by construction of windowOf; the real fight's visible
 * countdown is longer, levelMaxPlayTime 120 real s).
 */
const BOSS_SECONDS = WINDOW_MAX;
/**
 * Seats the boss probe's pool counts: one, the operator's own (finalAssault.js bossPoolHp: bloodPoint[difficulty] × the
 * players alive, `perPlayer`), so the pool is the table value of one player, never multiplied.
 */
const BOSS_SEATS = 1;
/**
 * A leader is a damage benchmark when the reference dealers' direct hits on it did at least this share of what its plain
 * DEF / RES alone leaves (bossBenchmarks; the lower of the two references). Bot tuning: half, between the measured
 * ratios of the version 10 data — 0.79 to 1.06 for nine leaders, 0.23 for the hidden-core 铳 (its ×0.2 while its
 * springs live) [src: I:/ClaudeCrew/work/lead-prts/sum12/bench3.log]; a mechanic that takes half the damage off or more.
 */
const BOSS_TAKEN_MIN = 0.5;
/** Damage types a leader's armour reading compares (SIM.md §4: DEF takes off 'phys', RES 'arts', 'true' passes both). */
const PLAIN_TYPES = new Set(['phys', 'arts', 'true']);
/** Summons counted per probe at most (bot tuning: bounds the set). */
const SUMMONS_SEEN_MAX = 256;
/** Speed factor of the answers probe's enemies (bot tuning: they stay in reach a while). */
const ANSWER_SPEED_MUL = 0.5;
/**
 * A trait of the coming wave counts as answered at this board total of its answer scores (bot tuning). Exported: the
 * spending plan's wave-trait needs (botPrtsEconomy.js prtsBoardNeedGrades) grade against the same line.
 */
export const ANSWERED_AT = 0.5;
/** Handbook text of an unblockable enemy (botPrtsWave.js TEXT_CLASSES `unblockable`). */
const UNBLOCKABLE_RE = /无法被阻挡|不可阻挡|无法阻挡/;
/** Fixed seed of every probe battle (bot tuning). */
const PROBE_SEED = 1;
/** Profiles kept per data source at most; past it the cache starts over (bounded memory, bot tuning). */
const CACHE_MAX = 2048;
/** Lane tiles in reach that count as full reach (bot tuning: a 3-3 sniper grid covers about 6 lane tiles). */
const REACH_FULL_TILES = 6;
/** Statuses that stop an enemy (SIM.md §3 catalogue: no move, no attack or no block); the rest of a status counts half. */
const HARD_CONTROL = new Set(['stun', 'freeze', 'sleep', 'bind', 'levitate', 'fear']);
/** Statuses that slow an enemy (counted half in control). */
const SOFT_CONTROL = new Set(['slow', 'sluggish', 'cold', 'tremble']);
/**
 * DEF / RES grids every probe hit is recomputed on with the sim's own formula (attack/calculation.js
 * calculateBaseDamage: DEF subtracted with its 5 % floor, RES a percentage), so the damage against any target is read
 * off the grid (linear between points). Bot tuning: the steps; the data's normal and elite enemies sit inside them.
 */
const DEF_STEP = 50;
const DEF_MAX = 2000;
const RES_STEP = 5;
const RES_MAX = 100;
export const DEF_GRID = Object.freeze(Array.from({ length: DEF_MAX / DEF_STEP + 1 }, (_, i) => i * DEF_STEP));
export const RES_GRID = Object.freeze(Array.from({ length: RES_MAX / RES_STEP + 1 }, (_, i) => i * RES_STEP));
/** Percentiles of the band's enemy DEF / RES for the standard targets (bot tuning): plain = p50, high = p90. */
const P_PLAIN = 0.5;
const P_HIGH = 0.9;
/**
 * A hit on a target in state S that does this many times the mean unmitigated damage of its hits on targets in no state
 * marks the operator's damage as conditional on S (bot tuning); at least COND_MIN_HITS such hits.
 */
const COND_RATIO = 1.3;
const COND_MIN_HITS = 5;
/**
 * Conditions the official text names (word → condition key: a sim status, or `burst:<element>` — the element keys of
 * sim/constants.js ELEMENT and their official names).
 */
const STATED_CONDITIONS = Object.freeze([
  ['stun', /晕眩/], ['freeze', /冻结/], ['slow', /减速/], ['sluggish', /停顿/], ['bind', /束缚/], ['sleep', /沉睡|睡眠/],
  ['levitate', /浮空/], ['fragile', /脆弱/], ['cold', /寒冷/],
  ['burst:burn', /灼燃/], ['burst:neural', /神经/], ['burst:apoptosis', /凋亡/], ['burst:erosion', /侵蚀/], ['burst:necrosis', /坏死/],
]);
/**
 * The text says its damage DEPENDS on the condition, not that it causes it: the condition word followed, within the same
 * clause, by 的敌人 / 的目标 ("对晕眩的敌人", "攻击处于凋亡损伤爆发的目标"), or 若…则 / 时 after the word.
 */
const DEPENDS_ON = (re) => new RegExp(`(${re.source})[^，。；]{0,10}(的敌人|的目标|状态下|时[^，。；]{0,6}(伤害|攻击力))`);

/**
 * What a board needs per ground lane of the coming round, in job units (bot tuning): one reference-grade holder, the lane's enemy
 * HP flow removed once, half of the lane's healing demand covered, one lane's reach; plus one anti-air when the wave
 * has air. Control and support have no need: they add to the others. Exported as PRTS_JOB_NEED: the spending plan's
 * board needs (botPrtsEconomy.js prtsBoardNeedGrades) use the same per-lane needs.
 */
// holds: 0.5 is the reference blocker's own score (prtsUnitJobs divides by 2 x its blocked enemy-seconds), so a lane's
// holding need is one reference-grade holder; at 1 no measured unit could fill a lane and holding never read as enough.
const NEED = Object.freeze({ holds: 0.5, deals: 1, heals: 0.5, reaches: 1 });
export const PRTS_JOB_NEED = NEED;

/**
 * Trait facts the official trait text states (data/chess.json `trait.desc`; class → pattern). Read, never acted on by
 * name: they describe how it works, the measurements say how strong.
 */
const TRAIT_FACTS = Object.freeze([
  ['rangedWhenNotBlocking', /不阻挡敌人时.*远程|可以进行远程攻击/],
  ['cannotBeHealed', /无法被友方角色治疗|不成为其他角色的治疗目标/],
  ['healsByAttacking', /攻击敌人时.*治疗/],
  ['noAttack', /不攻击/],
  ['displaces', /位移|推|拉/],
  ['summons', /召唤|浮游单元|炼金单元/],
  ['hitsAllBlocked', /同时攻击阻挡的所有敌人/],
  ['areaDamage', /群体|范围内的所有敌人/],
  ['slowsOnHit', /停顿|减速/],
  // restores OTHER units' HP (the whole text, a "cannot be healed" clause taken out first: NOT_HEALED_RE)
  ['healsAllies', /(恢复|治疗|回复)[^。；|]{0,6}(友方|友军|队友|周围友)|(友方|友军)[^。；|]{0,10}(恢复|治疗)|为[^。；|]{0,12}(友方|干员)[^。；|]{0,4}治疗/],
  // restores its OWN HP only
  ['selfHeals', /(恢复|回复)自身|自身[^。；|]{0,8}(恢复|回复)[^。；|]{0,8}生命/],
  ['elemental', /元素(损伤|伤害)/],
  ['revealsStealth', /隐匿(效果)?失效/],
  ['givesShield', /护盾|屏障/],
  ['buffsAllies', /(友方|干员|单位)[^。；]{0,16}(攻击力|防御力|攻击速度|法术抗性|生命上限)\+/],
]);
/** Facts read from the whole official text (trait, skill, talents), not the trait line alone. */
const WHOLE_TEXT_FACTS = new Set(['elemental', 'revealsStealth', 'givesShield', 'buffsAllies', 'healsAllies', 'selfHeals']);
/** "Cannot be healed by allies" clauses, taken out before the heal facts are read (they name 治疗 but heal nobody). */
const NOT_HEALED_RE = /(无法被|不成为)[^，。；|]*治疗[^，。；|]*/g;

const DIRS = Object.freeze(['RIGHT', 'LEFT', 'UP', 'DOWN']);

// ---------------------------------------------------------------------------------------------------------------
// stage and pressure (data only)

const stageMemo = new WeakMap();

/** The data's reference stage: active, highest `weight`, then id (data/stages.json). */
function refStage(gd) {
  if (stageMemo.has(gd)) return stageMemo.get(gd);
  let best = null;
  for (const [id, st] of Object.entries(gd?.raw?.stages || {})) {
    if (!st || st.active !== true || !Array.isArray(st.rows)) continue;
    const w = num(st.weight);
    if (!best || w > best.w || (w === best.w && id < best.id)) best = { id, w, st };
  }
  const v = best ? { id: best.id, stage: best.st, map: buildDeployMap(best.st) } : null;
  stageMemo.set(gd, v);
  return v;
}

/** The stage's own-board tiles [[r, c]…] of the ground path start->end, the objective left out (botPrtsWave.js routeTiles). */
function laneTiles(stage, start, end) {
  const paths = stage.groundPathsWithDevices || stage.groundPaths || {};
  const path = paths[`${start[0]},${start[1]}->${end[0]},${end[1]}`];
  if (!Array.isArray(path)) return [];
  const own = path.filter(([r, c]) => r >= FIELD.r0 && r <= FIELD.r1 && c >= 0 && c <= FIELD.c1);
  if (own.length > 1) own.pop();
  return own.map(([r, c]) => [r, c]);
}

/** The round of band `bi` the probes play: the band's last round with a normal wave template, else its first. */
function bandRound(gd, bi) {
  const [lo, hi] = PRTS_PROFILE_BANDS[bi];
  for (let r = hi; r >= lo; r--) {
    const id = gd.roundCfg?.(r)?.template;
    if (typeof id === 'string' && gd.wave(id)?.kind === 'normal') return r;
  }
  return lo;
}

/** Index of the band of `round` (rounds past the last band take the last). */
export function prtsProfileBand(round) {
  const r = Math.max(1, Math.floor(num(round)) || 1);
  for (let i = 0; i < PRTS_PROFILE_BANDS.length; i++) if (r <= PRTS_PROFILE_BANDS[i][1]) return i;
  return PRTS_PROFILE_BANDS.length - 1;
}

const pressureMemo = new WeakMap();

/**
 * One lane's pressure of band `bi` (header): { round, stageId, gate, end, tiles, spawns: [{ time, key, count, interval }],
 * flyKey, mods } or null (no template, no stage path). Spawns are cut to a window by `windowSpawns`.
 */
function bandPressure(gd, bi) {
  let memo = pressureMemo.get(gd);
  if (!memo) {
    memo = new Map();
    pressureMemo.set(gd, memo);
  }
  if (memo.has(bi)) return memo.get(bi);
  const ref = refStage(gd);
  const round = bandRound(gd, bi);
  const tpl = gd.wave(gd.roundCfg?.(round)?.template);
  let v = null;
  if (ref && tpl && Array.isArray(tpl.routes) && Array.isArray(tpl.spawns)) {
    const mods = roundMods(gd.enemyScale(round));
    const gates = new Map();
    const fly = new Map();
    for (const s of tpl.spawns) {
      const rt = tpl.routes[s?.routeIndex ?? 0];
      if (!rt || !gd.enemy(s.key)) continue;
      const n = Math.max(1, num(s.count));
      if (rt.motion === 'FLY') {
        fly.set(s.key, (fly.get(s.key) || 0) + n);
        continue;
      }
      const k = `${rt.start}->${rt.end}`;
      const g = gates.get(k) || { k, start: rt.start, end: rt.end, n: 0, list: [] };
      g.n += n;
      g.list.push({ time: num(s.time), key: s.key, count: n, interval: num(s.interval) });
      gates.set(k, g);
    }
    const lane = [...gates.values()].sort((a, b) => b.n - a.n || (a.k < b.k ? -1 : 1))[0];
    const tiles = lane ? laneTiles(ref.stage, lane.start, lane.end) : [];
    if (lane && tiles.length > WALL_INDEX + 1) {
      const flyKey = [...fly.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? null;
      v = { round, stageId: ref.id, gate: lane.start, end: lane.end, tiles, spawns: lane.list, flyKey, mods };
    }
  }
  memo.set(bi, v);
  return v;
}

/**
 * The lane's ground spawns inside `seconds` at ladder step `step` (HP and ATK × step), their first spawn time and the
 * step-1 scaled HP per second (data maxHp × hpMul).
 */
function windowSpawns(gd, p, seconds, step = 1) {
  const list = p.spawns.filter((s) => s.time < seconds);
  const mods = { ...p.mods, hpMul: num(p.mods.hpMul || 1) * step, atkMul: num(p.mods.atkMul || 1) * step };
  const ground = list.map((s) => ({ time: s.time, enemyKey: s.key, routeIndex: 0, count: s.count, interval: s.interval, mods }));
  const t0 = list.reduce((t, s) => Math.min(t, s.time), Infinity);
  const hp = list.reduce((n, s) => n + num(gd.enemy(s.key)?.stats?.maxHp) * num(p.mods.hpMul || 1) * s.count, 0);
  return { ground, t0: Number.isFinite(t0) ? t0 : 0, hpFlow: hp / seconds };
}

/** The probe routes: the lane on the ground, and the same tiles flown. */
function probeRoutes(p) {
  return [
    { motion: 'WALK', start: p.gate, end: p.end, checkpoints: [] },
    { motion: 'FLY', start: p.gate, end: p.end, checkpoints: p.tiles.slice(1) },
  ];
}

/**
 * The standard blocker / wall: the data's sturdiest defender (highest `stats.maxHp` of profession TANK, then id) whose
 * trait does not say it cannot be healed (TRAIT_FACTS cannotBeHealed) — a healer beside it must be able to heal it.
 */
const wallMemo = new WeakMap();
const factRe = (k) => TRAIT_FACTS.find(([x]) => x === k)[1];
const NO_HEAL_RE = factRe('cannotBeHealed');
export function prtsStandardBlocker(gd) {
  if (wallMemo.has(gd)) return wallMemo.get(gd);
  let best = null;
  for (const [id, r] of Object.entries(gd?.raw?.chess || {})) {
    if (!r || r.profession !== 'TANK' || r.isHidden || r.isGolden || NO_HEAL_RE.test(String(r.trait?.desc || ''))) continue;
    const hp = num(r.stats?.maxHp);
    if (!best || hp > best.hp || (hp === best.hp && id < best.id)) best = { id, hp };
  }
  const id = best ? best.id : null;
  wallMemo.set(gd, id);
  return id;
}

// ---------------------------------------------------------------------------------------------------------------
// the measurement context: the standard pair, the heal probe's blocker, condition suppliers

/** The median entry of `list` by `key` (lower median; ties by id): a standard unit, not the best. */
function medianBy(list, key) {
  const s = [...list].sort((a, b) => key(a) - key(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
}

const dataCtxMemo = new WeakMap();

/** Plain candidates of a role at least (fewer: the plainest available, flagged `fallback`). */
const PLAIN_MIN = 3;

/**
 * Pick a role's standard unit: the median by `key` of the candidates with no extra effect (`extras(x)` = how many it
 * has); with fewer than PLAIN_MIN of them, the median of those with the fewest extras (`fallback: true`, never silent).
 * `prefer` (a Set of ids): when some of the pool are in it, the median of those (`stable`: the same unit in every band,
 * prtsProfileContexts). `alt` = the pool's next unit after the chosen one by `key` (else the one before): the stand-in
 * when the operator measured IS the standard unit, and the second pair of the stability check.
 * { id, alt, plain (candidates with none), candidates, extras (of the chosen), fallback, stable }.
 */
function pickPlain(cands, extras, key, { prefer = null } = {}) {
  const scored = cands.map((x) => ({ x, e: extras(x) }));
  const plain = scored.filter((s) => s.e === 0);
  let pool = plain;
  let fallback = false;
  if (plain.length < PLAIN_MIN) {
    fallback = true;
    const least = scored.reduce((n, s) => Math.min(n, s.e), Infinity);
    pool = plain.length ? plain : scored.filter((s) => s.e === least);
  }
  const preferred = prefer ? pool.filter((s) => prefer.has(s.x.id)) : [];
  const from = preferred.length ? preferred : pool;
  const sorted = from.map((s) => ({ ...s.x, _e: s.e }))
    .sort((a, b) => key(a) - key(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (!sorted.length) return null;
  const i = Math.floor((sorted.length - 1) / 2);
  const pick = sorted[i];
  const alt = sorted[i + 1] ?? sorted[i - 1] ?? null;
  return { id: pick.id, alt: alt?.id ?? null, plain: plain.length, candidates: cands.length, extras: pick._e, fallback, stable: preferred.length > 0 };
}

/**
 * The context by data alone (no table yet: the generator's pass 1, a live profile without a table), with the same
 * plainness rule as prtsProfileContext read from the record's data (its official text facts and lists):
 *   dealer  = ordinary ranged single-target dealers: RANGED records of attack kind ranged, physical or arts, not TANK,
 *             blocking at most 1, no area damage (the areaDamage fact); extras: heals (healsAllies / healsByAttacking),
 *             states a status or condition (statedConditions, dependsOn, slowsOnHit, displaces), summons (data tokens or
 *             the summons fact), gives allies shields or stat gains (givesShield, buffsAllies), a target priority; the
 *             median by `stats.atk`;
 *   healer  = records that heal by attack kind; extras: states a status or condition, summons, gives shields or stat
 *             gains; median by `stats.atk`;
 *   blocker = TANK records that can be healed; extras: heals anyone (selfHeals / healsAllies), states a status or
 *             condition; the median by `stats.maxHp`; no suppliers (the text candidates are tried).
 */
export function prtsDataContext(gd) {
  return dataContext(gd);
}

/** The data's records as dataContext reads them ({ id, r, mech }) and its plainness counters. */
function contextRecords(gd) {
  const recs = Object.values(gd?.raw?.chess || {}).filter((r) => r && !r.isGolden && !r.isHidden && r.visible !== false && !r.isDiy)
    .map((r) => ({ id: r.chessId, r, mech: mechanicsOf(null, r) }));
  const f = (x) => x.mech.trait;
  const states = (x) => (x.mech.statedConditions.length ? 1 : 0) + (x.mech.dependsOn.length ? 1 : 0) + (f(x).slowsOnHit ? 1 : 0) + (f(x).displaces ? 1 : 0);
  const summons = (x) => (x.mech.summonIds.length || f(x).summons ? 1 : 0);
  const heals = (x) => (f(x).healsAllies || f(x).healsByAttacking ? 1 : 0);
  // gives allies something beyond healing (a shield, a stat gain: the text facts givesShield / buffsAllies)
  const gives = (x) => (f(x).givesShield || f(x).buffsAllies ? 1 : 0);
  return { recs, f, states, summons, heals, gives };
}

/** The plain dealer by data (dataContext `dealer`), of the damage types in `types`. */
function plainDealer(gd, types = ['phys', 'arts']) {
  const { recs, f, states, summons, heals, gives } = contextRecords(gd);
  return pickPlain(recs.filter((x) => x.r.position === 'RANGED' && x.r.attackKind === 'ranged' && types.includes(x.r.dmgType)
      && x.r.profession !== 'TANK' && num(x.r.stats?.blockCnt) <= 1 && !f(x).areaDamage),
    (x) => heals(x) + states(x) + summons(x) + gives(x) + (x.r.targetPriority ? 1 : 0), (x) => num(x.r.stats?.atk));
}

function dataContext(gd) {
  if (dataCtxMemo.has(gd)) return dataCtxMemo.get(gd);
  const { recs, f, states, summons, gives } = contextRecords(gd);
  const dealer = plainDealer(gd);
  const healer = pickPlain(recs.filter((x) => x.r.attackKind === 'heal'), (x) => states(x) + summons(x) + gives(x), (x) => num(x.r.stats?.atk));
  const blocker = pickPlain(recs.filter((x) => x.r.profession === 'TANK' && !f(x).cannotBeHealed && num(x.r.stats?.blockCnt) > 0),
    (x) => (f(x).selfHeals || f(x).healsAllies ? 1 : 0) + states(x), (x) => num(x.r.stats?.maxHp));
  const v = { source: 'data', healer: healer?.id ?? null, dealer: dealer?.id ?? null, blocker: blocker?.id ?? prtsStandardBlocker(gd), suppliers: {}, roles: { healer, dealer, blocker } };
  dataCtxMemo.set(gd, v);
  return v;
}

/**
 * A table's rows of one band and normal form as objects ({ col: value }). Custom-pick rows (id: a prtsDiyKey) are left
 * out: the reference pair, blocker and suppliers are fielded by chess id, which a custom key is not.
 */
function tableRows(table, band, { elite = false } = {}) {
  const cols = table?.cols || [];
  const ix = Object.fromEntries(cols.map((c, i) => [c, i]));
  return (table?.rows || [])
    .filter((r) => r[ix.band] === band && (elite || r[ix.elite] === 0) && !String(r[ix.id]).startsWith(DIY_KEY_PREFIX))
    .map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
}

/**
 * Typical shop level by round (bot tuning: the lead's sweep readings, about 2 at round 4, 3.7 at 7, 4.9 at 10, 5.4 at
 * 13 [unverified: no sweep file was read here]; level 1 at round 1; linear between): what a board fields by then.
 */
const SHOP_LEVEL_BY_ROUND = Object.freeze([[1, 1], [4, 2], [7, 3.7], [10, 4.9], [13, 5.4]]);
function shopLevel(round) {
  const pts = SHOP_LEVEL_BY_ROUND;
  if (round <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [r1, l1] = pts[i];
    const [r0, l0] = pts[i - 1];
    if (round <= r1) return l0 + ((l1 - l0) * (round - r0)) / (r1 - r0);
  }
  return pts[pts.length - 1][1];
}
/** Elite forms count as fielded by a band when their tier is at most the shop level minus this (bot tuning). */
const ELITE_TIER_MARGIN = 2;
/** A reference unit within this share of the band's typical output fits (bot tuning, the lead's 30 %). */
const FIT_SHARE = 0.3;
/** Copies of a reference unit at most (bot tuning). */
const COPIES_MAX = 3;

/**
 * The measurement context of band `band` from a measured table (the generator's pass 1, or the shipped table): `source`
 * 'table', the standard units of each role — PLAIN ones, so the reference changes nothing but the role (pickPlain:
 * the median of the plain candidates; fewer than PLAIN_MIN: the plainest, `fallback`), all from measurements of the
 * band's normal-form rows:
 *   dealer   = ordinary ranged single-target dealers: rows whose best position is behind a blocker, that deal damage,
 *              with a ranged body (basePosition RANGED, attackKind ranged), not TANK, blocking at most 1, no area damage;
 *              extras: it healed allies (measured or text), it put any status on an enemy (supplies), summons, its damage
 *              depends on a condition (measured or stated), it gave allies buffs or shields (measured, or the text facts
 *              buffsAllies / givesShield), it has a target priority; median by plain-target damage;
 *   healer   = rows that healed allies; extras: it dealt damage, it put any status on an enemy, summons, buffs or shields
 *              (measured or text); median by heal/s;
 *   blocker  = TANK rows that block and can be healed; extras: it heals anyone, itself included (selfHeals /
 *              healsAllies, or measured healing), it put any status on an enemy; median by solo hold;
 *   suppliers = per condition (each status it put on enemies, `burst:<element>` per element it built up), the row with
 *              the most of it (then id).
 * `roles` records, per role, who was chosen, how many candidates and plain candidates there were, and the fallback.
 * A table that already carries `context[band]` (the generator writes the one it measured with) gives that one.
 */
export function prtsProfileContext(table, band) {
  if (table?.context?.[band]) return table.context[band];
  return prtsProfileContexts(table)[band] ?? null;
}

/** The plainness rules of the table context (prtsProfileContext header): per role, candidates, extras and the key. */
const has = (o) => !!o && Object.values(o).some((v) => num(v) > 0);
const tr = (x, k) => (x.traits || []).includes(k);
const rowSummons = (x) => (num(x.summons) > 0 || num(x.summonDps) > 0 || num(x.summonHps) > 0 ? 1 : 0);
const rowBuffs = (x) => (num(x.allyBuff) > 0 || tr(x, 'buffsAllies') || tr(x, 'givesShield') ? 1 : 0);
// any status, burst or element build-up it puts on enemies
const rowControl = (x) => (has(x.suppliesStatus) || has(x.suppliesElement) || num(x.bursts) > 0 ? 1 : 0);
const ROLE_RULES = Object.freeze({
  // ordinary ranged single-target dealers behind a blocker: a ranged body (data position RANGED, attack kind ranged),
  // not a defender (TANK) or anything that blocks more than 1, no area damage
  dealer: {
    cand: (x) => x.position === 'behind' && num(x.vsPlain) > 0 && x.basePosition === 'RANGED' && x.attackKind === 'ranged'
      && x.profession !== 'TANK' && num(x.blockCnt) <= 1 && !tr(x, 'areaDamage'),
    extras: (x) => (num(x.hps) > 0 || tr(x, 'healsAllies') || tr(x, 'healsByAttacking') ? 1 : 0) + rowControl(x) + rowSummons(x)
      + ((x.conditions || []).length || (x.dependsOn || []).length ? 1 : 0) + rowBuffs(x) + (x.targetPriority ? 1 : 0),
    key: (x) => num(x.vsPlain),
  },
  healer: {
    cand: (x) => num(x.hps) > 0,
    extras: (x) => (num(x.vsPlain) > 0 ? 1 : 0) + rowControl(x) + rowSummons(x) + rowBuffs(x),
    key: (x) => num(x.hps),
  },
  blocker: {
    cand: (x) => x.profession === 'TANK' && !tr(x, 'cannotBeHealed') && num(x.blockCnt) > 0,
    // and no element injury of its own (the elemental fact: a counter that builds up a burst on its attackers)
    // nor area damage / a ranged mode of a fortress body (areaDamage, rangedWhenNotBlocking): a plain wall
    extras: (x) => (tr(x, 'selfHeals') || tr(x, 'healsAllies') || num(x.hps) > 0 ? 1 : 0) + rowControl(x) + (tr(x, 'elemental') ? 1 : 0)
      + (tr(x, 'areaDamage') || tr(x, 'rangedWhenNotBlocking') ? 1 : 0),
    key: (x) => num(x.soloHeld) + num(x.soloHp),
  },
});

/**
 * The contexts of every band of a measured table ({ band: context }, prtsProfileContext). Stability across bands: per
 * role, the units that are plain candidates in EVERY band of the table are preferred; when there are any, the one at
 * their median by the role's key (each unit's mean over the bands) is the standard unit of every band (`stable`), so
 * hold numbers compare across bands. Otherwise each band takes its own median plain unit.
 */
export function prtsProfileContexts(table) {
  const ix = Object.fromEntries((table?.cols || []).map((c, i) => [c, i]));
  const bands = [...new Set((table?.rows || []).map((r) => r[ix.band]))].filter((b) => Number.isInteger(b)).sort((a, b) => a - b);
  const rowsOf = Object.fromEntries(bands.map((b) => [b, tableRows(table, b)]));
  const stableIds = {};
  for (const [role, rule] of Object.entries(ROLE_RULES)) {
    const plainSets = bands.map((b) => new Set(rowsOf[b].filter((x) => rule.cand(x) && rule.extras(x) === 0).map((x) => x.id)));
    const all = plainSets.length ? [...plainSets[0]].filter((id) => plainSets.every((s) => s.has(id))) : [];
    if (!all.length) continue;
    // the median of the always-plain units by their mean key over the bands
    const mean = (id) => bands.reduce((n, b) => n + rule.key(rowsOf[b].find((x) => x.id === id) || {}), 0) / bands.length;
    const m = medianBy(all.map((id) => ({ id })), (x) => mean(x.id));
    const sorted = all.map((id) => ({ id })).sort((a, b) => mean(a.id) - mean(b.id) || (a.id < b.id ? -1 : 1));
    const i = sorted.findIndex((x) => x.id === m.id);
    stableIds[role] = new Set([m.id, sorted[i + 1]?.id ?? sorted[i - 1]?.id].filter(Boolean));
  }
  const out = {};
  for (const b of bands) out[b] = contextOfRows(rowsOf[b], stableIds, tableRows(table, b, { elite: true }));
  return out;
}

/**
 * The reference unit of a role whose strength must fit the band (dealer, healer): plainness decides WHO may be it, the
 * band decides HOW STRONG. typical = the median `key` of every candidate of the role (plain or not) a board fields by
 * the band's round: tier ≤ the rounded shop level (shopLevel of the band's round), an elite form when its tier ≤ that
 * level − ELITE_TIER_MARGIN. Among the plain candidates (both forms, same reach) the one whose key is closest to
 * typical; when even it is off by more than FIT_SHARE, `copies` of it are fielded — round(typical / its key), 1 to
 * COPIES_MAX — rather than scaling the pressure: the lane stays the band's own and the reference stays plain (a ladder
 * scaled for a weak dealer would no longer be the band's pressure). Fewer than PLAIN_MIN plain candidates: `fallback`
 * (the plainest, as pickPlain). `alt` = the next closest plain one. Ties: the unit preferred across bands (`prefer`),
 * then id. { id, alt, copies, typical, value (its key), gap (value / typical − 1), plain, candidates, fallback, stable }.
 */
function pickFit(allRows, round, rule, prefer) {
  const level = Math.round(shopLevel(round));
  const fielded = (x) => num(x.tier) <= level && (!x.elite || num(x.tier) <= level - ELITE_TIER_MARGIN);
  const cands = allRows.filter((x) => rule.cand(x) && fielded(x));
  const typical = medianBy(cands, rule.key);
  const t = typical ? rule.key(typical) : 0;
  const scored = allRows.filter(rule.cand).map((x) => ({ x, e: rule.extras(x) }));
  let pool = scored.filter((s) => s.e === 0);
  const plain = pool.length;
  let fallback = false;
  if (plain < PLAIN_MIN) {
    fallback = true;
    const least = scored.reduce((n, s) => Math.min(n, s.e), Infinity);
    if (!plain) pool = scored.filter((s) => s.e === least);
  }
  const dist = (s) => Math.abs(rule.key(s.x) - t);
  const byFit = (a, b) => dist(a) - dist(b) || (prefer?.has(b.x.id) ? 1 : 0) - (prefer?.has(a.x.id) ? 1 : 0) || (a.x.id < b.x.id ? -1 : 1);
  const wide = [...pool].sort(byFit);
  // a reference a board could own by the band's round (the same `fielded` rule as typical): a tier-6 unit's elite form
  // is no round-3 reference however well its output fits. None ownable: the forms nearest to ownable (lowest tier, the
  // elite form counted ELITE_TIER_MARGIN tiers higher), `unowned`.
  const owned = pool.filter((s) => fielded(s.x));
  const reach = (s) => num(s.x.tier) + (s.x.elite ? ELITE_TIER_MARGIN : 0);
  const nearest = pool.reduce((n, s) => Math.min(n, reach(s)), Infinity);
  pool = (owned.length ? owned : pool.filter((s) => reach(s) === nearest)).sort(byFit);
  const pick = pool[0];
  if (!pick) return null;
  // the stand-in: the next of the ownable ones, else the next closest plain one of any tier
  const alt = pool[1] ?? wide.find((s) => s.x.id !== pick.x.id) ?? null;
  const v = rule.key(pick.x);
  const gap = t > 0 ? v / t - 1 : 0;
  const copies = t > 0 && v > 0 && Math.abs(gap) > FIT_SHARE ? Math.max(1, Math.min(COPIES_MAX, Math.round(t / v))) : 1;
  return {
    id: pick.x.id, alt: alt?.x.id ?? null, copies, typical: t, value: v, gap, shopLevel: level,
    plain, candidates: scored.length, fielded: cands.length, extras: pick.e, fallback, unowned: !owned.length,
    stable: !!prefer?.has(pick.x.id),
  };
}

function contextOfRows(rows, stableIds = {}, allRows = rows) {
  if (!rows.length) return null;
  const round = PRTS_PROFILE_BANDS[num(rows[0].band)]?.[1] ?? num(rows[0].round);
  const roles = {
    dealer: pickFit(allRows, round, ROLE_RULES.dealer, stableIds.dealer),
    healer: pickFit(allRows, round, ROLE_RULES.healer, stableIds.healer),
    blocker: pickPlain(rows.filter(ROLE_RULES.blocker.cand), ROLE_RULES.blocker.extras, ROLE_RULES.blocker.key, { prefer: stableIds.blocker || null }),
  };
  const { dealer, healer, blocker } = roles;
  const best = new Map();
  const offer = (k, id, v) => {
    if (!(v > 0)) return;
    const b = best.get(k);
    if (!b || v > b.v || (v === b.v && id < b.id)) best.set(k, { id, v });
  };
  for (const x of rows) {
    for (const [k, v] of Object.entries(x.suppliesStatus || {})) offer(k, x.id, num(v));
    for (const [el, v] of Object.entries(x.suppliesElement || {})) offer(`burst:${el}`, x.id, num(v) * (num(x.bursts) > 0 ? 1 : 0));
  }
  const suppliers = Object.fromEntries([...best.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, v.id]));
  return { source: 'table', healer: healer?.id ?? null, dealer: dealer?.id ?? null, blocker: blocker?.id ?? null, suppliers, roles: { healer, dealer, blocker } };
}

// ---------------------------------------------------------------------------------------------------------------
// the shipped table (data/prts-unit-profiles.json, tools/prts-unit-profiles.mjs)

const tableMemo = new WeakMap();

/**
 * The shipped profile table of `gd`, or null: Node loads every data/*.json into the data (server/data.js loadData), so
 * the table is `gd.raw['prts-unit-profiles']`; a browser Worker has it once its content carries the file (botHost.js
 * BOT_DATA_FILES). A table of a version outside PRTS_UNIT_PROFILE_READS_FROM..PRTS_UNIT_PROFILE_VERSION is stale and
 * not used; one inside it is read by its own columns (a cell it lacks reads as missing).
 */
export function prtsUnitTable(gd) {
  const src = gd?.matchData || gd;
  if (!src) return null;
  if (tableMemo.has(src)) return tableMemo.get(src);
  const t = src.raw?.['prts-unit-profiles'];
  let v = null;
  const readable = t && t.version >= PRTS_UNIT_PROFILE_READS_FROM && t.version <= PRTS_UNIT_PROFILE_VERSION;
  if (readable && Array.isArray(t.cols) && Array.isArray(t.rows)) {
    const ix = Object.fromEntries(t.cols.map((c, i) => [c, i]));
    const byKey = new Map();
    for (const r of t.rows) byKey.set(`${r[ix.id]}|${r[ix.elite]}|${r[ix.band]}`, r);
    v = { table: t, cols: t.cols, byKey };
  }
  tableMemo.set(src, v);
  return v;
}

/** First characters of a custom-pick row id (prtsDiyKey). */
export const DIY_KEY_PREFIX = 'diy:';

/**
 * The table key of a 自选 (custom) pick: `diy:<slot>:<charId>:<skillIndex>:<uniEquipId or ->`, where `slot` is the
 * slot's normal chess id (an elite piece's base id; the form is the row's `elite` column). The four parts are what the
 * fought record is composed of (shared/diy.js diyRecord: slot identity + the operator's body, skill and module), so one
 * key is one measured unit. Stable: no field of it depends on the match. Null without a pick.
 * @param {object} gd GameData (baseIdOf)
 * @param {string} chessId the slot's chess id (normal or elite)
 * @param {{ charId: string, skillIndex?: number, uniEquipId?: string|null } | null} pick
 */
export function prtsDiyKey(gd, chessId, pick) {
  if (!pick || typeof pick.charId !== 'string' || typeof chessId !== 'string') return null;
  const slot = typeof gd?.baseIdOf === 'function' ? gd.baseIdOf(chessId) : chessId;
  const skill = Number.isInteger(pick.skillIndex) ? pick.skillIndex : '';
  return `${DIY_KEY_PREFIX}${slot}:${pick.charId}:${skill}:${pick.uniEquipId || '-'}`;
}

/**
 * The table row of an operator (its form and the round's band) as an object, or null; with `diy` (the 自选 pick in slot
 * `chessId`) the row of that pick's key (prtsDiyKey).
 */
export function prtsUnitRow(gd, chessId, { round = 1, diy = null } = {}) {
  const t = prtsUnitTable(gd);
  if (!t || typeof chessId !== 'string') return null;
  // rows carry the measured record's own id: the elite (`_b`) id for an elite row; a custom pick's key for a pick
  const golden = !!gd.chess?.(chessId)?.isGolden;
  const id = diy ? prtsDiyKey(gd, chessId, diy) : chessId;
  if (!id) return null;
  const r = t.byKey.get(`${id}|${golden ? 1 : 0}|${prtsProfileBand(round)}`);
  return r ? Object.fromEntries(t.cols.map((c, i) => [c, r[i]])) : null;
}

/**
 * Jobs and answers of an operator for the coming round: { source, jobs, answers, row | profile | mech }.
 *   'table'  the table row (an operator of the pool, or a custom pick whose key the table holds: PRTS's own picks);
 *   'data'   a custom pick the table does not hold (a human's seat under AI 托管 can hold any operator): no probe battle
 *            in a match decision; the mechanics layer only (mechanicsOf on the composed record: class, block count,
 *            attack kind, position, trait facts), `jobs` and `answers` null = UNMEASURED. A caller must leave such a
 *            unit out of its sums or comparisons (count it apart), never read null as zero strength;
 *   'live'   an operator of the pool with no table at all: a live profile (tools and tests; no PRTS decision calls this
 *            without a table).
 */
export function prtsUnitLookup(m, chessId, { round = 1, diy = null } = {}) {
  const gd = m?.gd;
  const row = prtsUnitRow(gd, chessId, { round, diy });
  if (row) return { source: 'table', jobs: row.jobs, answers: row.answers, row };
  if (diy) return { source: 'data', jobs: null, answers: null, mech: prtsDiyMechanics(m, chessId, diy) };
  const t = prtsUnitTable(gd);
  const context = t ? prtsProfileContext(t.table, prtsProfileBand(round)) : null;
  const profile = prtsUnitProfile(m, chessId, { round, diy, context });
  return { source: 'live', jobs: prtsUnitJobs(m, profile), answers: prtsUnitAnswers(profile), profile };
}

// ---------------------------------------------------------------------------------------------------------------
// layer 1: how it works (data)

/** Seconds per SP point of a skill (data spType: by time at stats.spRecovery per second, else one per attack interval). */
function secondsPerSp(def) {
  const t = String(def?.skill?.spType || '').toLowerCase();
  if (t.includes('attack') || t.includes('hit') || t.includes('hurt') || t.includes('defen')) return Math.max(0.1, num(def?.stats?.bat) || 1);
  return 1 / Math.max(0.1, num(def?.stats?.spRecovery) || 1);
}

/** The probe window of a record (header): two full skill cycles, inside WINDOW_MIN..WINDOW_MAX, rounded to WINDOW_STEP. */
function windowOf(def) {
  const sk = def?.skill;
  let need = 0;
  if (sk && num(sk.spCost) > 0) {
    const per = secondsPerSp(def);
    need = (Math.max(0, num(sk.spCost) - num(sk.initSp)) * per) + num(sk.duration) + (num(sk.spCost) * per) + num(sk.duration);
  }
  const w = Math.max(WINDOW_MIN, Math.min(WINDOW_MAX, need));
  return Math.min(WINDOW_MAX, Math.ceil(w / WINDOW_STEP) * WINDOW_STEP);
}

/**
 * The official trait, skill and talent text of a record (data/chess.json), one string. A custom (自选) pick has no
 * chess record: its composed def's skill and talents carry the text as `description` (simdata getChess(slot, { diy })).
 */
function textOf(raw, def) {
  const talents = (list, k) => (Array.isArray(list) ? list.map((t) => t?.[k]) : []);
  const texts = raw
    ? [raw.trait?.desc, raw.skill?.desc, ...talents(raw.talents, 'desc'), def?.trait]
    : [def?.trait, def?.skill?.description, ...talents(def?.talents, 'description')];
  return texts.filter((t) => typeof t === 'string').join('\n');
}

/** Layer 1 from the record (header). */
function mechanicsOf(def, raw) {
  const trait = String(raw?.trait?.desc ?? def?.trait ?? '');
  const all = textOf(raw, def);
  const facts = {};
  const healText = all.replace(NOT_HEALED_RE, '');
  for (const [k, re] of TRAIT_FACTS) {
    facts[k] = k === 'healsAllies' || k === 'selfHeals' ? re.test(healText) : WHOLE_TEXT_FACTS.has(k) ? re.test(all) : re.test(trait);
  }
  const sk = def?.skill || null;
  const tokens = Array.isArray(def?.tokens) ? def.tokens : Array.isArray(raw?.tokens) ? raw.tokens : [];
  return {
    profession: def?.profession ?? raw?.profession ?? null,
    subProfessionId: def?.subProf ?? raw?.subProfessionId ?? null,
    position: def?.position ?? raw?.position ?? null,
    attackKind: def?.attackKind ?? raw?.attackKind ?? null,
    dmgType: def?.dmgType ?? raw?.dmgType ?? null,
    blockCnt: num(def?.stats?.blockCnt ?? raw?.stats?.blockCnt),
    rangeTiles: Array.isArray(def?.rangeGrid) ? def.rangeGrid.length : Array.isArray(raw?.rangeGrid) ? raw.rangeGrid.length : 0,
    canHitFly: !!(def?.canHitFly ?? raw?.canHitFly),
    targetPriority: def?.targetPriority ?? raw?.targetPriority ?? null,
    summonIds: tokens.map((t) => (typeof t === 'string' ? t : t?.id)).filter((t) => typeof t === 'string').slice(0, 8),
    skill: sk ? { id: sk.id, spType: sk.spType ?? null, spCost: num(sk.spCost), initSp: num(sk.initSp), duration: num(sk.duration), skillType: sk.skillType ?? null } : null,
    trait: facts,
    statedConditions: STATED_CONDITIONS.filter(([, re]) => re.test(all)).map(([k]) => k),
    dependsOn: STATED_CONDITIONS.filter(([, re]) => DEPENDS_ON(re).test(all)).map(([k]) => k),
  };
}

/**
 * The data-only estimate of a custom pick the table does not hold (prtsUnitLookup source 'data'): the mechanics layer of
 * the composed record (simdata getChess(slot, { diy }); no battle). Null when the record cannot be composed.
 */
export function prtsDiyMechanics(m, chessId, pick) {
  let def;
  try {
    def = m?.ds?.getChess?.(chessId, { diy: pick }) || null;
  } catch {
    return null;
  }
  return def ? mechanicsOf(def, null) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// placement (data: the record's range grid and position on the reference stage's deploy map)

function covered(def, r, c, dir, keys) {
  const area = new Set(rangeTiles(def, r, c, dir));
  let n = 0;
  for (const k of keys) if (area.has(k)) n++;
  return { n, area };
}

/** The best facing on (r, c): most lane tiles covered, then DIRS order. */
function bestDir(def, r, c, keys) {
  let best = null;
  for (const dir of DIRS) {
    const { n, area } = covered(def, r, c, dir, keys);
    if (!best || n > best.n) best = { dir, n, area };
  }
  return best;
}

/** The first placeable lane tile from index `i` toward the gate (then away) for placement class `pos`, not in `taken`. */
function laneTileFrom(map, pos, tiles, i, taken = new Set()) {
  for (let d = 0; d < tiles.length; d++) {
    for (const j of [i - d, i + d]) {
      const t = tiles[j];
      if (!t || taken.has(tileKey(t[0], t[1]))) continue;
      if (canPlace(map, pos, t[0], t[1])) return t;
    }
  }
  return null;
}

/**
 * A unit's tile by a blocker on `wall`, by position kind:
 *   'behind': not blocking — a deploy tile off the lane, or a lane tile past the wall, whose range covers where the
 *     wall's blocked enemies stand and the most lane tiles in front of it (a ranged-capable record stands on either tile
 *     class, board.js canPlace; the reference stage has ground deploy tiles only); null when none covers. A blocked
 *     enemy stops inside the wall's block radius (sim constants.js BLOCK_RADIUS, ground 0.707 tiles), so its centre
 *     rests on the lane tile before the wall, which a range must hold to hit it (v8 asked for the wall's own tile: a
 *     one-tile range there never reached a lone blocked enemy); a tile covering only the wall's tile is the fallback;
 *   'front': blocking — the lane tile in front of the wall (toward the gate).
 * `taken`: tile keys already used. Returns { k, r, c, dir, n (lane tiles in front covered), area, kind } or null.
 */
function sideTile(def, pos, map, tiles, wall, taken = new Set(), kind = 'behind') {
  const front = tiles.slice(0, WALL_INDEX + 1).map(([r, c]) => tileKey(r, c));
  const wallKey = tileKey(wall[0], wall[1]);
  const laneIndex = new Map(tiles.map(([r, c], i) => [tileKey(r, c), i]));
  const wi = laneIndex.get(wallKey);
  const blockedKey = wi > 0 ? tileKey(tiles[wi - 1][0], tiles[wi - 1][1]) : null;
  const used = new Set([...taken, wallKey]);
  if (kind === 'front') {
    for (let i = WALL_INDEX - 1; i >= 0; i--) {
      const [r, c] = tiles[i];
      const k = tileKey(r, c);
      if (used.has(k) || !canPlace(map, pos, r, c)) continue;
      const d = bestDir(def, r, c, front);
      return { k, r, c, dir: d.dir, n: d.n, area: d.area, kind };
    }
    return null;
  }
  let best = null;
  for (const k of map.keys()) {
    const li = laneIndex.get(k);
    if (used.has(k) || (li != null && li <= WALL_INDEX)) continue;
    const [r, c] = k.split(',').map(Number);
    if (!canPlace(map, pos, r, c)) continue;
    // per facing: reaching the blocked enemies' tile first (tier 1), else the wall's tile (tier 0), then lane tiles covered
    let d = null;
    for (const dir of DIRS) {
      const cv = covered(def, r, c, dir, front);
      const tier = blockedKey && cv.area.has(blockedKey) ? 1 : cv.area.has(wallKey) ? 0 : -1;
      if (tier >= 0 && (!d || tier > d.tier || (tier === d.tier && cv.n > d.n))) d = { dir, n: cv.n, area: cv.area, tier };
    }
    if (!d) continue;
    // off the lane before a lane tile past the wall (an enemy that gets past the wall reaches the latter)
    const off = li == null ? 1 : 0;
    const better = !best || d.tier > best.tier
      || (d.tier === best.tier && (d.n > best.n || (d.n === best.n && (off > best.off || (off === best.off && k < best.k)))));
    if (better) best = { k, r, c, dir: d.dir, n: d.n, area: d.area, off, tier: d.tier, kind };
  }
  return best;
}

/** A tile by the wall: `kind` first, the other kind when it has none. */
const anyTile = (def, pos, map, tiles, wall, taken, kind = 'behind') =>
  sideTile(def, pos, map, tiles, wall, taken, kind) || sideTile(def, pos, map, tiles, wall, taken, kind === 'behind' ? 'front' : 'behind');

/** Up to `n` deploy tiles inside `area`, off the lane, not in `taken` (nearest to (r, c) first, then key). */
function patientTiles(map, tiles, area, r, c, taken, n) {
  const onLane = new Set(tiles.map(([a, b]) => tileKey(a, b)));
  const list = [];
  for (const k of map.keys()) {
    if (onLane.has(k) || taken.has(k) || !area?.has(k)) continue;
    const [a, b] = k.split(',').map(Number);
    list.push({ k, r: a, c: b, d: Math.hypot(a - r, b - c) });
  }
  // tiles outside the area when the range holds too few (a melee healer): the nearest deploy tiles
  if (list.length < n) {
    for (const k of map.keys()) {
      if (onLane.has(k) || taken.has(k) || list.some((x) => x.k === k)) continue;
      const [a, b] = k.split(',').map(Number);
      list.push({ k, r: a, c: b, d: 100 + Math.hypot(a - r, b - c) });
    }
  }
  return list.sort((x, y) => x.d - y.d || (x.k < y.k ? -1 : 1)).slice(0, n);
}

/**
 * The operator's summon pieces as battle units (a board piece of its own: PlayerState round.js battleInput `{ kind:
 * 'token', tokenId, ownerUid }` — a skill's placed summon, such as 赫默's 医疗探机, takes the field from its tile only
 * when its owner's skill releases it, tokens.js releaseSkillSummon; not placed ⇒ none). gd.placeableTokens gives which
 * and how many (deploy limit, at most 9). Placement, per piece, from the token's own data range grid and position: a
 * healing summon (data attackKind / dmgType 'heal') on the deploy tile whose range covers the most of `healKeys` (the
 * hurt allies' tiles), any other on the one covering the most of `laneKeys`; a summon that must stand in its owner's
 * range (data `ownerRange`) only inside `ownerArea`; ties by tile key. Free tiles only (`taken`, updated).
 */
function summonUnits(m, chessId, map, taken, { healKeys = [], laneKeys = [], ownerArea = null } = {}) {
  const out = [];
  if (typeof m.gd.placeableTokens !== 'function') return out;
  let uid = 20;
  for (const { tokenId, count } of m.gd.placeableTokens(chessId) || []) {
    const t = m.gd.token(tokenId);
    if (!t) continue;
    const heal = t.attackKind === 'heal' || t.dmgType === 'heal';
    const want = heal ? healKeys : laneKeys;
    const pos = positionClass(t);
    for (let i = 0; i < count; i++) { // loop-cap: deploy limit ≤ 9 (gamedata.js placeableTokens)
      let best = null;
      for (const k of map.keys()) {
        if (taken.has(k) || (t.ownerRange && ownerArea && !ownerArea.has(k))) continue;
        const [r, c] = k.split(',').map(Number);
        if (!canPlace(map, pos, r, c)) continue;
        const d = bestDir(t, r, c, want);
        if (!best || d.n > best.n || (d.n === best.n && k < best.k)) best = { k, r, c, dir: d.dir, n: d.n };
      }
      if (!best) break;
      taken.add(best.k);
      out.push({ uid: uid++, kind: 'token', tokenId, row: best.r, col: best.c, dir: best.dir, ownerUid: 1, covers: best.n, heal });
    }
  }
  return out;
}

/** Battle input of summon units (the placement notes `covers` / `heal` stripped). */
const tokenInputs = (list) => list.map(({ covers, heal, ...u }) => u);

// ---------------------------------------------------------------------------------------------------------------
// probes

let probeCount = 0;

/** A probe battle (`fieldId`: 'probe'; the summons' hold runs say 'probe-summons', so a test can tell them apart). */
function newProbe(m, p, units, spawns, seconds, fieldId = 'probe') {
  if (typeof m?.newBattle !== 'function') return null;
  let b;
  try {
    b = m.newBattle({
      seed: PROBE_SEED, kind: 'normal', modeId: m.modeId, round: p.round, stageId: p.stageId, rect: { ...GEO.NORMAL_RECT },
      timeLimit: seconds + 30,
      players: [{ playerId: 'probe', seat: 0, side: 'L', colOffset: 0, bonds: {}, units }],
      spawns: spawns.map((s) => ({ ...s, mods: { ...s.mods }, ownerPlayerId: 'probe' })),
      routes: probeRoutes(p), flags: { ...(m.gd?.dp || {}) }, fieldId, enemyOverrides: {}, waveId: null,
      // no stage devices (SIM.md §1 `devices: false`): the reference stage's crates and its 盟约寒风 (a timed 寒冷 on every
      // enemy) are the stage's, not the operator's — with them a stage status reads as the operator's condition
      recordEvents: false, devices: false,
    }, { preview: true });
  } catch {
    return null;
  }
  if (!b || typeof b.step !== 'function' || typeof b.start !== 'function' || typeof b.on !== 'function') return null;
  probeCount++;
  return b;
}

/** Is `u` the operator or one of its summons (`ownerUnit` chain)? */
function ownedBy(u, op) {
  for (let x = u, i = 0; x && i < 4; x = x.ownerUnit, i++) if (x === op) return true; // loop-cap: 4 owner links
  return false;
}

const unitOf = (b, uid) => (b.allyUnits || []).find((u) => u && u.kind === 'op' && u.uid === uid) || null;

/**
 * Hooks every probe reads for its operator: the skill (from the sim state every tick: `skill.activations`, the active
 * flag — a passive skill is reported as passive, never as "never cast") and what only the sim shows — statuses put on
 * enemies (as new control coverage per enemy and status, so a refresh is not counted twice), buffs and shields given to
 * other allies (Battle.addBuff, wrapped like botPrtsWave.js wraps fx), enemies moved (Battle.displace, wrapped: only in
 * a probe where the operator is the one unit able to act), attacks at range while blocking nothing.
 */
function watch(b, getOp, { displace = false } = {}) {
  const w = {
    firstCast: null, activeTicks: 0, ticks: 0,
    control: {}, controlSeconds: 0, hardSeconds: 0,
    buffSeconds: 0, shield: 0, buffKeys: [], moved: 0, rangedUnblocked: 0, attacks: 0,
    // the skill's cycle (version 11, skillCycleOf): ticks off the skill, ticks off the skill with room for SP, the SP
    // gained on those ticks (read from spTotal, never through a hook), attacks off the skill, and the last tick's state
    offTicks: 0, chargeTicks: 0, spGained: 0, offAttacks: 0, lastSp: null, lastActive: false,
  };
  const until = new Map();
  b.on('statusApplied', (c) => {
    const op = getOp();
    if (!op || !c?.source || !ownedBy(c.source, op) || c.target?.side === 'ally' || typeof c.status !== 'string') return;
    const d = num(c.duration);
    if (!(d > 0) || !Number.isFinite(d)) return;
    const k = `${c.target.id}|${c.status}`;
    const from = Math.max(b.time, until.get(k) ?? 0);
    const add = Math.max(0, b.time + d - from);
    until.set(k, Math.max(until.get(k) ?? 0, b.time + d));
    if (until.size > 512) until.clear();
    w.control[c.status] = (w.control[c.status] || 0) + add;
    if (HARD_CONTROL.has(c.status)) w.hardSeconds += add;
    w.controlSeconds += HARD_CONTROL.has(c.status) ? add : SOFT_CONTROL.has(c.status) ? add * 0.5 : 0;
  }, { priority: -9000, owner: 'prts-unit-profile' });
  b.on('attack', (c) => {
    const op = getOp();
    if (!op || c?.attacker !== op) return;
    w.attacks++;
    if (!(op.skill?.active && op.skill.kind !== 'passive')) w.offAttacks++;
    const t = Array.isArray(c.targets) ? c.targets[0] : null;
    if (t && t.side !== 'ally' && !(op.blocking?.length) && Math.hypot(num(t.x) - num(op.x), num(t.y) - num(op.y)) > 1.5) w.rangedUnblocked++;
  }, { priority: -9000, owner: 'prts-unit-profile' });
  const add0 = b.addBuff;
  b.addBuff = function probeBuff(unit, spec) {
    const out = add0.call(this, unit, spec);
    try {
      const op = getOp();
      if (op && out && spec?.source && ownedBy(spec.source, op) && unit?.side === 'ally' && !ownedBy(unit, op) && !spec.status) {
        const d = num(spec.duration);
        w.buffSeconds += d > 0 && Number.isFinite(d) ? d : TICK;
        w.shield += num(out.shield);
        if (w.buffKeys.length < 8 && !w.buffKeys.includes(String(spec.key))) w.buffKeys.push(String(spec.key));
      }
    } catch { /* a probe never breaks */ }
    return out;
  };
  if (displace && typeof b.displace === 'function') {
    const d0 = b.displace;
    b.displace = function probeDisplace(...args) {
      if (args[0]?.side !== 'ally') w.moved++;
      return d0.apply(this, args);
    };
  }
  w.tick = () => {
    const op = getOp();
    w.ticks++;
    const sk = op?.skill;
    if (!sk) return;
    const active = !!(sk.active && sk.kind !== 'passive');
    if (active) w.activeTicks++;
    if (w.firstCast == null && (num(sk.activations) > 0 || active)) w.firstCast = b.time;
    // SP gained off the skill (skills.js gainSp: none while a timed skill runs; none once every charge is full): only on
    // a tick that is off the skill and was off it before, so an activation's drop is never read as a gain
    const sp = num(sk.spTotal);
    const room = num(sk.charges) < Math.max(1, num(sk.maxCharges));
    if (!active && op.alive && op.deployed) {
      w.offTicks++;
      if (room && !w.lastActive) {
        w.chargeTicks++;
        if (w.lastSp != null && sp > w.lastSp) w.spGained += sp - w.lastSp;
      }
    }
    w.lastSp = sp;
    w.lastActive = active;
  };
  w.skill = () => {
    const sk = getOp()?.skill;
    const casts = num(sk?.activations);
    let state;
    if (!sk || sk.noSkill) state = 'none';
    else if (sk.kind === 'passive') state = 'passive';
    else if (casts > 0 || w.activeTicks > 0) state = 'fired';
    else if (num(sk.spTotal ?? sk.sp) < num(sk.spCost)) state = 'spShort';
    else state = 'readyUnused';
    return {
      state, casts, firstCast: w.firstCast, uptime: w.ticks > 0 ? w.activeTicks / w.ticks : 0,
      spEnd: num(sk?.spTotal ?? sk?.sp), spCost: num(sk?.spCost),
      cycle: skillCycleOf(sk, w, casts),
    };
  };
  return w;
}

/**
 * Version 11: the skill's cycle as one probe saw it, what a refund of SP on skill end changes (botPrtsSkillUptime.js):
 * the sim kind (skills.js: duration / ammo / toggle / instant / charges / passive), SP type, SP cost and charges, the
 * official manual flag (skills.js `manual`: automatic casts of a MANUAL skill wait AUTO_OP_COOLDOWN), whether the cast
 * is the unit's next attack (SkillSpec `attack`), the seconds active per cast (a timed skill), the SP gained per second
 * off the skill while it had room (its natural charge rate, whatever its SP type), attacks per second off the skill,
 * and the window share in skill. Null without a skill.
 */
function skillCycleOf(sk, w, casts) {
  if (!sk || sk.noSkill) return null;
  const timed = sk.kind === 'duration' || sk.kind === 'ammo' || sk.kind === 'toggle';
  return {
    kind: sk.kind,
    spType: sk.spType,
    cost: num(sk.spCost),
    charges: Math.max(1, num(sk.maxCharges)),
    manual: sk.manual ? 1 : 0,
    castAttack: sk.spec?.attack ? 1 : 0,
    dur: timed && casts > 0 ? (w.activeTicks * TICK) / casts : null,
    spRate: w.chargeTicks > 0 ? w.spGained / (w.chargeTicks * TICK) : null,
    atkRate: w.offTicks > 0 ? w.offAttacks / (w.offTicks * TICK) : null,
    uptime: w.ticks > 0 ? w.activeTicks / w.ticks : 0,
    casts,
  };
}

/** One rung of the hold ladder (header). */
function holdProbe(m, p, unit, def, pos, map, seconds, step) {
  const t = laneTileFrom(map, pos, p.tiles, HOLD_INDEX);
  if (!t) return null;
  const laneKeys = p.tiles.map(([r, c]) => tileKey(r, c));
  const dir = bestDir(def, t[0], t[1], laneKeys).dir;
  const { ground, t0 } = windowSpawns(m.gd, p, seconds, step);
  const own = tileKey(t[0], t[1]);
  const sums = unit.diy ? [] : summonUnits(m, unit.chessId, map, new Set([own]), { healKeys: [own], laneKeys, ownerArea: new Set(rangeTiles(def, t[0], t[1], dir)) });
  const b = newProbe(m, p, [{ ...unit, uid: 1, row: t[0], col: t[1], dir }, ...tokenInputs(sums)], ground, seconds);
  if (!b) return null;
  const out = { step, tile: tileKey(t[0], t[1]), t0, fellAt: null, leaks: 0, spawned: 0, kills: 0, blockSeconds: 0, hpEnd: 0, taken: 0 };
  let op = null;
  try {
    const w = watch(b, () => op);
    b.start();
    op = unitOf(b, 1);
    if (!op) return null;
    const seen = new Set();
    const ticks = Math.ceil(seconds / TICK);
    for (let i = 0; i < ticks && !b.finished; i++) { // loop-cap: the window's ticks
      b.step();
      w.tick();
      for (const e of b.enemies || []) if (e) seen.add(e);
      if (out.fellAt == null && (!op.alive || op.isDown)) {
        out.fellAt = b.time;
        out.leaks = num(b.leakedCount);
        out.spawned = seen.size;
        out.kills = num(op.stats?.kills);
        break;
      }
      out.blockSeconds += (op.blocking?.length || 0) * TICK;
    }
    if (out.fellAt == null) {
      out.leaks = num(b.leakedCount);
      out.spawned = seen.size;
      out.kills = num(op.stats?.kills);
      out.hpEnd = op.s?.maxHp > 0 ? Math.max(0, op.hp) / op.s.maxHp : 0;
    }
    out.taken = num(op.stats?.taken);
    out.skill = w.skill();
  } catch {
    return null;
  }
  out.held = out.fellAt == null && out.leaks === 0;
  return out;
}

/**
 * A pressure ladder (header): `rung(step)` at HOLD_STEPS until one is not held. { rungs, held (rungs held), heldStep
 * (its multiplier, 0 for none), hpAtHeld (HP left at the highest rung held), first (the lowest rung) }.
 */
function ladderOf(rung) {
  const rungs = [];
  for (const step of HOLD_STEPS) { // loop-cap: HOLD_STEPS
    const r = rung(step);
    if (!r) break;
    rungs.push(r);
    if (!r.held) break;
  }
  if (!rungs.length) return null;
  const held = rungs.filter((r) => r.held).length;
  return { rungs, held, heldStep: held ? HOLD_STEPS[held - 1] : 0, hpAtHeld: held ? rungs[held - 1].hpEnd : 0, first: rungs[0] };
}

/** The solo ladder (self-sufficiency): the operator alone on the block point. */
const holdLadder = (m, p, unit, def, pos, map, seconds) => ladderOf((step) => holdProbe(m, p, unit, def, pos, map, seconds, step));

/**
 * One rung of the supported hold (header): the operator on the block point (the wall tile) with the standard pair
 * behind it — `pair` { healer, dealer } chess ids, kits live, unprotected — at `step`. Read: when it fell, enemies
 * leaked, enemy-seconds it blocked, damage it absorbed (HP lost, `stats.taken`, plus what its DEF / RES took off the hits
 * on it: the hit's attack input × its multiplier minus the calculated damage, hook damageOutput), enemy attacks that
 * reached the pair, pair members that fell, HP at the end.
 */
function supportedProbe(m, p, unit, def, pos, map, seconds, step, pair) {
  const at = laneTileFrom(map, pos, p.tiles, WALL_INDEX);
  // the standard pair, less the member that is this operator itself (the median healer measures itself beside the dealer)
  if (!at || (!pair?.healer && !pair?.dealer)) return null;
  const laneKeys = p.tiles.map(([r, c]) => tileKey(r, c));
  const dir = bestDir(def, at[0], at[1], laneKeys).dir;
  const units = [{ ...unit, uid: 1, row: at[0], col: at[1], dir }];
  const taken = new Set([tileKey(at[0], at[1])]);
  // the pair, each member fielded `healerN` / `dealerN` times (pickFit `copies`): uids 2.. for the healers, 6.. for the dealers
  [[pair.healer, pair.healerN ?? 1, 2], [pair.dealer, pair.dealerN ?? 1, 6]].forEach(([id, n, uid0]) => {
    const rec = id ? m.gd.chess(id) : null;
    for (let i = 0; rec && i < n; i++) { // loop-cap: COPIES_MAX
      const t = anyTile(rec, positionClass(rec), map, p.tiles, at, taken);
      if (!t) return;
      taken.add(t.k);
      units.push({ uid: uid0 + i, kind: 'chess', chessId: id, row: t.r, col: t.c, dir: t.dir, items: [] });
    }
  });
  if (units.length < 2) return null;
  // its summons: a healing one over the operator and the pair, others over the lane
  const allyKeys = units.map((u) => tileKey(u.row, u.col));
  if (!unit.diy) units.push(...tokenInputs(summonUnits(m, unit.chessId, map, taken, { healKeys: allyKeys, laneKeys, ownerArea: new Set(rangeTiles(def, at[0], at[1], dir)) })));
  const { ground, t0 } = windowSpawns(m.gd, p, seconds, step);
  const b = newProbe(m, p, units, ground, seconds);
  if (!b) return null;
  const out = { step, t0, fellAt: null, leaks: 0, blockSeconds: 0, taken: 0, mitigated: 0, absorbed: 0, pairHits: 0, pairFell: 0, hpEnd: 0, healedByOthers: 0, healedSelf: 0 };
  let op = null;
  let mates = [];
  try {
    // HP it got back, from others (the pair's healer) and from itself or its own units (the sim's `noHeal`: "stops heals
    // from others, self heals pass", attack/heal.js)
    b.on('hpChanged', (c) => {
      if (!op || c?.target !== op || !(num(c.delta) > 0)) return;
      const src = c.credit || c.source;
      if (src && ownedBy(src, op)) out.healedSelf += num(c.delta);
      else out.healedByOthers += num(c.delta);
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.on('damageOutput', (c) => {
      if (!op || c?.target !== op || !c.dmg) return;
      const raw = num(c.dmg.amount) * (Number.isFinite(c.dmg.mul) ? c.dmg.mul : 1);
      out.mitigated += Math.max(0, raw - num(c.amount));
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.on('enemyAttackStart', (c) => {
      if (Array.isArray(c?.targets) && c.targets.some((t) => mates.includes(t))) out.pairHits++;
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.start();
    op = unitOf(b, 1);
    mates = [2, 3, 4, 6, 7, 8].map((u) => unitOf(b, u)).filter(Boolean);
    if (!op) return null;
    // disarmed (no normal attacks; skills, talents and blocking stay): the pair kills, the operator only stalls and
    // absorbs — without it a fast killer "holds" by never being reached (a merchant clearing the lane before contact)
    b.applyStatus(op, 'disarm', { duration: seconds + 10, source: op });
    const ticks = Math.ceil(seconds / TICK);
    for (let i = 0; i < ticks && !b.finished; i++) { // loop-cap: the window's ticks
      b.step();
      if (!op.alive || op.isDown) {
        out.fellAt = b.time;
        break;
      }
      out.blockSeconds += (op.blocking?.length || 0) * TICK;
    }
    out.leaks = num(b.leakedCount);
    out.taken = num(op.stats?.taken);
    out.absorbed = out.taken + out.mitigated;
    out.pairFell = mates.filter((u) => !u.alive || u.isDown).length;
    if (out.fellAt == null) out.hpEnd = op.s?.maxHp > 0 ? Math.max(0, op.hp) / op.s.maxHp : 0;
  } catch {
    return null;
  }
  // held: it stood, nothing got past, and the pair it covers stood too
  out.held = out.fellAt == null && out.leaks === 0 && out.pairFell === 0;
  return out;
}

/**
 * The supported hold ladder: rungs at HOLD_STEPS until the operator falls (a rung it stands with a leak or a fallen
 * pair member still counts what it stalled). { rungs, stood (rungs it did not fall), held (rungs fully held), heldStep,
 * hpAtHeld, first, blocked (enemy-seconds blocked over all rungs), absorbed (over all rungs) }.
 */
function supportedLadder(m, p, unit, def, pos, map, seconds, pair) {
  const rungs = [];
  for (const step of HOLD_STEPS) { // loop-cap: HOLD_STEPS
    const r = supportedProbe(m, p, unit, def, pos, map, seconds, step, pair);
    if (!r) break;
    rungs.push(r);
    if (r.fellAt != null) break;
  }
  if (!rungs.length) return null;
  let held = 0;
  while (held < rungs.length && rungs[held].held) held++;
  return {
    rungs, stood: rungs.filter((r) => r.fellAt == null).length, held, heldStep: held ? HOLD_STEPS[held - 1] : 0,
    hpAtHeld: held ? rungs[held - 1].hpEnd : 0, first: rungs[0],
    blocked: rungs.reduce((n, r) => n + r.blockSeconds, 0), absorbed: rungs.reduce((n, r) => n + r.absorbed, 0),
    healedByOthers: rungs.reduce((n, r) => n + r.healedByOthers, 0), healedSelf: rungs.reduce((n, r) => n + r.healedSelf, 0),
    pair,
  };
}

/**
 * The supported hold alone (no other probe): the operator's ladder with `context`'s pair and the reference, at band of
 * `round` — { supported, holdRef, holds } (holds as prtsUnitJobs). The stability check measures the top holders with a
 * second plain pair this way.
 */
export function prtsSupportedHold(m, chessId, { elite = false, round = 1, context = null } = {}) {
  const gd = m?.gd;
  const id = elite ? (gd?.goldenIdOf?.(chessId) || chessId) : chessId;
  const bi = prtsProfileBand(round);
  const p = bandPressure(gd, bi);
  const ref = refStage(gd);
  const rec = gd?.chess(id);
  if (!p || !ref || !rec) return null;
  const ctx = context || dataContext(gd);
  const supported = supportedLadder(m, p, { kind: 'chess', chessId: id, items: [] }, rec, positionClass(rec), ref.map, SUPPORT_SECONDS, pairFor(ctx, id));
  const holdRef = holdReference(m, bi, SUPPORT_SECONDS, ctx, p, ref);
  return { supported, holdRef, holds: supported && holdRef?.blocked > 0 ? clamp01(supported.blocked / (2 * holdRef.blocked)) : 0 };
}

/**
 * Hittable but never falling (header): the operator takes every hit as in play — its injury hooks, damage taken moved
 * onto its own summons, hurt-SP and when-hit skills all run, which an invulnerable flag stops before any of them (sim
 * attack/hit.js returns 0 for an invulnerable target) — but a lethal hit is stopped at 1 HP (the sim's `fatal` hook,
 * attack/health.js: `prevented` leaves the unit at 1 HP) and `tick()` sets its HP back to full after every tick, a plain
 * write (no heal event: nothing reads it as healing, no heal-triggered effect fires). Why not a heal each tick: a heal
 * runs heal hooks and counts as healing received, which the operator did not get. A kit that kills its own unit outright
 * (no `fatal`) still ends its reading; `prevented` counts the stopped lethal hits.
 */
function keepStanding(b, op) {
  const s = { prevented: 0 };
  b.on('fatal', (c) => {
    if (c?.unit !== op || c.prevented) return;
    c.prevented = true;
    s.prevented++;
  }, { priority: -9000, owner: 'prts-unit-profile' });
  s.tick = () => {
    if (op.alive && op.s?.maxHp > 0 && op.hp < op.s.maxHp) op.hp = op.s.maxHp;
  };
  return s;
}

/**
 * Probe "deal" (header). Options: `place` — 'behind' (not blocking, the default; the other kind when it has no such
 * tile) or 'front' (on the lane in front of the wall, blocking); `supplier` (a chess id) fields a standard supplier of a
 * condition beside it; `realHp` keeps the band's real enemy HP × `hpStep` (enemies die and keep arriving at the band's
 * own spawn times: the lane reading); `single` (an enemy key, with `realHp`) fields that one enemy alone at the band's
 * real HP, a fresh copy taking its place at once each time it is knocked out (the single-target reading). `wall: false`
 * fields no wall (its tile only places the operator; the summons' hold: the operator's summons, or the reference
 * blocker, are the only thing in the lane); `standing: false` lets the operator fall (the reference blocker of
 * summonHoldRef); `summons: false` places no summons of its record.
 */
function dealProbe(m, p, unit, def, pos, map, seconds, {
  supplier = null, place = 'behind', realHp = false, hpStep = 1, single = null, wall: withWall = true, standing = true, summons = true,
} = {}) {
  const wid = prtsStandardBlocker(m.gd);
  const wall = laneTileFrom(map, 'melee', p.tiles, WALL_INDEX);
  if (!wid || !wall) return null;
  const at = place === 'front' ? sideTile(def, pos, map, p.tiles, wall, new Set(), 'front') : anyTile(def, pos, map, p.tiles, wall, new Set());
  if (!at) return null;
  const laneKeys = p.tiles.map(([r, c]) => tileKey(r, c));
  const wallDir = bestDir(m.gd.chess(wid), wall[0], wall[1], laneKeys).dir;
  const win = windowSpawns(m.gd, p, seconds);
  const t0 = win.t0;
  const ground = single
    ? [{ time: t0, enemyKey: single, routeIndex: 0, count: 1, interval: 0, mods: { ...p.mods } }]
    : win.ground;
  const hpMul = realHp ? num(hpStep) || 1 : DEAL_HP_MUL;
  const big = (s, speed = 1) => ({ ...s, mods: { ...s.mods, hpMul: num(s.mods.hpMul || 1) * hpMul, speedMul: num(s.mods.speedMul || 1) * speed } });
  const spawnKeys = new Set([...ground.map((s) => s.enemyKey), p.flyKey]);
  const air = p.flyKey && !single ? [big({ time: t0, enemyKey: p.flyKey, routeIndex: 1, count: AIR_COUNT, interval: 2, mods: p.mods }, AIR_SPEED_MUL)] : [];
  const units = [{ ...unit, uid: 1, row: at.r, col: at.c, dir: at.dir }];
  if (withWall) units.push({ uid: 2, kind: 'chess', chessId: wid, row: wall[0], col: wall[1], dir: wallDir, items: [] });
  if (supplier) {
    const sr = m.gd.chess(supplier);
    const st = sr ? anyTile(sr, positionClass(sr), map, p.tiles, wall, new Set([at.k])) : null;
    if (!st) return null;
    units.push({ uid: 3, kind: 'chess', chessId: supplier, row: st.r, col: st.c, dir: st.dir, items: [] });
  }
  if (!unit.diy && summons) {
    const taken = new Set(units.map((u) => tileKey(u.row, u.col)));
    const front = p.tiles.slice(0, WALL_INDEX + 1).map(([r, c]) => tileKey(r, c));
    units.push(...tokenInputs(summonUnits(m, unit.chessId, map, taken, { healKeys: [tileKey(wall[0], wall[1]), at.k], laneKeys: front, ownerArea: at.area })));
  }
  const b = newProbe(m, p, units, [...ground.map((s) => big(s)), ...air], seconds, withWall ? 'probe' : 'probe-summons');
  if (!b) return null;
  const out = {
    tile: at.k, dir: at.dir, place: at.kind, laneCovered: at.n, t0, window: seconds, supplier, realHp,
    // HP removed by the sim's damage types (SIM.md §4: 'phys', 'arts', 'true', 'elemental'; anything else → other) and by
    // 流失 (attack/health.js loseHp: no damage hooks, hook `hpChanged` kind 'hpLoss'), its own type
    dmg: { phys: 0, arts: 0, true: 0, elemental: 0, other: 0, hpLoss: 0 }, airDmg: 0, total: 0, inSkill: 0, outSkill: 0, firstHit: null,
    // HP removed from enemy-side units the wave did not send (enemy summons and decoys made in the fight; part of the totals)
    toSpawned: 0,
    // enemy attacks aimed at it (hook enemyAttackStart): its exposure in this position, per second of the window
    attackedBy: 0, blocked: 0,
    // HP removed by each of its summons (defId → HP), part of the totals above
    bySummon: {},
    // the same hits recomputed against the DEF / RES grids (phys on DEF, arts on RES, the rest as dealt)
    vsDef: DEF_GRID.map(() => 0), vsRes: RES_GRID.map(() => 0), flat: 0,
    element: {}, bursts: 0,
    // per target state at the hit: unmitigated damage, hits, who put the state there ('' = no state)
    cond: {}, condFirst: {},
    // per damage type: hits and their amount before the target's HP clamps it (damageApplied `amount`): the per-hit
    // amount moves with the target's HP only for damage computed from it (hpCheck)
    hits: { phys: 0, arts: 0, true: 0, elemental: 0, other: 0 }, amount: { phys: 0, arts: 0, true: 0, elemental: 0, other: 0 },
    // enemies knocked out (not leaks) and counted leaks; the enemies in its range, sampled once a second (mean, max)
    kills: 0, leaks: 0, crowd: { mean: 0, max: 0 },
    // its own summons on the field at once at most, and how many took the field in all (at most SUMMONS_SEEN_MAX);
    // the window share it held 起飞 (flag `liftoff`)
    summonsMax: 0, summonsMade: 0, liftoff: 0,
    // the hold of its summons: enemy-seconds they blocked (Σ over its live summons of enemies blocked × tick), summons
    // knocked out, the time of the first counted leak (null: none) and the seconds from the first spawn to it (the
    // window's end when nothing leaked)
    summonBlocked: 0, summonsDown: 0, firstLeakAt: null, heldFor: 0, wall: withWall,
    // when the operator fell (`standing: false` only; null: it stood)
    fellAt: null,
    // `single`: the enemy, its HP, knock-outs and the first one's time
    single: single ? { key: single, hp: num(m.gd.enemy(single)?.stats?.maxHp) * num(p.mods.hpMul || 1), kills: 0, firstKillAt: null } : null,
  };
  let op = null;
  let sup = null;
  // its skill counts as running for a hit while the skill is active, or for a hit the sim marks as skill damage (an
  // instant skill: the cast, the next attack it charges or a counter it triggers is over before the tick ends)
  const inSkillNow = (dmg) => op.skill && op.skill.kind !== 'passive' && (op.skill.active || !!dmg?.isSkill);
  const note = (src, target, v, dmg = null) => {
    if (src !== op) out.bySummon[src.defId || 'summon'] = (out.bySummon[src.defId || 'summon'] || 0) + v;
    if (target?.isFlying) out.airDmg += v;
    if (target?.defId && !spawnKeys.has(target.defId)) out.toSpawned += v;
    if (inSkillNow(dmg)) out.inSkill += v;
    else out.outSkill += v;
    if (out.firstHit == null) out.firstHit = b.time;
  };
  try {
    const w = watch(b, () => op, { displace: !supplier });
    b.on('damageApplied', (c) => {
      const src = c?.credit || c?.source;
      if (!op || !src || !ownedBy(src, op) || c.target?.side === 'ally') return;
      const v = num(c.hpRemoved);
      if (!(v > 0)) return;
      const ty = c.dmg?.type;
      const k = Object.hasOwn(out.hits, ty) ? ty : 'other';
      out.dmg[k] += v;
      out.hits[k]++;
      out.amount[k] += Math.max(v, num(c.amount));
      note(src, c.target, v, c.dmg);
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.on('death', (c) => {
      const e = c?.unit;
      if (op && e && e !== op && e.side === 'ally' && e.kind === 'token' && ownedBy(e, op)) out.summonsDown++;
      if (!op || !e || e.side !== 'enemy' || c.reason === 'leak') return;
      out.kills++;
      const s = out.single;
      // the single target: a fresh copy at once where it fell, walking on to the objective (bounded: SINGLE_KILLS_MAX)
      if (!s || e.defId !== s.key || s.kills >= SINGLE_KILLS_MAX) return;
      s.kills++;
      if (s.firstKillAt == null) s.firstKillAt = b.time;
      const at = [Math.round(num(e.y)), Math.round(num(e.x))];
      b.spawnEnemy(s.key, {
        pos: [num(e.y), num(e.x)], route: { motion: 'WALK', start: at, end: p.end, checkpoints: [] },
        mods: { ...p.mods }, ownerPlayerId: 'probe',
      });
    }, { priority: -9000, owner: 'prts-unit-profile' });
    // 流失 on enemies (no damage hooks: attack/health.js loseHp → applyHpDecrease, kind 'hpLoss')
    b.on('hpChanged', (c) => {
      const src = c?.credit || c?.source;
      if (!op || c?.kind !== 'hpLoss' || !src || !ownedBy(src, op) || c.target?.side === 'ally' || !(num(c.delta) < 0)) return;
      out.dmg.hpLoss += -num(c.delta);
      note(src, c.target, -num(c.delta));
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.on('enemyAttackStart', (c) => {
      if (op && Array.isArray(c?.targets) && c.targets.includes(op)) out.attackedBy++;
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.on('damageOutput', (c) => {
      const src = c?.source;
      if (!op || !src || !ownedBy(c.credit || src, op) || c.target?.side === 'ally' || !c.dmg) return;
      const ty = c.dmg.type;
      const ss = src.s || null;
      if (ty === 'phys') {
        for (let i = 0; i < DEF_GRID.length; i++) out.vsDef[i] += calculateBaseDamage(c.dmg, ty, { def: DEF_GRID[i], res: 0 }, ss, c.target);
      } else if (ty === 'arts') {
        for (let i = 0; i < RES_GRID.length; i++) out.vsRes[i] += calculateBaseDamage(c.dmg, ty, { def: 0, res: RES_GRID[i] }, ss, c.target);
      } else {
        out.flat += num(c.amount);
      }
      const raw = calculateBaseDamage(c.dmg, ty, { def: 0, res: 0 }, ss, c.target);
      // a status, or an element burst's lock (attack/element.js: buff `<element>Burst`, flag `burstLock`), and its source
      const st = [];
      for (const bf of c.target.buffs || []) {
        const k = bf?.status || (bf?.flags?.burstLock ? `burst:${String(bf.key).replace(/Burst$/, '')}` : null);
        if (!k || st.some((x) => x.k === k) || st.length >= 4) continue;
        const s = bf.source;
        st.push({ k, by: !s ? 'none' : ownedBy(s, op) ? 'self' : sup && s === sup ? 'supplier' : s.side === 'enemy' ? 'enemy' : String(s.defId || 'other') });
      }
      for (const { k, by } of st.length ? st : [{ k: '', by: '' }]) {
        const e = out.cond[k] || (out.cond[k] = { dmg: 0, hits: 0, by: {} });
        e.dmg += raw;
        e.hits++;
        if (by) e.by[by] = (e.by[by] || 0) + 1;
        if (k && out.condFirst[k] == null) out.condFirst[k] = b.time;
      }
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.on('elementHit', (c) => {
      if (!op || !c?.source || !ownedBy(c.credit || c.source, op)) return;
      const el = String(c.dmg?.element || 'element');
      out.element[el] = (out.element[el] || 0) + num(c.dmg?.amount) * (Number.isFinite(c.dmg?.mul) ? c.dmg.mul : 1);
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.on('elementBurst', (c) => {
      const src = c?.credit || c?.source;
      if (op && src && ownedBy(src, op)) out.bursts++;
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.start();
    op = unitOf(b, 1);
    const wu = unitOf(b, 2);
    sup = supplier ? unitOf(b, 3) : null;
    if (!op || (withWall && !wu) || (supplier && !sup)) return null;
    // the wall and the supplier are scaffolding (invulnerable); the operator is hittable but never falls (keepStanding)
    for (const u of [wu, sup]) if (u) b.addBuff(u, { key: 'probe:hold', flags: { invulnerable: true }, persist: true });
    const stand = standing ? keepStanding(b, op) : { prevented: 0, tick() {} };
    if (wu) {
      b.applyStatus(wu, 'disarm', { duration: seconds + 10, source: wu });
      b.applyStatus(wu, 'silence', { duration: seconds + 10, source: wu });
    }
    const ticks = Math.ceil(seconds / TICK);
    const perSecond = Math.max(1, Math.round(1 / TICK));
    let samples = 0;
    let crowd = 0;
    let lifted = 0;
    const made = new Set();
    for (let i = 0; i < ticks && !b.finished; i++) { // loop-cap: the window's ticks
      b.step();
      stand.tick();
      w.tick();
      if (op.alive && !op.isDown) out.blocked += (op.blocking?.length || 0) * TICK;
      else if (out.fellAt == null) out.fellAt = b.time;
      if (op.s?.flags?.liftoff) lifted++;
      if (out.firstLeakAt == null && num(b.leakedCount) > 0) out.firstLeakAt = b.time;
      for (const u of b.allyUnits || []) {
        if (!u || u === op || u.kind !== 'token' || !u.alive || !ownedBy(u, op)) continue;
        if (made.size < SUMMONS_SEEN_MAX) made.add(u);
        out.summonBlocked += (u.blocking?.length || 0) * TICK;
      }
      if (i % perSecond === 0) {
        const keys = op.rangeKeys || op.baseRangeKeys || [];
        const n = typeof b.enemiesInKeys === 'function' ? b.enemiesInKeys(keys, op, op.profile).length : 0;
        samples++;
        crowd += n;
        out.crowd.max = Math.max(out.crowd.max, n);
        const mine = (b.allyUnits || []).filter((u) => u && u !== op && u.kind === 'token' && u.alive && ownedBy(u, op)).length;
        out.summonsMax = Math.max(out.summonsMax, mine);
      }
    }
    out.crowd.mean = samples > 0 ? crowd / samples : 0;
    out.liftoff = ticks > 0 ? lifted / ticks : 0;
    out.summonsMade = made.size;
    out.leaks = num(b.leakedCount);
    out.heldFor = Math.max(0, (out.firstLeakAt ?? b.time) - t0);
    out.skill = w.skill();
    out.control = { ...w.control };
    out.controlSeconds = w.controlSeconds;
    out.hardSeconds = w.hardSeconds;
    out.moved = w.moved;
    out.rangedUnblocked = w.rangedUnblocked;
    out.attacks = w.attacks;
    out.summons = (b.allyUnits || []).filter((u) => u && u !== op && u.kind === 'token' && ownedBy(u, op)).length;
    // what it took (HP lost before each restore) and the lethal hits keepStanding stopped
    out.taken = num(op.stats?.taken);
    out.saved = stand.prevented;
  } catch {
    return null;
  }
  out.total = out.dmg.phys + out.dmg.arts + out.dmg.true + out.dmg.elemental + out.dmg.other + out.dmg.hpLoss;
  // the HP-based share: true, elemental and 流失 (the types a percent-of-HP effect deals)
  out.hpBased = out.dmg.true + out.dmg.elemental + out.dmg.hpLoss;
  return out;
}

/**
 * Probe "support" (header; the operator invulnerable: its own survival is the ladder's) at ladder step `step`; with `unit` null the blocker alone (the baseline, no patients).
 * Returns { step, blockerFell, blockerTaken, heal (effective, on allies other than its own units), healInSkill,
 * healTargets, bySummon, patientDrain (HP the patients lost to the drain), buffSeconds, shield, buffKeys, skill } or null.
 */
function supportProbe(m, p, unit, def, pos, map, seconds, step, blocker = null) {
  const wid = blocker || prtsStandardBlocker(m.gd);
  const wall = laneTileFrom(map, 'melee', p.tiles, WALL_INDEX);
  if (!wid || !wall) return null;
  const wrec = m.gd.chess(wid);
  const laneKeys = p.tiles.map(([r, c]) => tileKey(r, c));
  const wallDir = bestDir(wrec, wall[0], wall[1], laneKeys).dir;
  const units = [{ uid: 2, kind: 'chess', chessId: wid, row: wall[0], col: wall[1], dir: wallDir, items: [] }];
  if (unit) {
    const at = anyTile(def, pos, map, p.tiles, wall, new Set());
    if (!at) return null;
    units.unshift({ ...unit, uid: 1, row: at.r, col: at.c, dir: at.dir });
    const taken = new Set([at.k, tileKey(wall[0], wall[1])]);
    patientTiles(map, p.tiles, at.area, at.r, at.c, taken, PATIENTS).forEach((t, i) => {
      units.push({ uid: 3 + i, kind: 'chess', chessId: wid, row: t.r, col: t.c, dir: wallDir, items: [] });
      taken.add(t.k);
    });
    // its summons: a healing one over the blocker and the patients (the hurt allies), others over the lane
    if (!unit.diy) {
      const hurt = units.filter((u) => u.uid !== 1).map((u) => tileKey(u.row, u.col));
      units.push(...tokenInputs(summonUnits(m, unit.chessId, map, taken, { healKeys: hurt, laneKeys: p.tiles.slice(0, WALL_INDEX + 1).map(([r, c]) => tileKey(r, c)), ownerArea: at.area })));
    }
  }
  const { ground, t0 } = windowSpawns(m.gd, p, seconds, step);
  const b = newProbe(m, p, units, ground, seconds);
  if (!b) return null;
  const out = {
    step, t0, blockerFell: null, blockerTaken: 0, heal: 0, healInSkill: 0, healTargets: 0, bySummon: {}, patients: 0,
    patientDrain: 0, buffSeconds: 0, shield: 0, buffKeys: [],
  };
  let op = null;
  const targets = new Set();
  try {
    const w = watch(b, () => op);
    b.on('hpChanged', (c) => {
      const src = c?.credit || c?.source;
      if (!op || !src || !(num(c.delta) > 0) || c.target?.side !== 'ally' || !ownedBy(src, op) || ownedBy(c.target, op)) return;
      out.heal += num(c.delta);
      if (src !== op) out.bySummon[src.defId || 'summon'] = (out.bySummon[src.defId || 'summon'] || 0) + num(c.delta);
      if (op.skill?.active && op.skill.kind !== 'passive') out.healInSkill += num(c.delta);
      targets.add(c.target);
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.start();
    op = unit ? unitOf(b, 1) : null;
    const wu = unitOf(b, 2);
    if (!wu || (unit && !op)) return null;
    // the operator itself does not fall here (its own survival is the hold ladder's): what it gives is measured to the end
    if (op) b.addBuff(op, { key: 'probe:hold', flags: { invulnerable: true }, persist: true });
    const patients = [];
    for (let i = 0; i < PATIENTS; i++) {
      const u = unitOf(b, 3 + i);
      if (!u) continue;
      b.applyStatus(u, 'disarm', { duration: seconds + 10, source: u });
      b.applyStatus(u, 'silence', { duration: seconds + 10, source: u });
      patients.push(u);
    }
    out.patients = patients.length;
    const ticks = Math.ceil(seconds / TICK);
    for (let i = 0; i < ticks && !b.finished; i++) { // loop-cap: the window's ticks
      // the patients' drain (bot tuning PATIENT_DRAIN): a direct HP loss, never below 1, so the healing demand is steady
      for (const u of patients) {
        if (!u.alive || !(u.s?.maxHp > 0)) continue;
        const loss = Math.min(Math.max(0, u.hp - 1), u.s.maxHp * PATIENT_DRAIN * TICK);
        u.hp -= loss;
        out.patientDrain += loss;
      }
      b.step();
      w.tick();
      if (out.blockerFell == null && (!wu.alive || wu.isDown)) out.blockerFell = b.time;
    }
    out.blockerTaken = num(wu.stats?.taken);
    out.healTargets = targets.size;
    out.buffSeconds = w.buffSeconds;
    out.shield = w.shield;
    out.buffKeys = w.buffKeys;
    if (unit) out.skill = w.skill();
  } catch {
    return null;
  }
  return out;
}

/**
 * The answers probe's enemies of band `bi` by data criteria, keyed by botPrtsWave.js prtsEnemyTraits trait keys: `stealth`
 * (data acTypes INVISIBLE, as prtsEnemyTraits reads it) and `unblockable` (handbook text, TEXT_CLASSES `unblockable`):
 * the band's own enemies first (prtsBandTargets keys), else the data's; the lowest data HP, then key.
 */
const answerMemo = new WeakMap();
function answerEnemies(gd, bi) {
  let memo = answerMemo.get(gd);
  if (!memo) {
    memo = new Map();
    answerMemo.set(gd, memo);
  }
  if (memo.has(bi)) return memo.get(bi);
  const band = new Set(prtsBandTargets(gd, bi).keys);
  const tests = {
    stealth: (e) => (e.acTypes || []).includes('INVISIBLE'),
    unblockable: (e) => (e.abilities || []).some((a) => UNBLOCKABLE_RE.test(String(a?.text || ''))),
  };
  const v = {};
  for (const [trait, ok] of Object.entries(tests)) {
    const all = Object.entries(gd?.raw?.enemies || {}).filter(([, e]) => e && ok(e));
    const pick = (list) => list.sort((a, b) => num(a[1].stats?.maxHp) - num(b[1].stats?.maxHp) || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? null;
    v[trait] = pick(all.filter(([k]) => band.has(k))) || pick(all);
  }
  memo.set(bi, v);
  return v;
}

/**
 * Probe "answers": the operator alone (invulnerable, no wall, so nothing else blocks or reveals) on its usual tile beside
 * the block point, against one enemy per wave trait (answerEnemies; the lane's flyer for `fly`) at DEAL_HP_MUL × HP and
 * ANSWER_SPEED_MUL speed, spaced out. Read per trait: HP it removed from that enemy; for stealth also the HP removed
 * while the enemy was still hidden (targeting.js enemyStealthed: area damage that gets through) and the 反隐 it put on
 * enemies (status `reveal`, in and outside its skill). { stealth, unblockable, fly } or null.
 */
function answersProbe(m, p, unit, def, pos, map, seconds, bi) {
  const wall = laneTileFrom(map, 'melee', p.tiles, WALL_INDEX);
  if (!wall) return null;
  const at = anyTile(def, pos, map, p.tiles, wall, new Set());
  if (!at) return null;
  const keys = { ...answerEnemies(m.gd, bi), fly: p.flyKey };
  const mods = { ...p.mods, hpMul: num(p.mods.hpMul || 1) * DEAL_HP_MUL, speedMul: num(p.mods.speedMul || 1) * ANSWER_SPEED_MUL };
  const spawns = [];
  let t = Math.max(1, windowSpawns(m.gd, p, seconds).t0);
  for (const trait of ['stealth', 'unblockable', 'fly']) {
    if (!keys[trait]) continue;
    spawns.push({ time: t, enemyKey: keys[trait], routeIndex: trait === 'fly' ? 1 : 0, count: 1, interval: 0, mods, tag: null });
    t += 4;
  }
  if (!spawns.length) return null;
  const sums = unit.diy ? [] : summonUnits(m, unit.chessId, map, new Set([at.k]), { healKeys: [at.k], laneKeys: p.tiles.map(([r, c]) => tileKey(r, c)), ownerArea: at.area });
  const b = newProbe(m, p, [{ ...unit, uid: 1, row: at.r, col: at.c, dir: at.dir }, ...tokenInputs(sums)], spawns, seconds);
  if (!b) return null;
  const out = { keys, stealth: { dmg: 0, hidden: 0, visibleUnblocked: 0, reveal: 0, revealInSkill: 0 }, unblockable: { dmg: 0 }, fly: { dmg: 0 } };
  const traitOf = new Map(Object.entries(keys).filter(([, k]) => k).map(([tr, k]) => [k, tr]));
  let op = null;
  const until = new Map();
  try {
    const add = (c, v) => {
      const tr = traitOf.get(c.target?.defId);
      if (!tr) return;
      out[tr].dmg += v;
      if (tr === 'stealth' && enemyStealthed(c.target)) out.stealth.hidden += v;
      // hit while visible and not blocked by it: something lifted its 隐匿 (nothing else is on this field)
      else if (tr === 'stealth' && c.target.blockedBy !== op) out.stealth.visibleUnblocked += v;
    };
    b.on('damageApplied', (c) => {
      const src = c?.credit || c?.source;
      if (op && src && ownedBy(src, op) && num(c.hpRemoved) > 0) add(c, num(c.hpRemoved));
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.on('hpChanged', (c) => {
      const src = c?.credit || c?.source;
      if (op && c?.kind === 'hpLoss' && src && ownedBy(src, op) && num(c.delta) < 0) add(c, -num(c.delta));
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.on('statusApplied', (c) => {
      if (!op || c?.status !== 'reveal' || !c.source || !ownedBy(c.source, op) || c.target?.side === 'ally') return;
      const d = num(c.duration);
      if (!(d > 0) || !Number.isFinite(d)) return;
      const k = String(c.target.id);
      const add = Math.max(0, b.time + d - Math.max(b.time, until.get(k) ?? 0));
      until.set(k, Math.max(until.get(k) ?? 0, b.time + d));
      out.stealth.reveal += add;
      if (op.skill?.active && op.skill.kind !== 'passive') out.stealth.revealInSkill += add;
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.start();
    op = unitOf(b, 1);
    if (!op) return null;
    b.addBuff(op, { key: 'probe:hold', flags: { invulnerable: true }, persist: true });
    const ticks = Math.ceil(seconds / TICK);
    for (let i = 0; i < ticks && !b.finished; i++) b.step(); // loop-cap: the window's ticks
  } catch {
    return null;
  }
  const win = Math.max(1, seconds - spawns[0].time);
  for (const tr of ['stealth', 'unblockable', 'fly']) out[tr].dps = out[tr].dmg / win;
  out.stealth.hiddenDps = out.stealth.hidden / win;
  // an aura that lifts 隐匿 with no status: inferred from hits on the visible, unblocked stealthed enemy
  out.stealth.revealInferred = out.stealth.reveal === 0 && out.stealth.visibleUnblocked > 0;
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// the boss probe (header): the data's own boss fights

const bossModeMemo = new WeakMap();
const bossMemo = new WeakMap();

/**
 * The data's hardest co-op mode: the config modes of type MULTI with a boss round, the last in the data's own mode order
 * (`sortId`, then id; 终极, difficulty ABYSS, in this season's data), and its GameData over the same data (the probe
 * match's constructor). { id, gd } or null.
 */
function bossMode(gd) {
  if (bossModeMemo.has(gd)) return bossModeMemo.get(gd);
  let best = null;
  for (const [id, md] of Object.entries(gd?.config?.modes || {})) {
    if (!md || md.type !== 'MULTI' || md.inScope === false || !Number.isInteger(md.bossRound)) continue;
    const s = num(md.sortId);
    if (!best || s > best.s || (s === best.s && id > best.id)) best = { id, s };
  }
  let v = null;
  if (best && typeof gd.constructor === 'function') {
    try {
      v = { id: best.id, gd: new gd.constructor(gd.raw, best.id) };
    } catch {
      v = null;
    }
  }
  bossModeMemo.set(gd, v);
  return v;
}

/**
 * The escorts' ground lane over the own board of a boss template (`routes`): the template's left-half ground route
 * (waves.js leftFirstRoute, the left player's lane of a pair field), its stage path (groundPathsWithDevices: the start
 * to its first move, else to its end) mapped from the boss field onto the board (board.js boardTileOf 'bossL': rows
 * +7), own-board tiles only, in walking order; an objective on the board is left out (as laneTiles).
 */
function bossLaneTiles(stage, routes) {
  const i = leftFirstRoute(routes, false);
  const rt = i >= 0 ? routes[i] : null;
  if (!rt || !Array.isArray(rt.start)) return [];
  const paths = stage.groundPathsWithDevices || stage.groundPaths || {};
  const mv = Array.isArray(rt.steps) ? rt.steps.find((x) => x && x.t === 'move' && Array.isArray(x.p)) : null;
  const to = [mv?.p, rt.end].find((t) => Array.isArray(t) && Array.isArray(paths[`${rt.start[0]},${rt.start[1]}->${t[0]},${t[1]}`]));
  if (!to) return [];
  const own = [];
  for (const [r, c] of paths[`${rt.start[0]},${rt.start[1]}->${to[0]},${to[1]}`]) {
    const [br, bc] = boardTileOf('bossL', r, c);
    if (br < FIELD.r0 || br > FIELD.r1 || bc < 0 || bc > FIELD.c1) continue;
    const last = own[own.length - 1];
    if (!last || last[0] !== br || last[1] !== bc) own.push([br, bc]);
  }
  const [er, ec] = boardTileOf('bossL', to[0], to[1]);
  if (own.length > 1 && inField(er, ec)) own.pop();
  return own;
}

/**
 * One leader's fight as the probe plays it (header), cached per data source: the hardest co-op mode (bossMode), the
 * leader's template of that mode (data/bosses.json `templates[mode]`: round and template), built by waves.js
 * buildBossWave as the match builds it (its literal escorts, the template's standard set, as bandPressure; the round's
 * enemy scale on the escorts, none on the leader, whose HP is the pool), the reference stage's boss half
 * (buildDeployMap `field: 'bossL'`), the escorts' lane (bossLaneTiles) and the wall's tile on it, the pool of BOSS_SEATS
 * seats (finalAssault.js bossPoolHp), the mode's draw weight of the leader (gamedata bossWeights) and the countdown of
 * the fight in game seconds (bossLevelTime × combatTimeScale). Null when the data lacks a part of it.
 */
function bossSetup(gd, bossId) {
  let memo = bossMemo.get(gd);
  if (!memo) {
    memo = new Map();
    bossMemo.set(gd, memo);
  }
  if (memo.has(bossId)) return memo.get(bossId);
  let v = null;
  const mode = bossMode(gd);
  const ref = refStage(gd);
  const boss = gd?.boss?.(bossId);
  const tpl = boss?.templates?.[mode?.id];
  if (mode && ref && boss && tpl && Number.isInteger(tpl.round)) {
    const bgd = mode.gd;
    const hidden = !!boss.hidden;
    const weight = num((bgd.bossWeights?.(hidden) || []).find(([id]) => id === bossId)?.[1]);
    let wave;
    try {
      wave = buildBossWave(bgd, null, { picks: [] }, tpl.round, { bossId, solo: false });
    } catch {
      wave = null;
    }
    const tiles = wave && wave.templateId === tpl.template ? bossLaneTiles(ref.stage, wave.routes) : [];
    const map = buildDeployMap(ref.stage, { field: 'bossL' });
    const wall = tiles.length > WALL_INDEX + 1 ? laneTileFrom(map, 'melee', tiles, WALL_INDEX) : null;
    if (weight > 0 && wall && wave.spawns.some((s) => s.tag === 'boss')) {
      // the leader's plain DEF / RES: its data record under the template's own stat overrides (waves.json `overrides`,
      // what the fight starts it with), before any buff of the fight
      const st = { ...(bgd.enemy?.(boss.enemyKey)?.stats || {}), ...(wave.overrides?.[boss.enemyKey]?.stats || {}) };
      v = {
        bossId, enemyKey: boss.enemyKey, hidden, weight, modeId: mode.id, gd: bgd, round: tpl.round, template: tpl.template,
        stageId: ref.id, wave, map, tiles, wall, hp: bossPoolHp(bgd, bossId, BOSS_SEATS),
        countdown: num(bgd.bossLevelTime?.(tpl.round)) * num(bgd.combatTimeScale || 1),
        plain: { def: num(st.def), res: num(st.res) },
      };
    }
  }
  memo.set(bossId, v);
  return v;
}

/**
 * Probe "boss" (header) of leader setup `s` (bossSetup): the operator on the tile kind `place` by the standard wall on
 * the escorts' lane, its summons as in the deal probe, the template's spawns and routes, a fresh pool of `s.hp`, for
 * `seconds`. Returns { bossId, hidden, pool, window, bossAt (the leader's spawn time), boss (HP removed from the
 * leader), inSkill, outSkill, parts, escorts, escortKills, share (of the pool removed), cleared, statuses (seconds on
 * the leader per status it put there, overlaps once), refused (applications the leader refused per status: immune, a
 * cancel, 无敌 and 无法选中), element (build-up on the leader per element), bursts, skill, taken, saved, tile, place } or
 * null.
 */
function bossProbe(m, s, unit, def, pos, place, seconds) {
  const wid = prtsStandardBlocker(m.gd);
  if (!wid || typeof m?.newBattle !== 'function') return null;
  const at = place === 'front' ? sideTile(def, pos, s.map, s.tiles, s.wall, new Set(), 'front') : anyTile(def, pos, s.map, s.tiles, s.wall, new Set());
  if (!at) return null;
  const laneKeys = s.tiles.map(([r, c]) => tileKey(r, c));
  const wallDir = bestDir(m.gd.chess(wid), s.wall[0], s.wall[1], laneKeys).dir;
  const units = [
    { ...unit, uid: 1, row: at.r, col: at.c, dir: at.dir },
    { uid: 2, kind: 'chess', chessId: wid, row: s.wall[0], col: s.wall[1], dir: wallDir, items: [] },
  ];
  if (!unit.diy) {
    const taken = new Set(units.map((u) => tileKey(u.row, u.col)));
    const front = s.tiles.slice(0, WALL_INDEX + 1).map(([r, c]) => tileKey(r, c));
    units.push(...tokenInputs(summonUnits(m, unit.chessId, s.map, taken, { healKeys: [tileKey(s.wall[0], s.wall[1]), at.k], laneKeys: front, ownerArea: at.area })));
  }
  const spawns = s.wave.spawns
    .filter((x) => x && typeof x.enemyKey === 'string' && m.gd.enemy(x.enemyKey))
    .map((x) => ({ ...x, mods: { ...(x.mods || {}) }, ownerPlayerId: 'probe' }));
  const pool = new SharedBossPool(s.hp);
  let b;
  try {
    b = m.newBattle({
      seed: PROBE_SEED, kind: s.hidden ? 'hidden' : 'boss', modeId: s.modeId, round: s.round, stageId: s.stageId,
      rect: { ...GEO.BOSS_RECT }, timeLimit: seconds + 30,
      players: [{ playerId: 'probe', seat: 0, side: 'L', colOffset: 0, bonds: {}, units }],
      spawns, routes: s.wave.routes, sharedBoss: pool,
      // the boss round's flags as the match sets them (bossRounds.js: no layer gains, the round's enemy scale for the
      // leaders' mid-fight summons); no stage devices, as every probe
      flags: { layerGainsEnabled: false, ...(s.gd.dp || {}), enemyScale: s.gd.enemyScale(s.round) },
      fieldId: 'probe-boss', enemyOverrides: s.wave.overrides || {}, waveId: s.wave.templateId, bossId: s.bossId,
      recordEvents: false, devices: false,
    }, { preview: true });
  } catch {
    return null;
  }
  if (!b || typeof b.step !== 'function' || typeof b.start !== 'function' || typeof b.on !== 'function') return null;
  probeCount++;
  const out = {
    bossId: s.bossId, hidden: s.hidden, pool: s.hp, window: seconds, bossAt: null, tile: at.k, place: at.kind,
    boss: 0, inSkill: 0, outSkill: 0, parts: 0, escorts: 0, escortKills: 0, share: 0, cleared: false,
    statuses: {}, refused: {}, element: {}, bursts: 0, skill: null, taken: 0, saved: 0,
    // its direct hits on the leader (physical, arts, true): the damage they did (damageApplied `amount`, after the
    // leader's own injury effects: dodge, damage-taken multipliers, barriers, the hit limit) and the same hits
    // recomputed on the leader's plain DEF / RES with the sim's formula (calculateBaseDamage at damageOutput): their
    // ratio is how much the leader's mechanics take off what its armour alone leaves (bossBenchmarks)
    plainHits: 0, plainDmg: 0, plainApplied: 0,
  };
  let op = null;
  const until = new Map();
  const direct = new WeakSet();
  const inSkillNow = (dmg) => op.skill && op.skill.kind !== 'passive' && (op.skill.active || !!dmg?.isSkill);
  const note = (target, v, dmg) => {
    if (target?.isBoss) {
      out.boss += v;
      if (inSkillNow(dmg)) out.inSkill += v;
      else out.outSkill += v;
    } else if (target?.tag === 'part') out.parts += v;
    else out.escorts += v;
  };
  try {
    const w = watch(b, () => op);
    b.on('damageOutput', (c) => {
      const src = c?.source;
      const ty = c?.dmg?.type;
      if (!op || !src || !ownedBy(c.credit || src, op) || !c.target?.isBoss || !PLAIN_TYPES.has(ty)) return;
      out.plainHits++;
      out.plainDmg += calculateBaseDamage(c.dmg, ty, s.plain, src.s || null, c.target);
      direct.add(c.dmg);
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.on('damageApplied', (c) => {
      const src = c?.credit || c?.source;
      if (!op || !src || !ownedBy(src, op) || c.target?.side !== 'enemy') return;
      if (c.target.isBoss && c.dmg && direct.has(c.dmg)) out.plainApplied += Math.max(0, num(c.amount));
      if (!(num(c.hpRemoved) > 0)) return;
      note(c.target, num(c.hpRemoved), c.dmg);
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.on('hpChanged', (c) => {
      const src = c?.credit || c?.source;
      if (!op || c?.kind !== 'hpLoss' || !src || !ownedBy(src, op) || c.target?.side !== 'enemy' || !(num(c.delta) < 0)) return;
      note(c.target, -num(c.delta), null);
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.on('death', (c) => {
      const e = c?.unit;
      if (op && e?.side === 'enemy' && c.reason !== 'leak' && !e.isBoss && e.tag !== 'part') out.escortKills++;
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.on('enemySpawn', (c) => {
      if (out.bossAt == null && c?.enemy?.isBoss) out.bossAt = b.time;
    }, { priority: -9000, owner: 'prts-unit-profile' });
    // statuses on the leader: seconds covered, an overlap counted once (as watch's control); an unending one to the end
    b.on('statusApplied', (c) => {
      if (!op || !c?.target?.isBoss || !c.source || !ownedBy(c.source, op) || typeof c.status !== 'string') return;
      const d = Math.min(num(c.duration) || 0, Math.max(0, seconds - b.time));
      if (!(d > 0)) return;
      const from = Math.max(b.time, until.get(c.status) ?? 0);
      out.statuses[c.status] = (out.statuses[c.status] || 0) + Math.max(0, b.time + d - from);
      until.set(c.status, Math.max(until.get(c.status) ?? 0, b.time + d));
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.on('elementHit', (c) => {
      if (!op || !c?.target?.isBoss || !c.source || !ownedBy(c.credit || c.source, op)) return;
      const el = String(c.dmg?.element || 'element');
      out.element[el] = (out.element[el] || 0) + num(c.dmg?.amount) * (Number.isFinite(c.dmg?.mul) ? c.dmg.mul : 1);
    }, { priority: -9000, owner: 'prts-unit-profile' });
    b.on('elementBurst', (c) => {
      const src = c?.credit || c?.source;
      if (op && src && ownedBy(src, op) && c.target?.isBoss) out.bursts++;
    }, { priority: -9000, owner: 'prts-unit-profile' });
    // a status the leader refused (Battle.applyStatus returns false: immune, a beforeStatus cancel, 无敌 and 无法选中)
    const apply0 = b.applyStatus;
    b.applyStatus = function probeStatus(target, key, opts = {}) {
      const ok = apply0.call(this, target, key, opts);
      try {
        if (!ok && op && target?.isBoss && target.alive && opts?.source && ownedBy(opts.source, op) && typeof key === 'string') {
          out.refused[key] = (out.refused[key] || 0) + 1;
        }
      } catch { /* a probe never breaks */ }
      return ok;
    };
    b.start();
    op = unitOf(b, 1);
    const wu = unitOf(b, 2);
    if (!op || !wu) return null;
    b.addBuff(wu, { key: 'probe:hold', flags: { invulnerable: true }, persist: true });
    b.applyStatus(wu, 'disarm', { duration: seconds + 10, source: wu });
    b.applyStatus(wu, 'silence', { duration: seconds + 10, source: wu });
    const stand = keepStanding(b, op);
    const ticks = Math.ceil(seconds / TICK);
    for (let i = 0; i < ticks && !b.finished; i++) { // loop-cap: the window's ticks
      b.step();
      stand.tick();
      w.tick();
    }
    out.skill = w.skill();
    out.taken = num(op.stats?.taken);
    out.saved = stand.prevented;
  } catch {
    return null;
  }
  out.share = pool.maxHp > 0 ? Math.max(0, pool.maxHp - Math.max(0, pool.hp)) / pool.maxHp : 0;
  out.cleared = pool.hp <= 0;
  return out;
}

/** A leader's armour ratio (bossBenchmarks) from one boss probe: damage done / the same hits on its plain armour. */
const armourRatio = (r) => (r && r.plainHits > 0 && r.plainDmg > 0 ? r.plainApplied / r.plainDmg : null);

const benchMemo = new WeakMap();

/**
 * Which leaders are damage benchmarks (header; the boss damage ranks read only these), cached per data source: the
 * reference dealers — the data's plain physical and plain arts dealer (plainDealer: dataContext's dealer rule, one per
 * damage type, since a leader's mechanic can stop one type only: an arts barrier) — each fought in the boss probe
 * against each leader, behind the standard wall. Per leader and reference { ratio, hits }: ratio = the damage its direct
 * hits did / the same hits recomputed on the leader's plain DEF / RES (bossProbe `plainApplied` / `plainDmg`) — 1 when
 * only the leader's armour stands between the hits and its HP, far below 1 when its mechanics take damage off (a
 * damage-taken reduction, dodging, a barrier, invulnerable phases). `ratio` = the lowest of the references that hit it;
 * a leader is a benchmark when that is at least BOSS_TAKEN_MIN; one no reference hit (ratio null) is not one.
 * { refs: { phys, arts }, bosses: { id: { ratio, benchmark, by: { phys: { ratio, hits }, arts } } } } or null.
 */
function bossBenchmarks(m) {
  const gd = m?.gd;
  if (!gd || typeof m?.newBattle !== 'function') return null;
  const c = cacheOf(benchMemo, m.ds || gd);
  if (c.has('bench')) return c.get('bench');
  const refs = { phys: plainDealer(gd, ['phys'])?.id ?? null, arts: plainDealer(gd, ['arts'])?.id ?? null };
  const bosses = {};
  for (const id of Object.keys(gd.raw?.bosses || {}).sort()) { // loop-cap: the data's leaders (data/bosses.json)
    const s = bossSetup(gd, id);
    if (!s) continue;
    const by = {};
    for (const [ty, ref] of Object.entries(refs)) { // loop-cap: two reference dealers
      const rec = ref ? gd.chess(ref) : null;
      if (!rec) continue;
      const r = bossProbe(m, s, { kind: 'chess', chessId: ref, items: [] }, rec, positionClass(rec), 'behind', BOSS_SECONDS);
      by[ty] = { ratio: armourRatio(r), hits: r ? r.plainHits : 0 };
    }
    const seen = Object.values(by).map((x) => x.ratio).filter((x) => x != null);
    const ratio = seen.length ? Math.min(...seen) : null;
    bosses[id] = { ratio, benchmark: ratio != null && ratio >= BOSS_TAKEN_MIN, by };
  }
  const v = { refs, bosses };
  c.set('bench', v);
  return v;
}

/**
 * The leaders the boss damage ranks read (bossBenchmarks): { refs, min, bosses: { id: { ratio, benchmark, by } } } —
 * the table generator stores it in the last band's context (`bossBench`), so the flags are part of the table. Null
 * without probe battles.
 */
export function prtsBossBenchmarks(m) {
  const v = bossBenchmarks(m);
  return v ? { refs: v.refs, min: BOSS_TAKEN_MIN, bosses: v.bosses } : null;
}

/**
 * The boss readings of an operator (header; the last band, phase 2): one boss probe per leader the hardest co-op mode
 * can draw (bossSetup: its bossWeights / hiddenBossWeights above 0), at the profile's position `place`. Per leader
 * { dps, dpsInSkill, dpsOutSkill, share, partDps, escortDps, escortKills, statuses (uptime share of the leader's time on
 * the field), refused, element (per second), bursts, casts, rank, armour (its own hits' armour ratio, bossBenchmarks),
 * benchmark }; rank = dps × the fight's countdown / the pool: the pools of one seat it alone would remove before the
 * countdown ends (uncapped). Aggregates over the ordinary leaders (`rank`, `min`) and over the hidden-core ones
 * (`hiddenRank`, `hiddenMin`) that are damage benchmarks (`bench`: bossBenchmarks of `ctx`, a leader whose mechanics
 * take damage off is kept as a row and left out of them): the mean weighted by the mode's draw weight (the leader a
 * match meets on average) and the lowest. { modeId, window, bosses, rank, min, hiddenRank, hiddenMin, bench } or null.
 */
function bossReadings(m, unit, def, pos, place, ctx) {
  const ids = Object.keys(m.gd?.raw?.bosses || {}).sort();
  const bench = ctx?.bossBench || prtsBossBenchmarks(m);
  const bosses = {};
  let modeId = null;
  const agg = { false: { w: 0, sum: 0, min: Infinity }, true: { w: 0, sum: 0, min: Infinity } };
  for (const id of ids) { // loop-cap: the data's leaders (data/bosses.json)
    const s = bossSetup(m.gd, id);
    if (!s) continue;
    const r = bossProbe(m, s, unit, def, pos, place, BOSS_SECONDS);
    if (!r) continue;
    modeId = s.modeId;
    const win = Math.max(1, r.window - num(r.bossAt));
    const up = num(r.skill?.uptime);
    const dps = r.boss / win;
    const rank = s.hp > 0 && s.countdown > 0 ? (dps * s.countdown) / s.hp : 0;
    const benchmark = !!bench?.bosses?.[id]?.benchmark;
    bosses[id] = {
      hidden: s.hidden, weight: s.weight, pool: s.hp, countdown: s.countdown, tile: r.tile, place: r.place,
      dps, dpsInSkill: up > 0 ? r.inSkill / (win * up) : 0, dpsOutSkill: up < 1 ? r.outSkill / (win * (1 - up)) : 0,
      share: r.share, cleared: r.cleared, partDps: r.parts / win, escortDps: r.escorts / win, escortKills: r.escortKills,
      statuses: Object.fromEntries(Object.entries(r.statuses).map(([k, v]) => [k, Math.min(1, v / win)])),
      refused: { ...r.refused }, element: Object.fromEntries(Object.entries(r.element).map(([k, v]) => [k, v / win])),
      bursts: r.bursts, casts: num(r.skill?.casts), skillState: r.skill?.state ?? 'none', taken: r.taken, saved: r.saved, rank,
      armour: armourRatio(r), benchmark,
    };
    if (!benchmark) continue;
    const a = agg[String(s.hidden)];
    a.w += s.weight;
    a.sum += s.weight * rank;
    a.min = Math.min(a.min, rank);
  }
  if (!modeId) return null;
  const mean = (a) => (a.w > 0 ? a.sum / a.w : 0);
  const low = (a) => (Number.isFinite(a.min) ? a.min : 0);
  return {
    modeId, window: BOSS_SECONDS, bosses,
    rank: mean(agg.false), min: low(agg.false), hiddenRank: mean(agg.true), hiddenMin: low(agg.true),
    bench: bench ? { refs: { ...bench.refs }, min: bench.min } : null,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// damage by target type and conditions

/** Linear read of a grid at x. */
function gridAt(grid, step, vals, x) {
  const v = Math.max(0, Math.min(grid[grid.length - 1], num(x)));
  const i = Math.min(grid.length - 2, Math.floor(v / step));
  const f = (v - grid[i]) / step;
  return vals[i] * (1 - f) + vals[i + 1] * f;
}

/** Percentile `q` of a sorted list. */
const pct = (list, q) => (list.length ? list[Math.min(list.length - 1, Math.floor(q * (list.length - 1) + 0.5))] : 0);

const targetMemo = new WeakMap();

/**
 * The band's standard targets from data/enemies.json: every enemy the band can field (the factions.json entries of the
 * band's half — `firstHalf` against generation.firstHalfMaxRound — with their N / E keys, and the band template's own
 * keys); plain = (p50 DEF, p50 RES), highDef = (p90 DEF, p50 RES), highRes = (p50 DEF, p90 RES). Round scale mods do not
 * touch DEF or RES (waves.js roundMods: HP, ATK, speed).
 */
export function prtsBandTargets(gd, bi) {
  let memo = targetMemo.get(gd);
  if (!memo) {
    memo = new Map();
    targetMemo.set(gd, memo);
  }
  if (memo.has(bi)) return memo.get(bi);
  const round = bandRound(gd, bi);
  const g = gd.factions?.generation || {};
  const halfMax = Number.isInteger(g.firstHalfMaxRound) ? g.firstHalfMaxRound : Math.floor((Number.isInteger(g.maxLevelCnt) ? g.maxLevelCnt : 15) / 2);
  const half = round <= halfMax;
  const keys = new Set();
  for (const e of Object.values(gd.factions?.entries || {})) {
    if (!e || !!e.firstHalf !== half) continue;
    keys.add(e.key);
    for (const x of [...(e.N || []), ...(e.E || [])]) if (typeof x?.key === 'string') keys.add(x.key);
  }
  for (const s of gd.wave(gd.roundCfg?.(round)?.template)?.spawns || []) if (typeof s?.key === 'string') keys.add(s.key);
  const defs = [];
  const ress = [];
  for (const k of keys) {
    const st = gd.enemy(k)?.stats;
    if (!st) continue;
    defs.push(num(st.def));
    ress.push(num(st.res));
  }
  defs.sort((a, b) => a - b);
  ress.sort((a, b) => a - b);
  const v = {
    n: defs.length,
    keys: [...keys].filter((k) => gd.enemy(k)).sort(),
    plain: { def: pct(defs, P_PLAIN), res: pct(ress, P_PLAIN) },
    highDef: { def: pct(defs, P_HIGH), res: pct(ress, P_PLAIN) },
    highRes: { def: pct(defs, P_PLAIN), res: pct(ress, P_HIGH) },
  };
  memo.set(bi, v);
  return v;
}

/**
 * The single target of band pressure `p` (header): the lane's enemy with the highest data `maxHp` (then key), fought
 * at the band's real HP; null without one.
 */
function singleTarget(gd, p) {
  let best = null;
  for (const s of p.spawns) {
    const hp = num(gd.enemy(s.key)?.stats?.maxHp);
    if (hp > 0 && (!best || hp > best.hp || (hp === best.hp && s.key < best.key))) best = { key: s.key, hp };
  }
  return best ? best.key : null;
}

/** Damage types of the hit tallies (deal probe `hits` / `amount`). */
const HIT_TYPES = Object.freeze(['phys', 'arts', 'true', 'elemental', 'other']);

/**
 * The HP check of a profile (header), for every damage type: its mean amount per hit on the ×DEAL_HP_MUL dummies against
 * the lane reading's (real HP), and `scaled` when the first is over HP_SCALED_RATIO × the second (its amount moved with
 * the target's HP, whatever the type). `keep` = per type the lane reading's damage over the dummy's (the factor the
 * dummy's DEF / RES grids are read at, prtsDamageVs); `scaledTypes` lists the scaled ones. Per second over `win`.
 */
function hpCheckOf(deal, lane, win) {
  const perHit = (d, t) => (d.hits[t] > 0 ? d.amount[t] / d.hits[t] : 0);
  const types = {};
  const scaledTypes = [];
  for (const t of HIT_TYPES) {
    if (!(deal.hits[t] > 0)) continue;
    const dummy = perHit(deal, t);
    const real = perHit(lane, t);
    const scaled = real > 0 && dummy > HP_SCALED_RATIO * real;
    if (scaled) scaledTypes.push(t);
    types[t] = { dummyPerHit: dummy, realPerHit: real, dummyPerSec: deal.dmg[t] / win, realPerSec: lane.dmg[t] / win, scaled };
  }
  const ratio = (a, b) => (b > 0 ? a / b : 0);
  const flat = (d) => d.dmg.true + d.dmg.elemental + d.dmg.other;
  const keep = {
    phys: ratio(lane.dmg.phys, deal.dmg.phys),
    arts: ratio(lane.dmg.arts, deal.dmg.arts),
    flat: ratio(flat(lane), flat(deal)),
    hpLoss: ratio(lane.dmg.hpLoss, deal.dmg.hpLoss),
  };
  return {
    types, scaledTypes, scaled: scaledTypes.length > 0, keep,
    dummyPerSec: deal.total / win, realPerSec: lane.total / win, toSpawned: lane.toSpawned / win,
  };
}

/**
 * Damage per second of a deal probe reading (or a profile, in its best position) against a target of `def` / `res`: its
 * physical and arts hits recomputed with the sim's own formula; true, elemental and 流失 as dealt (`hp`: never reduced
 * by DEF / RES). A profile with a lane reading (hpCheck) reads each part at the lane's level: the dummy's grid × that
 * type's `keep` (lane damage over dummy damage: real HP, enemies dying, a lane-sized crowd), the DEF / RES shape staying
 * the dummy's; a type that read HP-scaled is also × `hpScale` (the target's HP over the band lane's mean HP).
 * { phys, arts, hp, total }.
 */
export function prtsDamageVs(profileOrDeal, def, res, { hpScale = 1 } = {}) {
  const prof = profileOrDeal?.vsDef ? null : profileOrDeal;
  const d = prof ? prof.best || prof.deal : profileOrDeal;
  if (!d) return { phys: 0, arts: 0, hp: 0, total: 0 };
  const win = Math.max(1, d.window - d.t0);
  const chk = prof?.hpCheck;
  const scaledBy = (t) => (chk?.types?.[t]?.scaled ? hpScale : 1);
  const k = chk?.keep || { phys: 1, arts: 1, flat: 1, hpLoss: 1 };
  const phys = (gridAt(DEF_GRID, DEF_STEP, d.vsDef, def) / win) * k.phys * scaledBy('phys');
  const arts = (gridAt(RES_GRID, RES_STEP, d.vsRes, res) / win) * k.arts * scaledBy('arts');
  const flatScale = ['true', 'elemental', 'other'].some((t) => chk?.types?.[t]?.scaled) ? hpScale : 1;
  const hp = (num(d.flat) / win) * k.flat * flatScale + (num(d.dmg?.hpLoss) / win) * k.hpLoss;
  return { phys, arts, hp, total: phys + arts + hp };
}

/**
 * Damage per second of a profile against the coming wave of `m` (botPrtsWave.js prtsWaveRoutes): the mean over the
 * wave's enemies of prtsDamageVs at each enemy's data DEF / RES (the wave's `overrides` applied), weighted by count ×
 * data HP (where the wave's HP is). Null without a wave.
 */
export function prtsDamageVsWave(m, profile) {
  const lanes = prtsWaveRoutes(m);
  if (!lanes.length || !profile) return null;
  const ov = m.wave?.overrides || {};
  let w = 0;
  let sum = 0;
  const meanHp = Math.max(1, num(profile.pressure?.meanHp));
  for (const l of lanes) {
    for (const g of l.groups) {
      const st = { ...(m.gd.enemy(g.key)?.stats || {}), ...(ov[g.key]?.stats || {}) };
      const hp = Math.max(1, num(st.maxHp));
      const k = g.count * hp;
      sum += k * prtsDamageVs(profile, st.def, st.res, { hpScale: hp / meanHp }).total;
      w += k;
    }
  }
  return w > 0 ? sum / w : null;
}

/**
 * The answer scores (0..1) of a profile to the wave traits, keyed by botPrtsWave.js prtsEnemyTraits keys (sources):
 *   stealth     = 1 when it put 反隐 on an enemy (status `reveal`: measured), else its damage per second to the stealthed
 *                 enemy over its plain damage per second — however it got through (it blocked it, which lifts 隐匿; an
 *                 aura that lifts it without a status; area damage on the hidden enemy: `hiddenDps`), alone in the probe;
 *   fly         = its damage per second to the lane's flyer / the lane's HP flow (measured over data);
 *   unblockable = its damage per second to the unblockable enemy / the lane's HP flow (measured over data);
 *   def / res   = its damage on the band's high-DEF / high-RES target over its plain damage (the sim's formula).
 * `revealInSkill` tells a skill-only revealer (reveal seconds in skill / all reveal seconds).
 */
export function prtsUnitAnswers(profile) {
  const a = profile?.answers;
  const flow = Math.max(1, num(profile?.pressure?.hpFlow));
  const plain = Math.max(1e-6, num(profile?.vs?.plain?.total));
  const st = a?.stealth;
  return {
    stealth: clamp01(num(st?.reveal) > 0 ? 1 : num(st?.dps) / plain),
    revealInSkill: num(st?.reveal) > 0 ? num(st.revealInSkill) / st.reveal : 0,
    revealInferred: st?.revealInferred ? 1 : 0,
    fly: clamp01(num(a?.fly?.dps) / flow),
    unblockable: clamp01(num(a?.unblockable?.dps) / flow),
    def: clamp01(num(profile?.vs?.highDef?.total) / plain),
    res: clamp01(num(profile?.vs?.highRes?.total) / plain),
  };
}

/**
 * Which enemy traits the coming wave of `m` has (botPrtsWave.js prtsEnemyTraits per wave group: stealth, fly / hover,
 * unblockable; def / res: an enemy at or over the band's high-DEF / high-RES target) and how much of each her fielded
 * board answers (the sum of prtsUnitAnswers over the board pieces): { round, present: { trait: enemies }, answered:
 * { trait: total }, unanswered: [trait…] } — a present trait with a total under ANSWERED_AT (bot tuning) is unanswered.
 * @param {object} m the match (or shadow match), its `wave` the coming one
 * @param {object} ps her PlayerState
 * @param {{ round?: number }} [ctx]
 */
export function prtsWaveAnswers(m, ps, ctx = {}) {
  const round = Number.isInteger(ctx.round) ? ctx.round : num(m?.round) || 1;
  const present = prtsWaveTraits(m, round);
  const answered = {};
  for (const k of Object.keys(present)) answered[k] = 0;
  let unmeasured = 0;
  for (const piece of ps?.board?.values?.() || []) {
    if (!piece || piece.kind !== 'chess' || typeof piece.id !== 'string') continue;
    const diy = typeof ps.diyPickOf === 'function' ? ps.diyPickOf(piece.id) : null;
    const ans = prtsUnitLookup(m, piece.id, { round, diy }).answers;
    // an unmeasured unit (answers null) is counted apart, never as answering nothing
    if (!ans) {
      unmeasured++;
      continue;
    }
    for (const k of Object.keys(answered)) answered[k] += num(ans[k]);
  }
  const unanswered = Object.keys(present).filter((k) => answered[k] < ANSWERED_AT).sort();
  return { round, present, answered, unanswered, unmeasured };
}

/**
 * The enemy traits the coming wave of `m` has, as { trait: enemies } (the `present` of prtsWaveAnswers): stealth, fly
 * (fly / hover / an air group), unblockable, def / res (an enemy at or over the band's high-DEF / high-RES target). Data
 * and the cached enemy probes only (botPrtsWave.js prtsEnemyTraits); {} without a wave.
 */
export function prtsWaveTraits(m, round = num(m?.round) || 1) {
  const tg = prtsBandTargets(m.gd, prtsProfileBand(round));
  const present = {};
  for (const l of prtsWaveRoutes(m)) {
    for (const g of l.groups) {
      const t = prtsEnemyTraits(m, g.key, g.routeIndex ?? 0);
      if (!t) continue;
      const mark = (k) => { present[k] = (present[k] || 0) + g.count; };
      if (t.stealth) mark('stealth');
      if (t.fly || t.hover || g.air) mark('fly');
      if (t.unblockable) mark('unblockable');
      if (num(t.def) >= tg.highDef.def) mark('def');
      if (num(t.res) >= tg.highRes.res) mark('res');
    }
  }
  return present;
}

/**
 * Conditional damage from the deal probe (header): for each target state its hits met, the mean unmitigated damage per
 * hit against the mean on targets in no state. A state with ratio ≥ COND_RATIO over at least COND_MIN_HITS hits is a
 * condition (ratio null: every hit met the state). `alone` = its own kit created it (a hit found it put there by itself,
 * or it put that status / burst on an enemy), `by` = who put it there per hit, `online` = the first such hit (s).
 */
function conditionsOf(deal, mech) {
  const out = [];
  if (!deal) return out;
  const none = deal.cond[''];
  const base = none && none.hits > 0 ? none.dmg / none.hits : 0;
  for (const [k, e] of Object.entries(deal.cond)) {
    if (!k || e.hits < COND_MIN_HITS) continue;
    const ratio = base > 0 ? (e.dmg / e.hits) / base : null;
    if (ratio != null && ratio < COND_RATIO) continue;
    const own = num(e.by.self) > 0 || (k.startsWith('burst:') ? deal.bursts > 0 : num(deal.control?.[k]) > 0);
    // a state with no source while no other unit could act (the deal probe without a supplier: its wall is disarmed and
    // silenced, the stage's devices are off) is the operator's own kit's: created alone, inferred
    const aloneInferred = !own && !deal.supplier && num(e.by.none) > 0;
    out.push({ condition: k, ratio, hits: e.hits, by: { ...e.by }, alone: own || aloneInferred, aloneInferred, online: deal.condFirst[k] ?? null, stated: mech.statedConditions.includes(k) });
  }
  return out;
}

/** What it supplies others can use (measured): statuses it put on enemies (s), element build-up, bursts, ally buffs. */
function suppliesOf(deal, support) {
  return {
    statuses: { ...(deal?.control || {}) },
    element: { ...(deal?.element || {}) },
    bursts: num(deal?.bursts),
    allyBuffSeconds: num(support?.buffSeconds),
    shield: num(support?.shield),
  };
}

/**
 * Standard supplier candidates of condition `k` by data criteria: the visible normal records whose official text names
 * the condition (STATED_CONDITIONS) and that are not marked as depending on it (DEPENDS_ON), lowest tier first, then id.
 */
function supplierCandidates(gd, k, exclude) {
  const re = STATED_CONDITIONS.find(([x]) => x === k)?.[1];
  if (!re) return [];
  const dep = DEPENDS_ON(re);
  const list = [];
  for (const r of Object.values(gd?.raw?.chess || {})) {
    if (!r || r.isGolden || r.isHidden || r.visible === false || r.isDiy || gd.baseIdOf?.(r.chessId) === gd.baseIdOf?.(exclude)) continue;
    const text = textOf(r, null);
    if (re.test(text) && !dep.test(text)) list.push(r);
  }
  return list.sort((a, b) => num(a.tier) - num(b.tier) || (a.chessId < b.chessId ? -1 : 1)).map((r) => r.chessId);
}

/** Did the supplied probe's hits meet condition `k` put there by the supplier? */
const suppliedHits = (deal, k) => num(deal?.cond?.[k]?.by?.supplier);

/**
 * The conditions of a profile worth a supplied probe: those its damage showed (ratio ≥ COND_RATIO or every hit) that it
 * did not create alone, then those its text says it depends on that it did not show — SUPPLY_MAX at most.
 */
function supplyWanted(conditions, mech) {
  const out = [];
  for (const c of conditions) if (!c.alone && STATED_CONDITIONS.some(([x]) => x === c.condition)) out.push(c.condition);
  for (const k of mech.dependsOn) if (!out.includes(k) && !conditions.some((c) => c.condition === k && c.alone)) out.push(k);
  return out.slice(0, SUPPLY_MAX);
}

// ---------------------------------------------------------------------------------------------------------------
// profiles

const cache = new WeakMap();
const baseMemo = new WeakMap();

function cacheOf(memo, src) {
  let c = memo.get(src);
  if (!c) {
    c = new Map();
    memo.set(src, c);
  }
  return c;
}

/**
 * The standard blocker alone in band `bi` over `seconds`, cached per data source: its support probe without the operator
 * at the HOLD_STEPS rungs, one after the other, until it falls (the support step: healing then has real demand); the
 * top rung when it never falls.
 */
function baseline(m, bi, seconds, blocker = null) {
  const c = cacheOf(baseMemo, m.ds || m.gd);
  const wid = blocker || prtsStandardBlocker(m.gd);
  const k = `${bi}|${seconds}|${wid}`;
  if (c.has(k)) return c.get(k);
  const p = bandPressure(m.gd, bi);
  const ref = refStage(m.gd);
  let v = null;
  if (p && ref && wid) {
    for (const step of HOLD_STEPS) { // loop-cap: HOLD_STEPS
      const alone = supportProbe(m, p, null, null, null, ref.map, seconds, step, wid);
      if (!alone) break;
      v = { id: wid, ...alone };
      if (alone.blockerFell != null) break;
    }
  }
  if (c.size >= CACHE_MAX) c.clear();
  c.set(k, v);
  return v;
}

const refMemo = new WeakMap();

/** The standard pair for operator `id`: a role whose unit is `id` itself takes its stand-in (`roles.<role>.alt`). */
function pairFor(ctx, id) {
  const one = (role) => (ctx[role] !== id ? ctx[role] : ctx.roles?.[role]?.alt ?? null);
  const n = (role) => Math.max(1, Math.min(COPIES_MAX, Math.floor(num(ctx.roles?.[role]?.copies) || 1)));
  return { healer: one('healer'), dealer: one('dealer'), healerN: n('healer'), dealerN: n('dealer') };
}

/**
 * The context blocker's supported ladder in band `bi` over `seconds` with the context's pair (the reference of `holds`),
 * cached per data source: { id, blocked, absorbed, stood }.
 */
function holdReference(m, bi, seconds, ctx, p, ref) {
  const c = cacheOf(refMemo, m.ds || m.gd);
  const wid = ctx.blocker || prtsStandardBlocker(m.gd);
  const k = `${bi}|${seconds}|${wid}|${ctx.healer}x${ctx.roles?.healer?.copies ?? 1}|${ctx.dealer}x${ctx.roles?.dealer?.copies ?? 1}`;
  if (c.has(k)) return c.get(k);
  const wrec = wid ? m.gd.chess(wid) : null;
  const pair = pairFor(ctx, wid);
  const l = wrec ? supportedLadder(m, p, { kind: 'chess', chessId: wid, items: [] }, wrec, positionClass(wrec), ref.map, seconds, pair) : null;
  const v = l ? { id: wid, blocked: l.blocked, absorbed: l.absorbed, stood: l.stood } : null;
  if (c.size >= CACHE_MAX) c.clear();
  c.set(k, v);
  return v;
}

const summonRefMemo = new WeakMap();

/**
 * The reference of the summons' hold (holdsBySummons), cached per data source: the context's standard blocker (as
 * holdReference) alone in the lane with no wall — the deal probe at the band's real HP (`realHp`, step 1) over `seconds`,
 * on the lane in front of the wall's tile (`front`), its own summons left out, and able to fall (`standing: false`, as
 * a summon falls) — the place the summons of the no-wall run take. { id, blocked (enemy-seconds it blocked), heldFor,
 * leaks, fellAt } or null.
 */
function summonHoldRef(m, bi, seconds, ctx, p, ref) {
  const c = cacheOf(summonRefMemo, m.ds || m.gd);
  const wid = ctx.blocker || prtsStandardBlocker(m.gd);
  const k = `${bi}|${seconds}|${wid}`;
  if (c.has(k)) return c.get(k);
  const wrec = wid ? m.gd.chess(wid) : null;
  const d = wrec
    ? dealProbe(m, p, { kind: 'chess', chessId: wid, items: [] }, wrec, positionClass(wrec), ref.map, seconds, {
      place: 'front', realHp: true, wall: false, standing: false, summons: false,
    })
    : null;
  const v = d ? { id: wid, blocked: d.blocked, heldFor: d.heldFor, leaks: d.leaks, fellAt: d.fellAt ?? null } : null;
  if (c.size >= CACHE_MAX) c.clear();
  c.set(k, v);
  return v;
}

/**
 * A measured, two-layer profile of operator `chessId` (header), cached per data source, operator, elite form, 自选 pick
 * and round band. Fields:
 *   id, round, band, stageId, window (s), tier, price, diy,
 *   mech (layer 1: data), seen (layer 1: the sim),
 *   ladder / solo: the solo ladder (self-sufficiency) { rungs, held, heldStep, hpAtHeld, first }; supported: the
 *   supported hold ladder (its rungs: fellAt, leaks, blockSeconds, taken, mitigated, absorbed, pairHits, pairFell,
 *   hpEnd; null in phase 1), context (the pair, blocker and suppliers it was measured with), deal, support, base,
 *   supplied: [{ condition, supplier, supplierHits, dps, alone }] (alone = its own deal probe's dps),
 *   dps, dpsInSkill, dpsOutSkill, airDps, summonDps, hps, summonHps, holdShare, stopShare (rung 1), blockerGain (s),
 *   skill: { state ('fired' | 'passive' | 'none' | 'spShort' | 'readyUnused'), casts, firstCast, uptime, spEnd, spCost },
 *   targets, vs: { plain, highDef, highRes } (damage per second by type), stVs (the same of the single target),
 *   boss (bossReadings: the last band, phase 2), summonHold / summonRef (the summons' hold: the no-wall lane run of a
 *   unit that fielded a summon, and its reference; null otherwise), conditions, supplies, pressure.
 * `elite` takes the record's elite (`_b`) form; `diy` ({ charId, skillIndex?, uniEquipId? }) is the 自选 pick in slot
 * `chessId`: the operator in the slot is what is fought. `context` ({ healer, dealer, blocker, suppliers }:
 * prtsProfileContext of a measured table) sets the standard pair, the heal probe's blocker and the preferred condition
 * suppliers; without one the data's (dataContext). `phase` 1 leaves out what needs a measured context (the supported
 * hold and the supplied probes): the generator's first pass. Null without probe battles.
 * @param {object} m a match (or the host's shadow match): `gd`, `ds`, `modeId`, `newBattle`
 */
export function prtsUnitProfile(m, chessId, { elite = false, round = 1, diy = null, context = null, phase = 2 } = {}) {
  const gd = m?.gd;
  if (!gd || typeof chessId !== 'string') return null;
  const id = elite ? (gd.goldenIdOf?.(chessId) || chessId) : chessId;
  const bi = prtsProfileBand(round);
  const c = cacheOf(cache, m.ds || gd);
  const pick = diy && typeof diy.charId === 'string'
    ? { charId: diy.charId, ...(Number.isInteger(diy.skillIndex) ? { skillIndex: diy.skillIndex } : {}), ...(diy.uniEquipId ? { uniEquipId: diy.uniEquipId } : {}) }
    : null;
  const ctx = context || dataContext(gd);
  const ctxKey = `${phase}:${ctx.healer}x${ctx.roles?.healer?.copies ?? 1}:${ctx.dealer}x${ctx.roles?.dealer?.copies ?? 1}:${ctx.blocker}:${Object.entries(ctx.suppliers || {}).map(([k, v]) => `${k}=${v}`).join(',')}`;
  const key = `${id}|${bi}|${pick ? `${pick.charId}:${pick.skillIndex ?? ''}:${pick.uniEquipId ?? ''}` : ''}|${ctxKey}`;
  if (c.has(key)) return c.get(key);
  const p = bandPressure(gd, bi);
  const ref = refStage(gd);
  let def;
  try {
    def = m.ds?.getChess?.(id, pick ? { diy: pick } : null) || null;
  } catch {
    def = null;
  }
  const raw = pick ? null : gd.chess(id);
  if (!p || !ref || (!def && !raw)) return null;
  const rec = def || raw;
  const pos = positionClass(raw || def);
  const seconds = windowOf(def);
  const unit = { kind: 'chess', chessId: id, items: [], ...(pick ? { diy: pick } : {}) };
  const mech = mechanicsOf(def, raw);
  const tg = prtsBandTargets(gd, bi);
  const ladder = holdLadder(m, p, unit, rec, pos, ref.map, seconds);
  // position variants: behind a blocker (not blocking) for everyone; on the block point, blocking, for one that can block
  const behind = dealProbe(m, p, unit, rec, pos, ref.map, seconds, { place: 'behind' });
  const front = mech.blockCnt > 0 && behind?.place !== 'front' ? dealProbe(m, p, unit, rec, pos, ref.map, seconds, { place: 'front' }) : null;
  // the lane reading (header) in every position the dummies ran: the same tile at the band's real HP, enemies dying and
  // arriving at the band's spawn times; the position is the one with the most plain-target damage there (v8 chose it
  // on the dummies: immortal enemies piled up at the wall, a crowd no lane keeps)
  const laneBehind = behind ? dealProbe(m, p, unit, rec, pos, ref.map, seconds, { place: behind.place, realHp: true }) : null;
  const laneFront = front ? dealProbe(m, p, unit, rec, pos, ref.map, seconds, { place: 'front', realHp: true }) : null;
  const plainOf = (d) => (d ? prtsDamageVs(d, tg.plain.def, tg.plain.res).total : 0);
  // without a lane run (a probe that could not be built) the dummies decide, as before
  const byLane = !!(laneBehind || laneFront);
  const frontWins = byLane
    ? !!laneFront && (!laneBehind || plainOf(laneFront) > plainOf(laneBehind))
    : !!front && plainOf(front) > plainOf(behind);
  const deal = frontWins ? front : behind || front;
  const lane = frontWins ? laneFront : laneBehind || laneFront;
  const posOf = (d, l) => ({
    dps: byLane ? plainOf(l) : plainOf(d), dummyDps: plainOf(d),
    laneCovered: d.laneCovered, attackedBy: (l || d).attackedBy, blocked: (l || d).blocked,
  });
  const position = {
    best: deal?.place ?? null,
    // the numbers below: real-HP lane runs (`from` 'lane'), the dummies' beside them; 'dummy' when no lane run was built
    from: byLane ? 'lane' : 'dummy',
    front: front ? posOf(front, laneFront) : null,
    behind: behind && behind.place === 'behind' ? posOf(behind, laneBehind) : null,
  };
  position.ratio = position.front && position.behind && position.front.dps > 0 ? position.behind.dps / position.front.dps : null;
  // a damage dealer to shelter: the measurement is the proof, the trait text (rangedWhenNotBlocking) the explanation
  position.shelter = !!(position.behind && (position.front ? position.behind.dps >= SHELTER_RATIO * Math.max(1e-6, position.front.dps) : false));
  position.why = position.shelter && mech.trait.rangedWhenNotBlocking ? 'trait: attacks at range when not blocking' : null;
  // the uncapped twin at LANE_TOP_STEP × HP and the single-target reading against the lane's toughest enemy, in that
  // position
  const laneTop = deal ? dealProbe(m, p, unit, rec, pos, ref.map, seconds, { place: deal.place, realHp: true, hpStep: LANE_TOP_STEP }) : null;
  // the hold of its summons (header): only for one that fielded a summon in that lane run — the same lane with no wall,
  // its summons the only thing in it, against the standard blocker alone in the same lane (summonHoldRef)
  const summonHold = lane && lane.summonsMade > 0
    ? dealProbe(m, p, unit, rec, pos, ref.map, seconds, { place: lane.place, realHp: true, wall: false })
    : null;
  const summonRef = summonHold ? summonHoldRef(m, bi, seconds, ctx, p, ref) : null;
  const stKey = singleTarget(gd, p);
  const single = deal && stKey ? dealProbe(m, p, unit, rec, pos, ref.map, seconds, { place: deal.place, realHp: true, single: stKey }) : null;
  // the leaders (header): the last band only (bosses are fought with late boards), phase 2 (no context needed, so the
  // generator's first pass leaves them out)
  const boss = deal && phase >= 2 && bi === PRTS_PROFILE_BANDS.length - 1 ? bossReadings(m, unit, rec, pos, deal.place, ctx) : null;
  const hpCheck = deal && lane ? hpCheckOf(deal, lane, Math.max(1, seconds - deal.t0)) : null;
  const answers = answersProbe(m, p, unit, rec, pos, ref.map, seconds, bi);
  const base = baseline(m, bi, seconds, ctx.blocker);
  const support = base ? supportProbe(m, p, unit, rec, pos, ref.map, seconds, base.step, ctx.blocker) : null;
  // the real hold: on the block point with the standard pair behind it, on the same pressure ladder (phase 2)
  // the operator that IS a standard unit is measured with its stand-in (the role's `alt`), never with a member missing
  // (a missing dealer leaves the lane's enemies alive and inflates what is blocked: the v4 table's Ashlock)
  const pair = pairFor(ctx, id);
  // one common probe length for every operator and the reference (SUPPORT_SECONDS): blocked enemy-seconds compare only
  // at the same length
  const supported = phase >= 2 ? supportedLadder(m, p, unit, rec, pos, ref.map, SUPPORT_SECONDS, pair) : null;
  // the same ladder of the context's standard blocker (the median plain healable defender) with the same pair: the unit of `holds`
  const holdRef = phase >= 2 ? holdReference(m, bi, SUPPORT_SECONDS, ctx, p, ref) : null;
  const { hpFlow } = windowSpawns(gd, p, seconds);
  const counts = p.spawns.filter((s) => s.time < seconds);
  const meanHp = counts.reduce((n, s) => n + num(gd.enemy(s.key)?.stats?.maxHp) * num(p.mods.hpMul || 1) * s.count, 0)
    / Math.max(1, counts.reduce((n, s) => n + s.count, 0));
  const dealWin = deal ? Math.max(1, seconds - deal.t0) : 1;
  // the damage numbers come from the lane reading (real HP); the immortal-dummy probe without one
  const area = lane || deal;
  const up = area?.skill?.uptime ?? 0;
  const casts = num(area?.skill?.casts);
  const first = ladder?.first || null;
  const end = first ? (first.fellAt ?? seconds) : 0;
  const conditions = conditionsOf(deal, mech);
  const supplied = [];
  if (deal && phase >= 2) {
    for (const k of supplyWanted(conditions, mech)) {
      // the measured supplier of the context first (prtsProfileContext: the most of it in the table), then the text's
      const fromTable = ctx.suppliers?.[k] && ctx.suppliers[k] !== id ? [ctx.suppliers[k]] : [];
      const tries = [...new Set([...fromTable, ...supplierCandidates(gd, k, id)])].slice(0, SUPPLY_TRIES);
      for (const sid of tries) { // loop-cap: SUPPLY_TRIES
        const d = dealProbe(m, p, unit, rec, pos, ref.map, seconds, { supplier: sid, place: deal.place });
        const hits = suppliedHits(d, k);
        if (!d || hits <= 0) continue;
        supplied.push({ condition: k, supplier: sid, supplierHits: hits, dps: d.total / dealWin, alone: deal.total / dealWin, vsPlain: null, deal: d });
        break;
      }
      if (!supplied.some((s) => s.condition === k)) supplied.push({ condition: k, supplier: null, supplierHits: 0, dps: null, alone: deal.total / dealWin });
    }
  }
  const summonDmg = area ? Object.values(area.bySummon).reduce((n, v) => n + v, 0) : 0;
  const stWin = single ? Math.max(1, seconds - single.t0) : 1;
  const supWin = support ? Math.max(1, seconds - support.t0) : 1;
  const supUp = num(support?.skill?.uptime);
  // the skill as the probe that let it run most shows it: a hurt-SP skill charges only where it is hit (blocking, or in
  // the hold ladder), a heal-triggered one only fires beside the hurt allies
  const skill = [deal?.skill, first?.skill, support?.skill].filter(Boolean)
    .sort((a, b) => b.casts - a.casts || (b.firstCast != null) - (a.firstCast != null))[0] || null;
  const out = {
    id, round: p.round, band: bi, stageId: p.stageId, window: seconds, diy: pick,
    tier: num(rec.tier ?? raw?.tier), price: num(gd.chessPrice?.(id) ?? raw?.price),
    mech,
    seen: {
      skill: skill?.state ?? 'none',
      healsAllies: num(support?.heal) > 0,
      attacksAtRange: num(deal?.rangedUnblocked) > 0,
      controls: num(deal?.controlSeconds) > 0,
      movesEnemies: num(deal?.moved) > 0,
      buffsAllies: num(support?.buffSeconds) > 0,
      shields: num(support?.shield) > 0,
      summons: num(deal?.summons),
      // the window share it held 起飞 (sim flag `liftoff`): no ground enemy selects it, only flying ones
      // (targeting.js evadesGround); 1 = airborne the whole window
      groundEvades: num(deal?.liftoff),
    },
    // `deal` / `best`: the deal probe in the profile's position (immortal dummies: DEF / RES shape, conditions);
    // `front` / `behind`: both dummy variants (null when not run); `laneFront` / `laneBehind`: the real-HP lane runs
    // the position is chosen on; `lane` (the chosen one) / `laneTop` / `single`: the real-HP readings; `boss`: the
    // leaders (bossReadings; null outside the last band and in phase 1)
    ladder, solo: ladder, supported, holdRef, context: { ...ctx, suppliers: { ...(ctx.suppliers || {}) } }, phase,
    deal, best: deal, front, behind, laneFront, laneBehind, position, hpCheck, answers, support, base, supplied, lane, laneTop, single, boss,
    // `summonHold`: the no-wall lane run of a summoner (null: no summon in the lane run, not run); `summonRef`: the
    // standard blocker alone in that lane (summonHoldRef)
    summonHold, summonRef,
    dps: area ? area.total / dealWin : 0,
    // the immortal-dummy reading, for comparison (inflated by the pile at the wall and by HP-scaled damage)
    dummyDps: deal ? deal.total / dealWin : 0,
    // per second of skill time and of the rest (the window share each had); an instant skill (no running time) reads
    // its damage per cast instead
    dpsInSkill: area && up > 0 ? area.inSkill / (dealWin * up) : 0,
    dpsOutSkill: area && up < 1 ? area.outSkill / (dealWin * (1 - up)) : 0,
    skillDmgPerCast: area && casts > 0 ? area.inSkill / casts : 0,
    airDps: area ? area.airDmg / dealWin : 0,
    summonDps: summonDmg / dealWin,
    // the lane at LANE_TOP_STEP × HP: the uncapped twin of `dps`
    topDps: laneTop ? laneTop.total / dealWin : 0,
    // the single target (header): HP removed per second, in and out of its skill, knock-outs, the first one's time
    // from its spawn (null: never knocked out in the window)
    stDps: single ? single.total / stWin : 0,
    stDpsInSkill: single && num(single.skill?.uptime) > 0 ? single.inSkill / (stWin * single.skill.uptime) : 0,
    stDpsOutSkill: single && num(single.skill?.uptime) < 1 ? single.outSkill / (stWin * (1 - num(single.skill?.uptime))) : 0,
    stKills: single?.single?.kills ?? 0,
    stTtk: single?.single?.firstKillAt != null ? single.single.firstKillAt - single.t0 : null,
    stTarget: single?.single ? { key: single.single.key, hp: single.single.hp } : null,
    hps: support ? support.heal / supWin : 0,
    // version 11: the heal per second of skill time and of the rest, on the support probe's own skill share
    hpsInSkill: support && supUp > 0 ? support.healInSkill / (supWin * supUp) : 0,
    hpsOutSkill: support && supUp < 1 ? (support.heal - support.healInSkill) / (supWin * (1 - supUp)) : 0,
    // version 11: the cycle of the skill in the damage reading's probe (`area`: the one dpsInSkill / dpsOutSkill come
    // from; watch skillCycleOf), what an SP refund on skill end is read against (botPrtsSkillUptime.js)
    skillCycle: area?.skill?.cycle ?? null,
    summonHps: support ? Object.values(support.bySummon).reduce((n, v) => n + v, 0) / supWin : 0,
    holdShare: first ? clamp01((end - first.t0) / Math.max(1, seconds - first.t0)) : 0,
    stopShare: first && first.spawned > 0 ? Math.max(0, 1 - first.leaks / first.spawned) : 0,
    // seconds the standard blocker stood longer beside it than alone (the window's end when it never fell)
    blockerGain: support && base ? (support.blockerFell ?? seconds) - (base.blockerFell ?? seconds) : 0,
    skill,
    pressure: { round: p.round, hpFlow, meanHp, flyKey: p.flyKey },
  };
  out.targets = { n: tg.n, plain: tg.plain, highDef: tg.highDef, highRes: tg.highRes };
  out.vs = {
    plain: prtsDamageVs(out, tg.plain.def, tg.plain.res),
    highDef: prtsDamageVs(out, tg.highDef.def, tg.highDef.res),
    highRes: prtsDamageVs(out, tg.highRes.def, tg.highRes.res),
  };
  // the single target's hits on the DEF / RES grids, read against the same three standard targets (its own run at
  // real HP: no lane factor, no HP scaling); the single target's own armour is only one enemy's
  out.stVs = single
    ? {
      plain: prtsDamageVs(single, tg.plain.def, tg.plain.res),
      highDef: prtsDamageVs(single, tg.highDef.def, tg.highDef.res),
      highRes: prtsDamageVs(single, tg.highRes.def, tg.highRes.res),
    }
    : null;
  for (const s of supplied) s.vsPlain = s.deal ? prtsDamageVs(s.deal, tg.plain.def, tg.plain.res).total : null;
  out.conditions = conditions;
  out.supplies = suppliesOf(deal, support);
  Object.freeze(out);
  if (c.size >= CACHE_MAX) c.clear();
  c.set(key, out);
  return out;
}

/**
 * The jobs of a profile as scores 0..1 (sources):
 *   holds    = the supported hold (on the block point, disarmed, the standard pair behind it killing and healing): the
 *              enemy-seconds it blocked over the ladder's rungs (until it fell) / 2 × the same of the context's standard
 *              blocker with the same pair (measured over measured): the standard defender reads 0.5, twice its stall 1.
 *              Blocked enemy-seconds hold both how long it stood and how many it held at once. Without a supported
 *              ladder (phase 1) the solo ladder's score;
 *   holdsBySummons = the hold of its own summons (a summoner whose summons block): in the lane with no wall (the deal
 *              probe at the band's real HP, the operator in its position, hittable but never falling, its summons the
 *              only thing in the lane: `summonHold`) the enemy-seconds its summons blocked / 2 × the enemy-seconds the
 *              context's standard blocker blocked alone in the same lane, on the lane tile in front of the wall's,
 *              able to fall (summonHoldRef, measured over measured): 0.5 = its summons hold the lane as well as the
 *              standard blocker does, 1 = twice that; 0 without a summon in the lane run (no extra battle);
 *              `holds` does not include it;
 *   solo     = the same of the solo ladder (self-sufficiency: alone, nobody killing or healing for it);
 *   deals    = dps (the lane reading: real HP, enemies dying and arriving at the band's spawn times) / the lane's enemy HP
 *              flow (data HP × round scale per second of the window): 1 = alone it removes the lane's HP as fast as it
 *              comes (measured over data); `dealsRank` the same unclamped; `dealsTopRank` = topDps (the lane at
 *              LANE_TOP_STEP × HP) / the same flow, uncapped (up to LANE_TOP_STEP): orders the dealers that clear the lane;
 *   dealsSingle = the single-target damage per second against the band's plain target (stVs.plain: p50 DEF and p50 RES
 *              of the band's enemies, the reference `vs.plain` uses, so a physical and an arts dealer each meet the
 *              band's typical armour of its own type, not the one enemy's: the lane's toughest enemy is often armoured
 *              on one side only) × SINGLE_KILL_SECONDS / the single target's real HP (bot tuning reference: its HP
 *              removed once in SINGLE_KILL_SECONDS is 1), clamped 0..1; `dealsSingleRank` the same uncapped; a profile
 *              without stVs reads stDps (its damage on that one enemy);
 *   dealsBoss / dealsHidden = the boss readings' rank (bossReadings: dps × the fight's countdown / one seat's pool,
 *              the draw-weighted mean over the ordinary / hidden-core leaders that are damage benchmarks — a leader whose
 *              mechanics take damage off, bossBenchmarks, stays a per-leader row only; 1 = alone it removes its seat's share of
 *              the pool before the visible countdown ends, the data's levelMaxPlayTime, after which the overtime drains
 *              team LP), clamped 0..1; `bossRank`, `bossMinRank`, `hiddenRank`, `hiddenMinRank` uncapped (0 outside the
 *              last band);
 *   heals    = effective healing per second on allies / the support probe's healing demand (the standard blocker's damage
 *              taken per second alone at that step + the patients' drain per second): 1 = it covers the demand;
 *   reaches  = half lane reach (lane tiles in range from its tile / REACH_FULL_TILES, bot tuning) and half anti-air
 *              (it removed HP from a flyer: measured);
 *   control  = control enemy-seconds it put on enemies (hard control in full, slows half; measured) / the window: 1 = one
 *              enemy stopped the whole window;
 *   support  = buff-seconds it gave other allies / the window (measured) plus the blocker's extra standing time beside
 *              it / the window, capped at 1.
 * @param {object} _m the match (kept for the call shape of prtsBoardNeeds)
 */
export function prtsUnitJobs(_m, profile) {
  if (!profile) {
    return {
      holds: 0, holdsBySummons: 0, solo: 0, heals: 0, deals: 0, dealsRank: 0, dealsTopRank: 0, dealsSingle: 0, dealsSingleRank: 0,
      dealsBoss: 0, bossRank: 0, bossMinRank: 0, dealsHidden: 0, hiddenRank: 0, hiddenMinRank: 0, reaches: 0, control: 0, support: 0,
    };
  }
  const w = Math.max(1, profile.window);
  const base = profile.base;
  const n = HOLD_STEPS.length + 1;
  const ld = profile.solo || profile.ladder;
  const solo = !ld ? 0 : ld.held > 0 ? (ld.held + ld.hpAtHeld) / n : (profile.holdShare * profile.stopShare) / n;
  const sp = profile.supported;
  const ref = profile.holdRef;
  const holds = !sp ? solo : ref?.blocked > 0 ? sp.blocked / (2 * ref.blocked) : 0;
  const sup = profile.support;
  const supWin = sup ? Math.max(1, w - sup.t0) : 1;
  const demand = base && sup
    ? base.blockerTaken / Math.max(TICK, (base.blockerFell ?? w) - base.t0) + sup.patientDrain / supWin
    : 0;
  const flow = num(profile.pressure?.hpFlow);
  const dealsRank = flow > 0 ? num(profile.dps) / flow : 0;
  const stHp = num(profile.stTarget?.hp);
  const stRef = profile.stVs ? num(profile.stVs.plain?.total) : num(profile.stDps);
  const dealsSingleRank = stHp > 0 ? (stRef * SINGLE_KILL_SECONDS) / stHp : 0;
  const bossRank = num(profile.boss?.rank);
  const hiddenRank = num(profile.boss?.hiddenRank);
  const sh = profile.summonHold;
  const shRef = num(profile.summonRef?.blocked);
  return {
    holds: clamp01(holds),
    holdsBySummons: sh && shRef > 0 ? clamp01(sh.summonBlocked / (2 * shRef)) : 0,
    solo: clamp01(solo),
    heals: clamp01(demand > 0 ? profile.hps / demand : 0),
    deals: clamp01(dealsRank),
    dealsRank,
    dealsTopRank: flow > 0 ? num(profile.topDps) / flow : 0,
    dealsSingle: clamp01(dealsSingleRank),
    dealsSingleRank,
    dealsBoss: clamp01(bossRank),
    bossRank,
    bossMinRank: num(profile.boss?.min),
    dealsHidden: clamp01(hiddenRank),
    hiddenRank,
    hiddenMinRank: num(profile.boss?.hiddenMin),
    reaches: clamp01(0.5 * Math.min(1, num(profile.deal?.laneCovered) / REACH_FULL_TILES) + (profile.airDps > 0 ? 0.5 : 0)),
    control: clamp01(num(profile.deal?.controlSeconds) / w),
    support: clamp01(num(sup?.buffSeconds) / w + Math.max(0, profile.blockerGain) / w),
  };
}

/**
 * Her fielded board's job totals for the coming round and the short job: { round, totals, need, short, units:
 * [{ uid, id, jobs }] }. `need` = NEED per ground lane (bot tuning) × the wave's ground lanes (ctx.lanes, else 2 — the
 * stages' two gates); air in the wave (ctx.air) adds one anti-air to `reaches`. `short` = the job of holds / heals /
 * deals / reaches with the lowest total ÷ need below 1, else null. Control and support are totalled, never short.
 * @param {object} m the match (or shadow match)
 * @param {object} ps her PlayerState (board: 'r,c' → piece; `diyPickOf` for 自选 slots)
 * @param {{ round?: number, lanes?: number, air?: boolean }} [ctx]
 */
export function prtsBoardNeeds(m, ps, ctx = {}) {
  const round = Number.isInteger(ctx.round) ? ctx.round : num(m?.round) || 1;
  const lanes = Math.max(1, Number.isInteger(ctx.lanes) ? ctx.lanes : 2);
  const totals = { holds: 0, heals: 0, deals: 0, reaches: 0, control: 0, support: 0 };
  const units = [];
  let unmeasured = 0;
  for (const piece of ps?.board?.values?.() || []) {
    if (!piece || piece.kind !== 'chess' || typeof piece.id !== 'string') continue;
    const diy = typeof ps.diyPickOf === 'function' ? ps.diyPickOf(piece.id) : null;
    const jobs = prtsUnitLookup(m, piece.id, { round, diy }).jobs;
    units.push({ uid: piece.uid, id: piece.id, jobs });
    // an unmeasured unit (jobs null: a custom pick the table lacks) is counted apart, never as zero strength
    if (!jobs) {
      unmeasured++;
      continue;
    }
    for (const k of Object.keys(totals)) totals[k] += num(jobs[k]);
  }
  const need = {
    holds: NEED.holds * lanes,
    heals: NEED.heals * lanes,
    deals: NEED.deals * lanes,
    reaches: NEED.reaches * lanes + (ctx.air ? 1 : 0),
  };
  let short = null;
  let worst = 1;
  for (const k of Object.keys(need)) {
    const r = totals[k] / need[k];
    if (r < worst) {
      worst = r;
      short = k;
    }
  }
  return { round, totals, need, short, units, unmeasured };
}

/** Forget the cached profiles and baselines of a data source (tests: a second measurement from scratch). */
export function clearPrtsUnitProfiles(m) {
  const src = m?.ds || m?.gd;
  if (!src) return;
  cache.delete(src);
  baseMemo.delete(src);
  refMemo.delete(src);
  benchMemo.delete(src);
  summonRefMemo.delete(src);
}

/** Probe battles built so far in this process (cost reporting and tests). */
export function prtsUnitProfileProbes() {
  return probeCount;
}
