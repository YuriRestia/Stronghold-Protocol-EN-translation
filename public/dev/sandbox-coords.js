// Dev sandbox: the board's row and column numbers (the user, 2026-11-28: "We need a way to talk about rows"). The
// numbers are the sim's tiles, the `row,col` of the link's `units=` (`9,3` = row 9, column 3): rows along both side
// edges of the board, columns along its near edge. A 2D canvas over the field, drawn from `view.tileScreen` (client px) on each
// frame while it is on; it reads the view and nothing else, so the battle and the picture are the same either way.
// The "Rows / cols" button switches it; the choice is kept in localStorage (one key, a "1" or "0").

const KEY = 'sp.sandbox.coords';

/**
 * Mount the overlay and its button. `rectOf()` gives the field shown now ({ r0, r1, c0, c1 }, the sim rect; null =
 * nothing to label). Returns { set(on), destroy() }.
 */
export function mountBoardCoords(view, rectOf) {
  const cv = document.createElement('canvas');
  cv.setAttribute('aria-hidden', 'true');
  Object.assign(cv.style, { position: 'fixed', inset: '0', width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: '4' });
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Rows / cols';
  btn.title = 'Show the board\'s row and column numbers (the row,col of the link\'s units=)';
  Object.assign(btn.style, { position: 'fixed', right: '10px', top: '10px', zIndex: '6', font: '13px system-ui, sans-serif',
    padding: '3px 10px', borderRadius: '6px', border: '1px solid rgba(255,255,255,.35)', background: 'rgba(20,24,32,.8)', color: '#fff', cursor: 'pointer' });
  document.body.append(cv, btn);
  const g = cv.getContext('2d');
  let on = false, raf = 0;
  let stored = null;
  try { stored = localStorage.getItem(KEY); } catch { /* private mode: off */ }

  /** Where a label goes: `out` tiles past tile `a` on the line from tile `b` through `a` (client px), or null. */
  const past = (a, b, out) => (a && b ? { x: a.x + (a.x - b.x) * out, y: a.y + (a.y - b.y) * out } : null);
  const label = (p, text, strong) => {
    if (!p) return;
    g.font = `${strong ? 700 : 600} ${Math.round(16 * dpr)}px system-ui, sans-serif`;
    g.lineWidth = 3 * dpr;
    g.strokeStyle = 'rgba(0,0,0,.85)';
    g.fillStyle = strong ? '#ffd76a' : '#ffffff';
    g.strokeText(text, p.x * dpr, p.y * dpr);
    g.fillText(text, p.x * dpr, p.y * dpr);
  };
  let dpr = 1;
  const draw = () => {
    raf = on ? requestAnimationFrame(draw) : 0;
    dpr = globalThis.devicePixelRatio || 1;
    const w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    g.clearRect(0, 0, w, h);
    const R = rectOf?.();
    if (!on || !R || ![R.r0, R.r1, R.c0, R.c1].every(Number.isInteger)) return;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const at = (r, c) => view.tileScreen?.(r, c) ?? null;
    const across = R.c1 > R.c0 ? 1 : 0, down = R.r1 > R.r0 ? 1 : 0;
    // rows: past both side columns (the sandbox panel covers the left edge)
    for (let r = R.r0; r <= R.r1; r++) {
      label(past(at(r, R.c0), at(r, R.c0 + across), 0.95), `row ${r}`, true);
      label(past(at(r, R.c1), at(r, R.c1 - across), 0.95), `row ${r}`, true);
    }
    // columns: past the edge row nearer the bottom of the screen
    const top = at(R.r0, R.c0), bottom = at(R.r1, R.c0);
    const nearR1 = !!(top && bottom && bottom.y >= top.y);
    const edge = nearR1 ? R.r1 : R.r0, inner = nearR1 ? R.r1 - down : R.r0 + down;
    for (let c = R.c0; c <= R.c1; c++) label(past(at(edge, c), at(inner, c), 0.8), `col ${c}`, false);
  };
  const set = (v) => {
    on = !!v;
    btn.style.background = on ? 'rgba(160,120,20,.9)' : 'rgba(20,24,32,.8)';
    btn.setAttribute('aria-pressed', String(on));
    try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* not kept */ }
    if (on && !raf) raf = requestAnimationFrame(draw);
    if (!on) { if (raf) cancelAnimationFrame(raf); raf = 0; g.clearRect(0, 0, cv.width, cv.height); }
  };
  btn.onclick = () => set(!on);
  set(stored === '1');
  return { set, destroy() { set(false); cv.remove(); btn.remove(); } };
}
