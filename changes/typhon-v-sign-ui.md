## 2026-12-15

### Typhon Mod V: battle HUD display for Sign

- Added a 2x4 Sign pip readout at the bottom-left of {name:char_2012_typhon}'s sprite when her Mod V combos grant Sign: fills bottom-left to top-right, shows locked markers for unactivated combo slots, and plays a white expanding ring when a Sign is spent.

Kind: player

News:

- point: Added a battle HUD pip display for {name:char_2012_typhon} Mod V's Sign counter
  zh: 为{name:char_2012_typhon} V型模组的「标志」添加了战斗内 HUD 圆点计数显示
  ja: {name:char_2012_typhon} V型モジュールの「印」用に戦闘中HUDのドット表示を追加
  ko: {name:char_2012_typhon} V형 모듈의 '표식'을 위한 전투 HUD 도트 표시를 추가했습니다
  zh-TW: 為{name:char_2012_typhon} V型模組的「標誌」添加了戰鬥內 HUD 圓點計數顯示

Server cost:

- Measured or estimated: estimated
- Typical per player: 0.0001 MB/s (0.01 GB/day) — optional 12-byte `[id, left, max]` snapshot entry at 10 Hz only while Typhon Mod V is deployed with active combos; CPU 0 %, memory 0 MB, disk 0 MB/day, bot 0 ms/round [unverified]
- Worst case per player: 0.0002 MB/s (0.02 GB/day); CPU 0 %, memory 0 MB, disk 0 MB/day, bot 0 ms/round [unverified]
- Typical per room (8 players): 0.0001 MB/s (0.01 GB/day); CPU 0 %, memory 0 MB, disk 0 MB/day, bot 0 ms/round [unverified]
- Worst case per room (8 players): 0.0016 MB/s (0.14 GB/day); CPU 0 %, memory 0 MB, disk 0 MB/day, bot 0 ms/round [unverified]
- Typical for 300 players: 0.003 MB/s (0.26 GB/day); CPU 0 %, memory 0 MB, disk 0 MB/day, bot 0 ms/round [unverified]
- Worst case for 300 players: 0.036 MB/s (3.1 GB/day); CPU 0 %, memory 0 MB, disk 0 MB/day, bot 0 ms/round [unverified]
- Cap: at most 1 snapshot entry per deployed Typhon Mod V unit with active combo partners (8 Sign max)
