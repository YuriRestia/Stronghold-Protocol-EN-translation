## 2026-12-13

### Degenbrecher's Skill 3 dash shows its whole slash effect

- With official effects on, Degenbrecher's Skill 3 now plays the game's dash effect once across the whole dash, in her
  default look and her outfit. Before, every slash restarted it and cut it after a moment, so only its first slash
  ever showed, and once no enemy was left in reach she kept dashing with no effect at all.
- The finisher no longer draws an extra gold burst on top of the game's own finisher effect.
- Her dark afterimages during the dash now stand upright as in the game. Before, they lay sideways on the ground.
- After the dash she now plays her finisher animation: she reappears, swings, and the finisher hits just after the
  swing, 0.4 s in, as in the game. Her next attack waits until the animation ends. Before, the finisher hit as the dash
  ended and her next attack cut the animation off, so it never showed [src: data/assets.json Skill_3_End 1.567 s; the
  hit 12 client logic steps of 0.0333333 s in: CN TimeManager Fixed Timestep, the kit's END_HIT header].

### Particle effects that turn in 3D

- Official effects whose particles are turned in 3D now show at the game's angle. This touches 494 effects across many
  operators and enemies, such as Thorns the Lodestar, Ascalon, Astgenne the Lightchaser, Irene, Dusk, Lemuen and Mudrock [src: work count of
  the extracted effects, 2026-12-13].

- Her Skill 3 crouch now plays in full before she vanishes, and she vanishes as the first slash lands, as in the
  game. Before, she vanished a little early, before any slash. All her animation changes now cut without blending, as
  her model does in the game.

- Her Skill 3 dash now lasts 3.2 s, the length of its animation, as in the game: the 10 slashes stay 0.3 s apart and she
  reappears when the dash animation ends. Before, she came back after 3 s, 0.2 s early [src: the kit's DASH header].
- Some of her Skill 3 afterimages showed the wrong pose (one tile before the game's on her sprite sheet). Every
  effect that picks a sprite-sheet frame now lands on the frame the game picks.

### Degenbrecher's missing sounds

- Skill 3 now plays the game's own sounds: the dash start and its held dash sound, every slash, every pull and the
  finisher, in her outfit too. Before, only the skill's start sound played.
- The finisher's two sounds now come apart as in the game: its blade clang as she reappears, then its hit as the
  finisher strikes. Before, both played at the strike and the clang was lost under the hit.
- Skill 1 now also plays its strike sound, not only its wind-up.

### Attack sounds with several takes

- Attacks whose game sound has several takes now pick one each time, as the game does, instead of always the first:
  Degenbrecher's and Virtuosa's attacks, Vina Victoria's slashes and some enemies among them (15 sounds in all).

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) [src: docs/design/network.md §14 — battles run in the players' browsers, no b.ev for combat] | 0.00002 / 0 MB/s only in the legacy SP_COMBAT=server mode, per watcher of a Degenbrecher Skill 3: 4 display events of about 60 B in its 3 s [unverified] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s [src: as above] | 0.0001 / 0 MB/s legacy mode only [unverified] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: as above] | 0.006 / 0 MB/s legacy mode only, if every player watched a Degenbrecher Skill 3 at once [unverified] |
| Server CPU | 0 % of one core [src: two battle.fx calls in server/sim/content/kits/ops/chess_char_6_19-blkkgt.js] | 0 % [unverified] |
| Memory | 0 MB [src: no state added] | 0 MB [unverified] |
| Disk | 0 MB/day [src: no file writes changed] | 0 MB/day |
| Bot budget | 0 ms/round [src: no bot code changed] | 0 ms/round |

- Cap: one dash event and at most 3 pull events per Skill 3 cast [src: server/sim/content/kits/ops/chess_char_6_19-blkkgt.js, p_hit_interval 1 s over the 3 s of slashes].
- Estimated from the code; the legacy mode is off by default.

Operator notes:

- 22 official sound files (0.3 MB) were added to `public/assets/audio/sfx/` from the usual mirror; the art upload
  carries them [src: work log of this branch].

News:

- point: {name:char_4116_blkkgt}'s Skill 3 dash shows its whole slash effect and plays its own sounds
  zh: {name:char_4116_blkkgt}的三技能冲刺现在会完整显示斩击特效，并播放专属音效
  ja: {name:char_4116_blkkgt}のスキル3の突進で斬撃エフェクトが最後まで表示され、専用の効果音も鳴るようになりました
  ko: {name:char_4116_blkkgt}의 3스킬 돌진이 이제 베기 이펙트를 끝까지 보여 주고 전용 효과음을 냅니다
  zh-TW: {name:char_4116_blkkgt}的三技能衝刺現在會完整顯示斬擊特效，並播放專屬音效
