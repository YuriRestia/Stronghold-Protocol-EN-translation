## 2026-12-06

### Bot bench: a strategy per seat, forced bands in coop

- `botbench --seat-bots 0:legacy,1:evobot` gives each bot seat its own strategy, and `--band` now also works in coop configs, for every seat or per seat (`--band 0:band_cannot,1:band_ermengard`; seats not listed pick as usual). A seat the config does not have is refused before any match runs. For forced-pick sweeps in coop games.

Kind: internal

Server cost: none
