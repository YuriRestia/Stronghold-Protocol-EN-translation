## 2026-12-20

### Theater: her plan card shows her reasons, her notes read in plain words

- The "Her plan" card gains four collapsed sections: why each second alliance is played or not (worth, tier, board slots, stacks now, the stacks she projects a battle until the boss round, the redeploys she measured; picked ones first, then the best three not picked), her core's carriers and stacks, the layout she took into battle (which candidate, of what kind the trace tells, the order she judged it by), and the operators her rehearsals do not count as lost.
- "Her notes this round" in the Thoughts panel is now one or two plain sentences per note, rendered per note kind with the game's English names (public/js/replay/thoughtNotes.js); text it cannot read sits under a collapsed "raw" toggle, cut at a word, never mid-word.
- Short hover titles on the Thoughts panel's Economy plan, Plan flags, Protected, Sale-locked and Pairs held rows.
- "The layout she chose" (plan card) and "Layout rehearsal" (Thoughts) now say why: which candidate she fielded and of what kind, one sentence per operator she moved or turned against her first layout with the rule that did it ("Turned Pinecone to face right: to face the area enemies' approach and hit them before they reach the blockers"), what it was expected to do against her first layout and on which key it won, the operators that face away from the enemy's path (marked), and the other layouts tried, collapsed, with their outcomes; a kept first layout says so in one line (public/js/replay/thoughtNotes.js new `layoutLines`, `layoutKindWords`, the `LAYOUT` note; theaterApp.js new `LayoutWhy`) [src: botPrtsPlacement.js prtsLayoutRecord]. Seed 42 seat 3 round 6 reads: "She fielded layout 49 of 61, a refined copy of a planner variant (early hits), over her first layout, her planner's base layout", her first layout listing Specter facing left at row 9, column 7, away from the enemies' approach [src: I:/ClaudeCrew/work/lead-prts/rec3/seed42-r6s3.json].
- Her notes gain a "Layout chosen" note per prep, marked when the fielded layout has an operator facing away from the enemy's path.
- The second-alliance rows show the worth's parts by kind and what the board slots cost, the stacks projected at the boss round and the operators fielded from outside her core; the core shows its boss-round projection (botPrtsMacro.js `prtsSecondDetail`, kept beside the seat state so the host-run bot's 4 KB memo does not grow).
- The exported .json.gz keeps her reasoning as `record.reasoning`: per seat and round her notes (all of the round's, up to 32), the layout record and the round's last plan card. Loading an export that has it fills the Thoughts panel and the plan card wherever the re-run's tape has none; an older export loads and re-runs as before (recordModel.js new `withReasoning`, `readReasoning`; replayMatchEnv.js `reasoning()`).

Export size, seed 42 co-op ABYSS at 64 layouts (the team fell in round 11, 48 seat-rounds): 453,421 → 714,968 characters raw and 23,861 → 50,829 bytes gz, about 25 KB raw a round for four seats, so a 14-round match adds about 0.4 MB raw, under the 2,000,000-character cap: nothing was trimmed [src: I:/ClaudeCrew/work/lead-prts/rec3/full.json]. Over the cap the oldest rounds' plan cards go first, then their layouts' other candidates, then their notes, then whole rounds, and the file says what went (`trimmed`).

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s [src: server/match/replayMatchEnv.js runs in the theater's replay Worker, no socket] | 0 / 0 MB/s |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s [src: same] | 0 / 0 MB/s |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: same] | 0 / 0 MB/s |
| Server CPU | 0 % of one core [src: no game-server code path calls createThinker] | 0 % |
| Memory | 0 MB on the server; the theater page's plan card stays under 4000 bytes a step [src: test/match/replay-live.test.js]; the Worker's reasoning archive about 0.26 MB for a whole match [src: I:/ClaudeCrew/work/lead-prts/rec3/full.json] | 0 MB on the server; 2,000,000 characters in the Worker [src: server/match/replayMatchEnv.js REASONING_CHARS_MAX] |
| Disk | 0 MB/day on the server; the exported file grows by about 27 KB gz a match, written only when the owner exports [src: I:/ClaudeCrew/work/lead-prts/rec3/full.json] | 2 MB raw a file [src: server/match/replayMatchEnv.js REASONING_CHARS_MAX] |
| Bot budget | 0 ms/round on the server: the layout record is built only while a trace runs (the theater's Worker) [src: server/match/botPrtsPlacement.js prtsRehearsalSteps] | 0 ms/round |

- Estimated from the code paths (no game-server route reaches the changed code); the card size measured by the test, the export measured on one whole seed 42 match.
- Cap: per seat and step at most 12 second alliance rows, 12 carriers, 12 exempt operators and 6 note lines of 240 characters [src: server/match/replayMatchEnv.js THOUGHT_LIST_MAX, THOUGHT_TRACES_MAX, THOUGHT_TEXT_MAX]; a layout record 2000 characters and 16 candidates [src: server/match/botPrtsPlacement.js LAYOUT_RECORD_CHARS_MAX, LAYOUT_RECORD_CANDS_MAX]; the export's reasoning 128 seat-rounds, 32 notes a seat-round, 2,000,000 characters [src: server/match/replayMatchEnv.js REASONING_ENTRIES_MAX, REASONING_NOTES_MAX, REASONING_CHARS_MAX].
