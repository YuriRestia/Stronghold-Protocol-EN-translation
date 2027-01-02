## 2026-12-31

### Add unified compute & ML dashboard

- Add `tools/compute-dashboard.mjs` generating a self-contained `compute/dashboard.html` (plus a redirect at `compute/out/rlbot-dashboard.html` and optional `--serve` localhost view) with live daemon/boost status, active/historical job progress, held-out confirmation & frozen `elov3` comparisons, and evolution archive SVG charts.
- Wire `node tools/compute.mjs dashboard` and throttled automatic dashboard refreshes into `tools/compute.mjs`.

Kind: internal

Server cost: none (tooling only)
