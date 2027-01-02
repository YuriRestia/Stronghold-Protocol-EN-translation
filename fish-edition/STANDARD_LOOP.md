# Standard loop

The order of work for each session, or whenever Fish asks to "go through the standard loop". Do the steps in order,
skip the ones with nothing to do, and finish with the report in step 11.

Repos (since 2026-12, GitHub #222): **home** is `YuriRestia/Stronghold-Protocol-EN-translation` (remote `yuri`),
integration branch `dev-0.2`; work goes through `staging` and, during a freeze, a `mini/0.3.4-N` branch (BRANCHES.md, GitHub #30). Our old fork
`evenifyouforget/Stronghold-Protocol-EN` (remote `origin`) stays open for its old issues, PRs and milestones, and
**sganggs** is `sganggs/Stronghold-Protocol` (remote `sganggs`, nothing is synced from it any more: they added SPA3,
2026-11-11).

Until end of service (`untracked/eos-notes.md`): bug fixes and minor PRs only, plus the final SPA-CC balance update and
the DYYBot line.

## 1. Fetch and look around

- `git fetch --all --prune`.
- Note anything new on `yuri/dev-0.2`, `yuri/staging` and the current `yuri/mini/*` branch.
- Check where `dev-0.2`, `staging` and the current mini stand, and whether their last CI run is green.

## 2. Sync TODO.md with GitHub

For Yuri's repo (new issues and PRs live there) and our old fork, as far as our PRs and issues go:
- in-flight PRs: state, CI, reviews, and new comments since the last loop;
- issues: new ones, new comments, and ones that changed state;
- comments on our PRs on Yuri's repo.

Scope is by **milestone**, not label (Fish, 2026-11-24). Both `YuriRestia/Stronghold-Protocol-EN-translation` and `evenifyouforget/Stronghold-Protocol-EN` now have milestones; assign every open issue and PR to the target milestone (`gh pr create --milestone "..."` or `gh api -X PATCH repos/…/issues/N -F milestone=<number>`), and attach labels via REST (`gh api -X POST repos/…/issues/N/labels`) if `gh pr edit --add-label` hits GitHub's Projects-classic deprecation error. Because legacy items still live on `evenifyouforget/Stronghold-Protocol-EN`, sweep both repositories during Step 2. Each loop, move what has slipped to the next milestone and adjust the scopes to what was realistically done; items that wait on Fish or aren't planned have no milestone.

Bring TODO.md up to date: drop what is done, add new open work under its heading and in "What blocks what", and keep
each fact in the one place TODO.md's table names. Findings go on the GitHub issue or in the file the item points to,
not in TODO.md. The gh token works on Yuri's repo since 2026-12-02: push branches, open PRs and manage labels there when
Fish asks, and answer comments addressed to us signed as orca; ask Fish before anything else on Yuri's side (their
issues, their branches, closing or merging).

## 3. Close issues that are already done

Close an issue when its fix has reached `dev-0.2` but GitHub didn't close it, for example because the "Closes #N" line
was missing from a mini → dev-0.2 squash message. Comment with the PR that fixed it. An issue whose fix is still only on
a mini branch stays open.

## 4. Maintain in-flight PRs

For each open PR on our repo:
- red CI: find the cause and fix it, or say why it's unrelated (a known flake, an environment failure);
- merge conflicts: merge the base branch in;
- keep the description and labels current. Labels always include `drafted-by-ai`, never `playtested`;
- a PR that adds or rewords text players see gets a blind read before it's ready (`PLAYER_TEXT.md`: the style rule, the
  prompt, the log), with the result in its description;
- for new UI/VFX work needing visual iteration, use an interactive local mock with parameter controls and JSON export (`UI_VFX_DRAFTING.md`);
- for PRs touching UI or player text, inspect the real rendered consumer (no raw `<$`/`<@` markup leaks) and verify any new or modified menu meets the menu-exit rule (Step 7) before leaving draft;
- close it if a recent change made it irrelevant, with a comment saying which change.

PRs on Yuri's repo: report what needs doing and ask before pushing to their branches.

## 5. Clean out pr-descriptions/

Delete a file in `pr-descriptions/` when its PR is merged or closed. Git history keeps the file, and the PR on
GitHub keeps the text.
- Find the PR from the file's "Branch `…`" line: `gh pr list --repo <repo> --state all --head <branch>`.
- Keep a file whose PR is still open, and a file that hasn't been made a PR yet.
- Keep the newest merged file of each kind as the template for the next one: today `mini-0.3.4-4.md` (mini → dev-0.2)
  and `sync-yuri-2026-11-28.md` (an old Yuri sync, kept for the merge-base recipe). When a newer one of the same kind lands, it becomes the template and
  the old one goes.
- If a file has no "Branch" line, add one while you're there, or ask Fish if it's unclear what the file belongs to.

## 6. Bring `dev-0.2` into `staging` and the mini, if needed

When `dev-0.2` has moved on (an emergency fix, or Yuri's own PRs), merge it into `staging` (and into the current mini, if there is one) with a plain `git merge` (one
repo now, so the parents are real; the hand-made merge base of the old syncs is no longer needed). Regenerate goldens and
generated data instead of hand-editing `data/*.json` (`npm run merge:generated`), run the full `npm test`, and say in
the PR description what conflicted and how it was resolved.

## 7. Staging, freeze and release

The convention is B + C of GitHub #30 (Yuri accepted it, 2026-12-01; the issue stays open until a full release has gone
through it):
- Normal work: `dev-0.2 <- staging <- feature/fix branches`. PRs target `staging`.
- `staging` is also the beta-test branch: a separate beta server is live from it for 1 to 3 days before it reaches
  production. While it is under that **feature freeze**, new work targets the next `mini/0.3.4-N` (or another name,
  variation C) instead; the mini merges into `staging` when the freeze ends.
- An emergency fix goes `dev-0.2 <- wip` directly; a critical fix that ignores the freeze goes `staging <- wip`.
- Release: the `staging` → `dev-0.2` PR (title, changelog, `Closes` lines, known issues; `pr-descriptions/mini-0.3.4-4.md`
  is the template). Nothing is "synced to Yuri" any more; it is all one repo.
- **Pre-Release Gate (before marking any release / `mini/*` / `staging` → `dev-0.2` PR ready — use `.github/PULL_REQUEST_TEMPLATE/release.md` via `?template=release.md`):**
  1. **Version & repo identity parity:** `APP_VERSION` (`shared/constants.js`), `package.json`, `package-lock.json`, `README.md`, `CHANGELOG*.md`, `UPDATE_NEWS_ID` (`public/js/ui/matchSearch.js`), `shared/release-news.json`, `public/js/ui/about.js`, and `.github/ISSUE_TEMPLATE/*.yml` all match Yuri's target release version and repository (`YuriRestia/Stronghold-Protocol-EN-translation`, `SP_SERVER_BRAND=yuri` default).
  2. **Full-diff update news:** `shared/release-news.json` covers every player-facing change since the last production deploy (not only the latest mini branch).
  3. **Browser UI smoke pass:** run headless Chrome UI checks (`SP_E2E=1 node --test test/ui/rules-modz.e2e.test.js`) covering Title, About, Settings bug-report link, Lobby UpdateNews / Preference placement, and the Custom Lobby Modifications dialog with zero console/page errors or raw `<$`/`<@` markup leaks.
  4. **UI consumer & rendered-markup guard:** any added/reworded `<$…>`/`<@…>` markup or labels were verified in their real UI consumer (`PLAYER_TEXT.md`) and pass `node --test test/ui/no-raw-markup.test.js`.
  5. **Menu exit accessibility rule:** every non-fullscreen menu/dialog has at least 2 ways to exit and every full-screen modal has at least 3 ways to exit; only the main menu is automatically exempt, plus explicitly documented mandatory in-match gameplay decision prompts whose only meaningful exit is a game action (e.g., strategy/reward/shop pickers). Pre-existing menus that fall short are tracked to tighten up in the next major update (e.g., `0.3.4-14`).

## 8. Urgent items

Bugfixes and anything else that blocks players or server owners get a PR before new feature work.

## 9. Fish's other requests

Features, research, and questions.
- Dev work targets `staging`, or the next mini while `staging` is frozen (step 7).
- Keep one audience per PR: display-only changes apart from gameplay mods.
- Log every answer to a question in a file, not only in chat:
  - questions about the bots go in `ai-players/`;
  - other answers go on the GitHub issue, or in the file the TODO item points to;
  - Fish's own questions and scenarios are in `MISC_USER_QUESTIONS.md`.
- When an item is done, remove it from TODO.md (or tick Fish's own checklist items, with where the answer is).

## 10. Commit the notes

- Everything in `fish-edition/` is committed or gitignored (`untracked/`, `images/`). `git status fish-edition/`
  should show nothing at the end of the loop.
- Commit Claude's edits as Claude. Fish commits Fish's own planning edits.
- When the loop changed notes that belong in the mini branch, put them in a `wip/loop-notes-<date>` PR into it, with a
  description file in `pr-descriptions/`.
- When a mini's freeze ends, open its PR into `staging`; when `staging` is ready, the `staging` → `dev-0.2` PR (step 7).

## 11. Report

Tell Fish, in short:
- what changed on GitHub since the last loop;
- what was done in this loop, with links to any PRs opened;
- what needs a decision, playtesting, or an action only Fish can take (merging, anything
  outward-facing on Yuri's side);
- what's next.
