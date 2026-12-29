// Stratified deterministic seed suites for botbench (`>= 10001`, preserving 5001-5300 holdout).
// `abyss-full64`: guarantees 49/49 (stageId, bossId) pairs and balanced hiddenBossId (boss_8/9/10) coverage.
// `abyss-duck32`: balanced 32-seed stress subset (4-5 per stage, 4-5 per boss, 10-11 per hidden boss).

import { readFileSync } from 'node:fs';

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

// Band lineups of the top 10% human teams (ranked by team stacks): strategy ids only, 4 seats each, sorted by band id
// inside a team and sorted as a list (43 teams, 42 distinct; the one repeated lineup stays listed twice, one entry per
// team). Seat k of a topteams match plays entry[k]. Frozen: new data = a new list.
export const TOP_TEAM_LINEUPS = Object.freeze([
  ['band_amedic', 'band_damaztic', 'band_duyaoy', 'band_jesica'],
  ['band_amedic', 'band_duyaoy', 'band_lisa', 'band_malkie'],
  ['band_amedic', 'band_lisa', 'band_narant', 'band_orchid'],
  ['band_amiya', 'band_damaztic', 'band_jesica', 'band_lisa'],
  ['band_bldsk', 'band_damaztic', 'band_jesica', 'band_lisa'],
  ['band_bldsk', 'band_harold', 'band_justin', 'band_lisa'],
  ['band_cannot', 'band_cathy', 'band_duyaoy', 'band_jesica'],
  ['band_cannot', 'band_chen', 'band_mlyss', 'band_pepe'],
  ['band_cannot', 'band_chiave', 'band_ioleta', 'band_justin'],
  ['band_cannot', 'band_chiave', 'band_justin', 'band_narant'],
  ['band_cannot', 'band_chiave', 'band_mlyss', 'band_paganini'],
  ['band_cannot', 'band_damaztic', 'band_ducklord', 'band_paganini'],
  ['band_cannot', 'band_damaztic', 'band_duyaoy', 'band_lisa'],
  ['band_cannot', 'band_ducklord', 'band_jesica', 'band_mlyss'],
  ['band_cannot', 'band_duyaoy', 'band_fang', 'band_jesica'],
  ['band_cannot', 'band_duyaoy', 'band_justin', 'band_lisa'],
  ['band_cannot', 'band_emperor', 'band_ermengard', 'band_jesica'],
  ['band_cannot', 'band_ermengard', 'band_paganini', 'band_quintus'],
  ['band_cathy', 'band_jesica', 'band_lisa', 'band_paganini'],
  ['band_cathy', 'band_jesica', 'band_lisa', 'band_yu'],
  ['band_chen', 'band_duyaoy', 'band_lisa', 'band_mlyss'],
  ['band_chiave', 'band_duyaoy', 'band_jesica', 'band_lisa'],
  ['band_chiave', 'band_jesica', 'band_justin', 'band_mlyss'],
  ['band_chiave', 'band_jesica', 'band_mlyss', 'band_sciurus'],
  ['band_clementia', 'band_ducklord', 'band_jesica', 'band_lisa'],
  ['band_damaztic', 'band_duyaoy', 'band_sciurus', 'band_vodfox'],
  ['band_damaztic', 'band_fang', 'band_lmlee', 'band_paganini'],
  ['band_ducklord', 'band_jesica', 'band_lisa', 'band_paganini'],
  ['band_duyaoy', 'band_emperor', 'band_jesica', 'band_lisa'],
  ['band_duyaoy', 'band_emperor', 'band_orchid', 'band_pepe'],
  ['band_duyaoy', 'band_fang', 'band_jesica', 'band_qalaisa'],
  ['band_duyaoy', 'band_jesica', 'band_lisa', 'band_quintus'],
  ['band_duyaoy', 'band_jesica', 'band_mlyss', 'band_pith'],
  ['band_duyaoy', 'band_lisa', 'band_narant', 'band_paganini'],
  ['band_emperor', 'band_justin', 'band_lisa', 'band_sciurus'],
  ['band_emperor', 'band_justin', 'band_mlyss', 'band_pepe'],
  ['band_fang', 'band_justin', 'band_lisa', 'band_sciurus'],
  ['band_jesica', 'band_lisa', 'band_paganini', 'band_quintus'],
  ['band_justin', 'band_lisa', 'band_mlyss', 'band_paganini'],
  ['band_justin', 'band_lisa', 'band_mlyss', 'band_paganini'],
  ['band_justin', 'band_malkie', 'band_mlyss', 'band_orchid'],
  ['band_justin', 'band_mlyss', 'band_pepe', 'band_pith'],
  ['band_lisa', 'band_mlyss', 'band_narant', 'band_qalaisa'],
].map((l) => Object.freeze(l)));

// Band ids come from the game data (`data/bands.json`); a typo in a pack or a --band-by-seed string fails loudly.
const BAND_IDS = new Set(Object.keys(JSON.parse(readFileSync(new URL('../data/bands.json', import.meta.url), 'utf8'))));

function checkBandId(id, where) {
  if (!BAND_IDS.has(id)) throw new Error(`${where}: unknown band id "${id}" (not in data/bands.json)`);
  return id;
}
TOP_TEAM_LINEUPS.forEach((lineup, i) => {
  if (lineup.length !== 4) throw new Error(`TOP_TEAM_LINEUPS[${i}]: 4 bands per team`);
  lineup.forEach((id) => checkBandId(id, `TOP_TEAM_LINEUPS[${i}]`));
});

/**
 * topteams: seed k (0-based, in `abyss-full64` order) plays lineup `k % 43` of TOP_TEAM_LINEUPS: the list in its fixed
 * order, then again from the start, so the first 21 lineups play twice (64 = 43 + 21).
 */
function topTeamsBandBySeed(seeds) {
  return Object.freeze(Object.fromEntries(seeds.map((seed, k) => [seed, TOP_TEAM_LINEUPS[k % TOP_TEAM_LINEUPS.length]])));
}

const TOP_TEAMS_FULL64 = topTeamsBandBySeed(BOTBENCH_SUITES['abyss-full64']);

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
  // v2: PRTS's own picks, the lineups top 10% human teams played, and Duck Lord (`ownpicks` = `1touch` of all3, same seeds)
  v2: Object.freeze([
    Object.freeze({
      id: 'ownpicks',
      seedSuite: 'abyss-full64',
      band: '',
      shardScale: 1,
    }),
    Object.freeze({
      id: 'topteams',
      seedSuite: 'abyss-full64',
      band: '',
      bandBySeed: TOP_TEAMS_FULL64,
      shardScale: 1,
    }),
    Object.freeze({
      id: 'duck32',
      seedSuite: 'abyss-duck32',
      band: '0:band_ducklord,1:band_justin,2:band_mlyss,3:band_duyaoy',
      shardScale: 0.5,
    }),
  ]),
  // v2-smoke: fast balanced check (ownpicks 32 + topteams 32) on abyss-duck32 for slice-by-slice iteration
  'v2-smoke': Object.freeze([
    Object.freeze({
      id: 'ownpicks',
      seedSuite: 'abyss-duck32',
      band: '',
      shardScale: 1,
    }),
    Object.freeze({
      id: 'topteams',
      seedSuite: 'abyss-duck32',
      band: '',
      bandBySeed: Object.freeze(Object.fromEntries(
        BOTBENCH_SUITES['abyss-duck32'].map((seed) => [seed, TOP_TEAMS_FULL64[seed]]),
      )),
      shardScale: 1,
    }),
  ]),
});

/**
 * The `--band-by-seed` argument for some seeds of a suite entry (`10001=band_a+band_b+band_c+band_d,...`), or ''
 * when the entry has no per-seed lineups.
 */
export function bandBySeedArg(entry, seeds) {
  if (!entry?.bandBySeed) return '';
  return seeds.map((seed) => {
    const lineup = entry.bandBySeed[seed];
    if (!lineup) throw new Error(`bandBySeedArg: suite "${entry.id}" has no lineup for seed ${seed}`);
    return `${seed}=${lineup.join('+')}`;
  }).join(',');
}

/** Parse a `--band-by-seed` string into Map(seed -> [band ids in seat order]); unknown band ids throw. */
export function parseBandBySeed(text) {
  const out = new Map();
  for (const part of String(text).split(',')) {
    const m = /^(\d+)=([a-zA-Z0-9_+]+)$/.exec(part.trim());
    if (!m) throw new Error(`--band-by-seed: bad entry "${part}" (want seed=band_a+band_b+...)`);
    const seed = Number(m[1]);
    if (out.has(seed)) throw new Error(`--band-by-seed: seed ${seed} twice`);
    out.set(seed, m[2].split('+').map((id) => checkBandId(id, `--band-by-seed seed ${seed}`)));
  }
  return out;
}

// the pack bands are checked too (all3 and v2): a typo fails when this module loads
for (const [name, pack] of Object.entries(BOTBENCH_SUITE_PACKS)) {
  for (const e of pack) {
    for (const kv of String(e.band || '').split(',').filter(Boolean)) checkBandId(kv.split(':').pop().trim(), `pack ${name}/${e.id}`);
    for (const [seed, lineup] of Object.entries(e.bandBySeed || {})) lineup.forEach((id) => checkBandId(id, `pack ${name}/${e.id} seed ${seed}`));
  }
}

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
 * Resolve a named multi-suite CI pack (`all3`, `v2`, `v2-smoke`).
 */
export function resolveSuitePack(packName) {
  const key = String(packName || '').trim();
  if (!key || !Object.hasOwn(BOTBENCH_SUITE_PACKS, key)) {
    throw new Error(`resolveSuitePack: unknown suite pack "${key}"`);
  }
  return [...BOTBENCH_SUITE_PACKS[key]];
}
