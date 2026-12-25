## 2026-12-18

### Bot benchmark match records: detail mode

- `tools/botbench.mjs --records` now saves its records in a detail mode (`installRecorder(m, { detail: true })`, marked `detail: 1`): each round row gives every seat's Funds income by source (`fundsIn`), the operators and items in its hand (`bench`, `benchItems`) and, for a PRTS bot seat, its designated and effective role; each battle gives its time and how it ended, a normal battle the bounty enemies scheduled and killed, a Final Assault or Hidden Core field the boss pool left and each player's leader damage, and a joint defence the enemies each leaker handed in, how many were killed, the bounty coins they carried and the coins each helper earned.
- Funds credits carry a source label: the round income in parts (income, the strategy's onIncome effect, last round's pending Funds, the extra Funds rule), battle coins by kind (own battle, joint defence, perfect-payout bounties), and an effect's Funds by its effect key, the extra runs of the Investor bond as the bond's. Labels only: amounts, order and results are unchanged.
- `tools/botbench.mjs --trace` (with `--records`) also writes each game's PRTS lineup decision trace beside its record, `<record>.trace.jsonl.gz`: a header line, the trace entries, a line per round with each seat's LP and leaks, and an end line, at most 20 MB of JSON lines per game [src: tools/botbench.mjs:132], after which the file ends with a `truncated` line. The botbench workflow gets a `trace` input (default off) that passes the flag and uploads the files as `traces-<suite>-<bot>-<shard>` artifacts. Without the flag nothing is traced or written.
- Before: a record had no income by source, no bench, no battle end, and the boss fields of an all-bot match had no outcome (`out: null`, the server ran them without `_fieldDone`).

Kind: internal

Server cost: none (the live server and the replay never turn detail mode on, so their records are unchanged; the Funds labels add no frames, no file writes and no bot work)
