## 2026-12-13

### Official effects keep the game's exact numbers

- The effect extractor now stores every number of an official effect exactly as the game client holds it, instead of rounding it to 6 digits. A value the game keeps on a whole number now stays on it, so sprite-sheet effects show the same picture as the game (Degenbrecher's skill 3 afterimages showed the pose before the one the game shows).
- Takes effect after the next effect extraction (`extract.py --only fx`).

Kind: player

Server cost: none (offline extraction tool only; no server, network or bot code)
