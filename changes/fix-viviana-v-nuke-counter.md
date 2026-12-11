## 2026-12-10

### Restore Viviana Mod V boss nuke damage counter VFX (#82)

- Restored the rising damage counter, decade-milestone pulse rings, bomb drop and white charge-up over the final lock window, and detonation rings/shards/screen flash/world shake above the boss for Viviana Mod V's Glimmering Touch (`vvanaNuke` FX + `public/js/render/fx/nukeCounter.js`) [src: server/sim/content/modZ.js VVANA_V].

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | ~0.0002 / 0 MB/s (~0.002 / 0 GB/day; `vvanaNuke` ~105 B JSON per event, 10 Hz throttle during active 25 s wait every 50 s cooldown on Final Assault boss rounds only when Viviana Mod V is active) [src: server/sim/content/modZ.js uniequip_fishv_vvana] | ~0.001 / 0 MB/s (~0.008 / 0 GB/day; at most 252 events = ~26.5 KB per 50 s cast when boss damage changes every tick) [src: server/sim/content/modZ.js] |
| Bandwidth out / in, per room (4 players) | ~0.0008 / 0 MB/s (~0.008 / 0 GB/day; up to 4 seats on boss round) [src: server/sim/content/modZ.js] | ~0.004 / 0 MB/s (~0.032 / 0 GB/day; all 4 players fielding Viviana Mod V simultaneously on boss round) [src: server/sim/content/modZ.js] |
| Bandwidth out / in, 300 players | ~0.06 / 0 MB/s (~0.5 / 0 GB/day; active only under optional `modZ` cheat rule during boss rounds) [src: server/sim/content/modZ.js] | ~0.3 / 0 MB/s (~2.4 / 0 GB/day; 300 players all fielding Viviana Mod V on Final Assault simultaneously) [src: server/sim/content/modZ.js] |
| Server CPU | 0 % of one core (reuses existing `pp.bossDamage` arithmetic plus one `battle.time` subtraction & integer compare per tick while `aim` is queued) [src: server/sim/content/modZ.js] | < 0.01 ms per tick for `Math.round` + `battle.fx` [src: server/sim/content/modZ.js] |
| Memory | 0 MB (4 scalar fields on existing `aim` object) [src: server/sim/content/modZ.js] | same |
| Disk | 0 MB/day (display-only FX event; zero new persistence) [src: server/sim/content/modZ.js] | same |
| Bot budget | 0 ms/round [src: no bot code changed] | 0 ms/round |

- Cap: bounded by a 10 Hz per-Viviana emission throttle (`battle.time - lastEmitAt >= 0.1`), 25 s wait window, 50 s cooldown, and `battle.sharedBoss` guard (`<= 252` events per cast) [src: server/sim/content/modZ.js].
- Estimated by code inspection from the `vvanaNuke` payload size (`~105` bytes) and `VVANA_V` cooldown/delay constants [src: server/sim/content/modZ.js].
