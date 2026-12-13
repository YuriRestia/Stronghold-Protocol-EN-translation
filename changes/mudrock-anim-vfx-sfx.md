## 2026-12-13

### Mudrock's skills move, glow and sound as in the game

- Skill 3: Mudrock now curls up into her rock, sleeps in it for the whole sleep, wakes up, and then fights in her Skill 3 stance with its own swing. When the skill ends she plays its closing pose and goes back to normal. This works in her default look and all three outfits. Before, she stood in her normal pose the whole time and swung her normal attack [src: docs/design/client.md §Official battle effects].
- Skill 2 now plays its hammer slam. Before, it played the start of her Skill 3 curl. Skill 1 plays no animation of its own, as in the game. Before, it played the Skill 2 slam.
- Skill 3's glow now appears when she wakes and lasts the rest of the skill. Her ground ring shows only while she sleeps. Enemies slowed by her sleep now show the slow effect. Before, the glow and ring started at the cast, the ring stayed after she woke, and the slow showed nothing.
- Her talent's rock shield now shows one, two or three layers as she has them, and none once they break. Before, it always showed the three-layer look, and her outfits drew every layer's shield on top of each other.
- While she sleeps in Skill 3, the white glow now covers her whole hammer head, as in the game. Before, part of it sat beside the hammer. Her other effects drawn around her body, such as the rock shell and her shields, are sized to her body too.
- Her wake-up now has its sound [src: docs/design/client.md §Skill-mode sound and delayed models].
- An operator in an outfit could lose the outfit's effects partway into a battle: her body kept the outfit, but her effects switched to the default look and appeared in the wrong places. Mudrock in Obsidian, for example, had her Skill 3 hammer blast land at her feet, 1.3 tiles to her left. Her effects now stay in her outfit's look, at her outfit's own points.

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) [src: docs/design/network.md §14 — battles run in the players' browsers, no b.snap / b.ev for combat] | 0.006 / 0 MB/s only in the legacy SP_COMBAT=server mode, per watcher while one Mudrock sleeps with 10 enemies around her (one fxs row of about 30 B per slowed enemy in each b.snap, 20 a second at 2× speed) [unverified] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s [src: as above] | 0.024 / 0 MB/s legacy mode only [unverified] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: as above] | 1.8 / 0 MB/s legacy mode only, if every player watched such a Mudrock at once [unverified] |
| Server CPU | 0 % of one core [src: two string fields on an existing addBuff call and one field on two existing battle.fx calls in server/sim/content/kits/ops/chess_char_4_18-mudrok.js] | 0 % [unverified] |
| Memory | 0 MB [src: two fields on an existing buff] | 0 MB [unverified] |
| Disk | 0 MB/day [src: no file writes changed] | 0 MB/day |
| Bot budget | 0 ms/round [src: no bot code changed] | 0 ms/round |

- Cap: rows only for the enemies in her 3×3 sleep area, only during her 10 s sleep [src: server/sim/content/kits/ops/chess_char_4_18-mudrok.js].
- Estimated from the code; the legacy mode is off by default; no new event is sent.

Operator notes:

- One official sound file (p_skill_rockboost, 0.06 MB) was added to `public/assets/audio/sfx/` from the usual mirror; the art upload carries it [src: work log of this branch].

News:

- point: {name:char_311_mudrok}'s skills now animate, glow and sound as in the game, in every outfit
  zh: {name:char_311_mudrok}的技能动作、特效与音效现已与游戏一致，所有时装均适用
  ja: {name:char_311_mudrok}のスキルのモーション、エフェクト、効果音がゲームと同じになりました（全コーデ対応）
  ko: {name:char_311_mudrok}의 스킬 동작, 이펙트, 효과음이 이제 게임과 같습니다(모든 코디 포함)
  zh-TW: {name:char_311_mudrok}的技能動作、特效與音效現已與遊戲一致，所有服裝均適用
