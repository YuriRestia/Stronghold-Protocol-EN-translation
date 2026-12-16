# Victoria Mod B & Siege Mod V hybrid Steam Knight prototype (#99, #100)

Kind: internal

## Summary

Prototype branch implementing Fish's hybrid SkillRuntime Allied Steam Knight
(`server/sim/content/steamKnightHybrid.js`), multi-skill SP + Overcharge +
temporary control immunity (`units.js`, `skills.js`, `status.js`), Swift/Durable
addon-bond hooks (`bonds/addon/battle.js`), Victoria Mod B (`victoriaMod: 'B'`),
and Siege Mod V (`uniequip_fishv_siege`) alongside Yuri's vertical slice
(`steamKnight.js`) for human-board benchmarking.

Not ready to merge directly: built atop `feature/steam-knight-slice` (#110) and
contains prototype `[ASSUMED]` values awaiting maintainer sign-off plus unreviewed
draft EN strings (`en.json`).

Server cost: none (offline/sim prototype branch; not deployed).
