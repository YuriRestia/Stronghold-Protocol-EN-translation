// public/dev/sandbox-steamknight.js — the Steam Knight slice's flag and panel values for the dev sandbox
// (crew-docs/steam-knight-slice-design.md). The flag is `&sk=1`; each value is `&sk-<key>=<number>`. Off, nothing is sent
// to the sim and the battle is the vanilla one. The numbers have NO official source: the START values below are only
// something to play with — the user sets them in the panel (they stay in the URL).

import { genUrl } from '../js/gen.js';
import { SK_BLASTS, SK_SHELLS, SK_MISSILE_BLAST, SK_SHELL_BLAST, SK_SHELL } from '../js/render/steamKnightLooks.js';
import { mountSteamKnightMusic } from './sandbox-steamknight-music.js';

/**
 * THE start values: the one table of the numbers the user sets in the panel (no official source for any). The user said on
 * 2026-11-24 "just put a number that [you think] is good for now. Do let me edit it in the sim panel though" (relayed by the
 * lead). Clearing a field makes the sim refuse that part (no dash / no extra damage), never a hidden default.
 */
const START = Object.freeze({
  // [ASSUMED] dash speed 10 tiles/s: a 6-tile lane takes 0.6 s, readable on screen beside the official 1.5 s landing and 2.5 s blow clips; user OK 2026-11-24
  dashSpeed: 10,
  // [ASSUMED] blow damage 0.8 x ATK per tile boosted, on top of the official 3 hits at 1.25 ATK (3.75 x ATK): a 6-tile run adds 4.8 x ATK, so distance matters more than the base; user OK 2026-11-24
  dmgPerTile: 0.8,
  // [ASSUMED] side damage 1 x ATK to each normal enemy the boost passes: one ordinary hit of his; user OK 2026-11-24
  sideDamage: 1,
  // [ASSUMED] side shove 1.5 tiles: clears the lane without sending them off the road; user OK 2026-11-24
  shoveDist: 1.5,
  // [ASSUMED] push force 5 on the boost's target: the top of the official scale (特大力; Weedy's Liquid Nitrogen Cannon at mastery 3 is 3), so weight 0-2 goes 3.53 tiles, 3 → 2.96, 4 → 2.14, 5 → 1.7, 6 → 0.44; user OK 2026-11-24 ("come up with a push force number that feels satisfying")
  pushForce: 5,
  // [ASSUMED] push force 3 on every enemy the Zantetsuken hits, less than the boost's: weight 0 goes 3.53 tiles, 1 → 2.96, 2 → 2.14, 3 → 1.7, 4 → 0.44 (2 moved round 13's weight-4 enemies 0.12, unseen), 5 → 0.12 (PUSH_TILES); user OK 2026-11-25 ("a lesser amount. Probably let me tune that attack push force")
  zanPushForce: 3,
  // [ASSUMED] he blocks 1 enemy: the minimum that "he blocks" (user, 2026-11-24) can mean; the official enemy record has blockCnt 0; user OK 2026-11-24
  blockCnt: 1,
  // [src: official stmkgt_shield_01 shield__01: mesh general_ring_04 half width 0.9138 x scale 1.2212 = 1.116 tiles] the dome's edge
  blockDist: 1.12,
  // [ASSUMED] artillery: 1 x ATK per shell (5 shells, one enemy each), the reskin's data names no scale; user OK 2026-11-27 ("Yes" to the 1x pick)
  artyDmg: 1,
  // [ASSUMED] artillery shell fall 1.5 s from the shot (the official mark is 5.8 s: the user, 2026-11-28, the barrage "should be reduced in length"), waiting for the user's OK
  artyFall: 1.5,
  // [ASSUMED] blast radius 0.8 tiles around an artillery shell's impact (the user, 2026-11-28: "more than 1 square", at most "the square + half way into the next" = 1.0), waiting for the user's OK
  artyRadius: 0.8,
  // [ASSUMED] blast radius 1.0 tile around a missile's impact: the user's stated maximum (2026-11-28), waiting for the user's OK
  airRadius: 1,
  // the blast falloff (decision G, the user's pick G1, 2026-11-29: "let's go with G1"): a shell's or missile's own
  // target takes the whole hit, everyone else in its blast 50 % (the G1 model's share); user OK 2026-11-29
  splashShare: 0.5,
  // [src: official enemy_database enemy_1533_stmkgt skills HeroBomb[first_state] atk_scale 0.5] the airstrike's damage
  airDmg: 0.5,
  // [ASSUMED] 0.4 s from a wave's firing to its first missile down: the drawn missile's own dive (steamKnightFx.js queueBomb, at most 0.4 s), so a wave is in the air as soon as it fires (the official bomb shell's 5.5 s lifeTime, the old start, was a silent wait before every wave: the user, 2026-11-28, "it doesn't make sense"), waiting for the user's OK
  airFall: 0.4,
  // [ASSUMED] at most 8 missiles a wave of the airstrike, 3 waves; user OK 2026-11-28 ("let's go with 8 missiles in one wave")
  airPerWave: 8,
  // [ASSUMED] the artillery's steam shell drawn at 0.56 of its own size going up: the old shell's WIDTH at the same moments of the rise (its drill about 16 px wide, the steam shell's 10 at 0.35; matching the area, 0.73, made it "much wider than the old one": the user, 2026-11-28), waiting for the user's OK
  shellSize: 0.56,
  // [ASSUMED] the steam shell drawn at 0.61 of its own size coming down: the old shell's width at the same moment of a fall (its drill about 14 px wide, the steam shell's 8 at 0.35), waiting for the user's OK
  shellDownSize: 0.61,
  // [ASSUMED] the airstrike's missile design starts as design 2 (the sensor-dome) of the user's four picks (1, 2, 7, 8: "all four in game" to compare, 2026-11-28), waiting for the user's pick
  missileLook: 2,
  // [ASSUMED] the missile's flight effect starts as 4 (the armor piercer glow envelope) of the four envelopes the user asked for (2026-11-28: "I want the vfx to cover the missile itself"), waiting for the user's pick
  missileFx: 4,
  // the barrage's shape (the user, 2026-11-28: "customize how his barrage works (salvos, timing, count, etc..) along with calculations of total damage, time to finish, and relevant data"):
  // 3 waves: user OK 2026-11-28 ("I think we should go with 3 waves of missiles then")
  airWaves: 3,
  // [ASSUMED] 4 missiles a salvo, 0.04 s apart, a salvo every 0.36 s (the user picked salvos, 2026-11-28; no official value), waiting for the user's OK
  airSalvo: 4,
  airSalvoGap: 0.04,
  airSalvoEvery: 0.36,
  // 0 s overlap: each wave is down before the next fires (the user, 2026-11-28: "the airstrikes should also comes in waves")
  airOverlap: 0,
  // ---- combat flow v2 (the user's decisions of 2026-11-28, steam-knight-flow-v2.md)
  // [ASSUMED] the entrance's fallback timer, 20 s into the battle when no Victorian is in danger before (Dev 65's suggestion, no official source), waiting for the user's OK
  entranceAfter: 20,
  // the landing hit (decision B, the user's "B is good"): 1 x ATK, the smallest official push force, 微小力 -1 (weight 0 goes 0.44 tiles, weight 1 0.12: constants.js PUSH_TILES); its reach is his block distance (the user, 2026-11-28: "should reach where he usually blocks enemy at"); user OK 2026-11-28
  landDmg: 1,
  landForce: -1,
  // the steam gauge (decision E: E5 + E2 + E6; early leaps from 50 %, the reward leap at 90 %, the user's)
  // [ASSUMED] fill rates aimed at a reward leap about every 40-45 s in a busy melee (his official Boost cooldown is 45 s): 1 % a second on the ground, 2 % a landed swing, 2 % a kill, 0.2 % a hit taken, waiting for the user's OK
  gaugeSec: 0.01,
  gaugeHit: 0.02,
  gaugeKill: 0.02,
  gaugeHurt: 0.002,
  // steam as fuel once pressurized (the user, 2026-11-28: a leap 15 %, airstrike and artillery free, the Breakthrough Charge 10 %, a 3 %/s drain only while idle or walking, pressure lost at 0 %; "alright, lets go with this for now"); user OK 2026-11-28
  leapCost: 0.15,
  chargeCost: 0.1,
  gaugeDrain: 0.03,
  // the Pile Driver (decision D, the user's picks Z1 + P1 + P2 with the L4 falloff, P3 / P4 on blocked enemies only):
  // the quick draw (Z1): the stance clip from 1.5 s on, at its own speed (3.5 s), the user's pick from its frames; user OK 2026-11-28
  pileDrawFrom: 1.5,
  // and the other end, the user's frames from the clip viewer ("The thrust clip should start at frame 8, windup ends at
  // frame 131", 30 fps): the charge clip ends at 4.367 s, the thrust clip starts 0.267 s in; user OK 2026-11-28
  pileDrawTo: 4.367,
  pileThrustFrom: 0.267,
  // [ASSUMED] 0.4 s cross-fade from his stance into the draw's first frame (the renderer's own is 0.08 s: "the interpolation happens too fast", the user, 2026-11-28), a look only, waiting for the user's OK
  pileBlend: 0.4,
  // L4: -20 % per enemy passed through, at least 20 %, 3 tiles behind his blocked enemies (the user: "i would like to be able to adjust values"); user OK 2026-11-28
  pileDrop: 0.2,
  pileMin: 0.2,
  pileReach: 3,
  // [ASSUMED] P3: the blocked enemies ignore half their DEF (the user picked P3 with no amount), waiting for the user's OK
  pilePierce: 0.5,
  // [ASSUMED] P4: the blocked enemies' DEF cracked by 30 % for 5 s ("a few seconds", no amount given), waiting for the user's OK
  pileCrack: 0.3,
  pileCrackDur: 5,
  // [ASSUMED] the wall hit of his two big pushes: 0.5 × ATK physical (the user asked for "extra physical damage", no
  // amount), waiting for the user's OK
  wallDmg: 0.5,
  // [ASSUMED] R3, the reward landing: 2 × the landing damage, 1.5 × its reach, push force 0 (1.7 tiles for a light enemy
  // [src: server/sim/constants.js PUSH_TILES]) against the normal −1; no amounts given, waiting for the user's OK
  rewardDmg: 2,
  rewardReach: 1.5,
  rewardForce: 0,
  // [ASSUMED] R5, the overdrive: 5 s at 90 %, up to 10 s at 100 %, +100 attack speed ("faster attacks for a few
  // seconds", no amounts; the 5 / 10 s were Dev 87's example in the economy walk-through), waiting for the user's OK
  odDur: 5,
  odExtra: 5,
  odAspd: 100,
});

/** [key, label, unit, start value, step, hint]. */
const FIELDS = [
  ['dashSpeed', 'Breakthrough Charge: dash speed', 'tiles/s', START.dashSpeed, 0.5, 'start value, you set it: how fast the Breakthrough Charge runs along its lane'],
  ['dmgPerTile', 'Breakthrough Charge: blow damage per tile', '× ATK', START.dmgPerTile, 0.05, 'start value, you set it: added on top of the official 3 hits at 1.25 ATK'],
  ['sideDamage', 'Breakthrough Charge: side damage', '× ATK', START.sideDamage, 0.05, 'start value, you set it: to each enemy the Breakthrough Charge throws aside'],
  ['shoveDist', 'Side shove distance', 'tiles', START.shoveDist, 0.1, 'start value, you set it: how far an enemy is thrown aside'],
  ['pushForce', 'Breakthrough Charge: push force', '', START.pushForce, 1, 'start value, you set it: the official force scale (-1 to 5); the distance is this less the enemy\'s weight, and bosses of a boss fight do not move'],
  ['zanPushForce', 'Push force on the Pile Driver hit', '', START.zanPushForce, 1, 'start value, you set it: the same force scale as the Breakthrough Charge\'s; empty = no push'],
  ['wallDmg', 'Wall hit damage (both pushes)', '× ATK', START.wallDmg, 0.05, 'waiting for your OK: physical damage to an enemy whose push from the Pile Driver or the Breakthrough Charge a wall cuts short; both push away from your blue box, one on his box side is pulled through him; empty = none'],
  ['blockCnt', 'Enemies he blocks at once (and drags along)', '', START.blockCnt, 1, 'start value, you set it (the official enemy record has none)'],
  ['blockDist', 'Block distance along his lane', 'tiles', START.blockDist, 0.05, 'start value, the dome\'s edge, you set it: where he blocks and catches enemies; empty = the official 0.71'],
  ['artyDmg', 'Artillery damage per shell', '× ATK', START.artyDmg, 0.05, 'start value, you set it: after each landing 5 shells, one enemy each, spread over the enemies; empty = no artillery'],
  ['artyFall', 'Artillery shell fall time', 's', START.artyFall, 0.1, 'start value, you set it: from his last shot to the first shell landing (the rest follow one a shot gap); empty = the official 4.77'],
  ['artyRadius', 'Artillery blast radius', 'tiles', START.artyRadius, 0.05, 'start value, you set it: every enemy this close to a shell\'s impact is hit; empty = its target alone'],
  ['airRadius', 'Airstrike blast radius', 'tiles', START.airRadius, 0.05, 'start value, you set it: every enemy this close to a missile\'s impact is hit; empty = its target alone'],
  ['splashShare', 'Blast splash share (shells and missiles)', '×', START.splashShare, 0.05, 'your pick (G1): a shell\'s or missile\'s own target takes the whole hit, every other enemy in its blast this share of it; empty = the whole hit for everyone'],
  ['airDmg', 'Airstrike damage', '× ATK', START.airDmg, 0.05, 'official Hero Bomb scale: 3 waves of missiles while he is up in a leap; empty = no airstrike'],
  ['airFall', 'Airstrike shell fall time', 's', START.airFall, 0.1, 'start value, you set it: from a wave\'s firing to its first missile down; a missile is drawn for its last 0.4 s at most, so more than 0.4 s is a wait with only the target squares showing (the official bomb shell lives 5.5 s)'],
  ['shellSize', 'Artillery shell size (look only)', '×', START.shellSize, 0.05, 'start value, you set it: the steam shell\'s drawn size going up, 1 = its own; empty = 0.56'],
  ['shellDownSize', 'Artillery shell size falling (look only)', '×', START.shellDownSize, 0.05, 'start value, you set it: the steam shell\'s drawn size coming down, 1 = its own; empty = the size going up'],
  ['airPerWave', 'Airstrike missiles per wave', '', START.airPerWave, 1, 'start value, you set it: the most missiles one wave fires, spread over the enemies; empty = one per enemy'],
  ['airWaves', 'Airstrike waves', '', START.airWaves, 1, 'your pick: waves of missiles while he is up'],
  ['airSalvo', 'Missiles per salvo', '', START.airSalvo, 1, 'start value, you set it: a wave lands in salvos of this many; empty = one at a time on a 0.12 s beat'],
  ['airSalvoGap', 'Gap inside a salvo', 's', START.airSalvoGap, 0.01, 'start value, you set it: between the missiles of one salvo'],
  ['airSalvoEvery', 'Salvo every', 's', START.airSalvoEvery, 0.02, 'start value, you set it: from one salvo\'s first missile to the next salvo\'s'],
  ['airOverlap', 'Wave overlap', 's', START.airOverlap, 0.1, 'how long before a wave is down the next one fires: 0 = one after another, more = one continuous rain'],
  ['landDmg', 'Landing hit damage', '× ATK', START.landDmg, 0.1, 'your pick (B): to each ground enemy within his block distance of where he touches down, at every landing; empty = no landing hit'],
  ['gaugeSec', 'Steam gauge: per second', '× gauge', START.gaugeSec, 0.005, 'waiting for your OK: steam added each second he is on the ground before he is pressurized (1 = a full gauge); at 50 % he plays Boost_A and is pressurized (Pneumatic Pressurization: only his fighting feeds him then, idle he burns steam; his leaps open: the most urgent threat to your blue box or a Victorian in danger can call him, when leaving costs no lives he would otherwise save); a leap at 90 % or more is a reward leap and gets the steam above 90 % back on landing; at 100 % he leaps on his own, unless leaving would let enemies through; empty = none'],
  ['gaugeHit', 'Steam gauge: per landed swing', '× gauge', START.gaugeHit, 0.005, 'waiting for your OK: steam added for each swing that lands (once a swing, however many it hits); empty = none'],
  ['gaugeKill', 'Steam gauge: per kill', '× gauge', START.gaugeKill, 0.005, 'waiting for your OK: steam added for each enemy he kills; empty = none'],
  ['gaugeHurt', 'Steam gauge: per hit taken', '× gauge', START.gaugeHurt, 0.001, 'waiting for your OK: steam added for each hit he takes; empty = none'],
  ['leapCost', 'Steam cost: leap', '× gauge', START.leapCost, 0.01, 'your pick: the steam a leap takes at take-off (its airstrike or artillery is free); he only leaps if he can also pay for the Breakthrough Charge after it'],
  ['chargeCost', 'Steam cost: Breakthrough Charge', '× gauge', START.chargeCost, 0.01, 'your pick: the steam the charge after a leap takes (the entrance\'s is free)'],
  ['gaugeDrain', 'Steam drain while idle or walking', '× gauge / s', START.gaugeDrain, 0.005, 'your pick: pressurized and fighting nobody, he burns this much a second; at 0 % he loses his pressure'],
  ['pileDrawFrom', 'Pile Driver draw starts at', 's', START.pileDrawFrom, 0.25, 'your pick (Z1): where in his 5 s charge clip the draw starts; the rest plays at its own speed, so the wind-up is 5 − this; empty = the whole clip'],
  ['pileDrawTo', 'Pile Driver draw ends at', 's', START.pileDrawTo, 1 / 30, 'your pick (frame 131): where in the 5 s charge clip the wind-up ends and the thrust starts (frame ÷ 30 = seconds); empty = the clip\'s end'],
  ['pileThrustFrom', 'Pile Driver thrust starts at', 's', START.pileThrustFrom, 1 / 30, 'your pick (frame 8): how far into the 2.5 s thrust clip it starts; its strike at 0.7 s comes that much sooner; empty = from its start'],
  ['pileBlend', 'Pile Driver blend into the draw', 's', START.pileBlend, 0.05, 'waiting for your OK (look only): how long his pose blends from his stance into the draw\'s first frame; empty = the renderer\'s own 0.08 s'],
  ['pileDrop', 'Pile Driver drop per enemy passed', '×', START.pileDrop, 0.05, 'your pick (L4): the n-th enemy behind his blocked ones takes 1 − n × this (the blocked ones do not count: the 1st behind takes 1 − this)'],
  ['pileMin', 'Pile Driver minimum share', '×', START.pileMin, 0.05, 'your pick (L4): nobody in the line takes less than this share'],
  ['pileReach', 'Pile Driver reach behind', 'tiles', START.pileReach, 0.5, 'your pick (P2): how far behind his blocked enemies the stake goes; empty = his blocked enemies only'],
  ['pilePierce', 'Pile Driver armour piercing', '× DEF', START.pilePierce, 0.05, 'waiting for your OK (P3): the share of DEF his blocked enemies ignore; empty = none'],
  ['pileCrack', 'Pile Driver DEF crack', '× DEF', START.pileCrack, 0.05, 'waiting for your OK (P4): how much DEF his blocked enemies lose after the hit; empty = none'],
  ['pileCrackDur', 'Pile Driver DEF crack time', 's', START.pileCrackDur, 0.5, 'waiting for your OK (P4): how long the crack lasts'],
  ['landForce', 'Landing hit push force', '', START.landForce, 1, 'your pick (B): the official force scale (-1 to 5), pushed straight away from where he lands; -1 moves a light enemy 0.44 tiles; empty = no push'],
  ['rewardDmg', 'Reward landing: damage', '× landing', START.rewardDmg, 0.1, 'waiting for your OK (R3): a reward landing (a leap at 90 % or more) hits this many times harder than a normal landing; empty = the same'],
  ['rewardReach', 'Reward landing: reach', '× reach', START.rewardReach, 0.1, 'waiting for your OK (R3): and this many times wider; empty = the same'],
  ['rewardForce', 'Reward landing: push force', '', START.rewardForce, 1, 'waiting for your OK (R3): the official force scale (-1 to 5) of its push, instead of the landing hit\'s; 0 moves a light enemy 1.7 tiles; empty = the landing hit\'s'],
  ['odDur', 'Overdrive: time', 's', START.odDur, 0.5, 'waiting for your OK (R5): after a reward landing he attacks faster for this long (at 90 %); empty = no overdrive'],
  ['odExtra', 'Overdrive: extra at 100 %', 's', START.odExtra, 0.5, 'waiting for your OK (R5): this much longer at 100 %, in proportion from 90 %; empty = none'],
  ['odAspd', 'Overdrive: attack speed', '', START.odAspd, 10, 'waiting for your OK (R5): attack speed added while it lasts (on top of his own +100 and the Boost\'s)'],
  ['entranceAfter', 'Entrance fallback timer', 's', START.entranceAfter, 1, 'start value, you set it: he comes in when a Victorian of yours is at half HP or knocked out (landing on them), or at this battle time if nobody is (landing on the lowest-HP Victorian that blocks an enemy, else the lowest-HP Victorian, ties to the one nearest the blue box); empty = only on need'],
  // his stats (the user, 2026-11-24: "I would like to tune his stats"): these start at the OFFICIAL values
  // [src: official enemy_database enemy_1533_stmkgt level 0 attributes atk / maxHp / def / baseAttackTime]
  ['atk', 'ATK', '', 1600, 50, 'official value (enemy_database atk), yours to change', true],
  ['maxHp', 'Max HP', '', 65000, 1000, 'official value (enemy_database maxHp), yours to change', true],
  ['def', 'DEF', '', 2000, 50, 'official value (enemy_database def), yours to change', true],
  ['bat', 'Attack interval', 's', 5, 0.1, 'official value (enemy_database baseAttackTime); Pneumatic Pressurization\'s +100 attack speed halves it while he is pressurized', true],
];

/** `opts` with option `v` moved to the top (today's look first in its dropdown). */
const firstOf = (opts, v) => [...opts.filter(([x]) => x === v), ...opts.filter(([x]) => x !== v)];

/** Look-only picks shown as named dropdowns (the user, 2026-11-28: "a drop down with the name of the damn thing, not a
 *  number"): [key, label, START value, [[value, name]…]] — the value goes to the sim as the number it was. */
const PICKS = Object.freeze([
  ['missileLook', 'Missile design', START.missileLook, [[1, 'Radio-guided rocket'], [2, 'Sensor-dome missile'], [7, 'Drill-head missile'], [8, 'Bunker buster'], [0, 'Plain white (the first one)']]],
  ['missileFx', 'Missile flight effect', START.missileFx, [[4, 'Envelope: armor piercer glow'], [5, 'Envelope: fire sheath'], [6, "Envelope: Horn's outfit shell glow"],
    [3, "Trail: Magallan's drone missile (tracer and smoke)"], [1, 'Trail: armor piercer'], [2, 'Trail: old shell (golden ribbon)'], [0, 'None']]],
  // his blasts and shell (the user, 2026-11-28: "Yes, dropdowns"): the shared table, today's pick first
  // (render/steamKnightLooks.js; the sim passes the number on as the hit's `blast` / the shot's `shell`)
  ['missileBlast', 'Missile blast', SK_MISSILE_BLAST, firstOf(SK_BLASTS.map(([v, , name]) => [v, name]), SK_MISSILE_BLAST)],
  ['shellLook', 'Artillery shell', SK_SHELL, SK_SHELLS.map(([v, name]) => [v, name])],
  ['shellBlast', 'Artillery shell blast', SK_SHELL_BLAST, firstOf(SK_BLASTS.map(([v, , name]) => [v, name]), SK_SHELL_BLAST)],
]);

export const STEAM_KNIGHT_FIELDS = FIELDS;
/** The lowest value a field takes: 0, except the push forces, whose official scale starts at 微小力 −1 (constants.js PUSH_TILES). */
const FORCE_FIELDS = new Set(['pushForce', 'zanPushForce', 'landForce', 'rewardForce']);
const lowest = (k) => (FORCE_FIELDS.has(k) ? -1 : 0);

/** The panel's state from the URL: { on, resist, values }. */
export function readSteamKnightQuery(q) {
  const values = {};
  for (const [k, , , start] of FIELDS) {
    const raw = q.get(`sk-${k}`);
    const n = raw == null || raw === '' ? NaN : Number(raw);
    values[k] = Number.isFinite(n) && n >= lowest(k) ? n : start;
  }
  for (const [k, , start, opts] of PICKS) {
    const n = Number(q.get(`sk-${k}`));
    values[k] = opts.some(([v]) => v === n) && q.get(`sk-${k}`) !== null && q.get(`sk-${k}`) !== '' ? n : start;
  }
  return { on: q.get('sk') === '1', resist: q.get('sk-resist') === '1', drag: q.get('sk-drag') !== '0', empire: q.get('sk-look') === 'empire', values };
}

/**
 * Build the panel's inputs into `host` and return { cfg(), bgm(), drop(), write(params) }. `musicOpts`: { audio, speed(),
 * float } for the music panel (sandbox-steamknight-music.js).
 */
export function mountSteamKnightPanel(host, q, onChange, onMusic, musicOpts = {}) {
  const st = readSteamKnightQuery(q);
  host.innerHTML = '';
  const mk = (tag, props = {}, kids = []) => {
    const el = document.createElement(tag);
    Object.assign(el, props);
    for (const k of kids) el.append(k);
    return el;
  };
  const on = mk('input', { type: 'checkbox', id: 'sk-on', checked: st.on });
  const resist = mk('input', { type: 'checkbox', id: 'sk-resist', checked: st.resist });
  const drag = mk('input', { type: 'checkbox', id: 'sk-drag', checked: st.drag });
  const empire = mk('input', { type: 'checkbox', id: 'sk-look', checked: st.empire });
  host.append(
    mk('label', { className: 'sb-check' }, [on, ' Steam Knight joins the Victoria bond (6 members: he drops onto Vina Victoria, then fights for you)']),
    mk('p', { className: 'sb-hint', textContent: 'Dev slice, sandbox only. Needs 6 Victoria on the board. Round 13: ?map=act1autochess_m03&enemies=hard-normal-r13. Every number below has no official source: the starting values are yours to change.' }),
  );
  const inputs = {};
  // (the user, 2026-11-28: "the sandbox needs a way for me to reset each of his values back to default"): a ↺ beside each
  // value puts its default back (the start value, or the official one), and "Reset all" below does every one at once
  const resetBtn = (title, fn) => {
    const b = mk('button', { type: 'button', textContent: '↺', title, className: 'sb-reset' });
    b.style.marginLeft = '0.4em';
    b.addEventListener('click', (ev) => { ev.preventDefault(); fn(); onChange?.(); });
    return b;
  };
  // the airstrike's numbers, worked out live from the values above with the sim's own timing (server/sim/content/
  // steamKnight.js airOffsets / airSpan / airWaves, served at /sim/): the user, 2026-11-28, "calculations of total
  // damage, time to finish, and relevant data"
  const readout = mk('div', { className: 'sb-hint', id: 'sk-air-readout' });
  readout.style.cssText = 'margin:0.3em 0 0.6em;padding:0.4em 0.6em;border-left:3px solid #c8a04a;white-space:pre-line;font-variant-numeric:tabular-nums';
  for (const [k, label, unit, start, step, hint, official] of FIELDS) {
    const inp = mk('input', { type: 'number', min: lowest(k), step, value: String(st.values[k]), className: 'sb-num', id: `sk-${k}` });
    inp.style.width = '5.5em';
    inputs[k] = inp;
    const row = mk('div', { className: 'sb-check', title: hint }, [
      mk('label', {}, [`${label} `, inp, unit ? ` ${unit}` : '']),
      resetBtn(`back to the default ${start}${unit ? ` ${unit}` : ''}`, () => { inp.value = String(start); }),
      ` default ${start}${official ? ' (official)' : ''}`,
    ]);
    host.append(row);
    if (k === 'airOverlap') host.append(readout);
  }
  const picks = {};
  for (const [k, label, start, opts] of PICKS) {
    const sel = mk('select', { id: `sk-${k}` }, opts.map(([v, name]) => mk('option', { value: String(v), textContent: name })));
    sel.value = String(st.values[k]);
    picks[k] = sel;
    const startName = opts.find(([v]) => v === start)?.[1] ?? String(start);
    host.append(mk('div', { className: 'sb-check' }, [
      mk('label', {}, [`${label} `, sel]),
      resetBtn(`back to the default: ${startName}`, () => { sel.value = String(start); }),
    ]));
  }
  host.append(mk('label', { className: 'sb-check' }, [drag, ' The boost drags the enemies it runs into along, elites too, not what cannot be pushed (up to his block count); off: they are only shoved aside']));
  host.append(mk('label', { className: 'sb-check' }, [empire, ' Armor of the Empire look (the official reskin enemy_10027_vtsk\'s texture on his model)']));
  host.append(mk('label', { className: 'sb-check' }, [resist," Second form's 30 % damage resistance (official reborn.damage_resistance), off by default"]));
  // the music (flow v2 A2): a button here opens its own panel with the track, its beat drop and the listen buttons; a
  // pick while he is fighting changes the music at once (onMusic)
  const mus = mountSteamKnightMusic(host, q, { ...musicOpts, touchdownIn: () => touchdownIn(), onPick: () => { onMusic?.(); onChange?.(); }, onChange: () => onChange?.() });
  const all =mk('button', { type: 'button', textContent: 'Reset all his values to default', className: 'sb-reset-all' });
  all.addEventListener('click', (ev) => {
    ev.preventDefault();
    for (const [k, , , start] of FIELDS) inputs[k].value = String(start);
    for (const [k, , start] of PICKS) picks[k].value = String(start);
    updateReadout();
    drag.checked = true; empire.checked = false; resist.checked = false; mus.reset();
    onChange?.(); onMusic?.();
  });
  host.append(mk('div', { className: 'sb-check' }, [all]));
  for (const el of [on, resist, drag, empire, ...Object.values(inputs), ...Object.values(picks)]) el.addEventListener('change', () => onChange?.());
  // the readout follows every keystroke
  let sim = null;
  const val = (k) => { const raw = String(inputs[k]?.value ?? '').trim(); const n = Number(raw); return raw !== '' && Number.isFinite(n) && n >= 0 ? n : undefined; };
  const fmt = (n, d = 2) => (Math.round(n * 10 ** d) / 10 ** d).toLocaleString('en-US');
  const updateReadout = () => {
    if (!sim) { readout.textContent = 'Airstrike numbers: loading…'; return; }
    const c = {};
    for (const [k] of FIELDS) { const v = val(k); if (v !== undefined) c[k] = v; }
    if (c.airDmg === undefined) { readout.textContent = 'Airstrike: off (no damage value).'; return; }
    const per = c.airPerWave, n = per !== undefined ? Math.max(1, Math.floor(per)) : null;
    const waves = sim.airWaves(c), fall = c.airFall ?? 0, atk = c.atk ?? 0;
    const offs = sim.airOffsets(c, n ?? 8), last = offs.length ? offs[offs.length - 1] : 0;
    const span = sim.airSpan(c, fall, offs);
    const firstToLast = (waves - 1) * span + fall + last;
    const size = sim.airSalvoSize(c), salvos = Math.ceil((n ?? 8) / size);
    const blast = c.airDmg * atk;
    const gap = c.airSalvoGap ?? 0, every = c.airSalvoEvery;
    readout.textContent = [
      `Per wave: ${n ?? 'one per enemy (8 shown)'} missiles in ${salvos} salvo(s); they land over ${fmt(last)} s after a ${fmt(fall)} s fall`,
      `Airstrike: ${waves} waves, ${n !== null ? n * waves : 'one per enemy per wave'} missiles; a new wave every ${fmt(span)} s`,
      `First launch to last impact: ${fmt(firstToLast)} s; he is up about ${fmt(1.2 + firstToLast)} s (with the 1.2 s take-off)`,
      `One missile's blast: ${fmt(c.airDmg)} × ATK = ${fmt(blast, 0)} to its target, ${fmt(blast * (c.splashShare ?? 1), 0)} (${fmt((c.splashShare ?? 1) * 100, 0)} %) to every other enemy within ${fmt(c.airRadius ?? 0)} tiles`,
      `Per enemy: up to ${fmt(blast, 0)} for every blast that reaches it; aimed at it alone, ${n !== null ? `${n * waves} missiles at most = ${fmt(n * waves * blast, 0)}` : 'one a wave'} per airstrike (missiles spread over the enemies, so it is usually far less)`,
      ...(fall > 0.4 + 1e-9 ? [`Note: the fall is longer than a missile's 0.4 s dive, so each wave waits ${fmt(fall - 0.4)} s with only the squares showing`] : []),
      ...(size > 1 && every !== undefined && (size - 1) * gap >= every - 1e-9 ? [`Note: a salvo lasts ${fmt((size - 1) * gap)} s, as long as "Salvo every" or longer, so the salvos run into each other`] : []),
    ].join('\n');
  };
  // the music block's entrance readout: battle s from the entrance to his touchdown with the values above — the sim's own
  // `entranceTouchdownIn(c, n)` when it has one, else its plan (beginEntrance: the waves, then the landing clip's 0.4 s);
  // null until the sim module is here (called while the panel is still being built, before `sim` exists)
  function touchdownIn() {
    try {
      if (!sim) return null;
      const c = {};
      for (const [k] of FIELDS) { const v = val(k); if (v !== undefined) c[k] = v; }
      const n = c.airPerWave !== undefined ? Math.max(1, Math.floor(c.airPerWave)) : 8;
      if (typeof sim.entranceTouchdownIn === 'function') return sim.entranceTouchdownIn(c, n);
      if (c.airDmg === undefined) return 0.4;
      const fall = c.airFall ?? 0, offs = sim.airOffsets(c, n), span = sim.airSpan(c, fall, offs);
      return (sim.airWaves(c) - 1) * span + Math.max(span, fall + offs[offs.length - 1]) + 0.4;
    } catch { return null; }
  }
  for (const el of Object.values(inputs)) el.addEventListener('input', () => { updateReadout(); mus.refresh(); });
  import(genUrl('/sim/content/steamKnight.js')).then((m) => { sim = m; updateReadout(); mus.refresh(); }, () => { readout.textContent = 'Airstrike numbers: the sim module did not load.'; });
  updateReadout();
  return {
    /** The flag object for the BattleSpec (`spec.flags.steamKnight`), or null when off. */
    cfg() {
      if (!on.checked) return null;
      const out = { enabled: true, secondFormResist: resist.checked, drag: drag.checked, ...(empire.checked ? { look: 'empire' } : {}) };
      // a cleared field is left out (that part off: the sim reads a missing value as off; Number('') would be 0)
      for (const [k] of FIELDS) {
        const raw = String(inputs[k].value).trim();
        const n = Number(raw);
        if (raw !== '' && Number.isFinite(n) && n >= lowest(k)) out[k] = n;
      }
      for (const [k] of PICKS) out[k] = Number(picks[k].value);
      return out;
    },
    /** The audio manager's BGM key of the picked music (audio.js STEAM_KNIGHT_BGM), or null: the round's own. */
    bgm() { return on.checked ? mus.key() : null; },
    /** The picked track's beat drop (s on the track as it plays): his touchdown lands on it (flow v2 A2). */
    drop() { return mus.drop(); },
    /** The music readout again (the battle speed changed). */
    musicRefresh() { mus.refresh(); },
    write(p) {
      mus.write(p, on.checked);
      if (on.checked) p.set('sk', '1'); else p.delete('sk');
      if (resist.checked) p.set('sk-resist', '1'); else p.delete('sk-resist');
      if (on.checked && !drag.checked) p.set('sk-drag', '0'); else p.delete('sk-drag');
      if (on.checked && empire.checked) p.set('sk-look', 'empire'); else p.delete('sk-look');
      for (const [k, , , start] of FIELDS) {
        const n = Number(inputs[k].value);
        if (on.checked && Number.isFinite(n) && n !== start) p.set(`sk-${k}`, String(n)); else p.delete(`sk-${k}`);
      }
      for (const [k, , start] of PICKS) {
        const n = Number(picks[k].value);
        if (on.checked && n !== start) p.set(`sk-${k}`, String(n)); else p.delete(`sk-${k}`);
      }
    },
  };
}
