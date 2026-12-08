// server/records.js — (fork, GitHub #32) opt-in anonymous match records: the server owner sets SP_RECORDS, and every
// finished match writes one gzipped JSON file `<dir>/<YYYY-MM-DD>/<random id>.json.gz` (the record server/match/records.js
// builds, plus the app version and the date; the file and folder times are set to that day's midnight UTC). Off by default: nothing is recorded or written. `tools/records.mjs` reads
// a folder of them. Any subset of the files is a valid data set: an admin can zip a day's folder and send it.
//   SP_RECORDS unset, '', 0, off, false, no → off
//   SP_RECORDS 1, on, true, yes             → logs/records/ of the install directory (gitignored, like all of logs/)
//   SP_RECORDS <path>                       → that folder (relative to the install directory)
//
// (fork, GitHub #248) disk usage hard cap: SP_RECORDS_MAX_MB, default 100 (unset, 0 or a negative/non-numeric value
// all mean the default -- a cap is always on when records are). After every write, and once at server startup (so
// lowering the cap takes effect on the next restart without waiting for a match), RecordStore.prune() deletes the
// oldest records -- whole day-folders first (the folder name sorts chronologically), then individual files within
// the oldest remaining day by birth time -- until usage is back at or under the cap. Only this store's own record
// files count and are ever touched: a day folder (`YYYY-MM-DD`) and a record file name (12 hex digits + .json.gz,
// write()'s own naming) are matched by pattern, so a `dir` that happens to coincide with another folder (SP_RECORDS
// can be any path) never has unrelated files read or deleted. Size is disk usage (`st.blocks`, matching what `du`
// and other CLI tools report, not the logical byte count: a small gzip still takes a filesystem block or several),
// falling back to the logical size rounded up to 4 KiB where blocks isn't reported (Windows). prune() calls queue
// on one promise chain, so concurrent writes/the startup prune never race each other's deletes.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const gzip = promisify(zlib.gzip);

export const RECORDS_DEFAULT_DIR = path.join('logs', 'records');
export const RECORDS_DEFAULT_MAX_MB = 100;

/**
 * The records folder SP_RECORDS names, or null (off).
 * @param {string | undefined} value @param {string} root the install directory
 */
export function recordsDirFrom(value, root) {
  const v = String(value ?? '').trim();
  if (!v || /^(0|off|false|no)$/i.test(v)) return null;
  if (/^(1|on|true|yes)$/i.test(v)) return path.join(root, RECORDS_DEFAULT_DIR);
  return path.resolve(root, v);
}

/**
 * The disk usage cap SP_RECORDS_MAX_MB names, in bytes. Unset, blank, non-numeric, zero or negative → the default
 * (100 MB): a mistyped or "0 means unlimited" value must not silently delete every record.
 * @param {string | undefined} value
 */
export function recordsMaxBytesFrom(value) {
  const v = String(value ?? '').trim();
  const mb = v === '' ? RECORDS_DEFAULT_MAX_MB : Number(v);
  return (Number.isFinite(mb) && mb > 0 ? mb : RECORDS_DEFAULT_MAX_MB) * 1024 * 1024;
}

/** A record's day folder name (`write()`'s own naming: `YYYY-MM-DD`). */
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** A record's file name (`write()`'s own naming: 12 hex digits from `randomBytes(6)`, gzipped JSON). */
const RECORD_FILE_RE = /^[0-9a-f]{12}\.json\.gz$/;

/** Disk usage of a stat() result: `st.blocks` (512-byte units, what `du` reports), or size rounded up to 4 KiB
 * when blocks is missing or 0 on a non-empty file (Windows NTFS MFT-resident files have AllocationSize < 512 so
 * libuv's `AllocationSize >> 9` sets `st.blocks = 0`, which `typeof === 'number'` previously counted as 0 bytes). */
export const diskBytes = (st) => (typeof st.blocks === 'number' && st.blocks > 0 ? st.blocks * 512 : Math.ceil(st.size / 4096) * 4096);

/** The app version of package.json (the record's `app`); null when unreadable. */
function appVersion() {
  try { return JSON.parse(fs.readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version ?? null; } catch { return null; }
}

/** The UTC date of `ms` as YYYY-MM-DD: a record names its day, never a time. */
export const recordDay = (ms) => new Date(ms).toISOString().slice(0, 10);

export class RecordStore {
  /** @param {{ dir: string, log?: any, now?: () => number, app?: string | null, maxBytes?: number }} opts */
  constructor({ dir, log, now = Date.now, app = appVersion(), maxBytes = RECORDS_DEFAULT_MAX_MB * 1024 * 1024 }) {
    this.dir = dir;
    this.log = log;
    this.now = now;
    this.app = app;
    this.maxBytes = maxBytes;
  }

  /**
   * Every record file under `dir` (day folder and file name matching write()'s own pattern only -- never a
   * neighbour `dir` happens to have, however SP_RECORDS is set), with its disk usage and age. Missing dir → [].
   */
  async _entries() {
    const out = [];
    let days;
    try { days = await fs.promises.readdir(this.dir, { withFileTypes: true }); } catch { return out; }
    for (const d of days) {
      if (!d.isDirectory() || !DAY_RE.test(d.name)) continue;
      const dayDir = path.join(this.dir, d.name);
      let names;
      try { names = await fs.promises.readdir(dayDir); } catch { continue; }
      for (const name of names) {
        if (!RECORD_FILE_RE.test(name)) continue;
        const file = path.join(dayDir, name);
        try {
          const st = await fs.promises.stat(file);
          out.push({ file, day: d.name, bytes: diskBytes(st), ageMs: st.birthtimeMs || st.ctimeMs });
        } catch { /* deleted between readdir and stat: skip */ }
      }
    }
    return out;
  }

  /**
   * Disk usage by day (GitHub #249's admin dashboard chart): every day folder with its file count and total disk
   * bytes, oldest first. A day with zero matching files is left out (nothing to show or download for it).
   * @returns {Promise<{ day: string, files: number, bytes: number }[]>}
   */
  async statsByDay() {
    const byDay = new Map();
    for (const e of await this._entries()) {
      const s = byDay.get(e.day) || { day: e.day, files: 0, bytes: 0 };
      s.files++; s.bytes += e.bytes;
      byDay.set(e.day, s);
    }
    return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  }

  /**
   * The record files of the given days (GitHub #249: a scoped download), or every record when `days` is `'all'` or
   * omitted. Unknown day strings simply match nothing.
   * @param {string[] | 'all' | undefined} days
   * @returns {Promise<{ file: string, day: string, bytes: number, ageMs: number }[]>}
   */
  async filesForDays(days) {
    const entries = await this._entries();
    if (days === 'all' || days == null) return entries;
    const want = new Set(days);
    return entries.filter((e) => want.has(e.day));
  }

  /**
   * Deletes the oldest record files (oldest day folder first, then by age within it) until disk usage is at or
   * under maxBytes. Best-effort: a delete failure (other than "already gone") is logged and skipped, never thrown.
   * Calls queue on one promise chain, so a startup prune and prune-after-write never race each other's deletes.
   */
  prune() {
    const run = () => this._pruneNow().catch((err) => this.log?.error?.('[records] prune failed', err));
    this._chain = (this._chain ?? Promise.resolve()).then(run, run);
    return this._chain;
  }

  async _pruneNow() {
    const entries = await this._entries();
    let total = entries.reduce((s, e) => s + e.bytes, 0);
    if (total <= this.maxBytes) return;
    entries.sort((a, b) => (a.day !== b.day ? (a.day < b.day ? -1 : 1) : a.ageMs - b.ageMs));
    const touchedDays = new Set();
    for (const e of entries) {
      if (total <= this.maxBytes) break;
      touchedDays.add(path.dirname(e.file));
      try { await fs.promises.unlink(e.file); total -= e.bytes; }
      catch (err) { if (err?.code === 'ENOENT') total -= e.bytes; else this.log?.error?.('[records] prune: could not delete', e.file, err); }
    }
    for (const dayDir of touchedDays) {
      try { if ((await fs.promises.readdir(dayDir)).length === 0) await fs.promises.rmdir(dayDir); } catch { /* not empty, or already gone: fine */ }
    }
  }

  /**
   * Deletes exactly these record files (GitHub #249: an admin's scoped "delete the records I just downloaded"),
   * best-effort (an already-gone file is not an error), and removes any day folder left empty. Queues on the same
   * chain as prune()/write(), so a delete never races a prune's own delete of the same file.
   * @param {string[]} files absolute paths — a caller is expected to pass only paths filesForDays/statsByDay gave it,
   *   never arbitrary input (nothing here re-checks the day/file-name pattern)
   * @returns {Promise<{ deleted: number, failed: string[] }>}
   */
  deleteFiles(files) {
    const run = () => this._deleteNow(files).catch((err) => { this.log?.error?.('[records] delete failed', err); return { deleted: 0, failed: [...files] }; });
    this._chain = (this._chain ?? Promise.resolve()).then(run, run);
    return this._chain;
  }

  async _deleteNow(files) {
    let deleted = 0;
    const failed = [];
    const touchedDays = new Set();
    for (const file of files) {
      touchedDays.add(path.dirname(file));
      try { await fs.promises.unlink(file); deleted++; }
      catch (err) { if (err?.code === 'ENOENT') deleted++; else failed.push(file); }
    }
    for (const dayDir of touchedDays) {
      try { if ((await fs.promises.readdir(dayDir)).length === 0) await fs.promises.rmdir(dayDir); } catch { /* not empty, or already gone: fine */ }
    }
    return { deleted, failed };
  }

  /**
   * Write one match record. Resolves to the file path, or null when the write failed (logged, never thrown).
   * @param {object} record server/match/records.js finishRecord
   * @returns {Promise<string | null>}
   */
  async write(record) {
    const day = recordDay(this.now());
    const file = path.join(this.dir, day, `${randomBytes(6).toString('hex')}.json.gz`);
    try {
      const body = await gzip(JSON.stringify({ app: this.app, date: day, ...record }));
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.writeFile(file, body, { flag: 'wx' });
      // the file times say the day only: a modification time would date the match to the second (and an archive of the
      // folder keeps it)
      const midnight = new Date(`${day}T00:00:00Z`);
      await fs.promises.utimes(file, midnight, midnight);
      await fs.promises.utimes(path.dirname(file), midnight, midnight).catch(() => {}); // a folder's times: best effort
      await this.prune(); // never rejects: its own errors are logged and swallowed, so the chain keeps running
      return file;
    } catch (e) {
      this.log?.error?.('[records] write failed', e);
      return null;
    }
  }
}
