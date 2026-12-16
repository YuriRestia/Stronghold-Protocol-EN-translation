// public/js/render/steamKnightClips.js — (fork) the Steam Knight slice: Armor of the Empire's clips on his skeleton.
// enemy_10027_vtsk is a reskin of him (Spine 3.8.99 both; all 41 of its slots and attachments are his, of its 77 bones only
// `Muzzle` is not — the user, 2026-11-27: "can we port the empire's clip to his skeleton?"). Its animations are copied onto
// his skeleton data under new names, every timeline's bone / slot / constraint / attachment matched by name; a timeline of
// a part he lacks is left out. His own clips are untouched. Display only: the sim times the attack itself.

/** The reskin's clips and the names they take on his skeleton. */
export const EMPIRE_CLIPS = Object.freeze({ Skill_1: 'Empire_Skill_1', Attack_B: 'Empire_Attack_B' });
export const EMPIRE_MODEL = 'enemy_10027_vtsk';

const done = new WeakSet();

/**
 * Copy `src`'s clips (EMPIRE_CLIPS) onto `dst` (spine 3.8 SkeletonData); returns how many were added. Idempotent.
 * @param {any} dst his SkeletonData
 * @param {any} src the reskin's SkeletonData
 */
export function graftEmpireClips(dst, src) {
  if (!dst || !src || done.has(dst) || !Array.isArray(dst.animations) || !Array.isArray(src.animations)) return 0;
  done.add(dst);
  const byName = (list) => new Map((list || []).map((x, i) => [x.name, i]));
  const bones = byName(dst.bones), slots = byName(dst.slots);
  const iks = byName(dst.ikConstraints), tcs = byName(dst.transformConstraints), pcs = byName(dst.pathConstraints);
  const remap = (srcList, map, i) => { const n = srcList?.[i]?.name; return n != null && map.has(n) ? map.get(n) : -1; };
  const skin = dst.defaultSkin;
  let added = 0;
  for (const [from, to] of Object.entries(EMPIRE_CLIPS)) {
    if (dst.animations.some((a) => a.name === to)) continue;
    const anim = src.animations.find((a) => a.name === from);
    if (!anim) continue;
    const out = [];
    for (const t of anim.timelines) {
      const c = Object.assign(Object.create(Object.getPrototypeOf(t)), t);
      if ('boneIndex' in t && (c.boneIndex = remap(src.bones, bones, t.boneIndex)) < 0) continue;
      if ('slotIndex' in t && (c.slotIndex = remap(src.slots, slots, t.slotIndex)) < 0) continue;
      if ('ikConstraintIndex' in t && (c.ikConstraintIndex = remap(src.ikConstraints, iks, t.ikConstraintIndex)) < 0) continue;
      if ('transformConstraintIndex' in t && (c.transformConstraintIndex = remap(src.transformConstraints, tcs, t.transformConstraintIndex)) < 0) continue;
      if ('pathConstraintIndex' in t && (c.pathConstraintIndex = remap(src.pathConstraints, pcs, t.pathConstraintIndex)) < 0) continue;
      if (t.attachment) {
        // a deform: his attachment of that name, with the same vertex count
        const a = skin && typeof skin.getAttachment === 'function' ? skin.getAttachment(c.slotIndex, t.attachment.name) : null;
        if (!a || (a.vertices?.length ?? -1) !== (t.attachment.vertices?.length ?? -2)) continue;
        c.attachment = a;
      }
      if (Array.isArray(t.drawOrders)) {
        // his slots in the reskin's order; a slot it lacks keeps its place after the slot before it in his setup order
        c.drawOrders = t.drawOrders.map((order) => {
          if (!order) return order;
          const mapped = [];
          for (const i of order) { const j = remap(src.slots, slots, i); if (j >= 0) mapped.push(j); }
          for (let s = 0; s < dst.slots.length; s++) {
            if (mapped.includes(s)) continue;
            const at = s > 0 ? mapped.indexOf(s - 1) : -1;
            mapped.splice(at + 1, 0, s);
          }
          return mapped;
        });
      }
      out.push(c);
    }
    dst.animations.push(new anim.constructor(to, out, anim.duration));
    added++;
  }
  return added;
}

let srcData = null, srcLoad = null;
const waiting = new Set();

/**
 * Graft the reskin's clips onto `data` (his SkeletonData) now when the reskin is loaded, else as soon as it is. `assets`:
 * the field view's asset store (assets.js: spineEntry / spine.acquire); the reskin's model is held for the page.
 */
export function ensureEmpireClips(data, assets) {
  if (!data) return;
  if (srcData) { graftEmpireClips(data, srcData); return; }
  waiting.add(data);
  if (srcLoad || !assets?.spineEntry || !assets?.spine?.acquire) return;
  const entry = assets.spineEntry(EMPIRE_MODEL);
  if (!entry) return;
  srcLoad = assets.spine.acquire(entry).then((d) => {
    srcData = d;
    for (const w of waiting) graftEmpireClips(w, d);
    waiting.clear();
  }, () => { srcLoad = null; });
}
