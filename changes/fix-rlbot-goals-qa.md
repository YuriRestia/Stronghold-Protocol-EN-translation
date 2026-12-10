## 2026-12-08

### rlbot goal tracker QA fixes (follow-up to #226 / #231)

- `tools/rlbot-goals.mjs` `summarizeWinrate()` now aggregates winrate `n` and binomial SE per match (`firstSeat`) rather than per seat row (fixing 4-clone Ultimate reporting `4×` match count and `0.5×` SE), and excludes Risk-tag records (`risk === 0`) from plain Ultimate winrate pools.
- `collectFiles()` now recurses into `<YYYY-MM-DD>/` subdirectories written by `RecordStore`, and `factsOf()` handles a null `seat.stats` defensively.

Kind: internal

Server cost: none
