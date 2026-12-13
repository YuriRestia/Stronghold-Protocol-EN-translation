// E2E helper: the real server (server/index.js startServer) with the real match engine, but with scaled phase timers
// and a faster combat clock so a browser run can reach the RESULT screen in a few minutes.
//   PORT=… SP_TIMER_SCALE=0.25 SP_COMBAT_SPEED=16 node test/e2e/fastServer.mjs
// Test hook (never used by the real server): SP_START_ROUND = 'boss' | 'hidden' | <round> makes the first round of
// every match that round instead of round 1, and hands every human a starter kit (SP_START_KIT operators: tier-1..3
// visible chess, melee and ranged alternating, into the hand; default 4) plus 20 funds — so a browser test reaches
// the Final Assault / Hidden Core prep at once (test/ui/bossPrep.e2e.test.js).
// SP_START_CHESS=<chessId,…>: the starter kit is exactly these chess (normal or elite ids) instead of the tier-1..3 picks
// (test/ui/loadout-battle.e2e.test.js: a known elite whose chosen skill / module the battle must use).
// SP_IDLE_BOTS=1: AI seats only ready up (no shop, no board) — test/ui/playtest2.real.e2e.test.js observes their battles.
// SP_START_ITEMS=<itemId,…>: the starter kit also puts these items into the hand (test/ui/leftovers.e2e.test.js: three
// distinct equipment items → the equip-replace dialog).
// SP_START_SHOP=<chessId,…>: the starter kit also stocks the first shop slots with these chess at their normal price
// (test/ui/playtest6-elite.e2e.test.js: the copy that completes a merge).
// SP_START_KITS=<JSON [[chessId,…], …]>: per-human starter kits in seat order, overriding SP_START_CHESS for the humans
// listed ([] = no operators: a leaker without a board — test/ui/watch-bonds.e2e.test.js, 联防).
// SP_BOT_CHESS=<chessId,…>: AI seats get these chess too (kept with SP_IDLE_BOTS). SP_AUTO_PLACE=1: the first prep after
// the jump puts every player's hand operators on the board (the bots' layout planner: tiles and facings; no drag & drop)
// — except a human whose SP_START_KITS entry is [] (operators a band hands out at that prep, e.g. 老鲤's two, stay in
// the hand: the seat keeps no board and leaks).
// SP_ELIMINATE=<humanIdx,…>: those humans (seat order) are eliminated at the jump, before the round's boss pairing — an
// eliminated spectator from the first round on (test/ui/watch-bonds.e2e.test.js, the Final Assault).
// SP_SEAT_PAIRS=1: the boss pairs follow the seat order of the players still in — (1,2), (3,4), an odd one alone — instead
// of the seeded draw per match (0.2.5) — test/ui/watch-bonds.e2e.test.js: the eliminated spectator follows the host,
// which then always fights in the pair.
// SP_STAGE=<stageId>: every match is played on this stage instead of the drawn one (test/ui/feedback1-placement.e2e.test.js:
// 战场#08's pool).
// SP_START_LEVEL=<1..6>: the starter kit also puts every human's 调度中心 at this level (and rerolls its shop there, before
// SP_START_SHOP stocks its first slots) — test/ui/diy.e2e.test.js: a tier-5 自选 piece is sold from level 5.
// SP_FINISH_AFTER=<round>: the match ends (a defeat: m.result, the RESULT screen) once that round has settled, instead
// of going on to the next round — test/ui/standin.e2e.test.js: the result lineup of the board just fought with.
// SP_PLUGINS_DIR=<dir>: the server's plugin folders (startServer `pluginsDir`) — test/ui/plugins.e2e.test.js: a cosmetic
// plugin switched on during a match.
// SP_SLOW_SPAWNS=<humanIdx>:<factor>: that human's (seat order) normal battles spawn their enemies at <factor> × the
// scheduled times (and intervals) — a leaker's battle then runs to the round's time limit, long after a teammate's quick
// one (test/ui/watch-bonds.e2e.test.js, "after the own battle": a window for watching and a reload).
// Harness controls (test/e2e/harnessControl.mjs, over the IPC channel of startRealServer: srv.endPhase / srv.hold /
// srv.release with the room code): end the current timed phase now, as its deadline would; hold a running battle (its
// clocks freeze, the pages' too) while the test checks, then release it.
// SP_FAST_LOG=1: the server logs like the production entry (a test that reads srv.logs, e.g. a takeover line).
// Not a test file (node --test runs it as a no-op module when NODE_TEST_CONTEXT is set).

import fs from 'node:fs';
import { startServer } from '../../server/index.js';
import { Match } from '../../server/match/Match.js';
import { legalTiles, placeClass, tileKey } from '../../server/match/board.js';
import { planLayout } from '../../server/match/bot.js';
import { harnessMatchClass, handleHarnessMessage } from './harnessControl.mjs';

if (!process.env.NODE_TEST_CONTEXT) {
  const timerScale = Number(process.env.SP_TIMER_SCALE) || 1;
  const combatSpeed = Number(process.env.SP_COMBAT_SPEED) || 2;
  const startAt = String(process.env.SP_START_ROUND || '').trim();
  const kitSize = Math.max(0, Math.min(8, Number(process.env.SP_START_KIT ?? 4) || 0));
  // test hook: AI seats buy and place nothing (they only ready up) — their battles are pure leaks, i.e. they last the
  // enemies' whole walk, so a human's quick battle ends first and the human can observe a still running AI field
  const idleBots = process.env.SP_IDLE_BOTS === '1';
  const kitIds = String(process.env.SP_START_CHESS || '').split(',').map((x) => x.trim()).filter(Boolean);
  const kitItems = String(process.env.SP_START_ITEMS || '').split(',').map((x) => x.trim()).filter(Boolean);
  const kitShop = String(process.env.SP_START_SHOP || '').split(',').map((x) => x.trim()).filter(Boolean);
  let humanKits = [];
  try { humanKits = JSON.parse(process.env.SP_START_KITS || '[]'); } catch { humanKits = []; }
  const botChess = String(process.env.SP_BOT_CHESS || '').split(',').map((x) => x.trim()).filter(Boolean);
  const autoPlace = process.env.SP_AUTO_PLACE === '1';
  const eliminate = String(process.env.SP_ELIMINATE || '').split(',').map((x) => x.trim()).filter(Boolean).map(Number);
  const seatPairs = process.env.SP_SEAT_PAIRS === '1';
  const forcedStage = String(process.env.SP_STAGE || '').trim();
  const startLevel = Math.max(0, Math.min(6, Number(process.env.SP_START_LEVEL) || 0));
  const finishAfter = Math.max(0, Number(process.env.SP_FINISH_AFTER) || 0);
  const [slowIdx, slowFactor] = String(process.env.SP_SLOW_SPAWNS || '').split(':').map(Number);
  const slowSpawns = Number.isInteger(slowIdx) && slowIdx >= 0 && slowFactor > 0 ? { idx: slowIdx, factor: slowFactor } : null;
  // SP_FORCE_RELAY=<a captured 联防 b.start, e.g. public/dev/perf/ga-relay-r13.json>: the jumped round's battles run
  // SP_FORCE_RELAY_AFTER seconds (default 0), then a relay of the capture's size follows: humans 1-2 (seat order) help,
  // humans 3-4 are the leakers whose own waves it fields (this round's enemies, as a real relay's leaks; tools/ga-perf.mjs --relay)
  const forceRelayAfterMs = Math.max(0, Number(process.env.SP_FORCE_RELAY_AFTER) || 0) * 1000;
  // SP_START_BOARDS=<JSON [[{ chessId, row, col, dir, skill, items: [itemId…], skin }…]…]>: per-human (seat order) exact
  // boards for the SP_AUTO_PLACE prep — each kit piece (SP_START_KITS, same order) on its tile and facing, its skill
  // (the loadout), its equipment and its outfit (setSkins), as a sandbox link lists them (tools/ga-perf.mjs --board)
  let startBoards = [];
  try { startBoards = JSON.parse(process.env.SP_START_BOARDS || '[]'); } catch { startBoards = []; }
  // SP_START_LAYERS=<JSON [{ bondId: n }…]>: per-human bond stacks (ps.layers) at the jump
  let startLayers = [];
  try { startLayers = JSON.parse(process.env.SP_START_LAYERS || '[]'); } catch { startLayers = []; }
  // SP_FORCE_WAVE=<a captured BattleSpec, e.g. public/dev/sandbox/act2autochess_m01/hard-normal-r13.json>: every normal
  // battle of the jumped round fields that capture's enemies (its spawns and routes; same stage) instead of the drawn
  // wave, so runs and builds fight the same enemies (the sandbox's)
  // SP_SAVE_WAVE=<file>: the first human's first normal battle's wave (stage, spawns, routes) is written there once (a
  // run's drawn wave, kept for SP_FORCE_WAVE in the runs after it: same enemies for every run and build)
  const saveWave = String(process.env.SP_SAVE_WAVE || '').trim();
  let waveSaved = false;
  let forceWave = null;
  if (process.env.SP_FORCE_WAVE) {
    const cap = JSON.parse(fs.readFileSync(process.env.SP_FORCE_WAVE, 'utf8'));
    forceWave = cap.spec || cap;
  }
  let forceRelay = null;
  if (process.env.SP_FORCE_RELAY) {
    const cap = JSON.parse(fs.readFileSync(process.env.SP_FORCE_RELAY, 'utf8'));
    forceRelay = (cap.spec || cap).spawns || [];
  }

  // the harness controls (test/e2e/harnessControl.mjs): end the timed phase now, hold / release a battle — IPC only
  class FastMatch extends harnessMatchClass(Match) {
    constructor(opts) {
      super({ ...opts, timerScale, combatSpeed });
      this._jumped = !startAt;
      this._placeRound = null;
      if (forcedStage && this.gd.stage(forcedStage)) {
        this.stageId = forcedStage;
        this.stage = this.gd.stage(forcedStage);
        for (const ps of this.players.values()) ps.invalidateDeployMap();
      }
    }

    startCombat() {
      super.startCombat();
      if (!forceRelay || this._relayForced) return;
      this._relayForced = true;
      // the own battles run SP_FORCE_RELAY_AFTER seconds (what a helper's page has built and seen by then, as in a real
      // round), then every field ends as a server-forced end would (b.end 'forced') and _afterCombat opens the relay
      this.later(forceRelayAfterMs, () => {
        if (this.phase !== 'COMBAT') return;
        for (const f of this.fields) {
          if (!f.cc || f.done) continue;
          for (const pid of f.players) this.sendTo(pid, { t: 'b.end', battleId: f.battleId, fieldId: f.fieldId, reason: 'forced' });
          this._fieldDone(f);
        }
      });
    }

    // the forced relay is planned at the battle-end pause's start (_relayHint, the pages' b.next as a real relay's)
    // and opened at its end (_afterCombat)
    _relayHint() {
      if (!forceRelay || this._relayStarted || this._forcedPlan) { super._relayHint(); return; }
      this._forcedPlan = this._planForced();
      super._relayHint(this._forcedPlan);
    }

    _afterCombat() {
      if (!forceRelay || this._relayStarted || this.phase !== 'COMBAT') { super._afterCombat(); return; }
      this._relayStarted = true;
      const plan = this._forcedPlan || this._planForced();
      // every player stands as a perfect clear with nothing carried (the relay fields the helpers' boards fresh)
      this.lastResults = new Map(this.alivePlayers().map((ps) => [ps.playerId,
        { killed: 0, total: 0, leaked: [], perfect: true, layerGains: {}, coins: 0, damageDealt: 0, unitsEnd: [], unitStats: [] }]));
      this.startUnite(plan);
    }

    _planForced() {
      const humans = this.order.filter((ps) => !ps.isBot && ps.alive);
      const helpers = humans.slice(0, 2), leakers = humans.slice(2, 4);
      // the enemies: the leakers' own battles' waves (this round's enemy kinds, as a real relay's leaks are), in spawn
      // order, alternating between the leakers, up to the capture's count
      const want = forceRelay.reduce((a, s) => a + Math.max(1, s.count || 1), 0);
      const queues = leakers.map((ps) => {
        const f = this.fields.find((x) => x.kind === 'normal' && x.players.includes(ps.playerId));
        const out = [];
        for (const s of [...(f?.spec?.spawns || [])].sort((a, b) => (Number(a.time) || 0) - (Number(b.time) || 0))) {
          if (!s || !this.gd.enemy(s.enemyKey)) continue;
          for (let k = 0; k < Math.max(1, s.count || 1); k++) out.push({ enemyKey: s.enemyKey, mods: s.mods ? { ...s.mods } : null, lpr: 1, sourcePlayerId: ps.playerId, tag: null, bounty: null });
        }
        return out;
      });
      const leaked = [];
      for (let i = 0; leaked.length < want && queues.some((q) => i < q.length); i++) for (const q of queues) if (i < q.length && leaked.length < want) leaked.push(q[i]);
      return { helpers, leakers, leaked, notReentered: new Map() };
    }

    startRound(r) {
      if (this._jumped) { super.startRound(r); return; }
      this._jumped = true;
      const target = startAt === 'boss' ? this.gd.bossRound : startAt === 'hidden' ? (this.gd.hiddenRound || this.gd.bossRound) : Number(startAt);
      const humans = this.order.filter((ps) => !ps.isBot);
      for (const i of eliminate) {
        const ps = humans[i];
        if (ps && ps.alive) { ps.lp = 0; ps.eliminate(r); ps.dirty(); }
      }
      super.startRound(Number.isInteger(target) && target > r ? target : r);
      humans.forEach((ps, i) => { if (ps.alive) this._starterKit(ps, Array.isArray(humanKits[i]) ? humanKits[i] : null); });
      humans.forEach((ps, i) => {
        const l = startLayers[i];
        if (!ps.alive || !l || typeof l !== 'object') return;
        for (const [id, n] of Object.entries(l)) if (Number.isFinite(Number(n))) ps.layers[id] = Number(n);
        ps.recompute();
      });
      if (botChess.length) for (const ps of this.alivePlayers()) if (ps.isBot) { this._give(ps, botChess); ps.recompute(); }
      if (autoPlace) this._placeRound = this.round;
    }

    _planBossWaves() {
      // the match's pairs before its first draw: pairPlayers keeps given pairs (server/match/finalAssault.js)
      if (seatPairs && !this.bossPairs) {
        const ids = this.alivePlayers().map((ps) => ps.playerId); // seat order (Match.order)
        this.bossPairs = [];
        for (let i = 0; i < ids.length; i += 2) this.bossPairs.push(ids.slice(i, i + 2));
      }
      super._planBossWaves();
    }

    /** Chess ids into the hand's free slots (copies taken from the pool when it has them). */
    _give(ps, ids) {
      for (const id of ids) {
        const rec = this.data.chess?.[id];
        const slot = ps.hand.findIndex((x) => x == null);
        if (!rec || slot < 0) continue;
        try { ps.hand[slot] = ps.newPiece('chess', id, { poolCopies: this.pool.take(this.gd.baseIdOf(id), rec.isGolden ? this.gd.goldenCopies : 1) }); } catch { /* best effort */ }
      }
    }

    enterPrep() {
      super.enterPrep();
      if (this._placeRound == null || this.round !== this._placeRound) return;
      this._placeRound = null;
      // every player's hand operators onto the field they deploy on: the bots' layout planner (bot.js planLayout —
      // tiles and facings), any piece it leaves out on the first free legal tile
      const humans = this.order.filter((x) => !x.isBot);
      for (const ps of this.alivePlayers()) {
        const kit = ps.isBot ? null : humanKits[humans.indexOf(ps)];
        if (Array.isArray(kit) && kit.length === 0) continue; // "no operators": a band's gift stays in the hand
        if (!ps.isBot && Array.isArray(startBoards[humans.indexOf(ps)])) { this._placeExact(ps, startBoards[humans.indexOf(ps)]); continue; }
        const pieces = ps.hand.filter((p) => p && p.kind === 'chess');
        let plan = null;
        try { plan = planLayout(this, ps, pieces); } catch { plan = null; }
        for (const piece of pieces) {
          const key = plan && plan.get(piece.uid);
          if (key) {
            const [row, col] = key.split(',').map(Number);
            const res = ps.move(piece.uid, { area: 'board', row, col }, plan.dirs.get(piece.uid) || 'RIGHT');
            if (!res || !res.error) continue;
          }
          for (const [row, col] of legalTiles(ps.deployMap(), placeClass(ps, this.gd.chess(piece.id)))) {
            if (ps.board.has(tileKey(row, col))) continue;
            const res = ps.move(piece.uid, { area: 'board', row, col }, 'RIGHT');
            if (!res || !res.error) break;
          }
        }
        ps.recompute();
        ps.dirty();
      }
      this.markPublic();
    }

    /** SP_START_BOARDS: the hand's operators on the listed tiles and facings, with their skills, equipment and outfits;
     *  a step the match refuses is logged (rec.serverLog of tools/ga-perf.mjs), never silently replaced. */
    _placeExact(ps, board) {
      const loadout = {};
      let placed = 0, equipped = 0;
      for (const u of board) {
        const piece = ps.hand.find((p) => p && p.kind === 'chess' && p.id === u.chessId);
        if (!piece) { console.log(`[fast] exact board: ${u.chessId} not in the hand`); continue; }
        const res = ps.move(piece.uid, { area: 'board', row: u.row, col: u.col }, u.dir || 'RIGHT');
        if (res && res.error) { console.log(`[fast] exact board: ${u.chessId} to ${u.row},${u.col} refused: ${res.error}`); continue; }
        placed++;
        if (Number.isInteger(u.skill)) loadout[this.gd.baseIdOf(u.chessId)] = { skill: u.skill };
        for (const itemId of u.items || []) {
          const slot = ps.hand.findIndex((x) => x == null);
          if (slot < 0 || !this.gd.item(itemId)) { console.log(`[fast] exact board: item ${itemId} not given`); continue; }
          ps.hand[slot] = ps.newPiece('item', itemId);
          const r = ps.equip(ps.hand[slot].uid, piece.uid);
          if (r && r.error) console.log(`[fast] exact board: ${itemId} on ${u.chessId} refused: ${r.error}`);
          else equipped++;
        }
      }
      // (outfits are the page's own choice: its room.skins from localStorage, as a player's — tools/ga-perf.mjs --board)
      const lo = Object.keys(loadout).length ? ps.setLoadout(loadout, undefined, { merge: true }) : true;
      console.log(`[fast] exact board: ${placed}/${board.length} placed, ${equipped} items equipped, skills ${lo ? 'set' : 'REFUSED'}, outfits ${JSON.stringify(ps.skins)}, layers ${JSON.stringify(ps.layers)}`);
      ps.recompute();
      ps.dirty();
    }

    afterSettle() {
      if (finishAfter && this.round >= finishAfter && !this.ended) { this.finish({ victory: false, reason: 'defeat' }); return; }
      super.afterSettle();
    }

    _ccField(args) {
      const f = super._ccField(args);
      if (forceWave && f.kind === 'normal' && f.spec && f.spec.stageId === forceWave.stageId) {
        f.spec.spawns = JSON.parse(JSON.stringify(forceWave.spawns || []));
        if (forceWave.routes) f.spec.routes = JSON.parse(JSON.stringify(forceWave.routes));
      }
      const first = this.order.find((x) => !x.isBot);
      if (saveWave && !waveSaved && f.kind === 'normal' && f.spec && first && f.players.includes(first.playerId)) {
        waveSaved = true;
        const txt = JSON.stringify({ stageId: f.spec.stageId, modeId: this.modeId, round: this.round, spawns: f.spec.spawns, routes: f.spec.routes });
        if (txt.length < 2_000_000) fs.writeFileSync(saveWave, txt);
        console.log(`[fast] wave saved: ${this.modeId} r${this.round} ${f.spec.stageId}, ${(f.spec.spawns || []).length} spawn entries`);
      }
      const ps = slowSpawns && f.kind === 'normal' ? this.order.filter((x) => !x.isBot)[slowSpawns.idx] : null;
      if (ps && f.players.includes(ps.playerId)) {
        for (const x of f.spec.spawns) {
          if (!x || !Number.isFinite(Number(x.time))) continue;
          x.time = Number(x.time) * slowSpawns.factor;
          if (Number(x.interval) > 0) x.interval = Number(x.interval) * slowSpawns.factor;
        }
      }
      return f;
    }

    scheduleBotPrep(ps, i = 0) {
      if (!idleBots) { super.scheduleBotPrep(ps, i); return; }
      const round = this.round;
      this.later(this.scaled(400 + i * 100), () => {
        if (this.phase !== 'PREP' || this.round !== round || !ps.alive || ps.ready || !ps.botControlled) return;
        ps.resolveTemp();
        ps.setReady(true);
      });
    }

    /** A few cheap operators in the hand + funds (a test hook: the rounds before were skipped). `own`: this human's kit. */
    _starterKit(ps, own = null) {
      const ids = own || kitIds;
      const all = Object.values(this.data.chess || {}).filter((c) => c && c.visible && !c.isGolden && c.tier <= 3)
        .sort((a, b) => (a.tier - b.tier) || String(a.chessId).localeCompare(String(b.chessId)));
      const melee = all.filter((c) => c.position === 'MELEE');
      const ranged = all.filter((c) => c.position !== 'MELEE');
      const picks = ids.map((id) => this.data.chess?.[id]).filter(Boolean);
      for (let i = 0; !own && !kitIds.length && picks.length < kitSize && (melee[i] || ranged[i]); i++) {
        if (melee[i]) picks.push(melee[i]);
        if (ranged[i] && picks.length < kitSize) picks.push(ranged[i]);
      }
      for (const rec of picks) {
        const slot = ps.hand.findIndex((x) => x == null);
        if (slot < 0) break;
        try {
          const taken = this.pool.take(this.gd.baseIdOf(rec.chessId), rec.isGolden ? this.gd.goldenCopies : 1);
          if (!taken && !ids.length) continue; // an explicit SP_START_CHESS piece is handed out even when this match bans it
          ps.hand[slot] = ps.newPiece('chess', rec.chessId, { poolCopies: taken });
        } catch { /* keep going: the kit is best effort */ }
      }
      for (const itemId of kitItems) {
        const slot = ps.hand.findIndex((x) => x == null);
        if (slot < 0 || !this.gd.item(itemId)) continue;
        try { ps.hand[slot] = ps.newPiece('item', itemId); } catch { /* best effort */ }
      }
      if (startLevel > 0) {
        ps.shop.level = Math.min(startLevel, this.gd.maxShopLevel);
        ps.shop.upgradePrice = this.gd.upgradeBase(ps.shop.level) ?? 0;
        ps.rollShop({ keepFrozen: false });
      }
      kitShop.forEach((id, i) => {
        if (i < ps.shop.slots.length && this.gd.chess(id)) ps.shop.slots[i] = { kind: 'chess', id, basePrice: this.gd.chessPrice(id), frozen: false, sold: false };
      });
      ps.addFunds(20, { reason: 'income' });
      ps.recompute();
    }
  }

  const srv = await startServer({ port: Number(process.env.PORT) || 0, host: process.env.HOST || '127.0.0.1', quiet: process.env.SP_FAST_LOG !== '1', MatchClass: FastMatch,
    ...(process.env.SP_PLUGINS_DIR ? { pluginsDir: process.env.SP_PLUGINS_DIR } : {}) });
  console.log(`fast server on ${srv.url} (timers ×${timerScale}, combat ${combatSpeed}×${startAt ? `, first round ${startAt}` : ''})`);
  const stop = () => { srv.close().finally(() => process.exit(0)); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  // the harness controls answer the test process over the IPC channel startRealServer opens (never over a socket)
  if (typeof process.send === 'function') {
    process.on('message', (msg) => {
      const reply = handleHarnessMessage(srv.lobby, msg);
      if (reply) process.send(reply);
    });
  }
}
