// server/http/devReplay.js — (dev-only) local HTTP endpoint (/dev/replay-record) backed by tools/replay-record.mjs.
//
// Strictly off in production (NODE_ENV=production, SP_GEN, or packaged release marker), restricted to localhost IPs and
// same-origin fetches, with a capped JSON body size. Lazy-loads tools/replay-record.mjs only on a dev request so
// production startup, memory, CPU, and bandwidth cost stay zero.

import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LLM_RELEASE_MARKER } from '../match/llmRelease.js';
import { clientAddress, isLocalIp } from '../net.js';
import { sendJson } from './common.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEV_REPLAY_PATH = '/dev/replay-record';
export const MAX_REPLAY_BODY_BYTES = 32 * 1024 * 1024;
const ALLOWED_FETCH_SITES = new Set(['same-origin', 'same-site', 'none']);

/**
 * Whether /dev/replay-record may be enabled for this process.
 * @param {Record<string, string | undefined>} [env]
 * @param {string} [root]
 */
export function devReplayEnabled(env = process.env, root = REPO_ROOT) {
  if (env.NODE_ENV === 'production' || env.SP_GEN) return false;
  if (existsSync(join(root, LLM_RELEASE_MARKER))) return false;
  return existsSync(join(root, 'tools', 'replay-record.mjs'));
}

function readJsonBody(req, maxBytes = MAX_REPLAY_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const fail = (status, msg) => {
      if (settled) return;
      settled = true;
      const err = new Error(msg);
      err.status = status;
      reject(err);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        fail(413, `Payload exceeds ${Math.round(maxBytes / 1024 / 1024)} MB limit`);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const text = Buffer.concat(chunks, size).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (e) {
        const err = new SyntaxError(`Invalid JSON body: ${e.message}`);
        err.status = 400;
        reject(err);
      }
    });
    req.on('error', (err) => fail(400, err?.message || 'Request stream error'));
  });
}

/**
 * Build the dev-only /dev/replay-record handler, matching createStudio / createAdmin semantics.
 * @param {{ trustProxy?: 'auto' | boolean, data?: object | null, log?: object | null, env?: object, root?: string }} [opts]
 */
export function createDevReplayHandler({ trustProxy = 'auto', data = null, log = null, env = process.env, root = REPO_ROOT } = {}) {
  if (!devReplayEnabled(env, root)) return null;
  let replayModP = null;
  const loadReplayMod = () => (replayModP ??= import('../../tools/replay-record.mjs'));

  return {
    handles(pathname) {
      return pathname === DEV_REPLAY_PATH;
    },
    async handle(req, res) {
      const addr = clientAddress(req, trustProxy);
      if (!addr || !isLocalIp(addr.ip)) {
        sendJson(req, res, 403, { ok: false, error: 'Dev replay endpoint is restricted to localhost' });
        return;
      }
      const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
      if (fetchSite && !ALLOWED_FETCH_SITES.has(fetchSite)) {
        sendJson(req, res, 403, { ok: false, error: 'Cross-site requests are not allowed' });
        return;
      }
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        sendJson(req, res, 405, { ok: false, error: 'Method not allowed; use POST /dev/replay-record' });
        return;
      }
      try {
        const body = await readJsonBody(req, MAX_REPLAY_BODY_BYTES);
        const mod = await loadReplayMod();
        const rawInput = body.record !== undefined ? body.record
          : body.contentBase64 !== undefined ? { contentBase64: body.contentBase64, gzip: !!body.gzip }
            : body.content !== undefined ? { content: body.content }
              : body;
        const rec = mod.parseRecordPayload(rawInput, { maxBytes: MAX_REPLAY_BODY_BYTES });
        const action = body.action === 'inspect' ? 'inspect' : 'extract';
        if (action === 'inspect') {
          sendJson(req, res, 200, { ok: true, summary: mod.inspectRecord(rec) });
          return;
        }
        const extracted = mod.extractRecordBattle(rec, {
          round: body.round ?? null,
          field: body.field ?? null,
          seat: body.seat ?? null,
          simulateSiblings: body.simulateSiblings !== false,
          data,
        });
        sendJson(req, res, 200, extracted);
      } catch (err) {
        const status = Number.isInteger(err?.status) ? err.status : (err instanceof TypeError || err instanceof SyntaxError || err instanceof RangeError ? 400 : 500);
        if (status >= 500) log?.warn?.('[dev-replay] failed', err);
        sendJson(req, res, status, { ok: false, error: err?.message || 'Replay extraction failed' });
      }
    },
  };
}
