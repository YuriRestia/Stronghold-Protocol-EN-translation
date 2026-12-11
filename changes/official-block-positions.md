## 2026-12-11

### A stunned enemy is no longer held by an operator it slid past

- An enemy that is pushed or pulled while it is stunned or frozen now slides past your operators like any other, and is
  blocked only where it stops.
- Before: an operator it slid past could block it on the way. It slid on all the same, and stayed held by that operator
  from tiles away.

### Blocked enemies stand where they do in the official game

- An operator deployed onto an enemy now pushes it out to the official distance, half a tile from the operator's centre,
  straight out from where it stood. An enemy that would stand on top of another one your operator blocks steps aside by
  the official distance. Flying enemies and leaders follow the same rule.
- Before: the distances were estimates, the enemy went to the nearest edge of the tile instead of straight out, next to
  a wall it was not pushed at all, and flying enemies and leaders were left out.

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) [src: server/sim/battle/blocking.js _blockShift: no message added, battle events stay in the browser, docs/design/network.md:352] | 0 / 0 MB/s [src: same] |
| Bandwidth out / in, per room | 0 / 0 MB/s [src: server/sim/battle/blocking.js _blockShift] | 0 / 0 MB/s [src: same] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: server/sim/battle/blocking.js _blockShift] | 0 / 0 MB/s [src: same] |
| Server CPU | 0 % of one core: battles run in the players' browsers [src: docs/design/network.md:352] | 0 % [unverified] |
| Memory | 0 MB [src: server/sim/battle/blocking.js _blockShift: nothing stored] | 0 MB [src: same] |
| Disk | 0 MB/day [src: server/sim/battle/blocking.js _blockShift: writes nothing] | 0 MB/day [src: same] |
| Bot budget | 0 ms/round: no bot code changed, one short calculation each time an enemy gets blocked, as before [unverified] | 0 ms/round [unverified] |

- Cap: one calculation per enemy that gets blocked, over the enemies that unit already blocks [src: server/sim/battle/blocking.js _blockShift].
- Estimated, not measured: it replaces a calculation of the same size.
