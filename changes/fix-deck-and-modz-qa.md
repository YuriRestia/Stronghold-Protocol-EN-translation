## 2026-12-10

### Fix deck modal close blocking, Perma alliance tags, and Mod Z QA/text fixes

- Make `<DeckModal>` clickable above `.shopbar` (`pointer-events: auto` on `.modal` and hoisted mount beside `<SettingsModal>`) (#78).
- Distinguish permanent module-granted Alliances (`Perma` / solid violet) from Isomorph-granted ones in detail chips, bond popups, and `bondMembers()` (#81).
- Render Mod Z stat bonuses (`attrRows(m.attr)`) inside `ModZPicker` rows (#73).
- Unify EN module naming to `"Mod Z / W / V"`, clarify the Mod Z loadout override intro (#75), fix Degenbrecher's pronouns (#79), and rewrite Viviana Mod V starting from Fish's human-written draft (#80), with English text sign-off tracked in `fish-edition/untracked/issue-80-texts.md`.

Kind: internal

Server cost: none
