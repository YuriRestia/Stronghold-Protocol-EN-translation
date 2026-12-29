## 2026-12-14

### Skadi the Corrupting Heart voice-language singing & Specter the Unchained dollkeeper audio

- **Skadi the Corrupting Heart (`char_1012_skadi2`) per-voice-language singing:** Indexed official `soundFxVoiceLang` entries (`@CN_MANDARIN`, `@JP`, `@EN`, `@KR`) for deploy (`ON_UNIT_BORN`) and S1–S3 (`ON_SKILL_START`), including the `iteration#2` outfit variants, in `tools/assets/audio.mjs` and `tools/assets/plan.mjs` (`bornLangs` / `skillLangs`) [src: official .cache/gamedata/excel/audio_data.json soundFxVoiceLang, soundFXBanks, snapshotBanks]. Wired `public/js/audio.js` (`_sfxVoiceLang`, `unit()`, `deploy`, `deployCue`, `SNAPSHOT_HOOKS`) to select the operator/outfit dub language (settings dub + per-operator override + JP/CN fallback), fall back cleanly to the default instrumental clip when a variant is missing, and preserve `AllLowpass_Reverb` (`0.1 s`) snapshot transitions across all language variants.
- **Specter the Unchained (`char_1023_ghost2`) dollkeeper switch audio:** Wired `battle.ON_BUFF_START.ghost2_switch2stand` (`p_skill_sharpstandborn`, `Independent`, `AllLowpass_Reverb` `5.0 s` snapshot hook) and `battle.ON_BUFF_SHOW_EFFECT.ghost2_standin[switch]` (`p_skill_sharpstandspell`, `Independent`) on `substitute` (`fxSounds`), `battle.ON_BUFF_START.ghost2_switch2normal` (`p_skill_sharpborn`, `Battle_Skill_Important`) on `swap`, and official `soundFXCtrlBanks` fades (`FX_CTRL_STOP`: `0.8 s` on `swap` / `dollEnd` / `die`, `0.2 s` on `dollEnd` / `die`) [src: official .cache/gamedata/excel/audio_data.json soundFXBanks, snapshotBanks, soundFXCtrlBanks].

Kind: player

Server cost: none

News:

- highlight: Added voice-language singing support for {name:char_1012_skadi2} and dollkeeper switch audio for {name:char_1023_ghost2}
  zh: 为{name:char_1012_skadi2}补充了分语种吟唱音效支持，并为{name:char_1023_ghost2}补充了替身切换音效
  ja: {name:char_1012_skadi2}のボイス言語別歌唱SE対応と{name:char_1023_ghost2}の身替わり切替SEを追加しました
  ko: {name:char_1012_skadi2}의 음성 언어별 가창 효과음 지원과 {name:char_1023_ghost2}의 대역 전환 효과음을 추가했습니다
  zh-TW: 為{name:char_1012_skadi2}補充了分語種吟唱音效支援，並為{name:char_1023_ghost2}補充了替身切換音效
- point: {name:char_1012_skadi2} singing follows the selected operator dub with clean fallback, and {name:char_1023_ghost2} plays official substitute/return cues with reverb transitions
  zh: {name:char_1012_skadi2}的吟唱将随所选语音语种切换并支持回退，{name:char_1023_ghost2}在切换替身与本体时将播放官方音效与混响过渡
  ja: {name:char_1012_skadi2}の歌唱は選択したボイス言語に追従（未取得時は通常版へフォールバック）し、{name:char_1023_ghost2}の身替わり切替で公式SEとリバーブ遷移が再生されます
  ko: {name:char_1012_skadi2}의 가창은 선택한 음성 언어를 따르며(미보유 시 기본 음원 폴백), {name:char_1023_ghost2}의 대역 전환 시 공식 효과음과 리버브 전환이 재생됩니다
  zh-TW: {name:char_1012_skadi2}的吟唱將隨所選語音語種切換並支援回退，{name:char_1023_ghost2}在切換替身與本體時將播放官方音效與混響過渡
