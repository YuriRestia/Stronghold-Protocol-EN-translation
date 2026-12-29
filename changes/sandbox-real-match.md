## 2026-12-14

### Sandbox real-match parity and match-record replay

- Added live wave generation (`generateLiveWave` in `public/dev/sandbox-waves.js` backed by `server/match/waves.js`) supporting Funny, Normal, Hard, and Abyss scaling (including Abyss round 3+ movement speed scaling), rounds 1-16, Normal / Unite / Final Assault / Hidden Core kinds, explicit seeds with reroll, and variant/entry picks while preserving `hard-normal-*` URL backwards compatibility.
- Wired all real-match `BattleSpec` parameters into `public/dev/sandbox-match.js`, `public/dev/sandbox-units.js`, `public/dev/sandbox-ui.js`, `public/dev/sandbox.html`, and `public/dev/sandbox.js`: default Potential 6 and Cultivation 3 (plus global and per-unit controls), all 40 Strategies (`bandId`) and `bandProgress`, interactive `shared/rules.js` CC Risks/Rules drawer, 1-click Victoria Quick-Equip & `itemProgress` presets, `playerEffects[]` tactics and bounties, interactive prep/click `deviceOverrides`, `standIn`, `grantedBonds`, `carryState`, `feverCarry`, `lpForBoss`, `morphPairing`, Unite Left/Right helper boards, 8-player Grand Alliance scaling, and One For All shared strategies.
- Added the dev-only local `/dev/replay-record` HTTP endpoint (`server/http/devReplay.js`, guarded off when `NODE_ENV=production`, `SP_GEN`, packaged release markers, or non-local/cross-site requests) backed by `tools/replay-record.mjs` to inspect `.json` / `.json.gz` match records, extract verbatim battle specs, headlessly simulate sibling boss fields into `LocalBossPool` tick keyframes, and hydrate all Sandbox UI controls.
- Guarded Inspector spotlight alpha adjustments in `public/js/render/app.js` against `DeviceView` instances lacking `.root`.
- Redesigned the left Sandbox panel (`public/dev/sandbox-panel.css`, `public/dev/sandbox.html`, `public/dev/sandbox.js`) into a 5-tab Rhodes Tactical Workbench (`Squad`, `Wave`, `Match`, `Co-op`, `Replay`) with sticky header/tabs/status, live badges, localized CC Risk labels, and collapsible Alliance Module and Cheat rule groups.
- Added targeted unit and endpoint integration tests (`test/ui/dev-sandbox-real-match.test.js`, `test/match/sandbox-replay-endpoint.test.js`).

Kind: internal

Server cost: none
