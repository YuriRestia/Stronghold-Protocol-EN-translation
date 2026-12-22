## 2026-12-23

### Document rlbot architecture decisions and cancellation gates

- Added `fish-edition/ai-players/14-rlbot-architecture-decisions.md` defining concrete architectures, deliverables, and pass/fail gates for placement recipes (`recipe-arrange`) and classical goal-conditioned routing (`comp-router`), and cancelling model-based economy planning and ML goal-conditioned RL for `rlbot` (deferring `V(state)` behind the prep-loop refactor for `blindfold`).
- Added `fish-edition/ai-players/15-v-state-and-tactics-v2.md` auditing Yuri's `feature/prts-native-split` branch, answering the three `V(state)` ML questions, specifying the `P0` Tactics v2 / interleaved prep infrastructure ("Sabotage by legacy"), and documenting the `orca`/`shark` visibility and execution split.

Kind: internal

Server cost: none
