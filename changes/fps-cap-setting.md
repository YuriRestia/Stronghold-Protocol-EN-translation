## 2026-12-14

### Frame Rate Cap setting and paused-frame throttle

- Added a **Frame Rate** (`帧率上限`) setting (`30 / 60 / 120 / Unlimited`, default `60`) in Settings (`public/js/ui/settings.js`), persisted via `fpsCap` (`public/js/ui/gameLogic/settings.js`) and wired into Pixi's `app.ticker.maxFPS` (`public/js/render/app.js`, `public/js/render/app/host.js`).
- Paused sandbox frames (`setFrozen(true)`) automatically throttle rendering to `15 fps` (`resolveMaxFps`), while keeping `setManualRender(true)` deterministic captures unaffected and `public/dev/battle-perf.js` uncapped (`fpsCap: 0`).

Kind: player

Server cost: none (client rendering only)

News:

- point: Added a Frame Rate cap option (30 / 60 / 120 / Unlimited, default 60) in Settings
  zh: 设置新增「帧率上限」（30 / 60 / 120 / 不限，默认 60）
  ja: 設定に「フレームレート」上限（30 / 60 / 120 / 無制限、既定 60）を追加
  ko: 설정에 '프레임 제한'(30 / 60 / 120 / 무제한, 기본 60) 옵션을 추가했습니다
  zh-TW: 設定新增「幀率上限」（30 / 60 / 120 / 無上限，預設 60）
