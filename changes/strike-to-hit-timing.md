## 2026-12-13

### Attacks land with the official timing after the swing

- A normal attack now deals its damage one frame after the swing's strike frame, as in the official game, for operators and enemies alike; the attack rate is unchanged [src: docs/history/0.3.4.md §37.127].
- Arrows, bolts and every other projectile start flying one frame after they are fired, so a shot lands one frame later than before, even at point-blank range [src: docs/history/0.3.4.md §37.127].

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 GB/day) [src: server/sim only; no message added] | 0 / 0 MB/s |
| Bandwidth out / in, per room | 0 / 0 MB/s [src: no message added] | 0 / 0 MB/s |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 GB/day) [src: no message added] | 0 / 0 MB/s |
| Server CPU | 0 % of one core added, estimated: one flag test per projectile per step, one per enemy strike [src: server/sim/projectiles.js _move, server/sim/ai.js enemyAttack] | 0 % [unverified] |
| Memory | 0 MB: one boolean per projectile and per enemy [src: server/sim/projectiles.js add] | 0 MB |
| Disk | 0 MB/day [src: nothing written] | 0 MB/day |
| Bot budget | 0 ms/round added, estimated: the same steps run, no new search [src: server/sim/ai.js startAllyCast] | 0 ms/round [unverified] |

- Cap: the work stays one check per projectile and per attack each step; the step count of a battle is unchanged [src: server/sim/battle/lifecycle.js time limit].
- Estimated from the code, not measured.

News:

- point: Attacks and projectiles now land with the official game's timing after each swing
  zh: 攻击与弹道的命中时机现与官方一致（出手后的判定时间）
  ja: 攻撃と弾道の命中タイミングが公式と同じ（振りの後の判定時間）になりました
  ko: 공격과 투사체의 명중 타이밍이 공식 게임과 같아졌습니다(공격 동작 후 판정 시점)
  zh-TW: 攻擊與彈道的命中時機現與官方一致（出手後的判定時間）
