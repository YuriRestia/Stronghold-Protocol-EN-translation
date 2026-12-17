// Stratified deterministic seed suites for botbench (`>= 10001`, preserving 5001-5300 holdout).
// `abyss-full64`: guarantees 49/49 (stageId, bossId) pairs and balanced hiddenBossId (boss_8/9/10) coverage.
// `abyss-duck32`: balanced 32-seed stress subset (4-5 per stage, 4-5 per boss, 10-11 per hidden boss).

export const BOTBENCH_SUITES = Object.freeze({
  'abyss-full64': Object.freeze([
    10001, 10002, 10003, 10004, 10005, 10006, 10007, 10008,
    10009, 10010, 10011, 10012, 10013, 10014, 10016, 10017,
    10018, 10020, 10021, 10024, 10030, 10031, 10032, 10035,
    10037, 10039, 10041, 10043, 10044, 10047, 10049, 10050,
    10051, 10052, 10055, 10060, 10063, 10072, 10074, 10076,
    10082, 10083, 10084, 10089, 10090, 10094, 10097, 10102,
    10103, 10113, 10132, 10150, 10153, 10155, 10157, 10178,
    10184, 10192, 10207, 10219, 10268, 10293, 10300, 10334,
  ]),
  'abyss-duck32': Object.freeze([
    10001, 10002, 10003, 10004, 10005, 10006, 10007, 10008,
    10011, 10012, 10013, 10014, 10016, 10018, 10020, 10024,
    10030, 10031, 10035, 10039, 10044, 10050, 10051, 10060,
    10072, 10082, 10084, 10089, 10102, 10113, 10178, 10192,
  ]),
});

export const BOTBENCH_SUITE_PACKS = Object.freeze({
  all3: Object.freeze([
    Object.freeze({
      id: 'notouch',
      seedSuite: 'abyss-full64',
      band: '0:band_justin,1:band_mlyss,2:band_duyaoy,3:band_cannot',
      shardScale: 1,
    }),
    Object.freeze({
      id: 'duck32',
      seedSuite: 'abyss-duck32',
      band: '0:band_ducklord,1:band_justin,2:band_mlyss,3:band_duyaoy',
      shardScale: 0.5,
    }),
    Object.freeze({
      id: '1touch',
      seedSuite: 'abyss-full64',
      band: '',
      shardScale: 1,
    }),
  ]),
});

/**
 * Resolve a named suite (`abyss-full64`, `abyss-duck32`) or comma-separated list of positive integer seeds.
 */
export function resolveSeedList(spec) {
  const key = String(spec || '').trim();
  if (!key) throw new Error('resolveSeedList: non-empty suite name or CSV seed list required');
  if (Object.hasOwn(BOTBENCH_SUITES, key)) return [...BOTBENCH_SUITES[key]];

  const out = [];
  for (const part of key.split(',')) {
    const token = part.trim();
    if (!/^\d+$/.test(token)) throw new Error(`resolveSeedList: invalid seed "${token}"`);
    const n = Number(token);
    if (!Number.isSafeInteger(n) || n < 1) throw new Error(`resolveSeedList: invalid seed "${token}"`);
    out.push(n);
  }
  if (!out.length) throw new Error('resolveSeedList: empty seed list');
  return out;
}

/**
 * Resolve a named multi-suite CI pack (`all3`).
 */
export function resolveSuitePack(packName) {
  const key = String(packName || '').trim();
  if (!key || !Object.hasOwn(BOTBENCH_SUITE_PACKS, key)) {
    throw new Error(`resolveSuitePack: unknown suite pack "${key}"`);
  }
  return [...BOTBENCH_SUITE_PACKS[key]];
}
