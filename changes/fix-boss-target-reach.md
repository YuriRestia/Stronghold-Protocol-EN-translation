## 2026-12-09

### Bosses pick their targets over their whole attack range

- Several bosses could hit an operator at the very edge of their range but left that operator out when choosing a target. OpFor: Gun showed it most: it kept firing at someone whose DEF it had already corroded to 0, while an operator with higher DEF stood a step further away. It now switches to the highest DEF anywhere in its range, and its attack speed starts over as it should.
- The same fix applies to OpFor: Armor (random attack and shell), 'Armor Cleaver' and 'Armor Crusher' (attacks that hit everyone in range), Alistair (royal decree and sword), Jesselton Williams (group stun) and the Withered Knight (blast arrows).

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) [src: server/sim/content/enemies/helpers.js:287 a wider radius, no message added] | 0 / 0 MB/s [src: server/sim/content/enemies/helpers.js:287] |
| Bandwidth out / in, per room | 0 / 0 MB/s [src: server/sim/content/enemies/helpers.js:287] | 0 / 0 MB/s [src: server/sim/content/enemies/helpers.js:287] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: server/sim/content/enemies/helpers.js:287] | 0 / 0 MB/s [src: server/sim/content/enemies/helpers.js:287] |
| Server CPU | 0 % of one core: battles run in the players' browsers [src: docs/design/network.md:352] | 0 % [unverified] |
| Memory | 0 MB [src: server/sim/content/enemies/helpers.js:287 nothing stored] | 0 MB [src: server/sim/content/enemies/helpers.js:287] |
| Disk | 0 MB/day [src: server/sim/content/enemies/helpers.js:287 writes nothing] | 0 MB/day [src: server/sim/content/enemies/helpers.js:287] |
| Bot budget | 0 ms/round: no bot code changed, the same one search per boss attack [unverified] | 0 ms/round [unverified] |

- Cap: one target search per boss attack or skill check, as before [src: server/sim/content/bosses.js:762].
- Estimated, not measured: the change only widens the radius of searches that already ran.

News:

- point: {name:enemy_9017_achunt} now switches to the operator with the highest DEF anywhere in its attack range
  zh: {name:enemy_9017_achunt}现在会转而攻击其攻击范围内防御力最高的干员
  ja: {name:enemy_9017_achunt}が、攻撃範囲内で最も防御力の高いオペレーターに攻撃対象を切り替えるようになりました
  ko: {name:enemy_9017_achunt}이(가) 이제 공격 범위 내에서 방어력이 가장 높은 오퍼레이터로 공격 대상을 바꿉니다
  zh-TW: {name:enemy_9017_achunt}現在會轉而攻擊其攻擊範圍內防禦力最高的幹員
