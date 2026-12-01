// scripts/release-art.mjs — (fork) the art step of scripts/release.mjs, as pure functions (no ssh, no disk writes):
// which files the art server lacks, which it has at another size or with other content, and the gate before `prepare`.
//
// Art rules (crew-docs/deploy-runbook.md "Art rules"): the pack is worked out file by file against the server's own
// list, never from a fixed folder list; every URL the release's data/assets.json names must be on the server
// (`missing: 0`) before `prepare`, or prepare's ensureAssets downloads art from GitHub and rebuilds the clip bounds on
// the live server; a file neither the PC nor the server has stops the release; nothing extra goes inside public/ (the
// preload manifest would list it for every player, and the browser refuses a manifest over shared/resources.js
// MAX_MANIFEST_FILES).
//
// Other content at the same size (2026-12-01: the scene extract version 5 rewrote every scene.bin at its old size, so
// a size-only diff would have kept the old scene files on the server): a file under public/assets/local whose size
// matches is hashed (sha256, both sides) only when the PC's copy is newer than the server's (whole seconds; the
// release's tar keeps the PC's mtime, so an uploaded file is not newer again) and newer than the last release that
// ended with nothing left to upload on that server (logs/release-art-checked.json on the PC). Every other file still
// goes by size alone.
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
/** Over this, the pack waits for a typed "y" (storage rule: over 1 GB asks first). */
export const ASK_ABOVE_BYTES = 1e9;
/** Never more than this in one release, whatever the answer (a bigger pack is a wrong list, not a release). */
export const MAX_PACK_BYTES = 4e9;

/**
 * `find … -printf '%p\t%s\t%T@\n'` output → sizes and mtimes (seconds; find's %T@ always has a fraction). A line
 * without the mtime (`%p\t%s`) gives the size only. @param {string} text
 * @returns {{ sizes: Map<string, number>, mtimes: Map<string, number> }}
 */
export function parseFileStats(text) {
  const sizes = new Map(), mtimes = new Map();
  for (const line of String(text || '').split('\n')) {
    const t = line.replace(/\r$/, '');
    const m = /^(.+)\t(\d+)\t(\d+\.\d+)$/.exec(t);
    if (m) { sizes.set(m[1], Number(m[2])); mtimes.set(m[1], Number(m[3])); continue; }
    const i = t.lastIndexOf('\t');
    if (i <= 0) continue;
    const size = Number(t.slice(i + 1));
    if (Number.isFinite(size)) sizes.set(t.slice(0, i), size);
  }
  return { sizes, mtimes };
}

/** `find … -printf '%p\t%s\n'` (or with `\t%T@`) output → Map(path → size). @param {string} text */
export const parseFileList = (text) => parseFileStats(text).sizes;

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

/** The files whose content is compared at the same size: the locally extracted art. */
export const CONTENT_CHECKED = /^public\/assets\/local\//;

/**
 * The same-size files worth hashing: under CONTENT_CHECKED, at the same size on both sides, the PC's copy newer than
 * the server's (whole seconds: tar and the two file systems keep different fractions) and newer than `since` (the
 * last release that ended with nothing left to upload on that server; absent: no such release). A shared list or a
 * KEEP_SERVER_COPY file never.
 * @param {{ needed: Iterable<string>, pc: Map<string, number>, pcMtime: Map<string, number>, server: Map<string, number>,
 *   serverMtime: Map<string, number>, since?: number, keep?: readonly RegExp[] }} o
 *   pcMtime: ms (Node's mtimeMs); serverMtime: seconds (find's %T@); since: ms
 * @returns {string[]}
 */
export function contentCandidates({ needed, pc, pcMtime, server, serverMtime, since, keep = KEEP_SERVER_COPY }) {
  const lists = new Set(SHARED_LISTS);
  const out = [];
  for (const f of needed) {
    if (!CONTENT_CHECKED.test(f) || lists.has(f) || kept(f, keep)) continue;
    const size = pc.get(f);
    if (size === undefined || server.get(f) !== size) continue;
    const mine = pcMtime.get(f), theirs = serverMtime.get(f);
    if (mine === undefined || theirs === undefined) continue;
    if (Math.floor(mine / 1000) <= Math.floor(theirs)) continue;
    if (since !== undefined && mine <= since) continue;
    out.push(f);
  }
  return out.sort();
}

/**
 * What to upload. A file goes in the pack when the PC has it and the server lacks it, has another size, or has the
 * same size and other content (`changed`: the contentCandidates whose sha256 differs); the shared lists go by content
 * (`listsDiffer`), never by size; a KEEP_SERVER_COPY file never goes.
 * @param {{ needed: Iterable<string>, pc: Map<string, number>, server: Map<string, number>, listsDiffer?: Iterable<string>,
 *   changed?: Iterable<string>, keep?: readonly RegExp[] }} o
 *   pc: the PC's size of each needed file (absent: the PC lacks it)
 * @returns {{ upload: string[], bytes: number, nowhere: string[], kept: string[], changed: string[] }}
 *   nowhere: needed, on neither side (stops the release); changed: uploaded for their content alone (same size)
 */
export function artPlan({ needed, pc, server, listsDiffer = [], changed = [], keep = KEEP_SERVER_COPY }) {
  const upload = new Set(), keptOut = [], nowhere = [], changedOut = [];
  const lists = new Set(SHARED_LISTS);
  const differ = new Set(changed);
  for (const f of needed) {
    if (lists.has(f)) continue;
    const mine = pc.get(f), theirs = server.get(f);
    if (mine === undefined) { if (theirs === undefined) nowhere.push(f); continue; }
    const sameSize = theirs === mine;
    if (sameSize && !differ.has(f)) continue;
    if (theirs !== undefined && kept(f, keep)) { keptOut.push(f); continue; }
    upload.add(f);
    if (sameSize) changedOut.push(f);
  }
  for (const f of listsDiffer) upload.add(f);
  const list = [...upload].sort();
  let bytes = 0;
  for (const f of list) bytes += pc.get(f) ?? 0;
  return { upload: list, bytes, nowhere: nowhere.sort(), kept: keptOut.sort(), changed: changedOut.sort() };
}

/**
 * The lines a release prints for the files uploaded for their content alone: size and path, at most `max`.
 * @param {string[]} changed @param {Map<string, number>} pc @param {number} [max]
 */
export function changedLines(changed, pc, max = 40) {
  const lines = changed.slice(0, max).map((f) => `    changed content  ${mb(pc.get(f) ?? 0).padStart(9)}  ${f}`);
  if (changed.length > max) lines.push(`    … and ${changed.length - max} more`);
  return lines;
}

/** Where the PC keeps, per art server, the last release that ended with nothing left to upload (logs/ is not in git). */
export const CHECKED_FILE = 'logs/release-art-checked.json';

/**
 * The time (ms) of the last release that ended with nothing left to upload on `host`, from CHECKED_FILE's text
 * (`{ "<host>": { "at": <ms> } }`); anything else: undefined (every newer same-size file is hashed).
 * @param {string | undefined} text @param {string} host
 */
export function checkedSince(text, host) {
  try {
    const at = JSON.parse(String(text))?.[host]?.at;
    return Number.isFinite(at) && at > 0 ? at : undefined;
  } catch { return undefined; }
}

/**
 * CHECKED_FILE's new text with `host` checked at `at` (ms); the other hosts kept, at most 16 in all.
 * @param {string | undefined} text @param {string} host @param {number} at
 */
export function checkedText(text, host, at) {
  let all = {};
  try { const j = JSON.parse(String(text)); if (j && typeof j === 'object' && !Array.isArray(j)) all = j; } catch { /* a new file */ }
  const out = { [host]: { at } };
  for (const [h, v] of Object.entries(all)) if (h !== host && Object.keys(out).length < 16) out[h] = v;
  return `${JSON.stringify(out, null, 2)}\n`;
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
