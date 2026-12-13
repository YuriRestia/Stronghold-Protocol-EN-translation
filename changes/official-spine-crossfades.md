## 2026-12-13

### Animation blends as in the game

- Every operator, outfit, summon and enemy now blends from one animation into the next exactly as long as the game does, read from each model's own data: most models switch at once (1396 of 1431), some blend for 0.1 or 0.2 seconds, and a few blend only between certain animations (Exusiai's idle and attack, Texas's attack loop and idle) [src: data/spine-mix.json, from the CN client's SkeletonDataAssets]. Before, every unit blended a fixed 0.05 to 0.15 seconds, which softened hits and let some bodies drift into their next pose early.
- Models that blend in the game (0.1 or 0.2 seconds) now play the whole blend: the fork no longer hides parts of the body or cuts the blend short during it, a fix it only needed for its own fixed blends [src: data/spine-mix.json; public/js/render/spine.js _mixGuard].

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | estimated: one 8.5 KB gzipped fetch of /data/spine-mix.json per game page load, then 304s [src: data/spine-mix.json 55,316 bytes, 8,498 gzipped] | estimated: 20 page loads a day, 0.17 MB/day [unverified] |
| Bandwidth out / in, per room (8 players) | estimated: 0.07 MB once per room start [unverified] | estimated: 1.4 MB/day [unverified] |
| Bandwidth out / in, 300 players | estimated: 2.5 MB once; 300 loads within 10 s = 0.25 MB/s for those 10 s; 0.0026 GB/day at one load each [unverified] | estimated: 0.051 GB/day at 20 loads each [unverified] |
| Server CPU | estimated: a static file from the gzip cache, under 0.1 % of one core [unverified] | estimated: the same [unverified] |
| Memory | estimated: one 8.5 KB gzip cache entry [unverified] | estimated: the same [unverified] |
| Disk | 0 MB/day [src: public/js/render/spinemix.js loadSpineMix only reads] | 0 MB/day |
| Bot budget | 0 ms/round [src: no bot code changed] | 0 ms/round |

- Cap: one fetch per page (`loadSpineMix` keeps its promise) [src: public/js/render/spinemix.js]; the file stays under 1 MB or the generator refuses to write it [src: tools/local-extract/spine_mix.py MAX_OUT_BYTES].
- Estimated from the file's size; no messages, broadcasts or server code changed.
