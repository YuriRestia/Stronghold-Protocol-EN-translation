// public/js/replay/thoughtNotes.js — the theater's "Her notes this round" in plain words (theaterApp.js ThoughtsPanel).
// A note is one PRTS trace line as server/match/replayMatchEnv.js createThinker keeps it: `stage`, `goal`, `reason`,
// `gate` (the funds line), `top` (the compared options), the entry's structured fields (`role`, `focus`, `seconds`,
// `engine`) and, for SECOND, the parsed reading (`second`). Each stage the bot emits (server/match/botPrts*.js
// emitPrtsTrace: BAND_DRAFT, SP_DRAFT, SECOND, MACRO, PLANNER, PLACEMENT, BOSS_PREP, INFINITE, FORESIGHT, MERGE, PROBE,
// ENGINE, WAVE, LAYOUT) has a renderer that reads that stage's known format; what it cannot read stays in `raw` (the
// page shows it collapsed), never as the main text. A LAYOUT note whose fielded layout has an operator facing away
// from the enemy's path comes back with `away: true` (the page marks it). layoutLines turns the layout record
// (botPrtsPlacement.js prtsLayoutRecord) into the sentences of "The layout she chose" and "Layout rehearsal". Pure: no
// imports; names come from the caller (`names`), so no game-data id reaches the text when the names resolve.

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

// ---- the layout record (server/match/botPrtsPlacement.js prtsLayoutRecord, botPrts.js traceLayoutNote) ---------------

/** The refinement steps (botPrtsPlacement.js REFINE_STEPS) in words: why a unit was moved (`move`) or turned (`turn`). */
const STEP_WORDS = {
  facing: { turn: 'it faced away from the lanes it could cover, so it turns to the lane it reaches best' },
  facing1: { turn: 'it faced away from the lanes it could cover, so it turns to the lane it reaches best' },
  front: { move: 'the sturdier blocker takes the first contact and the damage dealer stands behind the front-row blockers' },
  mire: { move: 'off a mire tile, which slows her own units too' },
  summon: { move: 'a summon onto the tile its range is expected to work best' },
  summon2: { move: 'a summon onto its second-best tile' },
  frail: { move: 'a frail unit out of reach of the lanes with ranged or area enemies' },
  hazard: { move: 'off the death and attack areas of the enemies her blockers hold' },
  air: { move: 'an anti-air unit onto the flyers\' least covered lane' },
  stealth: { move: 'to cover the lane the stealth enemies take' },
  early: { turn: 'to face the area enemies\' approach and hit them before they reach the blockers' },
  neighbour: {
    move: 'onto the tile a neighbour stack trait feeds, for its stacks',
    turn: 'the stack trait\'s holder faces a better neighbour, for its stacks (the lanes are not weighed)',
  },
  redeployers: { move: 'a jumping operator trades places with a blocker that stays on the lane' },
  defeat: { move: 'an operator that gains stacks when knocked out goes forward to meet the wave first' },
  devour: { move: 'the devour chain re-ordered so the member who gains most ends it' },
};

const KIND_WORDS = {
  default: 'her planner\'s base layout',
  engine: 'her re-trigger engine\'s layout',
  position: 'her positional-stacking layout',
  safe: 'her layout off the infection tiles',
  legacy: 'the shared planner\'s layout',
  'legacy-safe': 'the shared planner\'s layout off the infection tiles',
  'legacy-variant': 'a variant of the shared planner\'s layout',
  carry: 'a layout for the infection tiles',
  variant: 'a planner variant',
  sweep: 'a planner variant from the wide grid',
  'leader-chain': 'a layout that chains her units on the leader',
  'leader-chain-build': 'a boss layout chaining blockers ahead of the leader',
  'leader-hold': 'a layout that holds the leader',
  strike: 'a layout that strikes the leader in pairs',
  'sustain-hold': 'a boss layout built around healer cover',
  'decoy-far': 'a gun-boss layout with a far decoy',
  'decoy-patrol': 'a gun-boss layout with a patrol-lane decoy',
  'decoy-sustain': 'a gun-boss decoy layout with sustain',
  'alt-healer-decoy': 'a healer-swap decoy layout',
  'alt-healer-main': 'a healer-swap boss layout',
  'alt-healer-hold': 'a healer-swap hold layout',
  'alt-dps-main': 'a damage-swap boss layout',
  'alt-dps-decoy': 'a damage-swap decoy layout',
  'alt-dps-chain': 'a damage-swap leader-chain layout',
  'alt-dps-col-spread': 'a damage-swap column-spread layout',
  'alt-dps-strike': 'a damage-swap strike layout',
  'col-spread': 'a boss layout spread across columns',
  spread: 'a spread-out boss layout',
  'low-body': 'a boss layout with lighter leader-body weight',
  'devour-feed': 'a devour-feeding layout',
  boss: 'a boss-round layout',
};
const LINEUP_WORDS = {
  short: 'a lineup one member short of her main alliance\'s threshold',
  healer: 'a lineup with a healer swapped in',
  'dealer-out': 'a lineup that trades a damage dealer for sustain',
  combat: 'her combat lineup, without the stacking rig',
};
const PARAM_WORDS = {
  hold: 'holding', kill: 'kills', spread: 'spread', secondHold: 'second blocker', healHold: 'healer cover',
  roadPenalty: 'road cost', body: 'leader body', strike: 'strike', strikeSafe: 'strike safety',
};
const ORDER_WORDS = {
  anchor: 'fewest leaks first', hyper: 'most stacks first', unite: 'fewest leaks, ready to help a teammate',
  boss: 'leader damage first', losses: 'fewest leaks, then fewest losses',
};
const DIR_WORDS = { LEFT: 'left', RIGHT: 'right', UP: 'up', DOWN: 'down' };
/** The key that decided between two layouts (server/sim/rehearsal.js decidingKey), in words. */
const KEY_WORDS = {
  leaks: 'fewer leaks', gain: 'more stacks gained', lost: 'fewer operators lost', time: 'a quicker clear',
  boss: 'more leader damage', kills: 'more kills',
};

/** Why a facing is flagged (botPrtsPlacement.js facesAway): 'a' no lane at all, 'b' only the lane tiles behind it. */
const awayWords = (w) => (w === 'b'
  ? 'away from the enemies\' approach, it reaches only the lane behind it, where enemies arrive after passing it'
  : 'away from the enemy\'s path, its range reaches none of the lanes this wave uses');

const tileWords = (k) => {
  const x = /^(\d+),(\d+)$/.exec(String(k || ''));
  return x ? `row ${x[1]}, column ${x[2]}` : 'an unrecorded tile';
};
const dirWord = (d) => DIR_WORDS[d] || 'an unrecorded way';

/** A candidate's kind in words (its label: botPrtsPlacement.js tagPlan / refinedLabel). */
export function layoutKindWords(c) {
  if (!c || !c.k) return 'another layout';
  if (c.k === 'lineup') return LINEUP_WORDS[c.lu] || 'a lineup with other operators';
  if (c.k === 'refined') {
    const base = c.of ? (KIND_WORDS[c.of] || (c.of === 'refined' ? 'a refined copy' : 'another layout')) : 'her first layout';
    const steps = [...new Set((c.st || []).map((s) => (s === 'facing1' ? 'facing' : s === 'summon2' ? 'summon' : s)))];
    const what = steps.map((s) => ({
      facing: 'facings', front: 'front row', mire: 'off mire', summon: 'summons', frail: 'frail units back', hazard: 'off hazard areas',
      air: 'anti-air', stealth: 'stealth lane', early: 'early hits', neighbour: 'neighbour stacks', redeployers: 'jumpers off the lanes',
      defeat: 'knock-out stackers forward', devour: 'devour chain',
    }[s] || 'another step'));
    return `a refined copy of ${base} (${list(what)})`;
  }
  const word = KIND_WORDS[c.k] || 'another layout';
  if ((c.k === 'variant' || c.k === 'sweep' || c.k === 'legacy-variant') && c.p && Object.keys(c.p).length) {
    return `${word} (${Object.entries(c.p).map(([k, v]) => `${PARAM_WORDS[k] || 'setting'} ${v}`).join(', ')})`;
  }
  return word;
}

/** An outcome in words: "1 leak, 0 operators lost, 12 stacks" / "stopped early after 3 leaks" / not recorded. */
function outcomeShort(o) {
  if (!o) return 'its outcome is not recorded';
  if (o.stop != null) return `stopped early after ${plural(o.stop, 'leak')} (it could no longer win)`;
  return `${plural(o.leaks, 'leak')}, ${plural(o.lost, 'operator')} lost, ${plural(o.gain, 'stack')}`;
}

/**
 * The layout record in plain sentences: `{ head, changes, outcome, others, away }` — head: which candidate she fielded
 * and of what kind; changes: one sentence per operator whose tile or facing differs from her first layout, with the rule
 * that made it; outcome: what it was expected to do against her first layout; others: the other candidates tried (for
 * a collapsed list); away: the fielded operators facing away from the enemy's path. `names.chess` / `names.token` name
 * the units (the record's `ids`); no id reaches the text when they resolve.
 * @param {object} rec @param {{ chess: (id: string) => string, token?: (id: string) => string }} names
 */
export function layoutLines(rec, names) {
  if (!rec || !Array.isArray(rec.cands)) return null;
  const tok = new Set(rec.tok || []);
  const unit = (u) => {
    const id = rec.ids?.[u];
    if (!id) return 'an operator';
    return (tok.has(Number(u)) && names.token ? names.token(id) : names.chess(id)) || 'an operator';
  };
  const win = rec.cands.find((c) => c.i === rec.win) || null;
  const first = rec.cands.find((c) => c.i === 0) || null;
  const order = ORDER_WORDS[rec.order] ? `her judge order (${ORDER_WORDS[rec.order]})` : 'her judge order';
  let head;
  if (rec.win === 0) {
    head = `She kept her first layout, ${layoutKindWords(first)}: none of the ${plural(Math.max(0, rec.n - 1), 'other layout')} did better by ${order}.`;
  } else if (rec.win > 0) {
    head = `She fielded layout ${rec.win + 1} of ${rec.n}, ${layoutKindWords(win)}, over her first layout, ${layoutKindWords(first)}.`;
  } else {
    head = 'The fielded layout is not one of the candidates she rehearsed.';
  }
  const changes = (rec.chg || []).map((c) => {
    const moved = c.f !== c.t;
    const step = (c.r || []).map((s) => STEP_WORDS[s]).find(Boolean);
    const why = step ? (moved ? step.move || step.turn : step.turn || step.move)
      : `${layoutKindWords(win)} places it there`;
    const text = moved
      ? `Moved ${unit(c.u)} ${c.f ? `from ${tileWords(c.f)} ` : ''}to ${tileWords(c.t)}, facing ${dirWord(c.d)}: ${why}.`
      : `Turned ${unit(c.u)} to face ${dirWord(c.d)}: ${why}.`;
    return { text, away: !!(c.a || c.b), back: !!c.b };
  });
  let outcome = null;
  if (rec.win > 0) {
    const w = win?.o;
    const f = first?.o;
    const said = (o, who, whose) => (!o ? `${whose} outcome is not recorded`
      : o.stop != null ? `${whose} rehearsal was stopped early after ${plural(o.stop, 'leak')}`
        : `${who} was expected to leak ${o.leaks}, lose ${plural(o.lost, 'operator')} and gain ${plural(o.gain, 'stack')}`);
    const on = KEY_WORDS[rec.by] ? ` on ${KEY_WORDS[rec.by]}` : '';
    const beat = {
      better: `It ranked ahead${on}, by ${order}.`,
      tied: `It tied her first layout on every key ${order} ranks and won the last tie-break.`,
      worse: 'Her first layout ranked ahead of it, yet it was fielded (her signal changed which order judged).',
    }[rec.beat] || '';
    outcome = `${said(w, 'It', 'Its')}; ${said(f, 'her first layout', 'her first layout\'s')}. ${beat}`.trim();
  } else if (rec.win === 0 && first?.o) {
    outcome = `It was expected to: ${outcomeShort(first.o)}.`;
  }
  const others = rec.cands.filter((c) => c.i !== rec.win && c.i !== 0)
    .map((c) => `Layout ${c.i + 1}, ${layoutKindWords(c)}: ${outcomeShort(c.o)}.`);
  const away = (rec.away || []).map((a) => `${unit(a.u)} faces ${dirWord(a.d)} at ${tileWords(a.t)}: ${awayWords(a.w)}.`);
  const tried = rec.sim ? `${plural(rec.sim, 'layout')} simulated${rec.stopped ? `, ${rec.stopped} stopped early` : ''}.` : null;
  return { head, changes, outcome, others, away, tried };
}

function renderLayout(n, names) {
  const l = n.layout;
  if (!l || !Number.isInteger(l.win) || !Number.isInteger(l.n)) return null;
  const kind = layoutKindWords({ k: l.k, st: l.st });
  const head = l.win === 0
    ? `Kept her first layout (${kind}) after rehearsing ${plural(l.n, 'layout')}.`
    : `Fielded layout ${l.win + 1} of ${l.n}: ${kind}.`;
  const tail = l.win > 0 && l.w && l.f && l.w.stop == null
    ? ` Expected ${plural(l.w.leaks, 'leak')} and ${plural(l.w.gain, 'stack')}, against ${l.f.stop != null ? `her first layout stopped early after ${plural(l.f.stop, 'leak')}` : `${plural(l.f.leaks, 'leak')} and ${plural(l.f.gain, 'stack')} for her first layout`}.`
    : '';
  const away = (l.away || []).map((a) => `${(a.tok ? names.token?.(a.id) : names.chess(a.id)) || 'an operator'} faces `
    + `${dirWord(a.d)} at ${tileWords(a.t)} (${a.w === 'b' ? 'only the lane behind it' : 'no lane at all'})`);
  return {
    text: `${head}${tail}${away.length ? ` Faces away from the enemy's path: ${list(away)}.` : ''}`,
    away: away.length > 0,
  };
}

const RENDERERS = {
  LAYOUT: renderLayout,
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
  if (out?.text) return { text: out.text, raw: out.raw ?? null, parsed: true, ...(out.away ? { away: true } : {}) };
  return { text: 'A note this page cannot put into words yet (the raw text is below).', raw: noteRaw(n), parsed: false };
}
