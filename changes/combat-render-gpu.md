## 2026-12-12

### Smoother big fights: units drawn by the graphics card

- Battle units are now drawn by the graphics card instead of the CPU, and the official effects cost less to draw. In a Grand Alliance relay with about 80 units the browser spends 15-45% less time per frame on the game [src: docs/history/0.3.4.md §37.115]. Units and effects look the same as before.
- The "Simplified Sprite Animation" setting is gone: every unit now animates at full rate.

Kind: player

Server cost: none (browser rendering only; no server, network or bot code)

News:

- point: Big fights run smoother: battle units are now drawn by the graphics card
  zh: 大规模战斗更流畅了：战斗单位现在由显卡绘制
  ja: 大規模な戦闘がより滑らかに：戦闘ユニットをグラフィックカードで描画するようになりました
  ko: 대규모 전투가 더 부드러워졌습니다: 전투 유닛을 이제 그래픽 카드로 그립니다
  zh-TW: 大規模戰鬥更流暢了：戰鬥單位現在由顯示卡繪製
