## 2026-12-13

### Attacks land with the official timing after the swing

- A normal attack now deals its damage one frame after the swing's strike frame, as in the official game, for operators and enemies alike; the attack rate is unchanged [src: docs/history/0.3.4.md §37.128].
- Arrows, bolts and every other projectile start flying one frame after they are fired, so a shot lands one frame later than before, even at point-blank range [src: docs/history/0.3.4.md §37.128].
- While a skill runs, attacks follow that skill's own attack animation, as in the official game: the hit comes at that animation's strike moment, and multi-hit attacks (Bagpipe S3, Swire the Elegant Wit S3, Texas the Omertosa S2, Młynar S2, Kroos the Keen Glint) land each hit at its own moment in the swing instead of all at once [src: docs/history/0.3.4.md §37.128].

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

- point: Attacks now land on the right frame of each swing, and multi-hit skills spread their hits across the swing
  zh: 攻击现在在出手动作的正确帧命中，多段攻击技能的各段伤害会随动作依次命中
  ja: 攻撃が振りの正しいフレームで命中し、多段攻撃スキルは各ヒットが動作に合わせて順に命中するようになりました
  ko: 공격이 공격 동작의 올바른 프레임에 명중하고, 다단 공격 스킬은 각 타격이 동작에 맞춰 차례로 명중합니다
  zh-TW: 攻擊現在在出手動作的正確幀命中，多段攻擊技能的各段傷害會隨動作依次命中
