// server/match/player/round.js — PlayerState methods: the round lifecycle the match calls — startRound (income, pending
// coins, the shop, summon stacks topped up), endPrep, eliminate (every copy back to the pool), recompute (legality,
// out-of-range summons, temp pieces into free hand slots, bonds; onActiveBonds when the set of active bonds changed),
// the bond views — and battleInput (the player's PlayerBattleInput: board units with their loadout, their 补位 mark or
// their 自选 pick, carried 联防 state, the reached layers).
// Installed on PlayerState.prototype by server/match/PlayerState.js (a method container: never instantiated; `this` is
// the player state).

import { RULE_EXTRA_FUNDS, layerCapOf } from '../../../shared/constants.js';
import { tagLevel } from '../../../shared/rules.js';
import { CC, BOOSTER, ITEM_BOOSTER } from '../../../shared/ruleData.js';
import { createRng, deriveSeed } from '../../sim/rng.js';
import { boardOrder, pieceDir } from '../board.js';
import { equippedItemProgress } from '../itemProgress.js';
import { computeBonds, bondSnapshot, activatedLayers, bondsWithGains } from '../bondsMeta.js';
import { noteBonds, noteHand } from '../autoAward.js';

export class PlayerRound {
  /** The tierStart cheat's operators: per tier, a random base id the shared pool still has a copy of. */
  grantTierStart() {
    const rng = createRng(deriveSeed(this.m.seed, `cheat-tiers:${this.playerId}`));
    const pool = this.m.pool;
    const bases = [...pool.entries.keys()].sort();
    for (let tier = 1; tier <= 6; tier++) {
      const list = bases.filter((b) => this.gd.tierOf(b) === tier && pool.left(b) > 0 && !this.gd.chess(b)?.isDiy);
      if (list.length) this.acquireChess(list[Math.floor(rng() * list.length)], { source: 'cheat', silent: true });
    }
  }

  startRound(r) {
    this.round = { refreshes: 0, buys: 0, sells: 0, spent: 0, gainedChess: 0, arts: 0 };
    this.pendingLayerGains = null; // settled (or lapsed) at the last SETTLE
    if (r > 1) this.shop.upgradePrice = Math.max(0, this.shop.upgradePrice - 1);
    // onIncome handlers may rewrite ev.income / ev.pending (e.g. 老鲤 withholds R1–R2 income until R3)
    const ev = { round: r, income: this.gd.income(r), pending: this.pendingFunds };
    const baseIncome = ev.income;
    this.pendingFunds = 0;
    this.m.dispatch(this, 'onIncome', ev);
    const nonNeg = (v) => (Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0);
    // extraFunds lobby rule: added after the onIncome handlers, so nothing withholds or rewrites it
    const extra = this.m.lobbyRules?.extraFunds ? RULE_EXTRA_FUNDS : 0;
    // SPA-CC Junk: everyone's Toxic Waste at the start (no shop stock: made, not drawn); Junk 2: income −1 while it is
    // not equipped (in the hand or the temporary hand)
    const junk = tagLevel(this.m.lobbyRules, 'ccJunk');
    if (junk > 0 && r === 1 && this.gd.item(CC.junk.itemId)) this.stow(this.newPiece('item', CC.junk.itemId), { allowTemp: true });
    // the tierStart cheat: one random operator of each tier (1–6) from the shared pool, on its own seeded stream (the
    // match's other draws stay as they were)
    if (r === 1 && this.m.lobbyRules?.tierStart) this.grantTierStart();
    // the boosterPack cheat: the Booster Pack at the start (made, not drawn; items.js openBooster)
    if (r === 1 && this.m.lobbyRules?.boosterPack && this.gd.item(BOOSTER.itemId)) this.stow(this.newPiece('item', BOOSTER.itemId), { allowTemp: true });
    // the itemBoosterPack cheat: the Equipment Booster Pack at the start (items.js openItemBooster)
    if (r === 1 && this.m.lobbyRules?.itemBoosterPack && this.gd.item(ITEM_BOOSTER.itemId)) this.stow(this.newPiece('item', ITEM_BOOSTER.itemId), { allowTemp: true });
    // (not on round 1: the hammer has just arrived — Fish 2026-10-16, starting on 3 Funds was too harsh)
    const cursed = junk >= 2 && r > 1 && [...this.hand, ...this.temp].some((p) => p && p.kind === 'item' && p.id === CC.junk.itemId) ? CC.junk.incomeLoss : 0;
    this.creditRoundFunds(Math.max(0, nonNeg(ev.income) - cursed), nonNeg(baseIncome), nonNeg(ev.pending), extra);
    // temp is NOT wiped here: the last prep's deadline resolved what the player could act on (endPrep); what overflowed
    // after it (battle-result grants, SETTLE merges, returned equipment) is shown and usable in this prep (tempDue).
    // Queued reward offers (a promotion's pick, a strategy's special refresh, an item offer) are kept until picked —
    // they do not lapse at the prep deadline (PRTS 卫戍协议/帮助: the temporary shop leaves its state when one is bought;
    // community report relayed by the maintainer on 2026-10-15) — so an offer left with 稍后 is shown again in this prep
    this.ready = false;
    // summon stacks removed from temp at the last prep deadline come back (PRTS 卫戍协议/帮助 §手牌区); full hand ⇒ temp
    for (const p of [...this.board.values()]) if (p.kind === 'chess') this.grantTokensFor(p);
    this.rollShop({ keepFrozen: true });
    this.shop.frozen = false;
    for (const s of this.shop.slots) if (s) s.frozen = false;
    this.recompute();
  }

  /**
   * The round start's Funds, credited in parts so each carries its source as the `reason` label (read only by the match
   * record's detail mode, records.js): the sum, the stats and the funds are those of a single credit.
   * @param {number} income the income after the onIncome effects and the Junk loss
   * @param {number} baseIncome the round's income before the onIncome effects
   * @param {number} pending last round's pending Funds (battle coins, effects)
   * @param {number} extra the extraFunds lobby rule
   */
  creditRoundFunds(income, baseIncome, pending, extra) {
    const base = Math.min(income, baseIncome);
    this.addFunds(base, { reason: 'income' });
    // above the round's income: the strategy's onIncome effect (坎诺特's interest, 老鲤's withheld income)
    this.addFunds(income - base, { reason: this.bandId ? `band:${this.bandId}` : 'income' });
    this.addFunds(pending, { reason: 'pending' });
    this.addFunds(extra, { reason: 'rule:extraFunds' });
  }

  /**
   * Prep deadline (Match.endPrep, after the <休整期结束时> onPrepEnd effects): the temp pieces due at this prep are
   * resolved; what overflowed after Ready or during onPrepEnd stays for the next prep, which `prepsEnded` now names.
   */
  endPrep() {
    this.resolveTemp();
    this.prepsEnded++;
    for (const uid of [...this._tempDue.keys()]) if (!this.temp.some((p) => p && p.uid === uid)) this._tempDue.delete(uid);
    // (queued reward offers stay: they last until picked, startRound)
    this.clearUnfrozenShop();
    if (!this.gd.leftoverKeptBands.includes(this.bandId)) this.funds = 0;
    this.ready = true;
    this.dirty();
  }

  // `effects` are kept: a 信标 gift still pending is delivered to the teammate at the next round start (builtin_gift is
  // flagged afterElimination — GitHub #86); nothing else of an eliminated player is dispatched.
  eliminate(round) {
    this.alive = false;
    this.ready = false;
    this.eliminatedRound = round;
    const all = [];
    for (const p of this.board.values()) all.push(p);
    for (const p of this.hand) if (p) all.push(p);
    for (const p of this.temp) if (p) all.push(p);
    for (const p of all) {
      this.returnCopies(p);
      if (p.kind === 'item') this.releaseItemStock(p);
      for (const it of p.items || []) this.releaseItemStock(it);
    }
    this.board.clear();
    this.hand.fill(null);
    this.temp.fill(null);
    this._tempDue.clear();
    this.offers = [];
    this.bounties = [];
    this.personalChoice = null;
    this.shop.slots = [];
    this.funds = 0;
    this.pendingFunds = 0;
    this.recompute();
  }

  recompute() {
    this.applyModVBonds(); // (Fish Edition) Mod V Viviana: the Alliances of Mlynar, Nearl and Degenbrecher
    noteHand(this.m, this); // (GitHub #125) a placement or unequip that filled the hand: Junk 1 can't be awarded
    this.deployMap(); // a change of the deploy field (a boss round's prep) marks the legality stale
    if (this._legalityStale) this._evictIllegal();
    this._liftOutOfRange();
    // a free regular hand slot pulls a temp piece in (PRTS 卫戍协议/帮助 §手牌区 "常规手牌区出现空位时自动移入")
    this._fillHandFromTemp();
    noteHand(this.m, this);
    // the states the last recompute stored: the change since then is reported once (_reportActiveBonds)
    const before = this.bonds;
    this.bonds = computeBonds(this.gd, this);
    noteBonds(this.m, this); // (GitHub #125) 投资人 active: Investor can't be awarded
    this.dirty();
    this._reportActiveBonds(before, this.bonds);
  }

  /**
   * onActiveBonds (docs/META.md §2.2): the set of active bonds differs between `before` and `after` — every path that
   * changes what the bonds count ends in recompute (a board edit in prep: place, move, swap, withdraw; buys, sells,
   * merges, transformations, temp moves, equipment, effects, an eviction). Bonds that light up pay their owed layer
   * milestones at once (维多利亚's hammers, 远见 / 奇迹's funds — the maintainer's report of 2026-10-15). Each recompute
   * reports the difference to the previous computed state, so a handler's own recompute (a hammer's onGain) reports
   * only what changed after it, and nothing twice. Never for an eliminated player (eliminate clears the board) nor a
   * detached copy (preview.js previewPlayer).
   */
  _reportActiveBonds(before, after) {
    if (!this.alive || typeof this.m.dispatch !== 'function') return;
    if (this.m.players && this.m.players.get(this.playerId) !== this) return;
    const activated = [];
    const deactivated = [];
    for (const id of this.gd.bondIds) {
      const was = !!(before && before[id] && before[id].active);
      const is = !!(after && after[id] && after[id].active);
      if (is && !was) activated.push(id);
      else if (was && !is) deactivated.push(id);
    }
    if (activated.length || deactivated.length) this.m.dispatch(this, 'onActiveBonds', { activated, deactivated });
  }

  activatedLayers() { return activatedLayers(this.bonds); }

  /**
   * The bond states the views show (m.private bonds, m.public players[].bonds): the computed states plus the pending
   * in-battle gains of this round's finished normal battle (bondsMeta.bondsWithGains). The 联防 field fights with them too
   * (battleInput `reached`); no other rule reads them.
   */
  bondsView() { return bondsWithGains(this.bonds, this.pendingLayerGains, layerCapOf(this.m.lobbyRules)); }

  /**
   * `reached`: the bonds carry the layers this round's own combat reached (bondsView: the pending in-battle gains, capped
   * like settle()) — the 联防 field (unite.js; PRTS 卫戍协议/帮助 §联防阶段 "将以其阵地当前的状态", [ASSUMED] the current
   * state includes those layers, as the strip shows them). The gains stay pending: settle() adds them once.
   */
  battleInput({ side = 'L', colOffset = 0, carry = null, reached = false, mates = [] } = {}) {
    // a terrain change not yet followed by a recompute (a content hook at the prep end) never fields an illegal board
    this.deployMap();
    if (this._legalityStale) this.recompute();
    const units = [];
    for (const { r, c, piece } of boardOrder(this.board)) {
      if (piece.kind === 'chess') {
        const u = { uid: piece.uid, kind: 'chess', chessId: piece.id, row: r, col: c, dir: pieceDir(piece), items: (piece.items || []).map((i) => i.id) };
        if (Array.isArray(piece.grantedBonds) && piece.grantedBonds.length) u.grantedBonds = piece.grantedBonds.slice(); // Mod Z Kal'tsit Esperanta
        const progress = equippedItemProgress(this, piece);
        if (progress) u.itemProgress = progress;
        const pick = this.diyPickOf(piece.id);
        if (pick) {
          // 0.2.0 自选编队: a slotted DIY slot fights as its pick (sim getChess(id, { diy }): the operator's body, the pick's
          // skill and module — no loadout fields, docs/SIM.md §12)
          u.diy = { charId: pick.charId, skillIndex: pick.skillIndex, uniEquipId: pick.uniEquipId };
          this.diyEver.add(pick.charId);
        } else if (this.fieldsStandIn(piece.id)) {
          // 0.2.0 补位: a chess this player does not own fights as its stand-in (sim getChess(id, { standIn: true }): the
          // backup skill / module — no loadout fields, docs/SIM.md §12)
          u.standIn = true;
        } else {
          // DESIGN §16: the equipped skill / module (elite only) from the loadout (defaults when absent)
          const lo = this.loadoutFor(this.gd.chess(piece.id));
          u.skillIndex = lo.skillIndex;
          u.moduleId = lo.moduleId;
        }
        // 0.2.2: the potential / 练度 of an operator the player owns (the chess as itself, an owned 自选 pick — the player's
        // 干员调配 settings, 潜能 6 / 精英2 Lv.60 by default and for bots; never a stand-in's nor a prototype pick's)
        const cv = u.standIn ? null : this.cultivationFor(this.gd.chess(piece.id));
        if (cv) { u.potential = cv.potential; u.cultivate = cv.cultivate; }
        // 皮肤 (docs/SKINS.md): the appearance this player wears for the operator the piece fields, carried into the sim
        // so it reaches Unit.skin and the snapshot every client draws from. A 自选 slot's own record has no charId (its
        // appearance is the PICK's operator), so the pick's operator decides the key first.
        const skinId = this.skinFor(this.gd.chess(piece.id), pick ? pick.charId : null);
        if (skinId) u.skin = skinId;
        if (carry && carry.has(piece.uid)) u.carryState = carry.get(piece.uid);
        units.push(u);
      } else if (piece.kind === 'token') {
        const u = { uid: piece.uid, kind: 'token', tokenId: piece.id, row: r, col: c, dir: pieceDir(piece), ownerUid: piece.ownerUid };
        if (carry && carry.has(piece.uid)) u.carryState = carry.get(piece.uid); // 联防: { sp } (unite.js)
        units.push(u);
      }
    }
    // (Fish Edition) Mod V Typhon: her combos' Alliances count in this battle only: put them on the pieces (and on the units), count the
    // bonds, put everything back. Nothing is left on the player, so the rest phase and the shop never see them.
    const combos = this.typhonVCombos(mates);
    let battleBonds = this.bonds;
    if (combos.size) {
      const saved = new Map();
      for (const [piece, bonds] of combos) { saved.set(piece, piece.grantedBonds); piece.grantedBonds = [...(piece.grantedBonds ?? []), ...bonds.filter((b) => !(piece.grantedBonds ?? []).includes(b))]; }
      const before = this.bonds;
      try {
        battleBonds = computeBonds(this.gd, this);
        for (const u of units) {
          const piece = [...combos.keys()].find((p) => p.uid === u.uid);
          if (piece) u.grantedBonds = piece.grantedBonds.slice();
        }
      } finally {
        for (const [piece, old] of saved) { if (old === undefined) delete piece.grantedBonds; else piece.grantedBonds = old; }
        this.bonds = before;
      }
    }
    const bandProgress = this.bandProgressView();
    return {
      playerId: this.playerId,
      seat: this.seat,
      side,
      colOffset,
      units,
      bonds: bondSnapshot(reached ? (combos.size ? bondsWithGains(battleBonds, this.pendingLayerGains, layerCapOf(this.m.lobbyRules)) : this.bondsView()) : battleBonds),
      bandId: this.bandId,
      ...(bandProgress ? { bandProgress } : {}),
      playerEffects: this.effects.filter((e) => e.battle !== false).map((e) => ({
        id: e.id, key: e.key ?? null, source: e.iconKind ?? null, params: e.params ?? null, counter: e.counter ?? null, data: e.data ?? null,
      })),
      deviceOverrides: { ...this.deviceOverrides },
    };
  }
}
