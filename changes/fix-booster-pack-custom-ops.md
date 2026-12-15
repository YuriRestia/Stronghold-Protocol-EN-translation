## 2026-12-16

### Booster Pack now offers your slotted custom operators (#101)

- Using the Booster Pack cheat item on an operator now includes your non-banned slotted custom operators (`diyStock`) of that operator's tier in the rotating pick-one offers, alongside the shared pool.
- Before: `openBooster()` read only `m.pool.entries` and filtered out `!isDiy`, so Booster Pack never offered custom operators.

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) [src: server/match/player/items.js:171] | 0 / 0 MB/s [src: server/match/player/items.js:171] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s (0 / 0 GB/day) [src: server/match/player/items.js:171] | 0 / 0 MB/s [src: server/match/player/items.js:171] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: server/match/player/items.js:171] | 0 / 0 MB/s [src: server/match/player/items.js:171] |
| Server CPU | 0 % of one core [src: server/match/player/items.js:165] | 0 % of one core (iterates at most `DIY_LIMITS.slots` extra keys per cheat item use) [src: shared/protocol.js:354] |
| Memory | 0 MB added [src: server/match/player/items.js:165] | 0 MB added [src: server/match/player/items.js:165] |
| Disk | 0 MB/day added [src: server/match/player/items.js:165] | 0 MB/day added [src: server/match/player/items.js:165] |
| Bot budget | 0 ms/round [src: server/match/player/items.js:165] | 0 ms/round (AI seats never use Booster Pack) [src: test/match/booster-pack.test.js:90] |

- Cap: bounded by `DIY_LIMITS.slots` (4 custom slots per player) and `BOOSTER.choices` (3 offer slots per offer, existing `MAX_OFFER_SLOTS` cap) [src: shared/protocol.js:354].
- Estimated from code inspection (extends tier list built in memory on `g.equip` of the cheat Booster Pack item).
