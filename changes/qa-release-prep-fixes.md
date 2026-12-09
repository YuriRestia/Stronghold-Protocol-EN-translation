## 2026-12-09

### Release 0.3.4-13 QA fixes: news precedence, Yuri repo cutover, Mod Z UI, and matchmaking preference

- Switched bug report links, issue templates, About panel, and release version (`0.3.4-13`) to `YuriRestia/Stronghold-Protocol-EN-translation`, with an `SP_SERVER_BRAND` setting (`yuri` default, `fish` for Fish Edition).
- Added committed release update news (`shared/release-news.json`) and newer-wins selection against `logs/news.json` so fresh installs and servers without local live news never fall back to `0.3.4-2`.
- Reworked the Mod Z lobby rules tab to show each module's formatted rich-text description inline per operator with hoverable and clickable status glossary popups, removed `(draft)` wording, and fixed Mod Z `traitOverride` markup handling in loadout records.
- Moved the *Preference: Vanilla only / Allow mods* switch directly above the matchmaking entries on the lobby screen.
- Fixed the co-op waiting room's wide AI seat card layout so the bot profile `<select>` and `ⓘ` info button no longer collapse or overlap (`YuriRestia#74`).

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | ~0.0001 / 0 MB/s (~0.0004 / 0 GB/day; `sys.news` ~4 KB sent once per WS hello when committed or live news is active) [src: server/news.js NewsBoard.onHello, shared/release-news.json] | ~0.0005 / 0 MB/s (capped at `NEWS_MAX_BYTES = 32 KB` per hello) [src: shared/news.js] |
| Bandwidth out / in, per room (4 players) | ~0.0004 / 0 MB/s (~0.0016 / 0 GB/day; 4 connecting players × ~4 KB once) [src: server/news.js] | ~0.002 / 0 MB/s (4 × `NEWS_MAX_BYTES` once) [src: shared/news.js] |
| Bandwidth out / in, 300 players | ~0.03 / 0 MB/s (~0.12 / 0 GB/day; ~100 connects/player/day cap × ~4 KB, bounded by `ws` per-conn rate) [src: server/news.js] | ~0.2 / 0 MB/s (~1.0 GB/day at 100 reconnects × `NEWS_MAX_BYTES`) [src: shared/news.js] |
| Server CPU | 0 % of one core (`shared/release-news.json` parsed once at boot; `SP_SERVER_BRAND` checked once at boot in `writeServerInfo`) [src: server/news.js, server/serverInfo.js] | < 1 ms one-time startup parse [src: server/news.js] |
| Memory | ~0.01 MB resident (`NewsBoard.committed` cached in memory alongside existing `NewsBoard.news`) [src: server/news.js] | bounded by ~0.06 MB (`2 * NEWS_MAX_BYTES`) [src: shared/news.js] |
| Disk | 0 MB/day added (`public/server-info.json` overwrites existing ~2 KB file with +15 byte `brand` key once on boot) [src: server/serverInfo.js] | same |
| Bot budget | 0 ms/round [src: no bot code changed] | 0 ms/round |

- Cap: `NEWS_MAX_BYTES` (32 KB) and `CHANGES_MAX` (20 commits) unchanged [src: shared/news.js, server/serverInfo.js].
- Estimated by code inspection from the measured size of `shared/release-news.json` (8,065 bytes total across 5 languages) [src: shared/release-news.json].

News:

- highlight: Lobby news now ships with each release and always shows whichever of committed or live news is newer
  zh: 大厅更新公告现随版本附带，并自动显示本地与提交公告中较新的一份
  ja: ロビーの更新お知らせがリリースに同梱され、常に新しい方が表示されるようになりました
  ko: 로비 업데이트 공지가 릴리스에 함께 포함되어 항상 더 최신 공지가 표시됩니다
  zh-TW: 大廳更新公告現隨版本附帶，並自動顯示本機與提交公告中較新的一份
- point: {term:Z型模组} now shows formatted descriptions inline per operator with hoverable status tooltips
  zh: {term:Z型模组}现按干员内联显示完整富文本说明，关键词条支持直接悬停查看
  ja: {term:Z型模组}で各オペレーターの整形済み説明をインライン表示し、状態用語のホバー解説に対応しました
  ko: {term:Z型模组}에서 오퍼레이터별 서식 설명을 바로 표시하고 상태 용어 마우스 오버 설명을 지원합니다
  zh-TW: {term:Z型模组}現依幹員內嵌顯示完整富文字說明，關鍵詞條支援直接懸停查看
- point: Moved {term:偏好：仅限原版} directly above the simulation entries in the lobby
  zh: 将{term:偏好：仅限原版}按钮移至模拟方式入口上方
  ja: {term:偏好：仅限原版}ボタンをモード選択の上へ移動しました
  ko: {term:偏好：仅限原版} 버튼을 모드 선택 상단으로 이동했습니다
  zh-TW: 將{term:偏好：仅限原版}按鈕移至模擬方式入口上方
