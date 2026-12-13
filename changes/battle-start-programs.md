## 2026-12-13

### Smoother battle starts

- Two graphics programs that every battle used to build in its first moments, the crates' and the official effects' depth pass, are now prepared before the battle: each was a pause of about a tenth of a second when a battle or a Grand Alliance relay began [src: docs/history/0.3.4.md §37.123]. Nothing looks different.
- Units whose animations bend their art (cloaks, tails, flowing parts) now leave that work to the graphics card: in a crowded Grand Alliance relay each frame's preparation got about a fifth lighter, with the same look [src: docs/history/0.3.4.md §37.125].
- The coming battle's official effects now load during the preparation phase, a little at a time, instead of all at once in the battle's first second: in the 4K Grand Alliance test the battle's first seconds have about half the stutters, and its frames are steadier throughout [src: docs/history/0.3.4.md §37.124].

Kind: player

Server cost: none (browser rendering only; the test server's relay shortcut is test-only and never loaded by the real server)
