## 2026-12-09

### Clemence's second skill no longer leaves enemies inside walls

- When Clemence stood on a tile enemies cannot walk on (for example the fence tiles of the boss field), the second skill could pick up an enemy right at the start and drop it on Clemence's own tile. The enemy then stayed inside the blocked area or walked straight through it.
- Now enemies only board the cabin once it is over ground they can walk on, and they leave it where the cabin stops, as before.

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) [src: server/sim/content/kits/ops/op-clemnt.js:100 one tile check added, no message added] | 0 / 0 MB/s [src: server/sim/content/kits/ops/op-clemnt.js:100] |
| Bandwidth out / in, per room | 0 / 0 MB/s [src: server/sim/content/kits/ops/op-clemnt.js:100] | 0 / 0 MB/s [src: server/sim/content/kits/ops/op-clemnt.js:100] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: server/sim/content/kits/ops/op-clemnt.js:100] | 0 / 0 MB/s [src: server/sim/content/kits/ops/op-clemnt.js:100] |
| Server CPU | 0 % of one core: battles run in the players' browsers [src: docs/design/network.md:352] | 0 % [unverified] |
| Memory | 0 MB [src: server/sim/content/kits/ops/op-clemnt.js:100 nothing stored] | 0 MB [src: server/sim/content/kits/ops/op-clemnt.js:100] |
| Disk | 0 MB/day [src: server/sim/content/kits/ops/op-clemnt.js:100 writes nothing] | 0 MB/day [src: server/sim/content/kits/ops/op-clemnt.js:100] |
| Bot budget | 0 ms/round: no bot code changed, one tile lookup per moving cabin per tick [unverified] | 0 ms/round [unverified] |

- Cap: one check per moving cabin per tick, only while the second skill's cabin travels [src: server/sim/content/kits/ops/op-clemnt.js:76].
- Estimated, not measured: the change adds one tile lookup and can only skip boarding.
