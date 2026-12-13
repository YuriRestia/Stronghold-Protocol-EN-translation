## 2026-12-13

### Mudrock's S3 sleep and more effect timings as in the game

- Mudrock's S3 sleep effect now stays on her for her whole sleep, and her wake-up effects play the moment she wakes, as in the game [src: docs/design/client.md §Official battle effects]. Before, the sleep effect vanished right after the cast and the wake-up came at the end of the skill.
- Parts of 71 effects that the game shows a moment after the start now wait that moment, and 10 effects that start another effect after a short wait now keep that wait [src: docs/design/client.md §Official battle effects].

Kind: player

Server cost: none (browser rendering only; no server, network or bot code)
