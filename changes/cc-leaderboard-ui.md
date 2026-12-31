## 2026-12-31

### Add SPA-CC Leaderboard UI and swiping homescreen notice box (#250)

- Turned the homescreen Update Announcements box into a 2-slide carousel (Update Announcements + SPA-CC Leaderboard preview) with 10s auto-swipe [src: public/js/ui/matchSearch.js:23] (disabled on interaction), `<` / `>` buttons, dots, swipe gesture, and Left/Right arrow navigation on hover.
- Added full-screen modals for expanded Update Announcements and the 3×4 SPA-CC Leaderboard with category guide (`?`), scrollable rows, `[REDACTED]` privacy indicator (`?` Settings note), and full match breakdown on row expand.

Kind: player

News:
- point: Added the in-game SPA-CC Leaderboard (3×4 categories, clear previews, and full run breakdowns) inside the swiping homescreen announcement box.
  zh: 在大厅轮播公告栏中新增「SPA-CC 排行榜」，支持 3×4 分类榜单预览与对局详情展开查看。
  ja: ホーム画面のスワイプ式お知らせ欄に「SPA-CC ランキング」（3×4部門のプレビューとクリア詳細）を追加しました。
  ko: 홈 화면 스와이프 공지란에 'SPA-CC 순위표'(3×4 부문 미리보기 및 클리어 상세 정보)를 추가했습니다.
  zh-TW: 在大廳輪播公告欄中新增「SPA-CC 排行榜」，支援 3×4 分類榜單預覽與對局詳情展開查看。

Server cost: none
