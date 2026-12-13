// render/spineskin.js — the static GPU skinning tables of a Spine 3.8 skeleton (pixi-spine), shared by the battle units
// (render/spinegpu.js) and the animated illustrations (render/dynillust/gpuskin.js).
//
// Every attachment any slot can show (all skins) becomes a block of vertices whose positions the vertex shader computes:
//   vertex = (weight start, weight count, entry offset in its attachment, slot, u, v, page)   VERT_FLOATS floats
//   weight entry = (bone, bone-space x, bone-space y, weight)                                    4 floats
// An unweighted mesh vertex and a region corner are one entry on the slot's bone with weight 1. Indices are per
// attachment, into the model's vertices. A deform (slot.deform, spine-core 3.8) maps onto the entries: one (x, y) offset
// per entry of a weighted mesh, per vertex of an unweighted one (deformOffsets).

const CLIPPING = 6, MESH = 2, LINKED = 3, REGION = 0; // spine-core 3.8 AttachmentType

/** Floats per vertex in `verts`: weight start, count, entry offset in the attachment, slot, u, v, page. */
export const VERT_FLOATS = 7;

/** Page UVs of a mesh / region attachment: its region UVs through the region texture's frame (rotation included). */
export function pageUvs(PIXI, att) {
  const ruv = att.regionUVs || att.uvs;
  const tex = att.region && att.region.texture;
  if (!ruv || !tex) return null;
  const out = new Float32Array(ruv.length);
  const m = new PIXI.TextureMatrix(tex);
  m.update(true);
  m.multiplyUvs(ruv instanceof Float32Array ? ruv : Float32Array.from(ruv), out);
  return out;
}

/**
 * A region attachment's corner UVs (spine-core 3.8 RegionAttachment vertex order: bottom-left, top-left, top-right,
 * bottom-right) over its texture's original size: the quad covers only the trimmed pixels (updateOffset adds the
 * region's offsetX / offsetY), so its UVs span the trim rectangle, not the whole original.
 */
export function regionQuadUvs(region) {
  const t = region && region.texture, o = t && t.orig, tr = t && t.trim;
  let u0 = 0, v0 = 0, u1 = 1, v1 = 1;
  if (o && tr && o.width > 0 && o.height > 0) { u0 = tr.x / o.width; v0 = tr.y / o.height; u1 = (tr.x + tr.width) / o.width; v1 = (tr.y + tr.height) / o.height; }
  return new Float32Array([u0, v1, u0, v0, u1, v0, u1, v1]);
}

/**
 * The tables of a skeleton data.
 * @returns {{ verts: Float32Array, weights: Float32Array, indices: Uint32Array, vertCount: number, weightCount: number,
 *   drawables: Map<any, { vStart, vCount, iStart, iCount, wStart, wCount, unweighted, slot, page, att }>,
 *   clips: Set<any>, pages: any[] }}
 */
export function buildSkinTables(PIXI, sd) {
  const pages = [];
  const pageOf = (att) => {
    const bt = att.region && att.region.texture && att.region.texture.baseTexture;
    let i = pages.indexOf(bt);
    if (i < 0) { i = pages.length; pages.push(bt); }
    return i;
  };
  const verts = [];
  const weights = [];
  const indices = [];
  const drawables = new Map();
  const clips = new Set();
  for (const skin of sd.skins || []) {
    const list = skin.attachments || [];
    for (let s = 0; s < list.length; s++) {
      const map = list[s];
      if (!map) continue;
      for (const name in map) {
        const att = map[name];
        if (!att || drawables.has(att)) continue;
        if (att.type === CLIPPING) { clips.add(att); continue; }
        if (att.type !== MESH && att.type !== LINKED && att.type !== REGION) continue;
        const uvs = att.type === REGION ? pageUvs(PIXI, { regionUVs: regionQuadUvs(att.region), region: att.region }) : pageUvs(PIXI, att);
        if (!uvs) continue;
        const page = pageOf(att);
        const vStart = verts.length / VERT_FLOATS, wStart = weights.length / 4;
        const boneOfSlot = sd.slots[s].boneData.index;
        const vert = (count, k) => verts.push(weights.length / 4, count, weights.length / 4 - wStart, s, uvs[k * 2], uvs[k * 2 + 1], page);
        let vCount, unweighted = false;
        if (att.type === REGION) {
          // pixi-spine draws regions as sprites and never fills `offset` (it stays all zeros): spine-core's quad here
          if (typeof att.updateOffset === 'function') att.updateOffset();
          const off = att.offset;
          if (!off) continue;
          for (let k = 0; k < 4; k++) { vert(1, k); weights.push(boneOfSlot, off[k * 2], off[k * 2 + 1], 1); }
          vCount = 4; unweighted = true;
        } else if (!att.bones) {
          const v = att.vertices;
          vCount = v.length / 2; unweighted = true;
          for (let k = 0; k < vCount; k++) { vert(1, k); weights.push(boneOfSlot, v[k * 2], v[k * 2 + 1], 1); }
        } else {
          const b = att.bones, v = att.vertices;
          let bi = 0, vi = 0, k = 0;
          while (bi < b.length) {
            const n = b[bi++];
            vert(n, k);
            for (let j = 0; j < n; j++, bi++, vi += 3) weights.push(b[bi], v[vi], v[vi + 1], v[vi + 2]);
            k++;
          }
          vCount = k;
        }
        const iStart = indices.length;
        const tris = att.type === REGION ? [0, 1, 2, 2, 3, 0] : att.triangles;
        for (const t of tris) indices.push(vStart + t);
        drawables.set(att, { vStart, vCount, iStart, iCount: tris.length, wStart, wCount: weights.length / 4 - wStart, unweighted, slot: s, page, att });
      }
    }
  }
  return {
    verts: Float32Array.from(verts), weights: Float32Array.from(weights), indices: Uint32Array.from(indices),
    vertCount: verts.length / VERT_FLOATS, weightCount: weights.length / 4, drawables, clips, pages,
  };
}

/**
 * Upload state for raw float data: no premultiplication, no flip, tight rows. Pixi sets these for each upload of its own
 * and leaves UNPACK_PREMULTIPLY_ALPHA on after a texture with alphaMode UNPACK: the browser would then multiply a data
 * texel's first three floats by its fourth (a bone's a, b, c by its d).
 */
export function unpackRaw(gl) {
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
}

/**
 * Write a slot's deform (spine-core 3.8 slot.deform: the attachment's bone-space vertices when unweighted, one offset
 * per weight entry when weighted) as (x, y) offsets per entry into `out` from texel `at` (`comps` floats a texel: 4 =
 * RGBA32F, 2 = RG32F).
 */
/**
 * (fork, 2026-12-13) A slot's deform as its own values, one copy, into an RG32F `out` from texel `at`: an unweighted
 * mesh's bone-space vertices (the shader takes them in place of the setup ones — spinegpu.js's slot flag), a weighted
 * one's offsets. Returns whether the values are absolute (unweighted). deformOffsets' per-vertex subtraction cost a 4K
 * relay frame 0.77 ms (docs/history/0.3.4.md §37.125).
 */
export function deformValues(d, def, out, at) {
  const n = (d.unweighted ? d.vCount : d.wCount) * 2;
  if (def.length === n) out.set(def, at * 2);
  else for (let k = 0; k < n; k++) out[at * 2 + k] = def[k];
  return d.unweighted;
}

export function deformOffsets(d, def, out, at, comps = 4) {
  if (d.unweighted) {
    const v = d.att.vertices;
    if (!v) return;   // a region has no deform
    for (let k = 0; k < d.vCount; k++) { const o = (at + k) * comps; out[o] = def[k * 2] - v[k * 2]; out[o + 1] = def[k * 2 + 1] - v[k * 2 + 1]; }
  } else if (comps === 2 && def.length === d.wCount * 2) {
    out.set(def, at * 2);   // the offsets as they are, one copy
  } else if (comps === 2) {
    for (let k = 0; k < d.wCount * 2; k++) out[at * 2 + k] = def[k];
  } else {
    for (let k = 0; k < d.wCount; k++) { const o = (at + k) * 4; out[o] = def[k * 2]; out[o + 1] = def[k * 2 + 1]; }
  }
}
