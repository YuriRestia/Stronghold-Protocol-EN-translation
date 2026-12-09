## 2026-12-09

### AI teammates no longer join the Unite Phase after a battle nobody could run

- In co-op, an AI teammate's battle runs in a player's browser. When no browser could run it (the tab was hidden, or it
  did not answer in time), the AI's round counted as a perfect round: it lost no LP, earned perfect-round rewards and was
  picked as a Unite Phase helper, even when its own board, watched by a teammate, was leaking every enemy.
- Now such a round still costs the AI no LP, but it is not a perfect round: the AI is never a Unite Phase helper and
  earns no perfect-round reward for it.

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) [src: server/match/match/botBattles.js:146 sets a flag, sends nothing] | 0 / 0 MB/s |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s [src: server/match/match/botBattles.js:146] | 0 / 0 MB/s |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: server/match/match/botBattles.js:146] | 0 / 0 MB/s |
| Server CPU (one loop over at most 8 players per unrun field) | 0 % of one core [unverified] | 0 % |
| Memory | 0 MB [src: server/match/match/botBattles.js:146 changes an existing field] | 0 MB |
| Disk | 0 MB/day [src: server/match/match/botBattles.js:146 adds no log line or file write] | 0 MB/day |
| Bot budget | 0 ms/round [src: no bot or Worker code changed] | 0 ms/round |

- Cap: the loop runs once per field that gets the stand-in result, over that field's players (at most 8)
  [src: server/match/match/botBattles.js:146].
- Not measured with the traffic meter: the change sends no message.
