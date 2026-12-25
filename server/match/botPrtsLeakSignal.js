// server/match/botPrtsLeakSignal.js — (fork) PRTS seats tell each other before the battle whether they expect to leak
// this round (crew-docs/PRTS-playbook.md row RH5). The hyper's judge order (row RH2) and the anchor's unite-phase rank
// read it (botPrtsJudge.js prtsJudgeOrder).
//
// What a seat publishes: the counted leaks of the planner's first rehearsal of her board this round (botPrtsPlanner.js,
// the battle the "bleed" healing need reads too; rounds 6 to the boss round), as `ps._botLeakSignal = { round, leak }`.
// It is a seat field, so it is on the real seat in a server-run prep and in every copy of the match a seat's prep is
// played on (the planner's shadow, the host page's Worker: botWorld.js sends every own field of every seat). In a
// browser-run room the plan batch carries it to the server (botRunner.js plan, match/botTasks.js receiveBotBatch), before
// the next seat's snapshot is built; no frame is added.
//
// The read rule, the same in every run mode: a seat reads a teammate's forecast of this round only when that teammate is
// earlier in the seat order (m.order) than she is. The seats plan one at a time in that order everywhere (a server-run
// prep in virtual time runs each seat's whole prep in turn; a browser-run room sends the next seat's task after the plan
// ack, docs/host-browser-bots.md B2 / B14), and the forecast is published in the plan stage, so an earlier seat's
// forecast is in when a later seat thinks and a later seat's never is. Any other teammate (a later seat, a human, a bot
// of another strategy, an earlier seat that published nothing this round) counts by its last real battle: whether it
// leaked (Match lastResults, kept through the prep until the next combat starts: match/combat.js). No battle yet
// (round 1): "may leak". The layout rehearsal's own result is not published: it ends after the next seat's snapshot in a
// browser-run room, and reading it only in a server-run prep would make the two modes differ.
//
// Pure ESM (browser Worker safe): no Node APIs.

import { prtsDesignatedPolicy } from './botPrtsPolicy.js';

/** The seat field of the forecast (a `_bot*` field: it travels with the bot's memo and in every snapshot). */
export const LEAK_SIGNAL_FIELD = '_botLeakSignal';

/** Rounds a forecast may name (a sanity bound for a forecast that arrives over the wire; the modes have 15 at most). */
const MAX_ROUND = 99;

/**
 * Publish this seat's forecast for this round: `leaks` counted leaks in her own rehearsal of her board.
 * @param {any} m @param {any} ps @param {number} leaks
 */
export function prtsPublishLeakForecast(m, ps, leaks) {
  if (!ps || !Number.isInteger(m?.round)) return;
  ps[LEAK_SIGNAL_FIELD] = { round: m.round, leak: (Number(leaks) || 0) > 0 };
}

/**
 * A forecast as it may arrive in a plan batch, checked: `{ round, leak }` with an integer round and a boolean, else null.
 * @param {any} raw
 * @returns {null | { round: number, leak: boolean }}
 */
export function validLeakSignal(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { round, leak } = raw;
  if (!Number.isInteger(round) || round < 1 || round > MAX_ROUND || typeof leak !== 'boolean') return null;
  return { round, leak };
}

/**
 * Whether a seat's last real battle leaked: a counted leak, or a result that was not perfect (a stand-in result of a
 * field nobody ran is not perfect). No result yet: true ("may leak").
 * @param {any} m @param {any} mate
 */
export function prtsLeakedLastRound(m, mate) {
  const results = m?.lastResults;
  const r = results && typeof results.get === 'function' ? results.get(mate?.playerId) : null;
  if (!r) return true;
  if (r.perfect === false) return true;
  return (r.leaked || []).some((l) => l && l.counted !== false);
}

/**
 * Whether `reader` takes `mate` to leak this round, by the read rule above.
 * @param {any} m @param {any} reader @param {any} mate
 */
export function prtsMateMayLeak(m, reader, mate) {
  const order = Array.isArray(m?.order) ? m.order : [];
  const earlier = order.indexOf(mate) >= 0 && order.indexOf(mate) < order.indexOf(reader);
  const own = mate?.[LEAK_SIGNAL_FIELD];
  if (earlier && own && own.round === m.round && typeof own.leak === 'boolean') return own.leak;
  return prtsLeakedLastRound(m, mate);
}

/** The alive teammates of `ps` (every other alive seat of the match). */
function teammatesOf(m, ps) {
  return (Array.isArray(m?.order) ? m.order : []).filter((p) => p && p !== ps && p.alive !== false);
}

/**
 * The hyper's condition (row RH2): every anchor teammate (an alive seat that is not a designated hyper; a human counts
 * as one) is taken to clear without a leak. True with no such teammate.
 * @param {any} m @param {any} ps
 */
export function prtsAnchorsQuiet(m, ps) {
  return teammatesOf(m, ps)
    .filter((p) => !prtsDesignatedPolicy(m, p).isPrimaryCarryRole())
    .every((p) => !prtsMateMayLeak(m, ps, p));
}

/**
 * The anchor's unite-phase sign (row RH5): some alive teammate is taken to leak, so a unite phase may come.
 * @param {any} m @param {any} ps
 */
export function prtsTeammateMayLeak(m, ps) {
  return teammatesOf(m, ps).some((p) => prtsMateMayLeak(m, ps, p));
}
