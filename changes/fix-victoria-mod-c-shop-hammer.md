## 2026-12-16

### Victoria Mod C: upgrade existing shop Victorian Hammers when Victoria activates (#92)

- Existing unsold Victorian Hammer slots in the shop (including slots rolled before `[Victoria]` became active or frozen from an earlier round) now upgrade to their golden version as soon as `[Victoria]` activates mid-prep, and revert if `[Victoria]` deactivates before purchase.
- Before: shop Victorian Hammers were only upgraded at slot-roll time (`_rollItemSlot`), so activating `[Victoria]` mid-prep left already-shown hammers unupgraded.

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) [src: server/match/player/economy.js:126] | 0 / 0 MB/s [src: server/match/player/economy.js:126] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s (0 / 0 GB/day) [src: server/match/player/economy.js:126] | 0 / 0 MB/s [src: server/match/player/economy.js:126] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: server/match/player/economy.js:126] | 0 / 0 MB/s [src: server/match/player/economy.js:126] |
| Server CPU | 0 % of one core [src: server/match/player/economy.js:125] | 0 % of one core (iterates at most `shop.slots.length` items on `recompute()` when `victoriaMod === 'C'`) [src: server/match/player/round.js:124] |
| Memory | 0 MB added [src: server/match/player/economy.js:116] | 0 MB added (one optional base-id string field on an upgraded hammer shop slot) [src: server/match/player/economy.js:116] |
| Disk | 0 MB/day added [src: server/match/player/economy.js:126] | 0 MB/day added [src: server/match/player/economy.js:126] |
| Bot budget | 0 ms/round [src: server/match/player/economy.js:126] | 0 ms/round [src: server/match/player/economy.js:126] |

- Cap: scans at most `shop.slots.length` (at most 5 shop slots) during `recompute()`, only in matches with `victoriaMod === 'C'` [src: server/match/player/round.js:124].
- Estimated from code inspection (in-memory shop slot sync reusing existing dirty state).
