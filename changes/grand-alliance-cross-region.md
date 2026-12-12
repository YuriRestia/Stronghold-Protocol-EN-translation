## 2026-12-12

### Grand Alliance matchmaking across servers

- A Grand Alliance that searches for teammates now takes Doctors queued on the other server even when they don't fill it,
  and two Grand Alliances on two servers merge when their squads fit, as they already did on one server. The room then
  keeps searching for the rest. Before: across servers a Grand Alliance only filled when the numbers came to exactly 8,
  which almost never happened.
- A Doctor moves to another server at most once: a Grand Alliance holding someone who already moved never moves again.
- One for All Grand Alliances now match across servers too, with other One for All rooms and with Doctors who ticked One
  for All. Before: they only matched on their own server.

### Grand Alliance browser: rooms on the other server

- A One for All room on the other server now shows its One for All badge and appears under the One for All filter, and
  a modded room there shows its Modded tag and is hidden from players who don't allow mods, as rooms on your own server
  are. Before: both marks were lost on the way.
- Seats held for players on their way from the other server now count as taken, so a room that is about to fill no
  longer shows a free seat that Join can't get.

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | under 0.0001 / 0.0001 MB/s (one move: about 5 KB out, 5 KB in) [unverified] | one move: 60 KB out, 60 KB in, the carried settings at their cap [src: shared/protocol.js:26] |
| Bandwidth out / in, per room (8 players) | under 0.001 / 0.001 MB/s [unverified] | 8 moves: 0.5 MB out, 0.5 MB in in total [src: shared/protocol.js:26] |
| Bandwidth out / in, 300 players | under 0.001 / 0.001 MB/s (under 0.1 / 0.1 GB/day) [unverified] | link: 0.003 / 0.003 MB/s (0.26 / 0.26 GB/day) for the new marks, estimated [src: server/peerLink.js:26]; moves: 300 × 120 KB once a match, 1.7 GB/day at one move every 30 min each, estimated [src: shared/protocol.js:26]; room browser: 0.006 MB/s (0.52 GB/day) more with all 300 watching 50 marked rooms and the list changing every 500 ms all day: a compressed 50-room list grows from about 70 to 80 B per resend [src: measured 2026-12-12, I:/ClaudeCrew/work/dev-123/list-size.mjs with the server's deflate settings, server/http/websocket.js:36] |
| Server CPU | under 0.1 % of one core [unverified] | 0.25 % (one planning pass every 2 s over 150 waiting Grand Alliances) [unverified] |
| Memory | under 1 MB [unverified] | 1 MB [unverified] |
| Disk | 0 MB/day [src: server/crossMatch.js writes nothing] | 0 MB/day |
| Bot budget | 0 ms/round [src: Grand Alliances take humans only, docs/design/matchmaking.md §90.4] | 0 ms/round |

- Cap: a Doctor crosses at most once per room (a room holding one is never moved again) [src: server/crossMatch.js planCross]; one planning pass per link post, every 2 s [src: server/peerLink.js:26]; held seats expire after 15 s [src: server/crossMatch.js:24]; at most 50 rooms per server in the link and the browser [src: server/peerLink.js:34]; carried settings at most 60 KB [src: shared/protocol.js:26]; the browser list at most every 500 ms per page [src: server/lobby.js:289].
- The new marks: about 31 bytes per marked room before compression in the link posts and the browser list, 17 per One for All entry and 15 per room holding a moved Doctor in the waiting list [unverified]. The browser list is compressed with the window kept between frames, so a resend of 50 marked rooms grows from about 70 to 80 B [src: measured 2026-12-12, list-size.mjs with server/http/websocket.js:36 settings]; nothing is sent while the list does not change.
- The moves themselves already existed for exact fills; this change makes more of them. The match is played on the room's server, as when a player joins it from the browser, so the load moves between servers rather than growing. Estimated, not measured with the traffic meter (no real two-server match was played).

News:

- point: {term:大同盟} matchmaking now brings in players from the other server without waiting for an exact fill, and {term:一策同心} rooms match across servers too
  zh: {term:大同盟}匹配现在无需凑满即可接纳另一台服务器的玩家，{term:一策同心}房间也能跨服务器匹配了
  ja: {term:大同盟}のマッチングは満員を待たずに別サーバーのプレイヤーを迎えるようになり、{term:一策同心}ルームもサーバーをまたいでマッチングします
  ko: {term:大同盟} 매칭이 이제 인원이 딱 맞지 않아도 다른 서버의 플레이어를 받으며, {term:一策同心} 방도 서버를 넘어 매칭됩니다
  zh-TW: {term:大同盟}配對現在無需湊滿即可接納另一台伺服器的玩家，{term:一策同心}房間也能跨伺服器配對了
