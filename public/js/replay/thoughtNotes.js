// public/js/replay/thoughtNotes.js — the theater's "Her notes this round" in plain words (theaterApp.js ThoughtsPanel).
// A note is one PRTS trace line as server/match/replayMatchEnv.js createThinker keeps it: `stage`, `goal`, `reason`,
// `gate` (the funds line), `top` (the compared options), the entry's structured fields (`role`, `focus`, `seconds`,
// `engine`) and, for SECOND, the parsed reading (`second`). Each stage the bot emits (server/match/botPrts*.js
// emitPrtsTrace: BAND_DRAFT, SP_DRAFT, SECOND, MACRO, PLANNER, PLACEMENT, BOSS_PREP, INFINITE, FORESIGHT, MERGE, PROBE,
// ENGINE, WAVE) has a renderer that reads that stage's known format; what it cannot read stays in `raw` (the page shows
// it collapsed), never as the main text. Pure: no imports; names come from the caller (`names`), so no game-data id
// reaches the text when the names resolve.

/**
 * @typedef {{ bond: (id: string) => string, chess: (id: string) => string, band: (id: string) => string,
 *   engine: (mode: string) => string }} NoteNames
 */

const ROLE_WORDS = { anchor: 'anchor', hyper: 'hyper (stacking)', support: 'support' };

// the planner's branches (server/match/botPrtsPlanner.js branches)
const BRANCH_WORDS = {
  base: 'her first buying plan',
  'hyper-engine-commit': 'going all in on her funds engine',
  'engine-cycle': 'cycling her funds engine',
  'refresh-hunt-engine': 'refreshing to hunt engine pieces',
  'level-first': 'levelling the shop first',
  'merge-tempo': 'finishing merges first',
};

const PLACEMENT_WORDS = {
  'Boss-round lineup rehearsal': 'her boss-round lineup',
  'Co-op sustain layout': 'a co-op layout that keeps her board standing',
  'Hyper rig & sustain layout': 'a stacking layout that also holds',
  'Standard exposure layout': 'her standard layout',
};

// the two engine alliances the stance and engine lines count (ps.layers investShip / visiShip)
const ENGINE_STACKS = [['Inv', 'investShip'], ['Visi', 'visiShip']];

const plural = (n, one, many = `${one}s`) => `${n} ${Number(n) === 1 ? one : many}`;
const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const roleWord = (r) => ROLE_WORDS[String(r || '').toLowerCase()] || 'her role';
const branchWord = (id) => BRANCH_WORDS[id] || 'another buying plan';

/** The funds line `L3 · 9g (res 0g)` / `9g` in words, or null when it does not read. */
function gateWords(gate) {
  const g = /^(?:L(\d+) · )?(-?\d+)g(?: \(res (-?\d+)g\))?$/.exec(String(gate || ''));
  if (!g) return null;
  const bits = [];
  if (g[1]) bits.push(`shop level ${g[1]}`);
  bits.push(plural(g[2], 'fund'));
  if (g[3] != null) bits.push(Number(g[3]) > 0 ? `${g[3]} kept in reserve` : 'none reserved');
  return bits.join(', ');
}

/** Engine alliance stacks of `Inv a, Visi b` that are above 0, by name. */
function engineStacks(text, names) {
  const out = [];
  for (const [tag, id] of ENGINE_STACKS) {
    const x = new RegExp(`${tag} (\\d+)`).exec(text);
    if (x && Number(x[1]) > 0) out.push(`${names.bond(id)} ${plural(x[1], 'stack')}`);
  }
  return out;
}

const sentence = (s) => (s && !/[.!?]$/.test(s) ? `${s}.` : s);

function renderSecond(n, names) {
  const s = n.second;
  if (!s) return null;
  const picked = s.rows.filter((r) => r.picked);
  const rest = s.rows.filter((r) => !r.picked).slice(0, 3);
  const worth = (x) => Math.round(x * 10) / 10;
  const row = (r) => `${names.bond(r.id)} (tier ${r.tier}, ${plural(r.slots, 'board slot')}, worth ${worth(r.worth)})`;
  const core = s.core.id ? names.bond(s.core.id) : null;
  const out = [];
  out.push(picked.length
    ? `Second alliance${picked.length > 1 ? 's' : ''}: ${list(picked.map(row))}${core ? `, for her ${core} carriers` : ''}.`
    : 'No second alliance is worth its board slots this round.');
  if (rest.length) out.push(`Next best: ${list(rest.map((r) => `${names.bond(r.id)} ${worth(r.worth)}`))}.`);
  if (core) {
    const carriers = s.core.carriers.map((c) => names.chess(c.id));
    out.push(`Core: ${core} tier ${s.core.tier}, about ${plural(s.core.stacks, 'stack')} a battle until the boss round${carriers.length ? `, carried by ${list(carriers)}` : ''}.`);
  }
  return { text: out.join(' ') };
}

function renderMacro(n, names) {
  const g = /^R(\d+) (\w+) stance$/.exec(n.goal || '');
  const r = /^LP (\d+) · ([01])-Touch · Engine: (\S+) \(([^)]*)\)/.exec(n.reason || '');
  if (!g || !r) return null;
  const out = [`Round ${g[1]}, playing ${roleWord(n.role || g[2])}. ${plural(r[1], 'life point')}.`];
  out.push(r[2] === '1' ? 'The team has Touch (a free Medic on every board).' : 'No Touch on the team.');
  const engine = n.engine || r[3];
  if (engine && engine !== 'none') out.push(`Economy plan: ${names.engine(engine)}.`);
  const stacks = engineStacks(r[4], names);
  if (stacks.length) out.push(`${list(stacks)}.`);
  const seconds = (n.seconds || []).map(names.bond);
  if (seconds.length) out.push(`Second alliances: ${list(seconds)}.`);
  const gate = gateWords(n.gate);
  if (gate) out.push(sentence(gate[0].toUpperCase() + gate.slice(1)));
  return { text: out.join(' ') };
}

/** `base (L1:1 L2:3 R2L:28)` → its words. */
function plannerOption(label, score) {
  const x = /^(\S+) \(L1:(\d+) L2:(\d+) R2L:(\d+)\)$/.exec(label || '');
  if (!x) return null;
  return `${branchWord(x[1])} ${score} (${plural(x[2], 'leak')} this round, ${x[3]} next round, ${plural(x[4], 'stack')})`;
}

function renderPlanner(n) {
  const goal = /^ShadowMatch -> (\S+)(?: \((\d+) ops\))?$/.exec(n.goal || '');
  if (!goal) return null;
  const reason = n.reason || '';
  let main = null;
  const kept = /^Base scored (\d+) \(L1 leaks (\d+), R2 layers (\d+), R2 (\d+)g\); no alt beat margin\.$/.exec(reason);
  const moved = /^(\S+) scored (\d+) vs base (\d+) \(L1 leaks (\d+) vs (\d+), R2 layers (\d+) vs (\d+), R2 (\d+)g vs (\d+)g; (\d+) ops\)\.$/.exec(reason);
  if (kept) {
    main = `Kept ${branchWord('base')}: no alternative beat it. She expects ${plural(kept[2], 'leak')} in this round's battle, `
      + `and ${plural(kept[3], 'stack')} and ${plural(kept[4], 'fund')} next round.`;
  } else if (moved) {
    main = `Chose ${branchWord(moved[1])} over her first buying plan (${moved[2]} to ${moved[3]}): `
      + `${plural(moved[4], 'leak')} this round against ${moved[5]}, ${moved[6]} stacks next round against ${moved[7]}, `
      + `${moved[8]} funds next round against ${moved[9]}.`;
  } else if (/^Keeping the base main pass/.test(reason)) {
    main = `Kept ${branchWord('base')}: no alternative beat it on leaks or funds.`;
  } else if (/^Winning branch replays \d+ op/.test(reason)) {
    main = `Chose ${branchWord(goal[1])}.`;
  }
  if (!main) return null;
  const options = (n.top || []).map((c) => plannerOption(c.label, c.score)).filter(Boolean);
  return { text: options.length ? `${main} Plans compared: ${options.join('; ')}.` : main };
}

function renderPlacement(n) {
  const what = PLACEMENT_WORDS[n.goal];
  const cap = /cap (\d+) layouts/.exec(n.reason || '');
  if (!what) return null;
  return { text: `Arranging ${what}${cap ? `: she tries up to ${plural(cap[1], 'layout')} in quick battles and keeps the best` : ''}.` };
}

function renderBossPrep(n) {
  const gate = gateWords(n.gate);
  const tail = gate ? ` (${gate})` : '';
  if (n.goal === 'R15 Hidden Core prep') return { text: `Hidden Core preparation${tail}: hunting merges, boss gear and Doctor Projection.` };
  if (n.goal === 'R15 Hidden Core spend-down') return { text: `Hidden Core: spending her remaining funds on boss gear and carry items${tail}.` };
  return null;
}

function renderInfinite(n, names) {
  const r = /\(([^)]*)\); running up to (\d+) cycle actions with (\d+)g reserve/.exec(n.reason || '');
  if (!/^Natural Infinite/.test(n.goal || '') || !r) return null;
  const stacks = engineStacks(r[1], names);
  return {
    text: `Her funds engine is running${stacks.length ? ` (${list(stacks)})` : ''}: up to ${plural(r[2], 'engine action')} this preparation, keeping ${plural(r[3], 'fund')} in reserve.`,
  };
}

function renderForesight(n) {
  const snipe = /^Foresight snipe \(depth (\d+)\)$/.exec(n.goal || '');
  const rolls = /up to (\d+) rolls for up to (\d+)/.exec(n.reason || '');
  if (snipe && rolls) return { text: `Looking ${plural(rolls[1], 'shop refresh', 'shop refreshes')} ahead for up to ${plural(rolls[2], 'key operator')} to buy.` };
  const lv = /^Upgraded to L(\d+)/.exec(n.reason || '');
  if (n.goal === 'Foresight Shop L6 push' && lv) return { text: `Levelled the shop to level ${lv[1]}: the shops ahead hold tier 6 or engine operators she wants.` };
  return null;
}

function renderBandDraft(n, names, ctx) {
  const goal = n.goal || '';
  if (goal.startsWith('draft: ')) {
    const moved = [...goal.slice(7).matchAll(/(\S+) x([\d.]+)/g)].map((x) => `${names.band(x[1])} ×${x[2]}`);
    if (!moved.length) return null;
    return { text: `Strategy draft: this match's bans change what some strategies are worth to her: ${list(moved)}.`, raw: n.reason };
  }
  if (!/^Draft /.test(goal)) return null;
  const band = ctx.band ? names.band(ctx.band) : 'her strategy';
  if (/^Draft Team Medic/.test(goal)) return { text: `Took ${band}, the team's Medic strategy: every board gets a free Medic and SP.` };
  const pick = /\((hyper|anchor) pick\)$/.exec(goal);
  const claimed = /teammate-claimed bonds \(([^)]*)\)/.exec(n.reason || '');
  let text = `Took ${band}${pick ? ` as the team's ${pick[1]} pick` : ''}`;
  if (claimed) text += `, staying clear of the alliances her teammates play (${list(claimed[1].split(', ').map(names.bond))})`;
  else if (/role mix/.test(n.reason || '')) text += ', the best fit for the team\'s roles';
  else if (/Top solo Band score/.test(n.reason || '')) text += ', the best strategy for this match';
  else if (/Kjerag/.test(n.reason || '')) text += `, for a fast ${names.bond('kjeragShip')} carry`;
  return { text: `${text}.` };
}

function renderSpDraft(n, names) {
  const r = /^Picked (\S+) card #(\d+) \(score ([-\d.]+)\) for focus (\S+)\.$/.exec(n.reason || '');
  if (!r) return null;
  const focus = r[4] === 'flex' ? 'no fixed core yet' : `her ${names.bond(r[4])} core`;
  return { text: `Tactic draft: took card ${r[2]} (a ${r[1]} card), the best for ${focus}.` };
}

function renderMerge(n) {
  const r = /^merge (.+?)(?: via (.+?))?: offer (.+) \(tier (\d+)\); wants (.+?) \([-\d.]+\)(?:; first, then (.+?): ([-\d.]+) vs ([-\d.]+) the other way)?$/.exec(n.reason || '');
  if (!r) return null;
  let text = `Completing her ${r[1]} merge${r[2] ? ` with ${r[2]}` : ''}: the free pick will offer ${r[3]} (tier ${r[4]}), and she wants ${r[5]}.`;
  if (r[6]) text += ` She buys it before ${r[6]}: worth ${r[7]} against ${r[8]} the other way round.`;
  return { text };
}

function renderProbe(n) {
  const pick = /-> (.+)$/.exec(n.reason || '');
  const changed = n.goal === 'Buy tested: simulation changed the pick';
  if (!changed && n.goal !== 'Buy tested: static pick confirmed') return null;
  const tail = pick && !pick[1].endsWith('…') ? ` She buys ${pick[1]}.` : '';
  return {
    text: `Tested her buy options in quick battles: ${changed ? 'the battles changed her pick' : 'the battles confirmed her pick'}.${tail}`,
    raw: n.reason,
  };
}

function renderEngine(n) {
  const r = /^engine: (.+?) (at trigger tile|at \S+|not fielded), fired (\d+)x per round, \+([\d.]+) funds per round(?:, (.+?) behind)?(?:;|$)/.exec(n.reason || '');
  if (!r) return null;
  const where = r[2] === 'not fielded' ? 'is not on the board' : r[2] === 'at trigger tile' ? 'stands on its trigger tile' : `stands on tile ${r[2].slice(3)}`;
  let text = `Her re-trigger engine ${r[1]} ${where}: it fires ${r[3] === '1' ? 'once' : `${r[3]} times`} a round for +${r[4]} funds`;
  if (r[5]) text += `, with ${r[5]} behind it`;
  // the layout rule's drop and the free units kept or sold stay in the raw text
  return { text: `${text}.`, ...(/layout rule dropped|free units/.test(n.reason) ? { raw: n.reason } : {}) };
}

function renderWave(n) {
  const r = /^wave: (.+)$/.exec(n.reason || '');
  if (!r || r[1].endsWith('…')) return null;
  const lanes = r[1].split('; ').filter((x) => !/^no geometry/.test(x))
    .map((x) => x.replace(/ r([\d.]+)/g, ' radius $1'));
  if (!lanes.length || lanes[0] === 'none') return { text: 'The coming wave: nothing to read.' };
  return { text: `The coming wave: ${lanes.join('; ')}.` };
}

const RENDERERS = {
  SECOND: renderSecond,
  MACRO: renderMacro,
  PLANNER: renderPlanner,
  PLACEMENT: renderPlacement,
  BOSS_PREP: renderBossPrep,
  INFINITE: renderInfinite,
  FORESIGHT: renderForesight,
  BAND_DRAFT: renderBandDraft,
  SP_DRAFT: renderSpDraft,
  MERGE: renderMerge,
  PROBE: renderProbe,
  ENGINE: renderEngine,
  WAVE: renderWave,
};

/** The trace stages this module reads (every stage the bot's emitPrtsTrace calls carry). */
export const NOTE_STAGES = Object.freeze(Object.keys(RENDERERS));

/** The note's raw trace text, for the collapsed toggle. */
export function noteRaw(n) {
  return [n.goal, n.reason, n.gate].filter(Boolean).join(' — ');
}

/**
 * One note in plain words: `{ text, raw, parsed }`. `text` is what she decided and why; `raw` the trace text the
 * renderer did not turn into words (null when it said everything); `parsed` false when the stage's format did not
 * read (the text then only says which kind of note it is).
 * @param {object} n the note @param {NoteNames} names @param {{ band?: string|null }} [ctx] the seat's strategy
 */
export function noteText(n, names, ctx = {}) {
  const render = RENDERERS[n?.stage];
  let out;
  try {
    out = render ? render(n, names, ctx) : null;
  } catch {
    out = null;
  }
  if (out?.text) return { text: out.text, raw: out.raw ?? null, parsed: true };
  return { text: 'A note this page cannot put into words yet (the raw text is below).', raw: noteRaw(n), parsed: false };
}
