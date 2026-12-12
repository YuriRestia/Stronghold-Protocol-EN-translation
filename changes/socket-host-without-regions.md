## 2026-12-12

### A server's game connection can skip the CDN without regions

- New setting `SP_SOCKET_HOST`: a single server can send the game connection and the ping test to a second host name that reaches it directly, while the page and its art keep coming through a CDN or proxy. A browser that cannot reach that host uses the page's own, and tries the direct one again later. Before: only servers with `SP_REGIONS` could do this (`SP_REGION_SOCKETS`).
- New setting `SP_SOCKET_PASS_SECRET`, for a page behind a password: the direct host then takes a game connection only with a short-lived pass the page gets after the password, so nobody needs to type the password twice. Off unless set.

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | +0.0000019 MB/s out (+0.00016 GB/day): `/healthz` grows by 111 B with the host and pass, read once a minute per open page [src: server/socketHost.js socketHostReport, measured with JSON.stringify; public/js/ui/buildGuard.js:28]; the game connection's own bytes are unchanged, only its route [src: server/http/websocket.js] | the same, plus one extra connect (a hello and its welcome) when a page moves from the page's host to the socket host once per visit [unverified] |
| Bandwidth out / in, per room (4 players) | +0.0000074 MB/s out (+0.00064 GB/day) [src: per player × 4] | the same [src: per player × 4] |
| Bandwidth out / in, 300 players | +0.00056 MB/s out (+0.048 GB/day) [src: per player × 300] | the same [src: per player × 300] |
| Server CPU | 3.7 µs per `/healthz` for the pass (HMAC-SHA256), 300 pages a minute = 1.1 ms a minute, about 0.002 % of one core [src: measured, 10,000 calls on the dev PC] | the same, plus one HMAC check per socket opened on the socket host [unverified] |
| Memory | 0 MB: no state kept per pass or socket [src: server/socketHost.js] | 0 MB |
| Disk | 0 MB/day [src: server/socketHost.js writes nothing] | 0 MB/day |
| Bot budget | 0 ms/round [src: no bot code changed] | 0 ms/round |

- Cap: one pass per `/healthz` answer, which a page reads once a minute [src: public/js/ui/buildGuard.js:28]; passes are checked, never stored.
- Off unless `SP_SOCKET_HOST` is set: live sets nothing new (it keeps `SP_REGIONS` and `SP_REGION_SOCKETS`, and a server with regions ignores the new settings), so live's numbers do not change.

Operator notes:

- Only the private staging server uses it (stronghold-en-private tools/staging.mjs `site`): its game connection goes to a grey-cloud host straight to Singapore instead of through Cloudflare, like live's. Staging's socket bytes leave the server either way; Cloudflare only stops carrying them. Its art stays cached by Cloudflare.
