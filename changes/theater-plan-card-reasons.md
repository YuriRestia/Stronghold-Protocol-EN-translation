## 2026-12-20

### Theater: her plan card shows her reasons, her notes read in plain words

- The "Her plan" card gains four collapsed sections: why each second alliance is played or not (worth, tier, board slots, stacks now, the stacks she projects a battle until the boss round, the redeploys she measured; picked ones first, then the best three not picked), her core's carriers and stacks, the layout she took into battle (which candidate, of what kind the trace tells, the order she judged it by), and the operators her rehearsals do not count as lost.
- "Her notes this round" in the Thoughts panel is now one or two plain sentences per note, rendered per note kind with the game's English names (public/js/replay/thoughtNotes.js); text it cannot read sits under a collapsed "raw" toggle, cut at a word, never mid-word.
- Short hover titles on the Thoughts panel's Economy plan, Plan flags, Protected, Sale-locked and Pairs held rows.

Kind: internal

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | 0 / 0 MB/s [src: server/match/replayMatchEnv.js runs in the theater's replay Worker, no socket] | 0 / 0 MB/s |
| Bandwidth out / in, per room (4 players) | 0 / 0 MB/s [src: same] | 0 / 0 MB/s |
| Bandwidth out / in, 300 players | 0 / 0 MB/s (0 / 0 GB/day) [src: same] | 0 / 0 MB/s |
| Server CPU | 0 % of one core [src: no game-server code path calls createThinker] | 0 % |
| Memory | 0 MB on the server; the theater page's plan card stays under 4000 bytes a step [src: test/match/replay-live.test.js] | 0 MB |
| Disk | 0 MB/day [src: nothing written] | 0 MB/day |
| Bot budget | 0 ms/round [src: no bot file changed; the card reads her state and trace lines after they are made] | 0 ms/round |

- Estimated from the code paths (no game-server route reaches the changed code); the card size measured by the test.
- Cap: per seat and step at most 12 second alliance rows, 12 carriers, 12 exempt operators and 6 note lines of 240 characters [src: server/match/replayMatchEnv.js THOUGHT_LIST_MAX, THOUGHT_TRACES_MAX, THOUGHT_TEXT_MAX].
