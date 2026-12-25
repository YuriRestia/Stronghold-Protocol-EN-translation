## 2026-12-17

### Victoria Mod B & Siege Mod V hybrid Steam Knight prototype (#99, #100)

- Prototype branch implementing Fish's hybrid `SkillRuntime` Allied Steam Knight (`server/sim/content/steamKnightHybrid.js`), multi-skill SP + Overcharge + temporary control immunity (`units.js`, `skills.js`, `status.js`), Swift/Durable addon-bond hooks (`bonds/addon/battle.js`), Victoria Mod B (`victoriaMod: 'B'`), and Siege Mod V (`uniequip_fishv_siege`) alongside Yuri's vertical slice (`steamKnight.js`) for human-board benchmarking. [src: server/sim/content/steamKnightHybrid.js]
- Iterated to a 6-skill ASPD-scaled (floored at 1×) runtime: S1 Pressurization, S2 Furious Defense, S3 Unto My Last Breath, S4 Tactical Leap with Overcharge, S5 Charge Forth, S6 Artillery (60 SP / 0 init reusing S3 missile properties), plus +50 % stacking MSPD on Speedy Victorian Hammer Reforge. [src: server/sim/content/steamKnightHybrid.js] [unverified]
- Contains prototype `[ASSUMED]` values awaiting maintainer sign-off and draft EN strings (`public/i18n/en.json`) awaiting human review per `fish-edition/PLAYER_TEXT.md`.

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s [src: no new socket messages in shared/protocol.js; opt-in via lobby rules] | 0 / 0 MB/s [src: same] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s [src: same] | 0 / 0 MB/s [src: same] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 GB/day) [src: same] | 0 / 0 MB/s [src: same] |
| Server CPU | 0 % of one core in vanilla rooms [src: gated by opt-in `victoriaMod: 'B'` / `uniequip_fishv_siege`] | same as a normal battle tick when opted in [unverified] |
| Memory | 0 MB in vanilla rooms [src: same] | < 1 MB per opted-in battle (`battle._skMem`) [unverified] |
| Disk | 0 MB/day [src: nothing writes at run time] | 0 MB/day |
| Bot budget | 0 ms/round [src: no bot strategy code changed] | 0 ms/round |

- Estimated from code inspection (no new socket messages or background loops).
- Cap: gated behind opt-in lobby rules (`victoriaMod: 'B'`) and prototype Siege Mod V (`uniequip_fishv_siege`); vanilla rooms never enter `steamKnightHybrid.js`. [src: server/sim/content/bonds/core.js]
