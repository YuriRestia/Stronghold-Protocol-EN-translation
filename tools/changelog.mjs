#!/usr/bin/env node
// (fork) FORK-CHANGELOG.md from fragments (changes/README.md).
//
// A branch never edits FORK-CHANGELOG.md: it adds one small file, changes/<what-it-changes>.md, with the date and its
// sections. Parallel branches then never conflict on the changelog. On dev-0.2 the lead folds the fragments in:
//
//   npm run changelog                 check every fragment (exit 1 on a bad one); writes nothing
//   npm run changelog -- --dry-run    print FORK-CHANGELOG.md with the fragments folded in; writes nothing
//   npm run changelog -- --write      fold them into FORK-CHANGELOG.md and delete them: only on dev-0.2, and only when
//                                     changes/ and FORK-CHANGELOG.md have no uncommitted changes
//   npm run changelog -- --help       this usage (exit 1, like an unknown option; nothing is touched)
//
// Fragments of one date go to the top of that date's section in FORK-CHANGELOG.md (newest first, by the time git
// added the file; a date the changelog lacks gets its own section in date order).
import { readFileSync, writeFileSync, renameSync, readdirSync, unlinkSync, existsSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseNewsBlock, checkNewsItems, createNames } from './news-block.mjs';
import { branchAssumed, ASSUMED_HELP, MARKER, stripMarkers, unsourced } from './claims.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CHANGES_DIR = join(ROOT, 'changes');
export const CHANGELOG = join(ROOT, 'FORK-CHANGELOG.md');
/** FORK-CHANGELOG.md is ~150 kB; a fragment a few kB. Bigger is a bug (storage rule: every write is capped). */
const MAX_CHANGELOG = 16 * 1024 * 1024;
const MAX_FRAGMENT = 256 * 1024;
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*\.md$/;
const DATE = /^## (\d{4}-\d{2}-\d{2})$/;

const realDate = (s) => { const d = new Date(`${s}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; };

/**
 * (fork, SERVER COST rule, 2026-11-11) Fragments written before the rule whose change did touch server, network or
 * bot code and that were never measured: the only ones `Server cost: unmeasured (pre-rule)` is accepted from. Never
 * add a fragment written after 2026-11-11 here.
 */
export const PRE_RULE_UNMEASURED = Object.freeze([
  // the audit at the rule's start (tools/server-cost-check.mjs over each one's merge); the others are measured since
  'load-tolerant-script-and-studio-check-tests.md', // server/studio/
]);

/**
 * (fork, 2026-11-13) Sourced claims (tools/claims.mjs): every line of a numeric `Server cost:` block that states a
 * number with a unit, and every section or operator-notes line with a timing number ("0.3 s apart"), carries
 * `[src: path:line]`, `[src: doc §heading]`, `[src: official <file> <field>]` or `[unverified]`. The markers are
 * stripped when the sections are folded. The fragments that were already in changes/ when the rule came in are exempt
 * (they are deleted at the next fold); never add a name here.
 */
export const UNSOURCED_BEFORE_RULE = Object.freeze([
  'enemy-attack-sounds.md', 'enemy-aura-glows.md', 'enemy-dockworker-stun-mark.md', 'enemy-official-condition-vfx.md',
  'enemy-owner-state-fx.md', 'enemy-ready-glow.md', 'enemy-skill-armor-empire-barrage.md', 'enemy-skill-dublinn-rebirth.md',
  'enemy-skill-hit-fx.md', 'enemy-skill-moment-fx.md', 'enemy-skill-rat-king-mark.md', 'enemy-skill-sounds.md',
  'enemy-sounds-shot-names-and-variants.md', 'enemy-target-buff-glows.md', 'enemy-target-marks.md', 'enemy-vfx-beam-shots.md',
  'enemy-vfx-blackcloud.md', 'enemy-vfx-complex-rows.md', 'enemy-vfx-lobbed-shells.md', 'enemy-vfx-rolling-bomb.md',
  'enemy-vfx-silent-shots.md', 'enemy-vfx-unnamed-effects.md', 'free-target-mark.md', 'news-translated-per-change.md',
  'one-for-all-ducklord-per-holder.md', 'opfor-gun-charge-hit.md', 'setup-reroll-limits.md', 'vendela-s2-taunt.md',
]);
const SRC_HELP = 'add [src: path:line], [src: doc §heading], [src: official <file> <field>] or [unverified] (tools/claims.mjs)';

/** What a numeric `Server cost:` block must state, each as [label, test]. */
export const COST_ITEMS = Object.freeze([
  ['"typical" and "worst" case', (t) => /\btypical\b/i.test(t) && /\bworst\b/i.test(t)],
  ['per player', (t) => /\bper player\b/i.test(t)],
  ['per room', (t) => /\bper room\b/i.test(t)],
  ['300 players', (t) => /\b300\b/.test(t)],
  ['bandwidth in MB/s', (t) => /\d\s*MB\/s\b/.test(t)],
  ['bandwidth in GB/day', (t) => /\d\s*GB\/day\b/.test(t)],
  ['server CPU as % of one core', (t) => /\bCPU\b/i.test(t) && /\d\s*%/.test(t)],
  ['memory in MB', (t) => /\bmemory\b/i.test(t) && /\d\s*MB\b(?!\/)/.test(t)],
  ['disk in MB/day', (t) => /\d\s*MB\/day\b/.test(t)],
  ['bot budget in ms/round', (t) => /\d\s*ms\/round\b/.test(t)],
  ['a "Cap:" line (what bounds the worst case)', (t) => /^\s*(?:[-*]\s+)?(?:\*\*)?Cap:/mi.test(t)],
  ['"measured" or "estimated"', (t) => /\b(?:measured|estimated)\b/i.test(t)],
]);

/**
 * The `Server cost:` block of a fragment: the line starting `Server cost:` and everything after it.
 * `none` (optionally with a reason in parentheses) when no server, network or bot code is touched; otherwise the numbers.
 * @param {string} name file name
 * @param {string} block the block's text (from `Server cost:` to the end), or null when the fragment has none
 * @returns {{ kind: 'none'|'pre-rule'|'numbers'|'missing'|'invalid', text: string, problems: string[] }}
 */
export function parseServerCost(name, block) {
  if (block == null) return { kind: 'missing', text: '', problems: [`${name}: no "Server cost:" line (changes/README.md "Server cost")`] };
  const text = block.trim();
  const first = text.split('\n')[0].replace(/^Server cost:\s*/, '');
  const more = text.split('\n').slice(1).some((l) => l.trim());
  if (/^none\b/i.test(first) && !more) return { kind: 'none', text, problems: [] };
  if (/^unmeasured \(pre-rule\)$/i.test(first.trim()) && !more) {
    return PRE_RULE_UNMEASURED.includes(name) ? { kind: 'pre-rule', text, problems: [] }
      : { kind: 'invalid', text, problems: [`${name}: "unmeasured (pre-rule)" is only for the fragments listed in tools/changelog.mjs PRE_RULE_UNMEASURED`] };
  }
  const problems = [];
  if (/\bMbit\/s\b|\bMbps\b|\bMb\/s\b/.test(text)) problems.push(`${name}: Server cost: bandwidth in MB/s and GB/day, never Mbit/s`);
  for (const [label, ok] of COST_ITEMS) if (!ok(text)) problems.push(`${name}: Server cost: missing ${label}`);
  return { kind: problems.length ? 'invalid' : 'numbers', text, problems };
}

/**
 * (fork, 2026-11-13) What never goes into the public FORK-CHANGELOG.md: the operator's own deployment. The changelog
 * says what players and other server hosts get; hosts, regions, addresses, server commands and paths, providers,
 * secrets files and traffic numbers belong in a fragment's `Server cost:` or `Operator notes:` block, which stays in
 * the fragment (the merge guards read it) and is never folded. Each entry: [label, pattern].
 */
const DOMAIN = /\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:dev|com|net|org|io|app|xyz|gg|cloud|host|site|me|cc|tv|info|wiki)\b/gi;
/** Domains a changelog line may name: public references and credits (a domain and its subdomains). */
export const PUBLIC_DOMAINS = Object.freeze(['github.com', 'github.io', 'githubusercontent.com', 'wiki.gg', 'prts.wiki']);

export const OPERATOR_ONLY = Object.freeze([
  ['a domain name (public references: PUBLIC_DOMAINS)', {
    test: (l) => [...l.matchAll(DOMAIN)].some((m) => !PUBLIC_DOMAINS.some((d) => m[0].toLowerCase() === d || m[0].toLowerCase().endsWith(`.${d}`))),
  }],
  ['an IP address', /\b(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]\d?)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b(?!\.\d)/],
  ['a server alias (spa, usspa)', /\b(?:usspa|spa(?!-cc(?![a-z])))\b/i], // SPA-CC is a game mode
  ['a server region name', /\b(?:Singapore|US East|Ashburn|Virginia)\b/i],
  ['a server command (ssh, sudo, systemd, systemctl, journalctl, scp)', /\b(?:ssh|sudo|scp|systemd|systemctl|journalctl)\b/i],
  ['a server path (/etc, /opt, /root, /home, /var)', /(?:^|[\s`'"(=])\/(?:etc|opt|root|home|var)\//],
  ['a secrets file (peer.env, *.pem, *.key)', /\bpeer\.env\b|\b[\w-]+\.(?:pem|key)\b/i],
  ['a hosting provider', /\b(?:OVH(?:cloud)?|Hetzner|DigitalOcean|Linode|Vultr|Contabo|Lightsail)\b/i],
  ['a traffic or disk rate (MB/s, GB/day …)', /\d\s*(?:[KMG]B|Mbit|Gbit)\s*\/\s*(?:s|sec|day|month)\b|\b[KMG]B a (?:day|month)\b/i],
]);

/**
 * The operator-only lines of a text: one { line, label, text } per line and kind (1-based line numbers).
 * @param {string} text
 */
export function operatorOnly(text) {
  const out = [];
  String(text).split('\n').forEach((l, i) => {
    for (const [label, re] of OPERATOR_ONLY) if (re.test(l)) out.push({ line: i + 1, label, text: l.trim().slice(0, 80) });
  });
  return out;
}

/** The fragment's blocks that never fold, after its sections: `Kind:`, `Server cost:` (the SERVER COST rule) and
 * `Operator notes:`, in any order. */
const TAIL = /^(?:Kind|Server cost|Operator notes|News):/;
/**
 * (fork, 2026-11-13) FORK-CHANGELOG.md is for players: only `Kind: player` fragments (game, UI, balance, fixes players
 * notice, credits) are folded into it. `Kind: internal` (tooling, scripts, CI, tests, hooks, deploy, the changelog
 * itself) is checked like any fragment, then deleted at fold time without being folded. No kind = an error: when
 * unsure, it is internal.
 */
export const KINDS = Object.freeze(['player', 'internal']);

/**
 * Check and parse one fragment. Format: `## YYYY-MM-DD`, then one or more `### Heading` sections, each with at least
 * one `- ` bullet; nothing else at heading level 1 or 2; LF line ends; last, the `Kind:` line, the `Server cost:` block and optionally an
 * `Operator notes:` block (either order). Neither block is folded into FORK-CHANGELOG.md, and the sections may not
 * hold operator-only content (OPERATOR_ONLY).
 * @param {string} name file name
 * @param {string} text
 * @param {{ names?: ReturnType<typeof createNames> }} [o] names: the game's names (tools/news-block.mjs); without them a
 *   News block is checked for its shape only
 * @returns {{ date: string|null, kind: 'player'|'internal'|null, body: string, cost: ReturnType<typeof parseServerCost>, notes: string,
 *   news: { kind: 'highlight'|'point', lines: Record<string, string> }[], newsLines: { kind: 'highlight'|'point', lines: Record<string, string> }[], errors: string[] }}
 *   news: the News block's items as written; newsLines: filled in per language (with names only)
 *   body = the `###` sections, trimmed (what is folded); notes = the Operator notes block's text
 */
export function parseFragment(name, text, { names } = {}) {
  const errors = [];
  if (!NAME.test(name)) errors.push(`${name}: name must be lowercase words joined by hyphens, ending .md`);
  if (text.includes('\r')) errors.push(`${name}: CR line ends (use LF)`);
  if (Buffer.byteLength(text) > MAX_FRAGMENT) errors.push(`${name}: over ${MAX_FRAGMENT} bytes`);
  const all = text.replace(/\r/g, '').split('\n');
  const tailAt = all.findIndex((l) => TAIL.test(l));
  const tail = tailAt >= 0 ? all.slice(tailAt) : [];
  for (const label of ['Kind', 'Server cost', 'Operator notes', 'News']) {
    if (tail.filter((l) => l.startsWith(`${label}:`)).length > 1) errors.push(`${name}: more than one "${label}:" line`);
  }
  // each block runs to the next block's first line (or the end)
  const starts = tail.map((l, k) => (TAIL.test(l) ? k : -1)).filter((k) => k >= 0);
  const block = (label) => {
    const at = tail.findIndex((l) => l.startsWith(`${label}:`));
    if (at < 0) return null;
    const next = starts.find((k) => k > at);
    return tail.slice(at, next ?? tail.length).join('\n');
  };
  const cost = parseServerCost(name, block('Server cost'));
  errors.push(...cost.problems);
  const notes = (block('Operator notes') || '').trim();
  const kindBlock = block('Kind');
  const kindM = kindBlock && /^Kind:[ \t]*(\S*)[ \t]*$/.exec(kindBlock.trim());
  const kind = kindM && KINDS.includes(kindM[1]) ? kindM[1] : null;
  if (!kindBlock) errors.push(`${name}: no "Kind:" line. Add "Kind: player" (players notice it: game, UI, balance, fixes, credits) or "Kind: internal" (tooling, scripts, CI, tests, deploy: checked, then deleted without being folded into the public changelog). When unsure: internal`);
  else if (!kind) errors.push(`${name}: "Kind:" must be one line, "Kind: player" or "Kind: internal" (found "${kindBlock.trim().slice(0, 60)}")`);
  const lines = tailAt >= 0 ? all.slice(0, tailAt) : all;
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  const m = DATE.exec(lines[i] || '');
  const date = m && realDate(m[1]) ? m[1] : null;
  if (!date) errors.push(`${name}: the first line must be "## YYYY-MM-DD" (a real date)`);
  const rest = lines.slice(i + 1);
  const sectionsText = rest.join('\n').trim();
  const body = stripMarkers(sectionsText);
  if (!UNSOURCED_BEFORE_RULE.includes(name)) {
    const where = [['a section', sectionsText, true], ['Operator notes', notes, true]];
    if (cost.kind === 'numbers') where.push(['Server cost', cost.text, false]);
    for (const [label, t, timingOnly] of where) {
      for (const u of unsourced(t, { timingOnly })) errors.push(`${name}: ${label}: ${u.why} has no source ("${u.text.slice(0, 80)}"); ${SRC_HELP}`);
    }
  }
  for (const h of operatorOnly(body)) {
    errors.push(`${name}: operator-only content in a section, ${h.label}: "${h.text}". The changelog is public: move it under "Operator notes:" (changes/README.md)`);
  }
  let sections = 0, bullets = 0, open = false;
  for (const l of rest) {
    if (/^### \S/.test(l)) {
      if (open && !bullets) errors.push(`${name}: section before "${l}" has no "- " bullet`);
      sections++; bullets = 0; open = true;
    } else if (/^#{1,2}( |$)/.test(l)) errors.push(`${name}: only one "## date" line; sections are "### Heading" (found "${l}")`);
    else if (/^- \S/.test(l)) { if (!open) errors.push(`${name}: bullet before the first "### Heading"`); bullets++; }
    else if (l.trim() && !open) errors.push(`${name}: text before the first "### Heading": "${l.slice(0, 60)}"`);
  }
  if (!sections) errors.push(`${name}: needs at least one "### Heading" section`);
  else if (!bullets) errors.push(`${name}: the last section has no "- " bullet`);
  // (fork, 2026-11-13) the News block: the change's update news line(s) in every language, never folded
  const newsBlock = block('News');
  let news = [], newsLines = [];
  if (newsBlock != null) {
    const nb = parseNewsBlock(name, newsBlock);
    errors.push(...nb.errors);
    news = nb.items;
    if (kind && kind !== 'player') errors.push(`${name}: a "News:" block belongs to a "Kind: player" fragment only`);
    if (MARKER.test(newsBlock)) errors.push(`${name}: source markers belong in the sections, never in News lines (players read them)`);
    if (names && !nb.errors.length) {
      const c = checkNewsItems(name, news, names);
      errors.push(...c.errors);
      newsLines = c.expanded;
      for (const it of newsLines) {
        for (const h of operatorOnly(Object.values(it.lines).join(' '))) errors.push(`${name}: operator-only content in a News line, ${h.label}: "${h.text}"`);
      }
    }
  }
  return { date, kind, body, cost, notes, news, newsLines, errors };
}

/**
 * Fold fragments into the changelog text. `fragments` are { date, body, order } with a larger `order` = newer; within
 * one date the newest goes first, above the sections already there.
 * @param {string} changelog
 * @param {{ date: string, body: string, order: number, name?: string }[]} fragments
 */
export function foldFragments(changelog, fragments) {
  const text = changelog.replace(/\r/g, '');
  const lines = text.split('\n');
  const first = lines.findIndex((l) => DATE.test(l));
  const head = (first < 0 ? lines : lines.slice(0, first)).join('\n').replace(/\n+$/, '');
  /** @type {{ date: string, body: string }[]} */
  const days = [];
  if (first >= 0) {
    let cur = null;
    for (const l of lines.slice(first)) {
      const m = DATE.exec(l);
      if (m) { cur = { date: m[1], lines: [] }; days.push(cur); } else cur.lines.push(l);
    }
    for (const d of days) d.body = d.lines.join('\n').trim();
  }
  const byDate = new Map(days.map((d) => [d.date, d]));
  const sorted = [...fragments].sort((a, b) => b.order - a.order || String(a.name).localeCompare(String(b.name)));
  for (const date of [...new Set(sorted.map((f) => f.date))]) {
    const add = sorted.filter((f) => f.date === date).map((f) => f.body.trim());
    const d = byDate.get(date);
    if (d) d.body = [...add, d.body].filter(Boolean).join('\n\n');
    else { const nd = { date, body: add.join('\n\n') }; days.push(nd); byDate.set(date, nd); }
  }
  // newest date first; dates already in the file keep their relative order (a stable sort)
  days.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return [head, ...days.map((d) => `## ${d.date}\n\n${d.body}`)].join('\n\n') + '\n';
}

/** When git added the fragment (seconds); not committed yet = now. */
function addedAt(file, root = ROOT) {
  try {
    const out = execFileSync('git', ['log', '--diff-filter=A', '--format=%ct', '-1', '--', file], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (out) return Number(out);
  } catch { /* not a git checkout: by name only */ }
  return Math.floor(Date.now() / 1000);
}

/** The fragment files (README.md is the format, not a fragment). */
export function fragmentFiles(dir = CHANGES_DIR) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'README.md').sort();
}

export const USAGE = `Usage: node tools/changelog.mjs [--check | --dry-run | --write]
  (no option), --check  check every fragment in changes/ (exit 1 on a bad one); writes nothing
  --dry-run             print FORK-CHANGELOG.md with the "Kind: player" fragments folded in; writes nothing
  --write               fold the "Kind: player" fragments into FORK-CHANGELOG.md, delete every fragment ("Kind: internal"
                        ones without folding) (dev-0.2 only, with changes/ and
                        FORK-CHANGELOG.md committed)
  --help                this text`;
const MODES = new Set(['--check', '--dry-run', '--write']);

/** The checkout's branch, and whether changes/ or FORK-CHANGELOG.md has uncommitted changes (null: not a git checkout). */
function gitState(root) {
  try {
    const run = (a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return { branch: run(['rev-parse', '--abbrev-ref', 'HEAD']).trim(), dirty: run(['status', '--porcelain', '--untracked-files=all', '--', 'changes', 'FORK-CHANGELOG.md']).trim() };
  } catch { return null; }
}

/**
 * The command. Folding (and deleting the fragments) happens only with `--write`; any other option, `--help` included,
 * prints the usage and exits 1 without touching a file.
 * @param {string[]} args
 * @param {{ root?: string, log?: (s: string) => void, out?: (s: string) => void, branch?: string }} [o] root: the checkout
 *   (tests); branch: the branch `--write` must be on
 * @returns {number} exit code
 */
export function main(args, { root = ROOT, log = (x) => console.log(x), out = (x) => process.stdout.write(x), branch = 'dev-0.2', assumed = branchAssumed } = {}) {
  const unknown = args.filter((a) => !MODES.has(a));
  const modes = args.filter((a) => MODES.has(a));
  if (unknown.length || modes.length > 1) {
    if (!(unknown.length === 1 && (unknown[0] === '--help' || unknown[0] === '-h') && !modes.length)) {
      log(unknown.length ? `changelog: unknown option ${unknown.join(' ')}` : `changelog: one of ${modes.join(', ')}, not several`);
    }
    log(USAGE);
    return 1;
  }
  const mode = modes[0] || '--check';
  const dir = join(root, 'changes'), logPath = join(root, 'FORK-CHANGELOG.md');
  const files = fragmentFiles(dir);
  const names = createNames(root);
  const parsed = files.map((name) => {
    const path = join(dir, name);
    return { name, path, ...parseFragment(name, readFileSync(path, 'utf8'), { names }) };
  });
  const errors = parsed.flatMap((p) => p.errors);
  // the changelog itself stays free of the operator's own deployment (OPERATOR_ONLY), whoever edited it
  let current = '';
  try { current = readFileSync(logPath, 'utf8'); } catch { /* no changelog yet */ }
  for (const h of operatorOnly(current)) errors.push(`FORK-CHANGELOG.md:${h.line}: operator-only content, ${h.label}: "${h.text}"`);
  // (fork, 2026-11-13) the [ASSUMED gate: this branch's new [ASSUMED lines need the user's dated OK (tools/claims.mjs);
  // skipped where the checkout has no dev-0.2 (a shallow CI clone): cover-tests.mjs and the merge run it locally
  if (mode === '--check' && assumed) {
    for (const v of assumed(root).violations) errors.push(`${v.file}:${v.line}: new [ASSUMED line without "user OK <date>": ${v.text.trim().slice(0, 100)}; ${ASSUMED_HELP}`);
  }
  for (const e of errors) log(`changelog: ${e}`);
  if (errors.length) return 1;
  if (mode === '--check') {
    log(`changelog: ${files.length} fragment(s) OK${files.length ? '; fold them on dev-0.2 with --write' : ''}`);
    return 0;
  }
  if (mode === '--write') {
    const g = gitState(root);
    if (!g) { log('changelog: --write needs a git checkout; nothing written'); return 1; }
    if (g.branch !== branch) { log(`changelog: --write runs on ${branch} only (this checkout is on ${g.branch}); nothing written`); return 1; }
    if (g.dirty) { log(`changelog: changes/ or FORK-CHANGELOG.md has uncommitted changes; commit them first. Nothing written:
${g.dirty}`); return 1; }
  }
  if (!files.length) { log('changelog: no fragments in changes/'); return 0; }
  const player = parsed.filter((p) => p.kind === 'player');
  const internal = parsed.filter((p) => p.kind !== 'player').map((p) => p.name);
  const text = foldFragments(readFileSync(logPath, 'utf8'), player.map((p) => ({ ...p, order: addedAt(p.path, root) })));
  if (Buffer.byteLength(text) > MAX_CHANGELOG) { log(`changelog: result over ${MAX_CHANGELOG} bytes; nothing written`); return 1; }
  const leaks = operatorOnly(text);
  if (leaks.length) {
    for (const h of leaks) log(`changelog: the folded text, line ${h.line}: operator-only content, ${h.label}: "${h.text}"`);
    log('changelog: nothing written');
    return 1;
  }
  if (mode === '--dry-run') { out(text); return 0; }
  writeFileSync(logPath + '.tmp', text);
  renameSync(logPath + '.tmp', logPath);
  for (const p of parsed) unlinkSync(p.path);
  log(`changelog: folded ${player.length} player fragment(s) into FORK-CHANGELOG.md and deleted them: ${player.map((p) => p.name).join(', ') || '(none)'}`);
  if (internal.length) log(`changelog: deleted ${internal.length} internal fragment(s) without folding: ${internal.join(', ')}`);
  return 0;
}

const invoked = (() => { try { return pathToFileURL(realpathSync(process.argv[1] || '')).href; } catch { return null; } })();
if (invoked === import.meta.url) process.exitCode = main(process.argv.slice(2));
