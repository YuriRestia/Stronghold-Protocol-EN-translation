## 2026-12-12

### Morpheus follow-up fixes

- Morpheus's attacks now follow the length of her own attack animation, as every other operator's do.
- The Nightmare keyword in Morpheus's skill texts now shows its official explanation when you hover or tap it.

Kind: player

Server cost: none (game data, tests and the data build only; battles run in the players' browsers)

Operator notes:

- `data/terms.json` takes ba.nightmare from the CN data of 2026-12-04 (`tools/versions/act2autochess.mjs` `pins.terms`,
  read by `tools/build-data.mjs` only for keywords no earlier pin defines).
