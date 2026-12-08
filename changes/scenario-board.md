## 2026-12-07

### Bot bench: scenarios can gift a whole board

- A scenario gift `board` puts a list of operators on given tiles with their equipment, at the start of a round's prep, so a board can be benched against a fixed round with `botbench --scenario`.
- A scenario can pin the layout and final boss (`stage`, `boss`) and give every Alliance of the pool 999 Stacks (`layers: "*"`). `tools/board-bench.mjs` writes a compute job that benches candidate boards on one layout against one boss, and prints wins and LP left per candidate.
- `tools/board-fight.mjs` scores a board against a recorded ultimate-difficulty boss fight with no match around it (about a quarter of a second), with the Alliance Stacks of the record or every active Alliance at the cap.

Kind: internal

Server cost: none
