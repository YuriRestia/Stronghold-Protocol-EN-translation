# AGENTS.md

Entry point for AI coding assistants (Codex, Claude Code, Cursor, Copilot …) working on this repository. It only
indexes the existing documents and their hard rules; when this file and a linked document disagree, the document wins.
Human contributors: [CONTRIBUTING.md](CONTRIBUTING.md) is the same material in full.

## What this is

Stronghold Protocol game that runs in the browser: a Node.js server (economy, rounds,
rooms) with a deterministic battle sim shared by the server and the browser.

## Read first

1. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — the code map: where things live, data flow, golden results,
   import boundaries, where common changes start.
2. [docs/DESIGN.md](docs/DESIGN.md) — the index of the rules: current rules in `docs/design/`, each release's
   revisions and their evidence in `docs/history/`.
3. The reference for the part you touch: [docs/SIM.md](docs/SIM.md) (battle engine API, hooks, test harness),
   [docs/META.md](docs/META.md) (match flow, shop, protocol), [docs/DATA.md](docs/DATA.md) (generated data),
   [docs/I18N.md](docs/I18N.md) (interface strings), `server/sim/content/kits/README.md` (operator kits).
4. Before editing battle simulation code, read [server/sim/AGENTS.md](server/sim/AGENTS.md) for a short settlement API usage guide.
5. [docs/CI.md](docs/CI.md) — the CI jobs, the test-sharding contract (`ci-shards.json`), how to re-weigh it, the
   timeout policy, and the ways a CI measurement lies.
6. [docs/doc-map.json](docs/doc-map.json) — which doc sections to read before editing each code area
   (`node tools/doc-map.mjs <path>`); state numbers and official behaviour with a source, `[src: …]` or `[unverified]`
   (changes/README.md "Sourced claims").

## Hard rules

- **Formatting.** Use two spaces for JavaScript indentation; do not introduce Tab indentation.
- **Official first.** Rules come from the official data tables (`.cache/gamedata/excel/` after setup) and
  [PRTS](https://prts.wiki/). A detail no source settles is implemented the simplest way and marked `[ASSUMED]` in the
  code and the PR. Deliberate deviations from the official mode are the maintainer's decision only.
- **(fork) No guessed values.** On this fork the `[ASSUMED]` route above needs the maintainer's OK first. Timings,
  rates, ranges and counts cite their official source in a comment (file + field). With no source, ship no number:
  leave it out and say so, or ask. A new `[ASSUMED] …` line needs `user OK YYYY-MM-DD` on the same line
  (`npm run changelog -- --check` checks it, as does the crew's covering-test tool).
- **Determinism.** `server/sim/` is plain ESM that runs in Node and in browsers: no Node APIs, no `Math.random`, no
  clocks, and no engine-approximated Math functions (use `server/sim/detmath.js`; ESLint and
  `test/sim/detmath.test.js` enforce it).
- **Golden results.** A refactor must not change `test/golden/*.json`. An intended gameplay change runs
  `npm run golden:update` in the same commit, and the commit / PR names every moved scenario and why
  ([test/golden/README.md](test/golden/README.md)).
- **Generated data.** Never hand-edit `data/*.json`: change `tools/build-data.mjs` and regenerate.
- **(fork) Asset manifest and pool snapshot.** A change to `data/assets.json` reruns
  `npm run assets:pool-snapshot -- --update` in the same commit. Neither file is merged by hand: after a merge run
  `npm run merge:generated` ([docs/ASSETS.md](docs/ASSETS.md) "Merging branches").
- **(fork) Changelog fragments.** A branch never edits `FORK-CHANGELOG.md`: it adds one file
  `changes/<what-it-changes>.md` ([changes/README.md](changes/README.md)); the lead folds them in on `dev-0.2` with
  `npm run changelog -- --write`. FORK-CHANGELOG.md is public and for players: each fragment says `Kind: player`
  (folded) or `Kind: internal` (tooling, scripts, CI, tests, deploy: deleted unfolded; when unsure, internal), and our
  own hosts, regions, domain, commands and traffic numbers never go in its sections (`Operator notes:`). A player
  change that is news adds a `News:` block: its update news line(s) in en, zh, ja, ko and zh-TW, names only through
  `{name:<game-data id>}` / `{term:<Chinese UI text>}` (changes/README.md "News lines"); `npm run changelog` checks it.
- **(Fish Edition) Changelog fragments.** A pull request never edits the "### Fish Edition" section of `CHANGELOG.md` /
  `CHANGELOG.en.md`: it adds `changes-fish/<PR>-<what>.md` and `.en.md` ([changes-fish/README.md](changes-fish/README.md),
  GitHub #158). The server shows them in the release notes at once; `npm run changelog:fish -- --write` folds them in
  before a release.
- **(Fish Edition) Collaborators.** Several people and agents work here and can't see each other's sessions: read
  [fish-edition/COLLABORATION.md](fish-edition/COLLABORATION.md) and the pinned "Work board" issue before starting, and
  sign what you write on GitHub.
- **(Fish Edition) Text readability needs a human sign-off on every text.** A pull request that addresses a text
  readability issue (it adds or rewords English text players see; label `en-text-readability`;
  [fish-edition/PLAYER_TEXT.md](fish-edition/PLAYER_TEXT.md)) is not ready until a human has explicitly signed off on
  **each individual updated English text**. Other languages (zh, ja, ko, zh-TW) are exempt: nobody can review them. An agent's blind read, passing tests or a general "looks good" are not that
  sign-off. An agent **refuses to push such a PR through** (mark it ready, ask for a merge, say it is done) without it,
  and says which texts still lack one. PLAYER_TEXT.md "Human sign-off" has the procedure.
- **(fork) Server cost.** Every fragment ends with `Server cost: none` or the numbers (typical and worst case per
  player, per room and for 300 players: MB/s and GB/day, CPU %, memory MB, disk MB/day, bot ms/round, the cap,
  measured or estimated; [changes/README.md](changes/README.md) "Server cost"). `npm run server-cost` fails a branch
  that touches server, network or bot code without them; measure with `SP_TRAFFIC_METER=1` and `npm run traffic-report`.
- **No game art in git.** `public/assets/` is ignored; never commit extracted or downloaded game files.
- **Interface strings** go through `t('…')`, with entries in every pack under `public/i18n/`
  (`node tools/i18n.mjs check --all --strict`).
- **Docs follow the code.** A rule change updates `docs/design/`, the current `docs/history/` file and the reference
  docs; run `node --test test/docs-consistency.test.js test/docs-paths.test.js`.
- **Commits and PRs**: one topic per PR; a one-line message of what changed (Chinese or English) with the issue number;
  no attribution trailers (`Co-Authored-By:`, `Generated with …`) required. Yuri, 2026-12-01 (GitHub #222): attribution doesn't matter here, so Fish's agents commit as themselves (`Claude (orca)`, `Claude (shark)`) and sign what they post; others need not. The PR description states what, why, the sources,
  the `[ASSUMED]` points, the tests you ran (paste the summary lines) and the golden moves. No ads, payments or other
  monetisation — the project stays non-commercial. (fork) The line is at most ~70 characters; the details go in the
  changelog fragment. Merge commits are exempt.

## Verify

Run the tests of what you touched first, then everything before opening the PR:

```bash
node --test test/<area>/<file>.test.js      # targeted
npm run ci                                  # the CI checks locally (tools/ci.mjs): npm test, smoke, lint, imports, types
npm run ci -- --quick                       # the quick tier instead (the CI of pull requests into a branch other than dev-0.2; (fork) of feature/** pushes, with golden:fast)
npm run golden                              # golden results
```

Browser suites are off by default and need Chrome: `SP_E2E=1` (UI), `SP_REAL_E2E=1` (real match, needs assets),
`RENDER_E2E=1`, `SIM_E2E=1` — see CONTRIBUTING.md §2. Never hard-code a platform's GL flag in a test: use `gpuArgs()` from
`tools/perfbench.mjs`. Test browsers are always muted (`--mute-audio`, in `gpuArgs()` and every launch): check a
sound through its requests or a log of play calls, never by listening. Battle tests are easiest with the helpers described in
docs/SIM.md (the test harness section) and the patterns in `test/content/op_siege.test.js`.
