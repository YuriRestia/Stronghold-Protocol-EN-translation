## 2026-12-12

### CI runs once per staging push; the release reads that run

- Every push to `staging` runs the full CI (all test shards, Node 24 guards, golden, tooling). Pushes to `feature/**`
  run the quick tier plus the fast golden subset, unless an open pull request from the branch already runs CI. Pull
  requests and runs by hand are unchanged; `dev-0.2` pushes still run the full CI.
- The release checks the full CI run of the staging commit it ships: green goes on without waiting for the dev-0.2
  run, still running waits, red or missing stops before the changelog and the news. A release with other changes
  waits for the dev-0.2 run as before. `--skip-ci` still works and says the code is untested.
- A test server started with `SP_BUILD_LABEL` (the private staging server) shows that label, its commit, date and
  newest change in the title screen's top-left corner. Live servers never set it and show nothing new.

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 MB/s on live: no label is written there [src: server/serverInfo.js buildLabelFrom] | 0 MB/s on live; staging: about 20 bytes more in the server-info.json a page already fetches once [src: server/serverInfo.js BUILD_LABEL_MAX 24 + key] |
| Bandwidth out / in, per room (4 players) | 0 MB/s [src: no network message added] | 0 MB/s |
| Bandwidth out / in, 300 players | 0 MB/s (0 GB/day) [src: no network message added] | 0 MB/s (0 GB/day) |
| Server CPU | 0 % of one core [src: one env read at start, server/serverInfo.js] | 0 % |
| Memory | 0 MB [src: one string of at most 24 characters] | 0 MB |
| Disk | 0 MB/day [src: server-info.json is rewritten at start only, as before] | 0 MB/day |
| Bot budget | 0 ms/round [src: no bot code changed] | 0 ms/round |

- Cap: the label is at most 24 characters and only exists where `SP_BUILD_LABEL` is set [src: server/serverInfo.js BUILD_LABEL_MAX].
- Estimated from the code (no traffic meter run: no message or broadcast was added).
- CI minutes are GitHub's (the repository is public); nothing runs on our servers.
