## 2026-12-15

### Sandbox Studio UX, Inspector & Workflow Overhaul

- Converted `public/dev/sandbox.html` into a fixed full-viewport field (`100vw × 100vh`) with non-shifting docked/floating overlay rails (`#panel`, `#right-dock`), detaching the draggable **Battle Meter** from the Right Dock (`#meter-toggle`) and auto-hiding the Right Dock on unit deselect.
- Streamlined the Left Workbench into 3 tabs (`Squad`, `Wave`, `Replay`), extracted **Match Rules, Strategies & Co-op** into a dedicated 4-tab modal window (`#match-backdrop`) displaying translated English strategies/tactics/bounties/CC risks (`data.get`), moved shortcuts to a `?` popover (`#keys-popover`) beside `View ▾`, and removed unused Quick-Equip QA presets and duplicate `Dummy` button.
- Upgraded the Right Dock **Unit Panel** (`UnitCard` / `BattleUnitView`) with a compact header (zero dead portrait space, cropped square profession glyph, `16px` Battle HP bar), single action chip strip (`T#`, clickable `Normal ⇄ Elite` / Custom `T5 ⇄ T6` toggle, and `Pin Range`, using the existing on-unit `Retreat` / `Destroy` plates and wheel), full-width stacked stats & high-contrast Attack Range buttons, renamed `Cultivate` → `Promotion` (`E0` / `E1` / `E2` / `E2 60`), Inspector cleanup (2×3 scene grid, side filter dropdown replacing the 88-enemy chip bar, 1-row footer), and opaque sticky bottom combat overrides footer.
- Converted Operator & Equipment pickers into non-modal resizable drawers supporting Custom Squad grouping by Arknights class (`operatorGroups`) with a `T5 | T6` tier selector, duplicate count badges, right-click LIFO removal, and pointer drag-to-board deployment onto tiles or bench.
- Added 3-tier game loadout/skin auto-sync on operator placement (`sp.pref.*` → loopback `GET/POST /dev/loadout.json` → strongholds defaults via `resolveLoadout` + `stronghold-all-*.json` import), right-to-left bench slot allocation matching the server, live 3D Enemy Preview Pen population (`buildNextEnemies`), live Unite leak wave rebuilding (`#leak-sample`), helper board switcher pills with on-canvas banner, clean field audio teardown on prep/fight transitions, and a localhost-only `logs/records/` replay selector (`GET /dev/replay-records`).

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s (0 / 0 GB/day) [src: server/http/devReplay.js:31-35 disabled when NODE_ENV=production or SP_GEN] | 0 / 0 MB/s (0 / 0 GB/day) [src: server/http/devReplay.js:31-35] |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s (0 / 0 GB/day) [src: server/http/devReplay.js:31-35 no match/room traffic touched] | 0 / 0 MB/s (0 / 0 GB/day) [src: server/http/devReplay.js:31-35] |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: server/http/devReplay.js:31-35 loopback dev-only] | 0 / 0 MB/s (0 / 0 GB/day) [src: server/http/devReplay.js:31-35] |
| Server CPU | 0 % of one core [src: server/http/devReplay.js:31-35 zero production overhead] | 0 % of one core [src: server/http/devReplay.js:31-35] |
| Memory | 0 MB [src: server/http/devReplay.js:31-35] | 0 MB [src: server/http/devReplay.js:31-35] |
| Disk | 0 MB/day [src: server/http/devReplay.js:18 .cache/sandbox-loadout.json loopback dev-only] | 0 MB/day in prod; 0.5 MB local write cap in dev [src: server/http/devReplay.js:20] |
| Bot budget | 0 ms/round [src: no bot code changed] | 0 ms/round |

- Cap: production disabled via `devReplayEnabled` [src: server/http/devReplay.js:31-35]; local dev endpoints restricted to loopback IPs (`isLocalIp`), `MAX_LOADOUT_BODY_BYTES` = 512 KB [src: server/http/devReplay.js:20], `MAX_REPLAY_BODY_BYTES` = 32 MB [src: server/http/devReplay.js:19], and `MAX_RECORDS_LIST` = 50 entries [src: server/http/devReplay.js:21].
- Bandwidth, disk, CPU, and memory impact estimated from loopback/dev-only early-return guards (`devReplayEnabled` returns false when `NODE_ENV=production` or `SP_GEN` is set).
