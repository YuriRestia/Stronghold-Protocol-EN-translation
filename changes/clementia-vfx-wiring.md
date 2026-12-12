## 2026-12-12

### Clementia's skill effects match the official game

- Clementia's S2 exile pod now flies out as she casts, and her whirlpool appears as soon as the pod stops. On a page
  opened straight into a fight (a reconnect, watching a teammate) every operator's effects are loaded up front, so no
  first cast arrives late any more.
- Her S2 marks show where the official game puts them: the pod's mark on her while it flies (switching to the "full"
  mark once the pod's load is full), and a mark on each enemy riding the pod until it stops. Before, all three played
  on her for the whole skill.
- Enemies carried by the pod no longer flash a yellow teleport streak each step, and her whirlpool, S3 bombardment and
  Erosion damage no longer draw a placeholder spark on every hit: the official game shows nothing there.
- Enemies caught in her S2 attacks' splash show the attack's own hit effect, as in the official game, instead of a
  placeholder spark.
- Her first talent's hit effect now plays on a target when its bonus damage triggers.
- Flying left, the pod is drawn upright instead of upside down.

### No more gold ribbons on invincible units

- Invincible units no longer wear two spinning gold ribbons. The official game has no look for invincibility itself;
  the units whose invincibility shows (a revived leader, some bosses' shields) keep their own official effect. Before,
  the ribbons showed on anything invincible, Clementia's S2 riders included.

### Clementia's missing skill sounds

- Her S2 pod launch and whirlpool, her S3 mark and the fall and impact of each of its three strikes, S3's closing
  sound when its last bombardment is spent, and her first talent's hit now play their official sounds. Before, all of
  them were silent.
- Delayed parts of an operator's effect sounds now follow the battle speed, as enemy ones already did.

### Attack swing sounds at the start of the swing

- Every unit's swing sound (a sword's shing, a gun's shot, an enemy's strike) now plays when its attack starts, as in
  the official game, and the impact follows when the blow lands. Before, the swing played together with the impact and
  was buried under it: Clementia's sword shing came about half a second late, and operators whose official swing sound
  waits a moment (Amiya, Nearl, Ch'en) sounded later still.

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s [src: docs/design/network.md §14 — battles run in the players' browsers; b.ev / b.snap are not sent for combat] | 0.0002 / 0 MB/s, legacy `SP_COMBAT=server` only (estimated: 20 hinted 'dmg' events/s × 7 B + 16 rider marks × 40 B × 20 snapshots/s while the pod flies, 1.5 s per cast) |
| Bandwidth out / in, per room | 0 / 0 MB/s [src: as above] | 0.0013 / 0 MB/s legacy only (estimated: 8 Clementias × the per-player worst case, while their pods fly) |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 GB/day) [src: as above] | 0.06 MB/s legacy only (estimated: 300 × the per-player worst case, every player fielding her at once; under 1 GB/day as pods fly 1.5 s per cast) |
| Server CPU | 0 % [unverified: one array push per hinted event in server-run bot fields] | 0.01 % of one core [unverified] |
| Memory | 0 MB [src: server/sim/attack/health.js pushHitFx keeps nothing] | 0 MB |
| Disk | 0 MB/day [src: no file writes added] | 0 MB/day |
| Bot budget | 0 ms/round [unverified: the hints are display fields the bots never read] | 0 ms/round [unverified] |

- Cap: the hints ride on events the sim already sends (no new event); the marks on at most 15 riders per cast (her
  S2 `max_passenger_cnt`) [src: official skill_table skchr_clemnt_2 attack@max_passenger_cnt].
- Display only: golden results unchanged (the golden canon counts events, not their fields, and leaves out b.snap fxs).
- An enemy's swing event (`atkCast`) gains its strike kind, a short string (`,"none"`, 7 B) [src: server/sim/ai.js
  enemyAttack]: legacy `SP_COMBAT=server` only, at most 0.0004 MB/s per field (estimated: 60 enemies swinging once a
  second × 7 B), no new event; the swing sound plays from the event the browser already receives.

News:

- point: {name:char_4231_clemnt}'s S2 pod, marks and whirlpool now look as in the official game
  zh: {name:char_4231_clemnt}的二技能放逐舱、标记与漩涡现在与官方一致
  ja: {name:char_4231_clemnt}のS2の放逐ポッド、マーク、渦が公式と同じ見た目になりました
  ko: {name:char_4231_clemnt}의 2스킬 추방 포드, 표식, 소용돌이가 이제 공식과 같게 보입니다
  zh-TW: {name:char_4231_clemnt}的二技能放逐艙、標記與漩渦現在與官方一致
- point: Attack swing sounds now play as the swing starts, before the impact, as in the official game
  zh: 攻击挥击音效现在于出手时播放，先于命中音效，与官方一致
  ja: 攻撃の振り音が公式と同じく、命中音より先に攻撃開始時に鳴るようになりました
  ko: 공격 휘두르는 소리가 이제 공식과 같이 공격 시작 시, 타격음보다 먼저 재생됩니다
  zh-TW: 攻擊揮擊音效現在於出手時播放，先於命中音效，與官方一致
