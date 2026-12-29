## 2026-12-14

### Deterministic fixed-timestep sandbox render hook for proof captures

- Added dev-only `setManualRender(on)` and `stepRender(realDtSec, targetRenderT)` methods on the field view (`public/js/render/app.js`) so headless proof captures can stop Pixi's real-time `requestAnimationFrame` ticker and render exact fixed `1/fps` battle frames without adaptive-load degradation.
- Exposed `fight({ startPaused })`, `setManualRender`, `stepRender`, and `stepSimTo(targetTick)` on `window.__sandbox` (`public/dev/sandbox.js`), plus unit tests (`test/render/manual-render.test.js`).

Kind: internal

Server cost: none
