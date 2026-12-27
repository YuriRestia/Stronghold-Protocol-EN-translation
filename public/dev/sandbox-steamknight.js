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
  // team scaling (the user, 2026-11-29: "maybe he gets a percentage of every victorian operator ATK stat"): his share of the
  // Victorians' ATK sum at battle start, as the Yan bond's 炎佑 takes 30 % of the Yan operators' (bonds/core.js yanyouShare)
  // [ASSUMED] the same 30 % for him as a start value the user tunes on the panel; user OK 2026-11-29 ("the atk share value can just be tuned by me")
  atkShare: 0.3,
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
  // [ASSUMED] fill rates aimed at a reward leap about every 40-45 s in a busy melee (his official Boost cooldown is 45 s): 1 % a second on the ground, 2 % a landed swing, 2 % a kill, 0.2 % a hit taken, start values the user tunes; user OK 2026-11-29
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
  // [ASSUMED] P3: the blocked enemies ignore half their DEF (the user picked P3 with no amount), waiting for the user's OK
  pilePierce: 0.5,
  // the debuff of his two big blows (the user, 2026-11-29: "replace the current debuff … with fragile", the kind a dropdown):
  // Fragile (1), at the engine's own Fragile default +30 % [src: server/sim/buffs.js STATUS fragile valued 0.3], for the
  // 15 s the user set for the old DEF crack on their links (sk-pileCrackDur=15)
  blowDebuff: 1,
  debuffAmt: 0.3,
  debuffDur: 15,
  // [ASSUMED] the wall hit of his two big pushes: 0.5 × ATK physical (the user asked for "extra physical damage", no
  // amount), a start value the user tunes; user OK 2026-11-29
  wallDmg: 0.5,
  // [ASSUMED] R3, the reward landing: 2 × the landing damage, 1.5 × its reach, push force 0 (1.7 tiles for a light enemy
  // [src: server/sim/constants.js PUSH_TILES]) against the normal −1; no amounts given, start values the user tunes; user OK 2026-11-29
  rewardDmg: 2,
  rewardReach: 1.5,
  rewardForce: 0,
  // [ASSUMED] R5, the overdrive: 5 s at 90 %, up to 10 s at 100 %, +100 attack speed ("faster attacks for a few
  // seconds", no amounts; the 5 / 10 s were Dev 87's example in the economy walk-through), start values the user tunes; user OK 2026-11-29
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
  ['wallDmg', 'Wall hit damage (both pushes)', '× ATK', START.wallDmg, 0.05, 'start value, you set it: physical damage to an enemy whose push from the Pile Driver or the Breakthrough Charge a wall cuts short; both push away from your blue box, one on his box side is pulled through him; empty = none'],
  ['blockCnt', 'Enemies he blocks at once (and drags along)', '', START.blockCnt, 1, 'start value, you set it (the official enemy record has none)'],
  ['blockDist', 'Block distance along his lane', 'tiles', START.blockDist, 0.05, 'start value, the dome\'s edge, you set it: where he blocks and catches enemies; empty = the official 0.71'],
  ['atkShare', 'Team scaling: share of the Victorians\' ATK', '× their sum', START.atkShare, 0.05, 'start value, you set it: at battle start he gains this share of the ATK of every Victorian on the field (the Yan bond\'s dragon takes 30 % of the Yan operators\' ATK); needs the Team scaling switch; empty = none'],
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
  ['gaugeSec', 'Steam gauge: per second', '× gauge', START.gaugeSec, 0.005, 'start value, you set it: steam added each second he is on the ground before he is pressurized (1 = a full gauge); at 50 % he plays Boost_A and is pressurized (Pneumatic Pressurization: only his fighting feeds him then, idle he burns steam; his leaps open: the most urgent threat to your blue box or a Victorian in danger can call him, when leaving costs no lives he would otherwise save); a leap at 90 % or more is a reward leap and gets the steam above 90 % back on landing; at 100 % he leaps on his own, unless leaving would let enemies through; empty = none'],
  ['gaugeHit', 'Steam gauge: per landed swing', '× gauge', START.gaugeHit, 0.005, 'start value, you set it: steam added for each swing that lands(once a swing, however many it hits); empty = none'],
  ['gaugeKill', 'Steam gauge: per kill', '× gauge', START.gaugeKill, 0.005, 'start value, you set it: steam added for each enemy he kills; empty = none'],
  ['gaugeHurt', 'Steam gauge: per hit taken', '× gauge', START.gaugeHurt, 0.001, 'start value, you set it: steam added for each hit he takes; empty = none'],
  ['leapCost', 'Steam cost: leap', '× gauge', START.leapCost, 0.01, 'your pick: the steam a leap takes at take-off (its airstrike or artillery is free); he only leaps if he can also pay for the Breakthrough Charge after it'],
  ['chargeCost', 'Steam cost: Breakthrough Charge', '× gauge', START.chargeCost, 0.01, 'your pick: the steam the charge after a leap takes (the entrance\'s is free)'],
  ['gaugeDrain', 'Steam drain while idle or walking', '× gauge / s', START.gaugeDrain, 0.005, 'your pick: pressurized and fighting nobody, he burns this much a second; at 0 % he loses his pressure'],
  ['pileDrawFrom', 'Pile Driver draw starts at', 's', START.pileDrawFrom, 0.25, 'your pick (Z1): where in his 5 s charge clip the draw starts; the rest plays at its own speed, so the wind-up is 5 − this; empty = the whole clip'],
  ['pileDrawTo', 'Pile Driver draw ends at', 's', START.pileDrawTo, 1 / 30, 'your pick (frame 131): where in the 5 s charge clip the wind-up ends and the thrust starts (frame ÷ 30 = seconds); empty = the clip\'s end'],
  ['pileThrustFrom', 'Pile Driver thrust starts at', 's', START.pileThrustFrom, 1 / 30, 'your pick (frame 8): how far into the 2.5 s thrust clip it starts; its strike at 0.7 s comes that much sooner; empty = from its start'],
  ['pileBlend', 'Pile Driver blend into the draw', 's', START.pileBlend, 0.05, 'waiting for your OK (look only): how long his pose blends from his stance into the draw\'s first frame; empty = the renderer\'s own 0.08 s'],
  ['pileDrop', 'Pile Driver drop per enemy passed', '×', START.pileDrop, 0.05, 'your pick (L4): the n-th other enemy in its area (Ch\'en\'s Chi Xiao - Unsheath range, nearest ahead first) takes 1 − n × this (the blocked ones do not count: the 1st takes 1 − this)'],
  ['pileMin', 'Pile Driver minimum share', '×', START.pileMin, 0.05, 'your pick (L4): nobody in its area takes less than this share'],
  ['pilePierce', 'Pile Driver armour piercing (also the Charge)', '× DEF', START.pilePierce, 0.05, 'waiting for your OK (P3): the share of DEF ignored by every enemy the Pile Driver hits, and by the Breakthrough Charge\'s blow; empty = none'],
  // (the user, 2026-11-29: "I think we replace the current debuff that his pile driver and breakthrough charge with fragile
  // then. Can you make the tuning panel let me select the debuffs and amount as well?" — the DEF crack is gone; the kind is
  // the dropdown `blowDebuff`, these its amount and time)
  ['debuffAmt', 'Pile Driver debuff amount (also the Charge)', '', START.debuffAmt, 0.05, 'your pick: Fragile kinds +this share of damage taken (0.3 = +30 %); DEF down ×(1 − this); RES down −this RES; empty = no debuff'],
  ['debuffDur', 'Pile Driver debuff time (also the Charge)', 's', START.debuffDur, 0.5, 'your pick: how long it lasts; the same kind from anyone does not stack, the strongest applies'],
  ['landForce', 'Landing hit push force', '', START.landForce, 1, 'your pick (B): the official force scale (-1 to 5), pushed straight away from where he lands; -1 moves a light enemy 0.44 tiles; empty = no push'],
  ['rewardDmg', 'Reward landing: damage', '× landing', START.rewardDmg, 0.1, 'start value, you set it (R3): a reward landing (a leap at 90 %or more) hits this many times harder than a normal landing; empty = the same'],
  ['rewardReach', 'Reward landing: reach', '× reach', START.rewardReach, 0.1, 'start value, you set it (R3): and this many times wider; empty= the same'],
  ['rewardForce', 'Reward landing: push force', '', START.rewardForce, 1, 'start value, you set it (R3): the official force scale (-1 to 5) of its push, instead of the landing hit\'s; 0 moves a light enemy 1.7 tiles; empty = the landing hit\'s'],
  ['odDur', 'Overdrive: time', 's', START.odDur, 0.5, 'start value, you set it (R5): after a reward landing he attacks faster for this long (at 90 %); empty = no overdrive'],
  ['odExtra', 'Overdrive: extra at 100 %', 's', START.odExtra, 0.5, 'start value, you set it (R5): this much longer at 100 %, in proportion from 90 %; empty = none'],
  ['odAspd', 'Overdrive: attack speed', '', START.odAspd, 10, 'start value, you set it (R5): attack speed added while it lasts (on top of his own +100 and the Boost\'s)'],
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
  // the debuff kind of his two big blows: the game's own statuses (server/sim/buffs.js STATUS), numbered for the link;
  // its row sits in the Pile Driver card, not under Looks (DEBUFF_PICK)
  ['blowDebuff', 'Pile Driver debuff (also the Charge)', START.blowDebuff, [[1, 'Fragile (all damage)'], [2, 'Arts Fragile'], [3, 'Physical Fragile'], [4, 'Elemental Fragile'], [5, 'DEF down'], [6, 'RES down'], [0, 'None']]],
  ['missileLook', 'Missile design', START.missileLook, [[1, 'Radio-guided rocket'], [2, 'Sensor-dome missile'], [7, 'Drill-head missile'], [8, 'Bunker buster'], [0, 'Plain white (the first one)']]],
  ['missileFx', 'Missile flight effect', START.missileFx, [[4, 'Envelope: armor piercer glow'], [5, 'Envelope: fire sheath'], [6, "Envelope: Horn's outfit shell glow"],
    [3, "Trail: Magallan's drone missile (tracer and smoke)"], [1, 'Trail: armor piercer'], [2, 'Trail: old shell (golden ribbon)'], [0, 'None']]],
  // his blasts and shell (the user, 2026-11-28: "Yes, dropdowns"): the shared table, today's pick first
  // (render/steamKnightLooks.js; the sim passes the number on as the hit's `blast` / the shot's `shell`)
  ['missileBlast', 'Missile blast', SK_MISSILE_BLAST, firstOf(SK_BLASTS.map(([v, , name]) => [v, name]), SK_MISSILE_BLAST)],
  ['shellLook', 'Artillery shell', SK_SHELL, SK_SHELLS.map(([v, name]) => [v, name])],
  ['shellBlast', 'Artillery shell blast', SK_SHELL_BLAST, firstOf(SK_BLASTS.map(([v, , name]) => [v, name]), SK_SHELL_BLAST)],
]);

/**
 * The tuning window's groups (the user, 2026-11-29: "his tuning panel needs a redesign, too many options, have it open up
 * to its own panel with more space, grouping of options"; the mock-up crew-docs/tuning-panel-mockup.png, "Build it"):
 * [name, one line, FIELDS keys]. A key in no group lands in "Other". `prefix`: the label's own words for the group, left
 * out inside its card ("Pile Driver draw starts at" → "Draw starts at").
 */
const GROUPS = Object.freeze([
  { name: 'Stats', sub: 'His base numbers', keys: ['atk', 'maxHp', 'def', 'bat', 'blockCnt', 'blockDist'] },
  // (the user, 2026-11-29: "there should be a tab on the tuning panel for this, and move the team scaling toggle there")
  { name: 'Team scaling', sub: 'How he grows with your Victorians (its switch on top)', prefix: /^Team scaling:\s*/i, keys: ['atkShare'] },
  { name: 'Entrance & landing', sub: 'How he arrives, and what every landing does', keys: ['entranceAfter', 'landDmg', 'landForce'] },
  { name: 'Breakthrough Charge', sub: 'The dash after a landing', prefix: /^Breakthrough Charge:\s*/i, keys: ['dashSpeed', 'dmgPerTile', 'sideDamage', 'shoveDist', 'pushForce', 'wallDmg'] },
  { name: 'Pile Driver', sub: 'Its timing, its push and its area', prefix: /^Pile Driver\s+/i, keys: ['pileDrawFrom', 'pileDrawTo', 'pileThrustFrom', 'pileBlend', 'zanPushForce', 'pileDrop', 'pileMin', 'pilePierce', 'debuffAmt', 'debuffDur'] },
  { name: 'Artillery', sub: 'The shells after an artillery leap', prefix: /^Artillery\s+/i, keys: ['artyDmg', 'artyFall', 'artyRadius', 'shellSize', 'shellDownSize'] },
  { name: 'Airstrike', sub: 'The missiles while he is up', prefix: /^Airstrike:?\s+/i, keys: ['airDmg', 'airFall', 'airRadius', 'airPerWave', 'airWaves', 'airSalvo', 'airSalvoGap', 'airSalvoEvery', 'airOverlap'] },
  { name: 'Blasts', sub: 'Shared by his shells and missiles', keys: ['splashShare'] },
  { name: 'Steam & leaps', sub: 'What fills and what spends his gauge', prefix: /^Steam\s+/i, keys: ['gaugeSec', 'gaugeHit', 'gaugeKill', 'gaugeHurt', 'leapCost', 'chargeCost', 'gaugeDrain'] },
  { name: 'Reward & overdrive', sub: 'A leap taken at 90 % or more', keys: ['rewardDmg', 'rewardReach', 'rewardForce', 'odDur', 'odExtra', 'odAspd'] },
]);

export const STEAM_KNIGHT_FIELDS = FIELDS;
export const STEAM_KNIGHT_GROUPS = GROUPS;
/** The lowest value a field takes: 0, except the push forces, whose official scale starts at 微小力 −1 (constants.js PUSH_TILES). */
const FORCE_FIELDS = new Set(['pushForce', 'zanPushForce', 'landForce', 'rewardForce']);
const lowest = (k) => (FORCE_FIELDS.has(k) ? -1 : 0);

/** The tuning window's styles, once a page (the sandbox's own `.sb` look: sandbox.html). */
function tuneStyle() {
  if (document.getElementById('sk-tune-style')) return;
  const css = `
.sb.sk-tune { position: fixed; left: auto; right: 12px; top: 12px; width: min(1040px, calc(100vw - 340px)); height: calc(100vh - 24px); max-height: none; z-index: 8; overflow: hidden; }
.sb.sk-tune[hidden] { display: none; }
.sk-tune .sk-tune__body { grid-template-rows: auto minmax(0, 1fr) auto; height: 100%; box-sizing: border-box; }
.sk-tune .sk-tune__head { flex-wrap: wrap; }
.sk-tune .sk-tune__head h1 { flex: none; margin-right: 6px; }
.sk-tune .sk-tune__search { width: 220px; }
.sk-tune .sk-tune__sp { flex: 1; }
.sk-tune .sk-tune__tg.is-on { border-color: #c8a04a; color: #ffd76a; background: #3a3220; }
.sk-tune .sk-tune__cols { display: grid; grid-template-columns: 196px minmax(0, 1fr); gap: 10px; min-height: 0; }
.sk-tune .sk-tune__nav { display: flex; flex-direction: column; gap: 2px; overflow: auto; }
.sk-tune .sk-tune__nav-b { display: flex; justify-content: space-between; gap: 6px; text-align: left; background: transparent; border: 0; border-left: 3px solid transparent; min-height: 30px; color: var(--text-md); }
.sk-tune .sk-tune__nav-b.is-here { background: var(--bg-2); border-left-color: #e8b84a; color: var(--text-hi); }
.sk-tune .sk-tune__nav-b.is-changed > span:first-child::after { content: ' ●'; color: #ffd76a; font-size: 9px; }
.sk-tune .sk-tune__nav-b[hidden] { display: none; }
.sk-tune .sk-tune__n { color: var(--text-lo); font-weight: 400; }
.sk-tune .sk-tune__main { position: relative; overflow: auto; padding-right: 4px; }
.sk-tune .sk-tune__flow { columns: 2 330px; column-gap: 12px; }
.sk-tune .sk-tune__card { break-inside: avoid; display: block; background: var(--bg-2); border: 1px solid var(--line); border-radius: 6px; padding: 8px 10px 4px; margin: 0 0 12px; }
.sk-tune .sk-tune__card[hidden] { display: none; }
.sk-tune .sk-tune__card.is-wide { column-span: all; }
.sk-tune .sk-tune__card h3 { display: flex; justify-content: space-between; margin: 0; font-size: 13.5px; color: var(--text-hi); }
.sk-tune .sk-tune__card > p { margin: 1px 0 6px; font-size: 11.5px; color: var(--text-lo); }
.sk-tune .sk-tune__row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px; align-items: center; padding: 4px 0; border-top: 1px solid var(--line); }
.sk-tune .sk-tune__row[hidden] { display: none; }
.sk-tune .sk-tune__lab { display: block; font-size: 12.5px; color: var(--text-md); }
.sk-tune .sk-tune__i { color: var(--text-lo); font-size: 11px; }
.sk-tune .sk-tune__tag { font-size: 10px; padding: 1px 6px; border-radius: 9px; margin-left: 5px; white-space: nowrap; }
.sk-tune .sk-tune__tag.is-ok { background: #4a3a14; color: #ffd76a; }
.sk-tune .sk-tune__tag.is-off { background: #16334a; color: #8cc8ff; }
.sk-tune .sk-tune__tag.is-pick { background: #20302a; color: #9fd6b8; }
.sk-tune .sk-tune__val { display: flex; align-items: center; gap: 5px; }
.sk-tune .sk-tune__val input[type=number] { width: 80px; text-align: right; }
.sk-tune .sk-tune__val select { max-width: 230px; }
.sk-tune .sk-tune__val input[type=checkbox] { width: 16px; height: 16px; min-height: 0; padding: 0; }
.sk-tune .sk-tune__u { min-width: 44px; font-size: 11px; color: var(--text-lo); }
.sk-tune .sk-tune__row.is-changed input, .sk-tune .sk-tune__row.is-changed select { border-color: #c8a04a; color: #ffd76a; }
.sk-tune .sk-tune__rs { min-height: 0; padding: 0 4px; background: none; border: 0; color: #ffd76a; }
.sk-tune .sk-tune__rs[hidden], .sk-tune .sk-tune__def[hidden] { display: none; }
.sk-tune .sk-tune__def { font-size: 10.5px; color: var(--text-lo); white-space: nowrap; }
.sk-tune .sk-tune__readout { margin: 6px 0; padding: 6px 8px; border-left: 3px solid #c8a04a; white-space: pre-line; font-variant-numeric: tabular-nums; }
.sk-tune .sk-tune__foot { font-size: 11.5px; color: var(--text-lo); }
.sb .sk-tune-open { width: 100%; font-weight: 700; background: #e8b84a; color: #111; border-color: #e8b84a; }
.sb .sk-tune-sum { display: grid; grid-template-columns: 1fr auto; gap: 2px 10px; font-size: 12px; margin-top: 4px; }
.sb .sk-tune-sum b { color: #ffd76a; font-variant-numeric: tabular-nums; }`;
  document.head.append(Object.assign(document.createElement('style'), { id: 'sk-tune-style', textContent: css }));
}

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
  return { on: q.get('sk') === '1', resist: q.get('sk-resist') === '1', drag: q.get('sk-drag') !== '0', empire: q.get('sk-look') === 'empire', team: q.get('sk-team') !== '0', values };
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
  tuneStyle();
  const on = mk('input', { type: 'checkbox', id: 'sk-on', checked: st.on });
  const resist = mk('input', { type: 'checkbox', id: 'sk-resist', checked: st.resist });
  const drag = mk('input', { type: 'checkbox', id: 'sk-drag', checked: st.drag });
  const empire = mk('input', { type: 'checkbox', id: 'sk-look', checked: st.empire });
  const team = mk('input', { type: 'checkbox', id: 'sk-team', checked: st.team !== false });

  // ---- the sidebar card: on / off, the button to the tuning window, a few key numbers (the user, 2026-11-29: "have it
  // open up to its own panel with more space"; the mock-up crew-docs/tuning-panel-mockup.png)
  const opener = mk('button', { type: 'button', id: 'sk-tune-open', className: 'sk-tune-open', textContent: 'Open tuning panel ▸' });
  const summary = mk('div', { className: 'sk-tune-sum' });
  host.append(
    mk('label', { className: 'sb-check' }, [on, ' Steam Knight joins the Victoria bond (6 members: he drops onto Vina Victoria, then fights for you)']),
    mk('p', { className: 'sb-hint', textContent: 'Dev slice, sandbox only. Needs 6 Victoria on the board. Round 13: ?map=act1autochess_m03&enemies=hard-normal-r13.' }),
    opener, summary,
  );

  // ---- the tuning window: a floating panel of its own (sandbox.js floatPanel, as the music had: drag its head, resize its
  // corner, double-click the head to put it back)
  const search = mk('input', { type: 'search', id: 'sk-tune-search', className: 'sk-tune__search', placeholder: 'Search… (push, steam, 0.5)' });
  const onlyChanged = mk('button', { type: 'button', className: 'sk-tune__tg', textContent: 'Changed only', title: 'Only the values that differ from their defaults' });
  const onlyOk = mk('button', { type: 'button', className: 'sk-tune__tg', title: 'Only the values still waiting for your OK (no official source, not your pick yet)' });
  const copy = mk('button', { type: 'button', textContent: 'Copy link', title: 'Copies this page\'s link: every value is in it' });
  const all = mk('button', { type: 'button', textContent: 'Reset all', className: 'sb-reset-all', title: 'Every value, pick and option back to its default' });
  const close = mk('button', { type: 'button', textContent: 'Close' });
  const head = mk('div', { className: 'sb-head sb-grip sk-tune__head', title: 'Drag to move' }, [
    mk('span', { className: 'sb-grip__dots', textContent: '⠿', ariaHidden: 'true' }), mk('h1', { textContent: 'Steam Knight tuning' }),
    search, onlyChanged, onlyOk, mk('span', { className: 'sk-tune__sp' }), copy, all, close]);
  const nav = mk('nav', { className: 'sk-tune__nav', ariaLabel: 'Groups' });
  // (the cards flow in columns inside the scrolling list: columns on the scrolling box itself, with its fixed height, ran
  // on sideways out of sight instead of down)
  const flow = mk('div', { className: 'sk-tune__flow' });
  const main = mk('div', { className: 'sk-tune__main' }, [flow]);
  const foot = mk('div', { className: 'sk-tune__foot' });
  const win = mk('section', { className: 'sb brackets sk-tune', id: 'sk-tune-win', ariaLabel: 'Steam Knight tuning', hidden: true },
    [mk('div', { className: 'sb-body sk-tune__body' }, [head, mk('div', { className: 'sk-tune__cols' }, [nav, main]), foot])]);
  document.body.append(win);
  musicOpts.float?.(win, head, 'skTune');

  const inputs = {}, picks = {}, rows = [];
  const tagOf = (hint, official) => (official || /^official/i.test(hint) ? ['official', 'is-off'] : /^waiting for your OK/i.test(hint) ? ['needs your OK', 'is-ok'] : /^your pick/i.test(hint) ? ['your pick', 'is-pick'] : null);
  const label1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  /** One value's row: label (its note in the tooltip), the field, its unit, and ↺ / its default when it is changed. */
  const rowOf = ({ id, label, unit, hint, tag, field, isChanged, reset, defText }) => {
    const rs = mk('button', { type: 'button', className: 'sk-tune__rs', textContent: '↺', title: `back to the default ${defText}` });
    const def = mk('span', { className: 'sk-tune__def', textContent: `default ${defText}` });
    rs.addEventListener('click', (ev) => { ev.preventDefault(); reset(); mark(); updateReadout(); onChange?.(); });
    const lab = mk('label', { className: 'sk-tune__lab', htmlFor: id }, [label, hint ? mk('span', { className: 'sk-tune__i', textContent: ' ⓘ' }) : '']);
    if (tag) lab.append(mk('span', { className: `sk-tune__tag ${tag[1]}`, textContent: tag[0] }));
    const row = mk('div', { className: 'sk-tune__row', title: hint || '' }, [lab, mk('div', { className: 'sk-tune__val' }, [field, mk('span', { className: 'sk-tune__u', textContent: unit || '' }), rs, def])]);
    const r = { row, rs, def, isChanged, needsOk: tag?.[1] === 'is-ok', text: `${label} ${id} ${hint || ''}`.toLowerCase(), field };
    rows.push(r);
    return r;
  };
  const cards = [];
  /** A group's card and its nav entry. */
  const cardOf = (name, sub, kids, own = []) => {
    const count = mk('span', { className: 'sk-tune__n' });
    const card = mk('section', { className: 'sk-tune__card' }, [mk('h3', {}, [name, count]), mk('p', { textContent: sub }), ...kids]);
    const link = mk('button', { type: 'button', className: 'sk-tune__nav-b' }, [mk('span', { textContent: name }), mk('span', { className: 'sk-tune__n' })]);
    // (the list is the cards' offset parent: position relative)
    link.addEventListener('click', (ev) => { ev.preventDefault(); main.scrollTo({ top: Math.max(0, card.offsetTop - 8), behavior: 'smooth' }); });
    nav.append(link);
    flow.append(card);
    // (`text`: the card's name only — a search for a group shows all of it; its line under the name is not matched, or
    // "push" opened the whole Pile Driver card through "its push and the stake line")
    const c = { name, card, link, count, rows: own, text: name.toLowerCase() };
    cards.push(c);
    return c;
  };

  // the numbers, by group
  const byKey = new Map(FIELDS.map((f) => [f[0], f]));
  const grouped = new Set(GROUPS.flatMap((g) => g.keys));
  const groups = [...GROUPS, { name: 'Other', sub: 'Values with no group yet', keys: FIELDS.map((f) => f[0]).filter((k) => !grouped.has(k)) }];
  // the airstrike's numbers, worked out live from the values above with the sim's own timing (server/sim/content/
  // steamKnight.js airOffsets / airSpan / airWaves, served at /sim/): the user, 2026-11-28, "calculations of total
  // damage, time to finish, and relevant data"
  const readout = mk('div', { className: 'sb-hint sk-tune__readout', id: 'sk-air-readout' });
  const flag = (box, def, label, hint) => rowOf({ id: box.id, label, hint, field: box, isChanged: () => box.checked !== def, reset: () => { box.checked = def; }, defText: def ? 'on' : 'off' });
  // the Team scaling tab's switch, first in its card
  const teamRow = flag(team, true, 'Team scaling', 'On: his share of the Victorians\' ATK (below) and the Victoria bond\'s per-stack damage bonus (×(1.25 + 0.008 per stack), the one its equipped members get); off: neither');
  // the dropdowns (named, the user, 2026-11-28): the looks go under Looks, the blows' debuff into the Pile Driver card
  const pickRows = new Map();
  for (const [k, label, start, opts] of PICKS) {
    const sel = mk('select', { id: `sk-${k}` }, opts.map(([v, name]) => mk('option', { value: String(v), textContent: name })));
    sel.value = String(st.values[k]);
    picks[k] = sel;
    pickRows.set(k, rowOf({ id: `sk-${k}`, label: k === 'blowDebuff' ? 'Debuff (also the Charge)' : label, field: sel,
      ...(k === 'blowDebuff' ? { hint: 'your pick: the game\'s own status every enemy hit by the Pile Driver or the Breakthrough Charge\'s blow gets; amount and time below' } : {}),
      isChanged: () => Number(sel.value) !== start, reset: () => { sel.value = String(start); },
      defText: opts.find(([v]) => v === start)?.[1] ?? String(start) }));
  }
  for (const g of groups) {
    const own = g.name === 'Team scaling' ? [teamRow] : [];
    for (const k of g.keys) {
      if (k === 'debuffAmt') own.push(pickRows.get('blowDebuff'));
      const f = byKey.get(k);
      if (!f) continue;
      const [, label, unit, start, step, hint, official] = f;
      const inp = mk('input', { type: 'number', min: lowest(k), step, value: String(st.values[k]), className: 'sb-num', id: `sk-${k}` });
      inputs[k] = inp;
      own.push(rowOf({ id: `sk-${k}`, label: label1(g.prefix ? label.replace(g.prefix, '') : label), unit, hint, tag: tagOf(hint, official), field: inp,
        isChanged: () => { const raw = String(inp.value).trim(); return raw === '' || Number(raw) !== start; },
        reset: () => { inp.value = String(start); }, defText: `${start}${unit ? ` ${unit}` : ''}` }));
    }
    if (!own.length) continue;
    cardOf(g.name, g.sub, [...own.map((r) => r.row), ...(g.name === 'Airstrike' ? [readout] : [])], own);
  }
  // the looks (named dropdowns, the user, 2026-11-28) and the options
  const looks = [...pickRows].filter(([k]) => k !== 'blowDebuff').map(([, r]) => r);
  cardOf('Looks', 'How his missiles, shells and blasts are drawn (looks only)', looks.map((r) => r.row), looks);
  const options = [
    flag(drag, true, 'The boost drags enemies along', 'The boost drags the enemies it runs into along, elites too, not what cannot be pushed (up to his block count); off: they are only shoved aside'),
    flag(empire, false, 'Armor of the Empire look', 'The official reskin enemy_10027_vtsk\'s texture on his model'),
    flag(resist, false, 'Second form\'s 30 % damage resistance', 'Official reborn.damage_resistance; off by default'),
  ];
  cardOf('Options', 'Switches', options.map((r) => r.row), options);
  // the music (flow v2 A2): its track, beat drop and listen buttons, in a card of its own here (the user, 2026-11-29: "music
  // beat drop already have its own panel, why not give it its own place in the tuning panel as well"); a pick while he
  // is fighting changes the music at once (onMusic)
  const musicBox = mk('div', { className: 'sk-tune__music' });
  const musicCard = cardOf('Music', 'The entrance track and its beat drop', [musicBox]);
  musicCard.card.classList.add('is-wide');
  const mus = mountSteamKnightMusic(host, q, { ...musicOpts, mount: musicBox, touchdownIn: () => touchdownIn(), onPick: () => { onMusic?.(); onChange?.(); }, onChange: () => onChange?.() });

  // ---- what is changed / shown
  let changedOnly = false, okOnly = false;
  const needOk = rows.filter((r) => r.needsOk).length;
  onlyOk.textContent = `Needs OK (${needOk})`;
  function mark() {
    let changed = 0;
    for (const r of rows) { const c = r.isChanged(); r.row.classList.toggle('is-changed', c); r.rs.hidden = !c; r.def.hidden = !c; if (c) changed++; }
    for (const c of cards) {
      const n = c.rows.filter((r) => r.isChanged()).length;
      c.link.classList.toggle('is-changed', n > 0);
      const label = c.rows.length ? String(c.rows.length) : '';
      c.count.textContent = label; c.link.lastChild.textContent = label;
    }
    foot.textContent = `${FIELDS.length} values in ${cards.length - 3} groups, plus looks, options and music · ${changed} changed from the defaults (gold) · every change goes into the link · hover a value for its note`;
    const v = (k) => inputs[k]?.value ?? '';
    summary.replaceChildren(...[['ATK', v('atk')], ['Blocks', v('blockCnt')], ['Blast splash', v('splashShare') === '' ? 'full' : `${Math.round(Number(v('splashShare')) * 100)} %`],
      ['Airstrike', `${v('airWaves') || '?'} × ${v('airPerWave') || 'all'}`], ['Changed from defaults', String(changed)]]
      .flatMap(([a, b]) => [mk('span', { textContent: a }), mk('b', { textContent: b })]));
    filter();
  }
  function filter() {
    const term = search.value.trim().toLowerCase();
    for (const c of cards) {
      let shown = 0;
      for (const r of c.rows) {
        const ok = (!term || r.text.includes(term) || String(r.field.value).includes(term) || c.text.includes(term)) && (!changedOnly || r.isChanged()) && (!okOnly || r.needsOk);
        r.row.hidden = !ok;
        if (ok) shown++;
      }
      // (a card with no rows of its own, the music: shown unless a filter is on that it cannot meet)
      const visible = c.rows.length ? shown > 0 : !changedOnly && !okOnly && (!term || c.text.includes(term));
      c.card.hidden = !visible;
      c.link.hidden = !visible;
    }
  }
  const toggle = (btn, set) => { btn.addEventListener('click', (ev) => { ev.preventDefault(); set(!btn.classList.contains('is-on')); btn.classList.toggle('is-on'); filter(); }); };
  toggle(onlyChanged, (v) => { changedOnly = v; });
  toggle(onlyOk, (v) => { okOnly = v; });
  search.addEventListener('input', filter);
  // the group in view lights up in the list
  // (the highest card still on screen, the left one on a tie: the cards sit in one or two columns)
  main.addEventListener('scroll', () => {
    const top = main.getBoundingClientRect().top + 8;
    let cur = null, best = null;
    for (const c of cards) {
      if (c.card.hidden) continue;
      const r = c.card.getBoundingClientRect();
      if (r.bottom <= top) continue;
      if (!best || r.top < best.top - 1 || (Math.abs(r.top - best.top) <= 1 && r.left < best.left)) { best = r; cur = c; }
    }
    for (const c of cards) c.link.classList.toggle('is-here', c === cur);
  });

  // ---- open / close (remembered in this browser)
  const OPEN_KEY = 'sp.dev.sandbox.skTuneOpen';
  const setOpen = (v) => {
    win.hidden = !v;
    opener.textContent = v ? 'Close tuning panel ◂' : 'Open tuning panel ▸';
    opener.setAttribute('aria-expanded', String(v));
    try { localStorage.setItem(OPEN_KEY, v ? '1' : '0'); } catch { /* private mode */ }
    if (v) { mark(); mus.shown?.(); main.dispatchEvent(new Event('scroll')); }
  };
  opener.addEventListener('click', (ev) => { ev.preventDefault(); setOpen(win.hidden); });
  close.addEventListener('click', (ev) => { ev.preventDefault(); setOpen(false); });
  copy.addEventListener('click', (ev) => {
    ev.preventDefault();
    navigator.clipboard?.writeText(location.href).then(() => { copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy link'; }, 1200); }, () => {});
  });
  all.addEventListener('click', (ev) => {
    ev.preventDefault();
    for (const [k, , , start] of FIELDS) inputs[k].value = String(start);
    for (const [k, , start] of PICKS) picks[k].value = String(start);
    updateReadout();
    drag.checked = true; empire.checked = false; resist.checked = false; team.checked = true; mus.reset();
    mark();
    onChange?.(); onMusic?.();
  });
  for (const el of [on, resist, drag, empire, team, ...Object.values(inputs), ...Object.values(picks)]) el.addEventListener('change', () => { mark(); onChange?.(); });
  let stored = null;
  try { stored = localStorage.getItem(OPEN_KEY); } catch { /* private mode */ }
  mark();
  if (stored === '1') setOpen(true);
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
  for (const el of Object.values(inputs)) el.addEventListener('input', () => { updateReadout(); mus.refresh(); mark(); });
  import(genUrl('/sim/content/steamKnight.js')).then((m) => { sim = m; updateReadout(); mus.refresh(); }, () => { readout.textContent = 'Airstrike numbers: the sim module did not load.'; });
  updateReadout();
  return {
    /** The flag object for the BattleSpec (`spec.flags.steamKnight`), or null when off. */
    cfg() {
      if (!on.checked) return null;
      const out = { enabled: true, secondFormResist: resist.checked, drag: drag.checked, teamScale: team.checked, ...(empire.checked ? { look: 'empire' } : {}) };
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
      if (on.checked && !team.checked) p.set('sk-team', '0'); else p.delete('sk-team');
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
