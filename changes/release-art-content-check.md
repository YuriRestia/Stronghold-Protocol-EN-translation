## 2026-12-01

### The release uploads local art whose content changed at the same size

- The art step of `scripts/release.mjs` now hashes a same-size file under `public/assets/local/` (sha256, PC and art
  server) when the PC's copy is newer than the server's and than the last release that ended with nothing left to
  upload on that server (`logs/release-art-checked.json` on the PC). A differing file is uploaded and printed as
  "changed content" with its size, the dry run included.
- Before: a file went only when the server lacked it or had another size, so the scene files re-extracted at the same
  size (scene extract version 5) would have stayed old on the server while the new `data/local-assets.json` and shader
  went up.
- The server's file list now carries each file's mtime (`find -printf %T@`); the hashing commands carry their file
  list inside the command (gzip + base64, at most 24,000 characters each), so a dry run still writes nothing on the
  server.

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 MB/s (0 GB/day) [src: scripts/release.mjs runs on the operator's PC at release time only] | 0 MB/s |
| Bandwidth out / in, per room (4 players) | 0 MB/s [src: no game server code changed] | 0 MB/s |
| Bandwidth out / in, 300 players | 0 MB/s (0 GB/day) [src: no game server code changed] | 0 MB/s |
| Server CPU | 0 % of one core while playing; at a release about 0.1–0.3 CPU s to hash 136 files / 79.9 MB (estimated at 300–1000 MB/s of sha256sum) [unverified] | 1.3–4.5 CPU s and 1.3 GB read for all 43,635 local files, once (same rate) [unverified] |
| Memory | 0 MB [src: sha256sum and xargs only, no resident process] | 0 MB |
| Disk | 0 MB/day on the server [src: scripts/release.mjs sumsCommands writes no file] | 0 MB/day |
| Bot budget | 0 ms/round [src: no bot code changed] | 0 ms/round |

- Cap: only same-size files under public/assets/local whose PC copy is newer than both the server's copy and the last
  checked release are hashed, at most every local file once [src: scripts/release-art.mjs contentCandidates]; the
  hashing takes 1 ssh command for the 136 scene files and 32 for all 43,635 local files [src: sumsCommands measured on
  the PC 2026-12-01]; the PC record is under 1 KB, at most 16 servers [src: scripts/release-art.mjs checkedText].
- The server's file list grows by about 22 bytes a line, about 1.5 MB more ssh output per round for about 70,000 files (26,620 manifest files plus 43,635 local files counted on the PC), with no extra disk reads: find already stats each file for its size [unverified]
- PC side: sha256 of the 136 scene files (79.9 MB) took 0.2 s [src: measured on the PC 2026-12-01].
