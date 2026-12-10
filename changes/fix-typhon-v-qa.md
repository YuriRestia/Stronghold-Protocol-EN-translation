## 2026-12-09

### Typhon Mod V: stop triggering Viviana Mod V's match effects, add loop cap and layer allowance

- Scoped Viviana Mod V's free Nearl the Radiant Knight grant (`grantModZBonds`) and permanent Mlynar/Nearl/Degenbrecher Alliance grants (`applyModVBonds`) to `uniequip_fishv_vvana` instead of any `kind === 'V'` module, so obtaining or owning Elite Typhon Mod V no longer spawns a free Nearl or permanently grants Viviana V's Alliances.
- Checked active module status in `typhonVRefresh` / `typhonVCombos`, fixed `typhonVRefresh` to exclude Typhon's own base slot (`baseIdOf(piece.id)` instead of golden `piece.id`), added the `// loop-cap` annotation required by `test/plugins/loopCaps.test.js`, and declared `layerAllow: { own: 8 }` on `uniequip_fishv_typhon`.

Kind: internal

Server cost: none
