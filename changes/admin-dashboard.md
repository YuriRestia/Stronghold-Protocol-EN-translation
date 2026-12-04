## 2026-12-02

### Admin dashboard: download and delete match records from the browser

- A new page lets an authorized admin download match records and delete exactly what they downloaded. Off unless
  the server owner names at least one admin; a per-day disk-usage chart (drag to select a day range) feeds the
  download. Logins are per-admin, throttled after repeated failures, and need HTTPS or a local/private-network
  connection.

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) [src: no gameplay network code touched] | 0 / 0 MB/s [src: same] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s (0 / 0 GB/day) [src: same] | 0 / 0 MB/s [src: same] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: same] | 0 / 0 MB/s [src: same] |
| Server CPU | 0 % of one core, no admin logged in (the route is never reached) [src: server/admin/index.js: everything behind the login/transport gates] | ~140 % of one core (the main thread plus the libuv read pool) for ~1.6 s, once per download of the whole 100 MB default cap (10,000 ~10 KB files) [src: measured: server/admin/zip.js streamZip against 10,000 random 10 KB files, one-off benchmark script] |
| Memory | 0, no admin logged in | at most one record file's bytes at a time (streamed to the response as it is read, never the whole archive) [src: server/admin/zip.js streamZip: one fsp.readFile per entry, written to res immediately] |
| Disk | 0 MB/day added; download reads, delete only removes files a prior download already covered [src: server/admin/index.js download/del, server/records.js deleteFiles] | same — delete never removes more than the exact file list a completed download named |
| Bot budget | 0 ms/round [src: no bot code changed] | 0 ms/round |

- Cap: `DOWNLOAD_MAX_BYTES`, 512 MB per download (a sanity limit on how long one download runs; well above the
  records folder's own 100 MB default cap) [src: server/admin/index.js]. Whether any of this runs at all is capped
  by `SP_ADMIN_TOKENS` / `SP_ADMIN` — unset or off, the whole page 404s before any of the above executes.
- Only runs when an admin is logged in; a server that never sets `SP_ADMIN_TOKENS` never executes any of this
  dashboard's code beyond the one 404 check already run for every request (the same cost the plugin studio's own
  `isStudioPath` check already has).
- Login failures are throttled per network key (10 in 10 minutes), swept so the tracking map cannot grow without
  bound [src: server/admin/auth.js createAdminState].
- Measured with a one-off benchmark script against 10,000 placeholder files sized like a real solo record, ~10 KB
  [src: docs/DEPLOY.md: "about 10 KB for a solo match"]; larger or smaller downloads scale roughly linearly.

Operator notes:

- The whole point is giving an admin a way to pull records without ssh-ing into the server: set
  `SP_ADMIN_TOKENS=name:token,...` (each token 20+ random characters) and open `/admin/` on that admin's own machine.
