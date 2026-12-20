// public/js/replay/recordModel.js — Browser & Node pure replay model for Stronghold Protocol match records.
// Unpacks .json.gz/.json records client-side, indexes rounds/seats/battles, and reconstructs per-step
// m.public / m.private states from either live Browser Worker snapshots or pure .json.gz action logs.

const clone = (v) => (v == null ? v : structuredClone(v));

function isGzipBytes(bytes) {
  return bytes && bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

async function gunzipBytes(bytes) {
  if (typeof DecompressionStream === 'function') {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }
  throw new Error('This browser does not support DecompressionStream("gzip")');
}

async function gzipBytes(bytes) {
  if (typeof CompressionStream === 'function') {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }
  throw new Error('This browser does not support CompressionStream("gzip")');
}

/**
 * Unpack a .json.gz or .json match record (File, Blob, ArrayBuffer, Uint8Array, or string).
 * Returns `{ record, snapshots?, traces?, botIds?, botStrategy? }`.
 * @param {Blob | ArrayBuffer | Uint8Array | string | object} input
 */
export async function unpackRecordFile(input) {
  let parsed;
  if (typeof input === 'string') {
    parsed = JSON.parse(input);
  } else if (input && typeof input === 'object' && !(input instanceof Uint8Array) && !(input instanceof ArrayBuffer) && typeof input.arrayBuffer !== 'function') {
    parsed = input;
  } else {
    const ab = typeof input?.arrayBuffer === 'function'
      ? await input.arrayBuffer()
      : (input instanceof ArrayBuffer ? input : input?.buffer);
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(ab);
    const plain = isGzipBytes(bytes) ? await gunzipBytes(bytes) : bytes;
    const text = new TextDecoder('utf-8').decode(plain);
    parsed = JSON.parse(text);
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('Invalid match record');
  if (parsed.record && typeof parsed.record === 'object') {
    return {
      record: parsed.record,
      snapshots: parsed.snapshots || null,
      traces: Array.isArray(parsed.traces) ? parsed.traces : null,
      botIds: parsed.botIds || parsed.record.botIds || null,
      botStrategy: parsed.botStrategy || parsed.record.botStrategy || null,
    };
  }
  if (!Array.isArray(parsed.seats) || !Array.isArray(parsed.actions)) {
    throw new Error('Not a valid Stronghold Protocol match record');
  }
  return {
    record: parsed,
    snapshots: null,
    traces: null,
    botIds: parsed.botIds || null,
    botStrategy: parsed.botStrategy || null,
  };
}

/**
 * Compress a record (or full replay payload) as a standard .json.gz Blob for 1-click download.
 * @param {object} record
 * @returns {Promise<Blob>}
 */
export async function packRecordGzip(record) {
  const bytes = new TextEncoder().encode(JSON.stringify(record));
  const gz = await gzipBytes(bytes);
  return new Blob([gz], { type: 'application/gzip' });
}

/**
 * (fork) The theater's export: the record with her reasoning (server/match/replayMatchEnv.js createThinker reasoning():
 * per seat and round her notes, layout record and plan card) as `record.reasoning`, which older readers ignore. The
 * record's own fields are untouched; without reasoning the record is exported as it is.
 * @param {object} record @param {object | null} reasoning
 */
export function withReasoning(record, reasoning) {
  return reasoning && Array.isArray(reasoning.rounds) ? { ...record, reasoning } : record;
}

/**
 * The reasoning a loaded record carries, by `${seat}|${round}` → { notes, layout, plan }; null for a record without it
 * (an older export) or one whose reasoning does not read. Only well-formed entries are kept.
 * @param {object} record
 * @returns {null | Map<string, { notes: object[], layout: object | null, plan: object | null }>}
 */
export function readReasoning(record) {
  const rs = record?.reasoning;
  if (!rs || typeof rs !== 'object' || !Array.isArray(rs.rounds)) return null;
  const out = new Map();
  for (const x of rs.rounds) {
    if (!x || !Number.isInteger(x.s) || !Number.isInteger(x.r)) continue;
    out.set(`${x.s}|${x.r}`, {
      notes: Array.isArray(x.notes) ? x.notes.filter((n) => n && typeof n === 'object') : [],
      layout: x.layout && typeof x.layout === 'object' ? x.layout : null,
      plan: x.plan && typeof x.plan === 'object' ? x.plan : null,
    });
  }
  return out.size ? out : null;
}

/**
 * The live theater's run options for re-running a bot-only record (theaterApp.js loadFile → runLiveMatch): its seed and
 * settings, the per-seat bot ids, and (fork) the strategies the run forced (`record.bandSeats`; a seat absent drafted
 * her own pick, so her recorded band is not forced: that would skip her draw). Older records without a rehearsal count
 * get 2.
 * @param {object} rec
 */
export function liveOptsFromRecord(rec) {
  const botStrategySeats = {};
  rec.seats.forEach((s, i) => {
    const id = rec.botIds?.[s.seat];
    if (typeof id === 'string' && id) botStrategySeats[i] = id;
  });
  const lobby = rec.lobbyRules && typeof rec.lobbyRules === 'object' && Object.keys(rec.lobbyRules).length ? rec.lobbyRules : undefined;
  const bandSeats = {};
  for (const [seat, id] of Object.entries(rec.bandSeats && typeof rec.bandSeats === 'object' ? rec.bandSeats : {})) {
    if (/^[0-3]$/.test(seat) && typeof id === 'string' && id) bandSeats[seat] = id;
  }
  return {
    mode: rec.mode === 'solo' ? 'solo' : 'coop',
    players: rec.seats.length,
    difficulty: rec.difficulty || 'ABYSS',
    seed: rec.seed,
    botStrategy: rec.botStrategy,
    botStrategySeats,
    botRehearsal: Number.isInteger(rec.botRehearsal) ? rec.botRehearsal : 2,
    seatStreams: typeof rec.seatStreams === 'boolean' ? rec.seatStreams : rec.actions.some((a) => a && a.a === 'task'),
    rules: lobby,
    bandSeats,
  };
}

function lookupName(data, kind, id) {
  if (!data || !id) return id || '';
  if (typeof data.lookup === 'function') {
    const rec = data.lookup(kind, id);
    return rec?.name || rec?.title || id;
  }
  const map = data[kind];
  if (map instanceof Map) {
    const rec = map.get(id);
    return rec?.name || rec?.title || id;
  }
  if (map && typeof map === 'object') {
    const rec = map[id];
    return rec?.name || rec?.title || id;
  }
  return id;
}

/** Format a single action entry into a readable label + category + shop slot highlight. */
export function describeAction(a, data = null) {
  if (!a || typeof a !== 'object') return { label: 'Action', category: 'other', highlightSlot: null };
  switch (a.a) {
    case 'shop':
      return {
        label: a.after === 'refresh'
          ? `Shop settled (L${a.lvl || '?'})`
          : `Shop rolled (L${a.lvl || '?'})`,
        category: 'shop',
        highlightSlot: null,
      };
    case 'buy':
      return {
        label: `Buy ${lookupName(data, 'chess', a.id) || lookupName(data, 'items', a.id)}${a.price != null ? ` (${a.price}g)` : ''}`,
        category: 'shop',
        highlightSlot: Number.isInteger(a.slot) ? a.slot : null,
      };
    case 'refresh':
      return {
        label: a.free ? 'Free refresh' : `Refresh shop (${a.price ?? 1}g)`,
        category: 'shop',
        highlightSlot: 'refresh',
      };
    case 'freeze':
      return {
        label: a.on ? 'Freeze shop' : 'Unfreeze shop',
        category: 'shop',
        highlightSlot: 'freeze',
      };
    case 'levelUp':
      return {
        label: `Upgrade shop -> L${a.to}${a.price != null ? ` (${a.price}g)` : ''}`,
        category: 'economy',
        highlightSlot: 'levelUp',
      };
    case 'sell':
      return {
        label: `Sell ${lookupName(data, 'chess', a.id)} (+1g)`,
        category: 'economy',
        highlightSlot: null,
      };
    case 'move': {
      const name = lookupName(data, 'chess', a.id) || lookupName(data, 'tokens', a.id);
      if (a.to?.area === 'board') {
        const dir = a.dir ? ` ${a.dir}` : '';
        return { label: `Place ${name} -> (${a.to.row},${a.to.col})${dir}`, category: 'board', highlightSlot: null };
      }
      if (a.to?.area === 'hand') {
        return { label: `Bench ${name} -> slot ${(a.to.idx ?? 0) + 1}`, category: 'board', highlightSlot: null };
      }
      return { label: `Move ${name}`, category: 'board', highlightSlot: null };
    }
    case 'equip':
      return {
        label: `Equip ${lookupName(data, 'items', a.item)} -> ${lookupName(data, 'chess', a.id)}`,
        category: 'item',
        highlightSlot: null,
      };
    case 'unequip':
      return {
        label: `Unequip ${lookupName(data, 'items', a.item)}`,
        category: 'item',
        highlightSlot: null,
      };
    case 'art':
      return {
        label: `Use ${lookupName(data, 'items', a.item)} at (${a.row},${a.col})`,
        category: 'item',
        highlightSlot: null,
      };
    case 'destroy':
      return {
        label: `Destroy piece #${a.uid}`,
        category: 'item',
        highlightSlot: null,
      };
    case 'reward':
      return {
        label: `Pick reward slot ${(a.idx ?? 0) + 1}${a.source ? ` (${a.source})` : ''}`,
        category: 'draft',
        highlightSlot: Number.isInteger(a.idx) ? a.idx : null,
      };
    case 'band':
      return {
        label: `Band: ${lookupName(data, 'bands', a.id)}`,
        category: 'draft',
        highlightSlot: null,
      };
    case 'card':
      return {
        label: `Tactic card: ${lookupName(data, 'choices', a.id) || a.id || `#${(a.idx ?? 0) + 1}`}`,
        category: 'draft',
        highlightSlot: null,
      };
    case 'choice':
      return {
        label: `Choice: ${lookupName(data, 'choices', a.id) || a.id || `#${(a.idx ?? 0) + 1}`}`,
        category: 'draft',
        highlightSlot: null,
      };
    case 'gain':
      return {
        label: `Gain ${lookupName(data, 'chess', a.id) || lookupName(data, 'items', a.id)}${a.src ? ` (${a.src})` : ''}`,
        category: 'gain',
        highlightSlot: null,
      };
    default:
      return { label: String(a.a || 'Step'), category: 'other', highlightSlot: null };
  }
}

function createEmptyPureSeat(seatMeta, seatIndex, record) {
  const playerId = `s${seatIndex}`;
  const isSolo = record.mode === 'solo';
  return {
    playerId,
    seat: seatIndex,
    alive: true,
    lp: 100,
    funds: 0,
    bandId: seatMeta?.band || null,
    ready: false,
    canReady: false,
    personalChoice: null,
    shop: {
      level: 1,
      maxLevel: 6,
      upgradePrice: 5,
      refreshPrice: 1,
      freeRefreshes: 0,
      frozen: false,
      layout: { chess: isSolo ? 3 : 5, item: 1 },
      slots: [],
      rewardOffer: null,
    },
    hand: new Array(10).fill(null),
    temp: [],
    board: [],
    prepMapChars: [],
    deployCap: 10,
    deployCount: 0,
    bonds: [],
    effects: [],
    nextEnemies: [],
    loadout: seatMeta?.setup?.loadout || {},
    ops: seatMeta?.setup?.ops || {},
    standIns: seatMeta?.setup?.notOwned || [],
    diy: seatMeta?.setup?.diy || {},
    diyBanned: [],
    stats: { dmgDealt: 0, kills: 0, leaks: 0, gold: 0, refreshes: 0, merges: 0 },
  };
}

function chessIsToken(id, data) {
  if (!id || !data) return false;
  if (typeof data.lookup === 'function') return !data.lookup('chess', id) && !!data.lookup('tokens', id);
  return !(data.chess?.[id]) && !!(data.tokens?.[id]);
}

function chessIsItem(id, data) {
  if (!id || !data) return false;
  if (typeof data.lookup === 'function') return !data.lookup('chess', id) && !!data.lookup('items', id);
  return !(data.chess?.[id]) && !!(data.items?.[id]);
}

function inferStageFromBattles(record) {
  for (const b of record.battles || []) {
    if (b?.spec?.stageId) return b.spec.stageId;
  }
  return 'act1autochess_m01';
}

function previewEnemiesFromRoundBattles(record, roundNum, seatId) {
  for (const b of record.battles || []) {
    if (b.r !== roundNum || !b.spec) continue;
    const hasSeat = Array.isArray(b.spec.players) && b.spec.players.some((p) => p.playerId === seatId || p.seat === Number(seatId.slice(1)));
    if (!hasSeat) continue;
    const counts = new Map();
    for (const sp of b.spec.spawns || []) {
      const key = sp.enemyKey || sp.id;
      if (!key) continue;
      counts.set(key, (counts.get(key) || 0) + (sp.count || 1));
    }
    return [...counts.entries()].map(([enemyKey, count]) => ({ enemyKey, count }));
  }
  return [];
}

function applyActionToPureSeat(ps, a, data) {
  const findLoc = (uid) => {
    const hIdx = ps.hand.findIndex((p) => p && p.uid === uid);
    if (hIdx >= 0) return { area: 'hand', idx: hIdx, piece: ps.hand[hIdx] };
    const bIdx = ps.board.findIndex((p) => p && p.uid === uid);
    if (bIdx >= 0) return { area: 'board', idx: bIdx, piece: ps.board[bIdx] };
    const tIdx = ps.temp.findIndex((p) => p && p.uid === uid);
    if (tIdx >= 0) return { area: 'temp', idx: tIdx, piece: ps.temp[tIdx] };
    return null;
  };
  const removeLoc = (loc) => {
    if (!loc) return;
    if (loc.area === 'hand') ps.hand[loc.idx] = null;
    else if (loc.area === 'board') ps.board.splice(loc.idx, 1);
    else if (loc.area === 'temp') ps.temp.splice(loc.idx, 1);
  };
  const putHand = (piece) => {
    const empty = ps.hand.findIndex((p) => p == null);
    if (empty >= 0) ps.hand[empty] = piece;
    else ps.temp.push(piece);
  };
  const makePiece = (uid, id, forcedKind = null) => {
    const kind = forcedKind || (chessIsItem(id, data) ? 'item' : chessIsToken(id, data) ? 'token' : 'chess');
    const rec = typeof data?.lookup === 'function' ? data.lookup(kind === 'item' ? 'items' : kind === 'token' ? 'tokens' : 'chess', id) : null;
    return {
      uid,
      kind,
      id,
      golden: !!rec?.isGolden,
      tier: Number.isInteger(rec?.tier) ? rec.tier : null,
      items: kind === 'chess' ? [] : undefined,
      count: kind === 'token' ? 1 : undefined,
      ownerUid: null,
    };
  };

  // Clear consumed board copies when a merge output arrives in `got`
  const resolveGots = (gots, mergeHintUid = null) => {
    if (!Array.isArray(gots) || !gots.length) return;
    for (const g of gots) {
      if (!g || !g.uid) continue;
      if (findLoc(g.uid)) continue;
      const p = makePiece(g.uid, g.id);
      if (p.kind === 'chess' && p.golden && mergeHintUid != null) {
        const bIdx = ps.board.findIndex((x) => x && x.uid === mergeHintUid);
        if (bIdx >= 0) {
          const prev = ps.board[bIdx];
          ps.board[bIdx] = { ...p, row: prev.row, col: prev.col, dir: prev.dir };
          continue;
        }
      }
      putHand(p);
    }
  };

  switch (a.a) {
    case 'band':
      ps.bandId = a.id || ps.bandId;
      break;
    case 'shop':
      ps.shop.level = a.lvl || ps.shop.level;
      ps.shop.slots = (a.ids || []).map((id, idx) => {
        if (!id) return null;
        const kind = chessIsItem(id, data) ? 'item' : 'chess';
        const rec = typeof data?.lookup === 'function' ? data.lookup(kind === 'item' ? 'items' : 'chess', id) : null;
        return { kind, id, price: rec?.price ?? (kind === 'item' ? 2 : rec?.tier || 1), basePrice: rec?.price ?? (rec?.tier || 1), sold: false, frozen: ps.shop.frozen && ps.shop.slots[idx]?.id === id };
      });
      break;
    case 'freeze':
      ps.shop.frozen = !!a.on;
      for (const s of ps.shop.slots) if (s) s.frozen = !!a.on;
      break;
    case 'refresh':
      ps.funds = Math.max(0, ps.funds - (Number(a.price) || 0));
      ps.shop.frozen = false;
      ps.stats.refreshes++;
      break;
    case 'levelUp':
      ps.shop.level = a.to || ps.shop.level + 1;
      ps.funds = Math.max(0, ps.funds - (Number(a.price) || 0));
      break;
    case 'buy':
      ps.funds = Math.max(0, ps.funds - (Number(a.price) || 0));
      if (Number.isInteger(a.slot) && ps.shop.slots[a.slot]) ps.shop.slots[a.slot].sold = true;
      resolveGots(a.got);
      break;
    case 'reward':
      resolveGots(a.got);
      break;
    case 'gain':
      if (a.uid) resolveGots([{ uid: a.uid, id: a.id }]);
      resolveGots(a.got);
      break;
    case 'sell': {
      const loc = findLoc(a.uid);
      if (loc) removeLoc(loc);
      ps.funds += 1;
      resolveGots(a.got);
      break;
    }
    case 'destroy': {
      const loc = findLoc(a.uid);
      if (loc) removeLoc(loc);
      break;
    }
    case 'equip': {
      const itemLoc = findLoc(a.itemUid);
      const targetLoc = findLoc(a.uid);
      const itemPiece = itemLoc ? itemLoc.piece : makePiece(a.itemUid, a.item, 'item');
      if (itemLoc) removeLoc(itemLoc);
      if (targetLoc && targetLoc.piece.kind === 'chess') {
        const items = Array.isArray(targetLoc.piece.items) ? targetLoc.piece.items : (targetLoc.piece.items = []);
        if (a.replace != null) {
          const rIdx = items.findIndex((it) => it.uid === a.replace);
          if (rIdx >= 0) items.splice(rIdx, 1);
        } else if (items.length >= 2) {
          items.shift();
        }
        items.push({ uid: itemPiece.uid, id: itemPiece.id });
      }
      resolveGots(a.got);
      break;
    }
    case 'unequip': {
      for (const list of [ps.hand, ps.board, ps.temp]) {
        for (const u of list) {
          if (!u?.items) continue;
          const idx = u.items.findIndex((it) => it.uid === a.itemUid);
          if (idx >= 0) {
            const [removed] = u.items.splice(idx, 1);
            putHand(makePiece(removed.uid, removed.id, 'item'));
          }
        }
      }
      resolveGots(a.got);
      break;
    }
    case 'move': {
      const loc = findLoc(a.uid);
      const piece = loc ? loc.piece : (a.id ? makePiece(a.uid, a.id) : null);
      if (!piece) break;
      if (a.to?.area === 'board') {
        const occIdx = ps.board.findIndex((p) => p && p.row === a.to.row && p.col === a.to.col);
        const occ = occIdx >= 0 ? ps.board[occIdx] : null;
        if (occ && loc) {
          // Swap
          if (loc.area === 'board') {
            occ.row = loc.piece.row;
            occ.col = loc.piece.col;
          } else if (loc.area === 'hand') {
            const movedBack = { ...occ };
            delete movedBack.row;
            delete movedBack.col;
            delete movedBack.dir;
            ps.hand[loc.idx] = movedBack;
            ps.board.splice(occIdx, 1);
          } else {
            removeLoc(loc);
          }
        } else {
          if (occIdx >= 0) ps.board.splice(occIdx, 1);
          if (loc) removeLoc(loc);
        }
        ps.board.push({ ...piece, row: a.to.row, col: a.to.col, dir: a.dir || piece.dir || 'RIGHT' });
      } else if (a.to?.area === 'hand') {
        const target = ps.hand[a.to.idx];
        if (target && loc?.area === 'board') {
          ps.board[loc.idx] = { ...target, row: loc.piece.row, col: loc.piece.col, dir: loc.piece.dir || 'RIGHT' };
        } else if (target && loc?.area === 'hand') {
          ps.hand[loc.idx] = target;
        } else if (loc) {
          removeLoc(loc);
        }
        const stripped = { ...piece };
        delete stripped.row;
        delete stripped.col;
        delete stripped.dir;
        ps.hand[a.to.idx] = stripped;
      }
      break;
    }
    default:
      resolveGots(a.got);
      break;
  }
  ps.board = ps.board.filter((p) => p != null);
  ps.deployCount = ps.board.filter((p) => p.kind === 'chess').length;
}

/**
 * Sync a pure reconstructed seat against a ground-truth SETTLE roundRow + round BattleSpec when entering round `r`.
 */
function anchorPureSeatAtRoundEnd(ps, roundRowSeat, roundBattles, seatId) {
  if (roundRowSeat) {
    ps.lp = roundRowSeat.lp ?? ps.lp;
    ps.alive = roundRowSeat.alive ?? ps.alive;
    ps.shop.level = roundRowSeat.level ?? ps.shop.level;
    ps.funds = roundRowSeat.funds ?? ps.funds;
    ps.bandId = roundRowSeat.band ?? ps.bandId;
    if (Array.isArray(roundRowSeat.bonds)) {
      ps.bonds = roundRowSeat.bonds.map((b) => ({ ...b, active: true }));
    }
  }
  // If BattleSpec exists for this seat in this round, keep unit positions/items authoritative
  const normalBattle = (roundBattles || []).find((b) => b.kind === 'normal' && b.spec?.players?.some((p) => p.playerId === seatId));
  const playerSpec = normalBattle?.spec?.players?.find((p) => p.playerId === seatId);
  if (playerSpec && Array.isArray(playerSpec.units)) {
    ps.board = playerSpec.units.map((u) => ({
      uid: u.uid,
      kind: u.kind === 'token' ? 'token' : 'chess',
      id: u.chessId || u.id || u.defId,
      row: u.row,
      col: u.col,
      dir: u.dir || 'RIGHT',
      tier: u.tier ?? null,
      golden: !!u.golden,
      items: Array.isArray(u.items) ? u.items.map((it) => ({ uid: it.uid, id: it.id || it.itemId || it })) : [],
      ...(u.skin ? { skin: u.skin } : {}),
    }));
    ps.deployCount = ps.board.filter((p) => p.kind === 'chess').length;
  }
}

/**
 * Build an indexed, scrubbable replay model from a record (+ optional rich worker snapshots & bot traces).
 * @param {{ record: any, snapshots?: any, traces?: any[], data?: any, appVersion?: string | null }} input
 */
export function buildReplayTimeline({ record, snapshots = null, traces = null, data = null, appVersion = null }) {
  if (!record || typeof record !== 'object') throw new Error('buildReplayTimeline: record required');
  const stageId = inferStageFromBattles(record);
  const botIds = record.botIds || {};
  const seats = (record.seats || []).map((s, idx) => {
    const seatId = s.seat || `s${idx}`;
    const seatIndex = Number(String(seatId).replace(/^s/, '')) || idx;
    return {
      seatId,
      seatIndex,
      playerId: seatId,
      name: s.name || `Seat ${seatIndex + 1}`,
      human: !!s.human,
      band: s.band || null,
      roundsPassed: s.roundsPassed ?? 0,
      left: !!s.left,
      title: s.title || null,
      stats: s.stats || null,
      botId: botIds[seatId] || (!s.human ? (record.botStrategy || 'legacy') : null),
      setup: s.setup || null,
    };
  });

  const roundNums = new Set();
  for (const row of record.rounds || []) if (Number.isInteger(row?.r) && row.r >= 1) roundNums.add(row.r);
  for (const a of record.actions || []) if (Number.isInteger(a?.r) && a.r >= 1) roundNums.add(a.r);
  for (const b of record.battles || []) if (Number.isInteger(b?.r) && b.r >= 1) roundNums.add(b.r);
  if (!roundNums.size) roundNums.add(1);
  const sortedRounds = [...roundNums].sort((a, b) => a - b);

  const roundRowMap = new Map();
  for (const row of record.rounds || []) if (Number.isInteger(row?.r)) roundRowMap.set(row.r, row);

  const battlesByRound = new Map();
  for (const b of record.battles || []) {
    if (!Number.isInteger(b?.r)) continue;
    if (!battlesByRound.has(b.r)) battlesByRound.set(b.r, []);
    battlesByRound.get(b.r).push(b);
  }

  // Index optional bot traces by seat+globalActionIndex and also by round+seat
  const tracesByAction = new Map();
  const tracesByRoundSeat = new Map();
  for (const t of traces || []) {
    if (!t || typeof t !== 'object') continue;
    const seatKey = t.seat || 's0';
    const key = `${t.round || 0}:${seatKey}`;
    if (!tracesByRoundSeat.has(key)) tracesByRoundSeat.set(key, []);
    tracesByRoundSeat.get(key).push(t);
    if (Number.isInteger(t.actionIndex)) {
      const actKey = `${seatKey}:${t.actionIndex}`;
      if (!tracesByAction.has(actKey)) tracesByAction.set(actKey, []);
      tracesByAction.get(actKey).push(t);
    }
  }

  const hasRich = !!(snapshots && snapshots.actionSnapshots && snapshots.roundStart);
  const fallbackPrivStates = new Map();
  if (!hasRich) {
    for (const s of seats) fallbackPrivStates.set(s.seatId, createEmptyPureSeat(s, s.seatIndex, record));
  }

  const hydrateRich = (snap, roundNum, seatId) => {
    if (!snap) return null;
    const meta = snapshots.seatMeta?.[seatId] || {};
    const enemies = snapshots.nextEnemiesByRound?.[String(roundNum)]?.[seatId] || [];
    const priv = {
      ...snap.priv,
      nextEnemies: enemies,
      loadout: meta.loadout || {},
      ops: meta.ops || {},
      standIns: meta.standIns || [],
      diy: meta.diy || {},
      diyBanned: meta.diyBanned || [],
    };
    const pub = snap.pub
      ? {
          ...snap.pub,
          players: (snap.pub.players || []).map((p) => ({
            ...p,
            playerId: `s${p.seat}`,
          })),
        }
      : null;
    return { pub, priv };
  };

  // Pre-build global action list with indices
  const indexedActions = (record.actions || []).map((a, idx) => ({ a, idx }));

  const rounds = [];
  for (const r of sortedRounds) {
    const rRow = roundRowMap.get(r) || null;
    const rBattles = battlesByRound.get(r) || [];
    const isBoss = r === record.bossRound;
    const isHidden = r === record.hiddenRound;
    const hasUnite = rBattles.some((b) => b.kind === 'unite');

    // Pure-mode round entry funds heuristic (research: min(3+r, 12) + leftover carry only if band_cannot)
    if (!hasRich && r >= 1) {
      for (const s of seats) {
        const ps = fallbackPrivStates.get(s.seatId);
        if (!ps.alive) continue;
        ps.funds = ps.bandId === 'band_cannot' ? ps.funds + Math.min(3 + r, 12) : Math.min(3 + r, 12);
        ps.nextEnemies = previewEnemiesFromRoundBattles(record, r, s.seatId);
      }
    }

    const seatSummary = {};
    for (const s of seats) {
      const sr = rRow?.seats?.[s.seatId] || null;
      const normalOut = rBattles.find((b) => b.kind === 'normal' && b.out?.[s.seatId])?.out?.[s.seatId] || null;
      seatSummary[s.seatId] = {
        lp: sr?.lp ?? null,
        alive: sr?.alive ?? true,
        level: sr?.level ?? null,
        funds: sr?.funds ?? null,
        deployed: sr?.deployed ?? null,
        value: sr?.value ?? null,
        elites: sr?.elites ?? null,
        items: sr?.items ?? null,
        units: sr?.units || [],
        bonds: sr?.bonds || [],
        layers: sr?.layers || {},
        band: sr?.band ?? s.band ?? null,
        leaks: normalOut?.leaks ?? null,
        killed: normalOut?.killed ?? null,
        total: normalOut?.total ?? null,
        perfect: normalOut?.perfect ?? null,
      };
    }

    const prepBySeat = {};
    const tracesBySeat = {};
    for (const s of seats) {
      const seatId = s.seatId;
      const seatActs = indexedActions.filter((item) => item.a.r === r && item.a.s === seatId);
      const steps = [];
      const roundSeatTraces = r === 1
        ? [...(tracesByRoundSeat.get(`0:${seatId}`) || []), ...(tracesByRoundSeat.get(`1:${seatId}`) || [])]
        : (tracesByRoundSeat.get(`${r}:${seatId}`) || []).slice();
      tracesBySeat[seatId] = roundSeatTraces;
      const latestTraceBefore = (actionIdx) => {
        let best = null;
        for (const t of roundSeatTraces) {
          if (t.actionIndex <= actionIdx + 1) best = t;
        }
        return best;
      };

      // Step 0: prep start
      let pureBaseline = null;
      if (!hasRich) {
        pureBaseline = clone(fallbackPrivStates.get(seatId));
      }
      steps.push({
        stepIndex: 0,
        globalActionIndex: null,
        action: { a: 'prepStart', r, s: seatId },
        label: `Round ${r} prep start`,
        category: 'start',
        highlightSlot: null,
        trace: roundSeatTraces[0] || null,
        getState: () => {
          if (hasRich) {
            const rs = snapshots.roundStart?.[String(r)];
            const sSnap = rs?.seats?.[seatId];
            if (sSnap) return hydrateRich({ priv: sSnap, pub: rs.pub }, r, seatId);
          }
          return {
            pub: {
              phase: isBoss ? 'PREP' : 'PREP',
              round: r,
              lastRound: record.bossRound || 14,
              stageId,
              teamLp: rRow?.teamLp ?? null,
              players: seats.map((st) => ({
                playerId: st.seatId,
                seat: st.seatIndex,
                name: st.name,
                alive: true,
                lp: pureBaseline?.lp ?? 100,
                bandId: st.band,
              })),
            },
            priv: clone(pureBaseline),
          };
        },
      });

      let curPure = pureBaseline ? clone(pureBaseline) : null;
      seatActs.forEach(({ a, idx }, i) => {
        const desc = describeAction(a, data);
        let frozenSnap = null;
        if (!hasRich) {
          applyActionToPureSeat(curPure, a, data);
          frozenSnap = clone(curPure);
        }
        const actTraces = tracesByAction.get(`${seatId}:${idx}`);
        const trace = actTraces?.slice(-1)[0] || latestTraceBefore(idx);
        steps.push({
          stepIndex: i + 1,
          globalActionIndex: idx,
          action: a,
          label: desc.label,
          category: desc.category,
          highlightSlot: desc.highlightSlot,
          trace,
          getState: () => {
            if (hasRich) {
              const hit = snapshots.actionSnapshots?.[idx];
              if (hit) return hydrateRich(hit, r, seatId);
            }
            return {
              pub: {
                phase: 'PREP',
                round: r,
                lastRound: record.bossRound || 14,
                stageId,
                teamLp: rRow?.teamLp ?? null,
                players: seats.map((st) => ({
                  playerId: st.seatId,
                  seat: st.seatIndex,
                  name: st.name,
                  alive: seatSummary[st.seatId]?.alive ?? true,
                  lp: seatSummary[st.seatId]?.lp ?? 100,
                  bandId: seatSummary[st.seatId]?.band ?? st.band,
                })),
              },
              priv: clone(frozenSnap),
            };
          },
        });
      });

      if (!hasRich && curPure) {
        anchorPureSeatAtRoundEnd(curPure, rRow?.seats?.[seatId], rBattles, seatId);
        fallbackPrivStates.set(seatId, curPure);
      }

      prepBySeat[seatId] = steps;
    }

    const battleForSeat = (seatId) => {
      const seatIndex = Number(String(seatId).replace(/^s/, ''));
      const normal = rBattles.find((b) => b.kind === 'normal' && b.spec?.players?.some((p) => p.playerId === seatId || p.seat === seatIndex));
      if (normal) return normal;
      const group = rBattles.find((b) => b.spec?.players?.some((p) => p.playerId === seatId || p.seat === seatIndex));
      return group || rBattles[0] || null;
    };

    rounds.push({
      round: r,
      roundRow: rRow,
      teamLp: rRow?.teamLp ?? null,
      isBoss,
      isHidden,
      hasUnite,
      seatSummary,
      prepBySeat,
      tracesBySeat,
      battles: rBattles,
      battleForSeat,
    });
  }

  return {
    meta: {
      mode: record.mode || 'coop',
      difficulty: record.difficulty || 'NORMAL',
      modeId: record.modeId || null,
      seed: record.seed ?? 0,
      stageId,
      bossId: null,
      app: record.app || null,
      appVersion: appVersion || null,
      versionMismatch: !!(record.app && appVersion && record.app !== appVersion),
      bossRound: record.bossRound || 14,
      hiddenRound: record.hiddenRound ?? null,
      botStrategy: record.botStrategy || null,
      botIds,
      result: record.result || null,
      hasRichSnapshots: hasRich,
      hasTraces: tracesByRoundSeat.size > 0,
      seats,
    },
    rounds,
    record,
    traces: traces || [],
  };
}
