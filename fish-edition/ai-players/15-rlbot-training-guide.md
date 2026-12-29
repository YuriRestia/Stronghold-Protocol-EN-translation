# 15. `rlbot` (#197) Unattended Local Training Guide

This guide explains how to run, monitor, and adjust the 1-week unattended `0`-token `rlbot` training loop via `node tools/compute.mjs`.

## 1. Starting, Stopping, and Monitoring

On a fresh checkout, initialize the local job definitions, starting checkpoints, snapshot, and dashboard once:

```bash
node tools/ml/rlbot-setup.mjs      # idempotent; skips existing local files (--force to overwrite)
node tools/compute.mjs --detach    # starts in background (logs to compute/run.log)
node tools/compute.mjs status      # shows progress of every active job
node tools/compute.mjs stop        # stops cleanly after in-flight chunks finish (<= 10 min)
```

Open `compute/out/rlbot-dashboard.html` in a browser at any time (auto-refreshed every ~60s by `rlbot-dashboard`) to view:
- Live compute queue activity, recent completed chunks, and daemon/error status
- Battle Surrogate (`large-v2`, `xlarge-v2`) & Decision-Point (`large`, `xlarge`) **train vs. val loss** curves and model leaderboard
- `evobot` vs `sampled` vs `DIY` vs `rlbot` snapshots on Natural Solo ABYSS and Curated Gift Scenarios (`teacher-combo-iso` vs `rlbot`)

## 2. Enabling / Disabling Fast-Forward Games in Decision-Point Training

By default, fast-forward games (`SurrogateBattle`, in `compute/out/rlbot-records/ff`) are **excluded** from Decision-Point training (`"dpIncludeFastForward": false`).

To toggle this:
1. Edit `compute/local/rlbot-config.json`.
2. Change `"dpIncludeFastForward": false` to `"dpIncludeFastForward": true` (or back to `false`).
3. No restart is required: the next `rlbot-train-dp-*` chunk picks up the setting automatically.

## 3. Halting, Re-enabling, or Adding a Model Size

`tools/compute.mjs` live-reloads `compute/local/jobs/*.json` on every tick (no restart needed):
- **Halt a model size:** Open `compute/local/jobs/rlbot-train-<surrogate|dp>-<size>.json` and add `"disabled": true`.
- **Re-enable a model size:** Change `"disabled": true` back to `"disabled": false` (or remove the line).
- **Add a new model size (e.g., `xlarge`):** Copy `rlbot-train-surrogate-large.json` to `rlbot-train-surrogate-xlarge.json`, change `"id"` and `--size xlarge`, and pass `"--hidden", "256,128"` in `argv` (first run auto-initializes).

## 4. How to Tell If Our Initial Model Size Guess Was Too Small or Too Big

Check `compute/out/rlbot-dashboard.html`:
- **Too small (underfitting):** Both *train* and *val* loss flatten out high while a larger size achieves a clearly lower *val* loss. Action: halt `small`, optionally add a larger size.
- **Too big (overfitting):** *Train* loss drops steadily toward 0 while *val* loss stops improving or climbs above smaller sizes. Action: halt `large`; the snapshotter automatically picks the size with the lowest *val* loss (`best.json`).
