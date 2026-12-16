// (fork) The "go infinite" engine runner (Fish, Yuri #197 comment 2026-12-04; fish-edition/TODO.md T9). With Foresight (150
// Stacks: every operator costs 1 less, latched), Marvel (free refreshes) and Investor (100 Stacks: "When obtained"
// effects x3) active, a few operators pay for themselves and feed Stacks to the most stacked active Alliance:
//   Flametail   <When obtained> 1 Wildmane or Ashlock (x3 under Investor): costs 2, three operators to sell back, +9 Stacks per Ashlock
//   Ashlock     <When obtained> +3 Stacks (x3) to the most stacked ACTIVE Alliance (wasted once that Alliance is at the cap)
//   Swire       <When obtained> 1 Alliance Coin (x3 = 3 Funds): costs 2, sells for 1
// The tactic runs inside the buy loop: buy the listed operators, sell what they leave, refresh (free under Marvel), up
// to `maxActions` actions or until the top active Alliance is at the cap. It acts through PlayerState's validated
// intents only; no RNG, no clock: browser-safe and deterministic. Not in any shipped profile (experiments only).
import { defineTactic } from './botTactics.js';
import { freeSlot } from './board.js';
import { BOND_LAYER_CAP } from '../../shared/constants.js';

const ok = (fn) => { try { const r = fn(); return !!(r && r.ok); } catch { return false; } };

const ASHLOCK = 'chess_char_2_18_a';
const FLAMETAIL = 'chess_char_4_19_a';
const SWIRE = 'chess_char_3_03_a';
const PROVENCE = 'chess_char_1_07_a';   // <When obtained> 1 free Refresh (x3 under Investor)
const TEXAS = 'chess_char_1_08_a';      // <When sold> 1 free Refresh
const SEQUENCE = ['miraShip', 'visiShip', 'investShip'];   // the order the engine Alliances are fed in
const COIN = /^chess_item_1_03_e_/;   // Swire's Alliance Coin: Funds when equipped (the item is destroyed)
const CYCLE = new Set([ASHLOCK, FLAMETAIL, SWIRE, PROVENCE, TEXAS, 'chess_char_1_19_a' /* Wildmane */, 'chess_char_4_20_a' /* Fartooth */]);

/** The active Alliance with the most layers (ties: Alliance data order), as Ashlock's gift picks it. */
export function topActiveBond(ps) {
  let best = null, bl = -1;
  for (const id of ps.gd.bondIds ?? Object.keys(ps.gd._bonds)) {
    if (!ps.bonds[id]?.active) continue;
    const l = ps.layers[id] ?? 0;
    if (l > bl) { bl = l; best = id; }
  }
  return best;
}

/** How many Alliances are at the cap (the success count of T9). */
export const alliancesAtCap = (ps, cap = BOND_LAYER_CAP) => Object.values(ps.layers).filter((l) => l >= cap).length;

/**
 * Sells the one owned piece whose loss deactivates `bond` (its distinct members fall below the first threshold) and
 * costs the fewest other uncapped active Alliances their activity. Returns the sold piece or null.
 */
function deactivate(ps, gd, bond, cap) {
  const need = gd.bond(bond)?.thresholds?.[0] ?? 1;
  if ((ps.bonds[bond]?.count ?? 0) - 1 >= need) return null;   // one sale would not switch it off
  let best = null, cost = Infinity;
  for (const q of ps.allChess()) {
    const bonds = gd.chess(gd.baseIdOf(q.id))?.bonds ?? [];
    if (!bonds.includes(bond)) continue;
    let c = 0;
    for (const o of bonds) {
      if (o === bond) continue;
      const b = ps.bonds[o];
      if (b?.active && (ps.layers[o] ?? 0) < cap && (b.count ?? 0) - 1 < (gd.bond(o)?.thresholds?.[0] ?? 1)) c++;
    }
    if (c < cost) { cost = c; best = q; }
  }
  return best && ok(() => ps.sell(best.uid)) ? best : null;
}

/**
 * One prep of engine running. Yields after every action. `o`: { maxActions, reserve }. Records its counters on
 * `ps._infinite` ({ buys, sells, refreshes, freeRefreshes, stop }).
 */
export function* engineSteps(m, ps, o) {
  const gd = ps.gd || m.gd;
  const st = ps._infinite = { buys: 0, sells: 0, refreshes: 0, freeRefreshes: 0, rotations: 0, coins: 0, stop: 'budget' };
  const base = (id) => gd.baseIdOf(id);
  const keep = new Set(ps.allChess().map((q) => q.uid));
  const cycleSellable = () => ps.allChess().filter((q) => !keep.has(q.uid) && CYCLE.has(base(q.id)));
  const sellLeftovers = function* () {
    for (const q of cycleSellable()) if (ok(() => ps.sell(q.uid))) { st.sells++; yield; }
    // the coins Swire leaves pay out when equipped, on any operator, and free their hand slot
    for (const it of [...ps.hand, ...ps.temp]) {
      if (!it || it.kind !== 'item' || !COIN.test(it.id)) continue;
      const carrier = ps.allChess()[0];
      if (carrier && ok(() => ps.equip(it.uid, carrier.uid))) { st.coins++; yield; }
    }
  };
  let acts = 0, dry = 0;   // dry: Refreshes since the last buy
  const restore = [];      // { id, bond }: members sold only to switch a later engine Alliance off for a while, bought back when the shop shows them
  const L = (b) => ps.layers[b] ?? 0;
  while (acts < o.maxActions) { // loop-cap: o.maxActions buys/refreshes; rotations sell owned pieces
    const top = topActiveBond(ps);
    // nothing active to feed (every Alliance that could take the Stacks is capped or off): keep the Funds for the board
    if (top == null) { st.stop = 'no-target'; break; }
    const capped = top != null && (ps.layers[top] ?? 0) >= BOND_LAYER_CAP;
    // a capped top Alliance wastes Ashlock, but Marvel (if still on) keeps Refreshes free: farm Funds with Flametail and
    // Swire (each a profit) up to `bank` before switching it off, since every later Refresh costs Funds
    // Order (Marvel, then Foresight, then Investor): Marvel makes Refreshes free, Foresight's 150 gives the discount and Investor
    // the x3, so each is fed while the later ones keep working. The most stacked active Alliance takes every gift, so a later
    // engine Alliance ahead of the one being fed is switched off until it is passed, then bought back.
    const target = SEQUENCE.find((b) => ps.bonds[b]?.active && L(b) < BOND_LAYER_CAP);
    if (o.order && target && top !== target && SEQUENCE.indexOf(top) > SEQUENCE.indexOf(target) && L(top) < BOND_LAYER_CAP) {
      const q = deactivate(ps, gd, top, BOND_LAYER_CAP);
      if (q) { restore.push({ id: base(q.id), bond: top }); st.rotations++; st.sells++; yield; continue; }
    }
    const farm = capped && !!ps.bonds.miraShip?.active && ps.funds < o.bank;
    if (capped && !farm) {
      if (!o.rotate || !deactivate(ps, gd, top, BOND_LAYER_CAP)) { st.stop = 'capped'; break; }
      st.rotations++; st.sells++; yield;
      continue;
    }
    let bought = false;
    const refreshStock = ps.shop.freeRefreshes === 0 && !ps.bonds.miraShip?.active;   // no Marvel: refreshes cost Funds
    // a switched-off Alliance comes back once every earlier one is capped or ahead of it
    const back = restore.filter((r) => SEQUENCE.slice(0, SEQUENCE.indexOf(r.bond)).every((b) => L(b) >= BOND_LAYER_CAP || L(b) > L(r.bond))).map((r) => r.id);
    for (const want of [...back, FLAMETAIL, ASHLOCK, SWIRE, PROVENCE, TEXAS]) {
      if (farm && want !== FLAMETAIL && want !== SWIRE) continue;
      if (want === SWIRE && !farm && ps.funds >= o.swireBelow) continue;   // Swire only for Funds
      if ((want === PROVENCE || want === TEXAS) && !refreshStock) continue;   // free Refreshes only when none are coming
      const i = ps.shop.slots.findIndex((s) => s && !s.sold && s.kind === 'chess' && base(s.id) === want);
      if (i < 0) continue;
      if (ps.priceOf(ps.shop.slots[i]) > ps.funds - o.reserve) continue;
      if (freeSlot(ps.hand) < 0) continue;
      if (ok(() => ps.buy(i))) { const r = restore.findIndex((x) => x.id === want); if (r >= 0) restore.splice(r, 1); st.buys++; acts++; dry = 0; bought = true; yield; yield* sellLeftovers(); break; }
    }
    if (bought) continue;
    const free = ps.shop.freeRefreshes > 0;
    if (!free && ps.funds - gd.refreshPrice < o.reserve) { st.stop = 'funds'; break; }
    if (!ok(() => ps.refresh())) { st.stop = 'refresh'; break; }
    st.refreshes++; if (free) st.freeRefreshes++;
    if (++dry >= o.patience) { st.stop = 'starved'; break; }   // the pool of this match may not hold the operators at all
    acts++;
    yield;
  }
}

const CORE = new Set(SEQUENCE);
const bondsOf = (gd, id) => gd.chess(gd.baseIdOf(id))?.bonds ?? [];

/** Put a hand piece on the first free deploy tile (non-core Alliances count BOARD members only). */
function place(ps, q) {
  for (const k of ps.deployMap().keys()) {
    if (ps.board.has(k)) continue;
    const [r, c] = k.split(',').map(Number);
    if (ok(() => ps.move(q.uid, { area: 'board', row: r, col: c }, 'RIGHT'))) return true;
  }
  return false;
}

/** Sold operators hand their equipment back; it fills the hand and blocks buying. */
const clearItems = (ps) => { for (const q of ps.hand) if (q?.kind === 'item') ok(() => ps.destroy(q.uid)); };

/**
 * Phase 2: with the Funds the engine banked, take every other Alliance of the match's pool to the cap, one at a time: buy
 * and deploy members until it is active, then let engineSteps feed it (it is the top active one once the core is off) and
 * switch it off at the cap. Records `ps._flex` { done: [bond], skipped: [bond], stop }. o.flexPatience: Refreshes spent
 * looking for members before an Alliance is skipped.
 */
export function* flexSteps(m, ps, o) {
  const gd = ps.gd, st = (ps._flex = { done: [], skipped: [], why: {}, stop: null });
  const banned = new Set(m.disabledBonds ?? []);
  const targets = (gd.bondIds ?? Object.keys(gd._bonds)).filter((b) => !CORE.has(b) && !banned.has(b) && (ps.layers[b] ?? 0) < BOND_LAYER_CAP);
  for (const bond of targets) {
    if (ps.funds <= 0) { st.stop = 'funds'; return; }
    clearItems(ps);
    // shortcut: Sunt (counts elite = merged operators, three copies of one) is not activated and is skipped; upgrade when 16 of 16 matters
    for (let looked = 0; !ps.bonds[bond]?.active && looked <= o.flexPatience; looked++) {
      clearItems(ps);
      const held = new Set(ps.allChess().map((q) => gd.baseIdOf(q.id)));   // a duplicate copy merges instead of counting as a distinct member
      const i = ps.shop.slots.findIndex((s) => s && !s.sold && s.kind === 'chess' && bondsOf(gd, s.id).includes(bond) && !held.has(gd.baseIdOf(s.id)) && ps.priceOf(s) <= ps.funds);
      if (i >= 0 && ok(() => ps.buy(i))) {
        const onBoard = new Set([...ps.board.values()].filter((p) => p?.kind === 'chess').map((p) => p.uid));
        for (const q of ps.allChess()) if (bondsOf(gd, q.id).includes(bond) && !onBoard.has(q.uid) && place(ps, q)) onBoard.add(q.uid);
        yield; continue;
      }
      if (!ok(() => ps.refresh())) break;
      yield;
    }
    if (!ps.bonds[bond]?.active) { st.skipped.push(bond); st.why[bond] = 'not activated'; for (const q of ps.allChess()) if (bondsOf(gd, q.id).includes(bond)) ok(() => ps.sell(q.uid)); continue; }
    const g = engineSteps(m, ps, { ...o, bank: 0 });
    for (let r = g.next(); !r.done; r = g.next()) yield;
    if ((ps.layers[bond] ?? 0) >= BOND_LAYER_CAP) st.done.push(bond);
    else { st.skipped.push(bond); st.why[bond] = `${ps._infinite.stop} at ${ps.layers[bond] ?? 0}`; }
    // the Stacks stay when the members go: clear their tiles (the board holds a few operators) for the next Alliance
    for (const q of ps.allChess()) if (bondsOf(gd, q.id).includes(bond)) ok(() => ps.sell(q.uid));
  }
  st.stop = 'end';
}

export const GO_INFINITE = defineTactic({
  id: 'go-infinite',
  describe: 'engine runner: buys Flametail / Ashlock / Swire and sells what they leave, to feed the top active Alliance (needs Foresight, Marvel, Investor active)',
  params: {
    maxActions: { type: 'int', min: 1, max: 100000, default: 3000 },
    reserve: { type: 'int', min: 0, max: 50, default: 0 },
    swireBelow: { type: 'int', min: 0, max: 200, default: 6 },
    rotate: { type: 'bool', default: true },
    order: { type: 'bool', default: true },
    bank: { type: 'int', min: 0, max: 100000, default: 3000 },
    flex: { type: 'bool', default: false },   // phase 2: then take every other Alliance of the pool to the cap with the banked Funds
    flexPatience: { type: 'int', min: 50, max: 100000, default: 300 },
    patience: { type: 'int', min: 50, max: 100000, default: 3000 },
  },
  at: {
    *buyLoopSteps(ctx) {
      const { match: m, player: ps, params: p } = ctx;
      const opts = ctx.args.find((x) => x && typeof x === 'object' && 'fillOnly' in x);
      if (opts && opts.fillOnly === false) { yield* engineSteps(m, ps, p); if (p.flex) yield* flexSteps(m, ps, p); }   // the second buy loop of the prep, not the fill-only one
      return yield* ctx.next();
    },
  },
});

export const INFINITE_TACTICS = Object.freeze([GO_INFINITE]);
