#!/usr/bin/env node
// (fork) rlbot #197: generates & validates all 51 curated rare-state gift scenarios (15 named + 36 crossover matrix).
//   node tools/ml/build-gift-scenarios.mjs

import fs from 'node:fs';
import path from 'node:path';
import { getData } from '../../server/data.js';
import { GameData } from '../../server/match/gamedata.js';
import { DIY_CHOICES } from '../../server/match/botTacticsDiy.js';
import { diyRecord } from '../../shared/diy.js';
import { parseScenario } from '../scenario.mjs';

const QUIET = { warn() {}, error() {}, info() {} };
const raw = getData({ log: QUIET });
const gd = new GameData(raw);

const outDir = path.resolve('tools/ml/scenarios/curated');
fs.mkdirSync(outDir, { recursive: true });

const diyEntry = (key) => ({ tier: 5, index: 0, ...DIY_CHOICES[key] });

const named = [
  {
    id: 'yan-investor',
    gifts: [
      { round: 8, layers: 'investShip', count: 100 },
      { round: 8, chess: 'chess_char_5_17_a' },
      { round: 8, chess: 'chess_char_5_14_a' },
      { round: 8, chess: 'chess_char_3_04_a' },
      { round: 8, chess: 'chess_char_2_04_a' },
      { round: 8, chess: 'chess_char_5_12_a' },
    ],
  },
  {
    id: 'siracusa-marvel',
    gifts: [
      { round: 8, layers: 'miraShip', count: 200 },
      { round: 8, chess: 'chess_char_3_19_a' },
      { round: 8, chess: 'chess_char_4_26_a' },
      { round: 8, chess: 'chess_char_5_20_a' },
      { round: 8, chess: 'chess_char_5_10_a' },
    ],
  },
  {
    id: 'laterano-executor2',
    gifts: [
      { round: 8, layers: 'lateranoShip', count: 100 },
      { round: 8, chess: 'chess_char_4_02_a' },
      { round: 8, chess: 'chess_char_1_01_a' },
      { round: 8, chess: 'chess_char_5_01_a' },
      { round: 8, chess: 'chess_char_4_04_a' },
    ],
  },
  {
    id: 'ascalon-kjerag',
    diy: [diyEntry('ascalon')],
    gifts: [
      { round: 7, chess: 'chess_char_3_14_a' },
      { round: 7, chess: 'chess_char_4_22_a' },
      { round: 7, diy: 0 },
      { round: 7, item: 'chess_item_5_02_e_a' },
      { round: 7, item: 'chess_item_6_09_e_a' },
    ],
  },
  {
    id: 'degenbrecher-raid',
    gifts: [
      { round: 8, chess: 'chess_char_6_19_a' },
      { round: 8, chess: 'chess_char_5_07_a' },
      { round: 8, item: 'chess_item_3_11_e_a' },
      { round: 8, item: 'chess_item_6_09_e_a' },
    ],
  },
  {
    id: 'clementia-aegir',
    diy: [diyEntry('clementia')],
    gifts: [
      { round: 7, diy: 0 },
      { round: 7, chess: 'chess_char_4_12_a' },
      { round: 7, chess: 'chess_char_3_09_a' },
    ],
  },
  {
    id: 'chen3-yan',
    diy: [diyEntry('chen')],
    gifts: [
      { round: 7, diy: 0 },
      { round: 7, chess: 'chess_char_5_12_a' },
      { round: 7, chess: 'chess_char_6_03_a' },
    ],
  },
  {
    id: 'angelina2-siracusa',
    diy: [diyEntry('angelina2')],
    gifts: [
      { round: 7, diy: 0 },
      { round: 7, chess: 'chess_char_6_18_a' },
      { round: 7, chess: 'chess_char_5_20_a' },
    ],
  },
  {
    id: 'morpheus-victoria',
    diy: [diyEntry('morpheus')],
    gifts: [
      { round: 7, diy: 0 },
      { round: 7, chess: 'chess_char_6_07_a' },
      { round: 7, chess: 'chess_char_5_08_a' },
    ],
  },
  {
    id: 'muelsyse-comm',
    gifts: [
      { round: 8, level: 6 },
      { round: 8, chess: 'chess_char_6_11_a' },
      { round: 8, item: 'chess_item_2_06_e_a' },
    ],
  },
  {
    id: 'muelsyse-dispatch',
    gifts: [
      { round: 8, level: 6 },
      { round: 8, chess: 'chess_char_6_11_a' },
      { round: 8, item: 'chess_item_4_01_e_a' },
    ],
  },
  {
    id: 'muelsyse-mimic',
    gifts: [
      { round: 8, chess: 'chess_char_6_11_a' },
      { round: 8, item: 'chess_item_5_05_e_a' },
    ],
  },
  {
    id: 'muelsyse-packaging',
    gifts: [
      { round: 8, level: 6 },
      { round: 8, chess: 'chess_char_6_11_a' },
      { round: 8, item: 'chess_item_5_07_e_a' },
    ],
  },
  {
    id: 'arcane-999-pramanix2',
    gifts: [
      { round: 9, layers: 'arcaneShip', count: 999 },
      { round: 9, chess: 'chess_char_6_02_a' },
      { round: 9, item: 'chess_item_3_08_e_a' },
      { round: 9, item: 'chess_item_6_09_e_a' },
    ],
  },
  {
    id: 'precision-999-passenger',
    gifts: [
      { round: 9, layers: 'preciShip', count: 999 },
      { round: 9, chess: 'chess_char_6_05_a' },
      { round: 9, item: 'chess_item_3_02_e_a' },
      { round: 9, item: 'chess_item_6_09_e_a' },
    ],
  },
];

const CORE_BONDS = [
  'yanShip', 'sargonShip', 'victoriaShip', 'kjeragShip',
  'lateranoShip', 'egirShip', 'siracusaShip', 'kazimierzShip',
];

const XOVER_OPS = ['sakiko', 'chen', 'clementia', 'angelina2', 'morpheus'];

const bondItemOf = (bondId) => Object.values(raw.items)
  .filter((it) => !it.isGolden && it.giveBondId === bondId)
  .sort((a, b) => (a.tier || 0) - (b.tier || 0))[0]?.id;

const bondMembersOf = (bondId) => Object.values(raw.chess)
  .filter((c) => !c.isGolden && !c.isDiy && c.visible !== false && (c.bonds || []).includes(bondId))
  .sort((a, b) => (a.tier || 0) - (b.tier || 0) || a.chessId.localeCompare(b.chessId))
  .slice(0, 5)
  .map((c) => c.chessId);

const allScenarios = [...named];
for (const op of XOVER_OPS) {
  const rec = diyRecord('chess_char_5_diy1_a', DIY_CHOICES[op], { data: raw });
  const innate = new Set(rec?.bonds || []);
  for (const bondId of CORE_BONDS) {
    if (innate.has(bondId)) continue;
    const bItem = bondItemOf(bondId);
    const members = bondMembersOf(bondId);
    if (!bItem || members.length < 5) throw new Error(`Missing bondItem/members for ${bondId}`);
    allScenarios.push({
      id: `xover-${op}-${bondId}`,
      diy: [diyEntry(op)],
      gifts: [
        { round: 8, diy: 0 },
        { round: 8, item: 'chess_item_6_09_e_a' },
        { round: 8, item: bItem },
        ...members.map((chess) => ({ round: 8, chess })),
        { round: 8, layers: bondId, count: 200 },
      ],
    });
  }
}

const manifest = [];
for (const sc of allScenarios) {
  parseScenario(sc, gd);
  const file = `${sc.id}.json`;
  fs.writeFileSync(path.join(outDir, file), JSON.stringify(sc, null, 2));
  manifest.push({ id: sc.id, file, hasDiy: Array.isArray(sc.diy) && sc.diy.length > 0 });
}

fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify({ count: manifest.length, scenarios: manifest }, null, 2));
console.log(`Generated and validated ${manifest.length} curated gift scenarios -> ${outDir}`);
