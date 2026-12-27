## 2026-12-27

### Allied Steam Knight animations, VFX, bounds, and icon fix

- Wired the Allied Steam Knight's battle animations (`skStance`, `skBlow`, `skLeapUp`, `skDrop`, `skArty`, `skReborn`) and `steamKnight` VFX events across all 6 skills, Form 2 rebirth, and missiles, preloaded his FX on normal matches, and added procedural/existing-prefab fallbacks when `stmkgt_*` prefabs are absent from `data/local-fx.json`.
- Scaled his walk animation playback speed with MSPD (floored at 100%), stopped him from walking mid-attack swing, clamped his movement/leap/charge to his own half on solo wide boss boards and off `start`/`end` tiles, and fixed his missing square icon in the inspection card and DPS meter via `enemyIconUrl` fallback in `tokenAvatarUrl`.

Kind: player

Server cost: none (client rendering, sim bounds/FX events, and UI icon lookup only)
