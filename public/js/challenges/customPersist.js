// (fork, YuriRestia#122) Local persistence, attempt streaks, and JSON import/export for Custom Challenges.
// Stored in localStorage (`sp_custom_challenges_v1`); never fetched from the server.

import { createEmptyChallenge, validateCustomChallenge } from '../../../shared/customChallenge.js';

const STORAGE_KEY = 'sp_custom_challenges_v1';
const MAX_ATTEMPTS = 100;

function safeRead() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { selectedId: null, items: [], attempts: {} };
    const parsed = JSON.parse(raw);
    return {
      selectedId: typeof parsed?.selectedId === 'string' ? parsed.selectedId : null,
      items: Array.isArray(parsed?.items) ? parsed.items : [],
      attempts: parsed?.attempts && typeof parsed.attempts === 'object' ? parsed.attempts : {},
    };
  } catch {
    return { selectedId: null, items: [], attempts: {} };
  }
}

function safeWrite(store) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch { /* quota / private mode */ }
}

/** Compute `{ total, wins, currentStreak, longestStreak }` from chronological attempt entries. */
export function streakStats(entries = []) {
  let wins = 0;
  let cur = 0;
  let best = 0;
  for (const e of entries) {
    if (e?.victory) {
      wins++;
      cur++;
      if (cur > best) best = cur;
    } else {
      cur = 0;
    }
  }
  return { total: entries.length, wins, currentStreak: cur, longestStreak: best };
}

export function loadCustomChallengeStore() {
  return safeRead();
}

export function saveCustomChallengeStore(next) {
  safeWrite(next);
  return next;
}

export function upsertCustomChallenge(store, challenge, { bumpRev = true } = {}) {
  const idx = store.items.findIndex((c) => c.id === challenge.id);
  const nextCh = bumpRev
    ? { ...challenge, rev: Math.max(1, (challenge.rev || 1) + (idx >= 0 ? 1 : 0)) }
    : { ...challenge };
  const items = idx >= 0
    ? store.items.map((c, i) => (i === idx ? nextCh : c))
    : [...store.items, nextCh];
  return saveCustomChallengeStore({ ...store, selectedId: nextCh.id, items });
}

export function deleteCustomChallenge(store, id) {
  const items = store.items.filter((c) => c.id !== id);
  const attempts = { ...store.attempts };
  delete attempts[id];
  const selectedId = store.selectedId === id ? (items[0]?.id ?? null) : store.selectedId;
  return saveCustomChallengeStore({ selectedId, items, attempts });
}

export function newCustomChallengeId(items = []) {
  const used = new Set(items.map((c) => c.id));
  for (let i = 1; i < 10000; i++) {
    const id = `ch_${i}`;
    if (!used.has(id)) return id;
  }
  return `ch_${Date.now()}`;
}

export function createNewCustomChallenge(store) {
  const id = newCustomChallengeId(store.items);
  const ch = createEmptyChallenge(id);
  ch.name = `Challenge ${store.items.length + 1}`;
  return upsertCustomChallenge(store, ch, { bumpRev: false });
}

export function recordChallengeAttempt(challengeResult, { seed = null, roundsPassed = 0, reason = null, at = Date.now() } = {}) {
  if (!challengeResult?.id) return null;
  const store = safeRead();
  const prev = Array.isArray(store.attempts[challengeResult.id]) ? store.attempts[challengeResult.id] : [];
  const nextList = [...prev, {
    at,
    seed,
    rev: challengeResult.rev || 1,
    victory: !!challengeResult.victory,
    roundsPassed,
    reason,
    checks: challengeResult.checks || [],
  }].slice(-MAX_ATTEMPTS);
  const attempts = { ...store.attempts, [challengeResult.id]: nextList };
  saveCustomChallengeStore({ ...store, attempts });
  return streakStats(nextList);
}

export function exportChallengeJson(ch) {
  return JSON.stringify(ch, null, 2);
}

export function exportAllChallengesJson(items) {
  return JSON.stringify({ v: 1, challenges: items }, null, 2);
}

/** Import either a single challenge JSON or `{ challenges: [...] }` bundle. */
export function importChallengesJson(text, data = null, store = safeRead()) {
  let parsed;
  try { parsed = JSON.parse(String(text || '')); } catch { return { ok: false, error: 'invalid JSON' }; }
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.challenges) ? parsed.challenges
      : [parsed];
  if (!list.length) return { ok: false, error: 'no challenges found in JSON' };

  let cur = { ...store, items: [...store.items], attempts: { ...store.attempts } };
  let imported = 0;
  for (const raw of list) {
    const res = validateCustomChallenge(raw, data);
    if (!res.ok) return { ok: false, error: res.error };
    const ch = { ...res.challenge };
    if (cur.items.some((x) => x.id === ch.id)) ch.id = newCustomChallengeId(cur.items);
    cur.items.push(ch);
    cur.selectedId = ch.id;
    imported++;
  }
  saveCustomChallengeStore(cur);
  return { ok: true, count: imported, store: cur };
}
