## 2026-12-14

### Vina Victoria VFX, animation, and Golden Vow audio pool parity

- **Golden Vow summon/expire audio pools (`tools/assets/plan.mjs`, `public/js/audio.js`):** Emit `born` and `die` bank pool references in `unitSounds` and route battle `deploy` / `die` unit sounds through `_playPool` when pool metadata is present, honoring official voice limits (`maxSoundAllowed: 2, popOldest: true` for Golden Vow expiration [src: official audio_data.json soundFXBanks battle.ON_UNIT_DEAD.token_10040_siege2_vlion]) instead of dropping simultaneous expires via the unpooled 45 ms URL gap [src: public/js/audio.js:150].
- **Cap looping one-shot effects (`public/js/render/vfx/wiring.js`):** Auto-stop one-shot hit, splash-hint, and birth effects whose extracted prefabs carry `_isLoop: true` after their non-looping particle duration (`CAST_LOOP_S` fallback) so looping one-shot graphs such as Vina Victoria's `epoque#50` hits and `token_siege2_vlion_birth_01` [src: public/assets/local/fx/index.json] do not linger indefinitely.
- **Skill 1 procedural shockwave suppression and cast state (`public/js/render/vfx/skills.js`, `public/js/render/app/windup.js`):** Added `skchr_siege2_1: ['aoe']` to `FX_COVER` so the S1 official range/cast effects are not overlaid with a duplicate procedural shockwave [src: official fx index skills.skchr_siege2_1], and forwarded `skillOn: true` from `windCasts` to `castStart`.
- **Golden Vow expiration death animation (`public/js/render/units.js`, `public/js/render/spine.js`, `public/js/render/app.js`):** Added `EXPIRE_DIE_CLIPS` mapping `token_10040_siege2_vlion` to `Die_2` when retreating with `reason === 'expired'` [src: official CN btl_pfb_tokens_0 token_10040_siege2_vlion.skel], while preserving `Die_1` on combat defeats.

Kind: player

Server cost: none

News:

- point: Fixed {name:char_1019_siege2}'s Skill 1 duplicate shockwave, Golden Vow expiration dissolve animation and audio pooling, and outfit particle cleanup
  zh: 修复了{name:char_1019_siege2}一技能重复冲击波特效、黄金盟誓到期消散动画与音效池规则，以及时装粒子残留问题
  ja: {name:char_1019_siege2}のスキル1の重複衝撃波、黄金の誓約の消滅アニメーションとSEプール制御、およびコーデのエフェクト残留を修正しました
  ko: {name:char_1019_siege2} 1스킬 중복 충격파 이펙트, 황금 맹세 만료 소멸 애니메이션 및 효과음 풀, 코스튬 파티클 잔존 문제를 수정했습니다
  zh-TW: 修復了{name:char_1019_siege2}一技能重複衝擊波特效、黃金盟誓到期消散動畫與音效池規則，以及時裝粒子殘留問題
