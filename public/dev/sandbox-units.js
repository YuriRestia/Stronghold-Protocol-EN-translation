// Sandbox board entries (dev, fork; public/dev/sandbox.js): the `units=` URL form and the battle input of an entry. Pure,
// no DOM and no data (test/ui/dev-sandbox-units.test.js).
//
// An entry: { chessId, diy?: { charId, skillIndex, uniEquipId }, row, col, skillIndex, dir, skin, items, module, sp }
//   module  null = the operator's default module | 'none' | a uniEquipId (the match's loadout choice: an elite chess
//           fights with it as PlayerBattleInput moduleId; a 自选 pick carries it as diy.uniEquipId)
//   sp      null = the skill's own starting SP | an integer | 'full' — sandbox-only: the battle input's carryState.sp, the
//           sim's own "start at this SP" input (联防 carry, server/sim/battle/deploy.js → skill.setSpTotal, capped at the
//           skill's maximum). No sim code or default changes.
//   cast    'auto' (null) | 'on' | 'off' — sandbox-only, held by the page after every battle step (sandbox.js skillHold):
//           'on' starts the skill (free) whenever it is not running, 'off' ends it and keeps it from charging
//   infSp   the skill's SP is kept full; infDur: a running skill never runs out (duration / ammo topped up); infHp: the
//           unit's HP is refilled after every step and it does not die (sandbox.js, its kill is skipped)
//
// URL: <chessId>[~<charId>]:<row>,<col>[:<skillIndex>[:<dir>[:<outfitId>]]][!<itemId>[,<itemId>]][|m=<module>][|sp=<n|full>]
//      [|cast=on|off][|isp=1][|idur=1][|ihp=1][|pot=<1-6>][|cult=<0-3>][|standin=1][|gb=a+b][|hp=0..1][|down=1][|ip=...]

export const DIRS = Object.freeze(['RIGHT', 'LEFT', 'UP', 'DOWN']);
export const EQUIP_SLOTS = 2;
export const SP_FULL = 'full';
/** What "full" sends: more than any skill's SP cap (spCost × charges); skill.setSpTotal caps it. */
export const SP_FULL_VALUE = 10000;
export const SANDBOX_SPEEDS = Object.freeze([0.1, 0.25, 0.5, 1, 2, 4]);
export const SANDBOX_POTENTIAL_DEFAULT = 6;
export const SANDBOX_CULTIVATE_DEFAULT = 3;

export function parsePotential(v) {
  if (v == null || v === '') return null;
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= 6 ? n : null;
}

export function parseCultivate(v) {
  if (v == null || v === '') return null;
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) && n >= 0 && n <= 3 ? n : null;
}

export function parseHpPct(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n <= 1 ? Math.round(n * 1000) / 1000 : null;
}

function parseItemProgressOpt(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const out = [];
  for (const seg of raw.split(',')) {
    const m = /^([^:/]+):(\d+)\/(\d+)$/.exec(seg.trim());
    if (!m) continue;
    out.push({ id: m[1], current: Math.max(0, +m[2]), total: Math.max(1, +m[3]) });
  }
  return out.length ? out : null;
}

function formatItemProgressOpt(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return list.filter((x) => x && x.id).map((x) => `${x.id}:${Math.max(0, Math.trunc(x.current || 0))}/${Math.max(1, Math.trunc(x.total || 1))}`).join(',');
}

/** Parse a battle playback speed value against supported sandbox speeds. */
export function parseSpeed(raw, fallback = 2) {
  if (raw == null || raw === '') return fallback;
  const n = Number(raw);
  return SANDBOX_SPEEDS.includes(n) ? n : fallback;
}

const MODULE_RE = /^(?:none|[A-Za-z0-9_]+)$/;

/** A starting SP from the URL / an input: null (default), a whole number 0 … SP_FULL_VALUE, or 'full'. */
export function parseSp(v) {
  if (v == null || v === '') return null;
  if (v === SP_FULL) return SP_FULL;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(SP_FULL_VALUE, Math.floor(n)) : null;
}

/** The board from the URL (junk dropped; picks, outfits and modules are checked against the data later). */
export function parseUnits(raw) {
  const out = [];
  for (const part of String(raw || '').split(';')) {
    const m = /^([a-z0-9_]+)(?:~([a-z0-9_]+))?:(\d+),(\d+)(?::(\d))?(?::([A-Z]+))?(?::([^:;!|]+))?(?:!([a-z0-9_,]+))?((?:\|[a-z]+=[^|;]*)*)$/.exec(part.trim());
    if (!m) continue;
    const opt = {};
    for (const kv of (m[9] || '').split('|').filter(Boolean)) {
      const i = kv.indexOf('=');
      opt[kv.slice(0, i)] = kv.slice(i + 1);
    }
    const skillIndex = m[5] != null ? +m[5] : 0;
    const module = MODULE_RE.test(opt.m || '') ? opt.m : null;
    const potential = parsePotential(opt.pot);
    const cultivate = parseCultivate(opt.cult);
    const standIn = opt.standin === '1';
    const grantedBonds = opt.gb ? opt.gb.split('+').map((s) => s.trim()).filter(Boolean) : null;
    const hpPct = parseHpPct(opt.hp);
    const down = opt.down === '1';
    const itemProgress = parseItemProgressOpt(opt.ip);
    out.push({
      chessId: m[1],
      ...(m[2] ? { diy: { charId: m[2], skillIndex, uniEquipId: module && module !== 'none' ? module : null } } : null),
      row: +m[3], col: +m[4], skillIndex, dir: DIRS.includes(m[6]) ? m[6] : 'RIGHT', skin: m[7] || null,
      items: m[8] ? m[8].split(',').filter(Boolean).slice(0, EQUIP_SLOTS) : [],
      module, sp: parseSp(opt.sp), cast: opt.cast === 'on' || opt.cast === 'off' ? opt.cast : null, infSp: opt.isp === '1', infDur: opt.idur === '1', infHp: opt.ihp === '1',
      ...(potential != null ? { potential } : null),
      ...(cultivate != null ? { cultivate } : null),
      ...(standIn ? { standIn: true } : null),
      ...(grantedBonds && grantedBonds.length ? { grantedBonds } : null),
      ...(hpPct != null ? { hpPct } : null),
      ...(down ? { down: true } : null),
      ...(itemProgress ? { itemProgress } : null),
    });
  }
  return out;
}

/**
 * (fork) `&tokens=` → [{ tokenId, owner, row, col, dir }]: placed summon pieces, `owner` the index of their summoner in
 * `&units` (sandbox.js header). At most 8; malformed entries are skipped.
 */
export function parseTokens(raw) {
  const out = [];
  for (const part of String(raw || '').split(';')) {
    const m = /^(token_[a-z0-9_]+)@(\d+):(\d+),(\d+)(?::([A-Z]+))?$/.exec(part.trim());
    if (m && out.length < 8) out.push({ tokenId: m[1], owner: +m[2], row: +m[3], col: +m[4], dir: DIRS.includes(m[5]) ? m[5] : 'RIGHT' });
  }
  return out;
}

/** The board as the `units=` value (parseUnits reads it back). */
export const unitsParam = (list) => list.map((u) => {
  const ipStr = formatItemProgressOpt(u.itemProgress);
  return `${u.chessId}${u.diy ? `~${u.diy.charId}` : ''}:${u.row},${u.col}:${u.skillIndex}:${u.dir}`
    + `${u.skin ? `:${u.skin}` : ''}${u.items?.length ? `!${u.items.join(',')}` : ''}${u.module ? `|m=${u.module}` : ''}${u.sp != null ? `|sp=${u.sp}` : ''}`
    + `${u.cast ? `|cast=${u.cast}` : ''}${u.infSp ? '|isp=1' : ''}${u.infDur ? '|idur=1' : ''}${u.infHp ? '|ihp=1' : ''}`
    + `${u.potential != null ? `|pot=${u.potential}` : ''}${u.cultivate != null ? `|cult=${u.cultivate}` : ''}`
    + `${u.standIn ? '|standin=1' : ''}${Array.isArray(u.grantedBonds) && u.grantedBonds.length ? `|gb=${u.grantedBonds.join('+')}` : ''}`
    + `${u.hpPct != null && u.hpPct < 1 ? `|hp=${u.hpPct}` : ''}${u.down ? '|down=1' : ''}${ipStr ? `|ip=${ipStr}` : ''}`;
}).join(';');

/**
 * The SP numbers of a skill record (data/chess.json skills[]) for the drawer: its own starting SP, its cost, the most it
 * holds (cost × charges) and whether it is passive (no SP to set).
 */
export function skillSpOf(rec) {
  if (!rec) return { init: null, cost: 0, max: null, passive: true };
  const passive = rec.skillType === 'PASSIVE' || rec.spType === 'ON_DEPLOY' || rec.spType === 8;
  const cost = !passive && Number.isFinite(rec.spCost) ? rec.spCost : 0;
  const charges = Number(rec.maxChargeTime) > 1 ? Number(rec.maxChargeTime) : 1;
  return { init: passive ? null : Number.isFinite(rec.initSp) ? rec.initSp : 0, cost, max: cost ? cost * charges : null, passive };
}

/** The SP number an entry's `sp` sends (null: none, the skill keeps its own). */
export const spValue = (sp) => (sp === SP_FULL ? SP_FULL_VALUE : Number.isInteger(sp) && sp >= 0 ? sp : null);

/**
 * The entry as a PlayerBattleInput unit. `golden`: the chess is an elite (only an elite fights with a module; a normal
 * form keeps its choice for when it is switched to elite).
 */
export function battleUnit(u, uid, { golden = false, defaultPotential = null, defaultCultivate = null } = {}) {
  const out = { uid, kind: 'chess', chessId: u.chessId, row: u.row, col: u.col, dir: u.dir, items: [...(u.items || [])] };
  if (u.diy) out.diy = { ...u.diy };
  else {
    out.skillIndex = u.skillIndex;
    const mod = u.module ?? u.moduleId;
    if (golden && mod) out.moduleId = mod;
  }
  const pot = u.potential ?? defaultPotential;
  if (pot != null) out.potential = pot;
  const cult = u.cultivate ?? defaultCultivate;
  if (cult != null) out.cultivate = cult;
  if (u.standIn) out.standIn = true;
  if (Array.isArray(u.grantedBonds) && u.grantedBonds.length) out.grantedBonds = [...u.grantedBonds];
  if (Array.isArray(u.itemProgress) && u.itemProgress.length) {
    out.itemProgress = u.itemProgress.map((p, idx) => ({ uid: p.uid ?? (uid * 10 + idx + 1), id: p.id, current: Number(p.current) || 0, total: Math.max(1, Number(p.total) || 1) }));
  }
  const sp = u.carryState?.sp ?? spValue(u.sp);
  const rawHpPct = u.carryState?.hpPct ?? u.hpPct;
  const hpPct = Number.isFinite(rawHpPct) && rawHpPct > 0 && rawHpPct < 1 ? rawHpPct : null;
  const down = !!(u.carryState?.down ?? u.down);
  if (sp != null || hpPct != null || down) {
    out.carryState = {
      ...(sp != null ? { sp } : null),
      ...(hpPct != null ? { hpPct } : null),
      ...(down ? { down: true } : null),
    };
  }
  return out;
}

/**
 * Where the unit card sits: beside its piece, inside the window. Pure.
 * When `dir` is omitted/null, preserves legacy right-first placement; when given, avoids covering the unit's facing range.
 */
export function cardPlace(g, w, h, vw, vh, pad = 10, dir = null) {
  if (!g) return { left: vw - w - pad, top: pad };
  const gap = (g.s > 0 ? g.s : 60) * 1.15;
  const tryRight = g.x + gap;
  const tryLeft = g.x - gap - w;
  let left;
  if (dir === 'RIGHT') {
    left = tryLeft;
    if (left < pad) left = tryRight;
  } else if (dir === 'LEFT') {
    left = tryRight;
    if (left + w > vw - pad) left = tryLeft;
  } else if (dir === 'UP' || dir === 'DOWN') {
    const rightRoom = vw - pad - tryRight;
    const leftRoom = g.x - gap - pad;
    if (rightRoom >= leftRoom) {
      left = tryRight;
      if (left + w > vw - pad && leftRoom > rightRoom) left = tryLeft;
    } else {
      left = tryLeft;
      if (left < pad && rightRoom > leftRoom) left = tryRight;
    }
  } else {
    left = tryRight;
    if (left + w > vw - pad) left = tryLeft;
  }
  left = Math.max(pad, Math.min(vw - w - pad, left));
  const top = Math.max(pad, Math.min(vh - h - pad, g.y - Math.min(h / 2, 120)));
  return { left: Math.round(left), top: Math.round(top) };
}

/** The sandbox cards' zoom (--sb-zoom in sandbox.html): 1 up to 1650 px wide, then growing with the window, at most 1.15. */
export const sandboxZoom = (w) => Math.min(1.15, Math.max(1, Math.round((w / 1650) * 20) / 20));

/**
 * Why a unit of the link is left out of the board (null: it is placed). The sandbox runs one game version's data: an
 * operator of another season (Season 1's Arene, char_271_spikes, in a Season 2 Custom Squad slot) has no record here.
 * @param {any} u the parsed entry
 * @param {{ chess: any, rec: any, tier?: number|null, allowed: boolean, name?: string }} c the slot / chess record, the
 *   record it would fight as, the slot's tier, whether its tile takes it, its name
 */
export function leftOutReason(u, { chess, rec, tier = null, allowed, name = '' }) {
  const id = u.diy ? u.diy.charId : u.chessId;
  const who = `${name ? `${name} (${id})` : id}${u.diy ? ' in a Custom Squad slot' : ''}`;
  if (!chess) return `${who}: not in this game version's data`;
  if (!rec) return u.diy ? `${who}: not in this game version's ${tier ? `tier ${tier} ` : ''}Custom Squad pool` : `${who}: no record in this game version`;
  if (!allowed) return `${who}: can't be deployed on row ${u.row}, col ${u.col} of this map`;
  return null;
}

/**
 * The board in another game version: each unit's operator (charId) and form (normal / elite) found in that version's
 * chess list, under its piece id there (piece ids are per version). `recOf(u)` = the unit's record here, null for one
 * kept as it is (a Custom Squad pick: its slot is checked by the version itself). Returns the units it has and the
 * ones it does not.
 * @param {any[]} units @param {any[]} list the version's chess records @param {(u: any) => any} recOf
 * @returns {{ kept: any[], gone: any[] }}
 */
export function matchUnitsByOperator(units, list, recOf) {
  const kept = [];
  const gone = [];
  for (const u of units) {
    const rec = recOf(u);
    if (!rec) { kept.push(u); continue; }
    const hit = list.find((r) => r && r.charId === rec.charId && !!r.isGolden === !!rec.isGolden && !r.isDiy);
    if (hit) kept.push({ ...u, chessId: hit.chessId });
    else gone.push(u);
  }
  return { kept, gone };
}

/**
 * Hold a unit's skill the way the sandbox asks (after every battle step; page-only — the sim is not changed): `cast`
 * 'on' starts it (free) whenever it is not running, 'off' ends it and empties its SP; `infSp` keeps the SP full while it
 * is not running; `infDur` keeps a running skill from running out. `sk` = the sim's Skill (server/sim/skills.js).
 * Returns what it did (for the tests): a list of 'start' / 'end' / 'sp' / 'dur'.
 */
export function holdSkill(sk, { cast = null, infSp = false, infDur = false } = {}) {
  const did = [];
  if (!sk || sk.noSkill || sk.kind === 'passive') return did;
  const u = sk.unit;
  if (u && (!u.alive || !u.deployed)) return did;
  if (cast === 'off') {
    if (sk.active && sk.isTimed) { sk.end('sandbox'); did.push('end'); }
    if (sk.sp > 0 || sk.charges > 0) { sk.sp = 0; sk.charges = 0; did.push('sp'); }
    return did;
  }
  if (infSp && !(sk.active && sk.isTimed) && sk.charges < sk.maxCharges) { sk.setSpTotal(SP_FULL_VALUE); did.push('sp'); }
  if (cast === 'on' && !sk.active && sk.activate('sandbox', { free: true })) did.push('start');
  if (infDur && sk.active) {
    if (sk.kind === 'duration' && sk.duration > 0 && sk.timeLeft < sk.duration) { sk.timeLeft = sk.duration; did.push('dur'); }
    if (sk.kind === 'ammo') {
      if (sk.ammoMax > 0 && sk.ammoLeft < sk.ammoMax) { sk.ammoLeft = sk.ammoMax; did.push('dur'); }
      if (Number.isFinite(sk.timeLeft) && sk.duration > 0 && sk.timeLeft < sk.duration) { sk.timeLeft = sk.duration; if (!did.includes('dur')) did.push('dur'); }
    }
  }
  return did;
}

/**
 * Pick the first free legal board tile for operator record `rec`, preferring ranged high-ground for non-MELEE units.
 * Shared by both Core Bond bulk placement and 1-click Operator Palette auto-placement.
 * @param {any} rec
 * @param {Map<string, string>} tiles map of "r,c" -> tile class ('melee'|'ranged')
 * @param {Set<string>} taken occupied "r,c" keys
 * @param {(rec: any, key: string) => boolean} allows
 * @returns {[number, number] | null}
 */
export function pickAutoPlaceTile(rec, tiles, taken, allows) {
  if (!rec || !tiles || typeof tiles.keys !== 'function' || typeof allows !== 'function') return null;
  const order = [...tiles.keys()]
    .map((k) => k.split(',').map(Number))
    .sort((a, b) => a[1] - b[1] || a[0] - b[0])
    .map(([r, c]) => `${r},${c}`);
  const fits = order.filter((k) => !taken?.has?.(k) && allows(rec, k));
  if (!fits.length) return null;
  const key = (rec.position !== 'MELEE' && fits.find((k) => tiles.get(k) === 'ranged')) || fits[0];
  return key.split(',').map(Number);
}
