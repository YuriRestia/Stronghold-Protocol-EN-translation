## 2026-12-27

### Format Victoria Mod B and C with RichText in Lobby Rules

- Updated `ModuleChoice` in `public/js/ui/lobbyRules.js` to render module descriptions via `<RichText>` instead of a plain `<p>`, preserving line breaks and rich-text highlights (#132).
- Added line breaks and official `<@ba.vup>` / `<@autochess.dgreen>` / `<@autochess.gray>` color tags to `VICTORIA_B_TEXT` and `VICTORIA_C_TEXT` in `shared/ruleData.js` and `public/i18n/*.json`, and stripped markup when generating plain `desc` in `ruleDataPatch` (#132).

Kind: player

Server cost: none
