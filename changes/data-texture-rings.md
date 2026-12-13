## 2026-12-13

### Fewer stalls in big fights

- Battle units and official effects now write each frame's data into a fresh texture instead of one the graphics card may still be drawing from, which avoids waits that caused slow frames in crowded fights [src: docs/history/0.3.4.md §37.120]. The look is unchanged.

Kind: player

Server cost: none (browser rendering only; no server, network or bot code)
