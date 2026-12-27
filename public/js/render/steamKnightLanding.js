// render/steamKnightLanding.js — (fork) the Steam Knight's reward landing, effects of our own built in code as fx-prefab
// descriptors (render/vfx/library.js register) and played by the official effect player like any extracted prefab.
// Their ground break comes from the Londinium Mobile Defense Artillery's shell landing (the user, 2026-11-28: "why not
// reference the londinium shell landing, it has a ground break sprite"; "this enemy shell effect Londinium Mobile Defense
// artillery"; "Observe how that mobile defense artillery uses the rocks and crater to sell the effect") —
// enemy_1273_stmgun's skill hit, enemy_stmgun_skill_hit: its crater sprite `ground` (dilie_42) slammed in and gone in
// half a second, its painted rock chunks (flipbook_66) — `stone`: rocks standing out of the ground at angles (stretched
// along a near-zero velocity) for about 1.8 s; `stone (1)`: rocks thrown out —, its dust `yanchen` (smoke_41), its dark
// shards `ci` (trail_76) and chips `lizi` (flipbook_140) [src: official enemy_stmgun_skill_hit nodes 3–12]. They are
// copied out of that prefab as it loads (no client number is written here), without its falling shell (node 13 `gun`
// and under it), its lavender taken to stone colours, and grown to his landing. Variants for the user to pick from (the
// user, 2026-11-28: "I dont want you to match it, I want you to try things and give me options to decide"):
//   a  rock ring    big standing rocks in a ring around his feet, the crater flash, shards
//   b  rock burst   the artillery's own composition made heavy: rocks at his feet, many thrown, dust, a steam column
//   c  full quake   the ring and the burst together, with the steam column
// The radial cracks layer (`cracks`, dilie_43 darkened) is off in every variant: that texture is a glowing energy crack,
// and darkened its glow drew thick black veins with a lavender core (the user, 2026-11-29: "what the hell this thing is").
// The 3D rock slabs of the first try were rejected (the user, 2026-11-28: "your rock slabs look ugly as hell!!!!").
// Every size, count and colour below is a look, not a rule.
//
//   registerLanding(lib) → Promise<boolean>   builds every variant once, and the crest (needs TEMPLATE)
//   landingKey(v)                             the effect key of variant v ('a' when unknown)
//   CREST_KEY                                 the reward crest's own effect key, played from his fall's start

import { OFFICIAL } from './projection.js';

export const LANDING_R = 1.68;             // [src: Dev 87's piece 6: a reward touchdown's r = 1.5 × his reach, 1.68 tiles]
export const LANDING_VARIANTS = Object.freeze(['a', 'b', 'c']);
// Two grades of it (the user, 2026-11-29: "we should make the current reward landing the normal landing, and the reward
// landing to be even more spectacular. I'm thinking we can add the victorian crest being displayed vertically, rising up
// and fading out with glowing gold and sparks"): `full`, every plain landing's — what had been the reward's — and
// `reward`, a reward landing's: the same with more rock and dust thrown and a gold flash. A reward landing also shows
// the Victoria crest standing over him, rising and fading in gold light and sparks: an effect of its own, CREST_KEY
// (GRADES `crest`: the crest and nothing of the ground), played as he comes into view falling, not at the touchdown
// (crestTimes).
// Tried and dropped on the way (the user, 2026-11-29): a weaker grade for the plain landing, and plates hinged at their
// inner side ("the ground splits and flips the outer end up", then "we should go back to thrown plates").
export const LANDING_GRADES = Object.freeze(['full', 'reward']);
export const landingKey = (v, grade = 'full') => `sk_landing_${LANDING_VARIANTS.includes(v) ? v : 'a'}${grade === 'reward' ? '_reward' : ''}`;
export const CREST_KEY = 'sk_landing_crest';
// What a grade has: the flung chips and chunks ([first burst], [second]); the flash (its strength, its colour); the
// floor dust ring (puffs, their size, its reach × the landing's, its opacity); the blast (its three bursts, puff size,
// speed, opacity); the crest (null: none); `ground` false: none of the ground break (the crest's own effect). The user, 2026-11-29: "it needs to take up less attention, the dust cloud
// probably should be thinner, too thick at the moment": the rocks 40 % fewer (full chips [30, 38] + [10, 14], chunks
// [7, 10] + [2, 3]; reward chips [40, 50] + [14, 18], chunks [11, 14] + [3, 5]), the ring's opacity 40 % lower (0.7 /
// 0.72), the blast's 15 % (0.68) and a fifth fewer of its puffs (full [11, 13] [6, 8] [3, 4], reward [13, 15] [7, 9]
// [4, 5]: their overlap made it solid), the same size and reach.
const GRADES = {
  full: { chips: [[18, 23], [6, 8]], chunks: [[4, 6], [1, 2]], flash: 0.9, flashTint: [1, 0.95, 0.82],
    ring: { count: 32, size: [1.3, 2.1], reach: 1.4, alpha: 0.42 },
    blast: { counts: [[9, 11], [5, 6], [2, 3]], size: [2.2, 3.5], speed: [14, 26], alpha: 0.58 }, crest: null },
  reward: { chips: [[24, 30], [8, 11]], chunks: [[7, 8], [2, 3]], flash: 1, flashTint: [1, 0.82, 0.4],
    ring: { count: 38, size: [1.4, 2.3], reach: 1.5, alpha: 0.43 },
    blast: { counts: [[10, 12], [6, 7], [3, 4]], size: [2.4, 3.8], speed: [16, 30], alpha: 0.58 }, crest: null },
  crest: { ground: false, crest: true },
};
// The crest (GRADES `crest`): the gold Victoria crest of Horn's outfit shell blast [src: official
// horn_skill_03_hit_02_epoque#59 node `dimian (1)`, its material's _MainTex] — the blast that first stood for this
// landing's mark —, here standing upright over him, facing the camera. Only the texture's shape (its alpha) is used,
// drawn like a lightsaber blade (the user, 2026-11-29: "i just want it to glow bright, and then fades away. Like a
// lightsaber. Also the crest is way too big. make it more reasonable sized."). It ignites in a few frames just above his
// head as his fall begins, about as wide as he is (CREST_SIZE), holds as it rises CREST_RISE tiles, and breaks into
// glowing dust a beat after his feet hit (crestTimes). What the user asked of it, 2026-11-29, and what was tried before:
//  (a) "there's still the shadow and the outline on the crest, can't you guys get rid of it to make an actual smooth
//      looking glow, blending smoothly between bright white core towards the yellow edges?" — ONE texture made at load
//      time (crestGlowPixels; render/vfx/library.js registerTexture), alpha-blended (so its yellow rim reads on the
//      bright sand). Before: the sharp shape drawn larger six times (each copy's edge a contour), then a sharp white core
//      over two blurred glows (a hard white-to-yellow edge and a halo behind), then the whole shape drawn from blurred
//      alpha at 256 px ("The crest looks too blobby, the inner detailing is destroyed"): now at the source's 512 px,
//      its coverage the SHARP alpha or the outside glow, whichever is more, its colour one function across the edge.
//  (b) "the crest vfx should plays in sync with the crater, currently the crests is gone much later than the crater
//      stuffs underneath." — its times came from CHUNK_LIFE; now from his fall (crestTimes). Before: 1.7 s of life, a
//      fade to 1.8 s.
//  (c) "the 'sparks' you did looks very weird. What i wanted was the effect like the speed vfx of him dropping, that
//      kind of straight looking marks ... They should popups up around the crest as the crests dissolves." — his fall's
//      speed lines, shot up (`crest_lines`); then "the speed vfx needs to show from the start of the crest spawn and
//      keep playing till it goes away, and it needs to be more noticeable": all its life, longer, brighter, beside it.
//      Before: four-point star sparks as it came and as it went; then a few faint lines during the dissolve only.
//  (d) "The current dissolves is also just the crest fading out. I was trying to go for a dissolve where the crests
//      disappears by turning into tiny little glowing fragments, like dust, fading away" — the body cut by a fine grain
//      noise (crestDustPixels) against an animated `_Amount`; then "the dissolve is too crude, cause it looks like the
//      crest is having holes on the inside without material showing leaving": every bit eaten becomes a mote where and
//      when it goes (crestMoteMeshes: the same noise at each point, binned by threshold, each bin bursting as `_Amount`
//      passes it), at rest for a beat, then lifted away. Before: an alpha fade; then embers from anywhere at any time.
//      Then "Better now, but the dissolve needs further refinement. Currently the entire crests dissolve at once, but I
//      want it to happen from the top right towards bottom left, and the motes flying away like it's blown by the wind,
//      towards the right and up", and on the plan "the blown away direction should be more horizontal, but still
//      keeping the upwards direction towards the end the of mote existence": a wind sweep from its top-right tip to its
//      bottom-left one, its grains carried off to screen-right, nearly level, curving up at the end (crest_motes_*). Its
//      front is a curve, not a straight diagonal (frontField — see there), and the motes leave moving. Then (the user,
//      2026-11-29) "let's keep B." — the curling burn — "But the curling burn should burn downwards more", and "give
//      the idea where breaking edges have the glow as well, i want to see": a hot rim on the edge being eaten
//      (`crest_rim`, RIM_LAG).
//      Before: the thresholds mostly noise (everywhere at once, the top a little first) and the motes lifted straight
//      up; then a straight diagonal band, the motes at rest for a beat first.
// Earlier still (the user, 2026-11-29): the painted metal crest ("looking like a piece of glowing metal"), energy
// filaments eaten by a noise dissolve ("a sloppy watery pretzel"), both 2.7 tiles across. Every number is a look.
const CREST_TEX = 'horn_pifu_09-f720dd2a', CREST_MESH = 'sk_landing:crest', CREST_MOTES = 'sk_landing:crest_motes_';
// (CREST_AT: it snaps on at once as he comes into view; 0.1 s after the touchdown at first)
const CREST_SIZE = 1.5, CREST_FOOT = 1.9, CREST_RISE = 0.6, CREST_AT = 0.005;
// the glow and the dust noise, made at load time: the crest GLOW_PX wide (the source's size) on a card padded by 3 ×
// the widest blur. Its heat: the alpha blurred by GLOW_HEAT (½ on an edge, 1 deep inside, 0 outside); its outside glow:
// GLOW_OUT's blurs and weights × its gain (about 0.65 at an edge, falling fast, then slowly)
const CREST_GLOW = 'sk_landing:crest_glow', CREST_DUST = 'sk_landing:crest_dust';
const GLOW_PX = 512, GLOW_HEAT = 0.012, GLOW_OUT = { sigmas: [0.035, 0.1], weights: [0.65, 0.35], gain: 1.35 };
const GLOW_PAD = Math.ceil(3 * GLOW_OUT.sigmas[1] * GLOW_PX), GLOW_N = GLOW_PX + 2 * GLOW_PAD;
// the grains' thresholds in DUST_RANGE: the wind's front from the top-right tip (frontField: a curling burn running
// down the emblem) with DUST_NOISE of fine grain (value noise over 4- and 8-pixel cells, 0.6 / 0.4; 0.8 % and 1.6 % of
// the crest), ranked over the crest; each grain goes soft over DUST_BORDER (Dissolve AB: render/vfx/glsl.js `dissolve`,
// dissolveMask — `_Amount` 0 is whole while every threshold lies above the border, 1 is nothing; that family has no
// edge colour, so the hot rim is a layer of its own: RIM_LAG). Was: noise only, the top first by 0.3, border 0.1; then
// a straight diagonal.
const DUST_RANGE = [0.08, 0.95], DUST_NOISE = 0.15, DUST_BORDER = 0.05, MOTE_BINS = 16;
// `_Amount` over the dissolve ([fraction of DS…DE, amount]): linear, the sweep at a steady pace (a piecewise curve was
// shaped for the noise's spread; zero-tangent keys made 0 → 1 a smoothstep, so each key's tangents are its slopes)
const DUST_CURVE = [[0, 0], [1, 1]];
// outside the shape the glow goes DUST_AHEAD ahead of the body on the same sweep (never under the border + 0.02: whole
// while `_Amount` is 0) — not everywhere first, and no dark speckle among the motes
const DUST_AHEAD = 0.05;
// the hot rim (`crest_rim`): its `_Amount` RIM_LAG of the range behind the body's, its soft edge RIM_BORDER, its tint
// RIM_GLOW (×2 by the shader, × the crest's own gold: hot orange-gold, over 1 in red so it adds bright), its alpha
// RIM_ALPHA (×2: the crest's own). (At lag 0.06 and tint (1, 0.62, 0.22) it was the motes' yellow and lost among them;
// at 0.08 and (1, 0.45, 0.1) still faint on the sand, under the white motes leaving from that same band.)
const RIM_LAG = 0.1, RIM_BORDER = 0.05, RIM_GLOW = [1.5, 0.65, 0.12], RIM_ALPHA = 0.5;
// The crest's alpha as 48 × 48 cells (1: the cell's mean alpha > 0.5), hex rows from the top: the motes' emission
// points (crestMoteMeshes). Made from CREST_TEX (512 × 512; its name carries its content hash) with a throwaway script.
const CREST_MASK = ['000000000000', '000000000000', '000000000000', '000000000000', '000000000000', '00001ff80000',
  '003801801c00', '007001800e00', '00f38181cf00', '00e78181e700', '00c783c1e300', '00778bd1ef00', '007f9bd9fe00',
  '003ffffffc00', '40dffffffb02', '60ffffffff06', '33ffbffdffcc', '39ffffffff9c', '31ffffffff8c', '303ffbdffc0c',
  '3c7df3cfbe2c', '1ff9cff39fb8', '1ef1ffff8f78', '1f71f9df8ef8', '1ffff18ffff8', '0ffff3cffff8', '0ffffffffff0',
  '07fe7d9e7ff0', '07fe77ee7fe0', '013e3ffc7c80', '007c1ffc3e00', '007e1ff87e00', '007fcff1fe00', '0ffcc7e33ff0',
  '0fdcc3c33bf0', '070ce1c730f0', '001c67e23800', '00387ffe1c00', '0038fe7f0e00', '0030fc1f0c00', '0000d00b0000',
  '000080010000', '000080010000', '000000000000', '000000000000', '000000000000', '000000000000', '000000000000'];
// It is drawn over the dust and thrown rock (orders 10–14) — and so over him and the units (the user, 2026-11-29: the
// crest in front of the dust): body, bloom, embers, speed lines from CREST_ORDER up.
const CREST_ORDER = 30;
const TEMPLATE = 'enemy_stmgun_skill_hit';
const SHELL = 'gun';                        // the template's falling shell: left out with everything under it
const CRACKS = 'dilie_43-d68a8b87';
const LEN = 4.5;                            // s: the clip (the crater rim's fade; the emitters end on their own)
// The crater's rim over the units (the user, 2026-11-29, "Apply all 3 options": the crater much bigger, its rim drawn
// over the units, the rocks fewer and shorter-lived — the crater had hidden under his body and the operators around
// him): the crater sprite again on a disc mesh, clear in its middle (his body) and full from about half its radius
// out, so its cobbled edge lies over the feet around him. CRATER_K: the crater (`ground`, 1.5 across) × 4, ~6 tiles.
const CRATER_K = 4, CRATER = 'dilie_42-26d32a30', RIM_MESH = 'sk_landing:rim';
// The crater's sorting order: above every other ground effect (the operators' auras and ranges near him go up to −1 —
// Vina Victoria's and Horn's outfit buffs, Mint's skill range [measured on the user's round 13 board, 2026-11-29]) and
// still under the units (render/vfx/effect.js behindUnits: order < 0). Only the crater is raised; no other effect
// changes (the user, 2026-11-29: "the fix for the crater draw order better be to increase it, not change all other
// operators"). Its dark scorch just under it.
const CRATER_ORDER = -0.5;
const RIM_R = 0.75 * CRATER_K;              // the mesh's radius (tiles): the sprite's half width
const RIM_RINGS = [[0, 0], [0.3, 0], [0.55, 1], [1, 1]];   // [radius fraction, opacity] from the middle out
const RIM_TINT = [0.3, 0.29, 0.27, 1];      // its grey (the basic shader doubles it): about the crater's

// The crown of broken ground (the user, 2026-11-28: "this kind of effect shape on the ground where plates of rocks get
// dilodged and lifts half side up while half side lowers" — a ground-break picture: flat slabs of the floor tipped up
// around the impact, small rubble at its middle, bigger plates farther out; 2026-11-29: "big at the sides, small near the
// center", "don't randomly rotate those rocks", "more detailed, varied in shape, more coherent together", then of the
// rubble piles, "sucks with the placement"). Tries so far, and what the user said of each (2026-11-29):
//   the client's rock art (its one painted slab, stone_06, and the artillery's rocks) in a ring — "it just looks like a
//     few bricks around his feet ... more random, sharper shapes, too uniform ... come up with your own textures"
//   sharp plates drawn in code (flat grey fills, thin outlines), each shaped and placed on its own — "this had
//     potential", but "too incoherent ... it should looks like it 'belongs' together", and "more like rocks and ground
//     with more dirt/brown coloring ... grand canyon looks ... too 'white' as if it's office floor breaking"
//   the same drawn as sandstone, cut from one ground in neat rings — "the art style of the texture just isn't matching
//     with the rest of the game ... like something out of a presentation or infographic drawing, not as an asset in
//     this game"
// So: OUR SHAPES, THE GAME'S PAINT. The plates' outlines are ours — sharp, uneven, cut from one ground so they share
// their break lines with their neighbours — and each is its own mesh, skinned with the inside of one of the client's
// painted rocks (the artillery's flipbook_66: its soft brushed faces), tinted to earth; the shards and chips are the
// client's rock sprites themselves, tinted alike.
//   inner ring   RIN to RMID round his feet (an ellipse on the floor: he is wider than deep), 8 cuts, about half its
//                plates split again into a three-cornered one and the rest; every corner lifted by how far out it lies,
//                the inner side sunk (the bowl of that picture), then each plate turned outer end up and pushed out a
//                little — the jigsaw blown apart, most at his flanks
//   outer ring   on to ROUT (the landing's reach), 10 cuts, heaved and turned only a little
//   a plate      its face (lighter on its lifted side) and, on its edges toward the camera, its broken side hanging
//                under them (darker and redder, jagged underneath)
//   shards       the client's rocks standing in the inner ring's breaks, leaning away from him; three small ones at his feet
//   chips        the client's chips, strewn from his feet to past the outer ring
// Each piece's origin is on the ground under it: it is pushed up out of the floor (its height from nothing, a little
// past its size, back), the rings rippling out from his feet (RIPPLE s a tile), held, then gone with the crater. The
// crown is laid out from a seed (crownPieces): the same seed, the same crown; each variant has its own.
const CARD = 'sk_landing:card_';           // + variant + '_' + piece (a plate) or + kind + frame (a rock, a chip): a mesh
const SEEDS = { a: 11, b: 23, c: 37 };
const CHIP_TEX = 'stone_01-3332b58e';
// The flung rocks (`flung`): their fall toward the floor (tiles/s²), and their throws. Each throw's speed band is narrow,
// so its flight time 2·v·cos(angle) / FLING_G is nearly one value and its `life` is that: a rock ends at the floor. Its
// top (v·cos angle)² / 2·FLING_G, its range v·sin(angle) × the flight time, past the 0.3-tile disc it leaves from:
//   near  angle 28°: top 0.6–0.76, flight 0.55–0.62 s, lands 1.6–1.9 tiles out
//   far   angle 38°: top 0.65–0.79, flight 0.57–0.63 s, lands 2.3–2.8 tiles out
//   high  angle 18°: top 1.0–1.16,  flight 0.71–0.76 s, lands 1.6–1.8 tiles out
// (9.81 at 25° over the floor — tops of a third of a tile — read as straight streaks: the user, 2026-11-29, "the rocks
// flinging needs some...gravity in the flight path, the vanishing speed is okay")
const FLING_G = 16;
const FLING_THROWS = [
  { name: 'near', share: 0.45, angle: 28, speed: [5, 5.6], life: [0.55, 0.62] },
  { name: 'far', share: 0.35, angle: 38, speed: [5.8, 6.4], life: [0.57, 0.63] },
  { name: 'high', share: 0.2, angle: 18, speed: [6, 6.4], life: [0.71, 0.77] },
];
// the inside of each painted rock of the artillery's sheet: the largest circle of solid paint [centre u, v (from the
// top), radius], and each rock's and chip's painted box [u0, v0, u1, v1] — fractions of the sheet [measured: alpha >
// 245 / > 24, I:/ClaudeCrew/work/dev-88/incircle.mjs, bbox.mjs]
const ROCK_INSIDE = [[0.1895, 0.1895, 0.1328], [0.752, 0.2363, 0.1398], [0.248, 0.748, 0.2031], [0.748, 0.7598, 0.2033]];
const ROCK_BOX = [[0.012, 0.008, 0.465, 0.496], [0.512, 0.012, 0.984, 0.488], [0, 0.5, 0.48, 0.992], [0.512, 0.539, 0.992, 0.992]];
// earth colours (the painted rocks are grey: these multiply them): a plate's face, its broken side, the standing rocks
// and chips (as a material tint: the basic shader doubles it)
// (lighter and less dark underneath than a first pass: against this bright floor and the units, deep brown plates with
// near-black sides were a hard cut-out — the user, 2026-11-29: "such a sharp contrast"; the client's own rocks are mid
// greys, 0.26–0.71 [src: official siege_skill_03_hit `stone`, enemy_stmgun_skill_hit `stone`/`stone (1)` startColor])
const FACE = [0.97, 0.82, 0.65], SIDE = [0.62, 0.43, 0.31], ROCK_TINT = [0.44, 0.35, 0.27], CHIP_TINT = [0.34, 0.27, 0.2];   // (the chips darker than the dust they fly through)

/** () => [0, 1) from a seed (mulberry32): the same seed lays the same crown. */
export function rng(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const C30 = Math.cos((OFFICIAL.pitch * Math.PI) / 180);   // a depth on the floor, as the camera sees it
const HZ = 0.9;                             // a height, as drawn (the units' sprites are drawn side-on too; a true 0.5 hid the tipping)
const EY = 0.8;                             // the rings' depth to their width on the floor
const RIN = 0.48, RMID = 1.12, ROUT = 1.7;  // the rings' radii (tiles); ROUT about the landing's reach (LANDING_R)
// What a piece covers and what covers it. Neither "all under the units" nor "all over them" was right (the user,
// 2026-11-29: "earlier vina is on top of it which makes it feels weird", then of the plates drawn over his row: "something
// needs to be done about this draw order, it's too weird" — a tall plate over an enemy's body; before that, "why are
// there even rocks here floating on his waist"). The client's own rock effects never meet the question: their big
// parts are floor decals (order ≤ 0) and only rocks 0.05–0.25 tiles big, gone in a second, fly over the units [src:
// official ashlok_skill_02_hit `shitou`/`dilie`, siege_skill_03_hit `stone`/`dilie`, enemy_stmgun_skill_hit `stone (1)`:
// InitialModule.startSize / startLifetime, m_SortingOrder]. Ours are big and stand a second, so each is drawn in the
// units' own painter order at its place on the floor (`depthAt`, render/vfx/system.js depthSorted): a unit in front
// of a piece covers it, a piece in front of a unit covers its feet. DEPTH_BACK: a piece counts as standing this far
// behind its place, so a unit on the same line of the floor is in front of it.
const DEPTH_BACK = 0.08;
const RIPPLE = 0.03;                        // s a tile: how much later a piece farther from his feet comes up
// s the crown and the crater stay: the pieces start to sink at about 1 s and are gone by this (the user, 2026-11-29:
// "Both versions should cleanup the plates quicker" — it had been 1.7 s with a 0.36 s sink)
const CHUNK_LIFE = 1.3;
// The crest's times, t 0 when he first shows on screen (CREST_KEY: render/steamKnightFx.js watches his falling model
// and plays it in the first frame any of him is in view). The user, 2026-11-29: "I think we need to adjust the timing,
// the crests shows as he's falling. Currently he touches the ground first, only then the crest spawns with the crater.
// Please find a better timing for the crest, the idea is the moment he touches the ground, the crest would be already
// starting to dissolve(but not actually started yet, just a bit more time)", and "not that it nearly completely
// dissolved, I mean that it nearly 'starts' to dissolve!"; then, of it lit at the `landing` event (it stood about 0.3 s
// alone before he was visible), "Now it's too early, the crest appeared for awhile before he actually showed up on the
// screen", and "let's try option 1 first. I feel like the crest should be tied to him. After the impact screenshake,
// give the crest a bit more time and dissolve it" — option 1: the instant he appears at the top of the screen it snaps
// on at full brightness, he streaks down past it, hits, a short beat, then it breaks up. So: it snaps on at CREST_AT
// (full in CREST_SNAP), stands whole through the fall and the whole touchdown shake (REWARD_SHAKE_DUR), a breath
// (CREST_BEAT), then breaks into dust over CREST_DISSOLVE (0.4 s gave the eye no time to follow it); its embers and
// speed lines are gone some 0.45 s later. The clip puts the touchdown at CREST_TOUCH (about how long his fall shows);
// at the touchdown steamKnightFx.js moves the playing crest to that time (ahead, or slower through the hold), so its
// dissolve counts from the real impact whatever the landing row. This outlasts the crater (plates gone CHUNK_LIFE after
// the impact, the crest dissolving from about 0.7 s to 1.35 s after it, its dust to about 1.8 s): accepted, the user's
// request overrides the earlier "the crest vfx should plays in sync with the crater" (from CHUNK_LIFE − 0.7 to
// CHUNK_LIFE − 0.05 after the touchdown).
// The reward touchdown's camera shake: its duration (render/app.js camShake(amp, dur): a random offset of amp tiles
// decaying linearly to 0 over dur s), shared with the shake call in render/steamKnightFx.js
export const REWARD_SHAKE_DUR = 0.55;
// CREST_TOUCH: the touchdown's time in the crest's clip, his fall's visible part as measured in combat frames (the sim's
// touchdown comes `CLIP.landTouch` 0.4 s after the landing [src: server/sim/content/steamKnight.js CLIP landTouch, skel
// Skill_2_End_A: bone Common's translate reaches 0 at key 0.400], but he is above the screen for most of it: in the
// user's test setup his feet cross the top edge 0.10 s before it, by a per-frame log of the bone's height)
export const CREST_TOUCH = 0.1;
export const CREST_BEAT = 0.15;
const CREST_SNAP = 0.045, CREST_DISSOLVE = 0.65;
const crestTimes = () => {
  const DS = CREST_TOUCH + REWARD_SHAKE_DUR + CREST_BEAT;
  return { T0: CREST_AT, DS, DE: DS + CREST_DISSOLVE };
};
const FEATHER = 0.035;                     // tiles: a plate's outline fades out over this (a painted sprite's soft edge, not a cut-out)

/**
 * The crown's pieces for a seed: [{ kind 'slab' | 'rock' | 'chip', x, y (its foot, tiles from his feet: +x his right,
 * +y up the screen), w, h (tiles: a rock's or chip's card; 1 for a slab, whose mesh is in tiles), lean (°, + to the
 * right), under (drawn under the units), shadow; a slab's mesh, cy (its own depth on the floor: what it is sorted by)
 * and dist (from his feet: when it comes up); a rock's or chip's frame of its sheet }]. Angles are radians round his
 * feet (0 his right, π/2 behind him).
 */
export function crownPieces(seed) {
  const R = rng(seed), out = [], jit = (k) => (R() - 0.5) * 2 * k, TAU = Math.PI * 2;
  // the rings' edges wander (the same curve for both rings' shared edge: the outer ring starts where the inner one ends)
  const wave = () => { const p = [R() * TAU, R() * TAU, R() * TAU]; return (a) => Math.sin(a + p[0]) * 0.5 + Math.sin(2 * a + p[1]) * 0.3 + Math.sin(3 * a + p[2]) * 0.2; };
  const w1 = wave(), w2 = wave(), w3 = wave();
  const rIn = (a) => RIN + 0.05 * w1(a), rMid = (a) => RMID + 0.1 * w2(a), rOut = (a) => ROUT + 0.12 * w3(a);
  const at = (a, r) => [Math.cos(a) * r, Math.sin(a) * r * EY];
  const area = (P) => P.reduce((s, p, i) => { const q = P[(i + 1) % P.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
  // one plate: its corners on the floor [x, y, s (0 on its inner side … 1 on its outer), t (0 … 1 across it)], each
  // lifted lift × (s − pivot) + roll × (t − ½), then drawn as the camera sees it (x, −y × C30 − height × HZ)
  const slab = (V, lift, pivot, roll, th, tone, a, turn = 0, push = 0) => {
    const c = V.reduce((s, p) => [s[0] + p[0] / V.length, s[1] + p[1] / V.length], [0, 0]);
    const GV = V.map(([x, y, s, t]) => [c[0] + (x - c[0]) * 0.94, c[1] + (y - c[1]) * 0.94, s, t]);      // a gap to its neighbours
    const seen = (L) => GV.map(([x, y, s, t]) => [x, -y * C30 - (L * (s - pivot) + roll * (t - 0.5)) * HZ]);
    const a0 = area(seen(0)); let L = lift, P = seen(L);
    for (let i = 0; i < 5 && area(P) / a0 < 0.4; i++) { L *= 0.6; P = seen(L); }                            // never tipped past edge-on to the camera
    // turned in the picture about its middle (its outer end up) and pushed out from his feet: blown apart
    const pc = P.reduce((s, p) => [s[0] + p[0] / P.length, s[1] + p[1] / P.length], [0, 0]), ct = Math.cos(turn), st = Math.sin(turn);
    const ox = Math.cos(a) * push, oy = -Math.sin(a) * EY * C30 * push;
    P = P.map(([x, y]) => [pc[0] + (x - pc[0]) * ct - (y - pc[1]) * st + ox, pc[1] + (x - pc[0]) * st + (y - pc[1]) * ct + oy]);
    const n = P.length, mid = [pc[0] + ox, pc[1] + oy];
    const k = tone * (1 + 0.08 * Math.cos(a) + 0.04 * Math.sin(a)) * (c[1] > 0.15 ? 0.88 : 1);    // (behind him: in his shade)
    // its mesh, in the picture's frame first ([x, y down, colour, alpha]): the face as a fan about its middle, lighter
    // on its lifted side; then under each edge toward the camera its broken side, a corner between its ends, each
    // hanging its own depth (jagged underneath), darker and redder, darkest at the bottom
    const V3 = [[...mid, FACE.map((f) => f * k * 0.9)]], I = [];
    GV.forEach(([, , s], i) => V3.push([...P[i], FACE.map((f) => f * k * (0.74 + 0.3 * s))]));
    for (let i = 0; i < n; i++) I.push(0, 1 + i, 1 + ((i + 1) % n));
    const drop = P.map(() => 0.75 + R() * 0.5), jx = P.map(() => jit(0.25));
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, p = P[i], q = P[j];
      let nx = q[1] - p[1], ny = p[0] - q[0]; const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
      if (nx * ((p[0] + q[0]) / 2 - mid[0]) + ny * ((p[1] + q[1]) / 2 - mid[1]) < 0) { nx = -nx; ny = -ny; }
      const b = V3.length;
      if (ny <= 0.12) {
        // an edge away from the camera: the face fades out past it (FEATHER), each end pushed out from the middle
        const out2 = (v) => { const d = Math.hypot(v[0] - mid[0], v[1] - mid[1]) || 1; return [v[0] + ((v[0] - mid[0]) / d) * FEATHER, v[1] + ((v[1] - mid[1]) / d) * FEATHER]; };
        V3.push([...p, V3[1 + i][2]], [...q, V3[1 + j][2]], [...out2(q), V3[1 + j][2], 0], [...out2(p), V3[1 + i][2], 0]);
        I.push(b, b + 1, b + 2, b, b + 2, b + 3);
        continue;
      }
      const f = th * (0.5 + 0.6 * ny), lit = k * (1 - nx * 0.25), hi = SIDE.map((v) => v * lit), lo = SIDE.map((v) => v * lit * 0.7);
      const m = [p[0] + (q[0] - p[0]) * (0.35 + R() * 0.3), p[1] + (q[1] - p[1]) * (0.35 + R() * 0.3)];
      const B = [[p[0] + jx[i] * th, p[1] + f * drop[i]], [m[0] + jit(0.3) * th, m[1] + f * (0.55 + R() * 0.75)], [q[0] + jx[j] * th, q[1] + f * drop[j]]];
      V3.push([...p, hi], [...m, hi], [...q, hi], [...B[0], lo], [...B[1], lo], [...B[2], lo], ...B.map(([x, y]) => [x, y + FEATHER, lo, 0]));
      I.push(b, b + 1, b + 3, b + 1, b + 4, b + 3, b + 1, b + 2, b + 4, b + 2, b + 5, b + 4, b + 3, b + 4, b + 6, b + 4, b + 7, b + 6, b + 4, b + 5, b + 7, b + 5, b + 8, b + 7);
    }
    // its foot: under the middle of what was drawn; its paint: the inside of one of the painted rocks (the two with
    // the most of it twice as often), turned any way round
    const xs = V3.map((p) => p[0]), ys = V3.map((p) => p[1]), fx = (Math.min(...xs) + Math.max(...xs)) / 2, fy = Math.max(...ys);
    const [cu, cv, cr] = ROCK_INSIDE[[2, 3, 2, 3, 0, 1][Math.floor(R() * 6)]], ua = R() * TAU, flip = R() < 0.5 ? -1 : 1;
    const reach = Math.max(...V3.map((p) => Math.hypot(p[0] - mid[0], p[1] - mid[1]))) || 1, cs = Math.cos(ua), sn = Math.sin(ua);
    const mesh = { positions: [], normals: [], uv0: [], colors: [], submeshes: [I] };
    for (const [x, y, col, alpha = 1] of V3) {
      const dx = ((x - mid[0]) / reach) * flip, dy = (y - mid[1]) / reach;
      mesh.positions.push(x - fx, fy - y, -CARD_TIP * (fy - y)); mesh.normals.push(0, 0, -1);
      mesh.uv0.push(cu + (dx * cs - dy * sn) * cr * 0.96, 1 - (cv + (dx * sn + dy * cs) * cr * 0.96)); mesh.colors.push(...col, alpha);
    }
    out.push({ kind: 'slab', x: fx, y: -fy / C30, w: 1, h: 1, lean: 0, mesh, at: [c[0], c[1]], cy: c[1], dist: Math.hypot(c[0], c[1]), shadow: false });
  };
  const plate = slab;
  const ring = (n, r0, r1, lift, pivot, th, tone, split, turn, push) => {
    const ph = R() * TAU, cuts = [];
    for (let k = 0; k < n; k++) cuts.push(ph + ((k + jit(0.2)) / n) * TAU);
    const inner = cuts.map((a) => at(a, r0(a) * (1 + jit(0.04)))), outer = cuts.map((a) => at(a, r1(a) * (1 + jit(0.05))));
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n, a0 = cuts[k], a1 = cuts[j] + (j === 0 ? TAU : 0), am = (a0 + a1) / 2, side = Math.abs(Math.cos(am));
      const om = at(am + jit(0.08), r1(am) * (1 + jit(0.07)));              // a corner on its outer side: no plate is a neat wedge
      const L = () => (lift[0] + R() * lift[1]) * (0.7 + 0.3 * side) * (Math.sin(am) < -0.3 ? 0.6 : 1);
      // [its turn (rad: outer end up, most at his flanks, a little either way besides), its push out (tiles)]
      const blown = (b) => [(-Math.cos(b) * (turn[0] + R() * turn[1]) * Math.abs(Math.cos(b)) ** 0.5 + jit(turn[2])) * (Math.PI / 180), push[0] + R() * push[1]];
      if (split && R() < 0.45) {
        // broken in two along a line from an inner corner to that outer corner: a sharp three-cornered plate and the rest
        plate([[...inner[k], 0, 0], [...om, 1, 0.5], [...outer[k], 1, 0]], L(), pivot, jit(0.1), th, tone, (a0 + am) / 2, ...blown((a0 + am) / 2));
        plate([[...inner[k], 0, 0], [...inner[j], 0, 1], [...outer[j], 1, 1], [...om, 1, 0.5]], L(), pivot, jit(0.1), th, tone, (am + a1) / 2, ...blown((am + a1) / 2));
      } else plate([[...inner[k], 0, 0], [...inner[j], 0, 1], [...outer[j], 1, 1], [...om, 1, 0.5], [...outer[k], 1, 0]], L(), pivot, jit(0.1), th, tone, am, ...blown(am));
    }
    return cuts;
  };
  const breaks = ring(8, rIn, rMid, [0.42, 0.34], 0.32, 0.16, 1, true, [8, 20, 6], [0.03, 0.1]);
  ring(10, (a) => rMid(a) + 0.03, rOut, [0.05, 0.09], 0.5, 0.08, 0.92, false, [2, 6, 3], [0, 0.04]);
  const stand = (kind, frame, [x, y], w, h, lean, o = {}) => out.push({ kind, frame, x, y, w, h, lean, shadow: false, ...o });
  for (const a of breaks) {
    if (R() < 0.25) continue;
    const cs = Math.cos(a), side = Math.abs(cs), w = 0.24 + R() * 0.2;
    // (mostly the sheet's two pointed rocks, stood tall: spikes; the round ones now and then)
    stand('rock', [0, 1, 0, 1, 2, 3][Math.floor(R() * 6)], at(a + jit(0.06), rMid(a) * (0.92 + R() * 0.2)), w, w * (1.4 + R() * 0.8) * (0.6 + 0.6 * side) * (Math.sin(a) < -0.5 ? 0.7 : 1), cs * (12 + R() * 22), { shadow: true });
  }
  for (const deg of [208, 332, 262]) { const a = ((deg + jit(10)) * Math.PI) / 180, w = 0.14 + R() * 0.07; stand('rock', Math.floor(R() * 4), at(a, RIN * 1.05), w, w * (1 + R() * 0.3), Math.cos(a) * 15 + jit(5)); }
  return out;
}

/** The rim's disc: rings of RIM_RINGS, uv the sprite's whole square, opacity in the vertex colour. */
export function rimMesh(seg = 48) {
  const P = [], N = [], U = [], C = [], I = [];
  for (const [f, a] of RIM_RINGS) for (let k = 0; k <= seg; k++) {
    const t = (k / seg) * Math.PI * 2, x = Math.cos(t) * f, y = Math.sin(t) * f;
    P.push(x * RIM_R, y * RIM_R, 0); N.push(0, 0, -1); U.push(0.5 + x / 2, 0.5 + y / 2); C.push(1, 1, 1, a);
  }
  for (let r = 0; r + 1 < RIM_RINGS.length; r++) for (let k = 0; k < seg; k++) {
    const a = r * (seg + 1) + k, b = a + seg + 1;
    I.push(a, b, a + 1, a + 1, b, b + 1);
  }
  return { positions: P, normals: N, uv0: U, colors: C, submeshes: [I] };
}

/** A standing card: 1 wide, 1 tall, its origin the middle of its bottom edge, its texture the box `uv` ([u0, v0, u1, v1],
 *  v from the top). Its foot fades out and darkens: it comes out of the broken floor and its dust, with no hard line
 *  where it meets the board. [height, opacity, brightness] per row of vertices. */
const CARD_ROWS = [[0, 0, 0.55], [0.07, 1, 0.75], [0.25, 1, 1], [1, 1, 1]];
const CARD_TIP = 0.15;
export function cardMesh([u0, v0, u1, v1], rows = CARD_ROWS) {
  const P = [], N = [], U = [], C = [], I = [];
  rows.forEach(([h, a, l]) => {
    // (CARD_TIP: its top a little nearer the camera than its foot. A card with no depth of its own, facing this camera —
    // 30° off the floor — is taken for a floor decal and drawn under every unit whatever its order: render/vfx/effect.js
    // isFlatMesh. That put the whole crown under the operators beside him.)
    for (const sx of [0, 1]) { P.push(sx - 0.5, h, -CARD_TIP * h); N.push(0, 0, -1); U.push(u0 + (u1 - u0) * sx, 1 - (v1 + (v0 - v1) * h)); C.push(l, l, l, a); }
  });
  for (let r = 0; r + 1 < rows.length; r++) { const a = r * 2; I.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  return { positions: P, normals: N, uv0: U, colors: C, submeshes: [I] };
}
/** A variant's crown (crownPieces of its seed), made once: the same for both grades. */
const crowns = new Map();
export function crown(v) {
  if (!crowns.has(v)) crowns.set(v, crownPieces(SEEDS[v] ?? SEEDS.a));
  return crowns.get(v);
}
/** A piece's mesh key: a plate's own, a rock's by its frame. */
const meshKey = (v, p, k) => (p.mesh ? `${CARD}${v}_${k}` : `${CARD}${p.kind}${p.frame}`);
/** Every mesh of ours a variant's landing uses, by key: the crater's rim, its plates, a card per rock frame, the crest's card. */
export function landingMeshes(v) {
  const m = { [RIM_MESH]: rimMesh(), [CREST_MESH]: cardMesh([0, 0, 1, 1], [[0, 1, 1], [1, 1, 1]]), ...Object.fromEntries(crestMoteMeshes().map((b, i) => [CREST_MOTES + i, b.mesh])) };
  ROCK_BOX.forEach((uv, i) => { m[`${CARD}rock${i}`] = cardMesh(uv); });
  crown(v).forEach((p, k) => { if (p.mesh) m[meshKey(v, p, k)] = p.mesh; });
  return m;
}

// per template emitter: size × (sizeK), count × (countK), shape radius × (radiusK), sorting order (null: kept), skip.
// Ground parts go under the units (order < 0); what flies goes over them (the user, 2026-11-28: "the effects should
// draw over the operators"). `ring`: the standing rocks again, on a ring around his feet (r tiles, `thick` of it).
// The template's dark spiked burst (`ci`, trail_76: the dirt thrown out in spikes) is drawn over the dust — the
// template's own cloud (`yanchen`, order 9) and ours (the curtain and the blast, 10) — and under the flung chips (14):
// under the dust, as it was, the clouds swallowed it (the user, 2026-11-29: "the dark spiky dirt blast vfx should be on
// top of the cloudy dust I think")
const CI_ORDER = 12;
const VARIANTS = {
  // (the crater ~4 tiles across — `ground` 1.5 × 2.7 — and the rocks drawn over the units, order > 0: at his reach the
  // operators around him hid the crater and its rocks — the user, 2026-11-29: "way too small and covered by our
  // operators already"; the crater itself stays under them, a pit drawn over a body would cut a hole in it)
  // (`lifeK`: the standing rocks clear in about 1.1 s instead of 1.8 — fewer of them, so the crater shows sooner)
  a: {
    tune: {
      'darkglow (1)': { sizeK: 3.6, order: CRATER_ORDER - 0.1 }, ground: { sizeK: CRATER_K, order: CRATER_ORDER },
      'stone (1)': { skip: true }, stone: { skip: true },
      yanchen: { sizeK: 1.5, countK: 1.4, radiusK: 3 }, ci: { sizeK: 2.0, countK: 3, radiusK: 3, order: CI_ORDER }, lizi: { countK: 2.5, radiusK: 3 },
    },
    ring: null, chunks: true, cracks: false, steam: false,
  },
  b: {
    tune: {
      'darkglow (1)': { sizeK: 3.6, order: CRATER_ORDER - 0.1 }, ground: { sizeK: CRATER_K, order: CRATER_ORDER },
      'stone (1)': { skip: true }, stone: { skip: true },
      yanchen: { sizeK: 1.8, countK: 1.6, radiusK: 3 }, ci: { sizeK: 2.0, countK: 3, radiusK: 3, order: CI_ORDER }, lizi: { sizeK: 1.2, countK: 3, radiusK: 3 },
    },
    ring: null, chunks: true, cracks: false, steam: true,
  },
  c: {
    tune: {
      'darkglow (1)': { sizeK: 3.6, order: CRATER_ORDER - 0.1 }, ground: { sizeK: CRATER_K, order: CRATER_ORDER },
      'stone (1)': { skip: true }, stone: { skip: true },
      yanchen: { sizeK: 1.8, countK: 1.6, radiusK: 3 }, ci: { sizeK: 2.0, countK: 3, radiusK: 3, order: CI_ORDER }, lizi: { sizeK: 1.2, countK: 3, radiusK: 3 },
    },
    ring: null, chunks: true, cracks: false, steam: true,
  },
};

// the template's colours are the artillery's lavender: each is taken to its brightness and warmed toward stone and dust
const WARM = [1, 0.84, 0.68];    // (toward the crown's sandstone: its thrown rocks and dust are that ground's)
// (`floor`: the least brightness kept — the artillery's dust runs to black over its life, which at his size left a dark
// blot over the board: the user, 2026-11-28, "so dark and dirty")
const stone = (c, floor = 0) => {
  if (!Array.isArray(c) || c.length < 3) return c;
  const l = Math.max(floor, 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]);
  return [l * WARM[0], l * WARM[1], l * WARM[2], ...c.slice(3)];
};
/** Every colour of a cloned system (its start colour, its colour-over-life keys) made stone-coloured. */
function recolor(ps, floor = 0) {
  const I = ps.InitialModule || {};
  if (Array.isArray(I.startColor)) I.startColor = stone(I.startColor, floor);
  else if (I.startColor && typeof I.startColor === 'object') for (const f of ['min', 'max', 'color', 'constant']) if (Array.isArray(I.startColor[f])) I.startColor[f] = stone(I.startColor[f], floor);
  const g = ps.ColorModule?.gradient?.gradient;
  if (g && Array.isArray(g.color)) g.color = g.color.map((k) => (Array.isArray(k) ? [k[0], ...stone(k.slice(1), floor)] : k));
}
// per template emitter: the least brightness its colours keep, and a factor on its opacity (the dark shadow and the
// crater's lingering scorch, grown to his size, weighed too much)
const LIGHT = { yanchen: 0.5, lizi: 0.5, ground: 0.35 };
const FADE = { 'darkglow (1)': 0.55, yanchen: 0.3 };   // (yanchen 0.5 until the cloud was thinned, 2026-11-29)
// the crater (`ground`, dilie_42: grey cobbles and dark gaps) is the centrepiece (the user, 2026-11-29, of the
// artillery's: "See how it's way better"): at full strength, grey all its life (its colour ran to black: LIGHT, 0.35 —
// at 0.6 its grey was the light floor's own). It fades with the chunks, at their rate: CHUNK_FADE over CHUNK_LIFE, the
// same for its rim and the dark scorch under it (the user, 2026-11-29: "make the crater fades at the same rate as the
// foreground rocks as well", "it outstayed its welcome" — it had been held 4.5 s)
const CHUNK_FADE = [[0, 0], [0.04, 1], [0.75, 1], [1, 0]];
const CRATER_ALPHA = CHUNK_FADE;

const node = (id, name, parent, extra = {}) => ({ id, name, parent, children: [], active: true, pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1], behaviours: [], ...extra });
const key = (t, v) => [t, v, 0, 0];
const scaleCurve = (v, k) => {
  if (typeof v === 'number') return v * k;
  if (v && typeof v === 'object') {
    const o = { ...v };
    for (const f of ['min', 'max', 'scalar', 'constant', 'value']) if (typeof o[f] === 'number') o[f] *= k;
    return o;
  }
  return v;
};
const tuneSystem = (ps, psr, tu) => {
  const I = ps.InitialModule || {};
  if (tu.sizeK) I.startSize = scaleCurve(I.startSize, tu.sizeK);
  if (tu.lifeK) I.startLifetime = scaleCurve(I.startLifetime, tu.lifeK);
  if (tu.countK) {
    for (const b of ps.EmissionModule?.m_Bursts || []) b.countCurve = scaleCurve(b.countCurve, tu.countK);
    I.maxNumParticles = Math.ceil((I.maxNumParticles || 100) * tu.countK);
  }
  if (tu.radiusK && ps.ShapeModule?.radius) ps.ShapeModule.radius = scaleCurve(ps.ShapeModule.radius, tu.radiusK);
  if (tu.order != null) psr.m_SortingOrder = tu.order;
};

/** The descriptor of variant `v` ('a' | 'b' | 'c') of his landing, from the template's descriptor `tpl`. */
export function buildLanding(tpl, v = 'a', grade = 'full') {
  // (grade 'crest': CREST_KEY, the crest alone — no variant's ground break: V empty, `ground` off)
  const G = GRADES[grade] || GRADES.full, ground = G.ground !== false;
  const V = ground ? VARIANTS[v] || VARIANTS.a : {}, K = ground ? landingKey(v, grade) : CREST_KEY;
  const nodes = [], materials = [], curves = [];
  const textures = new Set();
  const add = (n) => { nodes.push(n); if (n.parent != null) nodes[n.parent].children.push(n.id); return n.id; };
  const mat = (m) => { materials.push(m); const tx = m?.textures?._MainTex?.tex; if (tx) textures.add(tx); return materials.length - 1; };
  const system = (t) => {
    const ps = structuredClone(t.particleSystem), psr = structuredClone(t.particleSystemRenderer || {});
    psr.materials = (psr.materials || []).map((i) => (i == null ? null : mat(structuredClone(tpl.materials[i]))));
    ps.startDelay = 0;      // it waited for its shell to arrive; his feet are down already
    recolor(ps, LIGHT[t.name] || 0);
    const g = ps.ColorModule?.gradient?.gradient;
    if (FADE[t.name] && g && Array.isArray(g.alpha)) g.alpha = g.alpha.map((k) => (Array.isArray(k) ? [k[0], k[1] * FADE[t.name]] : k));
    if (t.name === 'ground' && g) { g.alpha = CRATER_ALPHA.map((k) => [...k]); ps.InitialModule.startLifetime = CHUNK_LIFE; }
    // its dark scorch (the lasting `darkglow (1)`, 2.5 s) goes with it
    if (t.name === 'darkglow (1)' && t.particleSystem?.InitialModule?.startLifetime > 1) { ps.InitialModule.startLifetime = CHUNK_LIFE; if (g) g.alpha = CHUNK_FADE.map((k) => [k[0], k[1] * FADE['darkglow (1)']]); }
    return { ps, psr };
  };
  const troot = tpl.nodes[tpl.root ?? 0];
  const tpe = troot.behaviours.find((b) => b.class === 'ParticleEffect');
  // (`_spawnLocation` 0, no mount point: it lies on the floor, unturned, as render/steamKnightFx.js plays it. The
  // template's is FOOT_POINT, whose effects take the unit's 30° Graphic tilt — the effect viewer turned ours by it, and
  // its pieces, tested against the floor, were cut off along the tilt)
  const pe = { ...tpe, fields: { ...tpe.fields, _delayToPlay: 0, _isLoop: 0, _maxLifetime: -1, _inactiveOnFinish: [], _subFXDelayConfigs: [], _spawnLocation: 0 } };
  const root = add(node(0, K, null, { behaviours: [pe], animator: { controller: K, clips: [0], default: 0, enabled: true, cullingMode: 0, updateMode: 0 } }));
  const so = add(node(1, 'static_offset', root));
  // The template's own parts are made for a FOOT_POINT effect, which the client turns by the unit's Graphic tilt (−30°
  // about X: render/vfx/mounts.js spawnRotation): its crater and scorch are turned +30° to lie flat under that tilt
  // [src: official enemy_stmgun_skill_hit node `darkglow (1)` rot (0.259, 0, 0, 0.966)]. Ours plays untilted, so their
  // parent takes that tilt here. Without it the crater lay 30° into the floor and, tested against it, was cut in half
  // along a straight line through his feet.
  const gt = (-OFFICIAL.pitch * Math.PI) / 360;
  const fixed = add(node(2, 'fixed', so, { rot: [Math.sin(gt), 0, 0, Math.cos(gt)] }));

  // the template's ground break: every node under its `fixed` but the shell, in its own places
  const tfixed = tpl.nodes.find((n) => n.name === 'fixed');
  // the small rocks flung out (the user, 2026-11-29: "maybe the rocks thrown up should be those small rocks you have
  // there being flung up and flying out"): the template's thrown-rock emitter (its place and spin) throwing the nine
  // small chips (CHIP_TEX, any of its 3 × 3) and, fewer, its own four rocks as chunks; over the units like every thrown
  // rock of the client's. They went up together from a 0.7-tile disc in a 62° cone filled to its axis, and the clamp's
  // `dampen` (0.08–0.1 of the speed a 1/30 s step) stopped them within a third of a second: a clump hanging over him
  // (the user, 2026-11-29: "make the small rubbles inside actually flings outwards, currently it's just you just have
  // everything in a basket and hoofs it up quickly or something. That's not 'flinging outwards'"). Now ballistic: from
  // the RIM of a small disc at his feet (`radiusThickness` 0: render/vfx/shapes.js cone, a particle at f·R leaves at
  // atan(f·tan angle) from the axis, so all at the full `angle`), all the way round, in FLING_THROWS' arcs; no clamp;
  // and a fall along the floor's normal: the player's gravity pulls along world −Y (render/vfx/psys.js, 9.81 ×
  // gravityModifier), which here is along the floor toward the camera (up is −z), so gravity is off and a world-space
  // force of FLING_G pushes +z instead. A first ballistic pass (25° over the floor, 4–7.5 tiles/s, FLING_G 9.81, out to
  // 4.5 tiles) drew straight streaks and too much of them: now steeper arcs under a stronger pull, a clear top, landing
  // within 2.8 tiles, and the GRADES counts 40 % fewer (the user, 2026-11-29: "The rocks flinging out is the right idea
  // now, but it needs to take up less attention").
  // o: { name, tex (null: the template's sheet), tiles, size, speed, life, angle, count, late (each [min, max] but angle), tint }
  const flung = (t, o) => {
    const { ps, psr } = system(t), mm = ([min, max]) => ({ min, max });
    if (o.tex) for (const mi of psr.materials) if (mi != null && materials[mi].textures?._MainTex) { materials[mi].textures._MainTex.tex = o.tex; textures.add(o.tex); }
    if (ps.UVModule) Object.assign(ps.UVModule, { tilesX: o.tiles, tilesY: o.tiles });
    Object.assign(ps.InitialModule, { startSize: mm(o.size), startSpeed: mm(o.speed), startLifetime: mm(o.life), startColor: [...o.tint, 1], gravityModifier: 0, maxNumParticles: 90 });
    ps.EmissionModule = { ...ps.EmissionModule, rateOverTime: 0, m_Bursts: [{ time: 0, countCurve: mm(o.count), cycleCount: 1, repeatInterval: 0.01, probability: 1 },
      { time: 0.04, countCurve: mm(o.late), cycleCount: 1, repeatInterval: 0.01, probability: 1 }] };
    ps.ShapeModule = { ...ps.ShapeModule, enabled: true, type: 4, typeName: 'cone', angle: o.angle, arc: { value: 360, mode: 0, spread: 0, speed: 1 }, radius: { value: 0.3, mode: 0, spread: 0, speed: 1 }, radiusThickness: 0 };
    delete ps.VelocityModule;
    delete ps.ClampVelocityModule;
    ps.ForceModule = { enabled: true, x: 0, y: 0, z: FLING_G, inWorldSpace: true, randomizePerFrame: false };
    // full size, shrinking over the last 45 % (a rock outliving its flight sinks out of sight small)
    if (ps.SizeModule) ps.SizeModule = { ...ps.SizeModule, curve: { scalar: 1, curve: [[0, 1, 0, 0], [0.55, 1, 0, 0], [1, 0, -2.2, -2.2]] } };
    const g = ps.ColorModule?.gradient?.gradient;
    if (g) g.color = [[0, 1, 1, 1], [1, 0.8, 0.8, 0.8]];
    psr.m_SortingOrder = 14;
    add(node(nodes.length, o.name, so, { pos: [0, 0, -0.1], rot: [-1, 0, 0, 0], particleSystem: ps, particleSystemRenderer: psr }));   // (up is −z: turned 180° about x)
  };
  const copy = (tid, parent) => {
    const t = tpl.nodes[tid];
    const tu = t && V.tune[t.name];
    if (t?.name === 'stone (1)' && V.chunks) {
      // each count split over FLING_THROWS (near, far, high: its share, cone angle from the vertical, speed band, life);
      // the last throw takes what rounding left
      const throws = (base, n, size, tiles, tex, tint) => {
        let used = [0, 0, 0, 0];
        FLING_THROWS.forEach((f, i) => {
          const last = i === FLING_THROWS.length - 1;
          const part = (c, j) => (last ? c - used[j] : Math.round(c * f.share));
          const count = [part(n[0][0], 0), part(n[0][1], 1)], late = [part(n[1][0], 2), part(n[1][1], 3)];
          used = used.map((u, j) => u + [...count, ...late][j]);
          flung(t, { name: `${base}_${f.name}`, tex, tiles, size, speed: f.speed, life: f.life, angle: f.angle, count, late, tint });
        });
      };
      if (G.chips) throws('chips', G.chips, [0.14, 0.3], 3, CHIP_TEX, CHIP_TINT);
      // (chunks 0.24–0.42 until the user, 2026-11-29: "earlier i remember seeing some rock chunks that are too big. Most
      // of them are alright though": at root scale 1 the top of that range was nearly half a tile)
      if (G.chunks) throws('chunks', G.chunks, [0.2, 0.32], 2, null, ROCK_TINT);
    }
    if (!t || t.name === SHELL || tu?.skip) return;
    const extra = { pos: [...t.pos], rot: [...t.rot], scale: [...t.scale] };
    if (t.particleSystem) {
      const { ps, psr } = system(t);
      // (a grade's `tune` only scales what the variant already scales: an emitter of one particle — the crater — keeps its one)
      if (tu) tuneSystem(ps, psr, tu);
      Object.assign(extra, { particleSystem: ps, particleSystemRenderer: psr });
    }
    const id = add(node(nodes.length, t.name, parent, extra));
    for (const c of t.children || []) copy(c, id);
  };
  if (ground) for (const c of tfixed?.children || []) copy(c, fixed);

  // the ring of standing rocks: the template's `stone` (its own place and tilt) emitting from a ring's edge
  const tstone = tpl.nodes.find((n) => n.name === 'stone' && n.particleSystem && n.particleSystemRenderer?.renderMode === 'stretch');
  if (V.ring && tstone) {
    const { ps, psr } = system(tstone);
    tuneSystem(ps, psr, { sizeK: V.ring.sizeK, lifeK: V.ring.lifeK, order: V.ring.order });
    ps.EmissionModule.m_Bursts = [{ time: 0, countCurve: { min: V.ring.count[0], max: V.ring.count[1] }, cycleCount: 1, repeatInterval: 0.01, probability: 1 }];
    ps.InitialModule.maxNumParticles = V.ring.count[1] + 4;
    if (ps.ShapeModule) Object.assign(ps.ShapeModule, { radius: { ...(ps.ShapeModule.radius || {}), value: V.ring.r }, radiusThickness: V.ring.thick });
    add(node(nodes.length, 'ring', fixed, { pos: [...tstone.pos], rot: [...tstone.rot], scale: [...tstone.scale], particleSystem: ps, particleSystemRenderer: psr }));
  }

  // the crown of broken ground (crownPieces): one mesh card each piece, its drawing on the variant's sheet, moved by the clip
  const texOf = (name) => { const t = tpl.nodes.find((n) => n.name === name && n.particleSystemRenderer); return tpl.materials[t?.particleSystemRenderer?.materials?.[0]]?.textures?._MainTex?.tex; };
  const blobTex = texOf('darkglow (1)'), rockTex = texOf('stone (1)');
  const flat = (name, tex, tint) => ({ name, shader: 'Torappu/Particles/AlphaBlend',
    passes: [{ blend: ['SrcAlpha', 'OneMinusSrcAlpha', 'Zero', 'OneMinusSrcAlpha'], blendOp: 'Add', zTest: 'Disabled', zWrite: false, cull: 'Off', colorMask: 15 }],
    queue: 'Transparent', keywords: [], floats: { _MainTexChannel: 0 }, colors: { _TintColor: [...tint] }, textures: { _MainTex: { tex, st: [1, 1, 0, 0] } } });
  const renderer = (order, m) => ({ m_Enabled: true, m_SortingLayerID: 0, m_SortingLayer: 0, m_SortingOrder: order, materials: [mat(m)] });
  if (V.chunks && rockTex) {
    const PIECES = crown(v), ring = add(node(nodes.length, 'crown', so));
    // a card stands facing the camera: tipped back from upright by the camera's pitch (up is −z here), then leaned in
    // its own plane about the point it stands on
    const hp = (-OFFICIAL.pitch * Math.PI) / 360, sx = Math.sin(hp), cx = Math.cos(hp);
    const quat = (deg) => { const h = (-deg * Math.PI) / 360, sz = Math.sin(h), cz = Math.cos(h); return [sx * cz, -sx * sz, cx * sz, cx * cz]; };
    // drawn from the back of the ring to its front: a piece nearer the camera covers the foot of the one behind it
    const depth = (p) => p.cy ?? p.y;
    const rank = new Map(PIECES.map((p, k) => k).sort((a, b) => depth(PIECES[b]) - depth(PIECES[a])).map((k, i) => [k, i]));
    PIECES.forEach((piece, k) => {
      const { kind, x, y, w, h, lean, shadow, dist } = piece, name = `${kind}${k}`, path = `static_offset/crown/${name}`;
      // It stands in the units' painter order at its place on the floor (DEPTH_BACK; where there is no such layer —
      // the effect viewer — over everything, back to front by its order). A plate's earth colours are in its mesh; a
      // rock's are its material's tint (a little darker behind him, in his shade)
      // (the pieces nearest his feet start with the touchdown itself)
      const t0 = Math.max(0, (dist ?? Math.hypot(x, y)) - 0.7) * RIPPLE, sw = w, at = piece.at || [x, y];
      const tint = kind === 'slab' ? [0.5, 0.5, 0.5] : ROCK_TINT.map((c) => c * (depth(piece) > 0.15 ? 0.86 : 1));
      // Two drawings of it, the second a child that moves with it: its own, with no depth test, all its life; and one
      // tested against the board's own depth (the floor and its raised tiles: render/vfx/system.js heightfield), shown
      // only while it sinks at the end, so the floor cuts it off as it goes down. Tested all its life, the floor cut
      // every leaning piece along a dead-straight line — a card leaned about its foot has a bottom corner under the
      // floor, its broken underside and soft edge too (the user, 2026-11-29: "who do things look weirdly cut off here?")
      const id = add(node(nodes.length, name, ring, { pos: [x, y, 0], rot: quat(lean), scale: [sw, h, 1], meshFilter: meshKey(v, piece, k),
        meshRenderer: { ...renderer(11 + rank.get(k) * 0.005, flat(name, rockTex, [...tint, 0])), depthAt: [at[0], at[1] + DEPTH_BACK] } }));
      const sm = flat(`${name}_sink`, rockTex, [...tint, 0]); sm.passes[0].zTest = 'LessEqual';
      const sinkId = add(node(nodes.length, `${name}_sink`, id, { meshFilter: meshKey(v, piece, k),
        meshRenderer: { ...renderer(11 + rank.get(k) * 0.005 + 0.001, sm), depthAt: [at[0], at[1] + DEPTH_BACK] } }));
      const cv = (type, property, keys, extra = {}) => curves.push({ node: id, path, type, property, keys, ...extra });
      // It MOVES (the user, 2026-11-29: first "too slow ... too static", then of a three-frame pop: "can't the plates
      // actually like move?"): it starts low and flat a little toward his feet, is thrown out past its place and up
      // (T1, the top of its arc: up is −z), tumbling the other way as it flies, comes down on its place (T2), bounces
      // (T3) and is still (T4) — about 0.4 s of travel the eye can follow. `u`: the way out from his feet; `g`: a
      // piece's own share (0…1, by its place in the list) so no two fly alike.
      const g = ((k * 7) % 5) / 4, slab = kind === 'slab', d = Math.hypot(at[0], at[1]) || 1, u = [at[0] / d, at[1] / d];
      const IN = (slab ? 0.24 : 0.14) * (0.7 + 0.3 * g), OUT = 0.1, UP = (slab ? 0.34 : 0.5) * (0.6 + 0.4 * g), kick = (k % 2 ? 1 : -1) * (slab ? 16 : 28);
      const T1 = t0 + 0.13, T2 = t0 + 0.27, T3 = t0 + 0.34, T4 = t0 + 0.42;
      // The end (the user, 2026-11-29: first "the way the cleanup looks kinda awkward" — every piece fading out
      // together; then, of pieces falling flat or folding back: "make them sinks into the ground to vanish"): each, as it
      // stands, goes straight down into the floor on its own (down is +z: SINK_Z tiles in SINK_T s, slow at first), the
      // floor's surface cutting it off as it goes, the outer ones first and the ring closing in toward his feet (E)
      const SINK_T = 0.2, SINK_Z = 0.75, E = CHUNK_LIFE - 0.33 + (1 - Math.min(1, d / ROUT)) * 0.1 + g * 0.03;
      cv('Transform', 'localPosition.x', [key(0, x - u[0] * IN), key(t0, x - u[0] * IN), key(T1, x + u[0] * OUT), key(T2, x)]);
      cv('Transform', 'localPosition.y', [key(0, y - u[1] * IN), key(t0, y - u[1] * IN), key(T1, y + u[1] * OUT), key(T2, y)]);
      cv('Transform', 'localPosition.z', [key(0, 0), key(t0, 0), key(T1, -UP), key(T2, 0), key(T3, -UP * 0.14), key(T4, 0), key(E, 0), key(E + SINK_T * 0.45, SINK_Z * 0.2), key(E + SINK_T, SINK_Z)]);
      cv('Transform', 'localScale.x', [key(0, sw * 0.75), key(t0, sw * 0.75), key(T1, sw)]);
      cv('Transform', 'localScale.y', [key(0, h * 0.3), key(t0, h * 0.3), key(T1, h * 1.15), key(T2, h * 0.92), key(T3, h * 1.03), key(T4, h)]);
      const Q = [[0, quat(lean + kick)], [t0, quat(lean + kick)], [T1, quat(lean - kick * 0.8)], [T2, quat(lean + kick * 0.25)], [T4, quat(lean)]];
      ['x', 'y', 'z', 'w'].forEach((ax, i) => cv('Transform', `localRotation.${ax}`, Q.map(([t, q]) => key(t, q[i]))));
      // (its own drawing gives way to the tested one over the first part of the sink: no piece of it pops out)
      cv('MeshRenderer', 'material._TintColor.a', [key(0, 0), key(t0, 0), key(t0 + 0.03, 1), key(E, 1), key(E + SINK_T * 0.35, 0)], { customType: 22 });
      curves.push({ node: sinkId, path: `${path}/${name}_sink`, type: 'MeshRenderer', property: 'material._TintColor.a', customType: 22,
        keys: [key(0, 0), key(E - 0.02, 0), key(E, 1), key(E + SINK_T, 1), key(E + SINK_T + 0.04, 0)] });
      if (!shadow || !blobTex) return;
      // its shadow: a soft dark blob flat on the floor where it lands (over the crater, under the units), there from
      // its landing to its drop
      const sn = `${name}_shadow`, sid = add(node(nodes.length, sn, ring, { pos: [x, y - 0.03, 0], scale: [w * 1.35, w * 0.6, 1], meshFilter: 'builtin:Quad',
        meshRenderer: renderer(CRATER_ORDER + 0.05, flat(sn, blobTex, [0.02, 0.02, 0.02, 0])) }));
      curves.push({ node: sid, path: `static_offset/crown/${sn}`, type: 'MeshRenderer', property: 'material._TintColor.a', customType: 22,
        keys: [key(0, 0), key(T1, 0), key(T2, 0.55), key(E, 0.55), key(E + SINK_T, 0)] });
    });
  }

  // What a heavy machine dropped from high does to a floor (the user, 2026-11-29: "Think a bit about what happens when a
  // really heavy mech dropped onto the ground from really high. What visual effect will we need to describe the impact
  // to the player"): all of it arrives in an instant at his feet, the floor goes down under him and buckles up round
  // him (the crater, the crown), and what was under him is squeezed out along the floor. Two parts for that:
  // the contact: a flash on the floor under his feet, gone in a few frames (under the units: it lights the floor, not them)
  if (ground && blobTex) {
    const fl = flat('flash', blobTex, [...G.flashTint, 0]);
    fl.shader = 'Torappu/Particles/Additive'; fl.passes[0].blend = ['SrcAlpha', 'One', 'Zero', 'One'];
    const fid = add(node(nodes.length, 'flash', so, { scale: [0.8, 0.8, 1], meshFilter: 'builtin:Quad', meshRenderer: renderer(CRATER_ORDER + 0.3, fl) }));
    curves.push({ node: fid, path: 'static_offset/flash', type: 'MeshRenderer', property: 'material._TintColor.a', customType: 22, keys: [key(0, G.flash), key(0.05, G.flash * 0.9), key(0.16, 0)] });
    for (const ax of ['x', 'y']) curves.push({ node: fid, path: 'static_offset/flash', type: 'Transform', property: `localScale.${ax}`, keys: [key(0, 0.8), key(0.1, LANDING_R * 2.2)] });
  }
  // the dust squeezed out: puffs of the template's dust on a ring at his feet, sent out along the floor evenly all
  // round, fast and slowing (its speed loses a fifth of itself a step: DUST_DAMPEN), to stop near the landing's reach —
  // the ring's edge is how far the hit went. Pale (floor dust, not smoke), low, gone in under a second.
  const tdust = tpl.nodes.find((n) => n.name === 'yanchen' && n.particleSystem);
  if (ground && tdust) {
    const { ps, psr } = system(tdust);
    for (const m of ['ForceModule', 'NoiseModule', 'VelocityModule']) delete ps[m];
    // reach = ring + speed × step / dampen (a geometric fall): the speed that ends LANDING_R out
    // (DUST_REACH: a little past the landing's reach; big puffs, many — the user, 2026-11-29: "this smoke and dust vfx
    // should be bigger, like, it's a huge impact, it should be big, not a tiny puff like that while the ground cracks
    // are so big")
    const STEP = 1 / 30, DUST_DAMPEN = 0.2, RING0 = 0.45, DUST_REACH = LANDING_R * G.ring.reach, v0 = ((DUST_REACH - RING0) * DUST_DAMPEN) / STEP;
    Object.assign(ps.InitialModule, { startSpeed: { min: v0 * 0.85, max: v0 * 1.05 }, startLifetime: { min: 0.8, max: 1.2 }, startSize: { min: G.ring.size[0], max: G.ring.size[1] },
      startColor: [0.45, 0.39, 0.31, 0.8], maxNumParticles: 60, gravityModifier: 0 });
    ps.EmissionModule = { ...ps.EmissionModule, rateOverTime: 0, m_Bursts: [{ time: 0, countCurve: G.ring.count, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] };
    ps.ShapeModule = { ...ps.ShapeModule, enabled: true, type: 10, typeName: 'circle', angle: 0, radius: { value: RING0, mode: 0, spread: 0, speed: 1 }, radiusThickness: 0,
      arc: { value: 360, mode: 3, spread: 0, speed: 1 }, randomDirectionAmount: 0, sphericalDirectionAmount: 0 };
    ps.ClampVelocityModule = { ...ps.ClampVelocityModule, magnitude: 0, dampen: DUST_DAMPEN, drag: 0, separateAxis: false };
    // (small as they leave and swelling once they are out past the plates: a big cloud round the broken ground, not
    // over it — big from the start it hid the plates while they flew)
    ps.SizeModule = { ...ps.SizeModule, curve: { scalar: 1, curve: [[0, 0.3, 1, 1], [0.3, 0.85, 1.2, 1.2], [1, 1.6, 0.4, 0.4]] }, separateAxes: false };
    const g = ps.ColorModule?.gradient?.gradient;
    if (g) { g.color = [[0, 1, 1, 1], [1, 1, 1, 1]]; g.alpha = [[0, 0], [0.06, G.ring.alpha], [0.5, G.ring.alpha * 0.6], [1, 0]]; }
    // along the floor, so under the units and the crown (over the crater): it rolls out under their feet. Over them it
    // hid the plates for the whole of their flight
    psr.m_SortingOrder = CRATER_ORDER + 0.25;
    add(node(nodes.length, 'dust_ring', so, { pos: [0, 0, -0.25], particleSystem: ps, particleSystemRenderer: psr }));
    // and the cloud thrown up from under him: big puffs of the same dust sent up in a wide cone (up is −z here: the
    // node turned 180° about x), rising a tile or two as they slow and swell, hanging over a second
    {
    const up = system(tdust), U = up.ps;
    for (const m of ['ForceModule', 'NoiseModule', 'VelocityModule']) delete U[m];
    Object.assign(U.InitialModule, { startSpeed: { min: 6, max: 12 }, startLifetime: { min: 1.0, max: 1.6 }, startSize: { min: 1.5, max: 2.5 },
      startColor: [0.46, 0.4, 0.32, 0.75], maxNumParticles: 50, gravityModifier: 0 });
    // (a fifth fewer puffs than the first 12–15 + 7–9, with the thinning below)
    U.EmissionModule = { ...U.EmissionModule, rateOverTime: 0, m_Bursts: [{ time: 0.05, countCurve: { min: 10, max: 12 }, cycleCount: 1, repeatInterval: 0.01, probability: 1 },
      { time: 0.16, countCurve: { min: 5, max: 7 }, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] };
    // (from a ring round him, not from under him: a curtain of dust going up round the broken ground — sent up from
    // the middle it lay over the pit and over him like a lid)
    U.ShapeModule = { ...U.ShapeModule, enabled: true, type: 4, typeName: 'cone', angle: 38, radius: { value: 1.6, mode: 0, spread: 0, speed: 1 }, radiusThickness: 0.25 };
    U.ClampVelocityModule = { ...U.ClampVelocityModule, magnitude: 0, dampen: 0.14, drag: 0, separateAxis: false };
    U.SizeModule = { ...U.SizeModule, curve: { scalar: 1, curve: [[0, 0.5, 2, 2], [0.35, 1, 0.6, 0.6], [1, 1.45, 0.3, 0.3]] }, separateAxes: false };
    const ug = U.ColorModule?.gradient?.gradient;
    // (40 % thinner than its first 0.42 / 0.26: "the dust cloud probably should be thinner", the user, 2026-11-29)
    if (ug) { ug.color = [[0, 1, 1, 1], [1, 0.9, 0.9, 0.9]]; ug.alpha = [[0, 0], [0.1, 0.25], [0.5, 0.16], [1, 0]]; }
    up.psr.m_SortingOrder = 10;
    add(node(nodes.length, 'dust_up', so, { rot: [-1, 0, 0, 0], particleSystem: U, particleSystemRenderer: up.psr }));
    }
    // and the blast itself (the user, 2026-11-29: "the dust effect that blasts straight up is too small or hidden or
    // something cause it's still tiny. I expect it to be big enough to cover operators and such as well"): a column
    // of very big puffs shot straight up from under him in a narrow cone, three to five tiles high, fast and slowing,
    // swelling as they climb — over him and the operators beside him for a moment, and off the floor within a few
    // frames, so the plates under it still show. A tenth of a second after the touchdown: the plates start first.
    {
    const blast = system(tdust), B = blast.ps, mm = ([min, max]) => ({ min, max });
    for (const m of ['ForceModule', 'NoiseModule', 'VelocityModule']) delete B[m];
    // (fewer and thinner than a first pass, and gone sooner: thirty-odd dense puffs for up to 1.8 s made one flat tan
    // wall with no billow in it, over everything for most of a second)
    Object.assign(B.InitialModule, { startSpeed: mm(G.blast.speed), startLifetime: { min: 0.85, max: 1.3 }, startSize: mm(G.blast.size),
      startColor: { min: [0.4, 0.34, 0.27, 0.85], max: [0.5, 0.44, 0.36, 0.85] }, maxNumParticles: 60, gravityModifier: 0 });
    B.EmissionModule = { ...B.EmissionModule, rateOverTime: 0, m_Bursts: [0.08, 0.16, 0.26].map((time, i) => ({ time, countCurve: mm(G.blast.counts[i]), cycleCount: 1, repeatInterval: 0.01, probability: 1 })) };
    B.ShapeModule = { ...B.ShapeModule, enabled: true, type: 4, typeName: 'cone', angle: 18, radius: { value: 0.9, mode: 0, spread: 0, speed: 1 }, radiusThickness: 1 };
    B.ClampVelocityModule = { ...B.ClampVelocityModule, magnitude: 0, dampen: 0.16, drag: 0, separateAxis: false };
    B.SizeModule = { ...B.SizeModule, curve: { scalar: 1, curve: [[0, 0.45, 2, 2], [0.3, 1, 0.7, 0.7], [1, 1.5, 0.3, 0.3]] }, separateAxes: false };
    const bg = B.ColorModule?.gradient?.gradient;
    if (bg) { bg.color = [[0, 1, 1, 1], [1, 0.92, 0.92, 0.92]]; bg.alpha = [[0, 0], [0.07, G.blast.alpha], [0.4, G.blast.alpha * 0.53], [1, 0]]; }
    blast.psr.m_SortingOrder = 10;
    add(node(nodes.length, 'dust_blast', so, { rot: [-1, 0, 0, 0], particleSystem: B, particleSystemRenderer: blast.psr }));
    }
  }

  // the crest of a reward landing (CREST_TEX …; its own effect, CREST_KEY, t 0 at his fall's start, crestTimes): a
  // card standing upright over where he lands, facing the camera (turned by the
  // camera's pitch, like the crown's cards), over everything; it moves up its own height axis — straight up the screen
  if (G.crest && blobTex) {
    const up = (s) => [0, s * C30, -s * 0.5], { T0, DS, DE } = crestTimes();
    // (a plain transform: it carries the place and size; its layers draw it)
    const cid = add(node(nodes.length, 'crest', so, { pos: up(CREST_FOOT), rot: [Math.sin(gt), 0, 0, Math.cos(gt)], scale: [CREST_SIZE, CREST_SIZE, 1] }));
    const ccv = (n, path, type, property, keys, extra = {}) => curves.push({ node: n, path, type, property, keys, ...extra });
    const P0 = up(CREST_FOOT), P1 = up(CREST_FOOT + CREST_RISE * 0.45), P2 = up(CREST_FOOT + CREST_RISE);
    // up fast at first, then drifting; a little small, popping to its size as it snaps on (CREST_SNAP: full brightness
    // then, the user's option 1, "the crest snaps on at full brightness"; it grew from 0.55 of its size over 0.1 s and
    // lit over 0.06 s at first), growing a little as it goes
    ['x', 'y', 'z'].forEach((ax, i) => ccv(cid, 'static_offset/crest', 'Transform', `localPosition.${ax}`, [key(0, P0[i]), key(T0, P0[i]), key(T0 + 0.25, P1[i]), key(DE, P2[i])]));
    for (const ax of ['x', 'y']) ccv(cid, 'static_offset/crest', 'Transform', `localScale.${ax}`, [key(0, CREST_SIZE * 0.85), key(T0, CREST_SIZE * 0.85), key(T0 + CREST_SNAP, CREST_SIZE * 1.06), key(T0 + 0.13, CREST_SIZE), key(DE, CREST_SIZE * 1.08)]);
    const ADD = ['SrcAlpha', 'One', 'Zero', 'One'], BLEND = ['SrcAlpha', 'OneMinusSrcAlpha', 'Zero', 'OneMinusSrcAlpha'];
    // the glow (CREST_GLOW: its own colour and alpha) on a card larger by its padding, about the crest's middle (the
    // card's origin is its bottom edge), cut by the dust noise (CREST_DUST, the same card) as `_Amount` goes 0 → 1 over
    // the dissolve; the shader doubles the tint, so ½ is the texture as made. Alpha-blended, so its yellow rim reads on
    // the bright sand
    textures.add(CREST_DUST);
    const k = GLOW_N / GLOW_PX;
    // (`lag`: its `_Amount` that much behind DUST_CURVE's, running on at the last slope to 1; `tint`: its _TintColor rgb;
    // `sharp`: CREST_TEX itself on a card of the crest's own size, the dust read through its padding — uv / k + P / N)
    const body = (name, additive, alpha, order, { lag = 0, tint = [0.5, 0.5, 0.5], border = DUST_BORDER, sharp = false } = {}) => {
      const pk = GLOW_PAD / GLOW_N;
      const m = { name, shader: additive ? 'Torappu/Particles/Dissolve/Dissolve Add' : 'Torappu/Particles/Dissolve/Dissolve AB',
        passes: [{ blend: additive ? ADD : BLEND, blendOp: 'Add', zTest: 'Disabled', zWrite: false, cull: 'Off', colorMask: 15 }], queue: 'Transparent', keywords: [],
        floats: { _Amount: -lag, _BorderWidth: border }, colors: { _TintColor: [...tint, 0] },
        textures: { _MainTex: { tex: sharp ? CREST_TEX : CREST_GLOW, st: [1, 1, 0, 0] }, _DissolveTex: { tex: CREST_DUST, st: sharp ? [1 / k, 1 / k, pk, pk] : [1, 1, 0, 0] } } };
      if (sharp) textures.add(CREST_TEX);
      const id = add(node(nodes.length, name, cid, { pos: [0, sharp ? 0 : -(k - 1) / 2, 0], scale: sharp ? [1, 1, 1] : [k, k, 1], meshFilter: CREST_MESH, meshRenderer: renderer(CREST_ORDER + order, m) }));
      ccv(id, `static_offset/crest/${name}`, 'MeshRenderer', 'material._TintColor.a', [key(0, 0), key(T0, 0), ...alpha.map(([t, a]) => key(t, a))], { customType: 22 });
      // (DUST_CURVE's segments, each key's tangents its segments' slopes, so the clip runs them straight)
      const ts = DUST_CURVE.map(([f]) => DS + f * (DE - DS)), sl = DUST_CURVE.slice(1).map(([, a], j) => (a - DUST_CURVE[j][1]) / (ts[j + 1] - ts[j]));
      const keys = [key(0, -lag), ...DUST_CURVE.map(([, a], j) => [ts[j], a - lag, sl[j - 1] ?? 0, sl[j] ?? 0])];
      if (lag > 0) { const s = sl[sl.length - 1], e = keys[keys.length - 1]; e[3] = s; keys.push([DE + lag / s, 1, s, 0]); }
      ccv(id, `static_offset/crest/${name}`, 'MeshRenderer', 'material._Amount', keys, { customType: 22 });
    };
    // (an added bloom of the same texture, 0.3 as it ignites then 0.08, washed the sand white round it: left out)
    body('crest_body', false, [[T0 + CREST_SNAP, 0.5]], 0);
    // the hot rim on the breaking edge (the user, 2026-11-29: "and give the idea where breaking edges have the glow as
    // well, i want to see"): the crest and the same dust, ADDED in hot gold-orange (RIM_GLOW ×2 by the shader) UNDER
    // the body, its `_Amount` RIM_LAG behind the body's — at every moment it still holds the grains the body lost an
    // instant ago, and the body covers it everywhere else, so a fringe of light hugs the edge being eaten and trails
    // it. Dark (alpha 0) until the dissolve starts, gone the moment its own amount reaches 1. Its shape is the crest's
    // sharp alpha (CREST_TEX, `sharp`), not the glow: under the glow's soft outer halo the glow's own halo added gold
    // all round the outline for the whole dissolve (a second halo, not an edge).
    {
      // (DUST_CURVE's last slope, as body() runs the lag on)
      const n = DUST_CURVE.length, [f0, a0] = DUST_CURVE[n - 2], [f1, a1] = DUST_CURVE[n - 1];
      const rimEnd = DE + RIM_LAG * ((f1 - f0) * (DE - DS)) / (a1 - a0);
      body('crest_rim', true, [[DS, 0], [DS + 0.04, RIM_ALPHA], [rimEnd - 0.02, RIM_ALPHA], [rimEnd, 0]], -1, { lag: RIM_LAG, tint: RIM_GLOW, border: RIM_BORDER, sharp: true });
    }
    // particles from the template's chips emitter, cleared of its own motion, added, one texture and tint
    const tspark = tpl.nodes.find((n) => n.name === 'lizi' && n.particleSystem);
    const emitter = (tex, tint) => {
      const { ps, psr } = system(tspark);
      for (const m of ['UVModule', 'NoiseModule', 'ForceModule', 'VelocityModule', 'ClampVelocityModule', 'RotationModule']) delete ps[m];
      for (const mi of psr.materials) if (mi != null && materials[mi].textures?._MainTex) {
        Object.assign(materials[mi], { shader: 'Torappu/Particles/Additive', colors: { ...materials[mi].colors, _TintColor: tint } });
        materials[mi].textures._MainTex.tex = tex; textures.add(tex);
        for (const pass of materials[mi].passes || []) pass.blend = ADD;
      }
      ps.InitialModule.gravityModifier = 0;
      ps.lengthInSec = Math.max(ps.lengthInSec || 1, DE + 0.2);   // (a burst past its emitter's length never fires)
      const burst = ([t, n, more]) => ({ time: t, countCurve: { min: n, max: n + more }, cycleCount: 1, repeatInterval: 0.01, probability: 1 });
      return { ps, psr, burst };
    };
    if (tspark) {
      // the motes: the body as it is eaten (crestMoteMeshes' bins — diagonal bands with the sweep —: one emitter each,
      // bursting as `_Amount` — linear from 0 at DS to 1 at DE along DUST_CURVE — passes the bin's thresholds; a texel
      // goes over the DUST_BORDER below its threshold, so the bursts sit half a border early, at a sixth, a half and five
      // sixths of the bin), from the points of that bin in the card's own space; the node sits on the crest card, so they
      // start where the body is, and only the shape takes its scale (`scalingMode` 2, render/vfx/psys.js). Each starts as
      // a piece of it — at rest, warm white, a grain's size (blobTex, the soft round glow) — then the wind takes it:
      // velocity over lifetime in world space (render/vfx/psys.js VelocityModule: not accumulated, a random between two
      // curves per axis), already moving with the wind in its first frame (the user, 2026-11-29: "the mote hovers in
      // place first, and then it remembers that it should get blown away. I want the blown away and dissolving happening
      // at the same time" — it used to rest for its first tenth): to screen-right (+x) from 0.4 of MOTE_WIND tiles/s,
      // gusting to the full ±30 %, its up-the-screen part (the card's up: (0, cos 30°, −½) per tile) small at first —
      // about 11° over level — and growing over its last ~40 % to about 50° (MOTE_LIFT, earlier or later by the two
      // curves); a little noise flutter (NoiseModule); it cools white → gold → orange, shrinks and fades. About 1.3 tiles
      // of travel. Each burst MOTE_LEAD before its grains finish going, so the piece is seen sliding off as it fades.
      // 0.1 of a bin's points a burst (about 550 motes of 1830 points); lives cut so the last are gone 0.45 s after the body.
      const MOTE_WIND = 2.5, MOTE_LIFT = MOTE_WIND * Math.tan((50 * Math.PI) / 180), MOTE_LEAD = 0.035;
      const ck = (pts, k = 1) => pts.map(([t, v]) => [t, v * k, 0, 0]);
      const RIGHT = [[0, 0.4], [0.35, 0.8], [1, 1]], LIFT_LATE = [[0, 0], [0.6, 0.12], [1, 1]], LIFT_EARLY = [[0, 0], [0.45, 0.2], [1, 1]];
      // the time `_Amount` reaches a (DUST_CURVE inverted)
      const amountAt = (a) => {
        const x = Math.min(1, Math.max(0, a));
        for (let j = 1; j < DUST_CURVE.length; j++) {
          const [f0, a0] = DUST_CURVE[j - 1], [f1, a1] = DUST_CURVE[j];
          if (x <= a1) return DS + (f0 + ((x - a0) / (a1 - a0)) * (f1 - f0)) * (DE - DS);
        }
        return DE;
      };
      crestMoteMeshes().forEach((b, i) => {
        if (!b.count) return;
        const em = emitter(blobTex, [0.5, 0.5, 0.5, 1]);
        const times = [1 / 6, 0.5, 5 / 6].map((f) => Math.max(DS, amountAt(b.lo + (b.hi - b.lo) * f) - MOTE_LEAD));
        const n = Math.max(1, Math.round(b.count * 0.1)), life = Math.max(0.35, Math.min(0.85, DE + 0.45 - times[2]));
        Object.assign(em.ps, { moveWithTransform: 1, scalingMode: 2 });
        Object.assign(em.ps.InitialModule, { startColor: { min: [1, 0.93, 0.75, 1], max: [1, 0.98, 0.9, 1] }, startSize: { min: 0.03, max: 0.05 },
          startSpeed: 0, startLifetime: { min: Math.min(life, 0.5), max: life }, maxNumParticles: 3 * n + 8 });
        em.ps.EmissionModule = { ...em.ps.EmissionModule, rateOverTime: 0, m_Bursts: times.map((t) => em.burst([t, n, 1])) };
        em.ps.ShapeModule = { ...em.ps.ShapeModule, enabled: true, type: 6, typeName: 'mesh', placementMode: 0, m_Mesh: { mesh: CREST_MOTES + i },
          m_Position: [0, 0, 0], m_Rotation: [0, 0, 0], m_Scale: [1, 1, 1], randomDirectionAmount: 0, sphericalDirectionAmount: 0, m_MeshNormalOffset: 0 };
        em.ps.VelocityModule = { enabled: true, inWorldSpace: true, speedModifier: 1, radial: 0,
          orbitalX: 0, orbitalY: 0, orbitalZ: 0, orbitalOffsetX: 0, orbitalOffsetY: 0, orbitalOffsetZ: 0,
          x: { minCurve: ck(RIGHT, 0.7), maxCurve: ck(RIGHT, 1.3), scalar: MOTE_WIND },
          y: { minCurve: ck(LIFT_LATE), maxCurve: ck(LIFT_EARLY), scalar: MOTE_LIFT * Math.cos(Math.PI / 6) },
          z: { minCurve: ck(LIFT_LATE), maxCurve: ck(LIFT_EARLY), scalar: -MOTE_LIFT * 0.5 } };
        em.ps.NoiseModule = { enabled: true, strength: 0.25, frequency: 3, scrollSpeed: 0.5, damping: true, octaves: 1, positionAmount: 1, separateAxes: false };
        const eg = em.ps.ColorModule?.gradient?.gradient;
        if (eg) { eg.color = [[0, 1, 1, 1], [0.5, 1, 0.8, 0.35], [1, 1, 0.5, 0.12]]; eg.alpha = [[0, 1], [0.5, 1], [1, 0]]; }
        if (em.ps.SizeModule) em.ps.SizeModule = { ...em.ps.SizeModule, curve: { scalar: 1, curve: [[0, 1, 0, 0], [0.5, 1, 0, 0], [1, 0.2, 0, 0]] }, separateAxes: false };
        em.psr.m_SortingOrder = CREST_ORDER + 2;
        add(node(nodes.length, `crest_motes_${i}`, cid, { particleSystem: em.ps, particleSystemRenderer: em.psr }));
      });
      // the speed lines: his fall's own [src: official stmkgt_skill_02_end_01 node 10 `spark_add_01 (1)`: Additive
      // `star_109-99922b0b`, _TintColor (0.5, 0.5, 0.5, 0.834); renderer m_RenderMode 1 (stretched billboard),
      // m_LengthScale 1.5, m_VelocityScale 0, m_CameraVelocityScale 0, m_Pivot (0, 0.24, 0), m_MaxParticleSize 0.5;
      // startColor (1, 0.96, 0.93), its colour gradient and its SizeModule (x 0.2, y 0.78 separate axes)], shot UP the
      // screen all the crest's life, from its ignition to the end of its dissolve: a line every 0.1 s on each side
      // (about 20 a second), from two bands on the emblem's sides (the crest's own space: each LINE_BAND[1] of its width
      // wide, its middle LINE_BAND[0] out — 0.26 to 0.62 of its width from its middle, 1.24 × its width in all: about a
      // third of the lines over the emblem's outer parts, the rest along and just outside its left and right edges —,
      // from 0.13 of its height below its foot to 0.2 above its top; the user, 2026-11-29: "The speed lines are good,
      // but I would prefer if they are closer to the crest, having some going over the crest is fine, but currently
      // it's spreading out too much. Don't clump everything tightly together though, you're almost there". Was: 0.5
      // wide, 0.6 out, 1.7 × its width in all). Each node sits on the crest card turned −90° about x (its +z, a box's direction, the
      // card's up: up the screen), so the bands rise with it; the lines live in the world. More noticeable than the
      // first, dissolve-only take (sizes 0.3–0.75, life 0.15–0.3, tint 0.5, the official orange-cooling gradient):
      // longer (size 0.5–1.2: 0.6–1.4 tiles), brighter (tint 0.6, white-gold, full alpha mid-life), a little narrower
      // per length (x 0.14)
      const LINE_BAND = [0.44, 0.36];
      const lines = (side) => {
        const sl = emitter('star_109-99922b0b', [0.6, 0.6, 0.6, 1]);
        Object.assign(sl.ps, { moveWithTransform: 1, scalingMode: 2 });
        Object.assign(sl.psr, { m_RenderMode: 1, renderMode: 'stretch', m_LengthScale: 1.5, m_VelocityScale: 0, m_CameraVelocityScale: 0, m_Pivot: [0, 0.24, 0],
          m_MaxParticleSize: 0.5, m_RenderAlignment: 0, renderAlignment: 'view' });
        Object.assign(sl.ps.InitialModule, { startColor: [1, 0.97, 0.9, 1], startSize: { min: 0.5, max: 1.2 }, startSpeed: { min: 2.5, max: 5 },
          startLifetime: { min: 0.18, max: 0.35 }, startRotation: 1.5708, maxNumParticles: 16 });
        // (each band stops as the front reaches its side of the crest — crestSideReached, at the
        // `_Amount` time of that threshold —, so no line rises where the crest is already gone)
        const start = T0 + (side > 0 ? 0.05 : 0), stop = amountAt(crestSideReached(side)), times = [];
        for (let t = start; t <= stop; t += 0.1) times.push(t);
        sl.ps.EmissionModule = { ...sl.ps.EmissionModule, rateOverTime: 0, m_Bursts: times.map((t) => sl.burst([t, 1, 0])) };
        sl.ps.ShapeModule = { ...sl.ps.ShapeModule, enabled: true, type: 5, typeName: 'box', m_Position: [0, 0, 0], m_Rotation: [0, 0, 0],
          m_Scale: [LINE_BAND[1], 0.2, 1.33], boxThickness: [0, 0, 0], randomDirectionAmount: 0, sphericalDirectionAmount: 0 };
        const sg = sl.ps.ColorModule?.gradient?.gradient;
        if (sg) { sg.color = [[0, 1, 0.98, 0.9], [1, 1, 0.82, 0.5]]; sg.alpha = [[0, 0], [0.15, 1], [0.6, 1], [1, 0]]; }
        sl.ps.SizeModule = { ...sl.ps.SizeModule, enabled: true, separateAxes: true,
          curve: { scalar: 0.14, curve: [[0, 0, 0, 5.55455], [0.175282, 0.973612, 5.55455, -1.33294], [0.5779, 0.436946, -1.33294, 1.55875], [0.759489, 0.719999, 1.55875, -2.99362], [1, 0, -2.99362, 1]] },
          y: { scalar: 1, curve: [[0, 0.777143, 0, 0], [1, 0.780001, 0, 0]] }, z: { scalar: 1, curve: [[0, 1, 0, 0], [1, 1, 0, 0]] } };
        sl.psr.m_SortingOrder = CREST_ORDER + 3;
        add(node(nodes.length, `crest_lines_${side > 0 ? 'r' : 'l'}`, cid, { pos: [side * LINE_BAND[0], 0.53, 0], rot: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2], particleSystem: sl.ps, particleSystemRenderer: sl.psr }));
      };
      lines(-1); lines(1);
    }
  }

  // the crater's rim over the units (RIM_MESH; under the rocks, order 3 < 4): in with the crater, held, faded with it.
  // Off in every variant now (`rim`): the crown is the rim, and the artillery's grey cobbles over the units' feet did
  // not belong with its sandstone
  if (V.rim) textures.add(CRATER);
  const rim = !V.rim ? -1 : add(node(nodes.length, 'rim', so, { meshFilter: RIM_MESH,
    meshRenderer: { m_Enabled: true, m_SortingLayerID: 0, m_SortingLayer: 0, m_SortingOrder: 3, materials: [mat({
      name: 'rim', shader: 'Torappu/Particles/AlphaBlend', passes: [{ blend: ['SrcAlpha', 'OneMinusSrcAlpha', 'Zero', 'OneMinusSrcAlpha'], blendOp: 'Add', zTest: 'Disabled', zWrite: false, cull: 'Off', colorMask: 15 }],
      queue: 'Transparent', keywords: [], floats: { _MainTexChannel: 0 }, colors: { _TintColor: [...RIM_TINT] }, textures: { _MainTex: { tex: CRATER, st: [1, 1, 0, 0] } } })] } }));
  if (V.rim) curves.push({ node: rim, path: 'static_offset/rim', type: 'MeshRenderer', property: 'material._TintColor.a', customType: 22,
    keys: CHUNK_FADE.map(([f, a]) => key(f * CHUNK_LIFE, a * 0.9)) });
  if (V.rim) for (const ax of ['x', 'y']) curves.push({ node: rim, path: 'static_offset/rim', type: 'Transform', property: `localScale.${ax}`, keys: [key(0, 0.6), key(0.12, 1)] });

  // the cracks running out past the crater (a flat quad; the clip grows it in, holds it and fades it out)
  if (V.cracks) {
    textures.add(CRACKS);
    const cracks = add(node(nodes.length, 'cracks', so, { scale: [LANDING_R * 2.6, LANDING_R * 2.6, 1], meshFilter: 'builtin:Quad',
      meshRenderer: { m_Enabled: true, m_SortingLayerID: 0, m_SortingLayer: 0, m_SortingOrder: -7, materials: [mat({
        name: 'cracks', shader: 'Torappu/Particles/AlphaBlend', passes: [{ blend: ['SrcAlpha', 'OneMinusSrcAlpha', 'Zero', 'OneMinusSrcAlpha'], blendOp: 'Add', zTest: 'Disabled', zWrite: false, cull: 'Off', colorMask: 15 }],
        queue: 'Transparent', keywords: [], floats: { _MainTexChannel: 0 }, colors: { _TintColor: [0.06, 0.06, 0.08, 1] }, textures: { _MainTex: { tex: CRACKS, st: [1, 1, 0, 0] } } })] } }));
    const s = nodes[cracks].scale[0];
    curves.push({ node: cracks, path: 'static_offset/cracks', type: 'MeshRenderer', property: 'material._TintColor.a', customType: 22, keys: [key(0, 0), key(0.05, 0.75), key(LEN - 0.7, 0.75), key(LEN, 0)] });
    for (const ax of ['x', 'y']) curves.push({ node: cracks, path: 'static_offset/cracks', type: 'Transform', property: `localScale.${ax}`, keys: [key(0, s * 0.5), key(0.14, s)] });
  }

  // the steam column: the template's dust turned white and sent up (up is −z here: the node turned 180° about x)
  const dust = tpl.nodes.find((n) => n.name === 'yanchen' && n.particleSystem);
  if (V.steam && dust) {
    const { ps, psr } = system(dust);
    psr.m_SortingOrder = 8;
    Object.assign(ps.InitialModule, { startSize: { min: 1.0, max: 1.8 }, startSpeed: { min: 3, max: 6 }, startLifetime: { min: 0.8, max: 1.5 }, startColor: [0.95, 0.95, 0.95, 0.7], maxNumParticles: 40 });
    ps.EmissionModule.m_Bursts = [{ time: 0, countCurve: { min: 12, max: 16 }, cycleCount: 1, repeatInterval: 0.01, probability: 1 },
      { time: 0.12, countCurve: { min: 6, max: 9 }, cycleCount: 1, repeatInterval: 0.01, probability: 1 }];
    if (ps.ShapeModule) Object.assign(ps.ShapeModule, { enabled: true, type: 4, angle: 22, radius: { value: 0.5, mode: 0, spread: 0, speed: 1 } });
    // white all its life (the dust it comes from darkens as it goes)
    const g = ps.ColorModule?.gradient?.gradient;
    if (g) g.color = [[0, 1, 1, 1], [1, 0.92, 0.92, 0.92]];
    add(node(nodes.length, 'steam', so, { rot: [-1, 0, 0, 0], particleSystem: ps, particleSystemRenderer: psr }));
  }

  // (the crest alone: over once its last motes are, 0.45 s after its dissolve ends)
  const len = ground ? LEN : crestTimes().DE + 0.5;
  return {
    format: 'fx-prefab', version: 1, key: K, bundle: '(fork) render/steamKnightLanding.js', root: 0, nodes, materials,
    clips: [{ name: `${K}_animation`, legacy: false, sampleRate: 30, wrapMode: 0, length: len, events: [], curves }],
    textures: [...textures], meshes: Object.keys(landingMeshes(v)), refs: [], stats: { duration: len },
  };
}

/** A w × w field blurred by about a Gaussian of `sigma` px: three box passes each way (σ² = (width² − 1) / 4). */
function blurField(src, w, sigma) {
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2)), n = 2 * r + 1;
  let a = Float32Array.from(src), b = new Float32Array(src.length);
  const inv = 1 / n;
  for (let pass = 0; pass < 6; pass++) {
    // (even passes along the rows, odd ones down the columns: a line's start and its step)
    const step = pass % 2 ? w : 1, next = pass % 2 ? 1 : w;
    for (let line = 0, o = 0; line < w; line++, o += next) {
      let s = 0;
      for (let i = 0; i <= r && i < w; i++) s += a[o + i * step];
      for (let i = 0; i < w; i++) {
        b[o + i * step] = s * inv;
        if (i - r >= 0) s -= a[o + (i - r) * step];
        if (i + r + 1 < w) s += a[o + (i + r + 1) * step];
      }
    }
    [a, b] = [b, a];
  }
  return a;
}
const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
// (the pixel builds are generators that yield between their heavy steps — each blur some 30–60 ms —, so a maker can
// hand the frame back between them; the plain functions run them through)
const runSteps = (gen) => { let r = gen.next(); while (!r.done) r = gen.next(); return r.value; };
const runStepsAsync = async (gen) => {
  let r = gen.next();
  while (!r.done) { await new Promise((ok) => setTimeout(ok, 0)); r = gen.next(); }
  return r.value;
};

/**
 * The crest glow's pixels: `alpha` (GLOW_PX², 0…1, any row order — kept) padded to GLOW_N². Coverage = the SHARP alpha
 * or the outside glow (GLOW_OUT: its blurs, weights and gain, at most 0.72), whichever is more — the shape keeps its
 * crisp edge and every inner detail, and is not a cut-out on nothing. Colour = one function of the heat h (the alpha
 * blurred by GLOW_HEAT: ½ on an edge) across the edge, so nothing jumps there: gold-orange (1, 0.6, 0.12) far out →
 * yellow (1, 0.85, 0.3) by the edge (h 0.08–0.5) → warm white (1, 0.97, 0.86) only deep in the wide strokes (h
 * 0.62–0.95): thin strokes and fine details stay yellow-gold. Straight (unpremultiplied) RGBA.
 */
export const crestGlowPixels = (alpha) => runSteps(glowSteps(alpha));
function* glowSteps(alpha) {
  const S = GLOW_PX, P = GLOW_PAD, N = GLOW_N, pad = new Float32Array(N * N);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) pad[(y + P) * N + x + P] = alpha[y * S + x];
  const heat = blurField(pad, N, GLOW_HEAT * S);
  yield;
  const o = [];
  for (const s of GLOW_OUT.sigmas) { o.push(blurField(pad, N, s * S)); yield; }
  const out = new Uint8ClampedArray(N * N * 4);
  const [w0, w1] = GLOW_OUT.weights, g = GLOW_OUT.gain;
  for (let i = 0; i < N * N; i++) {
    const h = heat[i], glow = Math.min(0.72, g * (w0 * o[0][i] + w1 * o[1][i]));
    // orange (1, 0.6, 0.12) → yellow (1, 0.85, 0.3) → white (1, 0.97, 0.86), red always 1
    const t1 = smooth(0.08, 0.5, h), t2 = smooth(0.62, 0.95, h);
    const gr = 0.6 + 0.25 * t1, bl = 0.12 + 0.18 * t1;
    out[i * 4] = 255; out[i * 4 + 1] = (gr + (0.97 - gr) * t2) * 255; out[i * 4 + 2] = (bl + (0.86 - bl) * t2) * 255;
    out[i * 4 + 3] = (pad[i] > glow ? pad[i] : glow) * 255;
  }
  return out;
}

// the dust noise: value noise (the cell corners' seeded randoms blended smoothly across the cell — one random per
// square cell drew a hard checker of square pixels)
const dustHash = (x, y, s) => { let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const dustNoise = (x, y, cell, s) => {
  const gx = x / cell, gy = y / cell, ix = Math.floor(gx), iy = Math.floor(gy), fx = smooth(0, 1, gx - ix), fy = smooth(0, 1, gy - iy);
  const top = dustHash(ix, iy, s) + (dustHash(ix + 1, iy, s) - dustHash(ix, iy, s)) * fx;
  const bot = dustHash(ix, iy + 1, s) + (dustHash(ix + 1, iy + 1, s) - dustHash(ix, iy + 1, s)) * fx;
  return top + (bot - top) * fy;
};
// The dissolve's front (the user, 2026-11-29: "The direction of the dissolving looks like it's a straight line sweeping
// over the crest, but I want it to be more...elegant than just a straight line like this, cause too much of the crest
// is dissolving uniformly"; on the sketches, "give me a preview for B, and A+B", then "let's keep B."): a curling burn
// from the top-right corner, a scalloped edge spreading from the tip and curling as it goes, plus DUST_NOISE of fine
// grain (u 0 → 1 left to right, v 0 → 1 top to bottom over the emblem's own box from CREST_MASK). Its distance from the
// corner weighs the sideways part by BURN_K (the user, 2026-11-29: "But the curling burn should burn downwards more.
// Like currently the direction is too horizontal."): r = hypot(K (1 − u), v) / hypot(K, 1), 0 at the tip, 1 at the
// bottom-left corner, so the front runs down the emblem, its right side ahead of its left; the curl BURN_CURL[0] ·
// sin(BURN_CURL[1] θ + BURN_CURL[2] r), θ = atan2(v, 1 − u) (the unweighted angle, so the scallops stay spread along
// the flatter front). Then ranked over the mask's cells (equal area: the share of the crest gone grows steadily with
// `_Amount`) into DUST_RANGE. Was: K 1 (as far sideways as down), the curl 0.15 · sin(3.2 θ + 5 r). Tried and dropped
// (the same day): that burn frayed by streamer noise stretched along the wind — its streaks read as scratches. (With
// K 0.45 the old curl's 0.15 at 3.2 θ — or 0.12 at 5 θ — bulged the front's right half behind its middle: now smaller,
// its phase running faster with r, so the scallops curl down with the front.)
// K 0.45 with a 0.07 curl was then nearly a level line coming down (its right side 0.2 of the height ahead at most):
// K 0.7 keeps the lean from the top-right tip readable — the right side about 0.4 ahead — while still going mostly down.
const BURN_K = 0.7, BURN_CURL = [0.09, 4, 8];
// the emblem's box in the crest's box (0…1, x right, y down), from CREST_MASK's cells
let emblemBox = null;
const maskCells = () => {
  const C = CREST_MASK.length, out = [];
  CREST_MASK.forEach((row, cy) => {
    const bits = BigInt('0x' + row).toString(2).padStart(C, '0');
    for (let cx = 0; cx < C; cx++) if (bits[cx] === '1') out.push([(cx + 0.5) / C, (cy + 0.5) / C]);
  });
  return out;
};
const box = () => {
  if (emblemBox) return emblemBox;
  const C = CREST_MASK.length, cells = maskCells(), xs = cells.map((c) => c[0]), ys = cells.map((c) => c[1]);
  emblemBox = [Math.min(...xs) - 0.5 / C, Math.min(...ys) - 0.5 / C, Math.max(...xs) + 0.5 / C, Math.max(...ys) + 0.5 / C];
  return emblemBox;
};
/** The raw front field at a point of the crest's box (bx right, by down, 0…1). */
function frontField(bx, by) {
  const [x0, y0, x1, y1] = box(), u = (bx - x0) / (x1 - x0), v = (by - y0) / (y1 - y0);
  const px = bx * GLOW_PX + GLOW_PAD, py = (1 - by) * GLOW_PX + GLOW_PAD;   // texel (rows bottom first)
  const grain = Math.min(1, Math.max(0, (0.6 * dustNoise(px, py, 4, 1) + 0.4 * dustNoise(px, py, 8, 2) - 0.5) * 1.6 + 0.5));
  const r = Math.hypot(BURN_K * (1 - u), v) / Math.hypot(BURN_K, 1), th = Math.atan2(v, 1 - u);
  const burn = r + BURN_CURL[0] * Math.sin(BURN_CURL[1] * th + BURN_CURL[2] * r);
  return (1 - DUST_NOISE) * burn + DUST_NOISE * grain;
}
// the field's values over the mask's cells, sorted: its rank table
let rankTable = null;
const rankOf = (f) => {
  const t = rankTable ??= maskCells().map(([bx, by]) => frontField(bx, by)).sort((p, q) => p - q);
  if (f <= t[0]) return 0;
  if (f >= t[t.length - 1]) return 1;
  let lo = 0, hi = t.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= f) lo = m; else hi = m; }
  return (lo + (f - t[lo]) / Math.max(1e-9, t[hi] - t[lo])) / (t.length - 1);
};
/**
 * The dust threshold at texel (x, y) of the GLOW_N² noise, y counted from the bottom row (v = 0: the card's foot): the
 * front's field there, ranked over the crest (rankOf), in DUST_RANGE. The motes (crestMoteMeshes) read the same
 * function, so they leave where and when the body goes.
 */
export function dustAt(x, y) {
  const bx = (x - GLOW_PAD) / GLOW_PX, by = 1 - (y - GLOW_PAD) / GLOW_PX;
  return DUST_RANGE[0] + (DUST_RANGE[1] - DUST_RANGE[0]) * rankOf(frontField(bx, by));
}

/**
 * The dust noise's pixels (GLOW_N², rows bottom first): dustAt in every channel; with `alpha` (the crest's, GLOW_PX², rows
 * bottom first) the glow outside the shape (its coverage blurred by 0.6 %) going up to DUST_AHEAD before the body.
 */
export const crestDustPixels = (alpha = null) => runSteps(dustSteps(alpha));
function* dustSteps(alpha) {
  const N = GLOW_N, P = GLOW_PAD, out = new Uint8ClampedArray(N * N * 4);
  let cov = null;
  if (alpha) {
    const pad = new Float32Array(N * N);
    for (let y = 0; y < GLOW_PX; y++) for (let x = 0; x < GLOW_PX; x++) pad[(y + P) * N + x + P] = alpha[y * GLOW_PX + x];
    cov = blurField(pad, N, 0.006 * GLOW_PX);
    yield;
  }
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4, c = cov ? Math.min(1, cov[y * N + x] * 2) : 1;
      const d = Math.max(DUST_BORDER + 0.02, dustAt(x, y) - DUST_AHEAD * (1 - c));
      out[i] = out[i + 1] = out[i + 2] = d * 255; out[i + 3] = 255;
    }
    if (y % 128 === 127) yield;
  }
  return out;
}

/** A canvas maker: OffscreenCanvas, else a document canvas, else null (node). */
const newCanvas = (w, h) => (typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h)
  : typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width: w, height: h }) : null);
/**
 * Straight RGBA as a texture record. An ImageBitmap from the ImageData keeps low-alpha colours (a 2D canvas would
 * premultiply them away); WebGL ignores FLIP_Y for an ImageBitmap, so rows already bottom first say `flipped`.
 */
async function pixelTexture(px, N, bottomFirst) {
  const info = { wrapU: 'clamp', wrapV: 'clamp', filter: 'bilinear', mips: 1 };
  if (typeof ImageData !== 'function') return null;
  const data = new ImageData(px, N, N);
  if (typeof createImageBitmap === 'function') {
    const image = await createImageBitmap(data, { premultiplyAlpha: 'none', colorSpaceConversion: 'none', imageOrientation: bottomFirst ? 'none' : 'flipY' });
    return { image, flipped: true, info };
  }
  const cv = newCanvas(N, N), ctx = cv?.getContext('2d');
  if (!ctx) return null;
  ctx.putImageData(data, 0, 0);
  return { image: cv, flipped: bottomFirst, info };
}

/** CREST_TEX decoded afresh at GLOW_PX: its alpha, rows bottom first (a source not flipped for GL is turned). */
async function crestAlpha(lib) {
  const S = GLOW_PX, cv = newCanvas(S, S), ctx = cv?.getContext('2d', { willReadFrequently: true });
  if (!ctx || !lib?.decodeTexture) return null;
  const src = await lib.decodeTexture(CREST_TEX);
  if (!src?.image) return null;
  ctx.drawImage(src.image, 0, 0, S, S);
  src.image.close?.();
  const rgba = ctx.getImageData(0, 0, S, S).data, alpha = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) alpha[y * S + x] = rgba[((src.flipped ? y : S - 1 - y) * S + x) * 4 + 3] / 255;
  return alpha;
}
/** CREST_GLOW's maker (render/vfx/library.js registerTexture): crestGlowPixels of the crest's alpha. */
export async function makeCrestGlow(lib) {
  const alpha = await crestAlpha(lib);
  return alpha ? pixelTexture(await runStepsAsync(glowSteps(alpha)), GLOW_N, true) : null;
}
/** CREST_DUST's maker: crestDustPixels, its halo thinned by the crest's alpha (plain noise without it). */
export async function makeCrestDust(lib) {
  return pixelTexture(await runStepsAsync(dustSteps(await crestAlpha(lib).catch(() => null))), GLOW_N, true);
}

/**
 * The motes' emission points, by dissolve threshold: two seeded points in each of CREST_MASK's cells, in the crest
 * card's space (x across −½…½, h up 0…1: cardMesh), each given the dust threshold of the texel under it (the body's card
 * is GLOW_N / GLOW_PX larger about the crest's middle: u = x / k + ½, v = (h + (k − 1) / 2) / k; the texture's rows are
 * bottom first, as v), and sorted into MOTE_BINS bins over DUST_RANGE: [{ mesh, lo, hi, count }]; `.side`
 * (−1 / 1) the thresholds of the points in the crest's outer third on that side, sorted (crestSideReached).
 */
let moteBins = null;
export function crestMoteMeshes() {
  if (moteBins) return moteBins;
  const C = CREST_MASK.length, k = GLOW_N / GLOW_PX, [R0, R1] = DUST_RANGE;
  const bins = Array.from({ length: MOTE_BINS }, () => ({ P: [], Nm: [] })), side = { [-1]: [], 1: [] };
  let seed = 12345;
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };
  CREST_MASK.forEach((row, cy) => {
    const bits = BigInt('0x' + row).toString(2).padStart(C, '0');
    for (let cx = 0; cx < C; cx++) {
      if (bits[cx] !== '1') continue;
      for (let j = 0; j < 2; j++) {
        const x = (cx + rnd()) / C - 0.5, h = 1 - (cy + rnd()) / C;
        const u = x / k + 0.5, v = (h + (k - 1) / 2) / k, d = dustAt(u * GLOW_N - 0.5, v * GLOW_N - 0.5);
        const b = bins[Math.min(MOTE_BINS - 1, Math.max(0, Math.floor(((d - R0) / (R1 - R0)) * MOTE_BINS)))];
        b.P.push(x, h, -CARD_TIP * h); b.Nm.push(0, 1, 0);
        if (Math.abs(x) > 0.2) side[Math.sign(x)].push(d);
      }
    }
  });
  const out = bins.map((b, i) => ({ lo: R0 + ((R1 - R0) * i) / MOTE_BINS, hi: R0 + ((R1 - R0) * (i + 1)) / MOTE_BINS, count: b.P.length / 3,
    mesh: { positions: b.P, normals: b.Nm, uv0: new Array((b.P.length / 3) * 2).fill(0), submeshes: [[]] } }));
  out.side = { [-1]: side[-1].sort((p, q) => p - q), 1: side[1].sort((p, q) => p - q) };
  moteBins = out;
  return out;
}
/** The threshold by which the front has eaten a quarter of the crest's outer third on `side` (−1 left, 1 right). */
const crestSideReached = (side) => { const t = crestMoteMeshes().side[side]; return t.length ? t[Math.floor(t.length * 0.25)] : DUST_RANGE[1]; };

let pending = null;
/** Build and register every variant in the effect library (once); false without the template or the library. */
export function registerLanding(lib) {
  if (!lib?.register || !lib.descriptor) return Promise.resolve(false);
  // (the variants' grades, and the crest: grade 'crest', CREST_KEY)
  const all = [...LANDING_VARIANTS.flatMap((v) => LANDING_GRADES.map((g) => [v, g, landingKey(v, g)])), ['a', 'crest', CREST_KEY]];
  if (all.every(([, , k]) => lib.has?.(k))) return Promise.resolve(true);
  if (pending) return pending;
  pending = lib.descriptor(TEMPLATE).then((tpl) => {
    if (!tpl?.nodes) return false;
    lib.registerTexture?.(CREST_GLOW, makeCrestGlow);
    lib.registerTexture?.(CREST_DUST, makeCrestDust);
    for (const [v, g, k] of all) lib.register(k, buildLanding(tpl, v, g), landingMeshes(v));
    lib.preload?.(all.map(([, , k]) => k)).catch(() => {});
    return true;
  }).catch(() => false).finally(() => { pending = null; });
  return pending;
}
