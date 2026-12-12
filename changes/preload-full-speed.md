## 2026-12-12

### Preloading assets is much faster

- Once you start Preload Assets, it now downloads up to 64 files at once instead of 4, everywhere, matches included.
  The art files are small, so the old download spent most of its time waiting on each file; a 1 500-file sample now
  takes about 3 s instead of 18 s [src: public/js/resources/store.js:23].
- Before: 4 files at a time in the menus and only 1 during a match.

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out, per preloading player, warm Cloudflare (HIT) | ~0 MB/s from the server: Cloudflare serves the files (all 1 500 / 1 873 sampled files were HITs) [src: crew-docs/preload-full-speed-raw.jsonl]; the player pulls 11.9–14.6 MB/s from Cloudflare instead of ~2 MB/s [src: public/js/resources/store.js:23] | same |
| Bandwidth out, per preloading player, cold Cloudflare (MISS) | 11.7 MB/s from the server for the burst, was 1.3 MB/s at 4 lanes [src: public/js/resources/store.js:26] | 11.7 MB/s per player until the edge holds the files (each file version MISSes once per Cloudflare tier, Smart Tiered Cache on) [unverified] |
| Bandwidth out, per room (4 players preloading at once, cold) | 4 × 11.7 = 47 MB/s burst (estimated) [src: per player × 4] | same |
| Bandwidth out, 300 players | warm: ~0 MB/s; cold, all 300 at once: 300 × 11.7 = 3 510 MB/s asked for (estimated), so the server's uplink is the real cap; at 4 lanes it was 390 MB/s, also over it [src: per player × 300] | uplink-bound [unverified] |
| Bandwidth, GB/day | +0 GB/day: every file is still fetched once per player and once per Cloudflare tier; only the burst is shorter [src: public/js/resources/store.js:158] | +0 GB/day |
| Bandwidth in | unchanged in bytes (requests only, up to 64 in flight per player) [src: public/js/resources/store.js:32] | same |
| Server CPU (cold case only; HITs cost the server nothing) | sending one 64-lane preload at 18.1 MB/s took 44 % of one core (11.8 CPU-s in 27 s; the match alone ~0 %), so ~29 % of one core per cold-preloading player at 11.7 MB/s, was ~3 % at 1.3 MB/s (estimated, same CPU-s in total) [src: crew-docs/preload-full-speed-raw.jsonl] | 3–4 cold preloads at once fill a core (estimated) [unverified] |
| Game ping on that server (cold case only) | serving one 64-lane player from the server's own disk at 14.6–18.1 MB/s raised the other sockets' ping on that process from 1 ms to 1–34 ms p50 / 48–77 ms p95; at 4 lanes 2 / 3 ms (local test, files straight from disk, no Cloudflare) [src: crew-docs/preload-full-speed-raw.jsonl] | several cold preloads at once after a release raise ping for everyone on that server until Cloudflare holds the changed files [unverified] |
| Memory | server: up to 64 responses in flight per player, typically ~2 MB (64 × ~30 KB) (estimated) [unverified] | 64 × 4 MiB = 256 MiB per player (estimated) [unverified] |
| Disk | 0 MB/day (the server writes nothing for it) [src: public/js/resources/store.js:1] | 0 MB/day |
| Bot budget | 0 ms/round (no bot code) [src: public/js/resources/store.js:1] | 0 ms/round |

- Cap: per player 64 small-file requests in flight (`PRELOAD_LANES`) plus 1 for files over 4 MiB, at most 32 MiB of small files in flight (`SMALL_INFLIGHT_BYTES`), one downloading tab per browser (Web Lock), and only after the player pressed Start [src: public/js/resources/store.js:32].
- Measured 2026-12-12 on the live site through Cloudflare (headless Chrome, fresh profile per run) and in a local 4-player co-op match against bots; the server rows for 300 players are arithmetic.

News:

- point: {term:预载资源} is now much faster: it downloads many files at once, also during a match
  zh: {term:预载资源}现在快得多：会同时下载许多文件，对局中也一样
  ja: {term:预载资源}が大幅に速くなりました：多数のファイルを同時にダウンロードします（対戦中も同様）
  ko: {term:预载资源}이 훨씬 빨라졌습니다: 여러 파일을 동시에 내려받으며, 대전 중에도 마찬가지입니다
  zh-TW: {term:预载资源}現在快得多：會同時下載許多檔案，對局中也一樣
