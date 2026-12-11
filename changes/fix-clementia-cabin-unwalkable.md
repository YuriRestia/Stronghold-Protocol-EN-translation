## 2026-12-09

### Clementia's second skill no longer leaves enemies inside walls

- When Clementia stood on a tile enemies cannot walk on (for example the fence tiles of the boss field), the second skill could pick up an enemy right at the start and drop it on Clementia's own tile. The enemy then stayed inside the blocked area or walked straight through it.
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

News:

- point: {name:char_4231_clemnt}'s second skill no longer leaves enemies stuck inside blocked tiles
  zh: {name:char_4231_clemnt}的二技能不会再让敌人卡在无法通行的地块里
  ja: {name:char_4231_clemnt}のスキル2で、敵が通行不可のマスに取り残される不具合を修正しました
  ko: {name:char_4231_clemnt}의 2스킬 사용 시 적이 통행할 수 없는 타일에 갇히던 문제를 수정했습니다
  zh-TW: {name:char_4231_clemnt}的二技能不會再讓敵人卡在無法通行的地塊裡
