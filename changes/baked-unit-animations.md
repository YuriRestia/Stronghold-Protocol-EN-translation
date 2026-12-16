## 2026-12-12

### Lighter unit animation in big fights

- Battle units now take their poses from animations prepared ahead of time instead of working each pose out every frame, which halves the cost of animating them in big fights [src: docs/history/0.3.4.md §37.117]. Their movements, effects timing and sounds are unchanged.

Kind: player

Server cost: none (browser rendering only; no server, network or bot code)
