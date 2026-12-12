## 2026-12-12

### Morpheus follow-up fixes

- Morpheus's attacks now follow the length of her own attack animation, as every other operator's do.
- The Nightmare keyword in Morpheus's skill texts now shows its official explanation when you hover or tap it.
- Placing Morpheus no longer puts a Coretton card on your bench. As in the base game, Corettons appear only in battle,
  when enemies are knocked out in her range or when her third skill summons them.

Kind: player

Server cost: none (game data, tests and the data build only; battles run in the players' browsers)

Operator notes:

- `data/terms.json` takes ba.nightmare from the CN data of 2026-12-04 (`tools/versions/act2autochess.mjs` `pins.terms`,
  read by `tools/build-data.mjs` only for keywords no earlier pin defines).
- The Coretton (`token_10073_morphs_ghost`) is missing from the mode's `shopStateTokenDict`, so the build read it as a
  hand card; `tools/build-data.mjs` `TOKEN_DISPLAY_CORRECTIONS` now marks it HIDDEN, like Necras's summon
  (`data/backups.json`: `displayType` HIDDEN, `placeable` false).
