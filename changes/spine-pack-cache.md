## 2026-12-13

### Smoother big fights

- Battle units now reuse what they drew last frame instead of sending it to the graphics card again, which removes a stall that slowed crowded fights: about a quarter more frames in a Grand Alliance relay on a desktop PC, and far fewer slow frames [src: docs/history/0.3.4.md §37.119]. The units look the same.

Kind: player

Server cost: none (browser rendering only; no server, network or bot code)
