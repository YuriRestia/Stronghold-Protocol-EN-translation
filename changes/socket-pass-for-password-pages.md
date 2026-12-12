## 2026-12-12

### Several servers behind one password

- New setting `SP_SOCKET_PASS_SECRET`, for servers with regions whose page is behind a password (a private test server): the other servers' hosts and the direct game hosts (`SP_REGION_SOCKETS`), which can't ask for the password, take a game connection only with a short-lived pass the page gets after the password, so nobody types it twice. The link between the servers still works through them (it is signed). Off unless set.

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | +0.000001 MB/s out (+0.00009 GB/day): `/healthz` grows by 62 B with the pass, read once a minute per open page [src: server/socketPass.js socketPassReport, measured with JSON.stringify; public/js/ui/buildGuard.js:28]; the game connection's own bytes are unchanged, only its route [src: server/http/websocket.js] | the same, plus one extra connect (a hello and its welcome) when a page moves from the page's host to the direct host, once per visit without a kept pass [unverified] |
| Bandwidth out / in, per room (4 players) | +0.000004 MB/s out (+0.00036 GB/day) [src: per player × 4] | the same [src: per player × 4] |
| Bandwidth out / in, 300 players | +0.0003 MB/s out (+0.027 GB/day) [src: per player × 300] | the same [src: per player × 300] |
| Server CPU | 3.7 µs per `/healthz` for the pass (HMAC-SHA256), 300 pages a minute = 1.1 ms a minute, about 0.002 % of one core [src: measured, 10,000 calls on the dev PC] | the same, plus one HMAC check per socket opened on a gated host [unverified] |
| Memory | 0 MB: no state kept per pass or socket [src: server/socketPass.js] | 0 MB |
| Disk | 0 MB/day [src: server/socketPass.js writes nothing] | 0 MB/day |
| Bot budget | 0 ms/round [src: no bot code changed] | 0 ms/round |

- Cap: one pass per `/healthz` answer, which a page reads once a minute [src: public/js/ui/buildGuard.js:28]; passes are checked, never stored on the server.
- Off unless `SP_SOCKET_PASS_SECRET` is set: live sets nothing new, so live's numbers do not change.

Operator notes:

- Only the private staging servers use it (stronghold-en-private tools/staging.mjs): Singapore and US, like live's regions, with their game connections on grey-cloud hosts instead of through Cloudflare. Staging's socket bytes leave the servers either way; Cloudflare only stops carrying them. Its art stays cached by Cloudflare.
