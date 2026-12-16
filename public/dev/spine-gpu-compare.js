// public/dev/spine-gpu-compare.js — (fork, dev) the battle units' GPU skinning (render/spinegpu.js) against pixi-spine's
// CPU meshes, pose for pose: two Spines of the same skeleton data, the same clip at the same time, each rendered alone
// into a render texture of the same size and compared pixel by pixel.
//
// Puppeteer hook: window.__cmp = { ready, error, ids(), run({ ids, times, tint, alpha, size, keepWorst }) → rows }
//   ids()   the manifest's model ids (operators and enemies with a Spine front model)
//   rows    one per model × clip × time × look: { id, clip, t, look, px (pixels compared, either side drawn), diff (pixels
//           with a channel off by more than 8 of 255), maxDiff, meanDiff, cpuPx, gpuPx, png? (data URL: CPU | GPU | diff,
//           for the worst rows when keepWorst) }

import { assets } from '../js/assets.js';
import { createSpineGpu } from '../js/render/spinegpu.js';
import { stepBakes, bakeStats } from '../js/render/spinebake.js';
import { ensurePixi } from '../js/render/app/pixi.js';

const out = document.getElementById('out');
const cmp = window.__cmp = { ready: false, error: null };

async function main() {
  await assets.ready();
  const P = await ensurePixi();   // the game's own loading (its no-eval shaders: the page's CSP has no unsafe-eval)
  const app = new P.Application({ width: 512, height: 512, backgroundAlpha: 0, antialias: false, resolution: 1 });
  document.body.appendChild(app.view);
  const r = app.renderer;
  const gpu = createSpineGpu(r);
  if (!gpu) throw new Error('no WebGL2');
  cmp.ids = () => {
    const m = assets.manifest || {};
    const ids = [];
    for (const [id, ch] of Object.entries(m.chars || {})) if (ch && ch.spine && ch.spine.front) ids.push(id);
    for (const [id, en] of Object.entries(m.enemies || {})) if (en && en.spine && en.spine.skel) ids.push(id);
    return ids;
  };

  const rt = (size) => {
    const t = P.RenderTexture.create({ width: size, height: size, resolution: 1 });
    t.framebuffer.enableStencil();
    return t;
  };
  const read = (tex) => r.extract.pixels(tex);
  cmp.gpuStats = () => gpu.stats();   // (fork) its counts: deformKeyed / deformCopied tell which deform path ran

  // (fork, 2026-12-13) bake: the GPU side posed from its clips' bakes (render/spinebake.js), baked here first, as a battle
  // unit is after its first frames; deformKeys false: its deforms copied each frame instead of drawn from the clip's
  // keyframes (spinegpu.js deformKeys) — two runs with bake on, keys on and off, isolate the keyframe path
  cmp.run = async ({ ids, times = [0, 0.33, 0.66], tint = true, alpha = true, size = 384, keepWorst = 0, clips = null, bake = false, deformKeys = true } = {}) => {
    const rows = [];
    gpu.deformKeysOn = deformKeys !== false;
    const tA = rt(size), tB = rt(size);
    for (const id of ids) {
      const entry = assets.spineEntry(id, { back: false });
      if (!entry) { rows.push({ id, error: 'no entry' }); continue; }
      let data;
      try { data = await assets.spine.acquire(entry); } catch (err) { rows.push({ id, error: String(err && err.message || err) }); continue; }
      try {
        const a = new P.spine.Spine(data), b = new P.spine.Spine(data);
        a.autoUpdate = false; b.autoUpdate = false;
        const actor = { spine: b, clipOn: true };
        if (!gpu.adopt(actor)) { rows.push({ id, error: 'not adopted' }); continue; }
        const names = (data.animations || []).map((x) => x.name);
        const want = clips || [...new Set([entry.anims?.idle, entry.anims?.attack?.loop || entry.anims?.attack, entry.anims?.skill?.loop || entry.anims?.skill, entry.anims?.die, entry.anims?.move].map((x) => (typeof x === 'string' ? x : null)).filter((x) => x && names.includes(x)))];
        if (!want.length && names.length) want.push(names[0]);
        // fit: the setup pose's bounds
        a.state.setAnimation(0, want[0], true); a.update(0);
        const bb = a.getLocalBounds();
        const k = Math.min(1, (size * 0.8) / Math.max(1, bb.width, bb.height));
        for (const sp of [a, b]) { sp.scale.set(k); sp.position.set(size / 2 - (bb.x + bb.width / 2) * k, size / 2 - (bb.y + bb.height / 2) * k); }
        if (bake) {
          // each clip asked for once (its bake queued: applyBaked), then baked to the end
          for (const clip of want) { b.state.clearTracks(); b.skeleton.setToSetupPose(); b.state.setAnimation(0, clip, true); b.update(0); b.update(0); }
          for (let n = 0; n < 2000 && bakeStats().queued > 0; n++) stepBakes(50);
        }
        const looks = [{ look: 'plain', tint: 0xffffff, alpha: 1 }];
        if (tint) looks.push({ look: 'tint', tint: 0xff7060, alpha: 1 });
        if (alpha) looks.push({ look: 'alpha', tint: 0xffffff, alpha: 0.5 });
        for (const clip of want) {
          const dur = (data.animations.find((x) => x.name === clip) || {}).duration || 0;
          for (const f of times) {
            for (const sp of [a, b]) { sp.state.clearTracks(); sp.skeleton.setToSetupPose(); sp.state.setAnimation(0, clip, true); sp.update(dur * f); }
            for (const lk of looks) {
              // pixi-spine applies a tint in its next update (into each slot's Sprite / Mesh); the GPU path reads it when
              // drawing: an update of 0 s here (the same pose) so both draw the tint
              for (const sp of [a, b]) { sp.tint = lk.tint; sp.alpha = lk.alpha; sp.update(0); }
              r.render(a, { renderTexture: tA, clear: true });
              r.render(b, { renderTexture: tB, clear: true });
              const pa = read(tA), pb = read(tB);
              let px = 0, diff = 0, maxDiff = 0, sum = 0, cpuPx = 0, gpuPx = 0;
              for (let i = 0; i < pa.length; i += 4) {
                const da = pa[i + 3] > 0, db = pb[i + 3] > 0;
                if (da) cpuPx++;
                if (db) gpuPx++;
                if (!da && !db) continue;
                px++;
                const d = Math.max(Math.abs(pa[i] - pb[i]), Math.abs(pa[i + 1] - pb[i + 1]), Math.abs(pa[i + 2] - pb[i + 2]), Math.abs(pa[i + 3] - pb[i + 3]));
                sum += d;
                if (d > maxDiff) maxDiff = d;
                if (d > 8) diff++;
              }
              const row = { id, clip, t: Math.round(dur * f * 1000) / 1000, look: lk.look, px, diff, maxDiff, meanDiff: px ? Math.round((sum / px) * 100) / 100 : 0, cpuPx, gpuPx };
              if (keepWorst) row._a = pa, row._b = pb;
              rows.push(row);
            }
          }
        }
        a.destroy(); b.destroy();
      } finally {
        try { assets.spine.release(entry); } catch { /* ignore */ }
      }
      // keep only the worst rows' pixels (the page's memory stays small)
      if (keepWorst) {
        const withPx = rows.filter((x) => x._a);
        withPx.sort((x, y) => y.diff - x.diff);
        for (const x of withPx.slice(keepWorst)) { delete x._a; delete x._b; }
      }
    }
    for (const row of rows) {
      if (!row._a) continue;
      const c = document.createElement('canvas');
      c.width = size * 3; c.height = size;
      const g = c.getContext('2d');
      const put = (px, x) => { const im = new ImageData(new Uint8ClampedArray(px), size, size); g.putImageData(im, x, 0); };
      const d = new Uint8ClampedArray(row._a.length);
      for (let i = 0; i < d.length; i += 4) {
        const v = Math.max(Math.abs(row._a[i] - row._b[i]), Math.abs(row._a[i + 1] - row._b[i + 1]), Math.abs(row._a[i + 2] - row._b[i + 2]), Math.abs(row._a[i + 3] - row._b[i + 3]));
        d[i] = v > 8 ? 255 : v * 16; d[i + 1] = v > 8 ? 0 : v * 16; d[i + 2] = 0; d[i + 3] = 255;
      }
      put(row._a, 0); put(row._b, size); put(d, size * 2);
      row.png = c.toDataURL('image/png');
      delete row._a; delete row._b;
    }
    tA.destroy(true); tB.destroy(true);
    return rows;
  };
  cmp.gpuStats = () => gpu.stats();
  cmp.ready = true;
  out.textContent = 'ready';
}

main().catch((err) => { cmp.error = String(err && err.stack || err); out.textContent = cmp.error; });
