## 2026-12-22

### Live public lobbies panel and browser (#115)

- Added a live public lobbies preview panel on the lobby homescreen above the bottom-right matchmaking options, showing up to 3 public joinable lobbies with their code, player/empty seat icons, Vanilla / Non-vanilla badge, and risk/other settings count.
- Hovering the preview panel darkens it with a "Click to expand" prompt; clicking opens a full-screen browser dialog listing all public joinable lobbies with Vanilla/Non-vanilla filters and direct Join buttons.
- Added `publicLobbies.watch` / `publicLobbies.list` WebSocket messages and multi-region `PeerLink` forwarding, throttled to at most once every 2000 ms `[src: server/lobby.js]` and deduplicated on unchanged payloads.

Kind: player

News:

- point: Added a live public lobbies browser on the home screen so you can see and join open co-op lobbies directly
  zh: 大厅主页新增公开房间实时预览与浏览器，可直接查看并加入开放中的同盟房间
  ja: ロビー画面に公開ロビーのライブ表示と一覧ブラウザを追加し、直接参加できるようになりました
  ko: 로비 홈 화면에 공개 로비 실시간 미리보기와 전체 브라우저가 추가되어 바로 참가할 수 있습니다
  zh-TW: 大廳主頁新增公開房間即時預覽與瀏覽器，可直接查看並加入開放中的同盟房間

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth per player (client) | ~0.5 KB/update while on lobby homescreen `[unverified]` | ~0.4 KB/s (12 KB/30 s at 0.5 Hz cap) `[unverified]` |
| Bandwidth per room | ~0 `[unverified]` | ~0 `[unverified]` |
| Bandwidth at 300 players | ~0.04 MB/s (~0.3 GB/day, homescreen subset only) `[unverified]` | ~0.12 MB/s (~1.0 GB/day if all 300 sit on homescreen) `[unverified]` |
| Server CPU | < 0.1% of one core (< 0.05 ms/broadcast) `[unverified]` | < 0.5% of one core (< 0.5 ms/2 s tick) `[unverified]` |
| Memory | < 0.1 MB (watcher Set + cached JSON string) `[unverified]` | < 0.5 MB `[unverified]` |
| Disk | 0 MB/day `[src: server/lobby.js]` | 0 MB/day `[src: server/lobby.js]` |
| Bot budget | 0 ms/round `[src: server/lobby.js]` | 0 ms/round `[src: server/lobby.js]` |

- Cap: `MAX_PUBLIC_LOBBIES = 50` rows per list `[src: server/lobby.js]`; `LOBBY_DEFAULTS.publicLobbyGapMs = 2000` ms minimum broadcast interval `[src: server/lobby.js]`; identical serialized payloads are skipped (`_lastPublicLobbiesJson`) `[src: server/lobby.js]`; `PeerLink` caps forwarded peer rows at `MAX_PEER_ROOMS = 50` `[src: server/peerLink.js]`.
- Estimated from payload sizes (~250–600 B per lobby row × typical 2–10 open lobbies, encoded once per 2 s tick for active `publicLobbyWatchers` only) and `MAX_PUBLIC_LOBBIES = 50` `[src: server/lobby.js]`; no live traffic measurement run.
