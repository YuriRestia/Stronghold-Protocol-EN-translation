## 2026-12-28

### Allied Steam Knight entrance landing, Form 2 S3, golden trail, patrol, and Victoria Mod B HUD

- Added battle-start entrance landing animation and VFX (`entrance`, `skDrop`, `landing`, `touchdown`) to Allied Steam Knight in `server/sim/content/steamKnightHybrid.js`.
- Triggered `Unto My Last Breath` immediately upon entering Second Form (`finishReborn()`) and updated Form 2 immortality to allow all 4 Form 2 casts.
- Added `fit: true` to `skDrop`, `skLeapUp`, `skBlow`, `skBlowAgain`, and `skArty` forms in `public/js/render/units.js` and fixed `SpineActor._change` remaining duration in `public/js/render/spine.js` so high-ASPD animations scale cleanly instead of cutting off mid-pose.
- Added a glowing solid golden trail behind Allied Steam Knight when `aspd >= 150` (`+50` ASPD or more) with sub-frame interpolation (`_updateSkTrail` in `public/js/render/units.js`, `trail` FX in `public/js/render/steamKnightFx.js`).
- Added idle movement toward the bottom-right enemy spawn on normal rounds and full-map patrol on solo boss rounds (staying in-bounds and off `start`/`end` tiles).
- Hid the unused Steam Gauge in Victoria Mod B / Siege Mod V mode (`public/js/render/steamKnightGauge.js`), set Victoria Mod B HUD thresholds to `[3, 6, 9]` (`shared/ruleData.js`), and exposed live Reforge stats on `unitStatsEntry().skReforge` (`shared/protocol.js`).
- Adopted Yuri's sandbox URL visual picks in `steamKnightHybrid.js` / `steamKnightFx.js` (Drill-head missile `look: 7`, Horn outfit flight glow `fx: 6` with Armor Piercer `4` fallback when absent, `1.0` blast ring radius, `0.56`/`0.61` Armor Piercer shell scale) and `0.5`-tile Charge Forth bystander side shove (`sk-shoveDist=0.5`).
- Fixed Allied Steam Knight sliding in `Skill_1_Attack_A` / `Boost_A` when S1 (`Pneumatic Pressurization`) activates (`UF.SKILL` no longer calls `SpineActor.setSkill` on Allied Steam Knight in `public/js/render/units.js`, and `steamKnightHybrid.js` holds walking for `1.0 s` during `Boost_A`).
- Released `skBlow`/`skArty`/`skDrop` transition mode immediately when `clearForm()` resets `form` to `null` (`cancelChange` in `public/js/render/units.js` and `public/js/render/spine.js`) so the first basic attack cast after S2/S6 is not swallowed, and clamped `UnitView.sync` spawn-time `atkInterval` without overwriting intervals after `atkSeen`.

Kind: player

Server cost: none (client rendering, sim movement/skills, rule metadata, and live unitStatsEntry fields only)

News:
- point: Fixed {name:enemy_1533_stmkgt} missing entrance drop, immediate Second Form cast, idle/boss patrol, +50 ASPD golden trail, and {term:维多利亚} Mod B 3-segment HUD display.
  zh: 修复{name:enemy_1533_stmkgt}入场落地动画、二阶段立即触发【直到生命尽头】、空闲/领袖巡逻、+50攻速金色拖尾及{term:维多利亚}B型3段图标显示。
  ja: {name:enemy_1533_stmkgt}の登場着地演出、第2形態移行直後の発動、待機・ボス巡回、攻撃速度+50時の金色軌跡、{term:维多利亚}B型の3段階HUD表示を修正。
  ko: {name:enemy_1533_stmkgt} 등장 착지 연출, 2형태 전환 직후 즉시 발동, 대기/보스 순찰, 공격 속도 +50 이상 황금 궤적 및 {term:维多利亚} B형 3단계 HUD 표시를 수정했습니다.
  zh-TW: 修復{name:enemy_1533_stmkgt}入場落地動畫、二階段立即觸發【直到生命盡頭】、空閒/領袖巡邏、+50攻速金色拖尾及{term:維多利亚}B型3段圖標顯示。
