// scripts/release-art.mjs — (fork) the art step of scripts/release.mjs, as pure functions (no ssh, no disk writes):
// which files the art server lacks, which it has at another size, and the gate before `prepare`.
//
// Art rules (crew-docs/deploy-runbook.md "Art rules"): the pack is worked out file by file against the server's own
// list, never from a fixed folder list; every URL the release's data/assets.json names must be on the server
// (`missing: 0`) before `prepare`, or prepare's ensureAssets downloads art from GitHub and rebuilds the clip bounds on
// the live server; a file neither the PC nor the server has stops the release; nothing extra goes inside public/ (the
// preload manifest would list it for every player, and the browser refuses a manifest over shared/resources.js
// MAX_MANIFEST_FILES).
import { missingAssets } from './generations.mjs';
import { MAX_MANIFEST_FILES, isPreloadFile } from '../shared/resources.js';

/** The lists every release ships beside the art: replaced when their content differs (sha256), never by size alone. */
export const SHARED_LISTS = Object.freeze([
  'data/local-fx.json',
  'data/local-assets.json',
  'public/assets/local/fx/index.json',
  'public/assets/local/fx/textures.json',
]);
export const CLIP_BOUNDS = 'data/clip-bounds.json';

/**
 * Files whose server copy is the right one although it differs from the PC's (2026-11-10 and 11-12 deploys: Singapore
 * has the newer char_4247_oxi front model; both sides have a consistent enemy_10138_xdsnow atlas). Never uploaded.
 * PC fix, then drop the entry: node tools/fetch-assets.mjs --refresh-index.
 */
export const KEEP_SERVER_COPY = Object.freeze([
  /^public\/assets\/spine\/op\/char_4247_oxi\/front\//,
  /^public\/assets\/spine\/enemy\/enemy_10138_xdsnow\//,
]);

/**
 * A folder named like a copy of art kept beside the original (2026-11-09: `public/assets/local.old-1109` put every local
 * file in the preload manifest twice). No folder of the real art is named so.
 */
const BACKUP_FOLDER = /(^|[._ -])(old|bak|backup|orig|copy)([._ -]|\d|$)/i;
/** What a Mac leaves in folders and archives (Finder's .DS_Store, the AppleDouble `._name` twins, __MACOSX): never art. */
const MAC_JUNK = /(?:^|\/)(?:\._[^/]*|\.DS_Store|__MACOSX)(?:\/|$)/;
/** The files of a list that a Mac left there. @param {Iterable<string>} files */
export const macJunk = (files) => [...files].filter((f) => MAC_JUNK.test(f));
/** Over this, the pack waits for a typed "y" (storage rule: over 1 GB asks first). */
export const ASK_ABOVE_BYTES = 1e9;
/** Never more than this in one release, whatever the answer (a bigger pack is a wrong list, not a release). */
export const MAX_PACK_BYTES = 4e9;

/**
 * `find … -printf '%p\t%s\n'` output → Map(path → size).
 * @param {string} text
 */
export function parseFileList(text) {
  const out = new Map();
  for (const line of String(text || '').split('\n')) {
    const t = line.replace(/\r$/, '');
    const i = t.lastIndexOf('\t');
    if (i <= 0) continue;
    const size = Number(t.slice(i + 1));
    if (Number.isFinite(size)) out.set(t.slice(0, i), size);
  }
  return out;
}

/**
 * `find … -printf '%p\t%s\t%T@\n'` output → Map(path → { size, mtimeMs }) (%T@: seconds with a fraction).
 * @param {string} text
 */
export function parseFileStats(text) {
  const out = new Map();
  for (const line of String(text || '').split('\n')) {
    const m = /^(.+)\t(\d+)\t(\d+(?:\.\d+)?)\r?$/.exec(line);
    if (m) out.set(m[1], { size: Number(m[2]), mtimeMs: Number(m[3]) * 1000 });
  }
  return out;
}

/**
 * The hash cache every game server keeps of its art (server/http/assetIndex.js: `.cache/asset-hashes.json`, version 1,
 * `files: { 'assets/…': [size, mtimeMs, first 16 hex of the sha256] }`, written to a temp file and renamed) → its
 * records, or {} for anything else. The PC's game folder has one too when its server has run.
 * @param {string} text
 * @returns {Record<string, unknown>}
 */
export function hashRecords(text) {
  try {
    const doc = JSON.parse(String(text || ''));
    return doc && doc.version === 1 && doc.files && typeof doc.files === 'object' ? doc.files : {};
  } catch { return {}; }
}

/** First 16 hex digits of a sha256: the art hash of the game (shared/assetPaths.js ASSET_HASH_HEX). */
export const HASH_RE = /^[0-9a-f]{16}$/;
/** mtimes from `find` (decimal seconds) and from Node (ms) differ only in rounding; a real change moves them far more. */
const MTIME_SLACK_MS = 0.01;

/**
 * A hash cache record when it still describes the file (same size, same mtime), else null: the cache is never trusted
 * beyond what it checked (assetIndex.js hashOf does the same).
 * @param {unknown} rec @param {{ size: number, mtimeMs: number }} stat
 */
export function trustedHash(rec, stat) {
  if (!Array.isArray(rec) || !HASH_RE.test(String(rec[2])) || !stat) return null;
  return rec[0] === stat.size && Math.abs(Number(rec[1]) - stat.mtimeMs) < MTIME_SLACK_MS ? rec[2] : null;
}

/**
 * The needed files the PC and the server both have at the same size (the shared lists and KEEP_SERVER_COPY aside):
 * a size check cannot tell them apart, so their content is compared (Yuri, 2026-12-12: an edit that keeps the size
 * never reached the server; live had one such file that day).
 * @param {{ needed: Iterable<string>, pc: Map<string, number>, server: Map<string, number>, keep?: readonly RegExp[] }} o
 */
export function sameSizeFiles({ needed, pc, server, keep = KEEP_SERVER_COPY }) {
  const lists = new Set(SHARED_LISTS);
  const out = [];
  for (const f of needed) {
    if (lists.has(f) || kept(f, keep)) continue;
    const mine = pc.get(f);
    if (mine !== undefined && mine === server.get(f)) out.push(f);
  }
  return out.sort();
}

/** `/assets/a%20b.png?x` → `public/assets/a b.png`. @param {string} url */
export const urlToPath = (url) => `public${decodeURI(String(url).split(/[?#]/)[0])}`;

/**
 * Every file the release needs on the art server: each /assets/ and /fonts/ URL of its data/assets.json, plus every
 * file under public/assets/local on the PC (the extracted art, listed by data/local-*.json).
 * @param {unknown} manifest the release's data/assets.json
 * @param {Iterable<string>} localFiles the PC's files under public/assets/local, as `public/assets/local/...`
 * @returns {Set<string>}
 */
export function neededArt(manifest, localFiles) {
  const needed = new Set();
  for (const u of missingAssets(manifest, () => 0)) needed.add(urlToPath(u));
  for (const f of localFiles) needed.add(f);
  return needed;
}

const kept = (p, keep) => keep.some((re) => re.test(p));

/**
 * What to upload. A file goes in the pack when the PC has it and the server lacks it or has another size, or has it at
 * the same size with other content (`contentDiffer`, from sameSizeFiles and the two hash lists); the shared lists go by
 * content (`listsDiffer`), never by size; a KEEP_SERVER_COPY file never goes.
 * @param {{ needed: Iterable<string>, pc: Map<string, number>, server: Map<string, number>, listsDiffer?: Iterable<string>, contentDiffer?: Iterable<string>, keep?: readonly RegExp[] }} o
 *   pc: the PC's size of each needed file (absent: the PC lacks it)
 * @returns {{ upload: string[], bytes: number, nowhere: string[], kept: string[] }}
 *   nowhere: needed, on neither side (stops the release)
 */
export function artPlan({ needed, pc, server, listsDiffer = [], contentDiffer = [], keep = KEEP_SERVER_COPY }) {
  const differ = new Set(contentDiffer);
  const upload = new Set(), keptOut = [], nowhere = [];
  const lists = new Set(SHARED_LISTS);
  for (const f of needed) {
    if (lists.has(f)) continue;
    const mine = pc.get(f), theirs = server.get(f);
    if (mine === undefined) { if (theirs === undefined) nowhere.push(f); continue; }
    if (theirs === mine && !differ.has(f)) continue;
    if (theirs !== undefined && kept(f, keep)) { keptOut.push(f); continue; }
    upload.add(f);
  }
  for (const f of listsDiffer) upload.add(f);
  const list = [...upload].sort();
  let bytes = 0;
  for (const f of list) bytes += pc.get(f) ?? 0;
  return { upload: list, bytes, nowhere: nowhere.sort(), kept: keptOut.sort() };
}

/**
 * More than this share of the server's art "unused" is a wrong list (an empty or unreadable manifest), not a clean-up:
 * the pruner then moves nothing. Live on 2026-12-12: 550 of 70,807 files (0.8 %) unused.
 */
export const MAX_PRUNE_SHARE = 0.1;

/**
 * The pruner (Yuri, 2026-12-12): files under public/assets the art server has that no version in use needs. Only the
 * release puts art there (the needed files of a version: its data/assets.json and the PC's local/ files), so anything
 * else is left over: a file the game dropped or moved (live that day: the old outfit/art folder, 538 files, 105 MB,
 * replaced by outfit/art2k on 2026-11-24). It costs players, not only disk: the preload manifest lists every file of
 * public/ (server/resources.js buildResourceManifest).
 * public/assets/local is only reported (`local`), never moved: the PC makes it, and an older version's code can name a
 * file there that no list holds. The shared lists, KEEP_SERVER_COPY and public/fonts are never touched. A name tar
 * could not carry (not plain ASCII) is reported in `odd`.
 * @param {{ server: Map<string, number>, needed: Set<string>, keep?: readonly RegExp[] }} o
 *   needed: the union over every version in use (the new one, the running one, the ones kept to go back to)
 * @returns {{ move: string[], bytes: number, local: string[], localBytes: number, odd: string[], tooMany: boolean }}
 */
export function prunePlan({ server, needed, keep = KEEP_SERVER_COPY }) {
  const lists = new Set(SHARED_LISTS);
  const move = [], local = [], odd = [];
  let bytes = 0, localBytes = 0, art = 0;
  for (const [p, size] of server) {
    if (!p.startsWith('public/assets/')) continue;
    art++;
    if (needed.has(p) || lists.has(p) || kept(p, keep)) continue;
    if (p.startsWith('public/assets/local/')) { local.push(p); localBytes += size; continue; }
    if (!SAFE_PATH.test(p) || p.includes('/../') || p.includes('/./')) { odd.push(p); continue; }
    move.push(p); bytes += size;
  }
  return { move: move.sort(), bytes, local: local.sort(), localBytes, odd: odd.sort(), tooMany: move.length > art * MAX_PRUNE_SHARE };
}
/** A path the pruner may name in a shell line: printable ASCII, no quote or backslash (shQuote does the rest). */
export const SAFE_PATH = /^public\/assets\/[\x20-\x26\x28-\x5b\x5d-\x7e]+$/;

/**
 * `<folder> <commit>` lines (one per checkout on the server: the app folder, each kept release) → the commits, or an
 * error naming the first line that is not a folder and a 40-hex commit (git refused, a folder without a checkout).
 * @param {string} text @returns {{ commits: string[] } | { error: string }}
 */
export function parseVersions(text) {
  const commits = new Set();
  const lines = String(text || '').split('\n').map((l) => l.replace(/\r$/, '')).filter(Boolean);
  for (const line of lines) {
    const m = /^(\/\S+) ([0-9a-f]{40})$/.exec(line);
    if (!m) return { error: `cannot tell which version this folder holds: ${line.slice(0, 160)}` };
    commits.add(m[2]);
  }
  if (!commits.size) return { error: 'no version found on the server' };
  return { commits: [...commits] };
}

/**
 * The shared lists (and the clip bounds) whose server copy differs from the PC's: by sha256, both sides read.
 * @param {Record<string, string | undefined>} pcHash path → hex (absent: not on the PC; never uploaded)
 * @param {Record<string, string | undefined>} serverHash path → hex (absent: not on the server)
 */
export function differingLists(pcHash, serverHash) {
  return Object.keys(pcHash).filter((p) => pcHash[p] && pcHash[p] !== serverHash[p]).sort();
}

/** `sha256sum` output → { path: hex }. @param {string} text */
export function parseSha256(text) {
  const out = {};
  for (const line of String(text || '').split('\n')) {
    const m = /^([0-9a-f]{64})\s+\*?(.+?)\r?$/.exec(line);
    if (m) out[m[2]] = m[1];
  }
  return out;
}

/**
 * The gate before `prepare`: the URLs of the release's data/assets.json the server lacks (what prepare's ensureAssets
 * would download), the files the preload manifest would list (shared/resources.js isPreloadFile)
 * and the folders that look like art backups. Pass: no URL missing, at most MAX_MANIFEST_FILES listed, no backup folder.
 * @param {unknown} manifest
 * @param {Map<string, number>} server every file under public/assets and public/fonts, the trees the manifest covers
 */
export function artGate(manifest, server) {
  const missing = missingAssets(manifest, (u) => server.get(urlToPath(u)) ?? 0);
  const problems = [];
  if (missing.length) problems.push(`${missing.length} file(s) of data/assets.json are not on the server; prepare would download art and rebuild the clip bounds on the live server (e.g. ${missing.slice(0, 3).join(', ')})`);
  let preloadFiles = 0;
  const backups = new Map();
  for (const p of server.keys()) {
    if (!isPreloadFile(p.slice('public'.length))) continue;
    preloadFiles++;
    const dirs = p.split('/').slice(0, -1);
    const i = dirs.findIndex((d) => BACKUP_FOLDER.test(d));
    if (i < 0) continue;
    const dir = dirs.slice(0, i + 1).join('/');
    backups.set(dir, (backups.get(dir) ?? 0) + 1);
  }
  if (preloadFiles > MAX_MANIFEST_FILES) problems.push(`the preload manifest would list ${preloadFiles} files of public/; the preloader refuses more than ${MAX_MANIFEST_FILES} (an art backup inside public/?)`);
  for (const [dir, n] of backups) problems.push(`${dir} looks like an art backup (${n} files): players would preload it; move it out of public/`);
  return { missing, preloadFiles, ok: !problems.length, problems };
}

/** `12345678` → `12.3 MB`. @param {number} n */
export const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;
