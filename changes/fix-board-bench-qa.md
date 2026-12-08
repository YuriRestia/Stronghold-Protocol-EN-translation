## 2026-12-09

### Board bench & scenario QA fixes (follow-up to #61)

- Fixed `tools/scenario.mjs` `placeBoard()` checking `?.ok === false` (which silently treated `{ error }` returns from `PlayerState.move`/`equip` as success), removed the fallback that moved an already-placed copy when `acquireChess` returned `null`, validated `dir` (`UP`/`DOWN`/`LEFT`/`RIGHT`), fixed `layers: '*'` reporting `ok: false` when a bond already had stacks before reaching the cap, and added `hold: true` on `board` gifts so bot prep does not overwrite a gifted candidate board.
- Updated `tools/board-bench.mjs` to set `hold: true` on candidate boards, default `--difficulty` to `ABYSS` (matching its usage header), guard `table()` on missing/non-directory entries, and use a Windows-safe CLI entrypoint check.
- Fixed `tools/board-fight.mjs` to recount active Alliances from the candidate `units` (with DIY overlays, `grantedBonds`, and `tpl.lobbyRules`) instead of reusing the template bot's active Alliances for `layers == null`, filtered `templatesOf()` to `ABYSS` by default, and fixed Windows ESM imports (`pathToFileURL`) and CLI entrypoint check.

Kind: internal

Server cost: none
