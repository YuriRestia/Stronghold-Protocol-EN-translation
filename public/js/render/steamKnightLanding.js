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
//   registerLanding(lib) → Promise<boolean>   builds every variant once (needs TEMPLATE)
//   landingKey(v)                             the effect key of variant v ('a' when unknown)

import { OFFICIAL } from './projection.js';

export const LANDING_R = 1.68;             // [src: Dev 87's piece 6: a reward touchdown's r = 1.5 × his reach, 1.68 tiles]
export const LANDING_VARIANTS = Object.freeze(['a', 'b', 'c']);
export const landingKey = (v) => `sk_landing_${LANDING_VARIANTS.includes(v) ? v : 'a'}`;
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
const CHUNK_LIFE = 1.35;                    // s the crown and the crater stay
const FEATHER = 0.035;                      // tiles: a plate's outline fades out over this (a painted sprite's soft edge, not a cut-out)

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
    const G = V.map(([x, y, s, t]) => [c[0] + (x - c[0]) * 0.94, c[1] + (y - c[1]) * 0.94, s, t]);      // a gap to its neighbours
    const seen = (L) => G.map(([x, y, s, t]) => [x, -y * C30 - (L * (s - pivot) + roll * (t - 0.5)) * HZ]);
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
    G.forEach(([, , s], i) => V3.push([...P[i], FACE.map((f) => f * k * (0.74 + 0.3 * s))]));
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
        slab([[...inner[k], 0, 0], [...om, 1, 0.5], [...outer[k], 1, 0]], L(), pivot, jit(0.1), th, tone, (a0 + am) / 2, ...blown((a0 + am) / 2));
        slab([[...inner[k], 0, 0], [...inner[j], 0, 1], [...outer[j], 1, 1], [...om, 1, 0.5]], L(), pivot, jit(0.1), th, tone, (am + a1) / 2, ...blown((am + a1) / 2));
      } else slab([[...inner[k], 0, 0], [...inner[j], 0, 1], [...outer[j], 1, 1], [...om, 1, 0.5], [...outer[k], 1, 0]], L(), pivot, jit(0.1), th, tone, am, ...blown(am));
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
/** A variant's crown (crownPieces of its seed), made once. */
const crowns = new Map();
export function crown(v) {
  if (!crowns.has(v)) crowns.set(v, crownPieces(SEEDS[v] ?? SEEDS.a));
  return crowns.get(v);
}
/** A piece's mesh key: a plate's own, a rock's or chip's by its frame. */
const meshKey = (v, p, k) => (p.kind === 'slab' ? `${CARD}${v}_${k}` : `${CARD}${p.kind}${p.frame}`);
/** Every mesh of ours a variant's landing uses, by key: the crater's rim, its plates, a card per rock and chip frame. */
export function landingMeshes(v) {
  const m = { [RIM_MESH]: rimMesh() };
  ROCK_BOX.forEach((uv, i) => { m[`${CARD}rock${i}`] = cardMesh(uv); });
  crown(v).forEach((p, k) => { if (p.kind === 'slab') m[meshKey(v, p, k)] = p.mesh; });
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
const FADE = { 'darkglow (1)': 0.55, yanchen: 0.5 };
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
export function buildLanding(tpl, v = 'a') {
  const V = VARIANTS[v] || VARIANTS.a, K = landingKey(v);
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
  const pe = { ...tpe, fields: { ...tpe.fields, _delayToPlay: 0, _isLoop: 0, _maxLifetime: -1, _inactiveOnFinish: [], _subFXDelayConfigs: [] } };
  const root = add(node(0, K, null, { behaviours: [pe], animator: { controller: K, clips: [0], default: 0, enabled: true, cullingMode: 0, updateMode: 0 } }));
  const so = add(node(1, 'static_offset', root));
  const fixed = add(node(2, 'fixed', so));

  // the template's ground break: every node under its `fixed` but the shell, in its own places
  const tfixed = tpl.nodes.find((n) => n.name === 'fixed');
  // the small rocks flung up and out (the user, 2026-11-29: "maybe the rocks thrown up should be those small rocks you
  // have there being flung up and flying out"): the template's thrown-rock emitter (its place, its cone, its drag and
  // spin) throwing the nine small chips (CHIP_TEX, any of its 3 × 3) and, fewer, its own four rocks as chunks; over the
  // units like every thrown rock of the client's. A first pass could not be seen (the user, 2026-11-29: "i'm not seeing
  // the rocks chunks fly out during the impact"): 0.09–0.2 tiles, the dust's own colour, stopped within a tile by the
  // template's drag (a quarter of its speed a step), and shrinking from the moment it flew. Now bigger, darker than the
  // dust, far less drag (`dampen`: they go two to four tiles), full size until the last third of their flight.
  // o: { name, tex (null: the template's sheet), tiles, size, speed, life, grav, count, late (each [min, max]), dampen, tint }
  const flung = (t, o) => {
    const { ps, psr } = system(t), mm = ([min, max]) => ({ min, max });
    if (o.tex) for (const mi of psr.materials) if (mi != null && materials[mi].textures?._MainTex) { materials[mi].textures._MainTex.tex = o.tex; textures.add(o.tex); }
    if (ps.UVModule) Object.assign(ps.UVModule, { tilesX: o.tiles, tilesY: o.tiles });
    Object.assign(ps.InitialModule, { startSize: mm(o.size), startSpeed: mm(o.speed), startLifetime: mm(o.life), startColor: [...o.tint, 1], gravityModifier: mm(o.grav), maxNumParticles: 90 });
    ps.EmissionModule = { ...ps.EmissionModule, rateOverTime: 0, m_Bursts: [{ time: 0, countCurve: mm(o.count), cycleCount: 1, repeatInterval: 0.01, probability: 1 },
      { time: 0.07, countCurve: mm(o.late), cycleCount: 1, repeatInterval: 0.01, probability: 1 }] };
    // thrown from round his feet in a wide cone straight up (the template's narrow cone, on its tilted node, sent
    // them all one way: a knot of rocks above him, nothing flying out), with no push of its own besides
    ps.ShapeModule = { ...ps.ShapeModule, enabled: true, type: 4, typeName: 'cone', angle: 62, radius: { value: 0.7, mode: 0, spread: 0, speed: 1 }, radiusThickness: 1 };
    delete ps.VelocityModule;
    if (ps.ClampVelocityModule) ps.ClampVelocityModule = { ...ps.ClampVelocityModule, dampen: o.dampen };
    if (ps.SizeModule) ps.SizeModule = { ...ps.SizeModule, curve: { scalar: 1, curve: [[0, 1, 0, 0], [0.68, 1, 0, 0], [1, 0, -3, -3]] } };
    const g = ps.ColorModule?.gradient?.gradient;
    if (g) g.color = [[0, 1, 1, 1], [1, 0.8, 0.8, 0.8]];
    psr.m_SortingOrder = 14;
    add(node(nodes.length, o.name, so, { pos: [0, 0, -0.1], rot: [-1, 0, 0, 0], particleSystem: ps, particleSystemRenderer: psr }));   // (up is −z: turned 180° about x)
  };
  const copy = (tid, parent) => {
    const t = tpl.nodes[tid];
    const tu = t && V.tune[t.name];
    if (t?.name === 'stone (1)' && V.chunks) {
      flung(t, { name: 'chips', tex: CHIP_TEX, tiles: 3, size: [0.14, 0.3], speed: [4, 9], life: [0.6, 0.95], grav: [0.5, 0.75], count: [30, 38], late: [10, 14], dampen: 0.08, tint: CHIP_TINT });
      flung(t, { name: 'chunks', tex: null, tiles: 2, size: [0.24, 0.42], speed: [3.5, 7], life: [0.6, 0.9], grav: [0.6, 0.85], count: [7, 10], late: [2, 3], dampen: 0.1, tint: ROCK_TINT });
    }
    if (!t || t.name === SHELL || tu?.skip) return;
    const extra = { pos: [...t.pos], rot: [...t.rot], scale: [...t.scale] };
    if (t.particleSystem) {
      const { ps, psr } = system(t);
      if (tu) tuneSystem(ps, psr, tu);
      Object.assign(extra, { particleSystem: ps, particleSystemRenderer: psr });
    }
    const id = add(node(nodes.length, t.name, parent, extra));
    for (const c of t.children || []) copy(c, id);
  };
  for (const c of tfixed?.children || []) copy(c, fixed);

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
      const id = add(node(nodes.length, name, ring, { pos: [x, y, 0], rot: quat(lean), scale: [sw, h, 1], meshFilter: meshKey(v, piece, k),
        meshRenderer: { ...renderer(11 + rank.get(k) * 0.005, flat(name, rockTex, [...tint, 0])), depthAt: [at[0], at[1] + DEPTH_BACK] } }));
      const cv = (type, property, keys, extra = {}) => curves.push({ node: id, path, type, property, keys, ...extra });
      // It MOVES (the user, 2026-11-29: first "too slow ... too static", then of a three-frame pop: "can't the plates
      // actually like move?"): it starts low and flat a little toward his feet, is thrown out past its place and up
      // (T1, the top of its arc: up is −z), tumbling the other way as it flies, comes down on its place (T2), bounces
      // (T3) and is still (T4) — about 0.4 s of travel the eye can follow. `u`: the way out from his feet; `g`: a
      // piece's own share (0…1, by its place in the list) so no two fly alike.
      const g = ((k * 7) % 5) / 4, slab = kind === 'slab', d = Math.hypot(at[0], at[1]) || 1, u = [at[0] / d, at[1] / d];
      const IN = (slab ? 0.24 : 0.14) * (0.7 + 0.3 * g), OUT = 0.1, UP = (slab ? 0.34 : 0.5) * (0.6 + 0.4 * g), kick = (k % 2 ? 1 : -1) * (slab ? 16 : 28);
      const T1 = t0 + 0.13, T2 = t0 + 0.27, T3 = t0 + 0.34, T4 = t0 + 0.42;
      // The end (the user, 2026-11-29: "the way the cleanup looks kinda awkward" — every piece fading out together):
      // each drops back into the floor on its own, the outer ones first and the ring closing in toward his feet (E:
      // when it starts, FALL s long), tipping as it goes, seen until it is nearly down
      const FALL = 0.16, E = CHUNK_LIFE - 0.42 + (1 - Math.min(1, d / ROUT)) * 0.2 + g * 0.06;
      cv('Transform', 'localPosition.x', [key(0, x - u[0] * IN), key(t0, x - u[0] * IN), key(T1, x + u[0] * OUT), key(T2, x)]);
      cv('Transform', 'localPosition.y', [key(0, y - u[1] * IN), key(t0, y - u[1] * IN), key(T1, y + u[1] * OUT), key(T2, y)]);
      cv('Transform', 'localPosition.z', [key(0, 0), key(t0, 0), key(T1, -UP), key(T2, 0), key(T3, -UP * 0.14), key(T4, 0), key(E, 0), key(E + FALL, 0.1)]);
      cv('Transform', 'localScale.x', [key(0, sw * 0.75), key(t0, sw * 0.75), key(T1, sw)]);
      cv('Transform', 'localScale.y', [key(0, h * 0.3), key(t0, h * 0.3), key(T1, h * 1.15), key(T2, h * 0.92), key(T3, h * 1.03), key(T4, h), key(E, h * 0.95), key(E + FALL, h * 0.03)]);
      const Q = [[0, quat(lean + kick)], [t0, quat(lean + kick)], [T1, quat(lean - kick * 0.8)], [T2, quat(lean + kick * 0.25)], [T4, quat(lean)], [E, quat(lean)], [E + FALL, quat(lean + kick * 0.5)]];
      ['x', 'y', 'z', 'w'].forEach((ax, i) => cv('Transform', `localRotation.${ax}`, Q.map(([t, q]) => key(t, q[i]))));
      cv('MeshRenderer', 'material._TintColor.a', [key(0, 0), key(t0, 0), key(t0 + 0.03, 1), key(E + FALL * 0.6, 1), key(E + FALL, 0)], { customType: 22 });
      if (!shadow || !blobTex) return;
      // its shadow: a soft dark blob flat on the floor where it lands (over the crater, under the units), there from
      // its landing to its drop
      const sn = `${name}_shadow`, sid = add(node(nodes.length, sn, ring, { pos: [x, y - 0.03, 0], scale: [w * 1.35, w * 0.6, 1], meshFilter: 'builtin:Quad',
        meshRenderer: renderer(CRATER_ORDER + 0.05, flat(sn, blobTex, [0.02, 0.02, 0.02, 0])) }));
      curves.push({ node: sid, path: `static_offset/crown/${sn}`, type: 'MeshRenderer', property: 'material._TintColor.a', customType: 22,
        keys: [key(0, 0), key(T1, 0), key(T2, 0.55), key(E, 0.55), key(E + FALL, 0)] });
    });
  }

  // What a heavy machine dropped from high does to a floor (the user, 2026-11-29: "Think a bit about what happens when a
  // really heavy mech dropped onto the ground from really high. What visual effect will we need to describe the impact
  // to the player"): all of it arrives in an instant at his feet, the floor goes down under him and buckles up round
  // him (the crater, the crown), and what was under him is squeezed out along the floor. Two parts for that:
  // the contact: a flash on the floor under his feet, gone in a few frames (under the units: it lights the floor, not them)
  if (blobTex) {
    const fl = flat('flash', blobTex, [1, 0.95, 0.82, 0]);
    fl.shader = 'Torappu/Particles/Additive'; fl.passes[0].blend = ['SrcAlpha', 'One', 'Zero', 'One'];
    const fid = add(node(nodes.length, 'flash', so, { scale: [0.8, 0.8, 1], meshFilter: 'builtin:Quad', meshRenderer: renderer(CRATER_ORDER + 0.3, fl) }));
    curves.push({ node: fid, path: 'static_offset/flash', type: 'MeshRenderer', property: 'material._TintColor.a', customType: 22, keys: [key(0, 0.9), key(0.05, 0.8), key(0.16, 0)] });
    for (const ax of ['x', 'y']) curves.push({ node: fid, path: 'static_offset/flash', type: 'Transform', property: `localScale.${ax}`, keys: [key(0, 0.8), key(0.1, LANDING_R * 2.2)] });
  }
  // the dust squeezed out: puffs of the template's dust on a ring at his feet, sent out along the floor evenly all
  // round, fast and slowing (its speed loses a fifth of itself a step: DUST_DAMPEN), to stop near the landing's reach —
  // the ring's edge is how far the hit went. Pale (floor dust, not smoke), low, gone in under a second.
  const tdust = tpl.nodes.find((n) => n.name === 'yanchen' && n.particleSystem);
  if (tdust) {
    const { ps, psr } = system(tdust);
    for (const m of ['ForceModule', 'NoiseModule', 'VelocityModule']) delete ps[m];
    // reach = ring + speed × step / dampen (a geometric fall): the speed that ends LANDING_R out
    // (DUST_REACH: a little past the landing's reach; big puffs, many — the user, 2026-11-29: "this smoke and dust vfx
    // should be bigger, like, it's a huge impact, it should be big, not a tiny puff like that while the ground cracks
    // are so big")
    const STEP = 1 / 30, DUST_DAMPEN = 0.2, RING0 = 0.45, DUST_REACH = LANDING_R * 1.4, v0 = ((DUST_REACH - RING0) * DUST_DAMPEN) / STEP;
    Object.assign(ps.InitialModule, { startSpeed: { min: v0 * 0.85, max: v0 * 1.05 }, startLifetime: { min: 0.8, max: 1.2 }, startSize: { min: 1.3, max: 2.1 },
      startColor: [0.45, 0.39, 0.31, 0.8], maxNumParticles: 60, gravityModifier: 0 });
    ps.EmissionModule = { ...ps.EmissionModule, rateOverTime: 0, m_Bursts: [{ time: 0, countCurve: 32, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] };
    ps.ShapeModule = { ...ps.ShapeModule, enabled: true, type: 10, typeName: 'circle', angle: 0, radius: { value: RING0, mode: 0, spread: 0, speed: 1 }, radiusThickness: 0,
      arc: { value: 360, mode: 3, spread: 0, speed: 1 }, randomDirectionAmount: 0, sphericalDirectionAmount: 0 };
    ps.ClampVelocityModule = { ...ps.ClampVelocityModule, magnitude: 0, dampen: DUST_DAMPEN, drag: 0, separateAxis: false };
    // (small as they leave and swelling once they are out past the plates: a big cloud round the broken ground, not
    // over it — big from the start it hid the plates while they flew)
    ps.SizeModule = { ...ps.SizeModule, curve: { scalar: 1, curve: [[0, 0.3, 1, 1], [0.3, 0.85, 1.2, 1.2], [1, 1.6, 0.4, 0.4]] }, separateAxes: false };
    const g = ps.ColorModule?.gradient?.gradient;
    if (g) { g.color = [[0, 1, 1, 1], [1, 1, 1, 1]]; g.alpha = [[0, 0], [0.06, 0.7], [0.5, 0.42], [1, 0]]; }
    // along the floor, so under the units and the crown (over the crater): it rolls out under their feet. Over them it
    // hid the plates for the whole of their flight
    psr.m_SortingOrder = CRATER_ORDER + 0.25;
    add(node(nodes.length, 'dust_ring', so, { pos: [0, 0, -0.25], particleSystem: ps, particleSystemRenderer: psr }));
    // and the cloud thrown up from under him: big puffs of the same dust sent up in a wide cone (up is −z here: the
    // node turned 180° about x), rising a tile or two as they slow and swell, hanging over a second
    const up = system(tdust), U = up.ps;
    for (const m of ['ForceModule', 'NoiseModule', 'VelocityModule']) delete U[m];
    Object.assign(U.InitialModule, { startSpeed: { min: 6, max: 12 }, startLifetime: { min: 1.0, max: 1.6 }, startSize: { min: 1.5, max: 2.5 },
      startColor: [0.46, 0.4, 0.32, 0.75], maxNumParticles: 50, gravityModifier: 0 });
    U.EmissionModule = { ...U.EmissionModule, rateOverTime: 0, m_Bursts: [{ time: 0.05, countCurve: { min: 12, max: 15 }, cycleCount: 1, repeatInterval: 0.01, probability: 1 },
      { time: 0.16, countCurve: { min: 7, max: 9 }, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] };
    // (from a ring round him, not from under him: a curtain of dust going up round the broken ground — sent up from
    // the middle it lay over the pit and over him like a lid)
    U.ShapeModule = { ...U.ShapeModule, enabled: true, type: 4, typeName: 'cone', angle: 38, radius: { value: 1.6, mode: 0, spread: 0, speed: 1 }, radiusThickness: 0.25 };
    U.ClampVelocityModule = { ...U.ClampVelocityModule, magnitude: 0, dampen: 0.14, drag: 0, separateAxis: false };
    U.SizeModule = { ...U.SizeModule, curve: { scalar: 1, curve: [[0, 0.5, 2, 2], [0.35, 1, 0.6, 0.6], [1, 1.45, 0.3, 0.3]] }, separateAxes: false };
    const ug = U.ColorModule?.gradient?.gradient;
    if (ug) { ug.color = [[0, 1, 1, 1], [1, 0.9, 0.9, 0.9]]; ug.alpha = [[0, 0], [0.1, 0.42], [0.5, 0.26], [1, 0]]; }
    up.psr.m_SortingOrder = 10;
    add(node(nodes.length, 'dust_up', so, { rot: [-1, 0, 0, 0], particleSystem: U, particleSystemRenderer: up.psr }));
    // and the blast itself (the user, 2026-11-29: "the dust effect that blasts straight up is too small or hidden or
    // something cause it's still tiny. I expect it to be big enough to cover operators and such as well"): a column
    // of very big puffs shot straight up from under him in a narrow cone, three to five tiles high, fast and slowing,
    // swelling as they climb — over him and the operators beside him for a moment, and off the floor within a few
    // frames, so the plates under it still show. A tenth of a second after the touchdown: the plates start first.
    const blast = system(tdust), B = blast.ps;
    for (const m of ['ForceModule', 'NoiseModule', 'VelocityModule']) delete B[m];
    // (fewer and thinner than a first pass, and gone sooner: thirty-odd dense puffs for up to 1.8 s made one flat tan
    // wall with no billow in it, over everything for most of a second)
    Object.assign(B.InitialModule, { startSpeed: { min: 14, max: 26 }, startLifetime: { min: 0.85, max: 1.3 }, startSize: { min: 2.2, max: 3.5 },
      startColor: { min: [0.4, 0.34, 0.27, 0.85], max: [0.5, 0.44, 0.36, 0.85] }, maxNumParticles: 60, gravityModifier: 0 });
    B.EmissionModule = { ...B.EmissionModule, rateOverTime: 0, m_Bursts: [{ time: 0.08, countCurve: { min: 11, max: 13 }, cycleCount: 1, repeatInterval: 0.01, probability: 1 },
      { time: 0.16, countCurve: { min: 6, max: 8 }, cycleCount: 1, repeatInterval: 0.01, probability: 1 }, { time: 0.26, countCurve: { min: 3, max: 4 }, cycleCount: 1, repeatInterval: 0.01, probability: 1 }] };
    B.ShapeModule = { ...B.ShapeModule, enabled: true, type: 4, typeName: 'cone', angle: 18, radius: { value: 0.9, mode: 0, spread: 0, speed: 1 }, radiusThickness: 1 };
    B.ClampVelocityModule = { ...B.ClampVelocityModule, magnitude: 0, dampen: 0.16, drag: 0, separateAxis: false };
    B.SizeModule = { ...B.SizeModule, curve: { scalar: 1, curve: [[0, 0.45, 2, 2], [0.3, 1, 0.7, 0.7], [1, 1.5, 0.3, 0.3]] }, separateAxes: false };
    const bg = B.ColorModule?.gradient?.gradient;
    if (bg) { bg.color = [[0, 1, 1, 1], [1, 0.92, 0.92, 0.92]]; bg.alpha = [[0, 0], [0.07, 0.68], [0.4, 0.36], [1, 0]]; }
    blast.psr.m_SortingOrder = 10;
    add(node(nodes.length, 'dust_blast', so, { rot: [-1, 0, 0, 0], particleSystem: B, particleSystemRenderer: blast.psr }));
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

  return {
    format: 'fx-prefab', version: 1, key: K, bundle: '(fork) render/steamKnightLanding.js', root: 0, nodes, materials,
    clips: [{ name: `${K}_animation`, legacy: false, sampleRate: 30, wrapMode: 0, length: LEN, events: [], curves }],
    textures: [...textures], meshes: Object.keys(landingMeshes(v)), refs: [], stats: { duration: LEN },
  };
}

let pending = null;
/** Build and register every variant in the effect library (once); false without the template or the library. */
export function registerLanding(lib) {
  if (!lib?.register || !lib.descriptor) return Promise.resolve(false);
  if (LANDING_VARIANTS.every((v) => lib.has?.(landingKey(v)))) return Promise.resolve(true);
  if (pending) return pending;
  pending = lib.descriptor(TEMPLATE).then((tpl) => {
    if (!tpl?.nodes) return false;
    for (const v of LANDING_VARIANTS) lib.register(landingKey(v), buildLanding(tpl, v), landingMeshes(v));
    lib.preload?.(LANDING_VARIANTS.map(landingKey)).catch(() => {});
    return true;
  }).catch(() => false).finally(() => { pending = null; });
  return pending;
}
