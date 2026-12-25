## 2026-12-14

### Official client audio parity improvements

- **Togawa Sakiko S1 duplicate sound fix:** Removed the colliding generic `skills[0]` entry when `stings[0]` owns S1, so each S1 cast plays once with its official `40 / 30 / 30` weighted draw instead of doubling with a fixed `_d1` copy.
- **Unity/FMOD mix, virtualization, snapshots & spatial panning parity:** Replaced the `v²` settings slider curve with Unity's linear `20*log10(v)` (`AudioHelper.VolumePercentToLevel`) scale, set bus compressors to near-brickwall limiting (`COMP_RATIO = 20`, matching FMOD Ex `50:1`), unified `_startPool`, `_admitBank`, and held skill loops onto Unity's 32-real / 512-virtual voice pool with precomputed 20 ms RMS envelope audibility stealing and seamless offset resume [src: official sharedassets1.assets MainMixer; official globalgamemanagers AudioManager; doc §Skill-mode sound and delayed models], fixed 9 `ON_SKILL_START` looping skills (`Civilight Eterna` S3, `Virtuosa` S3, `Eyjafjalla` S3, `Nightingale` S3, `Pramanix` S1/S2, `Santalla` S2, `Earthspirit` S2, `Tragodia` S3) to loop and fade out on skill end or death over their official `ctrlStop` fades [src: official audio_data.json soundFXBanks & soundFXCtrlBanks], added official `MainMixer` `AllLowpass_Reverb` snapshot transitions (lowpass filters and 5.7 s stereo reverb) for Skadi the Corrupting Heart deploy and S1–S3 plus `AllLowpass` pause muffling for solo/sandbox pause [src: official sharedassets1.assets MainMixer; official audio_data.json snapshotBanks], routed spatial 3D banks (`is2D: false`) through a `StereoPannerNode` using the 3D camera `AudioListener` azimuth (`C + 4 * forward`) [src: official GameAssembly.dll CameraController.UpdateAudioListener] with `MONO_3D_DB = 0`, removed the fork's `SONG_DUCK` override during Fever and singing skills, preserved per-sound official `minVolume`/`maxVolume` (clamped to `[0, 1]`), and bypassed the artificial `160 ms` / `45 ms` cooldowns on pool-backed unit and skill SFX.

Kind: player

Server cost: none

News:

- highlight: Audio mix and combat sound timing aligned closer to the official Arknights client
  zh: 音频混音与战斗音效时机进一步对齐《明日方舟》官方客户端
  ja: オーディオのミックスと戦闘SEのタイミングをアークナイツ本家クライアント基準に調整しました
  ko: 오디오 믹스 및 전투 효과음 타이밍을 명일방주 공식 클라이언트 기준에 맞게 조정했습니다
  zh-TW: 音訊混音與戰鬥音效時機進一步對齊《明日方舟》官方用戶端
- point: Removed duplicate Skill 1 audio on {name:char_4182_oblvns} and aligned official audio pool limits and panning
  zh: 修复了{name:char_4182_oblvns}1技能音效重复触发的问题，并对齐了官方音效池与声道定位
  ja: {name:char_4182_oblvns}のスキル1効果音の重複を修正し、公式サウンドプール上限とパンニングに合わせました
  ko: {name:char_4182_oblvns} 1스킬 효과음 중복 재생을 수정하고 공식 사운드 풀 상한 및 패닝을 맞췄습니다
  zh-TW: 修復了{name:char_4182_oblvns}1技能音效重複觸發的問題，並對齊了官方音效池與聲道定位
