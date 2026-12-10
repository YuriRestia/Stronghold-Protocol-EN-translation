// test/ui/perma-bonds.test.js — (Fish Edition, #81) permanently gifted Alliances (Viviana V, Kal'tsit Esperanta Z)
// render as Perma (永久) with .is-perma / .dbond__perma / .bpop__perma instead of Iso (同构 / 变形同构体).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setLang, setMessages } from '../../shared/i18n.js';
import { GEO } from '../../shared/constants.js';
import { bondMembers } from '../../public/js/ui/gameLogic.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const load = (f) => JSON.parse(readFileSync(path.join(ROOT, 'data', f), 'utf8'));
const enPack = JSON.parse(readFileSync(path.join(ROOT, 'public/i18n/en.json'), 'utf8'));
setMessages('en', enPack);
const chess = load('chess.json');
const items = load('items.json');
const bonds = load('bonds.json');
const backups = load('backups.json');
const getChess = (id) => chess[id] || null;
const getItem = (id) => items[id] || null;

const ISO = 'chess_item_6_09_e_a';    // 变形同构体
const HAMMER = 'chess_item_1_01_e_a'; // 维式重锤 → 维多利亚
const SHIELD = 'chess_item_1_02_e_a'; // 坚守盾牌 → 坚守
const MLYNAR = 'chess_char_5_19_a';   // 玛恩纳 (卡西米尔), gifted 坚守 by Viviana V
const T6A = 'chess_char_6_diy1_a';
const KALTS2_PICK = { charId: 'char_1052_kalts2', skillIndex: 2, uniEquipId: 'uniequip_fishz_kalts2' };

globalThis.fetch = async (url) => {
  const s = String(url);
  const file = s.split('/').pop().split('?')[0];
  const full = s.includes('/i18n/')
    ? path.join(ROOT, 'public/i18n', file)
    : path.join(ROOT, 'data', file);
  try {
    const parsed = JSON.parse(readFileSync(full, 'utf8'));
    return { ok: true, status: 200, json: async () => parsed };
  } catch {
    return { ok: false, status: 404, json: async () => ({}) };
  }
};

const { data } = await import('../../public/js/data.js');
await data.loadAll('bonds', 'chess', 'items', 'assets', 'garrisons', 'backups');
const { BondPopup } = await import('../../public/js/ui/bondStrip.js');
const { BondChips, ChessDetail, resolveDetail } = await import('../../public/js/ui/detailPanel.js');
const { diyGetter, diyRecordFor } = await import('../../public/js/ui/gameLogic.js');

function* walk(v) {
  if (Array.isArray(v)) { for (const x of v) yield* walk(x); return; }
  if (!v || typeof v !== 'object') return;
  yield v;
  yield* walk(v.props?.children);
}
const hasClass = (v, c) => typeof v?.props?.class === 'string' && v.props.class.split(/\s+/).includes(c);
const textOf = (v) => {
  if (v == null || typeof v === 'boolean') return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) return v.map(textOf).join('');
  return textOf(v.props?.children);
};

let uid = 0;
const itemPiece = (id) => ({ uid: ++uid, id });
const piece = (id, its = [], extra = {}) => ({
  uid: ++uid, kind: 'chess', id, golden: !!chess[id]?.isGolden, tier: chess[id]?.tier ?? 1,
  items: its.map(itemPiece), ...extra,
});
function privWith({ board = [], hand = [], diy = {} } = {}) {
  const h = new Array(GEO.HAND_SIZE).fill(null);
  hand.forEach((p, i) => { h[i] = p; });
  return { playerId: 'p1', diy, diyBanned: [], loadout: {}, standIns: [], board, hand: h, temp: new Array(GEO.TEMP_SIZE).fill(null) };
}

describe('#81: permanently gifted Alliances show Perma instead of Iso', () => {
  test('ChessDetail & BondChips mark piece.grantedBonds as Perma (distinct from Isomorph-granted Iso)', async () => {
    await setLang('en');
    try {
      const mlynar = { ...piece(MLYNAR, [ISO, HAMMER], { grantedBonds: ['steadShip'] }), row: 9, col: 4 };
      const priv = privWith({ board: [mlynar] });
      const pieces = new Map([[mlynar.uid, { piece: mlynar }]]);
      const d = resolveDetail({ kind: 'piece', uid: mlynar.uid }, pieces, { priv, backups });
      const mine = [
        { bondId: 'kazimierzShip', count: 2, active: true, tier: 1, layers: 0, thresholds: [2, 4] },
        { bondId: 'steadShip', count: 2, active: false, tier: 0, layers: 0, thresholds: [3, 6] },
        { bondId: 'victoriaShip', count: 1, active: false, tier: 0, layers: 0, thresholds: [3, 6] },
      ];
      const blocks = ChessDetail({ chess: d.chess, piece: d.piece, editable: false, bonds: mine, loadout: null, onBond() {} });
      const chipsNode = [...walk(blocks)].find((x) => x.type === BondChips);
      assert.deepEqual(chipsNode.props.perma, ['steadShip']);
      assert.deepEqual(chipsNode.props.granted, ['victoriaShip']);
      const rendered = BondChips(chipsNode.props);
      const chips = [...walk(rendered)].filter((x) => hasClass(x, 'dbond'));
      const kaz = chips.find((x) => x.props['data-bond'] === 'kazimierzShip');
      const stead = chips.find((x) => x.props['data-bond'] === 'steadShip');
      const vic = chips.find((x) => x.props['data-bond'] === 'victoriaShip');

      assert.ok(!hasClass(kaz, 'is-perma') && !hasClass(kaz, 'is-granted'), 'native bond has neither tag');
      assert.ok(hasClass(stead, 'is-perma') && !hasClass(stead, 'is-granted'), 'permanent bond uses is-perma, not is-granted');
      assert.equal(stead.props['data-perma'], '1');
      assert.equal(stead.props['data-granted'], null);
      assert.match(stead.props.title, /\(Permanently granted by Viviana's Mod V\)/);
      assert.equal(textOf([...walk(stead)].find((x) => hasClass(x, 'dbond__perma'))), 'Perma');
      assert.equal([...walk(stead)].some((x) => hasClass(x, 'dbond__iso')), false);

      assert.ok(hasClass(vic, 'is-granted') && !hasClass(vic, 'is-perma'), 'Isomorph bond still uses is-granted / Iso');
      assert.equal(textOf([...walk(vic)].find((x) => hasClass(x, 'dbond__iso'))), 'Iso');

      // Overlap case: permanent bond + matching Isomorph pair stays Perma, not Iso
      const both = { ...piece(MLYNAR, [ISO, SHIELD], { grantedBonds: ['steadShip'] }), row: 9, col: 5 };
      const bothChips = [...walk(BondChips([...walk(ChessDetail({ chess: chess[MLYNAR], piece: both, editable: false, bonds: mine, loadout: null }))].find((x) => x.type === BondChips).props))].filter((x) => hasClass(x, 'dbond'));
      const overlap = bothChips.find((x) => x.props['data-bond'] === 'steadShip');
      assert.ok(hasClass(overlap, 'is-perma') && !hasClass(overlap, 'is-granted'));
      assert.equal(textOf([...walk(overlap)].find((x) => hasClass(x, 'dbond__perma'))), 'Perma');
    } finally {
      await setLang('zh');
    }
  });

  test('BondPopup & bondMembers show Perma badge for Viviana V and Kal\'tsit Esperanta Z and forward grantedBonds on click', async () => {
    await setLang('en');
    try {
      const mlynar = { ...piece(MLYNAR, [], { grantedBonds: ['steadShip'] }), row: 9, col: 4 };
      const priv = privWith({ board: [mlynar] });
      const rows = bondMembers(bonds.steadShip, priv, [], getChess, getItem);
      const r = rows.find((x) => x.id === MLYNAR);
      assert.ok(r && r.perma === true && !r.granted && r.onBoard);
      assert.deepEqual(r.grantedBonds, ['steadShip']);

      const calls = [];
      const pop = BondPopup({
        bondId: 'steadShip',
        entry: { bondId: 'steadShip', count: 1, active: false, tier: 0, layers: 0, thresholds: [3, 6], countsHand: false },
        priv,
        onClose() {},
        onMember: (...a) => calls.push(a),
      });
      const btn = [...walk(pop)].find((x) => hasClass(x, 'bpop__member') && hasClass(x, 'is-perma'));
      assert.ok(btn, 'Perma member rendered in popup');
      assert.equal(btn.props['data-perma'], '1');
      assert.equal(btn.props['data-granted'], null);
      assert.match(btn.props.title, /\(Permanently granted membership in this Alliance by Viviana's Mod V\)/);
      assert.equal(textOf([...walk(btn)].find((x) => hasClass(x, 'bpop__perma'))), 'Perma');
      assert.equal([...walk(btn)].some((x) => hasClass(x, 'bpop__iso')), false);

      btn.props.onClick();
      assert.deepEqual(calls, [[MLYNAR, null, null, null, ['steadShip']]]);
      const d = resolveDetail({ kind: 'chess', id: MLYNAR, owner: 'p1', grantedBonds: ['steadShip'] }, new Map(), { priv, backups });
      assert.deepEqual(d.unitGrantedBonds, ['steadShip']);

      // Kal'tsit Esperanta Z (DIY slot) with grantedBonds = ['victoriaShip']
      const kaltsPiece = { ...piece(T6A, [], { grantedBonds: ['victoriaShip'] }), row: 9, col: 5 };
      const privDiy = privWith({ board: [kaltsPiece], diy: { [T6A]: KALTS2_PICK } });
      const dd = { chess, backups };
      const getDiyChess = diyGetter(getChess, privDiy, dd);
      const pieceRec = (p) => (p?.diy ? diyRecordFor(getChess(p.id), p.diy, dd) : null) || getDiyChess(p.id);
      const vicRows = bondMembers(bonds.victoriaShip, privDiy, [], getDiyChess, getItem, pieceRec);
      const kr = vicRows.find((x) => x.id === T6A);
      assert.ok(kr && kr.perma === true && kr.rec?.charId === 'char_1052_kalts2');
      assert.equal(kr.name, backups.units.char_1052_kalts2.name);

      const dKalts = resolveDetail({ kind: 'piece', uid: kaltsPiece.uid }, new Map([[kaltsPiece.uid, { piece: kaltsPiece }]]), { priv: privDiy, backups });
      const kBlocks = ChessDetail({ chess: dKalts.chess, piece: dKalts.piece, diy: dKalts.diy, editable: false, bonds: [{ bondId: 'victoriaShip', count: 1, active: false, tier: 0, thresholds: [3, 6] }], loadout: null });
      const kChips = BondChips([...walk(kBlocks)].find((x) => x.type === BondChips).props);
      const kVic = [...walk(kChips)].find((x) => hasClass(x, 'dbond') && x.props['data-bond'] === 'victoriaShip');
      assert.ok(kVic && hasClass(kVic, 'is-perma') && !hasClass(kVic, 'is-granted'));
      assert.match(kVic.props.title, /\(Permanently granted by Kal'tsit Esperanta's Mod Z\)/);
      assert.equal(textOf([...walk(kVic)].find((x) => hasClass(x, 'dbond__perma'))), 'Perma');

      const vicPop = BondPopup({
        bondId: 'victoriaShip',
        entry: { bondId: 'victoriaShip', count: 1, active: false, tier: 0, layers: 0, thresholds: [3, 6], countsHand: false },
        priv: privDiy,
        chess: getDiyChess,
        onClose() {},
      });
      const kBtn = [...walk(vicPop)].find((x) => hasClass(x, 'bpop__member') && hasClass(x, 'is-perma'));
      assert.ok(kBtn);
      assert.match(kBtn.props.title, /\(Permanently granted membership in this Alliance by Kal'tsit Esperanta's Mod Z\)/);
    } finally {
      await setLang('zh');
    }
  });
});
