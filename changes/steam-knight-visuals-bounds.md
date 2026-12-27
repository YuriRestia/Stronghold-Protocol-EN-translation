## 2026-12-27

### Allied Steam Knight animations, VFX, bounds, and icon fix

- Wired the Allied Steam Knight's battle animations (`skStance`, `skBlow`, `skLeapUp`, `skDrop`, `skArty`, `skFight`) and `steamKnight` VFX events (`boost`, `vent`, `pileStance`, `stance`, `zanHold`, `zanHit`, `bunkerEnd`, `leapUp`, `airShot`, `airHit`, `landing`, `touchdown`, `overdrive`, `dashStart`, `dashTurn`, `retarget`, `drag`, `dragHit`, `shove`, `impact`, `arty`, `artyShot`, `artyHit`, `reborn`, `form2`) across all 6 skills, Form 2 rebirth, and Reed2 assist missiles, preloaded his FX on normal matches, and wired automatic fallbacks to the official on-disk `enemy_vtsk_*`, `enemy_acstmk_buff_1`, `enemy_acstma_launch`, and `enemy_acstma_back_end` prefabs when `stmkgt_*` prefabs are absent from `data/local-fx.json`.
- Aligned Charge Forth thrust wind-up/follow-through (`blow` phase), cornering `dashTurn`, and Tactical Leap airborne repositioning (at `skDrop` before `touchdown` so there is no sideways teleport).
- Scaled his walk animation playback speed with MSPD (floored at 100%), stopped him from walking mid-attack swing, clamped his movement/leap/charge to his own half on solo wide boss boards and off `start`/`end` tiles, regenerated `enemy_1533_stmkgt.attackAnim` in `data/enemies.json`, updated `forms.test.js` for runtime-grafted `Empire_*` clips, and fixed his missing square icon in the inspection card and DPS meter via `enemyIconUrl` fallback in `tokenAvatarUrl`.

Kind: player

Server cost: none (client rendering, sim bounds/FX events, generated enemy attackAnim, and UI icon lookup only)
