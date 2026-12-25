## 2026-12-23

### Custom Challenge Editor (`YuriRestia#122`)

- Added a local-only **Challenge Editor** behind Settings → **Challenge Editor** (`challengeEditor`, off by default), allowing players to author, import/export, and play solo vanilla custom challenges with configurable bans, bosses, starting round, gifts, forced DIY/loadouts, end points, and victory goals, plus local attempt streak tracking and optional `SP_RECORDS=on` logging / admin download (`?only=challenges`).

Kind: player

News:

- point: Added an opt-in Custom Challenge Editor in Settings to build, share, and play solo challenges
  zh: 设置中新增可选开关「挑战编辑器」，支持创建、导入导出与游玩单人自定义挑战
  ja: 設定に「チャレンジエディター」を追加し、ソロ向けカスタムチャレンジの作成・共有・プレイに対応しました
  ko: 설정에 '도전 편집기'를 추가하여 솔로 사용자 지정 도전을 제작, 공유 및 플레이할 수 있습니다
  zh-TW: 設定中新增可選開關「挑戰編輯器」，支援建立、匯入匯出與遊玩單人自訂挑戰

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / < 0.001 MB/s (0 / < 0.01 GB/day; solo challenge JSON sent only on `room.create`) [unverified] | estimated: 0 / < 0.002 MB/s (< 0.02 GB/day) |
| Bandwidth out / in, per room | 0 / < 0.001 MB/s [unverified] | estimated: 0 / < 0.002 MB/s |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (client-stored in `localStorage`; server never stores or serves challenge lists) [unverified] | estimated: 0 / < 0.01 MB/s |
| Server CPU | 0 % of one core [unverified] | estimated: < 0.1 % (one-shot `validateCustomChallenge` on `room.create`) |
| Memory | < 0.01 MB per active challenge room [unverified] | estimated: < 0.05 MB |
| Disk | 0 MB/day (`SP_RECORDS=off`); capped by `SP_RECORDS_MAX_MB` when on [src: server/records.js:8] | estimated: bounded by `SP_RECORDS_MAX_MB` |
| Bot budget | 0 ms/round (solo human mode only) [unverified] | estimated: 0 ms/round |

- Cap: bounded by `validateCustomChallenge` list/string limits (`shared/customChallenge.js`) and `SP_RECORDS_MAX_MB` (`server/records.js`).
- Estimated from code inspection (challenges are stored in browser `localStorage` and only attached to solo `room.create`).
