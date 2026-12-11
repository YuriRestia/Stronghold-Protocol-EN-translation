## 2026-12-11

### Grand Alliance: the AI no longer takes over when you disconnect

- Your board stays exactly as you left it. Your last lineup keeps fighting every round, and it is yours again when you reconnect. Team Simulation already worked this way.
- The AI only plays your seat if you ask it to, with "Step Away (AI Autopilot)" under "Leave Simulation". It then keeps playing through a disconnect, until you press "Return to Simulation".
- Before: the AI took the seat the moment the connection dropped, and bought, sold and rearranged until the player was back.

### Nobody waits for a disconnected player

- In Team Simulation and the Grand Alliance, a disconnected player's Ready no longer counts until they return: the round starts once everyone else is Ready.
- When it is their turn to pick a Strategy or an Improv card, they get what the timer would have given them, at once.

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 MB/s added (0 GB/day): no new message [src: server/match/match/largeRoom.js:326] | 0 MB/s added; a dropped player's AI turn, about 10 KB each, is no longer sent [unverified] |
| Bandwidth out / in, per room (8 players) | 0 MB/s added (0 GB/day) [src: server/match/match/largeRoom.js:326] | 0 MB/s added (0 GB/day) [src: server/match/match/largeRoom.js:326] |
| Bandwidth out / in, 300 players | 0 MB/s added (0 GB/day) [src: server/match/match/largeRoom.js:326] | 0 MB/s added (0 GB/day) [src: server/match/match/largeRoom.js:326] |
| Server CPU | 0 % of one core added [src: server/match/match/prep.js:180] | 0 % added; 5 to 17 ms less per dropped player and round (the AI's turn is gone) [unverified] |
| Memory | 0 MB added: one flag per seat [src: server/match/match/largeRoom.js:49] | 0 MB [src: server/match/match/largeRoom.js:49] |
| Disk | 0 MB/day [src: server/match/match/largeRoom.js:326] | 0 MB/day [src: server/match/match/largeRoom.js:326] |
| Bot budget | 0 ms/round added; a dropped player's AI turn no longer runs [src: server/match/match/largeRoom.js:326] | 0 ms/round added [src: server/match/match/largeRoom.js:326] |

- Estimated from the code: the change only removes the AI's turns for dropped players; the CPU and frame sizes are Dev 103's local probe of 2026-12-11.
- Cap: nothing is added, so nothing needs one; the dropped player's battle still runs in another player's browser, as before [src: server/match/match/botBattles.js:36].

News:

- highlight: In a <@sp.leaf>{term:大同盟}</>, the AI no longer takes over when you disconnect: your board stays as you left it and keeps fighting
  zh: 在<@sp.leaf>{term:大同盟}</>中断线时，AI不再接管你的席位：阵容保持原样并继续作战
  ja: <@sp.leaf>{term:大同盟}</>で切断しても、AIが操作を引き継がなくなりました。編成はそのまま残り、戦い続けます
  ko: <@sp.leaf>{term:大同盟}</>에서 연결이 끊겨도 AI가 자리를 대신 맡지 않습니다. 배치는 그대로 남아 계속 전투합니다
  zh-TW: 在<@sp.leaf>{term:大同盟}</>中斷線時，AI不再接管你的席位：陣容保持原樣並繼續作戰
- point: Rounds and picks no longer wait for disconnected players
  zh: 回合和选择不再等待断线的玩家
  ja: ラウンドの開始や選択で、切断中のプレイヤーを待たなくなりました
  ko: 이제 라운드 시작과 선택에서 연결이 끊긴 플레이어를 기다리지 않습니다
  zh-TW: 回合和選擇不再等待斷線的玩家
- point: The AI plays your seat only if you choose {term:暂离（AI 托管）}
  zh: 只有选择{term:暂离（AI 托管）}，AI才会代打
  ja: {term:暂离（AI 托管）}を選んだ時だけ、AIが代わりに操作します
  ko: {term:暂离（AI 托管）}을(를) 선택했을 때만 AI가 대신 플레이합니다
  zh-TW: 只有選擇{term:暂离（AI 托管）}，AI才會代打
