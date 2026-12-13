## 2026-12-13

### A dev-0.2 push skips the full CI when staging already tested the same code

- A push to `dev-0.2` first runs a short job (`tested`, tools/ci-already-tested.mjs, read-only token). When the pushed
  code equals a commit whose `staging` full CI run passed, or differs from it only in changelog files
  (`FORK-CHANGELOG.md`, `CHANGELOG*.md` at the root, `changes/**`: the release's fold commit), the test shards, Node 24
  guards, golden and tooling are skipped and `full CI` passes, naming that staging run.
- Anything else runs the full CI as before: no green staging run yet, an emergency fix pushed straight to `dev-0.2`, a
  merge with other changes, or an error in the look-up (the job can't turn the run red).
- Unchanged: pull requests (full into `dev-0.2`, quick elsewhere), runs by hand, `staging` and `feature/**` pushes, and
  every check name.

Kind: internal

Server cost: none (CI and tooling only: .github/workflows/ci.yml, tools/, test/, docs/; runs on GitHub's runners)
