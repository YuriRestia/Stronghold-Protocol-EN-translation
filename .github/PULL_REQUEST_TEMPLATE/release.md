> [!IMPORTANT]
> Release PR template (`staging` or `mini/*` → `dev-0.2`). Select with `?template=release.md`.

## Release summary

- Target version: `0.3.4-N`
- Target servers & branding:
  - `https://stronghold-en.dev` — default (`SP_SERVER_BRAND=yuri`)
  - `https://spa.jtai.dev` — `SP_SERVER_BRAND=fish`
  - Both servers route bug reports and feature requests to `YuriRestia/Stronghold-Protocol-EN-translation`
- Previous production deploy commit:
- Related PRs / Issues (`Closes` / `Fixes`):
- Known issues:

## Player-facing changes

- Changelog summary (`CHANGELOG.md` / `CHANGELOG.en.md`):
- Update news (`shared/release-news.json`):

## Pre-Release QA Checklist

> [!IMPORTANT]
> Tick each item only after verifying it directly on the final release commit.

- [ ] **Version & repository identity parity:** `APP_VERSION` (`shared/constants.js`), `package.json`, `package-lock.json`, `README.md`, `CHANGELOG.md` / `CHANGELOG.en.md`, `UPDATE_NEWS_ID` (`public/js/ui/matchSearch.js`), `shared/release-news.json`, `public/js/ui/about.js`, and `.github/ISSUE_TEMPLATE/*.yml` all match the target release version and `YuriRestia/Stronghold-Protocol-EN-translation`.
- [ ] **Full-diff update news & changelogs:** `shared/release-news.json` covers every player-facing change since the last production deploy (not only the latest mini branch), matches `APP_VERSION`, and passes `npm run changelog -- --check` + `node tools/i18n.mjs check --all --strict`.
- [ ] **Live browser UI smoke pass (`SP_E2E=1`):** Verified in headless Chromium (or a live browser) with zero console/page errors and zero raw `<$` / `<@` / `</>` markup leaks across Title, About (`yuri` and `fish` brands), Settings → Report a bug link, Lobby UpdateNews / Preference placement, and Custom Lobby Modifications tabs.
- [ ] **UI consumer & player-text checks:** Any change adding/rewording `<$…>` / `<@…>` rich-text markup, tooltips, or labels inspected its real UI consumer (`<RichText>` vs plain `<Tooltip>`), passes `node --test test/ui/no-raw-markup.test.js`, and follows `fish-edition/PLAYER_TEXT.md` (blind read + human sign-off for `en-text-readability` PRs, or a linked follow-up issue if deferred).
- [ ] **Menu exit accessibility rule:**
  - Every non-fullscreen menu / dialog / popup has **at least 2 ways to exit** (e.g. Close / Back / Cancel button, `Esc` key, backdrop click, or toggle button).
  - Every **full-screen modal / overlay** has **at least 3 ways to exit** (e.g. header `×` Close button, bottom/action Close or Back button, `Esc` key, or backdrop click).
  - **Allowed exceptions:** the **main menu / title screen** (nothing to exit), and **mandatory in-match gameplay decision prompts** whose only meaningful exit is a game action (e.g., strategy picker, mandatory reward/shop picker — explicitly list any such exception below; inspect-only/optional in-match overlays still follow the rule). Pre-existing menus that fall short are tracked to tighten up in the next major update.
  - Documented gameplay-action exceptions / tracked follow-ups:
- [ ] **Verification & CI:** `npm run golden`, `npm run ci`, `npm run server-cost`, and `SP_E2E=1` results recorded below (with golden moves explained if any).

## Verification

- `npm run golden`:
- `npm run ci`:
- `npm run server-cost`:
- `SP_E2E=1` browser smoke:
- `node tools/i18n.mjs check --all --strict`:
- `npm run changelog -- --check`:
