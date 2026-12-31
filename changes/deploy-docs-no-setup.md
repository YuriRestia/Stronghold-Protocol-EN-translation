## 2026-12-30

### Clarify first-time setup vs fast restarts in deploy docs

- Clarify in `docs/DEPLOY.en.md`, `docs/DEPLOY.md`, and `README.md` that `scripts/start.sh` / `scripts/launch.mjs` runs `tools/setup.mjs` (downloading missing assets before starting the server), whereas `npm start` or `scripts/start.sh --no-setup` skips setup for fast routine restarts.

Kind: internal

Server cost: none (docs only)
