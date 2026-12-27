## 2026-12-27

### Fall back to latest release in `assets:release-local` on 404

- `tools/fetch-release-local.mjs` now falls back to `latestTag(repo)` when the default `v<package.json version>` release zip returns HTTP 404 and no explicit `--tag` was passed (#131).

Kind: internal

Server cost: none
