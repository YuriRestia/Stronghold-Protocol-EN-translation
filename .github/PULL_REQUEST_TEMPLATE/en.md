<!-- Release PRs (`staging` / `mini/*` → `dev-0.2`): add `?template=release.md` to this page's URL for `.github/PULL_REQUEST_TEMPLATE/release.md`. -->

> [!IMPORTANT]
> Pick one type of change and fill in everything below. Write "None" where there is nothing to say and "N/A" where it does not apply.

## Type of change

- [ ] fix: bug fix
- [ ] feature: new feature
- [ ] docs: documentation
- [ ] refactor: refactoring
- [ ] test: tests
- [ ] chore: maintenance

## What changed

> [!NOTE]
> Say clearly what the problem was, why it happened and what the change covers.

- What changed:
- Expected result:
- Related issues / PRs:

## Sources and assumptions

> [!NOTE]
> For game rules, cite the official data fields, PRTS or your own measurements. Write any detail you could not confirm, and how you handled it, under [ASSUMED], and mark it the same way in the code.

- Sources:
- [ASSUMED]:

## Verification

> [!NOTE]
> Run the related tests, `npm run ci` and `npm run golden`, and record the results honestly, with the reason for anything not run or skipped. For golden changes, name the scenarios and why they changed; a refactor must not change results, and when an expected result changes on purpose, run `npm run golden:update` and commit it with the change. Attach screenshots for UI changes.

- How it was verified:
- Related tests:
- npm run ci:
- npm run golden:
- Golden changes:
- Screenshots / recordings:

## Not applicable

- Items that do not apply:
- Why:

## Checklist

<!-- Release PRs (`staging` / `mini/*` → `dev-0.2`): add `?template=release.md` to this page's URL for `.github/PULL_REQUEST_TEMPLATE/release.md`. -->

> [!IMPORTANT]
> Last step: look over your answers and tick only what you have done.

- [ ] This PR handles one topic only
- [ ] I ran the related tests, `npm run ci` and `npm run golden`, and filled in the results honestly
- [ ] For rule changes, I updated the docs and ran the docs checks
- [ ] For an Operator kit, it covers one Operator only and includes the Fidelity checklist with every item ticked
- [ ] For UI or player-text changes, I inspected the real rendered UI consumer (no raw `<$`/`<@` markup leaks, verified in browser or `test/ui/no-raw-markup.test.js`) and followed `fish-edition/PLAYER_TEXT.md` where applicable
- [ ] For new or modified menus/modals, the menu-exit rule is satisfied (≥ 2 exit ways for menus/dialogs, ≥ 3 for full-screen modals; main menu and explicitly noted mandatory gameplay-action prompts excepted)
