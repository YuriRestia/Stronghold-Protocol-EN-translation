## 2026-12-14

### Floating Sandbox UI overhaul and VFX/Spine/Audio Inspector

- Overhauled the dev sandbox UI (`public/dev/sandbox.html`, `public/dev/sandbox.js`, `public/dev/sandbox-ui.js`, `public/dev/sandbox-units.js`) with floating draggable cards, facing-aware `cardPlace`, timeline auto-collapse in prep, slow-mo playback speeds, `A-B` timeline looping, `H` HUD toggle, camera zoom/pan/`R` reset, 1-click clean PNG snapshot, quick equip brush, quick dummy wave preset, cast-all-skills control, and scenario bookmarks.
- Added inert dev-only `view.debug.inspect` hooks (`public/js/render/app.js`, `public/js/render/spine.js`, `public/js/render/vfx/effect.js`, `public/js/render/vfx/system.js`, `public/js/render/vfx/wiring.js`) for live Spine track/slot/bone inspection, `GameObject` node mute/solo/spotlight, a recent FX ring buffer, screen-space `pickAt` depth stacks, camera focus/pan/zoom, and synchronized sim/audio trace capture.
- Added the floating dark-glass Rhodes Inspector Card, SVG/HTML Hover Picker overlay, and Event & Audio Trace view (`public/dev/sandbox-inspector.js`, `public/dev/sandbox-inspector.css`), plus unit tests (`test/render/sandbox-inspector.test.js`).

Kind: internal

Server cost: none
