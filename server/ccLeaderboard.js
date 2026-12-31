// server/ccLeaderboard.js — (fork, GitHub #250) Persistent SPA-CC leaderboard store + read-only HTTP handler.
// Survives logs/records/ retention pruning by maintaining its own atomic JSON snapshot.

import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  ALL_BUCKET_KEYS,
  CC_DEFAULT_LIMIT,
  buildPreviewPayload,
  createEmptyStore,
  extractEntryFromMatchEnd,
  extractEntryFromRecord,
  insertLeaderboardEntry,
  normalizeStore,
} from '../shared/ccLeaderboard.js';

export const CC_LEADERBOARD_DEFAULT_PATH = path.join('logs', 'cc-leaderboard.json');

/**
 * Resolve SP_CC_LEADERBOARD into an absolute file path, or null when disabled.
 * @param {string | undefined} value @param {string} root
 */
export function ccLeaderboardPathFrom(value, root) {
  const v = String(value ?? '').trim();
  if (/^(0|off|false|no)$/i.test(v)) return null;
  if (!v || /^(1|on|true|yes)$/i.test(v)) return path.join(root, CC_LEADERBOARD_DEFAULT_PATH);
  return path.resolve(root, v);
}

/**
 * Resolve SP_CC_LEADERBOARD_LIMIT (1..1000, default 100).
 * @param {string | undefined} value
 */
export function ccLeaderboardLimitFrom(value) {
  const v = String(value ?? '').trim();
  const n = v === '' ? CC_DEFAULT_LIMIT : Number(v);
  if (!Number.isInteger(n) || n < 1) return CC_DEFAULT_LIMIT;
  return Math.min(1000, n);
}

function readAppVersion() {
  try {
    return JSON.parse(fs.readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version ?? null;
  } catch {
    return null;
  }
}

export class CcLeaderboardStore {
  /**
   * @param {{ file: string | null, limit?: number, log?: any, now?: () => number, appVersion?: string | null }} opts
   */
  constructor({ file, limit = CC_DEFAULT_LIMIT, log = null, now = Date.now, appVersion = readAppVersion() }) {
    this.file = file;
    this.limit = Math.max(1, Math.min(1000, Number(limit) || CC_DEFAULT_LIMIT));
    this.log = log;
    this.now = now;
    this.appVersion = appVersion;
    this.data = this._loadSync();
    this._seq = 0;
    this._writeChain = Promise.resolve();
    this._cachedJson = null;
    this._cachedEtag = null;
  }

  _loadSync() {
    if (!this.file) return createEmptyStore(this.limit);
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return normalizeStore(raw, this.limit);
    } catch (e) {
      if (e?.code !== 'ENOENT') this.log?.warn?.('[cc-leaderboard] failed to load existing store, starting empty', e);
      return createEmptyStore(this.limit);
    }
  }

  _invalidateCache() {
    this._cachedJson = null;
    this._cachedEtag = null;
  }

  _ensureCache() {
    if (this._cachedJson && this._cachedEtag) return;
    const buf = Buffer.from(JSON.stringify(this.data), 'utf8');
    const hash = createHash('sha256').update(buf).digest('base64url').slice(0, 20);
    this._cachedJson = buf;
    this._cachedEtag = `"${hash}"`;
  }

  _queuePersist() {
    if (!this.file) return Promise.resolve();
    const snapshot = Buffer.from(JSON.stringify(this.data, null, 2), 'utf8');
    const seq = ++this._seq;
    const run = async () => {
      try {
        await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
        const tmp = `${this.file}.tmp.${process.pid}.${seq}`;
        await fs.promises.writeFile(tmp, snapshot);
        await fs.promises.rename(tmp, this.file);
      } catch (e) {
        this.log?.error?.('[cc-leaderboard] persist failed', e);
      }
    };
    this._writeChain = this._writeChain.then(run, run);
    return this._writeChain;
  }

  /** Wait for any pending disk writes to complete. */
  flush() {
    return this._writeChain;
  }

  /** @param {{ room: any, summary: any, id?: string }} opts */
  ingestMatchEnd({ room, summary, id }) {
    try {
      const clearedAt = new Date(this.now()).toISOString();
      const entry = extractEntryFromMatchEnd({ room, summary, clearedAt, appVersion: this.appVersion, id });
      if (!entry) return false;
      const { changed } = insertLeaderboardEntry(this.data, entry);
      if (changed) {
        this._invalidateCache();
        void this._queuePersist();
      }
      return changed;
    } catch (e) {
      this.log?.error?.('[cc-leaderboard] ingestMatchEnd failed', e);
      return false;
    }
  }

  /** @param {any} record @param {{ id?: string, clearedAt?: string, date?: string, appVersion?: string | null }} [meta] */
  ingestRecord(record, meta = {}) {
    try {
      const entry = extractEntryFromRecord(record, meta);
      if (!entry) return false;
      const { changed } = insertLeaderboardEntry(this.data, entry);
      if (changed) {
        this._invalidateCache();
        void this._queuePersist();
      }
      return changed;
    } catch (e) {
      this.log?.error?.('[cc-leaderboard] ingestRecord failed', e);
      return false;
    }
  }

  snapshot() {
    return this.data;
  }

  preview() {
    let nonEmpty = 0;
    for (const key of ALL_BUCKET_KEYS) {
      if (this.data.buckets[key]?.length) nonEmpty++;
    }
    const pickIndex = nonEmpty > 1 ? randomInt(0, nonEmpty) : 0;
    return buildPreviewPayload(this.data, pickIndex);
  }

  /** @param {string} rawPath */
  handles(rawPath) {
    return rawPath === '/api/cc-leaderboard' || rawPath === '/api/cc-leaderboard/preview';
  }

  /**
   * Handle GET/HEAD requests for `/api/cc-leaderboard` and `/api/cc-leaderboard/preview`.
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {string} rawPath
   * @param {string} [query]
   */
  async handle(req, res, rawPath, query = '') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? '' : JSON.stringify({ error: 'Method not allowed' }));
      return;
    }

    if (rawPath === '/api/cc-leaderboard/preview') {
      const body = Buffer.from(JSON.stringify(this.preview()), 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': body.length,
      });
      res.end(req.method === 'HEAD' ? '' : body);
      return;
    }

    const params = new URLSearchParams(query || '');
    const bucket = params.get('bucket');
    if (bucket) {
      if (!ALL_BUCKET_KEYS.includes(bucket)) {
        const body = Buffer.from(JSON.stringify({ error: 'Unknown bucket' }), 'utf8');
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': body.length });
        res.end(req.method === 'HEAD' ? '' : body);
        return;
      }
      const body = Buffer.from(JSON.stringify({
        v: this.data.v,
        limit: this.data.limit,
        updatedAt: this.data.updatedAt,
        bucket,
        entries: this.data.buckets[bucket] ?? [],
      }), 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Content-Length': body.length,
      });
      res.end(req.method === 'HEAD' ? '' : body);
      return;
    }

    this._ensureCache();
    const etag = /** @type {string} */ (this._cachedEtag);
    const body = /** @type {Buffer} */ (this._cachedJson);
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' });
      res.end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache',
      ETag: etag,
      'Content-Length': body.length,
    });
    res.end(req.method === 'HEAD' ? '' : body);
  }
}
