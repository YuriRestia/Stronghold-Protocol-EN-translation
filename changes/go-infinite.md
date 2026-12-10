## 2026-12-07

### Bot bench: the go-infinite engine runner and its start-state grid

- A new bot tactic `go-infinite` (research only; in no shipped profile) runs the Foresight, Marvel and Investor engine inside one prep: it buys Flametail, Ashlock and Swire, sells what they leave, equips the coins, refreshes, and when the most stacked Alliance is at the cap it sells the member that switches it off so the next one can take the Stacks.
- With `flex` on it then banks Funds and takes every other Alliance of the match's pool to the Stack cap in the same prep (Sunt, which counts merged operators, is not done yet).
- `tools/infinite-grid.mjs make` writes the start-state scenarios and a compute job for a grid of Funds and Foresight, Marvel and Investor Stacks; `table` reads the records into one row per start state. `botbench` records now carry `disabledBonds`, the Alliances the match banned at random.

Kind: internal

Server cost: none
