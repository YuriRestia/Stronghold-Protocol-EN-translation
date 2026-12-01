## 2026-12-01

### Match records: a disk usage hard cap

- `SP_RECORDS_MAX_MB` (default 100) bounds the match-records folder's size. After every match write, and once at
  server startup, the oldest records are deleted -- whole day-folders first, then by file age within the oldest
  remaining day -- until the folder is back at or under the cap. Lowering the value takes effect on the next
  restart. Before this, an opted-in server's `logs/records/` grew without bound.

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) [src: no network code touched] | 0 / 0 MB/s [src: same] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s (0 / 0 GB/day) [src: same] | 0 / 0 MB/s [src: same] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: same] | 0 / 0 MB/s [src: same] |
| Server CPU | well under 1 % of one core, once per match end [src: measured: 10,000 10 KB files (the 100 MB default cap at a typical solo record size), directory walk 204.0 ms] | ~0.4 s once per match end, only on a server already at its cap, deleting the oldest half [src: measured: same 10,000-file folder, prune() 372.7 ms] |
| Memory | negligible (one stat() struct per file, held briefly) [unverified] | a few MB at 10,000 files in the folder [unverified] |
| Disk | 0 MB/day added; this change only deletes [src: server/records.js RecordStore.prune: unlink only, no new writes] | folder size is now bounded by `SP_RECORDS_MAX_MB` (100 MB default) instead of unbounded [src: server/records.js RECORDS_DEFAULT_MAX_MB] |
| Bot budget | 0 ms/round [src: no bot code changed] | 0 ms/round |

- Cap: the setting itself, `SP_RECORDS_MAX_MB` [src: server/records.js recordsMaxBytesFrom].
- Only runs on a server with `SP_RECORDS` already on (opt-in, off by default); the directory walk and any deletes
  happen after the match's own record write, not on a player-facing request path.
- Measured with a one-off benchmark script against 10,000 placeholder files; CPU/memory at other folder sizes estimated by scaling.
