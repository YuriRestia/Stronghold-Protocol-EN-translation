## 2026-12-13

### Rockrock's attack bolts are visible again

- With official effects on, Rockrock's attacks now fly the game's lightning bolts from her and her drone to the target,
  in her default look and her outfit. Before, only the hit showed: the bolt flew invisible.
- The same fix draws every official effect made only of trails (440 of the game's effects, among them attacks and
  skills of Goldenglow, Leizi the Thunderbringer, Passenger, Wiš'adel, Archetto, Vigil and Horn).

### Rockrock's Skill 2 overload shows at the right moment

- Her overload glow now starts when the overload does, halfway through Skill 2, and the burst as it wears off plays
  only after an overload. Before, the overload glow showed from the cast and the burst played at every end of the
  skill.

### Rockrock's missing sounds

- Her drone's hits, her Skill 2 attacks and drone hits, and the start and end of her overload now play the game's own
  sounds, in her outfit too. Before, the drone was silent and Skill 2 used her normal attack sounds.

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) [src: docs/design/network.md §14 — battles run in the players' browsers, no b.snap for combat] | 0.0006 / 0 MB/s only in the legacy SP_COMBAT=server mode, per watcher while one Rockrock is overloaded (one fxs row of about 30 B in each b.snap, 20 a second at 2× speed) [src: server/sim/battle/events.js:222; server/match/fields.js:11 SNAP_EVERY 3 ticks] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s [src: as above] | 0.0024 / 0 MB/s legacy mode only [src: per watcher × 4] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: as above] | 0.18 / 0 MB/s legacy mode only, if every player watched an overloaded Rockrock at once [src: per watcher × 300] |
| Server CPU | 0 % of one core [src: one buff field added to an existing addBuff call] | 0 % [unverified] |
| Memory | 0 MB [src: one string field on one buff] | 0 MB [unverified] |
| Disk | 0 MB/day [src: no file writes changed] | 0 MB/day |
| Bot budget | 0 ms/round [src: no bot code changed] | 0 ms/round |

- Cap: one row per Rockrock, only while her Skill 2 overload lasts (half of the skill) [src: server/sim/content/kits/ops/chess_char_2_10-rockr.js].
- Estimated from the code; the legacy mode is off by default.

News:

- point: {name:char_4040_rockr}'s attack bolts are visible again, her Skill 2 overload glow starts on time, and her drone and overload have their sounds
  zh: {name:char_4040_rockr}的攻击弹道重新可见，技能2的过载特效会在正确时机出现，浮游单元与过载也有了音效
  ja: {name:char_4040_rockr}の攻撃の弾道が再び見えるようになり、スキル2のオーバーロードのエフェクトが正しいタイミングで出て、浮遊ユニットとオーバーロードに効果音が付きました
  ko: {name:char_4040_rockr}의 공격 탄도가 다시 보이고, 스킬 2 과부하 이펙트가 제때 나타나며, 부유 유닛과 과부하에 효과음이 생겼습니다
  zh-TW: {name:char_4040_rockr}的攻擊彈道重新可見，技能2的過載特效會在正確時機出現，浮游單元與過載也有了音效
