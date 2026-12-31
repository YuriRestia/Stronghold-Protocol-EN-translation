## 2026-12-31

### Steam Knight loops carry their loop-cap comments

- The nine `while` loops added to `server/sim/content/steamKnight.js` and `server/sim/content/steamKnightHybrid.js` by PR #150 (Steam Knight batch 2, #144) now name their loop cap, so the static guard in `test/plugins/loopCaps.test.js` passes on `staging` again. Comment-only change; no gameplay or data change.

Kind: internal

Server cost: none (comments only; no runtime code changed)
