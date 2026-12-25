## 2026-12-23

### Align P0-D action ceiling with botTasks MAX_BATCH_MOVES

- Updated `fish-edition/ai-players/14-rlbot-architecture-decisions.md` and `15-v-state-and-tactics-v2.md` to separate tight failure/reversible-cycle guards from a sourced default per-prep ceiling matching `server/match/match/botTasks.js` `MAX_BATCH_MOVES = 200` (`BOT_UID_BLOCK = 4096`), rather than an arbitrary `64` or `96` limit that would throttle Investor/Foresight cycling.

Kind: internal

Server cost: none
