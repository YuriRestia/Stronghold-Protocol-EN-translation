## 2026-12-12

### No more hitches when enemies appear mid-fight

- The coming round's enemy models are now prepared during prep and at the start of the battle, a little each frame, instead of when each enemy first appears. In the busiest Grand Alliance fight this removed the short freezes (up to about a tenth of a second) when new enemies spawned [src: docs/history/0.3.4.md §37.116].

Kind: player

Server cost: none (browser rendering only; the enemy list is read from the battle the browser already runs, nothing new is sent)

News:

- point: No more short freezes when new enemies appear during a fight
  zh: 战斗中新敌人出现时不再出现短暂卡顿
  ja: 戦闘中に新しい敵が現れても一瞬止まることがなくなりました
  ko: 전투 중 새 적이 나타날 때 잠깐 멈추는 현상이 사라졌습니다
  zh-TW: 戰鬥中新敵人出現時不再出現短暫卡頓
