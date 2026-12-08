## 2026-12-09

### Compute runner: fix chunkInfo stack overflow, out-of-order status count, failing/blocked exit, spawn error handling

- Replaced `chunkInfo(job, i)`'s recursive `chunkInfo(job, i - 1)` call in `tools/compute.mjs` with an O(1) `chunkFile(job, i)` helper so long-running unbounded jobs do not overflow the call stack.
- Added `countDone()` so `compute status` counts out-of-order completed chunks instead of stopping at the first missing chunk.
- Fixed `run()` reporting "every job is finished" (exit 0) when all remaining jobs failed 3 times, and prevented infinite polling when an `after` dependency fails, is disabled, or forms a cycle (now exits loudly with code 2).
- Added a `child.on('error')` handler in `launch()` with a single-settle guard so spawn errors clean up `fd`, `running`, and temp files instead of crashing the daemon; resolved `job.ref` across all configured git remotes and symlinked `public/vendor` when present.

Kind: internal

Server cost: none
