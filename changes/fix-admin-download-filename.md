## 2026-12-16

### Admin dashboard: unique zip filenames for record downloads (#98)

- Admin record ZIP downloads now include the sorted day range (`YYYY-MM-DD`, `YYYY-MM-DD_to_YYYY-MM-DD`, or `all-time`), a UTC timestamp, and an 8-hex random suffix in `Content-Disposition`, and the dashboard client uses that header filename when saving the file.
- Before: downloading multiple times overwrote or conflicted on fixed names such as `records-all-time.zip` or `records-selected.zip`.

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) [src: server/admin/index.js:250] | 0 / 0 MB/s [src: server/admin/index.js:250] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s (0 / 0 GB/day) [src: server/admin/index.js:250] | 0 / 0 MB/s [src: server/admin/index.js:250] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: server/admin/index.js:250] | 0 / 0 MB/s [src: server/admin/index.js:250] |
| Server CPU | 0 % of one core [src: server/admin/index.js:69] | 0 % of one core (sorting at most `DOWNLOAD_MAX_FILES` day strings + formatting one timestamp + 4 random bytes per admin download) [src: server/admin/index.js:228] |
| Memory | 0 MB added [src: server/admin/index.js:69] | 0 MB added [src: server/admin/index.js:69] |
| Disk | 0 MB/day added [src: server/admin/index.js:250] | 0 MB/day added [src: server/admin/index.js:250] |
| Bot budget | 0 ms/round [src: server/admin/index.js:69] | 0 ms/round [src: server/admin/index.js:69] |

- Cap: only runs on authenticated `/admin/api/download` requests (0 impact on game rooms); date ranges and archive sizes remain bounded by existing query validation (`YYYY-MM-DD`, max 400 days), `DOWNLOAD_MAX_FILES` (65,535), and `DOWNLOAD_MAX_BYTES` (512 MB), plus a 24-character timestamp/8-hex suffix in the `Content-Disposition` header [src: server/admin/index.js:58].
- Estimated from code inspection (header filename formatting on admin-only route).
