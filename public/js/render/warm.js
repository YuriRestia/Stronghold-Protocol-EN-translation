// render/warm.js — (fork) a battle's unit models made ready before they appear (docs/design/client.md "Rendering").
//
// A unit that spawns mid-fight used to pay for its model on its first frame: the skeleton file read (readSkeletonData),
// its constant bone timelines pruned, its GPU weight tables, a GPU program for its page count, its atlas pages uploaded
// and its SpineActor built (pixi-spine builds a Sprite / Mesh per attachment) — 28–124 ms frames in the Grand Alliance
// relay at 4K (crew-docs/combat-render-gpu/data/lf-ga-4k.json). The battle runner names the enemies a battle will
// spawn (m.field `roster`, battle/runner.js); the field view hands them here at the battle's start and this does the
// same work for each model ahead of time, one model per frame:
//   want([[modelId, count], …])  queue models (the Front model; an operator's comes with its own view)
//   step()                       once per frame, before the render: start the next file load (one at a time, so at
//                                most one skeleton is read per frame), or make one loaded model ready (prune, GPU
//                                tables, program, pages), or build one spare SpineActor for a model still to spawn
//   take(data)                   a spare SpineActor of this skeleton (render/units.js), else null
//   clear()                      the battle is over: every hold released, spare actors destroyed
// Nothing here changes how a unit looks: it is the same SpineActor and the same GPU tables, built earlier.

import { pruneConstantBoneTimelines } from './dynillust/skeleton.js';
import { bakeOf } from './spinebake.js';

/** Spare SpineActors kept per model at most (a model spawning more often builds the rest as it spawns). */
export const SPARE_MAX = 2;

export class ModelWarmer {
  /**
   * @param {{ assets: any, spineGpu?: any, makeActor: (data: any, entry: any) => any, lookupModel?: (key: string) => string }} o
   */
  constructor({ assets, spineGpu = null, makeActor, lookupModel = (k) => k }) {
    this.assets = assets;
    this.gpu = spineGpu;
    this.makeActor = makeActor;
    this.lookupModel = lookupModel;
    this.queue = [];            // { entry, want } waiting for their file
    this.loaded = [];           // { entry, data, want } loaded, not yet made ready
    this.models = new Map();    // skel URL → { entry, data, gpu, want, spares: [] }
    this.loading = false;
    this.gen = 0;
  }

  /** Queue the models of these [key, count] pairs (enemy keys → their model ids by lookupModel). */
  want(list) {
    if (!this.assets?.spineEntry || !this.assets.spine) return;
    const seen = new Set(this.queue.map((q) => q.entry.skel).concat(this.loaded.map((l) => l.entry.skel)));
    for (const item of Array.isArray(list) ? list : []) {
      const [key, count] = Array.isArray(item) ? item : [item, 1];
      if (typeof key !== 'string') continue;
      let entry = null;
      try { entry = this.assets.spineEntry(this.lookupModel(key), { back: false }); } catch { /* none */ }
      if (!entry || !entry.skel) continue;
      const want = Math.max(1, Math.min(SPARE_MAX, Number(count) || 1));
      const have = this.models.get(entry.skel);
      if (have) { have.want = Math.max(have.want, want); continue; }
      if (seen.has(entry.skel)) continue;
      seen.add(entry.skel);
      this.queue.push({ entry, want });
    }
  }

  /** One piece of work per frame (see the header). */
  step() {
    // a loaded model made ready
    const l = this.loaded.shift();
    if (l) { this._ready(l); return; }
    // a spare actor for a model that will spawn
    for (const m of this.models.values()) {
      if (m.spares.length + m.taken >= m.want) continue;
      let a = null;
      try { a = this.makeActor(m.data, m.entry); m.spares.push(a); } catch { m.want = 0; }
      // its role clips (idle, move, attack, die …: the manifest's `anims`) queued for baking (render/spinebake.js),
      // baked a little each frame while the prep lasts
      if (a && !m.baked) {
        m.baked = true;
        const bk = this.gpu?.bakeOn ? bakeOf(m.data, a.spine?.skeleton?.constructor) : null;
        // a role can be unset (null) or a list (`skills`: one clip per skill slot); a bake that fails only leaves the
        // clip to be posed the exact way, never the frame (findAnimation throws on a null name)
        if (bk) {
          for (const name of new Set(Object.values(m.entry.anims || {}).flat())) {
            if (typeof name !== 'string' || !name) continue;
            try { const an = m.data.findAnimation?.(name); if (an) bk.clip(an); } catch { /* posed exactly */ }
          }
        }
      }
      return;
    }
    // the next file
    if (!this.loading && this.queue.length) {
      const q = this.queue.shift(), gen = this.gen;
      this.loading = true;
      this.assets.spine.acquire(q.entry).then((data) => {
        this.loading = false;
        if (gen !== this.gen) { this.assets.spine.release(q.entry); return; }
        this.loaded.push({ entry: q.entry, data, want: q.want });
      }, () => { this.loading = false; });
    }
  }

  _ready({ entry, data, want }) {
    if (this.models.has(entry.skel)) { this.assets.spine.release(entry); return; }
    try { pruneConstantBoneTimelines(data); } catch { /* not a skeleton */ }
    let gpu;
    try { gpu = !!this.gpu?.warm(data); } catch { gpu = false; }
    this.models.set(entry.skel, { entry, data, gpu, want, taken: 0, spares: [] });
  }

  /** A spare SpineActor built for this skeleton data (render/units.js, in place of a new one), or null. */
  take(data) {
    for (const m of this.models.values()) {
      if (m.data !== data || !m.spares.length) continue;
      m.taken++;
      return m.spares.pop();
    }
    return null;
  }

  /** Work still queued: models waiting for their file or their preparation, spare actors to build. */
  pending() {
    let n = this.queue.length + this.loaded.length + (this.loading ? 1 : 0);
    for (const m of this.models.values()) n += Math.max(0, m.want - m.spares.length - m.taken);
    return n;
  }

  /** The battle is over (or the view goes): every hold released, unused spare actors destroyed. */
  clear() {
    this.gen++;
    if (!this.assets) return;   // switched off: nothing was ever held
    this.queue.length = 0;
    for (const l of this.loaded) this.assets.spine.release(l.entry);
    this.loaded.length = 0;
    for (const m of this.models.values()) {
      for (const a of m.spares) { try { a.destroy(); } catch { /* ignore */ } }
      if (m.gpu) { try { this.gpu.unwarm(m.data); } catch { /* ignore */ } }
      this.assets.spine.release(m.entry);
    }
    this.models.clear();
  }
}
