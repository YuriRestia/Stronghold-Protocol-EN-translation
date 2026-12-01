## 2026-11-30

### Official effects: damped particles move the same at any frame rate

- A particle slowed by its effect's "limit velocity" now slows by the same amount per second whatever the screen's frame rate, as in the game: the damping is per 1/30 s. Before, every drawn frame applied the whole damping, so on a fast monitor such particles stopped almost at once (for example, a ring that should slide outward stood still). [src: official UnityPlayer.dll 2021.3.39 game build with its UnityPlayer.pdb: ClampVelocityModule::Update, RVA 0xAFBA40 (1 − dampen, |dt| × 30.0, powf); public/js/render/vfx/psys.js; docs/design/vfx-format.md ClampVelocityModule]

Kind: player

Server cost: none (client rendering only)
