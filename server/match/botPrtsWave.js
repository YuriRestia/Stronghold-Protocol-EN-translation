// server/match/botPrtsWave.js — (fork) PRTS reads the coming wave (crew-docs/PRTS-playbook.md rows 6a, 6l and 6l2): a
// read-only summary of the round's enemies for her layout candidates — which enemies come on which route, when and how
// many, where each route passes over her board, and what each enemy does that matters for placement.
//
// Two readers, one per question:
//   * the route reader (prtsWaveRoutes) groups the wave preview (`m.wave.spawns`: time, routeIndex, count, interval —
//     waves.js templateSpawns) by route and traces every route over the own board exactly as bot.js fieldModel does
//     (ground: the stage's device-aware ground path `start->end`; flyers: straight lines through their checkpoints);
//     routes with the same tiles form one lane;
//   * the trait reader (prtsEnemyTraits) asks the battle sim itself. Every enemy key of the wave is fought once in a
//     tiny probe battle (the match's own stage, route and data: Match.newBattle with `preview`): one enemy, made
//     invulnerable for PROBE_SECONDS against one disarmed, silenced ally standing on its route, then knocked out. What
//     the enemy's kit really does is recorded from the sim's own outputs — the fx it emits with an area (`explode` /
//     `zone` / `telegraph` with `r`, `dur`: content/enemies.js header "fx kinds emitted"), the statuses it puts on the
//     ally (hook `statusApplied`), its flags (`stealth`, `unblockable`, Unit.isFlying) and what its knock-out leaves
//     (`summon` / `ember` fx, a revival). No radius or duration is typed in here: e.g. 烹泉's death blast reads r 1.25
//     because content/enemies/times.js kitTeapot emits `TEA_BOOM_RADIUS`; 萨卡兹枯朽战士's fog r 2 / 8 s because
//     archetypes.js pollution emits the talent's `PollutedDie.projectile_range` / `projectile_life_time`.
//     The data's handbook lines (`abilities[].text`, official) name the traits a probe may not show: a line whose class
//     (control, area, targeting, stealth, spawn, unblockable) the probe did not confirm is listed under `noGeometry` and
//     never acted on.
// Nothing here decides a layout: the candidates built from it are judged by the rehearsal.
// Pure ESM (browser Worker safe): the probe needs a match with `newBattle` (the server's Match and the host's shadow
// match both have it); without one the traits fall back to the data alone.

import { HOVER_KEYS } from '../sim/content/enemies.js';
import { TICK } from '../sim/constants.js';
import { GEO } from '../../shared/constants.js';
import { FIELD, tileKey } from './board.js';
import { emitPrtsTrace } from './botPrtsMacro.js';

const HOVER = new Set(HOVER_KEYS);

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * Probe length: how long the invulnerable enemy fights the ally before it is knocked out. A tuning choice of this bot,
 * not a game value: long enough for the slowest "every Nth attack" skill of the wave enemies measured (粉碎攻坚手's
 * third-attack stun landed at 17.2 s, I:/ClaudeCrew/work/lead-prts/wave2/probe2.log), short enough to stay cheap.
 */
const PROBE_SECONDS = 24;
/** Second inside the probe at which the enemy's HP drops to 45% to trigger HP-threshold skills (RD1). */
const PROBE_HP_STEP_SECONDS = 18;
/** Ticks the probe waits for its enemy to appear (spawn time 0, the gate's appear delay; bot tuning). */
const PROBE_SPAWN_TICKS = 300;
/** Knock-outs at most (a revival — 重生, a husk — is knocked out again; bot tuning). */
const PROBE_KILLS = 4;
/** Ticks after the last knock-out for death effects to land (bot tuning). */
const PROBE_AFTER_TICKS = 60;
/** The ally stands on this tile of the enemy's route over the own board, counted from the gate (bot tuning). */
const PROBE_ALLY_INDEX = 3;
/** Fixed seed of every probe battle (bot tuning): the same enemy reads the same everywhere. */
const PROBE_SEED = 1;
/** Probe results kept per data source at most; past it the cache starts over (bounded memory, bot tuning). */
const PROBE_CACHE_MAX = 512;
/** A move speed (data `stats.moveSpeed`) at or above this is reported as fast. A tuning choice of this bot. */
const FAST_SPEED = 1.5;
/** Most characters of the wave line in the trace (bot tuning). */
const TRACE_TEXT_MAX = 300;

/**
 * Handbook line classes (official `abilities[].text`, data/enemies.json) and how the probe confirms each. `targeting`
 * (whom the enemy attacks) has no geometry in the sim's outputs at all.
 */
const TEXT_CLASSES = Object.freeze([
  ['control', /晕眩|冻结|沉默|睡眠|束缚|恐惧|浮空|麻痹/],
  ['area', /范围|周围|溅射|整列|半径|格/],
  ['targeting', /优先攻击|同时攻击/],
  ['stealth', /隐匿/],
  ['spawn', /生成|召唤|留下/],
  ['unblockable', /无法被阻挡|不可阻挡|无法阻挡/],
]);

// ---------------------------------------------------------------------------------------------------------------
// routes

/** Integer tiles along a polyline of [row, col] points: the same tracing as bot.js traceLine (not exported there). */
function traceLine(points) {
  const out = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const [r0, c0] = points[i];
    const [r1, c1] = points[i + 1];
    const n = Math.max(1, Math.abs(r1 - r0), Math.abs(c1 - c0));
    for (let k = 0; k <= n; k++) {
      const t = [Math.round(r0 + ((r1 - r0) * k) / n), Math.round(c0 + ((c1 - c0) * k) / n)];
      const last = out[out.length - 1];
      if (!last || last[0] !== t[0] || last[1] !== t[1]) out.push(t);
    }
  }
  return out;
}

/** bot.js fieldModel's own-board rectangle (rows FIELD.r0–r1, columns 0–FIELD.c1). */
const inRect = (r, c) => r >= FIELD.r0 && r <= FIELD.r1 && c >= 0 && c <= FIELD.c1;

/**
 * A normal round's route over the own board, as bot.js fieldModel traces it: ['r,c'…] from the gate on, the objective
 * tile left out (an enemy there has leaked). Ground: the stage's ground path `start->end` (devices included), else a
 * straight line; flyers: start, checkpoints, end.
 */
function routeTiles(m, rt) {
  if (!rt || !Array.isArray(rt.start) || !Array.isArray(rt.end)) return [];
  const st = m?.stage;
  const gpaths = (st && (st.groundPathsWithDevices || st.groundPaths)) || {};
  let path;
  if (rt.motion === 'FLY') {
    path = traceLine([rt.start, ...(Array.isArray(rt.checkpoints) ? rt.checkpoints : []), rt.end]);
  } else {
    const k = `${rt.start[0]},${rt.start[1]}->${rt.end[0]},${rt.end[1]}`;
    path = Array.isArray(gpaths[k]) ? gpaths[k] : traceLine([rt.start, rt.end]);
  }
  const own = path.filter(([r, c]) => inRect(r, c)).map(([r, c]) => tileKey(r, c));
  if (own.length > 1) own.pop();
  return own;
}

/**
 * The round's lanes: the wave's routes over the own board, routes with the same tiles merged, each with its enemy
 * groups in spawn order — [{ id, fly, gate: 'r,c', tiles: ['r,c'…], routes: [routeIndex…], groups: [{ key, time,
 * count, interval, until, air, tag }] }] (`until` = the group's last spawn, time + (count − 1) × interval; `air`: a
 * flyer or a 近地悬浮 hoverer, archetypes.js HOVER_KEYS — an air unit on a ground path). `tag: 'part'` entries are left
 * out like fieldModel does. Cached per match and wave. A round without a wave preview (a boss round) has none.
 */
export function prtsWaveRoutes(m) {
  const wave = m?.wave;
  const spawns = Array.isArray(wave?.spawns) ? wave.spawns : [];
  const routes = Array.isArray(wave?.routes) ? wave.routes : [];
  if (!spawns.length || !routes.length) return [];
  const hit = routeMemo.get(m);
  if (hit && hit.wave === wave && hit.n === spawns.length) return hit.value;
  const gd = m.gd;
  const lanes = new Map();
  for (const s of spawns) {
    if (!s || s.tag === 'part' || typeof s.enemyKey !== 'string') continue;
    const ri = Number.isInteger(s.routeIndex) ? s.routeIndex : 0;
    const rt = routes[ri];
    const tiles = routeTiles(m, rt);
    if (!tiles.length) continue;
    const fly = rt.motion === 'FLY';
    const id = `${fly ? 'air' : 'ground'}:${tiles.join(' ')}`;
    let lane = lanes.get(id);
    if (!lane) {
      lane = { id, fly, gate: `${rt.start[0]},${rt.start[1]}`, tiles, routes: [], groups: [] };
      lanes.set(id, lane);
    }
    if (!lane.routes.includes(ri)) lane.routes.push(ri);
    const e = gd?.enemy?.(s.enemyKey);
    const count = Math.max(1, Math.floor(num(s.count)) || 1);
    const time = num(s.time);
    const interval = num(s.interval);
    lane.groups.push({
      key: s.enemyKey, time, count, interval, until: time + (count - 1) * interval,
      air: fly || HOVER.has(s.enemyKey) || e?.stats?.motion === 'FLY', tag: s.tag || null, routeIndex: ri,
    });
  }
  const value = [...lanes.values()];
  for (const lane of value) lane.groups.sort((a, b) => a.time - b.time || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  routeMemo.set(m, { wave, n: spawns.length, value });
  return value;
}

const routeMemo = new WeakMap();

// ---------------------------------------------------------------------------------------------------------------
// traits

/** Per data source: probe key → traits. */
const traitCache = new WeakMap();

/** The ally of every probe: the data's sturdiest defender (highest `stats.maxHp` of profession TANK, then id). */
const allyMemo = new WeakMap();
function probeAllyId(gd) {
  if (allyMemo.has(gd)) return allyMemo.get(gd);
  let best = null;
  for (const [id, r] of Object.entries(gd?.raw?.chess || {})) {
    if (!r || r.profession !== 'TANK' || r.isHidden) continue;
    const hp = num(r.stats?.maxHp);
    if (!best || hp > best.hp || (hp === best.hp && id < best.id)) best = { id, hp };
  }
  const id = best ? best.id : null;
  allyMemo.set(gd, id);
  return id;
}

const revealRecMemo = new WeakMap();

/**
 * True when an operator record's official text (trait, talents, skills, module) states it lifts 隐匿
 * ("隐匿效果失效" / "隐匿失效"). Pure data check (P1), cached per record object.
 */
export function recRevealsStealth(rec) {
  if (!rec || typeof rec !== 'object') return false;
  const hit = revealRecMemo.get(rec);
  if (hit !== undefined) return hit;
  let text = '';
  try {
    text = JSON.stringify([rec.trait, rec.talents, rec.skills, rec.module]);
  } catch { /* no text */ }
  const v = /隐匿(?:效果)?失效/.test(text);
  revealRecMemo.set(rec, v);
  return v;
}

/** First positive radius from `rec.talents.bb` matching any suffix, else `rec.stats.rawRangeRadius`, else 0. */
function bbRadius(rec, suffixes) {
  const bb = rec?.talents?.bb || {};
  for (const sfx of suffixes) {
    for (const [k, val] of Object.entries(bb)) {
      if (k.endsWith(`.${sfx}`) && num(val) > 0) return num(val);
    }
  }
  const raw = num(rec?.stats?.rawRangeRadius);
  return raw > 0 ? raw : 0;
}

/** True when an enemy record explicitly targets multiple allies at once (not splash). */
function isMultiTargetRec(rec) {
  return num(rec?.stats?.maxTarget) > 1
    || (rec?.abilities || []).some((a) => /同时攻击/.test(String(a?.text || '')));
}

/**
 * Orthogonal neighbor of `[ar, ac]` inside the own board that is NOT on the enemy's route and sits
 * farthest from the gate (`tiles[0]`), so single-target enemies lock onto the route defender first.
 */
function pickAdjAllyTile(ar, ac, tiles) {
  const routeSet = new Set(tiles);
  const [gr, gc] = tiles[0].split(',').map(Number);
  let best = null;
  for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const nr = ar + dr;
    const nc = ac + dc;
    if (!inRect(nr, nc) || routeSet.has(tileKey(nr, nc))) continue;
    const d2 = (nr - gr) * (nr - gr) + (nc - gc) * (nc - gc);
    if (!best || d2 > best.d2) best = { r: nr, c: nc, d2 };
  }
  return best ? [best.r, best.c] : null;
}

/**
 * Fight `key` once on route `ri` of the match's wave (see the header). Returns null when no probe can be built (no
 * `newBattle`, no ally record, a battle that fails to build): the traits then come from the data alone.
 */
function probeEnemy(m, key, ri) {
  const gd = m.gd;
  const allyId = probeAllyId(gd);
  const rec = gd?.enemy?.(key) || null;
  const rt = m.wave.routes[ri];
  const tiles = routeTiles(m, rt);
  if (typeof m.newBattle !== 'function' || !allyId || !tiles.length) return null;
  const [ar, ac] = tiles[Math.min(PROBE_ALLY_INDEX, tiles.length - 1)].split(',').map(Number);
  const adjTile = pickAdjAllyTile(ar, ac, tiles);
  const units = [{ uid: 1, kind: 'chess', chessId: allyId, row: ar, col: ac, dir: 'RIGHT', items: [] }];
  if (adjTile) {
    units.push({ uid: 2, kind: 'chess', chessId: allyId, row: adjTile[0], col: adjTile[1], dir: 'RIGHT', items: [] });
  }
  const pid = 'probe';
  let b;
  try {
    b = m.newBattle({
      seed: PROBE_SEED, kind: 'normal', modeId: m.modeId, round: m.round, stageId: m.stageId, rect: { ...GEO.NORMAL_RECT },
      timeLimit: PROBE_SECONDS + 30,
      players: [{ playerId: pid, seat: 0, side: 'L', colOffset: 0, bonds: {}, units }],
      spawns: [{ time: 0, enemyKey: key, routeIndex: ri, count: 1, mods: {}, ownerPlayerId: pid }],
      routes: m.wave.routes, flags: { ...(gd.dp || {}) }, fieldId: 'probe', enemyOverrides: m.wave.overrides || {},
      waveId: m.wave.templateId ?? null, recordEvents: false,
    }, { preview: true });
  } catch {
    return null;
  }
  if (!b || typeof b.fx !== 'function' || typeof b.step !== 'function' || typeof b.kill !== 'function') return null;
  const out = { alive: [], death: [], spawn: [], control: [], stealth: false, unblockable: false, flying: false, rebirth: 0, fx: [] };
  let phase = 'alive';
  let ally = null;
  let adjAlly = null;
  let e = null;
  let allyHit = false;
  let adjHit = false;
  let sawAuraDebuff = null;
  const fx0 = b.fx;
  b.fx = function probeFx(kind, p = {}) {
    try {
      const skip = (ally && p?.id === ally.id) || (adjAlly && p?.id === adjAlly.id);
      if (!skip) noteFx(out, phase, kind, p);
    } catch { /* a probe never breaks */ }
    return fx0.call(this, kind, p);
  };
  const addBuff0 = typeof b.addBuff === 'function' ? b.addBuff : null;
  if (addBuff0) {
    b.addBuff = function probeAddBuff(unit, buff) {
      try {
        if (
          phase === 'alive'
          && (unit === ally || unit === adjAlly)
          && typeof buff?.key === 'string'
          && buff.key.startsWith('ab:')
        ) {
          const mods = buff.mods || {};
          const harmful = num(mods.aspd) < 0
            || num(mods.atkPct) < 0
            || num(mods.defFlat) < 0
            || num(mods.resFlat) < 0
            || typeof buff.onTick === 'function';
          if (harmful) {
            const distR = e ? Math.hypot((e.x ?? ac) - (unit.x ?? ac), (e.y ?? ar) - (unit.y ?? ar)) : 1;
            const r = Math.max(1, bbRadius(rec, ['range_radius', 'projectile_range']) || Math.round(distR * 100) / 100);
            const seconds = Math.max(num(buff.duration), 0.5);
            if (!sawAuraDebuff || r > sawAuraDebuff.r) {
              sawAuraDebuff = { key: buff.key, r, seconds };
            }
          }
        }
      } catch { /* a probe never breaks */ }
      return addBuff0.call(this, unit, buff);
    };
  }
  try {
    b.on('statusApplied', (c) => {
      if (c?.target === ally && c.source?.side === 'enemy') noteStatus(out, c.status, num(c.duration));
    }, { priority: -9000, owner: 'prts-wave-probe' });
    b.start();
    const ops = (b.allyUnits || []).filter((u) => u && u.kind === 'op');
    ally = ops.find((u) => u.tileR === ar && u.tileC === ac) || ops[0] || null;
    adjAlly = adjTile ? (ops.find((u) => u !== ally && u.tileR === adjTile[0] && u.tileC === adjTile[1]) || null) : null;
    for (let i = 0; i < PROBE_SPAWN_TICKS && !e; i++) { // loop-cap: PROBE_SPAWN_TICKS
      b.step();
      e = (b.enemies || []).find((x) => x && x.defId === key) || null;
    }
    if (!e) return null;
    b.addBuff(e, { key: 'probe:hold', flags: { invulnerable: true }, persist: true });
    for (const u of [ally, adjAlly]) {
      if (!u) continue;
      b.applyStatus(u, 'disarm', { duration: PROBE_SECONDS + 5, source: u });
      b.applyStatus(u, 'silence', { duration: PROBE_SECONDS + 5, source: u });
    }
    const ticks = Math.ceil(PROBE_SECONDS / TICK);
    const hpStepTick = Math.ceil(PROBE_HP_STEP_SECONDS / TICK);
    for (let i = 0; i < ticks && e.alive; i++) { // loop-cap: PROBE_SECONDS of ticks
      if (i === hpStepTick && e.s?.maxHp > 1) {
        e.hp = Math.max(1, Math.floor(e.s.maxHp * 0.45));
      }
      b.step();
      if (ally && ally.hp < ally.s.maxHp) {
        allyHit = true;
        ally.hp = ally.s.maxHp;
      }
      if (adjAlly && adjAlly.hp < adjAlly.s.maxHp) {
        adjHit = true;
        adjAlly.hp = adjAlly.s.maxHp;
      }
      const f = e.s?.flags || {};
      if (f.stealth) out.stealth = true;
      if (f.unblockable) out.unblockable = true;
      if (e.isFlying) out.flying = true;
    }
    if (out.alive.length === 0) {
      if (sawAuraDebuff) {
        out.alive.push({
          id: `aura:${sawAuraDebuff.key}`,
          fx: 'aura',
          kind: sawAuraDebuff.key,
          r: sawAuraDebuff.r,
          seconds: sawAuraDebuff.seconds,
        });
      } else if (allyHit && adjHit && !isMultiTargetRec(rec)) {
        const r = Math.max(1, bbRadius(rec, ['projectile_range', 'range_radius']) || 1);
        out.alive.push({ id: 'explode:splash', fx: 'explode', kind: 'splash', r, seconds: 0 });
      }
    }
    b.removeBuff(e, 'probe:hold');
    phase = 'death';
    let kills = 0;
    while (e.alive && kills < PROBE_KILLS) { // loop-cap: PROBE_KILLS knock-outs
      kills++;
      b.kill(e);
      for (let i = 0; i < 3; i++) b.step();
    }
    out.rebirth = Math.max(0, kills - 1);
    for (let i = 0; i < PROBE_AFTER_TICKS; i++) b.step(); // loop-cap: PROBE_AFTER_TICKS
  } catch {
    return out.fx.length || out.control.length ? out : null;
  }
  return out;
}

/** One fx of the probe: an area (with its kind and duration), a death spawn or a husk. */
function noteFx(out, phase, kind, p) {
  if (out.fx.length < 64) out.fx.push(`${phase}:${kind}:${p?.kind || ''}`);
  if (kind === 'summon' && typeof p?.key === 'string') {
    if (phase === 'death') out.spawn.push({ key: p.key, n: Math.max(1, num(p.n) || 1) });
    return;
  }
  if (kind === 'ember') {
    if (phase === 'death') out.spawn.push({ key: 'husk', n: 1, hits: num(p?.hits), seconds: num(p?.dur) });
    return;
  }
  // a 'telegraph' of kind 'reborn' is the enemy's own revival on its tile (content/enemies.js header, fx kinds), no area
  // that hurts anyone: counted as a rebirth by the knock-out loop
  if (kind === 'telegraph' && p?.kind === 'reborn') return;
  const r = num(p?.r);
  if (!(r > 0)) return;
  const list = phase === 'death' ? out.death : out.alive;
  const k = `${kind}:${p?.kind || ''}`;
  const have = list.find((a) => a.id === k);
  const seconds = num(p?.dur);
  if (have) {
    have.r = Math.max(have.r, r);
    have.seconds = Math.max(have.seconds, seconds);
  } else if (list.length < 16) {
    list.push({ id: k, fx: kind, kind: p?.kind || null, r, seconds });
  }
}

function noteStatus(out, status, seconds) {
  if (typeof status !== 'string') return;
  const have = out.control.find((c) => c.status === status);
  if (have) have.seconds = Math.max(have.seconds, seconds);
  else if (out.control.length < 8) out.control.push({ status, seconds });
}

/**
 * What enemy `key` does that matters for placement, from its data record and its probe on route `ri` (header):
 *   { key, reach (`applyWay` RANGED / ALL with `stats.rangeRadius` > 0, tiles), fly (`stats.motion` FLY), hover
 *     (HOVER_KEYS), def, res, speed (`stats.moveSpeed`), fast (speed ≥ FAST_SPEED), stealth, unblockable,
 *     alive: [{ fx, kind, r, seconds }] areas its attacks and skills make (splash around the target, ground zones,
 *     telegraphed strikes), death: [{ … }] areas its knock-out leaves, spawn: [{ key, n }] what its knock-out leaves
 *     ('husk': a 重生 husk), rebirth (revivals), control: [{ status, seconds }] statuses it put on the ally,
 *     noGeometry: [{ cls, text }] handbook lines the probe did not confirm, probed }
 * Cached per data source, stage, route and key: the same enemy reads the same in every match on that route.
 */
export function prtsEnemyTraits(m, key, ri = 0) {
  const gd = m?.gd;
  const rec = gd?.enemy?.(key);
  if (!rec) return null;
  const src = m.ds || gd;
  let cache = traitCache.get(src);
  if (!cache) {
    cache = new Map();
    traitCache.set(src, cache);
  }
  const rt = m.wave?.routes?.[ri];
  const ck = `${m.stageId}|${rt ? `${rt.motion}:${rt.start}->${rt.end}` : ri}|${key}`;
  if (cache.has(ck)) return cache.get(ck);
  const st = rec.stats || {};
  const probe = m.wave ? probeEnemy(m, key, ri) : null;
  const reach = (rec.applyWay === 'RANGED' || rec.applyWay === 'ALL') && num(st.rangeRadius) > 0 ? num(st.rangeRadius) : 0;
  const t = {
    key, reach, fly: st.motion === 'FLY' || rec.isFlyEnemy === true, hover: HOVER.has(key),
    def: num(st.def), res: num(st.res), speed: num(st.moveSpeed), fast: num(st.moveSpeed) >= FAST_SPEED,
    stealth: !!probe?.stealth || (rec.acTypes || []).includes('INVISIBLE'),
    unblockable: !!probe?.unblockable,
    alive: probe ? probe.alive : [], death: probe ? probe.death : dataDeathAreas(rec), spawn: probe ? probe.spawn : [],
    rebirth: probe ? probe.rebirth : 0, control: probe ? probe.control : [], probed: !!probe, noGeometry: [],
  };
  for (const a of rec.abilities || []) {
    const text = String(a?.text || '');
    for (const [cls, re] of TEXT_CLASSES) {
      if (!re.test(text) || confirmed(t, cls)) continue;
      if (t.noGeometry.length < 8 && !t.noGeometry.some((x) => x.cls === cls)) t.noGeometry.push({ cls, text: text.slice(0, 60) });
    }
  }
  Object.freeze(t);
  if (cache.size >= PROBE_CACHE_MAX) cache.clear();
  cache.set(ck, t);
  return t;
}

/** Did the sim show this handbook class (prtsEnemyTraits)? `targeting` never: the sim's outputs give it no geometry. */
function confirmed(t, cls) {
  if (cls === 'control') return t.control.length > 0;
  if (cls === 'area') return t.alive.length > 0 || t.death.length > 0;
  if (cls === 'stealth') return t.stealth || t.alive.some((a) => /invis/i.test(a.kind || ''));
  if (cls === 'spawn') return t.spawn.length > 0;
  if (cls === 'unblockable') return t.unblockable;
  return false;
}

/**
 * Without a probe: the one death area the data itself gives a size — 萨卡兹枯朽战士 / 组长's 【污染秽蚀】,
 * `PollutedDie.projectile_range` (tiles) / `PollutedDie.projectile_life_time` (s), the numbers archetypes.js pollution
 * reads (data/enemies.json `talents.bb`).
 */
function dataDeathAreas(rec) {
  const bb = rec?.talents?.bb || {};
  const r = num(bb['PollutedDie.projectile_range']);
  return r > 0 ? [{ id: 'zone:pollution', fx: 'zone', kind: 'pollution', r, seconds: num(bb['PollutedDie.projectile_life_time']) }] : [];
}

// ---------------------------------------------------------------------------------------------------------------
// the summary

/** Per match: the summary of the last round asked for (one per round; the wave preview does not change in a prep). */
const memo = new WeakMap();

const maxR = (list) => list.reduce((x, a) => Math.max(x, a.r), 0);

/**
 * The round's enemies as the layout reads them. Per lane (prtsWaveRoutes) the threats that come on it:
 *   lanes [{ id, fly, gate, tiles, routes, groups, n (enemies), reach (largest ranged reach of a walking enemy, or of a
 *     flyer on a flying lane), rangedN, airN (flyers and hoverers), stealthN, deathR / deathN (largest death area and the
 *     enemies leaving one), areaR / areaN (largest attack area: splash, ground zones, strikes), controlN, fastN }]
 * and the earlier whole-wave fields (kept): ranged [{ key, reach, count, fly }], hazards [{ key, radius, seconds,
 * count }] (death areas), flying [{ key, count }], armour [{ key, def, res, count }] (highest DEF first), reach /
 * groundReach / flyReach, hazardRadius; plus traits (key → prtsEnemyTraits), noGeometry [{ key, cls, text }] and
 * `text`, the bounded line her trace shows. A round without a wave preview reads as empty.
 */
export function prtsWaveSummary(m, _ps = null) {
  const wave = m?.wave;
  const spawns = Array.isArray(wave?.spawns) ? wave.spawns : [];
  const mk = `${m?.round}|${wave ? wave.templateId : 'none'}|${spawns.map((s) => `${s?.enemyKey}:${s?.count}:${s?.routeIndex}:${s?.tag || ''}`).join(',')}`;
  const hit = m && memo.get(m);
  if (hit && hit.key === mk) return hit.value;
  const lanes = [];
  const traits = new Map();
  const per = new Map();
  for (const lane of prtsWaveRoutes(m)) {
    const L = { ...lane, n: 0, reach: 0, rangedN: 0, airN: 0, stealthN: 0, deathR: 0, deathN: 0, areaR: 0, areaN: 0, controlN: 0, fastN: 0 };
    for (const g of lane.groups) {
      let t = traits.get(g.key);
      if (!t) {
        t = prtsEnemyTraits(m, g.key, g.routeIndex);
        if (!t) continue;
        traits.set(g.key, t);
      }
      const a = per.get(g.key) || { t, count: 0 };
      a.count += g.count;
      per.set(g.key, a);
      L.n += g.count;
      if (t.reach > 0 && (t.fly === lane.fly)) {
        L.reach = Math.max(L.reach, t.reach);
        L.rangedN += g.count;
      }
      if (g.air) L.airN += g.count;
      if (t.stealth) L.stealthN += g.count;
      if (t.death.length) {
        L.deathR = Math.max(L.deathR, maxR(t.death));
        L.deathN += g.count;
      }
      if (t.alive.length) {
        L.areaR = Math.max(L.areaR, maxR(t.alive));
        L.areaN += g.count;
      }
      if (t.control.length) L.controlN += g.count;
      if (t.fast) L.fastN += g.count;
    }
    lanes.push(Object.freeze(L));
  }
  const ranged = [];
  const hazards = [];
  const flying = [];
  const armour = [];
  const noGeometry = [];
  let groundReach = 0;
  let flyReach = 0;
  for (const [key, { t, count }] of per) {
    if (t.reach > 0) {
      ranged.push({ key, reach: t.reach, count, fly: t.fly });
      if (t.fly) flyReach = Math.max(flyReach, t.reach);
      else groundReach = Math.max(groundReach, t.reach);
    }
    if (t.death.length) {
      const big = t.death.reduce((x, a) => (a.r > x.r ? a : x), t.death[0]);
      hazards.push({ key, radius: big.r, seconds: big.seconds, count });
    }
    if (t.fly || t.hover) flying.push({ key, count });
    armour.push({ key, def: t.def, res: t.res, count });
    for (const g of t.noGeometry) noGeometry.push({ key, ...g });
  }
  armour.sort((a, b) => b.def - a.def || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const value = Object.freeze({
    lanes, traits, ranged, hazards, flying, armour, noGeometry,
    reach: Math.max(groundReach, flyReach), groundReach, flyReach,
    hazardRadius: hazards.reduce((x, h) => Math.max(x, h.radius), 0),
    areaRadius: lanes.reduce((x, l) => Math.max(x, l.areaR), 0),
    stealth: lanes.some((l) => l.stealthN > 0),
    air: lanes.some((l) => l.airN > 0),
    text: waveText(lanes, noGeometry),
  });
  if (m) memo.set(m, { key: mk, value });
  return value;
}

const fmt = (x) => String(Math.round(x * 100) / 100);

/** "wave: 6 ranged on 9,10 (reach 2.2), 4 air on 12,10, death area r2 on 9,10 (5), …" — at most TRACE_TEXT_MAX chars. */
function waveText(lanes, noGeometry) {
  const parts = [];
  for (const l of lanes) {
    const where = `${l.fly ? 'air lane' : 'lane'} ${l.gate}`;
    const bits = [];
    if (l.rangedN) bits.push(`${l.rangedN} ranged (reach ${fmt(l.reach)})`);
    if (l.airN) bits.push(`${l.airN} air`);
    if (l.deathN) bits.push(`${l.deathN} death area r${fmt(l.deathR)}`);
    if (l.areaN) bits.push(`${l.areaN} area attack r${fmt(l.areaR)}`);
    if (l.stealthN) bits.push(`${l.stealthN} stealth`);
    if (l.controlN) bits.push(`${l.controlN} stun/control`);
    if (l.fastN) bits.push(`${l.fastN} fast`);
    parts.push(`${where}: ${l.n} enemies${bits.length ? `, ${bits.join(', ')}` : ''}`);
  }
  if (noGeometry.length) parts.push(`no geometry: ${noGeometry.length}`);
  const s = `wave: ${parts.join('; ') || 'none'}`;
  return s.length > TRACE_TEXT_MAX ? `${s.slice(0, TRACE_TEXT_MAX - 1)}…` : s;
}

const traced = new WeakMap();

/**
 * Her trace line of the wave she read (stage 'WAVE', once per seat and round; the theater's thoughts panel shows it).
 * Untraced matches (no `onBotTrace`) and the planner's shadow match do nothing.
 */
/**
 * HP-weighted share of high-DEF (def >= 600) and high-RES (res >= 40) enemies in the coming wave.
 * Pure data read from `enemies.json` (`stats.def`, `stats.res`); returns zeros when no wave exists (J3 #3).
 */
export function prtsWaveArmour(m, gd = m?.gd) {
  const spawns = Array.isArray(m?.wave?.spawns) ? m.wave.spawns : [];
  if (!spawns.length || !gd?.enemy) {
    return { highDefShare: 0, highResShare: 0 };
  }
  let totalHp = 0;
  let highDefHp = 0;
  let highResHp = 0;
  for (const sp of spawns) {
    if (!sp || sp.tag === 'part' || typeof sp.enemyKey !== 'string') continue;
    const enemy = gd.enemy(sp.enemyKey);
    const st = enemy?.stats || {};
    const count = Math.max(1, Math.floor(num(sp.count)) || 1);
    const hp = Math.max(1, num(st.maxHp) || 1000) * count;
    totalHp += hp;
    if (num(st.def) >= 600) highDefHp += hp;
    if (num(st.res) >= 40) highResHp += hp;
  }
  if (!(totalHp > 0)) {
    return { highDefShare: 0, highResShare: 0 };
  }
  return {
    highDefShare: highDefHp / totalHp,
    highResShare: highResHp / totalHp,
  };
}

export function tracePrtsWave(m, ps) {
  if (!m?.onBotTrace || m._botPrtsPlanning || !m.wave || !ps) return;
  let seen = traced.get(m);
  if (!seen) {
    seen = new Set();
    traced.set(m, seen);
  }
  const k = `${m.round}:${ps.seat}`;
  if (seen.has(k)) return;
  seen.add(k);
  const w = prtsWaveSummary(m, ps);
  emitPrtsTrace(m, ps, { stage: 'WAVE', goal: 'Wave read', reason: w.text });
}
