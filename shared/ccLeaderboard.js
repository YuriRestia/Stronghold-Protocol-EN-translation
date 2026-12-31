// shared/ccLeaderboard.js — (fork, GitHub #250) SPA-CC leaderboard classification, entry extraction, sorting, and store
// helpers. Plain ESM shared by server, backfill tools, and future UI: no Node APIs, no Math.random.

import { normalizeRules, rulesInForce, ruleLabels, ruleOf, ruleRisk } from './rules.js';

export const CC_LEADERBOARD_VERSION = 1;
export const CC_DEFAULT_LIMIT = 100;
export const CC_RECENT_BEST_LIMIT = 20;

export const CC_PARTY_BUCKETS = Object.freeze(['solo', 'party2to4', 'party5plus']);
export const CC_RULE_BUCKETS = Object.freeze([
  'vanilla-unseeded',
  'no-cheat-unseeded',
  'no-cheat-seeded',
  'some-cheat-seeded',
]);

export const CC_VANILLA_NEUTRAL_ALLOWED = Object.freeze(new Set(['autoAward']));

// Per #250: Mod V/W/Z, Transmitter+, Damazti Isomorph+ (isoPlus: 'plusplus' excluded).
export const CC_SOME_CHEAT_ALLOWED = Object.freeze({
  modZ: 'any',
  transmitterPlus: true,
  isoPlus: Object.freeze(['plus']),
});

/** @param {string} party @param {string} rule */
export const bucketKey = (party, rule) => `${party}:${rule}`;

export const ALL_BUCKET_KEYS = Object.freeze(
  CC_PARTY_BUCKETS.flatMap((party) => CC_RULE_BUCKETS.map((rule) => bucketKey(party, rule))),
);

/** @param {number} playerCount */
export function partyBucketOf(playerCount) {
  if (!Number.isInteger(playerCount) || playerCount < 1) return null;
  if (playerCount === 1) return 'solo';
  if (playerCount <= 4) return 'party2to4';
  return 'party5plus';
}

function isAllowedSomeCheat(key, value) {
  if (key === 'modZ') return Array.isArray(value) && value.length > 0;
  if (key === 'transmitterPlus') return value === true;
  if (key === 'isoPlus') return CC_SOME_CHEAT_ALLOWED.isoPlus.includes(value);
  return false;
}

/**
 * Determine all qualifying rule buckets for a lobby rules object using superset inclusion.
 * Returns [] if disqualified (e.g. disallowed cheat).
 * @param {Record<string, any> | null | undefined} rules
 * @returns {string[]}
 */
export function qualifyingRuleBuckets(rules) {
  const norm = normalizeRules(rules);
  const active = rulesInForce(norm);
  let hasSomeCheat = false;
  let hasSeeded = false;
  let hasCustomNeutral = false;

  for (const key of active) {
    const def = ruleOf(key);
    if (!def) continue;
    if (def.category === 'cheat') {
      if (!isAllowedSomeCheat(key, norm[key])) return [];
      hasSomeCheat = true;
    } else if (def.category === 'seeded') {
      hasSeeded = true;
    } else if (def.category === 'neutral' && !CC_VANILLA_NEUTRAL_ALLOWED.has(key)) {
      hasCustomNeutral = true;
    }
  }

  if (!hasSomeCheat && !hasSeeded && !hasCustomNeutral) return [...CC_RULE_BUCKETS];
  if (!hasSomeCheat && !hasSeeded) return ['no-cheat-unseeded', 'no-cheat-seeded', 'some-cheat-seeded'];
  if (!hasSomeCheat) return ['no-cheat-seeded', 'some-cheat-seeded'];
  return ['some-cheat-seeded'];
}

/**
 * Sort comparator for leaderboard entries:
 * 1. risk DESC
 * 2. hiddenCleared DESC
 * 3. clearedAt ASC (earlier clear wins tie)
 * 4. id ASC (deterministic tiebreak)
 * @param {any} a @param {any} b
 */
export function compareLeaderboardEntries(a, b) {
  const riskDiff = (Number(b?.risk) || 0) - (Number(a?.risk) || 0);
  if (riskDiff !== 0) return riskDiff;
  const hiddenDiff = (b?.hiddenCleared ? 1 : 0) - (a?.hiddenCleared ? 1 : 0);
  if (hiddenDiff !== 0) return hiddenDiff;
  const timeDiff = String(a?.clearedAt ?? '').localeCompare(String(b?.clearedAt ?? ''));
  if (timeDiff !== 0) return timeDiff;
  return String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
}

function collectRiskTags(norm, awarded) {
  /** @type {Record<string, number>} */
  const tags = {};
  for (const key of rulesInForce(norm)) {
    const def = ruleOf(key);
    if (def?.category === 'risk') tags[key] = norm[key];
  }
  const auto = {};
  if (awarded && typeof awarded === 'object') {
    for (const [key, level] of Object.entries(awarded)) {
      if (ruleRisk(key, level) > 0) auto[key] = level;
    }
  }
  return { riskTags: tags, awarded: auto };
}

function activeLobbyRulesSnapshot(norm) {
  /** @type {Record<string, any>} */
  const out = {};
  for (const key of rulesInForce(norm)) out[key] = norm[key];
  return out;
}

function normalizeBonds(bonds) {
  if (!Array.isArray(bonds)) return [];
  return bonds
    .filter((b) => b && (b.active || (Number(b.layers) || 0) > 0))
    .map((b) => ({
      id: b.id,
      tier: Number(b.tier) || 0,
      layers: Number(b.layers) || 0,
      count: Number(b.count) || 0,
    }));
}

function normalizeLineup(lineup) {
  if (!Array.isArray(lineup)) return null;
  return lineup.map((u) => ({
    id: u.id,
    golden: !!u.golden,
    tier: Number(u.tier) || 0,
    row: Number(u.row) || 0,
    col: Number(u.col) || 0,
    items: Array.isArray(u.items) ? [...u.items] : [],
    ...(u.diy ? { diy: { ...u.diy } } : {}),
    ...(u.standInFor ? { standInFor: u.standInFor } : {}),
  }));
}

function lineupFromRoundUnits(units) {
  if (!Array.isArray(units)) return null;
  return units.map((id) => ({ id, golden: false, tier: 0, row: 0, col: 0, items: [] }));
}

function toIsoDay(iso) {
  const s = String(iso ?? '');
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

/**
 * Extract a leaderboard entry from an anonymized match record (`server/match/records.js`), or null if ineligible.
 * @param {any} record
 * @param {{ id?: string, clearedAt?: string, date?: string, appVersion?: string | null }} [meta]
 */
export function extractEntryFromRecord(record, meta = {}) {
  if (!record || typeof record !== 'object') return null;
  if (record.difficulty !== 'ABYSS') return null;
  if (!record.result || record.result.victory !== true) return null;
  if (record.test === true || record.customChallenge || record.mode === 'oneForAll') return null;
  if (record.rules != null) return null;

  const seats = Array.isArray(record.seats) ? record.seats : [];
  const partyBucket = partyBucketOf(seats.length);
  if (!partyBucket) return null;

  const norm = /** @type {Record<string, any>} */ (normalizeRules(record.lobbyRules ?? {}));
  const ruleBuckets = qualifyingRuleBuckets(norm);
  if (!ruleBuckets.length) return null;

  const labels = ruleLabels(norm, record.awarded ?? null);
  const { riskTags, awarded } = collectRiskTags(norm, record.awarded);
  const baseRisk = Object.entries(riskTags).reduce((sum, [k, v]) => sum + ruleRisk(k, v), 0);
  const autoRisk = Math.max(0, labels.risk - baseRisk);

  const clearedAt = meta.clearedAt || (record.date ? `${record.date}T00:00:00.000Z` : new Date(0).toISOString());
  const date = meta.date || record.date || toIsoDay(clearedAt) || '1970-01-01';
  const lastRound = Array.isArray(record.rounds) && record.rounds.length ? record.rounds[record.rounds.length - 1] : null;

  const players = seats.map((s) => {
    const rSeat = lastRound?.seats?.[s.seat] ?? null;
    const isBot = s.human === false;
    const lp = rSeat && Number.isFinite(rSeat.lp) ? Math.max(0, Math.round(rSeat.lp)) : null;
    const alive = rSeat && typeof rSeat.alive === 'boolean' ? rSeat.alive : (lp != null ? lp > 0 : null);
    return {
      seat: s.seat,
      human: !isBot,
      publicName: !isBot && typeof s.name === 'string' && s.name.trim() ? s.name.trim() : null,
      botPersonality: null,
      bandId: s.band ?? rSeat?.band ?? null,
      lp,
      alive,
      roundsPassed: s.roundsPassed ?? null,
      bonds: normalizeBonds(rSeat?.bonds),
      lineup: lineupFromRoundUnits(rSeat?.units),
    };
  });

  const seed = Number.isInteger(record.seed) ? (record.seed >>> 0) : null;
  const id = meta.id || `rec:${date}:${seed ?? 'noseed'}:${labels.risk}:${seats.length}`;

  return {
    v: CC_LEADERBOARD_VERSION,
    id,
    risk: labels.risk,
    baseRisk,
    autoRisk,
    hiddenReached: !!record.result.hiddenReached,
    hiddenCleared: !!record.result.hiddenCleared,
    roundsPassed: Number(record.result.roundsPassed) || 0,
    partyBucket,
    ruleBuckets,
    clearedAt,
    date,
    seed,
    durationMs: Number.isFinite(record.durationMs) ? record.durationMs : null,
    appVersion: meta.appVersion ?? record.app ?? null,
    stageId: norm.stage ?? null,
    bossId: null,
    hiddenBossId: null,
    bans: [...norm.bans],
    riskTags,
    awarded,
    lobbyRules: activeLobbyRulesSnapshot(norm),
    teamLp: record.result.teamLp ?? null,
    players,
  };
}

/**
 * Extract a leaderboard entry directly from `onMatchEnd({ room, summary })`, or null if ineligible.
 * Reads ONLY `seat.publicName` (never private `seat.name`).
 * @param {{ room: any, summary: any, clearedAt?: string, appVersion?: string | null, id?: string }} opts
 */
export function extractEntryFromMatchEnd({ room, summary, clearedAt, appVersion = null, id }) {
  if (!room || !summary || typeof summary !== 'object') return null;
  if (room.test === true || room.customChallenge || room.content?.rules) return null;
  if (summary.test === true || summary.mode === 'oneForAll') return null;
  if (summary.difficulty !== 'ABYSS' || summary.victory !== true) return null;

  const summaryPlayers = Array.isArray(summary.players) ? summary.players : [];
  const partyBucket = partyBucketOf(summaryPlayers.length);
  if (!partyBucket) return null;

  const norm = /** @type {Record<string, any>} */ (normalizeRules(room.rules ?? {}));
  const ruleBuckets = qualifyingRuleBuckets(norm);
  if (!ruleBuckets.length) return null;

  const labels = ruleLabels(norm, summary.awarded ?? null);
  const { riskTags, awarded } = collectRiskTags(norm, summary.awarded);
  const baseRisk = Object.entries(riskTags).reduce((sum, [k, v]) => sum + ruleRisk(k, v), 0);
  const autoRisk = Math.max(0, labels.risk - baseRisk);

  const isoTime = clearedAt || new Date().toISOString();
  const date = toIsoDay(isoTime) || '1970-01-01';
  const roomSeats = Array.isArray(room.seats) ? room.seats : [];

  const players = summaryPlayers
    .slice()
    .sort((a, b) => (a.seat ?? 0) - (b.seat ?? 0))
    .map((p) => {
      const rSeat = roomSeats[p.seat] ?? null;
      const isBot = !!p.isBot;
      const pub = !isBot && typeof rSeat?.publicName === 'string' && rSeat.publicName.trim() ? rSeat.publicName.trim() : null;
      const botPersonality = isBot ? (rSeat?.botProfile ?? rSeat?.botStrategy ?? null) : null;
      return {
        seat: `s${p.seat ?? 0}`,
        human: !isBot,
        publicName: pub,
        botPersonality,
        bandId: p.bandId ?? null,
        lp: Number.isFinite(p.lp) ? Math.max(0, Math.round(p.lp)) : null,
        alive: typeof p.alive === 'boolean' ? p.alive : null,
        roundsPassed: p.roundsPassed ?? null,
        bonds: normalizeBonds(p.bonds),
        lineup: normalizeLineup(p.lineup),
      };
    });

  const seed = Number.isInteger(summary.seed) ? (summary.seed >>> 0) : null;
  const entryId = id || `match:${isoTime}:${seed ?? 'noseed'}:${labels.risk}:${summaryPlayers.length}`;

  return {
    v: CC_LEADERBOARD_VERSION,
    id: entryId,
    risk: labels.risk,
    baseRisk,
    autoRisk,
    hiddenReached: !!summary.hiddenReached,
    hiddenCleared: !!summary.hiddenCleared,
    roundsPassed: Number(summary.roundsPassed) || 0,
    partyBucket,
    ruleBuckets,
    clearedAt: isoTime,
    date,
    seed,
    durationMs: Number.isFinite(summary.durationMs) ? summary.durationMs : null,
    appVersion,
    stageId: summary.stageId ?? norm.stage ?? null,
    bossId: summary.bossId ?? null,
    hiddenBossId: summary.hiddenBossId ?? null,
    bans: [...norm.bans],
    riskTags,
    awarded,
    lobbyRules: activeLobbyRulesSnapshot(norm),
    teamLp: summary.teamLp ?? null,
    players,
  };
}

/** @param {number} [limit] */
export function createEmptyStore(limit = CC_DEFAULT_LIMIT) {
  const buckets = {};
  for (const key of ALL_BUCKET_KEYS) buckets[key] = [];
  return {
    v: CC_LEADERBOARD_VERSION,
    limit: Math.max(1, Math.min(1000, Number(limit) || CC_DEFAULT_LIMIT)),
    updatedAt: null,
    buckets,
    recentBest: [],
  };
}

/** @param {any} raw @param {number} [limit] */
export function normalizeStore(raw, limit = CC_DEFAULT_LIMIT) {
  const store = createEmptyStore(limit);
  if (!raw || typeof raw !== 'object') return store;
  store.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : null;
  for (const key of ALL_BUCKET_KEYS) {
    const list = Array.isArray(raw.buckets?.[key]) ? raw.buckets[key] : [];
    store.buckets[key] = list.slice().sort(compareLeaderboardEntries).slice(0, store.limit);
  }
  store.recentBest = Array.isArray(raw.recentBest) ? raw.recentBest.slice(0, CC_RECENT_BEST_LIMIT) : [];
  return store;
}

function entrySignature(e) {
  return `${e.date}|${e.seed ?? ''}|${e.risk}|${e.partyBucket}|${e.players?.length ?? 0}`;
}

/**
 * Insert `entry` into all qualifying buckets of `store`, deduplicating by `id` or match signature,
 * sorting, trimming to `store.limit`, and updating `recentBest` when `entry` takes #1 in any bucket.
 * Mutates `store` and returns `{ changed: boolean, topBuckets: string[] }`.
 * @param {ReturnType<typeof createEmptyStore>} store
 * @param {any} entry
 */
export function insertLeaderboardEntry(store, entry) {
  if (!entry || !entry.partyBucket || !Array.isArray(entry.ruleBuckets) || !entry.ruleBuckets.length) {
    return { changed: false, topBuckets: [] };
  }
  const sig = entrySignature(entry);
  let changed = false;
  const topBuckets = [];

  for (const rule of entry.ruleBuckets) {
    const key = bucketKey(entry.partyBucket, rule);
    const list = store.buckets[key];
    if (!Array.isArray(list)) continue;
    if (list.some((existing) => existing.id === entry.id || entrySignature(existing) === sig)) continue;

    const prevBest = list[0] ?? null;
    const next = [...list, entry].sort(compareLeaderboardEntries).slice(0, store.limit);
    if (!next.some((e) => e.id === entry.id)) continue;

    store.buckets[key] = next;
    changed = true;
    if (!prevBest || next[0].id === entry.id) {
      topBuckets.push(key);
    }
  }

  if (changed) {
    store.updatedAt = entry.clearedAt || new Date().toISOString();
    if (topBuckets.length) {
      const record = { bucket: topBuckets[0], buckets: topBuckets, entry };
      store.recentBest = [record, ...store.recentBest.filter((r) => r?.entry?.id !== entry.id)].slice(0, CC_RECENT_BEST_LIMIT);
    }
  }

  return { changed, topBuckets };
}

/**
 * Build the homescreen preview payload: most recent new-highest clear (if any) + 1 randomly chosen non-empty #1.
 * @param {ReturnType<typeof createEmptyStore>} store
 * @param {number} [pickIndex] deterministic index (caller supplies crypto.randomInt when live)
 */
export function buildPreviewPayload(store, pickIndex = 0) {
  const nonEmptyTops = [];
  for (const key of ALL_BUCKET_KEYS) {
    const top = store.buckets[key]?.[0] ?? null;
    if (top) nonEmptyTops.push({ bucket: key, entry: top });
  }
  const randomTop = nonEmptyTops.length
    ? nonEmptyTops[Math.abs(Number(pickIndex) || 0) % nonEmptyTops.length]
    : null;
  const recentBest = store.recentBest[0] ?? (nonEmptyTops[0] ? { bucket: nonEmptyTops[0].bucket, buckets: [nonEmptyTops[0].bucket], entry: nonEmptyTops[0].entry } : null);
  return {
    v: store.v,
    updatedAt: store.updatedAt,
    recentBest,
    randomTop,
    nonEmptyCount: nonEmptyTops.length,
  };
}
