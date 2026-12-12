// render/crowd.js — (fork) the field view's adaptive load level (render/app.js adaptLoad): a device that cannot hold the
// frame rate with the current work steps it up (0–LOAD_MAX) and the procedural particles take fewer (render/fx/
// particles.js); a calm spell steps it back down.
//
// (fork, 2026-12-12) It no longer switches units to impostors or slows their animation: the units are skinned and
// drawn on the GPU (render/spinegpu.js) and always animate at the frame rate. The impostor atlas, its crowd bases and
// intervals and 设置「简化单位动画」 are gone (crew-docs/combat-render-gpu/report.md: they saved 3–4 ms of CPU at 80 units
// by posing half as often; GPU skinning saves more).

// Slow / calm frame lines: unchanged from before this fork change (render/app.js adaptLoad).
export const LOAD_SLOW_MS = 19.5;
export const LOAD_CALM_MS = 17.6;
export const LOAD_MAX = 3;
// (fork) Timings: design values the user approved on 2026-11-15 from Dev 44's measurement of a round-12 Grand Alliance
// relay field on an idle RTX 4080 desktop (crew notes dev44-ga-impostor-measure-report-2.md: every run tripped 0→1 at
// 1.2–1.4 s on battle-start loading frames; the leaks' spawn rush ran slow for 2–3 s around 3–5 s; frames were calm
// again from about 6 s, yet the old way down — 6 s × level of calm — kept units on impostors for up to 31 s).
/** Drawn seconds after a battle starts (enterBattle) whose slow frames never step the level up: model, effect and
 *  shader loading. */
export const LOAD_GRACE_S = 3;
/** Seconds of continuous slow frames that step the level up (was 1). */
export const LOAD_UP_S = 3;
/** Seconds of continuous calm frames that step the level down by one (was 6 × the level, or 2 with a small field). */
export const LOAD_DOWN_S = 2;

/** A fresh load meter. `battleFor` = drawn seconds since the battle started (Infinity: no battle start seen). */
export function createLoadMeter() {
  return { level: 0, slowFor: 0, fastFor: 0, battleFor: Infinity };
}

/** A battle starts (render/app.js enterBattle): the level goes back to 0 and the grace period begins. */
export function startBattleLoad(m) {
  m.level = 0; m.slowFor = 0; m.fastFor = 0; m.battleFor = 0;
}

/**
 * One drawn frame: dt = its seconds, workMs = the frame's work, busy = a field with more than a few units.
 * Returns +1 / −1 when the level stepped, else 0.
 */
export function stepLoad(m, dt, workMs, busy) {
  m.battleFor += dt;
  if (workMs > LOAD_SLOW_MS && busy) {
    if (m.battleFor > LOAD_GRACE_S) m.slowFor += dt;
    m.fastFor = 0;
  } else if (workMs < LOAD_CALM_MS) { m.fastFor += dt; m.slowFor = 0; }
  if (m.slowFor > LOAD_UP_S && m.level < LOAD_MAX) { m.level++; m.slowFor = 0; m.fastFor = 0; return 1; }
  if (m.level > 0 && m.fastFor > LOAD_DOWN_S) { m.level--; m.fastFor = 0; return -1; }
  return 0;
}
