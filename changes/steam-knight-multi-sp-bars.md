## 2026-12-27

### Show stacked SP bars for multi-skill units

- Added `extraSp` to battle snapshots (`extraSpView` in `server/sim/snapshot.js`) and vertically stacked SP bars in `UnitView` so all enabled skills of multi-skill allies (such as Allied Steam Knight S2–S6 under Victoria Mod B / Siege Mod V) are visible (#136).

Kind: player

Server cost:

- Measured or estimated: estimated
- Typical per player: 0.0004 MB/s (0.03 GB/day) — optional ~40-byte `extraSp` entry at 10 Hz only while a Victoria Mod B or Siege Mod V Allied Steam Knight is deployed; CPU 0 %, memory 0 MB, disk 0 MB/day, bot 0 ms/round [unverified]
- Worst case per player: 0.0008 MB/s (0.07 GB/day) at 20 Hz; CPU 0 %, memory 0 MB, disk 0 MB/day, bot 0 ms/round [unverified]
- Typical per room (8 players): 0.0008 MB/s (0.07 GB/day); CPU 0 %, memory 0 MB, disk 0 MB/day, bot 0 ms/round [unverified]
- Worst case per room (8 players): 0.0064 MB/s (0.55 GB/day); CPU 0 %, memory 0 MB, disk 0 MB/day, bot 0 ms/round [unverified]
- Typical for 300 players: 0.012 MB/s (1.04 GB/day); CPU 0 %, memory 0 MB, disk 0 MB/day, bot 0 ms/round [unverified]
- Worst case for 300 players: 0.096 MB/s (8.3 GB/day); CPU 0 %, memory 0 MB, disk 0 MB/day, bot 0 ms/round [unverified]
- Cap: at most 1 snapshot entry per deployed Allied Steam Knight (at most 5 extra skill entries)
