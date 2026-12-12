## 2026-12-12

### Preloading assets is much faster

- Once you start Preload Assets, it downloads as many files at once as your device and connection handle, up to 64,
  everywhere, matches included. It measures as it goes: it adds downloads while that makes it faster, and slows down
  when it stops helping or when your device struggles (during a match, as soon as the game itself would stutter).
  The art files are small, so the old download spent most of its time waiting on each file; a 1 500-file sample
  takes about 3 s instead of 18 s on a fast connection [src: public/js/resources/store.js:23].
- Before: 4 files at a time in the menus and only 1 during a match.

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out, per preloading player, warm Cloudflare (HIT) | ~0 MB/s from the server: Cloudflare serves the files (every sampled file was a HIT) [src: crew-docs/preload-full-speed-raw.jsonl]; the player pulls what their device and line carry: observed 1.1 MB/s (phone-sized profile on a 1.2 MB/s throttled line, settles at 16 lanes) to 12–15 MB/s (this desktop, reaches 64 lanes), was ~0.7 / ~2 MB/s at 4 lanes [src: crew-docs/preload-full-speed-raw.jsonl] | same |
| Bandwidth out, per preloading player, cold Cloudflare (MISS) | up to 11.7 MB/s from the server for the burst on a fast desktop (64 lanes), was 1.3 MB/s at 4 lanes [src: public/js/resources/store.js:28]; a slower device or line takes less | 11.7 MB/s per fast player until the edge holds the files (each file version MISSes once per Cloudflare tier, Smart Tiered Cache on) [unverified] |
| Bandwidth out, per room (4 players preloading at once, cold) | up to 4 × 11.7 = 47 MB/s burst (estimated) [src: per player × 4] | same |
| Bandwidth out, 300 players | warm: ~0 MB/s; cold, all 300 at once on fast lines: up to 300 × 11.7 = 3 510 MB/s asked for (estimated), so the server's uplink is the real cap; at 4 lanes it was 390 MB/s, also over it [src: per player × 300] | uplink-bound [unverified] |
| Bandwidth, GB/day | +0 GB/day: every file is still fetched once per player and once per Cloudflare tier; only the burst is shorter [src: public/js/resources/store.js:164] | +0 GB/day |
| Bandwidth in | unchanged in bytes (requests only, at most 64 in flight per player) [src: public/js/resources/lanes.js:27] | same |
| Server CPU (cold case only; HITs cost the server nothing) | sending one fixed-64-lane preload at 18.1 MB/s took 44 % of one core (11.8 CPU-s in 27 s; the match alone ~0 %), so up to ~29 % of one core per cold-preloading fast player at 11.7 MB/s, was ~3 % at 1.3 MB/s (estimated, same CPU-s in total) [src: crew-docs/preload-full-speed-raw.jsonl] | 3–4 fast cold preloads at once fill a core (estimated) [unverified] |
| Game ping on that server (cold case only) | local test, files straight from the server's disk (no Cloudflare), one player preloading during a match: the adaptive lanes settled at 16 at 12.7 MB/s and the other sockets' ping went from 1 ms to 2 / 9 ms (p50 / p95); a fixed 64 gave 27–34 / 63–77 ms, the old 4 lanes 2 / 3 ms [src: crew-docs/preload-full-speed-raw.jsonl] | several cold preloads at once after a release raise ping for everyone on that server until Cloudflare holds the changed files [unverified] |
| Memory | server: up to 64 responses in flight per player, typically ~2 MB (64 × ~30 KB) (estimated) [unverified] | bounded by the page's 32 MiB of small files plus one file over 4 MiB in flight: ~56 MiB per player (estimated) [src: public/js/resources/store.js:39] |
| Disk | 0 MB/day (the server writes nothing for it) [src: public/js/resources/store.js:1] | 0 MB/day |
| Bot budget | 0 ms/round (no bot code) [src: public/js/resources/store.js:1] | 0 ms/round |

- Cap: per player at most 64 small-file requests in flight (`MAX_LANES`; the controller starts at 8 and only doubles while that measurably speeds the download up) plus 1 for files over 4 MiB, at most 32 MiB of small files in flight (`SMALL_INFLIGHT_BYTES`), one downloading tab per browser (Web Lock), and only after the player pressed Start [src: public/js/resources/lanes.js:27].
- Peak MB/s now depends on the device and line: observed 1.1 MB/s (phone-sized profile, throttled) to 15 MB/s (this desktop) [src: crew-docs/preload-full-speed-raw.jsonl].
- Measured 2026-12-12 on the live site through Cloudflare (headless Chrome, fresh profile per run) and in a local 4-player co-op match against bots; the server rows for 300 players are arithmetic.

News:

- point: {term:预载资源} is now much faster: it downloads many files at once, also during a match
  zh: {term:预载资源}现在快得多：会同时下载许多文件，对局中也一样
  ja: {term:预载资源}が大幅に速くなりました：多数のファイルを同時にダウンロードします（対戦中も同様）
  ko: {term:预载资源}이 훨씬 빨라졌습니다: 여러 파일을 동시에 내려받으며, 대전 중에도 마찬가지입니다
  zh-TW: {term:预载资源}現在快得多：會同時下載許多檔案，對局中也一樣
