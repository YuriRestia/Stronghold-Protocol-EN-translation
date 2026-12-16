import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candidateScenario, summarize } from '../tools/board-bench.mjs';
import { templatesOf, load, fightBoard } from '../tools/board-fight.mjs';
import { parseScenario } from '../tools/scenario.mjs';

test('a board-bench candidate is a valid scenario: pinned layout and boss, all Alliances capped, the board gifted and held', () => {
  const sc = candidateScenario({ stage: 'act1autochess_m03', boss: 'boss_5', round: 14 }, { name: 'a', board: [{ chess: 'chess_char_2_02_a', row: 9, col: 3 }] });
  const p = parseScenario(sc);
  assert.equal(p.stage, 'act1autochess_m03');
  assert.equal(p.boss, 'boss_5');
  assert.equal(p.jump.round, 14);
  assert.ok(p.gifts.some((g) => g.kind === 'layers' && g.id === '*' && g.count === 999));
  assert.ok(p.gifts.some((g) => g.kind === 'board' && g.hold === true));
  assert.ok(!candidateScenario({ stage: 's', boss: 'b', round: 14 }, { name: 'none' }).gifts.some((g) => g.board));
});

test('summarize counts wins and the LP left after the last round', () => {
  const rec = (victory, lp) => ({ victory, rounds: [{ round: 14, players: { ai_0: { lp } } }] });
  const s = summarize([rec(true, 30), rec(false, 0)]);
  assert.deepEqual([s.n, s.wins, s.winRate, s.lpLeft], [2, 1, 0.5, 15]);
});

test('templatesOf filters by ABYSS difficulty by default so mixed record folders do not pick NORMAL templates', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-bf-tpl-'));
  try {
    const mk = (difficulty, modeId) => zlib.gzipSync(JSON.stringify({
      mode: 'solo', difficulty, battles: [{ kind: 'boss', spec: { round: 14, stageId: 'act1autochess_m03', bossId: 'boss_5', modeId } }],
    }));
    fs.writeFileSync(path.join(dir, 'a-normal.json.gz'), mk('NORMAL', 'mode_single_normal'));
    fs.writeFileSync(path.join(dir, 'b-abyss.json.gz'), mk('ABYSS', 'mode_single_abyss'));
    const abyss = templatesOf(dir);
    assert.equal(abyss.get('act1autochess_m03|boss_5')?.modeId, 'mode_single_abyss');
    const any = templatesOf(dir, { difficulty: null });
    assert.equal(any.get('act1autochess_m03|boss_5')?.modeId, 'mode_single_normal');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fightBoard recounts active Alliances from candidate units even when layers is null', async () => {
  const L = await load();
  const gd = new L.GameData(L.raw, 'mode_single_abyss');
  const stageId = Object.keys(L.raw.stages)[0];
  const bossId = Object.keys(L.raw.bosses)[0];
  const emptyBonds = Object.fromEntries(gd.bondIds.map((b) => [b, { count: 0, active: false, tier: 0, layers: 20 }]));
  // Give the template a bogus active Alliance that the candidate unit does NOT belong to
  const unitId = 'chess_char_1_11_a';
  const unitBonds = gd.chess(unitId).bonds;
  const foreignBond = gd.bondIds.find((b) => !unitBonds.includes(b) && !gd.modeInactiveBonds.has(b));
  const tplBonds = { ...emptyBonds, [foreignBond]: { count: 6, active: true, tier: 2, layers: 50 } };
  const tpl = {
    key: `${stageId}|${bossId}`,
    modeId: 'mode_single_abyss',
    lobbyRules: {},
    spec: {
      seed: 1,
      round: 14,
      modeId: 'mode_single_abyss',
      stageId,
      bossId,
      boss: { poolMax: 100000 },
      players: [{ playerId: 'ai_0', name: 'AI', bonds: tplBonds, units: [] }],
      enemies: [],
    },
  };
  const r = fightBoard(L, tpl, [{ uid: 1, chessId: unitId, row: 9, col: 3, dir: 'RIGHT', items: [] }], { layers: null });
  assert.equal(r.bonds[foreignBond]?.active, false, 'template bot active bond must not leak onto candidate units');
  assert.equal(r.bonds[foreignBond]?.layers, 50, 'template stacks are preserved when stacks is omitted');
  assert.equal(r.bonds[unitBonds[0]]?.count, 1, 'candidate unit own bond is counted');
});
