## 2026-12-11

### AI players act again on servers that record matches

- AI players buy and place operators again on servers with match records on.
- Before: with match records on and AI players run in players' browsers, every AI player did nothing all match.

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s added (0 / 0 GB/day): the AI turns a server without records already sends [src: server/match/records.js wrapSeat] | same [src: server/match/records.js wrapSeat] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s added [src: server/match/records.js wrapSeat] | same [src: server/match/records.js wrapSeat] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s added [src: server/match/records.js wrapSeat] | same [src: server/match/records.js wrapSeat] |
| Server CPU | 0 % of one core added [src: server/match/records.js wrapSeat: one defineProperty per method per seat at match start] | 0 % added [src: same] |
| Memory | 0 MB added [src: server/match/records.js wrapSeat] | 0 MB added [src: same] |
| Disk | 0 MB/day added beyond a record's normal size [src: server/match/records.js: the recorder writes nothing new] | the records folder's own cap, 100 MB [src: server/records.js SP_RECORDS_MAX_MB] |
| Bot budget | 0 ms/round on the server [src: docs/host-browser-bots.md: the browser plays the bots] | 0 ms/round [src: same] |

- Cap: unchanged, the records folder's `SP_RECORDS_MAX_MB` [src: server/records.js].
- Estimated: the fix only restores what already runs with records off.

Operator notes:

- Seen on our servers on 2026-12-11 after `SP_RECORDS=on` was added next to `SP_BOT_EXECUTION=host`: the log repeats
  `cannot send seat.buy: function`. Without this fix, take `SP_RECORDS=on` out.

News:

- point: AI players buy and place operators again
  zh: AI 队友恢复正常，会购买并部署干员
  ja: AIプレイヤーが再びオペレーターを購入・配置するようになりました
  ko: AI 플레이어가 다시 오퍼레이터를 구매하고 배치합니다
  zh-TW: AI 隊友恢復正常，會購買並部署幹員
