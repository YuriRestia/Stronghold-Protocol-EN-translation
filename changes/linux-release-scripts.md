## 2026-12-11

### The release scripts run on Linux and macOS

- `scripts/release.mjs` and `scripts/deploy-regions.mjs` ask for a server's administrator password in the terminal on each run there, and store nothing (Windows keeps remembering it encrypted).
- The update news opens in `$VISUAL` or `$EDITOR`, else nano or vi. Before: only Notepad.
- Nothing changes on Windows.

Kind: internal

Server cost: none (release tooling only)
