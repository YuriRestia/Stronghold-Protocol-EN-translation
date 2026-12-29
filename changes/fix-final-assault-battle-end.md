## 2026-12-13

### Final Assault no longer stalls when switching windows mid-fight

- Switching windows or hiding the browser tab during the Final Assault could drop the AI pair's browser-run boss field early and stall the human's own battle clock when animation frames paused, leaving the leader alive on the server until overtime LP drain ended the run.
- Live bot boss fields now stay on a hidden tab (whose Web Worker continues running), fall back to a hidden human on disconnect, and re-offer once on a first silence instead of giving up immediately; the browser battle runner also steps authoritative battles when animation frames pause for more than 0.5 s while the window is occluded [src: public/js/battle/runner.js:753].
- Server takeover replays of boss fields (`CreditPool`) now preserve pre-takeover HP ratio during catch-up so leader low-HP phases (such as Samivilin's Madness) do not trigger at `t = 0`, and non-authoritative display replicas (`LocalBossPool`) follow the server's pool HP directly so a taken-over client no longer shows the leader dead while the server pool still holds HP.

Kind: player

News:

- point: Fixed {term:最终攻势} battles failing to end properly after switching windows mid-fight
  zh: 修复了{term:最终攻势}期间切出窗口后战斗可能无法正常结束的问题
  ja: {term:最终攻势}中にウィンドウを切り替えた際、戦闘が正常に終了しない不具合を修正しました
  ko: {term:最终攻势} 중 창을 전환했을 때 전투가 정상적으로 종료되지 않던 문제를 수정했습니다
  zh-TW: 修復了{term:最终攻势}期間切換視窗後戰鬥可能無法正常結束的問題

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day; fewer synthetic give-ups, no new message types) [src: server/match/match/botBattles.js:114] | estimated: +1 `b.botBattle` retry (~4–8 KB) on 1st boss silence, < 0.0005 MB/s [unverified] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s [src: server/match/match/botBattles.js:114] | estimated: +1 `b.botBattle` retry per boss field, < 0.0005 MB/s [unverified] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: server/match/match/botBattles.js:114] | estimated: < 0.01 MB/s (< 0.8 GB/day) across 300 concurrent boss rounds [unverified] |
| Server CPU | 0 % of one core [src: server/match/finalAssault.js:213 arithmetic only] | 0 % [src: server/match/match/botBattles.js:114] |
| Memory | 0 MB [src: server/sim/spec.js:216 one boolean field on LocalBossPool] | 0 MB |
| Disk | 0 MB/day [src: server/match/match/botBattles.js:114 writes nothing] | 0 MB/day |
| Bot budget | 0 ms/round [src: no prep rehearsal or bot budget changed] | 0 ms/round |

- Cap: at most one live boss-field retry per silent sole executor before `BOT_HOST_STRIKES` (2) demotes them [src: server/match/match/botBattles.js:16].
- Not measured with the traffic meter: adds no new frame types or polling intervals; reuses existing `b.botBattle` / `b.pool` channels.
