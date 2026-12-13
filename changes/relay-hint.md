## 2026-12-13

### Quicker relay starts

- When a Grand Alliance relay is coming, the server now tells every page which operators and enemies it will show while the battles' end pause is still running, so their models are ready when the relay opens: in the 4K test the relay's first seconds no longer read any new models [src: docs/history/0.3.4.md §37.126].

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player | estimated: one ~0.3 KB message a relay round, ~0.005 KB/s [unverified] | estimated: 2 relay rounds a round, the first hinted, ~0.3 KB a round [unverified] |
| Bandwidth out / in, per room (8 players) | estimated: ~2.4 KB a relay round, ~0.04 KB/s [unverified] | estimated: the same [unverified] |
| Bandwidth out / in, 300 players | estimated: ~0.0015 MB/s, ~0.13 GB/day out, 0 in (300 × 0.3 KB a ~60 s round) [unverified] | estimated: the same, a relay every round [unverified] |
| Server CPU | estimated: one more `planUnite` a relay round, under 0.1 % of one core [unverified] | estimated: the same [unverified] |
| Memory | 0 MB [src: server/match/match/unitePhase.js _relayHint keeps nothing] | 0 MB |
| Disk | 0 MB/day [src: server/match/match/unitePhase.js _relayHint writes nothing] | 0 MB/day |
| Bot budget | 0 ms/round [src: no bot code changed] | 0 ms/round |

- Cap: one b.next a battle end, at most 16 model keys [src: server/match/match/unitePhase.js RELAY_HINT_MAX]; client combat only, never solo [src: server/match/match/unitePhase.js _relayHint].
- Estimated from the message's size; the user approved these numbers on 2026-12-13.
