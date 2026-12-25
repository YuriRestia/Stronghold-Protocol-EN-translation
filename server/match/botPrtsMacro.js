// server/match/botPrtsMacro.js — Macro strategy for Native PRTS v2:
// her custom pick pool and the seed-drawn loadouts, Band draft, SP_DRAFT card picker,
// public-state co-op deconfliction, and dynamic Shop L6 leveling.
// Pure ESM (browser Worker safe): relative imports only, seeded m.rngBots() only (the loadout draw: its own
// deriveSeed streams), JSON state on ps.botStrategyState.

import { diyRecord, diySlot } from '../../shared/diy.js';
import { modZOf } from '../../shared/modZ.js';
import { createRng, deriveSeed } from '../sim/rng.js';
import { planOf } from './aiPlan.js';
import { pieceBonds } from './bondsMeta.js';
import { allianceRow, fieldControlSuppressorThreshold, obtainRepeatAlliance } from './botPrtsAllianceTable.js';
import { prtsBandFactor, prtsBandWorth } from './botPrtsDraft.js';
import { engineOpportunity } from './botPrtsEngine.js';
import { prtsLeakedLastRound, prtsTeammateMayLeak } from './botPrtsLeakSignal.js';
import { prtsBountyKillChance } from './botPrtsOdds.js';
import {
  prtsDesignatedPolicy,
  prtsEffectivePolicy,
  prtsPolicyForRole,
} from './botPrtsPolicy.js';
import {
  bandHyperAffinity,
  CUSTOM_KEEP_TIER,
  HYPER_BAND_ORDER,
  INVESTOR_BOND,
  isCarrySuited,
  isDuckLordBand,
  isHyperLeaningBand,
  isPagerBand,
  isTeamMedicBand,
  MIRA_BOND,
  prtsHyperMode,
  prtsHyperSlots,
  prtsTeamRoles,
  VISI_BOND,
} from './botPrtsRoles.js';
import { prtsSecondAlliances, secondAllianceTraceLine } from './botPrtsSecondAlliance.js';
import { engineLevelTarget, isHarmfulSupportMerge, traitsOf } from './botPrtsTraits.js';
import { PRTS_PROFILE_BANDS, prtsUnitRow } from './botPrtsUnitProfile.js';

export { HYPER_BAND_ORDER };

// ---- her custom (自选) picks: one pool, a loadout per match and seat (playbook DR7, DR7b) ----

const S2 = 1;
const S3 = 2;
const SLOT_5A = 'chess_char_5_diy1_a';
const SLOT_5B = 'chess_char_5_diy2_a';
const SLOT_6A = 'chess_char_6_diy1_a';
const SLOT_6B = 'chess_char_6_diy2_a';

/** The two tier 5 custom slots (data/backups.json `diy.slots`). */
export const PRTS_DIY_T5_SLOTS = Object.freeze([SLOT_5A, SLOT_5B]);
/** The two tier 6 custom slots: the `prts` profile's loadout (PRTS_DIY_T6). */
export const PRTS_DIY_T6_SLOTS = Object.freeze([SLOT_6A, SLOT_6B]);
/** All four custom slots, tier 5 then tier 6 (data order). */
export const PRTS_DIY_ALL_SLOTS = Object.freeze([...PRTS_DIY_T5_SLOTS, ...PRTS_DIY_T6_SLOTS]);

const poolPick = (charId, uniEquipId, skills, tableSlots) => Object.freeze({
  charId,
  uniEquipId,
  skills: Object.freeze(skills),
  tableSlots: Object.freeze(tableSlots),
});

/**
 * Her custom pick pool (a loadout is data, like a player's saved one): each operator with the module she fields, the
 * skill rule agreed with the owner on 2026-12-20 (playbook DR7b; `skills`: one index = that skill always, two = drawn
 * at even odds from the match seed; indices are 0-based as in the picks, S2 = 1, S3 = 2), and `tableSlots`, the slots
 * the profile table measures it in (tools/prts-unit-profiles.mjs diyPickItems: every skill of each). A slot of the
 * table is only where the row was measured, not where she may field it: any owned pick fits any slot. The table keys
 * a pick by its slot (botPrtsUnitProfile.js prtsDiyKey), and her loadouts (`prts`) fill the tier 6 slots, so every
 * pick lists at least one of them; Talulah, Kal'tsit Esperanta, Clementia and Angelina the Mellow Wish list both
 * (the owner asked for tier 6 rows on 2026-12-20; the two slots have the same tier and shop level,
 * data/backups.json `diy.slots`).
 * A pick fielded in a slot the table lacks reads as unmeasured (botPrtsUnitProfile.js prtsUnitLookup 'data').
 * Order: the table's lane damage rank at her agreed skill (version 10, last band), the ranking used when the match
 * has no table. Logos left the pool on the owner's decision of 2026-12-20 (eight picks).
 */
export const PRTS_DIY_POOL = Object.freeze([
  // Ch'en the Dawnstreak (Yan)
  poolPick('char_1050_chen3', 'uniequip_002_chen3', [S3], [SLOT_5B, SLOT_6B]),
  // Clementia (Ægir)
  poolPick('char_4231_clemnt', null, [S2, S3], [SLOT_5B, SLOT_6A, SLOT_6B]),
  // Wiš'adel
  poolPick('char_1035_wisdel', 'uniequip_002_wisdel', [S3], [SLOT_6A]),
  // Talulah
  poolPick('char_4247_oxi', null, [S3], [SLOT_5A, SLOT_6A, SLOT_6B]),
  // Kal'tsit Esperanta
  poolPick('char_1052_kalts2', null, [S2], [SLOT_5A, SLOT_6A, SLOT_6B]),
  // Morpheus (Victoria)
  poolPick('char_4152_morphs', 'uniequip_002_morphs', [S3], [SLOT_6B]),
  // Angelina the Mellow Wish (Siracusa)
  poolPick('char_1015_aglna2', null, [S2, S3], [SLOT_5B, SLOT_6A, SLOT_6B]),
  // Sakiko Togawa
  poolPick('char_4182_oblvns', 'uniequip_002_oblvns', [S3], [SLOT_6A]),
]);

/**
 * The round of the profile band the picks are ranked at: the last one (rounds 11-13), where a tier 6 custom piece
 * plays. Read when called (botPrtsUnitProfile.js is part of an import cycle through bot.js).
 */
const rankRound = () => PRTS_PROFILE_BANDS[PRTS_PROFILE_BANDS.length - 1][1];

/**
 * The skill a pool pick fields this match: its one agreed skill, or one of its skills at even odds from its own stream
 * (deriveSeed(match seed, `prts-diy:<operator>`): no shop, meta or bot stream is drawn, and a pick's draw does not
 * depend on the others in the pool or on the seat that holds it).
 * @param {number} seed the match seed
 * @param {{ charId: string, skills: readonly number[] }} entry a PRTS_DIY_POOL entry
 * @returns {number}
 */
export function prtsDiySkillFor(seed, entry) {
  const skills = entry.skills;
  if (skills.length <= 1) {
    return skills[0];
  }
  const rng = createRng(deriveSeed((Number(seed) >>> 0) || 1, `prts-diy:${entry.charId}`));
  return skills[Math.min(skills.length - 1, Math.floor(rng() * skills.length))];
}

/**
 * The profile table's damage grade of a pool pick at a skill, or null when the table has no row for it: the elite
 * form's last-band row of its highest-tier measured slot (a pick without a module reads the same in a tier 5 and a
 * tier 6 slot). `lane` = jobs.dealsRank (its share of the lane's HP flow, the reading her board needs use), `single` =
 * jobs.dealsSingleRank (the tie-break).
 * @param {object} gd GameData (raw data, chess) with the table
 * @param {{ charId: string, uniEquipId: string|null, tableSlots: readonly string[] }} entry
 * @param {number} skillIndex
 * @returns {{ lane: number, single: number } | null}
 */
export function prtsDiyGrade(gd, entry, skillIndex) {
  if (!gd?.raw) {
    return null;
  }
  const slots = entry.tableSlots
    .map((id) => diySlot(id, gd.raw))
    .filter(Boolean)
    .sort((a, b) => b.tier - a.tier);
  const pick = { charId: entry.charId, skillIndex, uniEquipId: entry.uniEquipId };
  for (const slot of slots) {
    const row = prtsUnitRow(gd, slot.goldenId, { round: rankRound(), diy: pick });
    if (row?.jobs) {
      return { lane: Number(row.jobs.dealsRank) || 0, single: Number(row.jobs.dealsSingleRank) || 0 };
    }
  }
  return null;
}

/**
 * The alliances of a pool pick: `bonds`, its composed record's bonds (shared/diy.js diyRecord: derived from the
 * operator's factions), and `core`, those that are core alliances; both [] without data.
 */
function alliancesOf(gd, entry) {
  if (!gd?.raw) {
    return { bonds: [], core: [] };
  }
  let rec;
  try {
    rec = diyRecord(entry.tableSlots[0], { charId: entry.charId, skillIndex: entry.skills[0], uniEquipId: entry.uniEquipId }, { elite: false, data: gd.raw });
  } catch {
    rec = null;
  }
  const bonds = Array.isArray(rec?.bonds) ? [...rec.bonds] : [];
  return { bonds, core: bonds.filter((b) => gd.bond?.(b)?.isCore) };
}

/**
 * Whether a ranked pick is banned this match, given `off`, the alliances switched off (the drawn bans and the mode's
 * static list, MatchCore.js setup): every core alliance it has is off, or every alliance it has is off, in which case
 * the game gives it no stock at all (server/match/player/diy.js buildDiyStock). A pick with no alliance, or with only
 * the never-banned 协防 (emptyShip), is never banned.
 * @param {{ bonds: string[], core: string[] }} row
 * @param {Set<string>} off
 */
function isBannedPick(row, off) {
  const allOff = (list) => list.length > 0 && list.every((b) => off.has(b));
  return allOff(row.core) || allOff(row.bonds);
}

/**
 * The pool in her loadout order for a match: each pick with its skill this match (prtsDiySkillFor), ranked by the table
 * grade at that skill (lane damage, then single target), the pool order breaking ties and ranking what the table lacks.
 * @param {number} seed
 * @param {object|null} gd
 */
export function prtsDiyRanked(seed, gd) {
  const rows = PRTS_DIY_POOL.map((entry, order) => {
    const skillIndex = prtsDiySkillFor(seed, entry);
    const { bonds, core } = alliancesOf(gd, entry);
    return { entry, order, skillIndex, grade: prtsDiyGrade(gd, entry, skillIndex), bonds, core };
  });
  const lane = (r) => (r.grade ? r.grade.lane : -Infinity);
  const single = (r) => (r.grade ? r.grade.single : -Infinity);
  return rows.sort((a, b) => lane(b) - lane(a) || single(b) - single(a) || a.order - b.order);
}

/**
 * A seat's loadout for the match (playbook DR7): the team's PRTS seats draft the ranked pool (prtsDiyRanked) in a snake
 * order over `slots.length` rounds, starting from a seat drawn from the seed (deriveSeed(seed, 'prts-diy-order')), so
 * every seat gets a strong and a weaker pick and the team fields as much of the pool as it can (the game allows one pick
 * on several players: each has its own stock, shared/diy.js validateDiyPicks checks one roster). A seat never takes an
 * operator twice (one owned operator fills one slot) nor a second pick of a core alliance it already holds. The
 * match's bans (`off`, the alliances switched off: they come from the seed, drawn at setup before the loadouts,
 * MatchCore.js) steer the draft, the owner's decision of 2026-12-20: a seat takes, in this order, the best fitting pick
 * that is not banned (isBannedPick) and no teammate holds; then a pick with no core alliance a teammate holds (a pick of
 * 协防 alone is never banned); then any pick that is not banned; then what is left, banned picks last. Each pick goes
 * to a free slot the table measured it in, else to the first free slot. Same seed, seat, team, slots and bans: the
 * same loadout. With nothing banned it is the draft of before (untaken picks first, in rank order) up to which
 * teammate's pick a seat shares once the pool runs out (one with no core alliance first): the `prts` profile's two
 * tier 6 slots on up to four seats never run it out.
 * @param {{ seed: number, seat: number, teamSeats?: number[], slots: readonly string[], gd?: object|null,
 *   off?: Iterable<string> }} opts
 * @returns {Readonly<Record<string, { charId: string, skillIndex: number, uniEquipId: string|null }>>}
 */
export function prtsDiyLoadout({ seed, seat, teamSeats = [seat], slots, gd = null, off = [] }) {
  const team = [...new Set([...teamSeats, seat])].sort((a, b) => a - b);
  const offSet = new Set(off);
  const ranked = prtsDiyRanked(seed, gd).map((r) => ({ ...r, banned: isBannedPick(r, offSet) }));
  const start = Math.floor(createRng(deriveSeed((Number(seed) >>> 0) || 1, 'prts-diy-order'))() * team.length);
  const forward = team.map((_, i) => team[(start + i) % team.length]);
  const held = new Map(team.map((s) => [s, []]));
  const taken = new Set();
  // the steps of a seat's pick, first match wins (each over the ranked pool, among the picks that fit the seat)
  const steps = [
    (r) => !r.banned && !taken.has(r.entry.charId),
    (r) => !r.banned && r.core.length === 0,
    (r) => !r.banned,
    (r) => !taken.has(r.entry.charId),
    () => true,
  ];
  for (let round = 0; round < slots.length; round++) {
    for (const s of round % 2 ? [...forward].reverse() : forward) {
      const mine = held.get(s);
      const fits = (r) => !mine.some((x) => x.entry.charId === r.entry.charId)
        && !r.core.some((b) => mine.some((x) => x.core.includes(b)));
      let pick = null;
      for (const step of steps) {
        pick = ranked.find((r) => fits(r) && step(r)) ?? null;
        if (pick) {
          break;
        }
      }
      if (pick) {
        mine.push(pick);
        taken.add(pick.entry.charId);
      }
    }
  }
  // the picks with a measured slot among these take it first (her match decisions read a pick's row by its slot), in
  // draft order; the rest fill the slots left
  const out = {};
  const put = (r, slot) => {
    out[slot] = Object.freeze({ charId: r.entry.charId, skillIndex: r.skillIndex, uniEquipId: r.entry.uniEquipId });
  };
  const rest = [];
  for (const r of held.get(seat)) {
    const slot = slots.find((id) => !(id in out) && r.entry.tableSlots.includes(id));
    if (slot) {
      put(r, slot);
    } else {
      rest.push(r);
    }
  }
  for (const r of rest) {
    put(r, slots.find((id) => !(id in out)));
  }
  return Object.freeze(Object.fromEntries(slots.filter((id) => id in out).map((id) => [id, out[id]])));
}

/**
 * The loadout of PRTS seat `seat` in match `m` (MatchCore setup, the profile's diyPicksFor): its team is every bot seat
 * of its squad played by the same strategy; a human seat is never in it (a human, under AI 托管 or not, keeps the picks
 * the seat brought: MatchCore asks only bot seats, and a human's picks come from its seat, PlayerState). The bans are
 * the match's own (`disabledBonds` + `staticInactiveBonds`), which MatchCore.js sets from the seed's setup stream
 * (pool.js drawDisabledBonds on rngSetup) just before it asks for the loadouts; a match without them (a tool's stub)
 * drafts with none. Without a match: seed 1, the seat alone, no table, no bans.
 * @param {any} m the match (seed, order, botFor, gd, squads, disabledBonds, staticInactiveBonds) or null
 * @param {number} seat
 * @param {readonly string[]} slots
 */
export function prtsDiyPicksFor(m, seat, slots) {
  if (!m?.order) {
    return prtsDiyLoadout({ seed: 1, seat, slots });
  }
  const self = m.order.find((p) => p.seat === seat) ?? null;
  const botId = self && typeof m.botFor === 'function' ? m.botFor(self)?.id ?? null : null;
  const squad = m.squads && self ? self.squad : null;
  const teamSeats = m.order
    .filter((p) => p.isBot && (squad == null || p.squad === squad) && (typeof m.botFor !== 'function' || m.botFor(p)?.id === botId))
    .map((p) => p.seat);
  // an array on a live match (MatchCore.js); a Set is read the same
  const listOf = (x) => (Array.isArray(x) || x instanceof Set ? [...x] : []);
  const off = [...listOf(m.disabledBonds), ...listOf(m.staticInactiveBonds)];
  return prtsDiyLoadout({ seed: m.seed, seat, teamSeats, slots, gd: m.gd, off });
}

const TEAM_ANCHOR_BAND = 'band_sarkazb';
const KJERAG_BOND = 'kjeragShip';

const HUMAN_HYPER_BANDS = new Set([
  ...HYPER_BAND_ORDER,
  'band_bpipe',
  'band_shining',
]);

const ROLE_ENGINE_BONDS = Object.freeze([INVESTOR_BOND, VISI_BOND, MIRA_BOND]);

const COOP_BAND_SCORE = Object.freeze({
  band_justin: 100,
  band_mlyss: 99,
  band_sciurus: 98,
  band_amiya: 97,
  band_emperor: 96,
  band_duyaoy: 95,
  band_damaztic: 94,
  band_jesica: 93,
  band_clementia: 91,
  band_paganini: 88,
  band_lisa: 84,
  band_chiave: 82,
  band_amedic: 78,
  band_sarkazb: 72,
  band_pith: 70,
  band_mlynar: 68,
  band_bldsk: 66,
  band_narant: 64,
  band_pepe: 62,
  band_cannot: 60,
  band_cathy: 58,
});

// Bot tuning (playbook row 7b): her co-op pick when the team still needs a hyper strategy. Suzuran first ("naturally
// so good for hypercarry", the owner, 2026-12-19), then the other hyper-leaning strategies by hyper affinity
// (botPrtsRoles.js HYPER_AFFINITY). A strategy not listed scores half its affinity.
const HYPER_PICK_SCORE = Object.freeze({
  band_lisa: 100,
  band_jesica: 98,
  band_mlyss: 96,
  band_duyaoy: 94,
  band_cannot: 92,
});

// Bot tuning: when she picks for an anchor seat, COOP_BAND_SCORE less this share of the strategy's hyper affinity, so
// hyper-leaning strategies drop below the anchor-leaning ones.
const ANCHOR_AFFINITY_WEIGHT = 0.5;

// Bot tuning: the score a strategy loses per unit of worth the match's bans take (botPrtsDraft.js prtsBandWorth): the
// top hyper pick score (HYPER_PICK_SCORE band_lisa), so a strategy left with nothing loses a whole top pick.
const BAN_WORTH_WEIGHT = 100;
// The most ban-moved strategies one draft trace line lists.
const BAN_TRACE_MAX = 4;

const SOLO_BAND_SCORE = Object.freeze({
  band_amiya: 98,
  band_bldsk: 96,
  band_mlyss: 95,
  band_sarkazb: 92,
  band_damaztic: 90,
  band_justin: 88,
  band_cannot: 78,
  band_jesica: 76,
  band_emperor: 74,
  band_duyaoy: 72,
  band_lisa: 71,
});

export const BOND_ITEM_BY_BOND = Object.freeze({
  victoriaShip: 'chess_item_1_01_e_a',
  steadShip: 'chess_item_1_02_e_a',
  indomShip: 'chess_item_2_01_e_a',
  sargonShip: 'chess_item_2_04_e_a',
  siracusaShip: 'chess_item_3_01_e_a',
  preciShip: 'chess_item_3_02_e_a',
  yanShip: 'chess_item_3_04_e_a',
  swiftShip: 'chess_item_3_05_e_a',
  egirShip: 'chess_item_3_07_e_a',
  arcaneShip: 'chess_item_3_08_e_a',
  raidShip: 'chess_item_3_11_e_a',
  kazimierzShip: 'chess_item_4_07_e_a',
  lateranoShip: 'chess_item_4_08_e_a',
  kjeragShip: 'chess_item_5_02_e_a',
});

// Row 6i: the stack item is the ID tag alone (data/items.json chess_item_1_04_e_a, category STACK:
// use_equip_reward_char_chess_bond_layer, +3 stacks to the carrier's alliances). The Simple Communicator
// (chess_item_2_06_e_a, use_equip_reward_char_chess_with_same_bond) and the paging module (chess_item_4_01_e_a,
// use_equip_reward_special_goods_char_chess) give operators (category RECRUIT), not stacks.
export const PRTS_STACK_ITEMS = Object.freeze([
  'chess_item_1_04_e_a',
]);

export const PRTS_RECRUIT_ITEMS = Object.freeze([
  'chess_item_2_06_e_a',
  'chess_item_4_01_e_a',
]);

export const PRTS_COIN_ITEMS = Object.freeze([
  'chess_item_2_07_e_a',
  'chess_item_3_12_e_a',
]);

export const PRTS_EARLY_DOLL = 'chess_item_2_05_e_a';
export const PRTS_MORPH_ITEM = 'chess_item_6_09_e_a';

export const PRTS_LEVEL_TARGET = Object.freeze([
  1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 5, 6, 6, 6, 6,
]);

export function tryAction(fn) {
  try {
    const r = fn();
    return !!(r && r.ok);
  } catch {
    return false;
  }
}

export function gdOf(m, ps) {
  return ps?.gd || m.gd;
}

/**
 * True for a seat the AI plays: a bot, a human who handed the seat to the AI (AI 托管, `autoplay`) or a human who left
 * (PlayerState `botControlled`).
 */
export function isAiSeat(p) {
  return !!p && !!(p.isBot || p.autoplay || p.left);
}

export function prtsState(ps) {
  if (!ps.botStrategyState || typeof ps.botStrategyState !== 'object') {
    ps.botStrategyState = {};
  }
  if (!ps.botStrategyState.prts || typeof ps.botStrategyState.prts !== 'object') {
    ps.botStrategyState.prts = {};
  }
  return ps.botStrategyState.prts;
}

/**
 * Playbook UV19: her second alliances, best first, from a seat state or a buy context (`seconds`, set by
 * buildPrtsRoundPlan; a state written before the list existed has only `second`). `second` is always the first of
 * them, for the readers that take one (bot.js's layout helpers).
 */
export function prtsSecondList(src) {
  if (Array.isArray(src?.seconds)) return src.seconds;
  return src?.second ? [src.second] : [];
}

/** Playbook UV19: true when `bondId` is one of the second alliances of a seat state or buy context. */
export function isPrtsSecond(src, bondId) {
  return !!bondId && prtsSecondList(src).includes(bondId);
}

// Row 6e, bot tuning (Yuri's rule): a merge's reward offer is of tier min(shop level + 1, 6) (gamedata.js rewardOffer
// tierOffset 1, player/acquire.js pushRewardOffer), so a merge below shop level 3 brings a tier 2 or 3 pick, cheap and
// easy to get later. Below MERGE_HOLD_BELOW_LEVEL the pair is held and its third copy left in the shop.
export const MERGE_HOLD_BELOW_LEVEL = 3;
// Bot tuning: at or under this LP the merged unit is needed to survive and merges at once (prtsLevelUp's bleedingWeak
// line, lp <= 14).
export const MERGE_HOLD_MAX_DANGER_LP = 14;

/**
 * Row 6e: true when buying `chessId` would complete a merge (the game merges the third copy on arrival,
 * player/acquire.js acquireChess → _mergeChess, so a merge is delayed by not buying that copy) and the merge should
 * wait for a higher shop level: below MERGE_HOLD_BELOW_LEVEL, before the boss round, with LP above
 * MERGE_HOLD_MAX_DANGER_LP and at least two free hand slots (a bench down to its last slot merges: the merge frees two;
 * a full hand cannot buy at all, docs/design/match.md §6.2). A custom (自选) operator merges at once (row 6q).
 * Row SP17: `completes` / `freeHand` replace the seat's own merge check and free hand slots for a copy a spending plan
 * buys after others of the same shop (the copies before it are not owned yet).
 */
export function prtsHoldMerge(m, ps, chessId, { completes = null, freeHand = null } = {}) {
  if (!ps || typeof ps.completesChessMerge !== 'function') return false;
  if (!(completes ?? ps.completesChessMerge(chessId))) return false;
  const gd = gdOf(m, ps);
  const rec = gd.chess(chessId);
  if (!rec || rec.isGolden || rec.diyFor) return false;
  if (isHarmfulSupportMerge(m, ps, gd, chessId)) return true;
  if ((ps.shop?.level ?? 1) >= MERGE_HOLD_BELOW_LEVEL) return false;
  if (m.round >= gd.bossRound) return false;
  if ((ps.lp ?? 0) <= MERGE_HOLD_MAX_DANGER_LP) return false;
  return (freeHand ?? (ps.hand || []).filter((p) => !p).length) >= 2;
}

/** Row 6e: true when buying `chessId` completes a merge she takes now (prtsHoldMerge does not hold it). */
export function prtsMergesNow(m, ps, chessId) {
  return !!ps?.completesChessMerge?.(chessId) && !prtsHoldMerge(m, ps, chessId);
}

/**
 * Opt-in PRTS decision trace emitter for the replay Thought Bubble; zero-cost no-op when untraced.
 */
export function emitPrtsTrace(m, ps, entry) {
  if (!m?.onBotTrace || typeof m.recordBotTrace !== 'function' || m._botPrtsPlanning) return;
  m.recordBotTrace(ps, entry);
}

export function isBondBlocked(m, gd, bondId) {
  if (!bondId || gd.modeInactiveBonds?.has(bondId)) return true;
  const drawn = m?.disabledBonds;
  if (!drawn) return false;
  if (drawn instanceof Set) return drawn.has(bondId);
  return Array.isArray(drawn) && drawn.includes(bondId);
}

export const TEAM_SUSTAIN_SUBS = new Set(['incantationmedic', 'guardian', 'bard', 'watchman']);
export const SELF_SUSTAIN_SUBS = new Set(['musha', 'reaper', 'unyield', 'dollkeeper', 'executor']);

export function isHealerRec(c) {
  return !!c && (c.dmgType === 'heal' || c.attackKind === 'heal');
}

/**
 * Dual-purpose & dedicated team sustain providers:
 * pure Medics (`isHealerRec`) plus Incantation Medics (e.g. Vendela/Titi),
 * Guardians (e.g. Blemishine/Gummy/Saria), and Bards — excluding selfish
 * solo healers like Musha/Reaper (`isSelfSustainRec`).
 */
export function isTeamSustainRec(c) {
  return isHealerRec(c) || (!!c && TEAM_SUSTAIN_SUBS.has(c.subProfessionId));
}

const utilityHealerMemo = new WeakMap();
const CLASS_ONLY_BUFF_CLAUSE_RE = /[^。；|]*【[^】]+】职业干员[^。；|]*/g;
const ALLY_SP_UTILITY_RE = /(?:友方|干员|单位|我方)[^。；|]{0,20}技力/;

/**
 * True when a healer record also brings a general-ally SP recovery utility aura/battery
 * or is a Bard (excluding class-restricted buffs such as Medic-only ASPD).
 * Pure data check (P1), cached per record object (playbook J3 #2).
 */
export function isUtilityHealerRec(rec) {
  if (!rec || typeof rec !== 'object') return false;
  const hit = utilityHealerMemo.get(rec);
  if (hit !== undefined) return hit;
  if (rec.subProfessionId === 'bard') {
    utilityHealerMemo.set(rec, true);
    return true;
  }
  const chunks = [];
  if (rec.trait?.desc) chunks.push(String(rec.trait.desc));
  for (const t of rec.talents || []) {
    if (t?.desc) chunks.push(String(t.desc));
  }
  for (const s of rec.skills || []) {
    if (s?.desc) chunks.push(String(s.desc));
  }
  const text = chunks.map((ch) => ch.replace(CLASS_ONLY_BUFF_CLAUSE_RE, '')).join(' | ');
  const v = ALLY_SP_UTILITY_RE.test(text);
  utilityHealerMemo.set(rec, v);
  return v;
}

export function isSelfSustainRec(c) {
  return !!c && SELF_SUSTAIN_SUBS.has(c.subProfessionId);
}

export function topBondThreshold(gd, bondId) {
  const th = gd.bond(bondId)?.thresholds;
  return Array.isArray(th) && th.length ? th[th.length - 1] : Infinity;
}

export function poolReachCount(m, gd, bondId, ownedBases = null, maxTier = 6) {
  let count = 0;
  for (const [id, entry] of m.pool?.entries || []) {
    if (!(entry.left > 0) || entry.tier > maxTier) continue;
    const base = gd.baseIdOf(id);
    if (ownedBases?.has(base)) continue;
    const rec = gd.chess(id);
    if ((rec?.bonds || []).includes(bondId)) count++;
  }
  return count;
}

/** Count owned morph items (`canGiveBond`) across equipped items, hand, and temp. */
export function countOwnedMorphs(gd, ps) {
  if (!gd || !ps) return 0;
  let n = 0;
  for (const piece of ps.allChess?.() || []) {
    for (const it of piece.items || []) {
      if (gd.item?.(it.id)?.canGiveBond) n++;
    }
  }
  for (const p of [...(ps.hand || []), ...(ps.temp || [])]) {
    if (p?.kind === 'item' && gd.item?.(p.id)?.canGiveBond) n++;
  }
  return n;
}

/** Count owned non-morph emblem items (`giveBondId === bondId`) across equipped items, hand, and temp. */
export function countOwnedEmblemsFor(gd, ps, bondId) {
  if (!gd || !ps || !bondId) return 0;
  let n = 0;
  for (const piece of ps.allChess?.() || []) {
    for (const it of piece.items || []) {
      const rec = gd.item?.(it.id);
      if (rec && !rec.canGiveBond && rec.giveBondId === bondId) n++;
    }
  }
  for (const p of [...(ps.hand || []), ...(ps.temp || [])]) {
    if (p?.kind !== 'item') continue;
    const rec = gd.item?.(p.id);
    if (rec && !rec.canGiveBond && rec.giveBondId === bondId) n++;
  }
  return n;
}

/** True if the seat holds at least one morph item (`canGiveBond`), equipped or loose. */
export function hasOwnedMorph(gd, ps) {
  return countOwnedMorphs(gd, ps) > 0;
}

/** True if the seat owns a piece whose active module grants free emblem bonding (`isoFree`). */
export function hasFreeBondItem(gd, ps) {
  if (!gd || !ps) return false;
  return (ps.allChess?.() || []).some((p) => {
    if (!p || p.kind !== 'chess') return false;
    const rec = gd.chess?.(p.id);
    return !!(rec && rec.module && rec.module.active && modZOf(rec.module.id)?.isoFree);
  });
}

/** True if the band's own data grants a morph (`canGiveBond`) item. */
export function bandGrantsMorph(gd, bandId) {
  const band = gd?.band?.(bandId);
  if (!band) return false;
  const buffs = Array.isArray(band.buffs) ? band.buffs : [];
  if (buffs.some((b) => !!gd.item?.(b?.bbStr?.chess)?.canGiveBond)) return true;
  return !!gd.item?.(band.params?.chess)?.canGiveBond;
}

export function ownedBandSummary(m, ps) {
  const gd = gdOf(m, ps);
  const counts = new Map();
  const bases = new Set();
  const bondsByBase = new Map();
  let hasMani = false;
  for (const piece of ps.allChess()) {
    const base = gd.baseIdOf(piece.id);
    bases.add(base);
    let set = bondsByBase.get(base);
    if (!set) {
      set = new Set();
      bondsByBase.set(base, set);
    }
    for (const bondId of pieceBonds(gd, piece, m.rules)) {
      if (!bondId) continue;
      set.add(bondId);
      if (gd.bond?.(bondId)?.activeType === 'MANI' && !isBondBlocked(m, gd, bondId)) {
        hasMani = true;
      }
    }
  }
  for (const set of bondsByBase.values()) {
    for (const bondId of set) {
      counts.set(bondId, (counts.get(bondId) || 0) + 1);
    }
  }
  // Harmony rule (bondsMeta.js:121-127): +1 total to every unblocked core bond with >= 1 member.
  if (hasMani) {
    for (const [bondId, count] of counts.entries()) {
      if (count >= 1 && gd.bond?.(bondId)?.isCore && !isBondBlocked(m, gd, bondId)) {
        counts.set(bondId, count + 1);
      }
    }
  }
  return { counts, bases };
}

export function bandEffectId(gd, id) {
  return gd.band(id)?.effectRef ?? id;
}

function bandTakenByOther(m, ps, bandId) {
  if (typeof m.bandTaken === 'function' && m.bandTaken(bandId, ps.playerId)) return true;
  return (m.order || []).some((mate) => mate && mate !== ps && mate.bandId === bandId);
}

export function collectPublicTeammateClaims(m, ps, gd) {
  const claimed = new Set();
  if (!ps || m.isSolo) return claimed;
  const ownBandBonds = new Set(gd.bandBondIds(ps.bandId));
  const selfPolicy = prtsDesignatedPolicy(m, ps);
  const mates = typeof m.alivePlayers === 'function' ? m.alivePlayers() : (m.order || []);
  for (const mate of mates) {
    if (!mate || mate === ps || mate.alive === false) continue;
    for (const bondId of gd.bandBondIds(mate.bandId)) {
      if (gd.bond(bondId)?.isCore && !isBondBlocked(m, gd, bondId) && !ownBandBonds.has(bondId)) {
        claimed.add(bondId);
      }
    }
    const mateIsHyper = prtsDesignatedPolicy(m, mate).isPrimaryCarryRole();
    for (const bondId of gd.bondIds) {
      const bond = gd.bond(bondId);
      if (!bond?.isCore || isBondBlocked(m, gd, bondId) || ownBandBonds.has(bondId)) continue;
      const stripCount = mate.bonds?.[bondId]?.count || 0;
      const stripActive = !!mate.bonds?.[bondId]?.active;
      const mateLayers = mate.layers?.[bondId] || 0;
      let mateBasesCount = 0;
      if (!stripActive && stripCount < 3 && mate.board instanceof Map && mate.board.size > 0) {
        const mateBases = new Set();
        for (const piece of mate.board.values()) {
          if (piece?.kind !== 'chess') continue;
          const base = gd.baseIdOf(piece.id);
          if (mateBases.has(base)) continue;
          const rec = gd.chess(piece.id);
          if ((rec?.bonds || []).includes(bondId)) mateBases.add(base);
        }
        mateBasesCount = mateBases.size;
      }
      if (!stripActive && stripCount < 3 && mateBasesCount < 3) continue;
      if (selfPolicy.shouldSkipWeakMateClaim({
        round: m.round,
        mateIsHyper,
        stripCount,
        mateLayers,
      })) continue;
      claimed.add(bondId);
    }
  }
  return claimed;
}

/** True when any seat of the match holds Touch (band_amedic, by its effect id). */
export function hasTeamMedic(m, gd = null) {
  return (m?.order || []).some((p) => p && isTeamMedicBand(gd || gdOf(m, p), p.bandId));
}

/** True when the stage contains any infection tile (`tile_infection`). */
export function hasInfectionTiles(m) {
  return Object.values(m?.stage?.tiles || {}).some(
    (t) => t?.special === 'infection' || t?.tileKey === 'tile_infection',
  );
}

/**
 * Reads `auto_chess_change_map` golden-chess conditions across all team bands:
 * - `minElites`: smallest elite count required by a `golden_chess_ge` buff (null if none);
 * - `hasReserve`: true when a `golden_chess_le` buff supplies a free reserve healer below that threshold.
 */
function teamMedicBuffInfo(m, data) {
  let minElites = null;
  let hasReserve = false;
  for (const p of m.order || []) {
    if (!p?.bandId) continue;
    const band = data.band?.(p.bandId);
    const ref = band?.effectRef ? data.band(band.effectRef) : null;
    for (const buff of [...(band?.buffs || []), ...(ref?.buffs || [])]) {
      if (buff?.key !== 'auto_chess_change_map') continue;
      const cond = String(buff?.bbStr?.common_condition || '');
      if (/golden_chess_ge$/.test(cond)) {
        const cnt = Math.max(0, Math.trunc(Number(buff?.bb?.cnt) || 0));
        minElites = minElites == null ? cnt : Math.min(minElites, cnt);
      } else if (/golden_chess_le$/.test(cond)) {
        hasReserve = true;
      }
    }
  }
  return { minElites, hasReserve };
}

/**
 * True when a team-medic strategy (a band whose `auto_chess_change_map` buffs upgrade to a team healer on a
 * golden-chess count condition, `data/bands.json`) actually covers seat `ps`: the seat holds at least the required
 * count of elite/golden operators (`cnt` read from the band's buff data, never hard-coded). If a lobby has the band
 * with no `*_ge` golden-chess condition, it covers every seat unconditionally.
 */
export function teamMedicCoversSeat(m, ps, gd = null) {
  if (!m || !ps) return false;
  const data = gd || gdOf(m, ps);
  if (!hasTeamMedic(m, data)) return false;
  const { minElites } = teamMedicBuffInfo(m, data);
  if (minElites == null) return true;
  const elites = ps.allChess().filter((piece) => piece?.kind === 'chess' && data.isGolden(piece.id)).length;
  return elites >= minElites;
}

/**
 * True when a team-medic strategy's pre-upgrade free reserve healer (`golden_chess_le`) is active on seat `ps`
 * because the seat has not yet reached the elite threshold for full coverage.
 */
export function teamMedicReserveActive(m, ps, gd = null) {
  if (!m || !ps) return false;
  const data = gd || gdOf(m, ps);
  if (!hasTeamMedic(m, data)) return false;
  const { hasReserve } = teamMedicBuffInfo(m, data);
  return hasReserve && !teamMedicCoversSeat(m, ps, data);
}

/**
 * True when the lobby's team-medic strategy sufficiently covers seat `ps` right now:
 * - full upgrade (`teamMedicCoversSeat`) always covers;
 * - the free reserve healer (`teamMedicReserveActive`) covers healthy early/mid waves (round < 8, no infection
 *   tiles, LP > 14, fewer than 3 leaks last round, and no operator deaths in this round's rehearsal);
 * - once pressure exceeds the reserve healer, returns false so the seat drafts 1 backup sustain unit until upgraded.
 */
export function teamMedicSufficient(m, ps, gd = null) {
  if (!m || !ps) return false;
  const data = gd || gdOf(m, ps);
  if (teamMedicCoversSeat(m, ps, data)) return true;
  if (!teamMedicReserveActive(m, ps, data)) return false;
  const lastRes = m.lastResults instanceof Map ? m.lastResults.get(ps.playerId) : null;
  const lastLeaks = Array.isArray(lastRes?.leaked) ? lastRes.leaked.length : 0;
  const bleedDeaths = prtsState(ps).bleed?.round === m.round ? (prtsState(ps).bleed?.deaths || 0) : 0;
  return m.round < 8
    && !hasInfectionTiles(m)
    && (ps.lp ?? 0) > 14
    && lastLeaks < 3
    && bleedDeaths === 0;
}

/**
 * True when any co-op teammate drafted Duck Lord (`band_ducklord`), which replaces random
 * wave units across all players' boards with stealth/heavy Duck units from Round 5 onward.
 */
export function hasDuckLordLobby(m, gd = null) {
  if (!m || m.isSolo) return false;
  return (m.order || []).some((mate) => {
    if (!mate?.bandId) return false;
    return isDuckLordBand(gd || gdOf(m, mate), mate.bandId);
  });
}

/**
 * Conditional Touch (band_amedic) selector for co-op, asked only when her pick is for an anchor seat (pickPrtsBand):
 * - Never duplicates an already-picked Touch (a human's included), only from the selectable `candidates`, and defers
 *   if a departed seat will take it.
 * - Two PRTS seats or more (alive seats the AI plays, isAiSeat): the first anchor pick of the team takes Touch (the
 *   owner's call, 2026-12-19: her own 4-PRTS draft is 1 hyper + Touch support + 2 anchors in the auto mode, 2 hypers +
 *   1 anchor + Touch with `prtsHypers` 2). Her hyper picks come first
 *   (prtsPickWantsHyper fills the hyper slots before any anchor pick), so Touch never displaces one, and the draft
 *   order (shuffled, rngDraft) decides which seat it is, not the seat number; taking it at the first anchor pick also
 *   means a later pick (another anchor, a seat whose turn times out) cannot leave the team without it.
 * - Lone AI seat beside humans: steps into Touch when >=2 humans drafted fragile low-LP strategies
 *   (avg start LP <= 24), otherwise drafts by the anchor ranking.
 */
export function shouldDraftTeamMedic(m, ps, gd, candidates) {
  const medicBand = candidates.find((id) => isTeamMedicBand(gd, id));
  if (!medicBand) return null;

  const order = m.order || [];
  const mates = order.filter((p) => p && p !== ps);
  const pickedMates = mates.filter((p) => !!p.bandId);
  const unpickedMates = mates.filter((p) => !p.bandId);
  if (pickedMates.some((p) => isTeamMedicBand(gd, p.bandId))) return null;
  if (unpickedMates.some((p) => p.alive === false)) return null;

  const prtsSeats = 1 + mates.filter((p) => p.alive !== false && isAiSeat(p)).length;
  if (prtsSeats >= 2) return medicBand;

  // In lone-bot human lobbies, take Touch only for fragile low-LP human scalers (avgStartLp <= 24).
  const pickedHumans = pickedMates.filter((p) => !p.isBot);
  if (pickedHumans.length >= 2) {
    const avgStartLp = pickedHumans.reduce((sum, h) => sum + (gd.startLp(h.bandId) || 25), 0) / pickedHumans.length;
    if (avgStartLp <= 24) return medicBand;
  }
  return null;
}

/**
 * True when the co-op seat `ps`, about to pick its strategy, should pick a hyper-leaning one: the team's PRTS hyper
 * slots (botPrtsRoles.js prtsHyperSlots, from the alive seats as they stand: the humans' strategies picked so far
 * count, an unpicked human counts as no hyper) are not yet filled by the hyper-leaning strategies other AI seats
 * picked. Public state only, so the team ends with about the forced target (`prtsHypers` 1 or 2) of hyper-leaning
 * strategies whatever the draft order; the role then follows the strategy (prtsTeamRoles).
 * In the auto mode (the default, prtsHyperMode) she wants a hyper pick only while no strategy the team holds is
 * carry-suited (a human's hyper-leaning one, or another AI seat's whose affinity × ban worth reaches
 * CARRY_SUITED_AFFINITY): her own draft aims at one carry, and the team's first anchor pick then takes Touch. A dented
 * first carry pick lets the next one try again, never past the hyper slots of a forced 2.
 */
export function prtsPickWantsHyper(m, ps, gd = gdOf(m, ps)) {
  const alive = (m.order || []).filter((p) => p && (p === ps || p.alive !== false));
  const ai = alive.filter((p) => p === ps || isAiSeat(p));
  const humans = alive.filter((p) => p !== ps && !isAiSeat(p));
  const hyperHumans = humans.filter((p) => isHyperLeaningBand(gd, p.bandId)).length;
  const mates = ai.filter((p) => p !== ps);
  const held = mates.filter((p) => isHyperLeaningBand(gd, p.bandId)).length;
  const team = { prts: ai.length, humans: humans.length, hyperHumans };
  const mode = prtsHyperMode(m);
  if (mode !== 'auto') return held < prtsHyperSlots({ ...team, target: mode });
  if (hyperHumans > 0) return false;
  if (mates.some((p) => isCarrySuited(gd, p.bandId, prtsBandFactor(m, gd, p.bandId)))) return false;
  return held < prtsHyperSlots(team);
}

/**
 * PRTS Band draft picker: deterministic 1 m.rngBots() draw, public-state teammate deconfliction. In co-op she picks by
 * role fit (prtsPickWantsHyper): a hyper pick ranks HYPER_PICK_SCORE (Suzuran first), an anchor pick ranks
 * COOP_BAND_SCORE less ANCHOR_AFFINITY_WEIGHT × the strategy's hyper affinity, and only an anchor pick may take Touch
 * (shouldDraftTeamMedic: the team's first anchor pick with two PRTS seats or more, the lone-AI-seat rule otherwise). A
 * departed seat keeps band_amedic. Every score loses (1 − worth) × BAN_WORTH_WEIGHT, the worth of the strategy under
 * the match's bans for the role she picks for (botPrtsDraft.js prtsBandWorth; a strategy whose effect needs a banned
 * alliance is worth 0 and not drafted); with no ban touching a strategy its score is as before.
 */
export function pickPrtsBand(m, ps) {
  const gd = gdOf(m, ps);
  const ids = gd.bandIds();
  const jitter = m.rngBots() * 1e-4;
  if (!ids.length) return gd.defaultBandId;

  const isValidBand = (id) => {
    if (bandTakenByOther(m, ps, id)) return false;
    return prtsBandWorth(m, gd, id).factor > 0;
  };
  const validIds = ids.filter(isValidBand);
  const candidates = validIds.length ? validIds : ids.filter((id) => !bandTakenByOther(m, ps, id));
  if (!candidates.length) return gd.defaultBandId;
  const banMoved = [];
  const banScore = (id, role) => {
    const w = prtsBandWorth(m, gd, id, role);
    if (Math.abs(w.factor - 1) > 1e-9) banMoved.push({ id, factor: w.factor, reason: w.reason });
    return (1 - w.factor) * BAN_WORTH_WEIGHT;
  };
  const traceBans = () => {
    if (!banMoved.length) return;
    const top = banMoved.sort((a, b) => a.factor - b.factor || (a.id < b.id ? -1 : 1)).slice(0, BAN_TRACE_MAX);
    emitPrtsTrace(m, ps, {
      stage: 'BAND_DRAFT',
      goal: `draft: ${top.map((x) => `${x.id} x${Math.round(x.factor * 100) / 100}`).join(', ')}`,
      reason: top.map((x) => `${x.id}: ${x.reason}`).join(' | ').slice(0, 600),
    });
  };

  const isDeparted = !m.isSolo && ps.alive === false;
  if (isDeparted) {
    const medic = candidates.find((id) => isTeamMedicBand(gd, id));
    if (medic) return medic;
    return candidates.find((id) => bandEffectId(gd, id) !== TEAM_ANCHOR_BAND) ?? candidates[0];
  }

  const tracing = !!m?.onBotTrace && typeof m.recordBotTrace === 'function' && !m._botPrtsPlanning;

  if (!m.isSolo) {
    const wantHyper = prtsPickWantsHyper(m, ps, gd);
    const teamMedic = wantHyper ? null : shouldDraftTeamMedic(m, ps, gd, candidates);
    if (teamMedic) {
      if (tracing) {
        emitPrtsTrace(m, ps, {
          stage: 'BAND_DRAFT',
          goal: `Draft Team Medic (${gd.band(teamMedic)?.name || teamMedic})`,
          reason: 'The team\'s first anchor pick (or a lone AI seat beside fragile human strategies): Touch gives every '
            + 'board a free Medic and SP battery.',
        });
      }
      return teamMedic;
    }

    const order = m.order || [];
    const pickedMates = order.filter((p) => p && p !== ps && !!p.bandId);
    const claimedBonds = new Set(pickedMates.flatMap((p) => gd.bandBondIds(p.bandId)));
    const scored = tracing ? [] : null;
    let bestId = candidates[0];
    let bestScore = -Infinity;
    for (let idx = 0; idx < candidates.length; idx++) {
      const id = candidates[idx];
      const effect = bandEffectId(gd, id);
      const desc = String(gd.band(id)?.desc || '');
      const affinity = bandHyperAffinity(gd, id);
      let score;
      if (wantHyper) {
        score = HYPER_PICK_SCORE[effect] ?? HYPER_PICK_SCORE[id] ?? affinity * 0.5;
      } else {
        score = (COOP_BAND_SCORE[effect] ?? COOP_BAND_SCORE[id] ?? (50 + Math.max(0, gd.startLp(id) - 20) * 0.5))
          - affinity * ANCHOR_AFFINITY_WEIGHT;
      }
      score -= banScore(id, wantHyper ? 'hyper' : 'anchor');
      for (const b of gd.bandBondIds(id)) {
        if (claimedBonds.has(b)) score -= 50;
        // a banned alliance is priced by the ban worth above (a strategy that only needed it is not a candidate)
        if (isBondBlocked(m, gd, b)) continue;
        const reach = poolReachCount(m, gd, b, null, 6);
        if (reach < topBondThreshold(gd, b)) score -= 50;
      }
      if (/队友遭遇/.test(desc)) score -= 60;
      if (/暂存/.test(desc) || effect === 'band_yu') score -= 80;
      score += jitter * (idx + 1);
      if (scored) scored.push({ label: `${gd.band(id)?.name || id} (${id})`, score: Math.round(score) });
      if (score > bestScore) {
        bestScore = score;
        bestId = id;
      }
    }
    if (scored) {
      traceBans();
      const top3 = scored.sort((a, b) => b.score - a.score).slice(0, 3);
      emitPrtsTrace(m, ps, {
        stage: 'BAND_DRAFT',
        goal: `Draft ${gd.band(bestId)?.name || bestId} (${wantHyper ? 'hyper' : 'anchor'} pick)`,
        reason: claimedBonds.size
          ? `Best ${wantHyper ? 'hyper' : 'anchor'} strategy while avoiding teammate-claimed bonds (${[...claimedBonds].join(', ')}).`
          : `Best ${wantHyper ? 'hyper' : 'anchor'} strategy for the team's role mix.`,
        plannerTop: top3,
      });
    }
    return bestId;
  }

  if (m.difficulty === 'ABYSS' && !isBondBlocked(m, gd, KJERAG_BOND)) {
    const jessica = candidates.find((id) => isPagerBand(gd, id));
    if (jessica && poolReachCount(m, gd, KJERAG_BOND, null, 6) >= topBondThreshold(gd, KJERAG_BOND)) {
      if (tracing) {
        emitPrtsTrace(m, ps, {
          stage: 'BAND_DRAFT',
          targetBond: KJERAG_BOND,
          goal: `Draft ${gd.band(jessica)?.name || jessica}`,
          reason: 'Solo ABYSS with reachable Kjerag pool prefers Pager carry tempo.',
        });
      }
      return jessica;
    }
  }

  const scoredSolo = tracing ? [] : null;
  let bestId = candidates[0];
  let bestScore = -Infinity;
  for (let idx = 0; idx < candidates.length; idx++) {
    const id = candidates[idx];
    const effect = bandEffectId(gd, id);
    const desc = String(gd.band(id)?.desc || '');
    let score = SOLO_BAND_SCORE[effect] ?? SOLO_BAND_SCORE[id] ?? (50 + Math.max(0, gd.startLp(id) - 20) * 0.6);
    score -= banScore(id, 'hyper');
    if (/暂存/.test(desc) || effect === 'band_yu') score -= 80;
    score += jitter * (idx + 1);
    if (scoredSolo) scoredSolo.push({ label: `${gd.band(id)?.name || id} (${id})`, score: Math.round(score) });
    if (score > bestScore) {
      bestScore = score;
      bestId = id;
    }
  }
  if (scoredSolo) {
    traceBans();
    emitPrtsTrace(m, ps, {
      stage: 'BAND_DRAFT',
      goal: `Draft ${gd.band(bestId)?.name || bestId}`,
      reason: 'Top solo Band score for this seed.',
      plannerTop: scoredSolo.sort((a, b) => b.score - a.score).slice(0, 3),
    });
  }
  return bestId;
}

function bondList(str) {
  return String(str || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function describeCardForTrace(gd, card) {
  if (!card) return 'Card';
  if (card.kind === 'item') return gd.item(card.id)?.name || card.id || 'Item';
  if (card.kind === 'tactic') return card.name || gd.effect(card.id)?.name || card.id || 'Tactic';
  if (card.kind === 'bounty') {
    const ename = gd.enemy(card.enemyKey)?.name || card.enemyKey || card.id || 'Bounty';
    return `${ename}${card.coin ? ` (+${card.coin}g)` : ''}`;
  }
  return card.id || card.kind || 'Card';
}

/**
 * PRTS SP_DRAFT & Pointing Stick card picker: prioritizes Damazti Isomorph, Projection/Mimicry/Pager,
 * focus bond layer boosts, safe co-op bounties (preserving Unite perfects), and expected-value solo bounties.
 * The focus and second bond are the seat's own round plan (buildPrtsRoundPlan, built by the prep preamble); before
 * the seat's first prep there is none and the cards are scored without one. Never returns undefined: with no
 * available card it answers index 0, which the draft refuses like any card it does not offer.
 */
export function pickPrtsCard(m, ps, cards, available) {
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const focus = st.focus || null;
  const mateClaims = collectPublicTeammateClaims(m, ps, gd);
  const role = prtsRoleOf(m, ps);
  const hyperBonus = prtsPolicyForRole(role).cardHyperBonus();
  const holdsMorph = hasOwnedMorph(gd, ps);
  const hasHighThreshold = !!focus && topBondThreshold(gd, focus) > (ps.deployCap || gd.deployCap || 8);
  const hasMorphReady = holdsMorph || hasFreeBondItem(gd, ps) || bandGrantsMorph(gd, ps.bandId) || hasHighThreshold;

  const tracing = !!m?.onBotTrace && typeof m.recordBotTrace === 'function' && !m._botPrtsPlanning;
  const traceRows = tracing ? [] : null;
  let best = available[0];
  let bestScore = -Infinity;

  for (const idx of available) {
    const card = cards[idx];
    if (!card) continue;
    let s = 0;

    if (card.kind === 'item') {
      const rec = gd.item(card.id);
      const effKey = rec?.buffs?.[0]?.key || '';
      if (!rec) {
        s = -10;
      } else if (rec.canGiveBond) {
        s = 60;
      } else if (effKey === 'use_equip_upgrade_char' || effKey === 'equip_round_start_upgrade_char') {
        s = 40 + hyperBonus;
      } else if (effKey === 'use_equip_reward_char_chess') {
        s = 30;
      } else if (effKey === 'use_equip_reward_special_goods_char_chess') {
        s = 26;
      } else if (rec.giveBondId && rec.giveBondId === focus && hasMorphReady) {
        s = 26;
      } else {
        s = 10 + (card.tier || rec.tier || 1) * 5;
      }
    } else if (card.kind === 'tactic') {
      const eff = gd.effect(card.id);
      const buffs = Array.isArray(eff?.buffs) ? eff.buffs.filter(Boolean) : [];
      s = 10;
      for (const b of buffs) {
        const bb = b.bb || {};
        const bs = b.bbStr || {};
        const count = Number.isFinite(bb.count) ? bb.count : 1;
        switch (b.key) {
          case 'global_special_choice_bond_addlayer': {
            let weight = 0.2;
            for (const bid of bondList(bs.bond_list)) {
              if (bid === focus) weight = Math.max(weight, 3.0);
              else if (isPrtsSecond(st, bid) || ps.bonds?.[bid]?.active) weight = Math.max(weight, 2.0);
              else if (mateClaims.has(bid)) weight = Math.max(weight, 1.5);
            }
            s = Math.max(s, 8 + weight * count * 1.4 + hyperBonus);
            break;
          }
          case 'single_special_choice_gloden_char_chess':
            s = Math.max(s, 26);
            break;
          case 'global_special_choice_gain_equip':
            s = Math.max(s, 20);
            break;
          case 'single_special_choice_gain_bond_chess': {
            const rel = bs.bond === focus ? 1.4 : isPrtsSecond(st, bs.bond) ? 1.0 : 0.4;
            s = Math.max(s, 6 + rel * 10);
            break;
          }
          case 'global_special_choice_gain_coin':
            s = Math.max(s, 8 + count * 1.5 + hyperBonus);
            break;
          case 'global_special_choice_prep_finish_bench_at_most':
            s = Math.min(s, 2);
            break;
          default:
            break;
        }
      }
      if (card.team) s += 6;
    } else if (card.kind === 'bounty') {
      const p = prtsBountyKillChance(m, ps, card);
      const enemy = gd.enemy(card.enemyKey);
      const hp = (Number(enemy?.stats?.maxHp) || 1000) * Math.max(1, Number(card.count) || 1);
      if (!m.isSolo) {
        if (p >= 0.72) {
          s = 100 + (card.coin || 0) * 3 - hp / 25000;
        } else {
          s = p * 40 - hp / 1500;
        }
      } else {
        const n = Math.max(1, card.count || 1);
        const battles = Math.max(1, Math.min(3, card.rounds || 1));
        const lpCost = 2 + 20 / Math.max(1, ps.lp);
        const coin = Math.max(0, card.coin || 0);
        const gain = card.payout === 'perfect' ? (p ** n) * coin : p * n * coin;
        s = battles * (gain - (1 - p) * n * lpCost);
      }
    }

    s += m.rngBots() * 0.05;
    if (traceRows) traceRows.push({ idx, kind: card.kind, label: describeCardForTrace(gd, card), score: Math.round(s * 10) / 10 });
    if (s > bestScore) {
      bestScore = s;
      best = idx;
    }
  }

  if (traceRows && traceRows.length) {
    const winRow = traceRows.find((r) => r.idx === best) || traceRows[0];
    const top3 = traceRows.slice().sort((a, b) => b.score - a.score).slice(0, 3).map((r) => ({ label: r.label, score: r.score }));
    emitPrtsTrace(m, ps, {
      stage: 'SP_DRAFT',
      role: st.role || role,
      targetBond: focus || null,
      goal: `Pick ${winRow.label}`,
      reason: `Picked ${winRow.kind} card #${best + 1} (score ${bestScore.toFixed(1)}) for focus ${focus || 'flex'}.`,
      plannerTop: top3,
    });
  }

  return best ?? 0;
}

function collectSeatDiyBonds(gd, ps) {
  const bonds = new Set();
  for (const slotId of Object.keys(ps.diy || {})) {
    const rec = gd.chess(slotId);
    for (const b of rec?.bonds || []) {
      if (b && b !== 'emptyShip') bonds.add(b);
    }
  }
  return bonds;
}

/**
 * Inspect only public fields of a teammate (band, LP, active bonds/layers, board size, last combat leaks)
 * to classify their stance without ever reading private hand/shop data.
 */
export function evaluateTeammateStance(m, gd, mate) {
  const effect = mate?.bandId ? bandEffectId(gd, mate.bandId) : '';
  const startLp = Math.max(1, (mate?.bandId ? gd.startLp(mate.bandId) : 0) || 20);
  const last = m.lastResults instanceof Map && mate?.playerId ? m.lastResults.get(mate.playerId) : null;
  const leakedLast = !!last
    && (last.perfect === false || (Array.isArray(last.leaked) && last.leaked.some((l) => l && l.counted !== false)));
  const boardSize = mate?.board instanceof Map ? mate.board.size : 0;

  let maxCoreLayers = 0;
  for (const bondId of gd.bondIds) {
    if (!gd.bond(bondId)?.isCore) continue;
    if ((mate?.bonds?.[bondId]?.count || 0) > 0 || mate?.bonds?.[bondId]?.active) {
      maxCoreLayers = Math.max(maxCoreLayers, mate?.layers?.[bondId] || 0);
    }
  }

  let engineLayers = 0;
  for (const bondId of ROLE_ENGINE_BONDS) {
    if (mate?.bonds?.[bondId]?.active) {
      engineLayers = Math.max(engineLayers, mate?.layers?.[bondId] || 0);
    }
  }

  const lp = mate?.lp ?? 0;
  const struggling = lp <= Math.max(10, Math.floor(startLp * 0.45))
    || (leakedLast && lp <= Math.floor(startLp * 0.7))
    || (m.round >= 5 && boardSize <= Math.min(4, m.round - 1));
  const isSupport = isTeamMedicBand(gd, mate?.bandId);
  const isHyper = !isSupport && (
    HUMAN_HYPER_BANDS.has(effect)
    || engineLayers >= 40
    || (mate?.shop?.level || 1) >= 6
    || (m.round <= 11 && maxCoreLayers >= 120)
  );

  return {
    isSupport,
    isHyper,
    struggling,
    healthyHyper: isHyper && !struggling,
    boardSize,
    maxCoreLayers,
  };
}

/**
 * The seat's co-op role stance, from the strategies the team holds (playbook rows 7b-7d; botPrtsRoles.js
 * prtsTeamRoles):
 * - 'support': Touch (band_amedic).
 * - 'hyper': the PRTS seats whose strategies have the highest hyper affinity, as many as the team's mix allows (2 in a
 *   4-PRTS team and beside one human; fewer beside humans holding hyper strategies).
 * - 'anchor': the other PRTS seats, absorbing leaks so the hypers can greed.
 * Seats the AI plays (bots, humans handed to the AI, departed seats) take roles by the same rule, from the team as it
 * stands; only seats a human plays count as humans. effectivePrtsRole's LP danger demotion applies on top. The
 * affinity is scaled by the strategy's worth under the match's bans (botPrtsDraft.js prtsBandFactor).
 */
export function prtsRoleOf(m, ps, { stance = 'auto' } = {}) {
  if (stance === 'anchor' || stance === 'hyper' || stance === 'support') return stance;
  if (!ps || m?.isSolo) return 'hyper';
  const gd = gdOf(m, ps);
  if (isTeamMedicBand(gd, ps.bandId)) return 'support';
  return prtsTeamRoles(m, gd, { bandFactor: (id) => prtsBandFactor(m, gd, id) }).get(ps) || 'anchor';
}

/**
 * Syncs the seat's role stance and engine opportunity into ps.botStrategyState.prts without touching ps._botSelf.
 * The focus and second bond are the seat's own (buildPrtsRoundPlan); this only drops one the match has switched off.
 * Works on every seat the PRTS profile plays, a human seat handed to the AI included.
 */
export function syncPrtsState(m, ps, { stance = 'auto', foresight = true } = {}) {
  if (!ps) return null;
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  if (st.focus && isBondBlocked(m, gd, st.focus)) st.focus = null;
  const seconds = prtsSecondList(st).filter((id) => !isBondBlocked(m, gd, id));
  st.seconds = seconds;
  st.second = seconds[0] ?? null;
  st.engineMode = engineOpportunity(m, ps).mode;
  st.role = prtsRoleOf(m, ps, { stance });
  // the planner's shadow syncs with the effective role as its stance: the designated role (designatedPrtsRole, which
  // Investor assembly follows) stays the one the live seat synced
  if (!m._botPrtsPlanning || !st.designatedRole) st.designatedRole = st.role;
  st.foresight = foresight;
  st.round = m.round;
  return st;
}

// The rows of `prtsState(ps).secondWorth` kept for the theater's plan card (the seat state travels in replay files).
const SECOND_WORTH_ROWS = 4;
/** (fork, the theater's plan card) Per row of the detail: the most worth kinds and outsiders it lists. */
const SECOND_DETAIL_KINDS_MAX = 8;
const SECOND_DETAIL_OUTSIDERS_MAX = 6;

/**
 * (fork, the theater's plan card) What the plan card's second-alliance rows lack, per seat, for the reading of this
 * round: per row of `secondWorth` the worth's parts by kind (`kinds`, points), the slot cost, the projected stacks at
 * the boss round (`boss`), the outsiders it fields (`out`, chess ids), and the core's boss-round projection (`core`).
 * Kept beside the seat state, not in it: the seat state is the host-run bot's memo (capped at 4 KB, botWorld.js
 * encodeMemo), which this would grow, so a host-run seat's detail stays in that browser and only this process's seats
 * show it. Read by the theater (replayMatchEnv.js secondRowsOf); nothing decides on it.
 */
const SECOND_DETAIL = new WeakMap();

/** The second-alliance detail of `ps` for its last reading (see SECOND_DETAIL), or null. */
export function prtsSecondDetail(ps) {
  return (ps && SECOND_DETAIL.get(ps)) || null;
}

const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);

/** The detail of one reading (prtsSecondAlliances' result): capped rows, plain data. */
function secondDetailOf(round, read) {
  const rows = read.ranked.slice(0, SECOND_WORTH_ROWS).map((o) => {
    const kinds = {};
    for (const [k, v] of Object.entries(o.kinds || {}).slice(0, SECOND_DETAIL_KINDS_MAX)) kinds[k] = r1(v);
    return {
      id: o.id,
      kinds,
      cost: r1(o.parts?.cost ?? 0),
      boss: r1(o.boss),
      out: (o.members || []).slice(0, SECOND_DETAIL_OUTSIDERS_MAX),
    };
  });
  const proj = read.centerpiece?.projection;
  return { round, rows, core: { id: read.centerpiece?.focus ?? null, boss: proj ? r1(proj.boss) : null } };
}

const ANCHOR_CORE_PROFILE_CACHE = new WeakMap();
const HYPER_CORE_PROFILE_CACHE = new WeakMap();

/**
 * Cached per-`gd` structural Hyper scaling profile for a core alliance (`Pillar 1f`, strictly P1-pure):
 * reads `allianceRow(bondId)`, `data/bonds.json`, and `traitsOf(gd, rec)` over unique visible non-golden,
 * non-DIY, non-hidden members so Hyper focus scoring ranks cores purely by data-backed scaling channels.
 */
export function hyperCoreProfile(gd, bondId) {
  if (!gd || !bondId) {
    return {
      hasPerStackDamage: false,
      allCombatItemGated: false,
      obtainStackers: 0,
      metaConverters: 0,
      obtainUnitPrinters: 0,
      posStackers: 0,
      battleStackers: 0,
      deckBridgeEntries: Object.freeze([]),
      keyScalerEntries: Object.freeze([]),
    };
  }
  let byBond = HYPER_CORE_PROFILE_CACHE.get(gd);
  if (!byBond) {
    byBond = new Map();
    HYPER_CORE_PROFILE_CACHE.set(gd, byBond);
  }
  const cached = byBond.get(bondId);
  if (cached) return cached;

  const row = allianceRow(bondId);
  const t1Combat = (row?.effects || []).filter(
    (e) => e.tier === 1 && e.reach !== 'economy',
  );
  const allCombatItemGated = t1Combat.length > 0
    && t1Combat.every((e) => e.condition?.type === 'carriesItem');
  const hasPerStackDamage = (row?.effects || []).some(
    (e) => e.reach !== 'economy'
      && (e.perStack || e.params?.capPerStack)
      && ['atk', 'aspd', 'dmgMul', 'ammo', 'trueDamage'].includes(e.kind),
  );

  const bond = gd.bond?.(bondId);
  const seenBases = new Set();
  let obtainStackers = 0;
  let metaConverters = 0;
  let obtainUnitPrinters = 0;
  let posStackers = 0;
  let battleStackers = 0;
  const deckBridgeEntries = [];
  const keyScalerEntries = [];

  for (const id of bond?.members || []) {
    const rec = gd.chess?.(id);
    if (!rec || !rec.visible || gd.isGolden(id) || rec.isGolden || rec.isDiy || rec.isHidden || rec.diyFor) {
      continue;
    }
    const base = gd.baseIdOf(id);
    if (seenBases.has(base)) continue;
    seenBases.add(base);

    const tier = gd.tierOf(id) || 1;
    const deckBondIds = (rec.bonds || []).filter(
      (b) => b !== bondId && gd.bond?.(b)?.countMode === 'BOARD_AND_DECK',
    );
    if (deckBondIds.length > 0) {
      deckBridgeEntries.push(Object.freeze({ base, deckBondIds: Object.freeze(deckBondIds) }));
    }

    let hasObtainStack = false;
    let hasMetaConverter = false;
    let hasObtainUnit = false;
    let hasPosStack = false;
    let hasBattleStack = false;
    let hasGrantBattleStack = false;

    for (const t of traitsOf(gd, rec)) {
      if (t.kind === 'stacks' && t.event === 'obtain') hasObtainStack = true;
      if (t.kind === 'stacks' && t.event === 'prepEnd' && (t.counter === 'obtained' || t.counter === 'spent')) {
        hasMetaConverter = true;
      }
      if (t.event === 'obtain' && t.kind === 'unit') hasObtainUnit = true;
      if (t.kind === 'stacks' && t.target === 'ownAndNeighbour') hasPosStack = true;
      if (t.kind === 'battleStacks') hasBattleStack = true;
      if (t.kind === 'grant' && t.grants?.kind === 'battleStacks') hasGrantBattleStack = true;
    }

    if (hasObtainStack) obtainStackers++;
    if (hasMetaConverter) metaConverters++;
    if (hasObtainUnit) obtainUnitPrinters++;
    if (hasPosStack) posStackers++;
    if (hasBattleStack || hasGrantBattleStack) battleStackers++;

    const nonDeckKey = (tier >= 4 && (hasMetaConverter || hasObtainUnit || hasPosStack || hasGrantBattleStack))
      || (tier >= 3 && hasPosStack);
    const deckKey = tier >= 4 && deckBondIds.length > 0;
    if (nonDeckKey || deckKey) {
      keyScalerEntries.push(Object.freeze({
        base,
        nonDeckKey,
        deckBondIds: Object.freeze(deckBondIds),
      }));
    }
  }

  const prof = Object.freeze({
    hasPerStackDamage,
    allCombatItemGated,
    obtainStackers,
    metaConverters,
    obtainUnitPrinters,
    posStackers,
    battleStackers,
    deckBridgeEntries: Object.freeze(deckBridgeEntries),
    keyScalerEntries: Object.freeze(keyScalerEntries),
  });
  byBond.set(bondId, prof);
  return prof;
}

/**
 * Cached per-`gd` structural profile for an alliance's early anchor suitability (`AN2`, `AN5`, Slice 3b-v2):
 * reads the v11 unit profile table (`prtsUnitRow(..., { round: 7 })`, band 1 `[4, 7]`) for unique visible non-golden,
 * non-DIY, non-hidden T1-T3 member bases, excluding `shelter` units from holding counts:
 * - `earlyT12Holders`: T1-T2 bases with `max(holds, holdsBySummons) >= 0.44`.
 * - `earlyT3Holders`: T3 bases with `max(holds, holdsBySummons) >= 0.44`.
 * - `earlyHealers`: T1-T3 bases with `heals >= 0.5`.
 * - `hasFieldControl`: true when `fieldControlSuppressorThreshold(gd, bondId) > 0`.
 * - `hasUncondSurvival`: true when a tier-1 non-economy effect grants unconditional `hp`, `def`, or `heal`.
 * - `allCombatItemGated`: true when `allianceRow(bondId)` defines >= 1 tier-1 non-economy effect and every such
 *   effect requires `condition.type === 'carriesItem'`.
 * - `frontlineBonus`: capped (`<= 6`) composite early-anchor bonus.
 */
export function anchorCoreProfile(gd, bondId) {
  if (!gd || !bondId) {
    return {
      earlyT12Holders: 0,
      earlyT3Holders: 0,
      earlyHealers: 0,
      hasFieldControl: false,
      hasUncondSurvival: false,
      allCombatItemGated: false,
      frontlineBonus: 0,
    };
  }
  let byBond = ANCHOR_CORE_PROFILE_CACHE.get(gd);
  if (!byBond) {
    byBond = new Map();
    ANCHOR_CORE_PROFILE_CACHE.set(gd, byBond);
  }
  const cached = byBond.get(bondId);
  if (cached) return cached;

  const bond = gd.bond?.(bondId);
  const seenBases = new Set();
  let earlyT12Holders = 0;
  let earlyT3Holders = 0;
  let earlyHealers = 0;
  for (const id of bond?.members || []) {
    const rec = gd.chess?.(id);
    if (!rec || !rec.visible || gd.isGolden(id) || rec.isGolden || rec.isDiy || rec.isHidden || rec.diyFor) {
      continue;
    }
    const tier = gd.tierOf(id) || 1;
    if (tier < 1 || tier > 3) continue;
    const base = gd.baseIdOf(id);
    if (seenBases.has(base)) continue;
    seenBases.add(base);
    const row = prtsUnitRow(gd, id, { round: 7 });
    const j = row?.jobs || {};
    const hold = row?.shelter ? 0 : Math.max(j.holds || 0, j.holdsBySummons || 0);
    if (hold >= 0.44) {
      if (tier <= 2) earlyT12Holders++;
      else earlyT3Holders++;
    }
    if ((j.heals || 0) >= 0.5) {
      earlyHealers++;
    }
  }

  const hasFieldControl = fieldControlSuppressorThreshold(gd, bondId) > 0;
  const t1Combat = (allianceRow(bondId)?.effects || []).filter(
    (e) => e.tier === 1 && e.reach !== 'economy',
  );
  const hasUncondSurvival = t1Combat.some(
    (e) => (e.kind === 'hp' || e.kind === 'def' || e.kind === 'heal')
      && (!e.condition || e.condition.type === 'none'),
  );
  const allCombatItemGated = t1Combat.length > 0
    && t1Combat.every((e) => e.condition?.type === 'carriesItem');

  const rawBonus = earlyT12Holders * 3
    + earlyT3Holders * 1.5
    + ((earlyT12Holders + earlyT3Holders) > 0 && earlyHealers > 0 ? 1.5 : 0)
    + (hasFieldControl ? 2 : 0)
    + (hasUncondSurvival ? 1.5 : 0);
  const frontlineBonus = Math.min(6, rawBonus);

  const prof = Object.freeze({
    earlyT12Holders,
    earlyT3Holders,
    earlyHealers,
    hasFieldControl,
    hasUncondSurvival,
    allCombatItemGated,
    frontlineBonus,
  });
  byBond.set(bondId, prof);
  return prof;
}

/**
 * The seat's own round plan: its focus bond and second alliances (ps.botStrategyState.prts `focus`, `seconds` best
 * first and `second` the first of them, which every PRTS decision reads through prtsSecondList / isPrtsSecond) and the
 * plan the protection channel reads (ps._botSelf: the focus and second bonds, the keep list and `keepCustomTier`, so
 * planProtected keeps the custom tier 6 operators, owned yet or not). Built once per prep by the prep preamble
 * (botPrtsEconomy.js prtsPrepPreamble), from the seat as it stands, so a seat handed to the AI mid-match gets one on
 * its first prep. The second alliances are every one whose benefit to the core's centerpiece pays for its board slots
 * (playbook UV19, botPrtsSecondAlliance.js prtsSecondAlliances; one `SECOND` trace line states the reading); the
 * designated hyper seat assembling its engine alliance (botPrtsAllianceTable.js obtainRepeatAlliance) plays it first
 * while its payback reading still pays (UV32). Never writes legacy's focus memory (`_botFocus`, `_botFocusId`).
 */
export function buildPrtsRoundPlan(m, ps) {
  if (!ps) return null;
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  const owned = ownedBandSummary(m, ps);
  const mateClaims = collectPublicTeammateClaims(m, ps, gd);
  const diyBonds = collectSeatDiyBonds(gd, ps);

  const ext = m.externalAI?.planFor(ps) ?? null;
  const bandCore = gd.bandBondIds(ps.bandId).find((id) => gd.bond(id)?.isCore && !isBondBlocked(m, gd, id)) ?? null;
  const soloKjerag = m.isSolo && m.difficulty === 'ABYSS' && isPagerBand(gd, ps.bandId) && !isBondBlocked(m, gd, KJERAG_BOND)
    && ((owned.counts.get(KJERAG_BOND) || 0) + poolReachCount(m, gd, KJERAG_BOND, owned.bases, 6)) >= topBondThreshold(gd, KJERAG_BOND);

  let focus = bandCore ?? (soloKjerag ? KJERAG_BOND : null);
  const desPolicy = prtsDesignatedPolicy(m, ps);
  if (!focus) {
    const prevFocus = st.focus ?? null;
    const isEarlyAnchor = desPolicy.focusIsEarlyAnchor(m);
    const equippedItems = isEarlyAnchor
      ? ps.allChess().reduce((sum, p) => sum + (p?.items?.length || 0), 0)
      : 0;
    const hasMorph = isEarlyAnchor && (bandGrantsMorph(gd, ps.bandId) || hasOwnedMorph(gd, ps));
    let bestFocusScore = -Infinity;
    for (const id of gd.bondIds) {
      const bond = gd.bond(id);
      if (!bond?.isCore || isBondBlocked(m, gd, id)) continue;
      const ownedCount = owned.counts.get(id) || 0;
      const reach = poolReachCount(m, gd, id, owned.bases, Math.min(6, ps.shop.level + 2));
      const layers = ps.layers?.[id] || 0;
      const hProf = hyperCoreProfile(gd, id);
      const aProf = anchorCoreProfile(gd, id);
      const unbannedDeckEngineBridges = hProf.deckBridgeEntries.filter(
        (entry) => entry.deckBondIds.some((b) => !isBondBlocked(m, gd, b)),
      ).length;
      const ownsKeyScaler = hProf.keyScalerEntries.some(
        (entry) => owned.bases.has(entry.base)
          && (entry.nonDeckKey || entry.deckBondIds.some((b) => !isBondBlocked(m, gd, b))),
      );
      const hyperFocusDelta = desPolicy.scoreCoreFocusAdjustment(m, ps, gd, {
        bondId: id,
        profile: { ...hProf, unbannedDeckEngineBridges },
        ownedCount,
        layers,
        round: m.round,
        ownsKeyScaler,
        frontlineBonus: aProf.frontlineBonus,
      });
      const prof = isEarlyAnchor ? aProf : null;
      const itemGatedEarly = !!(prof?.allCombatItemGated && !hasMorph && equippedItems < 2 && ownedCount < 3);
      const { lockedPrev, lockBonus } = desPolicy.focusLockBonus(m, ps, {
        isPrevFocus: id === prevFocus,
        round: m.round,
        ownedCount,
        layers,
        itemGatedEarly,
        equippedItems,
        hyperFocusDelta,
      });
      const anchorFrontlineBonus = (prof && !lockedPrev) ? prof.frontlineBonus : 0;
      const anchorItemPenalty = (itemGatedEarly && !lockedPrev) ? 6 : 0;
      const hyperAdjust = lockedPrev ? 0 : hyperFocusDelta;
      const diySynergy = diyBonds.has(id) ? 5 : 0;
      const conflictPenalty = mateClaims.has(id) && !lockedPrev
        ? (m.round <= 4 ? 14 : 38)
        : 0;
      const score = ownedCount * 12 + Math.min(6, reach) * 1.5 + Math.min(90, layers * 0.6)
        + lockBonus + diySynergy + anchorFrontlineBonus + hyperAdjust - conflictPenalty - anchorItemPenalty;
      if (score > bestFocusScore) {
        bestFocusScore = score;
        focus = id;
      }
    }
  }

  // playbook UV19: the second alliances by what their benefit does for the core's centerpiece
  // (botPrtsSecondAlliance.js), every one that pays for its board slots, best first; UV25: last round's picks keep
  // their place against a challenger within the pivot margin (the same core only: another core reads afresh)
  const prev = st.focus === focus ? prtsSecondList(st) : [];
  const read = prtsSecondAlliances(m, ps, focus, { ctx: { gd, owned }, prev });
  let seconds = read.picked.slice();
  // the designated hyper seat assembling its engine alliance plays it as its first second alliance (the engine role's
  // own assembly, not a worth reading). Playbook UV32 (e): the engine alliance is read from the alliance table (the
  // economy-reach alliance that repeats obtain traits, obtainRepeatAlliance), not named; (b): not once its payback
  // reading says it can no longer pay for itself (`late`)
  const engineBond = obtainRepeatAlliance(gd);
  if (engineBond && focus !== engineBond
    && prtsDesignatedPolicy(m, ps).shouldPinEngineAsFirstSecond(m, ps, {
      engineBond,
      blocked: isBondBlocked(m, gd, engineBond),
      late: (read.late || []).includes(engineBond),
      paybackPreps: read.paybackPreps?.[engineBond] ?? Math.max(0, (gd.bossRound - m.round) - 1),
    })) {
    seconds = [engineBond, ...seconds.filter((id) => id !== engineBond)];
  }
  const maxUnactivatedDeck = desPolicy.maxUnactivatedDeckSecondAlliances(m, ps);
  if (Number.isFinite(maxUnactivatedDeck)) {
    let unactivatedDeckCount = 0;
    seconds = seconds.filter((id) => {
      const isUnactivatedDeck = gd.bond(id)?.countMode === 'BOARD_AND_DECK'
        && !ps.bonds?.[id]?.active;
      if (!isUnactivatedDeck) return true;
      if (unactivatedDeckCount >= maxUnactivatedDeck) return false;
      unactivatedDeckCount++;
      return true;
    });
  }

  st.focus = focus;
  st.seconds = seconds;
  st.second = seconds[0] ?? null;
  // the theater's plan card (server/match/replayMatchEnv.js thoughtsOf): the best second alliances' worth this round,
  // SECOND_WORTH_ROWS at most (the reading's own ranking, botPrtsSecondAlliance.js prtsSecondAlliances)
  st.secondWorth = {
    round: m.round,
    rows: read.ranked.slice(0, SECOND_WORTH_ROWS).map((o) => ({
      id: o.id,
      worth: Math.round(o.worth * 10) / 10,
      tier: o.tier,
      slots: o.slots,
      picked: read.picked.includes(o.id),
    })),
  };
  try {
    SECOND_DETAIL.set(ps, secondDetailOf(m.round, read));
  } catch {
    SECOND_DETAIL.delete(ps);
  }
  st.engineMode = engineOpportunity(m, ps).mode;
  st.round = m.round;
  emitPrtsTrace(m, ps, {
    stage: 'SECOND',
    goal: seconds.length ? `Second alliances: ${seconds.join(', ')}` : 'No second alliance pays for its slots',
    reason: secondAllianceTraceLine(gd, read),
  });

  const bonds = [];
  if (focus) bonds.push(Object.freeze({ id: focus, priority: 5 }));
  const focusOwned = focus ? (owned.counts.get(focus) || 0) : 0;
  if (m.round >= 5 && focusOwned >= 3) {
    for (const id of seconds) bonds.push(Object.freeze({ id, priority: 2 }));
  } else if (desPolicy.includeAllDeckEnginesInPlan(m, ps)) {
    for (const id of seconds) {
      if (gd.bond(id)?.countMode === 'BOARD_AND_DECK') {
        bonds.push(Object.freeze({ id, priority: 2 }));
      }
    }
  } else if (
    desPolicy.includePinnedEngineInPlan(m, ps)
    && engineBond
    && seconds[0] === engineBond
  ) {
    bonds.push(Object.freeze({ id: engineBond, priority: 2 }));
  }

  const keepSet = new Set();
  const ownedPieces = ps.allChess();
  const diySlots = new Set(Object.keys(ps.diy || {}));
  const seenUids = Array.isArray(st.seen) ? new Set(st.seen) : null;
  for (const piece of ownedPieces) {
    const base = gd.baseIdOf(piece.id);
    const rec = gd.chess(piece.id);
    if (diySlots.has(base)) keepSet.add(piece.id);
    else if (gd.isGolden(piece.id)) {
      const inFocus = !!(focus && (rec?.bonds || []).includes(focus));
      const keepBossGolden = m.round >= gd.bossRound && (
        ps.find(piece.uid)?.area === 'board'
        || (piece.items || []).length > 0
        || (gd.tierOf(piece.id) || 1) >= 5
        || (!seenUids && (gd.tierOf(piece.id) || 1) >= 3)
      );
      if (inFocus || keepBossGolden) keepSet.add(piece.id);
    }
  }

  const needHealerKeep = !m.isSolo && m.round >= 5 && !(typeof m.teamMedicGranted === 'function' && m.teamMedicGranted());
  if (needHealerKeep) {
    const healers = ownedPieces
      .filter((q) => isHealerRec(gd.chess(q.id)))
      .sort((a, b) => (gd.isGolden(b.id) ? 1 : 0) - (gd.isGolden(a.id) ? 1 : 0)
        || (gd.tierOf(b.id) || 0) - (gd.tierOf(a.id) || 0)
        || a.uid - b.uid);
    if (healers[0]) keepSet.add(healers[0].id);
  }

  const keep = Object.freeze([...keepSet].slice(0, 32));
  if (!ext?.bonds?.length) {
    ps._botSelf = {
      round: m.round,
      plan: Object.freeze({
        ...(bonds.length ? { bonds: Object.freeze(bonds.slice(0, 8)) } : {}),
        ...(keep.length ? { keep } : {}),
        keepCustomTier: CUSTOM_KEEP_TIER,
      }),
    };
  }
  return ps._botSelf;
}

export function fundsReserveOf(m, ps) {
  const gd = gdOf(m, ps);
  // R1 base income is 4g (< 5g capital), so saving R1 funds earns no interest and leaves band_cannot empty
  // (10/10 top-10% human Cannot seats spend all 4g on R1 and start banking 5g on R2).
  if (m.round < 2 || m.round > gd.bossRound) return 0;
  if (!gd.leftoverKeptBands?.includes(ps.bandId)) return 0;
  const band = gd.band(ps.bandId);
  const buff = Array.isArray(band?.buffs) ? band.buffs.find((b) => b?.key === 'coin_carry_over') : null;
  const rawCap = Number(buff?.bb?.capital);
  const cap = Number.isFinite(rawCap) && rawCap > 0 ? rawCap : 5;
  // data/bands.json coin_carry_over is { capital: 5, interest: 1, max: 1 }: interest caps at 1g total,
  // so reserving 2x capital in R4-R6 froze dead cash with zero extra interest (sweep 50857179217).
  return prtsEffectivePolicy(m, ps).fundsReserve(m, ps, gd, cap);
}

/**
 * Shared stabilize hold check (`AN1` + `eco1c`): true when an expensive paid upgrade (`price > 6`) reaching shop
 * level 4+ on the role curve should wait for the board to stabilize:
 * 1. `eco1c`: `lp <= 14 && eliteCount < 2`.
 * 2. R7 `0`-elite L4 trap: `effRole === 'anchor' && nextLv === 4 && eliteCount === 0 && funds - price < 4`.
 * 3. Leaking teammate-risk anchor: `effRole === 'anchor' && !isSolo && teammateMayLeak && leakedLastRound
 *    && eliteCount < 2 && lp <= 20`.
 */
export function prtsStabilizeHold(m, ps, { curLv, nextLv, target, eliteCount, price, effRole }) {
  const criticalLowLp = (ps?.lp ?? 0) <= 10 && price > 0;
  if (!(nextLv >= 4 && curLv === target - 1 && (price > 6 || criticalLowLp))) return false;
  const checkMateLeak = !m.isSolo && eliteCount < 2 && (ps.lp ?? 0) <= 20;
  return prtsPolicyForRole(effRole).shouldStabilizeHold(m, ps, {
    curLv,
    nextLv,
    target,
    eliteCount,
    price,
    teammateMayLeak: checkMateLeak ? prtsTeammateMayLeak(m, ps) : false,
    leakedLastRound: checkMateLeak ? prtsLeakedLastRound(m, ps) : false,
  });
}

/**
 * Row 6o: the price of the paid level-up her level rules take this prep, or 0: one that prtsLevelWant takes now, or the
 * curve's step (below the role's target for this round, not bleeding weak, below shop level 6, within the hyper seat's
 * cap) whose full-board gate the prep's buys may still meet. From the fill pass (botPrtsEconomy.js prtsFillBuySteps
 * marks `fillRound`) to the spare level-up after the main pass (prtsLevelUp spare marks `levelSpareRound`), the spending
 * plan sees this level-up as an option: it keeps the price out of its budget unless the buys those funds would add are
 * worth more than what the level opens (botPrtsEconomy.js prtsSpendPlan), so the plan never holds a level-up's funds
 * for less. Outside that window, 0.
 */
export function prtsCurveLevelPrice(m, ps, { role = null } = {}) {
  const gd = gdOf(m, ps);
  const st = prtsState(ps);
  if (st.fillRound !== m.round || st.levelSpareRound === m.round) return 0;
  const now = prtsLevelWant(m, ps, { role });
  if (now > 0) return now;
  if (!ps?.shop || ps.shop.level >= gd.maxShopLevel || ps.offers?.length) return 0;
  const ext = planOf(m, ps).economy;
  if (ext?.holdLevel && ps.shop.level >= ext.level) return 0;
  const price = Math.max(0, ps.shop.upgradePrice);
  if (price === 0 || ps.funds < price) return 0;
  const effPolicy = prtsEffectivePolicy(m, ps, { rawRole: role || prtsState(ps).role || prtsRoleOf(m, ps) });
  if (!effPolicy.isLevelUpAllowed(m, ps)) return 0;
  const r = m.round;
  const curLv = ps.shop.level;
  if (curLv + 1 >= 6) return 0;
  const targets = effPolicy.levelTargets(m, ps) || PRTS_LEVEL_TARGET;
  // row 8d: the shop level her re-trigger engine's operator first shows at (botPrtsTraits.js engineLevelTarget)
  const engineLv = effPolicy.engineLevelTarget(m, ps, () => engineLevelTarget(m, ps));
  const target = Math.max(targets[Math.min(targets.length - 1, r)], engineLv);
  const eliteCount = ps.allChess().filter((p) => gd.isGolden(p.id)).length;
  const bleedingOnCurve = prtsStabilizeHold(m, ps, {
    curLv,
    nextLv: curLv + 1,
    target,
    eliteCount,
    price,
    effRole: effPolicy.id,
  });
  return !bleedingOnCurve && curLv < target ? price : 0;
}

/**
 * Playbook SP15, the leftover pass (botPrtsEconomy.js prtsLeftoverSpend): the price of a level-up her curve takes by
 * the next round, or 0. Taken with funds the prep end would lose, it costs nothing real and saves next round's price
 * (the upgrade price drops by 1 a round, player/round.js:33, so next round's would be this price less 1). Wanted when
 * the shop level is below the next round's curve target or her re-trigger engine's level (engineLevelTarget), within
 * her role's level rules (prtsLevelUpAllowed), not to level 6 (its own rules in prtsLevelWant), with no offer open and
 * no plan holding the level.
 */
export function prtsLeftoverLevelPrice(m, ps, { role = null } = {}) {
  const gd = gdOf(m, ps);
  if (!ps?.shop || ps.shop.level >= gd.maxShopLevel || ps.offers?.length) return 0;
  const ext = planOf(m, ps).economy;
  if (ext?.holdLevel && ps.shop.level >= ext.level) return 0;
  const price = Math.max(0, ps.shop.upgradePrice);
  const curLv = ps.shop.level;
  if (price === 0 || ps.funds < price || curLv + 1 >= 6) return 0;
  const effPolicy = prtsEffectivePolicy(m, ps, { rawRole: role || prtsState(ps).role || prtsRoleOf(m, ps) });
  if (!effPolicy.isLevelUpAllowed(m, ps)) return 0;
  const targets = effPolicy.levelTargets(m, ps) || PRTS_LEVEL_TARGET;
  const next = targets[Math.min(targets.length - 1, m.round + 1)];
  return curLv < Math.max(next, effPolicy.engineLevelTarget(m, ps, () => engineLevelTarget(m, ps))) ? price : 0;
}

/**
 * PRTS dynamic leveling state machine: pushes Shop L5 cleanly and unlocks Shop L6 at R11-R12
 * once board size, LP, and reserve criteria are satisfied. `hold`: funds a paid level-up must leave (row 6o: what the
 * spending plan holds for its buys, botPrtsEconomy.js prtsPlanHold; the plan does not model level-ups, but keeps the
 * curve step's price, prtsCurveLevelPrice, out of what it holds).
 */
export function prtsLevelUp(m, ps, { spare = false, role = null, hold = 0 } = {}) {
  // the prep's level-up steps; the level-up option of the spending plan ends with the spare one (prtsCurveLevelPrice)
  if (!spare) prtsState(ps).levelStepRound = m.round;
  else prtsState(ps).levelSpareRound = m.round;
  for (let guard = 0; guard < 6; guard++) {
    const price = prtsLevelWant(m, ps, { spare, role });
    if (price < 0) return;
    if (price > 0 && ps.funds - price < hold) return;
    if (!tryAction(() => ps.levelUp())) return;
  }
}

/**
 * The level-up rules of prtsLevelUp, without acting: the price of the next level-up they take now (0 for a free one),
 * or -1 when they take none (max level, an open offer, funds short, the hyper seat's cap, or no rule wants it).
 */
export function prtsLevelWant(m, ps, { spare = false, role = null } = {}) {
  const gd = gdOf(m, ps);
  const ext = planOf(m, ps).economy;
  if (ext?.holdLevel && ps.shop.level >= ext.level) return -1;
  const effPolicy = prtsEffectivePolicy(m, ps, { rawRole: role || prtsState(ps).role || prtsRoleOf(m, ps) });
  const reserve = fundsReserveOf(m, ps);
  {
    if (ps.shop.level >= gd.maxShopLevel) return -1;
    if (ps.offers?.length) return -1;
    const price = Math.max(0, ps.shop.upgradePrice);
    if (ps.funds < price) return -1;
    if (price === 0) return 0;
    // the Investor hyper seat never levels past the human curve of this round
    if (!effPolicy.isLevelUpAllowed(m, ps)) return -1;

    const r = m.round;
    const curLv = ps.shop.level;
    const nextLv = curLv + 1;
    const targets = effPolicy.levelTargets(m, ps) || PRTS_LEVEL_TARGET;
    const target = targets[Math.min(targets.length - 1, r)];
    const nextTarget = targets[Math.min(targets.length - 1, r + 1)];
    const ownedN = ps.allChess().length;
    const needFullBoard = effPolicy.needsFullBoardBeforeLevel(m, ps, r, prtsTeammateMayLeak(m, ps));
    const boardReady = needFullBoard
      ? ownedN >= ps.deployCap
      : ownedN >= (r <= 4 ? ps.deployCap : Math.min(ps.deployCap, 6));
    const eliteCount = ps.allChess().filter((p) => gd.isGolden(p.id)).length;

    if (nextLv === 6) {
      const l6Gate = effPolicy.allowLevelSix(m, ps);
      if (l6Gate.earlyReturn !== null) return l6Gate.earlyReturn;
      if (!l6Gate.allowed) return -1;
      const focus = prtsState(ps).focus ?? null;
      const focusTop = focus ? topBondThreshold(gd, focus) : 0;
      const focusOwned = focus ? ownedBandSummary(m, ps) : null;
      const focusCount = focus ? (focusOwned?.counts.get(focus) || 0) : 0;
      const reachAt5 = focus ? poolReachCount(m, gd, focus, focusOwned.bases, 5) : 0;
      const focusNeedsTier6 = !!focus
        && (focusTop > ps.deployCap || (focusCount < focusTop && focusCount + reachAt5 < focusTop));
      const t6Counts = new Map();
      for (const p of ps.allChess()) {
        if (p?.kind !== 'chess' || gd.isGolden(p.id) || (gd.tierOf(p.id) || 1) < 6) continue;
        const b = gd.baseIdOf(p.id);
        t6Counts.set(b, (t6Counts.get(b) || 0) + 1);
      }
      const hasT6Pair = [...t6Counts.values()].some((c) => c >= 2);
      const visiL = ps.layers?.visiShip || 0;
      const engineBond = obtainRepeatAlliance(gd);
      const invL = engineBond ? (ps.layers?.[engineBond] || 0) : 0;
      const investActive = !!engineBond && !!ps.bonds?.[engineBond]?.active;
      const investMissing = !!engineBond && !isBondBlocked(m, gd, engineBond) && !investActive;
      const engineSpinReady = investActive
        || (!!ps.bonds?.visiShip?.active && visiL >= 60)
        || (!!ps.bonds?.miraShip?.active && (ps.layers?.miraShip || 0) >= 50);
      if (!spare && r >= 10 && r < gd.bossRound && !m._botPrtsPlanning && !!m.wave
        && effPolicy.plannerIsHyperBattery(m, ps) && engineSpinReady) {
        return -1;
      }
      const l6Fast = effPolicy.allowLevelSix(m, ps, {
        r,
        bossRound: gd.bossRound,
        price,
        reserve,
        ownedN,
        visiL,
        invL,
        investActive,
        investMissing,
      });
      if (l6Fast.earlyReturn !== null) return l6Fast.earlyReturn;
      if (!l6Fast.allowed) return -1;
      let allowL6 = !!l6Fast.allowFastL6;
      if (!allowL6 && price <= 4 && ps.funds >= price + 3 + reserve && r >= 11) {
        allowL6 = true;
      }
      if (!allowL6 && hasT6Pair && r >= 11 && r < gd.bossRound && ownedN >= 7 && ps.lp >= 16
        && price <= 11 && ps.funds >= price + 2 + reserve) {
        allowL6 = true;
      }
      if (!allowL6 && r >= 12 && r < gd.bossRound && ownedN >= 7 && ps.lp >= 16
        && eliteCount >= 3 && price <= 10 && ps.funds >= price + 2 + reserve) {
        allowL6 = true;
      }
      if (!allowL6 && r >= 12 && r < gd.bossRound && ownedN >= 7 && ps.lp >= 20
        && eliteCount >= 4 && ps.funds >= price + 4 + reserve) {
        allowL6 = true;
      }
      if (!allowL6 && focusNeedsTier6 && r >= 12 && r < gd.bossRound && ownedN >= 7 && ps.lp >= 14
        && price <= 10 && ps.funds >= price + 2 + reserve) {
        allowL6 = true;
      }
      if (!allowL6) return -1;
    } else {
      const choice = prtsState(ps).levelChoice;
      const decidedHere = !!choice && choice.round === r && choice.level === curLv;
      // row 6o: when the spending plan weighed this level-up against a specific live-shop buy and rejected it,
      // do not override that decision before the spare pass
      if (!spare && decidedHere && !choice.kept) return -1;
      const bleedingOnCurve = prtsStabilizeHold(m, ps, {
        curLv,
        nextLv,
        target,
        eliteCount,
        price,
        effRole: effPolicy.id,
      });
      let want = false;
      const engineLv = effPolicy.engineLevelTarget(m, ps, () => engineLevelTarget(m, ps));
      if (!bleedingOnCurve && decidedHere && choice.kept && curLv < Math.max(target, engineLv)) {
        want = true;
      }
      if (!want && !bleedingOnCurve && curLv < target && (boardReady || (!needFullBoard && r >= 6))) want = true;
      // row 8d: her re-trigger engine's operator first shows at a higher shop level (engineLevelTarget, reserve kept)
      if (!want && !bleedingOnCurve && curLv < engineLv && ps.funds >= price + reserve) want = true;
      if (!want && !bleedingOnCurve && boardReady && curLv < nextTarget && price <= 2 && ps.funds >= price + 4 + reserve) want = true;
      if (!want && boardReady && curLv < nextTarget && nextLv === 5 && r >= 8
        && ps.lp >= 20 && eliteCount >= 2 && ps.funds >= price + 6 + reserve) want = true;
      if (!want && spare && curLv < target + 1 && curLv < 4 && boardReady
        && price <= 4 && ps.funds >= price + 4 + reserve) want = true;
      if (!want && !bleedingOnCurve && curLv < 5 && ps.funds >= price + 14 + reserve) want = true;
      if (!want) return -1;
    }
    return price;
  }
}
