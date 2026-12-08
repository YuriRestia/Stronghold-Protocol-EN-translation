## 2026-12-08

### Admin dashboard QA fixes (follow-up to #39 / #54)

- Fixed a stale-selection data-loss bug where deleting selected days left out-of-bounds chart indices in `public/admin/admin.js` and sent `?days=`, which `server/admin/index.js` silently treated as `'all'`; empty `?days=` now returns HTTP 400 and `doDelete()` clears the selection.
- Fixed `server/admin/zip.js` hanging on `once(res, 'drain')` if a client aborts mid-download during backpressure; aborted downloads now stop promptly and invalidate their `downloadId`, and mid-stream errors destroy the open response.
- Enforced `DOWNLOAD_MAX_FILES` (65,535) up front before streaming a classic ZIP, guarded `decodeURIComponent` in query/cookie parsing against unhandled `URIError` responses, fixed `readBody` overflow handling (HTTP 413 instead of parsing a truncated prefix), bounded `sessions`/`downloads`/`fails` map sizes, rotated sessions on re-login, and aligned `/me` method, `/logout` JSON content-type, `Origin` scheme, and `Secure` cookie-clear checks.

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) [src: no gameplay network code touched] | 0 / 0 MB/s [src: same] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s (0 / 0 GB/day) [src: same] | 0 / 0 MB/s [src: same] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: same] | 0 / 0 MB/s [src: same] |
| Server CPU | 0 % of one core (no added work on the hot path; aborts stop disk reads earlier) [src: server/admin/zip.js streamZip] | unchanged from #39 (`changes/admin-dashboard.md`) [src: changes/admin-dashboard.md] |
| Memory | 0 MB added; in-memory maps are now strictly bounded even within TTL windows [src: server/admin/auth.js] | bounded by `MAX_SESSIONS` (1,000), `MAX_DOWNLOADS` (1,000), `MAX_FAIL_KEYS` (10,000) [src: server/admin/auth.js] |
| Disk | 0 MB/day added [src: no new disk writes] | same |
| Bot budget | 0 ms/round [src: no bot code changed] | 0 ms/round |

- Cap: `DOWNLOAD_MAX_FILES = 65535` (classic ZIP EOCD 16-bit limit, enforced before streaming), `MAX_SESSIONS = 1000`, `MAX_DOWNLOADS = 1000`, `MAX_FAIL_KEYS = 10000` [src: server/admin/index.js, server/admin/auth.js, server/admin/zip.js].
- Estimated by code inspection (all changes tighten existing bounds or stop work early on client abort; baseline download numbers measured in `changes/admin-dashboard.md`).
