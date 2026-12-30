## 2026-12-30

### Unify compute.mjs ref worktree outputs and port boost-max/status upgrades

- Port `--boost-max` and `compute/status.json` live status reporting to `tools/compute.mjs`.
- Share the coordinator's `compute/out` directory into `ref` detached worktrees via symlink, expose `{outDir}` placeholder and `SP_COMPUTE_OUT` env var, so all `compute.mjs` jobs can be managed from the main checkout.

Kind: internal

Server cost: none (tooling only)
