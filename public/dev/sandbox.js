// Sandbox page (dev, fork): put the operators you want on the board and fight one real battle with them — the shared sim
// in the browser (js/battle/runner.js, like the battle perf page) feeding the field view (js/render/app.js). The stage,
// routes and enemy waves come from a captured BattleSpec of one normal round 1–13 (public/dev/sandbox/*.json, see
// sandbox-waves.js), an empty wave filled on the page, or a saved preset; the player's units are replaced by the board
// built here. Made to check how a model draws and fights (attacks, skills, the impostor box: docs/ASSETS.md `extents`)
// without playing a match up to the round that has it.
//
// Query: &season=<versionId> (shared/versions.js: act2autochess = Season 2 · Part 2, the default; act2autochess@V2_1,
//        act1autochess, act1autochess@V1_1) — the game version the whole page runs: its data/versions/<slug>/ files become the
//        page's data (data.setContent, as a room of that version loads them) and the battles' (loadBrowserSim with that data
//        and its own official bounds), so its operators, Custom Squad pool, bonds, items, maps and waves are the version's
//        &units=<chessId>[~<charId>]:<row>,<col>[:<skillIndex>[:<dir>[:<outfitId>]]][!<itemId>[,<itemId>]][|m=<module>][|sp=<n|full>];…  the board
//        (prep), e.g. chess_char_2_18_a:12,5:1:RIGHT:char_431_ashlok@epoque#28 (an outfit of data/outfits.json;
//        URL-encoded); `~<charId>` = the operator a 自选 slot (chess_char_5/6_diy*_a/_b) fields (shared/diy.js);
//        `!…` = its equipped items (data/items.json EQUIP, at most EQUIP_SLOTS); `|m=` its module (none | a uniEquipId),
//        `|sp=` its starting SP (a number or full; sandbox-only) — sandbox-units.js parseUnits / unitsParam
//        &tokens=<tokenId>@<n>:<row>,<col>[:<dir>];…  (fork) placed summon pieces (a match's token pieces): the summon of the
//        n-th unit of &units (0-based) on that tile — 凯尔希's Mon3tr, 可露希尔's 指挥中心 —, sandbox-units.js parseTokens
//        &layers=<bondId>:<n>,… (the bonds' stacks) &bonus=<bondId>:<n>,… (extra members: the match's bondCountBonus)
//        &map=<stageId> (one of the 7 HARD maps, default act2autochess_m01; a preset belongs to the map it was saved on)
//        &enemies=hard-normal-rN | hard-boss-r14 (Final Assault) | hard-hidden-r15 (Hidden Core: both on the boss field,
//        the own pieces on its left half, the partner's captured board on the right) | empty | preset:<name> (default hard-normal-r13) &speed=0.1|1|2|4 (also changed mid-battle: runner.setSpeed) &imp=0 (normal
//        rendering) &legacy=1 (old box) &fight=1 (start the battle on load) &notes=ours (Sakiko's notes drawn by our
//        fallback renderer instead of her official effects, to compare)
//        &variant=<enemy type> (SPECIAL, FLY, TIMES, ELEMENT, DOT, INVISIBLE, REFLECTION: data/factions.json `types`)
//        &lead=<enemy key> (the type's entry) — a round's enemies as the match generates them for that type, any map and
//        version (sandbox-variants.js; the "Variant" / "Training enemy" pickers); absent: the captured round's own pick
// Operators: the pool's (data/chess.json, normal and elite forms) and the Custom Squad picks (自选: the DIY slots of
// tier 5 / 6 filled with any operator a slot may field that has a kit — KITTED_CHARS; no module). 补位 stand-ins are not
// offered. Deploying is the match's prep: "Add to bench" puts the pick in the first free bench slot, then it is dragged
// onto the board (the field view's drag & drop, legal tiles highlighted from `canPlace`: the stage's melee / ranged
// classes, server/match/board.js) and the match's direction wheel (ui/facingWheel.js) picks its facing; a drop on its
// own tile turns it, on an occupied tile swaps, off the field sends a board unit back to the bench (a bench one is
// removed). The skill last picked for an operator is remembered (localStorage SKILL_KEY). The bench is not kept in the
// URL. A click on an own unit in prep opens its drawer (sandbox-ui.js UnitDrawer: form, starting SP, and the Skill / Module /
// Outfit / Items tabs built from the game's loadout components, sandbox-loadout.js) and puts the match's 撤退 (to the
// bench) / 销毁 (remove) plates on its piece. Module = the match's loadout choice (an elite chess fights with it, a 自选
// pick carries it as its uniEquipId, a prototype's is locked); starting SP = the battle input's carryState.sp, the sim's
// own start-at-this-SP input (sandbox-units.js) — no rule or default changes. Bonds are the match's: server/match/bondsMeta.js itself (served as /match/bondsMeta.js) counts the board and the
// bench, with the page's stacks (layers) and +count; the battle gets its bondSnapshot, so kits that stack bonds in battle
// (Battle.addLayers) do it here too. After a battle "Bank stacks" adds the result's layerGains the way the settlement
// does (bondsWithGains: capped at BOND_LAYER_CAP) and "Bank + next round" also loads the next round's waves — the board
// and the bench stay, so stacks grow round after round. PREP-side gains (shop / garrison effects) are not simulated: the
// stack inputs stand in for them. Items: per unit, the ids go into the battle input as in a match. In battle, Pause
// stops the runner's clock (setPaused) and holds the view on its newest frame (view.setFrozen); "+1 frame" / "+10 frames"
// step the sim exactly that many 1/30 s ticks (runner.stepPaused) and Resume goes on from there. "Jump to" (a moment in
// seconds or ticks, back / ahead 5 s · 1 s or 10 · 1 ticks, a click or drag on the timeline, a marker; and &at=<s> |
// &at=t<tick> in the link, set by "Start here next time", which starts the battle on load) steps the battle on screen
// when the moment is at most 240 ticks ahead, else starts the same battle again already at that moment: the
// runner's own silent catch-up of a reconnect (onStart's `elapsed`, run while paused so it lands on an exact tick) to a
// second before it, then that last second frame-stepped on screen (+1 a frame), paused on the tick. The battle is the same every time: its seed is the template's, the Steam Knight
// panel values ride in the spec; skill holds changed mid-battle (sb.hold, the drawer) are not replayed. Effects already
// started before that last second (a long missile flight) are not drawn — the catch-up drops the events; units, forms
// and the snapshot's lasting fxs are there. The timeline's markers (the "Markers" list picks whose: the Steam Knight's
// moves, the own operators' skills, summons appearing) come from the events of every run of the same setup. Outfits are the sandbox's own per unit (the field view's
// `outfitOf` by uid), not the player's saved choice (ui/outfits.js), which this page neither reads nor changes. Sound:
// the game's audio manager (js/audio.js) with the player's volume settings — prep / combat BGM, battle SFX and voices.
// Puppeteer hook: window.__sandbox = { ready, error, view, runner, units(), bench(), wave(), fight(), prep(), facing,
// bonds(), layers(), gains(), bank(next), setWave(id), pause(on), step(n), tick(), goTo('41.5' | 't1245'), lastResult, addBond(bondId, elite),
// ui, click(pieceClick event), camLayer('L' | 'ALL' | 'R'), boardUids(), open(uid) (a unit's drawer), speed(),
// hold(i, { cast?, infSp?, infDur?, infHp?, retreat? }) (board unit i's skill hold mid-battle, as its link's |cast= / |isp= …;
// retreat: true withdraws it on the next tick, once), variants() (the round's variants), variant() (the chosen one and the
// pick its wave spawns), setVariant(type, entryKey) }
// The game's widgets ride on top (sandbox-ui.js): the bond strip (stacks, active state) and its popup, the detail card of
// a clicked piece / unit / enemy / boss with live HP and stats in battle, and icon pickers for operators (by bond) and
// items (by name). On a boss field in battle, "My side" / "Whole field" / "Partner's side" move the camera like the
// match's ‹ › pill.
// Core bond presets ("Add the whole bond"): every pool operator of a core bond in one click (see addBond).

import { render } from '../vendor/preact.module.js';
import { html } from '../js/ui/components.js';
import { createFieldView } from '../js/render/app.js';
import { data } from '../js/data.js';
import { assets } from '../js/assets.js';
import { genUrl } from '../js/gen.js';
import { createBattleRunner } from '../js/battle/runner.js';
import { deployMap, indexPieces } from '../js/ui/gameLogic/placement.js';
import { resolveDetail } from '../js/ui/detailPanel.js';
import { layerCamera } from '../js/battle/observe.js';
import { previewGrid } from '../js/ui/facing.js';
import { FacingWheel, holdPiece, setPieceDir, showRange } from '../js/ui/facingWheel.js';
import { inspectRange } from '../js/screens/game/range.js';
import { SEL_RANGE } from '../js/screens/game/marks.js';
import { rangePreviewStore } from '../js/ui/rangePreview.js';
import { settingsStore } from '../js/ui/settings.js';
import { loadLangIndex, loadLangChain } from '../js/ui/lang.js';
import { audio, installAudio, setOutfitVoiceResolver, setOutfitSfxResolver, combatTrackFor } from '../js/audio.js';
import { setOutfitPicker } from '../js/ui/assetUrls.js';
import { setLang, t } from '../../shared/i18n.js';
import { VERSIONS, DEFAULT_VERSION, versionById } from '../../shared/versions.js';
import { officialBoundsOf } from '../../shared/plugins/officialBounds.js';
import { loadBrowserSim } from '../js/battle/simLoader.js';
import { meleeOnHighGround } from '../../shared/highGround.js';
import { BOND_LAYER_CAP, GEO } from '../../shared/constants.js';
import { isOutfitOf } from '../../shared/outfits.js';
import { diySlotIds, diySlot, diyPool, diyRecord, isPrototypePick, lockedSelection } from '../../shared/diy.js';
import * as W from './sandbox-waves.js';
import * as V from './sandbox-variants.js';
import { mountSteamKnightPanel } from './sandbox-steamknight.js';
import { mountBoardCoords } from './sandbox-coords.js';
import { renderOverlay, operatorGroups, itemGroups, HoldControls } from './sandbox-ui.js';
import { DIRS, EQUIP_SLOTS, parseUnits, parseTokens, unitsParam, battleUnit, skillSpOf, sandboxZoom, leftOutReason, matchUnitsByOperator, holdSkill } from './sandbox-units.js';
import { MODULE_NONE, chessOptions, pickChoices, defaultPick } from './sandbox-loadout.js';
import { bondIconUrl } from '../js/ui/assetUrls.js';

const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
const sb = { ready: false, error: null, facing: null };
globalThis.__sandbox = sb;

/**
 * (fork, dev-only) `?lookahead=<game s>`: the client-side combat render clock trails the sim by that many game seconds
 * instead of the match's render/app.js LOCAL_LOOKAHEAD, so attack wind-ups see their attack that far ahead;
 * `?lookahead=off`: the old ~2-frame trail (0.034 real s), to compare the attack twitch it caused (crew-docs/attack-jank).
 */
const LOOKAHEAD = q.get('lookahead') === 'off' ? 'off' : Number(q.get('lookahead')) > 0 ? Math.min(1, Number(q.get('lookahead'))) : 0;
function localFeed(speed) {
  sb.view?.setLocalFeed({ on: true, speed });
  // timed sounds (audio.js _battleRate) follow the battle's playback rate, as the match screen (game.js setBattleView)
  audio.setBattleView?.({ rate: () => sb.view?.timeScale?.() ?? 1 });
  const interp = sb.view?.debug?.interp;
  if (!LOOKAHEAD || !interp) return;
  interp.delay = LOOKAHEAD === 'off' ? 0.034 : Math.max(0.034, LOOKAHEAD / (Number(speed) > 0 ? Number(speed) : 2));
}

/** The skill last picked per operator: { [charId]: skillIndex }. */
const SKILL_KEY = 'sp.dev.sandbox.skills';
/** The operators the last season switch left behind (named after the reload). */
const SWITCH_KEY = 'sp.dev.sandbox.seasonSwitch';

const status = (text, error = false) => { $('status').textContent = text; $('status').classList.toggle('is-error', error); };
const loadJson = (key, d) => { try { return JSON.parse(localStorage.getItem(key) || 'null') ?? d; } catch { return d; } };
const num = (id, lo, hi, d) => { const v = Number($(id).value); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };

/** `<bondId>:<n>,…` → { [bondId]: n } (integers; junk and zeros dropped). */
function parseCounts(raw) {
  const out = {};
  for (const part of String(raw || '').split(',')) {
    const m = /^([A-Za-z0-9_]+):(-?\d+)$/.exec(part.trim());
    if (m && +m[2]) out[m[1]] = +m[2];
  }
  return out;
}
const countsParam = (o) => Object.entries(o).filter(([, n]) => n).map(([id, n]) => `${id}:${n}`).join(',');

/** The outfits of operator `charId` (data/outfits.json; every outfit is owned, docs/OUTFITS.md). */
const outfitsOf = (charId) => (data.list('outfits') || []).filter((r) => r && r.charId === charId);

/** English name of a record (its official appellation), else its Chinese one. */
const nameOf = (c) => c?.appellation || c?.name || '?';
const diyData = () => ({ chess: data.get('chess'), backups: data.get('backups') });
/** The record an entry fights as: the chess, or its 自选 slot filled with the pick. */
const recordOf = (u) => (u?.diy ? diyRecord(u.chessId, u.diy, { data: diyData() }) : data.lookup('chess', u?.chessId));

const fitZoom = () => document.documentElement.style.setProperty('--sb-zoom', String(sandboxZoom(window.innerWidth)));

/** Where the floating panels were put / how big (per browser): { [key]: { x, y, w, h } }. */
const PANELS_KEY = 'sp.dev.sandbox.panels';
/**
 * A floating panel the user moves (drag its grip) and resizes (the CSS corner, .sb `resize`); both are remembered in
 * this browser. A double-click on the grip puts it back where it starts. Kept inside the window.
 */
function floatPanel(el, grip, key) {
  const all = () => loadJson(PANELS_KEY, {});
  const keep = (v) => { const a = all(); if (v) a[key] = v; else delete a[key]; try { localStorage.setItem(PANELS_KEY, JSON.stringify(a)); } catch { /* private mode */ } };
  const place = (x, y) => {
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.round(Math.max(0, Math.min(window.innerWidth - Math.min(r.width, window.innerWidth), x)))}px`;
    el.style.top = `${Math.round(Math.max(0, Math.min(window.innerHeight - 40, y)))}px`;
    el.style.right = 'auto';
    el.style.bottom = 'auto';
    el.classList.add('is-placed');
  };
  const save = () => {
    const r = el.getBoundingClientRect();
    keep({ x: el.classList.contains('is-placed') ? r.left : null, y: el.classList.contains('is-placed') ? r.top : null,
      w: el.style.width ? r.width : null, h: el.style.height ? r.height : null });
  };
  const saved = all()[key];
  if (saved) {
    if (saved.w) el.style.width = `${saved.w}px`;
    if (saved.h) el.style.height = `${saved.h}px`;
    if (Number.isFinite(saved.x) && Number.isFinite(saved.y)) place(saved.x, saved.y);
  }
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button, input, select, a')) return;
    const r = el.getBoundingClientRect();
    const dx = e.clientX - r.left;
    const dy = e.clientY - r.top;
    try { grip.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const move = (ev) => place(ev.clientX - dx, ev.clientY - dy);
    const up = () => { grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); save(); };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
    e.preventDefault();
  });
  grip.addEventListener('dblclick', (e) => {
    if (e.target.closest('button, input, select, a')) return;
    for (const k of ['left', 'top', 'right', 'bottom', 'width', 'height']) el.style[k] = '';
    el.classList.remove('is-placed');
    keep(null);
  });
  // a resize with the corner: remembered when it ends (the corner writes width / height)
  let t = 0;
  new ResizeObserver(() => { if (el.style.width || el.style.height) { clearTimeout(t); t = setTimeout(save, 300); } }).observe(el);
  window.addEventListener('resize', () => { if (el.classList.contains('is-placed')) { const r = el.getBoundingClientRect(); place(r.left, r.top); } });
}

async function main() {
  floatPanel($('panel'), $('panel').querySelector('.sb-grip'), 'setup');
  floatPanel($('bar'), $('bar').querySelector('.sb-grip'), 'bar');
  fitZoom();
  window.addEventListener('resize', fitZoom);
  $('collapse').onclick = () => {
    const c = $('panel').classList.toggle('is-collapsed');
    if (c) $('panel').style.height = '';   // (a resized height would keep the hidden panel's size)
    $('collapse').textContent = c ? 'Show' : 'Hide';
    $('collapse').setAttribute('aria-expanded', String(!c));
  };

  // ---- the game version (&season=): another version's files replace the default data on this page --------------
  const season = q.get('season') && q.get('season') !== DEFAULT_VERSION ? versionById(q.get('season')) : null;
  let seasonSim = null;   // { data, bounds } for the battles (loadBrowserSim), null: the default data
  if (season) {
    const files = ['chess', 'tokens', 'items', 'enemies', 'stages', 'bonds', 'config', 'backups', 'garrisons', 'effects', 'bands', 'waves', 'bosses', 'choices', 'factions'];
    const values = {};
    await Promise.all(files.map(async (n) => {
      const r = await fetch(genUrl(`/data/${season.dir}${n}.json`));
      if (!r.ok) throw new Error(`${t(season.label)}: /data/${season.dir}${n}.json is not served (${r.status}). Is that version enabled on this server (SP_VERSIONS)?`);
      values[n] = await r.json();
    }));
    data.setContent({ id: `sandbox:${season.id}`, values, langs: ['en'],
      overlay: async (lang) => { const r = await fetch(genUrl(`/data/${season.dir}i18n/${lang}.json`)).catch(() => null); return r?.ok ? r.json() : null; } });
    seasonSim = { data: values, bounds: officialBoundsOf(values) };
  }
  await data.loadAll('chess', 'tokens', 'items', 'enemies', 'stages', 'bonds', 'config', 'backups', 'outfits', 'assets', 'garrisons', 'effects', 'terms',
    // (the wave variants' GameData, below)
    'bands', 'waves', 'bosses', 'choices', 'factions');
  // English game texts and interface strings (the direction wheel's)
  try { await loadLangIndex(); if (await loadLangChain('en')) setLang('en'); } catch { /* Chinese strings */ }
  try { await data.setLocale('en'); } catch { /* Chinese skill names */ }
  await assets.ready();
  // the operators a 自选 slot may field (server/lobby.js welcome.diyKitted); the same module URL as the browser sim's
  const kitted = await import(genUrl('/sim/content/kits/index.js')).then((m) => m.KITTED_CHARS || [], (e) => { console.warn('[sandbox] no kit list: no Custom Squad picks', e); return []; });
  // the match's bond rules (server/match/bondsMeta.js, served for this page as /match/bondsMeta.js)
  const BM = await import(genUrl('/match/bondsMeta.js')).catch((e) => { console.warn('[sandbox] no bond rules: bonds stay inactive', e); return null; });

  // ---- sound: the game's audio manager with the player's settings (BGM, battle SFX, voices) ---------------------------
  setOutfitPicker(null);   // ui/outfits.js (loaded with the direction wheel) must not dress the sandbox in the saved outfits
  installAudio({ getManifest: () => data.get('assets'), settings: settingsStore.get() });
  // the Settings dialog changes these live: volumes and the voice dub (the render options stay the sandbox's own)
  settingsStore.subscribe?.((s) => { try { audio.setVolumes(s); audio.setVoiceLang(s.voiceLang); audio.setVoiceNative(s.voiceNative); } catch { /* ignore */ } });

  // ---- the enemy waves ---------------------------------------------------------------------------------------------
  const allRounds = await W.loadRoundIndex();
  if (!allRounds.length) throw new Error('No enemy waves found: public/dev/sandbox/index.json lists no normal battle (node tools/capture-specs.mjs --stages --out public/dev/sandbox).');
  // the map: &map=, else the one of a preset named by &enemies=, else the default wave's
  let presets = W.loadPresets();
  // (the maps of the game version in effect: a capture of a map it does not have is not offered)
  const maps = W.mapsOf(allRounds, (data.list('stages') || []).map((s) => s.id)).filter((id) => data.lookup('stages', id));
  const presetOf = (id) => (String(id || '').startsWith(W.PRESET_PREFIX) ? presets.find((p) => W.PRESET_PREFIX + p.name === id) : null);
  const want = q.get('enemies') || W.DEFAULT_WAVE;
  const mapId = [q.get('map'), presetOf(want)?.stageId ?? (presetOf(want) ? W.LEGACY_STAGE : null), W.DEFAULT_MAP].find((m) => m && maps.includes(m)) || maps[0];
  const mapName = (id) => nameOf(data.lookup('stages', id)) || id;
  $('map').replaceChildren(...maps.map((id) => new Option(mapName(id), id)));
  $('map').value = mapId;
  const rounds = allRounds.filter((s) => s.stageId === mapId);
  const templates = new Map(await Promise.all(rounds.map(async (s) => [s.name, await fetch(s.url).then((r) => (r.ok ? r.json() : null), () => null)])));
  // presets are drawn on one map (their routes are its own); one saved before maps existed is of LEGACY_STAGE
  const mapPresets = () => presets.filter((p) => (p.stageId || W.LEGACY_STAGE) === mapId);
  const fillWaveSelect = () => {
    $('enemies').replaceChildren(...rounds.filter((s) => templates.get(s.name)).map((s) => new Option(W.waveTitle(s), s.name)),
      new Option('Empty wave (add enemies below)', W.EMPTY), ...mapPresets().map((p) => new Option(`Preset: ${p.name}`, W.PRESET_PREFIX + p.name)));
  };
  fillWaveSelect();
  // the wave variants (sandbox-variants.js): a round's enemies for one enemy type, built by the match's own generator
  // (server/match/waves.js and gamedata.js, served at /match/ for the host's bot Worker) on the version's data
  const VARIANT_FILES = ['config', 'chess', 'tokens', 'items', 'enemies', 'stages', 'bonds', 'backups', 'garrisons', 'effects', 'bands', 'waves', 'bosses', 'choices', 'factions'];
  const variantKit = await Promise.all([import(genUrl('/match/waves.js')), import(genUrl('/match/gamedata.js')), import(genUrl('/sim/rng.js'))])
    .then(([waves, { GameData }, rng]) => {
      const raw = seasonSim ? seasonSim.data : Object.fromEntries(VARIANT_FILES.map((n) => [n, data.getRaw(n)]));
      const modeId = [...templates.values()].find(Boolean)?.spec?.modeId;
      return { waves, rng, gd: new GameData(raw, modeId) };
    })
    .catch((e) => { console.warn('[sandbox] no wave variants: rounds keep their captured enemies', e); return null; });
  /** The chosen variant (&variant=<enemy type>, &lead=<its entry's enemy key>; '' = the captured round's own pick). */
  let variant = { type: q.get('variant') || V.OFFICIAL, entry: q.get('lead') || '' };
  /** The variants the captured round `template` can draw (none for a preset or the empty wave, or without the generator). */
  const variantsOf = (template, isRound) => (isRound && variantKit ? V.variantList(variantKit.waves, variantKit.gd, template.spec.round) : []);
  const firstRound = templates.get(W.DEFAULT_WAVE) ? W.DEFAULT_WAVE : rounds.find((s) => templates.get(s.name))?.name;
  /** The wave `id` names on this map (a round, the empty wave or a preset; else the default round) and its template; a
   *  round in the chosen variant when it can draw it (`wave.pick`: the match's pick it spawns). */
  const waveOf = (id) => {
    const preset = mapPresets().find((p) => W.PRESET_PREFIX + p.name === id) || null;
    const waveId = templates.get(id) || id === W.EMPTY || preset ? id : firstRound;
    const baseName = preset && templates.get(preset.base) ? preset.base : templates.get(waveId) ? waveId : firstRound;
    const template = templates.get(baseName);
    if (!template) throw new Error('The enemy waves failed to load.');
    let wave = preset ? JSON.parse(JSON.stringify({ ...preset, base: baseName })) : waveId === W.EMPTY ? W.emptyWave(baseName, template) : W.waveOfTemplate(baseName, template);
    const v = variant.type ? variantsOf(template, !preset && waveId !== W.EMPTY).find((x) => x.type === variant.type) : null;
    if (v) {
      const s = template.spec;
      // the official weighted draw with a seed of the capture and the type, so the same choice gives the same wave again
      const rng = variantKit.rng.createRng(variantKit.rng.deriveSeed(s.seed >>> 0, `sandbox:variant:${v.type}`));
      const built = V.variantWave(variantKit.waves, variantKit.gd, rng, {
        round: s.round, kind: template.kind, type: v.type, entryKey: v.entries.some((e) => e.key === variant.entry) ? variant.entry : null,
        bossId: s.bossId ?? null, solo: (s.players || []).length === 1,
      });
      wave = { base: baseName, routes: built.routes, spawns: built.spawns, timeLimit: W.BOSS_KINDS.has(template.kind) ? s.timeLimit : built.timeLimit, waveId: built.templateId, overrides: built.overrides, pick: built.pick };
    }
    return { waveId, preset, template, wave };
  };
  // (another wave of this map swaps these in place: setWave below — the stage, routes and enemy pool stay the map's)
  let { waveId, preset, template, wave } = waveOf(want);
  $('enemies').value = waveId;
  if (preset) $('preset-name').value = preset.name;
  if (waveId === W.EMPTY) $('wave-edit').open = true;
  // the battle speed: 0.1× / 1× / 2× / 4×, also while a battle runs (runner.setSpeed: the pace changes, the battle does
  // not); 0.1× is slow motion for looking at effects (the user, 2026-11-28: "the sandbox needs an option for 0.1x speed")
  let speed = ['0.1', '1', '2', '4'].includes(q.get('speed')) ? Number(q.get('speed')) : 2;
  const renderSpeed = () => { for (const b of $('speed').querySelectorAll('button[data-speed]')) b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === speed)); };
  renderSpeed();
  // "Go to" / &at=: a battle time in seconds ("41.5") or a tick ("t1245"), as a tick (30 a second); null when not one
  const parseAt = (s) => {
    const m = /^\s*(?:t\s*(\d+)|(\d+(?:\.\d+)?)\s*s?)\s*$/i.exec(String(s ?? ''));
    if (!m) return null;
    const tick = m[1] != null ? Number(m[1]) : Math.round(Number(m[2]) * 30);
    return Number.isFinite(tick) && tick > 0 ? tick : null;
  };
  // (seconds when they have one decimal: a tick a multiple of 3)
  const atText = (tick) => (tick % 3 === 0 ? String(tick / 30) : `t${tick}`);
  // the moment the page opens at ("Start here next time", &at=); null: the start
  let goAt = parseAt(q.get('at'));
  $('impostors').checked = q.get('imp') !== '0';
  $('legacy').checked = q.get('legacy') === '1';
  $('note-ours').checked = q.get('notes') === 'ours';
  // (fork) the Steam Knight slice: its flag and panel values (sandbox-steamknight.js); off, the battle is the vanilla one
  const skPanel = mountSteamKnightPanel($('sk-panel'), q, () => sync(), () => knightMusic?.(), { audio, speed: () => speed, float: floatPanel });
  let knightMusic = null;   // set by a running battle: his music again (a new pick)
  let skDrop = null;        // a running battle's entrance music timing, until his touchdown (fight(): skTime / skWatch)
  if (skPanel.cfg()) $('sk-box').open = true;

  const stage = data.lookup('stages', template.spec.stageId);
  // the deploy field of a wave: the normal board, or the own (left) half of the boss field (Final Assault / Hidden Core)
  const onBoss = (t) => W.BOSS_KINDS.has(t?.kind);
  const fieldOf = (t) => (onBoss(t) ? 'bossL' : 'normal');
  let tiles = deployMap(stage, { field: fieldOf(template) });   // 'r,c' (board) → 'melee' | 'ranged'
  const myId = template.spec.players[0]?.playerId ?? null;

  // the wave editor
  // (the routes of the waves fought on the same field: the boss field's routes are not the normal one's)
  const catalogueOf = (t) => W.routeCatalogue([...templates.values()].filter((x) => onBoss(x) === onBoss(t)), t.spec.stageId);
  let catalogue = catalogueOf(template);
  const foes = W.enemyPool(data.list('enemies'), template.spec.modeId);
  const foeLabel = (e) => `${e.name || e.key} · ${String(e.rank || 'NORMAL').toLowerCase()}${foes.filter((x) => x.name === e.name).length > 1 ? ` · ${e.key}` : ''}`;
  const foeByLabel = new Map(foes.map((e) => [foeLabel(e), e]));
  for (const e of foes) $('en-list').append(new Option(foeLabel(e)));
  let foe = null;
  const fillRoutes = () => {
    const keep = $('en-route').value;
    const fly = !!foe?.isFlyEnemy;
    const fits = catalogue.map((e, i) => ({ e, i })).filter(({ e }) => !foe || (e.route.motion === 'FLY') === fly);
    const list = fits.length ? fits : catalogue.map((e, i) => ({ e, i }));
    $('en-route').replaceChildren(...list.map(({ e, i }) => new Option(W.routeLabel(e), String(i))));
    if (list.some(({ i }) => String(i) === keep)) $('en-route').value = keep;
    $('en-add').disabled = !foe || !list.length;
  };
  $('en-search').oninput = () => {
    const v = $('en-search').value.trim();
    foe = foeByLabel.get(v) || foes.find((e) => String(e.name).toLowerCase() === v.toLowerCase() || e.key === v) || null;
    fillRoutes();
  };
  const renderWave = () => {
    $('wave-count').textContent = String(wave.spawns.length);
    $('wave-list').replaceChildren(...wave.spawns.map((s) => {
      const e = data.lookup('enemies', s.enemyKey);
      const li = document.createElement('li');
      li.innerHTML = '<span><b></b><small></small></span>';
      li.querySelector('b').textContent = `${s.count > 1 ? `${s.count}× ` : ''}${e?.name || s.enemyKey}`;
      const r = wave.routes[s.routeIndex];
      const mul = [s.mods?.hpMul, s.mods?.atkMul].some((m) => m != null && Math.abs(m - 1) > 1e-6) ? ` · HP×${+(s.mods.hpMul ?? 1).toFixed(2)} ATK×${+(s.mods.atkMul ?? 1).toFixed(2)}` : '';
      li.querySelector('small').textContent = `${s.time}s${s.count > 1 ? `, every ${s.interval}s` : ''} · ${r ? W.routeLabel({ route: r, gate: s.preview?.gate }) : '?'}${mul}`;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = 'Remove';
      rm.setAttribute('aria-label', `Remove ${e?.name || s.enemyKey} at ${s.time}s`);
      rm.onclick = () => { wave.spawns = wave.spawns.filter((x) => x !== s); renderWave(); };
      li.append(rm);
      return li;
    }));
    if (!wave.spawns.length) {
      const li = document.createElement('li');
      li.className = 'sb-empty';
      li.textContent = 'No enemies yet: pick one below and add it.';
      $('wave-list').append(li);
    }
    $('preset-del').disabled = !$('enemies').value.startsWith(W.PRESET_PREFIX);
  };
  $('en-add').onclick = () => {
    const entry = catalogue[Number($('en-route').value)];
    if (!foe || !entry) return;
    W.addSpawn(wave, { enemy: foe, entry, time: num('en-time', 0, 600, 5), count: Math.round(num('en-count', 1, 50, 1)), interval: num('en-interval', 0, 60, 2),
      hpMul: num('en-hp', 0.1, 50, 1), atkMul: num('en-atk', 0.1, 50, 1), ownerPlayerId: myId });
    renderWave();
    status(`${foe.name || foe.key} added to the wave.`);
  };
  $('preset-save').onclick = () => {
    const name = $('preset-name').value.trim();
    if (!name) { status('Name the preset first.', true); $('preset-name').focus(); return; }
    if (!wave.spawns.length) { status('The wave is empty: add an enemy first.', true); return; }
    const other = presets.find((p) => p.name === name && (p.stageId || W.LEGACY_STAGE) !== mapId);
    if (other && !confirm(`A preset "${name}" exists on ${mapName(other.stageId || W.LEGACY_STAGE)}. Replace it?`)) return;
    presets = W.savePreset({ name, stageId: mapId, base: wave.base, routes: wave.routes, spawns: wave.spawns, timeLimit: wave.timeLimit });
    fillWaveSelect();
    $('enemies').value = waveId = W.PRESET_PREFIX + name;
    preset = mapPresets().find((p) => p.name === name) || null;
    sync();
    renderWave();
    status(`Preset "${name}" saved.`);
  };
  $('preset-del').onclick = () => {
    const id = $('enemies').value;
    if (!id.startsWith(W.PRESET_PREFIX)) return;
    const name = id.slice(W.PRESET_PREFIX.length);
    if (!confirm(`Delete the preset "${name}"?`)) return;
    presets = W.deletePreset(name);
    $('enemies').replaceChildren(new Option('', W.EMPTY));
    $('enemies').value = W.EMPTY;
    sync();
    location.reload();
  };
  fillRoutes();
  renderWave();

  // ---- the operator picker: the pool's chess and the Custom Squad picks ----------------------------------------------
  // { chess } | { charId, tiers: [5, 6] } — a 自选 pick fights in a slot of one of its tiers (the Form select)
  const dd = diyData();
  const slotOfTier = Object.fromEntries([5, 6].map((t) => [t, diySlotIds(dd).find((id) => diySlot(id, dd)?.tier === t) || null]));
  const diyTiers = new Map();
  for (const t of [5, 6]) if (slotOfTier[t]) for (const id of diyPool(t, { data: dd, kitted })) diyTiers.set(id, [...(diyTiers.get(id) || []), t]);
  const backupUnit = (charId) => dd.backups?.units?.[charId] || null;
  const pool = [
    ...data.list('chess').filter((c) => c && c.visible && !c.isDiy && c.charId).map((c) => ({ chess: c, name: nameOf(c), label: `${nameOf(c)}${c.isGolden ? ' (elite)' : ''} · T${c.tier}` })),
    ...[...diyTiers].map(([charId, tiers]) => ({ charId, tiers, rec: { ...backupUnit(charId), charId }, name: nameOf(backupUnit(charId)), label: `${nameOf(backupUnit(charId))} · Custom T${tiers.join('/')}` })),
  ].sort((a, b) => a.name.localeCompare(b.name) || Number(!!a.chess?.isGolden) - Number(!!b.chess?.isGolden));
  const byLabel = new Map(pool.map((p) => [p.label, p]));
  for (const p of pool) $('op-list').append(new Option(p.label));
  let current = null;
  const skillMemory = loadJson(SKILL_KEY, {});
  /** The pick as a board entry ({ chessId, diy? }) and its record, from the operator and the Form select. */
  const pick = () => {
    if (!current) return null;
    const v = $('op-elite').value;
    if (current.chess) {
      const c = current.chess;
      const rec = data.lookup('chess', v === '1' ? c.goldenId || c.chessId : c.baseId || c.chessId) || c;
      return { chessId: rec.chessId, rec, charId: rec.charId, skills: rec.skills?.length ? rec.skills : [rec.skill].filter(Boolean), locked: null };
    }
    const [tier, elite] = v.split(':').map(Number);
    const slot = diySlot(slotOfTier[tier], dd);
    if (!slot) return null;
    const chessId = elite ? slot.goldenId : slot.baseId;
    const lk = isPrototypePick(dd, tier, current.charId) ? lockedSelection(dd, tier, current.charId) : null;
    const rec = diyRecord(chessId, { charId: current.charId, skillIndex: lk ? lk.skillIndex : 0 }, { data: dd });
    if (!rec) return null;
    const skills = (rec.skills || []).filter((s) => !lk || s.index === lk.skillIndex);
    return { chessId, rec, charId: current.charId, skills, locked: lk };
  };
  const allows = (rec, key) => {
    const cls = tiles.get(key);
    if (!cls || !rec) return false;
    return cls === 'melee' || rec.position !== 'MELEE' || meleeOnHighGround(rec);
  };
  const fillForms = () => {
    const keepElite = /(^1$|:1$)/.test($('op-elite').value);
    const opts = !current || current.chess ? [['0', 'Normal'], ['1', 'Elite']]
      : current.tiers.flatMap((t) => [[`${t}:0`, `T${t} Normal`], [`${t}:1`, `T${t} Elite`]]);
    $('op-elite').replaceChildren(...opts.map(([v, l]) => new Option(l, v)));
    $('op-elite').value = (opts.find(([v]) => /(^1$|:1$)/.test(v) === keepElite) || opts[0])[0];
  };
  const refreshPicker = () => {
    const p = pick();
    const full = !bench.includes(null);
    $('op-add').disabled = !p || full;
    if (p && full) status('The bench is full: drag someone onto the board first.');
  };
  const rememberSkill = (charId, i) => {
    if (!charId || !Number.isInteger(i)) return;
    skillMemory[charId] = i;
    try { localStorage.setItem(SKILL_KEY, JSON.stringify(skillMemory)); } catch { /* private mode */ }
  };
  $('op-search').oninput = () => {
    const v = $('op-search').value.trim();
    let p = byLabel.get(v) || pool.find((x) => !x.chess?.isGolden && x.name.toLowerCase() === v.toLowerCase()) || null;
    if (p?.chess?.isGolden) { p = pool.find((x) => x.chess && x.chess.chessId === p.chess.baseId) || p; $('op-elite').value = '1'; }
    current = p;
    fillForms();
    refreshPicker();
  };
  $('op-elite').onchange = refreshPicker;

  // ---- modules: the match's loadout choice (screens/loadout.js) / the Custom Squad pick's (screens/diy.js) ------------
  /** A pool chess entry's two forms: the normal record and its elite (null when it has none). */
  const formsOf = (u) => {
    const c = data.lookup('chess', u.chessId);
    const base = c?.isGolden ? data.lookup('chess', c.baseId) || c : c;
    return { c, base, golden: base?.goldenId ? data.lookup('chess', base.goldenId) || null : null };
  };
  /** A 自选 entry's choices (ui/diyModel.js pickChoices: skills, the modules it may carry, a prototype's locked pick). */
  const diyChoices = (u) => (u.diy ? pickChoices(u.diy.charId, u.chessId, dd) : null);
  /**
   * Make an entry's module legal (an unknown one → the default). A 自选 pick carries it as diy.uniEquipId: the default is
   * its first module (ui/diyModel.js defaultPick), a prototype fights with its locked skill and module.
   */
  const fixModule = (u) => {
    if (!u.diy) {
      const { base, golden } = formsOf(u);
      if (u.module && !(golden && chessOptions(base, golden).modules.includes(u.module))) u.module = null;
      return;
    }
    const ch = diyChoices(u);
    if (ch?.proto) {
      u.module = null;
      u.skillIndex = ch.locked?.skillIndex ?? u.skillIndex;
      u.diy = { ...u.diy, skillIndex: u.skillIndex, uniEquipId: ch.locked?.uniEquipId ?? null };
      return;
    }
    const ids = (ch?.modules || []).map((x) => x.uniEquipId);
    if (u.module && u.module !== MODULE_NONE && !ids.includes(u.module)) u.module = null;
    u.diy = { ...u.diy, uniEquipId: u.module === MODULE_NONE ? null : u.module || ids[0] || null };
  };

  // ---- the board and the bench (the game's prep: drag a bench piece onto a highlighted tile) ----------------------
  // (a unit the link names that cannot be placed is not dropped silently: the status line says why — leftOut)
  const leftOut = [];
  let board = parseUnits(q.get('units')).filter((u) => {
    const rec = recordOf(u);
    if (u.skin && !(rec && isOutfitOf(rec.charId, u.skin) && outfitsOf(rec.charId).some((r) => r.id === u.skin))) u.skin = null;
    if (rec) fixModule(u);
    const chess = data.lookup('chess', u.chessId);
    const why = leftOutReason(u, { chess, rec, tier: chess?.tier ?? null, allowed: !!rec && allows(rec, `${u.row},${u.col}`), name: rec ? nameOf(rec) : '' });
    if (why) leftOut.push(why);
    return !why;
  });
  // the operators a season switch could not bring along (the button below)
  try {
    const g = JSON.parse(sessionStorage.getItem(SWITCH_KEY) || 'null');
    sessionStorage.removeItem(SWITCH_KEY);
    const here = season || versionById(DEFAULT_VERSION);
    if (g && g.season === here.id) for (const n of g.names || []) leftOut.push(`${n}: not in ${t(here.label)}`);
  } catch { /* private mode */ }
  // waiting on the bench (the hand row, HAND_SIZE slots): { chessId, diy?, skillIndex, dir, skin } or null; not in the URL
  const BENCH = 10;
  const bench = Array(BENCH).fill(null);
  const sync = () => {
    const p = new URLSearchParams(location.search);
    if (board.length) p.set('units', unitsParam(board)); else p.delete('units');
    if (season) p.set('season', season.id); else p.delete('season');
    p.set('map', $('map').value);
    p.set('enemies', $('enemies').value);
    if (variant.type) p.set('variant', variant.type); else p.delete('variant');
    if (variant.type && variant.entry) p.set('lead', variant.entry); else p.delete('lead');
    $('map-sum').textContent = `${t((season || versionById(DEFAULT_VERSION)).label)} · ${$('map').selectedOptions[0]?.text || ''} · ${$('enemies').selectedOptions[0]?.text || ''}${wave.pick ? ` · ${$('variant').selectedOptions[0]?.text || ''}` : ''}`;
    p.set('speed', String(speed));
    if (goAt != null) p.set('at', atText(goAt)); else p.delete('at');
    if ($('impostors').checked) p.delete('imp'); else p.set('imp', '0');
    if ($('legacy').checked) p.set('legacy', '1'); else p.delete('legacy');
    if ($('note-ours').checked) p.set('notes', 'ours'); else p.delete('notes');
    skPanel.write(p);
    for (const [k, v] of [['layers', layers], ['bonus', bonus]]) { const s = countsParam(v); if (s) p.set(k, s); else p.delete(k); }
    p.delete('fight');
    history.replaceState(null, '', `${location.pathname}?${p}`);
  };
  // a 自选 prototype's skill is locked (shared/diy.js lockedSelection)
  const skillsOf = (u, rec) => {
    const all = rec?.skills?.length ? rec.skills : [rec?.skill].filter(Boolean);
    if (!u.diy) return { list: all, locked: false };
    const tier = data.lookup('chess', u.chessId)?.tier;
    const lk = isPrototypePick(dd, tier, u.diy.charId) ? lockedSelection(dd, tier, u.diy.charId) : null;
    return { list: all.filter((x) => !lk || x.index === lk.skillIndex), locked: !!lk };
  };
  // every equipment, for the drawer's Items tab (a third item replaces the oldest)
  const equipList = (data.list('items') || []).filter((r) => r && r.itemType === 'EQUIP')
    .sort((a, b) => (a.tier - b.tier) || nameOf(a).localeCompare(nameOf(b)) || Number(!!a.isGolden) - Number(!!b.isGolden));
  /** Equip item `id` on unit `u` (a third item replaces the oldest). */
  const equip = (u, rec, id) => {
    const r = data.lookup('items', id);
    u.items = [...(u.items || []), id].slice(-EQUIP_SLOTS);
    changed();
    status(`${r ? nameOf(r) : id} equipped on ${nameOf(rec)}.`);
  };
  const itemGroupList = itemGroups(equipList);
  const summary = () => {
    const n = bench.filter(Boolean).length;
    if (!board.length && !n) return 'Add operators, then drag them onto the board.';
    return `${board.length} on the board${n ? `, ${n} on the bench (drag onto a highlighted tile)` : ''}.`;
  };

  // ---- bonds & stacks (the match's computeBonds on the board and the bench) ------------------------------------------
  let layers = parseCounts(q.get('layers'));   // the stacks per bond (ps.layers: they last the whole match)
  let bonus = parseCounts(q.get('bonus'));     // extra members per bond (ps.bondCountBonus)
  const roundLog = [];                         // banked battles: { title, got: { [bondId]: n }, after: { [bondId]: n } }
  let gains = null;                            // the last battle's layerGains (the own player's), until banked
  let live = null;                             // the running battle's stacks: runner state().bondLayers of the own player
  const bondIds = (data.list('bonds') || []).filter((b) => b && b.bondId)
    .sort((a, b) => ((Number.isFinite(a.identifier) ? a.identifier : 99) - (Number.isFinite(b.identifier) ? b.identifier : 99)) || (a.bondId < b.bondId ? -1 : 1)).map((b) => b.bondId);
  const bondName = (id) => nameOf(data.lookup('bonds', id)) || id;
  /** computeBonds / offBondCounts on a GameData stand-in (a 自选 pick counts as its own operator: `<slot>~<charId>`). */
  const bondState = () => {
    if (!BM) return null;
    const picks = new Map();
    const pieceOf = (u) => {
      const id = u.diy ? `${u.chessId}~${u.diy.charId}` : u.chessId;
      if (u.diy) picks.set(id, recordOf(u));
      return { kind: 'chess', id, items: (u.items || []).map((x) => ({ id: x })) };
    };
    const slotOf = (id) => String(id).split('~');
    const gd = {
      chess: (id) => picks.get(id) || data.lookup('chess', id),
      item: (id) => data.lookup('items', id),
      bond: (id) => data.lookup('bonds', id),
      baseIdOf: (id) => {
        const [c, charId] = slotOf(id);
        const base = data.lookup('chess', c)?.baseId || c.replace(/_b$/, '_a');
        return charId ? `${base}~${charId}` : base;
      },
      isGolden: (id) => !!data.lookup('chess', slotOf(id)[0])?.isGolden,
      bondIds,
      modeInactiveBonds: new Set(data.get('config')?.modes?.[template.spec.modeId]?.inactiveBondIds || []),
    };
    const ps = { board: new Map(board.map((u) => [`${u.row},${u.col}`, pieceOf(u)])), hand: bench.map((u) => (u ? pieceOf(u) : null)), layers, bondCountBonus: bonus };
    const bonds = BM.computeBonds(gd, ps);
    const off = BM.offBondCounts(gd, ps);
    // (the strip's list: m.private.bonds' shape — thresholds / countsHand, the mode-off bonds last)
    return { bonds, off, list: BM.bondList(gd, bonds, { full: true, off }), offIds: gd.modeInactiveBonds };
  };
  const intIn = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.trunc(Number(v) || 0)));
  const renderBonds = () => {
    const st = bondState();
    if (!st) {
      $('bond-list').replaceChildren(Object.assign(document.createElement('li'), { className: 'sb-empty', textContent: 'The bond rules did not load: bonds stay inactive.' }));
      renderUi();
      return;
    }
    const all = $('bond-all').checked;
    const rows = bondIds.map((id) => ({ id, b: st.bonds[id], off: st.off?.[id] })).filter(({ id, b, off }) => (b || off)
      && (all || off || b.count > 0 || b.active || layers[id] || bonus[id] || gains?.[id] || live?.[id]));
    rows.sort((x, y) => Number(!!y.b?.active) - Number(!!x.b?.active) || Number(!!x.off) - Number(!!y.off));
    $('bond-active').textContent = String(rows.filter((r) => r.b?.active).length);
    $('bond-list').replaceChildren(...rows.map(({ id, b, off }) => {
      const li = document.createElement('li');
      li.className = b?.active ? 'is-active' : off ? 'is-off' : '';
      li.innerHTML = '<span><b></b><small></small></span><span class="sb-nums"><label>+Count <input type="number" step="1" min="-9" max="9" /></label><label>Stacks <input type="number" step="1" min="0" /></label></span>';
      li.querySelector('b').textContent = bondName(id);
      const th = BM.thresholdsOf(data.lookup('bonds', id) || {});
      const now = live?.[id] != null ? ` · ${live[id]} in battle` : gains?.[id] ? ` · +${gains[id]} to bank` : '';
      li.querySelector('small').textContent = off ? `${off.count} member${off.count === 1 ? '' : 's'} · off in this mode`
        : `${b.count} member${b.count === 1 ? '' : 's'}${b.harmony ? ' (Harmony +1)' : ''} · tier ${b.tier}/${th.length} (${th.join('/')})${now}`;
      const [cnt, stk] = li.querySelectorAll('input');
      cnt.value = String(bonus[id] || 0);
      cnt.setAttribute('aria-label', `${bondName(id)} extra members`);
      cnt.onchange = () => { bonus[id] = intIn(cnt.value, -9, 9); sync(); renderBonds(); };
      stk.max = String(BOND_LAYER_CAP);
      stk.value = String(layers[id] || 0);
      stk.setAttribute('aria-label', `${bondName(id)} stacks`);
      stk.onchange = () => { layers[id] = intIn(stk.value, 0, BOND_LAYER_CAP); sync(); renderBonds(); };
      return li;
    }));
    if (!rows.length) $('bond-list').append(Object.assign(document.createElement('li'), { className: 'sb-empty', textContent: 'No bonds yet: place operators, or tick "Show every bond".' }));
    renderUi(st);
  };
  const renderLog = () => {
    $('round-log').replaceChildren(...roundLog.map((e) => Object.assign(document.createElement('li'), {
      textContent: `${e.title}: ${Object.entries(e.got).map(([id, n]) => `${bondName(id)} +${n} (→ ${e.after[id]})`).join(', ') || 'no stacks gained'}`,
    })));
  };
  const waveTitle = () => (preset ? `Preset ${preset.name}` : waveId === W.EMPTY ? 'Custom wave' : onBoss(template) ? W.waveTitle({ kind: template.kind, round: template.spec.round }) : `Round ${template.spec.round}`);
  /** The next round's waves on this map, if the current wave is a round and there is one. */
  const nextRound = () => (templates.get(waveId) ? rounds.find((s) => s.round === template.spec.round + 1 && templates.get(s.name))?.name ?? null : null);
  const setBankable = (on) => { $('bank').disabled = !on; $('bank-next').disabled = !on || !nextRound(); $('bank-row').hidden = !on; };
  $('bond-all').onchange = renderBonds;
  $('bond-reset').onclick = () => { layers = {}; bonus = {}; roundLog.length = 0; gains = null; setBankable(false); sync(); renderBonds(); renderLog(); status('Stacks and +count reset.'); };

  // ---- the field ---------------------------------------------------------------------------------------------
  const settings = () => ({ quality: 'high', damageNumbers: true, forceImpostors: $('impostors').checked, legacyImpostorBox: $('legacy').checked,
    noteFx: $('note-ours').checked ? 'ours' : 'official' });
  // the outfit of each unit, by board uid: prep pieces and battle units both carry it (prepState / me.units below)
  const skinByUid = new Map();
  // a summon wears its owner's outfit look (data/outfits.json `tokens`), as in a match (ui/outfits.js outfitModelOf: the
  // first outfit of the player that has one for this token; every piece here is the player's)
  const outfitOf = (info) => {
    if (!info || info.side === 'enemy') return null;
    if (info.kind !== 'token') return skinByUid.get(info.uid) || null;
    const tokenId = info.spine || info.defId;
    for (const id of new Set(skinByUid.values())) {
      const look = id && (data.list('outfits') || []).find((r) => r && r.id === id)?.tokens?.[tokenId];
      if (look) return look;
    }
    return null;
  };
  // …and its voice set (data/outfits.json `voice`), for the battle voices (js/audio.js)
  setOutfitVoiceResolver((info) => {
    const id = info && info.side !== 'enemy' && (!info.kind || info.kind === 'op') ? skinByUid.get(info.uid) : null;
    return id ? (data.list('outfits') || []).find((r) => r && r.id === id)?.voice || null : null;
  });
  // …and its own battle sounds (js/audio.js unitSfx: sfx.outfits[skinId], when that outfit has official banks of its own)
  setOutfitSfxResolver((info) => (info && info.side !== 'enemy' && (!info.kind || info.kind === 'op') ? skinByUid.get(info.uid) || null : null));
  const view = await createFieldView($('field'), { data, assets, audio, settings: settings(), outfitOf });
  // (fork) the Steam Knight's model and effects load while the board is set up, so his first landing draws
  if (skPanel.cfg()) view.preloadSteamKnightFx?.();
  view.setStage(stage);
  const net = { on: () => () => {}, send() {}, request: async () => ({ ok: true }) };
  let runner = null;
  // every board / bench entry keeps one uid for the page's life: the field view keeps a piece's view across setPrep
  // calls by uid, so a moved piece glides instead of being rebuilt
  let nextUid = 1;
  const uidOf = (u) => u.uid ?? (u.uid = nextUid++);
  // the entry itself, for the unit card (a new outfit or form gives the piece a new uid, not a new entry)
  const entryKeys = new WeakMap();
  let nextEntryKey = 1;
  const entryKey = (u) => { if (!entryKeys.has(u)) entryKeys.set(u, nextEntryKey++); return entryKeys.get(u); };
  const piece = (u, extra) => {
    const c = data.lookup('chess', u.chessId);
    if (u.skin) skinByUid.set(uidOf(u), u.skin);
    return { uid: uidOf(u), kind: 'chess', id: u.chessId, golden: !!c?.isGolden, tier: c?.tier ?? 1, items: (u.items || []).map((id, k) => ({ id, uid: k })), ...(u.diy ? { diy: u.diy } : null), ...extra };
  };
  const prepState = () => {
    skinByUid.clear();
    return {
      hand: bench.map((u) => (u ? piece(u) : null)), temp: Array(5).fill(null), nextEnemies: [],
      board: board.map((u) => piece(u, { row: u.row, col: u.col, dir: u.dir })),
    };
  };

  // ---- the overlay (sandbox-ui.js): the game's bond strip / popup and detail card, the icon pickers ------------------
  const ui = { bondOpen: null, target: null, picker: null, unit: null, tab: 'skill' };
  const uiHost = document.body.appendChild(document.createElement('div'));
  uiHost.id = 'sb-ui';
  /** The player's side as m.private shows it (the bond popup's member list, the detail card's own pieces). */
  const privOf = () => ({ playerId: myId, hand: bench.map((u) => (u ? piece(u) : null)), temp: [], board: board.map((u) => piece(u, { row: u.row, col: u.col, dir: u.dir })) });
  // the battle's newest snapshot tuples by unit id ([id, …, hp, max, …]: the detail card's HP bar)
  let snapUnits = new Map();
  /**
   * The card's loadout (the match's room.loadout shape, { [baseId]: { skill } }): the clicked unit's picked skill, so the
   * card — its skill, its 攻击范围 and the 技能 toggle — reads the skill it fights with. A 自选 card reads its pick.
   */
  const cardLoadout = (detail, shown = ui.target) => {
    if (detail?.type !== 'chess' || detail.diy || !detail.chess) return null;
    const uid = detail.piece?.uid ?? shown?.uid ?? detail.unit?.uid;
    const u = Number.isInteger(uid) ? locate(uid)?.u : null;
    if (!u || !Number.isInteger(u.skillIndex)) return null;
    return { [detail.chess.baseId || detail.chess.chessId]: { skill: u.skillIndex, ...(u.module && !u.diy ? { module: u.module } : null) } };
  };
  /**
   * The open card's range on the field, as the match draws it (screens/game/range.js inspectRange, SEL_RANGE): an own
   * board piece in prep, an ally on the field in battle — with the card's 技能 toggle (ui/rangePreview.js) the range
   * while its skill runs. Nothing while the direction wheel draws its own.
   */
  const drawCardRange = (detail, priv, tuple, liveOf, loadout, shown = ui.target) => {
    let r = null;
    if (detail && !facing) {
      try {
        // a 自选 piece's card is a `chess` target (the card shows the pick): its range is the piece's
        const target = shown?.kind === 'chess' && Number.isInteger(shown.uid) ? { kind: 'piece', uid: shown.uid } : shown;
        r = inspectRange({
          target, detail, pieces: indexPieces(priv), showPrep: !runner, field: battleField, snapshot: tuple,
          live: liveOf ? liveOf() : null, loadout, getChess: (id) => data.lookup('chess', id), backups: data.get('backups'),
          skill: rangePreviewStore.get().skill,
        });
      } catch (e) { console.warn('[sandbox] card range', e); }
    }
    sb.cardRange = r; // (the e2e test reads the drawn range)
    showRange(view, r?.grid, r?.row, r?.col, r?.dir, SEL_RANGE);
  };
  rangePreviewStore.subscribe(() => renderUi());
  const renderUi = (st = bondState()) => {
    // in battle the strip shows the stacks as they grow (runner state().bondLayers), like the match's strip
    const list = (st?.list || []).map((b) => (live?.[b.bondId] != null ? { ...b, layers: live[b.bondId] } : b));
    const priv = privOf();
    if (ui.unit != null && !facing && (runner || !locate(ui.unit))) ui.unit = null;
    const at = ui.unit != null ? locate(ui.unit) : null;
    // the drawer's unit: its range on the field like the card's (a 自选 piece as its pick, with the piece's uid)
    const shownTarget = ui.target || (at ? (at.u.diy ? { kind: 'chess', id: at.u.chessId, diy: at.u.diy, foreign: true, items: at.u.items || null, uid: ui.unit } : { kind: 'piece', uid: ui.unit }) : null);
    let detail = null;
    try { detail = shownTarget ? resolveDetail(shownTarget, indexPieces(priv), { priv }) : null; } catch (e) { console.warn('[sandbox] detail', e); }
    const unitId = detail?.unitId;
    const tuple = unitId != null ? snapUnits.get(unitId) : null;
    const loadout = cardLoadout(detail, shownTarget);
    const liveOf = unitId != null && runner ? () => { const e = runner?.unitStats?.(unitId); return e ? { ...e, src: 'battle' } : null; } : null;
    drawCardRange(detail, priv, tuple, liveOf, loadout, shownTarget);
    // the battle bar's hold controls: the own operator clicked in battle (its board entry), changed live
    const barEntry = runner && ui.target?.kind === 'unit' && Number.isInteger(ui.target.uid) ? board.find((b) => b.uid === ui.target.uid) : null;
    render(barEntry ? html`<${HoldControls} name=${nameOf(recordOf(barEntry))} hold=${{ cast: barEntry.cast || null, infSp: !!barEntry.infSp, infDur: !!barEntry.infDur, infHp: !!barEntry.infHp }}
      onHold=${(patch) => { Object.assign(barEntry, patch); sync(); renderUi(); }} />` : null, $('bar-unit'));
    renderOverlay(uiHost, {
      bonds: list, layersDisabled: onBoss(template), bondOpen: ui.bondOpen, priv, offBonds: st?.offIds || new Set(), detail: ui.target ? detail : null,
      // (the card hides while a piece is dragged and while the direction wheel is open: it comes back at the new tile)
      drawer: at && !facing && !dragging ? drawerModel(at) : null, drawerOn: at ? drawerOn(at.u) : null, unitDetail: at && !facing && !dragging ? detail : null,
      plates: at && !facing && !dragging ? { view, uid: ui.unit, ...(at.area === 'board' ? { row: at.u.row, col: at.u.col } : { row: GEO.HAND_ROW, col: at.idx }),
        retreat: at.area === 'board', name: nameOf(recordOf(at.u)) } : null,
      snapHp: tuple ? { hp: tuple[3], max: tuple[4] } : null,
      live: liveOf, loadout,
      picker: ui.picker,
      settings: ui.settings,
      // (hidden while a unit's card is open — also while it is only hidden for a drag or the wheel: no flicker)
      meter: meterShown() && ui.unit == null ? meter || { title: 'no battle yet', rows: [], other: [], byBond: [], totals: { dmg: 0, heal: 0, taken: 0, stacks: 0 } } : null,
      meterTab: ui.meterTab,
      on: {
        meterTab: (k) => { ui.meterTab = k; renderUi(); },
        closeMeter: () => { $('meter').checked = false; renderUi(); },
        openBond: (id) => { ui.bondOpen = ui.bondOpen === id ? null : id; renderUi(); },
        closeBond: () => { ui.bondOpen = null; renderUi(); },
        member: (id, items, _standInFor, diy) => { ui.target = { kind: 'chess', id, items: items || null, ...(diy ? { diy, foreign: true } : null) }; renderUi(); },
        closeDetail: () => { ui.target = null; renderUi(); },
        pick: (e) => { const p = ui.picker; ui.picker = null; renderUi(); p?.onPick?.(e.pick); },
        closePicker: () => { ui.picker = null; renderUi(); },
        closeSettings: () => { ui.settings = false; renderUi(); },
        retreat: () => retreatUnit(ui.unit),
        remove: () => removeUnit(ui.unit),
      },
    });
  };
  const openPicker = (p) => { ui.picker = p; renderUi(); };

  // ---- the unit drawer (sandbox-ui.js UnitDrawer) and the plates on its piece ------------------------------------
  let dragging = false;
  const m = data.get('assets');
  const formLabel = (c) => (c?.isGolden ? 'Elite' : 'Normal');
  /** What the drawer shows of entry `u` (at `area`): sandbox-ui.js UnitDrawer's `d`. */
  const drawerModel = ({ area, u }) => {
    const rec = recordOf(u);
    const c = data.lookup('chess', u.chessId);
    let skill, module, forms;
    if (u.diy) {
      // a 自选 pick: the slot records composed with it (screens/diy.js DiyPickerView: no 默认 badges, 不装备 first)
      const ch = diyChoices(u);
      const slot = diySlot(u.chessId, dd);
      const pk = { charId: u.diy.charId, skillIndex: u.diy.skillIndex, uniEquipId: u.diy.uniEquipId };
      const base = slot ? diyRecord(slot.baseId, pk, { data: dd }) : null;
      const golden = slot ? diyRecord(slot.baseId, pk, { elite: true, data: dd }) : null;
      const opts = (base ? chessOptions(base, golden).skillOptions : []).map((x) => ({ ...x, isDefault: false }));
      skill = { chess: base, golden, options: ch?.proto ? opts.filter((x) => x.index === u.skillIndex) : opts, on: u.skillIndex, locked: !!ch?.proto };
      const lockedMod = ch?.locked?.uniEquipId ?? null;
      module = {
        golden, locked: !!ch?.proto, on: u.diy.uniEquipId ?? MODULE_NONE, empty: 'This pick carries no module.',
        options: ch?.proto ? [{ id: lockedMod ?? MODULE_NONE, rec: ch.modules.find((x) => x.uniEquipId === lockedMod)?.rec ?? null }]
          : [{ id: MODULE_NONE, rec: null }, ...(ch?.modules || []).map((x) => ({ id: x.uniEquipId, rec: x.rec }))],
        note: ch?.proto ? 'A prototype pick fights with its fixed skill and module (the Custom Squad rule).' : 'Custom Squad picks offer the elite form\'s modules, Integrated Strategies ones left out (the Custom Squad rule).',
      };
      forms = (diyTiers.get(u.diy.charId) || [c?.tier]).flatMap((t) => [0, 1].map((e) => ({ key: `${t}:${e}`, label: `T${t} ${e ? 'Elite' : 'Normal'}`,
        level: e ? 'elite' : 'normal', on: c?.tier === t && !!c?.isGolden === !!e, disabled: false })));
    } else {
      const { base, golden } = formsOf(u);
      const o = chessOptions(base, golden);
      skill = { chess: base, golden, options: o.skillOptions, on: u.skillIndex, locked: false };
      module = { golden, options: o.moduleOptions, on: u.module ?? o.defaultModule, locked: false, empty: 'This operator has no modules.',
        note: golden && !c?.isGolden ? 'Only the elite form wears a module: switch the form to Elite to fight with it.' : null };
      forms = [{ key: '0', label: 'Normal', level: 'normal', on: !c?.isGolden, disabled: false }, { key: '1', label: 'Elite', level: 'elite', on: !!c?.isGolden, disabled: !golden }];
    }
    const sk = skillsOf(u, rec).list.find((x) => x.index === u.skillIndex) || rec?.skill || null;
    return {
      m, uid: ui.unit, key: entryKey(u), rec, charId: rec?.charId, outfit: u.skin || null, name: nameOf(rec), tab: ui.tab, form: c?.isGolden ? 'elite' : 'normal',
      sub: `T${c?.tier ?? '?'} · ${formLabel(c)}${u.diy ? ' · Custom Squad pick' : ''}`,
      where: area === 'board' ? `Board · row ${u.row}, col ${u.col}` : 'On the bench',
      bonds: (rec?.bonds || []).map((id) => ({ id, name: bondName(id), icon: bondIconUrl(m, id) })),
      forms, skill, module, outfits: outfitsOf(rec?.charId),
      items: (u.items || []).map((id) => { const r = data.lookup('items', id); return { id, name: r ? nameOf(r) : id, form: formLabel(r) }; }),
      slots: EQUIP_SLOTS, itemGroups: itemGroupList,
      sp: { value: u.sp, ...skillSpOf(sk) },
      hold: { cast: u.cast || null, infSp: !!u.infSp, infDur: !!u.infDur, infHp: !!u.infHp },
      anchor: { view, ...(area === 'board' ? { row: u.row, col: u.col } : { row: GEO.HAND_ROW, col: bench.indexOf(u) }) },
    };
  };
  /** A form switch: the other record of the same operator (a 自选 pick: another tier's slot), on the same tile when it may stand there. */
  const setForm = (u, key) => {
    let id = null;
    if (u.diy) {
      const [t, e] = String(key).split(':').map(Number);
      const slot = diySlot(slotOfTier[t], dd);
      id = slot ? (e ? slot.goldenId : slot.baseId) : null;
    } else {
      const { base, golden } = formsOf(u);
      id = key === '1' ? golden?.chessId : base?.chessId;
    }
    if (!id || id === u.chessId) return;
    const next = { ...u, chessId: id };
    if (u.diy) fixModule(next);
    const rec = recordOf(next);
    if (!rec) return;
    const at = locate(u.uid);
    if (at?.area === 'board' && !allows(rec, `${u.row},${u.col}`)) { status(`${nameOf(rec)} cannot stand on this tile.`, true); return; }
    Object.assign(u, next);
    if (!skillsOf(u, rec).list.some((x) => x.index === u.skillIndex)) u.skillIndex = rec.skill?.index ?? 0;
    delete u.uid;   // rebuilt as the other form
    ui.unit = uidOf(u);
    changed();
    status(`${nameOf(rec)}: ${formLabel(data.lookup('chess', id))} form.`);
  };
  /** The drawer's handlers for entry `u`. */
  const drawerOn = (u) => ({
    tab: (k) => { ui.tab = k; renderUi(); },
    close: () => { ui.unit = null; renderUi(); },
    form: (key) => setForm(u, key),
    skill: (i) => {
      if (!Number.isInteger(i) || i === u.skillIndex) return;
      u.skillIndex = i;
      if (u.diy) u.diy = { ...u.diy, skillIndex: i };
      rememberSkill(recordOf(u)?.charId, i);
      changed();
      status(`${nameOf(recordOf(u))} now uses S${i + 1}.`);
    },
    module: (id) => {
      if (u.diy) {
        const first = diyChoices(u)?.modules?.[0]?.uniEquipId ?? null;
        u.module = id === (first ?? MODULE_NONE) ? null : id;
      } else {
        const { base, golden } = formsOf(u);
        u.module = id === chessOptions(base, golden).defaultModule ? null : id;
      }
      fixModule(u);
      sync();
      renderUi();
      status(`${nameOf(recordOf(u))}: ${id === MODULE_NONE ? 'no module' : 'module set'}.`);
    },
    outfit: (id) => {
      if ((id || null) === (u.skin || null)) return;
      u.skin = id || null;
      delete u.uid;   // the field view dresses a piece when it builds it: built again in the new look
      ui.unit = uidOf(u);
      changed();
    },
    sp: (v) => { u.sp = v; sync(); renderUi(); },
    hold: (patch) => { Object.assign(u, patch); sync(); renderUi(); },
    addItem: () => openPicker({ kind: 'item', groups: itemGroupList, unitName: nameOf(recordOf(u)), onPick: (r) => equip(u, recordOf(u), r.id) }),
    unequip: (k) => { if (Number.isInteger(k)) { u.items.splice(k, 1); changed(); } },
  });
  /** 撤退: a board unit back to the first free bench slot. */
  const retreatUnit = (uid) => {
    const at = locate(uid);
    if (at?.area !== 'board') return;
    const idx = bench.indexOf(null);
    if (idx < 0) { status('The bench is full: remove someone first.', true); return; }
    board = board.filter((u) => u !== at.u);
    delete at.u.row; delete at.u.col; at.u.dir = 'RIGHT';
    bench[idx] = at.u;
    ui.unit = null;   // the card closes (the user, 2026-11-08)
    try { audio.sfx('back', { volume: 0.5 }); } catch { /* ignore */ }
    changed();
  };
  /** 销毁: the unit leaves the sandbox. */
  const removeUnit = (uid) => {
    const at = locate(uid);
    if (!at) return;
    if (at.area === 'board') board = board.filter((u) => u !== at.u); else bench[at.idx] = null;
    ui.unit = null;
    changed();
    status(`${nameOf(recordOf(at.u))} removed.`);
  };
  // the game's own settings dialog (ui/settings.js): volumes reach the audio manager through settingsStore (above)
  $('settings').onclick = () => { ui.settings = true; renderUi(); };

  // ---- the battle meter: per own unit the sim's counters (unit.stats dmg / heal / taken; a summon counts for its
  // operator) and the stacks it gained. Stacks: Battle.prototype.addLayers is wrapped on this page only — it records what
  // each call added (with its source unit and reason) and changes nothing, so the battle stays bit-identical.
  const SimBattle = await import(genUrl('/sim/Battle.js')).then((m) => m.Battle, () => null);
  let stackLog = [];   // the current battle's gains of the own player: { source: unit|null, reason, bondId, n }
  if (SimBattle?.prototype?.addLayers && !SimBattle.prototype.addLayers.sandboxMeter) {
    const base = SimBattle.prototype.addLayers;
    const wrapped = function (playerId, bondId, n, reason = '', opts = {}) {
      const got = base.call(this, playerId, bondId, n, reason, opts);
      if (got > 0 && playerId === myId) stackLog.push({ source: opts?.source ?? null, reason: String(reason || ''), bondId, n: got });
      return got;
    };
    wrapped.sandboxMeter = true;
    SimBattle.prototype.addLayers = wrapped;
  }
  // the skill hold (sandbox-units.js holdSkill): after every step of a battle on this page, each own operator whose board
  // entry asks for it — forced on / off, infinite SP, infinite duration — and a one-shot 撤退 mid-battle (`retreat`, for
  // proof captures of what a unit's leaving plays). Page-only: the sim is not changed.
  if (SimBattle?.prototype?.step && !SimBattle.prototype.step.sandboxHold) {
    const baseStep = SimBattle.prototype.step;
    const held = function (...a) {
      const r = baseStep.apply(this, a);
      try {
        const leaving = [];
        for (const u of Array.isArray(this.allyUnits) ? this.allyUnits : []) {
          if (u?.kind !== 'op' || u.ownerId !== myId) continue;
          const e = board.find((b) => b.uid === u.uid);
          if (e && (e.cast || e.infSp || e.infDur)) holdSkill(u.skill, e);
          if (e?.infHp && u.alive && u.s && u.hp < u.s.maxHp) u.hp = u.s.maxHp;
          if (e?.retreat) { e.retreat = false; if (u.alive && u.deployed) leaving.push(u); }
        }
        for (const u of leaving) this.retreat(u);
      } catch (err) { console.warn('[sandbox] skill hold', err); }
      return r;
    };
    held.sandboxHold = true;
    SimBattle.prototype.step = held;
  }
  // infinite HP: an own operator whose entry asks for it does not die — its kill is skipped and its HP refilled
  if (SimBattle?.prototype?.kill && !SimBattle.prototype.kill.sandboxHold) {
    const baseKill = SimBattle.prototype.kill;
    const kill = function (unit, killer) {
      if (unit?.kind === 'op' && unit.ownerId === myId && board.find((b) => b.uid === unit.uid)?.infHp && unit.s) { unit.hp = unit.s.maxHp; return; }
      return baseKill.call(this, unit, killer);
    };
    kill.sandboxHold = true;
    SimBattle.prototype.kill = kill;
  }
  const REASON_LABEL = { bond: 'Bond effects', item: 'Items', band: 'Strategy', choice: 'Choices', garrison: 'Traits' };
  ui.meterTab = 'dmg';
  let meter = null;     // the last reading (kept after the battle until the next one starts)
  const readMeter = () => {
    const e = runner?._entries?.get(runner.state?.()?.battleId);
    const battle = e?.battle;
    if (!battle) return meter;
    const rows = new Map();
    const rowOf = (u) => {
      const own = u.kind === 'token' && u.ownerUnit && u.ownerUnit.kind === 'op' ? u.ownerUnit : u;
      const key = `${own.kind}:${own.uid ?? own.id}`;
      let r = rows.get(key);
      if (!r) {
        const entry = own.kind === 'op' ? board.find((b) => uidOf(b) === own.uid) : null;
        const rec = entry ? recordOf(entry) : own.kind === 'op' ? data.lookup('chess', own.defId) : data.lookup('tokens', own.defId);
        r = { key, kind: own.kind === 'token' ? 'token' : 'op', defId: entry ? entry.chessId : own.defId, rec: entry?.diy ? rec : null,
          name: nameOf(rec), dmg: 0, heal: 0, taken: 0, stacks: 0, bonds: {} };
        rows.set(key, r);
      }
      return r;
    };
    for (const u of Array.isArray(battle.allyUnits) ? battle.allyUnits : []) {
      if (!u || u.ownerId !== myId || (u.kind !== 'op' && u.kind !== 'token')) continue;
      const r = rowOf(u);
      r.dmg += Number(u.stats?.dmg) || 0;
      r.heal += Number(u.stats?.heal) || 0;
      r.taken += Number(u.stats?.taken) || 0;
    }
    const other = new Map();
    const byBond = new Map();
    for (const g of stackLog) {
      const src = g.source && (g.source.kind === 'op' || g.source.kind === 'token') && g.source.ownerId === myId ? g.source : null;
      const r = src ? rowOf(src) : (() => {
        const key = `other:${g.reason || 'content'}`;
        if (!other.has(key)) other.set(key, { key, label: REASON_LABEL[g.reason] || g.reason || 'Other effects', stacks: 0, bonds: {} });
        return other.get(key);
      })();
      r.stacks += g.n;
      r.bonds[g.bondId] = (r.bonds[g.bondId] || 0) + g.n;
      byBond.set(g.bondId, (byBond.get(g.bondId) || 0) + g.n);
    }
    const list = [...rows.values()];
    const sum = (k) => list.reduce((s, r) => s + r[k], 0);
    meter = {
      title: `${waveTitle()}${e.done || battle.finished ? ' · over' : ` · ${((battle.tickCount || 0) / 30).toFixed(1)} s`}`,
      rows: list, other: [...other.values()], byBond: [...byBond].sort((a, b) => b[1] - a[1]).map(([bondId, n]) => ({ bondId, n })),
      totals: { dmg: sum('dmg'), heal: sum('heal'), taken: sum('taken'), stacks: [...byBond.values()].reduce((s, n) => s + n, 0) },
      noGains: battle.flags?.layerGainsEnabled === false ? 'This field gains no stacks in battle (the official rule for boss fields).' : null,
    };
    return meter;
  };
  const meterShown = () => $('meter').checked;
  const opGroups = operatorGroups(pool, bondIds);
  $('op-browse').onclick = () => openPicker({ kind: 'op', groups: opGroups, onPick: (p) => {
    $('op-search').value = p.label;
    $('op-search').oninput();
    status(`${p.name} picked: choose its form, then "Add to bench".`);
  } });
  // a click on a piece / unit opens its card (an own 自选 piece as its pick); on the ground closes it
  const onPieceClick = (e) => {
    if (!e) return;
    if (e.unitId != null || e.unit) ui.target = { kind: 'unit', unit: e.unit || null, unitId: e.unitId, uid: e.uid };
    else if (Number.isInteger(e.uid) && !runner && locate(e.uid)) { ui.unit = e.uid; ui.target = null; ui.bondOpen = null; }
    else return;
    try { audio.sfx('click', { volume: 0.4 }); } catch { /* ignore */ }
    renderUi();
  };

  /** Where entry `id` (a uid) is: { area: 'board', i, u } | { area: 'hand', idx, u } | null. */
  const locate = (id) => {
    const i = board.findIndex((u) => u.uid === id);
    if (i >= 0) return { area: 'board', i, u: board[i] };
    const idx = bench.findIndex((u) => u && u.uid === id);
    return idx >= 0 ? { area: 'hand', idx, u: bench[idx] } : null;
  };
  const occupant = (t) => (t.area === 'hand' ? bench[t.idx] : board.find((u) => u.row === t.row && u.col === t.col)) || null;
  let facing = null;   // the open direction step: { uid, target, prevDir }
  // the field view asks this while dragging (legal tiles are highlighted) and before a drop: a board tile of the right
  // class, free or holding someone who could stand where the dragged one came from; any bench slot
  const canPlace = (id, target) => {
    if (runner || facing) return false;
    const src = locate(id);
    if (!src || !target) return false;
    const rec = recordOf(src.u);
    if (target.area === 'hand') {
      if (!Number.isInteger(target.idx) || target.idx < 0 || target.idx >= BENCH) return false;
      const occ = bench[target.idx];
      return !occ || src.area === 'hand' || allows(recordOf(occ), `${src.u.row},${src.u.col}`);
    }
    if (target.area !== 'board' || !rec || !allows(rec, `${target.row},${target.col}`)) return false;
    const occ = occupant(target);
    if (!occ || occ === src.u) return true;
    return src.area === 'hand' || allows(recordOf(occ), `${src.u.row},${src.u.col}`);
  };
  /** Apply a legal drop: move, or swap with the occupant. */
  const move = (id, target) => {
    const src = locate(id);
    if (!src) return;
    const occ = occupant(target);
    if (occ === src.u) return;
    const take = (loc) => { if (loc.area === 'board') board = board.filter((u) => u !== loc.u); else bench[loc.idx] = null; };
    const put = (u, t) => {
      if (t.area === 'hand') { delete u.row; delete u.col; u.dir = 'RIGHT'; bench[t.idx] = u; }
      else { u.row = t.row; u.col = t.col; board.push(u); }
    };
    const from = src.area === 'board' ? { area: 'board', row: src.u.row, col: src.u.col } : { area: 'hand', idx: src.idx };
    take(src);
    if (occ) take(locate(occ.uid));
    put(src.u, target);
    if (occ) put(occ, from);
  };
  const bgm = (combat) => { try { audio.playBgm(combat ? `combat:${combatTrackFor(template.spec.round) ? 1 : 0}` : 'prep'); } catch { /* ignore */ } };
  const prep = () => {
    if (runner) { try { runner.dispose(); } catch { /* ignore */ } runner = null; }
    paused = false;
    view.setFrozen?.(false);
    renderControls();
    battleField = null;
    $('cam-row').hidden = true;
    if (ui.target?.kind === 'unit') { ui.target = null; renderUi(); }
    if (live) { live = null; renderBonds(); }
    view.setLocalFeed({ on: false });
    view.setPrep(prepState(), { editable: true, canPlace });
    view.setCamera('prep', { rect: { ...template.spec.rect }, side: 'L', instant: true });
    $('fight').disabled = false;
    setFightButton();
    bgm(false);
  };
  // ---- pause and frame step: the runner's clock stands still, the view holds its newest frame --------------------------
  let paused = false;
  const inBattle = () => !!runner && !!runner.state?.() && !runner.state().done;
  const battleTick = () => runner?._entries?.get(runner.state?.()?.battleId)?.battle?.tickCount ?? null;
  const renderControls = () => {
    $('pause').disabled = !inBattle();
    $('pause').textContent = paused ? 'Resume' : 'Pause';
    $('step1').disabled = $('step10').disabled = !inBattle() || !paused;
    const tick = runner ? battleTick() : null;
    $('tick').textContent = tick != null ? `Battle time ${(tick / 30).toFixed(2)} s · tick ${tick}${paused ? ' · paused' : ''}` : '';
  };
  const setPause = (on) => {
    paused = !!on && inBattle();
    if (runner) runner.setPaused(paused);
    view.setFrozen?.(paused);
    renderControls();
  };
  // ---- the boss field's camera (the match's ‹ › pill, battle/observe.js layerCamera): own half / whole field / partner's
  let battleField = null;
  let camLayer = 'ALL';
  const setCamLayer = (k, move = true) => {
    camLayer = k;
    if (move && battleField && onBoss(template)) view.setCamera('boss', layerCamera(battleField, k, 'L'));
    $('cam-row').hidden = !(runner && battleField && onBoss(template));
    for (const [id, key] of [['cam-L', 'L'], ['cam-ALL', 'ALL'], ['cam-R', 'R']]) $(id).setAttribute('aria-pressed', String(camLayer === key));
  };
  $('cam-L').onclick = () => setCamLayer('L');
  $('cam-ALL').onclick = () => setCamLayer('ALL');
  $('cam-R').onclick = () => setCamLayer('R');
  const stepFrames = (n) => { if (paused && runner?.stepPaused?.(n)) renderControls(); };
  $('pause').onclick = () => setPause(!paused);
  $('step1').onclick = () => stepFrames(1);
  $('step10').onclick = () => stepFrames(10);
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName || '') || !inBattle()) return;
    if (e.code === 'Space') { e.preventDefault(); setPause(!paused); } else if (e.key === '.') stepFrames(1); else if (e.key === '>') stepFrames(10);
  });
  const changed = () => { sync(); refreshPicker(); prep(); renderBonds(); status(summary()); };

  // ---- the direction step (the match's wheel, ui/facingWheel.js): after a legal drop on a board tile ---------------
  const wheelHost = document.body.appendChild(document.createElement('div'));
  const closeWheel = () => { facing = null; sb.facing = null; render(null, wheelHost); };
  const openFacing = (uid, target) => {
    const src = locate(uid);
    if (!src) return;
    const rec = recordOf(src.u);
    facing = { uid, target: { area: 'board', row: target.row, col: target.col }, prevDir: src.u.dir || 'RIGHT' };
    sb.facing = facing;
    showRange(view, null, 0, 0, null, SEL_RANGE); // the wheel draws its own
    holdPiece(view, uid, { row: target.row, col: target.col });
    audio.sfx('pick', { volume: 0.5 });
    const grid = previewGrid({ getChess: () => rec }, { kind: 'chess', id: src.u.chessId });
    render(html`<${FacingWheel} key=${`${uid}:${target.row},${target.col}`} view=${view} row=${target.row} col=${target.col}
      grid=${grid} name=${nameOf(rec)} onPreview=${(dir) => setPieceDir(view, uid, dir || facing?.prevDir || 'RIGHT')}
      onCommit=${commitFacing} onCancel=${cancelFacing} />`, wheelHost);
  };
  function commitFacing(dir) {
    const f = facing;
    if (!f) return;
    closeWheel();
    const src = locate(f.uid);
    if (src) {
      const occ = occupant(f.target);
      if (occ !== src.u) move(f.uid, f.target);
      src.u.dir = DIRS.includes(dir) ? dir : f.prevDir;
    }
    holdPiece(view, f.uid, null);
    changed();
  }
  function cancelFacing() {
    const f = facing;
    if (!f) return;
    closeWheel();
    setPieceDir(view, f.uid, f.prevDir);
    holdPiece(view, f.uid, null);
    audio.sfx('back', { volume: 0.5 });
    prep();
    renderUi();
  }

  $('op-add').onclick = () => {
    const p = pick();
    if (!p) return;
    const idx = bench.indexOf(null);
    if (idx < 0) return;
    const has = (i) => Number.isInteger(i) && p.skills.some((s, k) => (s.index ?? k) === i);
    const remembered = skillMemory[p.charId];
    const def = current.chess ? p.rec.skill?.index : defaultPick(p.charId, p.chessId, dd).skillIndex;
    const skillIndex = p.locked ? p.locked.skillIndex : has(remembered) ? remembered : has(def) ? def : (p.skills[0]?.index ?? 0);
    const u = { chessId: p.chessId, ...(current.chess ? null : { diy: { charId: p.charId, skillIndex, uniEquipId: null } }), skillIndex, dir: 'RIGHT',
      skin: null, items: [], module: null, sp: null };
    fixModule(u);
    bench[idx] = u;
    ui.unit = uidOf(u);
    changed();
    status(`${nameOf(p.rec)} is on the bench: drag it onto a highlighted tile. Its setup is open on the right.`);
  };
  // ---- core bond presets: every operator of a core bond at once (the pool's chess carrying it; Custom Squad picks are
  // not added) — free board tiles first, melee operators before ranged ones so they keep the melee tiles, ranged ones on
  // ranged tiles while there are any; the rest on the bench. An operator already on the board or the bench is skipped.
  const membersOf = (bondId) => data.list('chess').filter((c) => c && c.visible && !c.isGolden && !c.isDiy && c.charId && c.bonds?.includes(bondId))
    .sort((a, b) => Number(a.position !== 'MELEE') - Number(b.position !== 'MELEE') || a.tier - b.tier || nameOf(a).localeCompare(nameOf(b)));
  const coreBonds = bondIds.filter((id) => data.lookup('bonds', id)?.isCore);
  $('bond-preset').replaceChildren(...coreBonds.map((id) => new Option(`${bondName(id)} · ${membersOf(id).length} operators`, id)));
  $('bond-add').disabled = !coreBonds.length;
  const addBond = (bondId, elite = false) => {
    const baseOf = (u) => data.lookup('chess', u.chessId)?.baseId || u.chessId;
    const have = new Set([...board, ...bench.filter(Boolean)].filter((u) => !u.diy).map(baseOf));
    const tileOrder = [...tiles.keys()].map((k) => k.split(',').map(Number)).sort((a, b) => a[1] - b[1] || a[0] - b[0]).map(([r, c]) => `${r},${c}`);
    const taken = new Set(board.map((u) => `${u.row},${u.col}`));
    let onBoard = 0, onBench = 0, left = 0;
    for (const c of membersOf(bondId)) {
      if (have.has(c.chessId)) continue;
      const rec = (elite && c.goldenId && data.lookup('chess', c.goldenId)) || c;
      const skills = rec.skills?.length ? rec.skills : [rec.skill].filter(Boolean);
      const remembered = skillMemory[rec.charId];
      const skillIndex = skills.some((s, i) => (s.index ?? i) === remembered) ? remembered : (skills[0]?.index ?? 0);
      const u = { chessId: rec.chessId, skillIndex, dir: 'RIGHT', skin: null, items: [], module: null, sp: null };
      const fits = tileOrder.filter((k) => !taken.has(k) && allows(rec, k));
      const key = (rec.position !== 'MELEE' && fits.find((k) => tiles.get(k) === 'ranged')) || fits[0];
      if (key) { [u.row, u.col] = key.split(',').map(Number); taken.add(key); board.push(u); onBoard++; continue; }
      const idx = bench.indexOf(null);
      if (idx >= 0) { bench[idx] = u; onBench++; } else left++;
    }
    changed();
    const n = onBoard + onBench;
    status(n ? `${bondName(bondId)}: ${onBoard} on the board${onBench ? `, ${onBench} on the bench` : ''}${left ? ` (${left} did not fit: the bench is full)` : ''}.`
      : left ? `${bondName(bondId)}: no room left (board and bench are full).` : `${bondName(bondId)}: everyone is already placed.`);
    return { onBoard, onBench, left };
  };
  $('bond-add').onclick = () => addBond($('bond-preset').value, $('bond-form').value === '1');
  sb.addBond = addBond;
  sb.ui = ui;
  sb.click = onPieceClick;
  sb.open = (uid) => onPieceClick({ uid });
  sb.speed = () => speed;
  sb.camLayer = (k) => setCamLayer(k);
  sb.boardUids = () => board.map((u) => uidOf(u));
  sb.meter = () => readMeter();
  $('meter').onchange = () => renderUi();

  // a drop: a legal board drop opens the direction step (the view already checked canPlace), a bench one moves; off the
  // field, a board piece returns to the bench and a bench piece is removed
  const onDrop = (e) => {
    if (runner || facing) return;
    // the open card follows its unit: dropped on the board it comes back there (after the direction wheel), back on the
    // bench or off the field it closes
    if (ui.unit === e.uid && (e.target?.area === 'outside' || (e.target?.area === 'hand' && canPlace(e.uid, e.target)))) ui.unit = null;
    // a drop on its own tile turns it in place: a new deployment (the user, 2026-11-08) — the card closes, the wheel opens
    if (ui.unit === e.uid && e.target?.area === 'board') {
      const src = locate(e.uid);
      if (src?.area === 'board' && src.u.row === e.target.row && src.u.col === e.target.col) ui.unit = null;
    }
    if (e.target?.area === 'outside') {
      const src = locate(e.uid);
      if (src?.area === 'board') {
        const idx = bench.indexOf(null);
        board = board.filter((u) => u !== src.u);
        if (idx >= 0) { delete src.u.row; delete src.u.col; src.u.dir = 'RIGHT'; bench[idx] = src.u; }
      } else if (src?.area === 'hand') bench[src.idx] = null;
      changed();
      return;
    }
    if (!canPlace(e.uid, e.target)) { prep(); return; }
    if (e.target.area === 'board') { openFacing(e.uid, e.target); return; }
    move(e.uid, e.target);
    changed();
  };
  view.on('pieceDrop', onDrop);
  view.on('pieceClick', onPieceClick);
  view.on('tileClick', () => { if (ui.target || ui.unit != null) { ui.target = null; ui.unit = null; renderUi(); } });
  // the plates hide while a piece is dragged (the match's underframe does)
  view.on('pieceDragStart', () => { dragging = true; renderUi(); });
  view.on('pieceDragEnd', () => { dragging = false; renderUi(); });
  sb.drop = onDrop;   // (tests: the drop the view would emit)
  sb.canPlace = canPlace;
  $('clear').onclick = () => { board = []; bench.fill(null); changed(); };
  /** Another wave of this map, in place (the board, the bench and the stacks stay; between the normal and the boss field,
   *  the units standing where the other field has no tile for them go back to the bench, or off it when it is full). */
  const setWave = (id) => {
    if (facing) return;
    const was = fieldOf(template);
    ({ waveId, preset, template, wave } = waveOf(id));
    let benched = 0;
    if (fieldOf(template) !== was) {
      tiles = deployMap(stage, { field: fieldOf(template) });
      catalogue = catalogueOf(template);
      fillRoutes();
      for (const u of board.filter((x) => !allows(recordOf(x), `${x.row},${x.col}`))) {
        board = board.filter((x) => x !== u);
        const idx = bench.indexOf(null);
        if (idx >= 0) { delete u.row; delete u.col; u.dir = 'RIGHT'; bench[idx] = u; }
        benched++;
      }
    }
    sb.benched = benched;
    $('enemies').value = waveId;
    $('preset-name').value = preset ? preset.name : '';
    if (waveId === W.EMPTY) $('wave-edit').open = true;
    gains = null;
    setBankable(false);
    fillVariants();
    sync();
    renderWave();
    prep();
    renderBonds();
  };
  $('enemies').onchange = () => {
    setWave($('enemies').value);
    status(`${waveTitle()} loaded.${sb.benched ? ` ${sb.benched} unit${sb.benched === 1 ? '' : 's'} had no tile on this field: back to the bench.` : ''}${onBoss(template) ? ' Boss fields gain no stacks in battle (the official rule).' : ''}`);
  };
  // the variant picker: the enemy types this round can draw (official EN names, data/i18n factions), then the type's
  // entries (its special enemy; "Random" = the official weighted draw); "Official pick" keeps the captured round
  const variantName = (type) => data.get('factions')?.types?.[type]?.name || type;
  const enemyName = (key) => nameOf(data.lookup('enemies', key)) || key;
  function fillVariants() {
    const list = variantsOf(template, !preset && waveId !== W.EMPTY);
    const cap = list.length ? V.capturedVariant(variantKit.waves, variantKit.gd, template.spec.round, template.spec.spawns) : null;
    $('variant').replaceChildren(new Option(cap ? `Official pick (${variantName(cap.type)})` : 'Official pick', V.OFFICIAL), ...list.map((v) => new Option(variantName(v.type), v.type)));
    const v = wave.pick ? list.find((x) => x.type === wave.pick.type) : null;
    $('variant').value = v ? v.type : V.OFFICIAL;
    $('variant').disabled = !list.length;
    $('variant-entry').replaceChildren(new Option(v ? `Random (${enemyName(wave.pick.key)})` : 'Random', ''), ...(v ? v.entries.map((e) => new Option(enemyName(e.key), e.key)) : []));
    $('variant-entry').value = v && v.entries.some((e) => e.key === variant.entry) ? variant.entry : '';
    $('variant-entry').disabled = !v;
  }
  fillVariants();
  const pickVariant = (type, entry) => {
    if (facing) return;
    variant = { type: type || V.OFFICIAL, entry: type ? entry || '' : '' };
    setWave(waveId);
    status(wave.pick ? `${waveTitle()} · ${variantName(wave.pick.type)}: ${enemyName(wave.pick.key)} (${wave.spawns.length} spawn groups).` : `${waveTitle()}: the captured enemies.`);
  };
  $('variant').onchange = () => pickVariant($('variant').value, '');
  $('variant-entry').onchange = () => pickVariant($('variant').value, $('variant-entry').value);
  // another map: the same round there (an empty wave stays empty; a preset of this map falls back to the round); units
  // standing on a tile the new map does not offer to them are dropped when it loads
  // the game version: a reload in that version (the map and the waves are the version's own; units it has no record of
  // are reported by the status line, leftOutReason)
  const curSeason = season ? season.id : DEFAULT_VERSION;
  $('season').replaceChildren(...VERSIONS.map((v) => Object.assign(document.createElement('button'), {
    type: 'button', textContent: t(v.label), title: v.id, onclick: async () => {
      if (v.id === curSeason) return;
      sync();
      const p = new URLSearchParams(location.search);
      // the same operators in the other version: piece ids are per version (chess_char_2_15_b is Arene in Season 1,
      // Akkord in Season 2), so each board unit is matched by its operator (charId) and form; one the version does not
      // have is left out and named by the status line after the reload. A Custom Squad pick keeps its slot (checked there).
      const raw = await fetch(genUrl(`/data/${v.dir}chess.json`)).then((r) => (r.ok ? r.json() : null), () => null);
      const list = raw ? (Array.isArray(raw) ? raw : Object.values(raw.chess || raw)) : null;
      if (list) {
        const { kept, gone } = matchUnitsByOperator(board, list, (u) => (u.diy ? null : recordOf(u)));
        if (kept.length) p.set('units', unitsParam(kept)); else p.delete('units');
        try { sessionStorage.setItem(SWITCH_KEY, JSON.stringify({ season: v.id, names: gone.map((u) => nameOf(recordOf(u))) })); } catch { /* private mode */ }
      }
      if (v.id === DEFAULT_VERSION) p.delete('season'); else p.set('season', v.id);
      p.delete('map');
      p.delete('enemies');
      location.search = p.toString();
    },
  })));
  for (const b of $('season').children) b.setAttribute('aria-pressed', String(b.title === curSeason));
  $('map').onchange = () => {
    if ($('enemies').value.startsWith(W.PRESET_PREFIX)) $('enemies').replaceChildren(new Option('', W.DEFAULT_WAVE));
    sync();
    location.reload();
  };
  $('speed').onclick = (e) => {
    const b = e.target.closest?.('button[data-speed]');
    if (!b) return;
    speed = Number(b.dataset.speed) || 2;
    renderSpeed();
    sync();
    if (runner?.setSpeed?.(speed)) localFeed(speed);
    skPanel.musicRefresh?.();
  };
  $('impostors').onchange = () => { sync(); view.setSettings(settings()); };
  // the frame rate and what the crowd rules do (render/crowd.js impostors, render/vfx/system.js crowd budget), each second
  setInterval(() => {
    const st = view.stats?.();
    if (!st) return;
    const fx = st.officialFx;
    $('perf').textContent = `${Math.round(st.fps)} fps · ${st.units} units · impostors ${st.impostor ? `every ${st.impostor} frames` : 'off'}`
      + (fx ? ` · effects ${fx.effects}, particles ${fx.particles}${fx.crowded ? `, crowd budget on (${fx.merged} merged)` : ''}` : '');
  }, 1000);
  $('legacy').onchange = () => { sync(); view.setSettings(settings()); };
  // Sakiko's notes: her official projectile prefabs or our fallback (render/fx/notes.js) — from the next note launched
  $('note-ours').onchange = () => { sync(); view.setSettings(settings()); };

  /** Start the battle — `at` (a tick): already at that moment, paused there (Go to / &at=, see the header). */
  const fight = async ({ at = null, lead = 30, stopWhen = null } = {}) => {
    if (facing) return;
    if (!(Number.isInteger(at) && at > 0)) at = null;
    if (!board.length) { status(bench.some(Boolean) ? 'Drag an operator from the bench onto the board first.' : 'Add at least one operator first.', true); return; }
    if (!wave.spawns.length) { status('The wave is empty: add an enemy under "Edit wave" first.', true); $('wave-edit').open = true; return; }
    if (runner) { try { runner.dispose(); } catch { /* ignore */ } }
    const spec = JSON.parse(JSON.stringify(template.spec));
    spec.battleId = `sandbox.${Date.now()}`;
    spec.routes = JSON.parse(JSON.stringify(wave.routes));
    // a variant wave: its template and the template's enemy overrides (the version's own round template)
    if (wave.pick) { spec.waveId = wave.waveId ?? spec.waveId; spec.enemyOverrides = JSON.parse(JSON.stringify(wave.overrides ?? {})); }
    // (a boss field's spawns keep their owner: the partner's half has its own; added ones are ours)
    const owners = new Set(spec.players.map((p) => p.playerId));
    spec.spawns = wave.spawns.map((s) => ({ ...JSON.parse(JSON.stringify(s)), ownerPlayerId: owners.has(s.ownerPlayerId) ? s.ownerPlayerId : myId }));
    // a boss field has no time limit (the leader's pool decides); a normal one ends a minute after the last spawn
    spec.timeLimit = onBoss(template) ? template.spec.timeLimit : W.waveTimeLimit(wave);
    // (fork) the Steam Knight slice: the flag and its panel values ride in the spec's flags (sim content/steamKnight.js)
    const skCfg = skPanel.cfg();
    if (skCfg) { spec.flags = { ...(spec.flags || {}), steamKnight: skCfg }; view.preloadSteamKnightFx?.(); }
    const me = spec.players[0];
    skinByUid.clear();
    for (const u of board) if (u.skin) skinByUid.set(uidOf(u), u.skin);
    // (sandbox-units.js: the module as the match sends it, the starting SP as the sim's carryState)
    me.units = board.map((u) => battleUnit(u, uidOf(u), { golden: !!data.lookup('chess', u.chessId)?.isGolden }));
    // (fork) &tokens: the placed summon pieces, owned by the board unit they name
    for (const [i, t] of parseTokens(q.get('tokens')).entries()) {
      const owner = board[t.owner];
      if (owner) me.units.push({ uid: 900000 + i, kind: 'token', tokenId: t.tokenId, ownerUid: uidOf(owner), row: t.row, col: t.col, dir: t.dir });
    }
    ui.unit = null;
    // the match's PlayerBattleInput.bonds (bondSnapshot); without the rules every bond is inactive
    const st = bondState();
    if (st) me.bonds = BM.bondSnapshot(st.bonds);
    else for (const b of Object.values(me.bonds || {})) { b.count = 0; b.active = false; b.tier = 0; b.layers = 0; }
    gains = null;
    live = null;
    setBankable(false);
    sb.lastResult = null;
    stackLog = [];
    meter = null;
    me.playerEffects = [];
    // (another version: the battles run on its data and bounds, like a room of that version — runner.js loadSim)
    let knightId = null;
    // (flow v2 A2) his entrance music: the `entrance` fx gives `touchdownIn` (battle s to his feet on the ground), so the
    // touchdown's game time is known; the music starts so the track's beat drop (the music panel's) is heard when the
    // screen's render clock reaches it — silence first when the run-up is shorter than the wait, else part-way in. The
    // clock's rate (the speed; 0 while paused) is watched until the touchdown: a change re-times the music once, with a
    // short fade (paused: it fades out and is timed again on Resume). Later leaps leave it alone (A2.5).
    clearInterval(skDrop?.timer);
    skDrop = null;   // { G: game s of the touchdown, rate: the speed it was timed at, timed, timer }
    // the battle's speed as the sandbox sets it (0 while paused): not the render clock's own rate, which wobbles while
    // it eases toward the sim and re-timed the music every few tenths of a second
    const skRate = () => (paused ? 0 : speed);
    const skTime = () => {
      const d = skDrop;
      const key = skPanel.bgm();
      if (!d || !key) { if (d) clearInterval(d.timer); skDrop = null; return; }
      const now = view.debug?.interp?.renderT;
      const rate = skRate();
      d.rate = rate;
      if (!(rate > 0)) { audio.stopTimedBgm({ fade: 0.25, back: false }); d.timed = false; return; }
      const inS = (d.G - (Number.isFinite(now) ? now : d.gt)) / rate;
      if (inS <= 0) { clearInterval(d.timer); skDrop = null; return; }
      audio.playBgmTimed(key, { dropAt: skPanel.drop(), inS, fade: d.timed ? 0.25 : 0.8 });
      d.timed = true;
    };
    const skWatch = () => {
      const d = skDrop;
      if (!d) return;
      const now = view.debug?.interp?.renderT;
      if (Number.isFinite(now) && now >= d.G) { clearInterval(d.timer); skDrop = null; return; }   // landed: no more re-timing
      if (skRate() !== d.rate) { skTime(); return; }
      // the drift check (the user, 2026-11-28: "Add the correction"): the picture can fall behind the music while the page
      // stalls (a headless run froze about 2 s in the airstrike, the drop came 0.17–0.35 s early), so once, about 1 s
      // before his touchdown, the music is re-timed (short fade) when it is more than 0.1 s off the screen's clock
      const rate = d.rate;
      if (d.corrected || !(rate > 0) || !Number.isFinite(now)) return;
      const left = (d.G - now) / rate;
      if (left > 1.0) return;
      d.corrected = true;
      const p = audio.bgmPosition?.();
      if (!p || p.key !== skPanel.bgm() || left < 0.3) return;
      const drift = p.t - (skPanel.drop() - left);
      sb.skMusicDrift = +drift.toFixed(3);   // (dev hook: what the check found; + = the music was ahead)
      if (Math.abs(drift) > 0.1) skTime();
    };
    if (skPanel.bgm()) audio.armBgm(skPanel.bgm());   // decoded now and kept, so the entrance starts on time
    knightMusic = () => {
      if (!runner || knightId == null) return;
      if (skDrop) { skTime(); return; }   // a new pick before his touchdown: timed to it as well
      if (skPanel.bgm()) audio.playBgm(skPanel.bgm()); else bgm(true);
    };
    runner = createBattleRunner({ net, store: null, ...(seasonSim ? { loadSim: () => loadBrowserSim(seasonSim) } : null) });
    runner.on('field', (field) => {
      localFeed(field.speed);   // client-side combat, as the match screen runs it
      view.enterBattle(field);
      view.setCamera(onBoss(template) ? 'boss' : 'normal', { rect: field.rect, side: 'L', instant: true });
      audio.setFieldUnits(field.units);
      tlField(field);
      battleField = field;
      setCamLayer('ALL', false);
      // (Go to: a field shown mid-battle — its spawn events went with the catch-up, its units are in the field meta)
      const sk = Array.isArray(field?.units) ? field.units.find((u) => u?.defId === 'enemy_1533_stmkgt') : null;
      if (sk && knightId == null) { knightId = sk.id; if (skPanel.bgm()) audio.playBgm(skPanel.bgm()); }
    });
    runner.on('snap', (snap) => {
      view.pushSnapshot(snap);
      tlSnap(snap);
      if (Array.isArray(snap?.units)) snapUnits = new Map(snap.units.filter(Array.isArray).map((t) => [t[0], t]));
      if (ui.target && ui.target.kind === 'unit') renderUi();
    });
    // the own player's in-battle stacks (Battle.addLayers), banked by "Bank stacks"
    runner.on('result', (r) => {
      sb.lastResult = r?.result ?? null;
      const g = r?.result?.perPlayer?.[myId]?.layerGains;
      gains = g && Object.keys(g).length ? { ...g } : null;
      setBankable(true);
      renderBonds();
    });
    runner.on('ev', (ev) => {
      view.pushEvents(ev); audio.handleBattleEvents(ev?.ev);
      tlEv(ev);
      // the Steam Knight slice: his music while he is on the field (the panel's pick), the round's own once he is gone
      for (const e of Array.isArray(ev?.ev) ? ev.ev : []) {
        if (e?.[0] === 'fx' && e[1] === 'steamKnight' && e[4]?.kind === 'entrance' && Number.isFinite(e[4].touchdownIn)) {
          // his entrance (above): the music timed to his touchdown
          knightId = e[4].id;
          if (skPanel.bgm()) {
            clearInterval(skDrop?.timer);
            const gt = Number(ev.gt) || 0;
            skDrop = { G: gt + e[4].touchdownIn, gt, rate: null, timed: false, timer: setInterval(skWatch, 100) };
            skTime();
          }
        } else if (e?.[0] === 'spawn' && e[1]?.defId === 'enemy_1533_stmkgt') {
          // the spawn of an entrance comes at his landing, the music already on; without one (the old flow) it starts now
          const timed = knightId === e[1].id;
          knightId = e[1].id;
          if (!timed && skPanel.bgm()) audio.playBgm(skPanel.bgm());
        } else if (e?.[0] === 'die' && knightId != null && e[1] === knightId) {
          knightId = null;
          clearInterval(skDrop?.timer);
          skDrop = null;
          audio.playSteamKnight?.('die');
          if (skPanel.bgm()) bgm(true);
        }
      }
    });
    sb.runner = runner;
    paused = false;
    view.setFrozen?.(false);
    battleOver = false;
    setFightButton();
    $('fight').disabled = true;   // (until the battle has started)
    status(at != null ? `Running ahead to ${(at / 30).toFixed(2)} s…` : 'Fighting…');
    audio.sfx('battleStart');
    bgm(true);
    // Go to: the runner's clock stands still at `at` (half a tick past it: targetTick's floor lands on it), so its silent
    // catch-up stops there and the view gets the field paused on that tick
    // — LEAD ticks short of it; the last LEAD are frame-stepped on screen (runner.stepPaused, one a frame), because the
    // frozen view's units and effects only move with battle time: a field shown frozen kept its units invisible until
    // Resume. The lead-in also draws what starts in that last second.
    // (`lead`: a longer lead-in, `stopWhen`: it ends early — a marker found to the tick, jumpTo)
    const land = at != null ? Math.max(1, at - Math.max(30, Math.round(lead) || 0)) : null;
    if (at != null) { runner.setPaused(true); paused = true; view.setFrozen?.(true); }
    tlSetup(spec);
    tl.snapTick = null;
    try {
      await runner.onStart({ ...template, spec, battleId: spec.battleId, elapsed: land != null ? (land + 0.5) / 30 : 0, authoritative: true, watch: false, done: false, speed });
      const mine = runner;
      if (at != null) await stepTo(mine, at, stopWhen);
      if (at != null && sb.runner === mine) {
        renderControls();
        const st = runner.state?.();
        const now = battleTick() ?? at;
        status(st?.done ? `The battle ended before ${(at / 30).toFixed(2)} s.` : `At ${(now / 30).toFixed(2)} s (tick ${now}), paused: Resume plays on.`, !!st?.done);
      }
    } catch (e) { status(`The battle did not start: ${e?.message || e}`, true); }
    $('fight').disabled = false;
  };
  // ---- Jump to (the user, 2026-11-28): the row — a moment in seconds or ticks, back / ahead from the moment on screen,
  // "Start here next time" (the only writer of &at=) — and the timeline: click or drag to jump, markers of the units the
  // "Markers" list ticks (the knight's moves, operators' skills, summons appearing), gathered from the runs of this setup
  const TPS = 30;
  const UNIT_KEY = 'sb.jumpUnit';
  const OFF_KEY = 'sb.markOff';
  let jtUnit = (() => { try { return localStorage.getItem(UNIT_KEY) === 't' ? 't' : 's'; } catch { return 's'; } })();
  const secText = (tick) => String(+(tick / TPS).toFixed(2));
  const tickText = (tick) => (jtUnit === 't' ? String(tick) : secText(tick));
  const bothText = (tick) => `${(tick / TPS).toFixed(2)} s · tick ${tick}`;
  const escHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  /** The box's text as a tick, in the chosen unit; "t1245" is always a tick and "41.5s" always seconds. */
  const parseBox = (s) => {
    const txt = String(s ?? '').trim();
    if (jtUnit === 's' || /^t/i.test(txt) || /s$/i.test(txt)) return parseAt(txt);
    const m = /^(\d+)$/.exec(txt);
    return m && Number(m[1]) > 0 ? Number(m[1]) : null;
  };
  // back / ahead: 5 s and 1 s, or 10 and 1 ticks
  const REL = { s: [[-150, '« 5 s'], [-30, '‹ 1 s'], [30, '1 s ›'], [150, '5 s »']], t: [[-10, '« 10'], [-1, '‹ 1'], [1, '1 ›'], [10, '10 »']] };
  const renderJump = () => {
    for (const b of $('goto-unit').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.unit === jtUnit));
    $('goto').placeholder = jtUnit === 't' ? 'e.g. 885' : 'e.g. 29.5';
    REL[jtUnit].forEach(([d, label], i) => {
      const b = $('goto-rel').children[i];
      b.textContent = label;
      b.title = `${d < 0 ? 'Back' : 'Ahead'} ${jtUnit === 't' ? `${Math.abs(d)} tick${Math.abs(d) > 1 ? 's' : ''}` : `${Math.abs(d) / TPS} s`} from the moment on screen`;
    });
    $('goto-pinned').hidden = goAt == null;
    if (goAt != null) $('goto-pinned-at').textContent = jtUnit === 't' ? `tick ${goAt}` : `${secText(goAt)} s`;
  };
  /** The paused battle on screen, one tick a frame up to `target` (each step's events carry their exact tick); it stops
   *  early once `stopWhen()` is true. */
  const stepTo = async (mine, target, stopWhen) => {
    for (let i = 0; i < 1200 && sb.runner === mine && paused && !mine.state?.()?.done && (battleTick() ?? 0) < target; i++) {
      if (stopWhen?.()) break;
      mine.stepPaused?.(1);
      renderControls();
      await new Promise((r) => setTimeout(r, 33));
    }
  };
  let jumping = false;
  let jumpNext = null;   // a jump asked for while one runs: the newest goes next
  /** Show the battle at `tick`, paused: a step of the battle on screen when it is up to 240 ticks ahead, else the same battle
   *  again from its settings (fight's `at`). `o.lead` / `o.stopWhen`: the last `lead` ticks one a frame, ending early when
   *  stopWhen() — a marker still to be found to the tick (jumpToMark). */
  const jumpTo = async (tick, o = {}) => {
    tick = Math.max(1, Math.round(Number(tick)));
    if (!Number.isFinite(tick)) return false;
    if (jumping) { jumpNext = [tick, o]; return true; }
    jumping = true;
    try { await jumpOnce(tick, o); } finally { jumping = false; }
    if (jumpNext != null) { const [t, n] = jumpNext; jumpNext = null; return jumpTo(t, n); }
    return true;
  };
  const jumpOnce = async (tick, { lead = 0, stopWhen = null } = {}) => {
    $('goto').value = tickText(tick);
    const cur = runner && inBattle() ? battleTick() : null;
    if (cur != null && tick === cur) { if (!paused) setPause(true); return; }
    if (cur != null && tick > cur && tick - cur <= 240) {
      if (!paused) setPause(true);
      const mine = runner;
      const fast = tick - Math.max(0, lead) - cur;
      if (fast > 0) {
        mine.stepPaused?.(fast);
        // (a Worker host steps asynchronously, a frame's share at a time: the runner's clock already stands there)
        for (let i = 0; i < 200 && inBattle() && (battleTick() ?? 0) < cur + fast; i++) await new Promise((r) => setTimeout(r, 25));
      }
      await stepTo(mine, tick, stopWhen);
      renderControls();
      status(`At ${bothText(battleTick() ?? tick)}, paused: Resume plays on.`);
      return;
    }
    await fight({ at: tick, lead, stopWhen });
  };
  /** A marker: straight there when its tick is exact; else to the end of its window, the window one tick a frame, stopping
   *  on the tick the event comes (that run's events make the marker exact: tlMark). */
  const jumpToMark = (m) => {
    if (m.lo >= m.tick) return jumpTo(m.tick);
    return jumpTo(m.tick, { lead: m.tick - m.lo + 2, stopWhen: () => m.lo >= m.tick && (battleTick() ?? 0) >= m.tick });
  };
  const goBox = () => {
    const tick = parseBox($('goto').value);
    if (tick == null) { status(jtUnit === 't' ? 'Jump to takes a tick (885: 30 a second).' : 'Jump to takes a battle time in seconds (29.5).', true); return; }
    jumpTo(tick);
  };
  $('goto-go').onclick = goBox;
  $('goto').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); goBox(); } });
  // a click into the box selects its moment, so typing replaces it (the click's mouseup would undo the selection)
  let gotoFocused = false;
  $('goto').addEventListener('focus', (e) => { e.target.select(); gotoFocused = true; });
  $('goto').addEventListener('mouseup', (e) => { if (gotoFocused) { e.preventDefault(); gotoFocused = false; } });
  $('goto-unit').onclick = (e) => {
    const b = e.target.closest?.('button[data-unit]');
    if (!b || b.dataset.unit === jtUnit) return;
    const t = parseBox($('goto').value);
    jtUnit = b.dataset.unit;
    try { localStorage.setItem(UNIT_KEY, jtUnit); } catch { /* private mode */ }
    if (t != null) $('goto').value = tickText(t);
    renderJump();
  };
  $('goto-rel').onclick = (e) => {
    const b = e.target.closest?.('button[data-rel]');
    if (!b) return;
    const base = runner ? battleTick() : parseBox($('goto').value);
    jumpTo((base ?? 0) + REL[jtUnit][[-2, -1, 1, 2].indexOf(Number(b.dataset.rel))][0]);
  };
  $('goto-pin').onclick = () => {
    const t = runner ? battleTick() : parseBox($('goto').value);
    if (!(t > 0)) { status('Start a battle, or type a moment, first.', true); return; }
    goAt = t;
    sync();
    renderJump();
    status(`From now on this page opens at ${bothText(t)} (&at= in the link).`);
  };
  $('goto-unpin').onclick = () => { goAt = null; sync(); renderJump(); status('The page opens at the start again.'); };
  /** sb.goTo('29.5' | 't885'): a jump, whatever the box's unit. */
  const goTo = (s) => { const t = parseAt(s); return t == null ? false : jumpTo(t); };

  // the timeline's markers: units by id (the own operators and summons, the Steam Knight), marks by unit + label + tick;
  // a new setup (the spec without its battleId) starts them again — the same setup replays the same battle
  const KNIGHT = 'enemy_1533_stmkgt';
  // his moves worth a marker, by the kind of his fx (sim content/steamKnight.js; 'airHit': the first missile of a salvo)
  const KNIGHT_MOVES = { landing: 'Lands', arty: 'Artillery', stance: 'Pile charge', dashStart: 'Dash', zanHold: 'Zantetsuken', leapUp: 'Leap', airShot: 'Airstrike', airHit: 'Missiles hit' };
  const tl = { sig: null, units: new Map(), marks: new Map(), seq: 0, snapTick: null, far: 0, whoKeys: '', html: '', ax: '' };
  const allMarks = () => [...tl.marks.values()].flat();
  tl.off = new Set((() => { try { return JSON.parse(localStorage.getItem(OFF_KEY) || '[]'); } catch { return []; } })());
  const tlSetup = (spec) => {
    const sig = JSON.stringify({ ...spec, battleId: null });
    if (sig === tl.sig) return;
    tl.sig = sig;
    tl.units.clear(); tl.marks.clear(); tl.far = 0;
  };
  const tlUnit = (info) => {
    if (!info || info.id == null || tl.units.has(info.id)) return;
    let cat = null, name = null;
    if (info.defId === KNIGHT) { cat = 'knight'; name = 'Steam Knight'; }
    else if (info.ownerId === myId && info.kind === 'op') {
      const e = board.find((b) => uidOf(b) === info.uid);
      cat = 'op'; name = nameOf(e ? recordOf(e) : data.lookup('chess', info.defId));
    } else if (info.ownerId === myId && info.kind === 'token') {
      const own = tl.units.get(info.summonerId);
      cat = 'token'; name = `${nameOf(data.lookup('tokens', info.defId))}${own ? ` (${own.name})` : ''}`;
    }
    if (cat) tl.units.set(info.id, { id: info.id, cat, name, key: `${cat}:${info.defId}` });
  };
  // A batch of events carries the game time of the step that drained it, and a step at 2× / 4× runs several ticks: an
  // event is somewhere in (the previous snapshot's tick, this batch's tick]. A mark keeps that window as lo..tick; windows
  // of the same event from other runs narrow it (their intersection), a run stepped one tick at a time makes it exact.
  const tlMark = (u, label, lo, hi) => {
    const lk = `${u.id}|${label}`;
    let list = tl.marks.get(lk);
    if (!list) tl.marks.set(lk, (list = []));
    const same = list.find((m) => lo <= m.tick && hi >= m.lo);
    if (same) { same.lo = Math.max(same.lo, lo); same.tick = Math.min(same.tick, hi); return; }
    if (list.some((m) => Math.abs(hi - m.tick) < 45)) return;   // a salvo's later missiles, a skill toggled again
    list.push({ id: ++tl.seq, u, label, lo, tick: hi });
  };
  const tlField = (field) => { for (const u of Array.isArray(field?.units) ? field.units : []) tlUnit(u); };
  const tlSnap = (snap) => { const t = Math.round((Number(snap?.gt) || 0) * TPS); tl.snapTick = t; if (t > tl.far) tl.far = t; };
  const tlEv = (ev) => {
    const hi = Math.round((Number(ev?.gt) || 0) * TPS);
    // (no snapshot yet on this field: a window as wide as a fast-forward frame)
    const lo = Math.min(hi, tl.snapTick != null && tl.snapTick < hi ? tl.snapTick + 1 : hi - 16);
    if (hi > tl.far) tl.far = hi;
    for (const e of Array.isArray(ev?.ev) ? ev.ev : []) {
      if (!Array.isArray(e)) continue;
      if (e[0] === 'spawn') {
        tlUnit(e[1]);
        const u = tl.units.get(e[1]?.id);
        if (u?.cat === 'token') tlMark(u, 'appears', lo, hi);
      } else if (e[0] === 'skill' && e[2]) {
        const u = tl.units.get(e[1]);
        if (u && u.cat !== 'knight') tlMark(u, 'skill', lo, hi);
      } else if (e[0] === 'fx' && e[1] === 'steamKnight') {
        const move = KNIGHT_MOVES[e[4]?.kind];
        const u = tl.units.get(e[4]?.id);
        if (move && u) tlMark(u, move, lo, hi);
      }
    }
  };
  const shortName = (n) => (n.length <= 12 ? n : n.split(/[\s(]/)[0]);
  let measureCtx = null;
  const textWidth = (s) => {
    if (!measureCtx) {
      measureCtx = document.createElement('canvas').getContext('2d');
      measureCtx.font = `11px ${getComputedStyle($('tl')).fontFamily || 'sans-serif'}`;
    }
    return measureCtx.measureText(s).width;
  };
  const tlSpan = () => Math.max(60, Math.ceil((Math.max(tl.far, (runner && battleTick()) || 0, goAt ?? 0) / TPS + 5) / 15) * 15);
  const renderWho = () => {
    const byKey = new Map();
    for (const u of tl.units.values()) if (!byKey.has(u.key)) byKey.set(u.key, u);
    const keys = `${[...byKey.keys()].join(',')}|${[...tl.off].join(',')}`;
    if (keys === tl.whoKeys) return;
    tl.whoKeys = keys;
    const all = [...byKey.values()];
    $('tl-who-sum').textContent = all.length ? `${all.filter((u) => !tl.off.has(u.key)).length} of ${all.length} shown` : '(start a battle to fill the list)';
    $('tl-units').innerHTML = [['knight', 'Steam Knight'], ['op', 'Operators'], ['token', 'Summons']].map(([cat, title]) => {
      const list = all.filter((u) => u.cat === cat);
      return list.length ? `<fieldset class="is-${cat}"><legend>${title}</legend>${list.map((u) => `<label><input type="checkbox" data-key="${escHtml(u.key)}"${tl.off.has(u.key) ? '' : ' checked'}><span class="sw"></span>${escHtml(cat === 'knight' ? 'his moves' : u.name)}</label>`).join('')}</fieldset>` : '';
    }).join('');
  };
  $('tl-units').onchange = (e) => {
    const k = e.target?.dataset?.key;
    if (!k) return;
    if (e.target.checked) tl.off.delete(k); else tl.off.add(k);
    try { localStorage.setItem(OFF_KEY, JSON.stringify([...tl.off])); } catch { /* private mode */ }
    renderWho();
  };
  const renderTl = () => {
    const line = $('tl');
    const W = line.clientWidth || 1;
    const span = tlSpan() * TPS;
    const x = (tick) => Math.round((Math.min(span, Math.max(0, tick)) / span) * W * 10) / 10;
    const cur = runner ? battleTick() : null;
    $('tl-done').style.width = `${cur != null ? x(cur) : 0}px`;
    $('tl-head').hidden = cur == null;
    if (cur != null) $('tl-head').style.left = `${x(cur)}px`;
    const step = tlSpan() > 120 ? 30 : 15;
    let ax = '';
    for (let s = 0; s <= tlSpan(); s += step) ax += `<span style="left:${x(s * TPS)}px">${s} s</span>`;
    if (ax !== tl.ax) { tl.ax = ax; $('tl-ax').innerHTML = ax; }
    // LANES label rows, the knight's moves placed first; a marker with no room on any row shows as a bare stem on the
    // lowest (its name in the tooltip); labels measured in the line's font
    const LANES = 4, ROW = 14, TRACK = 64;   // (TRACK: the track's top in the line, sandbox.html .jt__line / .jt__track)
    const busy = Array.from({ length: LANES }, () => []);
    const PRI = { knight: 0, op: 1, token: 2 };
    const placed = allMarks().filter((m) => !tl.off.has(m.u.key)).sort((a, b) => PRI[a.u.cat] - PRI[b.u.cat] || a.tick - b.tick).map((m) => {
      const text = m.u.cat === 'knight' ? m.label : `${shortName(m.u.name)} ${m.label}`;
      const px = x(m.tick);
      const half = textWidth(text) / 2 + 6;
      // a label near either end stays inside the line (its stem still at the moment)
      const shift = Math.max(half - px, 0) - Math.max(px + half - W, 0);
      const lo = px + shift - half, hi = px + shift + half;
      let lane = busy.findIndex((spans) => spans.every(([a, b]) => hi < a || lo > b));
      const dot = lane < 0;
      if (dot) lane = LANES - 1; else busy[lane].push([lo, hi]);
      return { m, text, px, lane, dot, shift: dot ? 0 : shift };
    });
    const html = placed.sort((a, b) => b.lane - a.lane || a.px - b.px).map(({ m, text, px, lane, dot, shift }) => {
      const top = lane * ROW;
      return `<span class="jt__mk is-${m.u.cat}${dot ? ' is-dot' : ''}" data-id="${m.id}" data-tick="${m.tick}" style="left:${px + shift}px;top:${top}px;--stem:${TRACK - top - ROW}px;--off:${-shift}px" title="${escHtml(`${m.u.name}: ${m.label} · ${m.lo >= m.tick ? bothText(m.tick) : `between tick ${m.lo} and ${m.tick} (${(m.lo / TPS).toFixed(2)}–${(m.tick / TPS).toFixed(2)} s): a click finds the tick`} — click to jump there`)}">${dot ? '' : escHtml(text)}</span>`;
    }).join('');
    if (html !== tl.html) { tl.html = html; $('tl-marks').innerHTML = html; }
    renderWho();
  };
  // click or drag on the line: a jump where it is let go (in seconds mode to the tenth of a second)
  const tickAtX = (clientX) => {
    const r = $('tl').getBoundingClientRect();
    const t = Math.min(1, Math.max(0, (clientX - r.left) / (r.width || 1))) * tlSpan() * TPS;
    return Math.max(1, jtUnit === 't' ? Math.round(t) : Math.round(t / 3) * 3);
  };
  const ghost = (clientX) => {
    const g = $('tl-ghost');
    if (clientX == null) { g.hidden = true; return; }
    const t = tickAtX(clientX);
    g.hidden = false;
    // in the line's own CSS px (clientWidth), as the markers and the head are (renderTl): the panel is zoomed
    // (sandbox.html .sb-body `zoom: var(--sb-zoom)`), so the on-screen width getBoundingClientRect gives is zoom × that,
    // and a left set from it drifted right of the mouse by (zoom − 1) × the distance (the user, 2026-11-28: "why is the
    // timeline slider offset from my mouse?")
    g.style.left = `${(t / (tlSpan() * TPS)) * ($('tl').clientWidth || 1)}px`;
    g.dataset.at = jtUnit === 't' ? `tick ${t}` : `${secText(t)} s`;
  };
  let tlDrag = null;
  $('tl').addEventListener('pointerdown', (e) => {
    const mk = e.target.closest?.('.jt__mk');
    if (mk) {
      e.preventDefault();
      const m = allMarks().find((x) => x.id === Number(mk.dataset.id));
      if (m) jumpToMark(m);
      return;
    }
    tlDrag = e.pointerId;
    try { $('tl').setPointerCapture(e.pointerId); } catch { /* ignore */ }
    ghost(e.clientX);
  });
  $('tl').addEventListener('pointermove', (e) => { if (!e.target.closest?.('.jt__mk') || tlDrag != null) ghost(e.clientX); else ghost(null); });
  $('tl').addEventListener('pointerup', (e) => {
    if (tlDrag == null) return;
    tlDrag = null;
    ghost(null);
    jumpTo(tickAtX(e.clientX));
  });
  $('tl').addEventListener('pointercancel', () => { tlDrag = null; ghost(null); });
  $('tl').addEventListener('pointerleave', () => { if (tlDrag == null) ghost(null); });
  const tlLoop = () => { if (!$('bar').hidden) renderTl(); requestAnimationFrame(tlLoop); };
  renderJump();
  requestAnimationFrame(tlLoop);
  // one button: Start combat in prep, Back to prep once a battle runs (or is over)
  let battleOver = false;
  function setFightButton() {
    $('fight').textContent = runner ? 'Back to prep' : 'Start combat';
    $('fight').classList.toggle('is-back', !!runner);
  }
  $('fight').onclick = () => { if (runner) { prep(); status('Back in prep.'); } else fight(); };
  setInterval(() => {
    if (!runner) return;
    const st = runner.state?.();
    if (paused && st?.done) setPause(false);
    renderControls();
    if (meterShown() && runner) { readMeter(); renderUi(); }
    const now = st?.bondLayers?.[myId] || null;
    if (JSON.stringify(now) !== JSON.stringify(live)) { live = now; renderBonds(); }
    if (st?.done && !battleOver) {
      battleOver = true;
      const got = Object.entries(gains || {}).map(([id, n]) => `${bondName(id)} +${n}`).join(', ');
      status(`Battle over.${got ? ` Stacks gained: ${got} — "Bank stacks" keeps them.` : ' No stacks gained.'} "Back to prep" to change the board or fight again.`);
    }
  }, 500);

  /** Add the last battle's stacks the way the settlement does (bondsWithGains: capped), then back to prep — `next`: on
   *  the next round's waves. */
  const bank = (next) => {
    const st = bondState();
    const got = {};
    const after = {};
    if (st && gains) {
      const grown = BM.bondsWithGains(st.bonds, gains);
      for (const [id, b] of Object.entries(grown)) {
        const add = (b.layers || 0) - (st.bonds[id]?.layers || 0);
        if (add > 0) { got[id] = add; after[id] = b.layers; layers[id] = b.layers; }
      }
    }
    roundLog.push({ title: waveTitle(), got, after });
    gains = null;
    live = null;
    const to = next ? nextRound() : null;
    if (to) setWave(to); else { setBankable(false); sync(); prep(); renderBonds(); }
    renderLog();
    const sum = Object.entries(got).map(([id, n]) => `${bondName(id)} +${n}`).join(', ');
    status(`${sum ? `Banked: ${sum}.` : 'No stacks to bank.'}${to ? ` Now on ${waveTitle()}.` : ''}`);
  };
  $('bank').onclick = () => bank(false);
  $('bank-next').onclick = () => bank(true);

  sb.view = view;
  // the board's row / column numbers (sandbox-coords.js): the battle's field, else the round's prep field
  sb.coords = mountBoardCoords(view, () => battleField?.rect ?? template?.spec?.rect ?? null);
  sb.units = () => board.map(({ uid, ...u }) => u);
  // the skill hold of board unit i, changed mid-battle (the step hook reads it every step: holdSkill) — a proof capture turns
  // a skill on, then off, at the moments it records (crew-tools capture.mjs --at)
  sb.hold = (i, o = {}) => {
    const e = board[i];
    if (!e) return false;
    for (const k of ['cast', 'infSp', 'infDur', 'infHp', 'retreat']) if (k in o) e[k] = k === 'cast' ? (o.cast === 'on' || o.cast === 'off' ? o.cast : null) : !!o[k];
    return true;
  };
  sb.bench = () => bench.map((u) => (u ? u.chessId : null));
  sb.wave = () => JSON.parse(JSON.stringify(wave));
  // (tests: the variant picker — the round's variants, the chosen one and the pick the wave spawns)
  sb.variants = () => variantsOf(template, !preset && waveId !== W.EMPTY).map((v) => ({ type: v.type, name: variantName(v.type), entries: v.entries.map((e) => e.key) }));
  sb.variant = () => ({ ...variant, pick: wave.pick ? { type: wave.pick.type, key: wave.pick.key } : null });
  sb.setVariant = pickVariant;
  sb.stageId = mapId;
  sb.benchUids = () => bench.map((u) => (u ? u.uid : null));
  sb.legalTiles = (uid) => [...tiles.keys()].map((k) => k.split(',').map(Number)).filter(([row, col]) => canPlace(uid, { area: 'board', row, col }));
  sb.fight = fight;
  sb.prep = prep;
  sb.bonds = () => bondState()?.bonds ?? null;
  sb.layers = () => ({ ...layers });
  sb.gains = () => (gains ? { ...gains } : null);
  sb.bank = bank;
  sb.setWave = setWave;
  sb.pause = setPause;
  sb.step = stepFrames;
  sb.tick = battleTick;
  sb.goTo = goTo;
  sync();
  renderBonds();
  refreshPicker();
  prep();
  status(leftOut.length ? `Left out of the link: ${leftOut.join('; ')}.` : summary(), leftOut.length > 0);
  if (leftOut.length) console.warn('[sandbox] units left out of the link', leftOut);
  sb.leftOut = leftOut;
  sb.season = () => (season ? season.id : DEFAULT_VERSION);
  sb.ready = true;
  if (goAt != null) await jumpTo(goAt);
  else if (q.get('fight') === '1') await fight();
}

main().catch((e) => { sb.error = String(e?.stack || e); status(String(e?.message || e), true); console.error(e); });
