## 2026-12-23

### Fix stale render/app.js regex tests on staging

- Updated `test/ui/issue602-deploy-fold.test.js` and `test/docs-consistency.test.js` to accept the `if (!seekSkipDraw) stepCamera(now)` guard and `dragStandTile({ target, legal })` refactor introduced in `public/js/render/app.js` by `8ca77aa10` (`feature/sandbox-rewind-remote-replays`).

Kind: internal

Server cost: none
