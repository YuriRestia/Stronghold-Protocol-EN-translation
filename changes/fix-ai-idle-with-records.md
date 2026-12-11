## 2026-12-11

### AI players act again on servers that record matches

- AI players buy and place operators again on servers with match records on.
- Before: with match records on and AI players run in players' browsers, every AI player did nothing all match.
- A recorded match with AI players can be replayed; before, the replay stopped at the first AI turn.
- A replay no longer stops where a strategy changed the shop right after a refresh.

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s added (0 / 0 GB/day): the AI turns a server without records already sends [src: server/match/records.js wrapSeat] | same [src: server/match/records.js wrapSeat] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s added [src: server/match/records.js wrapSeat] | same [src: server/match/records.js wrapSeat] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s added [src: server/match/records.js wrapSeat] | same [src: server/match/records.js wrapSeat] |
| Server CPU | 0 % of one core added [src: server/match/records.js wrapSeat: one defineProperty per method per seat at match start] | 0 % added [src: same] |
| Memory | 0.014 MB per running match with 3 AI seats, for the AI-turn marks [src: measured 2026-12-11, one 14-round match: 223,596 against 210,078 bytes of JSON] | 0.05 MB per match [unverified] |
| Disk | 0.0006 MB per recorded match [src: measured, the same match gzipped: 17,416 against 16,801 bytes], about 0.3 MB/day at 400 matches a day [unverified] | the records folder's own cap, 100 MB [src: server/records.js SP_RECORDS_MAX_MB] |
| Bot budget | 0 ms/round on the server [src: docs/host-browser-bots.md: the browser plays the bots] | 0 ms/round [src: same] |

- Cap: unchanged, the records folder's `SP_RECORDS_MAX_MB` [src: server/records.js].
- Estimated, except the memory and disk rows: the fix restores what already runs with records off.

Operator notes:

- Matches recorded before this fix with AI players run in browsers cannot be replayed; their battles still can.
- Seen on our servers on 2026-12-11 after `SP_RECORDS=on` was added next to `SP_BOT_EXECUTION=host`: the log repeats
  `cannot send seat.buy: function`. Without this fix, take `SP_RECORDS=on` out.

News:

- point: AI players buy and place operators again
  zh: AI 队友恢复正常，会购买并部署干员
  ja: AIプレイヤーが再びオペレーターを購入・配置するようになりました
  ko: AI 플레이어가 다시 오퍼레이터를 구매하고 배치합니다
  zh-TW: AI 隊友恢復正常，會購買並部署幹員
