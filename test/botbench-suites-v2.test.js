import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  BOTBENCH_SUITE_PACKS,
  TOP_TEAM_LINEUPS,
  bandBySeedArg,
  parseBandBySeed,
  resolveSeedList,
  resolveSuitePack,
} from '../tools/botbench-suites.mjs';
import { renderTopTeams, topTeamsBreakdown } from '../tools/botbench-earlymid.mjs';

test('v2 pack: ownpicks, topteams and duck32; all3 stays as it was', () => {
  assert.deepEqual(resolveSuitePack('v2').map((e) => e.id), ['ownpicks', 'topteams', 'duck32']);
  assert.deepEqual(resolveSuitePack('all3').map((e) => e.id), ['notouch', 'duck32', '1touch']);
  const all3 = BOTBENCH_SUITE_PACKS.all3;
  const v2 = BOTBENCH_SUITE_PACKS.v2;
  // ownpicks = the old 1touch: same seeds, no forced band
  assert.deepEqual(v2[0].seedSuite, all3[2].seedSuite);
  assert.equal(v2[0].band, '');
  assert.deepEqual(v2[2], all3[1]);
});

test('v2-smoke pack: ownpicks 32 and topteams 32 on abyss-duck32 match v2 lineups exactly', () => {
  const smoke = resolveSuitePack('v2-smoke');
  const v2Top = resolveSuitePack('v2').find((e) => e.id === 'topteams');
  assert.deepEqual(smoke.map((e) => e.id), ['ownpicks', 'topteams']);
  const duck32 = resolveSeedList('abyss-duck32');
  assert.equal(duck32.length, 32);
  assert.equal(smoke[0].seedSuite, 'abyss-duck32');
  assert.equal(smoke[0].band, '');
  assert.equal(smoke[1].seedSuite, 'abyss-duck32');
  assert.deepEqual(
    Object.keys(smoke[1].bandBySeed).map(Number).sort((a, b) => a - b),
    [...duck32].sort((a, b) => a - b),
  );
  duck32.forEach((seed) => {
    const lineup = smoke[1].bandBySeed[seed];
    assert.equal(lineup.length, 4);
    assert.equal(new Set(lineup).size, 4);
    assert.equal(lineup, v2Top.bandBySeed[seed], `seed ${seed} matches v2 topteams lineup`);
  });
});

test('topteams: 64 seeds, each with a valid 4-band lineup, cycling the 43 lineups in a fixed order', () => {
  assert.equal(TOP_TEAM_LINEUPS.length, 43);
  assert.equal(new Set(TOP_TEAM_LINEUPS.map((l) => l.join('+'))).size, 42);
  const entry = resolveSuitePack('v2').find((e) => e.id === 'topteams');
  const seeds = resolveSeedList(entry.seedSuite);
  assert.equal(seeds.length, 64);
  assert.deepEqual(Object.keys(entry.bandBySeed).map(Number).sort((a, b) => a - b), [...seeds].sort((a, b) => a - b));
  seeds.forEach((seed, k) => {
    const lineup = entry.bandBySeed[seed];
    assert.equal(lineup.length, 4);
    assert.equal(new Set(lineup).size, 4, `seed ${seed}: four different bands`);
    assert.equal(lineup, TOP_TEAM_LINEUPS[k % 43], `seed ${seed} plays lineup ${k % 43}`);
  });
  // 21 lineups appear twice, 22 once
  const uses = new Map();
  for (const seed of seeds) uses.set(entry.bandBySeed[seed], (uses.get(entry.bandBySeed[seed]) || 0) + 1);
  assert.equal([...uses.values()].filter((n) => n === 2).length, 21);
  assert.equal([...uses.values()].filter((n) => n === 1).length, 22);
});

test('--band-by-seed text: shard chunks round-trip and a typo fails loudly', () => {
  const entry = resolveSuitePack('v2').find((e) => e.id === 'topteams');
  const chunk = resolveSeedList(entry.seedSuite).slice(0, 3);
  const arg = bandBySeedArg(entry, chunk);
  assert.equal(arg, bandBySeedArg(entry, chunk), 'deterministic');
  const parsed = parseBandBySeed(arg);
  assert.deepEqual([...parsed.keys()], chunk);
  assert.deepEqual(parsed.get(chunk[0]), [...TOP_TEAM_LINEUPS[0]]);
  assert.equal(bandBySeedArg(resolveSuitePack('v2')[0], chunk), '');
  assert.throws(() => parseBandBySeed('10001=band_lisa+band_typo+band_cannot+band_justin'), /unknown band/);
  assert.throws(() => parseBandBySeed('10001=band_lisa,10001=band_cannot'), /twice/);
  assert.throws(() => bandBySeedArg(entry, [1]), /no lineup/);
});

const row = (seed, bands, lpAt10, victory, extra = {}) => ({
  seed,
  victory,
  players: bands.map((band, i) => ({ pid: `ai_${i}`, band })),
  rounds: lpAt10 ? [{ round: 10, players: Object.fromEntries(lpAt10.map(([lp, alive], i) => [`ai_${i}`, { lp, alive }])) }] : [],
  ...extra,
});

test('topteams summary: per strategy table and the Touch line, truncated runs included', () => {
  const rows = [
    row(1, ['band_amedic', 'band_lisa', 'band_cannot', 'band_justin'], [[10, true], [20, true], [0, false], [30, true]], true),
    row(2, ['band_lisa', 'band_cannot', 'band_justin', 'band_mlyss'], [[20, true], [20, true], [20, true], [20, true]], false),
    row(3, ['band_lisa', 'band_cannot', 'band_justin', 'band_mlyss'], null, false, { stoppedAfter: 5 }),
  ];
  const { bands, touch } = topTeamsBreakdown(rows);
  assert.equal(bands.get('band_lisa').seats, 3);
  assert.equal(bands.get('band_lisa').teams, 3);
  assert.equal(bands.get('band_lisa').faN, 2, 'the truncated match has no win');
  assert.equal(touch.with.teams, 1);
  assert.equal(touch.without.teams, 2);
  const md = renderTopTeams([{ suite: 'topteams', bots: [{ bot: 'prts', rows }] }], { band_lisa: 'Suzuran', band_amedic: 'Touch' }).join('\n');
  assert.match(md, /\| band_lisa \(Suzuran\) \| 3 \| n\/a \| 20\.0 \| 100\.0% \| 1\/2 \(50\.0%\) \|/);
  assert.match(md, /\| band_cannot \| 3 \| n\/a \| 10\.0 \| 50\.0% \| 1\/2 \(50\.0%\) \|/);
  // the role each strategy's seats played: the designated role of the first recorded round (botbench rows `role`)
  const withRoles = [
    row(4, ['band_lisa', 'band_cannot', 'band_justin', 'band_mlyss'], null, false, {
      rounds: [
        { round: 1, players: { ai_0: { lp: 20, alive: true, role: 'hyper' }, ai_1: { lp: 27, alive: true, role: 'anchor' } } },
        { round: 2, players: { ai_0: { lp: 20, alive: true, role: 'anchor' }, ai_2: { lp: 23, alive: true, role: 'hyper' } } },
      ],
    }),
  ];
  const byRole = topTeamsBreakdown(withRoles).bands;
  assert.equal(byRole.get('band_lisa').hyper, 1, 'the first recorded round counts');
  assert.equal(byRole.get('band_cannot').roleN, 1);
  assert.equal(byRole.get('band_cannot').hyper, 0);
  assert.equal(byRole.get('band_justin').hyper, 1);
  assert.equal(byRole.get('band_mlyss').roleN, 0);
  const md2 = renderTopTeams([{ suite: 'topteams', bots: [{ bot: 'prts', rows: withRoles }] }]).join('\n');
  assert.match(md2, /\| band_lisa \| 1 \| 1\/1 \(100\.0%\) \|/);
  assert.match(md2, /\| band_mlyss \| 1 \| n\/a \|/);
  assert.match(md, /With band_amedic \(Touch\): teams 1,/);
  assert.match(md, /stopped after round 5/);
  assert.deepEqual(renderTopTeams([{ suite: 'duck32', bots: [] }]), []);
  assert.doesNotThrow(() => renderTopTeams([{ suite: 'topteams', bots: [{ bot: 'x', rows: [] }] }]));
});
