## 2026-12-27

### Add web Spine and icon assets for Allied Steam Knight

- Populated `enemies.enemy_1533_stmkgt` web `icon` and `spine` entries in `data/assets.json` (while preserving `spineLocal`), updated `data/assets-pool.json`, and removed the local-only exemption in `tools/assets/coverage.mjs` (#135).
- Enabled `publishFacing` and `unit.facing` updates on `steamKnightHybrid.js` so the Steam Knight's Spine model turns cleanly when walking or targeting (#135).

Kind: player

Server cost: none
