## 2026-12-05

### Bot bench scenarios: start at a later round, shop levels, Alliance layers

- A scenario file (`botbench --scenario`) can now start the match at a later round (`"jump": { "round": 13 }`; the earlier rounds and their settlements are skipped, so it is a synthetic start state), raise the shop level (`{ "round": 13, "level": 8 }`), add Alliance layers at once (`{ "round": 13, "layers": "<Alliance id>", "count": 150 }`), and give any amount of funds. For tests of an engine that nobody reaches in a natural game.

Kind: internal

Server cost: none
