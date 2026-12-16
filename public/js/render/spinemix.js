// public/js/render/spinemix.js — (fork, 2026-12-13) the official clip crossfades of the battle models.
//
// The client blends two clips of a model by that model's own SkeletonDataAsset — `defaultMix` and its pair table
// (`fromAnimation` / `toAnimation` / `duration`) — and its battle SpineAnimator passes no time of its own: every clip
// change takes AnimationStateData.GetMix (the pair's time, else defaultMix) [src: CN GameAssembly.dll 2026-11-24
// SpineAnimator.PlayAnimation RVA 0x645F30, AnimationState.NewTrackEntry RVA 0x642A8A0]. Most models blend nothing
// (defaultMix 0); some 0.1 or 0.2 s; a few have pair mixes. data/spine-mix.json carries every manifest model's values
// (tools/local-extract/spine_mix.py); a model it does not list keeps the fork's own blends (render/spine.js).

import { dataUrl } from '../dataUrls.js';

let table = null;
let loading = null;

/** The table key of a skeleton URL: its file stem, plus `/front` / `/back` when its folder is one (spine_mix.py mix_key). */
export function mixKey(url) {
  const parts = String(url || '').split(/[?#]/)[0].split('/');
  const stem = parts[parts.length - 1].replace(/\.skel$/i, '');
  const dir = parts.length > 1 ? parts[parts.length - 2].toLowerCase() : '';
  return dir === 'front' || dir === 'back' ? `${stem}/${dir}` : stem;
}

/** Use `doc` (data/spine-mix.json, or null to forget it) as the table. */
export function setSpineMix(doc) {
  table = doc && doc.models && typeof doc.models === 'object' ? doc.models : null;
  if (!doc) loading = null;
}

/**
 * Fetch data/spine-mix.json once per page (a failure leaves the fork's blends; the field view does not wait past its
 * own timeout). Resolves to the table or null.
 */
export function loadSpineMix({ fetchFn = globalThis.fetch, url } = {}) {
  if (table) return Promise.resolve(table);
  if (!loading) {
    loading = typeof fetchFn !== 'function' ? Promise.resolve(null)
      : Promise.resolve().then(() => fetchFn(url || dataUrl('spine-mix.json')))
        .then((r) => (r && r.ok ? r.json() : null))
        .then((doc) => { if (doc) setSpineMix(doc); return table; })
        .catch(() => null);
  }
  return loading;
}

/**
 * The official crossfade of a manifest Spine entry's model: { d: defaultMix seconds, pairs: [[from, to, s], …] }, or
 * null when the table (not loaded, or no row for the model) has none.
 */
export function officialMix(entry) {
  if (!table || !entry) return null;
  const v = table[mixKey(entry.skel)];
  if (Number.isFinite(v)) return { d: v, pairs: [] };
  if (Array.isArray(v) && Number.isFinite(v[0])) {
    const pairs = Array.isArray(v[1]) ? v[1].filter((p) => Array.isArray(p) && Number.isFinite(p[2])) : [];
    return { d: v[0], pairs };
  }
  return null;
}

/**
 * Put `mix` (officialMix) into a Spine AnimationStateData: its default and the pairs whose clips the skeleton has (a
 * pair naming a clip the model lacks is skipped, as GetMix would never meet it). Returns the pairs set.
 */
export function applyMix(stateData, mix) {
  stateData.defaultMix = mix.d;
  let n = 0;
  for (const [from, to, s] of mix.pairs) {
    try { stateData.setMix(from, to, s); n++; } catch { /* a clip this skeleton does not have */ }
  }
  return n;
}
