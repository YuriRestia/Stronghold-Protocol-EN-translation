// public/js/render/steamKnightFx.js — the look of the Steam Knight slice's pile bunker (dev sandbox only; the sim side is
// server/sim/content/steamKnight.js, which sends `fx 'steamKnight'` with { id, kind, … } and the clip forms through
// `fx 'phase'` — render/units.js FORMS enemy_1533_stmkgt).
//
// The official stmkgt effects (the client's battle/prefabs/effects/stmkgt.ab, 24 prefabs) are the look (the user,
// 2026-11-24: "I prefer official vfx"); the procedural effects below are the fallback only when the official ones are off
// or not loaded (设置「官方特效」). By `kind`:
//   landing   stmkgt_skill_02_end_01 where he comes down; the steam (stmkgt_presure_buff_01, the Boost) stays on him
//   leapUp    stmkgt_skill_02_begin_01 / _02 at the take-off
//   stance    the Zantetsuken cast start: stmkgt_skill_01_start_01 / _02 loops on him (ON_CAST_START)
//   dashStart the leap marker stmkgt_skill_02_marker_01 on the enemy he boosts at; his thrusters (the take-off's jets,
//             lit at the charge's end and turned to point behind him) and the steam left along the boost
//   shove     stmkgt_attack_hit_01 on a normal enemy he throws aside
//   impact /  the strike: start_03 (ON_SPELL_ON) and start_weapon_01 / _02 (ON_SPELL_END) loops on him,
//   zanHit    stmkgt_skill_01_hit_01 on the target; every loop stops at bunkerEnd (ON_CAST_END)
// Every number here is a look, not a rule: nothing in it reaches the sim.

import { SKELETON_TILT } from './vfx/mounts.js';
import { EMPIRE_FX, STMKGT_FALLBACK } from './vfx/wiring.js';
import { EMPIRE_CLIPS } from './steamKnightClips.js';
import { MISSILE_DESIGNS, drawMissileDesign } from './steamKnightMissiles.js';
import { gaugeEvent, gaugeMockOn } from './steamKnightGauge.js';
import { skBlastKey, SK_MISSILE_BLAST, SK_SHELL_BLAST, SK_EMPIRE_HIT } from './steamKnightLooks.js';
import { CREST_BEAT, CREST_KEY, CREST_TOUCH, LANDING_R, REWARD_SHAKE_DUR, landingKey, registerLanding } from './steamKnightLanding.js';

export const STEAM_KNIGHT_FX_KEYS = Object.freeze([
  'stmkgt_skill_02_end_01', 'stmkgt_skill_02_begin_01', 'stmkgt_skill_02_begin_02', 'stmkgt_skill_01_start_01',
  'stmkgt_skill_01_start_02', 'stmkgt_skill_01_start_03', 'stmkgt_skill_01_start_weapon_01', 'stmkgt_skill_01_start_weapon_02',
  'stmkgt_skill_01_hit_01', 'stmkgt_presure_buff_01', 'stmkgt_attack_hit_01',
  // his dome (the TriggerHeroBomb talent's loop): loaded ahead so his view warm-up can draw it before he spawns
  'stmkgt_shield_01',
  'stmkgt_skill_02_hit_01', 'stmkgt_attack_start_01', 'stmkgt_attack_weapon_01',
  'stmkgt_skill_02_marker_01', 'stmkgt_skill_02_range_01',
  // the artillery opening (Armor of the Empire's Appear) and the airstrike
  'enemy_vtsk_skill_01_trail_01', 'enemy_vtsk_skill_01_marker_01', 'enemy_vtsk_skill_01_range_01', 'enemy_vtsk_skill_01_hit_01',
  'enemy_vtsk_attack_start_01', 'enemy_vtsk_attack_weapon_01', 'enemy_vtsk_attack_hit_01',
  'enemy_vtsk_skill_02_start_01', 'enemy_vtsk_skill_02_start_02', 'enemy_vtsk_skill_02_start_03', 'enemy_vtsk_skill_02_hit_01',
  'enemy_acstmk_buff_1', 'enemy_acstma_launch', 'enemy_acstma_back_end',
  'enemy_emppnt_attack_01_hit',
  // the artillery's shell and blast (the user, 2026-11-28: "the artillery shell and effects should be armor piercer")
  'enemy_acstmr_move', 'enemy_acstmr_explode',
  // a missile flight effect choice (WRAP): Magallan's S3 drone missile
  'token_mgllan_skill_03_trail',
  // the missile envelope WRAP 6: Horn's CN outfit projectile
  'horn_skill_03_trail_02_epoque#59',
  // the prefab the reward landing's ground break is copied from (the Londinium Mobile Defense Artillery's shell
  // landing: render/steamKnightLanding.js TEMPLATE)
  'enemy_stmgun_skill_hit',
]);

// `&sk-crestMock=1` (dev sandbox): the crest on every landing, until the sim sends `reward` on `touchdown` (Dev 87's
// piece 6). Read once as the module loads (the sandbox rewrites the query from its panel later).
const CREST_MOCK = (() => {
  try { return new URLSearchParams(globalThis.location?.search || '').get('sk-crestMock') === '1'; } catch { return false; }
})();
// `&sk-landing=a|b|c` (dev sandbox): which ground-break variant his reward landing plays (render/steamKnightLanding.js),
// while the user picks one (default a)
const LANDING_PICK = (() => {
  try { return new URLSearchParams(globalThis.location?.search || '').get('sk-landing') || 'a'; } catch { return 'a'; }
})();
// Every landing breaks the ground (the user, 2026-11-29: "we should make the current reward landing the normal landing,
// and the reward landing to be even more spectacular"): a plain one plays the landing's `full` grade, a reward one its
// `reward` grade with the crest (render/steamKnightLanding.js GRADES), and his official landing effect is cut to its
// falling sparks on both. Each plays at its reach: a reward landing's is LANDING_R (scale 1), a plain one's two thirds
// of that [src: server/sim/content/steamKnight.js landReach: reach × rewardReach on a reward].

const WHITE = 0xffffff, HOT = 0xfff1c9, ORANGE = 0xff8a2a, STEAM = 0xcfe6ff;
/**
 * His drawn body ÷ the official's: the field view draws every skeleton at UNIT.modelScale 1/320 tile per unit
 * [src: public/js/render/style.js UNIT.modelScale], the client his at SkeletonDataAsset 0.01 × Graphic 0.28 [src: official
 * enm_pfb stmkgt prefab Graphic scale, index.json units.enemy_1533_stmkgt.graphic.scale] = 1.116. Effects on his bones
 * are drawn that much bigger so they sit on his body as in the client.
 */
const BODY_K = (1 / 320) / (0.01 * 0.28);
/** The same for the Armor of the Empire look: its effects were made for that enemy's Graphic 0.27 [src: official index.json units.enemy_10027_vtsk.graphic.scale]. */
const BODY_K_EMPIRE = (1 / 320) / (0.01 * 0.27);

/**
 * @param {{ fx: any, ofx: any, wiring: any, views: Map<any, any>, preload?: (keys: string[]) => void, audio?: () => any }} deps
 */
export function createSteamKnightFx({ fx, ofx, wiring, views, preload, audio, shake }) {
  const sound = (kind) => { try { audio?.()?.playSteamKnight?.(kind); } catch { /* sound is optional */ } };
  /** An official effect that is cut after `secs` (a looping or long prefab layered in for weight). */
  const brief = (key, x, y, secs) => {
    if (!(ofx?.active && ofx.lib.has(key))) return false;
    const h = ofx.spawn(key, { pos: [x - 10, y - 9, 0], groundZ: 0 }, { important: true });
    if (h) setTimeout(() => { try { h.stop?.(); } catch { /* gone */ } }, secs * 1000);
    return !!h;
  };
  const leapOk = new Map();    // knight id → his leap's official window started (its end plays the landing)
  const markDue = new Set();   // knight ids whose airstrike has not picked its targets yet (the mark and lock-on sounds)
  const marks = new Map();     // knight id → the marker loop on the enemy he boosts at
  const steam = new Map();     // knight id → the Boost's steam loop, held on him (follow) until he dies
  const held = new Map();      // knight id → { keys: Set, hs: [] } the Zantetsuken loops on him until its cast ends
  const jets = new Map();      // knight id → { v, dr, dc, wait, hs } his thrusters: waiting to light, then burning
  // The thrusters are the official take-off's own jets (HeroBomb's stmkgt_skill_02_begin_01: two jet flames and their
  // steam, straight down) turned to point away from the boost. JET_LIT: their flame fades in from 0.4 s and is full at
  // 1.1 s [src: official stmkgt_skill_02_begin_01 clip material._TintColor.a keys 0.4 / 1.1], so lit that long before the
  // boost they burn at full as he leaves. (The puffs tried before came out 0.4-0.5 s late, after a 0.35 s boost was over.)
  const JET_KEY = 'stmkgt_skill_02_begin_01', JET_LIT = 1.1;
  // One thruster on his back (the user, 2026-11-24: "just one thruster should be enough, but a bit bigger and clearer on
  // his back"; the prefab's two needle planes, three pairs of them, read as six thin jets). Looks, not rules: its nozzle's
  // place (tiles behind his middle, up his body), and the two planes (nodes steam_01 / _02) as one flame: [length, width]
  // scale of the outer flame and of the core. Their front halves lie under his body (underMesh).
  const NOZZLE = [0.35, 0.85], FLAME = [[3, 3.4, 14], [4, 2.4, 7]], JET_BACK = 0.7;
  // The steam left along the boost: the stance's vent (stmkgt_skill_01_start_01), its 0.4 s start delay skipped [src:
  // official stmkgt_skill_01_start_01 smoke_01 startDelay], one puff every PUFF_EVERY s dropped PUFF_BACK tiles behind him
  // and cut after PUFF_LIFE (looks, not rules). The pile's exhausts blow with it, their 0.5 s `_delayToPlay` skipped.
  const PUFF_KEY = 'stmkgt_skill_01_start_01', PUFF_SKIP = 0.4, PUFF_EVERY = 0.07, PUFF_BACK = 1.2, PUFF_LIFE = 0.9;
  const EXHAUST = ['stmkgt_skill_01_start_weapon_01', 'stmkgt_skill_01_start_weapon_02'], EXHAUST_SKIP = 0.5;
  // His Boost by the steam gauge (combat flow v2 §F, the user, 2026-11-28: "normally, he just by himself with the shield
  // dome. When he's ready to leap, he would do the boost animation, and have the heat like vfx around him from it turn on.
  // When he's fully ready, then the steam puffs of that vfx comes on"). The official Boost is EmptyAnimatedAbility animKey
  // Boost (clip Boost_A, 1 s) with the buff stmkgt_t_boost looping stmkgt_presure_buff_01 [src: official index.json
  // units.enemy_1533_stmkgt.skills.boost]. Below 50 %: no Boost effect. From 50 %: Boost_A once (the sim's `boost` fx —
  // Dev 87's piece 5: once per cycle, when he is free, his attacks held for its `dur` — else here as he gets free), and
  // with it the whole effect, its steam included (the user, 2026-11-28: "just give him the full vfx instead of splitting
  // the steam part to above 90%"). The effect starts with Boost_A and plays its start delay as the client does
  // (`clientDelay`, render/vfx/effect.js holdParticles): its glow — the root Animator's clip on the meshes bg_01,
  // flow_01, flow_start_01 — from the first frame, its sparks and smoke (the systems under rotation_y) 0.5 s in
  // [src: official stmkgt_presure_buff_01 node 0 _delayToPlay 0.5, its animator clip stmkgt_buff_01_animation, node 2
  // the first ParticleSystem]. In the client the heat is on him as he goes into the pose [src: official CN footage
  // youtu.be/4YVN95Q4otU ~2:00, frame by frame against ours: with the whole effect waiting, ours showed 0.5 s after the
  // client's] (the user, 2026-11-28: "at the start of the pressurize animation, I can already see the vfx on the video,
  // but not on our side"; before that, started once Boost_A had played, it showed 1.5 s after the clip began and felt
  // late). Steam is his fuel (the user's model of 2026-11-28, Dev 87's piece 5): once pressurized
  // ("Pneumatic Pressurization") he stays so while there is steam, through his leaps and below 50 %, until the `vent`
  // at empty; the effect runs from Boost_A to that vent.
  const BOOST_KEY = 'stmkgt_presure_buff_01', BOOST_CLIP = 'Boost_A';
  const boostWait = new Map(); // knight id → s before this pressurization's effect starts (0: it runs)
  const boostPuff = new Map(); // knight id → s until next procedural boost puff (when BOOST_KEY is missing)
  const pressVents = new Map(); // knight id → his vent count when he was pressurized (a new vent ends it)
  let simBoost = false;        // the sim sends `boost`: Boost_A follows it, not the gauge
  /** He is pressurized now (Boost_A starting): his Boost look starts with it (its glow at once, as the client's).
   *  `quiet`: pressurized with no Boost_A (his entrance comes down already pressurized), so no Boost sound either. */
  const pressurize = (id, v, quiet = false) => { pressVents.set(id, v.skGauge?.vents ?? 0); boostWait.set(id, 0); if (!quiet) sound('boost'); };
  const stepBoost = (step) => {
    for (const [id, v] of views) {
      if (v?.info?.defId !== 'enemy_1533_stmkgt') continue;
      const g = v.skGauge;
      if (g?.seen && pressVents.has(id) && g.vents !== pressVents.get(id)) { pressVents.delete(id); boostWait.delete(id); }
      // (the sim sends `boost` once per pressurization — Dev 87's piece 5 — and Boost_A plays from it alone; this stand-in
      // is only for the sandbox's demo gauge, where no sim sends one: it played a second Boost_A before the sim's)
      if (g?.seen && gaugeMockOn() && !pressVents.has(id) && !simBoost && (g.reward || g.v >= 0.5) && !v.skUp && v.playOnce?.(BOOST_CLIP)) pressurize(id, v);
      if (boostWait.get(id) > 0) boostWait.set(id, Math.max(0, boostWait.get(id) - step));
      const want = pressVents.has(id) && !v.destroyed && v.alive !== false && boostWait.get(id) === 0;
      let h = steam.get(id);
      if (!want) {
        if (h) { try { h.stop?.(); } catch { /* gone */ } steam.delete(id); }
        boostPuff.delete(id);
        continue;
      }
      const boostKey = resolveFx(BOOST_KEY, v);
      if (!h && has(boostKey)) {
        h = wiring.playOn?.(BOOST_KEY, v, { follow: true, loop: true, important: true, clientDelay: true });
        if (h) steam.set(id, h);
      } else if (!h && !has(boostKey)) {
        const left = (boostPuff.get(id) ?? 0) - step;
        if (left <= 0) {
          boostPuff.set(id, 0.25);
          const p = proj(v.x, v.y, 0.5);
          fx.burst(p.x, p.y, p.s, 4, STEAM, { speed: 1.4, life: 0.35, size: 0.35 });
        } else {
          boostPuff.set(id, left);
        }
      }
    }
  };
  // The reward landing (the user, 2026-11-28: an "incoming landing marker"; then "armor piercer blast area looks like a
  // good start, but ... some sort of element going up, looking 3D ... a steam blast as well as some kind of ground
  // crack/rocks shatter/lifted up around him cause it's a giant mech dropping straight down"). While he falls (`landing`
  // → `touchdown` of a reward leap: `leapUp` why 'full' / `reward`; his entrance drop from `entrance` with its
  // `touchdownIn`), nothing on his landing tile: the Armor Piercer's blast area that marked it is gone (the user,
  // 2026-11-29: "we may as well get rid of the armor piercer effect, it's just pointless clutter now"). At the
  // touchdown: our own ground-break effect (render/steamKnightLanding.js landingKey(LANDING_PICK): the Londinium Mobile
  // Defense Artillery's crater and its painted rocks as placed ground chunks — the user, 2026-11-28: the mashup of
  // official effects "isn't the right thing"; Fiammetta's column "is just so weird") at the landing's reach.
  // No Victoria crest any more (the user, 2026-11-28: "I dont think initially there should be a crest anymore"; it was
  // Horn's CN outfit S3 blast's crest, horn_skill_03_hit_02_epoque#59). Every size here is a look, not a rule.
  const BLAST_ROOT = ['static_offset', 'fixed', 'rotation_y'];
  // On a reward landing his own landing effect keeps only its falling speed lines (the user, 2026-11-29: "for this reward
  // landing, can we disable the official landing effect? Just keep the vertical sparks that shows his velocity when he
  // falls down"): `spark_add_01 (1)`, stretched sparks whose velocity runs straight down [src: official
  // stmkgt_skill_02_end_01 node 10, VelocityModule y −5…−1]; its ground smoke, rings, flash and stones hid the crater.
  // It is played here on his first drop and by his leap's official window otherwise, so every copy on the landing spot
  // is trimmed for LAND_TRIM_S after `landing` (and after a `touchdown` with `reward`, if the leap did not say so).
  const LAND_END = 'stmkgt_skill_02_end_01', LAND_SPARKS = new Set(['spark_add_01 (1)']), LAND_TRIM_S = 0.6;
  const landTrims = [];        // { x, y, left, done }: landing spots whose landing effect is trimmed while `left` > 0
  // (`done`: the instances this trim has cut — effects are pooled, so no mark is left on the instance itself)
  const trimLandingFx = (t) => {
    for (const e of ofx?.effects || []) {
      if (e.def?.key !== LAND_END || t.done.has(e) || Math.hypot(e.anchor[0] - (t.x - 10), e.anchor[1] - (t.y - 9)) > 1.5) continue;
      e.setNodesOff((n) => n !== LAND_END && !BLAST_ROOT.includes(n) && !LAND_SPARKS.has(n), true);
      t.done.add(e);
    }
  };
  const trimLanding = (x, y) => { const t = { x, y, left: LAND_TRIM_S, done: new Set() }; landTrims.push(t); trimLandingFx(t); };
  const parts = [];            // { h, keep, tint, from, to, grow, age, cut, life, again }: parts still to cut / grow / replay / stop
  const fallMarks = new Map(); // knight id → his falling mark's part
  const crestFalls = new Set(); // knight ids whose current fall has its crest (cleared at the touchdown)
  const crestWatch = new Map(); // knight id → { x, y }: a reward fall whose crest waits for him to come into view
  const crestHold = new Map();  // knight id → { h, until }: a crest slowed through its hold, back to speed at `until`
  // The reward crest (render/steamKnightLanding.js CREST_KEY) at his landing point, root scale 1 (a reward's reach is
  // LANDING_R); null when it cannot play
  const playCrest = (id, w) => {
    crestWatch.delete(id);
    if (!has(CREST_KEY)) return null;
    const h = official(CREST_KEY, w.x, w.y, { rootScale: 1 });
    if (h) crestHold.set(id, { h, until: null });
    return h;
  };
  // Whether any of his falling model is in view: his landing clip (Skill_2_End_A) carries him down from above by its
  // root bone Common's translate (4952 → 0 by 0.4 s [src: server/sim/content/steamKnight.js CLIP landTouch's note]);
  // UnitView.boneOffset gives where the model draws that bone now (tiles up the model from his feet), his screen
  // record the feet's canvas point and px per tile (render/units.js), so the lowest of him — his feet, and BODY_LOW
  // below them — is that many px above the feet. In view once that is below the canvas's top edge. Null: no model to
  // read (the touchdown plays it then). The clip is cross-faded in: in the frame of the `landing` fx the bone read 3.09
  // tiles up (between his old pose and the clip's start), in view; then 8.65, 13.6 at its top 0.06 s in, and down at
  // about 43 tiles/s to the ground 0.38 s in (a per-frame log of one fall, feet at canvas y 687, 142 px a tile: his
  // feet cross the top edge 0.28 s in, 0.10 s before the touchdown). That first frame lit the crest 0.39 s before he
  // showed, so it waits until he has been seen out of view (`armed`); a fall that never leaves the view gets its crest
  // at the touchdown
  const BODY_LOW = 0.1;
  const fallState = (v) => {
    const o = v && !v.destroyed && v.placed ? v.boneOffset?.('Common') : null;
    const s = v?.screen;
    if (!o || !s || !(s.s > 0)) return null;
    return { up: o.up, inView: s.y - (o.up - BODY_LOW) * s.s > 0 };
  };
  const stepCrests = () => {
    for (const [id, w] of crestWatch) {
      const v = views.get(id);
      if (!v || v.destroyed || v.alive === false) { crestWatch.delete(id); crestFalls.delete(id); continue; }
      const f = fallState(v);
      if (!f) continue;
      if (!f.inView) w.armed = true;
      else if (w.armed) playCrest(id, w);
    }
    // a crest slowed through its hold (touchdown) runs at the battle's speed again from its dissolve on
    for (const [id, c] of crestHold) {
      const e = c.h?.effect;
      if (!c.h?.alive) { crestHold.delete(id); continue; }
      if (e && c.until != null && e.age >= c.until) { e.speed = 1; crestHold.delete(id); }
    }
  };
  // At his touchdown: a crest not yet shown plays now; then the playing crest is put at the clip's touchdown time
  // (CREST_TOUCH), so its dissolve comes the shake's REWARD_SHAKE_DUR and its beat after the real impact whatever the
  // time from his appearance: run ahead when he showed later than CREST_TOUCH before the impact, slowed through the
  // hold (shake + beat: its look stands still then, only its speed lines and rise run slower) when earlier
  const crestTouchdown = (id) => {
    const w = crestWatch.get(id);
    if (w) playCrest(id, w);
    const c = crestHold.get(id), e = c?.h?.effect;
    if (!e) return;
    // (Effect.update(d) steps it d s at once, as a late start's `skip` does; `speed` is the rate its content runs at —
    // set here directly: setPlayback only applies to a prefab with `_usePlaybackSpeed`)
    const d = CREST_TOUCH - e.age, hold = REWARD_SHAKE_DUR + CREST_BEAT;
    if (d > 0) { e.update(d); crestHold.delete(id); }
    else { e.speed = Math.max(0.25, (hold + d) / hold); c.until = e.age + hold; }
  };
  const spawnPart = (key, x, y, o) => official(key, x, y, { rootScale: o.from, ...(o.loop ? { loop: true } : {}) });
  // (`again`: a one-shot effect played over and over while it is held — its particles play once even when kept alive
  // (`loop` only keeps it from being stopped: render/vfx/system.js), so it starts anew each time its authored duration ends)
  const part = (key, x, y, o) => {
    const h = spawnPart(key, x, y, o);
    if (!h) return null;
    const p = { h, keep: o.keep ? new Set([key, ...BLAST_ROOT, ...o.keep]) : null, tint: o.tint || null, from: o.from,
      to: o.to ?? o.from, grow: o.grow || 0, pulse: !!o.pulse, age: 0, cut: false, life: o.life ?? Infinity,
      again: o.again ? { key, x, y, o, t: 0 } : null };
    parts.push(p);
    return p;
  };
  const stopPart = (p) => { if (!p) return; p.life = 0; try { p.h.stop?.(); } catch { /* gone */ } };
  /** He is coming down there: no marker any more (the Armor Piercer's was cut), only the fall is noted for touchdown. */
  const markLanding = (id) => {
    for (const p of fallMarks.get(id) || []) stopPart(p);
    fallMarks.set(id, []);
  };
  /** A touchdown's ground break at reach `r`: a plain landing's (`grade` 'full') or a reward's ('reward'). */
  const rewardLanding = (id, x, y, r, grade = 'full') => {
    for (const p of fallMarks.get(id) || []) stopPart(p);
    fallMarks.delete(id);
    const lk = landingKey(LANDING_PICK, grade);
    if (has(lk)) official(lk, x, y, { rootScale: (Number(r) > 0 ? Number(r) : LANDING_R) / LANDING_R });
    else if (ofx?.lib) registerLanding(ofx.lib);
  };
  const stepParts = (step) => {
    for (let i = landTrims.length - 1; i >= 0; i--) {
      const t = landTrims[i];
      trimLandingFx(t);
      if ((t.left -= step) <= 0) landTrims.splice(i, 1);
    }
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i], e = p.h.effect;
      p.age += step;
      if (p.h.done || p.h.cancelled) { parts.splice(i, 1); continue; }
      if (p.age >= p.life) { try { p.h.stop?.(); } catch { /* gone */ } parts.splice(i, 1); continue; }
      if (!e) continue;
      if (p.again && (p.again.t += step) >= (Number(e.def?.stats?.duration) || 1)) {
        const a = p.again, h = spawnPart(a.key, a.x, a.y, a.o);
        if (h) { try { p.h.stop?.(); } catch { /* gone */ } p.h = h; p.cut = false; }
        a.t = 0;
        continue;
      }
      if (!p.cut) {
        p.cut = true;
        if (p.keep) e.setNodesOff((name) => !p.keep.has(name), true);
        if (p.tint) {
          const m = new Map();
          e.def.nodes.forEach((n, k) => { const c = p.tint(String(n?.name || '')); if (c) m.set(k, c); });
          if (m.size) e.nodeTint = m;
        }
      }
      if (p.grow > 0 || p.pulse) {
        const k = p.grow > 0 ? Math.min(1, p.age / p.grow) : 1, ease = 1 - (1 - k) * (1 - k) * (1 - k);
        e.rootScale = (p.from + (p.to - p.from) * ease) * (p.pulse ? 1 + 0.08 * Math.sin(p.age * 9) : 1);
      }
      // done with it once grown (a pulsing marker stays until stopped)
      if ((p.grow <= 0 || p.age >= p.grow) && !p.pulse && !p.again && p.life === Infinity) parts.splice(i, 1);
    }
  };
  // His view warmed before he drops in (Dev 89 for the user, 2026-11-28: the page froze ~0.4 s before his touchdown as
  // his view was set up — its first model build, layers and first pose — so his feet landed after the music's beat
  // drop). A throwaway copy built at `entrance` did not help: the stall comes back with every new view of him (captures
  // of 2026-11-28: ~250 ms at the copy, ~250 ms again at his spawn, in no JS method — the GPU taking his new model).
  // So on `entrance` (Dev 87's piece 1: `touchdownIn` s before his feet touch) his real view is built ahead and put in
  // the field's view map under his id, from any live view's constructor and context (the effects module owns no
  // view): the field keeps a view no snapshot has shown hidden (render/app.js: root alpha 0, removed after 8 s unseen —
  // `_born` is moved on by `touchdownIn` for that), and his spawn finds it (app.js battleView reuses it, `respawn`
  // takes the real info). Until he is seen his HUD, shadow and arm layer are hidden too (units.js, `_seen`). The
  // effects that start with him (WARM_FX) are drawn once tiny at `entrance` as well, so their textures and programs are
  // ready.
  // Built at `entrance` + 1 s it still cost a 200–450 ms frame there, a visible hitch 4 s before he lands (Dev 89 / Dev 65
  // for the user, 2026-11-28). Measured: the build's own JS is ~3 ms (constructor, clips, actor, arm, bounds) and no long
  // task runs; the frame is lost outside JS (a long-animation-frame of 444 ms with 33 ms of script); not drawing the view
  // did not help, nor turning the impostors off. So it is moved where nobody sees it: on the battle's first frames
  // (still loading, the field not yet playing) his view is built under PRE_KEY, unseen and kept (its `_born` far ahead);
  // at `entrance` it is only re-keyed to his id and moved to his landing tile (no build), else built then as before.
  const WARM_FX = ['stmkgt_shield_01', 'stmkgt_presure_buff_01', 'stmkgt_skill_02_end_01'], WARM_FX_S = 0.6;
  const SK_INFO = Object.freeze({ uid: null, kind: 'token', side: 'ally', ownerId: null, defId: 'enemy_1533_stmkgt', name: '',
    tier: 1, golden: false, spine: 'enemy_1533_stmkgt', avatar: 'enemy_1533_stmkgt', facing: 1, maxHp: 1, boss: false,
    atkInterval: 2.5, dir: 'RIGHT', form: null, skin: null, sourceSkin: null });
  const PRE_KEY = 'sk-pre', PRE_AT = [10, 9];
  let pre = null;              // his view built on the battle's first frames, waiting under PRE_KEY
  let preTried = false;        // once a battle (clear resets it)
  let warmFx = null;           // { hs, left }
  /** Any battle view to build from (its constructor and context); none on the prep board ('p:' keys). */
  const viewSource = () => {
    for (const [k, v] of views) if (!String(k).startsWith('p:') && v?.ctx && v.constructor?.name === 'UnitView' && !v.destroyed) return v;
    return null;
  };
  const buildView = (key, id, x, y, until) => {
    const src = viewSource();
    if (!src) return null;
    try {
      const v = new src.constructor(src.ctx, { ...SK_INFO, id, x, y }, { prep: false });
      v.setWorld?.(x, y, 0);
      v._seen = false;
      v._born = until;
      views.set(key, v);
      return v;
    } catch { return null; }   // his spawn builds it as before
  };
  /** The battle's first frames (his effects preloaded: the sandbox with him in it): build his view ahead, unseen. */
  const prebuild = () => {
    if (preTried || !preloaded || !viewSource()) return;
    preTried = true;
    pre = buildView(PRE_KEY, PRE_KEY, PRE_AT[0], PRE_AT[1], performance.now() + 1e9);
  };
  /** He is on his way: his pre-built view becomes his (or one is built now), on his landing tile. */
  const warmSoon = (id, x, y, touchdownIn) => {
    if (id == null || views.has(id)) return;
    const until = performance.now() + Math.max(0, Number(touchdownIn) || 0) * 1000;
    if (pre && !pre.destroyed && views.get(PRE_KEY) === pre) {
      views.delete(PRE_KEY);
      // the talent loops the wiring started on it under PRE_KEY (his dome, stmkgt_shield_01) stop here: re-keyed, the
      // wiring starts them again under his id and the old ones were never let go — two domes on him all battle (the
      // user, 2026-11-29: "check his shield effect if it's actually duplicated and fix it")
      try { wiring.talents?.release?.(pre); wiring.talents?.units?.delete(PRE_KEY); } catch { /* none */ }
      pre.id = id;
      pre.info = { ...pre.info, id, x, y };
      pre.setWorld?.(x, y, 0);
      pre._born = until;
      views.set(id, pre);
    } else buildView(id, id, x, y, until);
    pre = null;
    if (!warmFx) warmFx = { hs: WARM_FX.map((k) => official(k, x, y, { rootScale: 0.01 })).filter(Boolean), left: WARM_FX_S };
  };
  // While his early view waits unseen, the effect wiring already starts his talents' loops on it (his dome showed on
  // the operators seconds before he arrived): every effect he owns is held off until he is seen, then let back on.
  const heldOff = new Map();   // effect of his unseen view held off → its owner then (a pooled effect may be reused)
  const stepWarm = (dt) => {
    prebuild();
    if (warmFx && (warmFx.left -= Math.max(dt, 1 / 60)) <= 0) {
      for (const h of warmFx.hs) { try { h.stop?.(); } catch { /* gone */ } }
      warmFx = null;
    }
    let early = null;
    for (const v of views.values()) if (v?._skEarly && v.info?.defId === 'enemy_1533_stmkgt') { early = v; break; }
    if (early) {
      for (const e of ofx?.effects || []) {
        if (e.owner !== early || heldOff.has(e)) continue;
        e.setNodesOff?.(() => true, true);
        heldOff.set(e, early);
      }
    } else if (heldOff.size) {
      for (const [e, owner] of heldOff) if (e.owner === owner && e.state !== 'done' && !owner.destroyed) e.setNodesOff?.(() => true, false);
      heldOff.clear();
    }
  };
  const puffs = [];            // { h, left }
  const puff = (j) => {
    const key = resolveFx(PUFF_KEY, j.v);
    if (!has(key)) {
      const p = proj(j.v.x - j.dc * PUFF_BACK, j.v.y - j.dr * PUFF_BACK, 0.35);
      fx.burst(p.x, p.y, p.s, 6, STEAM, { speed: 2.0, life: 0.4, size: 0.45 });
      return;
    }
    const t = -SKELETON_TILT / 2 * Math.PI / 180;
    const h = ofx.spawn(key, { pos: [j.v.x - 10 - j.dc * PUFF_BACK, j.v.y - 9 - j.dr * PUFF_BACK, -(j.v.z || 0)], groundZ: -(j.v.z || 0), rootRot: [Math.sin(t), 0, 0, Math.cos(t)], flipY: j.dc < 0 }, { important: true, skip: PUFF_SKIP });
    if (h) puffs.push({ h, left: PUFF_LIFE });
  };
  let preloaded = false;
  let clock = 0, zanAt = -1;   // frames drawn; the frame the last Zantetsuken hit sounded in

  /** The way he is drawn facing (±1): the sim's face (UnitView.visFacing); his `facing` can still say right while he is
   *  drawn facing left (seen 2026-11-29 through a whole left-facing artillery volley). */
  const faceOf = (v) => (Number.isFinite(v?.visFacing) && v.visFacing ? v.visFacing : v?.facing);
  /** Light his thrusters `skip` s into the flame's own fade-in, kept on him until douse. */
  const ignite = (j, skip = 0) => {
    if (j.hs) return;
    if (!has(JET_KEY)) {
      j.hs = [];
      j.face = faceOf(j.v);
      if (has('enemy_acstma_launch')) {
        const h = ofx.spawn('enemy_acstma_launch', { pos: [j.v.x - 10 - j.dc * 0.6, j.v.y - 9 - j.dr * 0.6, -(j.v.z || 0)], groundZ: -(j.v.z || 0) }, { important: true });
        if (h) j.hs.push(h);
      }
      const p = proj(j.v.x - j.dc * 0.6, j.v.y - j.dr * 0.6, 0.45);
      fx.burst(p.x, p.y, p.s, 8, HOT, { speed: 2.4, life: 0.35, size: 0.45 });
      return;
    }
    j.hs = [];
    j.face = faceOf(j.v);   // the side he faces as they light (frame: relit the other way if he turns)
    // the jets point down the model's plane; turned in that plane to point against the boost (dc, dr: board right / up)
    const a = Math.atan2(-j.dc, j.dr) / 2, t = -SKELETON_TILT / 2 * Math.PI / 180;
    const rootRot = [Math.sin(t) * Math.cos(a), -Math.sin(t) * Math.sin(a), Math.cos(t) * Math.sin(a), Math.cos(t) * Math.cos(a)];
    const cos = Math.cos(SKELETON_TILT * Math.PI / 180), sin = Math.sin(SKELETON_TILT * Math.PI / 180);
    const at = (out, back) => {
      out[0] = j.v.x - 10 - j.dc * back; out[1] = j.v.y - 9 - j.dr * back + NOZZLE[1] * cos; out[2] = -(j.v.z || 0) - NOZZLE[1] * sin;
      return out;
    };
    // a plane's world matrix: its length against the boost (its drawn end is +x: the dissolve mask eats the other), its
    // width up the model (a boost along the column: across it)
    const x = [-j.dc, -j.dr, 0], y = j.dc ? [0, cos, -sin] : [1, 0, 0];
    const z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
    const ov = new Map(FLAME.map(([node]) => [node, new Float64Array(16)])), p = [0, 0, 0];
    const track = (e) => {
      if (!j.v || j.v.destroyed) return;
      at(e.anchor, JET_BACK); e.groundZ = -(j.v.z || 0);
      at(p, NOZZLE[0]);
      for (const [node, len, wide] of FLAME) {
        const m = ov.get(node);
        for (let i = 0; i < 3; i++) { m[i] = x[i] * len; m[4 + i] = y[i] * wide; m[8 + i] = z[i]; m[12 + i] = p[i]; }
        m[15] = 1;
      }
      e.worldOv = ov;
    };
    const h = ofx.spawn(JET_KEY, { pos: at([0, 0, 0], JET_BACK), groundZ: -(j.v.z || 0), rootRot },
      { important: true, loop: true, owner: j.v, skip, onBody: true, underMesh: true, track });
    if (h) j.hs.push(h);
  };
  const douse = (id) => {
    const j = jets.get(id);
    if (!j) return;
    for (const h of j.hs || []) { try { h.stop?.(); } catch { /* gone */ } }
    jets.delete(id);
  };

  /** Start official loops on his mount points (`skip` s into their timelines), held until stopHeld; false when none could play. */
  /** One held loop on his body (holdOn's options), `skip` s into its timeline. */
  const playHeld = (k, v, skip = 0, speed = 1) => {
    const twinned = v.skLook === 'empire' && EMPIRE_FX[k];
    const h = wiring.playOn?.(k, v, { follow: true, loop: true, important: true, onBody: true, rootScale: twinned ? BODY_K_EMPIRE : BODY_K, ...(skip > 0 ? { skip } : {}) });
    // (a start past 1 s: the effect system advances a late start by at most 1 s (render/vfx/system.js `skip`), so the
    // rest is advanced here once the effect is built)
    // (`speed`: the Pile Driver's sped-up draw, `drawScale` — its loops run as fast as his clip, so the pile's glow still
    // flares with his body; set on the content clock directly, as his clip's timeScale is)
    const rest = skip - 1;
    if (h && (rest > 0 || speed !== 1)) {
      const go = (n) => {
        if (h.done || h.cancelled) return;
        if (h.effect) {
          if (rest > 0) h.effect.update(rest);
          if (speed !== 1) h.effect.speed = speed;
        } else if (n > 0) setTimeout(() => go(n - 1), 16);
      };
      go(60);
    }
    return h;
  };
  const holdOn = (id, v, keys, skip = 0, speed = 1) => {
    if (!v || id == null) return false;
    const e = held.get(id) || { keys: new Set(), hs: [], by: new Map() };
    held.set(id, e);
    let any = false;
    for (const k of keys) {
      if (e.keys.has(k)) { any = true; continue; }
      if (!has(resolveFx(k, v))) continue;
      // (onBody: the pile's spike glow is its one layer that tests the board's depth, and the raised tiles behind him cut
      // it off along a straight edge as the pile swung back; and it lay a frame behind the swinging pile — the user,
      // 2026-11-24)
      // (rootScale: the effects sit on the pile's bones at the official size, but his body is drawn at UNIT.modelScale
      // 1/320 tile per skeleton unit against the official 0.01 × 0.28 — so the pile's spike glow sat behind the drawn tip;
      // the user, 2026-11-27, against the official thrust)
      // (the reskin's twin at the size it was made for; his own effects at his — the pile glows stay his in either look)
      const h = playHeld(k, v, skip, speed);
      if (h) { e.keys.add(k); e.hs.push(h); e.by.set(k, h); any = true; }
    }
    return any;
  };
  // The held Breakthrough Charge (Dev 87's `chargeHold`: up to 20 s in the charged pose) outlasts the pile's glow: the
  // official stmkgt_skill_01_start_02 is a 7.3 s clip [src: its prefab, clip stmkgt_skill_01_start_02_animation length]
  // whose systems all run once (weapon_glow_01 one particle at 1 s, the sparks for 5 s from 1 s: looping false), so it
  // was dark ~9 s in (the user, 2026-11-29: "during the held charge, the pile glow will fizzle out, this should not
  // happen"). Past its clip's length a fresh one takes over, started GLOW_SKIP s in: lit, past its 2.2 s flare.
  // [ASSUMED] GLOW_SKIP 3 s, waiting for the user's OK
  const GLOW_KEY = 'stmkgt_skill_01_start_02', GLOW_SKIP = 3;
  const stepGlow = () => {
    for (const e of held.values()) {
      const h = e.by?.get(GLOW_KEY), fx = h?.effect;
      if (!fx || h.done || h.cancelled || !fx.owner || fx.owner.destroyed) continue;
      const c = fx.def?.desc?.clips?.[0];
      const len = Number(c?.length ?? c?.len) || 0;
      if (!(len > GLOW_SKIP) || fx.time < len) continue;
      const nh = playHeld(GLOW_KEY, fx.owner, GLOW_SKIP);
      if (!nh) continue;
      try { h.stop?.(); } catch { /* gone */ }
      e.hs[e.hs.indexOf(h)] = nh;
      e.by.set(GLOW_KEY, nh);
    }
  };
  const stopHeld = (id) => {
    const e = held.get(id);
    if (!e) return;
    for (const h of e.hs) { try { h.stop?.(); } catch { /* gone */ } }
    held.delete(id);
  };
  /** The strike: ON_SPELL_ON's shock (start_03), then ON_SPELL_END's steam out of the pile's two exhausts (start_weapon_01 /
   * _02: smoke only, on the bones Weapon_Ea / _Eb, 0.5 s `_delayToPlay`; his hits all land in one frame). */
  const spell = (id, v) => holdOn(id, v, ['stmkgt_skill_01_start_03', 'stmkgt_skill_01_start_weapon_01', 'stmkgt_skill_01_start_weapon_02']);

  const ensure = () => {
    if (preloaded) return;
    preloaded = true;
    sound('warm');
    // (the Armor of the Empire twins too: loaded only when they are needed, a late one-shot is dropped)
    try { preload?.([...STEAM_KNIGHT_FX_KEYS, ...Object.values(EMPIRE_FX)]); } catch { /* the procedural look alone */ }
    warmMissiles();
  };
  // The missile looks drawn and sent to the GPU ahead (when he first shows), not on the airstrike's first missile: drawn
  // then, the canvases, their textures' upload and the sheath's held the frame (a capture of the user's link stood still
  // about 0.6 s as the first salvo came in)
  const warmMissiles = () => {
    try {
      if (!missileTextures()) return;
      const tex = [mTex, gTex, fTex];
      for (const id of [0, ...Object.keys(MISSILE_DESIGNS).map(Number)]) { const l = lookOf(id); if (l) tex.push(l.tex); }
      const sh = sheathSprite();
      if (sh) { tex.push(sh.texture); sh.destroy(); }
      const r = fx?.ctx?.renderer, prep = r?.prepare || r?.plugins?.prepare;
      for (const t of tex) if (t) prep?.upload?.(t);
    } catch { /* drawn on first use instead */ }
  };
  const has = (key) => !!(ofx?.active && ofx.lib.has(key));
  // his reward landing's ground shatter, built once from its template (render/steamKnightLanding.js)
  // (the crest's programs and its two made textures go to the GPU now: it must be on in the very frame he shows)
  if (ofx?.lib) registerLanding(ofx.lib).then((ok) => { if (ok) preload?.([CREST_KEY]); }, () => {});
  /** An official effect at a board point; null when it cannot play (the caller falls back to the procedural look). */
  /** His effect key as his look plays it: the Armor of the Empire twin (vfx/wiring.js EMPIRE_FX) when he wears it. */
  const twin = (key, kv) => (kv?.skLook === 'empire' && EMPIRE_FX[key] && has(EMPIRE_FX[key]) ? EMPIRE_FX[key] : key);
  const resolveFx = (key, kv = null) => {
    const k = twin(key, kv);
    return has(k) ? k : (STMKGT_FALLBACK[k] && has(STMKGT_FALLBACK[k]) ? STMKGT_FALLBACK[k] : k);
  };
  const official = (key, x, y, opts = {}, kv = null) => {
    key = resolveFx(key, kv);
    if (!has(key)) return null;
    return ofx.spawn(key, { pos: [x - 10, y - 9, 0], groundZ: 0 }, { important: true, ...opts }) || null;
  };
  const proj = (x, y, z = 0) => fx._proj(x, y, z);
  // the shells' marks (key → { hs, until }) on the shells' own clock; a range effect at most once a tile per 0.5 s (a
  // burst of 5 on one enemy would stack them)
  let shellT = 0, airAt = -1, rangeSoundAt = -1;
  const shellMarks = new Map(), rangeAt = new Map();
  // (stick: the mark rides on its enemy as it walks — the user, 2026-11-27: "its mark as well")
  const mark = (key, fxKey, tv, dur) => {
    const m = shellMarks.get(key);
    if (m) { m.until = Math.max(m.until, shellT + dur); return; }
    const h = tv && has(fxKey) ? wiring.playOn?.(fxKey, tv, { loop: true, important: true, stick: true }) : null;
    if (h) shellMarks.set(key, { hs: [h], until: shellT + dur });
  };

  // ---- the falling shells (the user, 2026-11-27: the airstrike's "just pops up on the screen and fall"; the artillery
  // should act "like a guided shell or a missile"): the reskin's own shell (enemy_vtsk_skill_01_trail_01, whose clip flies
  // its shell `ctrl2` from (0.14, 1.63) to (1.5, 10) along the model's plane in 0.667 s [src: official prefab clip
  // static_offset/rotation_y/ctrl2 localPosition]) turned upside down, so it comes down from above the screen and ends on
  // its target; a guided one follows its enemy each frame
  const DROP_KEY = 'enemy_vtsk_skill_01_trail_01', DROP_LEN = 0.666667;
  // the Empire hit's own shell branch (node 9 `ctrl` and everything under it) moved 500 units below the board
  const HIT_NO_SHELL = new Map([[9, Float64Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 500, 1])]]);
  const T30 = SKELETON_TILT * Math.PI / 180;
  const UP = [0, Math.cos(T30), -Math.sin(T30)];   // the model plane's up in the battle frame (Graphic tilt −30° about X)
  // the Graphic tilt · 180° about the plane's normal: the shell's path runs down instead of up
  const DROP_ROT = [0, Math.sin(T30 / 2), Math.cos(T30 / 2), 0];
  // The prefab's own path is 8.37 units (1.63 → 10): from where a target stands on a zoomed view its start could sit in
  // the middle of the screen (the user, 2026-11-27: "the spawning in the middle of the screen issue"). So the shell starts
  // `lift` further up its path — as far as it takes to be above the screen's top edge — and the whole effect comes down
  // that much more over the flight (easing in, so the fall speeds up into the hit), at the prefab's own speed.
  const PATH = 10 - 1.63, SPEED = PATH / DROP_LEN;
  // that path turned over, as a line in the battle frame: from the target 1.36 to the side and 8.37 up the plane
  const D_RUN = Math.hypot(1.36, PATH), D_DIR = [1.36 / D_RUN, UP[1] * PATH / D_RUN, UP[2] * PATH / D_RUN];
  const drops = [];   // { at, tv, x, y, z, lift, len }
  const dropAt = (out, d, age = Infinity) => {
    const v = d.tv && !d.tv.destroyed ? d.tv : null;
    if (v) { d.x = v.x; d.y = v.y; d.z = v.z || 0; }
    const k = Math.min(1, Math.max(0, age / d.len)), up = 10 + d.lift * (1 - k * k);
    // its path's end (1.5 to the side, 10 up the plane, turned over) on the target, plus the lift still to come down
    out[0] = d.x - 10 + 1.5 + UP[0] * up; out[1] = d.y - 9 + UP[1] * up; out[2] = -(d.z || 0) + UP[2] * up;
    return out;
  };
  /** How far up its path a shell must start to be off the top of the screen (0 when the prefab's start already is). */
  const liftFor = (x, y, z) => {
    for (let lift = 0; lift <= 60; lift += 2) {
      const up = PATH + lift;
      const p = proj(x + 1.5 - 0.14, y + UP[1] * up, z - UP[2] * up);   // board x, y and height of the shell's start
      if (p && Number.isFinite(p.y) && p.y < -40) return lift;
    }
    return 60;
  };
  const drop = (d) => {
    if (!has(DROP_KEY)) return;
    const pos = dropAt([0, 0, 0], d, 0);
    // (gone as it lands: its clip held the shell on the target for the rest of the prefab's 6.2 s)
    let handle = null;
    handle = ofx.spawn(DROP_KEY, { pos, groundZ: -(d.z || 0), rootRot: DROP_ROT }, {
      important: true,
      track: (e) => { dropAt(e.anchor, d, e.age); if (e.age >= d.len) { try { handle?.stop?.(); } catch { /* gone */ } } },
      ...(d.len < DROP_LEN ? { speed: DROP_LEN / d.len } : {}),
    });
  };
  // ---- the airstrike's missiles (the user, 2026-11-27: the airstrike should not look like the artillery; "surely we
  // have a missile somewhere"): they come down from above the screen's top edge onto their enemies along the line of the
  // Empire artillery enemy's missile (enemy_emppnt_attack_01_trail, the flying body of enemy_1112_emppnt's
  // projectile_enemy_emppnt [src: official index.json units.enemy_1112_emppnt modes attack projectileKey]); drawn by us
  // (`bomb` below)
  /** How far back along the missile's own line (beyond its 6.46-unit clip path) it must start to be off the screen's top. */
  const bombLift = (x, y, z) => {
    for (let h = 0; h <= 60; h += 2) {
      const D = 6.457 + h;   // the clip path's length (M_PATH below) + the extra slide
      const p = proj(x + 0.0077 * D, y + 0.5777 * D, z + 0.8162 * D);   // board x, y, height of the start along M_DIR
      if (p && Number.isFinite(p.y) && p.y < -40) return h;
    }
    return 60;
  };
  // `swing`: the phase of the missile's sideways sway (bomb below)
  // `tid`: its enemy's id — the missile waits on it for its own hit (stepFlights)
  // `look`: the panel's missile design (missileBody); `fxLook`: its flight effect (wrapFlight)
  // `origin`: the board point (x, y, height) the wave fans out from (fanOrigin), or null: the old parallel drop
  const queueBomb = (land, x, y, tv = null, swing = 0, tid = null, look = null, fxLook = null, origin = null) => {
    // a quick 0.4 s drop from above the screen onto its beat (the user, 2026-11-28: "the missiles fly in too slow. Give it
    // a rhythm" — they drifted down over their whole 1.5 s fall; slowed before that at "can we also slow the missile
    // speed?" from a 0.27 s streak), never longer than its own fall, so it still lands as the sim's missile hits
    const h = bombLift(x, y, 0), len = Math.max(0.266667, Math.min(Math.max(land, 0.266667), 0.4));
    drops.push({ at: shellT + Math.max(0, land - len), bomb: true, tv, x, y, z: 0, lift: h, len, swing, tid, look, fx: fxLook, origin });
  };
  /** The point a wave fans out from: up the missile line from where he leapt (board x, y), just above the screen's top. */
  const fanOrigin = (x, y) => {
    const D = 6.457 + bombLift(x, y, 0);
    return [x + 0.0077 * D, y + 0.5777 * D, 0.8162 * D];
  };
  // The missile is all ours now (the user, 2026-11-28: "your missiles should be shorter, white, have the same black
  // outline like the other projectiles, the flame vfx should point the correct direction, its flame smaller, but have a
  // longer smoke trail"): a drawn body, a small flame drawn behind it along its heading, and a smoke trail left hanging
  // in the air behind it. The official missile prefab (its body hidden, its flame and short smoke kept) is no longer
  // played: its flame pointed along its own line, not ours. The fall keeps the official missile's line — M_PATH, its
  // clip's drop [src: official prefab enemy_emppnt_attack_01_trail clip fixed localPosition] — as the last stretch of
  // one steady slide from above the screen's top edge.
  const M_PATH = [0.05, 3.73, -5.27], M_LEN = Math.hypot(...M_PATH);
  const M_DIR = M_PATH.map((v) => v / M_LEN);
  const flights = new Set();   // { d, t0, body, sx, sy }
  const bomb = (d) => {
    const body = missileBody(d.len, d.look);
    if (!body) return;
    const f = { d, t0: shellT, body, sx: null, sy: null };
    flights.add(f);
    wrapFlight(f, d.fx);
    // (no launch or incoming sound per salvo: the only candidate, HeroBomb[first_state].4, is his own landing's sound in
    // the client — the user, 2026-11-28: "it's for a giant steam knight landing sound, not a tiny missile")
  };
  /** A missile's board point (x, y, height) `age` s into its fall; sets `d.vel`, its heading in the battle frame. */
  const flightAt = (d, age, out) => {
    // (guided: on its enemy as it walks, where it fell if it died)
    if (d.tv && !d.tv.destroyed && d.tv.alive !== false) { d.x = d.tv.x; d.y = d.tv.y; }
    // at a steady speed: eased in (1 − k²) it spent most of its fall above the screen and showed only in its last
    // quarter second (the user, 2026-11-28: "check when it's actually flying")
    const k = Math.min(1, Math.max(0, age / d.len)), s = 1 - k, fall = d.lift + M_LEN, u = fall * s;
    // its fall from above, with a sideways sine sway (the user, 2026-11-28: "fall from above like before, but with a
    // sinusoidal factor in their trajectory"; a curve in from the side was rejected): one lazy swing over the fall (two
    // were "too much frequency ... it should be more laxed"), the sway fading out so it lands on its enemy; `d.swing`
    // sets the phase so a wave's missiles differ
    const ph = s * 2 * Math.PI + (d.swing || 0), wob = 0.3 * s * Math.sin(ph);
    const side = -0.3 * (Math.sin(ph) + s * 2 * Math.PI * Math.cos(ph));
    if (d.origin) {
      // fanned out from where he is (the user, 2026-11-28, barrage idea 1 "fan from where he is"): every missile of the
      // wave starts at one point above the screen in line with him and flies to its own enemy, so the trails converge on
      // him; per unit of k it moves −(origin − target) and sways as below
      const O = d.origin, v0 = O[0] - d.x, v1 = O[1] - d.y, v2 = O[2] - (d.z || 0);
      out[0] = d.x + v0 * s + wob; out[1] = d.y + v1 * s; out[2] = (d.z || 0) + v2 * s;
      d.vel = [-v0 + side, -v1, v2];
      return out;
    }
    out[0] = d.x + M_DIR[0] * u + wob; out[1] = d.y + M_DIR[1] * u; out[2] = (d.z || 0) - M_DIR[2] * u;
    // its heading, the path's own direction now (the user, 2026-11-28: "the path is curved but the missile doesn't
    // point the way it's going"): per unit of k it falls `fall` down −M_DIR and sways −d(wob)/ds sideways
    d.vel = [-M_DIR[0] * fall + side, -M_DIR[1] * fall, -M_DIR[2] * fall];
    return out;
  };
  // ---- its look, drawn here once (the user, 2026-11-28: "come up with a sprite for a missile with red seeker"; then
  // "shorter, white, have the same black outline like the other projectiles"): a white body with a grey band and tail
  // fins in a black outline, a red glass seeker in its nose with a blinking red glow; a small flame texture (hot base,
  // orange tip) drawn behind it; the smoke is the fx atlas's own `smoke` puff
  // (the user, 2026-11-28: "the missiles should be shorter, the red seeker should be in line with the missile body ...
  // very simplified looking": a stubby white tube, two fins, a red front as wide as the body, one black outline)
  // (and: "The missiles should get color and shading similar to other shells. It currently looks like a child's drawing":
  // the same shape drawn at twice the pixels with a round metal body — dark edges, a bright stripe off-centre, a soft
  // shadow side —, shaded fins, a dark nozzle ring at the tail and a glossy red seeker)
  const M_W = 80, M_H = 152, M_LEN_TILES = 0.32;
  let mTex = null, gTex = null, fTex = null;
  const bodies = new Set();   // { sp, glow, flame, until, rot }
  const missileTextures = () => {
    if (mTex || typeof document === 'undefined' || !fx?.P) return mTex;
    const P = fx.P, c = document.createElement('canvas');
    c.width = M_W; c.height = M_H;
    const g = c.getContext('2d');
    g.lineJoin = 'round';
    const OUT = 5;   // the black outline (2.5 px of the old texture's 3 at half the size)
    // a round body's shading across x0..x1: dark rim, lit side, a bright stripe, then the shadow side
    const round = (x0, x1, stops) => { const l = g.createLinearGradient(x0, 0, x1, 0); for (const [k, col] of stops) l.addColorStop(k, col); return l; };
    const METAL = [[0, '#7d848f'], [0.18, '#d9dde3'], [0.34, '#ffffff'], [0.42, '#f4f6f8'], [0.7, '#b9bec6'], [1, '#5f6670']];
    const RED = [[0, '#6e0606'], [0.2, '#d4221a'], [0.36, '#ff7a64'], [0.46, '#ff3a2a'], [0.75, '#b8100c'], [1, '#520303']];
    const cx = M_W / 2, R = 14;   // the body's middle and half width
    // tail fins (the missile points down: the tail is at the top), lit on their outer edge
    for (const s of [-1, 1]) {
      g.beginPath(); g.moveTo(cx + s * R, 44); g.lineTo(cx + s * 33, 14); g.lineTo(cx + s * 33, 6); g.lineTo(cx + s * R, 14); g.closePath();
      g.fillStyle = round(cx + s * R, cx + s * 33, [[0, '#9aa1ab'], [0.6, '#e6e9ee'], [1, '#c3c8cf']]); g.fill();
      g.lineWidth = OUT; g.strokeStyle = '#000'; g.stroke();
    }
    // the nozzle ring at the tail, dark metal
    g.beginPath(); g.rect(cx - R + 4, 2, 2 * R - 8, 10);
    g.fillStyle = round(cx - R + 4, cx + R - 4, [[0, '#1d2026'], [0.35, '#5a606b'], [1, '#14161a']]); g.fill();
    g.lineWidth = OUT; g.strokeStyle = '#000'; g.stroke();
    // the body: one straight tube, its front cut square with a short chamfer (the user, 2026-11-28: "more squarish");
    // the front's last part is the red seeker, as wide as the body — no lens sticking out
    const body = () => { g.moveTo(cx - R, 10); g.lineTo(cx + R, 10); g.lineTo(cx + R, 138); g.lineTo(cx + R - 5, 145); g.lineTo(cx - R + 5, 145); g.lineTo(cx - R, 138); g.closePath(); };
    g.beginPath(); body(); g.fillStyle = round(cx - R, cx + R, METAL); g.fill();
    g.save(); g.beginPath(); body(); g.clip();
    // a seam and a faint panel line on the metal, and the red seeker's glossy front with its sheen
    g.fillStyle = 'rgba(40,46,56,0.55)'; g.fillRect(0, 50, M_W, 2); g.fillRect(0, 98, M_W, 1.5);
    g.fillStyle = round(cx - R, cx + R, RED); g.fillRect(0, 120, M_W, 30);
    const sheen = g.createLinearGradient(0, 120, 0, 146); sheen.addColorStop(0, 'rgba(255,255,255,0.35)'); sheen.addColorStop(0.4, 'rgba(255,255,255,0)'); sheen.addColorStop(1, 'rgba(0,0,0,0.25)');
    g.fillStyle = sheen; g.fillRect(0, 120, M_W, 30);
    g.fillStyle = 'rgba(255,235,230,0.85)'; g.fillRect(cx - 6, 124, 3, 12);
    g.restore();
    g.lineWidth = 3; g.strokeStyle = '#000'; g.beginPath(); g.moveTo(cx - R, 120); g.lineTo(cx + R, 120); g.stroke();
    g.beginPath(); body(); g.lineWidth = OUT; g.stroke();
    mTex = P.Texture.from(c);
    const gc = document.createElement('canvas');
    gc.width = gc.height = 64;
    const gg = gc.getContext('2d'), rg = gg.createRadialGradient(32, 32, 0, 32, 32, 32);
    rg.addColorStop(0, 'rgba(255,90,70,1)'); rg.addColorStop(0.3, 'rgba(255,30,20,0.6)'); rg.addColorStop(1, 'rgba(255,0,0,0)');
    gg.fillStyle = rg; gg.fillRect(0, 0, 64, 64);
    gTex = P.Texture.from(gc);
    // the flame: its base at the bottom (on the missile's tail), its tip up (behind the missile)
    const fc = document.createElement('canvas');
    fc.width = 32; fc.height = 64;
    const fg = fc.getContext('2d'), lg = fg.createLinearGradient(0, 64, 0, 0);
    lg.addColorStop(0, 'rgba(255,255,230,1)'); lg.addColorStop(0.25, 'rgba(255,214,90,1)'); lg.addColorStop(0.6, 'rgba(255,120,30,0.8)'); lg.addColorStop(1, 'rgba(255,60,10,0)');
    fg.fillStyle = lg; fg.beginPath(); fg.moveTo(16, 0); fg.quadraticCurveTo(30, 40, 22, 64); fg.lineTo(10, 64); fg.quadraticCurveTo(2, 40, 16, 0); fg.fill();
    fTex = P.Texture.from(fc);
    return mTex;
  };
  // The panel's missile design (`d.look` of the wave: the user, 2026-11-28, "all four in game" to compare 1, 2, 7 and 8 of
  // the design rounds — render/steamKnightMissiles.js): its texture once, its height in texture pixels, where its lit
  // seeker sits (a share of the height from the middle toward the nose; null: none) and its nozzle. Any other number is
  // the plain design above.
  const looks = new Map();
  const lookOf = (look) => {
    const id = Number(look);
    if (looks.has(id)) return looks.get(id);
    let l = null;
    if (MISSILE_DESIGNS[id] && fx?.P) {
      const c = drawMissileDesign(id);
      if (c) l = { tex: fx.P.Texture.from(c), h: c.height, seeker: MISSILE_DESIGNS[id].seeker, tail: 0.49 };
    }
    if (!l && missileTextures()) l = { tex: mTex, h: M_H, seeker: 0.37, tail: 0.48 };
    if (l) looks.set(id, l);
    return l;
  };
  const missileBody = (len, look) => {
    const layers = fx?.ctx?.layers;
    if (!missileTextures() || !layers?.fxNormal || !layers?.fxAdd) return null;
    const l = lookOf(look);
    if (!l) return null;
    const P = fx.P;
    const sp = new P.Sprite(l.tex), glow = new P.Sprite(gTex), flame = new P.Sprite(fTex);
    sp.anchor.set(0.5, 0.5); glow.anchor.set(0.5, 0.5); flame.anchor.set(0.5, 1);
    glow.blendMode = P.BLEND_MODES.ADD; flame.blendMode = P.BLEND_MODES.ADD;
    sp.visible = glow.visible = flame.visible = false;
    layers.fxNormal.addChild(sp); layers.fxAdd.addChild(glow, flame);
    const b = { sp, glow, flame, until: shellT + len + 0.3, rot: 0, look: l };
    bodies.add(b);
    return b;
  };
  /**
   * A missile drawn at its board point `pt`, turned along its heading `vel` (battle frame) as the screen shows it — a
   * point half a unit ahead, projected (turned by its frame-to-frame motion it flipped sideways when a frame barely
   * moved: the user, 2026-11-28, "your missile sprites are bugged") — its flame behind its tail along that heading, and
   * a smoke puff left in the air every few pixels it moves (a trail about a second long).
   */
  const drawMissile = (f, pt, vel) => {
    const b = f.body;
    const p = proj(pt[0], pt[1], pt[2]);
    if (!p || !Number.isFinite(p.x)) return;
    const x = p.x, y = p.y, s = p.s || 64;
    const vn = vel ? Math.hypot(vel[0], vel[1], vel[2]) : 0;
    const h = vn > 1e-6 ? [vel[0] / vn, vel[1] / vn, vel[2] / vn] : [-M_DIR[0], -M_DIR[1], -M_DIR[2]];
    const q = proj(pt[0] + h[0] * 0.5, pt[1] + h[1] * 0.5, pt[2] - h[2] * 0.5);
    if (q && Number.isFinite(q.x) && Math.hypot(q.x - x, q.y - y) > 0.5) b.rot = Math.atan2(q.y - y, q.x - x) - Math.PI / 2;
    // (k: the body's texture pixel at the missile's length; kk: the plain design's, which the glow, flame and smoke were
    // sized against — the same on screen whatever the design's texture size)
    const L = b.look, k = (M_LEN_TILES * s) / L.h, kk = (M_LEN_TILES * s) / M_H, sn = Math.sin(b.rot), cs = Math.cos(b.rot);
    b.sp.position.set(x, y); b.sp.rotation = b.rot; b.sp.scale.set(k, k); b.sp.visible = true;
    // the seeker's glow at the nose, blinking (a small blink on the lens, not a blob); a design with no seeker has none
    if (L.seeker != null) {
      const nose = L.seeker * L.h * k;
      b.glow.position.set(x - sn * nose, y + cs * nose); b.glow.scale.set(kk * 0.8, kk * 0.8);
      b.glow.alpha = 0.35 + 0.35 * Math.sin(shellT * 28); b.glow.visible = true;
    } else b.glow.visible = false;
    // the flame on its tail, pointing back along its heading, flickering
    const tail = L.tail * L.h * k, tx = x + sn * tail, ty = y - cs * tail;
    // (its texture's tip is up, as the body's tail: turned as the body is, it points back — turned 180° more, as it was,
    // it lay under the body, out of sight)
    b.flame.position.set(tx, ty); b.flame.rotation = b.rot;
    const fl = 0.85 + 0.3 * Math.random();
    b.flame.scale.set(kk * 1.5, kk * 1.5 * fl); b.flame.visible = true;
    // the fire sheath round it (wrapFlight `fx` 5): its hot core on the nose, the shroud over the body, 1.6 × its length
    if (b.sheath) {
      const nose = 0.47 * L.h * k, sc = (M_LEN_TILES * s * 1.6) / 192, fs = 0.9 + 0.2 * Math.random();
      b.sheath.position.set(x - sn * nose, y + cs * nose); b.sheath.rotation = b.rot;
      b.sheath.scale.set(sc, sc * fs); b.sheath.visible = true;
    }
    // the smoke trail: a grey puff every 7 px of its way, growing and fading over a second where it was left
    const tipX = tx + sn * 64 * kk * 1.2, tipY = ty - cs * 64 * kk * 1.2;
    if (f.sx == null || Math.hypot(tipX - f.sx, tipY - f.sy) >= 7) {
      f.sx = tipX; f.sy = tipY;
      if (fx._room?.() !== false) {
        fx.particle('smoke', tipX, tipY, { add: false, tint: 0xd6d6d6, life: 1.1, s0: (s / 128) * 0.16, s1: (s / 128) * 0.5,
          a0: 0.55, a1: 0, vx: (Math.random() - 0.5) * 6, vy: -4 });
      }
    }
  };
  // ---- its flight effect: an official projectile's own effect wrapped round the drawn missile (the user, 2026-11-28:
  // "reference the old shell and the armor piercer, along with magallan vfx. Having some kind of effect covering the
  // projectile makes it better"), riding its point and heading; the wave's `fx` (panel "Missile flight effect"): 1 the
  // armour piercer's flight (enemy_acstmr_move: its glows, flow streak and smoke), 2 the old shell's (the reskin's
  // ctrl2 branch: its golden Trail_01 ribbon, sparks and smoke), 3 Magallan's S3 drone missile (token_mgllan_skill_03_trail
  // "daodan": two ribbon trails and smoke) [src: official prefabs, node names and parents]. Each one's own projectile and
  // the parts that do not belong on a falling missile are drawn clear (`hide`): the drill quad and the two bow-wave pieces
  // ahead of it, the reskin's drill trail and muzzle flash, Magallan's two missile models, and the default-particle
  // placeholders. The old shell's branch is moved by its own clip (ctrl2 climbs 8.4 units), so it is pinned to the
  // missile (`ride`: its world matrix set to the effect's root, at the missile's point).
  // [ASSUMED] the three sizes (rootScale 0.45 / 0.7 / 0.8: by eye against the 0.32-tile missile), waiting for the user's look
  // Then the envelopes (the user, 2026-11-28: "I want the vfx to cover the missile itself, not trailing behind it. Like
  // make the missiles look like an attack"): 4 the armour piercer's glow layers and flow streak with no smoke, centred on
  // the missile (they sit 0.367 behind that prefab's root [src: official enemy_acstmr_move node 3 localPosition x
  // −0.367]: `center` names the node that must land on the missile — its first glow — and stepFlights moves the root by
  // where that node is drawn, measured each frame); 6 Horn's CN outfit S3 shell glow (horn_skill_03_trail_02
  // _epoque#59 without its shell sanguang and its four ribbon trails: its glow meshes, ray and gold sparks and leaves);
  // 5 is drawn here (`sheath`, drawMissile). (7, Magallan's CN outfit missile head, was dropped: its head is a white
  // flower, no glow — the user, 2026-11-28: "that's not a glowy effect for a missile")
  // [ASSUMED] their sizes (rootScale 0.9 / 1.1: by eye to cover the 0.32-tile missile), waiting for the user's look
  const WRAP = Object.freeze({
    1: { key: 'enemy_acstmr_move', scale: 0.45, hide: [2, 3, 9, 10, 12] },
    2: { key: DROP_KEY, scale: 0.7, hide: [2, 6, 8, 9, 10, 11], ride: 3 },
    3: { key: 'token_mgllan_skill_03_trail', scale: 0.8, hide: [2, 7, 9, 12] },
    4: { key: 'enemy_acstmr_move', scale: 0.9, hide: [2, 3, 4, 9, 10, 12], center: 5 },
    6: { key: 'horn_skill_03_trail_02_epoque#59', scale: 1.1, hide: [2, 3, 4, 5, 6, 9] },
  });
  /** The fire sheath (`fx` 5): drawn round the missile in drawMissile, no prefab. */
  const SHEATH = 5;
  const WRAP_TINT = new Map(Object.entries(WRAP).map(([k, w]) => [Number(k), new Map(w.hide.map((i) => [i, [1, 1, 1, 0]]))]));
  const wrapFlight = (f, fxLook) => {
    let id = Number(fxLook), w = WRAP[id];
    if (id === SHEATH && f.body) { f.body.sheath = sheathSprite(); return; }
    if (w && !has(w.key) && id === 6 && has(WRAP[4].key)) { id = 4; w = WRAP[4]; }
    if (!w || !has(w.key) || !f.body) return;
    f.wrapId = id;
    const p0 = flightAt(f.d, 0, [0, 0, 0]);
    f.pos = [p0[0] - 10, p0[1] - 9, -p0[2]];
    let ov = null;
    f.corr = [0, 0, 0];   // (`center`: how far the root sits off the missile so that node lands on it; stepFlights)
    f.body.wrap = ofx.spawn(w.key, { pos: f.pos.slice(), groundZ: 0, rootRot: [0, 0, 0, 1] }, {
      important: true, loop: true, rootScale: w.scale,
      track: (e) => {
        e.nodeTint = WRAP_TINT.get(id);
        e.anchor[0] = f.pos[0] + f.corr[0]; e.anchor[1] = f.pos[1] + f.corr[1]; e.anchor[2] = f.pos[2] + f.corr[2];
        if (f.dir) aim(e, f.dir);
        if (w.ride != null && e.world?.[0]) {
          if (!ov) { ov = new Float64Array(16); e.worldOv = new Map([[w.ride, ov]]); }
          ov.set(e.world[0]); ov[12] = f.pos[0]; ov[13] = f.pos[1]; ov[14] = f.pos[2];
        }
      },
    }) || null;
  };
  // the fire sheath (`fx` 5): a burning shroud drawn by us — hot white-yellow on the nose, orange round the body, red
  // tongues streaming back past the tail — in additive light over the missile, flickering (the nose at the bottom)
  let shTex = null;
  const sheathSprite = () => {
    const layers = fx?.ctx?.layers;
    if (!layers?.fxAdd || !fx?.P || typeof document === 'undefined') return null;
    if (!shTex) {
      const c = document.createElement('canvas'); c.width = 96; c.height = 192;
      const g = c.getContext('2d');
      const blob = (cy, rx, ry, col, blur) => { g.save(); g.shadowColor = col; g.shadowBlur = blur; g.fillStyle = col; g.beginPath(); g.ellipse(48, cy, rx, ry, 0, 0, Math.PI * 2); g.fill(); g.restore(); };
      // tongues streaming back (up), then the shroud, then the hot nose
      for (const [dx, h] of [[-14, 70], [0, 96], [14, 64]]) {
        const l = g.createLinearGradient(0, 150, 0, 150 - h * 1.4);
        l.addColorStop(0, 'rgba(255,110,30,0.75)'); l.addColorStop(1, 'rgba(200,30,10,0)');
        g.fillStyle = l; g.beginPath(); g.moveTo(48 + dx - 12, 150); g.quadraticCurveTo(48 + dx, 150 - h * 1.6, 48 + dx + 12, 150); g.closePath(); g.fill();
      }
      blob(132, 26, 46, 'rgba(255,120,40,0.55)', 18);
      blob(150, 18, 26, 'rgba(255,190,80,0.8)', 12);
      blob(162, 10, 12, 'rgba(255,248,220,0.95)', 10);
      shTex = fx.P.Texture.from(c);
    }
    const sp = new fx.P.Sprite(shTex);
    sp.anchor.set(0.5, 0.84); sp.blendMode = fx.P.BLEND_MODES.ADD; sp.visible = false;
    layers.fxAdd.addChild(sp);
    return sp;
  };
  const dropBody = (b) => {
    if (!b || !bodies.has(b)) return;
    bodies.delete(b);
    b.sp.destroy(); b.glow.destroy(); b.flame.destroy();
    // (its flight effect stops emitting and its trails fade out where they were)
    if (b.wrap) { try { b.wrap.stop?.(); } catch { /* gone */ } b.wrap = null; }
    if (b.sheath) { b.sheath.destroy(); b.sheath = null; }
  };
  const _pt = [0, 0, 0];
  /**
   * Every frame: each missile in the air moved and drawn. One that is down waits on its enemy for its own hit (`landed`,
   * the sim's `airHit`), at most 0.25 s: the sim strikes on its next 1/30 s tick and our clock starts a frame early, so a
   * missile gone at its own landing time left a tick or two of nothing before its blast (the user, 2026-11-28, stepping
   * one tick at a time: "the missiles already impacted [and] disappeared ... it's explosion only show later").
   */
  const stepFlights = () => {
    for (const f of flights) {
      const age = shellT - f.t0;
      if (age >= f.d.len + 0.25) { dropBody(f.body); flights.delete(f); continue; }
      const pt = flightAt(f.d, Math.min(age, f.d.len), _pt);
      drawMissile(f, pt, f.d.vel);
      // (where its flight effect rides: the battle frame's point and unit heading)
      if (f.body?.wrap) {
        f.pos = [pt[0] - 10, pt[1] - 9, -pt[2]];
        const v = f.d.vel, n = v ? Math.hypot(v[0], v[1], v[2]) : 0;
        if (n > 1e-6) f.dir = [v[0] / n, v[1] / n, v[2] / n];
        // placed again on the missile's new point: the effects step (ofx.update, render/app.js) runs before this, so its
        // `track` read last frame's point and the envelope lay a frame's fall behind the missile — at the dive's speed
        // more than a missile length (the user, 2026-11-28: "I want the vfx to cover the missile itself, not trailing
        // behind it"); vfx/system.js refollow does the same for effects on a body
        const e = f.body.wrap.effect;
        if (e && e.track && !e.done) {
          try {
            e.track(e); e.reframe();
            // `center`: that node's drawn point moved onto the missile (the root's offset to it turns with the heading)
            const c = WRAP[f.wrapId ?? Number(f.d.fx)]?.center, g = c != null ? e.world?.[c] : null;
            if (g) {
              const dx = f.pos[0] - g[12], dy = f.pos[1] - g[13], dz = f.pos[2] - g[14];
              f.corr[0] += dx; f.corr[1] += dy; f.corr[2] += dz;
              e.anchor[0] += dx; e.anchor[1] += dy; e.anchor[2] += dz;
              e.reframe();
            }
          } catch { /* gone */ }
        }
      }
    }
  };
  /** Its hit came: the oldest missile in the air on that enemy goes with its blast. */
  const landed = (tid) => {
    let first = null;
    for (const f of flights) if (f.d.tid === tid && (!first || f.t0 < first.t0)) first = f;
    if (first) { dropBody(first.body); flights.delete(first); }
  };
  // `maxLen`: the artillery's shells fall within one shot gap, so one is in the air at a time (the user, 2026-11-28: "i
  // often see 2 shells falling at the same time" — at the prefab's speed a fall from above the screen took 1-2 s against
  // the 0.53 s between landings); the shell's own 0.667 s clip then plays faster to match (`speed`)
  const queueDrop = (land, tv, x, y, maxLen = Infinity, scale = AP_SCALE, shell = null) => {
    const z = tv?.z || 0;
    const lift = liftFor(x, y, z);
    if (apOn(shell)) {
      // the steam shell: down the reskin shell's own line (apDrop below), from as far up it as that shell starts
      const run = D_RUN + lift, len = Math.min(maxLen, Math.max(0.3, run / SPEED));
      drops.push({ at: shellT + Math.max(0, land - len), ap: true, tv: tv || null, x, y, z, run, len, scale });
      return;
    }
    const len = Math.min(maxLen, Math.max(DROP_LEN, (PATH + lift) / SPEED));
    drops.push({ at: shellT + Math.max(0, land - len), tv: tv || null, x, y, z, lift, len });
  };
  // ---- the artillery's shell and blast: OpFor: Armor's shell (enemy_acstmr_move, the flying part of its projectile
  // projectile_enemy_acstmr) and its blast (enemy_acstmr_explode) [src: official index.json units.enemy_9013_acstmk
  // projectiles projectile_enemy_acstmr main / hit] — the user, 2026-11-28: "the artillery shell and effects should be
  // armor piercer" (the pick from the candidate clips; the reskin's own shell hit "look like a joke" next to Horn's S3)
  const AP_SHELL = 'enemy_acstmr_move';
  // the panel's shell pick (sandbox `sk-shellLook`, the shot's `shell`; steamKnightLooks.js SK_SHELLS): 2 = Armor of the
  // Empire's own steam shell, the look before the Armor Piercer's; anything else the Armor Piercer's when it can play
  const apOn = (shell) => Number(shell) !== 2 && has(AP_SHELL);
  /**
   * A blast by the panel's pick (sandbox `sk-missileBlast` / `sk-shellBlast`, the hit's `blast`; steamKnightLooks.js
   * SK_BLASTS), else `def`, at its own size; the Armor of the Empire hit without its own falling shell (HIT_NO_SHELL),
   * on the enemy when it is there. A pick that cannot play falls back to `def`, then to that hit.
   */
  const blastAt = (pick, def, x, y, tv) => {
    const empire = () => {
      const noShell = { track: (e) => { e.worldOv = HIT_NO_SHELL; } };
      if (!(tv && wiring.playOn?.('enemy_vtsk_skill_01_hit_01', tv, { important: true, ...noShell }))) official('enemy_vtsk_skill_01_hit_01', x, y, noShell);
    };
    for (const id of [pick, def]) {
      if (id == null || !skBlastKey(id)) continue;
      if (Number(id) === SK_EMPIRE_HIT) { empire(); return; }
      if (official(skBlastKey(id), x, y)) return;
    }
    empire();
  };
  // its shell's drawn size (the user, 2026-11-28: "scale the armor piercer shell to be more in line with the current
  // artillery shell, it's too big"; 0.5 still "bigger", 0.2 "too small"): the panel's `shellSize` (the shot's `size`),
  // else 0.35; the blast keeps its own size. Both shells shrink and stretch in flight: their paths run towards and away
  // from the camera (the perspective shortens them) and the reskin's trails behind it. Measured in the game at the same
  // moments, the reskin's drill runs about 0.75 of the steam shell's length at size 1 — a side-on viewer shot (0.2) was
  // wrong, it saw the reskin's shell almost head-on
  // (re-measured the same day against the rising old shell, by its width: 0.56 — by area, 0.73, it looked "much wider
  // than the old one"; sandbox-steamknight.js START.shellSize)
  const AP_SCALE = 0.56;
  const shellScale = (size) => (Number(size) > 0 ? Math.min(2, Number(size)) : AP_SCALE);
  /** Turns a flying effect along unit direction u (battle frame), as the wiring turns a flight: yaw in the board plane,
   *  pitch with the climb (vfx/wiring.js flights). */
  const aim = (e, u) => { e.mirror = false; e.yaw = Math.atan2(u[1], u[0]); e.pitch = Math.atan2(-u[2], Math.hypot(u[0], u[1])); };
  /** A shell flying `run` units along `u` from `from` (battle frame) over `len` s, easing in (`ease`) or out, then gone. */
  const apFly = (from, u, run, len, ease, follow = null, scale = AP_SCALE) => {
    let handle = null;
    handle = ofx.spawn(AP_SHELL, { pos: from.slice(), groundZ: 0, rootRot: [0, 0, 0, 1] }, {
      important: true, loop: true, rootScale: scale,
      track: (e) => {
        const k = Math.min(1, Math.max(0, e.age / len)), s = ease ? k * k : 1 - (1 - k) * (1 - k);
        const o = follow ? follow() : from;
        e.anchor[0] = o[0] + u[0] * run * s; e.anchor[1] = o[1] + u[1] * run * s; e.anchor[2] = o[2] + u[2] * run * s;
        aim(e, u);
        e.nodeTint = SHELL_FX_TINT;
        if (e.age >= len) { try { handle?.kill?.(); } catch { /* gone */ } }
      },
    });
    return handle;
  };
  /**
   * A shot going up (the user, 2026-11-28: the steam shells "aren't flying up from the correct direction" — they rose
   * straight up the screen from his middle): the reskin's own shot plays as before — from his cannon's muzzle (its mount,
   * his Empire skin's point), with its muzzle smoke and sparks — with its shell branch (ctrl2's trail, sparks, bullet and
   * smoke, nodes 4-7) hidden, and the steam shell flies ctrl2's official path from that muzzle: (0.14, 1.63) to (1.5, 10)
   * along his facing and up the model's plane in 0.667 s (the path `drop` turns over), turned along it; both are gone at
   * the end of the flight. (Riding the node's world matrix put it far off to the side: not the anchor's frame.)
   */
  const UP_NO_SHELL = new Map([4, 5, 6, 7].map((i) => [i, Float64Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 500, 1])]));
  const UP_TINT = new Map([[8, [1, 1, 1, 0]]]);
  // His muzzle, ported from Armor of the Empire's (the user, 2026-11-29: the ring and the shell started "too close to the
  // barrel" — "can we port empire's muzzle bone or muzzle point"). The reskin's shot is placed at the owner's feet
  // (_spawnLocation 1 FOOT_POINT) [src: official enemy_vtsk_skill_01_trail_01 prefab node 0 ParticleEffect
  // _spawnLocation], its shell, ring and smoke authored around the Empire's raised barrel: the shell leaves from the
  // barrel's end (ctrl2 at its first frame), the ring 0.07 further along that line (node 9 under the flash, node 8). Seen
  // on the Empire in the game, its ring sits on its barrel's end as it fires, the shell climbing out of it. His model has
  // no Muzzle bone; his barrel is the Cannon_A bone's mesh, its muzzle the bore in the mesh's clamped end (the user marked
  // it on the atlas image, 2026-11-29: atlas pixel (218, 265) of enemy_1533_stmkgt.png), at (156.7, 4.1) in the bone's
  // frame [src: official enemy_1533_stmkgt.atlas Cannon_A (xy 208, 238, rotate) and .skel mesh Cannon_A, its vertices
  // and region UVs read posed in the game]. The shot is pinned there at the shot's full recoil (EMPIRE_RECOIL_TIP,
  // skShotPose) and turned along his barrel (RING_AXIS); the steam shell starts at the shot's own shell start (RING_AT)
  const SK_MUZZLE_BONE = 'Cannon_A', SK_MUZZLE = [156.7, 4.1];
  // Quaternions [x, y, z, w]: product, conjugate, a vector turned, the shortest turn taking unit a onto unit b
  const qMul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  const qConj = (q) => [-q[0], -q[1], -q[2], q[3]];
  const qRot = (q, p) => { const r = qMul(qMul(q, [p[0], p[1], p[2], 0]), qConj(q)); return [r[0], r[1], r[2]]; };
  const qArc = (a, b) => {
    const la = Math.hypot(...a), lb = Math.hypot(...b), u = a.map((x) => x / la), w = b.map((x) => x / lb);
    const d = u[0] * w[0] + u[1] * w[1] + u[2] * w[2];
    const c = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const q = [c[0], c[1], c[2], 1 + d], l = Math.hypot(...q);
    return l > 1e-9 ? q.map((x) => x / l) : [0, 0, 1, 0];
  };
  // The shot's own shell start, ctrl2 at its first frame (under the root's static_offset / rotation_y) [src: official
  // enemy_vtsk_skill_01_trail_01 clip ctrl2 localPosition x 0.137, y 1.627, z 0 at 0 s] — pinned where our steam shell
  // starts, so its ring and smoke keep their places beside the shell as in the Empire's —, and its barrel's line: that
  // shell's path to (1.5, 10, 0) at 0.667 s [src: same clip, ctrl2 localPosition at 0.666667 s]. Turned onto his barrel,
  // the ring (node 9, its way 14° off that line) keeps its own angle to it as in the Empire's; its root turned by the
  // Empire's Graphic tilt (FOOT_POINT) [src: official index.json skins.enemy_10027_vtsk graphic.rot]
  const RING_AT = [0.137, 1.627, 0];
  const RING_AXIS = [1.5 - 0.137, 10 - 1.627, 0];
  const EMPIRE_TILT = [-0.258819, 0, 0, 0.965926];
  // Where the shot sits on the barrel (the user, 2026-11-30: the two rings looked like one effect played twice; "I would
  // want client data & dump backing the fix"). The Empire fires its Skill_1 clip; each shot recoils its barrel: Cannon_A
  // slides 44 back along itself from the shot's key to the next, 0.0667 s later, and is home again 0.267 s after the shot
  // [src: official enemy_10027_vtsk.skel Skill_1 Cannon_A TranslateTimeline keys 1.033 (0.9, -1), 1.100 (-43.9, -4),
  // 1.300 (-0.3, -1); its shots at the OnAttack / OnPlayAudio events 1.033, 1.567, 2.100 … 4.800]. The shot is placed at
  // the Empire's FOOT_POINT — its skeleton's root: Effect._InitLocationFromEntity takes Entity.footMountPoint, which is
  // Unit.get_footPoint = its animator's get_footTransform (vtable slot 17, not graphicFootTransform, slot 18), the face's
  // skeleton root [src: official GameAssembly.dll, disassembled 2026-11-30: 0x1260A70 → Entity.get_footMountPoint
  // 0x7357C0 → Unit.get_footPoint 0xB208A0 (animator vtable +0x250); mounts.js muzzle fallback note] — turned by its
  // Graphic's tilt only, so its parts were authored around that clip's barrel in the skeleton's own plane, as the
  // Empire's prefab draws it: 0.27 × the skeleton's 0.01 = 0.0027 a skeleton unit [src: official index.json
  // skins.enemy_10027_vtsk graphic scale 0.27; its Muzzle point (0.0064, 1.0719, −0.7943) is the Muzzle bone's Default
  // pose (2.4, 543.9) × 0.0027 on that Graphic (pos (0, −0.2, −0.06), the −30° tilt), which fixes the 0.01]. So the
  // barrel's end — (34.2, 539.1) skeleton units at full recoil [src: same skel, Skill_1 posed at 1.100 s, Cannon_A's bore
  // point SK_MUZZLE] — is at (0.092, 1.456, 0) in the shot's frame, at rest (51.8, 594.4) 1.605 up. The ring is born at
  // (0.107, 1.699, 0.104) [src: official enemy_vtsk_skill_01_trail_01 prefab nodes 8-9: spark_add_01 localPosition
  // (0.202, 2.096, 0.2) and rotation, ring 01 (0, 0, 0.419) under it], 0.1 s after the shot (node 8 startDelay), and the
  // shell leaves from 1.627 (RING_AT): the first ring 0.24 clear of the recoiled barrel's end (the user, 2026-11-30: on
  // the official "the sonic boom and the shell is clearly away from the muzzle. Ours sit so close to it"); the barrel
  // comes back up toward it, and the second, 0.15 s on in the same place, sits by the barrel's end at rest (the user,
  // 2026-11-30: "the 2nd rings doesnt seem to match the video relative to the barrel" — counted from the unit's root, not
  // the skeleton's, the shot sat 0.17 too high). His skeleton carries the same barrel (the Empire is his reskin:
  // Cannon_A's setup pose and bore point identical, src: both .skel read posed) and plays that clip (EMPIRE_CLIPS), so the
  // shot's ring is pinned by that point onto his barrel's end at the same recoil frame (skShotPose), its offset from it
  // scaled from the Empire's 0.0027 a skeleton unit to his drawing's (UNIT.modelScale 1/320 × his model factor)
  const EMPIRE_SKEL_K = 0.27 * 0.01;
  const EMPIRE_RECOIL_TIP = [34.2 * EMPIRE_SKEL_K, 539.1 * EMPIRE_SKEL_K, 0];
  const RING_BIRTH = [0.107, 1.699, 0.104];
  const SK_RECOIL = 0.0667;
  /** The pose of the shot he fires now at its full recoil: his Skill_1 clip (EMPIRE_CLIPS) at the latest shot key it has
   *  reached (its OnPlayAudio events, one a shot) + SK_RECOIL; null when that clip is not playing (his barrel as drawn). */
  const skShotPose = (v) => {
    try {
      const sp = v?.actor?.spine, tr = sp?.state?.tracks?.[0];
      const anim = sp?.spineData?.findAnimation?.(EMPIRE_CLIPS.Skill_1);
      if (!anim || !tr || tr.animation !== anim) return null;
      const t = typeof tr.getAnimationTime === 'function' ? tr.getAnimationTime() : tr.trackTime;
      let at = null;
      for (const tl of anim.timelines) {
        if (!tl.events) continue;
        for (const ev of tl.events) if (ev.data?.name === 'OnPlayAudio' && ev.time <= t + 1 / 30 && (at == null || ev.time > at)) at = ev.time;
      }
      return at == null ? null : { anim, time: at + SK_RECOIL };
    } catch { return null; }
  };
  // [ASSUMED] the steam shell climbs its path in 1.0 s, easing out (the reskin's own shot: 0.667 s at a steady speed),
  // so it reads as a shell and not a streak (the user, 2026-11-28: "at this speed, the shells just become a really
  // really fast golden streak"; "slowing the climb is good"), waiting for the user's OK
  const UP_LEN = 1.0;
  // [ASSUMED] the steam shell's glows, sparks and streak drawn orange-red, its drill keeping its own colours (the user,
  // 2026-11-28: "have the particle effects be a different color, thinking orange/red" — both were yellow): every node of
  // enemy_acstmr_move but the drill quad (node 12 `bullet`), waiting for the user's look
  // Nodes 2-3 (`fixed`, `1`) drawn clear: Unity's default particle systems (materials Default-ParticleSystem /
  // Default-Particle, an InitialModule only: speed 5, life 5 s, local space) [src: official enemy_acstmr_move prefab
  // nodes 2-3] — the faint streak that flew ahead of the shell (the user, 2026-11-28: "why does the shell have an effect
  // flying way in front of it"); stopping them ended the whole effect, so they run unseen. So do nodes 9-10 (`1`, `2`):
  // two orange mesh pieces 1.0 and 1.17 units AHEAD of the drill (the drill at 0.47) [src: official enemy_acstmr_move
  // prefab nodes 9, 10, 12 localPosition y], a bow wave for the armour's sideways shot — on a climb they read as a
  // streak running in front of the shell
  const SHELL_FX_TINT = new Map([2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => [i, i <= 3 || i === 9 || i === 10 ? [1, 1, 1, 0] : [1, 0.45, 0.22, 1]]));
  // The steam shell's body behind its own point (the user, 2026-11-30: "we are using a different shell that isn't a
  // stretched sprite like the original"). The shot's own shell is a trail (bullet_01, a TrailRenderer, m_Time 0.07)
  // that grows from ctrl2's start, so nothing of it is drawn behind that point [src: official
  // enemy_vtsk_skill_01_trail_01 prefab node 6]. Ours is a whole drill: the quad `bullet` (node 12, 0.975 long at
  // −0.468 under node 3) runs from 0.387 behind the prefab's root to 0.589 ahead along its flight (node 3 at x −0.367,
  // turned 90° so its −y is the flight), and its streak `flow` (node 11, a 2-long quad at −0.011) to 1.356 behind
  // [src: official enemy_acstmr_move prefab nodes 3, 11, 12 localPosition / localScale; Unity's Quad is 1 × 1]; both ×
  // the shell's draw scale. So it starts with its drill's tail on that point (SHELL_TAIL), and its streak shows once
  // the streak's tail has climbed past it (SHELL_FLOW_BACK) — before, the drill and its streak stuck out behind the
  // shot's start, down his barrel
  const SHELL_TAIL = 0.387, SHELL_FLOW_BACK = 1.356 - 0.387;
  const SHELL_FX_TINT_EARLY = new Map([...SHELL_FX_TINT, [11, [1, 1, 1, 0]]]);
  const apUp = (v, key, scale = AP_SCALE) => {
    const st = { cur: null, dir: null, ap: null, base: null, side: 1 };
    const entry = { hs: [], until: shellT + UP_LEN };
    const n = Math.hypot(1.36, 8.37);
    // (with his muzzle, `st.mz`: the Empire's climb run out of his barrel's end along it, `st.dir`)
    const place = (t) => {
      const k = 1 - (1 - t) * (1 - t);
      if (st.mz) {
        // its drill's tail on the shot's shell start at first (SHELL_TAIL), the climb from there
        st.run = n * k;
        const s = SHELL_TAIL * scale + st.run;
        st.cur =[st.mz[0] + st.dir[0] * s, st.mz[1] + st.dir[1] * s, st.mz[2] + st.dir[2] * s];
        return;
      }
      const along = 0.14 + 1.36 * k, up = 1.63 + 8.37 * k;
      st.cur = [st.base[0] + st.side * along, st.base[1] + UP[1] * up, st.base[2] + UP[2] * up];
    };
    const h = wiring.playOn?.(DROP_KEY, v, {
      skin: 'enemy_10027_vtsk', important: true,
      track: (e) => {
        e.worldOv = UP_NO_SHELL;
        // its muzzle sparks drawn clear (the user, 2026-11-28: "turn off the muzzle spark"): spark_add_01 (node 8), the
        // golden streaks that ran ahead of the steam shell. Its child `ring 01` (node 9) still plays: the ring of the
        // shell leaving the barrel (the user, 2026-11-29: "the circle thing, kinda like a sonic boom" was missing — the
        // node was switched off with its parent, and a node plays only while its parent does). The smoke stays too
        e.nodeTint = UP_TINT;
        // stopped at the end of its own clip (DROP_LEN): kept on through the steam shell's longer climb (UP_LEN) its
        // ring and smoke emitted a second time (the user, 2026-11-29: "the effect is played an extra time a bit after")
        if (e.age >= DROP_LEN && st.h && !st.stopped) { st.stopped = true; try { st.h.stop(); } catch { /* gone */ } }
        if (!st.base) {
          // the side his cannon points: his drawn facing (the user, 2026-11-29: he now fires facing his main target, left
          // too — "the correct fix is for the shell to spawn and move properly"). The shot's own `mirror` is not it: a
          // FLIP_TWO_SIDE prefab with a _rotationY helper turns by `flipY`, one on its mount's rotation by none
          // (vfx/wiring.js _orient), so facing left the shell climbed to the right, away from the barrel
          const face = faceOf(v);
          st.side = face < 0 || (face == null && e.mirror) ? -1 : 1;
          // its muzzle smoke (nodes 10-11, under the prefab's rotation_y helper) by the same side: the wiring flips that
          // helper by his pose, which stays right-facing while he fires at a target on his left (vfx/wiring.js _orient
          // FLIP_TWO_SIDE), so the smoke sat behind him, off his barrel (the user, 2026-11-29: the barrel effect "missing")
          st.flipY = (st.side < 0) !== !!ofx.lib.def(DROP_KEY)?.leftIsDefault;
          // out of his barrel's end (SK_MUZZLE), along it, posed at this shot's full recoil (skShotPose, EMPIRE_RECOIL_TIP)
          const tip = v.boneOffset?.(SK_MUZZLE_BONE, { x: 0, up: 0, angle: 0, flip: 1 }, false, SK_MUZZLE, skShotPose(v));
          const feet = e.anchor.slice();
          if (tip) {
            // the shell along his barrel: the Cannon_A bone's angle (the barrel runs along it, within 4°: its mesh's
            // drawn tube; the recoil slides it, never turns it), drawn mirrored when he faces left
            const a = tip.angle * Math.PI / 180;
            const end = [feet[0] + tip.x, feet[1] + UP[1] * tip.up, feet[2] + UP[2] * tip.up];
            st.dir = [tip.flip * Math.cos(a), UP[1] * Math.sin(a), UP[2] * Math.sin(a)];
            // the shot turned so its shell's path (RING_AXIS) runs along his barrel (the user, 2026-11-29: the ring "isnt
            // quite lining up right" — placed by the Empire's resting muzzle point it kept the Empire's barrel's lean and
            // sat off his barrel's line), its recoiled barrel end (EMPIRE_RECOIL_TIP) on his
            const q0 = Array.isArray(e.rootRot) || ArrayBuffer.isView(e.rootRot) ? Array.from(e.rootRot) : EMPIRE_TILT;
            const fl = (p) => (st.flipY ? [-p[0], p[1], -p[2]] : p);
            const q = qMul(q0, qArc(fl(RING_AXIS), qRot(qConj(q0), st.dir)));
            e.rootRot = q;
            // the ring's birth at its official offset from the recoiled barrel's end, at his drawing's scale (sk), the
            // shot's own parts at their size around it
            const sk = (Number(v.modelK) > 0 ? Number(v.modelK) : 1) / 320 / EMPIRE_SKEL_K;
            const ring = qRot(q, fl(RING_BIRTH));
            const gap = qRot(q, fl(RING_BIRTH.map((x, i) => (x - EMPIRE_RECOIL_TIP[i]) * sk)));
            e.anchor[0] = end[0] + gap[0] - ring[0]; e.anchor[1] = end[1] + gap[1] - ring[1]; e.anchor[2] = end[2] + gap[2] - ring[2];
            // the steam shell leaves where the shot's own shell does: ctrl2 at its first frame (RING_AT)
            const at = qRot(q, fl(RING_AT));
            st.mz = [e.anchor[0] + at[0], e.anchor[1] + at[1], e.anchor[2] + at[2]];
          } else st.dir = [st.side * 1.36 / n, UP[1] * 8.37 / n, UP[2] * 8.37 / n];
          st.base = e.anchor.slice();
          place(0);
        }
        e.flipY = st.flipY;
        if (!st.ap) {
          // the steam shell on its own clock (the shot's clip is shorter than its climb)
          let ap = null;
          ap = ofx.spawn(AP_SHELL, { pos: st.cur.slice(), groundZ: 0, rootRot: [0, 0, 0, 1] }, {
            important: true, loop: true, rootScale: scale,
            track: (a) => {
              place(Math.min(1, Math.max(0, a.age / UP_LEN)));
              // its streak once the streak's tail is past the shot's shell start (SHELL_FLOW_BACK)
              a.nodeTint = st.mz && st.run < SHELL_FLOW_BACK * scale ? SHELL_FX_TINT_EARLY : SHELL_FX_TINT;
              a.anchor[0] = st.cur[0]; a.anchor[1] = st.cur[1]; a.anchor[2] = st.cur[2]; aim(a, st.dir);
              if (a.age >= UP_LEN) { try { ap?.kill?.(); } catch { /* gone */ } }
            },
          });
          st.ap = ap || true;
          if (ap) entry.hs.push(ap);
        }
      },
    });
    if (!h) return;
    st.h = h;
    entry.hs.push(h);
    shellMarks.set(key, entry);
  };
  /**
   * A queued steam shell coming down on its enemy (guided: it rides on the enemy as it walks) along the reskin shell's
   * own way down — `drop`'s turned-over ctrl2 path, from (1.36, 8.37) beside and up the model plane onto the target — not
   * the missile's steeper line: coming down that one it ran more towards the camera, so the perspective drew it shorter
   * than the reskin's shell (the user, 2026-11-28: "the artillery shell size when coming down looks kinda small compared
   * to the original version ... I want both versions to match")
   */
  const apDrop = (d) => {
    const down = [-D_DIR[0], -D_DIR[1], -D_DIR[2]];
    const top = () => {
      if (d.tv && !d.tv.destroyed && d.tv.alive !== false) { d.x = d.tv.x; d.y = d.tv.y; d.z = d.tv.z || 0; }
      return [d.x - 10 + D_DIR[0] * d.run, d.y - 9 + D_DIR[1] * d.run, -(d.z || 0) + D_DIR[2] * d.run];
    };
    apFly(top(), down, d.run, d.len, true, top, d.scale);
  };
  /**
   * A shell's ground square as its countdown (the user, 2026-11-28: "make it so the tile effect gets small as the shell
   * approaches the target? same for missiles"): it appears as the shell is fired, rides on its enemy (`tv`; a missile's
   * stays on its tile), shrinks from full size to 15 % as the shell comes in (the effect's root scale, set each frame) and is
   * gone at the impact, `dur` s later. The official square plays once at the impact and stays up to 5 s.
   */
  // One square an enemy, fainter and smaller (the user, 2026-11-28: the targeting squares "are cluttering quite a bit";
  // "one square per enemy, and make the squares fainter and smaller"): a second shell or missile on an enemy whose
  // square is still up stretches that square's countdown to its own landing instead of adding one.
  // [ASSUMED] the square starts at 0.7 of the official size and is drawn at 0.55 of its colour and opacity (no official
  // value: the official square is full size and opaque), waiting for the user's look
  const SQUARE = Object.freeze({ start: 0.7, alpha: 0.55 });
  const SQUARE_TINT = [SQUARE.alpha, SQUARE.alpha, SQUARE.alpha, SQUARE.alpha];
  const squares = new Map();   // `${fxKey}:${enemy id}` → { t0, end, entry }
  const shrinkTile = (fxKey, tv, x, y, dur, id = null) => {
    if (!(dur > 0)) return;
    if (!has(fxKey)) {
      fx.ring(Math.round(x), Math.round(y), 0, 0.55, 0.1, ORANGE, Math.min(1.2, dur), 'ring');
      return;
    }
    const key = `${fxKey}:${id ?? `${Math.round(x)},${Math.round(y)}`}`;
    const live = squares.get(key);
    if (live && shellT < live.end) {
      live.end = Math.max(live.end, shellT + dur);
      live.entry.until = live.end + 0.1;
      return;
    }
    const sq = { t0: shellT, end: shellT + dur, entry: null };
    let handle = null;
    handle = official(fxKey, Math.round(x), Math.round(y), {
      loop: true,
      track: (e) => {
        if (tv && !tv.destroyed && tv.alive !== false) { e.anchor[0] = tv.x - 10; e.anchor[1] = tv.y - 9; e.anchor[2] = -(tv.z || 0); }
        const k = Math.min(1, Math.max(0, (shellT - sq.t0) / (sq.end - sq.t0)));
        e.rootScale = SQUARE.start * (1 - 0.85 * k);
        e.tint = SQUARE_TINT;
        if (k >= 1) { try { handle?.kill?.(); } catch { /* gone */ } }
      },
    });
    if (!handle) return;
    sq.entry = { hs: [handle], until: sq.end + 0.1 };
    squares.set(key, sq);
    shellMarks.set(`t${sq.t0}:${key}`, sq.entry);
  };
  /** A blast's area on the ground (the user, 2026-11-28: "make it so their explosions sort of showcase their AOE size"):
   *  a shock ring that sweeps out to exactly the blast radius the sim hit (`r`, tiles) and fades. */
  const blastRing = (x, y, r, tint) => {
    const R = Number(r);
    if (R > 0) fx.ring(x, y, 0, 0.1, R, tint, 0.35, 'shock');
  };
  const range = (fxKey, x, y) => {
    const k = `${Math.round(x)},${Math.round(y)}`;
    if (shellT - (rangeAt.get(k) ?? -1) < 0.5) return false;
    rangeAt.set(k, shellT);
    official(fxKey, Math.round(x), Math.round(y));
    return true;
  };

  return {
    /** Preload the official files (call before the battle starts). */
    ensure,

    /** His normal attack's cast starts (render/app/windup.js): the laser blade's sound, which peaks as the blade lights. */
    swing() { sound('swing'); },

    /** One sim `steamKnight` fx. */
    play(x, y, d) {
      if (!d || typeof d !== 'object') return;
      ensure();
      const id = d.id;
      const v = id != null ? views.get(id) : null;
      switch (d.kind) {
        case 'landing': {
          // the panel's look (sandbox `sk-look`): the Armor of the Empire texture on his own skeleton; the view swaps its
          // model in place (units.js _modelEntry → retryAssets)
          if (v && (d.look === 'empire') !== (v.skLook === 'empire')) { v.skLook = d.look === 'empire' ? 'empire' : null; v.retryAssets?.(); }
          // his fall: DownToTile's own sound as the landing clip starts (audio.js 'fall'), the first drop and every leap
          sound('fall');
          markDue.delete(id);   // an airstrike with no wave (no enemies) picks no targets
          // the steam stays on him from the first drop (Boost: always on): the official loop on his own mount point, held
          // with `follow` so it moves with him (and `frame` stops it when he dies). Without the hold it stayed where he
          // first landed and never stopped (the code review, 2026-11-24)
          // (combat flow v2: once his steam gauge runs, stepBoost holds it by the gauge instead)
          if (v) v.skUp = false;
          // (Dev 87, 2026-11-29: the entrance arrives already pressurized, `pressurized`, with no `boost` / Boost_A of its
          // own): his pressure look starts on the landing and runs to the sim's next `vent`, as after a Boost_A
          if (v && id != null && d.pressurized && !pressVents.has(id)) pressurize(id, v, true);
          // (Dev 87, 2026-11-29: the entrance is a free reward landing with no `leapUp`, so its `landing` says `reward`
          // itself; a leap's landing leaves it to its `leapUp`): the crest and the reward touchdown as for a reward leap
          if (v && d.reward === true) v.skReward = true;
          // a reward leap coming down (or every landing with &sk-crestMock=1): the crest marks where he lands
          if (v && id != null && (v.skReward || CREST_MOCK) && !fallMarks.has(id)) markLanding(id, x, y);
          // ... and the Victoria crest stands there from the moment he shows falling (crestWatch: stepCrests plays it in
          // the first frame any of him is in view; the user, 2026-11-29, of it lit here, at the `landing` event: "Now it's
          // too early, the crest appeared for awhile before he actually showed up on the screen", then "I feel like the
          // crest should be tied to him"). Once a fall (crestFalls, cleared at its touchdown); not at the `entrance`,
          // long before the fall
          if (v && id != null && (v.skReward || CREST_MOCK) && !crestFalls.has(id)) {
            crestFalls.add(id);
            crestWatch.set(id, { x, y });
          }
          if (v && id != null && !steam.has(id) && !v.skGauge?.seen && !gaugeMockOn() && has(resolveFx(BOOST_KEY, v))) {
            const h = wiring.playOn?.(BOOST_KEY, v, { follow: true, loop: true });
            if (h) steam.set(id, h);
          }
          // a leap's landing is the end of its official window (DownToTile, on his own position); the first drop plays it here
          if (!(d.leap && leapOk.get(id))) {
            if (!official(LAND_END, x, y)) fx.ring(x, y, 0, 0.2, 2.4, STEAM, 0.6, 'shock');
          }
          // every landing breaks the ground with our own effect: of his official one only the falling sparks (trimLanding)
          if (v) trimLanding(x, y);
          break;
        }
        // ---- combat flow v2: the steam gauge and the Pile Driver pips (the dial: steamKnightGauge.js, kept on the view)
        case 'entrance':   // (Dev 87's piece 1) he is on his way: warm his view on his landing tile before he spawns
          warmSoon(id, x, y, d.touchdownIn);
          if (id != null) markDue.add(id);   // its airstrike's first wave plays the mark and the lock-on
          // (&sk-crestMock=1) his entrance drop shows the incoming marker for its whole fall
          if (CREST_MOCK && id != null) markLanding(id, x, y, d.touchdownIn);
          break;
        case 'boost':   // (when the sim sends it) his Boost: Boost_A now, the heat from stepBoost
          if (v) { simBoost = true; v.playOnce?.(BOOST_CLIP); pressurize(id, v); }
          break;
        case 'vent':
          if (id != null) { pressVents.delete(id); boostWait.delete(id); boostPuff.delete(id); }
          if (v) v.skGauge = gaugeEvent(v.skGauge, d);
          break;
        case 'gauge':
        case 'overdrive':   // the dial's overdrive look (its red glow + the thermometer, steamKnightGauge.js)
          if (v) v.skGauge = gaugeEvent(v.skGauge, d);
          break;
        case 'touchdown':
          // his feet hit the ground (the sim times it on the landing clip's touchdown, 0.4 s in): the landing sound and
          // the camera shake. The revive burst and the leap hit were cut (the user, 2026-11-24: the gold ribbons as he
          // falls should be removed) — the official landing effect and the TriggerHeroBomb shield stay
          sound('landing');
          // (a reward landing jolts the camera harder and a little longer than a plain one: a look, not a client value)
          trimLanding(x, y);
          if (d.reward || CREST_MOCK || v?.skReward) {
            // (`&sk-crestMock=1` on a landing the sim did not make a reward: its `r` is a plain landing's, so the mock
            // shows the reward at a real one's reach, LANDING_R)
            // (REWARD_SHAKE_DUR: the crest stands whole through it, render/steamKnightLanding.js crestTimes)
            shake?.(0.3, REWARD_SHAKE_DUR); rewardLanding(id, x, y, d.reward ? d.r : LANDING_R, 'reward');
          } else { shake?.(0.16, 0.4); rewardLanding(id, x, y, d.r, 'full'); }
          if (v) v.skReward = false;
          // his crest: shown now at the latest, and timed from this impact (crestTouchdown)
          if (id != null && crestFalls.has(id)) crestTouchdown(id);
          if (id != null) crestFalls.delete(id);
          break;
        // ---- the artillery opening (Armor of the Empire's Appear on his ported Skill_1): each shot's trail leaves the
        // reskin's point on him; every enemy of its burst wears the reskin's mark until its shell lands
        case 'arty':
          sound('arty');
          break;
        case 'artyShot': {
          sound('artyShot');
          // the shot going up; gone at the end of its flight (its clip holds the shell 10 up for the prefab's whole 6.2 s:
          // the user, 2026-11-28, saw "like 3 shells on screen at the same time" hanging in the sky)
          // (the steam shell rides the official shot: out of his cannon's muzzle along its own path — apUp)
          if (v && apOn(d.shell)) apUp(v, `up${clock}:${d.shot}`, shellScale(d.size));
          else if (v) {
            const h = wiring.playOn?.('enemy_vtsk_skill_01_trail_01', v, { skin: 'enemy_10027_vtsk', important: true });
            if (h) shellMarks.set(`up${clock}:${d.shot}`, { hs: [h], until: shellT + DROP_LEN });
          }
          // shell k of the burst lands at fall + k · gap (the sim's order)
          (Array.isArray(d.targets) ? d.targets : []).forEach((t, k) => {
            const tv = views.get(t), land = (Number(d.fall) || 0) + k * (Number(d.gap) || 0);
            mark(`a${t}`, 'enemy_vtsk_skill_01_marker_01', tv, land);
            // (coming down at its own size: the old shell falls drawn far bigger than it rises — the user, 2026-11-28,
            // the falling one "looks kinda small compared to the original version")
            if (tv) queueDrop(land, tv, tv.x, tv.y, 0.9 * (Number(d.gap) || 0.5333), shellScale(d.sizeDown ?? d.size), d.shell);
            if (tv) shrinkTile('enemy_vtsk_skill_01_range_01', tv, tv.x, tv.y, land, t);
          });
          break;
        }
        case 'artyHit': {
          const tv = d.target != null ? views.get(d.target) : null;
          sound('artyHit');
          blastRing(x, y, d.r, HOT);
          // the hit without its own shell: its `ctrl` branch drops a shell from 5.6 up in 0.2 s [src: official prefab
          // enemy_vtsk_skill_01_hit_01 clip ctrl localPosition y 5.61 → −0.26; nodes ctrl / ctrl2 / Trail_01 / bullet_01] —
          // with ours from the screen's top that was two shells a landing (the user, 2026-11-28: "5 shots ... going up ...
          // yet 10 shells are falling down"); the branch is placed far below the board, out of sight
          // (now the panel's pick, by default the Armor Piercer blast; the reskin's hit stays as the fallback — blastAt)
          blastAt(d.blast, SK_SHELL_BLAST, x, y, tv);
          // (the square itself was the countdown before the hit, shrinkTile; it ends here. Its official sound stays)
          if (shellT - rangeSoundAt > 0.25) { rangeSoundAt = shellT; sound('artyRange'); }
          break;
        }
        // ---- the airstrike (his own Hero Bomb looks): the mark on the enemy, the area on its tile, the burst when it lands
        case 'airShot': {
          // a guided missile on every enemy, missile k landing at fall + offs[k] (the sim's salvo plan, airOffsets); its mark
          // and its ground square (counting down to the hit, gone with it) ride on the enemy
          const fall = Number(d.fall) || 0, offs = Array.isArray(d.offs) ? d.offs : null;
          // the first wave of a leap's (or the entrance's) airstrike: his targets are picked — the mark sting and the
          // lock-on, once (audio.js playSteamKnight 'mark' / 'lockOn')
          if (markDue.delete(id)) { sound('mark'); sound('lockOn'); }
          // (each missile flies from where he is in the sky as it launches, `ox, oy`: his flight from where he leapt to where
          // he lands; without them the whole wave from x, y)
          const origin = Number.isFinite(x) && Number.isFinite(y) ? fanOrigin(x, y) : null;
          const ox = Array.isArray(d.ox) ? d.ox : null, oy = Array.isArray(d.oy) ? d.oy : null;
          (Array.isArray(d.targets) ? d.targets : []).forEach((t, i) => {
            const tv = views.get(t), land = fall + (offs ? Number(offs[i]) || 0 : i * (Number(d.gap) || 0));
            if (!tv) return;
            const from = ox && oy && Number.isFinite(ox[i]) && Number.isFinite(oy[i]) ? fanOrigin(ox[i], oy[i]) : origin;
            const markerKey = resolveFx('stmkgt_skill_02_marker_01', tv);
            mark(`s${t}`, markerKey, tv, land);
            // the sway's phase: spread over the wave's missiles so they do not sway in step
            queueBomb(land, tv.x, tv.y, tv, (i * 2.4 + (Number(d.shot) || 0)) % (2 * Math.PI), t, d.look ?? null, d.fx ?? null, from);
            shrinkTile('stmkgt_skill_02_range_01', tv, tv.x, tv.y, land, t);
          });
          break;
        }
        case 'airHit':
          // the missile's own hit (enemy_emppnt_attack_01_hit) and sound, at most one sound each 0.1 s; no camera shake
          // (the user, 2026-11-27: "it shouldn't shake the screen")
          landed(d.target);
          // (the panel's pick, by default the missile's own hit — blastAt)
          blastAt(d.blast, SK_MISSILE_BLAST, x, y, d.target != null ? views.get(d.target) : null);
          blastRing(x, y, d.r, ORANGE);
          if (shellT - airAt > 0.1) { airAt = shellT; sound('airHit'); }
          break;
        case 'bunkerEnd':
          // the pile bunker or Zantetsuken is over (ON_CAST_END): its loops stop with their fade, and the marker
          stopHeld(id);
          douse(id);
          { const m = marks.get(id); if (m) { try { m.stop?.(); } catch { /* gone */ } marks.delete(id); } }
          break;
        case 'leapUp': {
          sound('takeoff');
          // an airstrike leap picks its targets in the air (its first airShot); the artillery leap's opening has its own
          // mark sound (audio.js 'arty')
          if (id != null && d.ranged === 'air') markDue.add(id); else markDue.delete(id);
          if (v) v.skUp = true;     // in the air: the stand-in plays no Boost_A until he lands (stepBoost)
          // a reward leap (Dev 87's piece 5: `reward` true at ≥ 90 %; `why` 'need' | 'breach' | 'full'): the crest marks his landing
          if (v) v.skReward = d.reward === true || d.why === 'full';
          // the official HeroBomb window (slot 2 of his record): FlyToMoon's start effects now, DownToTile's end at its end
          const ok = !!(v && wiring.enemyCast?.(v, 2, 1.2));
          leapOk.set(id, ok);
          if (!ok) {
            const a = official('stmkgt_skill_02_begin_01', x, y), b = official('stmkgt_skill_02_begin_02', x, y);
            if (!a && !b) fx.ring(x, y, 0, 0.2, 1.8, ORANGE, 0.5, 'shock');
          }
          break;
        }
        // `pileStance` (combat flow v2, Dev 87's piece 4): the Pile Driver's quick draw — the contract's rename of the
        // Zantetsuken's `stance`, which the boost's charge keeps; the same official cast loops, no thrusters (no `boostIn`)
        case 'pileStance':
        case 'stance': {
          sound('stance');
          // the official Zantetsuken (index.json units.enemy_1533_stmkgt.skills.zantetsuken, a MultiMeleeAttack): its
          // ON_CAST_START loops start_01 (steam) / start_02 (the pile's glow: weapon_glow_01 on the bone Weapon_Hc, lit 1 s
          // in, flaring at 2.2 s, over a 7.3 s clip — the 5 s charge and the thrust) now, until ON_CAST_END (bunkerEnd);
          // start_03 (ON_SPELL_ON) and the exhaust steam (ON_SPELL_END) come with the strike (spell).
          // The Pile Driver's quick draw starts his clip `from` s in (Dev 87: the sim's pileDrawFrom, `windup` = 5 − from):
          // the loops start as far into their own timelines, so the glow is lit at the draw and flares with his skeleton
          // (they used to start at their frame 0, every beat `from` s late). The boost's `stance` keeps 0.
          stopHeld(id);
          douse(id);
          const from = d.kind === 'pileStance' && Number(d.from) > 0 ? Number(d.from) : 0;
          // (Dev 87's `drawScale`: the draw sped up by his attack speed — the loops keep pace with his clip)
          const drawScale = d.kind === 'pileStance' && Number(d.drawScale) > 1 ? Number(d.drawScale) : 1;
          if (!holdOn(id, v, ['stmkgt_skill_01_start_01', 'stmkgt_skill_01_start_02'], from, drawScale)) {
            const got = ['start_01', 'start_02'].map((n) => official(`stmkgt_skill_01_${n}`, x, y));
            if (!got.some(Boolean)) fx.ring(x, y, 0, 0.2, 1.2, HOT, 0.4, 'shock');
          }
          // the charge before a boost: his thrusters light JET_LIT s ahead of it (frame)
          if (v && d.boostIn > 0) jets.set(id, { v, dr: Number(d.dr) || 0, dc: Number(d.dc) || 0, wait: d.boostIn - JET_LIT, hs: null });
          break;
        }
        // His first defeat (Dev 87, the user's revive rule): `reborn` { dur } — he lies in the official revive clip
        // Die_A (8 s, the revive's own length) until `form2` { inv }, then stands in his second form: the _B clip set,
        // Die_B his real death (render/units.js skFormKind / FORMS sk…2). His charge's loops and jets end with it.
        case 'reborn':
          stopHeld(id);
          douse(id);
          if (v) { v._skReborn = true; v.setForm?.('skReborn', { dur: Number(d.dur) || 0 }); }
          break;
        case 'form2':
          if (v) { v._skReborn = false; v._skForm2 = true; v.setForm?.(null); }
          break;
        case 'zanHold':
          sound('hold');
          break;
        case 'trail':
          if (v) v._skTrailOn = !!d.on;
          break;
        case 'dashTurn': {
          const j = id != null ? jets.get(id) : null;
          if (j) {
            j.dr = Number(d.dr) || 0;
            j.dc = Number(d.dc) || 0;
          }
          break;
        }
        case 'dashStart': {
          sound('dash');
          // the official leap marker (stmkgt_skill_02_marker_01, the HeroBomb's mark on its target) on the enemy he boosts at,
          // until the impact
          const tv = d.target != null ? views.get(d.target) : null;
          const markerKey = resolveFx('stmkgt_skill_02_marker_01', tv);
          if (tv && has(markerKey)) { const h = wiring.playOn?.(markerKey, tv, { loop: true }); if (h) marks.set(id, h); }
          else if (tv) fx.ring(tv.x, tv.y, 0, 0.45, 0.15, HOT, 0.6, 'ring');
          // the propulsion (the user, 2026-11-24: "the steam ... blast out behind his back and legs as he's boosting"): his
          // thrusters, burning since the charge's end (lit at full here if they were not), and one ground blast (the
          // take-off's skill_02_begin_02) where he sets off. The pile's glow is the charge's own, still on it
          if (v) wiring.playOn?.('stmkgt_skill_02_begin_02', v, { important: true });
          if (v && id != null) {
            const j = jets.get(id) || { v, dr: Number(d.dr) || 0, dc: Number(d.dc) || 0, wait: 0, hs: null };
            j.wait = 0;
            j.puffIn = 0;   // boosting from now on: the steam behind him (frame)
            jets.set(id, j);
            ignite(j, JET_LIT);
            for (const k of EXHAUST) wiring.playOn?.(k, v, { important: true, skip: EXHAUST_SKIP });
          }
          break;
        }
        case 'zanHit': {
          // the standing Zantetsuken's strike: its spell rows on him and its official hit on the target. No camera shake:
          // the client gives this skill none (the user, 2026-11-24: "his zantetsuken ... doing the screenshake, which I
          // dont think it should happen")
          // (one zanHit per enemy hit, all in one frame: one sound)
          if (zanAt !== clock) { zanAt = clock; sound('zanHit'); }
          spell(id, v);
          const tv = d.target != null ? views.get(d.target) : null;
          if (!(tv && has(resolveFx('stmkgt_skill_01_hit_01', v)) && wiring.playOn?.('stmkgt_skill_01_hit_01', tv, { by: v })) && !official('stmkgt_skill_01_hit_01', x, y, {}, v)) {
            if (!official('enemy_emppnt_attack_01_hit', x, y)) {
              const p = proj(x, y, 0.45);
              fx.burst(p.x, p.y, p.s, 10, HOT, { speed: 3.2, life: 0.4, size: 0.5 });
            }
          }
          break;
        }
        case 'retarget': {
          // the boost's target is gone: the marker moves to the next one
          const old = marks.get(id);
          if (old) { try { old.stop?.(); } catch { /* gone */ } marks.delete(id); }
          const tv = d.target != null ? views.get(d.target) : null;
          const markerKey = resolveFx('stmkgt_skill_02_marker_01', tv);
          const h = tv && has(markerKey) ? wiring.playOn?.(markerKey, tv, { loop: true }) : null;
          if (h) marks.set(id, h);
          break;
        }
        case 'drag':   // he runs into a normal enemy and takes it along
          sound('shove');
          break;
        case 'dragHit': {
          // the boost's blow on one he dragged: the target's own hit effect (the blow's sound is the impact's)
          const tv = d.target != null ? views.get(d.target) : null;
          if (!(tv && has(resolveFx('stmkgt_skill_01_hit_01', v)) && wiring.playOn?.('stmkgt_skill_01_hit_01', tv, { by: v })) && !official('stmkgt_skill_01_hit_01', x, y, {}, v)) {
            if (!official('enemy_emppnt_attack_01_hit', x, y)) {
              const p = proj(x, y, 0.45);
              fx.burst(p.x, p.y, p.s, 8, HOT, { speed: 2.8, life: 0.35, size: 0.45 });
            }
          }
          break;
        }
        case 'shove': {
          sound('shove');
          const tv = d.target != null ? views.get(d.target) : null;
          const ok = tv && has(resolveFx('stmkgt_attack_hit_01', v)) && wiring.playOn?.('stmkgt_attack_hit_01', tv, { by: v });
          if (!ok && !official('stmkgt_attack_hit_01', x, y, {}, v)) {
            const p = proj(x, y, 0.4);
            fx.burst(p.x, p.y, p.s, 8, HOT, { speed: 2.6, life: 0.35, size: 0.4 });
          }
          break;
        }
        case 'impact': {
          sound('impact');
          douse(id);
          spell(id, v);
          { const m = marks.get(id); if (m) { try { m.stop?.(); } catch { /* gone */ } marks.delete(id); } }
          // the official hit effects on the target's own hit point, plus the ground twin under him (the blow is the big one)
          const tv = d.target != null ? views.get(d.target) : null;
          const a = tv && has(resolveFx('stmkgt_skill_01_hit_01', v)) ? !!wiring.playOn?.('stmkgt_skill_01_hit_01', tv, { by: v }) : official('stmkgt_skill_01_hit_01', x, y, {}, v);
          const b = official('stmkgt_attack_hit_01', x, y, {}, v);
          // weight (the user, 2026-11-24: "the impact needs more oomph"): the leap's bomb hit and the revive burst layered
          // in at the contact, cut short, and a camera shake that grows with the tiles boosted
          brief('stmkgt_skill_02_hit_01', x, y, 0.8);
          shake?.(Math.min(0.3, 0.14 + (Number(d.tiles) || 0) * 0.025), 0.45);
          if (!a && !b) {
            const p = proj(x, y, 0.5);
            fx.particle('glow', p.x, p.y, { tint: WHITE, life: 0.14, s0: (p.s / 128) * 0.5, s1: (p.s / 128) * 1.3, a0: 0.9, a1: 0 });
            fx.ring(x, y, 0, 0.2, 3.2, WHITE, 0.5, 'shock');
            fx.burst(p.x, p.y, p.s, 20, HOT, { speed: 3.4, life: 0.55, size: 0.5, g: 0.8 });
          }
          break;
        }
        default: break;
      }
    },

    /** Every frame (battle seconds): the boost's steam jets, the held steam loop while he stands, and the cuts. */
    frame(dt) {
      const step = Number(dt) > 0 ? Number(dt) : 0;
      clock++;
      // his death ends the Boost's steam loop: the sim holds it for his whole life and sends no stop for it
      for (const [id, h] of steam) {
        const view = views.get(id);
        if (view && !view.destroyed && view.alive !== false) continue;
        try { h.stop?.(); } catch { /* gone */ }
        steam.delete(id);
      }
      stepBoost(step);
      stepParts(step);
      stepCrests();
      stepWarm(step);
      stepGlow();
      for (const j of jets.values()) {
        if (!j.hs && (j.wait -= step) <= 0) ignite(j);
        // he turned left / right while they burn (the charge facing his target, the held charge his nearest leader): his
        // model only faces left or right, so the jets flip with him, lit at full (the user, 2026-11-29: "the thrusters can
        // kept as is unless he flips direction")
        if (j.hs && j.dc && j.v && !j.v.destroyed && j.face != null && faceOf(j.v) != null && faceOf(j.v) !== j.face) {
          for (const h of j.hs) { try { h.stop?.(); } catch { /* gone */ } }
          j.hs = null;
          j.dc = -j.dc;
          ignite(j, JET_LIT);
        }
        if (j.puffIn != null && step > 0 && (j.puffIn -= step) <= 0) { j.puffIn += PUFF_EVERY; puff(j); }
      }
      for (let i = puffs.length - 1; i >= 0; i--) {
        if ((puffs[i].left -= step) > 0) continue;
        try { puffs[i].h.stop?.(); } catch { /* gone */ }
        puffs.splice(i, 1);
      }
      // the shells' marks: each until its last shell comes down
      shellT += step;
      for (let i = drops.length - 1; i >= 0; i--) {
        if (shellT < drops[i].at) continue;
        const d = drops.splice(i, 1)[0];
        if (d.bomb) bomb(d); else if (d.ap) apDrop(d); else drop(d);
      }
      // a missile body whose effect ended without its last frame (killed, the tier cut it) goes with its time
      stepFlights();
      for (const b of bodies) if (shellT >= b.until) dropBody(b);
      for (const [k, m] of shellMarks) {
        if (shellT < m.until) continue;
        for (const h of m.hs) { try { h.stop?.(); } catch { /* gone */ } }
        shellMarks.delete(k);
      }
      for (const [k, sq] of squares) if (shellT >= sq.end + 0.1) squares.delete(k);
    },

    /** A new battle or the prep board: every handle stopped, every map emptied (a knight of the next battle may get
     * the same id). */
    clear() {
      for (const m of [marks, steam]) for (const h of m.values()) { try { h.stop?.(); } catch { /* gone */ } }
      for (const id of [...held.keys()]) stopHeld(id);
      for (const id of [...jets.keys()]) douse(id);
      for (const p of puffs.splice(0)) { try { p.h.stop?.(); } catch { /* gone */ } }
      for (const m of shellMarks.values()) for (const h of m.hs) { try { h.stop?.(); } catch { /* gone */ } }
      shellMarks.clear(); squares.clear(); rangeAt.clear(); drops.length = 0;
      for (const b of [...bodies]) dropBody(b);
      flights.clear();
      steam.clear(); leapOk.clear(); marks.clear();
      boostWait.clear(); boostPuff.clear(); pressVents.clear(); simBoost = false; landTrims.length = 0;
      for (const p of parts.splice(0)) stopPart(p);
      if (warmFx) { for (const h of warmFx.hs) { try { h.stop?.(); } catch { /* gone */ } } warmFx = null; }
      heldOff.clear(); pre = null; preTried = false;   // (a battle's views, the pre-built one too, go with the field: render/app.js clearViews)
      fallMarks.clear(); crestFalls.clear(); crestWatch.clear(); crestHold.clear();
    },
  };
}
