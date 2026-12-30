// render/units.js — per-unit views for battle units and prep pieces (DESIGN §9).
//
// UnitView = shadow sprite (shadow layer) + body container (depth-sorted unit layer: elite aura, Spine actor or
// the avatar-in-rarity-diamond fallback) + HUD container (bar layer: HP bar with delayed "ghost" damage, SP bar
// with ready glow / draining skill bar — an ammo skill's segmented magazine, with its count under it when 设置「弹药数量」
// is on (PR #552) —, tier chip, status icons, blocked marker). The fallback shows at once and
// cross-fades to the Spine model when it has loaded (the game never blocks on Spine); an optional local-client model
// (assets.js spineEntry `fallback`, DESIGN §13: 灼热源石虫 / 炽焰源石虫) falls back to the web model first; that web alias
// (the plain 源石虫) is drawn tinted toward the slug's own colours (ALIAS_TINT). A model that failed or timed out is
// loaded again after SPINE_RETRY_MS (bounded), and `retryAssets()` re-resolves a view's picture and model when the
// asset manifest arrives after the view was built or the tab is shown again (render/app.js; public issue #8 item 5:
// after a reload whose manifest was slow or failed, every operator stayed the image-less placeholder for good) — and
// whenever the manifest changes under a view that is already drawn (a room's cosmetic plugins arriving after the board
// was built — a reconnect, a spectator joining a match —, a personal plugin switched during a match, a plugin file that
// failed and fell back: DESIGN §32 P1a): a picture or model other than the one the manifest names now is loaded again
// (the new model replaces the old in place, like a Front ⇄ Back swap); a load begun while the tab was hidden and still
// in flight SPINE_STUCK_MS after it is shown again is started again (assets.js spine.restart: GitHub #68, such a load
// may never settle — its view stayed the placeholder). Every bar is a tinted Texture.WHITE sprite, so HUDs batch into
// few draw calls.
//
// Placement: feet anchored at world (x, y, z); scale = camera px-per-tile at the feet × UNIT.modelScale, so
// chibis shrink with distance like the original. An enemy's model is also scaled by its official prefab factor
// (enemies.json `modelScale`, user playtest #6 item 9: the official battle prefab shrinks e.g. 威龙 to 0.16 / 0.27 of
// the standard size — tools/build-data.mjs MODEL_SCALES; `enemyModelScale`). Operators and summons face their deploy direction `dir`
// (research 09 §1.2, DESIGN §3: UP|RIGHT|DOWN|LEFT, chosen with the direction wheel; UnitInfo / piece `dir`, else
// the legacy `facing` ±1): the Back model for UP (when one exists, research 07 §5.5), the Front model for RIGHT and
// DOWN, mirrored for LEFT; the orange ground wedge "›" of prep board pieces points along `dir` (rotated on the ground
// plane). `setDir(dir)` re-orients a live view (swapping Front ⇄ Back without a fallback flash). Enemies flip by the
// sign of their horizontal velocity (with hysteresis). A dead or knocked-out operator facing UP falls and lies with its
// Front model — 131 of the 135 Back skeletons have no Die clip (GitHub issue #25: the Back model went on with its
// attack loop under the redeploy ring) — and stands up again with the Back model (`_wantsBack`, `_syncModel`).
//
// Knocked-out operators (user playtest #4 item 9, b.snap `down`): `setDown([id, respawnAt, respawnTime, state, row,
// col])` keeps a dead operator on the tile it lies on (row / col: where it fell, or its home — sim Battle._layBody,
// player report F5 after 0.1.0) in its knocked-down pose — the Spine Die clip played once and held on its last
// frame (the collapsed / kneeling pose with closed eyes; the Front model's for one facing UP unless its Back skeleton has its own Die clip, see above), slightly
// greyed — with a redeploy ring above its head:
// a dark disc, a mint arc filling as the respawn timer runs and the seconds left; once the timer is done and it still
// waits, a full amber ring with "DP" (not enough DP) or a red ring with "!" (its tile is taken). `onDeploy` (the
// redeploy) plays the deploy clip and restores the normal look; `setDown(null)` on a dead view lets it fade out.
// An operator that enters a battle already knocked out (联防, user playtest #5 item 2: sim 'die' reason 'forcedExit')
// goes down with `die(true)`: straight to the held end of the clip, no fall.
// Prep landings (PR #416 by @Cromemadnd): `land()` plays a prep piece's deploy clip (Start) again with its landing sound
// — the round start's replay of the own board (render/app.js replayDeploys), a purchase, a move onto or across the board.
// One landing, one sound: a piece whose Start still plays (on its model, owed to a model still loading, or cued less than
// a clip ago) keeps it and sounds nothing more, and only an idle prep piece is ever pulled into it — never a battle unit
// or one in an attack, skill, death or form clip. The sound is `ctx.audio.deployCue` (public/js/audio.js: the unit's own
// battle deploy sound through the SFX volume and mute, in landing voices of its own that hand the oldest one's voice to
// the newest instead of dropping it); `onDeploy` itself — the sim's 'deploy' events — stays silent:
// audio.handleBattleEvents sounds those.
// Enemy modes (the `form` of a sim fx — shared/protocol.js fxForm — → `setForm(form, fx)`): 掠海漂移体 dropping to 爬行模式
// (user playtest #5 item 1) plays its skeleton's 'Change' clip once, then the crawl set (*_02); 暴鸰 flies on without its
// bomb (*_2) after the drop (feedback D4); 转译基底's forms, the 逐火 embers, 再生's puppet, the leaders' 重生 and 守墓石像
// likewise (user report after 0.1.0) — FORMS; an operator's form is a 傀儡师's 替身 (GitHub issue #44). A view built later
// (`info.form` = UnitInfo `form`, the sim's current form, through render/app.js renderInfo) starts in the mode; a dead
// view keeps the form it died in (`_dieForm`) for a model built while it lies down.
// Element gauges (b.snap `elem` → sample `el` / `elFill` / `elUntil` / `elDur`): (fork) the client's own gauge (EP_GAUGE,
// prefabs enemy_ep_slider / char_ep_slider in arts/ui/[uc]battlecommon, logic UIFollowEpSlider / UIHudUnitEpSlider) under
// the unit's feet, where the client's HUD root sits (UIUnitHUD follows Unit.uiPoint with Unit.hudOffset = Vector2.zero;
// no unit prefab sets a UI mount point): a ring in the element's colour whose white arc is the remaining 元素值 (1 − fill),
// running clockwise from 12 o'clock; operators carry the element's icon in it and a fading trail of the last drop. During a
// 爆发冷却 the arc refills over the cooldown at half opacity (SetSliderInRecovery: GUIUtils.SetAlpha 0.5, the trail hidden);
// an enemy's burst flashes a ring (SetEpBreakAnimation), an operator's every element hit pulses (SetEpHitAnimation). Our
// HP / SP bars stay over the head. The art is manifest battleUi/slider_ep_* / sprite_ep_*; until it has loaded the gauge is
// the hudRings element disc with a white arc (the same layout). Built on first use and hidden when idle.
//
// ItemView renders hand items as a floating icon plate; DeviceView renders battle devices (crates) as 3D boxes
// with an HP bar once damaged.
//
// Cost control (low-end devices): a unit whose body is outside the viewport (`ctx.viewport()`, with a margin) is not
// animated or drawn at all (its clock catches up, ≤ 0.5 s, when it comes back); `opts.lod: 'idle'` (the enemy preview
// pen) plays idle loops only. (fork, 2026-12-12) Every other unit animates every frame: the field view skins and draws
// the skeletons on the GPU (`ctx.spineGpu`, render/spinegpu.js; pixi-spine's CPU meshes without WebGL2), and the impostor
// atlas that drew crowds as cached images refreshed every k-th frame is gone (crew-docs/combat-render-gpu/report.md).
// A skeleton's clips are still measured once, a few frames after the model loads (spine.js clipBounds): the crossfade
// guard's bounds.
//
// Picking is by tile (render/pick.js, user playtest #4 item 1): views carry no hit shapes; `bounds()` is the drawn body's
// screen rect for tooltips and overlays (view.pieceScreenRect). A dragged (lifted) item plate is drawn centred on its
// ground point, i.e. on the pointer (render/app.js).

import { progressLabel } from '../itemProgress.js';
import { needNow } from '../loadLater.js';
import { MoteRing } from './motes.js';
import { UF, ANIM } from '../../../shared/constants.js';
import { SpineActor } from './spine.js';
import { ensureEmpireClips } from './steamKnightClips.js';
import { steamKnightGauge, gaugeEvent } from './steamKnightGauge.js';
import { skillAttackMode } from './skillAttack.js';
import { ATTACK_CLIPS } from './vfx/wiring.js';
import { MANIFOLD, isManifold, manifoldCopyForm, manifoldAttackForm } from './manifold.js';
import { diamondTexture, shadowTexture, fxAtlas, tierChip, statusTexture, itemTexture, cursedFlameTexture, hudRings, ringArc, downLabel, uiArtTexture, CHARGE_LABEL_STYLE, HUD_DISC, RING_ARC, epRadial, EP_RADIAL_SCALE } from './textures.js';
import { COLORS, TIER_COLORS, ENEMY_FRAME, UNIT, PROJ, statusIconKey, statusIconSuppressed, statusValueLabel } from './style.js';
import { drawCrate, rowDepthKey, ROW_KEY, deviceBoxOf, DEVICE_BOX } from './tiles.js';
import { startAtkInterval, nextAtkInterval, clampAtkInterval } from './attackRate.js';
import { hitRectAt } from './pick.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const DIRS = ['UP', 'RIGHT', 'DOWN', 'LEFT'];
/** Deploy direction of an ally from a UnitInfo / piece: `dir` (any case), else the legacy `facing` sign. */
export function unitDir(info) {
  const d = typeof info?.dir === 'string' ? info.dir.toUpperCase() : null;
  if (d && DIRS.includes(d)) return d;
  return info?.facing === -1 ? 'LEFT' : 'RIGHT';
}
/**
 * Official size factor of an enemy's model (enemies.json `modelScale`: its battle prefab's scale / the standard 0.27;
 * 1 when absent or unusable) — applied on top of UNIT.modelScale to the skeleton and to the head (bar) height.
 */
/**
 * (fork) The Steam Knight slice's "Armor of the Empire" look (the user, 2026-11-27; sandbox panel `sk-look=empire`): his
 * own skeleton drawn with enemy_10027_vtsk's texture — a reskin of him, 41 of his 42 atlas regions under the same names;
 * his Eye, which it lacks, sits on a transparent corner (hidden). The three files (`<his name>_empire.skel` / `.atlas` /
 * `.png`) are in his private art folder beside his own; the reskin's page is premultiplied (its atlas `pma: true`).
 */
const SK_EMPIRE = new WeakMap();
function steamKnightEmpire(e) {
  let out = SK_EMPIRE.get(e);
  if (!out) {
    const swap = (u) => String(u).replace(/enemy_1533_stmkgt\.(skel|atlas|png)$/, 'enemy_1533_stmkgt_empire.$1');
    // (its fallback stays his own entry's: naming his own model there would read as "no change" to retryAssets)
    out = { ...e, skel: swap(e.skel), atlas: e.atlas ? swap(e.atlas) : e.atlas, textures: (e.textures || []).map(swap), pma: true };
    SK_EMPIRE.set(e, out);
  }
  return out;
}

export function enemyModelScale(rec) {
  const k = Number(rec && rec.modelScale);
  return Number.isFinite(k) && k > 0.05 && k < 20 ? k : 1;
}
/**
 * Vertical stretch of an enemy's model on top of `enemyModelScale` (enemies.json `modelScaleY`, the official battle
 * prefab's `Graphic` scale sy ÷ sx; 1 when absent or unusable). `modelScale` only carries the horizontal product of
 * Graphic / FaceSwitcher / Spine, so a model whose prefab has a non-uniform scale is drawn too short without this.
 * Two enemies have one — 帝国炮火先兆者 and 帝国炮火中枢先兆者 at 1.263 (Graphic (0.19, 0.24, 0.24): the official draws
 * them 26 % taller than their width implies); a sweep of all 242 readable enemy prefabs found no other
 * (tools/local-extract/enemy_model_offsets.py, docs/research/12 §3.1; PR #211 by @xcdoge).
 */
export function enemyModelScaleY(rec) {
  const k = Number(rec && rec.modelScaleY);
  return Number.isFinite(k) && k > 0.2 && k < 5 ? k : 1;
}
/**
 * Expiration-specific death clips played when a unit leaves via `reason === 'expired'`
 * [src: CN btl_pfb_tokens_0 token_10040_siege2_vlion; siege2_s_3[die] Die_2].
 */
export const EXPIRE_DIE_CLIPS = Object.freeze({ token_10040_siege2_vlion: 'Die_2' });

/**
 * Seconds of the death clip of a manifest Spine entry (`anims.die`, else a 'Die' clip, as SpineActor.dieClip; its
 * `animations` duration), 0 when it has none — 131 of the 135 operator Back models (GitHub issue #25).
 */
export function dieClipDur(entry, clip = null) {
  const durs = entry && entry.animations && typeof entry.animations === 'object' ? entry.animations : null;
  if (!durs) return 0;
  const fallback = (entry.anims && typeof entry.anims.die === 'string' && entry.anims.die) || 'Die';
  const name = typeof clip === 'string' && Object.hasOwn(durs, clip) ? clip : fallback;
  const d = Object.hasOwn(durs, name) ? Number(durs[name]) : NaN;
  return Number.isFinite(d) && d > 0 ? d : 0;
}
/**
 * render/app.js syncBattle's step for one view and its interpolated sample `s` at render time `t`: a living view (or a
 * device) takes the whole sample; a dying one only the position — its DIE window in the snapshots; one shown alive
 * again (redeployed without an event) stands up first.
 */
export function syncView(v, s, t) {
  if (v.alive || v.info?.kind === 'device') v.sync(s, t);
  else if (v.dying > 0) { if (typeof v.followSample === 'function') v.followSample(s, t); else { v.x = s.x; v.y = s.y; } }
  else if (s.anim !== ANIM.DIE && s.hp > 0) { v.revive?.(); v.sync(s, t); }
}
/** World step (x = col, y = row) of a direction. */
export const DIR_STEP = Object.freeze({ UP: [0, 1], RIGHT: [1, 0], DOWN: [0, -1], LEFT: [-1, 0] });
const nowMs = () => (globalThis.performance ? globalThis.performance.now() : Date.now());
/** Units with no art in the game data drawn as an ice diamond: 圣聆初雪 S2's frozen protection point (保护目标（冻结状态）, PRTS
 *  无头像; data/assets.json has no avatar or model for it, so the token fallback showed 圣聆初雪's own face) — the marker of a
 *  frozen gate. */
const ICE_TOKENS = new Set(['token_10058_sbell2_icetgt']);
/**
 * Units that never show an HP bar: 琳琅诗怀雅's 香槟炸弹 — PRTS 香槟炸弹 备注 "即使自身生命值未满，模型下方也不会显示生命值槽"
 * (the owner's report of 2026-10-08, 「香槟会掉血，会被治疗」: the bar showed every change). Only the bar: its HP, the
 * damage it takes (活性源石 hurts what stands on it) and healing are unchanged — no source makes it invulnerable.
 */
const NO_HP_BAR = new Set(['token_10031_swire2_gdtrap']);
const ICE_FRAME = 0x9fe6ff;
/** How long a view waits for its avatar before showing the image-less placeholder diamond. */
const PIC_WAIT_MS = 400;
/**
 * Waits (ms, real time) before a view loads its Spine model again after the load failed or timed out (assets.js, 20 s)
 * — bounded: after the last one the view keeps its diamond until `retryAssets` (a manifest that arrived late, the tab
 * shown again). Counted from the failure; a hidden tab runs no frames, so nothing is retried while hidden.
 */
export const SPINE_RETRY_MS = Object.freeze([2000, 6000, 15000, 30000]);
/**
 * A Spine load begun while the tab was hidden and still in flight this long (ms, real time) after the tab is shown again
 * is started again (`retryAssets` arms it, `update` fires it; GitHub #68: such a load — a request the hidden tab left
 * hanging — may never settle, and the view stayed the placeholder). A load that finishes within it is never doubled.
 * [ASSUMED] the length: a healthy load finishes within a few seconds once the tab is visible.
 */
export const SPINE_STUCK_MS = 5000;
/**
 * Seconds a prep landing (UnitView.land) counts as playing when the model's Start clip length is unknown (no manifest entry
 * yet): the operators' Start clips run 0.77–1.2 s, most of them 1 s (data/assets.json). [ASSUMED]
 */
export const START_CLIP_FALLBACK = 1;

/** Heights above this count as standing on a raised top (bench pads are the lowest raised tiles, 0.16). */
const RAISED_Z = 0.12;
/**
 * (fork, 2026-11-14) Flying heights, in tiles = Unity world units (our camera is the official one: projection.js; the
 * official high ground is 0.4, `Torappu.Battle.Defaults.HIGHLAND_HEIGHT`). Audit and sources:
 * docs/research/12-flying-visuals-official.md §7.
 *
 * - **A flyer** (enemy, or the enemy-model summon 炎佑) hovers its own prefab height, `flyHeightOf(record)`: enemies.json /
 *   tokens.json `flyHeight` = the prefab root's serialized `Enemy._height`, which the auto-chess spawn hands to
 *   `Enemy.OnInit` as the start height (tools/build-data.mjs FLY_HEIGHTS: 1.2 for most drones, 1.0, 0.8, 1.5). It starts
 *   at that height (the client spawns it there) — an enemy flyer above the road (z 0) whatever tile it crosses (GitHub
 *   #277), its shadow on the tile under it.
 * - **An operator in 起飞** (UF.LIFTOFF) rises to its own take-off height, `TAKEOFF[charId]`, linearly over the official
 *   tween time (battle seconds; `ModifyGraphicHolderHeight` → `Unit.SetGraphicHolderHeightOffset` →
 *   `BattleController.StartBattleTween`, whose tween has no ease set and lerps: `BattleTweenMgr.Tween.Tick` null
 *   `m_easeFunc` → `TSMath.Lerp`, GameAssembly.dll 0x19DA99A), and lands back the same way.
 * - FLY_HOVER is the old flat lift (PR #211: research 12 read the client's 0.35 `CharacterAnimator._flyHitOffset` — a
 *   `[SerializeField]` offset of each face's **hit point**, not of the body — as the lift, ÷ 0.27). It stays only for
 *   units with no official height read yet: the four boss parts whose prefab says 0 (build-data FLY_HEIGHTS) and an
 *   operator in 起飞 missing from TAKEOFF.
 *
 * The HP bar, damage numbers, projectile hits and skill rings ride the body (`hover`); range highlights are tiles.
 */
export const FLY_HOVER = 1.3;
/** A flyer's official height (its data record's `flyHeight`), else the old FLY_HOVER. */
export function flyHeightOf(rec) {
  const h = Number(rec && rec.flyHeight);
  return rec && rec.flyHeight != null && Number.isFinite(h) && h >= 0 ? h : FLY_HOVER;
}
/**
 * Official 起飞 heights by charId (tiles) and their tween times (battle seconds; per skill index where they differ):
 * `h` the height, `up` / `down` the rise / landing times, `born` the first rise after deployment with its `bornDelay`.
 * - 蒂比 char_4191_tippi: 0.8 while S1 / S2 runs (skill_table skchr_tippi_1 / _2 `attack@height_offset`, read by
 *   buff_template_data tippi_height_ctrl[tween]), rising and landing over 0.8333 s (charpack char_4191_tippi
 *   Modes/S1_TakeOff, S1_Landing, S2_TakeOff, S2_Landing: tippi_height_ctrl[tween] `height_duration`).
 * - 司霆惊蛰 char_1043_leizi2: 0.4 while no skill runs (charpack char_1043_leizi2 Talents leizi2_t_0 `height_offset`,
 *   applied by leizi2_t_0[height] when its 0.2 s buff ends — buff_template_data leizi2_t_0 `lifeTime` — over 0.8 s);
 *   lands as a skill starts over 0.1667 / 0.1333 / 0.1667 s (Modes/S1–S3_Landing leizi2_height_ctrl_s1–s3[tween]) and
 *   takes off again after it over 0.3 / 0.2667 / 0.2667 s (Modes/S1–S3_TakeOff leizi2_height_ctrl[tween]).
 * - 凯尔希·思衡托 char_1052_kalts2: 0 — her talent's 起飞 changes only her block mode (kalts2_t_1 ChangeCharBlockMode);
 *   no buff of hers and nothing in her prefab moves her graphic (no ModifyGraphicHolderHeight).
 * - (fork) 予愿安洁莉娜 char_1015_aglna2: 0.8 (her trait aglna2_tr's `height_offset`, which aglna2_height_ctrl[tween] and
 *   aglna2_s_2[chant_end] read). S1 / S3 rise in their take-off modes over 0.8333 s (charpack Modes/S1_TakeOff,
 *   S3_TakeOff: aglna2_height_ctrl[tween] `height_duration`); S2 has no take-off mode: it stays down through its chant
 *   (the cast's 'takeoff' fx `land: true`) and rises with the chant's closing Skill_2_Begin over 1 s
 *   (aglna2_s_2[chant_end] `height_duration`; the kit's 'aglna2Chant' fx `land: false`). Every
 *   landing mode (Modes/S1–S3_Landing) drops to 0 over 0.8333 s from the landing's start — the kit's 'aglna2Landing' fx
 *   with `land` (UnitView.liftLand), not the end of the sim's 起飞. While S3 runs, aglna2_s_3[mode] sets 0.4 at once on a
 *   HIGHLAND tile (CheckHeightTypeOfRootTile; the buff has no `height_duration`: duration 0), re-checked at each re-deploy
 *   of her S3 move (`high`, by skill index; not while her flight form is on).
 */
export const TAKEOFF = Object.freeze({
  char_4191_tippi: Object.freeze({ h: 0.8, up: [0.8333], down: [0.8333] }),
  char_1043_leizi2: Object.freeze({ h: 0.4, up: [0.3, 0.2667, 0.2667], down: [0.1667, 0.1333, 0.1667], born: 0.8, bornDelay: 0.2 }),
  char_1052_kalts2: Object.freeze({ h: 0 }),
  char_1015_aglna2: Object.freeze({ h: 0.8, up: [0.8333, 1, 0.8333], down: [0.8333], high: [null, null, 0.4] }),
});
/** A take-off time of `tk` for skill index `i` (the first entry when the list has no own one), or null. */
const takeoffTime = (list, i) => (Array.isArray(list) && list.length ? list[Number.isInteger(i) && i >= 0 && i < list.length ? i : 0] : null);
/** Share of the current HP bar a 屏障 of `r` × max HP covers: r / (1 + r) — 100 % → half, 400 % → 80 %, never all of it. */
export const barrierShare = (r) => (r > 0 ? r / (1 + r) : 0);
/**
 * A push / pull slide (推拉, PR #380 by @xcdoge). The sim slides the enemy frame by frame (server/sim/battle/displacement.js:
 * momentum and friction, GitHub #60) and holds it in its 失衡 (UNBALANCE) state (PR #392's idea): a push for the
 * 位移时间 of its 受力等级 (PRTS 游戏数据基础 推力-位移近似对应表: 0.2 … 35/30 game s), a pull for its force window (推与拉:
 * 0.5 / 1 s). Its `displace` fx names where the slide ends and how long it takes; the view slides there under a constant deceleration
 * (UnitView.slideTo) for that same span: the `displace` fx carries it (`dur`, game seconds) and the view divides it by the
 * playback rate (ctx.animRate — 2 game s per real second by default: a 0.8 s push slides 0.4 real s) — it lands as the
 * sim's state ends. v0 = 2D/T, a = v0/T then run the distance in exactly T. DISPLACE_SLIDE (real s per √tile, kept in
 * 0.12–0.45 s) is only the fallback for an fx without `dur` (a recording made before 0.2.2) [ASSUMED].
 */
export const DISPLACE_SLIDE = 0.14;
/**
 * Terrain friction factor of a slide: 1 = normal land, < 1 = slippery (ICE_LAND) slides longer. Every tile of this mode
 * is normal land (its 11 maps have no ice or slime), so it is always 1.
 */
export const SLIDE_FRICTION = 1;
/**
 * Seconds of the death fade that follows the Die clip in `dying` (die(): the clip, then this tail). A flying unit keeps
 * its lift for the whole clip and drops only inside this tail (PR #380: the official client removes its fly offset in
 * `CharacterAnimator.OnFinish`, when the finish state ends — docs/research/14-death-animations.md).
 */
const DIE_FADE_TAIL = 0.55;
/**
 * Game s within which an 'atk' handed out after an enemy's `cast` of a `strike` slot is that cast's attack (UnitView.onCast):
 * the sim sends both in one tick (the cast from the attack's `before` hook, the 'atk' of each target right after), so one
 * render batch hands them out together; the window only covers a batch split by a late frame.
 */
export const STRIKE_WINDOW = 0.25;
/**
 * Longest Die clip a death plays out (s): the longest enemy Die clip of data/assets.json is 盐风主教昆图斯's 7.97 s (234
 * enemy Die clips; the old 1.6 s cap cut 25 of them short — the bosses' most), and the official client plays its clip
 * out (PR #380). It only bounds a view whose data lies.
 */
export const DIE_CLIP_MAX = 8;

/** b.snap `down` entry states (server/sim/constants.js DOWN_STATE). */
export const DOWN_STATE = Object.freeze({ COUNTING: 0, WAIT_DP: 1, WAIT_TILE: 2 });
/** Knocked-down look: model tint and alpha; redeploy ring colours per state; ring size (tiles) and height. */
export const DOWN_LOOK = Object.freeze({
  tint: 0xb4b4b4, alpha: 0.92,
  ring: Object.freeze({ [DOWN_STATE.COUNTING]: 0x4ed8af, [DOWN_STATE.WAIT_DP]: 0xffc600, [DOWN_STATE.WAIT_TILE]: 0xff4b3e }),
  size: 0.42, height: 1.02,
});
/**
 * (fork) Stored skill charges over the head (b.snap `charges`: a skill with maxCharges > 1, at least one stored) — the
 * official auto-skill mark (client UIHudCharSkillMarkPanel `auto_skill_ready`, prefab char_skill_mark_panel in
 * arts/ui/[uc]battlecommon): a 25 % black disc (ui_battle_new/sprite_circle, 36 of the ring's 50) inside a yellow ring
 * (ui_battle_new/sprite_auto) with the count in the same yellow (text_skill_cnt, textures.js CHARGE_LABEL_STYLE), colour
 * (1, 0.851, 0); `digit` is the count's glyph height in ring diameters, centred (measured on a client frame). `size` is the
 * ring's diameter in tiles with its pixel clamp, `gap` the px above the bars / status icons; `spin` (turns per second)
 * and the stand-in drawn while the official art is missing (the redeploy ring's disc and full arc) are [ASSUMED].
 */
export const CHARGE_MARK = Object.freeze({ color: 0xffd900, fill: '#ffd900', size: 0.36, min: 18, max: 40, gap: 2, disc: 36 / 50, discAlpha: 0.251, digit: 0.42, spin: 0.25 });
/**
 * An enemy drawn with another enemy's web model because its own is only in the local client (manifest `spineAliasOf`
 * + `spineLocal`: 灼热 / 炽焰源石虫 → the plain 源石虫's skeleton, feedback D3 after 0.1.0): a multiply tint toward its own
 * lava colours (orange / red-orange), so it reads apart from the plain slug where the local art was not extracted
 * (research 07 §5.6 "a hue shift") [ASSUMED look]. Never on its official (local) model; status tints win over it.
 */
export const ALIAS_TINT = Object.freeze({ enemy_1305_mhslim: 0xffc48a, enemy_1305_mhslim_2: 0xff9070 });
/**
 * (fork) The official element gauge (see header), in the client prefab's own units (a sprite's pixels):
 *   - `tilePx`: prefab units per tile. The client's HUD (panel_hud under orthogonal_root, a Screen Space - Camera canvas
 *     with CanvasScaler 1920 x 1080, match width) draws a unit as screen width / 1920 px; under the official battle
 *     camera (projection.js presetCamera('normal'), left_/right_battle_camera_param) a tile at the field's middle row
 *     (10.5) is 157.2 px of that 1920 px wide screen, so a unit is 1 / 157.2 tile, at any zoom and on any screen
 *     (the client keeps it the same size on every row; here it follows the row's perspective, ±8 % over the field);
 *   - `scale`: ep_slider's localScale; `enemyY` / `charY`: its anchoredPosition, below the HUD root (the unit's feet);
 *   - layers (bottom up), each its sprite at its own size, centred: enemies slider_ep_back_enemy (51), the element's
 *     colour slider_ep_color_enemy (its 27 px disc in a 51 rect), the dark slider_ep_fill_back_enemy (17) and the fill
 *     slider_ep_fill_enemy (12, colour `enemyFill`); operators the hit pulse sprite_ep_hit_spread, slider_ep_back
 *     (alpha `backAlpha`), the colour sprite_ep_color (28), the trail and the fill slider_ep_fill (28; trail alpha
 *     `trailAlpha`) and the element's icon (14);
 *   - `recoverAlpha`: the fill during a 爆发冷却; `hit*`: the operator's hit pulse (EP_ANIM_DURATION 0.3 s, to scale
 *     EP_ANIM_TO_SCALE 1.3, fading); `break*`: the enemy's burst ring (EP_BREAK_ANIM 0.5 s, scale 0.5 → 1.5, its canvas
 *     group fading); `trailSpeed` / `trailMin`: UIFollowSlider's back slider (BACK_FOLLOW_SPEED 5, THRESHOLD 0.02);
 *   - `el`: the prefabs' _elementDatas per ElementType (SANITY 神经, WATER 侵蚀, FIRE 灼燃, DARK 凋亡): the enemy colour and
 *     burst colour, the operator colour and icon; 坏死 (no official element) shows as 凋亡;
 *   - `standIn`: the drawn diameters of the hudRings disc and white arc while the art is missing (prefab units).
 * The tweens' eases are not read from the client [ASSUMED linear].
 */
export const EP_GAUGE = Object.freeze({
  tilePx: 157.2, scale: 1.2, enemyY: 26.5, charY: 25.9, enemyFill: 0xd5d5d5, backAlpha: 0.784, trailAlpha: 0.3, recoverAlpha: 0.5,
  hitS: 0.3, hitTo: 1.3, breakS: 0.5, breakFrom: 0.5, breakTo: 1.5, trailSpeed: 5, trailMin: 0.02,
  el: Object.freeze({
    neural: Object.freeze({ enemy: 0x149882, burst: 0x149882, char: 0x00ffd8, icon: 'sprite_ep_icon' }),
    erosion: Object.freeze({ enemy: 0x266ad0, burst: 0x266ad0, char: 0x3da1ff, icon: 'sprite_ep_water_icon' }),
    burn: Object.freeze({ enemy: 0xe3531a, burst: 0xe3531a, char: 0xff4901, icon: 'sprite_ep_fire_icon' }),
    apoptosis: Object.freeze({ enemy: 0x7c7c7c, burst: 0x1c1c1c, char: 0x474747, icon: 'sprite_ep_dark_icon' }),
    necrosis: Object.freeze({ enemy: 0x7c7c7c, burst: 0x1c1c1c, char: 0x474747, icon: 'sprite_ep_dark_icon' }),
  }),
  standIn: Object.freeze({ enemy: 23, enemyArc: 12, char: 28, charArc: 26 }),
});

/** The share of a model's height a bar is placed above (the head is not the very top of the silhouette). */
export const HEAD_TOP_K = 0.92;
/** (fork) The lowest an enemy's bar sits, tiles: 0.55 over the fork's earlier body, × the size ratio (style.js
 *  CLIENT_MODEL_SIZE; 0.55 with the switch off). */
export const HEAD_TILES_MIN = 0.55 * UNIT.sizeRatio;
/** Enemies whose model is taller than this many tiles keep their bar at the cap — a bar must stay on screen. */
export const HEAD_TILES_CAP = 2.2;
export const HEAD_TILES_CAP_BOSS = 3.2;

/**
 * Tiles above the feet where a unit's HP bar / name tag sits.
 *
 * Operators and tokens are uniform chibis (UNIT.headroom). Enemies vary: with a known model they use **how far the model
 * reaches above its own origin** (spine.js `top` = `bounds.y + bounds.height`, not the box's raw height — a body whose
 * origin sits mid-model, 逐腐兽, would otherwise push its bar ~a tile too high), scaled by the official model factor and
 * the vertical-stretch quirk; without bounds they fall back to the chibi headroom × that factor.
 * @param {{ isEnemy:boolean, isBoss:boolean, spineShown:boolean, bounds?:{y?:number,height?:number}|null, modelK:number, modelKY:number }} o
 * @returns {number} tiles
 */
export function headTilesForUnit(o) {
  const k = (Number.isFinite(o.modelK) ? o.modelK : 1) * (Number.isFinite(o.modelKY) ? o.modelKY : 1);
  if (!o.isEnemy) return UNIT.headroom;
  const cap = o.isBoss ? HEAD_TILES_CAP_BOSS : HEAD_TILES_CAP;
  const b = o.spineShown ? o.bounds : null;
  if (b && Number.isFinite(b.height) && b.height > 20) {
    // how far the box reaches *above the origin*: 猎狗pro −3.7, 大鲍勃 −2.6 (feet-anchored, ≈ height), 逐腐兽 −404.7 of
    // 722.6 and 锏 −798 of 1183 (origin mid-body). Using the raw height there put the bar about a tile too high.
    const top = Number.isFinite(b.y) ? b.y + b.height : b.height;
    return clamp(Math.min(Math.max(top, 20), 900) * UNIT.modelScale * k * HEAD_TOP_K, HEAD_TILES_MIN, cap);
  }
  if (o.isBoss) return HEAD_TILES_CAP;
  if (o.spineShown) return clamp(UNIT.enemyHeadroom * k, HEAD_TILES_MIN, HEAD_TILES_CAP);
  return UNIT.enemyHeadroom;
}
/**
 * The HP-bar readouts under the bars (b.snap `ammo`, `wolves`, `neg`; render/interp.js header):
 *  - AMMO_BAR — the ammo skill's segmented bar replaces the SP bar: a cell per round, `height` of the HP bar's thickness
 *    (the SP bar's is 0.6), cells drawn only while they are at least `minCell` px wide;
 *  - WOLF_PIPS — 伺夜's 狼影 count as `size` (tiles) wide diamonds, clamped to `min`…`max` px, `gap` px apart, `pad` px
 *    below the rows above; a lit diamond is a 狼影 left, a dim one a spent slot (`dim` alpha).
 * [ASSUMED] the look: the count is data (skill_table `attack@trigger_time` 14 for 隐现's S2; the talent text 「至多3只」), the
 * official HUD art of neither is in the game data.
 */
export const AMMO_BAR = Object.freeze({ height: 0.85, minCell: 2 });
export const WOLF_PIPS = Object.freeze({ size: 0.1, min: 5, max: 9, gap: 2, pad: 1.5, dim: 0.25 });
// Typhon Mod V <Sign> 2x4 pips at bottom-left of sprite: Fish's typhon-v/settings.json + ring-only spend (user OK 2026-12-15)
export const SIGN_PIPS = Object.freeze({
  cols: 2, rows: 4, refTilePx: 140,
  pipSize: 10.5, colGap: 3, rowGap: 3,
  fullColor: 0xe6f9ff, fullAlpha: 1,
  emptyColor: 0x737880, emptyAlpha: 0.9,
  outlineColor: 0x0d1014, outlineWidth: 2.2, outlineAlpha: 1,
  backingColor: 0x0d1014, backingAlpha: 0.85, backingPadding: 3.5,
  shadowOffsetY: 2, shadowAlpha: 0.45,
  lockedXColor: 0xffffff, lockedXAlpha: 0.35, lockedXRatio: 0.42,
  ringColor: 0xffffff, ringDuration: 0.42, ringMaxScale: 2.15, ringLineWidth: 2.2, ringAlpha: 0.9,
  gainDuration: 0.24, gainStagger: 0.035,
  dxTiles: (-140 * 0.72 * 0.35 - 13) / 140,
  dyTiles: (-140 * 0.08 + 50) / 140,
});

/**
 * Enemy modes drawn with another clip set of the same skeleton (the `form` of a sim fx — shared/protocol.js fxForm —
 * → UnitView.setForm), per Spine id; the mode's roles override the manifest's (data/assets.json anims), `change` plays
 * once first:
 * - 掠海漂移体 (PRTS: 受晕眩/沉睡/冻结影响后进入爬行模式 — for good) crawls on its *_02 clips after 'Change';
 * - 假想敌：骨刺 (GitHub #296, PR #365): not an fx — its form follows the snapshot's stealth bit (STEALTH_FORMS): the
 *   manifest's *_A (the three-headed snake) while its 隐匿 is on, 'revealed' *_B the moment it is blocked or revealed, *_A
 *   again when the 隐匿 is back; no change clip, a running attack / stun pose carried over (SpineActor.syncFormPose);
 * - 暴鸰 flies on its bomb-less *_2 clips once its one bomb left (the official prefab's mode S1: Move→Move_2, Idle→Idle_2,
 *   Die→Die_2; user feedback after 0.1.0, D4: the bomb used to stay under the drone — no change clip, the drop is its
 *   Attack clip);
 * - 转译基底·α (user report after 0.1.0, #5): its 2 s change clip A_Die_B / _C / _D, then 寻仇者 B_*, 幽灵 C_* (no attack
 *   clip: it never attacks) or 特战术师 D_* — its manifest roles are the original form's A_Idle / A_Move;
 * - 深池逐火战士 / 精锐战士 / 护卫 (#8): knocked out → 'Die' (the 1 s 重生), the 余烬 on Idle_2 / Move_2 and its death on
 *   Die_2 (also while 'Revive' plays: the ember can still be beaten); standing up again → 'Revive', then the warrior's
 *   manifest clips;
 * - 假想敌：再生: knocked out → A_Die, the 傀儡 on B_Idle / B_Move / B_Die; back → B_Revive, then the A_* manifest clips;
 *   (both: the stand-up clip (`end`) is timed from the 'ember' fx's `dur` to end as the husk stands up — the 'revive'
 *   fx then only lands in the manifest clips);
 * - the leaders' 重生 (sim reborn(): forms 'reborn' → 'form2'): 锏 Revive1, Revive2 held, Revive3, then B_*; 扎罗 A_revive_1 /
 *   _2 / _3, then B_* (its double-hit attack); “复仇者” Revive_Begin / _Loop / _End; 杰斯顿 C1_Die (its 4 s 重生), then
 *   C2_* — their manifests mix the forms (锏 / 扎罗 died on B_Die from the A model, the look of report #5). The closing
 *   clip (`end`) is timed from the 重生's `dur` (the 'telegraph' fx) to end with it, so the second form walks and
 *   attacks on its own clips at once (a view that missed the timing — built mid-重生 — skips the closing clip);
 * - 守墓石像 (forms 'stone' → 'fly'): the statue on Sleep [ASSUMED by name], then the flyer's *_2 clips.
 * - the 孤岛风云 prisoners (sim content/enemies/archetypes.js prisoner: forms 'warning' → 'liberty'), as their official
 *   battle prefabs' modes: confined on the manifest's clips (the grey collar light: 普通囚犯 / 老练囚犯 Idle3 … through
 *   tools/assets/spine.mjs PREFAB_SPINE_ROLES, 强壮囚犯 Idle …, 拳师囚犯 / 重犯 / 传奇重犯 *_grey), mode R — the warning
 *   before the last confined attack — on the blinking orange set (*2, *_orange), mode L — 【解放】 — on the red set
 *   (普通囚犯 / 老练囚犯 Idle …, 强壮囚犯 *3, the others *_red); no change clip (the prefab switches the set at once).
 * - the 傀儡师 operators' <替身> (sim professions.js installDollkeeper: form 'doll' from the start of the switch to it
 *   until the switch back starts, GitHub issue #44): the skeletons draw it on their *_B clips (their own slots — the
 *   本体's are hidden). 归溟幽灵鲨: Start_B fades it in (the 1 s switch), Idle_B (it never attacks), Die_B breaks it
 *   apart over its last second (`end`, timed from the 'substitute' fx's `dur`), the 本体 comes back on Start_2 (`leave`:
 *   played when the form ends); knocked out as the 替身 it collapses on Die_B_2 and stays down so. 风丸: Start_B, then
 *   Idle_B / Attack_B (her 替身 attacks), Die_B; the 本体 comes back on Start. Facing UP: 归溟幽灵鲨's Back skeleton has
 *   only Idle_B and Start_2, 风丸's Start_B, Idle_B and Attack_B — the clips a Back skeleton lacks are skipped; neither has
 *   the 替身's death clip, so a 替身 knocked out lies on the Front model like every knocked-out operator facing UP
 *   (_wantsBack). The sim resets the form right after the 'die' event; the form it died in (`_dieForm`) gives the model
 *   built for the knock-out — and one rebuilt while it is down — the 替身's death clip; it stands up as the 本体.
 * A kind without a clip set of this skeleton (barriers, charges, …) changes nothing. 吉兆飞鳞's 晕眩模式 is its Stun clip.
 */
/**
 * Enemy forms that follow the snapshot's stealth bit (UF.STEALTH: the sim sends it only while the enemy's 隐匿 is on —
 * not blocked, not revealed) instead of a sim fx, per Spine id: the FORMS kind drawn while the bit is OFF; the manifest's
 * clips while it is on. Switched at once (UnitView.sync, and for a model loaded later the load callback).
 */
export const STEALTH_FORMS = Object.freeze({ enemy_9008_acbunn: 'revealed' });
const loop = (name, via = null) => Object.freeze(via ? { begin: null, loop: name, end: null, via } : { begin: null, loop: name, end: null });
const clipSet = (idle, move, die, attack = null) => Object.freeze({
  idle, deploy: idle, die, move: loop(move),
  attack: attack ? loop(attack, 'attackAny') : null,
  skill: attack ? Object.freeze({ begin: null, loop: attack, end: null, via: 'attack', index: 0, idle: null }) : null,
});
/** A clip set without its `skill` role: the unit's own skill slot clips (anims.skills, setSkillSlot) play in that form. */
const withoutSkill = (roles) => Object.freeze(Object.fromEntries(Object.entries(roles).filter(([k]) => k !== 'skill')));
/** (fork) The Steam Knight's second-form clips (enm_art_17's _B set): FORMS enemy_1533_stmkgt sk…2. */
const SK_B = withoutSkill(clipSet('Idle_B', 'Move_B', 'Die_B', 'Attack_B'));
/**
 * (fork) The form his view takes for a sim form `kind` (render/steamKnightFx.js sets the flags): the revive holds
 * skReborn until `form2`; after it, his second form: no form → sk2 (the _B set), each move → its _B twin.
 */
const skFormKind = (v, kind) => {
  if (v._skReborn) return 'skReborn';
  if (!v._skForm2) return kind;
  if (kind == null) return 'sk2';
  return FORMS.enemy_1533_stmkgt[`${kind}2`] ? `${kind}2` : kind;
};
const EMBER = Object.freeze({
  husk: Object.freeze({ change: 'Die', end: 'Revive', next: 'revived', roles: clipSet('Idle_2', 'Move_2', 'Die_2') }),
  revived: Object.freeze({ change: null, roles: Object.freeze({}) }),
});
/** A 重生 held on `hold` (also while the sim reports the rebirth's stun) after `begin`, closing on `end` as the 重生 ends,
 *  then the second form. */
const rebirth = (begin, hold, end, form2 = Object.freeze({})) => Object.freeze({
  reborn: Object.freeze({ change: begin, end, next: 'form2', roles: Object.freeze({ idle: hold, deploy: hold, move: loop(hold), stun: loop(hold), attack: null, skill: null }) }),
  form2: Object.freeze({ change: null, roles: form2 }),
});
const STATUE = Object.freeze({
  stone: Object.freeze({ change: null, roles: Object.freeze({ idle: 'Sleep', deploy: 'Sleep', move: loop('Sleep'), stun: loop('Sleep'), attack: null, skill: null }) }),
  fly: Object.freeze({ change: null, roles: clipSet('Idle_2', 'Move_2', 'Die_2', 'Attack_2') }),
});
const JAKILL2 = clipSet('C2_Idle', 'C2_Move', 'C2_Die', 'C2_Attack');
/** A prisoner's 'warning' (mode R) and 'liberty' (mode L) clip sets: the clip-name suffix of each (see the list above). */
const prisoner = (warn, free) => Object.freeze({
  // `swing`: a swing already running goes on in the new set's attack clip (UnitView.setForm)
  warning: Object.freeze({ change: null, swing: true, roles: clipSet(`Idle${warn}`, `Move${warn}`, `Die${warn}`, `Attack${warn}`) }),
  liberty: Object.freeze({ change: null, swing: true, roles: clipSet(`Idle${free}`, `Move${free}`, `Die${free}`, `Attack${free}`) }),
});
const PRISONER = prisoner('2', '');
const PRISONER_COLOURED = prisoner('_orange', '_red');
/** A 傀儡师's 替身 roles: idle `idle`, death `die`, attack `attack` (null: none), no skill clip of its own. */
const dollRoles = (idle, die, attack = null) => Object.freeze({
  idle, deploy: idle, die, attack: attack ? Object.freeze({ begin: null, loop: attack, end: null }) : null, attackDown: null, skill: null,
});
/**
 * (fork) 丰川祥子's S2 timbres (sim op-oblvns.js: the cast cue's `form`, render/app.js oblvnsForm): the clips of her
 * official modes (charpack Modes/S2_Atk, S2_AttackSpeed AnimatorHooker._replaceAnimPairs) — piano Attack → Skill_2_Loop_A,
 * Idle → Skill_2_Idle_A; organ the _B pair. Her attacks are their loop clip (it has OnAttack), the idle stands between
 * them; `skill` points at the same pair so the skill role never plays the other timbre's clip (the lord's ranged _A → _B
 * twin rule turned piano's Skill_2_Idle_A into organ's idle, and no attack clip played at all).
 */
const oblvnsTimbre = (x, deploy) => Object.freeze({
  change: null,
  roles: Object.freeze({
    idle: `Skill_2_Idle_${x}`,
    ...(deploy ? { deploy } : {}),
    attack: Object.freeze({ begin: null, loop: `Skill_2_Loop_${x}`, end: null }),
    attackDown: null,
    // the skill role is the stance only (no Begin: the toggle's cast changes the clip set, it plays no clip of its own)
    skill: Object.freeze({ begin: null, loop: `Skill_2_Idle_${x}`, end: null, idle: `Skill_2_Idle_${x}`, via: 'attack' }),
    noShotTwin: true,
  }),
});
// piano is her mode from deployment (prefab _defaultModeIndex 2): S2_Atk also replaces Born with Skill_2_Start
const OBLVNS_S2 = Object.freeze({ piano: oblvnsTimbre('A', 'Skill_2_Start'), organ: oblvnsTimbre('B') });
/** The timbre an S2 丰川祥子 starts in, before any cast cue names one (view built at deployment). */
export const oblvnsStartForm = (info, skillIndex) =>
  (info?.side !== 'enemy' && (info?.spine === 'char_4182_oblvns' || info?.diy?.charId === 'char_4182_oblvns') && skillIndex === 1 ? 'piano' : null);
/**
 * (fork) 薇薇安娜's (char_4098_vvana) skill clips per cast, which the manifest's roles (one clip set per skill slot) cannot
 * say. Official, read from the CN client 2026-11-08: charpack/char_4098_vvana.ab Modes `_replaceAnimPairs` — S1 Idle →
 * Skill_1_Idle; S3_1 Idle → Skill_3_Idle_A, Attack → Skill_3_Attack_A (down Skill_Down_3_Attack_A); S3_2 Idle →
 * Skill_3_Idle_B, Attack → Skill_3_Attack_B —; [uc]skills.ab skchr_vvana_1: S1_Attack2 (the plain cast) `_animKey` Attack,
 * S1_Attack (the cast after 蓄力) Skill_1_Attack; skchr_vvana_3 `_beginAnim` Skill_3_Begin_A. Every outfit's skeleton has the
 * same clips (还愿礼 and 寄自奥格尼斯科 too).
 * - S1: a cast is the attack it replaces (`keepAttack`: its swing plays out; no Begin). 蓄力 — every charge stored (b.snap
 *   `charges`, the sim's rule) — is the S1 mode: Skill_1_Begin once, then Skill_1_Idle as her idle (VVANA_STANCE), and her
 *   next attack — the cast that spends them all — swings Skill_1_Attack (VVANA_STRIKE).
 * - S3: her first cast of a deployment runs mode S3_1 (the _A clips), every later one S3_2 (Idle / Attack _B). Its
 *   begin clip is the prefab's `_beginAnim` Skill_3_Begin_A, swapped by the buff templates (config/buff_template_holder,
 *   ModifyAnimatorHookerReplacePair on the current mode's hooker): vvana_s_3[start] Begin_A → Begin_A on the first cast,
 *   vvana_s_3[check] Begin_A → Begin_B once the skill was triggered before. No End clip: skchr_vvana_3 is a CastSkill
 *   without `_endAnim` (only ToggleSkillWithEndAnimation has one; dump 2026-11-08), no template plays one, no code builds
 *   `…_End` names — the End clips sit unused in the skeleton.
 * - 蓄力 plays no clip of its own: vvana_s_1[mode]'s graph only switches modes (SwitchMode, sub-buffs, SP), S1's prefab
 *   has no begin clip, its toggle ability no clip field — the S1 mode's hooker turns her Idle into Skill_1_Idle.
 */
const VVANA = 'char_4098_vvana';
/** (fork) 予愿安洁莉娜: her S3's blocked attack is its Combat clip (spine.js MELEE_TWIN, UnitView agent). */
const AGLNA2 = 'char_1015_aglna2';

/**
 * (fork, 2026-12-13) A 回环射手's disc in hand (跃跃 Caper, 娜仁图亚 Narantuya, 水灯心 Brigid and their outfits): the client's loopshooter trait
 * BoomberangTrait wears the model's skin key `_skinKey` "Bullet" while the thrower holds its projectile and the key
 * "Default" from its first projectile of an attack until every one has come back — DoSetData and OnAttackCastStart wear
 * "Bullet", OnCreateProjectile "Default" when it is the attack's first, _OnProjectileComeBack "Bullet" once all are back
 * [src: CN GameAssembly.dll BoomberangTrait.DoSetData RVA 0x1012AC0, OnAttackCastStart RVA 0x1012DC0, OnCreateProjectile
 * RVA 0x1012F30, _OnProjectileComeBack RVA 0x10132E0; CN charpack/char_4100_caper.ab, char_4138_narant.ab,
 * char_4177_brigid.ab Trait `_skinKey`]. Their prefabs' SpineAnimator `_spineSkins` map "Bullet" to the skeleton's skin
 * "Bullet" (the disc's attachment) and "Default" to none [src: CN chararts / skinpack of the three, DefaultSkin and every
 * outfit]. SpineActor.wearSkins wears them.
 */
const DISC_HOME = Object.freeze(['Bullet']);
const DISC_OUT = Object.freeze([]);
const VVANA_S1 = Object.freeze({ begin: null, loop: 'Attack', end: null, idle: null, via: 'attack', keepAttack: true });
const VVANA_STANCE = Object.freeze({ change: null, roles: Object.freeze({ idle: 'Skill_1_Idle' }) });
const VVANA_STRIKE = Object.freeze({ begin: null, loop: 'Skill_1_Attack', end: null });
/** Real ms after 蓄力 ended within which an attack is still its cast (the snapshot of the spent charges may come first). */
const VVANA_STRIKE_GRACE_MS = 400;
/** The clips those roles play beside the manifest's (the measured clips: _clipNames). */
const VVANA_CLIPS = Object.freeze(['Skill_1_Idle', 'Skill_1_Attack', ...['A', 'B'].flatMap((x) =>
  [`Skill_3_Begin_${x}`, `Skill_3_Idle_${x}`, `Skill_3_Attack_${x}`]), 'Skill_Down_3_Attack_A']);
const isVvana = (info) => info?.side !== 'enemy' && (info?.spine === VVANA || info?.diy?.charId === VVANA);
/** Every charge of a skill with several stored (b.snap `charges` [stored, maximum]). */
const chargesFull = (c) => Array.isArray(c) && Number(c[1]) > 1 && Number(c[0]) >= Number(c[1]);

/**
 * (fork) The skill role 薇薇安娜's cast of skill slot `index` plays (VVANA): S1's, or S3's clip set of her `casts`-th cast of
 * the deployment (`down`: facing down, the A set's down attack where the model has it), else null (the manifest's).
 * @param {number|null} index
 * @param {number} casts
 * @param {boolean} down
 */
export function vvanaSkillRole(index, casts, down) {
  if (index === 0) return VVANA_S1;
  if (index !== 2) return null;
  const x = casts > 1 ? 'B' : 'A';
  return { begin: `Skill_3_Begin_${x}`, loop: down && x === 'A' ? 'Skill_Down_3_Attack_A' : `Skill_3_Attack_${x}`, end: null, idle: `Skill_3_Idle_${x}` };
}

export const FORMS = Object.freeze({
  // (fork) 予愿安洁莉娜 S3's flight (op-aglna2.js: the 'aglna2Fly' fx's form `fly`, back to null when she lands): mode
  // S3Move's clip Skill_3_Move while projectile_chr_aglna2_s3_fly carries her (her charpack Modes/S3Move). S2's chant (the
  // 'takeoff' fx's form `chant`, then the 'aglna2Chant' fx's `chantEnd`, `rise`, null): skchr_aglna2_2's
  // ChantBeforeSkill `_animation` Skill_2_Takeoff_Begin → _Loop (until the sweep reaches) → _End, then its `_afterEndAnim`
  // Skill_2_Begin, then her S2 clips
  [AGLNA2]: Object.freeze({
    fly: Object.freeze({ roles: { idle: 'Skill_3_Move',
      skill: Object.freeze({ begin: 'Skill_3_Begin', loop: 'Skill_3_Loop', end: 'Skill_3_End', idle: 'Skill_3_Move' }) } }),
    chant: Object.freeze({ change: 'Skill_2_Takeoff_Begin', roles: { idle: 'Skill_2_Takeoff_Loop',
      skill: Object.freeze({ begin: null, loop: 'Skill_2_Takeoff_Loop', end: null, idle: 'Skill_2_Takeoff_Loop' }) } }),
    // `hold`: Skill_2_Takeoff_End fades her out (its slot colours reach 0.04 by 0.33 s) and holds there until `rise`, as
    // the chant goes from it straight to Skill_2_Begin (which fades her in from black) — no Skill_2_Idle frame between
    chantEnd: Object.freeze({ change: 'Skill_2_Takeoff_End', hold: true, roles: { idle: 'Skill_2_Idle',
      skill: Object.freeze({ begin: null, loop: 'Skill_2_Idle', end: null, idle: 'Skill_2_Idle' }) } }),
    rise: Object.freeze({ change: 'Skill_2_Begin', roles: {} }),
  }),
  [MANIFOLD]: Object.freeze({
    Default: Object.freeze({ roles: { ...clipSet('Idle_1', null, 'Stun', 'Attack'), deploy: 'Start', stun: loop('Stun') } }),
    Melee: Object.freeze({ change: 'Change_A', combat: 'A_Combat', roles: { ...clipSet('A_Idle', null, 'Die', 'A_Attack'), deploy: 'A_Start', stun: loop('A_Stun'), attackDown: null } }),
    Range: Object.freeze({ change: 'Change_B', combat: 'B_Combat', roles: { ...clipSet('B_Idle', null, 'B_Die', 'B_Attack'), deploy: 'B_Start', stun: loop('B_Stun'), attackDown: null } }),
  }),
  // (fork) the Steam Knight slice (sim content/steamKnight.js, the 'phase' fx forms): the official clips of enm_art_17's
  // first-form set — the landing Skill_2_End_A (1.5 s), the stance Skill_1_Begin_A (5 s, played to fit the fx `dur`: `fit`)
  // held until the dash, Boost_A held while he boosts, the blow Skill_1_Attack_A (2.5 s) and the take-off Skill_2_Begin_A
  // (1.2 s) held while he is away
  enemy_1533_stmkgt: Object.freeze({
    skDrop: Object.freeze({ change: 'Skill_2_End_A', replay: true, fit: true, cancelChange: true, roles: Object.freeze({}) }),
    skStance: Object.freeze({ change: 'Skill_1_Begin_A', hold: true, fit: true, roles: Object.freeze({}) }),
    skDash: Object.freeze({ change: 'Boost_A', hold: true, roles: Object.freeze({}) }),
    // `lead`: the clip starts this far in, so its OnAttack frame (0.7 s of Skill_1_Attack_A) lands with the sim's damage
    // event — the local feed plays events 0.2 s behind the sim (render/app.js LOCAL_LOOKAHEAD), which otherwise put the
    // pile's extension after the impact (the user, 2026-11-24)
    skBlow: Object.freeze({ change: 'Skill_1_Attack_A', lead: 0.2, fit: true, cancelChange: true, roles: Object.freeze({}) }),
    skBlowAgain: Object.freeze({ change: 'Skill_1_Attack_A', lead: 0.2, fit: true, cancelChange: true, roles: Object.freeze({}) }),   // a boost aimed at its next target
    skLeapUp: Object.freeze({ change: 'Skill_2_Begin_A', hold: true, fit: true, roles: Object.freeze({}) }),
    // the artillery opening: Armor of the Empire's Skill_1 (6.033 s) ported onto his skeleton (render/steamKnightClips.js)
    skArty: Object.freeze({ change: 'Empire_Skill_1', fit: true, cancelChange: true, roles: Object.freeze({}) }),
    // his revive after the first defeat (Dev 87's `reborn`, render/steamKnightFx.js): the official Die_A, 8 s, held for
    // the fx `dur` (the revive's own 8 s), standing again on `form2`
    skReborn: Object.freeze({ change: 'Die_A', hold: true, fit: true, roles: Object.freeze({}) }),
    // his second form (`form2`, skFormKind): his model's _B set — Idle_B / Move_B / Attack_B, Die_B his real death — and
    // each move's _B twin; his skeleton has no Boost_B, so the dash keeps Boost_A, and no Empire twin for the artillery
    sk2: Object.freeze({ change: null, roles: SK_B }),
    skDrop2: Object.freeze({ change: 'Skill_2_End_B', replay: true, fit: true, cancelChange: true, roles: SK_B }),
    skStance2: Object.freeze({ change: 'Skill_1_Begin_B', hold: true, fit: true, roles: SK_B }),
    skDash2: Object.freeze({ change: 'Boost_A', hold: true, roles: SK_B }),
    skBlow2: Object.freeze({ change: 'Skill_1_Attack_B', lead: 0.2, fit: true, cancelChange: true, roles: SK_B }),
    skBlowAgain2: Object.freeze({ change: 'Skill_1_Attack_B', lead: 0.2, fit: true, cancelChange: true, roles: SK_B }),
    skLeapUp2: Object.freeze({ change: 'Skill_2_Begin_B', hold: true, fit: true, roles: SK_B }),
    skArty2: Object.freeze({ change: 'Empire_Skill_1', fit: true, cancelChange: true, roles: SK_B }),
  }),
  enemy_9011_acrefr: Object.freeze({
    stopped: Object.freeze({ change: null, roles: clipSet('B_Idle', 'B_Move', 'B_Die', 'B_Attack') }),
  }),
  char_1023_ghost2: Object.freeze({
    doll: Object.freeze({ change: 'Start_B', end: 'Die_B', leave: 'Start_2', roles: dollRoles('Idle_B', 'Die_B_2') }),
  }),
  char_4182_oblvns: OBLVNS_S2,
  // (fork) 泥岩 S3 秽壤的血脉 (chess_char_4_18-mudrok.js: the 'stone' fx's form `sleep`, the 'rockfall' fx's `awake`; both
  // `skillEnd`: the skill's end takes her back). Her SleepAura's ActiveAbilityWrapper animation `_default` Skill_2_Begin →
  // Skill_2_Sleep (looped, her whole dormancy) → Skill_2_Awake at its ON_ATTACK_FINISH [src: CN [uc]skills.ab
  // skchr_mudrok_3/SleepAura beginAnim / loopAnim / endAnim]; then mode S3's AnimatorHooker `_replaceAnimPairs` Idle →
  // Skill_2_Idle, Attack → Skill_2_Attack [src: CN charpack/char_311_mudrok.ab Modes/S3]; back to Default at the skill's
  // end, which every skin's SpineAnimator `_mixSettings` bridges with Skill_2_End (from Skill_2_Idle or Skill_2_Attack to
  // Idle) [src: CN chararts/char_311_mudrok.ab DefaultSkin, skinpack/char_311_mudrok.ab summer#6 / wild#10 /
  // ambienceSynesthesia#2]. The outfits' skeletons have the same clips.
  char_311_mudrok: Object.freeze({
    sleep: Object.freeze({ change: 'Skill_2_Begin', skillEnd: true, roles: Object.freeze({
      idle: 'Skill_2_Sleep', deploy: 'Skill_2_Sleep', stun: loop('Skill_2_Sleep'), attack: null, attackDown: null,
      skill: Object.freeze({ begin: null, loop: 'Skill_2_Sleep', end: null, idle: 'Skill_2_Sleep', via: 'attack' }) }) }),
    awake: Object.freeze({ change: 'Skill_2_Awake', leave: 'Skill_2_End', skillEnd: true, roles: Object.freeze({
      idle: 'Skill_2_Idle', attack: loop('Skill_2_Attack'), attackDown: null,
      skill: Object.freeze({ begin: null, loop: 'Skill_2_Attack', end: null, idle: 'Skill_2_Idle', via: 'attack' }) }) }),
  }),
  // (fork) 烛煌 T2 绝处重燃 (sim chess_char_5_03-blaze2.js: the 'downed' fx's form 'downed', the 'revive' fx's null): her
  // charpack's Reborn mode — knocked down on Revive_Begin, kneeling on Revive_Idle (no attack, no skill: the kit disarms
  // her), standing up on Revive_End (the user's clip RjrtWhMKwAU 0:29–0:34). Her outfits share the clip names.
  char_1040_blaze2: Object.freeze({
    downed: Object.freeze({ change: 'Revive_Begin', leave: 'Revive_End', roles: { ...dollRoles('Revive_Idle', 'Die'), stun: loop('Revive_Idle') } }),
  }),
  char_4016_kazema: Object.freeze({
    doll: Object.freeze({ change: 'Start_B', leave: 'Start', roles: dollRoles('Idle_B', 'Die_B', 'Attack_B') }),
  }),
  enemy_1040_bombd: Object.freeze({
    bombed: Object.freeze({
      roles: Object.freeze({
        idle: 'Idle_2', deploy: 'Idle_2', die: 'Die_2',
        move: Object.freeze({ begin: 'Move_Begin_2', loop: 'Move_Loop_2', end: 'Move_End_2' }),
      }),
    }),
  }),
  enemy_2025_syufo: Object.freeze({
    crawl: Object.freeze({ change: 'Change', roles: clipSet('Idle_02', 'Move_02', 'Die_02', 'Attack_02') }),
  }),
  enemy_9008_acbunn: Object.freeze({
    revealed: Object.freeze({ change: null, roles: clipSet('Idle_B', 'Move_B', 'Die_B', 'Attack_B') }),
  }),
  enemy_10081_mpplai: Object.freeze({
    translator_fuchou: Object.freeze({ change: 'A_Die_B', roles: clipSet('B_Idle', 'B_Move', 'B_Die', 'B_Attack') }),
    translator_youling: Object.freeze({ change: 'A_Die_C', roles: clipSet('C_Idle', 'C_Move', 'C_Die') }),
    translator_shushi: Object.freeze({ change: 'A_Die_D', roles: clipSet('D_Idle', 'D_Move', 'D_Die', 'D_Attack') }),
  }),
  enemy_1288_duskls: EMBER,
  enemy_1288_duskls_2: EMBER,
  enemy_1292_duskld: EMBER,
  enemy_9010_acpupp: Object.freeze({
    husk: Object.freeze({ change: 'A_Die', end: 'B_Revive', next: 'revived', roles: clipSet('B_Idle', 'B_Move', 'B_Die') }),
    revived: Object.freeze({ change: null, roles: Object.freeze({}) }),
  }),
  // 锏's second form keeps the skill slot's clip (anims.skills: CircleAttack2 B_Skill2 — tools/assets/spine.mjs MACE_SKILLS)
  enemy_1525_blkswb: rebirth('Revive1', 'Revive2', 'Revive3', withoutSkill(clipSet('B_Idle', 'B_Move', 'B_Die', 'B_Attack'))),
  // 爱国者 (fork, SPA-CC): kneels into his revive and rises in 毁灭姿态; its spear throw is the Skill clip
  enemy_1506_patrt: rebirth('revive_1', 'revive_2', 'revive_3', Object.freeze({
    ...clipSet('Idle_2', 'Move_2', 'Die', 'Attack_2'), skill: Object.freeze({ begin: null, loop: 'Skill', end: null, index: 0, idle: null }),
  })),
  enemy_1535_wlfmster: rebirth('A_revive_1', 'A_revive_2', 'A_revive_3', clipSet('B_Idle', 'B_Move', 'B_Die', 'B_Attack')),
  enemy_1539_reid: rebirth('Revive_Begin', 'Revive_Loop', 'Revive_End'),
  // 重生 on the skeleton's own Revive clip (PR #275 by @xcdoge; content/enemies/leaders.js kitUglyThing / kitXi): 巨大的丑东西
  // — Revive 8.67 s of the 10 s 重生 (its self-destruct 2.17 s in), then the fleeing 大祭司 (Idle_2 / Move_2 / Stun_2;
  // 不进行攻击) holding its idle while the sim still holds the 重生 (reported as a stun); 自在 — Revive_01 5.33 s for the
  // 5 s 重生, then the same model, stronger (reborn.atk)
  enemy_1512_mcmstr: Object.freeze({
    reborn: Object.freeze({ change: 'Revive', next: 'form2', roles: Object.freeze({ idle: 'Idle_2', deploy: 'Idle_2', move: loop('Idle_2'), stun: loop('Idle_2'), attack: null, skill: null }) }),
    form2: Object.freeze({ change: null, roles: Object.freeze({ ...clipSet('Idle_2', 'Move_2', 'Die'), stun: loop('Stun_2') }) }),
  }),
  enemy_1517_xi: Object.freeze({
    reborn: Object.freeze({ change: 'Revive_01', next: 'form2', roles: Object.freeze({}) }),
    form2: Object.freeze({ change: null, roles: Object.freeze({}) }),
  }),
  enemy_1516_jakill: Object.freeze({
    reborn: Object.freeze({ change: 'C1_Die', roles: JAKILL2 }),
    form2: Object.freeze({ change: null, roles: JAKILL2 }),
  }),
  // (fork) 假想敌：铳's 【末日布道】 cast (bosses.js kitGun: form 'call' with the cast's `dur`, null at its end): its
  // ThreePartChannelingAnimation's clips [src: CN client battle/enm_pfb_28.ab enemy_9017_achunt Skills/2 `_default`]
  enemy_9017_achunt: Object.freeze({
    call: Object.freeze({ change: 'Skill_2_Begin', end: 'Skill_2_End', roles: Object.freeze({ idle: 'Skill_2_Loop', move: loop('Skill_2_Loop'), attack: null, skill: null }) }),
  }),
  enemy_1172_dugago: STATUE,
  enemy_1172_dugago_2: STATUE,
  enemy_1116_liprr: PRISONER,
  enemy_1116_liprr_2: PRISONER,
  enemy_1119_vofsd: prisoner('2', '3'),
  enemy_1118_lidbox_2: PRISONER_COLOURED,
  enemy_1121_lifbos: PRISONER_COLOURED,
  enemy_1121_lifbos_2: PRISONER_COLOURED,
});

/**
 * The clips a unit can play, clip name → true for a one-off clip (measured once per skeleton: the crossfade guard's
 * bounds, spine.js clipBounds): every role of its manifest entry (`anims`, with every skill's set — `skills` — and the Run cycle) and of
 * its model forms (`forms` = FORMS[id]: their clip sets and their change, closing and leaving clips). One-off = the deploy
 * clip, a skill's, stun's, move's or run's begin and end clips and a form's change, closing and leaving clips; everything
 * else loops or is held (idle, attack — its begin and end come with every attack —, a skill's loop and idle, the move and
 * run loops, the stun loop, the death clip a knocked-out operator lies in). A name with both kinds of role loops.
 * @returns {Map<string, boolean>}
 */
export function playedClips(anims, forms = null) {
  const out = new Map();
  const add = (name, once) => { if (typeof name === 'string' && name) out.set(name, out.has(name) ? out.get(name) && once : once); };
  const clip = (c, endsOnce) => {
    if (!c || typeof c !== 'object') return;
    add(c.loop, false); add(c.idle, false); add(c.begin, endsOnce); add(c.end, endsOnce);
  };
  const roles = (r) => {
    if (!r || typeof r !== 'object') return;
    add(r.idle, false); add(r.deploy, true); add(r.die, false);
    clip(r.attack, false); clip(r.skill, true); clip(r.move, true); clip(r.run, true); clip(r.stun, true);
    if (r.skills && typeof r.skills === 'object') for (const s of Object.values(r.skills)) clip(s, true);
  };
  roles(anims);
  if (forms && typeof forms === 'object') {
    for (const f of Object.values(forms)) {
      if (!f || typeof f !== 'object') continue;
      add(f.change, true); add(f.end, true); add(f.leave, true);
      roles(f.roles);
    }
  }
  return out;
}


/**
 * Keep `obj` in the right layer: the surface container of block row round(y) when it lies on a raised top at
 * height `z` (drawn after that row's blocks), else `fallback`. Reparents only on change.
 */
export function placeOnGround(ctx, obj, fallback, y, z) {
  let layer = fallback;
  if (z > RAISED_Z && ctx.surfaceLayer) layer = ctx.surfaceLayer(Math.round(y)) || fallback;
  if (obj.parent !== layer) layer.addChild(obj);
}

/** Standing height of a world point (tile top incl. raised devices); 0 off-grid / without a stage. */
export function groundZ(ctx, x, y) {
  if (!ctx.heightAt) return 0;
  const h = ctx.heightAt(Math.round(y), Math.round(x));
  return Number.isFinite(h) && h > 0 ? h : 0;
}

/** Enemy Spine models face right by default like operators (verified by eye on Ark-Models skeletons). */
export const ENEMY_MODEL_FACES_LEFT = false;

/**
 * Leaders the official draws one way only (1 = right, the authored way), by enemy key (GitHub #648). The Hidden Core's
 * 假想敌：管: its prefab enemy_9021_acduml_2 differs from the Final Assault's enemy_9021_acduml only in the BoxCollider2D
 * offset (+1, +1 — data/enemies.json hitArea dx 1) and the boss HUD offset `_bossHudOffset` (+1.4, 0) (local client,
 * 2026-10-15). Both lie right of its spawn tile (row 3, col 9), where its body lies when the model faces right as
 * authored; mirrored to the left it reached 2½ tiles onto the left half (the report's screenshot), while the
 * maintainer's official recording shows it over the boss block. The maintainer also saw the Hidden Core's 假想敌：胄
 * face right; enemy_9013_acstmk_2 is the Final Assault 胄's own prefab, and the Final Assault 管's prefab differs from
 * the hidden one in the collider and the HUD alone, so both Final Assault copies face right as well. [ASSUMED] they
 * never turn (self-bound, SELF_BOUND in server/sim/content/bosses.js); their FaceSwitcher `_defaultLOrR` is 1 (regular
 * enemies 3), read as "right". 阿利斯泰尔, “萨米的意志” and 假想敌：弦 share that 1 but nothing has shown their look yet,
 * so they keep the regular start (left) and their turns.
 */
const FIXED_FACING = Object.freeze({ enemy_9013_acstmk: 1, enemy_9013_acstmk_2: 1, enemy_9021_acduml: 1, enemy_9021_acduml_2: 1 });
/** The official boss HUD's sideways offset from the unit position, tiles (the prefab's `_bossHudOffset.x`), by key. */
const BOSS_HUD_DX = Object.freeze({ enemy_9021_acduml_2: 1.4 });

let _whiteTex = null;
const white = () => (_whiteTex || (_whiteTex = globalThis.PIXI.Texture.WHITE));

/**
 * The rows the ♪ glyph's ink spans in a Fever gauge Text (local px of its texture, the alpha scanned once), so the fill
 * runs from the note's foot to its flag instead of the padded text box; the box itself when the canvas can't be read.
 */
function feverInk(text) {
  const box = { y0: 0, y1: text.texture.height || text.height };
  try {
    text.updateText?.(false);
    const cv = text.canvas, g = cv && cv.getContext && cv.getContext('2d');
    if (!g || !cv.width || !cv.height) return box;
    const d = g.getImageData(0, 0, cv.width, cv.height).data;
    let y0 = -1, y1 = -1;
    for (let y = 0; y < cv.height; y++) {
      for (let x = 0; x < cv.width; x++) if (d[(y * cv.width + x) * 4 + 3] > 24) { if (y0 < 0) y0 = y; y1 = y + 1; break; }
    }
    if (y0 < 0) return box;
    // canvas px → the Text's local px (its resolution)
    const res = cv.height / (text.texture.height || cv.height);
    return { y0: y0 / res, y1: y1 / res };
  } catch { return box; }
}

function bar(P, parent, color, alpha = 1) {
  const s = new P.Sprite(white());
  s.tint = color;
  s.alpha = alpha;
  s.anchor.set(0, 0.5);
  parent.addChild(s);
  return s;
}

/**
 * Shared context handed to every view by app.js (`audio`: the audio manager of public/js/audio.js — prep landings, land()).
 * @typedef {{ P: any, layers: { shadow: any, units: any, bars: any, groundFx: any },
 *   assets: any, audio?: any, cam: () => any, heightAt: (r:number,c:number)=>number, fx: any, time: () => number,
 *   settings: { damageNumbers: boolean, quality: string, ammoEnergyCount?: boolean } }} ViewCtx
 */

/** Scratch skeletons per skeleton data (bonePose): one pose is computed and read at a time. */
const POSE_SKELETONS = new WeakMap();
/** Bones by name per skeleton (spine's findBone walks every bone): a skeleton's bones keep their identity. */
const BONES = new WeakMap();

/** A skeleton's bone by name (cached), or null. */
function boneOf(sk, name) {
  let m = BONES.get(sk);
  if (!m) { m = new Map(); BONES.set(sk, m); }
  let b = m.get(name);
  if (b === undefined) { b = (typeof sk.findBone === 'function' && sk.findBone(name)) || null; m.set(name, b); }
  return b;
}

/**
 * A bone of a Spine display posed by one clip alone at a time — `anim` / `time`, else its first track's clip at the
 * track's time — on a scratch skeleton of the same data, so the model drawn (and its cross-fade) is untouched; null
 * when there is no clip or the runtime's shape is unknown.
 * @param {any} sp a PIXI.spine Spine
 * @param {any} bone a bone of its skeleton
 * @param {any} [anim] a spine Animation
 * @param {number} [time] seconds into it
 */
export function bonePose(sp, bone, anim, time) {
  try {
    const tr = sp.state && sp.state.tracks ? sp.state.tracks[0] : null;
    const a = anim || (tr && tr.animation);
    if (!a || typeof a.apply !== 'function') return null;
    let s = POSE_SKELETONS.get(sp.spineData);
    if (!s) { s = new sp.skeleton.constructor(sp.spineData); POSE_SKELETONS.set(sp.spineData, s); }
    const t = Number.isFinite(time) ? time : typeof tr.getAnimationTime === 'function' ? tr.getAnimationTime() : tr.trackTime;
    const loop = !anim && !!tr.loop;
    // one pose serves every point read of it (a shot and its muzzle flash read the same strike frame)
    if (s._poseOf !== a || s._poseAt !== t || s._poseLoop !== loop) {
      s.setToSetupPose();
      // MixBlend.setup (0), MixDirection.mixIn (0): the clip over the setup pose, as a track's first application does
      a.apply(s, t, t, loop, null, 1, 0, 0);
      s.updateWorldTransform();
      s._poseOf = a; s._poseAt = t; s._poseLoop = loop;
    }
    return boneOf(s, bone.data ? bone.data.name : bone.name);
  } catch { return null; }
}

export class UnitView {
  /**
   * @param {ViewCtx} ctx
   * @param {object} info UnitInfo-like: { id, uid?, kind, side, defId, spine, avatar, tier, golden, facing, maxHp, boss?, motion?, name? }
   * @param {{ prep?: boolean }} [opts]
   */
  constructor(ctx, info, opts = {}) {
    const P = ctx.P;
    this.ctx = ctx;
    this.P = P;
    this.info = { ...info };
    // (fork, docs/OUTFITS.md) the outfit its owner chose: `model` = the outfit's model / picture id (assets.js outfitRec),
    // for the Spine and the picture only — FORMS, sounds and voice stay keyed by `spine` (the operator's own id)
    if (this.info.model == null && info.side !== 'enemy' && typeof ctx.outfitOf === 'function') {
      try { const o = ctx.outfitOf(info); if (o) this.info.model = o; } catch { /* the default look */ }
    }
    this.id = info.id;
    this.uid = info.uid ?? null;
    // the skill slot whose Spine clip the unit shows (DESIGN §16): an ally's equipped skill; an enemy's cast slot when the
    // sim reports one (`cast` event, setSkillSlot — a multi-skill boss's Skill_01..04, PR #275)
    this.skillIndex = Number.isInteger(info.skillIndex) ? info.skillIndex : null;
    this._cast = null;            // the last `cast` of a strike slot (onCast): { index, t }
    this.prep = !!opts.prep;
    this.lodIdle = opts.lod === 'idle';
    this.culled = false;          // outside the viewport this frame (not animated, not drawn)
    this._offDt = 0;              // animation time skipped while culled
    this._faceHold = 0;           // how long a cast keeps the Front model round after its flag (game s; _skillFacesFront)
    this._far = false;            // small on screen (adaptive LOD, with hysteresis)
    this.isEnemy = info.side === 'enemy';
    this.isBoss = !!info.boss;
    // a leader drawn one way only, and its boss HUD beside the model (FIXED_FACING / BOSS_HUD_DX, GitHub #648)
    this.fixedFacing = (this.isEnemy && FIXED_FACING[info.defId]) || 0;
    this.hudDx = (this.isEnemy && BOSS_HUD_DX[info.defId]) || 0;
    // enemies: the official prefab's size factor (1 for operators, summons and enemies at the standard size)
    const def = this.isEnemy && ctx.lookupDef ? ctx.lookupDef(info) : null;
    this.modelK = this.isEnemy ? enemyModelScale(def) : 1;
    // its hit rectangle (render/pick.js hitRectAt; the Steam Knight's draw order inside it: steamKnightArmSort)
    this.hitArea = this.isEnemy && def && def.hitArea ? def.hitArea : null;
    // a fast enemy walks on its model's own Run cycle when it has one (PR #275 by @xcdoge: 猎狗pro, moveSpeed 1.9, Run_Loop
    // 0.53 s next to Move_Loop 0.80 s; also 深池侦察犬 1.7). [ASSUMED] the threshold: faster than the standard 1
    this.moveFast = this.isEnemy && Number(def?.stats?.moveSpeed) > 1;
    // (fork) a 重炮手 (fortress: Horn, Ashlock) melees while blocking and shoots its cannon otherwise (sim ai.js: the
    // melee 'atk' carries kind 'none'); each attack's kind picks its model's clip set (SpineActor.shot). Unblocked
    // at first, so the cannon.
    // A 领主 (lord) strikes in melee an enemy it blocks or one on its own / front tile and shoots otherwise (sim
    // professions.js lord dmgMul); its 'atk' kind is 'arrow' either way, so the view reads the target's place.
    const sub = this.isEnemy ? null : ctx.lookupDef?.(info)?.subProfessionId;
    this.fortress = sub === 'fortress';
    this.lord = sub === 'lord';
    // An agent (伊内丝 Ines) melees the enemy it blocks (Combat) and shoots otherwise (Attack); its 'atk' kind is
    // 'none' either way, so the view reads whether the target is blocked on its tile (blocksTarget)
    // 予愿安洁莉娜 likewise: her S3's Combat ability (Skill_3_Combat) on the enemy she blocks, her mode's attack otherwise
    this.agent = sub === 'agent' || (!this.isEnemy && (info?.spine === AGLNA2 || info?.diy?.charId === AGLNA2));
    this.shot = this.fortress || this.lord || this.agent ? 'ranged' : null;
    // a 回环射手 holds its disc while it is home (DISC_HOME): the discs out from its attacks, until each is caught
    this.loopshooter = sub === 'loopshooter';
    this.discsOut = 0;
    // the official's own model quirks (enemies.json, read from its battle prefabs — tools/local-extract/enemy_model_offsets.py,
    // PR #211): a vertical stretch (its Graphic scale's sy / sx, the two 帝国炮火先兆者 at 1.263) and a mirrored X scale
    // (the Graphic's sx is negative, so the official draws the authored model flipped: 木制瑞印)
    this.modelKY = this.isEnemy ? enemyModelScaleY(def) : 1;
    this.mirrorX = this.isEnemy && !!(def && def.mirrorX);
    this.isToken = info.kind === 'token';
    this.golden = !!info.golden;
    this.tier = clamp(Number(info.tier) || 1, 1, 6);
    this.x = Number(info.x) || 0; this.y = Number(info.y) || 0; this.z = 0;
    this.zTarget = null;          // battle: standing height the feet ease towards (tile top under the unit; 0 for enemies)
    this.slide = null;            // a push / pull slide (slideTo): held, then easing into the sim's position (update)
    /** @type {{ ux: number, uy: number, steps: number[], tick: number, dur: number, t: number }|null} */
    this.follow = null;           // (fork) a graphic follow (followGraphic): the body drawn off the unit's position
    this.gx = 0; this.gy = 0;     // (fork) that follow's board offset this frame (update; the vfx pose adds it too)
    /** @type {number|null} */
    this.shadowZ = null;         // an enemy flyer's shadow height (the tile top under it), else null: the shadow is at z
    /** @type {number|null} */
    this.shadowZTarget = null;
    this.flying = info.motion === 'FLY';
    // the official heights (FLY_HOVER's note): a flyer's prefab height, an operator's 起飞 entry (by its charId)
    const rec = def || (ctx.lookupDef ? ctx.lookupDef(info) : null);
    this.flyH = flyHeightOf(rec);
    this.takeoff = this.isEnemy ? null : TAKEOFF[rec?.charId || info.diy?.charId || info.spine] || null;
    // flying: body height above the road / the ground under it — a flyer spawns at its height (Enemy.OnInit(initHeight))
    this.hover = this.flying ? this.flyH : 0;
    /** @type {{ from: number, to: number, dur: number, wait: number, t: number }|null} */
    this.hoverTween = null;       // an official 起飞 rise / landing in progress (battle seconds)
    this.hoverGoal = this.hover;  // the height the view is heading for
    this.liftedOnce = false;      // whether this life's first 起飞 rise has started (its `born` time, TAKEOFF)
    this.landing = false;         // (fork) a kit-signalled landing in progress: down to 0 while still in 起飞 (liftLand())
    this.wasLifted = false;       // (fork) the 起飞 flag on the last hover step (a landing ends when it drops)
    this.dir = this.isEnemy ? null : unitDir(info);
    // whether the direction is known (UnitInfo / piece `dir`), not just the legacy ±1: battle and scouting views show
    // the ground wedge only then (a derived RIGHT would mislabel an UP / DOWN operator)
    this.hasDir = !this.isEnemy && typeof info.dir === 'string' && DIRS.includes(info.dir.toUpperCase());
    this.facing = this.dir === 'LEFT' ? -1 : 1;
    this.visFacing = this.isEnemy ? -1 : this.facing;
    this.hp = Number(info.maxHp) || 1; this.maxHp = Number(info.maxHp) || 1; this.ghostHp = this.hp;
    this.sp = 0; this.spMax = 0;
    this.ammo = null;             // [rounds left, rounds in the magazine] while an ammo skill runs (sync; b.snap `ammo`)
    this.wolves = null;           // [狼影 left, the talent's maximum] of a 狼群 (sync; b.snap `wolves`)
    this.sign = null;             // [Sign left, max Sign] of Typhon Mod V (sync; b.snap `sign`)
    this.extraSp = null;          // [[sp, spMax, state], ...] extra SP bars (sync; b.snap `extraSp`)
    this._extraSpBars = [];       // pooled { bg, fill } sprites for extraSp
    this._skTrailOn = false;      // glowing golden trail when ASPD >= 150 (#144)
    this._skTrailPts = null;
    this._skTrail = null;
    this.fever = null;            // [fill, active] of the Ave Mujica Fever gauge (sync; b.snap `fever`)
    this._feverHud = null;        // the gauge's note glyphs (_updateFever)
    this.coins = null;            // [balance, cap] of 琳琅诗怀雅's skill purse, including zero
    this.coinHud = null;
    this.energy = null;           // [stored energies, the trait's maximum] of a 秘术师, including zero (sync; b.snap `energy`)
    this.energyHud = null;
    this.neg = 0;                 // the share of its cap a negative-HP pool holds, 0 = none (sync; b.snap `neg`, 斩业星熊's 我执)
    this.st = null;               // [[status, endsAt, duration, value]] of its status icons (sync; b.snap `st`): ring and number
    this.barrier = 0;             // the 屏障 HP it holds (sync; b.snap `sh`): drawn over its HP bar
    this.motes = null;            // 魔王's orbiting 「微尘」: { n, wide } | null (sync; b.snap `motes`, render/motes.js)
    this.moteRing = null;
    this.tiles = null;            // (fork) [[row, col, n]…] the stacks its ability keeps on tiles (sync; b.snap `tiles`: 圣聆初雪's 积雪)
    this.officialMotes = false;   // (fork) the official layer draws the motes (render/vfx/motefx.js): no sprite ring then
    this.layers = 0;              // hit-negating 护盾 layers (sync; b.snap `layers`: the official layer effect, vfx/talentfx.js)
    this.charges = null;          // [stored, maximum] of a charge skill (sync; b.snap `charges`: vfx/skillfx.js)
    this.fxs = null;              // (fork) [[buff, src, look]] official buffs it shows the lasting effects of (b.snap `fxs`: vfx/skillfx.js)
    this.skillCasts = 0;          // (fork) its skill's starts since its deployment (setSkill; VVANA, vfx/skillfx.js CAST_MODES)
    this.stanceOn = false;        // (fork) 薇薇安娜's 蓄力 shown (VVANA_STANCE), and when it last ended (performance ms)
    this.stanceOffAt = -Infinity;
    this.flags = 0; this.anim = ANIM.IDLE;
    this.statuses = new Set();
    this.alive = true;
    this.dying = 0;               // seconds left of the death fade (0 = not dying)
    this.dieT = 0;                // seconds since die() (the Die clip's clock; a late Spine model catches up)
    this.remove = false;          // set when the death fade ended (owner removes the view)
    this.down = null;             // knocked out, waiting to redeploy: { until, total, state } (setDown) — no fade meanwhile
    this.gameT = 0;               // battle game time of the frame (render clock), for the redeploy ring's countdown and the element bar's refill
    this.el = null; this.elFill = 0; this.elUntil = 0; this.elDur = 0;   // shown element gauge (sync)
    this._elBar = null;           // the element gauge under the feet (_updateElementGauge), built on first use
    this._wolfPips = null;        // { root, back[], lit[] } diamonds of the 狼影 row, built on first use
    this._signPips = null;        // { root, gfx, ... } 2x4 Sign pips of Typhon Mod V (_updateSignPips), built on first use
    this.ammoCuts = [];           // the thin separators between the ammo bar's cells (_updateAmmoCuts)
    this._downRing = null;        // { disc, track, arc, text } sprites (text: the shared label, textures.js downLabel), built on first use
    this._chargeMark = null;      // (fork) { disc, ring, text } of the stored-charges mark over the head (CHARGE_MARK), built on first use
    this.alpha = 1; this.fadeIn = this.prep ? 1 : 0;
    this.lunge = 0; this.lungeDir = { x: 1, y: 0 };
    this.flash = 0;
    this.bob = Math.random() * Math.PI * 2;
    this.hovered = false; this.dimmed = false; this.lift = 0;
    this.lastAtk = -1; this.atkSeen = false;
    // `atkKnown`: the interval came from the sim (the spawn info's atkInterval or a 'rate' event), so a measured gap must
    // not overwrite it 鈥?a pause (a stop, a stun, a redeploy) is not a slower attack rhythm (render/attackRate.js).
    this.atkKnown = Number.isFinite(Number(info.atkInterval)) && Number(info.atkInterval) > 0;
    // `rateSeen`: a 'rate' event (render/app.js) carried an interval AFTER this view was spawned. UnitInfo is spawn-time
    // metadata — ordinary snapshots do not refresh it — so once an event has spoken, the snapshot's copy is stale and must
    // not overwrite it (the frame loop drains events BEFORE sync()).
    this.rateSeen = false;
    this.atkInterval = startAtkInterval(info.atkInterval, defaultInterval(ctx, info));
    this.shake = 0;
    this.screen = { x: 0, y: 0, s: 1, top: 0 };
    this.placed = false;          // set by the first update's projection: until then `screen` is not on screen (bounds)
    this.destroyed = false;
    // the unit's model form: an enemy's mode, a 傀儡师's 替身 (setForm, FORMS); (fork) an S2 丰川祥子's timbre (piano at first)
    this.form = typeof info.form === 'string' ? info.form : this.prep ? null : oblvnsStartForm(info, this.skillIndex);
    this._formAt = typeof info.form === 'string' ? nowMs() : 0;   // (fork) when the form began (a `replay` form, see the model build)
    this._dieForm = null;        // the form it died in (die): a model built while it lies down shows that form's death

    // --- display objects
    this.shadow = new P.Sprite(ctx.shadowTex || shadowTexture());
    this.shadow.anchor.set(0.5);
    this.shadow.alpha = 0.55;
    ctx.layers.shadow.addChild(this.shadow);

    this.root = new P.Container();
    this.root.sortableChildren = false;
    ctx.layers.units.addChild(this.root);

    const fx = fxAtlas();
    this.aura = null;
    if (this.golden) {
      this.aura = new P.Sprite(fx.tex.glow);
      this.aura.anchor.set(0.5, 0.62);
      this.aura.tint = 0xffc94a;
      this.aura.blendMode = P.BLEND_MODES.ADD;
      this.root.addChild(this.aura);
    }
    this.body = new P.Container();
    this.root.addChild(this.body);
    this.officialBody = false;           // (fork) a talent's / ability's official loop plays on it (talentfx.js sync)
    this.bodyOff = false;                // (fork) its model gives way to that loop: a model the client never shows (spine.js flatHidden)
    this.deadBodyOff = false;            // (fork) it died with its model given way: it stays hidden and leaves at once (die)
    this.fallback = new P.Sprite(P.Texture.EMPTY);
    this.fallback.anchor.set(0.5, 1);
    this.body.addChild(this.fallback);
    this.actor = null;
    this.spineReady = false;
    this._modelDirty = false;            // died / stood up since the last frame: update() checks Front ⇄ Back (_syncModel)
    this._pendingDeployElapsed = null;  // elapsed game seconds until a late model can continue Start
    this._landUntil = 0;                 // a prep landing (land) owns the Start clip until then (ms, performance clock)
    this._spineBusy = false;             // a Spine load of this view is in flight
    this._spineTries = 0;                // failed loads since the last model (SPINE_RETRY_MS)
    this._retryAt = 0;                   // when the next retry is due (ms, performance clock; 0 = none)
    this._spineHidden = false;           // the load in flight began while the tab was hidden (SPINE_STUCK_MS)
    this._stuckAt = 0;                   // when that load is started again unless it settled (ms; 0 = none)
    this.baseTint = 0xffffff;            // the drawn model's own tint (ALIAS_TINT), under the status tints

    this.hud = new P.Container();
    ctx.layers.bars.addChild(this.hud);
    this._buildHud();

    this.facingArrow = null;
    this._loadPicture();
    this._loadSpine();
  }

  // ---- loading ---------------------------------------------------------------------------------------------

  _frameColor() {
    if (this.isEnemy) return this.isBoss ? ENEMY_FRAME.boss : this.tier >= 2 ? ENEMY_FRAME.elite : ENEMY_FRAME.normal;
    if (ICE_TOKENS.has(this.info.defId)) return ICE_FRAME;
    if (this.golden) return 0xffc600;
    return TIER_COLORS[this.tier] || TIER_COLORS[1];
  }

  // The fallback portrait (avatar in a rarity diamond, a 160×160 canvas cached by textures.js) is built lazily, on
  // the first frame it is actually visible: never for a unit whose Spine model is ready before that, and never as
  // an image-less placeholder that the avatar replaces a moment later (the placeholder only shows when the avatar
  // is missing or still loading after PIC_WAIT_MS).
  /** The picture the manifest names for this unit now (an ICE_TOKENS unit takes none: the token fallback would be its
   *  owner's face — assets.js tokenAvatarUrl). `info.skin` (docs/SKINS.md): an appearance of the operator that ships its
   *  own avatar; the retry path compares the URL, so a switch to another skin re-resolves the diamond (a view stays up
   *  only while its info does not change — render/app.js applyInfo). */
  _pictureUrl() {
    const a = this.ctx.assets;
    // (fork, docs/OUTFITS.md) the owner's outfit portrait first
    const o = this.info.skin ? { skin: this.info.skin } : undefined;
    return ICE_TOKENS.has(this.info.defId) ? null : a && (a.picture ? (this.info.model && a.picture(this.info.model)) || a.picture(this.info.avatar, o) || a.picture(this.info.defId, o) || a.picture(this.info.spine, o) : null) || null;
  }

  /** @param {boolean} [replace] another picture replaces a shown one: the old one stays on the diamond until it is there */
  _loadPicture(replace = false) {
    const a = this.ctx.assets;
    const url = this._pictureUrl();
    const old = replace && this._pic && this._pic.state === 'img' ? this._pic : null;
    // the key carries the skinId too (docs/SKINS.md): a switch otherwise keeps the previous appearance's portrait
    this._pic = { key: String(this.info.avatar || this.info.defId || 'unknown') + (this.info.skin ? `|${this.info.skin}` : ''), color: this._frameColor(), img: null, state: 'none', shown: null, t0: nowMs(), url, prev: !!old };
    if (!url || !a.image) return;
    const cached = typeof a.imageNow === 'function' ? a.imageNow(url) : null;
    if (cached) { this._pic.img = cached; this._pic.state = 'img'; return; }
    this._pic.state = 'wait';
    const pic = this._pic;
    Promise.resolve().then(() => a.image(url)).then((img) => {
      if (img) { pic.img = img; pic.state = 'img'; } else pic.state = 'none';
    }, () => { pic.state = 'none'; });
  }

  /**
   * No picture any more (the manifest names none: its layer went away): a fresh record — a load still in flight resolves
   * into the old one and is never drawn — and nothing of the old picture on the diamond (the placeholder comes back with
   * _ensurePicture while no model shows).
   */
  _clearPicture() {
    this._pic = { key: String(this.info.avatar || this.info.defId || 'unknown'), color: this._frameColor(), img: null, state: 'none', shown: null, t0: nowMs(), url: null, prev: false };
    try { this.fallback.texture = this.P.Texture.EMPTY; } catch { /* ignore */ }
  }

  /**
   * No model any more (the manifest names none: a plugin's model for a slot the installation leaves empty, its layer gone):
   * the model shown is dropped and released, a load in flight superseded (`_spineReq`: it releases its entry when it
   * lands, never shown), the retries stopped — and the diamond shows again.
   */
  _dropModel() {
    this._spineReq = (this._spineReq || 0) + 1;
    if (this.actor) this._dropActor();
    this._spineBusy = false;
    this._spineHidden = false;
    this._resolved = null;
    this.entry = null;
    this._retryAt = 0;
    this._stuckAt = 0;
    this.swapT = 0;
    this.fallback.visible = true;
    this.fallback.alpha = 1;
  }

  /** Put the right diamond on the fallback sprite (called while the fallback is visible). */
  _ensurePicture() {
    const pic = this._pic;
    if (!pic || this.destroyed) return;
    let want = pic.state === 'img' ? 'img' : 'placeholder';
    // still loading: nothing new yet (a replaced picture keeps the old one meanwhile; else the placeholder after a while)
    if (pic.state === 'wait' && (pic.prev || nowMs() - pic.t0 < PIC_WAIT_MS)) want = null;
    if (!want || pic.shown === want) return;
    // a drawn picture is cached by its URL too: another picture of the same unit (a cosmetic plugin's) is another diamond
    const key = want === 'img' && pic.url ? `${pic.key}|${pic.url}` : pic.key;
    this.fallback.texture = diamondTexture(key, want === 'img' ? pic.img : null, pic.color, { enemy: this.isEnemy, golden: this.golden, ice: ICE_TOKENS.has(this.info.defId) });
    pic.shown = want;
  }

  /** The model id drawn: the owner's outfit when the manifest has its model (fork, docs/OUTFITS.md), else the unit's own. */
  _modelId() {
    const o = this.info.model;
    if (o && this.ctx.assets?.spineEntry?.(o)) return o;
    return this.info.spine || this.info.defId;
  }

  /**
   * The Spine entry the manifest names for this unit now — Front/Back rule (research 07 §5.5 / 09 §1.2): Front facing
   * right/down (mirrored for left), Back facing up — while standing (a knocked-out operator lies with the model that has
   * a fall: _wantsBack) —, or null.
   * @param {boolean} [back]
   */
  _modelEntry(back = this._wantsBack()) {
    const a = this.ctx.assets;
    const id = this._modelId(); // (fork) the outfit model when the manifest has it
    // 皮肤 (docs/SKINS.md): `info.skin` is the owner's chosen appearance; sparkineEntry falls back to the operator's own
    // model when the manifest holds no such skin (or no model for it), so a view always resolves something to draw
    const e = a && a.spineEntry && id ? a.spineEntry(id, this.info.skin ? { back, skin: this.info.skin } : { back }) || null : null;
    return this.skLook === 'empire' && e ? steamKnightEmpire(e) : e;
  }

  /** @param {boolean} [retry] load again even after a remembered failure (assets.js acquire `{ retry }`) */
  _loadSpine(retry = false) {
    const a = this.ctx.assets;
    if (!a || !a.spineEntry || !a.spine) return;
    const id = this._modelId();
    const back = this._wantsBack();
    const entry = this._modelEntry(back);
    if (!entry || this.ctx.settings?.quality === 'low' && this.isEnemy && !this.isBoss && this.ctx.crowded?.()) return;
    this.entryBack = back;
    this._resolved = entry; // what the manifest named (the model drawn may be its `fallback`)
    this._acquireSpine(entry, id, retry);
  }

  /**
   * Re-resolve what this view draws (public issue #8 item 5; DESIGN §32 P1a): the picture when it has none (no avatar URL —
   * the asset manifest arrived after the view was built — or the image failed) or when the manifest names another one now,
   * and, at once, the Spine model when none is shown and none is loading (no manifest entry then, or a load that failed /
   * timed out) or when the manifest names another model than the one shown or loading — a room's cosmetic plugins that
   * arrived after the board was built, a personal plugin switched during a match, a plugin file that failed and fell back
   * (the new model replaces the old in place, no fallback diamond in between). render/app.js calls it for every view when
   * the manifest changes (assets.js onChange) and when the tab is shown again. A load still in flight that began while the
   * tab was hidden gets SPINE_STUCK_MS from now (the tab visible) to finish, then `update` starts it again (GitHub #68).
   * Nothing to do otherwise.
   */
  retryAssets() {
    if (this.destroyed) return;
    const url = this._pictureUrl();
    if (!this._pic || this._pic.state === 'none') this._loadPicture();
    else if (url && url !== this._pic.url) this._loadPicture(true);
    // the picture came from a layer that is gone — the manifest names none now (a plugin's art for a slot the installation
    // leaves empty): off the diamond, and a load still in flight lands in the old record, never this view's
    else if (!url && this._pic.url) this._clearPicture();
    // another model than the one shown / loading (compared by skeleton URL: the same file is the same model), for the
    // side it was resolved for (Front ⇄ Back stays _syncModel's); the optional local-client model that only arrived now
    // (data/local-assets.json late: its `fallback` is the model shown) is no change — a view keeps its model then, as
    // before cosmetic plugins (DESIGN §13)
    const want = this._modelEntry(this._resolved ? !!this.entryBack : this._wantsBack());
    // the model likewise: none named now → none drawn, a load in flight dropped (it releases its entry when it lands)
    if (!want && this._resolved) { this._dropModel(); return; }
    const moved = !!want && !!this._resolved && want.skel !== this._resolved.skel
      && !(want.local && want.fallback && want.fallback.skel === this._resolved.skel);
    if (this.actor) {
      if (moved) { this._retryAt = 0; this._loadSpine(true); }
      return;
    }
    if (!this._spineBusy || moved) { this._retryAt = 0; this._loadSpine(true); return; }
    if (this._spineHidden && !this._stuckAt && !globalThis.document?.hidden) this._stuckAt = nowMs() + SPINE_STUCK_MS;
  }

  /**
   * Load `entry` and show it. Every acquire is paired with exactly one release: a superseded / failed / post-destroy
   * load releases its own entry; the displayed model's entry (`_actorEntry`) is released when that model is replaced or
   * destroyed. A model that fails to load falls back to the entry's `fallback` (an optional local-client model,
   * assets.js spineEntry: DESIGN §13) when it names one; otherwise the view keeps its fallback diamond and — while no
   * model is shown — loads again after SPINE_RETRY_MS (a timed-out or failed download used to stay a diamond for good).
   */
  _acquireSpine(entry, id, retry = false) {
    const a = this.ctx.assets;
    this.entry = entry;
    const req = this._spineReq = (this._spineReq || 0) + 1;
    this._spineBusy = true;
    this._spineHidden = !!globalThis.document?.hidden;
    this._stuckAt = 0;
    needNow(a.spine.acquire(entry, retry ? { retry: true } : undefined)).then((data) => {
      if (req === this._spineReq) { this._spineBusy = false; this._stuckAt = 0; }
      if (this.destroyed || req !== this._spineReq) { this._releaseEntry(entry); return; }
      this._spineTries = 0;
      this._retryAt = 0;
      // (fork) the Steam Knight slice: Armor of the Empire's artillery clips on his skeleton (render/steamKnightClips.js)
      if (this.info.defId === 'enemy_1533_stmkgt') ensureEmpireClips(data, a);
      let actor = null;
      try {
        // (fork) a spare actor the field view built ahead of this spawn (render/warm.js), else a new one; skinned and
        // drawn on the GPU (render/spinegpu.js) where the field view has it (the Steam Knight keeps pixi-spine so his split arm layer works)
        const isSteamKnight = this.info.defId === 'enemy_1533_stmkgt';
        actor = !isSteamKnight ? (this.ctx.warmer?.take(data) || null) : null;
        if (!actor) {
          actor = new SpineActor(data, entry);
          if (!isSteamKnight && this.ctx.spineGpu) this.ctx.spineGpu.adopt(actor);
        }
        actor.setSkillIndex(this.skillIndex ?? undefined);
        // Query at attack time: late index loads, skill slots and facing changes need no new model or request.
        actor.skillAttackMode = () => {
          // §34.31 / §35.20 verify operator mappings only; enemy abilities and token controllers keep their roles.
          if (this.info.kind !== 'op') return { preserve: true };
          const mode = skillAttackMode(this.ctx.skillAttackIndex?.(), {
            info: this.info, rec: this.ctx.lookupDef?.(this.info), skillIndex: this.skillIndex,
          });
          return mode ? { ...mode, down: this.dir === 'DOWN' } : null;
        };
        actor.setRunMode(this.moveFast);
        // enemies play their attack clip once per attack, then walk on (GitHub #58: the sim stands them for that clip)
        // (fork) the Steam Knight too, though he fights for the player: an enemy record whose clip never stretches slower
        // than its own 2 s (his data attackAnim.maxScale 1). As an operator's rhythm loop it swung on and on at 0.8×
        // over his 2.5 s interval, the arm hanging between strikes (the user, 2026-11-28: "the cancelled attacks look
        // really annoying"); per attack it plays once at its own speed (faster only when the attacks come quicker), then rests
        actor.clipPerAttack = this.isEnemy || this.info.defId === 'enemy_1533_stmkgt';
        actor.shot = this.shot;
      } catch (err) {
        console.warn('[render] spine build failed', id, err?.message || err);
        this._releaseEntry(entry);
        // a cosmetic plugin's model the renderer cannot build falls back like one that did not load (assets.js `failed`:
        // the manifest changes, retryAssets loads the installation's); the installation's own: no change
        try { a.failed?.(entry.skel); } catch { /* ignore */ }
        return;
      }
      // a Front ⇄ Back swap (setDir, or knocked out / standing again: _syncModel) replaces the previous model in place:
      // no fallback diamond in between; a deploy clip it was playing goes on on the new model (an operator facing UP
      // redeployed: its Back model takes over from the Front model it lay down with)
      const swap = !!this.actor;
      const instantSwap = swap || this._seekPose != null || this._seekHint != null || this._seekPhase != null || !!this.ctx.isFrozen?.();
      const deployed = swap && this.alive ? this.actor.deployElapsed() : this._pendingDeployElapsed;
      this._pendingDeployElapsed = null;
      if (swap) this._dropActor();
      this.actor = actor;
      this._actorEntry = entry;
      this.baseTint = (!entry.local && ALIAS_TINT[id]) || 0xffffff;   // the web alias of a local-only model
      this.body.addChild(this.actor.spine);
      if (this.info.defId === 'enemy_1533_stmkgt') {
        this._skArm = steamKnightArm(this.P, this, this.actor.spine);
        if (this._skArm) this.ctx.layers.units.addChild(this._skArm);
      }
      this.spineReady = true;
      this.swapT = instantSwap ? 1 : 0;
      this.actor.spine.alpha = instantSwap ? 1 : 0;
      if (instantSwap) {
        this.fallback.alpha = 0;
        this.fallback.visible = false;
      }
      // measure the clips it can play now (sampled over the next frames, render/app.js stepClipBounds): the crossfade
      // guard's bounds (spine.js _mixGuard)
      try { this.actor.clipBounds([...this._clipNames().keys()]); } catch { /* unmeasured: no guard for those clips */ }
      // a mode the unit is already in (a model built or rebuilt after the change): its clip set, no change clip — a dead
      // one lies in the form it died in (a 替身 knocked out: the sim resets the form at once, but the Front model it lies
      // down with facing UP, §22.1, is built a frame later; a model rebuilt while it is down)
      const f = this._formSpec() || (this.alive ? null : this._dieForm);
      // (fork) a form with `replay` (the Steam Knight's landing) whose model was still loading when it began plays its change
      // clip from the start now, while it is recent: the model drops in instead of appearing already standing
      const replay = f && f.replay && this._formAt > 0 && nowMs() - this._formAt < 1400;
      if (f) this.actor.setForm(f.roles, replay ? f.change : null);
      this._castRoles(true);
      this._wearDisc();
      // replay current state (a dead model resumes its Die clip where it would be — a knocked-down one holds its end)
      if (!this.alive) {
        const d = this.actor.die(this._dieClip ?? null);
        const at = Math.min(d, this.dieT * (this.ctx.animRate?.() || 1));
        if (at > 0) this.actor.update(at);
      } else {
        // the skill stance: the flag still on, or its clip's window not yet over — an instant skill's UF.SKILL lasts a
        // single snapshot while the Front model is only being loaded now (剑雨's clip is 2.17 s), and a model built after
        // the flag dropped used to stand in its idle on the Front model: the turn happened, the skill animation did not
        if ((this.flags & UF.SKILL || (this._faceHold > 0 && this._skillFacesFront()))
          && !(this.info.defId === 'enemy_1533_stmkgt' && !this.isEnemy)) {
          this.actor.setSkill(true);
          // a late Front model starts the clip from its beginning: keep it on screen for the clip's own length (and its
          // End) instead of the window the flag left
          const d = this._skillFaceDur(false) + this._skillFaceDur(true);
          if (d > 0) this._faceHold = Math.max(this._faceHold, d);
        }
        if (this._seekPose && deployed == null) {
          this.actor.applyPose(this._seekPose);
          this._seekPose = null;
          this._seekHint = null;
          this._seekPhase = null;
          this._seekBase = null;
        } else if (this._seekHint && deployed == null) {
          this.actor.poseForTime(this._seekHint);
          this._seekHint = null;
          this._seekPhase = null;
          this._seekBase = null;
        } else if (this._seekPhase != null && deployed == null) {
          this.actor.resetForSeek(this._seekPhase, this._seekBase || this._baseFromAnim());
          this._seekPhase = null;
          this._seekBase = null;
        } else {
          this.actor.setBase(this._baseFromAnim());
          if (deployed != null) { this.actor.deploy(); if (deployed > 0) this.actor.update(deployed); }
        }
        // a stealth-driven form (STEALTH_FORMS): the pose of the clip set in force now, even under a frozen stun
        if (STEALTH_FORMS[id]) this.actor.syncFormPose();
      }
      if (instantSwap && this.ctx.isFrozen?.()) this.ctx.onSeekSpineReady?.();
    }, () => {
      if (req === this._spineReq) { this._spineBusy = false; this._stuckAt = 0; }
      this._releaseEntry(entry);
      if (this.destroyed || req !== this._spineReq) return;
      if (entry.fallback) { this._acquireSpine(entry.fallback, id, retry); return; }
      // keep the fallback diamond (or the model already shown: a failed Front ⇄ Back swap) — and try again later
      if (!this.actor && this._spineTries < SPINE_RETRY_MS.length) this._retryAt = nowMs() + SPINE_RETRY_MS[this._spineTries++];
    });
  }

  _formSpec() {
    const form = this.form || (isManifold(this.info) ? 'Default' : null);
    const f = form ? FORMS[this.info.spine || this.info.defId]?.[form] || null : null;
    if (f?.combat && this._manifoldCombat) return { ...f, roles: { ...f.roles, attack: loop(f.combat), skill: { ...f.roles.skill, loop: f.combat } } };
    return f;
  }

  /** Existing 'copy' fx: select one official form, before its next attack (both board renderers). */
  copyFrom(rec) {
    if (!isManifold(this.info)) return;
    const form = manifoldCopyForm(rec);
    if (form) this.setForm(form);
  }

  _attackForm(kind) {
    if (!isManifold(this.info)) return;
    const form = manifoldAttackForm(kind);
    const combat = kind === 'none' && !!(this.flags & UF.BLOCKED), changed = combat !== this._manifoldCombat;
    this._manifoldCombat = combat;
    // A late join / split clone has no copy event. Do not replay a transformation over its attack.
    if (form && form !== this.form) this.setForm(form, { late: Infinity });
    else if (changed && this.actor) this.actor.setForm(this._formSpec()?.roles || null);
  }

  /**
   * The unit changed mode (the `form` of a sim fx — shared/protocol.js fxForm; `fx` = that fx's extra): the mode's clip
   * set (FORMS) after its change clip, and its closing clip (`end`, landing in the `next` form's clips) timed to end
   * `fx.dur` game s later — the unit is still in this mode while it plays (an ember can be beaten in its last second),
   * so this mode's death clip stays until the next mode's fx; null goes back to the manifest clips (through the old
   * mode's `leave` clip when it has one: a 替身's 本体 coming back); a kind this skeleton has no clip set for (an arts
   * barrier, a broken charge …) changes nothing. Kept for a model built later.
   */
  setForm(kind, fx = null) {
    if (this.info.defId === 'enemy_1533_stmkgt') kind = skFormKind(this, typeof kind === 'string' ? kind : null);
    const k = typeof kind === 'string' ? kind : null;
    if (k === this.form) return;
    if (k && !FORMS[this.info.spine || this.info.defId]?.[k]) return;
    const prev = this._formSpec();
    this.form = k;
    this._formAt = nowMs();
    this.info.form = k;
    const f = this._formSpec();
    if (!this.actor) return;
    const dur = fx && Number(fx.dur);
    let next = f && f.next ? FORMS[this.info.spine || this.info.defId]?.[f.next]?.roles || null : null;
    if (next && typeof f.roles.die === 'string') next = { ...next, die: f.roles.die };
    // an fx handed out late (render/app.js: a stall, a hidden tab) skips a change clip that would already have ended
    const late = fx && Number(fx.late) > 0 ? Number(fx.late) : 0;
    const change = f && f.change && !(late > 0 && late >= (this.actor.dur?.(f.change) ?? Infinity)) ? f.change : null;
    // the sim may time the change clip itself (the Steam Knight's blow sends `lead`: the clip starts this far in, so its
    // strike frame is the sim's hit for that run); a form's own `lead` is the fallback
    const lead = fx && Number(fx.lead) >= 0 && fx.lead != null ? Number(fx.lead) : f?.lead && !late ? f.lead : 0;
    // and may set the crossfade into it (the Steam Knight's Pile Driver draw sends `blend`, game s); without it the usual one
    const blend = fx && Number(fx.blend) > 0 ? Number(fx.blend) : 0;
    // (fork) the Steam Knight's Pile Driver draw speeds up with his attack speed (Dev 87's `drawScale`, the user's "W1:
    // draw only"): its clip, fitted to the stance's `dur`, plays drawScale × faster and ends with the shortened wind-up
    const scale = fx && Number(fx.drawScale) > 1 ? Number(fx.drawScale) : 1;
    if (f) this.actor.setForm(f.roles, change, f.end && dur > 0 ? { clip: f.end, in: dur, roles: next } : null, !!f.hold, f.fit && dur > 0 ? dur / scale : 0, lead, blend);
    else if (prev) {
      const leave = prev.leave && !(late > 0 && late >= (this.actor.dur?.(prev.leave) ?? Infinity)) ? prev.leave : null;
      this.actor.setForm(null, leave, null, false, 0, 0, 0, !leave && !!prev.cancelChange);
    }
    // a swing already running (the freeing attack's own: ON_BEFORE_ATTACK switches the mode before the attack starts, so the
    // swing must show the new mode's clip, not the old form's) goes on in the new set's attack clip at the same point
    // [src: official buff_template_holder.ab enemy_liberty_listener[warning]: SwitchMode on event 26 ON_BEFORE_ATTACK]
    if (f?.swing && this.actor.mode === 'attack' && !change) this.actor.syncFormPose();
  }

  /**
   * (fork) Play `clip` once over what the model is doing, back to its clips after it (the Steam Knight's Boost_A as his
   * gauge reaches 50 %: render/steamKnightFx.js). Only while no form runs (a sim form — his stance, blow, leap — owns the
   * model then) and he stands or attacks; a look only, the sim is not told. Returns whether it played.
   */
  playOnce(clip) {
    const a = this.actor;
    if (this.form || !a || a.dead || !a.has?.(clip) || (a.mode !== 'base' && a.mode !== 'attack')) return false;
    a._change(clip);
    return true;
  }

  // ---- HUD -------------------------------------------------------------------------------------------------

  _buildHud() {
    const P = this.P, h = this.hud;
    this.hpBg = bar(P, h, COLORS.hpBack, 0.85);
    this.hpGhost = bar(P, h, COLORS.hpGhost, 0.9);
    this.hpFill = bar(P, h, this.isEnemy ? (this.isBoss ? COLORS.hpBoss : COLORS.hpEnemy) : COLORS.hpAlly);
    // a negative-HP pool (斩业星熊's 我执), drawn over the drained HP bar as the red bar
    this.negFill = bar(P, h, COLORS.hpNeg);
    this.shieldBar = bar(P, h, COLORS.shield, 0.95);
    this.barrierFill = bar(P, h, COLORS.shield, 0.9);
    this.spBg = bar(P, h, COLORS.hpBack, 0.85);
    this.spFill = bar(P, h, COLORS.sp);
    this.spGlow = new P.Sprite(fxAtlas().tex.glow);
    this.spGlow.anchor.set(0.5);
    this.spGlow.tint = COLORS.spReady;
    this.spGlow.blendMode = P.BLEND_MODES.ADD;
    h.addChild(this.spGlow);
    // nothing shows until the first HUD update decides (a culled or prep view never draws bars)
    for (const b of [this.hpBg, this.hpGhost, this.hpFill, this.negFill, this.shieldBar, this.barrierFill, this.spBg, this.spFill, this.spGlow]) b.visible = false;
    // the Steam Knight's pressure dial and Pile Driver pips (steamKnightGauge.js), fed by his `gauge` / `vent` fx
    // (steamKnightFx.js → this.skGauge); hidden until the first one
    this._skGauge = this.info.defId === 'enemy_1533_stmkgt' ? steamKnightGauge(P, h) : null;
    this.chip = null;
    // operators only: summon tokens have no tier (hand and field alike)
    if (!this.isEnemy && !this.isToken && this.info.kind !== 'device') {
      this.chip = new P.Sprite(tierChip(this.tier, this.golden));
      this.chip.anchor.set(0.5);
      h.addChild(this.chip);
    }
    this.icons = [];
    // each icon's time ring (track + arc) and number (b.snap `st`), drawn over it
    this.iconMarks = [];
    for (let i = 0; i < 4; i++) {
      const s = new P.Sprite(P.Texture.EMPTY);
      s.anchor.set(0.5);
      s.visible = false;
      h.addChild(s);
      this.icons.push(s);
      const mk = () => { const sp = new P.Sprite(P.Texture.EMPTY); sp.anchor.set(0.5); sp.visible = false; h.addChild(sp); return sp; };
      this.iconMarks.push({ track: mk(), arc: mk(), label: mk(), text: null, res: 0 });
    }
    this.blockIcon = new P.Sprite(statusTexture('blocked'));
    this.blockIcon.anchor.set(0.5);
    this.blockIcon.visible = false;
    this.ctx.layers.groundFx.addChild(this.blockIcon);
    this.countText = null;
    this.ammoText = null;          // 设置「弹药数量」: the magazine's count under the ammo bar (_updateAmmoCount)
    this.itemPips = [];
    this.itemProgressText = null;
    this.setItemProgress(this.info.itemProgress);
  }

  /** Equipment's prep-side progress, below the carrier's feet in prep and combat. */
  setItemProgress(rows) {
    const label = (rows || []).map(progressLabel).filter(Boolean).join('\n');
    if (!label) {
      if (this.itemProgressText) { this.itemProgressText.text = ''; this.itemProgressText.visible = false; }
      return;
    }
    if (!this.itemProgressText) {
      this.itemProgressText = new this.P.Text('', { fontFamily: 'Bender, Oxanium, sans-serif', fontSize: 16, fontWeight: '700', fill: '#4ed8af', stroke: '#0b0f0e', strokeThickness: 4, align: 'center' });
      this.itemProgressText.anchor.set(0.5, 0);
      this.hud.addChild(this.itemProgressText);
    }
    if (this.itemProgressText.text !== label) this.itemProgressText.text = label;
    this.itemProgressText.visible = true;
  }

  /** Show a stack count (token stacks in the hand) — BitmapText-free: a tiny canvas-less chip via Text. */
  setCount(n) {
    const P = this.P;
    if (!(n > 1)) { if (this.countText) this.countText.visible = false; return; }
    if (!this.countText) {
      this.countText = new P.Text('', { fontFamily: 'Bender, Oxanium, sans-serif', fontSize: 22, fontWeight: '700', fill: '#ffffff', stroke: '#0b0f0e', strokeThickness: 5 });
      this.countText.anchor.set(0.5);
      this.hud.addChild(this.countText);
    }
    this.countText.text = `×${n}`;
    this.countText.visible = true;
  }

  /** Equipped item pips (prep): list of item icon URLs (or { url, cursed }: the Toxic Waste's, drawn inverted). */
  setItems(urls) {
    const P = this.P;
    // morphPairing plus can carry two ordinary items and one zero-slot morph (DESIGN §34.15).
    const list = Array.isArray(urls) ? urls.slice(0, 3) : [];
    while (this.itemPips.length > list.length) this.itemPips.pop().destroy(); // loop-cap: at most three item pips
    list.forEach((entry, i) => {
      // an entry: the icon URL, or { url, cursed } (the Toxic Waste: its pip takes the purple cast)
      const u = entry && typeof entry === 'object' ? entry.url : entry;
      let s = this.itemPips[i];
      if (!s) { s = new P.Sprite(P.Texture.EMPTY); s.anchor.set(0.5); this.hud.addChild(s); this.itemPips[i] = s; }
      const invert = !!(entry && typeof entry === 'object' && entry.cursed);
      if (s._url === u && s._invert === invert) return;
      s._url = u;
      s._invert = invert;
      const a = this.ctx.assets;
      s.texture = itemTexture(u || 'none', null, 0x4ed8af, { invert });
      if (u && a?.image) a.image(u).then((img) => { if (!s.destroyed && s._url === u) s.texture = itemTexture(u, img, 0x4ed8af, { invert }); }, () => {});
    });
  }

  // ---- state input ---------------------------------------------------------------------------------------

  _baseFromAnim() {
    if (this.anim === ANIM.STUN || (this.flags & (UF.STUNNED | UF.FROZEN | UF.SLEEP))) return 'stun';
    if (this.anim === ANIM.MOVE) return 'move';
    return 'idle';
  }

  /** Apply an interpolated sample (render/interp.js); `t` = the render clock's game time (ring countdowns). */
  sync(s, t) {
    if (!s) return;
    if (Number.isFinite(t)) this.gameT = t;
    // the element gauge shown (b.snap `elem`): element, fill 0..1, cooldown end (game s) and length
    this.el = typeof s.el === 'string' ? s.el : null;
    this.elFill = this.el ? s.elFill || 0 : 0; this.elUntil = this.el ? s.elUntil || 0 : 0; this.elDur = this.el ? s.elDur || 0 : 0;
    this.followSample(s, t);
    this.flying = !!(s.flags & UF.FLYING) || this.info.motion === 'FLY';
    // enemies keep to the road plane: ground enemies only ever walk low tiles (a rounding step onto a block edge must not
    // pop them up), and a flyer hovers FLY_HOVER above the road whatever tile it crosses — the official lift is one
    // constant over the route (docs/research/12), so a block under it is no step (GitHub #277: a flyer passing over one
    // high-ground / forbidden block rose and dropped like stairs). Its shadow still lies on the tile top under it.
    // While sliding, the floor is read under the view's own (mid-flight) position, not the destination's.
    const floor = this.slide ? groundZ(this.ctx, this.x, this.y) : groundZ(this.ctx, s.x, s.y);
    const gz = this.isEnemy ? 0 : floor;
    if (this.zTarget == null) this.z = gz;
    this.zTarget = gz;
    this.shadowZTarget = this.isEnemy && this.flying ? floor : null;
    if (this.shadowZTarget == null) this.shadowZ = null;
    else if (this.shadowZ == null) this.shadowZ = this.z;
    if (s.maxHp > 0) this.maxHp = s.maxHp;
    const hp = clamp(s.hp, 0, this.maxHp);
    if (hp < this.hp - 0.5 && this.isBoss) this.shake = 0.25;
    this.hp = hp;
    this.sp = s.sp; this.spMax = s.spMax;
    this.ammo = s.ammo || null; this.wolves = s.wolves || null; this.sign = s.sign || null; this.extraSp = s.extraSp || null; this.neg = s.neg > 0 ? Math.min(1, s.neg) : 0;
    this.fever = s.fever || null;   // [fill 0..1, active] — the Ave Mujica Fever gauge (b.snap `fever`, 丰川祥子)
    this.motes = s.motes && s.motes.n > 0 ? s.motes : null;
    this.tiles = s.tiles || null;   // (fork) [[row, col, n]…] its ability's tile stacks (b.snap `tiles`, render/vfx/tilefx.js)
    this.coins = s.coins || null;
    this.st = s.st || null;
    this.barrier = s.sh > 0 ? s.sh : 0;
    this.energy = s.energy || null;
    this.layers = s.layers > 0 ? s.layers | 0 : 0; this.charges = s.charges || null; this.fxs = s.fxs || null;
    if (this.skillIndex === 0 && isVvana(this.info)) this._stance(this.alive && chargesFull(this.charges));
    const prevFlags = this.flags;
    this.flags = s.flags | 0;
    this.anim = s.anim | 0;
    // a stealth-driven form (STEALTH_FORMS: 假想敌：骨刺) follows this snapshot's stealth bit at once — before a DIE in the
    // same snapshot, so it dies in the form it had
    const stealthForm = this.isEnemy && this.alive ? STEALTH_FORMS[this.info.spine || this.info.defId] : null;
    if (stealthForm) {
      const form = this.flags & UF.STEALTH ? null : stealthForm;
      if (form !== this.form) {
        this.setForm(form);
        this.actor?.syncFormPose();
      }
    }
    if (this.isEnemy && !this.slide?.keepFacing && Math.abs(s.vx) > 0.08) this.visFacing = s.vx < 0 ? -1 : 1;
    // a scripted sign (心虚设计师, b.snap face) wins while the unit stands: a block freezes vx, so velocity never turns it
    // (fork) the Steam Knight fights on the player's side, but the sim turns him like an enemy (b.snap `face`: toward his
    // step, his blocked enemies, his boost — combat flow v2, Dev 87); without it he walked left facing right (the user,
    // 2026-11-28: "the man is moonwalking backwards")
    if ((this.isEnemy || this.info.defId === 'enemy_1533_stmkgt') && (s.face === -1 || s.face === 1) && !this.slide) this.visFacing = s.face;
    if ((prevFlags ^ this.flags) & UF.SKILL) this.setSkill(!!(this.flags & UF.SKILL));
    if (this.anim === ANIM.DIE && this.alive) this.die();
    if (this.actor && this.alive) {
      if (this.info.defId === 'enemy_1533_stmkgt') {
        const spd = this.anim === ANIM.MOVE ? Math.hypot(Number(s.vx) || 0, Number(s.vy) || 0) : 0;
        this.actor.setMoveScale?.(spd > 0.01 ? Math.max(1, spd / 0.25) : 1);
      }
      this.actor.setBase(this._baseFromAnim());
    }
    // The spawn-time interval stands in for the sim's value (#729): a skill or buff that changed it in the same tick as
    // this attack makes the 'rate' event one step late, and the look-ahead would pace the swing with the old value.
    // UnitInfo is NOT refreshed by ordinary snapshots, so once a 'rate' event has been applied this copy is stale —
    // skip it, or the event would be overwritten on every frame that follows (the loop drains events, then sync()).
    if (!this.rateSeen && !this.atkSeen) {
      const iv = Number(this.info && this.info.atkInterval);
      const clamped = Number.isFinite(iv) && iv > 0 ? clampAtkInterval(iv) : 0;
      if (clamped > 0 && Math.abs(clamped - this.atkInterval) > 1e-6) {
        this.atkInterval = clamped;
        this.atkKnown = true;
        if (this.actor) this.actor.interval = this.atkInterval;
      }
    }
  }

  /** The way the model looks (−1 left, 1 right); a FIXED_FACING leader keeps its own way whatever turn it is given. */
  get visFacing() { return this.fixedFacing || this._visFacing; }
  set visFacing(v) { this._visFacing = v; }

  setWorld(x, y, z = 0) { this.x = x; this.y = y; this.z = z; }

  /**
   * The sampled position: the view's — unless a push / pull slide owns it (slideTo), which only anchors where it eases
   * to on it, from the snapshot that carries the destination on (`at`; before that the sample is still sliding or
   * snapping there). sync() starts with it; a dying view gets nothing else (syncView: the DIE window of the snapshots),
   * so a unit killed on the step of its push still lands where the sim put the body (Grok's review of fb7-render).
   */
  followSample(s, t) {
    const sl = this.slide;
    if (!sl) { this.x = s.x; this.y = s.y; }
    else if (!(t < sl.at)) { sl.lx = s.x; sl.ly = s.y; sl.live = true; }
  }

  /**
   * Slide to a displacement's destination (推拉, the `displace` fx at (x, y)) instead of appearing there: `opts.dur` = the
   * fx's 失衡 time in game seconds (real seconds = dur / ctx.animRate), else the DISPLACE_SLIDE·√D fallback.
   * `at` (game s): the time of the snapshot that carries the destination — render/app.js starts the slide as soon as the
   * interpolator shows the interval before it, and until the render clock reaches `at` the view holds where it stood
   * (the sample in between is a lerp or a snap towards the destination). From then on it eases from there into the
   * sampled position — the destination, and the walk the enemy resumes from it —, so it lands without a jump. Without
   * `at` the destination counts as shown. A unit that dies on the way finishes the slide: its body lies where the push
   * put it (the sim's position); a dead one is placed there, a knocked-down one is left to setDown. (fork) `corpse`: a
   * body a kit pushes on purpose (content/steamKnight.js) slides while it is still falling.
   */
  slideTo(x, y, opts = {}) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    // already on the way there: app.js starts the slide ahead of the event, then the event itself asks again
    if (this.slide && this.slide.x1 === x && this.slide.y1 === y) return;
    if (this.down) { this.slide = null; return; }
    const dx = x - this.x, dy = y - this.y;
    const D = Math.hypot(dx, dy);
    const slides = this.alive || (opts.corpse === true && this.dying > 0);
    if (!slides || !(D > 0.05)) { this.x = x; this.y = y; this.slide = null; return; }
    const f = Number.isFinite(opts.friction) && opts.friction > 0 ? opts.friction : SLIDE_FRICTION;
    // the sim's 失衡 time (game s) at the playback rate; a slippery tile (f < 1) slides longer
    const rate = this.ctx.animRate?.() || 1;
    const T = Math.max(0.05, (opts.dur > 0 ? opts.dur / rate : clamp(DISPLACE_SLIDE * Math.sqrt(D), 0.12, 0.45)) / f);
    // v0 = 2D/T and a = v0/T run the distance in exactly T with the velocity reaching 0 there, integrated in update().
    // Push and pull fx carry keepFacing by default: the victim retains its pre-hit facing through the slide. Raw
    // displacements have no flag and still face their travel; snapshots take over when the slide ends.
    if (this.isEnemy && !opts.keepFacing) this.visFacing = dx < 0 ? -1 : 1;
    const v0 = 2 * D / T;
    const at = Number.isFinite(opts.at) ? opts.at : -Infinity;
    this.slide = {
      x1: x, y1: y, sx: this.x, sy: this.y, ux: dx / D, uy: dy / D, D, done: 0, v: v0, a: v0 / T, t: 0, dur: T,
      at, live: at === -Infinity, lx: x, ly: y, ox: 0, oy: 0, run: false, wait: 0, keepFacing: opts.keepFacing === true,
    };
  }

  setFacing(f) {
    if (this.isEnemy) { this.facing = f === -1 ? -1 : 1; return; }
    // the legacy ±1 only speaks about left / right: an UP / DOWN operator keeps its direction
    if (f === -1) this.setDir('LEFT');
    else if (this.dir === 'LEFT') this.setDir('RIGHT');
  }

  /**
   * Whether this unit should show its Back model: facing UP and a Back model exists — while it stands. A dead or
   * knocked-out one keeps the Back model only when that skeleton has a fall of its own (4 of the 135 Back models); the
   * others have no Die clip, so the Front model shows the fall and the held knocked-down pose (GitHub issue #25: the
   * Back model went on with its attack loop under the redeploy ring) [ASSUMED: no source says which model the official
   * client lies down with; a Back skeleton without a Die clip cannot show a fall].
   * A skill cast is the same story with the skill clip: while the skill runs (or its clip is still on screen) and only
   * the Front model has an animation for it, the Front model shows it — see _skillFacesFront.
   */
  _wantsBack() {
    const a = this.ctx.assets;
    const id = this._modelId();
    // an appearance may ship its own Front/Back pair, so both questions are asked of the skin, not the operator
    // (docs/SKINS.md): hasBackSpine falls back to the operator's own Back when the skin has none
    if (this.isEnemy || this.dir !== 'UP' || !id || !a || typeof a.hasBack !== 'function' || !a.hasBack(id, this.info.skin)) return false;
    // the skill's own animation only the Front model has: turn it round for the cast (as the fall does when the Back
    // model has no Die clip) — the Back model otherwise plays the attack triple as its skill (via:'attack')
    if ((this.flags & UF.SKILL || this._faceHold > 0) && this._skillFacesFront()) return false;
    return this.alive || dieClipDur(typeof a.spineEntry === 'function' ? a.spineEntry(id, this.info.skin ? { back: true, skin: this.info.skin } : { back: true }) : null) > 0;
  }

  /**
   * Whether the skill this unit casts is drawn by its Front model: the Back model's role for that skill — `anims.skill`,
   * or `anims.skills[skillIndex]` — is borrowed from the attack triple (`via: 'attack'`: the resolver had no Skill clip
   * to name, tools/assets/anim-roles.mjs) while the Front model's role is a clip of its own. Then the official client
   * cannot show it on the Back model, and turns the Front round for the cast — the maintainer's report of 2026-10-18
   * ("开技能转正面"). That is 10 of the 209 operators (德克萨斯 S2 剑雨, 推进之王, 蛇屠箱, 初雪, 艾雅法拉, 塞雷娅, 年 S1,
   * 铃兰 S3, 斥罪 S2, 耀骑士临光 S2); the 164 Back models with a skill clip of their own keep playing it in place
   * (灰烬's Back skeleton has Skill_Loop_Up / Skill_Idle_Up, excu's has Skill_Up_Begin/Loop/End — the official client
   * does author skills for the up direction), and 75 more have the attack triple on both sides (the skill IS the attack).
   * [ASSUMED] no source names the model for a cast (the data only proves the Back skeleton has nothing to show).
   */
  _skillFacesFront() {
    if (!this.alive || this.isEnemy || this.dir !== 'UP') return false;
    if (!this.ctx.assets || typeof this.ctx.assets.spineEntry !== 'function') return false;
    const role = (e) => {
      const a = e && e.anims;
      if (!a) return null;
      const s = (Number.isInteger(this.skillIndex) && a.skills && a.skills[this.skillIndex]) || a.skill;
      return s && typeof s === 'object' ? s : null;
    };
    const b = role(this._modelEntry(true));
    const f = role(this._modelEntry(false));
    return !!b && !!f && b.via === 'attack' && f.via !== 'attack' && typeof f.loop === 'string' && f.loop !== '';
  }

  /**
   * How long the Front model stays for a cast (game seconds): the clip an instant skill shows after the flag went off
   * (spine.js plays such a clip once for its own length), else its End clip. 0 = the skill flag alone decides.
   */
  _skillFaceDur(afterFlag) {
    const front = this._modelEntry(false);
    const a = front && front.anims;
    if (!a) return 0;
    const s = (Number.isInteger(this.skillIndex) && a.skills && a.skills[this.skillIndex]) || a.skill;
    if (!s || typeof s !== 'object' || s.via === 'attack') return 0;
    const durs = (front && front.animations) || {};
    const dur = (n) => (typeof n === 'string' && Number.isFinite(durs[n]) ? durs[n] : 0);
    if (!afterFlag) return !s.begin && !s.end && s.loop !== a.idle ? dur(s.loop) : 0;
    return dur(s.end);
  }

  /**
   * Load the model the unit wants when it is not the one shown or loading (Front ⇄ Back: its direction, or it went down /
   * stood up again). A swap replaces the model in place (_acquireSpine: no diamond in between; a fall or a deploy clip
   * goes on where it is). Nothing before the first model was asked for (no manifest entry yet).
   */
  _syncModel() {
    if (this.entry && this._wantsBack() !== !!this.entryBack) this._loadSpine();
  }

  /** The model's horizontal draw sign: −1 when it is drawn mirrored (facing left; an enemy's own quirks applied). */
  modelFlip() {
    return (this.isEnemy ? (ENEMY_MODEL_FACES_LEFT ? -this.visFacing : this.visFacing) : this.visFacing) * (this.mirrorX ? -1 : 1);
  }

  /**
   * Where a bone of the model is drawn now (render/vfx/mounts.js: the client's BoneFollower mount points — Muzzle, the
   * Special points — move with the skeleton): the first of `names` the skeleton has, as `out.x` tiles along the
   * screen's right from the feet (the facing applied), `out.up` tiles up the model (UNIT.modelScale and the enemy factors
   * applied: the scale the model is drawn at), `out.angle` the bone's angle in the skeleton (degrees counter-clockwise
   * from its x axis, before the facing) and `out.flip` the draw sign; null when no model is drawn or none of the names
   * is a bone of it. `strike`: the bone as the attack clip playing now poses it at its strike frame (SpineActor
   * strikePose — a shot leaves the muzzle at the attack's OnAttack frame, whatever frame the model was last posed in:
   * a swung staff moves 0.3 tiles in a frame); else a clip started since the model was last posed (an attack nobody
   * wound up starts at its strike frame, a wind-up just began) is read at its own pose at its track time (bonePose:
   * not the previous clip's the cross-fade still shows).
   * @param {string|string[]} names
   * @param {{ x: number, up: number, angle: number, flip: number }} [out]
   * @param {boolean} [strike]
   * @param {number[]} [local] (fork) a point in the bone's own frame (skeleton units) instead of its origin: the
   *   Steam Knight's barrel tip on his Cannon_A bone (render/steamKnightFx.js SK_MUZZLE)
   * @param {{ anim: any, time: number }|null} [pose] (fork) the bone as that clip poses it at that time (bonePose), in
   *   place of the frame drawn now: the Steam Knight's barrel at a shot's full recoil (steamKnightFx.js skShotPose)
   */
  boneOffset(names, out = { x: 0, up: 0, angle: 0, flip: 1 }, strike = false, local = null, pose = null) {
    const a = this.actor;
    const sp = a && this.spineReady && !this.destroyed ? a.spine : null;
    const sk = sp && sp.skeleton;
    if (!sk || typeof sk.findBone !== 'function') return null;
    let b = null;
    for (const n of Array.isArray(names) ? names : [names]) if (n && (b = boneOf(sk, n))) break;
    if (!b) return null;
    const hit = pose && pose.anim ? pose : strike && typeof a.strikePose === 'function' ? a.strikePose() : null;
    if (hit) b = bonePose(sp, b, hit.anim, hit.time) || b;
    else if (!a._applied && !a.frozen) b = bonePose(sp, b) || b;
    // pixi-spine keeps the bone's world transform in `matrix` (skeleton space, y down; spine-ts's worldX / worldY else)
    const m = b.matrix;
    let tx = m ? m.tx : b.worldX, ty = m ? m.ty : b.worldY;
    if (local && m) { tx += m.a * local[0] + m.c * local[1]; ty += m.b * local[0] + m.d * local[1]; }
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) return null;
    const flip = this.modelFlip();
    const k = UNIT.modelScale * this.modelK;
    out.x = tx * k * flip;
    out.up = -ty * k * this.modelKY;
    out.angle = m ? Math.atan2(-m.b, m.a) * (180 / Math.PI) : (typeof b.getWorldRotationX === 'function' ? -b.getWorldRotationX() : 0);
    out.flip = flip;
    return out;
  }

  /**
   * Re-orient an operator / summon (UP|RIGHT|DOWN|LEFT, any case; the direction wheel's live preview and the stored
   * m.private `dir`). Mirrors for LEFT, swaps to the Back model for UP (and back) when the model differs.
   */
  setDir(dir) {
    if (this.isEnemy || this.destroyed) return;
    const d = unitDir({ dir, facing: this.facing });
    if (typeof dir !== 'string' || d === this.dir) return;
    this.dir = d;
    this.info.dir = d;
    this.hasDir = true;
    this.facing = d === 'LEFT' ? -1 : 1;
    this.visFacing = this.facing;
    this._syncModel();
  }

  _releaseEntry(entry) {
    try { this.ctx.assets?.spine?.release(entry); } catch { /* ignore */ }
  }

  /**
   * 魔王 T1 过往尘埃 的「微尘」: b.snap `motes` → { n, wide } (sync). render/motes.js draws `n` sprites of her model's
   * own `C_Eff_Moire_B` region circling her (the official slots `C_Eff_Moire_B` / `B2` / `B3` are attached at runtime in
   * the real client, and every animation leaves them empty); the ring lives inside the spine container so it inherits
   * the model's scale, facing and alpha. Orbit: the hidden 5★'s parameters (1.15 tiles, 30°/s), S2's wider
   * `outside_radius` (2 tiles) comes as `wide`. `n` drops when a mote touches an operator (it comes back 6 s later).
   * The 4★'s ring is decoration only: her collision is a whole-circle check, so the drawn positions do not decide
   * anything. The hidden 5★'s ring is not drawn yet (its kit publishes no `motes`). No state, no model or no motes:
   * nothing is drawn (and the ring is torn down). (fork, 2026-12-12) The client's motes are her talent's orbiting
   * projectiles, drawn as their own flying effects: while the official layer shows those (render/vfx/motefx.js marks
   * `officialMotes`) this ring is not drawn; it stays the look with 官方特效 off or the effects not installed.
   */
  _syncMotes(dt) {
    const st = this.motes;
    if (!st || !(st.n > 0) || this.officialMotes) {
      if (this.moteRing) { this.moteRing.destroy(); this.moteRing = null; }
      return;
    }
    const spine = this.actor && this.spineReady ? this.actor.spine : null;
    if (!spine) return;                               // no model yet (or the fallback picture): nothing to circle
    if (!this.moteRing) {
      this.moteRing = new MoteRing({ PIXI: this.P, getTexture: () => this.actor?.effectTexture?.('C_Eff_Moire_B', 'C_Eff_Moire_B') });
      spine.addChild(this.moteRing.root);
    }
    this.moteRing.setState(st.n, st.wide);
    this.moteRing.update(dt);
  }

  /** Destroy the current Spine actor and release its asset entry (model swap / destroy). */
  _dropActor() {
    if (this.moteRing) { this.moteRing.destroy(); this.moteRing = null; }
    if (this._skArm) { this._skArm.split(false); this._skArm.destroy(); this._skArm = null; }
    this._plane = null;   // (fork) the next model's skin has its own plane depth (_planeDepth)
    this._tint = undefined;   // the next model gets the current tint on its first frame (a knocked-down one its grey)
    const old = this.actor;
    this.actor = null;
    this.spineReady = false;
    if (old) { try { old.destroy(); } catch { /* ignore */ } }
    if (this._actorEntry) this._releaseEntry(this._actorEntry);
    this._actorEntry = null;
  }

  /**
   * (fork) This unit's model-plane depth along the camera's view (unitDepthKey): its official skin's (render/vfx index)
   * once the index is in, else PLANE_DEPTH by side.
   */
  /**
   * (fork) An operator standing in the Steam Knight's shadow is drawn darker (the user, 2026-11-27: "something to give
   * off the feeling that he's covering for the operators he's on"): full shade at his feet, none at the shadow's edge
   * (SK_SHADOW.width across, a ground ellipse), eased in and out over a quarter second as he lands, leaps or dies.
   */
  _skShade(tint, dt) {
    const k = this.ctx.skFront?.v;
    let want = 0;
    if (k && k !== this && k.alive && !k.destroyed && !(k.lift > 0) && k.root?.visible !== false) {
      const rx = SK_SHADOW.width / 2, ry = rx * SK_SHADOW.depthK;
      const dx = (this.x + this.gx - (k.x + k.gx)) / rx, dy = (this.y + this.gy - (k.y + k.gy)) / ry;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < 1) want = SK_SHADOW.shade * (1 - d * d);
    }
    const cur = this._skShadeK || 0;
    const step = dt / 0.25;
    this._skShadeK = want > cur ? Math.min(want, cur + step) : Math.max(want, cur - step);
    return this._skShadeK > 0.001 ? mixTint(tint, SK_SHADOW.color, this._skShadeK) : tint;
  }

  _planeDepth() {
    if (this._plane != null) return this._plane;
    const skin = this.ctx.skinOfView ? this.ctx.skinOfView(this) : undefined;
    if (skin === undefined) return this.isEnemy ? PLANE_DEPTH.enemy : PLANE_DEPTH.ally;   // index not loaded yet
    const d = skinPlaneDepth(skin);
    this._plane = d ?? (this.isEnemy ? PLANE_DEPTH.enemy : PLANE_DEPTH.ally);
    return this._plane;
  }

  /** An attack was made (b.ev 'atk'). `target` = view or null. */
  onAttack(target, now, kind) {
    if (!this.alive) return;
    this._attackForm(kind);
    this._pendingDeployElapsed = null;
    // a one-off cast (PROJ[kind].once: 暴鸰's bomb drop) is no attack rhythm: its clip plays once at its own speed
    const once = !!PROJ[kind]?.once;
    if (!once) {
      if (this.lastAtk >= 0) {
        // the real gap between two attacks: the first one replaces the estimate (no slow-motion ramp-in), later ones
        // follow a real change at once and only smooth tick-sized wobble (render/attackRate.js). With a sim-known
        // interval only that small wobble is taken: a long gap is a pause, not a slower rhythm.
        const r = nextAtkInterval(this.atkInterval, now - this.lastAtk, this.atkSeen, { authoritative: this.atkKnown });
        this.atkInterval = r.interval;
        if (r.measured) this.atkSeen = true;
      }
      this.lastAtk = now;
    }
    // operators keep their deploy direction (research 09 §1.2); an enemy turns toward the target
    this._faceAttack(target);
    if (target) {
      const dx = target.x - this.x, dy = target.y - this.y, len = Math.hypot(dx, dy) || 1;
      this.lungeDir.x = dx / len; this.lungeDir.y = dy / len;
    }
    this.lunge = 1;
    this._shotKind(kind, target);
    if (this.actor) {
      this.actor.castStrike?.(this._takeStrike(now) || this._stanceStrike());
      this.actor.attack(this.atkInterval, once); // game seconds: the actor's clock runs in game time
    }
    // a 回环射手's throw: the disc leaves her hand with the shot (DISC_HOME)
    if (kind === 'boomerang') this.boomerangThrown();
  }

  /**
   * (fork, 2026-12-13) A 回环射手 threw a disc: her 'boomerang' attack, or a follow-up shot of it that comes back
   * (render/vfx/wiring.js: 跃跃 S2's second disc `projectile_chr_caper_s2_1`). She wears DISC_OUT until each is caught.
   */
  boomerangThrown() {
    this.discsOut++;
    this._wearDisc();
  }

  /**
   * (fork, 2026-12-13) A 回环射手's disc back in her hand: the drawn boomerang reached her (render/fx/projectiles.js
   * `_catch`, render/vfx/wiring.js the flight's way back). Once none is out she wears DISC_HOME again. A throw whose way
   * back is not drawn (a plugin's shot) comes home with her next attack's wind-up, as the client's OnAttackCastStart.
   */
  boomerangCaught() {
    if (this.discsOut > 0) this.discsOut--;
    if (!this.discsOut) this._wearDisc();
  }

  /** (fork) A 回环射手's model wears DISC_HOME while no disc is out, DISC_OUT otherwise; other units: nothing. */
  _wearDisc() {
    if (this.loopshooter && this.actor && typeof this.actor.wearSkins === 'function') this.actor.wearSkins(this.discsOut > 0 ? DISC_OUT : DISC_HOME);
  }

  /**
   * The sim says this unit's attack interval CHANGED (`b.ev` ['rate', id, seconds], EV.RATE): a skill or an attack-speed
   * buff/debuff landed (`s.interval`). It is authoritative, so the attack clip is paced right on the NEXT wind-up instead
   * of waiting for this view to measure two attacks by itself. Later measured gaps still smooth into it.
   * @param {number} seconds the sim's attack interval
   */
  /**
   * A spawn for a unit whose view already exists (#729): a 重生 or a second life reuses the object, so the pacing state
   * starts over from this spawn's info. Without it `rateSeen` would keep the previous life's interval and skip the fresh
   * UnitInfo — the one case where "an event outranks the spawn info" does not hold.
   * @param {{ atkInterval?: number } | null | undefined} info the spawn's UnitInfo
   */
  respawn(info) {
    if (info) {
      // (fork) the sim's UnitInfo carries no outfit: keep the one the view was built with (its drawn model and the
      // effects' outfit twins and mount points, render/vfx/wiring.js skinOfView / skinKey). Without this a spawn that
      // came after the view was built left the body in the outfit and every later effect in the default look, at the
      // default skin's points (泥岩 in 黑曜石: her S3 hammer blast 1.3 tiles left, at her feet)
      const model = this.info?.model;
      this.info = info;
      if (this.info.model == null && model != null && info.side !== 'enemy') this.info.model = model;
    }
    this.rateSeen = false;
    this.atkSeen = false;
    this.atkKnown = Number.isFinite(Number(this.info && this.info.atkInterval)) && Number(this.info.atkInterval) > 0;
    this.atkInterval = startAtkInterval(this.info && this.info.atkInterval, this.atkInterval);
    if (this.actor) this.actor.interval = this.atkInterval;
  }

  setAtkInterval(seconds) {
    const v = Number(seconds);
    if (!Number.isFinite(v) || v <= 0) return;
    this.atkInterval = clampAtkInterval(v);
    this.rateSeen = true;   // an event value outranks the spawn-time UnitInfo (see sync)
    this.atkSeen = true;
    this.atkKnown = true;      // the sim is authoritative from here on (the gaps measured later only smooth into it)
    if (this.actor) this.actor.interval = this.atkInterval;
  }

  /**
   * A fortress: this attack's kind ('none' = its melee) picks the clip set the coming attack plays; a lord: where its
   * target stands (meleeReach). Without a target the last set stays.
   */
  _shotKind(kind, target) {
    if (this.fortress) this.shot = !kind || kind === 'none' ? 'melee' : 'ranged';
    else if (this.lord && target) this.shot = this.meleeReach(target) ? 'melee' : 'ranged';
    else if (this.agent && target) this.shot = this.blocksTarget(target) ? 'melee' : 'ranged';
    else return;
    if (this.actor) this.actor.shot = this.shot;
  }

  /**
   * (fork) The kind of an attack cast whose hit is not in sight yet (render/app/windup.js windCasts), or null when the
   * view cannot tell: a fortress's, as the sim's rule has it (server/sim/ai.js acquireTargets: melee on the enemy it
   * blocks or one on its own tile, 'none', else its cannon, the 'bomb' of server/sim/professions.js). Its first attack's
   * cast starts before the hit is in sight and fell back to 'none', so Ashlock's and Horn's first shell was cast on the
   * melee clip (Ashlock's Attack02, its muzzle at her feet) and left it there. A blocked enemy stands on its blocker's
   * tile (blocksTarget's assumption, not a new one).
   */
  castKind(target) {
    if (!this.fortress || !target) return null;
    return Math.abs(target.x - Math.round(this.x)) <= 0.5 && Math.abs(target.y - Math.round(this.y)) <= 0.5 ? 'none' : 'bomb';
  }

  /**
   * A lord's melee reach, as the sim's lord dmgMul has it: the target blocked by it or on its own tile or the one in
   * front. The view has no blocking state: [ASSUMED] the target within half a tile of either centre stands for both
   * (a blocked enemy stands on its blocker's tile).
   */
  /**
   * (fork) A 情报官 / agent (伊内丝 Ines) strikes in melee the enemy it blocks and throws its shadow otherwise. The view
   * knows an enemy is blocked (UF.BLOCKED), not by whom: [ASSUMED] a blocked target within half a tile of this unit's
   * own tile is blocked by it (a blocked enemy stands on its blocker's tile).
   */
  blocksTarget(target) {
    if (!(target.flags & UF.BLOCKED)) return false;
    return Math.abs(target.x - Math.round(this.x)) <= 0.5 && Math.abs(target.y - Math.round(this.y)) <= 0.5;
  }

  meleeReach(target) {
    const [sx, sy] = DIR_STEP[this.dir] || DIR_STEP.RIGHT;
    const near = (cx, cy) => Math.abs(target.x - cx) <= 0.5 && Math.abs(target.y - cy) <= 0.5;
    const r = Math.round(this.y), c = Math.round(this.x);
    return near(c, r) || near(c + sx, r + sy);
  }

  /**
   * Face this attack's target. An enemy turns when the target is not straight ahead (|dx| > 0.1); an operator keeps
   * its deploy direction (research 09 §1.2). The wind-up uses the same rule the moment its clip starts (GitHub #869):
   * the strike used to be the first time the model turned, so a blocker redeployed behind a walking enemy was swung
   * at while the model still faced the old walk.
   */
  _faceAttack(target) {
    if (!target || !this.isEnemy) return;
    const dx = target.x - this.x;
    if (Math.abs(dx) > 0.1) this.visFacing = dx < 0 ? -1 : 1;
  }

  /**
   * An attack by this unit is `lead` game seconds ahead in the snapshot buffer: start the Spine attack wind-up now
   * so the strike frame lines up with the attack. True once started (then stop calling for that attack). `kind` = the
   * 'atk' projKind (a one-off cast winds up at the clip's own speed). `target` = that attack's view: the model faces
   * it as the clip starts, by the same rule as onAttack, and (fork) a lord or agent picks its melee or ranged clips by it.
   */
  windUp(lead, kind, castSlot = null, interval = this.atkInterval, target = null) {
    if (!this.alive || !this.actor || !this.spineReady) return false;
    this._attackForm(kind);
    this._shotKind(kind, target);
    this.actor.castStrike?.(this._strikeClip(castSlot) || this._stanceStrike());
    const ok = this.actor.windUp(clampAtkInterval(interval), lead, !!PROJ[kind]?.once);
    if (!ok) this.actor.castStrike?.(null);
    else {
      this._faceAttack(target);
      // the client's BoomberangTrait.OnAttackCastStart: the attack's cast starts with the disc in hand (DISC_HOME)
      if (kind === 'boomerang' && this.discsOut) { this.discsOut = 0; this._wearDisc(); }
    }
    return ok;
  }

  /**
   * (fork) An attack cast starts (the sim's ['atkCast', id, windUp], render/app/windup.js windCasts): the attack clip from its
   * first frame — `elapsed` game s into it when the cast is rendered late —, at the speed that lands its strike frame
   * `windUp` after the cast start (SpineActor.castAttack), facing `target`. True once started.
   */
  castAttack(windUp, elapsed, kind, target = null) {
    if (!this.alive || !this.actor || !this.spineReady || typeof this.actor.castAttack !== 'function') return false;
    this._attackForm(kind);
    this._shotKind(kind, target);
    this.actor.castStrike?.(this._stanceStrike());
    const ok = this.actor.castAttack(windUp, elapsed);
    if (!ok) this.actor.castStrike?.(null);
    else this._faceAttack(target);
    return ok;
  }

  /**
   * (fork) An attack cast the sim cut (['atkCancel'], render/app/windup.js windCasts): back to rest now, as the official
   * client's interrupted cast. Nothing while no swing is wound up.
   */
  cancelWindUp() {
    this.actor?.cancelWindUp?.();
  }

  onHit() { this.flash = 1; }

  setSkill(on) {
    // (fork) a start, once — the event and the snapshot flag both say it (skillCasts)
    if (on && !this.statuses.has('skill')) this.skillCasts++;
    if (on) this.statuses.add('skill'); else this.statuses.delete('skill');
    if (on && !(this.info.defId === 'enemy_1533_stmkgt' && !this.isEnemy)) this._castRoles();
    if (this.actor && !(this.info.defId === 'enemy_1533_stmkgt' && !this.isEnemy)) this.actor.setSkill(on);
    // (fork) a form the skill holds (FORMS `skillEnd`: 泥岩 S3's sleep / awake) ends with it, after the actor left the
    // skill, so its leaving clip (Skill_2_End) is the one that plays
    if (!on && this._formSpec()?.skillEnd) this.setForm(null);
    // a cast whose animation only the Front model has: turn that model round now, the Back one after the clip (or its
    // End) played out — _skillFacesFront / _faceHold
    if (this._skillFacesFront()) {
      const d = this._skillFaceDur(!on);
      if (d > 0) this._faceHold = Math.max(this._faceHold, d);
      this._modelDirty = true;
    }
  }

  /**
   * The skill slot an enemy casts (the sim's `cast` event; PR #275 by @xcdoge): its clip set swaps to that slot's skill
   * clip (`anims.skills`, a multi-skill boss's Skill_01..04), which the SKILL flag right after plays. The same slot again
   * or a non-slot changes nothing.
   */
  setSkillSlot(index) {
    if (!Number.isInteger(index) || index < 0 || index === this.skillIndex) return;
    this.skillIndex = index;
    if (this.actor) this.actor.setSkillIndex(index);
  }

  /**
   * The sim's `cast` event at render time `now` (render/app.js, after setSkillSlot): a slot whose clip is `strike`
   * (tools/assets/spine.mjs PREFAB_SPINE_ROLES: an attack-class skill the sim casts in its attack's `before` hook —
   * 杰斯顿·威廉姆斯, “碎铳之簧”) is the attack of the same tick, so the next attack (onAttack, within STRIKE_WINDOW) plays that
   * clip in place of the attack clip. Any other slot changes nothing here.
   */
  onCast(index, now, turnClip = null) {
    this._cast = this._strikeClip(index) ? { index, t: now } : null;
    if (turnClip != null) this._turnCast(index, turnClip);
  }

  /**
   * The clip of an attack-class skill cast in the attack's turn (the sim's ['cast', id, slot, dur, clip]; enemies.js
   * attackTurnSkill — no 'atk' comes with it): the slot's clip (`anims.skills[slot]`, else the primary `anims.skill`) when
   * its official ability names one (`clip` > 0: the §35.29 / §35.52 tables, 昆图斯's), else null — the attack clip
   * [ASSUMED: an attack-class ability with an empty `_animKey` shows the unit's attack; DESIGN §35.57].
   */
  _turnClip(index, clip) {
    if (!(clip > 0) || !this.actor) return null;
    const an = this.actor.entry?.anims || {};
    const c = an.skills?.[String(index)] || an.skill;
    return c && this.actor.has?.(c.loop) ? c : null;
  }

  /**
   * An attack-turn cast is rendered now (onCast): its clip plays once at its own speed in place of the attack — from
   * its strike frame unless the look-ahead wound it up (windUpCast) —, or the attack clip in the attack's rhythm when
   * the ability names none (DESIGN §35.57). Until then the swing it replaced showed nothing (the model stood idle).
   */
  _turnCast(index, clip) {
    if (!this.alive || !this.actor) return;
    this._pendingDeployElapsed = null;
    const c = this._turnClip(index, clip);
    this.actor.castStrike?.(c);
    this.actor.attack(this.atkInterval, !!c);
  }

  /**
   * An attack-turn cast is `lead` game s ahead in the snapshot buffer (render/app/windup.js): wind its clip up so the
   * strike frame lands with the cast, as windUp does for an attack. True once started.
   */
  windUpCast(lead, index, clip) {
    if (!this.alive || !this.actor || !this.spineReady) return false;
    const c = this._turnClip(index, clip);
    this.actor.castStrike?.(c);
    const ok = this.actor.windUp(this.atkInterval, lead, !!c);
    if (!ok) this.actor.castStrike?.(null);
    return ok;
  }

  /** The `strike` clip of skill slot `index` in this unit's model (`anims.skills`), else null. */
  _strikeClip(index) {
    if (!Number.isInteger(index) || index < 0) return null;
    const c = this.actor?.entry?.anims?.skills?.[String(index)];
    return c && c.strike ? c : null;
  }

  /** The strike clip of the cast this attack (at `now`) makes — every target's 'atk' of that tick —; null for a plain attack. */
  _takeStrike(now) {
    const c = this._cast;
    if (c && now - c.t > STRIKE_WINDOW) this._cast = null;
    return c && now - c.t >= 0 && now - c.t <= STRIKE_WINDOW ? this._strikeClip(c.index) : null;
  }

  /**
   * (fork) 薇薇安娜's skill roles on the actor (VVANA): S1's always, S3's for the cast starting now (`build`: a model built
   * mid-skill takes the running cast's), and 蓄力's clip set while it holds.
   */
  _castRoles(build = false) {
    const a = this.actor;
    if (!a || typeof a.setCastRole !== 'function' || !isVvana(this.info)) return;
    const down = this.dir === 'DOWN' && a.has('Skill_Down_3_Attack_A');
    a.setCastRole(vvanaSkillRole(this.skillIndex, Math.max(1, this.skillCasts), down));
    if (build && this.stanceOn) a.setForm(VVANA_STANCE.roles);
  }

  /** (fork) 薇薇安娜's 蓄力 on / off (VVANA_STANCE): its Begin clip and idle, then back to the manifest's idle. */
  _stance(on) {
    if (on === this.stanceOn) return;
    this.stanceOn = on;
    if (!on) this.stanceOffAt = nowMs();
    if (this.actor && isVvana(this.info)) this.actor.setForm(on ? VVANA_STANCE.roles : null, on ? VVANA_STANCE.change : null);
  }

  /** (fork) The clip 薇薇安娜's attack swings in 蓄力 (or just out of it: its cast spent the charges) — VVANA_STRIKE —, else null. */
  _stanceStrike() {
    return this.stanceOn || nowMs() - this.stanceOffAt <= VVANA_STRIKE_GRACE_MS ? VVANA_STRIKE : null;
  }

  onDeploy() {
    this.fadeIn = 0;
    this.skillCasts = 0;
    this._stance(false);
    if (!this.alive) this.revive();
    this._pendingDeployElapsed = this.actor ? null : 0;
    if (this.actor) this.actor.deploy();
  }

  /**
   * A prep piece lands (PR #416 by @Cromemadnd; see the header): its Start clip again — a model still loading continues it
   * by the time gone (onDeploy, 0.2.3) — and its landing sound, once. Refused (false) for anything but an idle prep piece
   * (a battle unit, one dying, lifted by a drag, or in another clip) and for a piece whose Start already plays: a second
   * trigger of the same landing — a purchase then a move, the round start's replay over a piece just put down — changes
   * nothing and sounds nothing. Refused in a hidden tab too: no frame shows it there, and the clip and the suspended audio
   * would only play it, stale, once the tab is back.
   * @returns {boolean} whether the Start clip started and the landing sound was asked for
   */
  land() {
    if (this.destroyed || !this.prep || this.isEnemy || !this.alive || this.dying > 0 || this.lift > 0) return false;
    if (globalThis.document?.hidden) return false;
    if (this.deploying()) return false;
    if (this.actor && this.actor.mode !== 'base') return false;
    this.onDeploy();
    this._landUntil = nowMs() + this._startDur() * 1000;
    try { this.ctx.audio?.deployCue?.({ def: this.info.spine || this.info.defId, defId: this.info.defId, kind: this.info.kind }, this.id); } catch { /* the sound never stops the landing */ }
    return true;
  }

  /**
   * Whether the Start clip plays now: on the model, owed to a model still loading (onDeploy), or a landing (land) cued less
   * than a clip ago — the last covers a model without a Start clip and a view without a model.
   */
  deploying() {
    if (this.actor && this.actor.deployElapsed() != null) return true;
    if (!this.actor && this._pendingDeployElapsed != null && this._pendingDeployElapsed < this._startDur()) return true;
    return nowMs() < this._landUntil;
  }

  /** Seconds of the Start clip of the model asked for (its manifest entry), START_CLIP_FALLBACK without one. */
  _startDur() {
    const e = this.entry;
    const name = e && e.anims && typeof e.anims.deploy === 'string' ? e.anims.deploy : null;
    const d = name && e.animations && Object.hasOwn(e.animations, name) ? Number(e.animations[name]) : NaN;
    return Number.isFinite(d) && d > 0 ? d : START_CLIP_FALLBACK;
  }

  onStatus(key, on) {
    if (typeof key !== 'string') return;
    if (on) this.statuses.add(key); else this.statuses.delete(key);
  }

  /**
   * The unit died: its Die clip plays, then it fades (unless it stays down, setDown). `instant`: it starts on the held
   * end of the clip — a unit that is already down (a field joined mid-battle, an operator entering 联防 knocked out).
   * An operator facing UP whose Back model has no Die clip (GitHub issue #25) falls with its Front model: the swap is
   * made by this frame's update (`_modelDirty` → _syncModel, after every event and snapshot of the frame, so a death
   * and a redeploy in one frame — a 突袭 jump, a 不屈 revive, a backlog after a hidden tab — load nothing); meanwhile the
   * Back model holds still (SpineActor.die), and the Front model's Die clip times the fade. The form it dies in
   * (`_dieForm`: a 傀儡师's 替身, which the sim resets right after the 'die' event) gives that model — and any built while
   * it lies down — its death clip, until it stands up again.
   */
  die(instant = false, reason = null) {
    if (!this.alive) return;
    this._pendingDeployElapsed = null;
    this.alive = false;
    this._modelDirty = true;
    this._dieForm = this._formSpec();
    const clip = reason === 'expired'
      ? (EXPIRE_DIE_CLIPS[this.info?.defId] || EXPIRE_DIE_CLIPS[this.info?.spine] || null)
      : null;
    this._dieClip = clip;
    let d = this.actor ? this.actor.die(clip) : 0;
    if (this.actor && !d) d = this._fallDur(clip);
    const rate = this.ctx.animRate?.() || 1;
    this.dieT = 0;
    this.dying = clamp(d / rate, 0.35, DIE_CLIP_MAX) + DIE_FADE_TAIL;
    // (fork) a model the game never shows whose official body was playing (`bodyOff`: the 卡尔顿) leaves at once, no
    // fall and no fade: its prefab's Character `_useSpecificDeadAnim` 1 plays its animator's Die key — `Default`, 0 s —
    // and sets the recycle delay to that clip's length, and skips the death colour tween (`_showDeadTweenColor` only
    // without it); its `_deadEffect` morphs_ghost_start_01 (the wiring's death effect) is all that shows [src: CN
    // GameAssembly.dll Character.States.DeadState.OnEnter RVA 0xAE12D0 (PlayAnimation "Die", the clip time → Character
    // +0x480), _PlayAnimation RVA 0xAE1610; CN btl_pfb_tokens_6 token_10073_morphs_ghost: DefaultSkin `_animations`
    // Die → Default, Default 0 s in the .skel]
    this.deadBodyOff = this.bodyOff;
    if (this.deadBodyOff) this.dying = 1e-3;
    this.dieDur = this.dying;
    if (instant) { this.dieT = 30; if (this.actor) this.actor.update(30); }
  }

  /** Seconds of the fall of the model the unit wants now (its manifest entry's Die clip), 0 without one. */
  _fallDur(clip = this._dieClip ?? null) {
    const a = this.ctx.assets;
    const id = this._modelId();
    return a && typeof a.spineEntry === 'function' && id ? dieClipDur(a.spineEntry(id, { back: this._wantsBack() }), clip) : 0;
  }

  /** Standing again (a redeploy, a revive): an operator facing UP gets its Back model back (this frame's update). */
  revive() {
    this.alive = true;
    this._modelDirty = true;
    // a model built while it lay in a form's death pose (_dieForm) stands up on the unit's own clips
    if (this._dieForm && this.actor && !this._formSpec()) this.actor.setForm(null);
    this._dieForm = null;
    this._dieClip = null;
    this.dying = 0; this.remove = false; this.alpha = 1;
    this.deadBodyOff = false;
    this.down = null;
    this.liftedOnce = false; // a redeployment rises like a first deployment (TAKEOFF `born`)
    this.hp = this.maxHp; this.ghostHp = this.hp;
    if (this.actor) this.actor.revive();
    // a redeployed 回环射手 holds her disc again (the trait's DoSetData; her discs out were lost with her)
    this.discsOut = 0;
    this._wearDisc();
  }

  /**
   * (dev seek/rewind) Reset transient view state and phase-lock the Spine loop before replaying a rewind preroll.
   */
  resetForSeek(phaseSec = 0, initialBase = 'idle') {
    this.alive = true;
    this.down = null;
    this.slide = null;
    this.dying = 0;
    this.dieT = 0;
    this.dieDur = 0;
    this.deadBodyOff = false;
    this.remove = false;
    this.alpha = 1;
    this.fadeIn = 1;
    this.lunge = 0;
    this.flash = 0;
    this.follow = null;
    this.gx = 0;
    this.gy = 0;
    this.flags = 0;
    this.dimmed = false;
    this._faceHold = 0;
    this._strikeHeld = 0;
    this._lastAttackAt = -Infinity;
    this.form = null;
    if (this.info) this.info.form = null;
    this._dieForm = null;
    this._dieClip = null;
    this._manifoldCombat = false;
    this.baseTint = 0xffffff;
    if (this.actor) {
      this._seekPose = null;
      this._seekHint = null;
      this._seekPhase = null;
      this._seekBase = null;
      this.actor.resetForSeek?.(phaseSec, initialBase);
    } else {
      this._seekPose = null;
      this._seekHint = null;
      this._seekPhase = phaseSec;
      this._seekBase = initialBase;
    }
  }

  /** (dev seek/rewind) Capture current Spine + orientation pose for zero-reset rewind restoration. */
  capturePose() {
    return {
      actor: this.actor?.capturePose?.() || null,
      dir: this.dir,
      facing: this.facing,
      visFacing: this.visFacing,
      form: this.form || null,
      alive: this.alive,
      dieT: this.dieT,
    };
  }

  /** (dev seek/rewind) Restore a previously captured Spine + orientation pose. */
  applyPose(pose) {
    if (!pose) return false;
    const nextForm = pose.form || null;
    if (nextForm !== (this.form || null)) {
      this.form = nextForm;
      if (this.info) this.info.form = nextForm;
      const f = this._formSpec();
      this.actor?.setForm?.(f ? f.roles : null);
    }
    if (Number.isFinite(pose.facing)) this.facing = pose.facing;
    if (Number.isFinite(pose.visFacing)) this.visFacing = pose.visFacing;
    if (Number.isFinite(pose.dieT)) this.dieT = pose.dieT;
    if (pose.dir && pose.dir !== this.dir && !this.isEnemy) this.setDir(pose.dir);
    this._seekHint = null;
    this._seekPhase = null;
    if (pose.actor) {
      if (this.actor) {
        this._seekPose = null;
        this.actor.applyPose?.(pose.actor);
      } else {
        this._seekPose = pose.actor;
      }
    }
    return true;
  }

  /** (dev seek/rewind) Apply reconstructed clip/phase hints for unplayed pre-baked ticks. */
  poseForSeek(hint) {
    if (!hint) return false;
    const nextForm = hint.form || null;
    if (nextForm !== (this.form || null)) {
      this.form = nextForm;
      if (this.info) this.info.form = nextForm;
      const f = this._formSpec();
      this.actor?.setForm?.(f ? f.roles : null);
    }
    this._seekPose = null;
    if (this.actor) {
      this._seekHint = null;
      this._seekPhase = null;
      this.actor.poseForTime?.(hint);
    } else {
      this._seekHint = hint;
      this._seekPhase = Math.max(0, (Number(hint.gt) || 0) - (Number(hint.spawnTime) || 0));
    }
    return true;
  }

  /**
   * Knocked-out state (b.snap `down` entry `[id, respawnAt, respawnTime, state, row?, col?]`, render/interp.js downAt)
   * or null; `t` = the render clock's game time. A living view is knocked down first (its Die clip plays; `instant`: a
   * view made for a unit that is already down — a field joined mid-battle — starts on the held end of the clip). While
   * down the view never fades: the Die clip's last frame stays on the tile the entry names (the view moves there when
   * it stands elsewhere: a body that went back to its home, a view built from the unit's deploy info) under the
   * redeploy ring. null on a view still down (it left for good) starts the fade; the redeploy itself comes through
   * onDeploy / revive.
   */
  setDown(d, t, instant = false) {
    if (Number.isFinite(t)) this.gameT = t;
    if (!d) {
      if (!this.down) return;
      this.down = null;
      if (!this.alive) { this.dying = DIE_FADE_TAIL; this.dieDur = DIE_FADE_TAIL; }
      return;
    }
    if (this.alive) this.die(instant);
    if (Number.isInteger(d[4]) && Number.isInteger(d[5]) && (this.x !== d[5] || this.y !== d[4])) {
      this.x = d[5]; this.y = d[4];
      this.z = this.zTarget = groundZ(this.ctx, this.x, this.y);
    }
    if (this.zTarget == null) this.z = this.zTarget = groundZ(this.ctx, this.x, this.y); // never synced: its tile top
    this.dying = 0; // no death fade while down
    const dn = this.down || (this.down = { until: 0, total: 0, state: DOWN_STATE.COUNTING });
    dn.until = Number(d[1]) || 0;
    dn.total = Math.max(0, Number(d[2]) || 0);
    dn.state = d[3] | 0;
  }

  // ---- per frame -------------------------------------------------------------------------------------------

  /** @param {number} dt real seconds @param {any} cam camera @param {number} t real clock */
  update(dt, cam, t) {
    if (this.destroyed) return;
    this._syncMotes(dt * (this.ctx.animRate?.() ?? 1));
    if (this._pendingDeployElapsed != null) this._pendingDeployElapsed += dt * (this.ctx.animRate?.() || 1);
    // a displacement's slide (slideTo): held where it stood until the snapshot with the destination is shown, then
    // eased into the sampled position (sync keeps `lx, ly` current) under a constant deceleration
    if (this.slide) {
      const sl = this.slide;
      if (this.down) this.slide = null;   // a knocked-down view lies on its tile (setDown)
      else if (!sl.live) {
        this.x = sl.sx; this.y = sl.sy;
        // the destination's snapshot never shown (the unit left the snapshots, a stalled stream): it slides to the
        // destination the fx named
        if ((sl.wait += dt) > 0.5) sl.live = true;
      } else {
        if (!sl.run) { sl.run = true; sl.ox = sl.sx - sl.lx; sl.oy = sl.sy - sl.ly; }
        const step = Math.min(dt, 0.1);                // a hidden tab's catch-up frame must not overshoot
        const v0 = sl.v;
        sl.v = Math.max(0, sl.v - sl.a * step);        // friction: the velocity decays every frame
        // the step's mean velocity — exact under a constant deceleration (the end-of-step speed fell ~D·dt/T short:
        // 9 % of a 0.18 s slide at 60 fps, then a jump onto the end)
        sl.done = Math.min(sl.D, sl.done + (v0 + sl.v) / 2 * step);
        sl.t += step;
        if (this.isEnemy && !sl.keepFacing) this.visFacing = sl.ux < 0 ? -1 : 1;
        const k = 1 - sl.done / sl.D;                  // the share of the way still to go
        this.x = sl.lx + sl.ox * k; this.y = sl.ly + sl.oy * k;
        // the clock or the spent velocity lands it on the sampled position
        if (sl.t >= sl.dur - 1e-9 || sl.done >= sl.D - 1e-9 || sl.v <= 1e-9) { this.x = sl.lx; this.y = sl.ly; this.slide = null; }
      }
    }
    this._followStep(dt);
    const P = this.P;
    // the cast's clip still on screen: once it played out and the skill is off, the Back model comes back (_skillFacesFront)
    if (this._faceHold > 0) {
      this._faceHold = Math.max(0, this._faceHold - dt * (this.ctx.animRate?.() ?? 1));
      if (!this._faceHold && !(this.flags & UF.SKILL)) this._modelDirty = true;
    }
    // the model for the state the frame's events and snapshot left (Front ⇄ Back when it went down / stood up: die, revive)
    if (this._modelDirty) { this._modelDirty = false; this._syncModel(); }
    // a failed / timed-out model load is tried again once its wait is over (SPINE_RETRY_MS; frames only: never hidden)
    if (this._retryAt && nowMs() >= this._retryAt) { this._retryAt = 0; if (!this.actor && !this._spineBusy) this._loadSpine(true); }
    // a load begun in a hidden tab and still in flight SPINE_STUCK_MS after it came back: started again (GitHub #68)
    if (this._stuckAt && nowMs() >= this._stuckAt) {
      this._stuckAt = 0;
      if (!this.actor && this._spineBusy && this.entry) { this._spineHidden = false; this.ctx.assets?.spine?.restart?.(this.entry); }
    }
    if (this.zTarget != null && this.z !== this.zTarget) {
      const d = this.zTarget - this.z;
      this.z = Math.abs(d) < 1e-3 ? this.zTarget : this.z + d * Math.min(1, dt * 12);
    }
    if (this.shadowZTarget != null && this.shadowZ !== this.shadowZTarget) {
      const d = this.shadowZTarget - this.shadowZ;
      this.shadowZ = Math.abs(d) < 1e-3 ? this.shadowZTarget : this.shadowZ + d * Math.min(1, dt * 12);
    }
    // a flyer keeps its lift through the Die clip and drops only as it fades out: the client removes the fly offset in
    // CharacterAnimator.OnFinish, when the finish state ends; a knocked-down flyer lies on the ground
    // a flyer at its prefab height, an ally in 起飞 (UF.LIFTOFF) at its TAKEOFF height (FLY_HOVER's note)
    this._hoverStep(dt);
    const p = cam.project(this.x + this.gx, this.y + this.gy, this.z + this.hover + this.lift, this.screen);
    this.placed = true;
    const s = p.s;
    // fades
    if (this.fadeIn < 1) this.fadeIn = Math.min(1, this.fadeIn + dt * 4);
    let alpha = this.fadeIn;
    if (this.down) {
      // knocked down: the Die clip ends and holds its last frame (the actor keeps its clock), no fade
      this.dieT += dt;
      alpha *= DOWN_LOOK.alpha;
    } else if (this.dying > 0) {
      this.dieT += dt;
      this.dying -= dt;
      const tail = DIE_FADE_TAIL;
      if (this.dying < tail) alpha *= Math.max(0, this.dying / tail);
      if (this.dying <= 0) { this.dying = 0; this.remove = true; alpha = 0; }
    }
    if (this.flags & UF.STEALTH) alpha *= 0.45;
    if (this.dimmed) alpha *= 0.35;
    this.alpha = alpha;

    // body placement — the 0.12-tile jolt toward the target on an attack stands in for the avatar diamond's missing attack
    // clip; a Spine model plays its own and keeps its place (GitHub #61: every ranged attack shoved the model aside)
    const lungeK = this.lunge > 0 && !(this.actor && this.spineReady) ? Math.sin(this.lunge * Math.PI) * 0.12 : 0;
    this.lunge = Math.max(0, this.lunge - dt * 5);
    const lx = this.lungeDir.x * lungeK, ly = this.lungeDir.y * lungeK;
    let bx = p.x, by = p.y;
    if (lungeK) { const q = cam.project(this.x + this.gx + lx, this.y + this.gy + ly, this.z + this.hover + this.lift, LG_P); bx = q.x; by = q.y; }
    this.root.position.set(bx, by);
    this.root.alpha = alpha;
    // (fork) the Steam Knight ally sorts by depth exactly like an operator, no special order (the user, 2026-11-27: "let's
    // get rid of special cases"). He is an enemy record, so his skin's plane would be the enemies' (PLANE_DEPTH.enemy, 5
    // over every operator of his row): as an ally he takes the allies' plane. `skFront` is his shadow's (_skShade).
    const sk = this.info.defId === 'enemy_1533_stmkgt';
    // (fork) his view built ahead at his `entrance` (steamKnightFx.js warmView) waits unseen until his first snapshot:
    // drawn at alpha 0.01 so the GPU takes his model now, not in the frame he drops in; no HUD, shadow or arm to see
    if (sk && this._seen === false) {
      this._skEarly = true;
      this.root.alpha = 0.01;
      this.hud.visible = false;
      this.shadow.visible = false;
      if (this._skArm) this._skArm.alpha = 0.01;
    } else if (this._skEarly) {   // seen: back to normal once (the culling owns these from now on)
      this._skEarly = false;
      this.hud.visible = !this.culled;
      this.shadow.visible = !this.culled;
      if (this._skArm) this._skArm.alpha = 1;
    }
    let zi = unitDepthKey(cam, this.x + this.gx, this.y + this.gy, this.lift, sk ? PLANE_DEPTH.ally : this._planeDepth());
    // ... except against the operator on the tile his feet are centred on: he draws over her (the user, 2026-11-28: "he
    // still sorts like before, it's just that he's above the operator on the 'center' tile he's on"). An operator stands
    // on her tile's centre on the allies' plane, so her key is that tile's; he takes it plus less than one column's
    // tie-break (0.001), so everyone else — the next column, the row in front — sorts against him as before
    // ... and since the pile bunker arm is its own layer (steamKnightArm), only that arm draws over her: his body goes
    // just behind her (the user, 2026-11-28, after the mock-up: "Yes"). Up in a leap both stay over everything.
    if (sk) {
      const tile = unitDepthKey(cam, Math.round(this.x + this.gx), Math.round(this.y + this.gy), 0, PLANE_DEPTH.ally);
      const arm = Math.max(zi, tile + 0.0005);
      if (this._skArm?.on && !(this.lift > 0)) zi = Math.min(zi, tile - 0.0005);
      else zi = arm;
      // the arm's key before the enemies' turn (render/app.js steamKnightArmSort)
      this._skArmZ = this.lift > 0 ? zi : arm;
      if (this._skArm) this._skArm.zIndex = this._skArmZ;
    }
    // (not his view built ahead and still unseen: steamKnightFx.js prebuild, waiting mid-board)
    if (sk && !this._skEarly) this.ctx.skFront = { v: this, z: zi };
    this.root.zIndex = zi;
    const spineGpuRec = this.actor?.spine?.__gpu;
    if (spineGpuRec) {
      spineGpuRec.depthZ = (this.ctx.unitDepthZ && this.info?.inPen && this.lift <= 0)
        ? this.ctx.unitDepthZ(this.x + this.gx, this.y + this.gy, this.z + this.hover, this._planeDepth())
        : null;
    }
    // off-screen: nothing to animate or draw (bounds / hit-testing still follow `screen`)
    if (this._cull(bx, by, s, dt)) return;
    const flip = this.modelFlip();

    // shadow (on a raised top it is drawn with that block row, else in the shadow layer under everything); an enemy
    // flyer's lies on the tile under it while its body hovers from the road (shadowZ, GitHub #277)
    const shz = this.shadowZ ?? this.z;
    // (a graphic follow carries the shadow with the body: gx, gy)
    placeOnGround(this.ctx, this.shadow, this.ctx.layers.shadow, this.y + this.gy, shz);
    const sh = cam.project(this.x + this.gx, this.y + this.gy, shz, SH_P);
    this.shadow.position.set(sh.x, sh.y);
    // (fork) the Steam Knight casts a wide shadow over the operators he guards (the user, 2026-11-27: "his shadow can
    // be bigger"); [ASSUMED] SK_SHADOW.width tiles across, waiting for the user's look
    const shw = s * (this.info.defId === 'enemy_1533_stmkgt' ? SK_SHADOW.width : this.isBoss ? 1.6 : 0.95) / this.shadow.texture.width;
    this.shadow.scale.set(shw, shw * (this.shadow.texture === shadowTexture() ? 1 : 1.05));
    this.shadow.alpha = 0.5 * alpha * (this.lift > 0 ? 0.6 : 1);

    // model / fallback
    const spineShown = this.actor && this.spineReady;
    if (spineShown) {
      if (this.swapT < 1) this.swapT = Math.min(1, this.swapT + dt * 5);
      this.fallback.alpha = 1 - this.swapT;
      this.fallback.visible = this.swapT < 1;
      const sc = s * UNIT.modelScale * this.modelK;
      const flashK = this.flash > 0 ? this.flash : 0;
      let tint = this.baseTint;
      if (this.down) tint = DOWN_LOOK.tint;
      else if (this.flags & UF.FROZEN) tint = 0x9fd4ff;
      else if (this.flags & UF.COLD) tint = 0xcfe6ff;
      if (flashK > 0) tint = mixTint(tint, 0xff8a80, flashK * 0.8);
      if (!this.isEnemy) tint = this._skShade(tint, dt);
      let animDt = dt * (this.ctx.animRate?.() || 1);
      if (this._offDt > 0) { animDt += Math.min(0.5, this._offDt); this._offDt = 0; }
      let clipFlip = false;
      if (this.actor.clipped) {
        const clip = this.ctx.clipAllowed ? this.ctx.clipAllowed() : true;
        const was = this.actor.clipOn;
        this.actor.setClipping(clip);
        clipFlip = was !== this.actor.clipOn;
      }
      // a pose that cannot change (a knocked-out operator lying in its held Die pose, a frozen model) is neither re-posed
      // nor redrawn — it would draw the same pixels again; the actor's clock still runs
      const held = !clipFlip && this.actor.poseHeld();
      // (fork) a model whose own clips hide every slot (the 卡尔顿: spine.js restoreFlatHiddenAlpha, `flatHidden`) draws
      // nothing in the game; while the official layer plays its body (its passive buff's loop, talentfx.js
      // `officialBody`) it is posed but not drawn — without that layer it keeps the restored setup alpha
      this.bodyOff = !!(this.actor.flatHidden && (this.officialBody || (!this.alive && this.deadBodyOff)));
      this._drawDirect(sc, flip, tint, animDt, held);
      if (this._skArm) this._skArm.split(true);
    } else if (this._skArm) {
      this._skArm.split(false);
    }
    // the diamond is only needed while no model shows (a cross-fade keeps whatever diamond was already up)
    if (!spineShown) this._ensurePicture();
    if (!spineShown || this.swapT < 1) {
      const size = s * UNIT.diamond * (this.isBoss ? 1.5 : 1);
      const bob = this.alive ? Math.sin(t * 2.4 + this.bob) * s * 0.03 : 0;
      this.fallback.scale.set(size / 160);
      this.fallback.position.set(0, -s * 0.08 + bob);
      this.fallback.tint = this.down ? DOWN_LOOK.tint : this.flash > 0 ? mixTint(0xffffff, 0xff8a80, this.flash) : (this.flags & UF.FROZEN ? 0x9fd4ff : 0xffffff);
      if (!this.alive) this.fallback.alpha = Math.max(0, this.fallback.alpha);
    }
    this.flash = Math.max(0, this.flash - dt * 6);

    // facing chevron on the ground, like the original's orange › (research 09 §1.2: prep and combat): own prep pieces
    // on the board (app.js sets _showFacing; bench pieces have none); battle / scouting allies whose dir is known
    const wedge = this._showFacing !== undefined ? this._showFacing && this.prep : this.hasDir && this.info.kind !== 'device';
    if (wedge && this.alive) {
      if (!this.facingArrow) {
        this.facingArrow = new P.Sprite(fxAtlas().tex.chevron);
        this.facingArrow.anchor.set(0.5);
        this.facingArrow.tint = 0xff9c33;
        this.ctx.layers.groundFx.addChild(this.facingArrow);
      }
      placeOnGround(this.ctx, this.facingArrow, this.ctx.layers.groundFx, this.y, this.z);
      // on the ground ring, 0.36 tile out along the deploy direction; rotated to the projected direction and
      // foreshortened along it (the chevron texture points right: local x = the pointing axis)
      const [sx, sy] = DIR_STEP[this.dir] || DIR_STEP.RIGHT;
      const c0 = cam.project(this.x, this.y, this.z + 0.01, FA_C);
      const fa = cam.project(this.x + 0.36 * sx, this.y + 0.36 * sy, this.z + 0.01, FA_P);
      const vx = fa.x - c0.x, vy = fa.y - c0.y;
      const len = Math.hypot(vx, vy) || 1;
      this.facingArrow.visible = this.lift <= 0;
      this.facingArrow.position.set(fa.x, fa.y);
      this.facingArrow.rotation = Math.atan2(vy, vx);
      const fs = (s * 0.22) / 64;
      const along = clamp(len / (s * 0.36 || 1), 0.35, 1.2);
      this.facingArrow.scale.set(fs * along, fs * (sy ? 1 : 0.8));
      this.facingArrow.alpha = 0.9 * alpha;
    } else if (this.facingArrow) this.facingArrow.visible = false;

    // elite aura
    if (this.aura) {
      const k = 0.35 + 0.12 * Math.sin(t * 2.2 + this.bob);
      this.aura.alpha = k;
      this.aura.scale.set((s * 1.3) / 128, (s * 1.9) / 128);
    }

    // keep the original short-circuit: many views never build an actor (prep chips, diamonds, tests), so the model
    // only counts when a spine is actually shown
    const actor = spineShown ? this.actor : null;
    // (fork) the Steam Knight fights on your side but is an enemy's tall model: his bars go above his head from his model's
    // own box, as an enemy's do, not at an operator's fixed headroom (that put them on his chest: the user, 2026-11-28, "it's
    // just on the middle of his body. Maybe move it above his head")
    const headTiles = this._headTiles = headTilesForUnit({
      isEnemy: this.isEnemy || this.info.defId === 'enemy_1533_stmkgt', isBoss: this.isBoss, spineShown,
      bounds: actor && actor.entry ? actor.entry.bounds : null,
      modelK: this.modelK, modelKY: this.modelKY,
    });
    this.screen.top = by - headTiles * s;
    // the boss HUD `hudDx` tiles beside the model, where the official prefab puts it (BOSS_HUD_DX)
    const hx = this.hudDx ? cam.project(this.x + this.hudDx, this.y, this.z + this.hover + this.lift, HUD_P).x : bx;
    // (fork, 2026-12-12) 无敌 (UF.INVULN) draws nothing of its own: the official client has no effect for the INVINCIBLE
    // flag (dump.cs: Entity.isInvincible, AbnormalFlag INVINCIBLE = 5, no effect type), only buffs that name one —
    // `common_invincible_01` as an overrideEffectKey (enemy_amiy[invincible] …), a 重生's 无敌 loop, an ability's own
    // (enemy_acdumm_invincible) —, which the official layer plays from their data (render/vfx/talentfx.js). The gold
    // ribbons drawn on every invulnerable unit (Fish 2026-10-16, #22) showed on 克莱门莎 S2's riders, among others.
    this._updateHud(dt, s, hx, by - headTiles * s, alpha, t, by);
    if (this.info.defId === 'enemy_1533_stmkgt') this._updateSkTrail(dt, s, alpha);
  }

  /**
   * Glowing solid golden trail behind Allied Steam Knight when ASPD >= 150 (#144), with sub-frame interpolation
   * between frames so high-ASPD movement and charges stay smooth instead of breaking into sparse segments.
   */
  _updateSkTrail(dt, s, alpha) {
    const pts = this._skTrailPts || (this._skTrailPts = []);
    const maxAge = 0.35;
    for (let i = pts.length - 1; i >= 0; i--) {
      pts[i].age += dt;
      if (pts[i].age > maxAge) pts.splice(i, 1);
    }
    const airForm = this.form === 'skLeapUp' || this.form === 'skLeapUp2' || this.form === 'skDrop' || this.form === 'skDrop2';
    const show = !this.prep && this.alive && this._skTrailOn && !this.skUp && !airForm && !this._skReborn;
    if (show) {
      const wx = this.x + this.gx;
      const wy = this.y + this.gy;
      const wz = this.z + this.hover + this.lift + 0.55;
      const prev = pts.length ? pts[pts.length - 1] : null;
      if (prev && !prev.gap) {
        const d = Math.hypot(wx - prev.wx, wy - prev.wy);
        if (d > 3.5) {
          pts.push({ wx, wy, wz, age: 0, gap: true });
        } else if (d > 0.2) {
          const sub = Math.min(12, Math.ceil(d / 0.15));
          for (let k = 1; k < sub; k++) {
            const f = k / sub;
            pts.push({
              wx: prev.wx + (wx - prev.wx) * f,
              wy: prev.wy + (wy - prev.wy) * f,
              wz: prev.wz + (wz - prev.wz) * f,
              age: prev.age * (1 - f),
              gap: false,
            });
          }
          pts.push({ wx, wy, wz, age: 0, gap: false });
        } else if (d > 0.015) {
          pts.push({ wx, wy, wz, age: 0, gap: false });
        }
      } else {
        pts.push({ wx, wy, wz, age: 0, gap: false });
      }
    } else if (pts.length && !pts[pts.length - 1].gap) {
      pts[pts.length - 1].gap = true;
    }
    if (pts.length < 2) {
      if (this._skTrail) this._skTrail.clear();
      return;
    }
    if (!this._skTrail && this.ctx?.layers?.fx) {
      this._skTrail = new this.P.Graphics();
      this.ctx.layers.fx.addChild(this._skTrail);
    }
    const g = this._skTrail;
    if (!g) return;
    g.clear();
    const cam = this.ctx.cam;
    const roundCap = this.P.LINE_CAP?.ROUND ?? 'round';
    const tmp = { x: 0, y: 0 };
    const proj = pts.map((pt) => {
      cam.project(pt.wx, pt.wy, pt.wz, tmp);
      return { x: tmp.x, y: tmp.y, k: Math.max(0, 1 - pt.age / maxAge), gap: pt.gap };
    });
    for (let i = 1; i < proj.length; i++) {
      const a = proj[i - 1], b = proj[i];
      if (a.gap) continue;
      const k = Math.min(a.k, b.k);
      if (!(k > 0.02)) continue;
      const w = Math.max(2, s * 0.22 * k);
      g.lineStyle({ width: w * 1.9, color: 0xffb42a, alpha: 0.32 * k * alpha, cap: roundCap });
      g.moveTo(a.x, a.y); g.lineTo(b.x, b.y);
      g.lineStyle({ width: w, color: 0xffe885, alpha: 0.85 * k * alpha, cap: roundCap });
      g.moveTo(a.x, a.y); g.lineTo(b.x, b.y);
    }
  }

  /**
   * Viewport culling: true (and everything hidden) while the unit's body lies outside the viewport with a margin.
   * Dying units are never culled (their fade must finish and remove the view).
   */
  _cull(bx, by, s, dt) {
    const vp = this.ctx.viewport ? this.ctx.viewport() : null;
    let off = false;
    if (vp && !(this.dying > 0) && !this.lift) {
      const m = s * 1.3;
      off = bx < -m || bx > vp.width + m || by < -m * 0.5 || by - s * 3.6 > vp.height;
    }
    if (off !== this.culled) {
      this.culled = off;
      this.root.visible = !off;
      this.hud.visible = !off;
      this.shadow.visible = !off;
      if (off) { if (this.facingArrow) this.facingArrow.visible = false; this.blockIcon.visible = false; }
    }
    if (off) this._offDt += dt * (this.ctx.animRate?.() || 1);
    return off;
  }

  _updateHud(dt, s, x, y, alpha, t, feetY = y) {
    const prep = this.prep;
    const showBars = !prep && this.alive && this.info.kind !== 'item';
    const damaged = this.hp < this.maxHp - 0.5;
    const showHp = showBars && (!this.isEnemy || damaged || this.isBoss) && !NO_HP_BAR.has(this.info.defId);
    const bw = clamp(s * (this.isBoss ? UNIT.bossBarWidth : UNIT.barWidth), 24, this.isBoss ? 260 : 96);
    const bh = clamp(s * (this.isBoss ? 0.12 : 0.075), 3, this.isBoss ? 12 : 7);
    // a knocked-down operator's HUD is its redeploy ring alone, drawn at full strength over the greyed model
    this.hud.alpha = this.down ? this.fadeIn : this.dying > 0 ? 0 : alpha;
    let sx = this.shake > 0 ? Math.sin(t * 90) * this.shake * 10 : 0;
    this.shake = Math.max(0, this.shake - dt);
    const x0 = x - bw / 2 + sx;
    let cy = y - 4;
    // HP
    this.hpBg.visible = this.hpFill.visible = this.hpGhost.visible = showHp;
    if (showHp) {
      const k = this.maxHp > 0 ? clamp(this.hp / this.maxHp, 0, 1) : 0;
      if (this.ghostHp < this.hp) this.ghostHp = this.hp;
      else this.ghostHp = Math.max(this.hp, this.ghostHp - this.maxHp * dt * 0.9);
      const g = this.maxHp > 0 ? clamp(this.ghostHp / this.maxHp, 0, 1) : 0;
      this.hpBg.position.set(x0 - 1, cy); this.hpBg.width = bw + 2; this.hpBg.height = bh + 2;
      this.hpGhost.position.set(x0, cy); this.hpGhost.width = bw * g; this.hpGhost.height = bh;
      this.hpFill.position.set(x0, cy); this.hpFill.width = bw * k; this.hpFill.height = bh;
      if (!this.isEnemy) this.hpFill.tint = k < 0.3 ? COLORS.hpAllyLow : COLORS.hpAlly;
    }
    // 业火 我执: her HP sits on the 1-HP floor and the damage past it fills a pool — the red bar over the drained green one
    const neg = showHp ? this.neg : 0;
    this.negFill.visible = neg > 0;
    if (neg > 0) { this.negFill.position.set(x0, cy); this.negFill.width = bw * neg; this.negFill.height = bh; }
    // 屏障 (b.snap `sh`): over the current HP, from its right end leftwards, as the official HUD — a barrier of r × max HP
    // covers r / (1 + r) of the current HP bar (400 % → 80 %), never all of it; a hit-count shield (no amount) keeps the
    // thin bar above
    const barrier = showHp && this.barrier > 0 && this.maxHp > 0 ? barrierShare(this.barrier / this.maxHp) * clamp(this.hp / this.maxHp, 0, 1) : 0;
    this.barrierFill.visible = barrier > 0;
    if (barrier > 0) {
      const k = clamp(this.hp / this.maxHp, 0, 1);
      this.barrierFill.position.set(x0 + bw * (k - barrier), cy); this.barrierFill.width = bw * barrier; this.barrierFill.height = bh;
    }
    const shielded = showHp && (this.flags & UF.SHIELD) && !(barrier > 0);
    this.shieldBar.visible = !!shielded;
    if (shielded) { this.shieldBar.position.set(x0, cy - bh / 2 - 1); this.shieldBar.width = bw; this.shieldBar.height = Math.max(1.5, bh * 0.35); }
    // SP — or, while an ammo skill runs, its magazine: yellow cells, one per round, emptying from the right (b.snap `ammo`;
    // the SP bar's own fraction, ammoLeft / ammoMax, is the same width). Without an `ammo` row the bar is the plain SP bar.
    const ammo = !this.isEnemy ? this.ammo : null;
    const showSp = showBars && !this.isEnemy && (this.spMax > 0 || !!ammo);
    this.spBg.visible = this.spFill.visible = showSp;
    const spH = Math.max(2, bh * (ammo ? AMMO_BAR.height : 0.6));
    let ready = false;
    let sy = 0;
    if (showSp) {
      const active = !!(this.flags & UF.SKILL);
      const k = ammo ? ammo[0] / ammo[1] : clamp(this.sp / this.spMax, 0, 1);
      ready = !active && k >= 0.999;
      sy = cy + bh / 2 + spH / 2 + 1.5;
      this.spBg.position.set(x0 - 1, sy); this.spBg.width = bw + 2; this.spBg.height = spH + 2;
      this.spFill.position.set(x0, sy); this.spFill.width = bw * k; this.spFill.height = spH;
      this.spFill.tint = ammo ? COLORS.ammo : active ? COLORS.spActive : ready ? COLORS.spReady : COLORS.sp;
      this._spY = sy;
    }
    this._updateAmmoCuts(showSp && !!ammo, ammo, x0, sy, bw, spH);
    this.spGlow.visible = ready;
    if (ready) {
      const pulse = 0.55 + 0.35 * Math.sin(t * 6);
      this.spGlow.position.set(x0 + bw, this._spY);
      this.spGlow.scale.set((spH * 5) / 128);
      this.spGlow.alpha = pulse;
    }
    if (this._skGauge) {
      this._skGauge.update(dt, t, { show: showBars, x0, bw, cy, bh, g: this.skGauge,
        feed: (d) => (this.skGauge = gaugeEvent(this.skGauge, d, true)) });
    }
    // tier chip (left of the bars in battle; above the head in prep)
    if (this.chip) {
      const cs = clamp(s * (prep ? 0.24 : 0.19), 11, 28) / 44;
      this.chip.scale.set(cs);
      this.chip.visible = this.alive;
      if (prep) this.chip.position.set(x, y - this.chip.height / 2 + 2);
      else this.chip.position.set(x0 - this.chip.width / 2 - 1, cy + (showSp ? spH / 2 : 0));
    }
    // status icons row above the bars
    const icons = this._iconKeys();
    const isz = clamp(s * 0.26, 12, 26);
    const iy = cy - bh / 2 - isz / 2 - 3;
    for (let i = 0; i < this.icons.length; i++) {
      const ic = this.icons[i];
      const key = icons[i];
      const mark = this.iconMarks[i];
      if (!key || !this.alive || prep) { ic.visible = false; this._hideIconMark(mark); continue; }
      const tex = statusTexture(key);
      if (!tex) { ic.visible = false; this._hideIconMark(mark); continue; }
      ic.texture = tex;
      ic.visible = true;
      ic.width = ic.height = isz;
      ic.position.set(x - ((icons.length - 1) * (isz + 2)) / 2 + i * (isz + 2), iy);
      this._updateIconMark(mark, key, ic.position.x, iy, isz, alpha);
    }
    // 狼影 pips under the bars (b.snap `wolves`), then the purses and — 设置「显示弹药与能量数量」 on (off by default) —
    // the stored energies (b.snap `coins` / `energy`); the element gauge (b.snap `elem`) under the feet; redeploy
    // ring above a knocked-down operator (b.snap `down`). The same switch first puts the magazine's count right under
    // the ammo bar, and the rows below move down by its height.
    let rowsTop = cy + bh / 2 + (showSp ? spH + 1.5 : 0);
    rowsTop += this._updateExtraSpBars(showBars && !this.isEnemy && Array.isArray(this.extraSp) && this.extraSp.length > 0, x0, rowsTop, bw, Math.max(2, bh * 0.55));
    rowsTop += this._updateAmmoCount(showSp && !!ammo && this.ctx.settings?.ammoEnergyCount === true, x0 + bw / 2, rowsTop, s);
    const wolfH = this._updateWolfPips(showBars && !this.isEnemy && !!this.wolves, x0, rowsTop, s);
    this._updateSignPips(showBars && !this.isEnemy && !!this.sign, this.screen.x, this.screen.y, s, dt);
    this._updateFever(showBars && !this.isEnemy && !!this.fever, x0 + bw + 2, cy - bh / 2, s, t);
    const coinH = this._updateCoins(showBars && !this.isEnemy && !!this.coins, x0, rowsTop + wolfH, s);
    this._updateEnergy(showBars && !this.isEnemy && !!this.energy && this.ctx.settings?.ammoEnergyCount === true, x0, rowsTop + wolfH + coinH, s);
    this._updateElementGauge(showBars && !!this.el, x, feetY, s, dt);
    this._updateDownRing(!prep && !!this.down && !this.alive, x, this.screen.y - DOWN_LOOK.height * s, s, t);
    // (fork) stored skill charges over the head (CHARGE_MARK): above the bars, and above the status icons when any show
    const ch = !this.isEnemy ? this.charges : null;
    const iconRow = this.icons.some((ic) => ic.visible);
    this._updateChargeMark(showBars && Array.isArray(ch) && ch[1] > 1 && ch[0] >= 1, x,
      (iconRow ? iy - isz / 2 : cy - bh / 2) - CHARGE_MARK.gap, s, t);
    // blocked marker at the feet (enemies held by a blocker)
    const blocked = !prep && this.alive && this.isEnemy && (this.flags & UF.BLOCKED);
    this.blockIcon.visible = !!blocked;
    if (blocked) {
      const f = this.screen;
      this.blockIcon.position.set(f.x + (this.visFacing < 0 ? -1 : 1) * s * 0.34, SH_P.y - s * 0.04);
      this.blockIcon.scale.set(clamp(s * 0.22, 9, 22) / 32 * (this.visFacing < 0 ? -1 : 1), clamp(s * 0.22, 9, 22) / 32);
      this.blockIcon.alpha = 0.85 * alpha;
    }
    // count badge & item pips (prep)
    if (this.countText && this.countText.visible) {
      this.countText.scale.set(clamp(s / 90, 0.5, 1.2));
      this.countText.position.set(x + s * 0.32, this.screen.y - s * 0.12);
    }
    for (let i = 0; i < this.itemPips.length; i++) {
      const pip = this.itemPips[i];
      const ps = clamp(s * 0.26, 12, 30);
      pip.width = pip.height = ps;
      pip.position.set(this.screen.x - s * 0.36 + i * (ps + 1), this.screen.y - s * 0.05);
      pip.visible = this.alive;
    }
    if (this.itemProgressText) {
      this.itemProgressText.visible = this.alive && !!this.itemProgressText.text;
      this.itemProgressText.scale.set(clamp(s * 0.2, 10, 16) / 16);
      this.itemProgressText.position.set(this.screen.x, this.screen.y + s * 0.14);
    }
  }

  /**
   * 设置「弹药数量」 (PR #552 by @IceCodeNew; off by default — the official HUD has no such number, the maintainer's decision
   * of 2026-10-13): the rounds left / the rounds in the magazine (b.snap `ammo`: the exact counts, 拉特兰's extra rounds
   * and refills included) centred at `x` under the ammo bar, its top at `top`, in the bar's yellow — readable even where the
   * cells are too narrow for their cuts. Built on first use, hidden otherwise (the skill over, the prep view, a death, an
   * older snapshot without the row). Returns the height it takes (0 while hidden) so the rows under the bars move down.
   */
  _updateAmmoCount(show, x, top, s) {
    let text = this.ammoText;
    if (!show) { if (text) text.visible = false; return 0; }
    if (!text) {
      text = this.ammoText = new this.P.Text('', { fontFamily: 'Bender, Oxanium, sans-serif', fontSize: 16, fontWeight: '700', fill: COLORS.ammo, stroke: '#0b0f0e', strokeThickness: 3 });
      text.anchor.set(0.5, 0);
      this.hud.addChild(text);
    }
    const label = `${this.ammo[0]}/${this.ammo[1]}`;
    if (text.text !== label) text.text = label;
    text.scale.set(clamp(s * 0.2, 10, 16) / 16);
    text.position.set(x, top + 3);
    text.visible = true;
    return text.height + 6;
  }

  /**
   * The thin dark separators between the ammo bar's cells (see _updateHud): one at every round boundary of the `n`-round
   * magazine across the bar `x0` … `x0 + bw` at height `y`, `h` tall; none while a cell would be under AMMO_BAR.minCell px
   * (the fill keeps its exact width). Sprites are built as the magazines need them and hidden when not in use.
   */
  _updateAmmoCuts(show, ammo, x0, y, bw, h) {
    const cuts = this.ammoCuts;
    const n = show ? ammo[1] : 0;
    const step = n > 1 ? bw / n : 0;
    const want = step >= AMMO_BAR.minCell ? n - 1 : 0;
    while (cuts.length < want) cuts.push(bar(this.P, this.hud, COLORS.hpBack, 0.9));
    for (let i = 0; i < cuts.length; i++) {
      const c = cuts[i];
      c.visible = i < want;
      if (c.visible) { c.position.set(x0 + (i + 1) * step - 0.5, y); c.width = 1; c.height = h; }
    }
  }

  /**
   * 伺夜's 狼群 count (b.snap `wolves`, [left, maximum]): a row of diamonds from `x0`, its top at `top`, one per 狼影 the
   * talent allows, the first `left` of them lit. Built on the first count, hidden without one. Returns the height the row
   * takes (0 while hidden) so the element gauge row can sit below it.
   */
  _updateWolfPips(show, x0, top, s) {
    let r = this._wolfPips;
    if (!show) { if (r) r.root.visible = false; return 0; }
    const P = this.P;
    const [left, max] = this.wolves;
    if (!r) {
      r = this._wolfPips = { root: new P.Container(), back: [], lit: [] };
      this.hud.addChild(r.root);
    }
    const mk = (list, color, alpha) => {
      const d = new P.Sprite(white());
      d.anchor.set(0.5); d.rotation = Math.PI / 4; d.tint = color; d.alpha = alpha;
      r.root.addChild(d);
      list.push(d);
    };
    while (r.lit.length < max) { mk(r.back, COLORS.hpBack, 0.85); mk(r.lit, COLORS.wolf, 1); }
    const d = clamp(s * WOLF_PIPS.size, WOLF_PIPS.min, WOLF_PIPS.max);   // a diamond's diagonal
    const side = d / Math.SQRT2;
    const cy = top + WOLF_PIPS.pad + d / 2 + 1;
    for (let i = 0; i < r.lit.length; i++) {
      const on = i < max;
      const b = r.back[i], l = r.lit[i];
      b.visible = l.visible = on;
      if (!on) continue;
      const cx = x0 + d / 2 + 1 + i * (d + 2 + WOLF_PIPS.gap);
      b.position.set(cx, cy); b.width = b.height = side + 2;
      l.position.set(cx, cy); l.width = l.height = side;
      l.alpha = i < left ? 1 : WOLF_PIPS.dim;
    }
    r.root.visible = true;
    return d + 2 + WOLF_PIPS.pad;
  }

  /**
   * Stacked extra SP bars for multi-skill allies (e.g. Allied Steam Knight S2-S6, b.snap `extraSp`).
   * Renders vertically below the primary SP bar and returns total height consumed.
   */
  _updateExtraSpBars(show, x0, top, bw, barH) {
    const pool = this._extraSpBars;
    if (!show) {
      for (const b of pool) { b.bg.visible = false; b.fill.visible = false; }
      return 0;
    }
    const list = this.extraSp;
    const n = list.length;
    const gap = 1.5;
    while (pool.length < n) {
      pool.push({
        bg: bar(this.P, this.hud, COLORS.hpBack, 0.85),
        fill: bar(this.P, this.hud, COLORS.sp),
      });
    }
    for (let i = 0; i < pool.length; i++) {
      const b = pool[i];
      if (i >= n) { b.bg.visible = false; b.fill.visible = false; continue; }
      const [sp, spMax, state] = list[i];
      const k = spMax > 0 ? clamp(sp / spMax, 0, 1) : 0;
      const by = top + gap + barH / 2 + i * (barH + gap);
      b.bg.visible = true;
      b.bg.position.set(x0 - 1, by);
      b.bg.width = bw + 2;
      b.bg.height = barH + 2;
      b.fill.visible = true;
      b.fill.position.set(x0, by);
      b.fill.width = bw * k;
      b.fill.height = barH;
      b.fill.tint = state === 3 ? COLORS.spActive : state === 2 ? COLORS.ammo : state === 1 ? COLORS.spReady : COLORS.sp;
    }
    return n * (barH + gap);
  }

  /**
   * Typhon Mod V `<Sign>` 2x4 pips at the bottom-left of her sprite (b.snap `sign`, [left, max]).
   * Fills bottom-left to top-right; unused slots show a locked X; spending turns the pip grey with an expanding white ring.
   */
  _updateSignPips(show, feetX, feetY, s, dt) {
    let r = this._signPips;
    if (!show) {
      if (r) {
        r.root.visible = false;
        r.prevLeft = null;
        r.prevMax = null;
        r.rings.fill(-1);
        r.gains.fill(-Infinity);
        r.lastKey = '';
      }
      return;
    }
    const P = this.P;
    const [left, max] = this.sign;
    const total = SIGN_PIPS.cols * SIGN_PIPS.rows;
    if (!r) {
      const root = new P.Container();
      const gfx = new P.Graphics();
      root.addChild(gfx);
      this.hud.addChild(root);
      r = this._signPips = {
        root, gfx,
        prevLeft: null, prevMax: null,
        rings: new Array(total).fill(-1),
        gains: new Array(total).fill(-Infinity),
        lastKey: '',
      };
    }

    if (r.prevLeft === null) {
      for (let i = 0; i < Math.min(left, total); i++) r.gains[i] = -i * SIGN_PIPS.gainStagger;
    } else if (left < r.prevLeft) {
      for (let i = Math.max(0, left); i < Math.min(r.prevLeft, total); i++) {
        r.rings[i] = 0;
        r.gains[i] = -Infinity;
      }
    } else if (left > r.prevLeft) {
      for (let i = Math.max(0, r.prevLeft); i < Math.min(left, total); i++) {
        r.gains[i] = -(i - r.prevLeft) * SIGN_PIPS.gainStagger;
        r.rings[i] = -1;
      }
    }
    r.prevLeft = left;
    r.prevMax = max;

    const stepDt = Math.max(0, dt || 0);
    let animActive = false;
    for (let i = 0; i < total; i++) {
      if (r.rings[i] >= 0) {
        r.rings[i] += stepDt;
        if (r.rings[i] >= SIGN_PIPS.ringDuration) r.rings[i] = -1;
        else animActive = true;
      }
      if (r.gains[i] > -Infinity) {
        r.gains[i] += stepDt;
        if (r.gains[i] >= SIGN_PIPS.gainDuration) r.gains[i] = -Infinity;
        else animActive = true;
      }
    }

    r.root.position.set(feetX + SIGN_PIPS.dxTiles * s, feetY + SIGN_PIPS.dyTiles * s);
    r.root.visible = true;

    const key = `${left}:${max}:${Math.round(s * 2)}`;
    if (!animActive && key === r.lastKey) return;
    r.lastKey = key;

    const sc = s / SIGN_PIPS.refTilePx;
    const pipD = SIGN_PIPS.pipSize * sc;
    const pipR = pipD / 2;
    const cg = SIGN_PIPS.colGap * sc;
    const rg = SIGN_PIPS.rowGap * sc;
    const gridW = SIGN_PIPS.cols * pipD + (SIGN_PIPS.cols - 1) * cg;
    const gridH = SIGN_PIPS.rows * pipD + (SIGN_PIPS.rows - 1) * rg;
    const ox = -gridW / 2 + pipR;
    const oy = -gridH / 2 + pipR;
    const backR = pipR + SIGN_PIPS.backingPadding * sc;

    const coords = new Array(total);
    for (let i = 0; i < total; i++) {
      const col = i % SIGN_PIPS.cols;
      const row = (SIGN_PIPS.rows - 1) - Math.floor(i / SIGN_PIPS.cols);
      coords[i] = [ox + col * (pipD + cg), oy + row * (pipD + rg)];
    }

    const g = r.gfx;
    g.clear();
    g.lineStyle(0);
    g.beginFill(0x000000, SIGN_PIPS.shadowAlpha);
    for (let i = 0; i < total; i++) g.drawCircle(coords[i][0], coords[i][1] + SIGN_PIPS.shadowOffsetY * sc, backR);
    g.endFill();

    g.beginFill(SIGN_PIPS.backingColor, SIGN_PIPS.backingAlpha);
    for (let i = 0; i < total; i++) g.drawCircle(coords[i][0], coords[i][1], backR);
    g.endFill();

    for (let i = 0; i < total; i++) {
      const [cx, cy] = coords[i];
      const isUnused = i >= max;
      const isFull = !isUnused && i < left;
      let popScale = 1;
      if (isFull && r.gains[i] >= 0) {
        const p = clamp(r.gains[i] / SIGN_PIPS.gainDuration, 0, 1);
        const ep = 1 - (1 - p) * (1 - p);
        popScale = p < 0.5 ? 0.55 + (1.25 - 0.55) * (ep * 2) : 1.25 + (1 - 1.25) * ((ep - 0.5) * 2);
      }
      g.lineStyle(SIGN_PIPS.outlineWidth * sc, SIGN_PIPS.outlineColor, SIGN_PIPS.outlineAlpha);
      g.beginFill(isFull ? SIGN_PIPS.fullColor : SIGN_PIPS.emptyColor, isFull ? SIGN_PIPS.fullAlpha : SIGN_PIPS.emptyAlpha);
      g.drawCircle(cx, cy, pipR * popScale);
      g.endFill();

      if (isUnused) {
        const xr = pipR * SIGN_PIPS.lockedXRatio;
        g.lineStyle(Math.max(1, 1.3 * sc), SIGN_PIPS.lockedXColor, SIGN_PIPS.lockedXAlpha);
        g.moveTo(cx - xr, cy - xr);
        g.lineTo(cx + xr, cy + xr);
        g.moveTo(cx + xr, cy - xr);
        g.lineTo(cx - xr, cy + xr);
      }

      if (r.rings[i] >= 0) {
        const p = clamp(r.rings[i] / SIGN_PIPS.ringDuration, 0, 1);
        const ep = 1 - (1 - p) * (1 - p);
        const ringR = pipR * (1 + ep * (SIGN_PIPS.ringMaxScale - 1));
        g.lineStyle(Math.max(1, SIGN_PIPS.ringLineWidth * sc * (1 - ep * 0.5)), SIGN_PIPS.ringColor, (1 - ep) * SIGN_PIPS.ringAlpha);
        g.drawCircle(cx, cy, ringR);
      }
    }
  }

  /**
   * The Ave Mujica Fever gauge (b.snap `fever`, [fill, active]; sim server/sim/fever.js), as the official HUD shows it: a
   * music note right of the bars, grey, filling bottom-up in pink; full ⇒ ready (it glows); while Fever runs it pulses.
   */
  _updateFever(show, x, top, s, t) {
    let r = this._feverHud;
    if (!show) { if (r) r.root.visible = false; return; }
    const P = this.P;
    if (!r) {
      const style = { fontFamily: 'Bender, Oxanium, sans-serif', fontSize: 32, fontWeight: '700', stroke: '#0b0f0e', strokeThickness: 4 };
      const root = new P.Container();
      // all three glyphs keep the same stroke width (a transparent one on the fill and glow): a Text's box grows by its
      // stroke, so a stroke-less fill sat offset from the outlined back
      const clear = { stroke: 'rgba(0,0,0,0)' };
      const back = new P.Text('♪', { ...style, fill: COLORS.feverEmpty });
      const fill = new P.Text('♪', { ...style, ...clear, fill: COLORS.feverFill });
      const glow = new P.Text('♪', { ...style, ...clear, fill: COLORS.feverFill });
      glow.blendMode = P.BLEND_MODES.ADD;
      const mask = new P.Sprite(white());
      fill.mask = mask;
      // the mask lives in the fill's own space, so it lines up with the glyph whatever the root's scale
      fill.addChild(mask);
      root.addChild(back, fill, glow);
      this.hud.addChild(root);
      r = this._feverHud = { root, back, fill, glow, mask };
    }
    const [k, active] = this.fever;
    const size = clamp(s * 0.28, 12, 26);
    r.root.scale.set(size / 32);
    r.root.position.set(x, top - size * 0.45);
    // the mask: the glyph's own ink, its lower k (the Text's box has padding above and below the ♪: fill the ink)
    const ink = r.ink || (r.ink = feverInk(r.fill));
    const ih = ink.y1 - ink.y0;
    r.mask.width = r.fill.texture.width; r.mask.height = ih * k + 0.5;
    r.mask.position.set(0, ink.y1 - ih * k);
    const full = k >= 0.999;
    r.glow.visible = full || !!active;
    if (r.glow.visible) r.glow.alpha = active ? 0.45 + 0.35 * Math.sin(t * 9) : 0.35 + 0.15 * Math.sin(t * 4);
    r.root.visible = true;
  }

  /** Coin icon and balance/cap, read from the current snapshot rather than transient FX. */
  _updateCoins(show, x, top, s) {
    let r = this.coinHud;
    if (!show) { if (r) r.root.visible = false; return 0; }
    if (!r) {
      const P = this.P, root = new P.Container(), icon = new P.Sprite(fxAtlas().tex.coin);
      icon.width = icon.height = 16;
      const text = new P.Text('', { fontFamily: 'Bender, Oxanium, sans-serif', fontSize: 16, fontWeight: '700', fill: '#ffd04a', stroke: '#0b0f0e', strokeThickness: 3 });
      text.position.set(19, -2); root.addChild(icon, text); this.hud.addChild(root);
      r = this.coinHud = { root, text, label: '' };
    }
    const label = `${this.coins[0]}/${this.coins[1]}`;
    if (r.label !== label) { r.label = label; r.text.text = label; }
    const size = clamp(s * 0.2, 10, 16);
    r.root.scale.set(size / 16); r.root.position.set(x, top + 3); r.root.visible = true;
    // Text includes font metrics and stroke beyond its nominal 16 px size; reserve the measured row so the next
    // elemental gauge cannot overlap it (especially with a substituted browser font).
    return Math.max(16, r.root.getLocalBounds?.().height || 24) * (size / 16) + 8;
  }

  /**
   * Energy orb and stored/cap of a 秘术师, read from the current snapshot (b.snap `energy`, snapshot.js mysticView):
   * the trait stores one attack's energy whenever the attack finds no target and empties the lot into the next one, so
   * the count sits in the same row stack as the purse above, in a violet of its own — no other HUD state uses one, and
   * the orb is told apart from 琳琅诗怀雅's coin at a glance. Zero is shown: it is a count, not an absent state.
   * 设置「秘术师能量」 (PR #636 by @zasx77771) turns it on — off by default: the official HUD has no such number and shows
   * the energies as an effect on the operator (the maintainer's decision of 2026-10-15, GitHub #633).
   */
  _updateEnergy(show, x, top, s) {
    let r = this.energyHud;
    if (!show) { if (r) r.root.visible = false; return 0; }
    if (!r) {
      const P = this.P, root = new P.Container(), icon = new P.Sprite(fxAtlas().tex.orb);
      icon.width = icon.height = 16;
      icon.tint = COLORS.energy;
      const text = new P.Text('', { fontFamily: 'Bender, Oxanium, sans-serif', fontSize: 16, fontWeight: '700', fill: '#b07dff', stroke: '#0b0f0e', strokeThickness: 3 });
      text.position.set(19, -2); root.addChild(icon, text); this.hud.addChild(root);
      r = this.energyHud = { root, text, label: '' };
    }
    const label = `${this.energy[0]}/${this.energy[1]}`;
    if (r.label !== label) { r.label = label; r.text.text = label; }
    const size = clamp(s * 0.2, 10, 16);
    r.root.scale.set(size / 16); r.root.position.set(x, top + 3); r.root.visible = true;
    // Text includes font metrics and stroke beyond its nominal 16 px size; reserve the measured row so the next
    // elemental gauge cannot overlap it (especially with a substituted browser font).
    return Math.max(16, r.root.getLocalBounds?.().height || 24) * (size / 16) + 8;
  }

  /** True while the shown gauge is in its 爆发冷却 (b.snap `elem` carries the cooldown's end and length). */
  elementCooling() {
    return !!this.el && this.elDur > 0 && this.elUntil > 0;
  }

  /**
   * The share of the element gauge's white arc (0..1): the remaining 元素值 (1 − fill), or during a 爆发冷却 the part of
   * the cooldown already run (the arc refills to full, PRTS 元素 "元素条显示缓慢恢复至上限"). 0 without a gauge.
   */
  elementLeft() {
    if (!this.el) return 0;
    if (this.elementCooling()) return clamp(1 - (this.elUntil - this.gameT) / this.elDur, 0, 1);
    return clamp(1 - this.elFill, 0, 1);
  }

  /**
   * (fork) The element gauge (see header, EP_GAUGE) centred on `x`, its HUD root at the feet `feetY`; one prefab unit is
   * 1 / EP_GAUGE.tilePx of a tile (`s` px). The client's sprites once their art has loaded (manifest battleUi/…),
   * else the hudRings element disc with a white arc in the same place (`r.official`). `r.left` is the white arc's share
   * (elementLeft), `r.trailK` the operator trail's; the hit pulse and the burst ring run on real time (`dt`). Built on the
   * first gauge, hidden while there is none.
   */
  _updateElementGauge(show, x, feetY, s, dt = 0) {
    let r = this._elBar;
    if (!show) {
      if (r) { r.root.visible = false; r.hitT = r.breakT = -1; r.cooling = false; r.lastFill = 0; }
      return;
    }
    const P = this.P, G = EP_GAUGE, enemy = this.isEnemy;
    if (!r) {
      const root = new P.Container();
      const mk = () => { const sp = new P.Sprite(P.Texture.EMPTY); sp.anchor.set(0.5); root.addChild(sp); return sp; };
      // bottom up, as the prefabs' siblings: enemies back, colour, fill back, fill, burst ring (its hint ring on top);
      // operators hit pulse, back, colour, trail, fill, icon
      r = enemy ? { root, back: mk(), color: mk(), fillBack: mk(), fill: mk(), brk: mk(), hint: mk() }
        : { root, hit: mk(), back: mk(), color: mk(), trail: mk(), fill: mk(), icon: mk() };
      Object.assign(r, { left: 1, trailK: 1, lastFill: 0, hitT: -1, breakT: -1, cooling: false, official: false });
      this._elBar = r;
      this.hud.addChild(root);
    }
    const look = G.el[this.el] || G.el.burn;
    const left = this.elementLeft(), cooling = this.elementCooling();
    // an enemy's burst flashes as its 爆发冷却 starts; an operator's gauge pulses on every element hit (元素值 drops)
    if (enemy && cooling && !r.cooling) r.breakT = 0;
    if (!enemy && !cooling && this.elFill > r.lastFill + 1e-6) r.hitT = 0;
    r.cooling = cooling;
    r.lastFill = cooling ? 0 : this.elFill;
    // the trail (operators, UIFollowSlider's back slider): up with the arc at once, after a drop it follows it down
    const gap = r.trailK - left;
    r.trailK = cooling || gap <= G.trailMin ? left : r.trailK - gap * Math.min(1, G.trailSpeed * dt);
    r.left = left;
    const ui = (k) => uiArtTexture(this.ctx.assets?.ui?.(`battleUi/${k}`));
    const radial = (k, f) => epRadial(this.ctx.assets?.ui?.(`battleUi/${k}`), f);
    const fillKey = enemy ? 'slider_ep_fill_enemy' : 'slider_ep_fill';
    const tex = enemy
      ? { back: ui('slider_ep_back_enemy'), color: ui('slider_ep_color_enemy'), fillBack: ui('slider_ep_fill_back_enemy'),
        fill: radial(fillKey, left), brk: ui('sprite_ep_break_spread'), hint: ui('sprite_ep_break_hint') }
      : { hit: ui('sprite_ep_hit_spread'), back: ui('slider_ep_back'), color: ui('sprite_ep_color'), fill: radial(fillKey, left),
        trail: radial(fillKey, r.trailK), icon: ui(look.icon) };
    const official = r.official = Object.values(tex).every(Boolean);
    const at = (sp, t, scale = 1, tint = 0xffffff, alpha = 1, on = true) => {
      sp.visible = on && !!t;
      if (!sp.visible) return;
      sp.texture = t; sp.scale.set(scale); sp.tint = tint; sp.alpha = alpha;
    };
    const fillA = cooling ? G.recoverAlpha : 1;
    const inv = 1 / EP_RADIAL_SCALE;
    if (official) {
      at(r.back, tex.back, 1, 0xffffff, enemy ? 1 : G.backAlpha);
      at(r.color, tex.color, 1, enemy ? look.enemy : look.char);
      at(r.fill, tex.fill, inv, enemy ? G.enemyFill : 0xffffff, fillA, left > 0);
      if (enemy) {
        at(r.fillBack, tex.fillBack);
        const k = r.breakT >= 0 ? r.breakT / G.breakS : -1;
        const sc = G.breakFrom + (G.breakTo - G.breakFrom) * k;
        at(r.brk, tex.brk, sc, look.burst, 1 - k, k >= 0);
        at(r.hint, tex.hint, sc, 0xffffff, 1 - k, k >= 0);
      } else {
        at(r.trail, tex.trail, inv, 0xffffff, G.trailAlpha, !cooling && r.trailK > left);
        at(r.icon, tex.icon);
        const k = r.hitT >= 0 ? r.hitT / G.hitS : -1;
        at(r.hit, tex.hit, 1 + (G.hitTo - 1) * k, look.char, 1 - k, k >= 0);
      }
    } else {
      // stand-in until the art has loaded: the element disc (operators with its glyph) and a white arc
      const rings = hudRings();
      const D = G.standIn;
      for (const k of ['back', 'fillBack', 'brk', 'hint', 'hit', 'trail', 'icon']) if (r[k]) r[k].visible = false;
      at(r.color, (enemy ? rings.discEnemy : rings.disc)[this.el] || rings.disc.burn, (enemy ? D.enemy : D.char) / (rings.size * HUD_DISC));
      at(r.fill, ringArc(left), (enemy ? D.enemyArc : D.charArc) / (rings.size * RING_ARC), 0xffffff, fillA, left > 0);
    }
    if (r.hitT >= 0 && (r.hitT += dt) >= G.hitS) r.hitT = -1;
    if (r.breakT >= 0 && (r.breakT += dt) >= G.breakS) r.breakT = -1;
    const u = s / G.tilePx;
    r.root.position.set(x, feetY + (enemy ? G.enemyY : G.charY) * u);
    r.root.scale.set(u * G.scale);
    r.root.visible = true;
  }

  /**
   * Redeploy ring above a knocked-down operator (see header), centred on (cx, cy): a mint arc filling as its respawn
   * timer runs with the seconds left; a full pulsing amber ring with "DP" / red ring with "!" once it only waits.
   */
  /**
   * (fork) A round badge over the head — the redeploy ring and the charge mark share it: one sprite per texture (centred,
   * in this order) and a label sprite last, on one container in the HUD. `badgeLabel` sets the label.
   */
  _headBadge(...textures) {
    const P = this.P;
    const root = new P.Container();
    const mk = (tx) => { const sp = new P.Sprite(tx); sp.anchor.set(0.5); root.addChild(sp); return sp; };
    const parts = textures.map(mk);
    const text = mk(P.Texture.EMPTY);
    this.hud.addChild(root);
    return { root, parts, text, label: null, fill: null, res: 0 };
  }

  /** (fork) A head badge's label in `fill` (the shared ring label cache, textures.js downLabel), redrawn on a change only. */
  _badgeLabel(r, label, fill, style) {
    const res = this.ctx.renderer?.resolution || 1;
    if (r.label === label && r.fill === fill && r.res === res) return;
    r.label = label; r.fill = fill; r.res = res;
    r.text.texture = downLabel(label, fill, res, style);
  }

  _updateDownRing(show, cx, cy, s, t) {
    let r = this._downRing;
    if (!show) { if (r) r.root.visible = false; return; }
    const tex = hudRings();
    if (!r) {
      r = this._downRing = this._headBadge(tex.downDisc, tex.track, tex.arcs[0]);
      [r.disc, r.track, r.arc] = r.parts;
    }
    const dn = this.down;
    const counting = dn.state === DOWN_STATE.COUNTING;
    const left = Math.max(0, dn.until - this.gameT);
    r.arc.texture = ringArc(counting ? (dn.total > 0 ? clamp(1 - left / dn.total, 0, 1) : 1) : 1);
    const color = DOWN_LOOK.ring[dn.state] ?? DOWN_LOOK.ring[DOWN_STATE.COUNTING];
    r.arc.tint = color;
    const label = counting ? String(Math.ceil(left - 1e-6)) : dn.state === DOWN_STATE.WAIT_DP ? 'DP' : '!';
    this._badgeLabel(r, label, counting ? '#ffffff' : '#' + color.toString(16).padStart(6, '0'));
    const d = clamp(s * DOWN_LOOK.size, 22, 52);
    const k = d / tex.size;
    r.disc.scale.set(k); r.track.scale.set(k); r.arc.scale.set(k);
    r.text.scale.set((d * (label.length > 2 ? 0.34 : 0.44)) / 32);
    r.root.position.set(cx, cy);
    r.root.alpha = counting ? 1 : 0.72 + 0.28 * Math.sin(t * 5);
    r.root.visible = true;
  }

  /**
   * (fork) The stored skill charges over the head (CHARGE_MARK), its bottom at `bottom`: the official disc, ring and
   * count once their art has loaded (manifest battleUi/sprite_circle, battleUi/sprite_auto), the redeploy ring's disc
   * and full arc in the same yellow until then.
   */
  _updateChargeMark(show, cx, bottom, s, t) {
    let r = this._chargeMark;
    if (!show) { if (r) r.root.visible = false; return; }
    const rings = hudRings();
    if (!r) {
      r = this._chargeMark = this._headBadge(rings.downDisc, ringArc(1));
      [r.disc, r.ring] = r.parts;
    }
    const a = this.ctx.assets;
    const disc = uiArtTexture(a?.ui?.('battleUi/sprite_circle'));
    const ring = uiArtTexture(a?.ui?.('battleUi/sprite_auto'));
    const official = !!(disc && ring);
    r.disc.texture = official ? disc : rings.downDisc;
    r.ring.texture = official ? ring : ringArc(1);
    r.disc.tint = official ? 0x000000 : 0xffffff;
    r.disc.alpha = official ? CHARGE_MARK.discAlpha : 0.85;
    r.ring.tint = CHARGE_MARK.color;
    this._badgeLabel(r, String(this.charges[0] | 0), CHARGE_MARK.fill, CHARGE_LABEL_STYLE);
    const d = clamp(s * CHARGE_MARK.size, CHARGE_MARK.min, CHARGE_MARK.max);
    // the official ring sprite (144 px) carries its own margin; the stand-in arc's cell (rings.size) does too
    r.ring.scale.set(d / (official ? ring.width : rings.size) * (official ? 1 : 1.15));
    const dd = d * CHARGE_MARK.disc;
    r.disc.scale.set(official ? dd / disc.width : (dd / (rings.size * HUD_DISC)));
    r.ring.rotation = -t * Math.PI * 2 * CHARGE_MARK.spin;
    // the count's canvas is trimmed to its glyph (plus the shadow's offset): scale by its height, anchor 0.5 centres it
    const sh = CHARGE_LABEL_STYLE.dropShadowDistance * Math.SQRT1_2;
    r.text.scale.set((d * CHARGE_MARK.digit) / Math.max(1, r.text.texture.height - sh));
    r.root.position.set(cx, bottom - d / 2);
    r.root.alpha = 1;
    r.root.visible = true;
  }

  // ---- the clips a model plays (measured once per skeleton, spine.js clipBounds: the crossfade guard's bounds)

  /**
   * The idle clip of the model's own roles, as SpineActor picks it: the role's, else 'Idle', else the skeleton's first
   * clip; null for a skeleton without clips.
   */
  _idleClip() {
    const a = this.actor, idle = a.entry && a.entry.anims ? a.entry.anims.idle : null;
    if (a.has(idle)) return idle;
    if (a.has('Idle')) return 'Idle';
    const first = a.names && a.names.values().next().value;
    return typeof first === 'string' ? first : null;
  }

  /**
   * The clips this view's model can play that its skeleton has (`playedClips` of its entry and FORMS, the actor's
   * fallbacks — its idle clip, 'Die' — included), name → one-off; a pen figure (lod idle) plays its idle clip only.
   */
  _clipNames() {
    const a = this.actor;
    if (this._clipsOf === a) return this._clips;
    const anims = (a.entry && a.entry.anims) || {};
    const idle = this._idleClip();
    const out = new Map();
    if (idle) out.set(idle, false);
    if (!this.lodIdle) {
      // (fork) a 重炮手 / 领主 also plays its clips' melee / ranged twins, which no role names (SpineActor.shotTwins)
      const twins = (this.fortress || this.lord || this.agent) && typeof a.shotTwins === 'function';
      for (const [name, once] of playedClips(anims, FORMS[this.info.spine || this.info.defId] || null)) {
        for (const n of twins ? [name, ...a.shotTwins(name)] : [name]) {
          if (a.has(n)) out.set(n, out.has(n) ? out.get(n) && once : once);
        }
      }
      if (!anims.die && a.has('Die')) out.set('Die', false);
      // (fork) the clips the official pick plays beside the roles' (vfx/wiring.js ATTACK_CLIPS)
      for (const n of ATTACK_CLIPS[this.info.diy?.charId || this.info.spine || this.info.defId]?.clips || []) {
        if (a.has(n) && !out.has(n)) out.set(n, false);
      }
      // (fork) 薇薇安娜's per-cast clips (VVANA)
      if (isVvana(this.info)) for (const n of VVANA_CLIPS) if (a.has(n) && !out.has(n)) out.set(n, false);
    }
    this._clipsOf = a;
    this._clips = out;
    return out;
  }

  /**
   * Draw the skeleton this frame (render/spinegpu.js on WebGL2, else pixi-spine's meshes): posed by `animDt` unless
   * `held` (a pose that cannot change keeps its bones; only its clock runs).
   */
  _drawDirect(sc, flip, tint, animDt, held) {
    const sp = this.actor.spine;
    sp.alpha = this.bodyOff ? 0 : this.swapT;
    sp.scale.set(sc * flip, sc * this.modelKY);
    if (held) this.actor.clock += animDt;
    else this.actor.update(animDt);
    if (this._tint !== tint) { this._tint = tint; sp.tint = tint; }
  }

  /** The ring and number of status icon `icon` (b.snap `st` rows whose status draws that icon); hidden without either. */
  _updateIconMark(mark, icon, cx, cy, isz, alpha) {
    let end = null, dur = null, value = null, valueKey = null;
    for (const row of this.st || []) {
      if (statusIconKey(row[0]) !== icon) continue;
      if (row[1] != null && (end == null || row[1] > end)) { end = row[1]; dur = row[2]; }
      // statuses sharing an icon have different units (减速 % and 攻击速度降低 points both draw 'slow'): the icon's own
      // status first, else the first one with a value
      if (row[3] != null && (value == null || (row[0] === icon && valueKey !== icon))) { value = row[3]; valueKey = row[0]; }
    }
    const left = end == null ? 0 : end - this.gameT;
    if (left > 0 && dur > 0) {
      const tex = hudRings();
      const k = (isz / 2 + 2) / 26; // textures.js RING_R
      mark.track.texture = tex.track;
      mark.arc.texture = ringArc(clamp(left / dur, 0, 1));
      for (const sp of [mark.track, mark.arc]) { sp.scale.set(k); sp.position.set(cx, cy); sp.alpha = alpha; sp.visible = true; }
    } else {
      mark.track.visible = false;
      mark.arc.visible = false;
    }
    const text = statusValueLabel(valueKey, value);
    if (!text) { mark.label.visible = false; return; }
    const res = this.ctx.renderer?.resolution || 1;
    if (mark.text !== text || mark.res !== res) {
      mark.text = text;
      mark.res = res;
      mark.label.texture = downLabel(text, '#ffe08a', res);
    }
    mark.label.scale.set((isz * 0.5) / 32); // DOWN_LABEL_STYLE fontSize
    mark.label.position.set(cx, cy + isz * 0.5);
    mark.label.alpha = alpha;
    mark.label.visible = true;
  }

  _hideIconMark(mark) {
    mark.track.visible = false;
    mark.arc.visible = false;
    mark.label.visible = false;
  }

  _iconKeys() {
    const out = ICON_TMP;
    out.length = 0;
    const f = this.flags;
    const push = (k) => { if (k && !out.includes(k) && out.length < 4) out.push(k); };
    if (f & UF.FROZEN) push('freeze');
    else if (f & UF.STUNNED) push('stun');
    if (f & UF.SLEEP) push('sleep');
    if (f & UF.COLD && !(f & UF.FROZEN)) push('cold');
    if (f & UF.INVULN) push('invuln');
    if (f & UF.STEALTH) push('stealth');
    for (const k of this.statuses) {
      if (out.length >= 4) break;
      if (k === 'skill') continue;
      // a burst's lock ('burnBurst', 'neuralBurst' … — the 爆发冷却) is shown by the element gauge row under the bars
      // (b.snap `elem`); only a feed without gauges (an older recording) shows it as a status
      if (this.el && k.endsWith('Burst')) continue;
      if (statusIconSuppressed(k, this.statuses)) continue; // 折射 while silenced
      const icon = statusIconKey(k);
      // flag-driven states are authoritative (a stale 'stun' status must not outlive the flag)
      if (!icon || icon === 'stun' || icon === 'freeze' || icon === 'sleep' || icon === 'stealth' || icon === 'invuln') continue;
      if (icon === 'cold' && (f & UF.FROZEN)) continue;
      push(icon);
    }
    return out;
  }

  /** Canvas-space bounds (CSS px) of the body: 0.7 tile wide, from its head (UNIT.headroom; enemies: their model) down
   * to just below the feet — tooltips and overlays (view.pieceScreenRect), not picking (render/pick.js is by tile). */
  bounds() {
    const s = this.screen.s || 1;
    const h = (this._headTiles || UNIT.headroom) * s;
    const w = s * 0.7;
    return { x: this.screen.x - w / 2, y: this.screen.y - h, width: w, height: h + s * 0.1 };
  }

  /**
   * (fork) The body's height this frame (`hover`). A flyer heads for its prefab height (`flyH`), an ally in 起飞 for its
   * TAKEOFF height (FLY_HOVER without an entry), anything else for 0. An official 起飞 rise / landing runs linearly over
   * its tween time in battle seconds (ctx.animRate: battle s per real s), the first rise of a life after its `bornDelay`;
   * any other change (a flyer's death drop, a unit with no official time) eases at 6/s as before. A flyer keeps its lift
   * through the Die clip and drops only in the fade tail; a knocked-down flyer lies on the ground.
   */
  _hoverStep(dt) {
    const up = this.alive || (this.dying > DIE_FADE_TAIL && !this.down);
    const lifted = !this.flying && !this.isEnemy && !!(this.flags & UF.LIFTOFF);
    // a landing ends when the sim's 起飞 does; a `land` signal that comes before the 起飞 flag (S2's take-off holds her low
    // through its chant) waits for it
    if (!lifted && this.wasLifted) this.landing = false;
    this.wasLifted = lifted;
    const tk = this.flying || this.isEnemy ? null : this.takeoff;
    // (fork) a skill's own height on a raised tile (TAKEOFF `high`), set at once; kept while a flight form carries her
    const hi = tk && Array.isArray(tk.high) ? tk.high[this.skillIndex] : null;
    const high = hi != null && this.form !== 'fly' ? groundZ(this.ctx, this.x, this.y) > 0 : this.onHigh === true;
    this.onHigh = hi != null && high;
    const liftH = tk ? (this.onHigh ? hi : tk.h) : FLY_HOVER;
    const goal = !up ? 0 : this.flying ? this.flyH : lifted && !this.landing ? liftH : 0;
    if (goal !== this.hoverGoal) {
      const rising = goal > this.hover;
      const born = rising && !this.liftedOnce && tk?.born != null;
      const swap = lifted && !this.landing && this.hoverGoal > 0 && goal > 0;   // `high` ↔ `h`: duration 0
      const dur = !up || !tk ? null : swap ? 0 : born ? tk.born : takeoffTime(rising ? tk.up : tk.down, this.skillIndex);
      const wait = born ? tk.bornDelay || 0 : 0;
      this.hoverTween = dur != null ? { from: this.hover, to: goal, dur, wait, t: 0 } : null;
      if (rising && lifted) this.liftedOnce = true;
      this.hoverGoal = goal;
    }
    const tw = this.hoverTween;
    if (tw) {
      tw.t += dt * (this.ctx.animRate?.() ?? 1);
      const k = tw.dur > 0 ? clamp((tw.t - tw.wait) / tw.dur, 0, 1) : tw.t >= tw.wait ? 1 : 0;
      this.hover = tw.from + (tw.to - tw.from) * k;
      if (k >= 1) this.hoverTween = null;
    } else if (this.hover !== goal) {
      this.hover = Math.abs(goal - this.hover) < 1e-3 ? goal : this.hover + (goal - this.hover) * Math.min(1, dt * 6);
    }
  }

  /**
   * (fork) The part of `hover` that is an operator's take-off lift (the `takeoff` path above: not a flyer, not an
   * enemy). The client raises only the graphic holder for it (Unit.SetGraphicHolderHeightOffset RVA 0xB1C110 →
   * DoSetGraphicHolderHeight), so an effect held on the unit (wiring.js pose `uz`) stays at the unit's own height.
   */
  get liftZ() { return this.takeoff && !this.flying && !this.isEnemy ? this.hover || 0 : 0; }

  setHover(on) { this.hovered = !!on; }

  /** (fork) A kit's landing start (fx `land`: 予愿安洁莉娜's 'aglna2Landing'): down to 0 over its TAKEOFF `down` time while
   * the sim's 起飞 still holds; `false` (a take-off) lifts again. */
  liftLand(on = true) { this.landing = !!on; }

  /**
   * (fork) A graphic follow — the client's GraphicFollowController: while a sim projectile flies, the body (and what the
   * official effects attach to it: render/vfx/wiring.js pose) is drawn offset by the projectile's move from where it was
   * born (Tick: source world − origin source world, Unit.RefreshGraphicHolderPosForFollow); the unit's own position,
   * tile, blocking and range stay. `spec` (a kit fx's `follow`): `ux, uy` the board direction of the move, `steps` the
   * distance after each sim tick (held at the last one), `tick` s per step, `dur` game s at most (the projectile's life).
   * null — or a knock-out (die) — ends it and the body is back at once (`_Clear` with `_restoreOnEnd`: the offset to
   * zero, no tween). 予愿安洁莉娜 S2's glide (kits/ops/op-aglna2.js 'dash' `follow`, ended by the chant's `rise`).
   * @param {{ ux: number, uy: number, steps: number[], tick: number, dur?: number }|null} spec
   * @param {number} [late] game s the fx came late (render/app.js LATE): the follow is that far along already
   */
  followGraphic(spec, late = 0) {
    const steps = spec && Array.isArray(spec.steps) ? spec.steps.map(Number).filter(Number.isFinite) : null;
    if (!steps || !steps.length || !(Number(spec.tick) > 0) || !this.alive) { this.follow = null; this.gx = 0; this.gy = 0; return; }
    const t = Math.max(0, Number(late) || 0);
    // (fork) on the clock the official effects run on (ctx.battleTime: render/app.js fxClock), so the body keeps
    // to the sweep's trail at any speed and through a speed change — frame time × animRate drifted from it (user,
    // 2026-11-15: her flight against the glow wave); without that clock (a bare view) the frame time × animRate
    const bt = this.ctx.battleTime?.();
    this.follow = { ux: Number(spec.ux) || 0, uy: Number(spec.uy) || 0, steps, tick: Number(spec.tick),
      dur: Number(spec.dur) > 0 ? Number(spec.dur) : Infinity, t, t0: Number.isFinite(bt) ? bt - t : null };
  }

  /** (fork) The graphic follow's offset for this frame (`gx`, `gy`), on the battle clock; over at its `dur`. */
  _followStep(dt) {
    const f = this.follow;
    if (f && (!this.alive || this.down)) this.follow = null;
    if (!this.follow) { this.gx = 0; this.gy = 0; return; }
    const bt = f.t0 != null ? this.ctx.battleTime?.() : null;
    if (Number.isFinite(bt)) {
      // a clock that went back (another battle on this view) ends it
      if (bt < f.t0) { this.follow = null; this.gx = 0; this.gy = 0; return; }
      f.t = bt - f.t0;
    } else f.t += dt * (this.ctx.animRate?.() || 1);
    if (f.t >= f.dur) { this.follow = null; this.gx = 0; this.gy = 0; return; }
    // the distance after n ticks (0 before the first; the last one held), between two ticks a straight line
    const D = (n) => (n <= 0 ? 0 : f.steps[Math.min(n, f.steps.length) - 1]);
    const k = f.t / f.tick, i = Math.floor(k);
    const d = D(i) + (D(i + 1) - D(i)) * (k - i);
    this.gx = f.ux * d; this.gy = f.uy * d;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.moteRing) { this.moteRing.destroy(); this.moteRing = null; }
    if (this._skTrail) { this._skTrail.destroy(); this._skTrail = null; }
    this._skTrailPts = null;
    this._dropActor();
    this.shadow.destroy();
    this.blockIcon.destroy();
    if (this.facingArrow) this.facingArrow.destroy();
    this.hud.destroy({ children: true });
    this.root.destroy({ children: true });
  }
}

const SH_P = { x: 0, y: 0, s: 0, depth: 0 };
const FA_P = { x: 0, y: 0, s: 0, depth: 0 };
const FA_C = { x: 0, y: 0, s: 0, depth: 0 };
const LG_P = { x: 0, y: 0, s: 0, depth: 0 };
const HUD_P = { x: 0, y: 0, s: 0, depth: 0 };
const ICON_TMP = [];

/**
 * (fork) The official sort of units (Unity, client dump 2026-11-08): the battle camera's transparencySortMode is
 * Orthographic (CameraController._UpdateTransparencySortMode), no battle code sets a sortingOrder, and every model
 * renderer is sorting layer 0 / order 0 — so units draw by the depth of their model along the camera's view, farthest
 * first. Each model is a flat Spine mesh on a plane tilted −30° about X (its Graphic node), facing the 30° camera
 * head-on: every point of it has one depth, its plane's — height, bounds and leaps change nothing. That plane is
 * offset from the feet by the prefab's Graphic and the skin's FaceSwitcher: along the view, −0.100 for every operator
 * (233 skins) and most summons, about −0.152 for most enemies (249 skins). So an enemy in an operator's row draws over
 * her (youtu.be/L1yV18aMIos 0:25: the robot covers her reindeer's antlers).
 */
export const PLANE_DEPTH = Object.freeze({ ally: -0.1, enemy: -0.152 });
/**
 * (fork) The Steam Knight's shadow over the operators he guards (the user, 2026-11-27). No official source.
 * [ASSUMED] width 2.6 tiles (his tile and half of each side's), depth 0.7 of that, shade up to 45 % towards a cool
 * grey: start values waiting for the user's look
 */
const SK_SHADOW = Object.freeze({ width: 2.6, depthK: 0.7, shade: 0.45, color: 0x3a3a4a });
/**
 * (fork) The Steam Knight's pile bunker arm, drawn as a layer of its own (the user, 2026-11-28: "his pile bunker arm"
 * over the operator on his tile, "while his body is behind"; and "above enemies that are in front of him, under enemies
 * behind him"). Its slots — the arm, hand, forearm, chains and the bunker itself (skeleton names L_*, Chains,
 * Weapon_H*) — come last in his skeleton's draw order, so drawing them later never covers a part of his own.
 * pixi-spine puts every slot container back into the skeleton on each update (SpineBase.update), so the slots stay
 * there, hidden (`renderable` off: their transforms still update), and this layer draws them at its own zIndex.
 */
const SK_ARM = /^(L_Arm|L_Hand|L_Forearm|Chains|Weapon_H)/;
// [ASSUMED] the enemies the arm sorts against by side: within 2.5 tiles along the row and 1.2 tiles across of him (the
// reach of his pile bunker drawn on screen; the user, 2026-11-28: "without cheating the draw order too much"), waiting
// for the user's look
const SK_ARM_NEAR = Object.freeze({ along: 2.5, across: 1.2 });
/**
 * After every view has its key (render/app.js, each frame): the arm layer goes over every ally near him (the operators
 * he guards: the user, 2026-11-28, saw it "above vina but below horn") and over the enemies near him on the side he
 * faces, under the ones near him at his back (the user: "his pile bunker should be above enemies that are in front of
 * him, under enemies behind him"). The side is his facing on the board (visFacing: −1 left, +1 right), which only
 * changes when he turns — taken from where the arm was drawn, it flipped as the boost and the Zantetsuken swung the arm
 * across his body ("it just seems random whether the PB is above or below the enemy"). Only those units move the arm;
 * his body and everyone else keep their depth order, and the arm never sinks under his own body.
 * @param {any} k the Steam Knight's view (ctx.skFront.v), or nothing
 * @param {Iterable<any>} views every unit view
 */
export function steamKnightArmSort(k, views) {
  if (!k || !k.alive || k.destroyed || !k.root) return;
  // (Dev 87 / the user, 2026-11-29: "since he can dash into the boss area, big bosses like opfor armor would drawn over
  // him (but not over his arm)") standing inside a huge boss's hit area (巨型单位, data `hitArea`: the sim's hit
  // rectangle, render/pick.js hitRectAt), his body draws in front of that boss, the arm layer staying over his body
  if (!(k.lift > 0)) {
    for (const e of views) {
      if (!e || e === k || !e.hitArea || !e.alive || e.destroyed || !e.root || e.down) continue;
      const R = hitRectAt(e.x, e.y, e.hitArea);
      if (R && k.x >= R.x0 && k.x <= R.x1 && k.y >= R.y0 && k.y <= R.y1 && k.root.zIndex <= e.root.zIndex) {
        k.root.zIndex = e.root.zIndex + 0.0005;
        if (k._skArm && k._skArmZ < k.root.zIndex) { k._skArmZ = k.root.zIndex + 0.0001; k._skArm.zIndex = k._skArmZ; }
      }
    }
  }
  const arm = k._skArm;
  if (!arm || !arm.on || k.lift > 0) return;
  const side = k.visFacing < 0 ? -1 : 1;
  let lo = -Infinity, hi = Infinity;
  for (const e of views) {
    if (!e || e === k || !e.alive || e.destroyed || !e.root || e.down) continue;
    const along = (e.x - k.x) * side, across = Math.abs(e.y - k.y);
    if (across > SK_ARM_NEAR.across || Math.abs(along) > SK_ARM_NEAR.along) continue;
    if (!e.isEnemy || along > 0) lo = Math.max(lo, e.root.zIndex); else hi = Math.min(hi, e.root.zIndex);
  }
  let z = k._skArmZ;
  if (lo > -Infinity) z = Math.max(z, lo + 0.0005);
  if (hi < Infinity && z >= hi) z = lo > -Infinity ? Math.max(lo + 0.0005, hi - 0.0005) : hi - 0.0005;
  arm.zIndex = Math.max(z, k.root.zIndex + 0.0001);
}
function steamKnightArm(P, view, spine) {
  const parts = spine.skeleton.drawOrder.filter((s) => SK_ARM.test(s.data.name)).map((s) => spine.slotContainers[s.data.index]).filter(Boolean);
  if (!parts.length) return null;
  const layer = new P.Container();
  layer.parts = parts;
  layer.on = false;
  /** Split on: the skeleton skips the arm and this layer draws it; off: the skeleton draws it again. */
  layer.split = (on) => {
    if (layer.on === on) return;
    layer.on = on;
    layer.visible = on;
    for (const c of parts) c.renderable = !on;
  };
  layer.render = (renderer) => {
    if (!layer.on || !view.root.visible || !spine.parent || !spine.worldVisible) return;
    for (const c of parts) { c.renderable = true; c.render(renderer); c.renderable = false; }
  };
  layer.visible = false;
  return layer;
}
/** The camera's view direction in the Unity battle frame (z = −height): the official 30° pitch. */
const VIEW_F = [0, Math.sin(Math.PI / 6), Math.cos(Math.PI / 6)];

/**
 * A skin's model-plane depth from its feet along the camera's view (index.json skins: a point the skin's FaceSwitcher
 * places on the plane — HitPoint / HeadPoint, whose own offset is in the plane), or null without one.
 * @param {any} skin
 */
export function skinPlaneDepth(skin) {
  const pts = skin && skin.points;
  if (!pts) return null;
  for (const name of ['HitPoint', 'HeadPoint', 'HeadAnchor']) {
    const e = pts[name], q = e && (e.front || e.all);
    const p = q && q.pos;
    if (Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)) return p[0] * VIEW_F[0] + p[1] * VIEW_F[1] + p[2] * VIEW_F[2];
  }
  return null;
}

/**
 * Unit-layer zIndex of a unit / piece whose feet are at (x, y): farther first by the depth of its model plane (`plane`:
 * skinPlaneDepth, relative to an operator's −0.100 — an enemy's −0.152 puts it 0.052 nearer); lifted (dragged) pieces on
 * top; ties broken by column. Raised block rows (tiles.rowDepthKey, keyed at a row's back edge) still hide the units
 * behind them: the plane offset never carries a unit across the edge of its own row (a block is opaque 3D in the
 * official game, the depth buffer decides there, not this sort).
 */
export function unitDepthKey(cam, x, y, lift = 0, plane = PLANE_DEPTH.ally) {
  // +40 (< one row of depth at the official 30° pitch, 100·sin 30° = 50): a lifted piece never ties with the unit one
  // row in front of it (a tie flickers with the column tie-break)
  const d = cam.depthOf(x, y, 0);
  let k = -(d + (plane - PLANE_DEPTH.ally)) * 100;
  const edge = Math.floor(y - 0.5) + 0.5;   // the back edge of the row in front of it
  if (y - edge > 0.06) k = Math.min(k, -cam.depthOf(x, edge + 0.06, 0) * 100); else k = -d * 100;
  return k + (lift > 0 ? 40 : 0) + x * 0.001;
}

/**
 * NDC Z depth [-1, 1] of a unit's billboard plane in the shared boardViewProj(cam, W, H, near, far) depth buffer.
 * Matches boardViewProj row 2 / row 3 so GPU-skinned Spine units depth-test against static 3D board geometry.
 */
export function unitPlaneNdcZ(cam, x, y, z = 0, plane = PLANE_DEPTH.ally, near = 0.5, far = null) {
  const f = Number.isFinite(far) ? far : (cam.dist + 60);
  const d = Math.max(near + 1e-4, cam.depthOf(x, y, z) + plane);
  const A = (f + near) / (f - near);
  const B = (-2 * f * near) / (f - near);
  return A + B / d;
}

function mixTint(a, b, k) {
  const t = clamp(k, 0, 1);
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return ((ar + (br - ar) * t) << 16) | ((ag + (bg - ag) * t) << 8) | ((ab + (bb - ab) * t) | 0);
}

/** Attack interval from data (bat × 100 / aspd), game seconds. */
function defaultInterval(ctx, info) {
  try {
    const rec = ctx.lookupDef ? ctx.lookupDef(info) : null;
    const st = rec?.stats;
    if (st && st.bat > 0) return clamp((st.bat * 100) / (st.aspd > 0 ? st.aspd : 100), 0.2, 6);
  } catch { /* ignore */ }
  return 1.2;
}

// =============================================================================================================

/**
 * Hand item: icon plate floating above its slot. While dragged (`lift` > 0) the plate is centred on its ground point —
 * the pointer (render/app.js moveDragVisual); it drops on (and equips the unit on) the tile under the pointer.
 */
export class ItemView {
  constructor(ctx, info) {
    const P = ctx.P;
    this.ctx = ctx; this.P = P;
    this.info = { ...info };
    this.id = info.id; this.uid = info.uid ?? null;
    this.x = info.x || 0; this.y = info.y || 0; this.z = 0;
    this.alive = true; this.remove = false; this.lift = 0; this.dimmed = false;
    this.bob = Math.random() * 6;
    this.screen = { x: 0, y: 0, s: 1, top: 0 };
    this.placed = false;
    this.shadow = new P.Sprite(ctx.shadowTex || shadowTexture());
    this.shadow.anchor.set(0.5);
    ctx.layers.shadow.addChild(this.shadow);
    this.root = new P.Container();
    ctx.layers.units.addChild(this.root);
    // the SPA-CC Toxic Waste (item record `cursed`): the plate colour-inverted and the sinking flame on top, spilling
    // past the plate
    this.invert = !!info.cursed;
    this.plate = new P.Sprite(itemTexture('none', null, info.color || 0x9aa5a0, { invert: this.invert }));
    this.plate.anchor.set(0.5, 1);
    this.root.addChild(this.plate);
    this.flame = null;
    if (info.cursed) {
      this.flame = new CursedFlame(P);
      this.root.addChild(this.flame.root);
    }
    this.info.icon = null;
    this.setIcon(info.icon);
    this.hud = null;
  }
  /** Show the item's icon (an URL; the plain plate until it loads) — again when the asset manifest named it late. */
  setIcon(url) {
    if (this.destroyed || url === this.info.icon) return;
    this.info.icon = url;
    // Item ids are reused across official versions. Cache the resolved art, like equipped-item pips do.
    this.plate.texture = itemTexture(url || 'none', null, this.info.color || 0x9aa5a0, { invert: this.invert });
    if (!url) return;
    const a = this.ctx.assets;
    if (a?.image) a.image(url).then((img) => { if (!this.destroyed && img && this.info.icon === url) this.plate.texture = itemTexture(url, img, this.info.color || 0x9aa5a0, { invert: this.invert }); }, () => {});
  }
  setWorld(x, y, z = 0) { this.x = x; this.y = y; this.z = z; }
  /** A battle snapshot sample (syncBattle syncs every unit of the field): a hand item on a scouted prep board rides
   *  the units as kind 'item' (Match.prepFieldMeta) — follow its position, there is nothing else to animate. */
  sync(s) { this.x = s.x; this.y = s.y; }
  update(dt, cam, t) {
    const lifted = this.lift > 0;
    const p = cam.project(this.x, this.y, lifted ? this.z : this.z + this.lift + 0.12 + Math.sin(t * 2 + this.bob) * 0.03, this.screen);
    this.placed = true;
    this.root.position.set(p.x, p.y);
    this.root.zIndex = unitDepthKey(cam, this.x, this.y, this.lift);
    const size = p.s * 0.62;
    this.plate.scale.set(size / 128);
    this.plate.anchor.set(0.5, lifted ? 0.5 : 1);
    this.root.alpha = this.dimmed ? 0.35 : 1;
    if (this.flame) this.flame.update(t, size, lifted ? 0 : -size / 2);
    placeOnGround(this.ctx, this.shadow, this.ctx.layers.shadow, this.y, this.z);
    const sh = cam.project(this.x, this.y, this.z, SH_P);
    this.shadow.position.set(sh.x, sh.y);
    this.shadow.scale.set((p.s * 0.55) / this.shadow.texture.width);
    this.shadow.alpha = 0.35;
    this.screen.top = lifted ? p.y - size / 2 : p.y - size;
  }
  /** Canvas-space bounds (CSS px) of the plate (centred on the pointer while dragged). */
  bounds() {
    const w = (this.screen.s || 1) * 0.62;
    return { x: this.screen.x - w / 2, y: this.lift > 0 ? this.screen.y - w / 2 : this.screen.y - w, width: w, height: w };
  }
  setHover() {}
  destroy() { if (this.destroyed) return; this.destroyed = true; this.shadow.destroy(); this.root.destroy({ children: true }); }
}

// =============================================================================================================

/** The Toxic Waste's flame: tongues, the seconds one takes to cross (5 ± 1), the height it crosses (× the plate). */
const CURSED_TONGUES = 21, CURSED_PERIOD = 5, CURSED_SPAN = 1.5;

/**
 * The Toxic Waste's flame (Fish 2026-10-16: "a gloomy sinking effect … like a flame overlay, but moving down instead of
 * up, dark blue instead of red-yellow, and slow — around 5 s to cross the height; on top of the icon, so it can go
 * outside the square"): CURSED_TONGUES soft tongues (textures.js cursedFlameTexture), each sinking from above the plate
 * to below it over its own period (CURSED_PERIOD ± 1 s) from its own phase, swaying a little, its alpha rising and
 * falling with the crossing — so different parts move at different speeds and the transparency keeps changing. Pure
 * functions of the clock: nothing is spawned or freed while it runs.
 */
class CursedFlame {
  constructor(P) {
    this.root = new P.Container();
    this.tongues = [];
    const tex = cursedFlameTexture();
    for (let i = 0; i < CURSED_TONGUES; i++) {
      const sp = new P.Sprite(tex);
      sp.anchor.set(0.5);
      this.root.addChild(sp);
      // spread evenly: phase, column, period and size differ per tongue (fixed, so every hammer looks alike; the golden
      // ratio and coprime steps keep 21 of them from lining up)
      this.tongues.push({ sp, phase: (i * 0.61803) % 1, col: ((i * 0.37) % 1) - 0.5, period: CURSED_PERIOD - 1 + ((i * 0.53) % 1) * 2, scale: 0.75 + ((i * 0.29) % 1) * 0.5 });
    }
  }
  /** @param {number} t seconds @param {number} size the plate's on-screen size @param {number} cy the plate centre's y in the root */
  update(t, size, cy) {
    for (const g of this.tongues) {
      const u = (t / g.period + g.phase) % 1;                    // 0 → 1 over the crossing
      const sp = g.sp;
      sp.position.set((g.col * 0.8 + Math.sin(t * 0.7 + g.phase * 6.28) * 0.06) * size, cy + (u - 0.5) * CURSED_SPAN * size);
      const s = (size * 0.42 * g.scale) / 128;
      sp.scale.set(s, s * (0.9 + 0.2 * Math.sin(t * 1.3 + g.phase * 9)));
      sp.alpha = 0.75 * Math.sin(Math.PI * u);
    }
  }
}

/**
 * Battle device unit (kind 'device': crates, “双眼皮” turrets, unknown stage devices): a textured 3D box (the tile
 * atlas, render/tiles.js BoxMesh; 阻隔工事 uses its own client model on the 3D board when installed), a turret head
 * that turns to its target and flashes on attack, HP bar once damaged, and a break-apart on death.
 */
const GENERIC_DEVICE = Object.freeze({ size: 0.7, height: 0.36, top: 'platformTop', side: 'forbidSide' });
export class DeviceView {
  constructor(ctx, info) {
    const P = ctx.P;
    this.ctx = ctx; this.P = P;
    this.info = { ...info };
    this.id = info.id; this.uid = null;
    this.isEnemy = false;
    this.spec = deviceBoxOf(info.defId) || GENERIC_DEVICE;
    this.turret = this.spec === DEVICE_BOX.turret;
    this.x = Number(info.x) || 0; this.y = Number(info.y) || 0; this.z = 0;
    this.hp = Number(info.maxHp) || 100; this.maxHp = this.hp;
    this.alive = true; this.remove = false; this.dying = 0; this.flags = 0;
    this.facing = info.facing === -1 ? -1 : 1;
    this.aim = this.facing > 0 ? 0 : Math.PI; this.aimTo = this.aim; this.fire = 0;
    this.screen = { x: 0, y: 0, s: 1, top: 0 };
    this.placed = false;
    this._headTiles = this.spec.height + 0.2;
    this.box = ctx.createBox ? ctx.createBox(this.spec) : null;
    this.gfx = new P.Graphics();       // fallback body (no tile field) and the turret head
    ctx.layers.units.addChild(this.gfx);
    this.hud = new P.Container();
    ctx.layers.bars.addChild(this.hud);
    this.hpBg = bar(P, this.hud, COLORS.hpBack, 0.85);
    this.hpFill = bar(P, this.hud, this.turret ? COLORS.hpAlly : 0xe0b877);
    this.camVersion = -1;
  }
  sync(s) {
    if (!s) return;
    this.x = s.x; this.y = s.y; this.z = groundZ(this.ctx, s.x, s.y);
    if (s.maxHp > 0) this.maxHp = s.maxHp;
    this.hp = clamp(s.hp, 0, this.maxHp); this.flags = s.flags | 0;
  }
  setWorld(x, y, z = 0) { this.x = x; this.y = y; this.z = z; }
  onAttack(target) {
    if (!this.alive) return;
    if (target) this.aimTo = Math.atan2(target.y - this.y, target.x - this.x);
    this.fire = 1;
  }
  windUp() { return false; }
  onHit() { this.shake = 0.2; }
  onDeploy() {}
  onStatus() {}
  setSkill() {}
  setFacing() {}
  die() { if (!this.alive) return; this.alive = false; this.dying = 0.45; this.ctx.fx?.crateBreak?.(this.x, this.y, this.z, this.turret ? 0x6c777d : null); }
  revive() { this.alive = true; this.dying = 0; this.remove = false; }
  update(dt, cam, t) {
    const shake = this.shake > 0 ? Math.sin(t * 80) * this.shake * 0.05 : 0;
    this.shake = Math.max(0, (this.shake || 0) - dt);
    const k = this.dying > 0 ? Math.max(0, this.dying / 0.45) : 1;
    if (this.dying > 0) { this.dying -= dt; if (this.dying <= 0) this.remove = true; }
    const zKey = rowDepthKey(cam, Math.round(this.y)) + ROW_KEY.devices;
    const spec = this.box?.spec || this.spec;
    this._headTiles = spec.height + 0.2;
    const size = spec.size * (0.6 + 0.4 * k), height = spec.height * k;
    const g = this.gfx;
    if (this.box) {
      this.box.update(cam, { x: this.x + shake, y: this.y, z: this.z, size, height, top: spec.top, side: spec.side, alpha: k });
      if (this.box.mesh) {
        if (!this.box.mesh.parent) this.ctx.layers.units.addChild(this.box.mesh);
        this.box.mesh.zIndex = zKey;
      }
    }
    const redraw = !this.box || this.turret || cam.version !== this.camVersion || shake || this.dying > 0 || this._lastShake;
    if (redraw) {
      this.camVersion = cam.version;
      this._lastShake = !!shake;
      g.clear();
      if (!this.box) drawCrate(g, cam, this.x + shake, this.y, this.z, size, height, 1);
      if (this.turret && height > 0.05) this._drawHead(g, cam, dt, height, k);
    }
    g.zIndex = zKey + 0.001;
    g.alpha = k;
    const p = cam.project(this.x, this.y, this.z + spec.height + 0.35, this.screen);
    this.placed = true;
    const show = this.alive && this.hp < this.maxHp - 0.5;
    this.hud.visible = show;
    if (show) {
      const bw = clamp(p.s * 0.7, 24, 90), bh = clamp(p.s * 0.06, 3, 6);
      this.hpBg.position.set(p.x - bw / 2 - 1, p.y); this.hpBg.width = bw + 2; this.hpBg.height = bh + 2;
      this.hpFill.position.set(p.x - bw / 2, p.y); this.hpFill.width = bw * clamp(this.hp / this.maxHp, 0, 1); this.hpFill.height = bh;
    }
    this.screen.top = p.y;
  }
  /** Turret head: a squat dome with a barrel aimed at the last target; muzzle flash on attack. */
  _drawHead(g, cam, dt, height, k) {
    let d = this.aimTo - this.aim;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    this.aim += d * Math.min(1, dt * 10);
    this.fire = Math.max(0, this.fire - dt * 5);
    const z = this.z + height;
    const c = cam.project(this.x, this.y, z + 0.08);
    const s = c.s;
    const ex = Math.cos(this.aim), ey = Math.sin(this.aim);
    const recoil = this.fire * 0.06;
    const tip = cam.project(this.x + ex * (0.42 - recoil), this.y + ey * (0.42 - recoil), z + 0.12);
    g.lineStyle(0);
    g.beginFill(0x1c2124, 0.95 * k); g.drawEllipse(c.x, c.y, s * 0.2, s * 0.13); g.endFill();
    g.lineStyle(Math.max(2, s * 0.07), 0x39444a, k);
    g.moveTo(c.x, c.y - s * 0.05); g.lineTo(tip.x, tip.y - s * 0.03);
    g.lineStyle(Math.max(1, s * 0.03), 0x9aa7ad, k);
    g.moveTo(c.x, c.y - s * 0.06); g.lineTo(tip.x, tip.y - s * 0.04);
    g.lineStyle(0);
    g.beginFill(0x4b565c, k); g.drawEllipse(c.x, c.y - s * 0.07, s * 0.14, s * 0.09); g.endFill();
    g.beginFill(this.fire > 0 ? 0xffd27a : 0xff5a4a, (0.6 + 0.4 * this.fire) * k); g.drawCircle(c.x, c.y - s * 0.09, s * 0.035); g.endFill();
    if (this.fire > 0.2) { g.beginFill(0xfff0c0, this.fire * 0.8 * k); g.drawCircle(tip.x, tip.y - s * 0.03, s * 0.08 * this.fire); g.endFill(); }
  }
  bounds() { const s = this.screen.s; return { x: this.screen.x - s * 0.45, y: this.screen.y, width: s * 0.9, height: s }; }
  hitTest(x, y) { const b = this.bounds(); return this.alive && x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height; }
  setHover() {}
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.box) this.box.destroy();
    this.gfx.destroy();
    this.hud.destroy({ children: true });
  }
}
