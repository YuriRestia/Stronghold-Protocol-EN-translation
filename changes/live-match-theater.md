## 2026-12-19

### Live match theater on the real match screen

- New dev page `/theater.html`: a seeded bot-only match runs in the replay Worker (`runLiveMatch` in `server/match/replayMatchEnv.js`) and plays on the real match screen (`public/js/screens/game.js`) for one seat, fed through a fake net and store like `public/dev/game-mock.js`. Battles run through the real battle runner as display replicas (never authoritative), with sound and a mute button.
- Step tape (`public/js/replay/liveTape.js`): a step after every recorded action of every seat, every phase change and every battle start, with m.public, every seat's m.private (unchanged ones shared), every seat's foresight and b.start. Capped at 12000 steps and about 160 MB of step JSON; the oldest round drops first and the step list says so (a 4-seat PRTS ABYSS match measured 1280 steps, 12.5 MB).
- The page owns the playhead: play / pause / speed, previous / next step of the shown seat (arrow keys), round jump (Page Up / Page Down, round selector), a step list per seat and round, "Live", and a seat switch at any time that shows that seat at the same moment (in a battle: its own field from the start). A past battle can be replayed from its start or skipped; there is no seeking inside a battle. The Worker runs at most 60 steps past the furthest step shown; "Run to end" simulates the rest at once.
- PRTS foresight panel (the next four shops from `peekFutureShops`, with names and prices), last action, merge reward offers, notes with "copy all" (at most 200), export `.json.gz` and load `.json.gz`. Watching only: every intent is swallowed; `g.unitStats` and `g.deck` are answered read-only by the Worker while the newest step is on screen.
- A loaded record is re-run from its seed and settings and every action is compared; a record that cannot be re-run (human seats, another app version, no bot strategy, plugin content) or that diverges opens in the classic theater (`/replay.html?handoff=1`, the file passed by postMessage).
- Theater records now also carry `botRehearsal` and `seatStreams` next to `botStrategy` / `botIds`, so a loaded file can be run again with the same settings.

Kind: internal

Server cost: none
