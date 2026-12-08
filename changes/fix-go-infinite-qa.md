## 2026-12-09

### Bot bench and go-infinite: loop cap, flex board-placement fix, Windows CLI check, seat validation

- Added the `// loop-cap` annotation on `engineSteps` in `server/match/botTacticsInfinite.js` required by `test/plugins/loopCaps.test.js`.
- Fixed `flexSteps` checking `!ps.board.has(String(q.uid))` (`ps.board` is keyed by `"row,col"` tile coordinates, not UIDs, so already-deployed pieces were re-moved on every buy) and checked all owned pieces when avoiding duplicates.
- Made `tools/infinite-grid.mjs`'s CLI entrypoint check cross-platform (`path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)`) and skipped non-directory entries in `table()`.
- Rejected negative and blank seat indices in `tools/botbench.mjs` `--seat-bots` and `--band`.

Kind: internal

Server cost: none
