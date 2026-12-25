## 2026-12-17

### Fix boss-pool 1 HP deadlock with SPA-CC Delegation & Lockout (#112)

- Fixed {term:最终攻势} and {term:隐秘核心} battles stalling at 1 boss HP ("0.0%") until overtime drained team LP to 0 when the SPA-CC **Delegation** Risk tag (United 2 / United 3) was active.
- Preserved `boss.risk` in `buildBattleSpec`, clamped `LocalBossPool.hp` against both `risk.floor` and `localHold`, applied `hold` immediately on Degenbrecher's spawn tick and before `b.progress` damage crediting on the server, prevented premature `'cleared'` results from freezing fields (and their `hold`) in `f.heldResult` while a risk gate or hold blocks the pool, added `_reconcileHeldBossResults` to release/finish held fields as locks clear, and forwarded `degen` / `degenGate` in client and bot boss progress reports.

Kind: player

News:

- point: Fixed {term:最终攻势} and {term:隐秘核心} battles getting stuck at 0.0% HP under Delegation United 2 / 3
  zh: 修复了激活{term:最终攻势}与{term:隐秘核心}中的委托协同（联合2/3）风险词条时，领袖可能卡在0.0%生命值无法结束战斗的问题
  ja: 委任（連携2・3）リスク有効時に{term:最终攻势}および{term:隐秘核心}でボスのHPが0.0%のまま戦闘が終了しない不具合を修正しました
  ko: 위임(연합 2/3) 리스크 적용 시 {term:最终攻势} 및 {term:隐秘核心}에서 보스 체력이 0.0%인 채 전투가 끝나지 않던 문제를 수정했습니다
  zh-TW: 修復了啟用{term:最终攻势}與{term:隐秘核心}中的委託協同（聯合2/3）風險詞條時，領袖可能卡在0.0%生命值無法結束戰鬥的問題

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day; omitted without SPA-CC boss-pool risk tags) [src: public/js/battle/runner.js:564] | estimated: +120 B `b.start` once and +35 B per 4 Hz `b.progress` = 0.00014 MB/s (0.012 GB/day) during boss/hidden rounds [src: server/sim/spec.js:92] |
| Bandwidth out / in, per room (8 players) | 0 / 0 MB/s (0 / 0 GB/day) [src: public/js/battle/runner.js:564] | estimated: 0.001 / 0.001 MB/s (0.09 / 0.09 GB/day across 4 boss fields in an 8-player room) [src: server/match/botBattleRun.js:76] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: public/js/battle/runner.js:564] | estimated: 0.02 / 0.02 MB/s (1.7 / 1.7 GB/day if all 300 players are simultaneously in ccDelegation boss rounds) [src: shared/protocol.js:741] |
| Server CPU | 0 % of one core [src: server/match/match/bossRounds.js:385] | estimated: < 0.01 % of one core (`_reconcileHeldBossResults` loops ≤ 4 fields at 4 Hz) [src: server/match/match/bossRounds.js:385] |
| Memory | 0 MB [src: server/match/match/reports.js:36] | 0 MB (no retained state) [src: server/match/match/reports.js:36] |
| Disk | 0 MB/day [src: server/match/match/reports.js:36] | 0 MB/day |
| Bot budget | 0 ms/round [src: server/match/botBattleRun.js:76] | 0 ms/round (reading two existing numeric fields on `battleProgress`) [src: server/match/botBattleRun.js:76] |

- Cap: active only during Final Assault / Hidden Core with SPA-CC boss-pool risk tags, on the existing 4 Hz `b.progress` cadence per authoritative field (≤ 4 fields per room), with `degen` clamped to `0..1e13` and `degenGate` to `0..1000` [src: public/js/battle/runner.js:564].
- Estimated from code inspection (no new message types or polling timers added; `degen`/`degenGate` and `boss.risk` omitted when risk tags are absent).
