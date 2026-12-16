## 2026-12-16

### Guard delayed Unite-phase end callback against duplicate settle (Refs #97)

- Guarded `MatchLargeRoom._afterUnite` so delayed `COMBAT_END` callbacks that fire after the match has already left `PHASE.UNITE`, ended, or moved on to another `unitePlan` return immediately instead of calling `this.settle(plan, res)` again.
- Before: an off-phase or ended call still fell through into `this.settle(plan, res)` via `!this.squads || this.phase !== PHASE.UNITE || this.ended`.

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) [src: server/match/match/largeRoom.js:246] | 0 / 0 MB/s [src: server/match/match/largeRoom.js:246] |
| Bandwidth out / in, per room (8 players) | 0 / 0 MB/s (0 / 0 GB/day) [src: server/match/match/largeRoom.js:246] | 0 / 0 MB/s [src: server/match/match/largeRoom.js:246] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: server/match/match/largeRoom.js:246] | 0 / 0 MB/s [src: server/match/match/largeRoom.js:246] |
| Server CPU | 0 % of one core [src: server/match/match/largeRoom.js:246] | 0 % of one core (one O(1) phase/ended/plan guard preventing duplicate settlement) [src: server/match/match/largeRoom.js:246] |
| Memory | 0 MB added [src: server/match/match/largeRoom.js:246] | 0 MB added [src: server/match/match/largeRoom.js:246] |
| Disk | 0 MB/day added [src: server/match/match/largeRoom.js:246] | 0 MB/day added [src: server/match/match/largeRoom.js:246] |
| Bot budget | 0 ms/round [src: server/match/match/largeRoom.js:246] | 0 ms/round [src: server/match/match/largeRoom.js:246] |

- Cap: at most one check per scheduled `DELAYS.COMBAT_END` callback from an already-bounded Unite field end [src: server/match/match/largeRoom.js:246].
- Estimated from code inspection (early return guard).
