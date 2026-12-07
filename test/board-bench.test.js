import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candidateScenario, summarize } from '../tools/board-bench.mjs';
import { parseScenario } from '../tools/scenario.mjs';

test('a board-bench candidate is a valid scenario: pinned layout and boss, all Alliances capped, the board gifted', () => {
  const sc = candidateScenario({ stage: 'act1autochess_m03', boss: 'boss_5', round: 14 }, { name: 'a', board: [{ chess: 'chess_char_2_02_a', row: 9, col: 3 }] });
  const p = parseScenario(sc);
  assert.equal(p.stage, 'act1autochess_m03');
  assert.equal(p.boss, 'boss_5');
  assert.equal(p.jump.round, 14);
  assert.ok(p.gifts.some((g) => g.kind === 'layers' && g.id === '*' && g.count === 999));
  assert.ok(p.gifts.some((g) => g.kind === 'board'));
  assert.ok(!candidateScenario({ stage: 's', boss: 'b', round: 14 }, { name: 'none' }).gifts.some((g) => g.board));
});

test('summarize counts wins and the LP left after the last round', () => {
  const rec = (victory, lp) => ({ victory, rounds: [{ round: 14, players: { ai_0: { lp } } }] });
  const s = summarize([rec(true, 30), rec(false, 0)]);
  assert.deepEqual([s.n, s.wins, s.winRate, s.lpLeft], [2, 1, 0.5, 15]);
});
