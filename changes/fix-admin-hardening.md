## 2026-12-09

### Admin dashboard: sanitize login audit log, enforce YYYY-MM-DD query days, fix last-7-days UI filter

- Sanitized untrusted `body.name` (stripping CR/LF and ASCII control characters) before logging failed login attempts in `server/admin/index.js` so attackers cannot forge extra audit-log lines.
- Validated every day in `?days=...` against `YYYY-MM-DD` (returning HTTP 400 on non-date entries) so arbitrary strings cannot reach `filesForDays` or the `Content-Disposition` filename.
- Deleted expired session entries immediately on lookup in `server/admin/auth.js`.
- Fixed "Download last 7 days" in `public/admin/admin.js` to filter by the last 7 UTC calendar days instead of taking the last 7 non-empty recorded days, and guarded zero-width canvas drags in `currentIndexAt`.

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) [src: no gameplay network code touched] | 0 / 0 MB/s [src: same] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s (0 / 0 GB/day) [src: same] | 0 / 0 MB/s [src: same] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: same] | 0 / 0 MB/s [src: same] |
| Server CPU | 0 % of one core (regex check on at most 400 day strings and 40-char log sanitization on failed logins) [src: server/admin/index.js] | unchanged from #39 (`changes/admin-dashboard.md`) [src: changes/admin-dashboard.md] |
| Memory | 0 MB added; expired sessions are freed earlier on lookup [src: server/admin/auth.js] | unchanged (`MAX_SESSIONS` = 1,000, `MAX_DOWNLOADS` = 1,000, `MAX_FAIL_KEYS` = 10,000) [src: server/admin/auth.js] |
| Disk | 0 MB/day added [src: no new disk writes] | same |
| Bot budget | 0 ms/round [src: no bot code changed] | 0 ms/round |

- Cap: at most 400 `YYYY-MM-DD` day strings per `?days=` query and 40 characters logged per failed login attempt [src: server/admin/index.js].
- Estimated by code inspection (constant-time input validation and log sanitization on admin-only routes).
