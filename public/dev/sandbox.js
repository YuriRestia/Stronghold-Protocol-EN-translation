// Sandbox page (dev, fork): put the operators you want on the board and fight one real battle with them — the shared sim
// in the browser (js/battle/runner.js, like the battle perf page) feeding the field view (js/render/app.js). The stage,
// routes and enemy waves come from a captured BattleSpec of one normal round 1–13 (public/dev/sandbox/*.json, see
// sandbox-waves.js), an empty wave filled on the page, or a saved preset; the player's units are replaced by the board
// built here. Made to check how a model draws and fights (attacks, skills, its clips' extents: docs/ASSETS.md `extents`)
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
//        the own pieces on its left half, the partner's captured board on the right) | empty | preset:<name> (default hard-normal-r13) &speed=0.1|1|2|4 (also changed mid-battle: runner.setSpeed)
//        &fight=1 (start the battle on load) &notes=ours (Sakiko's notes drawn by our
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
// started before that last second (a long projectile flight) are not drawn — the catch-up drops the events; units, forms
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
import { deployMap, effectiveStage, indexPieces } from '../js/ui/gameLogic/placement.js';
import { resolveDetail } from '../js/ui/detailPanel.js';
import { layerCamera } from '../js/battle/observe.js';
import { previewGrid, rangeTiles } from '../js/ui/facing.js';
import { FacingWheel, holdPiece, setPieceDir, showRange } from '../js/ui/facingWheel.js';
import { inspectRange } from '../js/screens/game/range.js';
import { SEL_RANGE } from '../js/screens/game/marks.js';
import { rangePreviewStore } from '../js/ui/rangePreview.js';
import { settingsStore } from '../js/ui/settings.js';
import { loadLangIndex, loadLangChain } from '../js/ui/lang.js';
import { audio, installAudio, setOutfitVoiceResolver, setOutfitSfxResolver, combatTrackFor } from '../js/audio.js';
import { bondIconUrl, enemyIconUrl, bandIconUrl, setOutfitPicker } from '../js/ui/assetUrls.js';
import { ruleLabel, riskText } from '../js/ui/lobbyRules.js';
import { setLang, t } from '../../shared/i18n.js';
import { VERSIONS, DEFAULT_VERSION, versionById } from '../../shared/versions.js';
import { officialBoundsOf } from '../../shared/plugins/officialBounds.js';
import { loadBrowserSim } from '../js/battle/simLoader.js';
import { meleeOnHighGround } from '../../shared/highGround.js';
import { BOND_LAYER_CAP, GEO } from '../../shared/constants.js';
import { isOutfitOf, OUTFITS_PREF, cleanOutfits } from '../../shared/outfits.js';
import { diySlotIds, diySlot, diyPool, diyRecord, isPrototypePick, lockedSelection } from '../../shared/diy.js';
import { resolveLoadout } from '../../shared/protocol.js';
import { LOADOUT_PREF, parseStored, parseStoredOps, parseStoredByChar, toStored, charKeyMap } from '../js/ui/loadoutModel.js';
import { SKINS_PREF, parseStoredSkins } from '../js/ui/skins.js';
import { readBackup } from '../js/ui/backupModel.js';
import { loadPref, savePref } from '../js/store.js';
import * as W from './sandbox-waves.js';
import * as V from './sandbox-variants.js';
import { mountSteamKnightPanel } from './sandbox-steamknight.js';
import { mountBoardCoords } from './sandbox-coords.js';
import * as SM from './sandbox-match.js';
import { renderOverlay, operatorGroups, itemGroups } from './sandbox-ui.js';
import { DIRS, EQUIP_SLOTS, parseUnits, parseTokens, unitsParam, battleUnit, skillSpOf, sandboxZoom, leftOutReason, matchUnitsByOperator, holdSkill, parseSpeed, pickAutoPlaceTile } from './sandbox-units.js';
import { MODULE_NONE, chessOptions, pickChoices, defaultPick } from './sandbox-loadout.js';
import { createSandboxInspector } from './sandbox-inspector.js';
import { createRewindTape } from './sandbox-rewind.js';

const $ = (id) => document.getElementById(id);
const PROMO_SHORT = ['E0', 'E1', 'E2', 'E2 60'];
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
  // oneClock: units, clips and effects all step by the render clock's advance (frame stepping's rule), so 0.1× slow
  // motion shows the same poses and effect frames as a step through the same ticks (Dev 129's finding 6)
  sb.view?.setLocalFeed({ on: true, speed, oneClock: true });
  // timed sounds (audio.js _battleRate) follow the battle's playback rate, as the match screen (game.js setBattleView)
  audio.setBattleView?.({
    pos: (id) => {
      const t = snapUnits.get(id);
      return t ? { x: t[1], y: t[2] } : null;
    },
    pan: (x, y) => sb.view?.panAt?.(x, y) ?? 0,
    rate: () => sb.view?.timeScale?.() ?? 1,
  });
  const interp = sb.view?.debug?.interp;
  if (!LOOKAHEAD || !interp) return;
  interp.delay = LOOKAHEAD === 'off' ? 0.034 : Math.max(0.034, LOOKAHEAD / (Number(speed) > 0 ? Number(speed) : 2));
}

/** The skill last picked per operator: { [charId]: skillIndex }. */
const SKILL_KEY = 'sp.dev.sandbox.skills';
/** The active left-panel workbench tab. */
const TAB_KEY = 'sp.dev.sandbox.tab';
const VALID_TABS = new Set(['squad', 'wave', 'replay']);
/** Toggle key for auto-applying saved game loadouts/skins on placed operators. */
const USE_LOADOUT_KEY = 'sp.dev.sandbox.useGameLoadout';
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
const panelResetters = new Set();

/**
 * Floating-panel helper: when floating (`.is-floating`), dragging the grip moves the panel and corner-resizing saves
 * size in localStorage. Dragging a docked panel grip (>4 px) detaches it automatically (`onUndock`), and
 * double-clicking a floating grip (or calling reset) snaps it back into its dock (`onReset`).
 */
function floatPanel(el, grip, key, opts = {}) {
  if (!el) return;
  const { dockable = false, onUndock = null, onReset = null } = opts;
  const handle = grip || el;
  const all = () => loadJson(PANELS_KEY, {});
  const keep = (v) => {
    const a = all();
    if (v) a[key] = v;
    else delete a[key];
    try { localStorage.setItem(PANELS_KEY, JSON.stringify(a)); } catch { /* private mode */ }
  };
  const place = (x, y) => {
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.round(Math.max(0, Math.min(window.innerWidth - Math.min(r.width, window.innerWidth), x)))}px`;
    el.style.top = `${Math.round(Math.max(0, Math.min(window.innerHeight - 40, y)))}px`;
    el.style.right = 'auto';
    el.style.bottom = 'auto';
    el.classList.add('is-placed');
  };
  const reset = () => {
    for (const k of ['left', 'top', 'right', 'bottom', 'width', 'height']) el.style[k] = '';
    el.classList.remove('is-placed');
    keep(null);
    onReset?.();
  };
  const save = () => {
    const r = el.getBoundingClientRect();
    keep({
      x: el.classList.contains('is-placed') ? r.left : null,
      y: el.classList.contains('is-placed') ? r.top : null,
      w: el.style.width ? r.width : null,
      h: el.style.height ? r.height : null,
    });
  };
  panelResetters.add(reset);
  const saved = all()[key];
  if (saved && !dockable) {
    if (saved.w) el.style.width = `${saved.w}px`;
    if (saved.h) el.style.height = `${saved.h}px`;
    if (Number.isFinite(saved.x) && Number.isFinite(saved.y)) place(saved.x, saved.y);
  }
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button, input, select, a')) return;
    const startRect = el.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    let dx = startX - startRect.left;
    let dy = startY - startRect.top;
    let dragged = el.classList.contains('is-floating');
    if (dockable && !dragged && !onUndock) return;
    try { handle.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const move = (ev) => {
      if (!dragged) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
        dragged = true;
        if (dockable && !el.classList.contains('is-floating')) {
          onUndock?.();
          const detached = el.getBoundingClientRect();
          dx = Math.min(detached.width - 24, Math.max(12, ev.clientX - detached.left));
          dy = Math.min(36, Math.max(8, ev.clientY - detached.top));
        }
      }
      place(ev.clientX - dx, ev.clientY - dy);
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      if (dragged) save();
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
    e.preventDefault();
  });
  handle.addEventListener('dblclick', (e) => {
    if (e.target.closest('button, input, select, a')) return;
    reset();
  });
  // a resize with the corner: remembered when it ends (the corner writes width / height)
  let t = 0;
  new ResizeObserver(() => { if (el.style.width || el.style.height) { clearTimeout(t); t = setTimeout(save, 300); } }).observe(el);
  window.addEventListener('resize', () => {
    if (el.classList.contains('is-placed')) {
      const r = el.getBoundingClientRect();
      place(r.left, r.top);
    }
  });
}

let toastTimer = 0;
function showToast(msg, ms = 1500) {
  const el = $('sb-toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, ms);
}

async function main() {
  let rightTab = 'unit';
  let rightDismissed = false;
  let inspectorOpen = false;
  let getRightContext = () => ({ hasUnit: false, hasMeter: false, chip: '' });
  const setFloatUi = (el, btn, on) => {
    if (!el) return;
    el.classList.toggle('is-floating', !!on);
    if (!on) {
      for (const k of ['left', 'top', 'right', 'bottom', 'width', 'height']) el.style[k] = '';
      el.classList.remove('is-placed');
    }
    if (btn) {
      btn.textContent = on ? 'Dock' : 'Float';
      btn.setAttribute('aria-pressed', String(!!on));
    }
  };
  const syncStudioLayout = () => {
    const panelEl = $('panel');
    const rightEl = $('right-dock');
    const { hasUnit, chip } = getRightContext();
    if (rightTab === 'inspector' && !inspectorOpen && hasUnit) rightTab = 'unit';
    const hasRightAny = hasUnit || inspectorOpen;
    const showRight = !rightDismissed && ((rightTab === 'unit' && hasUnit) || (rightTab === 'inspector' && inspectorOpen));
    if (rightEl) rightEl.hidden = !showRight;
    $('right-tab-unit')?.setAttribute('aria-selected', String(rightTab === 'unit'));
    $('right-tab-insp')?.setAttribute('aria-selected', String(rightTab === 'inspector'));
    if ($('sb-right-unit')) $('sb-right-unit').hidden = rightTab !== 'unit';
    if ($('sb-inspector-host')) $('sb-inspector-host').hidden = rightTab !== 'inspector';
    if ($('right-chip')) $('right-chip').textContent = rightTab === 'inspector' ? 'Inspector' : chip;
    const leftCollapsed = !!panelEl?.classList.contains('is-collapsed');
    if ($('panel-restore')) $('panel-restore').hidden = !leftCollapsed;
    if ($('right-restore')) {
      const rightRecoverable = (rightTab === 'unit' && hasUnit) || (rightTab === 'inspector' && inspectorOpen);
      $('right-restore').hidden = showRight || !rightDismissed || !rightRecoverable;
    }
    const hudHidden = document.body.classList.contains('sb-hud-hidden');
    const leftFloating = !!panelEl?.classList.contains('is-floating');
    const rightFloating = !!rightEl?.classList.contains('is-floating');
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--sb-left-w', (hudHidden || leftCollapsed || leftFloating) ? '0px' : 'calc(336px * var(--sb-zoom))');
    rootStyle.setProperty('--sb-right-w', (hudHidden || !showRight || rightFloating) ? '0px' : 'calc(372px * var(--sb-zoom))');
  };

  floatPanel($('panel'), $('panel')?.querySelector('.sb-grip'), 'setup', {
    dockable: true,
    onUndock: () => { setFloatUi($('panel'), $('panel-float'), true); syncStudioLayout(); },
    onReset: () => { setFloatUi($('panel'), $('panel-float'), false); syncStudioLayout(); },
  });
  floatPanel($('right-dock'), $('right-dock')?.querySelector('.sb-grip'), 'right', {
    dockable: true,
    onUndock: () => { setFloatUi($('right-dock'), $('right-float'), true); syncStudioLayout(); },
    onReset: () => { setFloatUi($('right-dock'), $('right-float'), false); syncStudioLayout(); },
  });
  floatPanel($('bar'), $('bar')?.querySelector('.sb-grip'), 'bar', {
    dockable: true,
    onUndock: () => { setFloatUi($('bar'), $('bar-float'), true); },
    onReset: () => { setFloatUi($('bar'), $('bar-float'), false); },
  });
  fitZoom();
  window.addEventListener('resize', fitZoom);

  $('panel-float').onclick = () => {
    const on = !$('panel').classList.contains('is-floating');
    if (on && $('panel').classList.contains('is-collapsed')) {
      $('panel').classList.remove('is-collapsed');
      $('collapse').textContent = 'Hide';
      $('collapse').setAttribute('aria-expanded', 'true');
    }
    setFloatUi($('panel'), $('panel-float'), on);
    syncStudioLayout();
  };
  $('collapse').onclick = () => {
    const c = $('panel').classList.toggle('is-collapsed');
    if (c) {
      $('panel').style.height = '';
      setFloatUi($('panel'), $('panel-float'), false);
    }
    $('collapse').textContent = c ? 'Show' : 'Hide';
    $('collapse').setAttribute('aria-expanded', String(!c));
    syncStudioLayout();
  };
  $('panel-restore').onclick = () => {
    $('panel').classList.remove('is-collapsed');
    $('collapse').textContent = 'Hide';
    $('collapse').setAttribute('aria-expanded', 'true');
    syncStudioLayout();
  };
  $('right-float').onclick = () => {
    const on = !$('right-dock').classList.contains('is-floating');
    setFloatUi($('right-dock'), $('right-float'), on);
    syncStudioLayout();
  };
  $('right-close').onclick = () => {
    if (rightTab === 'inspector' && inspectorOpen) {
      inspector?.toggle?.();
      return;
    }
    rightDismissed = true;
    syncStudioLayout();
  };
  $('right-restore').onclick = () => {
    rightDismissed = false;
    syncStudioLayout();
  };
  $('bar-float').onclick = () => {
    const on = !$('bar').classList.contains('is-floating');
    setFloatUi($('bar'), $('bar-float'), on);
  };
  const setKeysMenuOpen = (open) => {
    const pop = $('keys-popover');
    if (!pop) return;
    pop.hidden = !open;
    $('keys-menu-btn')?.setAttribute('aria-pressed', String(!!open));
    if (open) setViewMenuOpen(false);
  };
  const setViewMenuOpen = (open) => {
    const pop = $('view-popover');
    if (!pop) return;
    pop.hidden = !open;
    $('view-menu-btn')?.setAttribute('aria-pressed', String(!!open));
    if (open && $('keys-popover')) {
      $('keys-popover').hidden = true;
      $('keys-menu-btn')?.setAttribute('aria-pressed', 'false');
    }
  };
  $('view-menu-btn').onclick = (e) => {
    e.stopPropagation();
    setViewMenuOpen($('view-popover').hidden);
  };
  $('view-popover-close').onclick = () => setViewMenuOpen(false);
  if ($('keys-menu-btn')) {
    $('keys-menu-btn').onclick = (e) => {
      e.stopPropagation();
      setKeysMenuOpen($('keys-popover')?.hidden ?? false);
    };
  }
  if ($('keys-popover-close')) $('keys-popover-close').onclick = () => setKeysMenuOpen(false);
  document.addEventListener('pointerdown', (e) => {
    const pop = $('view-popover');
    if (pop && !pop.hidden && !pop.contains(e.target) && e.target !== $('view-menu-btn')) setViewMenuOpen(false);
    const kpop = $('keys-popover');
    if (kpop && !kpop.hidden && !kpop.contains(e.target) && e.target !== $('keys-menu-btn')) setKeysMenuOpen(false);
  });
  syncStudioLayout();

  let onReplayTabOpen = null;
  let activeTab = 'squad';
  const setTab = (tabId, persist = true) => {
    const next = VALID_TABS.has(tabId) ? tabId : 'squad';
    activeTab = next;
    for (const btn of document.querySelectorAll('#panel [data-sb-tab]')) {
      const on = btn.dataset.sbTab === next;
      btn.setAttribute('aria-selected', String(on));
    }
    for (const pane of document.querySelectorAll('#panel [data-sb-pane]')) {
      pane.hidden = pane.dataset.sbPane !== next;
    }
    if (next === 'replay') onReplayTabOpen?.();
    if (persist) {
      try { localStorage.setItem(TAB_KEY, next); } catch { /* ignore */ }
    }
    return next;
  };
  for (const btn of document.querySelectorAll('#panel [data-sb-tab]')) {
    btn.onclick = () => setTab(btn.dataset.sbTab);
  }
  try {
    const savedTab = localStorage.getItem(TAB_KEY);
    if (savedTab && VALID_TABS.has(savedTab)) setTab(savedTab, false);
    else setTab('squad', false);
  } catch {
    setTab('squad', false);
  }
  sb.setTab = setTab;
  sb.tab = () => activeTab;
  let refreshBadges = () => {};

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
  // (the maps of the game version in effect: captured maps first, then remaining battle stages for Live Wave Generator)
  const capMaps = W.mapsOf(allRounds, (data.list('stages') || []).map((s) => s.id)).filter((id) => data.lookup('stages', id));
  const extraMaps = (data.list('stages') || [])
    .map((s) => s?.id)
    .filter((id) => id && !capMaps.includes(id) && !/escaped/.test(id) && data.lookup('stages', id));
  const maps = [...capMaps, ...extraMaps];
  const presetOf = (id) => (String(id || '').startsWith(W.PRESET_PREFIX) ? presets.find((p) => W.PRESET_PREFIX + p.name === id) : null);
  const want = q.get('enemies') || W.DEFAULT_WAVE;
  const mapId = [q.get('map'), presetOf(want)?.stageId ?? (presetOf(want) ? W.LEGACY_STAGE : null), W.DEFAULT_MAP].find((m) => m && maps.includes(m)) || maps[0];
  const mapName = (id) => nameOf(data.lookup('stages', id)) || id;
  $('map').replaceChildren(...maps.map((id) => new Option(mapName(id), id)));
  $('map').value = mapId;
  const rounds = allRounds.filter((s) => s.stageId === mapId);
  const templates = new Map(await Promise.all(rounds.map(async (s) => [s.name, await fetch(s.url).then((r) => (r.ok ? r.json() : null), () => null)])));
  // presets are drawn on one map (their routes are its own); one saved before maps existed is of LEGACY_STAGE
  const DUMMY_WAVE = '__dummy__';
  const mapPresets = () => presets.filter((p) => (p.stageId || W.LEGACY_STAGE) === mapId);
  const fillWaveSelect = () => {
    const liveOpts = [...templates.entries()].filter(([k]) => k.startsWith('live:') || k.startsWith('replay:'))
      .map(([k, tpl]) => new Option(tpl?.title || k, k));
    $('enemies').replaceChildren(
      ...rounds.filter((s) => templates.get(s.name)).map((s) => new Option(W.waveTitle(s), s.name)),
      ...liveOpts,
      new Option('Empty wave (add enemies below)', W.EMPTY),
      new Option('Quick Dummy (punching bag)', DUMMY_WAVE),
      ...mapPresets().map((p) => new Option(`Preset: ${p.name}`, W.PRESET_PREFIX + p.name)),
    );
  };
  fillWaveSelect();
  // the wave variants (sandbox-variants.js) + real-match spec/boss/risk kits
  const VARIANT_FILES = ['config', 'chess', 'tokens', 'items', 'enemies', 'stages', 'bonds', 'backups', 'garrisons', 'effects', 'bands', 'waves', 'bosses', 'choices', 'factions'];
  const [variantKit, simExtras] = await Promise.all([
    Promise.all([import(genUrl('/match/waves.js')), import(genUrl('/match/gamedata.js')), import(genUrl('/sim/rng.js'))])
      .then(([waves, { GameData }, rng]) => {
        const raw = seasonSim ? seasonSim.data : Object.fromEntries(VARIANT_FILES.map((n) => [n, data.getRaw(n)]));
        const modeId = [...templates.values()].find(Boolean)?.spec?.modeId || 'mode_multi_hard';
        return { waves, rng, GameData, raw, gd: new GameData(raw, modeId) };
      })
      .catch((e) => { console.warn('[sandbox] no wave variants: rounds keep their captured enemies', e); return null; }),
    Promise.all([import(genUrl('/sim/spec.js')), import(genUrl('/sim/bossRisk.js')), import(genUrl('/match/finalAssault.js'))])
      .then(([specMod, bossRiskMod, faMod]) => ({
        buildBattleSpec: specMod.buildBattleSpec,
        bossRiskConfig: bossRiskMod.bossRiskConfig,
        initialRiskView: bossRiskMod.initialRiskView,
        bossPoolHp: faMod.bossPoolHp,
      }))
      .catch((e) => { console.warn('[sandbox] real-match spec helpers failed to load', e); return null; }),
  ]);
  // Ensure every playable stage (including maps without captured index entries) has at least one fallback live template
  if (![...templates.values()].some(Boolean) && variantKit) {
    const defLive = W.generateLiveWave(variantKit.waves, variantKit.gd, variantKit.rng.createRng(12345), {
      modeId: q.get('mode') || 'mode_multi_abyss', round: Number(q.get('round')) || 5, kind: q.get('kind') || 'normal', stageId: mapId,
    });
    const key = `live:${defLive.modeId}:r${defLive.round}:${defLive.kind}:12345`;
    templates.set(key, defLive);
    fillWaveSelect();
  }
  const intRange = (v, lo, hi, fb) => {
    if (v == null || v === '') return fb;
    const n = Math.trunc(Number(v));
    return Number.isFinite(n) && n >= lo && n <= hi ? n : fb;
  };
  const rmState = {
    modeId: q.get('mode') || 'mode_multi_abyss',
    round: intRange(q.get('round'), 1, 16, 5),
    kind: W.WAVE_KINDS.has(q.get('kind')) ? q.get('kind') : 'normal',
    seed: (Number(q.get('seed')) >>> 0) || 12345,
    bossId: q.get('boss') || 'boss_1',
    defPotential: intRange(q.get('dpot'), 1, 6, SM.SANDBOX_POTENTIAL_DEFAULT),
    defCultivate: intRange(q.get('dcult'), 0, 3, SM.SANDBOX_CULTIVATE_DEFAULT),
    bandId: q.get('band') || '',
    bandProgressCfg: { current: 0, total: 0, roundCurrent: 0, roundTotal: 0 },
    oneForAll: q.get('ofa') === '1',
    playerEffects: [],
    manualDeviceOverrides: {},
    rules: SM.normalizeRules({}),
    morphPlus: q.get('morph') === '1',
    bossAlive: intRange(q.get('alive'), 1, 8, 4),
    bossLp: intRange(q.get('lp'), 1, 999, 40),
    bossPatriotSkipped: false,
    uniteHelperCount: 2,
    uniteFeverCarry: 0,
    leftHelperBoard: [],
    partnerBoard: [],
    editBoardTarget: 'main',
    leakedEnemies: [],
    grandAlliance: q.get('ga') === '1',
    grandAllianceRelay: 1,
    bossPartnerOn: false,
    replay: null,
  };
  const liveGameData = (modeId = rmState.modeId, rules = rmState.rules) => {
    if (!variantKit) return null;
    const baseRaw = variantKit.raw;
    const patched = SM.rulesChangeData(rules) ? { ...baseRaw, ...SM.ruleDataPatch(baseRaw, rules) } : baseRaw;
    return new variantKit.GameData(patched, modeId);
  };
  /** The chosen variant (&variant=<enemy type>, &lead=<its entry's enemy key>; '' = the captured round's own pick). */
  let variant = { type: q.get('variant') || V.OFFICIAL, entry: q.get('lead') || '' };
  /** The variants the captured round `template` can draw (none for a preset, unite, or without the generator). */
  const variantsOf = (template, isRound) => (isRound && template?.kind !== 'unite' && variantKit ? V.variantList(variantKit.waves, variantKit.gd, template.spec.round) : []);
  const firstRound = templates.get(W.DEFAULT_WAVE) ? W.DEFAULT_WAVE : (rounds.find((s) => templates.get(s.name))?.name || [...templates.keys()][0]);
  const onBoss = (t) => W.BOSS_KINDS.has(t?.kind);
  const onUnite = (t) => t?.kind === 'unite';
  const camKindOf = (kind) => (W.BOSS_KINDS.has(kind) ? 'boss' : kind === 'unite' ? 'unite' : 'normal');
  const rectOf = (t) => (t?.spec?.rect && Number.isFinite(t.spec.rect.c1)
    ? { ...t.spec.rect }
    : onUnite(t)
      ? { ...GEO.UNITE_RECT }
      : onBoss(t)
        ? { ...GEO.BOSS_RECT }
        : { ...GEO.NORMAL_RECT });
  const catalogueOf = (t) => {
    const base = [...templates.values(), ...(t ? [t] : [])].filter((x) => x && onBoss(x) === onBoss(t) && (x.kind === 'unite') === (t?.kind === 'unite'));
    const list = W.routeCatalogue(base, t.spec.stageId);
    if (list.length) return list;
    return (t?.spec?.routes || []).map((route, i) => ({ route, gate: route.start || [0, 0], index: i }));
  };
  const modeIdForFoes = templates.get(firstRound)?.spec?.modeId;
  const foes = W.enemyPool(data.list('enemies'), modeIdForFoes);
  const findDummyEnemy = () => {
    const ground = foes.filter((e) => !e.isFlyEnemy && e.rank !== 'BOSS');
    for (const key of ['enemy_1006_shield_3', 'enemy_1006_shield_2', 'enemy_1006_shield', 'enemy_1007_slime']) {
      const hit = ground.find((e) => e.key === key);
      if (hit) return hit;
    }
    return ground.sort((a, b) => (Number(b.stats?.maxHp) || 0) - (Number(a.stats?.maxHp) || 0))[0] || foes[0] || null;
  };
  const buildDummyWave = (baseName, tpl) => {
    const w = W.emptyWave(baseName, tpl);
    const cat = catalogueOf(tpl);
    const entry = cat.find((e) => e.route?.motion !== 'FLY') || cat[0];
    const enemy = findDummyEnemy();
    const ownerId = tpl.spec.players?.[0]?.playerId ?? null;
    if (entry && enemy) {
      W.addSpawn(w, {
        enemy,
        entry,
        time: 1,
        count: 1,
        interval: 0,
        hpMul: 50,
        atkMul: 0.1,
        ownerPlayerId: ownerId,
      });
    }
    return w;
  };
  /** The wave `id` names on this map (a round, the empty wave, quick dummy, or a preset; else the default round) and its template; a
   *  round in the chosen variant when it can draw it (`wave.pick`: the match's pick it spawns). */
  const waveOf = (id) => {
    const preset = mapPresets().find((p) => W.PRESET_PREFIX + p.name === id) || null;
    const waveId = templates.get(id) || id === W.EMPTY || id === DUMMY_WAVE || preset ? id : firstRound;
    const baseName = preset && templates.get(preset.base) ? preset.base : templates.get(waveId) ? waveId : firstRound;
    const template = templates.get(baseName);
    if (!template) throw new Error('The enemy waves failed to load.');
    let wave = preset
      ? JSON.parse(JSON.stringify({ ...preset, base: baseName }))
      : waveId === DUMMY_WAVE
        ? buildDummyWave(baseName, template)
        : waveId === W.EMPTY
          ? W.emptyWave(baseName, template)
          : W.waveOfTemplate(baseName, template);
    const v = variant.type ? variantsOf(template, !preset && waveId !== W.EMPTY && waveId !== DUMMY_WAVE).find((x) => x.type === variant.type) : null;
    if (v) {
      const s = template.spec;
      // the official weighted draw with a seed of the capture and the type, so the same choice gives the same wave again
      const rng = variantKit.rng.createRng(variantKit.rng.deriveSeed(s.seed >>> 0, `sandbox:variant:${v.type}`));
      const built = V.variantWave(variantKit.waves, variantKit.gd, rng, {
        round: s.round, kind: template.kind, type: v.type, entryKey: v.entries.some((e) => e.key === variant.entry) ? variant.entry : null,
        bossId: s.bossId ?? null, solo: (s.players || []).length === 1,
      });
      wave = { base: baseName, routes: built.routes, spawns: built.spawns, timeLimit: W.BOSS_KINDS.has(template.kind) ? s.timeLimit : built.timeLimit, waveId: built.templateId, overrides: built.overrides, pick: built.pick };
    } else if (template.live && template.pick) {
      wave.pick = template.pick;
    }
    return { waveId, preset, template, wave };
  };
  // (another wave of this map swaps these in place: setWave below — the stage, routes and enemy pool stay the map's)
  let { waveId, preset, template, wave } = waveOf(want);
  $('enemies').value = waveId;
  if (preset) $('preset-name').value = preset.name;
  if (waveId === W.EMPTY) { $('wave-edit').open = true; setTab('wave', false); }
  // the battle speed: 0.1× / 0.25× / 0.5× / 1× / 2× / 4×, also while a battle runs (runner.setSpeed: the pace changes, the battle does not)
  let speed = parseSpeed(q.get('speed'), 2);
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
  const noteOurs = q.get('notes') === 'ours';
  // (fork) the Steam Knight slice: its flag and panel values (sandbox-steamknight.js); off, the battle is the vanilla one
  const skPanel = mountSteamKnightPanel($('sk-panel'), q, () => sync(), () => knightMusic?.(), { audio, speed: () => speed, float: floatPanel });
  let knightMusic = null;   // set by a running battle: his music again (a new pick)
  let skDrop = null;        // a running battle's entrance music timing, until his touchdown (fight(): skTime / skWatch)
  if (skPanel.cfg()) $('sk-box').open = true;

  const activeDevOverrides = () => SM.mergedDeviceOverrides(rmState.manualDeviceOverrides, rmState.playerEffects, data.getRaw('effects'));
  let baseStage = data.lookup('stages', template.spec.stageId);
  let stage = effectiveStage(baseStage, { deviceOverrides: activeDevOverrides() });
  // the deploy field of a wave: the normal/unite board, or the own (left) half of the boss field (Final Assault / Hidden Core)
  const fieldOf = (t) => (onBoss(t) ? 'bossL' : 'normal');
  let tiles = deployMap(stage, { field: fieldOf(template), deviceOverrides: activeDevOverrides() });   // 'r,c' (board) → 'melee' | 'ranged'
  let myId = template.spec.players?.[0]?.playerId ?? 'sandbox';

  // the wave editor
  // (the routes of the waves fought on the same field: the boss field's routes are not the normal one's)
  let catalogue = catalogueOf(template);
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
    const assetM = data.get('assets');
    $('wave-count').textContent = String(wave.spawns.length);
    $('wave-list').replaceChildren(...wave.spawns.map((s) => {
      const e = data.lookup('enemies', s.enemyKey);
      const li = document.createElement('li');
      const thumbUrl = enemyIconUrl(assetM, s.enemyKey);
      const img = document.createElement('img');
      img.className = 'sb-en-thumb';
      img.alt = '';
      if (thumbUrl) img.src = thumbUrl;
      const info = document.createElement('span');
      const b = document.createElement('b');
      const sm = document.createElement('small');
      b.textContent = `${s.count > 1 ? `${s.count}× ` : ''}${e?.name || s.enemyKey}`;
      const r = wave.routes[s.routeIndex];
      const mul = [s.mods?.hpMul, s.mods?.atkMul].some((mv) => mv != null && Math.abs(mv - 1) > 1e-6)
        ? ` · HP×${+(s.mods.hpMul ?? 1).toFixed(2)} ATK×${+(s.mods.atkMul ?? 1).toFixed(2)}`
        : '';
      sm.textContent = `${s.time}s${s.count > 1 ? `, every ${s.interval}s` : ''} · ${r ? W.routeLabel({ route: r, gate: s.preview?.gate }) : '?'}${mul}`;
      info.append(b, sm);
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = 'Remove';
      rm.setAttribute('aria-label', `Remove ${e?.name || s.enemyKey} at ${s.time}s`);
      rm.onclick = () => {
        wave.spawns = wave.spawns.filter((x) => x !== s);
        renderWave();
        if (!runner) prep();
      };
      li.append(img, info, rm);
      return li;
    }));
    if (!wave.spawns.length) {
      const li = document.createElement('li');
      li.className = 'sb-empty';
      li.textContent = 'No enemies yet: pick one below and add it.';
      $('wave-list').append(li);
    }
    $('preset-del').disabled = !$('enemies').value.startsWith(W.PRESET_PREFIX);
    refreshBadges();
  };
  $('en-add').onclick = () => {
    const entry = catalogue[Number($('en-route').value)];
    if (!foe || !entry) return;
    W.addSpawn(wave, { enemy: foe, entry, time: num('en-time', 0, 600, 5), count: Math.round(num('en-count', 1, 50, 1)), interval: num('en-interval', 0, 60, 2),
      hpMul: num('en-hp', 0.1, 50, 1), atkMul: num('en-atk', 0.1, 50, 1), ownerPlayerId: myId });
    renderWave();
    if (!runner) prep();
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
  let equipBrush = null;
  const hasFreeBoardTileFor = (rec) => {
    if (!rec) return false;
    const taken = new Set(board.map((u) => `${u.row},${u.col}`));
    return !!pickAutoPlaceTile(rec, tiles, taken, allows);
  };
  const refreshPicker = () => {
    const p = pick();
    const benchFull = !bench.includes(null);
    const boardHasRoom = !!p && hasFreeBoardTileFor(p.rec);
    $('op-add').disabled = !p || benchFull;
    if ($('op-place')) $('op-place').disabled = !p || (!boardHasRoom && benchFull);
    const brushFillBtn = $('brush-fill');
    if (brushFillBtn) brushFillBtn.disabled = !equipBrush || !board.length;
    if (p && benchFull && !boardHasRoom) status('Board and bench are full: remove someone first.');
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
  const freeBenchSlot = () => bench.lastIndexOf(null);

  // ---- 3-tier game loadout sync (localStorage -> localhost /dev/loadout.json -> official default) -------------
  const isLoopbackHost = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const gameLoadoutState = {
    byChar: {},
    entries: {},
    ops: {},
    outfits: {},
    skins: {},
    source: 'default',
  };
  const refreshGameLoadoutFromLocal = () => {
    const rawLoadout = loadPref(LOADOUT_PREF, null);
    const rawOutfits = loadPref(OUTFITS_PREF, null);
    const rawSkins = loadPref(SKINS_PREF, null);
    gameLoadoutState.byChar = parseStoredByChar(rawLoadout);
    gameLoadoutState.entries = parseStored(rawLoadout);
    gameLoadoutState.ops = parseStoredOps(rawLoadout);
    gameLoadoutState.outfits = cleanOutfits(rawOutfits?.outfits);
    gameLoadoutState.skins = parseStoredSkins(rawSkins);
  };
  const mergeLoadoutSnapshot = (snap) => {
    if (!snap || typeof snap !== 'object') return;
    if (snap.byChar) gameLoadoutState.byChar = { ...parseStoredByChar({ v: 2, byChar: snap.byChar }), ...gameLoadoutState.byChar };
    if (snap.entries) gameLoadoutState.entries = { ...parseStored({ entries: snap.entries }), ...gameLoadoutState.entries };
    if (snap.ops) gameLoadoutState.ops = { ...parseStoredOps({ ops: snap.ops }), ...gameLoadoutState.ops };
    if (snap.outfits) gameLoadoutState.outfits = { ...cleanOutfits(snap.outfits), ...gameLoadoutState.outfits };
    if (snap.skins) gameLoadoutState.skins = { ...parseStoredSkins(snap.skins), ...gameLoadoutState.skins };
  };
  const updateLoadoutSyncUi = () => {
    const el = $('loadout-sync-sum');
    if (!el) return;
    const opCount = new Set([...Object.keys(gameLoadoutState.byChar), ...Object.keys(gameLoadoutState.entries)]).size;
    const skinCount = new Set([...Object.keys(gameLoadoutState.outfits), ...Object.keys(gameLoadoutState.skins)]).size;
    if (!$('use-game-loadout')?.checked) el.textContent = 'Off';
    else if (!opCount && !skinCount) el.textContent = 'Official Default';
    else el.textContent = `${opCount} ops · ${skinCount} skins`;
  };
  refreshGameLoadoutFromLocal();
  if (isLoopbackHost) {
    try {
      const r = await fetch(genUrl('/dev/loadout.json')).catch(() => null);
      if (r?.ok) {
        const snap = await r.json().catch(() => null);
        const doc = snap && Object.hasOwn(snap, 'payload') ? snap.payload : snap;
        if (doc && typeof doc === 'object') {
          mergeLoadoutSnapshot(doc);
          gameLoadoutState.source = 'dev-file';
        }
      }
    } catch { /* optional localhost cache */ }
  }
  const useGameLoadoutEl = $('use-game-loadout');
  if (useGameLoadoutEl) {
    try {
      const savedPref = localStorage.getItem(USE_LOADOUT_KEY);
      if (savedPref === '0') useGameLoadoutEl.checked = false;
    } catch { /* private mode */ }
    useGameLoadoutEl.onchange = () => {
      try { localStorage.setItem(USE_LOADOUT_KEY, useGameLoadoutEl.checked ? '1' : '0'); } catch { /* ignore */ }
      updateLoadoutSyncUi();
    };
  }
  updateLoadoutSyncUi();

  const savedLoadoutFor = (rec, chessId) => {
    const charId = rec?.charId || null;
    const baseChess = data.lookup('chess', chessId);
    const baseId = baseChess?.baseId || chessId;
    const map = charKeyMap(data.list('chess') || []);
    const byCharChoice = charId ? gameLoadoutState.byChar[charId] : null;
    const entryChessId = charId ? (map.toChess.get(charId) || baseId) : baseId;
    const entryChoice = gameLoadoutState.entries[baseId] || gameLoadoutState.entries[entryChessId] || null;
    const choice = byCharChoice || entryChoice || null;
    const opMeta = charId ? gameLoadoutState.ops[charId] : null;
    const rawSkin = charId ? (gameLoadoutState.outfits[charId] || gameLoadoutState.skins[charId] || null) : null;
    const skin = rawSkin && charId && isOutfitOf(charId, rawSkin) && outfitsOf(charId).some((o) => o.id === rawSkin) ? rawSkin : null;
    return { choice, opMeta, skin };
  };
  const applyDefaultLoadout = (u, rec, { isDiy = false, locked = null, useSaved = true } = {}) => {
    if (!u || !rec) return u;
    const wantSaved = useSaved && ($('use-game-loadout')?.checked !== false);
    const saved = wantSaved ? savedLoadoutFor(rec, u.chessId) : { choice: null, opMeta: null, skin: null };
    const skills = rec.skills?.length ? rec.skills : [rec.skill].filter(Boolean);
    const hasSkill = (i) => Number.isInteger(i) && skills.some((s, k) => (s.index ?? k) === i);
    const officialDef = resolveLoadout(null, rec, (id) => data.lookup('chess', id));
    const diyDef = isDiy && u.diy?.charId ? defaultPick(u.diy.charId, u.chessId, dd) : null;
    const officialSkill = isDiy ? (diyDef?.skillIndex ?? officialDef?.skillIndex) : officialDef?.skillIndex;

    if (locked && Number.isInteger(locked.skillIndex)) {
      u.skillIndex = locked.skillIndex;
    } else if (saved.choice && hasSkill(saved.choice.skill)) {
      u.skillIndex = saved.choice.skill;
    } else if (hasSkill(skillMemory[rec.charId])) {
      u.skillIndex = skillMemory[rec.charId];
    } else if (hasSkill(officialSkill)) {
      u.skillIndex = officialSkill;
    } else if (hasSkill(rec.skill?.index)) {
      u.skillIndex = rec.skill.index;
    } else {
      u.skillIndex = skills[0]?.index ?? 0;
    }
    if (isDiy && u.diy) u.diy = { ...u.diy, skillIndex: u.skillIndex };

    if (!locked && saved.choice?.module) {
      if (isDiy) {
        const ch = diyChoices(u);
        const modIds = (ch?.modules || []).map((m) => m.uniEquipId);
        if (saved.choice.module === MODULE_NONE || modIds.includes(saved.choice.module)) {
          u.module = saved.choice.module;
        }
      } else {
        const { base, golden } = formsOf(u);
        if (golden && chessOptions(base, golden).modules.includes(saved.choice.module)) {
          u.module = saved.choice.module === chessOptions(base, golden).defaultModule ? null : saved.choice.module;
        }
      }
    }
    if (saved.skin) u.skin = saved.skin;
    if (saved.opMeta) {
      if (Number.isInteger(saved.opMeta.potential)) u.potential = saved.opMeta.potential;
      if (Number.isInteger(saved.opMeta.cultivate)) u.cultivate = saved.opMeta.cultivate;
    }
    fixModule(u);
    return u;
  };
  const sync = () => {
    const p = new URLSearchParams(location.search);
    if (board.length) p.set('units', unitsParam(board)); else p.delete('units');
    if (season) p.set('season', season.id); else p.delete('season');
    p.set('map', $('map').value);
    p.set('enemies', $('enemies').value);
    if (variant.type) p.set('variant', variant.type); else p.delete('variant');
    if (variant.type && variant.entry) p.set('lead', variant.entry); else p.delete('lead');
    if (rmState.defPotential !== SM.SANDBOX_POTENTIAL_DEFAULT) p.set('dpot', String(rmState.defPotential)); else p.delete('dpot');
    if (rmState.defCultivate !== SM.SANDBOX_CULTIVATE_DEFAULT) p.set('dcult', String(rmState.defCultivate)); else p.delete('dcult');
    if (rmState.bandId) p.set('band', rmState.bandId); else p.delete('band');
    if (rmState.morphPlus) p.set('morph', '1'); else p.delete('morph');
    if (rmState.grandAlliance) p.set('ga', '1'); else p.delete('ga');
    if (rmState.oneForAll) p.set('ofa', '1'); else p.delete('ofa');
    $('map-sum').textContent = `${t((season || versionById(DEFAULT_VERSION)).label)} · ${$('map').selectedOptions[0]?.text || ''} · ${$('enemies').selectedOptions[0]?.text || ''}${wave.pick ? ` · ${$('variant').selectedOptions[0]?.text || ''}` : ''}`;
    p.set('speed', String(speed));
    if (goAt != null) p.set('at', atText(goAt)); else p.delete('at');
    if (noteOurs) p.set('notes', 'ours'); else p.delete('notes');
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
  /** Equip item `id` on unit `u` (at `slotIndex` if given cleanly, otherwise pushing and keeping at most EQUIP_SLOTS). */
  const equip = (u, rec, id, slotIndex = null) => {
    const r = data.lookup('items', id);
    const items = [...(u.items || [])];
    if (Number.isInteger(slotIndex) && slotIndex >= 0 && slotIndex < items.length) {
      items[slotIndex] = id;
    } else {
      items.push(id);
    }
    u.items = items.slice(-EQUIP_SLOTS);
    changed();
    status(`${r ? nameOf(r) : id} equipped on ${nameOf(rec)}.`);
  };
  const openDenseItemPicker = ({ title, hint, unitName, onPick }) => openPicker({
    kind: 'item',
    title,
    hint,
    unitName,
    groups: itemGroupList,
    rawItems: equipList,
    onPick,
  });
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
      return {
        kind: 'chess',
        id,
        items: (u.items || []).map((x) => ({ id: x })),
        ...(Array.isArray(u.grantedBonds) && u.grantedBonds.length ? { grantedBonds: u.grantedBonds } : null),
      };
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
    const ps = { board: new Map(board.map((u) => [`${u.row},${u.col}`, pieceOf(u)])), hand: bench.map((u) => (u ? pieceOf(u) : null)), layers, bondCountBonus: bonus, m: { rules: rmState.rules } };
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
    refreshBadges();
  };
  const renderLog = () => {
    $('round-log').replaceChildren(...roundLog.map((e) => Object.assign(document.createElement('li'), {
      textContent: `${e.title}: ${Object.entries(e.got).map(([id, n]) => `${bondName(id)} +${n} (→ ${e.after[id]})`).join(', ') || 'no stacks gained'}`,
    })));
  };
  const waveTitle = () => (preset ? `Preset ${preset.name}` : waveId === DUMMY_WAVE ? 'Quick Dummy' : waveId === W.EMPTY ? 'Custom wave' : onBoss(template) ? W.waveTitle({ kind: template.kind, round: template.spec.round }) : `Round ${template.spec.round}`);
  /** The next round's waves on this map, if the current wave is a round and there is one. */
  const nextRound = () => (templates.get(waveId) ? rounds.find((s) => s.round === template.spec.round + 1 && templates.get(s.name))?.name ?? null : null);
  const setBankable = (on) => { $('bank').disabled = !on; $('bank-next').disabled = !on || !nextRound(); $('bank-row').hidden = !on; };
  $('bond-all').onchange = renderBonds;
  $('bond-reset').onclick = () => { layers = {}; bonus = {}; roundLog.length = 0; gains = null; setBankable(false); sync(); renderBonds(); renderLog(); status('Stacks and +count reset.'); };

  // ---- the field ---------------------------------------------------------------------------------------------
  const fpsRaw = q.get('fps');
  const fpsCap = ['30', '60', '120', '0'].includes(fpsRaw) ? Number(fpsRaw) : 60;
  const renderOpts = { officialFx: 'full', spineMode: 'gpu', boardMode: '3d', mounts: false, tileCoords: false };
  const settings = () => ({
    quality: 'high',
    fpsCap,
    damageNumbers: true,
    noteFx: noteOurs ? 'ours' : 'official',
    officialFx: renderOpts.officialFx,
  });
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
  const buildNextEnemies = (curWave) => {
    const grouped = new Map();
    const routes = Array.isArray(curWave?.routes) ? curWave.routes : [];
    for (const s of curWave?.spawns || []) {
      if (!s || !s.enemyKey) continue;
      const r = routes[s.routeIndex];
      const gate = s.preview?.gate === 'upper' || s.preview?.gate === 'lower'
        ? s.preview.gate
        : ((r?.start?.[0] ?? 99) < 4 ? 'upper' : 'lower');
      const k = `${s.enemyKey}|${gate}`;
      const eRec = data.lookup('enemies', s.enemyKey);
      const tVal = Number.isFinite(Number(s.time)) ? Number(s.time) : 0;
      const cnt = Math.max(1, Math.trunc(Number(s.count) || 1));
      const existing = grouped.get(k);
      if (existing) {
        existing.count = Math.min(200, existing.count + cnt);
        if (tVal < existing.t) existing.t = tVal;
      } else {
        grouped.set(k, {
          enemyKey: s.enemyKey,
          count: cnt,
          gate,
          t: tVal,
          fly: !!(s.preview?.fly || r?.motion === 'FLY' || eRec?.isFlyEnemy),
          boss: !!(s.preview?.boss || eRec?.rank === 'BOSS'),
          elite: !!(s.preview?.elite || eRec?.rank === 'ELITE' || eRec?.rank === 'BOSS'),
        });
      }
    }
    return [...grouped.values()];
  };
  const prepState = () => {
    skinByUid.clear();
    return {
      hand: bench.map((u) => (u ? piece(u) : null)), temp: Array(5).fill(null), nextEnemies: buildNextEnemies(wave),
      board: board.map((u) => piece(u, { row: u.row, col: u.col, dir: u.dir })),
    };
  };

  // ---- the overlay (sandbox-ui.js): the game's bond strip / popup and detail card, the icon pickers ------------------
  const ui = { bondOpen: null, target: null, picker: null, unit: null, tab: 'skill' };
  const uiHost = document.body.appendChild(document.createElement('div'));
  uiHost.id = 'sb-ui';
  let inspector = null;
  let panelResetToken = 0;
  const PIN_RANGE = Object.freeze({ group: 'pinRange', color: 0x4ed8af, fill: 0.24, line: 0.9 });
  const pinnedUids = new Set();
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
  const drawPinnedRanges = (priv) => {
    const seen = new Map();
    const pieces = indexPieces(priv);
    for (const uid of [...pinnedUids]) {
      const loc = locate(uid);
      if (!loc || loc.area !== 'board') {
        pinnedUids.delete(uid);
        continue;
      }
      const u = loc.u;
      const target = u.diy
        ? { kind: 'chess', id: u.chessId, diy: u.diy, foreign: true, items: u.items || null, uid }
        : { kind: 'piece', uid };
      let detail = null;
      try {
        detail = resolveDetail(target, pieces, { priv });
      } catch {
        detail = null;
      }
      if (!detail) continue;
      const loadout = cardLoadout(detail, target);
      const r = inspectRange({
        target: { kind: 'piece', uid },
        detail,
        pieces,
        showPrep: true,
        loadout,
        getChess: (id) => data.lookup('chess', id),
        backups: data.get('backups'),
        skill: rangePreviewStore.get().skill,
      });
      if (!r?.grid?.length) continue;
      for (const [tr, tc] of rangeTiles(r.grid, r.row, r.col, r.dir)) {
        seen.set(`${tr},${tc}`, [tr, tc]);
      }
    }
    try {
      view.highlightTiles([...seen.values()], PIN_RANGE);
    } catch {
      /* cosmetic */
    }
  };
  const getSelectedUnitInfo = () => {
    if (runner && ui.target?.kind === 'unit') {
      const unit = ui.target.unit;
      const unitId = ui.target.unitId ?? unit?.id ?? null;
      const uid = ui.target.uid ?? unit?.uid ?? null;
      const defId = unit?.defId || null;
      const entry = Number.isInteger(uid) ? locate(uid)?.u : null;
      const charId = entry?.diy?.charId || (defId ? data.lookup('chess', defId)?.charId : null) || null;
      const rec = entry ? recordOf(entry) : unit?.side === 'enemy' ? data.lookup('enemies', defId) : (data.lookup('chess', defId) || data.lookup('tokens', defId));
      const name = (rec ? nameOf(rec) : null) || String(unitId ?? '');
      const viewKey = unitId != null ? unitId : (Number.isInteger(uid) ? `p:${uid}` : null);
      return { unitId, uid, name, charId, defId, viewKey };
    }
    if (!runner && Number.isInteger(ui.unit)) {
      const at = locate(ui.unit);
      if (!at) return null;
      const rec = recordOf(at.u);
      return { unitId: null, uid: ui.unit, name: nameOf(rec), charId: rec?.charId || null, defId: at.u.chessId, viewKey: `p:${ui.unit}` };
    }
    return null;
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
    drawPinnedRanges(priv);
    // Right Dock context & battle unit hold controls (rendered cleanly inside #right-dock)
    const barEntry = runner && ui.target?.kind === 'unit' && Number.isInteger(ui.target.uid) ? board.find((b) => b.uid === ui.target.uid) : null;
    const hasUnit = !!(at && !facing && !dragging) || !!ui.target;
    const hasMeter = !!(runner && meterShown());
    if (!hasUnit && rightTab === 'unit') rightDismissed = false;
    const chipLabel = at ? nameOf(recordOf(at.u)) : ui.target ? nameOf(recordOf(barEntry) || data.lookup(ui.target.unit?.side === 'enemy' ? 'enemies' : 'chess', ui.target.unit?.defId || ui.target.id) || {}) : '';
    getRightContext = () => ({ hasUnit, chip: chipLabel });
    $('meter-toggle')?.setAttribute('aria-pressed', String(meterShown()));
    renderOverlay(uiHost, {
      bonds: list, layersDisabled: onBoss(template), bondOpen: ui.bondOpen, priv, offBonds: st?.offIds || new Set(), detail: ui.target ? detail : null,
      hideEmptyStrip: true,
      // (the card hides while a piece is dragged and while the direction wheel is open: it comes back at the new tile)
      drawer: at && !facing && !dragging ? drawerModel(at) : null, drawerOn: at ? drawerOn(at.u) : null, unitDetail: at && !facing && !dragging ? detail : null,
      plates: at && !facing && !dragging ? { view, uid: ui.unit, ...(at.area === 'board' ? { row: at.u.row, col: at.u.col } : { row: GEO.HAND_ROW, col: at.idx }),
        retreat: at.area === 'board', name: nameOf(recordOf(at.u)) } : null,
      snapHp: tuple ? { hp: tuple[3], max: tuple[4] } : null,
      live: liveOf, loadout,
      battleHold: barEntry ? { name: nameOf(recordOf(barEntry)), cast: barEntry.cast || null, infSp: !!barEntry.infSp, infDur: !!barEntry.infDur, infHp: !!barEntry.infHp } : null,
      picker: ui.picker,
      settings: ui.settings,
      panelResetToken,
      equipBrush: !runner && equipBrush ? { ...equipBrush, canFill: board.length > 0 } : null,
      meter: hasMeter ? (scrubTick != null && rewoundMeter ? rewoundMeter : meter) || { title: 'battle starting', rows: [], other: [], byBond: [], totals: { dmg: 0, heal: 0, taken: 0, stacks: 0 } } : null,
      meterTab: ui.meterTab,
      on: {
        meterTab: (k) => { ui.meterTab = k; renderUi(); },
        closeMeter: () => { $('meter').checked = false; renderUi(); },
        battleHold: (patch) => { if (!barEntry) return; Object.assign(barEntry, patch); if (inBattle()) invalidateFutureTape(battleTick() ?? 0); sync(); renderUi(); },
        openBond: (id) => { ui.bondOpen = ui.bondOpen === id ? null : id; renderUi(); },
        closeBond: () => { ui.bondOpen = null; renderUi(); },
        member: (id, items, _standInFor, diy) => { ui.target = { kind: 'chess', id, items: items || null, ...(diy ? { diy, foreign: true } : null) }; rightDismissed = false; rightTab = 'unit'; renderUi(); },
        closeDetail: () => { ui.target = null; renderUi(); },
        pick: (e) => {
          const p = ui.picker;
          if (!p) return;
          if (p.keepOpen) {
            p.onPick?.(e.pick);
            if (ui.picker && ui.picker.kind === 'op') {
              ui.picker = { ...ui.picker, placedMap: buildPlacedMap() };
            }
            renderUi();
            return;
          }
          ui.picker = null;
          renderUi();
          p.onPick?.(e.pick);
        },
        closePicker: () => { ui.picker = null; renderUi(); },
        closeSettings: () => { ui.settings = false; renderUi(); },
        retreat: () => retreatUnit(ui.unit),
        remove: () => removeUnit(ui.unit),
        clearBrush: () => setEquipBrush(null),
        fillEmptyEquip: () => fillEmptyEquipSlots(),
      },
    }, { rightUnitHost: $('sb-right-unit') });
    syncStudioLayout();
    inspector?.setSelectedUnit?.(getSelectedUnitInfo());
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
    const bondOptions = bondIds.map((id) => ({ id, name: bondName(id) }));
    const stackItems = (u.items || []).flatMap((itemId) => {
      const r = data.lookup('items', itemId);
      const buff = r?.buffs?.find((b) => b.key === 'sell_char_count_gain_equip_owner_bond' || b.key === 'sell_char_count_gain_equip_owner_original');
      if (!buff) return [];
      const total = Math.max(1, Math.trunc(Number(r?.params?.count) || 8));
      const existing = Array.isArray(u.itemProgress) ? u.itemProgress.find((p) => p.id === itemId) : null;
      return [{ id: itemId, name: nameOf(r), current: existing ? existing.current : 0, total: existing ? existing.total : total }];
    });
    const itemInfos = (u.items || []).map((id) => { const r = data.lookup('items', id); return { id, name: r ? nameOf(r) : id, form: formLabel(r) }; });
    return {
      m, uid: ui.unit, key: entryKey(u), rec, charId: rec?.charId, outfit: u.skin || null, name: nameOf(rec), tab: ui.tab, form: c?.isGolden ? 'elite' : 'normal',
      onBoard: area === 'board',
      dir: area === 'board' ? (u.dir || 'RIGHT') : null,
      canPinRange: area === 'board',
      rangePinned: area === 'board' && pinnedUids.has(u.uid),
      tier: c?.tier ?? null,
      isDiy: !!u.diy,
      sub: `T${c?.tier ?? '?'} · ${formLabel(c)} · P${u.potential ?? rmState.defPotential} ${PROMO_SHORT[u.cultivate ?? rmState.defCultivate] ?? 'E2 60'}${u.standIn ? ' · Stand-In' : ''}${u.diy ? ' · Custom Squad pick' : ''}`,
      where: area === 'board' ? `Board · row ${u.row}, col ${u.col}` : 'On the bench',
      bonds: (rec?.bonds || []).map((id) => ({ id, name: bondName(id), icon: bondIconUrl(m, id) })),
      forms, skill, module, outfits: outfitsOf(rec?.charId),
      items: itemInfos, itemInfos,
      slots: EQUIP_SLOTS, itemGroups: itemGroupList,
      sp: { value: u.sp, ...skillSpOf(sk) },
      hold: { cast: u.cast || null, infSp: !!u.infSp, infDur: !!u.infDur, infHp: !!u.infHp },
      potential: u.potential ?? rmState.defPotential,
      cultivate: u.cultivate ?? rmState.defCultivate,
      standIn: !!u.standIn,
      down: !!u.down,
      hpPct: u.hpPct ?? 1,
      grantedBonds: Array.isArray(u.grantedBonds) ? [...u.grantedBonds] : [],
      bondOptions,
      stackItems,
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
    const oldUid = u.uid;
    delete u.uid;   // rebuilt as the other form
    ui.unit = uidOf(u);
    if (pinnedUids.has(oldUid)) {
      pinnedUids.delete(oldUid);
      pinnedUids.add(ui.unit);
    }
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
      const oldUid = u.uid;
      delete u.uid;   // the field view dresses a piece when it builds it: built again in the new look
      ui.unit = uidOf(u);
      if (pinnedUids.has(oldUid)) {
        pinnedUids.delete(oldUid);
        pinnedUids.add(ui.unit);
      }
      changed();
    },
    pinRange: () => {
      if (pinnedUids.has(u.uid)) pinnedUids.delete(u.uid);
      else pinnedUids.add(u.uid);
      renderUi();
    },
    sp: (v) => { u.sp = v; sync(); renderUi(); },
    hold: (patch) => { Object.assign(u, patch); if (inBattle()) invalidateFutureTape(battleTick() ?? 0); sync(); renderUi(); },
    potential: (p) => { u.potential = p; if (rmState.replay) rmState.replay.dirty = true; changed(); },
    cultivate: (c) => { u.cultivate = c; if (rmState.replay) rmState.replay.dirty = true; changed(); },
    standIn: () => { u.standIn = !u.standIn; if (!u.standIn) delete u.standIn; if (rmState.replay) rmState.replay.dirty = true; changed(); },
    down: () => { u.down = !u.down; if (!u.down) delete u.down; if (rmState.replay) rmState.replay.dirty = true; changed(); },
    hpPct: (pct) => { u.hpPct = pct >= 1 ? undefined : pct; if (u.hpPct === undefined) delete u.hpPct; if (rmState.replay) rmState.replay.dirty = true; changed(); },
    addGrantedBond: (bid) => {
      if (!bid) return;
      u.grantedBonds = Array.isArray(u.grantedBonds) ? [...new Set([...u.grantedBonds, bid])] : [bid];
      if (rmState.replay) rmState.replay.dirty = true;
      changed();
    },
    removeGrantedBond: (bid) => {
      if (!Array.isArray(u.grantedBonds)) return;
      u.grantedBonds = u.grantedBonds.filter((x) => x !== bid);
      if (!u.grantedBonds.length) delete u.grantedBonds;
      if (rmState.replay) rmState.replay.dirty = true;
      changed();
    },
    itemProgress: (itemId, current, total) => {
      const list = Array.isArray(u.itemProgress) ? u.itemProgress.filter((p) => p.id !== itemId) : [];
      list.push({ id: itemId, current, total });
      u.itemProgress = list;
      if (rmState.replay) rmState.replay.dirty = true;
      changed();
    },
    dir: (nextDir) => {
      if (!DIRS.includes(nextDir) || u.dir === nextDir) return;
      u.dir = nextDir;
      setPieceDir(view, u.uid, nextDir);
      changed();
    },
    retreat: () => retreatUnit(ui.unit),
    remove: () => removeUnit(ui.unit),
    addItem: (slotIndex = null) => openDenseItemPicker({
      unitName: nameOf(recordOf(u)),
      onPick: (r) => equip(u, recordOf(u), r.id, slotIndex),
    }),
    unequip: (k) => { if (Number.isInteger(k)) { u.items.splice(k, 1); changed(); } },
  });
  /** 撤退: a board unit back to the rightmost free bench slot (matching server freeSlot). */
  const retreatUnit = (uid) => {
    const at = locate(uid);
    if (at?.area !== 'board') return;
    const idx = freeBenchSlot();
    if (idx < 0) { status('The bench is full: remove someone first.', true); return; }
    if (facing && facing.uid === uid) {
      closeWheel();
      holdPiece(view, uid, null);
    }
    board = board.filter((u) => u !== at.u);
    delete at.u.row; delete at.u.col; at.u.dir = 'RIGHT';
    bench[idx] = at.u;
    ui.unit = null;
    try { view.highlightTiles([], PIN_RANGE); } catch { /* ignore */ }   // the card closes (the user, 2026-11-08)
    try { audio.sfx('back', { volume: 0.5 }); } catch { /* ignore */ }
    changed();
  };
  /** 销毁: the unit leaves the sandbox. */
  const removeUnit = (uid) => {
    const at = locate(uid);
    if (!at) return;
    if (facing && facing.uid === uid) {
      closeWheel();
      holdPiece(view, uid, null);
    }
    if (at.area === 'board') board = board.filter((u) => u !== at.u); else bench[at.idx] = null;
    ui.unit = null;
    try { view.highlightTiles([], PIN_RANGE); } catch { /* ignore */ }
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
  let activeBakeBattle = null;
  let activeBakeStackLog = [];
  const addLayerBase = SimBattle?.prototype?.addLayers;
  if (addLayerBase && !addLayerBase.sandboxMeter) {
    const base = addLayerBase;
    const wrapped = function (playerId, bondId, n, reason = '', opts = {}) {
      const got = base.call(this, playerId, bondId, n, reason, opts);
      if (got > 0 && playerId === myId) {
        const entry = { source: opts?.source ?? null, reason: String(reason || ''), bondId, n: got };
        if (this === activeBakeBattle) activeBakeStackLog.push(entry);
        else stackLog.push(entry);
      }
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
        const isBake = this === activeBakeBattle;
        const leaving = [];
        for (const u of Array.isArray(this.allyUnits) ? this.allyUnits : []) {
          if (u?.kind !== 'op' || u.ownerId !== myId) continue;
          const e = board.find((b) => b.uid === u.uid);
          if (e && (e.cast || e.infSp || e.infDur)) holdSkill(u.skill, e);
          if (e?.infHp && u.alive && u.s && u.hp < u.s.maxHp) u.hp = u.s.maxHp;
          if (!isBake && e?.retreat) { e.retreat = false; if (u.alive && u.deployed) leaving.push(u); }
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
  let rewoundMeter = null;
  let scrubTick = null;
  const cloneMeter = (m) => (m ? {
    title: m.title,
    rows: m.rows.map((r) => ({ ...r, bonds: { ...r.bonds } })),
    other: m.other.map((o) => ({ ...o, bonds: { ...o.bonds } })),
    byBond: m.byBond.map((b) => ({ ...b })),
    totals: { ...m.totals },
    noGains: m.noGains,
  } : null);
  const meterFromBattle = (battle, finished = false, log = stackLog) => {
    if (!battle) return null;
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
    for (const g of log) {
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
    return {
      title: `${waveTitle()}${finished || battle.finished ? ' · over' : ` · ${((battle.tickCount || 0) / 30).toFixed(1)} s`}`,
      rows: list,
      other: [...other.values()],
      byBond: [...byBond].sort((a, b) => b[1] - a[1]).map(([bondId, n]) => ({ bondId, n })),
      totals: { dmg: sum('dmg'), heal: sum('heal'), taken: sum('taken'), stacks: [...byBond.values()].reduce((s, n) => s + n, 0) },
      noGains: battle.flags?.layerGainsEnabled === false ? 'This field gains no stacks in battle (the official rule for boss fields).' : null,
    };
  };
  const readMeter = () => {
    if (scrubTick != null && rewoundMeter) return rewoundMeter;
    const e = runner?._entries?.get(runner.state?.()?.battleId);
    const battle = e?.battle;
    if (!battle) return meter;
    meter = meterFromBattle(battle, e.done || battle.finished, stackLog);
    return meter;
  };
  const meterShown = () => $('meter').checked;
  const opGroups = operatorGroups(pool, bondIds);
  const buildPlacedMap = () => {
    const counts = new Map();
    const bump = (u, area) => {
      if (!u) return;
      const rec = recordOf(u);
      const chess = data.lookup('chess', u.chessId);
      const keys = new Set([u.diy?.charId || chess?.baseId || u.chessId, rec?.charId].filter(Boolean));
      for (const k of keys) {
        const cur = counts.get(k) || { board: 0, bench: 0 };
        cur[area]++;
        counts.set(k, cur);
      }
    };
    for (const u of board) bump(u, 'board');
    for (const u of bench) bump(u, 'bench');
    const map = new Map();
    for (const [k, c] of counts) {
      if (c.board > 0 && c.bench === 0) map.set(k, c.board > 1 ? `board ×${c.board}` : 'board');
      else if (c.bench > 0 && c.board === 0) map.set(k, c.bench > 1 ? `bench ×${c.bench}` : 'bench');
      else if (c.board + c.bench > 0) map.set(k, `${c.board + c.bench} placed`);
    }
    return map;
  };
  let paletteForm = '0';
  let paletteCustomTier = 6;
  let paletteMode = 'board';
  let paletteKeepOpen = false;
  const syncOpPalette = () => {
    if (!ui.picker || ui.picker.kind !== 'op') return;
    ui.picker = {
      ...ui.picker,
      opForm: paletteForm,
      customTier: paletteCustomTier,
      opMode: paletteMode,
      keepOpen: paletteKeepOpen,
      placedMap: buildPlacedMap(),
    };
    renderUi();
  };
  const resolvePalettePick = (p) => {
    if (!p) return null;
    if (p.chess) {
      const wantElite = paletteForm === '1' || p.chess.isGolden;
      const c = p.chess;
      const rec = data.lookup('chess', wantElite ? (c.goldenId || c.chessId) : (c.baseId || c.chessId)) || c;
      return {
        isDiy: false,
        pick: { chessId: rec.chessId, rec, charId: rec.charId, skills: rec.skills?.length ? rec.skills : [rec.skill].filter(Boolean), locked: null },
      };
    }
    const tier = p.tiers?.includes(paletteCustomTier) ? paletteCustomTier : (p.tiers?.[p.tiers.length - 1] ?? 6);
    const slot = diySlot(slotOfTier[tier], dd);
    if (!slot) return null;
    const chessId = paletteForm === '1' ? slot.goldenId : slot.baseId;
    const lk = isPrototypePick(dd, tier, p.charId) ? lockedSelection(dd, tier, p.charId) : null;
    const rec = diyRecord(chessId, { charId: p.charId, skillIndex: lk ? lk.skillIndex : 0 }, { data: dd });
    if (!rec) return null;
    const skills = (rec.skills || []).filter((s) => !lk || s.index === lk.skillIndex);
    return {
      isDiy: true,
      pick: { chessId, rec, charId: p.charId, skills, locked: lk },
    };
  };
  const removeLatestOperator = (p) => {
    if (!p) return;
    const matchesPick = (u) => {
      if (!u) return false;
      if (p.chess) {
        if (u.diy) return false;
        const c = data.lookup('chess', u.chessId);
        return (c?.baseId || u.chessId) === (p.chess.baseId || p.chess.chessId);
      }
      return !!u.diy && u.diy.charId === p.charId;
    };
    for (let i = board.length - 1; i >= 0; i--) {
      if (matchesPick(board[i])) {
        const gone = board[i];
        if (ui.unit === gone.uid) ui.unit = null;
        board.splice(i, 1);
        changed();
        syncOpPalette();
        status(`Removed latest ${nameOf(recordOf(gone))} from board.`);
        return;
      }
    }
    for (let i = bench.length - 1; i >= 0; i--) {
      if (matchesPick(bench[i])) {
        const gone = bench[i];
        if (ui.unit === gone.uid) ui.unit = null;
        bench[i] = null;
        changed();
        syncOpPalette();
        status(`Removed latest ${nameOf(recordOf(gone))} from bench.`);
        return;
      }
    }
    status(`${p.name || 'Operator'} has no copies placed to remove.`);
  };
  const startPaletteDrag = (entry, startEv) => {
    if (runner || facing) return null;
    const resolved = resolvePalettePick(entry?.pick);
    if (!resolved) return null;
    const { pick: p, isDiy } = resolved;
    const previewUnit = createUnitFromPick(p, isDiy);
    const previewUid = -99999;
    const previewChess = data.lookup('chess', previewUnit.chessId);
    const pc = {
      uid: previewUid,
      kind: 'chess',
      id: previewUnit.chessId,
      golden: !!previewChess?.isGolden,
      tier: previewChess?.tier ?? 1,
      skin: previewUnit.skin || null,
      ...(previewUnit.diy ? { diy: previewUnit.diy } : null),
    };
    if (previewUnit.skin) skinByUid.set(previewUid, previewUnit.skin);
    const occupied = new Set(board.map((x) => `${x.row},${x.col}`));
    const legalList = [];
    for (const [k] of tiles) {
      if (occupied.has(k) || !allows(p.rec, k)) continue;
      const [r, c] = k.split(',').map(Number);
      legalList.push([r, c]);
    }
    for (let i = 0; i < BENCH; i++) {
      if (!bench[i]) legalList.push([GEO.HAND_ROW, i]);
    }
    const canDrop = (target) => {
      if (!target) return false;
      if (target.area === 'hand') {
        return Number.isInteger(target.idx) && target.idx >= 0 && target.idx < BENCH && (!bench[target.idx] || freeBenchSlot() >= 0);
      }
      if (target.area === 'board') {
        const key = `${target.row},${target.col}`;
        return allows(p.rec, key) && !board.some((x) => x.row === target.row && x.col === target.col);
      }
      return false;
    };
    const ext = typeof view.startExternalDrag === 'function'
      ? view.startExternalDrag(pc, { clientX: startEv.clientX, clientY: startEv.clientY, canDrop, legalTilesList: legalList })
      : null;
    document.body.classList.add('is-dragging-op');
    return {
      move(mv) {
        ext?.move(mv.clientX, mv.clientY);
      },
      end(upEv, cancelled) {
        document.body.classList.remove('is-dragging-op');
        const cleanupGhost = () => {
          view.clearExternalDrag?.();
          skinByUid.delete(previewUid);
        };
        const res = ext ? ext.end({ keepOnTile: !cancelled }) : null;
        if (cancelled) { cleanupGhost(); return; }
        const dropEl = document.elementFromPoint(upEv.clientX, upEv.clientY);
        if (dropEl?.closest?.('#right-dock, #bar')) { cleanupGhost(); return; }
        if (dropEl?.closest?.('.sbp, #panel') && !res?.legal) { cleanupGhost(); return; }
        let target = res?.target || null;
        if (!target) {
          const rect = $('field').getBoundingClientRect();
          const hit = view.debug?.pick?.groundTile?.(upEv.clientX - rect.left, upEv.clientY - rect.top);
          if (hit && Number.isInteger(hit.row) && Number.isInteger(hit.col)) {
            if (hit.row === GEO.HAND_ROW && hit.col >= 0 && hit.col < BENCH) target = { area: 'hand', idx: hit.col };
            else target = { area: 'board', row: hit.row, col: hit.col };
          }
        }
        if (!target) { cleanupGhost(); return; }
        if (target.area === 'hand') {
          cleanupGhost();
          const slotIdx = !bench[target.idx] ? target.idx : freeBenchSlot();
          if (slotIdx < 0) { status('Bench is full.', true); return; }
          const u = createUnitFromPick(p, isDiy);
          bench[slotIdx] = u;
          ui.unit = uidOf(u);
          rightDismissed = false;
          rightTab = 'unit';
          changed();
          syncOpPalette();
          status(`${nameOf(p.rec)} placed on bench slot ${slotIdx + 1}.`);
          return;
        }
        if (!allows(p.rec, `${target.row},${target.col}`)) {
          cleanupGhost();
          status(`${nameOf(p.rec)} cannot deploy on tile (${target.row}, ${target.col}).`, true);
          return;
        }
        if (board.some((x) => x.row === target.row && x.col === target.col)) {
          cleanupGhost();
          status(`Tile (${target.row}, ${target.col}) is occupied.`, true);
          return;
        }
        const u = createUnitFromPick(p, isDiy);
        if (res?.kept) {
          openFacing('__extDrag', { area: 'board', row: target.row, col: target.col }, { pendingUnit: u, pendingRec: p.rec, previewUid });
          return;
        }
        cleanupGhost();
        u.row = target.row;
        u.col = target.col;
        board.push(u);
        ui.unit = uidOf(u);
        rightDismissed = false;
        rightTab = 'unit';
        changed();
        syncOpPalette();
        openFacing(uidOf(u), { area: 'board', row: target.row, col: target.col });
      },
    };
  };
  $('op-browse').onclick = () => openPicker({
    kind: 'op',
    title: 'Operator Palette',
    placeholder: 'Filter operators…',
    hint: 'Left-click: place · Drag to board: exact tile · Right-click: remove',
    groups: opGroups,
    opForm: paletteForm,
    customTier: paletteCustomTier,
    opMode: paletteMode,
    keepOpen: paletteKeepOpen,
    placedMap: buildPlacedMap(),
    onFormChange: (v) => { paletteForm = v === '1' ? '1' : '0'; syncOpPalette(); },
    onCustomTierChange: (t) => { paletteCustomTier = Number(t) === 5 ? 5 : 6; syncOpPalette(); },
    onModeChange: (v) => { paletteMode = v === 'bench' ? 'bench' : 'board'; syncOpPalette(); },
    onKeepChange: (on) => { paletteKeepOpen = !!on; syncOpPalette(); },
    onDeployBond: (bondId) => {
      addBond(bondId, paletteForm === '1');
      syncOpPalette();
    },
    onRemovePick: (e) => removeLatestOperator(e?.pick),
    onDragStart: startPaletteDrag,
    onPick: (p) => {
      const customTier = p.tiers?.includes(paletteCustomTier) ? paletteCustomTier : p.tiers?.[p.tiers.length - 1];
      const formPick = p.chess?.isGolden ? '1' : (p.tiers ? `${customTier}:${paletteForm}` : paletteForm);
      $('op-search').value = p.label;
      $('op-search').oninput();
      if ($('op-elite') && [...$('op-elite').options].some((o) => o.value === formPick)) {
        $('op-elite').value = formPick;
      }
      refreshPicker();
      autoPlaceOperator(paletteMode === 'bench' ? 'bench' : 'board');
    },
  });
  const setEquipBrush = (item) => {
    equipBrush = item ? { id: item.id, name: nameOf(item) } : null;
    $('brush-sum').textContent = equipBrush ? `· ${equipBrush.name}` : '';
    $('brush-clear').disabled = !equipBrush;
    $('brush-fill').disabled = !equipBrush || !board.length;
    renderUi();
  };
  const fillEmptyEquipSlots = () => {
    if (!equipBrush) return 0;
    let filled = 0;
    for (const u of board) {
      if (!Array.isArray(u.items)) u.items = [];
      if (u.items.length < EQUIP_SLOTS) {
        u.items.push(equipBrush.id);
        filled++;
      }
    }
    if (filled > 0) {
      changed();
      status(`Equipped ${equipBrush.name} into empty slots on ${filled} unit${filled === 1 ? '' : 's'}.`);
    } else {
      status('All board units already have full item slots.');
    }
    return filled;
  };
  $('brush-pick').onclick = () => openDenseItemPicker({
    title: 'Pick Quick Equip Brush item',
    hint: 'Pick an item once, then click board units in prep to stamp it onto them (max 2 items per unit).',
    onPick: (r) => {
      setEquipBrush(r);
      status(`Equip Brush active: ${nameOf(r)} — click board units in prep to stamp.`);
    },
  });
  $('brush-clear').onclick = () => { setEquipBrush(null); status('Equip Brush cleared.'); };
  $('brush-fill').onclick = fillEmptyEquipSlots;

  // a click on a piece / unit opens its card (an own 自选 piece as its pick); on the ground closes it
  const onPieceClick = (e) => {
    if (!e || e.button === 1 || inspector?.isPickerActive?.()) return;
    if (equipBrush && !runner && Number.isInteger(e.uid)) {
      const at = locate(e.uid);
      if (at?.area === 'board') {
        equip(at.u, recordOf(at.u), equipBrush.id);
        try { audio.sfx('click', { volume: 0.4 }); } catch { /* ignore */ }
        return;
      }
    }
    if (e.unitId != null || e.unit) ui.target = { kind: 'unit', unit: e.unit || null, unitId: e.unitId, uid: e.uid };
    else if (Number.isInteger(e.uid) && !runner && locate(e.uid)) { ui.unit = e.uid; ui.target = null; ui.bondOpen = null; }
    else return;
    rightDismissed = false;
    rightTab = 'unit';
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
  let jtOpen = false;
  const setJtOpen = (on) => {
    jtOpen = !!on;
    $('jt').hidden = !jtOpen;
    $('jt-toggle')?.setAttribute('aria-pressed', String(jtOpen));
  };
  $('jt-toggle').onclick = () => setJtOpen(!jtOpen);

  const setHudHidden = (on) => {
    const hide = !!on;
    document.body.classList.toggle('sb-hud-hidden', hide);
    syncStudioLayout();
    if (hide) showToast('HUD hidden · Press H or Esc to restore', 1500);
  };
  $('hud-hide-btn').onclick = () => setHudHidden(!document.body.classList.contains('sb-hud-hidden'));

  const resetAllPanels = () => {
    try { localStorage.removeItem(PANELS_KEY); } catch { /* private mode */ }
    for (const reset of panelResetters) reset();
    for (const [el, btn] of [[$('panel'), $('panel-float')], [$('right-dock'), $('right-float')], [$('bar'), $('bar-float')]]) {
      setFloatUi(el, btn, false);
    }
    if ($('panel').classList.contains('is-collapsed')) {
      $('panel').classList.remove('is-collapsed');
      $('collapse').textContent = 'Hide';
      $('collapse').setAttribute('aria-expanded', 'true');
    }
    rightDismissed = false;
    panelResetToken++;
    syncStudioLayout();
    renderUi();
    showToast('Panel layout reset', 1200);
  };
  $('reset-layout').onclick = resetAllPanels;

  const stopBattleAudio = () => {
    clearInterval(skDrop?.timer);
    skDrop = null;
    try {
      audio.stopFieldSounds?.();
      audio.setFieldUnits?.([]);
    } catch { /* ignore */ }
  };
  let flushEditedBoard = () => {};
  const clearBakeBadge = () => {
    const el = $('tl-bake');
    if (el) el.textContent = '';
  };
  const setBakeBadge = (text) => {
    const el = $('tl-bake');
    if (el) el.textContent = text;
  };
  const prep = () => {
    if (facing) closeWheel();
    if (runner) { try { runner.dispose(); } catch { /* ignore */ } runner = null; sb.runner = null; }
    markerScanToken++;
    prebaking = false;
    activeBakeBattle = null;
    tapeEndTick = null;
    prebakePromise = null;
    clearTimeout(vfxSettleTimer);
    vfxSettleTimer = 0;
    lastDragVfxMs = 0;
    lastDragVfxAt = 0;
    lastRenderedTick = null;
    scrubTick = null;
    rewoundFlag = false;
    rewoundMeter = null;
    clearBakeBadge();
    stopBattleAudio();
    paused = false;
    view.setFrozen?.(false);
    audio.setBattlePaused?.(false);
    renderControls();
    battleField = null;
    $('cam-row').hidden = true;
    setJtOpen(false);
    if (ui.target?.kind === 'unit') { ui.target = null; renderUi(); }
    if (live) { live = null; renderBonds(); }
    view.setLocalFeed({ on: false });
    view.setPrep(prepState(), { editable: true, canPlace });
    const r = rectOf(template);
    if (onUnite(template)) {
      view.setCamera('unite', {
        rect: { ...r, r0: Math.min(r.r0, GEO.HAND_ROW) },
        side: 'L',
        fit: true,
        instant: true,
        preserveTransform: true,
      });
    } else {
      view.setCamera('prep', { rect: r, side: 'L', instant: true, preserveTransform: true });
    }
    drawPinnedRanges(privOf());
    $('fight').disabled = false;
    setFightButton();
    bgm(false);
    inspector?.onPrepEnter?.();
  };
  // ---- pause, instant rewind tape & frame step -------------------------------------------------------------------
  let paused = false;
  let manualCapture = false;
  const rewindTape = createRewindTape({ maxFrames: 5400 });
  let lastBattleSpec = null;
  let resyncing = false;
  let resyncMuteView = false;
  let markerScanToken = 0;
  let rewoundFlag = false;
  let tapeEndTick = null;
  let prebaking = false;
  let prebakePromise = null;
  let lastRenderedTick = null;
  let vfxSettleTimer = 0;
  let lastDragVfxMs = 0;
  let lastDragVfxAt = 0;
  const hasBattle = () => !!runner && !!runner.state?.();
  const inBattle = () => hasBattle() && (!runner.state().done || scrubTick != null);
  const liveTick = () => runner?._entries?.get(runner.state?.()?.battleId)?.battle?.tickCount ?? null;
  const battleTick = () => (scrubTick != null ? scrubTick : liveTick());
  const invalidateFutureTape = (curTick) => {
    markerScanToken++;
    prebaking = false;
    activeBakeBattle = null;
    tapeEndTick = null;
    const t = Math.max(0, Math.round(Number(curTick) || 0));
    rewindTape.truncateAfter(t);
    setBakeBadge('Live · modified');
    renderTl();
  };
  const renderControls = () => {
    const activeBattle = !!runner;
    for (const el of document.querySelectorAll('.sb-battle-only')) el.hidden = !activeBattle;
    if ($('clear')) $('clear').hidden = activeBattle;
    if ($('jt-toggle')) $('jt-toggle').hidden = !activeBattle;
    $('pause').disabled = !inBattle();
    $('pause').textContent = paused ? 'Resume' : 'Pause';
    $('step1').disabled = $('step10').disabled = !inBattle() || !paused;
    const bounds = rewindTape.bounds();
    const cur = battleTick();
    const canBack = hasBattle() && bounds.count > 0 && cur != null && cur > Math.max(1, bounds.minTick);
    if ($('step-1')) $('step-1').disabled = !canBack;
    if ($('step-10')) $('step-10').disabled = !canBack;
    $('cast-all').disabled = !inBattle() || scrubTick != null;
    const tick = runner ? battleTick() : null;
    const isRewound = (scrubTick != null && (liveTick() == null || scrubTick < liveTick())) || (paused && rewoundFlag);
    if ($('tick')) {
      $('tick').textContent = tick != null ? `Battle time ${(tick / 30).toFixed(2)} s · tick ${tick}${isRewound ? ' · rewound' : paused ? ' · paused' : ''}` : '';
      $('tick').classList.toggle('is-rewound', isRewound);
    }
  };
  const applyScrubUiState = (hit, targetTick, curLive, { lightUi = false } = {}) => {
    rewoundFlag = curLive == null || targetTick < curLive;
    rewoundMeter = hit.frame.meter ? { ...hit.frame.meter, title: `${waveTitle()} · ${(targetTick / 30).toFixed(1)} s` } : null;
    if (Array.isArray(hit.frame.snap?.units)) {
      snapUnits = new Map(hit.frame.snap.units.filter(Array.isArray).map((t) => [t[0], t]));
    }
    lastRenderedTick = targetTick;
    tl.snapTick = targetTick;
    if ($('goto')) $('goto').value = tickText(targetTick);
    if (lightUi) {
      const isRewound = (scrubTick != null && (curLive == null || scrubTick < curLive)) || (paused && rewoundFlag);
      if ($('tick')) {
        $('tick').textContent = `Battle time ${(targetTick / 30).toFixed(2)} s · tick ${targetTick}${isRewound ? ' · rewound' : paused ? ' · paused' : ''}`;
        $('tick').classList.toggle('is-rewound', isRewound);
      }
      renderTl();
      if (meterShown()) renderUi();
      return;
    }
    renderControls();
    renderTl();
    renderUi();
    inspector?.refresh?.();
  };
  const settleVfxAt = (tick) => {
    if (!hasBattle()) return false;
    const hit = rewindTape.window(tick, { prerollSec: 1.8 });
    if (!hit?.frame?.snap) return false;
    const targetTick = hit.frame.tick;
    const curLive = liveTick();
    view.seekSnapshot?.(hit.frame.snap, {
      prevSnap: hit.prevFrame?.snap || null,
      spawns: hit.spawns,
      spawnTimes: hit.spawnTimes,
      prerollFrames: hit.prerollFrames,
      prerollEvents: hit.prerollEvents,
      seedEvents: hit.seedEvents,
      animPoses: rewindTape.getAnimPoses(targetTick),
      poseHints: rewindTape.poseHintsAt(targetTick, hit.frame.snap, hit.prevFrame?.snap),
      lightSeek: false,
      clearFx: true,
    });
    if (scrubTick === targetTick || (scrubTick == null && targetTick === curLive)) {
      applyScrubUiState(hit, targetTick, curLive);
    }
    return true;
  };
  const scrubTo = (tick, { dragging = false, settleVfx = !dragging } = {}) => {
    if (!hasBattle()) return false;
    const b = rewindTape.bounds();
    if (b.count === 0 || b.minTick == null || b.maxTick == null) return false;
    const clamped = Math.max(b.minTick, Math.min(b.maxTick, Math.round(Number(tick) || 0)));
    const hit = rewindTape.at(clamped);
    if (!hit?.frame?.snap) return false;
    const targetTick = hit.frame.tick;
    clearTimeout(vfxSettleTimer);
    vfxSettleTimer = 0;
    const curLive = liveTick();
    paused = true;
    runner?.setPaused?.(true);
    view.setFrozen?.(true);
    audio.setBattlePaused?.(true);
    scrubTick = curLive != null && targetTick === curLive && !runner?.state?.()?.done ? null : targetTick;

    const prevTick = lastRenderedTick;
    const maxInc = dragging ? 6 : 30;
    if (prevTick != null && targetTick > prevTick && targetTick - prevTick <= maxInc) {
      const delta = rewindTape.range(prevTick, targetTick);
      if (delta.frames.length) {
        view.seekSnapshot?.(hit.frame.snap, {
          spawns: delta.spawns,
          prerollFrames: delta.frames,
          prerollEvents: delta.events,
          incremental: true,
          skipBoardDraw: dragging,
          clearFx: false,
        });
        const captured = view.captureAnimPoses?.();
        if (captured?.size) rewindTape.recordAnimPoses(targetTick, captured);
        applyScrubUiState(hit, targetTick, curLive, { lightUi: dragging });
        return true;
      }
    }

    if (dragging || !settleVfx) {
      const nowMs = performance.now();
      const paceMs = Math.min(60, Math.max(24, lastDragVfxMs * 2));
      const runLiveVfx = dragging && (lastDragVfxMs <= 14 || (nowMs - lastDragVfxAt) >= paceMs);
      const win = runLiveVfx ? rewindTape.window(targetTick, { prerollSec: 0.9, stepStride: 2 }) : null;
      if (win?.frame?.snap) {
        const t0 = performance.now();
        view.seekSnapshot?.(win.frame.snap, {
          prevSnap: win.prevFrame?.snap || null,
          spawns: win.spawns,
          spawnTimes: win.spawnTimes,
          prerollFrames: win.prerollFrames,
          prerollEvents: win.prerollEvents,
          seedEvents: win.seedEvents,
          animPoses: rewindTape.getAnimPoses(targetTick),
          poseHints: rewindTape.poseHintsAt(targetTick, win.frame.snap, win.prevFrame?.snap),
          lightSeek: false,
          skipBoardDraw: true,
          clearFx: true,
        });
        const dtMs = performance.now() - t0;
        lastDragVfxMs = lastDragVfxMs ? lastDragVfxMs * 0.6 + dtMs * 0.4 : dtMs;
        lastDragVfxAt = performance.now();
      } else {
        view.seekSnapshot?.(hit.frame.snap, {
          prevSnap: hit.prevFrame?.snap || null,
          spawns: hit.spawns,
          spawnTimes: hit.spawnTimes,
          animPoses: rewindTape.getAnimPoses(targetTick),
          poseHints: rewindTape.poseHintsAt(targetTick, hit.frame.snap, hit.prevFrame?.snap),
          lightSeek: true,
          clearFx: !dragging,
        });
      }
      vfxSettleTimer = setTimeout(() => {
        vfxSettleTimer = 0;
        if (hasBattle() && scrubTick === targetTick) settleVfxAt(targetTick);
      }, 140);
      applyScrubUiState(hit, targetTick, curLive, { lightUi: dragging });
      return true;
    }
    if (!settleVfxAt(targetTick)) applyScrubUiState(hit, targetTick, curLive);
    return true;
  };
  const resyncLiveTo = async (targetTick, { keepPaused = false, markRewound = false } = {}) => {
    if (resyncing || !lastBattleSpec) return false;
    resyncing = true;
    resyncMuteView = true;
    clearTimeout(vfxSettleTimer);
    vfxSettleTimer = 0;
    try {
      const keepTick = Math.max(0, Math.round(targetTick));
      const alreadyAtTick = scrubTick != null && scrubTick === keepTick;
      const preWin = rewindTape.has(keepTick) ? rewindTape.window(keepTick, { prerollSec: 1.8 }) : null;
      scrubTick = null;
      rewoundMeter = null;
      await fight({ at: keepTick, silentResync: true, startPaused: true });
      const rem = keepTick - (liveTick() ?? keepTick);
      if (rem > 0 && runner?.stepPaused) {
        runner.stepPaused(rem);
        for (let i = 0; i < 60 && runner && !runner.state?.()?.done && (liveTick() ?? keepTick) < keepTick; i++) {
          await new Promise((r) => setTimeout(r, 2));
        }
      }
      const exactHit = rewindTape.at(keepTick);
      const restoreSnap = exactHit?.frame?.snap || preWin?.frame?.snap || null;
      resyncMuteView = false;
      if (alreadyAtTick && restoreSnap) {
        view.pushSnapshot?.(restoreSnap);
        tlSnap(restoreSnap);
      } else if (preWin && restoreSnap) {
        const frames = [...preWin.prerollFrames];
        if (exactHit?.frame?.snap && (!frames.length || exactHit.frame.tick > frames[frames.length - 1].tick)) {
          frames.push(exactHit.frame);
        }
        view.seekSnapshot?.(restoreSnap, {
          prevSnap: preWin.prevFrame?.snap || null,
          spawns: exactHit?.spawns?.length ? exactHit.spawns : preWin.spawns,
          spawnTimes: { ...preWin.spawnTimes, ...(exactHit?.spawnTimes || {}) },
          prerollFrames: frames,
          prerollEvents: preWin.prerollEvents,
          seedEvents: preWin.seedEvents,
          animPoses: rewindTape.getAnimPoses(keepTick),
          poseHints: rewindTape.poseHintsAt(keepTick, restoreSnap, preWin.prevFrame?.snap || null),
          clearFx: true,
        });
      }
      lastRenderedTick = keepTick;
      rewoundFlag = !!(keepPaused && markRewound);
      if (!keepPaused && inBattle()) {
        rewoundFlag = false;
        paused = false;
        runner.setPaused(false);
        view.setFrozen?.(false);
        audio.setBattlePaused?.(false);
      }
      renderControls();
      renderTl();
      inspector?.refresh?.();
      return true;
    } finally {
      resyncMuteView = false;
      resyncing = false;
    }
  };
  const setPause = async (on) => {
    const wantPause = !!on;
    clearTimeout(vfxSettleTimer);
    vfxSettleTimer = 0;
    if (!wantPause && scrubTick != null) {
      await resyncLiveTo(scrubTick, { keepPaused: false });
      return;
    }
    if (!wantPause) rewoundFlag = false;
    paused = wantPause && inBattle();
    if (runner) runner.setPaused(paused);
    view.setFrozen?.(paused);
    audio.setBattlePaused?.(paused);
    renderControls();
    inspector?.refresh?.();
  };
  const castAllSkills = () => {
    if (!inBattle() || scrubTick != null) return 0;
    const battle = runner?._entries?.get(runner.state?.()?.battleId)?.battle;
    if (!battle) return 0;
    let count = 0;
    for (const u of Array.isArray(battle.allyUnits) ? battle.allyUnits : []) {
      if (!u || u.kind !== 'op' || u.ownerId !== myId || !u.alive || !u.deployed) continue;
      const sk = u.skill;
      if (!sk || sk.noSkill || sk.kind === 'passive' || sk.active) continue;
      if (sk.activate?.('sandbox', { free: true })) count++;
    }
    if (count > 0) invalidateFutureTape(battleTick() ?? 0);
    if (paused) view.debug?.inspect?.redraw?.();
    status(count ? `Activated ${count} skill${count === 1 ? '' : 's'}.` : 'No inactive ally skills to activate.');
    return count;
  };
  $('cast-all').onclick = castAllSkills;
  // ---- the boss field's camera (the match's ‹ › pill, battle/observe.js layerCamera): own half / whole field / partner's
  let battleField = null;
  let camLayer = 'ALL';
  const setCamLayer = (k, move = true) => {
    camLayer = k;
    const split = !!(battleField && (W.BOSS_KINDS.has(battleField.kind) || battleField.kind === 'unite'));
    if (move && split) view.setCamera(camKindOf(battleField.kind), layerCamera(battleField, k, 'L'));
    $('cam-row').hidden = !(runner && split);
    for (const [id, key] of [['cam-L', 'L'], ['cam-ALL', 'ALL'], ['cam-R', 'R']]) $(id).setAttribute('aria-pressed', String(camLayer === key));
  };
  $('cam-L').onclick = () => setCamLayer('L');
  $('cam-ALL').onclick = () => setCamLayer('ALL');
  $('cam-R').onclick = () => setCamLayer('R');
  const stepFrames = async (n) => {
    const delta = Math.trunc(Number(n) || 0);
    if (!delta || !hasBattle()) return;
    if (delta < 0) {
      const cur = battleTick();
      const b = rewindTape.bounds();
      if (cur == null || b.minTick == null) return;
      const targetTick = Math.max(Math.max(1, b.minTick), cur + delta);
      if (rewindTape.has(targetTick)) {
        scrubTo(targetTick, { dragging: false, settleVfx: false });
        return;
      }
      await resyncLiveTo(targetTick, { keepPaused: true, markRewound: true });
      return;
    }
    if (!paused) return;
    rewoundFlag = false;
    if (scrubTick != null) {
      const next = scrubTick + delta;
      if (rewindTape.has(next)) {
        scrubTo(next, { dragging: false, settleVfx: true });
        return;
      }
      if (tapeEndTick != null && scrubTick >= tapeEndTick) {
        renderControls();
        return;
      }
      await resyncLiveTo(scrubTick, { keepPaused: true });
    }
    if (runner?.stepPaused?.(delta)) {
      renderControls();
      inspector?.refresh?.();
    }
  };
  $('pause').onclick = () => setPause(!paused);
  $('step1').onclick = () => stepFrames(1);
  $('step10').onclick = () => stepFrames(10);
  if ($('step-1')) $('step-1').onclick = () => stepFrames(-1);
  if ($('step-10')) $('step-10').onclick = () => stepFrames(-10);

  // ---- canvas wheel zoom & middle/right-drag pan (prep, live combat, & paused) -------------------------
  const fieldEl = $('field');
  fieldEl.addEventListener('wheel', (e) => {
    if (facing || (inspector?.isPickerActive?.() && (e.ctrlKey || e.metaKey))) return;
    const camApi = view.debug?.inspect?.camera;
    if (!camApi?.zoomAt) return;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    camApi.zoomAt(factor, e.clientX, e.clientY);
    e.preventDefault();
  }, { passive: false });

  let camPan = null;
  fieldEl.addEventListener('pointerdown', (e) => {
    if ((e.button !== 1 && e.button !== 2) || facing) return;
    const camApi = view.debug?.inspect?.camera;
    if (!camApi?.panBy) return;
    camPan = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    try { fieldEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    e.stopPropagation();
    e.preventDefault();
  }, { capture: true });
  fieldEl.addEventListener('pointermove', (e) => {
    if (!camPan || camPan.id !== e.pointerId) return;
    const dx = e.clientX - camPan.x;
    const dy = e.clientY - camPan.y;
    if (!camPan.moved && Math.hypot(dx, dy) < 3) return;
    camPan.moved = true;
    camPan.x = e.clientX;
    camPan.y = e.clientY;
    view.debug?.inspect?.camera?.panBy?.(dx, dy);
  });
  const endCamPan = (e) => {
    if (!camPan || (e && camPan.id !== e.pointerId)) return;
    const wasMoved = camPan.moved;
    camPan = null;
    if (wasMoved) {
      const suppress = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
      fieldEl.addEventListener('contextmenu', suppress, { capture: true, once: true });
      setTimeout(() => fieldEl.removeEventListener('contextmenu', suppress, { capture: true }), 120);
    }
  };
  fieldEl.addEventListener('pointerup', endCamPan);
  fieldEl.addEventListener('pointercancel', endCamPan);

  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName || '') || e.target?.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'i' || e.key === 'I')) {
      if (typing) return;
      e.preventDefault();
      inspector?.toggle?.();
      return;
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'i' || e.key === 'I') {
      e.preventDefault();
      inspector?.togglePicker?.();
      return;
    }
    if (e.key === 'h' || e.key === 'H') {
      e.preventDefault();
      setHudHidden(!document.body.classList.contains('sb-hud-hidden'));
      return;
    }
    if (e.key === 'Escape') {
      if ($('match-backdrop') && !$('match-backdrop').hidden) {
        $('match-backdrop').hidden = true;
        return;
      }
      if ($('keys-popover') && !$('keys-popover').hidden) {
        setKeysMenuOpen(false);
        return;
      }
      if ($('view-popover') && !$('view-popover').hidden) {
        setViewMenuOpen(false);
        return;
      }
      if (document.body.classList.contains('sb-hud-hidden')) {
        setHudHidden(false);
        return;
      }
      if (equipBrush) {
        setEquipBrush(null);
        return;
      }
    }
    if (e.key === 'r' || e.key === 'R') {
      view.debug?.inspect?.camera?.reset?.();
      view.debug?.inspect?.redraw?.();
      showToast('Camera reset', 1200);
      return;
    }
    if (!inBattle()) return;
    if (e.code === 'Space') { e.preventDefault(); setPause(!paused); }
    else if (e.key === '.') stepFrames(1);
    else if (e.key === '>') stepFrames(10);
    else if (e.key === ',') stepFrames(-1);
    else if (e.key === '<') stepFrames(-10);
  });
  const changed = () => { sync(); refreshPicker(); syncBoardSwitcherUi?.(); prep(); renderBonds(); status(summary()); };

  // ---- the direction step (the match's wheel, ui/facingWheel.js): after a legal drop on a board tile ---------------
  const wheelHost = document.body.appendChild(document.createElement('div'));
  const closeWheel = () => {
    facing = null;
    sb.facing = null;
    document.body.classList.remove('is-facing-wheel');
    render(null, wheelHost);
  };
  const openFacing = (uid, target, pending = null) => {
    if (pending?.pendingUnit) {
      facing = {
        uid: '__extDrag',
        target: { area: 'board', row: target.row, col: target.col },
        prevDir: 'RIGHT',
        pendingUnit: pending.pendingUnit,
        pendingRec: pending.pendingRec,
        previewUid: pending.previewUid,
      };
      sb.facing = facing;
      document.body.classList.add('is-facing-wheel');
      renderUi();
      showRange(view, null, 0, 0, null, SEL_RANGE);
      audio.sfx('pick', { volume: 0.5 });
      const rec = pending.pendingRec;
      const grid = previewGrid({ getChess: () => rec }, { kind: 'chess', id: pending.pendingUnit.chessId });
      render(html`<${FacingWheel} key=${`ext:${target.row},${target.col}`} view=${view} row=${target.row} col=${target.col}
        grid=${grid} name=${nameOf(rec)} onPreview=${(dir) => view.setPieceDir?.('__extDrag', dir || 'RIGHT')}
        onCommit=${commitFacing} onCancel=${cancelFacing} />`, wheelHost);
      return;
    }
    const src = locate(uid);
    if (!src) return;
    const rec = recordOf(src.u);
    facing = { uid, target: { area: 'board', row: target.row, col: target.col }, prevDir: src.u.dir || 'RIGHT' };
    sb.facing = facing;
    document.body.classList.add('is-facing-wheel');
    renderUi();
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
    if (f.pendingUnit) {
      view.clearExternalDrag?.();
      if (f.previewUid != null) skinByUid.delete(f.previewUid);
      f.pendingUnit.row = f.target.row;
      f.pendingUnit.col = f.target.col;
      f.pendingUnit.dir = DIRS.includes(dir) ? dir : 'RIGHT';
      board.push(f.pendingUnit);
      ui.unit = uidOf(f.pendingUnit);
      rightDismissed = false;
      rightTab = 'unit';
      changed();
      syncOpPalette();
      return;
    }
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
    if (f.pendingUnit) {
      view.clearExternalDrag?.();
      if (f.previewUid != null) skinByUid.delete(f.previewUid);
      audio.sfx('back', { volume: 0.5 });
      renderUi();
      return;
    }
    setPieceDir(view, f.uid, f.prevDir);
    holdPiece(view, f.uid, null);
    audio.sfx('back', { volume: 0.5 });
    prep();
    renderUi();
  }

  const createUnitFromPick = (p, isDiy) => {
    const u = {
      chessId: p.chessId,
      ...(isDiy ? { diy: { charId: p.charId, skillIndex: 0, uniEquipId: null } } : null),
      skillIndex: 0,
      dir: 'RIGHT',
      skin: null,
      items: [],
      module: null,
      sp: null,
    };
    return applyDefaultLoadout(u, p.rec, { isDiy, locked: p.locked });
  };
  const autoPlaceOperator = (mode = 'board') => {
    const p = pick();
    if (!p) return null;
    const u = createUnitFromPick(p, !current?.chess);
    let placedOnBoard = false;
    if (mode === 'board') {
      const taken = new Set(board.map((x) => `${x.row},${x.col}`));
      const pos = pickAutoPlaceTile(p.rec, tiles, taken, allows);
      if (pos) {
        [u.row, u.col] = pos;
        board.push(u);
        placedOnBoard = true;
      }
    }
    if (!placedOnBoard) {
      const idx = freeBenchSlot();
      if (idx < 0) {
        status('Board and bench are full: remove an operator first.', true);
        return null;
      }
      bench[idx] = u;
    }
    ui.unit = uidOf(u);
    rightDismissed = false;
    rightTab = 'unit';
    changed();
    status(placedOnBoard
      ? `${nameOf(p.rec)} placed on row ${u.row}, col ${u.col}. Adjust facing or loadout on the right.`
      : `${nameOf(p.rec)} placed on the bench. Drag onto a highlighted tile.`);
    return u;
  };
  if ($('op-place')) $('op-place').onclick = () => autoPlaceOperator('board');
  $('op-add').onclick = () => autoPlaceOperator('bench');

  const importLoadoutText = async (text) => {
    const trimmed = String(text || '').trim();
    if (!trimmed) {
      status('Paste exported loadout JSON first.', true);
      return false;
    }
    try {
      const res = readBackup(trimmed);
      if (!res.ok) {
        status(res.error || 'Could not parse JSON backup.', true);
        return false;
      }
      let updated = 0;
      if (res.parts.loadout) {
        const lp = res.parts.loadout;
        const byChar = lp.byChar || {};
        const ops = lp.ops || {};
        const entries = lp.entries || {};
        const nextByChar = { ...gameLoadoutState.byChar, ...byChar };
        const nextEntries = { ...gameLoadoutState.entries, ...entries };
        const nextOps = { ...gameLoadoutState.ops, ...ops };
        gameLoadoutState.byChar = nextByChar;
        gameLoadoutState.entries = nextEntries;
        gameLoadoutState.ops = nextOps;
        savePref(LOADOUT_PREF, toStored(nextByChar, nextOps, nextEntries));
        updated += Object.keys(byChar).length + Object.keys(entries).length;
      }
      if (res.parts.outfits) {
        const nextOutfits = { ...gameLoadoutState.outfits, ...cleanOutfits(res.parts.outfits.outfits) };
        gameLoadoutState.outfits = nextOutfits;
        savePref(OUTFITS_PREF, { v: 1, outfits: nextOutfits });
        updated += Object.keys(res.parts.outfits.outfits || {}).length;
      }
      if (!res.parts.loadout && !res.parts.outfits) {
        status('No loadout or skin data found in that JSON.', true);
        return false;
      }
      if (isLoopbackHost) {
        await fetch(genUrl('/dev/loadout.json'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            byChar: gameLoadoutState.byChar,
            entries: gameLoadoutState.entries,
            ops: gameLoadoutState.ops,
            outfits: gameLoadoutState.outfits,
            skins: gameLoadoutState.skins,
          }),
        }).catch(() => null);
      }
      updateLoadoutSyncUi();
      status(`Imported game loadout JSON (${updated} entries saved locally${isLoopbackHost ? ' & synced across localhost ports' : ''}).`);
      return true;
    } catch (err) {
      status(`Import failed: ${err?.message || err}`, true);
      return false;
    }
  };
  if ($('loadout-import-btn') && $('loadout-import-file')) {
    $('loadout-import-btn').onclick = () => $('loadout-import-file').click();
    $('loadout-import-file').onchange = async (e) => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (!f) return;
      await importLoadoutText(await f.text());
    };
  }
  if ($('loadout-paste-btn') && $('loadout-paste-wrap') && $('loadout-paste-text')) {
    const closePaste = () => {
      $('loadout-paste-wrap').hidden = true;
      $('loadout-paste-text').value = '';
    };
    const applyPaste = async () => {
      if (await importLoadoutText($('loadout-paste-text').value)) closePaste();
    };
    $('loadout-paste-btn').onclick = () => {
      const wrap = $('loadout-paste-wrap');
      wrap.hidden = !wrap.hidden;
      if (!wrap.hidden) $('loadout-paste-text').focus();
    };
    if ($('loadout-paste-cancel')) $('loadout-paste-cancel').onclick = closePaste;
    if ($('loadout-paste-apply')) $('loadout-paste-apply').onclick = applyPaste;
    $('loadout-paste-text').addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        applyPaste();
      }
    });
  }
  if ($('loadout-sync-board')) {
    $('loadout-sync-board').onclick = () => {
      refreshGameLoadoutFromLocal();
      let count = 0;
      for (const u of [...board, ...bench.filter(Boolean)]) {
        const rec = recordOf(u);
        if (!rec) continue;
        const prevSkin = u.skin || null;
        applyDefaultLoadout(u, rec, { isDiy: !!u.diy, useSaved: true });
        if ((u.skin || null) !== prevSkin) delete u.uid;
        count++;
      }
      if (ui.unit != null) {
        const cur = board.find((u) => !u.uid) || null;
        if (cur) ui.unit = uidOf(cur);
      }
      changed();
      updateLoadoutSyncUi();
      status(`Synced saved game loadout onto ${count} unit${count === 1 ? '' : 's'}.`);
    };
  }

  // ---- core bond presets: every operator of a core bond at once (the pool's chess carrying it; Custom Squad picks are
  // not added) — free board tiles first, melee operators before ranged ones so they keep the melee tiles, ranged ones on
  // ranged tiles while there are any; the rest on the bench. An operator already on the board or the bench is skipped.
  const membersOf = (bondId) => data.list('chess').filter((c) => c && c.visible && !c.isGolden && !c.isDiy && c.charId && c.bonds?.includes(bondId))
    .sort((a, b) => Number(a.position !== 'MELEE') - Number(b.position !== 'MELEE') || a.tier - b.tier || nameOf(a).localeCompare(nameOf(b)));
  const addBond = (bondId, elite = false) => {
    const baseOf = (u) => data.lookup('chess', u.chessId)?.baseId || u.chessId;
    const have = new Set([...board, ...bench.filter(Boolean)].filter((u) => !u.diy).map(baseOf));
    const taken = new Set(board.map((u) => `${u.row},${u.col}`));
    let onBoard = 0, onBench = 0, left = 0;
    for (const c of membersOf(bondId)) {
      if (have.has(c.chessId)) continue;
      const rec = (elite && c.goldenId && data.lookup('chess', c.goldenId)) || c;
      const u = applyDefaultLoadout({ chessId: rec.chessId, skillIndex: 0, dir: 'RIGHT', skin: null, items: [], module: null, sp: null }, rec, { isDiy: false });
      const pos = pickAutoPlaceTile(rec, tiles, taken, allows);
      if (pos) { [u.row, u.col] = pos; taken.add(`${pos[0]},${pos[1]}`); board.push(u); onBoard++; continue; }
      const idx = freeBenchSlot();
      if (idx >= 0) { bench[idx] = u; onBench++; } else left++;
    }
    changed();
    const n = onBoard + onBench;
    status(n ? `${bondName(bondId)}: ${onBoard} on the board${onBench ? `, ${onBench} on the bench` : ''}${left ? ` (${left} did not fit: the bench is full)` : ''}.`
      : left ? `${bondName(bondId)}: no room left (board and bench are full).` : `${bondName(bondId)}: everyone is already placed.`);
    return { onBoard, onBench, left };
  };
  sb.addBond = addBond;
  sb.ui = ui;
  sb.click = onPieceClick;
  sb.open = (uid) => onPieceClick({ uid });
  sb.speed = () => speed;
  sb.camLayer = (k) => setCamLayer(k);
  sb.boardUids = () => board.map((u) => uidOf(u));
  sb.meter = () => readMeter();
  $('meter').onchange = () => renderUi();
  if ($('meter-toggle')) {
    $('meter-toggle').onclick = () => {
      $('meter').checked = !$('meter').checked;
      renderUi();
    };
  }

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
        const idx = freeBenchSlot();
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
  view.on('tileClick', (ev) => {
    if (!runner && !facing && $('dev-click-toggle')?.checked && ev && Number.isInteger(ev.row) && Number.isInteger(ev.col)) {
      const stageRow = onBoss(template) ? ev.row - 7 : ev.row;
      const hitDev = SM.stageDeviceCatalog(baseStage).find((d) => d.row === stageRow && d.col === ev.col);
      if (hitDev) {
        const curActive = Object.hasOwn(rmState.manualDeviceOverrides, hitDev.alias)
          ? rmState.manualDeviceOverrides[hitDev.alias]
          : hitDev.defaultActive;
        rmState.manualDeviceOverrides[hitDev.alias] = !curActive;
        applyStageOverrides();
        status(`${hitDev.alias}: ${rmState.manualDeviceOverrides[hitDev.alias] ? 'ON' : 'OFF'}.`);
        return;
      }
    }
    if (ui.target || ui.unit != null) { ui.target = null; ui.unit = null; renderUi(); }
  });
  // the plates hide while a piece is dragged (the match's underframe does)
  view.on('pieceDragStart', () => { dragging = true; renderUi(); });
  view.on('pieceDragEnd', () => { dragging = false; renderUi(); });
  sb.drop = onDrop;   // (tests: the drop the view would emit)
  sb.canPlace = canPlace;
  $('clear').onclick = () => { board = []; bench.fill(null); changed(); };
  /** Another wave of this map, in place (the board, the bench and the stacks stay; between the normal and the boss field,
   *  the units standing where the other field has no tile for them go back to the bench, or off it when it is full). */
  let syncWaveContext = () => {};
  const setWave = (id) => {
    if (facing) return;
    const was = fieldOf(template);
    ({ waveId, preset, template, wave } = waveOf(id));
    myId = template.spec.players?.[0]?.playerId ?? 'sandbox';
    if (template.spec.stageId && data.lookup('stages', template.spec.stageId)) {
      baseStage = data.lookup('stages', template.spec.stageId);
      if ($('map').value !== template.spec.stageId && maps.includes(template.spec.stageId)) $('map').value = template.spec.stageId;
    }
    stage = effectiveStage(baseStage, { deviceOverrides: activeDevOverrides() });
    view.setStage(stage);
    let benched = 0;
    if (fieldOf(template) !== was || template.live || String(waveId).startsWith('replay:')) {
      tiles = deployMap(stage, { field: fieldOf(template), deviceOverrides: activeDevOverrides() });
      catalogue = catalogueOf(template);
      fillRoutes();
      for (const u of board.filter((x) => !allows(recordOf(x), `${x.row},${x.col}`))) {
        board = board.filter((x) => x !== u);
        const idx = freeBenchSlot();
        if (idx >= 0) { delete u.row; delete u.col; u.dir = 'RIGHT'; bench[idx] = u; }
        benched++;
      }
    }
    sb.benched = benched;
    $('enemies').value = waveId;
    $('preset-name').value = preset ? preset.name : '';
    if (waveId === W.EMPTY) { $('wave-edit').open = true; setTab('wave', false); }
    gains = null;
    setBankable(false);
    fillVariants();
    sync();
    renderWave();
    renderDevicesUi();
    updateBossPoolReadout();
    syncWaveContext(waveId);
    prep();
    renderBonds();
  };
  $('enemies').onchange = () => {
    setWave($('enemies').value);
    status(`${waveTitle()} loaded.${sb.benched ? ` ${sb.benched} unit${sb.benched === 1 ? '' : 's'} had no tile on this field: back to the bench.` : ''}${onBoss(template) ? ' Boss fields gain no stacks in battle (the official rule).' : ''}`);
  };
  if ($('wave-dummy')) {
    $('wave-dummy').onclick = () => {
      setWave(DUMMY_WAVE);
      status('Quick Dummy wave loaded (high-HP punching bag on first ground route).');
    };
  }
  // the variant picker: the enemy types this round can draw (official EN names, data/i18n factions), then the type's
  // entries (its special enemy; "Random" = the official weighted draw); "Official pick" keeps the captured round
  const variantName = (type) => data.get('factions')?.types?.[type]?.name || type;
  const enemyName = (key) => nameOf(data.lookup('enemies', key)) || key;
  function fillVariants() {
    const srcBtn = document.querySelector('#wave-source button[aria-pressed="true"]')?.dataset.src;
    const liveKind = $('live-kind')?.value || rmState.kind;
    const isLiveNormal = (srcBtn === 'live' && liveKind === 'normal')
      || (String(waveId || '').startsWith('live:') && (template?.kind === 'normal'));
    const isCapturedRound = !isLiveNormal && !preset && waveId !== W.EMPTY && waveId !== DUMMY_WAVE && !template?.live;
    let list = [];
    let cap = null;
    if (isLiveNormal && variantKit) {
      const liveGd = liveGameData(rmState.modeId, rmState.rules) || variantKit.gd;
      const rNum = Number($('live-round')?.value) || template?.round || rmState.round;
      list = V.variantList(variantKit.waves, liveGd, rNum);
    } else if (isCapturedRound) {
      list = variantsOf(template, true);
      cap = list.length ? V.capturedVariant(variantKit.waves, variantKit.gd, template.spec.round, template.spec.spawns) : null;
    }
    const baseLabel = isLiveNormal ? 'Random type' : (cap ? `Official pick (${variantName(cap.type)})` : 'Official pick');
    $('variant').replaceChildren(new Option(baseLabel, V.OFFICIAL), ...list.map((v) => new Option(variantName(v.type), v.type)));
    const activeType = isLiveNormal ? (variant.type || (String(waveId || '').startsWith('live:') ? template?.variantType : '') || '') : (wave.pick?.type || '');
    const v = activeType ? list.find((x) => x.type === activeType) : null;
    $('variant').value = v ? v.type : V.OFFICIAL;
    $('variant').disabled = !list.length;
    const pickedKey = wave.pick?.key || (String(waveId || '').startsWith('live:') ? template?.entryKey : '') || '';
    $('variant-entry').replaceChildren(new Option(v && pickedKey ? `Random (${enemyName(pickedKey)})` : 'Random', ''), ...(v ? v.entries.map((e) => new Option(enemyName(e.key), e.key)) : []));
    $('variant-entry').value = v && v.entries.some((e) => e.key === variant.entry) ? variant.entry : '';
    $('variant-entry').disabled = !v;
  }
  fillVariants();
  const pickVariant = (type, entry) => {
    if (facing) return;
    variant = { type: type || V.OFFICIAL, entry: type ? entry || '' : '' };
    const srcBtn = document.querySelector('#wave-source button[aria-pressed="true"]')?.dataset.src;
    if (srcBtn === 'live' || String(waveId || '').startsWith('live:')) {
      generateLiveWaveAndApply({ variantType: variant.type || null, entryKey: variant.entry || null });
      return;
    }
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
  // the frame rate, the units' renderer (render/spinegpu.js) and the effects' crowd budget (render/vfx/system.js), each second
  setInterval(() => {
    const st = view.stats?.();
    if (!st) return;
    const fx = st.officialFx;
    $('perf').textContent = `${Math.round(st.fps)} fps · ${st.units} units · ${st.spineGpu ? 'GPU skinning' : 'pixi-spine (CPU)'}`
      + (fx ? ` · effects ${fx.effects}, particles ${fx.particles}` : '');
  }, 1000);

  /** Start the battle — `at` (a tick): already at that moment, paused there (Go to / &at=, see the header). */
  const fight = async ({ at = null, lead = 30, stopWhen = null, startPaused = false, silentResync = false } = {}) => {
    if (facing) return;
    if (!silentResync) {
      markerScanToken++;
      flushEditedBoard();
    }
    if (!(Number.isInteger(at) && at >= 0)) at = null;
    if (at === 0 && !silentResync) at = null;
    const useReplayVerbatim = !!(rmState.replay?.spec && !rmState.replay.dirty);
    if (!silentResync && !useReplayVerbatim && !board.length) { status(bench.some(Boolean) ? 'Drag an operator from the bench onto the board first.' : 'Add at least one operator first.', true); return; }
    if (!silentResync && !useReplayVerbatim && !wave.spawns.length) { status('The wave is empty: add an enemy under "Edit wave" first.', true); $('wave-edit').open = true; setTab('wave', false); return; }
    if (runner) { try { runner.dispose(); } catch { /* ignore */ } }
    stopBattleAudio();
    const goldenSet = new Set(data.list('chess').filter((c) => c?.isGolden).map((c) => c.chessId));
    const st = bondState();
    const curBonds = st ? BM.bondSnapshot(st.bonds) : (template.spec.players?.[0]?.bonds || {});
    const bandRec = rmState.bandId ? data.lookup('bands', rmState.bandId) : null;
    const bandProgress = SM.buildBandProgress(rmState.bandId, rmState.bandProgressCfg, bandRec);
    const devOverrides = activeDevOverrides();
    const curEffects = rmState.playerEffects.map((e) => ({ ...e }));

    let spec;
    if (silentResync && lastBattleSpec) {
      spec = JSON.parse(JSON.stringify(lastBattleSpec));
      spec.battleId = `sandbox.${Date.now()}`;
    } else if (useReplayVerbatim) {
      spec = JSON.parse(JSON.stringify(rmState.replay.spec));
      spec.battleId = `sandbox.${Date.now()}`;
      myId = spec.players?.[0]?.playerId ?? myId;
      skinByUid.clear();
      for (const u of board) if (u.skin) skinByUid.set(uidOf(u), u.skin);
    } else if (simExtras?.buildBattleSpec && (template.live || template.kind === 'unite' || onBoss(template) || rmState.grandAlliance || rmState.oneForAll || rmState.bossPartnerOn || rmState.morphPlus || Object.keys(SM.rulesInForce(rmState.rules)).length || rmState.bandId || curEffects.length || Object.keys(devOverrides).length)) {
      const battleGd = liveGameData(template.modeId || rmState.modeId, rmState.rules) || variantKit?.gd || null;
      const specSpawns = wave.spawns.map((s) => ({ ...JSON.parse(JSON.stringify(s)), ownerPlayerId: s.ownerPlayerId || myId }));
      const partnerUnits = rmState.bossPartnerOn && rmState.partnerBoard.length
        ? rmState.partnerBoard
        : (!template.live && onBoss(template) && template.spec.players?.[1]?.units?.length ? template.spec.players[1].units : null);
      spec = SM.assembleRealMatchSpec({
        buildBattleSpecFn: simExtras.buildBattleSpec,
        gd: battleGd,
        computeBondsFn: BM?.computeBonds || null,
        bossPoolHpFn: simExtras.bossPoolHp,
        bossRiskConfigFn: simExtras.bossRiskConfig,
        initialRiskViewFn: simExtras.initialRiskView,
        battleId: `sandbox.${Date.now()}`,
        fieldId: template.spec.fieldId || 'sandbox',
        kind: template.kind || 'normal',
        modeId: template.modeId || template.spec.modeId || rmState.modeId,
        round: template.round || template.spec.round || rmState.round,
        seed: rmState.seed || template.spec.seed || 1,
        stageId: stage?.id || template.spec.stageId,
        bossId: template.bossId || template.spec.bossId || rmState.bossId,
        waveId: wave.waveId ?? template.spec.waveId ?? null,
        spawns: specSpawns,
        routes: JSON.parse(JSON.stringify(wave.routes)),
        enemyOverrides: JSON.parse(JSON.stringify(wave.pick ? (wave.overrides ?? {}) : (template.spec.enemyOverrides ?? {}))),
        timeLimit: onBoss(template) ? null : W.waveTimeLimit(wave),
        rules: rmState.rules,
        me: {
          playerId: myId,
          name: 'Sandbox',
          units: board,
          bonds: curBonds,
          bandId: rmState.bandId || null,
          bandProgress,
          playerEffects: curEffects,
          deviceOverrides: devOverrides,
          feverCarry: rmState.uniteFeverCarry,
          lpForBoss: rmState.bossLp,
        },
        unite: {
          helperCount: rmState.uniteHelperCount,
          leftUnits: rmState.leftHelperBoard,
          rightUnits: board,
          feverCarry: rmState.uniteFeverCarry,
        },
        bossOpts: {
          aliveCount: rmState.bossAlive,
          lpForBoss: rmState.bossLp,
          ccPatriotSkipped: rmState.bossPatriotSkipped,
          partnerUnits,
        },
        grandAlliance: { enabled: rmState.grandAlliance, seats: rmState.grandAlliance ? 8 : 4, relayRound: rmState.grandAllianceRelay, helpers: rmState.grandAlliance ? Math.max(5, rmState.uniteHelperCount + 3) : rmState.uniteHelperCount },
        oneForAll: { enabled: rmState.oneForAll, bandId: rmState.bandId },
        morphPairing: rmState.morphPlus ? 'plus' : null,
        defaultPotential: rmState.defPotential,
        defaultCultivate: rmState.defCultivate,
        goldenSet,
      });
      skinByUid.clear();
      for (const u of board) if (u.skin) skinByUid.set(uidOf(u), u.skin);
      for (const [i, t] of parseTokens(q.get('tokens')).entries()) {
        const owner = board[t.owner];
        if (owner) spec.players[0].units.push({ uid: 900000 + i, kind: 'token', tokenId: t.tokenId, ownerUid: uidOf(owner), row: t.row, col: t.col, dir: t.dir });
      }
      myId = spec.players?.[0]?.playerId ?? myId;
    } else {
      spec = JSON.parse(JSON.stringify(template.spec));
      spec.battleId = `sandbox.${Date.now()}`;
      spec.routes = JSON.parse(JSON.stringify(wave.routes));
      if (wave.pick) { spec.waveId = wave.waveId ?? spec.waveId; spec.enemyOverrides = JSON.parse(JSON.stringify(wave.overrides ?? {})); }
      const owners = new Set(spec.players.map((p) => p.playerId));
      spec.spawns = wave.spawns.map((s) => ({ ...JSON.parse(JSON.stringify(s)), ownerPlayerId: owners.has(s.ownerPlayerId) ? s.ownerPlayerId : myId }));
      spec.timeLimit = onBoss(template) ? template.spec.timeLimit : W.waveTimeLimit(wave);
      const me = spec.players[0];
      skinByUid.clear();
      for (const u of board) if (u.skin) skinByUid.set(uidOf(u), u.skin);
      me.units = board.map((u) => battleUnit(u, uidOf(u), { golden: !!data.lookup('chess', u.chessId)?.isGolden, defaultPotential: rmState.defPotential, defaultCultivate: rmState.defCultivate }));
      for (const [i, t] of parseTokens(q.get('tokens')).entries()) {
        const owner = board[t.owner];
        if (owner) me.units.push({ uid: 900000 + i, kind: 'token', tokenId: t.tokenId, ownerUid: uidOf(owner), row: t.row, col: t.col, dir: t.dir });
      }
      if (st) me.bonds = BM.bondSnapshot(st.bonds);
      else for (const b of Object.values(me.bonds || {})) { b.count = 0; b.active = false; b.tier = 0; b.layers = 0; }
      me.bandId = rmState.bandId || me.bandId || null;
      if (bandProgress) me.bandProgress = bandProgress;
      me.playerEffects = curEffects;
      if (Object.keys(devOverrides).length) me.deviceOverrides = devOverrides;
      if (rmState.uniteFeverCarry > 0) me.feverCarry = rmState.uniteFeverCarry;
      if (rmState.morphPlus || rmState.rules.isoPlus === 'plusplus') spec.morphPairing = 'plus';
      spec.flags = { ...(spec.flags || {}), rules: rmState.rules };
    }
    // (fork) the Steam Knight slice: the flag and its panel values ride in the spec's flags (sim content/steamKnight.js)
    const skCfg = skPanel.cfg();
    if (skCfg && !useReplayVerbatim) {
      spec.flags = { ...(spec.flags || {}), steamKnight: skCfg };
      view.preloadSteamKnightFx?.();
    }
    ui.unit = null;
    try { view.highlightTiles([], PIN_RANGE); } catch { /* ignore */ }
    gains = null;
    live = null;
    setBankable(false);
    sb.lastResult = null;
    stackLog = [];
    if (!silentResync) {
      markerScanToken++;
      prebaking = false;
      activeBakeBattle = null;
      tapeEndTick = null;
      prebakePromise = null;
      clearTimeout(vfxSettleTimer);
      vfxSettleTimer = 0;
      lastDragVfxMs = 0;
      lastDragVfxAt = 0;
      lastRenderedTick = null;
      meter = null;
      scrubTick = null;
      rewoundFlag = false;
      rewoundMeter = null;
      clearBakeBadge();
    }
    lastBattleSpec = spec;
    let catchupDone = !silentResync;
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
    const poolDriver = rmState.replay?.poolFrames?.length && (spec.kind === 'boss' || spec.kind === 'hidden')
      ? SM.createSiblingPoolDriver(rmState.replay.poolFrames, spec.fieldId || 'sandbox', (msg) => runner?.onPool?.(msg))
      : null;
    runner.on('field', (field) => {
      localFeed(field.speed);   // client-side combat, as the match screen runs it
      if (!silentResync) {
        view.enterBattle(field);
        view.setCamera(camKindOf(spec.kind), { rect: field.rect, side: 'L', instant: true, preserveTransform: true });
        rewindTape.reset(field);
        tlField(field);   // (Go to: a field shown mid-battle — its spawn events went with the catch-up, its units are in the field meta)
        if (!poolDriver) prebakePromise = prebakeBattleTape(spec, field);
      }
      audio.setFieldUnits(field.units);
      tlField(field);
      battleField = field;
      if (!silentResync) setCamLayer('ALL', false);
      // (Go to: a field shown mid-battle — its spawn events went with the catch-up, its units are in the field meta)
      const sk = Array.isArray(field?.units) ? field.units.find((u) => u?.defId === 'enemy_1533_stmkgt') : null;
      if (sk && knightId == null) { knightId = sk.id; if (skPanel.bgm()) audio.playBgm(skPanel.bgm()); }
    });
    runner.on('snap', (snap) => {
      if (poolDriver) {
        const entry = [...(runner?._entries?.values?.() || [])][0];
        const localCum = entry?.battle?.bossPool?.cum;
        poolDriver.syncAt(snap?.gt ?? 0, Number.isFinite(localCum) ? localCum : undefined);
      }
      const sTick = Math.round((snap?.gt || 0) * TPS);
      if (catchupDone && (!silentResync || !rewindTape.has(sTick))) {
        const mSnap = !prebaking || sTick > (rewindTape.bounds().maxTick ?? -1) ? cloneMeter(readMeter()) : null;
        rewindTape.recordSnap(snap, mSnap || meter);
      }
      if (scrubTick == null && !resyncMuteView) {
        view.pushSnapshot(snap);
        lastRenderedTick = sTick;
        const captured = view.captureAnimPoses?.();
        if (captured?.size) rewindTape.recordAnimPoses(sTick, captured);
        tlSnap(snap);
        if (Array.isArray(snap?.units)) snapUnits = new Map(snap.units.filter(Array.isArray).map((t) => [t[0], t]));
        if (ui.target && ui.target.kind === 'unit') renderUi();
      }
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
      const evTick = Math.round((ev?.gt || 0) * TPS);
      if (catchupDone && (!silentResync || evTick > (rewindTape.bounds().maxTick ?? -1))) {
        rewindTape.recordEvents(ev);
      }
      if (scrubTick == null && !resyncMuteView) {
        view.pushEvents(ev);
        audio.handleBattleEvents(ev?.ev);
        tlEv(ev);
        // the Steam Knight slice: his music while he is on the field (the panel's pick), the round's own once he is gone
        for (const e of Array.isArray(ev?.ev) ? ev.ev : []) {
          if (e?.[0] === 'fx' && e[1] === 'steamKnight' && e[4]?.kind === 'entrance' && Number.isFinite(e[4].touchdownIn)) {
            knightId = e[4].id;
            if (skPanel.bgm()) {
              clearInterval(skDrop?.timer);
              const gt = Number(ev.gt) || 0;
              skDrop = { G: gt + e[4].touchdownIn, gt, rate: null, timed: false, timer: setInterval(skWatch, 100) };
              skTime();
            }
          } else if (e?.[0] === 'spawn' && e[1]?.defId === 'enemy_1533_stmkgt') {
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
      }
    });
    sb.runner = runner;
    if (!silentResync) {
      paused = false;
      view.setFrozen?.(false);
      audio.setBattlePaused?.(false);
      battleOver = false;
      setFightButton();
    }
    if (!silentResync) {
      $('fight').disabled = true;   // (until the battle has started)
      setJtOpen(true);
      status(at != null ? `Running ahead to ${(at / 30).toFixed(2)} s…` : 'Fighting…');
      audio.sfx('battleStart');
      bgm(true);
      inspector?.onBattleStart?.();
    }
    const land = at != null ? (silentResync ? at : Math.max(1, at - Math.max(30, Math.round(lead) || 0))) : null;
    if (at != null) {
      runner.setPaused(true);
      paused = true;
      view.setFrozen?.(true);
      audio.setBattlePaused?.(true);
    } else if (startPaused) {
      runner.setPaused(true);
      paused = true;
      view.setFrozen?.(false);
      audio.setBattlePaused?.(true);
    }
    if (!silentResync) {
      tlSetup(spec);
      tl.snapTick = null;
    }
    try {
      await runner.onStart({ ...template, spec, battleId: spec.battleId, elapsed: land != null ? (land + 0.5) / 30 : 0, authoritative: true, watch: false, done: false, speed });
      catchupDone = true;
      const mine = runner;
      if (at != null && !silentResync) await stepTo(mine, at, stopWhen);
      if (at != null && !silentResync && sb.runner === mine) {
        renderControls();
        const st = runner.state?.();
        const now = battleTick() ?? at;
        status(st?.done ? `The battle ended before ${(at / 30).toFixed(2)} s.` : `At ${(now / 30).toFixed(2)} s (tick ${now}), paused: Resume plays on.`, !!st?.done);
      }
    } catch (e) { status(`The battle did not start: ${e?.message || e}`, true); }
    $('fight').disabled = false;
    inspector?.refresh?.();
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
    try { await jumpOnce(tick, o); } finally {
      jumping = false;
      inspector?.refresh?.();
    }
    if (jumpNext != null) { const [t, n] = jumpNext; jumpNext = null; return jumpTo(t, n); }
    return true;
  };
  const jumpOnce = async (tick, { lead = 0, stopWhen = null } = {}) => {
    $('goto').value = tickText(tick);
    const cur = hasBattle() ? battleTick() : null;
    if (cur != null && tick === cur) { if (!paused) setPause(true); return; }
    if (hasBattle() && !stopWhen) {
      if (rewindTape.has(tick) && scrubTo(tick, { dragging: false, settleVfx: true })) {
        status(`Scrubbed to ${bothText(tick)} · ${scrubTick == null ? 'live' : 'ready'}`);
        return;
      }
      if (prebaking && tick > (rewindTape.bounds().maxTick ?? 0)) {
        for (let i = 0; i < 100 && prebaking && !rewindTape.has(tick); i++) {
          await new Promise((r) => setTimeout(r, 25));
        }
        if (rewindTape.has(tick) && scrubTo(tick, { dragging: false, settleVfx: true })) {
          status(`Scrubbed to ${bothText(tick)}`);
          return;
        }
      }
      if (tapeEndTick != null && tick > tapeEndTick && rewindTape.has(tapeEndTick) && scrubTo(tapeEndTick, { dragging: false, settleVfx: true })) {
        status(`Clamped to battle end (${bothText(tapeEndTick)}).`);
        return;
      }
      if (cur != null && tick < cur && rewindTape.has(tick)) {
        await resyncLiveTo(tick, { keepPaused: true, markRewound: true });
        status(`At ${bothText(battleTick() ?? tick)}, paused: Resume plays on.`);
        return;
      }
    }
    if (cur != null && tick > cur && tick - cur <= 240 && scrubTick == null) {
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
    if (list.some((m) => Math.abs(hi - m.tick) < 45)) return;   // a salvo's later missiles, a skill toggled again within 1.5 s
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
  const tlSpan = () => {
    if (tapeEndTick != null) {
      return Math.max(15, Math.ceil((Math.max(tapeEndTick, goAt ?? 0) / TPS) / 5) * 5);
    }
    return Math.max(60, Math.ceil((Math.max(tl.far, (runner && battleTick()) || 0, goAt ?? 0) / TPS + 5) / 15) * 15);
  };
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
    const bakedEl = $('tl-baked');
    if (bakedEl) {
      const bMax = rewindTape.bounds().maxTick;
      bakedEl.style.width = `${hasBattle() && bMax != null ? x(bMax) : 0}px`;
    }
    $('tl-done').style.width = `${cur != null ? x(cur) : 0}px`;
    $('tl-head').hidden = cur == null;
    if (cur != null) $('tl-head').style.left = `${x(cur)}px`;
    const loopEl = $('tl-loop');
    if (loopEl) {
      const showLoop = loopA != null && loopB != null && loopB > loopA;
      loopEl.hidden = !showLoop;
      if (showLoop) {
        const ax = x(loopA);
        const bx = x(loopB);
        loopEl.style.left = `${ax}px`;
        loopEl.style.width = `${Math.max(2, bx - ax)}px`;
      }
    }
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
  let dragScrubRaf = 0;
  let dragScrubTick = null;
  const clampDragTick = (t) => {
    const b = rewindTape.bounds();
    if (b.count > 0 && b.minTick != null && b.maxTick != null) {
      return Math.max(Math.max(1, b.minTick), Math.min(b.maxTick, t));
    }
    return t;
  };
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
    const dragT = clampDragTick(tickAtX(e.clientX));
    if (hasBattle() && rewindTape.has(dragT)) scrubTo(dragT, { dragging: true });
  });
  $('tl').addEventListener('pointermove', (e) => {
    if (!e.target.closest?.('.jt__mk') || tlDrag != null) ghost(e.clientX); else ghost(null);
    if (tlDrag != null && hasBattle()) {
      const dragT = clampDragTick(tickAtX(e.clientX));
      if (rewindTape.has(dragT)) {
        dragScrubTick = dragT;
        if (!dragScrubRaf) {
          dragScrubRaf = requestAnimationFrame(() => {
            dragScrubRaf = 0;
            if (dragScrubTick != null) scrubTo(dragScrubTick, { dragging: true });
          });
        }
      }
    }
  });
  $('tl').addEventListener('pointerup', (e) => {
    if (tlDrag == null) return;
    tlDrag = null;
    if (dragScrubRaf) { cancelAnimationFrame(dragScrubRaf); dragScrubRaf = 0; }
    dragScrubTick = null;
    ghost(null);
    const rawT = tickAtX(e.clientX);
    const b = rewindTape.bounds();
    if (hasBattle() && b.count > 0 && (tapeEndTick != null || rawT <= (b.maxTick ?? 0))) {
      scrubTo(clampDragTick(rawT), { dragging: false, settleVfx: true });
      return;
    }
    jumpTo(rawT);
  });
  $('tl').addEventListener('pointercancel', () => {
    tlDrag = null;
    if (dragScrubRaf) { cancelAnimationFrame(dragScrubRaf); dragScrubRaf = 0; }
    dragScrubTick = null;
    ghost(null);
  });
  $('tl').addEventListener('pointerleave', () => { if (tlDrag == null) ghost(null); });
  const prebakeBattleTape = async (spec, fieldMeta) => {
    const token = ++markerScanToken;
    prebaking = true;
    tapeEndTick = null;
    setBakeBadge('Baking…');
    try {
      const loaded = await loadBrowserSim(seasonSim || undefined);
      if (token !== markerScanToken) return false;
      const b = loaded.spec.createBattleFromSpec(spec, loaded.ds);
      const fieldId = fieldMeta?.fieldId || spec.fieldId || 'sandbox';
      const maxBakeTicks = Math.min(5400, Math.max(900, Math.ceil((spec.timeLimit || 180) * TPS)));
      activeBakeBattle = b;
      activeBakeStackLog = [];
      try {
        for (const u of Array.isArray(b.allyUnits) ? b.allyUnits : []) {
          tlUnit({ id: u.id, kind: u.kind, defId: u.defId, uid: u.uid, ownerId: u.ownerId, summonerId: u.summonerId });
        }
        const snap0 = b.snapshot();
        const { t: gt0, ...rest0 } = snap0 || {};
        const wire0 = { ...rest0, t: 'b.snap', fieldId, gt: Number.isFinite(gt0) ? gt0 : 0 };
        rewindTape.recordSnap(wire0, cloneMeter(meterFromBattle(b, false, activeBakeStackLog)));
        while (!b.finished && (b.tickCount || 0) < maxBakeTicks) {
          if (token !== markerScanToken) return false;
          for (let step = 0; step < 20 && !b.finished && (b.tickCount || 0) < maxBakeTicks; step++) {
            b.step();
            const tick = b.tickCount || 0;
            const snap = b.snapshot();
            const { t: gtRaw, ...rest } = snap || {};
            const gt = Number.isFinite(gtRaw) ? gtRaw : tick / TPS;
            const wireSnap = { ...rest, t: 'b.snap', fieldId, gt };
            const evs = b.drainEvents?.() || [];
            if (tick > tl.far) tl.far = tick;
            if (evs.length) {
              rewindTape.recordEvents({ t: 'b.ev', fieldId, gt, ev: evs });
              for (const ev of evs) {
                if (!Array.isArray(ev)) continue;
                if (ev[0] === 'spawn') {
                  tlUnit(ev[1]);
                  const u = tl.units.get(ev[1]?.id);
                  if (u?.cat === 'token') tlMark(u, 'appears', tick, tick);
                } else if (ev[0] === 'skill' && ev[2]) {
                  const u = tl.units.get(ev[1]);
                  if (u && u.cat !== 'knight') tlMark(u, 'skill', tick, tick);
                } else if (ev[0] === 'fx' && ev[1] === 'steamKnight') {
                  const move = KNIGHT_MOVES[ev[4]?.kind];
                  const u = tl.units.get(ev[4]?.id);
                  if (move && u) tlMark(u, move, tick, tick);
                }
              }
            }
            const sampledMeter = (b.finished || tick % 15 === 0)
              ? cloneMeter(meterFromBattle(b, b.finished, activeBakeStackLog))
              : null;
            rewindTape.recordSnap(wireSnap, sampledMeter);
          }
          setBakeBadge(`Baking ${((b.tickCount || 0) / TPS).toFixed(1)} s…`);
          renderControls();
          renderTl();
          await new Promise((r) => setTimeout(r, 0));
        }
        if (token === markerScanToken) {
          tapeEndTick = b.tickCount || rewindTape.bounds().maxTick || 0;
          setBakeBadge(`Ready · ${(tapeEndTick / TPS).toFixed(1)} s`);
          renderControls();
          renderTl();
        }
        return true;
      } finally {
        if (activeBakeBattle === b) activeBakeBattle = null;
        if (token === markerScanToken) prebaking = false;
      }
    } catch (err) {
      if (token === markerScanToken) {
        prebaking = false;
        setBakeBadge('');
      }
      console.warn('[sandbox] prebake', err);
      return false;
    }
  };
  // ---- A-B timeline loop --------------------------------------------------------------------------------------------
  let loopA = null;
  let loopB = null;
  let loopOn = false;
  let loopingBack = false;
  const renderLoop = () => {
    const valid = loopA != null && loopB != null && loopB > loopA;
    if (!valid && loopOn) loopOn = false;
    $('loop-toggle').disabled = !valid;
    $('loop-toggle').setAttribute('aria-pressed', String(loopOn));
    $('loop-clear').disabled = loopA == null && loopB == null;
    const fmt = (t) => (t == null ? '—' : jtUnit === 't' ? `t${t}` : `${secText(t)}s`);
    $('loop-readout').textContent = loopA != null || loopB != null ? `[${fmt(loopA)} … ${fmt(loopB)}]` : '';
  };
  const currentLoopTick = () => {
    const t = runner ? battleTick() : parseBox($('goto').value);
    return Number.isFinite(t) && t > 0 ? Math.round(t) : null;
  };
  $('loop-a').onclick = () => {
    const t = currentLoopTick();
    if (t == null) { status('Start a battle or enter a moment first to set A.', true); return; }
    loopA = t;
    if (loopB != null && loopA >= loopB) loopB = null;
    renderLoop();
  };
  $('loop-b').onclick = () => {
    const t = currentLoopTick();
    if (t == null) { status('Start a battle or enter a moment first to set B.', true); return; }
    loopB = t;
    if (loopA == null) loopA = 1;
    if (loopB <= loopA) [loopA, loopB] = [loopB, loopA];
    renderLoop();
  };
  $('loop-toggle').onclick = () => {
    if (loopA == null || loopB == null || loopB <= loopA) return;
    loopOn = !loopOn;
    renderLoop();
  };
  $('loop-clear').onclick = () => { loopA = null; loopB = null; loopOn = false; renderLoop(); };

  const tlLoop = () => {
    if (!$('bar').hidden && !$('jt').hidden) renderTl();
    if (loopOn && !paused && !jumping && !loopingBack && inBattle() && loopA != null && loopB != null && loopB > loopA) {
      const curTick = battleTick();
      if (curTick != null && curTick >= loopB) {
        loopingBack = true;
        jumpTo(loopA)
          .then(() => { if (inBattle()) setPause(false); })
          .finally(() => { loopingBack = false; });
      }
    }
    requestAnimationFrame(tlLoop);
  };
  renderJump();
  renderLoop();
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
    if (paused && st?.done && !manualCapture) setPause(false);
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
    if (inBattle()) invalidateFutureTape(battleTick() ?? 0);
    return true;
  };
  sb.bench = () => bench.map((u) => (u ? u.chessId : null));
  sb.wave = () => JSON.parse(JSON.stringify(wave));
  // (tests: the variant picker — the round's variants, the chosen one and the pick the wave spawns)
  sb.variants = () => variantsOf(template, !preset && waveId !== W.EMPTY && waveId !== DUMMY_WAVE).map((v) => ({ type: v.type, name: variantName(v.type), entries: v.entries.map((e) => e.key) }));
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
  sb.rewind = (t, opts) => scrubTo(Math.max(0, Math.round(Number(t) || 0)), opts);
  sb.rewindBounds = () => rewindTape.bounds();
  sb.scanMarkers = () => prebakePromise || Promise.resolve();
  sb.prebaking = () => prebaking;
  /** (fork, dev) Toggle deterministic manual rendering for fixed-timestep capture. */
  sb.setManualRender = (on) => {
    manualCapture = !!on;
    return view.setManualRender?.(manualCapture) ?? false;
  };
  /** (fork, dev) Advance and draw one deterministic render frame. */
  sb.stepRender = (realDtSec, targetRenderT = null) => view.stepRender?.(realDtSec, targetRenderT) ?? null;
  /** (fork, dev) Step the paused simulation tick-by-tick until `targetTick` (awaiting async Worker hosts if used). */
  sb.stepSimTo = async (targetTick) => {
    const target = Math.max(0, Math.floor(Number(targetTick) || 0));
    while (runner && paused && !runner.state?.()?.done && (battleTick() ?? 0) < target) {
      const before = battleTick() ?? 0;
      if (!runner.stepPaused?.(1)) break;
      if ((battleTick() ?? 0) === before) {
        for (let i = 0; i < 200 && runner && !runner.state?.()?.done && (battleTick() ?? 0) === before; i++) {
          await new Promise((r) => setTimeout(r, 2));
        }
      }
    }
    return {
      tick: battleTick(),
      done: !!runner?.state?.()?.done,
    };
  };
  // ---- Render & Overlay strip ---------------------------------------------------------------------------------------
  const syncRenderControls = () => {
    for (const b of $('fx-mode').querySelectorAll('button[data-fx]')) {
      b.setAttribute('aria-pressed', String(b.dataset.fx === renderOpts.officialFx));
    }
    for (const b of $('spine-mode').querySelectorAll('button[data-spine]')) {
      b.setAttribute('aria-pressed', String(b.dataset.spine === renderOpts.spineMode));
    }
    for (const b of $('board-mode').querySelectorAll('button[data-board]')) {
      b.setAttribute('aria-pressed', String(b.dataset.board === renderOpts.boardMode));
    }
    $('ov-mounts').setAttribute('aria-pressed', String(renderOpts.mounts));
    $('ov-coords').setAttribute('aria-pressed', String(renderOpts.tileCoords));
  };
  {
    const st = view.stats?.();
    if (st) {
      renderOpts.spineMode = st.spineGpu ? 'gpu' : 'cpu';
      renderOpts.boardMode = st.board3d?.on ? '3d' : '2d';
      if (st.officialFx?.available && st.officialFx?.tier) renderOpts.officialFx = st.officialFx.tier;
    }
    syncRenderControls();
  }
  const refreshRenderStateFromView = () => {
    const st = view.stats?.();
    if (st) {
      renderOpts.spineMode = st.spineGpu ? 'gpu' : 'cpu';
      renderOpts.boardMode = st.board3d?.on ? '3d' : '2d';
      if (st.officialFx?.available && st.officialFx?.tier) renderOpts.officialFx = st.officialFx.tier;
    }
    const ov = view.debug?.inspect?.getOverlays?.();
    if (ov) {
      renderOpts.mounts = !!ov.mounts;
      renderOpts.tileCoords = !!ov.tileCoords;
    }
    syncRenderControls();
  };
  $('cam-reset-btn').onclick = () => {
    view.debug?.inspect?.camera?.reset?.();
    view.debug?.inspect?.redraw?.();
    inspector?.refresh?.();
    showToast('Camera reset', 1200);
  };
  $('fx-mode').onclick = (e) => {
    const b = e.target.closest?.('button[data-fx]');
    if (!b) return;
    renderOpts.officialFx = b.dataset.fx;
    view.setSettings(settings());
    view.debug?.inspect?.redraw?.();
    syncRenderControls();
    inspector?.refresh?.();
  };
  $('spine-mode').onclick = (e) => {
    const b = e.target.closest?.('button[data-spine]');
    if (!b) return;
    const mode = b.dataset.spine === 'cpu' ? 'cpu' : 'gpu';
    const ok = view.debug?.inspect?.setSpineMode?.(mode);
    if (ok === false) {
      status(`Spine ${mode.toUpperCase()} mode unavailable.`, true);
    } else {
      renderOpts.spineMode = mode;
      view.debug?.inspect?.redraw?.();
    }
    syncRenderControls();
    inspector?.refresh?.();
  };
  $('board-mode').onclick = async (e) => {
    const b = e.target.closest?.('button[data-board]');
    if (!b) return;
    const want = b.dataset.board === '2d' ? '2d' : '3d';
    const is3d = await view.setBoardMode?.(want);
    renderOpts.boardMode = is3d ? '3d' : '2d';
    view.debug?.inspect?.redraw?.();
    syncRenderControls();
    inspector?.refresh?.();
  };
  $('ov-mounts').onclick = () => {
    renderOpts.mounts = !renderOpts.mounts;
    view.debug?.inspect?.setOverlays?.({ mounts: renderOpts.mounts });
    view.debug?.inspect?.redraw?.();
    syncRenderControls();
  };
  $('ov-coords').onclick = () => {
    renderOpts.tileCoords = !renderOpts.tileCoords;
    view.debug?.inspect?.setOverlays?.({ tileCoords: renderOpts.tileCoords });
    view.debug?.inspect?.redraw?.();
    syncRenderControls();
  };

  // ---- 1-click Clean PNG Snapshot -----------------------------------------------------------------------------------
  const takeCleanSnapshot = async () => {
    const wasHidden = document.body.classList.contains('sb-hud-hidden');
    if (!wasHidden) document.body.classList.add('sb-hud-hidden');
    try {
      await new Promise((r) => requestAnimationFrame(r));
      view.debug?.inspect?.redraw?.();
      if (!view.debug?.inspect?.redraw) {
        if (view.debug?.board3d) view.debug.board3d.render(view.debug.cam, performance.now() / 1000);
        view.debug?.app?.renderer?.render(view.debug.app.stage);
      }
      const canvases = [...$('field').querySelectorAll('canvas')];
      const topCanvas = canvases[canvases.length - 1];
      if (!topCanvas || !topCanvas.width || !topCanvas.height) {
        status('Snapshot failed: no canvas available.', true);
        return;
      }
      const out = document.createElement('canvas');
      out.width = topCanvas.width;
      out.height = topCanvas.height;
      const ctx2d = out.getContext('2d');
      ctx2d.fillStyle = getComputedStyle(document.body).backgroundColor || '#0c0f0e';
      ctx2d.fillRect(0, 0, out.width, out.height);
      for (const c of canvases) {
        if (c.width > 0 && c.height > 0) ctx2d.drawImage(c, 0, 0, out.width, out.height);
      }
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const filename = `sandbox-snapshot-${stamp}.png`;
      const blob = await new Promise((resolve) => out.toBlob(resolve, 'image/png'));
      const url = blob ? URL.createObjectURL(blob) : out.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.append(a);
      a.click();
      a.remove();
      if (blob) setTimeout(() => URL.revokeObjectURL(url), 4000);
      showToast(`Saved ${filename}`, 1500);
    } finally {
      if (!wasHidden) document.body.classList.remove('sb-hud-hidden');
    }
  };
  $('snap-btn').onclick = () => {
    takeCleanSnapshot().catch((err) => status(`Snapshot error: ${err?.message || err}`, true));
  };

  // ---- Scenario Bookmarks (localStorage) & Copy Clean Link ----------------------------------------------------------
  const BOOKMARKS_KEY = 'sp.dev.sandbox.bookmarks';
  const loadBookmarks = () => {
    const list = loadJson(BOOKMARKS_KEY, []);
    return Array.isArray(list) ? list.filter((b) => b && typeof b.name === 'string' && typeof b.search === 'string') : [];
  };
  const saveBookmarks = (list) => {
    try { localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(list)); } catch { /* private mode */ }
  };
  const renderBookmarks = () => {
    const list = loadBookmarks();
    $('bm-count').textContent = String(list.length);
    $('bm-list').replaceChildren(...list.map((bm) => {
      const li = document.createElement('li');
      const info = document.createElement('span');
      const b = document.createElement('b');
      b.textContent = bm.name;
      const sm = document.createElement('small');
      sm.textContent = bm.summary || bm.search;
      info.append(b, sm);
      const acts = document.createElement('span');
      acts.className = 'sb-nums';
      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.textContent = 'Load';
      loadBtn.onclick = () => { location.search = bm.search; };
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.textContent = 'Del';
      delBtn.setAttribute('aria-label', `Delete bookmark ${bm.name}`);
      delBtn.onclick = () => {
        saveBookmarks(loadBookmarks().filter((x) => x.name !== bm.name));
        renderBookmarks();
        status(`Deleted bookmark "${bm.name}".`);
      };
      acts.append(loadBtn, delBtn);
      li.append(info, acts);
      return li;
    }));
    if (!list.length) {
      const li = document.createElement('li');
      li.className = 'sb-empty';
      li.textContent = 'No bookmarks saved yet.';
      $('bm-list').append(li);
    }
  };
  $('bm-save').onclick = () => {
    const name = $('bm-name').value.trim();
    if (!name) {
      status('Enter a bookmark name first.', true);
      $('bm-name').focus();
      return;
    }
    sync();
    const list = loadBookmarks().filter((x) => x.name !== name);
    list.unshift({
      name,
      search: location.search || `?map=${encodeURIComponent(mapId)}`,
      summary: `${board.length} units · ${waveTitle()}`,
      savedAt: Date.now(),
    });
    saveBookmarks(list);
    $('bm-name').value = '';
    renderBookmarks();
    status(`Bookmark "${name}" saved.`);
  };
  $('bm-copy').onclick = async () => {
    sync();
    const url = new URL(location.href);
    url.searchParams.delete('fight');
    const text = url.toString();
    try {
      await navigator.clipboard.writeText(text);
      status('Clean link copied to clipboard.');
      showToast('Clean link copied', 1200);
    } catch {
      status(`Copy link: ${text}`);
    }
  };
  renderBookmarks();

  // ---- Sandbox Inspector (Contract B <-> sandbox-inspector.js) ------------------------------------------------------
  const selectUnitByKey = (unitKey) => {
    if (unitKey == null) return;
    const str = String(unitKey);
    if (!runner && str.startsWith('p:')) {
      const uid = Number(str.slice(2));
      if (Number.isInteger(uid) && locate(uid)) {
        ui.unit = uid;
        ui.target = null;
        ui.bondOpen = null;
        rightDismissed = false;
        rightTab = 'unit';
        renderUi();
      }
      return;
    }
    const hit = view.debug?.inspect?.listUnits?.()?.find((u) => String(u.key) === str || String(u.id) === str);
    const v = view.debug?.views?.get?.(unitKey) || view.debug?.views?.get?.(Number(unitKey));
    const unitInfo = v?.info || (hit ? { id: hit.id, uid: hit.uid, defId: hit.defId, side: hit.side, kind: hit.kind, dir: hit.dir } : null);
    if (unitInfo) {
      ui.target = { kind: 'unit', unit: unitInfo, unitId: unitInfo.id ?? hit?.id ?? null, uid: unitInfo.uid ?? hit?.uid ?? null };
      rightDismissed = false;
      rightTab = 'unit';
      renderUi();
    }
  };
  try {
    inspector = createSandboxInspector({
      view,
      sb,
      audio,
      floatPanel,
      host: $('sb-inspector-host'),
      getSelectedUnit: getSelectedUnitInfo,
      onSelectUnit: selectUnitByKey,
      onJumpToTick: (tick) => jumpTo(tick),
      onOpenChange: (open) => {
        inspectorOpen = !!open;
        if (open) {
          rightDismissed = false;
          rightTab = 'inspector';
        }
        $('inspect-toggle')?.setAttribute('aria-pressed', String(!!open));
        syncStudioLayout();
      },
      onRenderStateChange: refreshRenderStateFromView,
      isHudHidden: () => document.body.classList.contains('sb-hud-hidden'),
      isLiveCombat: () => inBattle() && !paused,
      isPaused: () => paused,
      onTogglePause: () => {
        if (inBattle()) setPause(!paused);
      },
      getRenderState: () => {
        const st = view.stats?.();
        return {
          officialFx: st?.officialFx?.available && st.officialFx.tier ? st.officialFx.tier : renderOpts.officialFx,
          spineMode: st ? (st.spineGpu ? 'gpu' : 'cpu') : renderOpts.spineMode,
          boardMode: st ? (st.board3d?.on ? '3d' : '2d') : renderOpts.boardMode,
        };
      },
    });
  } catch (e) {
    console.warn('[sandbox] inspector init failed', e);
  }
  $('inspect-toggle').onclick = () => {
    if (rightDismissed && inspectorOpen) {
      rightDismissed = false;
      rightTab = 'inspector';
      syncStudioLayout();
      return;
    }
    inspector?.toggle?.();
  };
  $('right-tab-unit').onclick = () => {
    rightTab = 'unit';
    rightDismissed = false;
    if (inspectorOpen) inspector?.close?.();
    else syncStudioLayout();
  };
  $('right-tab-insp').onclick = () => {
    rightTab = 'inspector';
    rightDismissed = false;
    if (!inspectorOpen) inspector?.toggle?.();
    else syncStudioLayout();
  };

  sync();
  renderBonds();
  refreshPicker();
  prep();
  status(leftOut.length ? `Left out of the link: ${leftOut.join('; ')}.` : summary(), leftOut.length > 0);
  if (leftOut.length) console.warn('[sandbox] units left out of the link', leftOut);
  // ---- Phase 2: Real-Match Fidelity, Strategies, CC Risks, Devices, Unite/GA/OFA & Replay Hydration ---------------
  const updatePanelBadges = () => {
    const squadEl = $('tab-badge-squad');
    if (squadEl) {
      squadEl.textContent = board.length ? String(board.length) : '';
      squadEl.classList.toggle('is-mint', board.length > 0);
    }
    const waveEl = $('tab-badge-wave');
    const roundNum = template?.round || template?.spec?.round || rmState.round;
    const kindCode = template?.kind === 'boss' ? 'B' : template?.kind === 'hidden' ? 'H' : template?.kind === 'unite' ? 'U' : '';
    const diffShort = template?.live ? (W.difficultyOfMode(template.modeId || rmState.modeId) || '') : '';
    if (waveEl) {
      waveEl.textContent = waveId === DUMMY_WAVE ? 'DMY' : waveId === W.EMPTY ? 'CST' : `R${roundNum}${kindCode}`;
    }
    const riskVal = SM.totalRuleRisk(rmState.rules);
    const activeRules = SM.rulesInForce(rmState.rules).length;
    const matchExtras = activeRules + rmState.playerEffects.length + Object.keys(activeDevOverrides()).length;
    const matchEl = $('tab-badge-match');
    if (matchEl) {
      if (riskVal > 0) {
        matchEl.textContent = `R${riskVal}`;
        matchEl.classList.add('is-amber');
      } else {
        matchEl.textContent = matchExtras > 0 ? String(matchExtras) : '';
        matchEl.classList.remove('is-amber');
      }
    }
    const repEl = $('tab-badge-replay');
    if (repEl) {
      const liveRep = !!(rmState.replay && !rmState.replay.dirty);
      const readyRep = $('replay-load') && !$('replay-load').disabled;
      repEl.textContent = liveRep ? 'LIVE' : readyRep ? 'RDY' : '';
      repEl.classList.toggle('is-mint', liveRep);
    }
    const chip = $('panel-chip');
    if (chip) {
      const rPart = rmState.replay && !rmState.replay.dirty
        ? `Replay R${roundNum}`
        : `${diffShort ? `${diffShort} ` : ''}R${roundNum}`;
      const rskPart = riskVal > 0 ? ` · Risk ${riskVal}` : '';
      chip.textContent = `${rPart} · ${board.length} ops${rskPart}`;
    }
  };
  refreshBadges = updatePanelBadges;

  function applyStageOverrides() {
    if (!baseStage) baseStage = data.lookup('stages', $('map').value || template.spec.stageId);
    stage = effectiveStage(baseStage, { deviceOverrides: activeDevOverrides() });
    view.setStage(stage);
    tiles = deployMap(stage, { field: fieldOf(template), deviceOverrides: activeDevOverrides() });
    renderDevicesUi();
    prep();
    renderUi();
    sync();
  }

  function renderDevicesUi() {
    const devs = SM.stageDeviceCatalog(baseStage);
    const activeOvr = activeDevOverrides();
    let changedCount = 0;
    const rows = devs.map((d) => {
      const hasOvr = Object.hasOwn(activeOvr, d.alias);
      const isOn = hasOvr ? activeOvr[d.alias] : d.defaultActive;
      if (hasOvr && isOn !== d.defaultActive) changedCount++;
      const li = document.createElement('li');
      const lbl = document.createElement('span');
      lbl.textContent = `${d.shortType} (${d.alias}) ${d.row != null ? `[${d.row},${d.col}]` : ''}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = isOn ? 'ON' : 'OFF';
      btn.setAttribute('aria-pressed', String(isOn));
      btn.onclick = () => {
        rmState.manualDeviceOverrides[d.alias] = !isOn;
        if (rmState.replay) rmState.replay.dirty = true;
        applyStageOverrides();
      };
      li.append(lbl, btn);
      return li;
    });
    $('dev-ovr-count').textContent = String(Object.keys(activeOvr).length || changedCount);
    $('dev-ovr-list').replaceChildren(...(rows.length ? rows : [Object.assign(document.createElement('li'), { className: 'sb-empty', textContent: 'No named devices on this stage.' })]));
    updatePanelBadges();
  }

  function updateBossPoolReadout() {
    const gdCur = liveGameData(template.modeId || rmState.modeId, rmState.rules) || variantKit?.gd;
    const bossId = $('live-boss')?.value || rmState.bossId || 'boss_1';
    const seats = rmState.grandAlliance ? 8 : 4;
    const pool = SM.computeSandboxBossPool({
      bossId,
      modeId: template.modeId || rmState.modeId,
      aliveCount: rmState.bossAlive,
      seats,
      rules: rmState.rules,
      ccPatriotSkipped: rmState.bossPatriotSkipped,
      gd: gdCur,
      bossPoolHpFn: simExtras?.bossPoolHp || null,
      bossRiskConfigFn: simExtras?.bossRiskConfig || null,
      initialRiskViewFn: simExtras?.initialRiskView || null,
    });
    const el = $('boss-pool-readout');
    if (el) el.textContent = `Boss Pool (${bossId}, ${seats}p, ${rmState.bossAlive} alive): ${pool.poolMax.toLocaleString()} HP${pool.risk ? ` · Floor ${(pool.risk.floor || 0).toLocaleString()}` : ''}`;
  }

  function renderMatchSummary() {
    const bandRec = rmState.bandId ? data.lookup('bands', rmState.bandId) : null;
    const bandTxt = rmState.bandId ? ` · ${(bandRec?.name || rmState.bandId)}` : '';
    const ofaTxt = rmState.oneForAll ? ' · OFA' : '';
    const summaryText = `Pot ${rmState.defPotential} · ${PROMO_SHORT[rmState.defCultivate] ?? 'E2 60'}${bandTxt}${ofaTxt}`;
    if ($('match-sum')) $('match-sum').textContent = summaryText;
    if ($('match-bar-sum')) $('match-bar-sum').textContent = summaryText;
    updatePanelBadges();
  }

  function renderEffectsList() {
    const catalogMap = new Map(SM.playerEffectsCatalog(data.get('choices'), data.get('effects')).map((c) => [c.effectId, c]));
    const rows = rmState.playerEffects.map((ef, i) => {
      const li = document.createElement('li');
      const eid = ef.data?.effectId || ef.key;
      const meta = catalogMap.get(eid);
      const lbl = document.createElement('span');
      lbl.textContent = `${meta?.name || eid} (${ef.source})${ef.params?.prepOk === false ? ' [gate off]' : ''}`;
      const del = document.createElement('button');
      del.type = 'button';
      del.textContent = 'Remove';
      del.onclick = () => {
        rmState.playerEffects.splice(i, 1);
        if (rmState.replay) rmState.replay.dirty = true;
        renderEffectsList();
        applyStageOverrides();
      };
      li.append(lbl, del);
      return li;
    });
    $('fx-list').replaceChildren(...(rows.length ? rows : [Object.assign(document.createElement('li'), { className: 'sb-empty', textContent: 'No playerEffects active.' })]));
    updatePanelBadges();
  }

  function friendlyRuleName(r, cur) {
    if (r.type === 'level') {
      const refLv = Number(cur) > 0 ? Number(cur) : 1;
      try {
        const txt = riskText(r.key, refLv);
        return (Number(cur) > 0 ? txt.short : txt.short.replace(/\s+\d+(?:\s+α)?$/, '')) || r.key;
      } catch {
        return r.key;
      }
    }
    if (r.key === 'isoPlus') {
      try { return ruleLabel('isoPlus', { isoPlus: 'plus' }).replace(/\+$/, ''); } catch { return 'Damazti Isomorph+'; }
    }
    if (r.type === 'choice') {
      try { return ruleLabel(r.key, { [r.key]: '' }).trim() || r.key; } catch { return r.key; }
    }
    if (r.type === 'modules') {
      try { return ruleLabel(r.key, { [r.key]: [] }).replace(/[:：]\s*$/, '') || 'Mod Z'; } catch { return 'Mod Z'; }
    }
    try { return ruleLabel(r.key, { [r.key]: true }) || r.key; } catch { return r.key; }
  }

  function renderRulesDrawer() {
    const riskVal = SM.totalRuleRisk(rmState.rules);
    $('risk-score').textContent = String(riskVal);
    if ($('risk-sum')) $('risk-sum').textContent = `Risk ${riskVal}${SM.rulesInForce(rmState.rules).length ? ` · ${SM.rulesInForce(rmState.rules).length} rules` : ''}`;
    const body = $('risks-body');
    const openFolds = new Set(
      [...body.querySelectorAll('details[data-rule-fold][open]')].map((el) => el.dataset.ruleFold),
    );
    const frag = document.createDocumentFragment();
    const groups = [
      { cat: 'risk', title: 'CC Risk Tags', fold: false },
      { cat: 'neutral', title: 'Alliance Modules & Rebalance', fold: true },
      { cat: 'cheat', title: 'Cheats & Mod Z', fold: true },
    ];
    for (const grp of groups) {
      const defs = SM.RULES.filter((r) => r.category === grp.cat);
      if (!defs.length) continue;
      let container = frag;
      if (grp.fold) {
        const activeCount = defs.filter((r) => {
          const v = rmState.rules[r.key];
          if (r.type === 'bool') return !!v;
          if (r.type === 'level') return Number(v) > 0;
          if (r.type === 'choice') return v != null && v !== r.options?.[0];
          if (r.type === 'modules') return Array.isArray(v) && v.length > 0;
          return false;
        }).length;
        const det = document.createElement('details');
        det.className = 'sb-mini-fold sb-subfold';
        det.dataset.ruleFold = grp.cat;
        det.open = openFolds.has(grp.cat);
        const sum = document.createElement('summary');
        const sl = document.createElement('span');
        sl.className = 'sb-mini-fold__lbl';
        sl.textContent = grp.title;
        const sm = document.createElement('span');
        sm.className = 'sb-mini-fold__meta';
        sm.textContent = activeCount ? `${activeCount} on` : `${defs.length}`;
        sum.append(sl, sm);
        const inner = document.createElement('div');
        inner.className = 'sb-mini-fold__body';
        det.append(sum, inner);
        frag.append(det);
        container = inner;
      } else {
        const h = document.createElement('div');
        h.className = 'sb-subttl';
        h.textContent = grp.title;
        container.append(h);
      }

      for (const r of defs) {
        const row = document.createElement('div');
        row.className = 'sb-risk-row';
        const cur = rmState.rules[r.key];
        const lbl = document.createElement('span');
        lbl.className = 'sb-risk-row__lbl';
        lbl.textContent = friendlyRuleName(r, cur);
        if (r.type === 'level') {
          try {
            const tipLv = Number(cur) > 0 ? Number(cur) : 1;
            lbl.title = `${riskText(r.key, tipLv).full} (${r.key})`;
          } catch { lbl.title = r.key; }
        } else {
          lbl.title = `${lbl.textContent} (${r.key})`;
        }
        const btns = document.createElement('div');
        btns.className = 'sb-risk-btns';
        const applyVal = (v) => {
          rmState.rules = SM.updateRuleValue(rmState.rules, r.key, v);
          if (rmState.replay) rmState.replay.dirty = true;
          try { data.setRules?.(rmState.rules); } catch { /* ignore */ }
          renderRulesDrawer();
          renderBonds();
          updateBossPoolReadout();
          sync();
        };
        if (r.type === 'bool') {
          const b = document.createElement('button');
          b.type = 'button';
          b.dataset.ruleKey = r.key;
          b.textContent = cur ? 'ON' : 'OFF';
          b.setAttribute('aria-pressed', String(!!cur));
          b.onclick = () => applyVal(!cur);
          btns.append(b);
        } else if (r.type === 'level') {
          const maxLv = Array.isArray(r.risk) ? r.risk.length - 1 : 3;
          for (let lv = 0; lv <= maxLv; lv++) {
            const b = document.createElement('button');
            b.type = 'button';
            b.dataset.ruleKey = r.key;
            b.dataset.ruleLv = String(lv);
            b.textContent = lv === 0 ? 'Off' : (r.nodes?.[lv] ? `${lv}:${r.nodes[lv]}` : String(lv));
            if (lv > 0) {
              try { b.title = riskText(r.key, lv).full; } catch { /* ignore */ }
            }
            const pressed = (Number(cur) || 0) === lv;
            b.setAttribute('aria-pressed', String(pressed));
            if (lv > 0 && pressed) b.classList.add('is-risk-on');
            b.onclick = () => applyVal(lv);
            btns.append(b);
          }
        } else if (r.type === 'choice' && Array.isArray(r.options)) {
          const curOpt = cur ?? r.options[0];
          for (const optVal of r.options) {
            const b = document.createElement('button');
            b.type = 'button';
            b.dataset.ruleKey = r.key;
            b.dataset.ruleVal = String(optVal);
            b.textContent = optVal === 'off' ? 'Off' : optVal === 'plus' ? '+' : optVal === 'plusplus' ? '++' : String(optVal);
            b.setAttribute('aria-pressed', String(curOpt === optVal));
            b.onclick = () => applyVal(optVal);
            btns.append(b);
          }
        } else if (r.type === 'modules') {
          for (const mz of SM.MODZ) {
            const on = Array.isArray(cur) && cur.includes(mz.id);
            const b = document.createElement('button');
            b.type = 'button';
            b.dataset.ruleKey = 'modZ';
            b.textContent = data.get('backups')?.units?.[mz.charId]?.name ? `${data.get('backups').units[mz.charId].name} ${mz.kind}` : mz.id.replace('mod_', '');
            b.setAttribute('aria-pressed', String(on));
            b.onclick = () => {
              const list = Array.isArray(cur) ? [...cur] : [];
              const next = on ? list.filter((x) => x !== mz.id) : [...list, mz.id];
              applyVal(next);
            };
            btns.append(b);
          }
        }
        row.append(lbl, btns);
        container.append(row);
      }
    }
    body.replaceChildren(frag);
    updatePanelBadges();
  }

  function renderLeaksUi() {
    const rows = rmState.leakedEnemies.map((lk, i) => {
      const li = document.createElement('li');
      const lbl = document.createElement('span');
      lbl.textContent = `${enemyName(lk.enemyKey)} ×${lk.count} · owner:${lk.sourcePlayerId}`;
      const del = document.createElement('button');
      del.type = 'button';
      del.textContent = 'Remove';
      del.onclick = () => {
        rmState.leakedEnemies.splice(i, 1);
        renderLeaksUi();
        if (($('live-kind')?.value || rmState.kind) === 'unite' || onUnite(template)) {
          generateLiveWaveAndApply({ kind: 'unite' });
        }
      };
      li.append(lbl, del);
      return li;
    });
    $('leak-list').replaceChildren(...(rows.length ? rows : [Object.assign(document.createElement('li'), { className: 'sb-empty', textContent: 'Default leaked enemies when Unite starts.' })]));
  }

  function generateLiveWaveAndApply({
    modeId = $('live-mode')?.value || rmState.modeId,
    round = Number($('live-round')?.value) || rmState.round,
    kind = $('live-kind')?.value || rmState.kind,
    bossId = $('live-boss')?.value || rmState.bossId,
    seed = Number($('live-seed')?.value) || rmState.seed,
    stageId = $('map').value,
    variantType = variant.type || null,
    entryKey = variant.entry || null,
  } = {}) {
    if (!variantKit) { status('Wave generator module failed to load.', true); return null; }
    rmState.modeId = modeId;
    rmState.round = intRange(round, 1, 16, 5);
    rmState.kind = W.WAVE_KINDS.has(kind) ? kind : 'normal';
    rmState.bossId = bossId;
    rmState.seed = (Number(seed) >>> 0) || 1;
    rmState.replay = null;
    if ($('live-mode')) $('live-mode').value = rmState.modeId;
    if ($('live-round')) $('live-round').value = String(rmState.round);
    if ($('live-kind')) $('live-kind').value = rmState.kind;
    if ($('live-boss')) $('live-boss').value = rmState.bossId;
    if ($('live-seed')) $('live-seed').value = String(rmState.seed);

    const liveGd = liveGameData(rmState.modeId, rmState.rules);
    const rng = variantKit.rng.createRng(rmState.seed);
    const bounties = SM.extractBountiesFromEffects(rmState.playerEffects, data.getRaw('choices'));
    const built = W.generateLiveWave(variantKit.waves, liveGd, rng, {
      modeId: rmState.modeId,
      round: rmState.round,
      kind: rmState.kind,
      stageId,
      bossId: rmState.bossId,
      variantType,
      entryKey,
      leaked: rmState.leakedEnemies,
      helperCount: rmState.uniteHelperCount,
      bounties,
      ownerPlayerId: myId,
    });
    const liveKey = `live:${rmState.modeId}:r${rmState.round}:${rmState.kind}:${rmState.seed}`;
    templates.set(liveKey, built);
    fillWaveSelect();
    setWave(liveKey);
    const sc = built.spec.flags?.enemyScale;
    const sum = sc ? `${built.difficulty} R${built.round} · HP ×${sc.hpMul} · ATK ×${sc.atkMul} · SPD ×${sc.speedMul}` : `${built.difficulty} R${built.round}`;
    if ($('live-scale-sum')) $('live-scale-sum').textContent = sum;
    status(`Live wave ready: ${sum} (${built.spec.spawns.length} spawn groups).`);
    return built;
  }

  let syncBoardSwitcherUi = () => {};
  function hydrateFromReplayResult(ext) {
    if (!ext || !ext.spec) throw new Error('Replay payload missing BattleSpec');
    const h = ext.hydrate || {};
    rmState.replay = {
      spec: ext.spec,
      poolFrames: ext.poolFrames || [],
      siblings: ext.siblings || [],
      dirty: false,
    };
    rmState.modeId = h.modeId || rmState.modeId;
    rmState.round = h.round || rmState.round;
    rmState.kind = h.kind || rmState.kind;
    rmState.seed = (Number(h.seed) >>> 0) || rmState.seed;
    rmState.bossId = h.bossId || rmState.bossId;
    rmState.rules = SM.normalizeRules(h.rules || h.lobbyRules || {});
    try { data.setRules?.(rmState.rules); } catch { /* ignore */ }
    rmState.morphPlus = h.morphPairing === 'plus';

    if ($('live-mode') && [...$('live-mode').options].some((o) => o.value === rmState.modeId)) $('live-mode').value = rmState.modeId;
    if ($('live-round')) $('live-round').value = String(rmState.round);
    if ($('live-kind')) $('live-kind').value = rmState.kind;
    if ($('live-seed')) $('live-seed').value = String(rmState.seed);
    if ($('live-boss') && h.bossId) $('live-boss').value = h.bossId;
    if ($('morph-plus')) $('morph-plus').checked = rmState.morphPlus;

    const targetStageId = h.stageId || template.spec.stageId;
    if (targetStageId && data.lookup('stages', targetStageId)) {
      baseStage = data.lookup('stages', targetStageId);
      if ($('map') && maps.includes(targetStageId)) $('map').value = targetStageId;
    }

    const p0 = h.players?.[0] || {};
    rmState.bandId = p0.bandId || '';
    if ($('band-id')) $('band-id').value = rmState.bandId;
    rmState.bandProgressCfg = {
      current: p0.bandProgress?.progress?.current || 0,
      total: p0.bandProgress?.progress?.total || 0,
      roundCurrent: p0.bandProgress?.roundProgress?.current || 0,
      roundTotal: p0.bandProgress?.roundProgress?.total || 0,
    };
    $('band-prog-cur').value = String(rmState.bandProgressCfg.current);
    $('band-prog-tot').value = String(rmState.bandProgressCfg.total);
    $('band-prog-rcur').value = String(rmState.bandProgressCfg.roundCurrent);
    $('band-prog-rtot').value = String(rmState.bandProgressCfg.roundTotal);
    rmState.playerEffects = Array.isArray(p0.playerEffects) ? JSON.parse(JSON.stringify(p0.playerEffects)) : [];
    rmState.manualDeviceOverrides = p0.deviceOverrides ? { ...p0.deviceOverrides } : {};
    rmState.uniteFeverCarry = Number(p0.feverCarry) || 0;
    if ($('unite-fever')) $('unite-fever').value = String(rmState.uniteFeverCarry);
    if (Number.isFinite(p0.lpForBoss)) { rmState.bossLp = p0.lpForBoss; $('boss-lp').value = String(p0.lpForBoss); }

    // Hydrate layers & units onto main board
    layers = {};
    for (const [bid, bObj] of Object.entries(p0.bonds || {})) {
      if (bObj && Number(bObj.layers) > 0) layers[bid] = Number(bObj.layers);
    }
    const toSandboxUnit = (u) => ({
      chessId: u.chessId,
      ...(u.diy ? { diy: { ...u.diy } } : null),
      row: u.row,
      col: u.col,
      skillIndex: Number.isInteger(u.skillIndex) ? u.skillIndex : 0,
      dir: u.dir || 'RIGHT',
      skin: u.skin || null,
      items: Array.isArray(u.items) ? [...u.items] : [],
      module: u.moduleId || null,
      sp: u.carryState?.sp ?? null,
      potential: u.potential ?? rmState.defPotential,
      cultivate: u.cultivate ?? rmState.defCultivate,
      ...(u.standIn ? { standIn: true } : null),
      ...(Array.isArray(u.grantedBonds) && u.grantedBonds.length ? { grantedBonds: [...u.grantedBonds] } : null),
      ...(Number.isFinite(u.carryState?.hpPct) ? { hpPct: u.carryState.hpPct } : null),
      ...(u.carryState?.down ? { down: true } : null),
      ...(Array.isArray(u.itemProgress) ? { itemProgress: u.itemProgress.map((ip) => ({ ...ip })) } : null),
    });
    rmState.editBoardTarget = 'main';
    delete rmState._mainBoardBackup;
    board = (p0.units || []).filter((u) => u && u.kind !== 'token').map(toSandboxUnit);
    bench.fill(null);

    if (ext.kind === 'unite' && h.players?.length > 1) {
      rmState.uniteHelperCount = 2;
      $('unite-helper-count').value = '2';
      rmState.leftHelperBoard = (h.players[1].units || []).filter((u) => u && u.kind !== 'token').map(toSandboxUnit);
    } else if (W.BOSS_KINDS.has(ext.kind) && h.players?.length > 1) {
      rmState.bossPartnerOn = true;
      $('boss-partner-on').checked = true;
      rmState.partnerBoard = (h.players[1].units || []).filter((u) => u && u.kind !== 'token').map(toSandboxUnit);
    } else {
      rmState.bossPartnerOn = false;
      $('boss-partner-on').checked = false;
    }

    const rKey = `replay:r${ext.round}:${ext.field}`;
    const tpl = {
      live: true,
      replay: true,
      kind: ext.kind,
      round: ext.round,
      modeId: rmState.modeId,
      stageId: targetStageId,
      bossId: h.bossId || null,
      title: `Replay R${ext.round} · ${ext.field} (${ext.kind})`,
      spec: ext.spec,
    };
    templates.set(rKey, tpl);
    fillWaveSelect();
    setWave(rKey);
    rmState.replay = { spec: ext.spec, poolFrames: ext.poolFrames || [], siblings: ext.siblings || [], dirty: false };
    syncBoardSwitcherUi();
    renderMatchSummary();
    renderEffectsList();
    renderRulesDrawer();
    applyStageOverrides();
    status(`Replay R${ext.round} (${ext.field}) loaded${ext.siblings?.length ? ` · ${ext.siblings.length} sibling field(s) · ${ext.poolFrames?.length || 0} pool keyframes` : ''}.`);
  }

  // Populate Phase 2 selectors & attach UI events
  {
    const bossesList = (data.list('bosses') || []).map((b) => [b.id || b.bossId, b.name || b.id]);
    if ($('live-boss')) {
      $('live-boss').replaceChildren(...bossesList.map(([id, name]) => new Option(`${name} (${id})`, id)));
      $('live-boss').value = rmState.bossId;
    }
    const assetM = data.get('assets');
    const bands = SM.bandsCatalog(data.get('bands'));
    if ($('band-id')) {
      $('band-id').replaceChildren(new Option('None', ''), ...bands.map((b) => new Option(`${b.name} (${b.id})`, b.id)));
      $('band-id').value = rmState.bandId;
    }
    const fxCat = SM.playerEffectsCatalog(data.get('choices'), data.get('effects'));
    if ($('fx-pick')) {
      $('fx-pick').replaceChildren(...fxCat.map((f) => {
        const opt = new Option(`[${f.kind}] ${f.name}`, f.effectId);
        opt.title = f.effectId;
        return opt;
      }));
    }
    if ($('leak-enemy')) {
      $('leak-enemy').replaceChildren(...foes.slice(0, 120).map((e) => new Option(foeLabel(e), e.key)));
    }
    if ($('def-pot')) $('def-pot').value = String(rmState.defPotential);
    if ($('def-cult')) $('def-cult').value = String(rmState.defCultivate);
    if ($('boss-alive')) $('boss-alive').value = String(rmState.bossAlive);
    if ($('boss-lp')) $('boss-lp').value = String(rmState.bossLp);
    if ($('morph-plus')) $('morph-plus').checked = rmState.morphPlus;
    if ($('ga-on')) $('ga-on').checked = rmState.grandAlliance;
    if ($('ofa-on')) $('ofa-on').checked = rmState.oneForAll;
    renderMatchSummary();
    renderEffectsList();
    renderRulesDrawer();
    renderDevicesUi();
    renderLeaksUi();
    updateBossPoolReadout();
    updatePanelBadges();

    // ---- Match Rules Window (#match-backdrop / #match-modal) ----------------------------------------
    let bandSearchQ = '';
    let fxSearchQ = '';
    let fxKindFilter = 'all';
    const renderBandCards = () => {
      const host = $('band-cards');
      if (!host) return;
      const needle = bandSearchQ.trim().toLowerCase();
      const filtered = bands.filter((b) => !needle || b.name.toLowerCase().includes(needle)
        || (b.desc || '').toLowerCase().includes(needle) || (b.effectName || '').toLowerCase().includes(needle));
      const nodes = filtered.map((b) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `sb-mcard${rmState.bandId === b.id ? ' is-on' : ''}`;
        const hd = document.createElement('div');
        hd.className = 'sb-mcard__head';
        const icon = bandIconUrl(assetM, b.id);
        if (icon) {
          const img = document.createElement('img');
          img.src = icon;
          img.alt = '';
          img.width = 22;
          img.height = 22;
          hd.append(img);
        }
        const ttl = document.createElement('b');
        ttl.textContent = b.name;
        hd.append(ttl);
        if (b.effectName) {
          const tag = document.createElement('span');
          tag.className = 'sb-mcard__tag';
          tag.textContent = b.effectName;
          hd.append(tag);
        }
        const desc = document.createElement('p');
        desc.textContent = b.desc || b.id;
        btn.append(hd, desc);
        btn.onclick = () => {
          rmState.bandId = rmState.bandId === b.id ? '' : b.id;
          if ($('band-id')) $('band-id').value = rmState.bandId;
          if (rmState.replay) rmState.replay.dirty = true;
          renderMatchSummary();
          renderBandCards();
          sync();
        };
        return btn;
      });
      host.replaceChildren(...(nodes.length ? nodes : [Object.assign(document.createElement('p'), { className: 'sb-empty', textContent: 'No strategies match filter.' })]));
    };
    const renderFxCards = () => {
      const host = $('fx-cards');
      if (!host) return;
      const needle = fxSearchQ.trim().toLowerCase();
      const filtered = fxCat.filter((f) => {
        if (fxKindFilter !== 'all' && f.kind !== fxKindFilter) return false;
        if (!needle) return true;
        return f.name.toLowerCase().includes(needle) || (f.desc || '').toLowerCase().includes(needle) || f.effectId.toLowerCase().includes(needle);
      });
      const activeCounts = new Map();
      for (const ef of rmState.playerEffects) {
        const eid = ef.data?.effectId || ef.key;
        activeCounts.set(eid, (activeCounts.get(eid) || 0) + 1);
      }
      const nodes = filtered.map((f) => {
        const cnt = activeCounts.get(f.effectId) || 0;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `sb-mcard${cnt ? ' is-on' : ''}`;
        const hd = document.createElement('div');
        hd.className = 'sb-mcard__head';
        const ttl = document.createElement('b');
        ttl.textContent = f.name;
        const tag = document.createElement('span');
        tag.className = 'sb-mcard__tag';
        tag.textContent = cnt ? `${f.kind} ×${cnt}` : f.kind;
        hd.append(ttl, tag);
        const desc = document.createElement('p');
        desc.textContent = f.desc || f.effectId;
        btn.append(hd, desc);
        btn.onclick = () => {
          const entry = SM.makePlayerEffectEntry(f, {
            index: rmState.playerEffects.length + 1,
            prepOk: $('fx-prep-ok')?.checked ?? true,
          });
          rmState.playerEffects.push(entry);
          if (rmState.replay) rmState.replay.dirty = true;
          renderEffectsList();
          renderFxCards();
          applyStageOverrides();
          status(`Added ${f.name}.`);
        };
        return btn;
      });
      host.replaceChildren(...(nodes.length ? nodes : [Object.assign(document.createElement('p'), { className: 'sb-empty', textContent: 'No tactics or buffs match filter.' })]));
    };
    const setMatchModalTab = (tabId) => {
      for (const btn of document.querySelectorAll('#match-modal-tabs button[data-mtab]')) {
        btn.setAttribute('aria-selected', String(btn.dataset.mtab === tabId));
      }
      for (const pane of document.querySelectorAll('#match-modal [data-mpane]')) {
        pane.hidden = pane.dataset.mpane !== tabId;
      }
    };
    if ($('match-open-btn') && $('match-backdrop')) {
      $('match-open-btn').onclick = () => {
        renderBandCards();
        renderFxCards();
        $('match-backdrop').hidden = false;
      };
      $('match-modal-close').onclick = () => { $('match-backdrop').hidden = true; };
      $('match-backdrop').onclick = (e) => { if (e.target === $('match-backdrop')) $('match-backdrop').hidden = true; };
      $('match-modal-tabs').onclick = (e) => {
        const btn = e.target.closest?.('button[data-mtab]');
        if (btn) setMatchModalTab(btn.dataset.mtab);
      };
    }
    if ($('band-search')) $('band-search').oninput = () => { bandSearchQ = $('band-search').value; renderBandCards(); };
    if ($('band-clear')) {
      $('band-clear').onclick = () => {
        rmState.bandId = '';
        if ($('band-id')) $('band-id').value = '';
        if (rmState.replay) rmState.replay.dirty = true;
        renderMatchSummary();
        renderBandCards();
        sync();
      };
    }
    if ($('fx-search')) $('fx-search').oninput = () => { fxSearchQ = $('fx-search').value; renderFxCards(); };
    if ($('fx-kind-filter')) {
      $('fx-kind-filter').onclick = (e) => {
        const btn = e.target.closest?.('button[data-fk]');
        if (!btn) return;
        fxKindFilter = btn.dataset.fk || 'all';
        for (const b of $('fx-kind-filter').querySelectorAll('button[data-fk]')) {
          b.setAttribute('aria-pressed', String(b === btn));
        }
        renderFxCards();
      };
    }
    renderBandCards();
    renderFxCards();

    let waveSource = waveId === DUMMY_WAVE ? 'dummy' : (preset || waveId === W.EMPTY || !template?.live) ? 'preset' : 'live';
    const updateContextualWaveUi = () => {
      const liveKind = $('live-kind')?.value || rmState.kind;
      for (const b of document.querySelectorAll('#wave-source button[data-src]')) {
        b.setAttribute('aria-pressed', String(b.dataset.src === waveSource));
      }
      if ($('live-wave-fields')) $('live-wave-fields').hidden = waveSource !== 'live';
      if ($('preset-wave-wrap')) $('preset-wave-wrap').hidden = waveSource !== 'preset';
      if ($('live-boss-wrap')) $('live-boss-wrap').hidden = waveSource !== 'live' || !['boss', 'hidden'].includes(liveKind);
      if ($('variant-row')) {
        const showVar = (waveSource === 'live' && liveKind === 'normal')
          || (waveSource === 'preset' && !preset && waveId !== W.EMPTY && waveId !== DUMMY_WAVE && !onUnite(template));
        $('variant-row').hidden = !showVar;
      }
      if ($('unite-wave-wrap')) $('unite-wave-wrap').hidden = !(liveKind === 'unite' || onUnite(template));
    };
    syncWaveContext = (nextId) => {
      if (nextId === DUMMY_WAVE) waveSource = 'dummy';
      else if (String(nextId || '').startsWith('live:')) waveSource = 'live';
      else if (nextId != null) waveSource = 'preset';
      updateContextualWaveUi();
      fillVariants();
    };
    if ($('wave-source')) {
      $('wave-source').onclick = (e) => {
        const btn = e.target.closest?.('button[data-src]');
        if (!btn) return;
        const src = btn.dataset.src;
        if (src === 'dummy') {
          waveSource = 'dummy';
          setWave(DUMMY_WAVE);
          status('Quick Dummy wave loaded (high-HP punching bag on first ground route).');
        } else {
          waveSource = src === 'preset' ? 'preset' : 'live';
          updateContextualWaveUi();
          fillVariants();
        }
      };
    }
    if ($('live-kind')) {
      $('live-kind').onchange = () => {
        updateContextualWaveUi();
        fillVariants();
      };
    }
    if ($('live-round')) $('live-round').onchange = () => fillVariants();
    if ($('live-mode')) $('live-mode').onchange = () => fillVariants();
    updateContextualWaveUi();
    fillVariants();
    $('live-reroll').onclick = () => {
      $('live-seed').value = String(Math.floor(Math.random() * 0x7fffffff) + 1);
      generateLiveWaveAndApply();
    };
    $('live-apply').onclick = () => generateLiveWaveAndApply();
    $('def-pot').onchange = () => { rmState.defPotential = intRange($('def-pot').value, 1, 6, 6); renderMatchSummary(); changed(); };
    $('def-cult').onchange = () => { rmState.defCultivate = intRange($('def-cult').value, 0, 3, 3); renderMatchSummary(); changed(); };
    $('apply-cult-all').onclick = () => {
      for (const u of [...board, ...bench.filter(Boolean)]) {
        u.potential = rmState.defPotential;
        u.cultivate = rmState.defCultivate;
      }
      if (rmState.replay) rmState.replay.dirty = true;
      changed();
      status(`Applied P${rmState.defPotential} / ${PROMO_SHORT[rmState.defCultivate] ?? 'E2 60'} to all units.`);
    };
    $('band-id').onchange = () => {
      rmState.bandId = $('band-id').value;
      if (rmState.replay) rmState.replay.dirty = true;
      renderMatchSummary();
      renderBandCards();
      sync();
    };
    $('ofa-on').onchange = () => { rmState.oneForAll = $('ofa-on').checked; renderMatchSummary(); sync(); };
    for (const bid of ['band-prog-cur', 'band-prog-tot', 'band-prog-rcur', 'band-prog-rtot']) {
      $(bid).onchange = () => {
        rmState.bandProgressCfg = {
          current: Number($('band-prog-cur').value) || 0,
          total: Number($('band-prog-tot').value) || 0,
          roundCurrent: Number($('band-prog-rcur').value) || 0,
          roundTotal: Number($('band-prog-rtot').value) || 0,
        };
        if (rmState.replay) rmState.replay.dirty = true;
      };
    }
    if ($('qequip-apply')) {
      $('qequip-apply').onclick = () => {
        const sel = $('qequip-select');
        const presetKey = sel?.value;
        if (!presetKey) return;
        if (!board.length) { status('Place at least one operator on the board first.', true); return; }
        const selIdx = ui.unit != null ? board.findIndex((u) => u.uid === ui.unit) : 0;
        board = SM.applyQuickEquipPreset(board, presetKey, { selectedIndex: selIdx >= 0 ? selIdx : 0 });
        if (rmState.replay) rmState.replay.dirty = true;
        changed();
        const label = sel.selectedOptions?.[0]?.textContent || presetKey;
        status(`Applied quick-equip preset: ${label}.`);
      };
    }
    if ($('qequip-clear-all')) {
      $('qequip-clear-all').onclick = () => {
        if (!board.length) { status('Place at least one operator on the board first.', true); return; }
        board = SM.applyQuickEquipPreset(board, 'clear_equips');
        if (rmState.replay) rmState.replay.dirty = true;
        changed();
        status('Cleared equipment from all board units.');
      };
    }
    if ($('fx-add')) {
      $('fx-add').onclick = () => {
        const eid = $('fx-pick').value;
        if (!eid) return;
        const meta = fxCat.find((f) => f.effectId === eid);
        const entry = SM.makePlayerEffectEntry(meta || eid, {
          index: rmState.playerEffects.length + 1,
          prepOk: $('fx-prep-ok').checked,
        });
        rmState.playerEffects.push(entry);
        if (rmState.replay) rmState.replay.dirty = true;
        renderEffectsList();
        renderFxCards();
        applyStageOverrides();
        status(`Added playerEffect ${meta?.name || eid}.`);
      };
    }
    $('risks-reset').onclick = () => {
      rmState.rules = SM.normalizeRules({});
      try { data.setRules?.(rmState.rules); } catch { /* ignore */ }
      renderRulesDrawer();
      renderBonds();
      updateBossPoolReadout();
    };
    $('boss-alive').onchange = () => { rmState.bossAlive = intRange($('boss-alive').value, 1, 8, 4); updateBossPoolReadout(); };
    $('boss-lp').onchange = () => { rmState.bossLp = intRange($('boss-lp').value, 1, 999, 40); };
    $('morph-plus').onchange = () => { rmState.morphPlus = $('morph-plus').checked; sync(); };
    $('boss-patriot-skip').onchange = () => { rmState.bossPatriotSkipped = $('boss-patriot-skip').checked; updateBossPoolReadout(); };
    $('dev-ovr-reset').onclick = () => { rmState.manualDeviceOverrides = {}; if (rmState.replay) rmState.replay.dirty = true; applyStageOverrides(); };

    const cloneBoardArr = (arr) => (arr || []).map((u) => ({
      ...u,
      items: [...(u.items || [])],
      ...(u.grantedBonds ? { grantedBonds: [...u.grantedBonds] } : null),
      ...(u.itemProgress ? { itemProgress: u.itemProgress.map((p) => ({ ...p })) } : null),
    }));
    syncBoardSwitcherUi = () => {
      const target = rmState.editBoardTarget || 'main';
      const mainCount = target === 'main' ? board.length : (rmState._mainBoardBackup?.length || 0);
      const leftCount = target === 'left' ? board.length : (rmState.leftHelperBoard?.length || 0);
      const partnerCount = target === 'partner' ? board.length : (rmState.partnerBoard?.length || 0);
      const tabs = $('unite-board-tabs');
      if (tabs) {
        for (const btn of tabs.querySelectorAll('button[data-board]')) {
          const k = btn.dataset.board;
          btn.setAttribute('aria-selected', String(k === target));
          if (k === 'main') btn.textContent = `Your Squad (R) · ${mainCount}`;
          else if (k === 'left') btn.textContent = `Left Helper · ${leftCount}`;
          else if (k === 'partner') {
            btn.hidden = !rmState.bossPartnerOn && partnerCount === 0 && target !== 'partner';
            btn.textContent = `Partner · ${partnerCount}`;
          }
        }
      }
      const banner = $('sb-board-banner');
      if (banner) {
        banner.hidden = target === 'main';
        if ($('sb-board-banner-txt')) {
          $('sb-board-banner-txt').textContent = target === 'partner'
            ? 'Editing Boss Partner Squad'
            : 'Editing Left Helper Squad';
        }
      }
    };
    const switchEditBoard = (next) => {
      const prev = rmState.editBoardTarget || 'main';
      if (next === prev) return;
      if (prev === 'left') rmState.leftHelperBoard = cloneBoardArr(board);
      else if (prev === 'partner') rmState.partnerBoard = cloneBoardArr(board);
      else rmState._mainBoardBackup = cloneBoardArr(board);
      if (next === 'left') board = cloneBoardArr(rmState.leftHelperBoard || []);
      else if (next === 'partner') board = cloneBoardArr(rmState.partnerBoard || []);
      else if (rmState._mainBoardBackup) board = cloneBoardArr(rmState._mainBoardBackup);
      rmState.editBoardTarget = next;
      syncBoardSwitcherUi();
      changed();
      status(`Editing ${next === 'main' ? 'Your Squad (Main/Right)' : next === 'left' ? 'Left Helper' : 'Partner'} board.`);
    };
    flushEditedBoard = () => {
      if ((rmState.editBoardTarget || 'main') !== 'main') switchEditBoard('main');
    };
    if ($('unite-board-tabs')) {
      $('unite-board-tabs').onclick = (e) => {
        const btn = e.target.closest?.('button[data-board]');
        if (btn?.dataset.board) switchEditBoard(btn.dataset.board);
      };
    }
    if ($('sb-board-banner-back')) $('sb-board-banner-back').onclick = () => switchEditBoard('main');
    syncBoardSwitcherUi();

    $('unite-helper-count').onchange = () => {
      rmState.uniteHelperCount = Number($('unite-helper-count').value) || 2;
      if (($('live-kind')?.value || rmState.kind) === 'unite' || onUnite(template)) {
        generateLiveWaveAndApply({ kind: 'unite' });
      }
    };
    $('unite-fever').onchange = () => { rmState.uniteFeverCarry = Math.max(0, Math.min(450, Number($('unite-fever').value) || 0)); };
    $('ga-on').onchange = () => { rmState.grandAlliance = $('ga-on').checked; updateBossPoolReadout(); updatePanelBadges(); sync(); };
    $('ga-relay').onchange = () => { rmState.grandAllianceRelay = Math.max(1, Math.min(6, Math.trunc(Number($('ga-relay').value) || 1))); };
    $('boss-partner-on').onchange = () => { rmState.bossPartnerOn = $('boss-partner-on').checked; syncBoardSwitcherUi(); updatePanelBadges(); };
    $('unite-copy-helper').onclick = () => {
      const src = rmState.editBoardTarget === 'main' ? board : (rmState._mainBoardBackup || []);
      rmState.leftHelperBoard = cloneBoardArr(src);
      if (rmState.editBoardTarget === 'left') {
        board = cloneBoardArr(rmState.leftHelperBoard);
        changed();
      } else {
        syncBoardSwitcherUi();
      }
      status(`Copied ${rmState.leftHelperBoard.length} operator(s) to Left Helper squad.`);
    };
    const triggerUniteRebuild = () => {
      if (($('live-kind')?.value || rmState.kind) === 'unite' || onUnite(template)) {
        generateLiveWaveAndApply({ kind: 'unite' });
      }
    };
    $('leak-add').onclick = () => {
      const key = $('leak-enemy').value;
      if (!key) return;
      rmState.leakedEnemies.push({
        enemyKey: key,
        sourcePlayerId: $('leak-owner').value.trim() || 's1',
        count: Math.max(1, Math.min(20, Math.trunc(Number($('leak-count').value) || 1))),
      });
      renderLeaksUi();
      triggerUniteRebuild();
    };
    if ($('leak-sample')) {
      $('leak-sample').onclick = () => {
        const groundFoes = foes.filter((e) => !e.isFlyEnemy && e.rank !== 'BOSS');
        const picks = [
          groundFoes.find((e) => /slug|slime/i.test(e.key)) || groundFoes[0],
          groundFoes.find((e) => e.rank === 'ELITE') || groundFoes[1] || groundFoes[0],
          groundFoes[2] || groundFoes[0],
        ].filter(Boolean);
        rmState.leakedEnemies = picks.map((e, i) => ({
          enemyKey: e.key,
          sourcePlayerId: i % 2 === 0 ? 's1' : 's2',
          count: i === 0 ? 3 : 2,
        }));
        renderLeaksUi();
        triggerUniteRebuild();
        status('Loaded sample leaked enemies into Unite wave.');
      };
    }

    // Match Record Replay Local + Remote Server Picker & Drag & Drop (/dev/replay-record, /dev/replay-records, /dev/remote-*)
    let pendingReplayPayload = null;
    let replaySource = 'local';
    let remoteServers = [];
    const populateReplaySummary = (summary, payload, label) => {
      pendingReplayPayload = payload;
      const roundsList = summary?.rounds || [];
      $('replay-round').replaceChildren(...roundsList.map((r) => new Option(`R${r.r} (${r.kinds.join('/')})`, String(r.r))));
      const fillReplayFields = () => {
        const rNum = Number($('replay-round').value);
        const rObj = roundsList.find((x) => x.r === rNum);
        const fOpts = (rObj?.fields || []).map((f) => new Option(`${f.field} [${f.kind}] · ${f.players.join(',') || 'solo'} (${f.unitCount} units)`, f.field));
        $('replay-field').replaceChildren(...fOpts);
      };
      $('replay-round').onchange = fillReplayFields;
      if (roundsList.length) {
        $('replay-round').value = String(roundsList[roundsList.length - 1].r);
        fillReplayFields();
      }
      $('replay-load').disabled = !roundsList.length;
      $('replay-status').textContent = `Ready (${label}): ${summary.mode} ${summary.difficulty} · seed ${summary.seed} · ${roundsList.length} rounds`;
      updatePanelBadges();
    };
    const renderRecordOptions = (recs, emptyLabel) => {
      const sel = $('replay-records-list');
      if (!sel) return;
      if (!recs.length) {
        sel.replaceChildren(new Option(emptyLabel, ''));
        return;
      }
      sel.replaceChildren(
        new Option(`Pick a match record (${recs.length})…`, ''),
        ...recs.map((r) => {
          const p = r.relPath || r.recordPath || '';
          const day = r.day || r.date || '';
          const name = r.name || r.id || p;
          const desc = r.mode ? `${r.mode} ${r.difficulty || ''} · R${r.rounds ?? '?'}` : `${Math.max(1, Math.round((r.bytes || 0) / 1024))} KB`;
          return new Option(`${day} · ${desc} (${name})`, p);
        }),
      );
    };
    const fillManageForm = (srv) => {
      if ($('rm-srv-label')) $('rm-srv-label').value = srv?.label || '';
      if ($('rm-srv-url')) $('rm-srv-url').value = srv?.baseUrl || '';
      if ($('rm-srv-user')) $('rm-srv-user').value = srv?.adminName || '';
      if ($('rm-srv-tok')) {
        $('rm-srv-tok').value = '';
        $('rm-srv-tok').placeholder = srv?.hasToken ? 'Saved (leave blank to keep)' : 'Admin token (stored only in .cache)';
      }
      if ($('rm-srv-del')) $('rm-srv-del').disabled = !srv;
    };
    const loadRemoteRecords = async (dayOverride = '') => {
      const serverId = $('remote-server-sel')?.value || '';
      const sel = $('replay-records-list');
      const daySel = $('remote-day-sel');
      if (!serverId) {
        if (daySel) daySel.replaceChildren(new Option('Add a server under Manage…', ''));
        if (sel) sel.replaceChildren(new Option('No server selected', ''));
        return;
      }
      try {
        $('replay-status').textContent = `Connecting to ${serverId}…`;
        const qs = new URLSearchParams({ server: serverId, ...(dayOverride ? { day: dayOverride } : null) });
        const resp = await fetch(genUrl(`/dev/remote-records?${qs}`));
        const json = await resp.json();
        if (!resp.ok || !json.ok) throw new Error(json.error || `HTTP ${resp.status}`);
        const days = Array.isArray(json.days) ? json.days : [];
        if (daySel) {
          daySel.replaceChildren(...(days.length
            ? days.map((d) => new Option(`${d.day} · ${d.files} rec (${Math.max(1, Math.round((d.bytes || 0) / 1024))} KB)`, d.day))
            : [new Option('No dates recorded on server', '')]));
          if (json.activeDay && days.some((d) => d.day === json.activeDay)) daySel.value = json.activeDay;
        }
        const recs = Array.isArray(json.records) ? json.records : [];
        renderRecordOptions(recs, 'No records for selected date');
        $('replay-status').textContent = `${serverId} (${json.activeDay || 'empty'}): ${recs.length} record(s)${json.source === 'zip-fallback' ? ' · cached via ZIP' : ''}`;
      } catch (err) {
        if (sel) sel.replaceChildren(new Option('Failed to list remote records', ''));
        $('replay-status').textContent = String(err?.message || err);
      }
    };
    const loadRemoteServers = async (preferId = null) => {
      const srvSel = $('remote-server-sel');
      if (!srvSel) return;
      try {
        const resp = await fetch(genUrl('/dev/remote-servers'));
        if (!resp.ok) {
          if ($('replay-host-note')) $('replay-host-note').hidden = false;
          srvSel.replaceChildren(new Option('Localhost dev server only', ''));
          return;
        }
        const json = await resp.json();
        remoteServers = Array.isArray(json.servers) ? json.servers : [];
        const prev = preferId || srvSel.value;
        srvSel.replaceChildren(...(remoteServers.length
          ? remoteServers.map((s) => new Option(`${s.label} (${s.baseUrl})`, s.id))
          : [new Option('No servers saved — click Manage', '')]));
        if (prev && remoteServers.some((s) => s.id === prev)) srvSel.value = prev;
        const active = remoteServers.find((s) => s.id === srvSel.value) || null;
        fillManageForm(active);
        if (!remoteServers.length && $('remote-manage-box')) {
          $('remote-manage-box').hidden = false;
          if ($('remote-manage-toggle')) $('remote-manage-toggle').setAttribute('aria-expanded', 'true');
        }
        await loadRemoteRecords();
      } catch {
        srvSel.replaceChildren(new Option('Localhost dev server only', ''));
      }
    };
    const loadLocalRecords = async () => {
      const sel = $('replay-records-list');
      if (!sel) return;
      try {
        const resp = await fetch(genUrl('/dev/replay-records'));
        if (resp.status === 403 || resp.status === 404 || !resp.ok) {
          if ($('replay-host-note')) $('replay-host-note').hidden = false;
          sel.replaceChildren(new Option('Localhost dev server only', ''));
          if ($('replay-records-refresh')) $('replay-records-refresh').disabled = true;
          return;
        }
        const json = await resp.json();
        if ($('replay-host-note')) $('replay-host-note').hidden = true;
        if ($('replay-records-refresh')) $('replay-records-refresh').disabled = false;
        const recs = Array.isArray(json.records) ? json.records : [];
        renderRecordOptions(recs, 'No local records found');
      } catch {
        if ($('replay-host-note')) $('replay-host-note').hidden = false;
        sel.replaceChildren(new Option('Localhost dev server only', ''));
      }
    };
    const setReplaySource = (next) => {
      replaySource = next === 'remote' ? 'remote' : 'local';
      for (const b of document.querySelectorAll('#replay-source button[data-rsrc]')) {
        b.setAttribute('aria-pressed', String(b.dataset.rsrc === replaySource));
      }
      if ($('replay-remote-pane')) $('replay-remote-pane').hidden = replaySource !== 'remote';
      if ($('replay-list-lbl')) {
        $('replay-list-lbl').textContent = replaySource === 'remote' ? 'Remote Records' : 'Local Records (logs/records/)';
      }
      if (replaySource === 'remote') loadRemoteServers();
      else loadLocalRecords();
    };
    if ($('replay-source')) {
      $('replay-source').onclick = (e) => {
        const btn = e.target.closest?.('button[data-rsrc]');
        if (btn) setReplaySource(btn.dataset.rsrc);
      };
    }
    if ($('remote-manage-toggle')) {
      $('remote-manage-toggle').onclick = () => {
        const box = $('remote-manage-box');
        if (!box) return;
        box.hidden = !box.hidden;
        $('remote-manage-toggle').setAttribute('aria-expanded', String(!box.hidden));
        if (!box.hidden) {
          const cur = remoteServers.find((s) => s.id === $('remote-server-sel')?.value) || null;
          fillManageForm(cur);
        }
      };
    }
    if ($('remote-server-sel')) {
      $('remote-server-sel').onchange = () => {
        const cur = remoteServers.find((s) => s.id === $('remote-server-sel').value) || null;
        fillManageForm(cur);
        loadRemoteRecords();
      };
    }
    if ($('remote-day-sel')) $('remote-day-sel').onchange = () => loadRemoteRecords($('remote-day-sel').value);
    if ($('rm-srv-save')) {
      $('rm-srv-save').onclick = async () => {
        const curId = $('remote-server-sel')?.value || '';
        const existing = remoteServers.find((s) => s.id === curId) || null;
        const label = $('rm-srv-label')?.value?.trim() || '';
        const baseUrl = $('rm-srv-url')?.value?.trim() || '';
        const adminName = $('rm-srv-user')?.value?.trim() || '';
        const adminToken = $('rm-srv-tok')?.value?.trim() || '';
        try {
          const payload = {
            action: 'save',
            server: {
              ...(existing && existing.label === label ? { id: existing.id } : null),
              label,
              baseUrl,
              adminName,
              adminToken,
            },
          };
          const resp = await fetch(genUrl('/dev/remote-servers'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const json = await resp.json();
          if (!resp.ok || !json.ok) throw new Error(json.error || `HTTP ${resp.status}`);
          if ($('remote-manage-box')) $('remote-manage-box').hidden = true;
          if ($('remote-manage-toggle')) $('remote-manage-toggle').setAttribute('aria-expanded', 'false');
          await loadRemoteServers(json.serverId);
        } catch (err) {
          $('replay-status').textContent = String(err?.message || err);
        }
      };
    }
    if ($('rm-srv-del')) {
      $('rm-srv-del').onclick = async () => {
        const id = $('remote-server-sel')?.value || '';
        if (!id) return;
        try {
          const resp = await fetch(genUrl('/dev/remote-servers'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'delete', id }),
          });
          const json = await resp.json();
          if (!resp.ok || !json.ok) throw new Error(json.error || `HTTP ${resp.status}`);
          await loadRemoteServers();
        } catch (err) {
          $('replay-status').textContent = String(err?.message || err);
        }
      };
    }
    onReplayTabOpen = () => { if (replaySource === 'remote') loadRemoteServers(); else loadLocalRecords(); };
    if (activeTab === 'replay') loadLocalRecords();
    if ($('replay-records-refresh')) {
      $('replay-records-refresh').onclick = () => (replaySource === 'remote' ? loadRemoteRecords($('remote-day-sel')?.value || '') : loadLocalRecords());
    }
    if ($('replay-records-list')) {
      $('replay-records-list').onchange = async () => {
        const recordPath = $('replay-records-list').value;
        if (!recordPath) return;
        const remoteServer = replaySource === 'remote' ? ($('remote-server-sel')?.value || '') : null;
        try {
          $('replay-status').textContent = `Inspecting ${recordPath}…`;
          const body = { action: 'inspect', recordPath, ...(remoteServer ? { remoteServer } : null) };
          const resp = await fetch(genUrl('/dev/replay-record'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          const json = await resp.json();
          if (!resp.ok || !json.ok) throw new Error(json.error || `HTTP ${resp.status}`);
          populateReplaySummary(json.summary, remoteServer ? { remoteServer, recordPath } : { recordPath }, recordPath);
        } catch (err) {
          $('replay-status').textContent = String(err?.message || err);
        }
      };
    }
    const inspectRecordBuf = async (fileName, buf) => {
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const b64 = btoa(bin);
      const isGz = fileName.endsWith('.gz');
      $('replay-status').textContent = `Inspecting ${fileName}…`;
      const resp = await fetch(genUrl('/dev/replay-record'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'inspect', contentBase64: b64, gzip: isGz }),
      });
      const json = await resp.json();
      if (!resp.ok || !json.ok) throw new Error(json.error || `HTTP ${resp.status}`);
      populateReplaySummary(json.summary, { contentBase64: b64, gzip: isGz }, fileName);
    };
    const extractAndLoadReplay = async () => {
      if (!pendingReplayPayload) return;
      $('replay-status').textContent = 'Extracting BattleSpec & simulating sibling fields…';
      const resp = await fetch(genUrl('/dev/replay-record'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'extract',
          ...pendingReplayPayload,
          round: Number($('replay-round').value) || null,
          field: $('replay-field').value || null,
          simulateSiblings: $('replay-sim-siblings').checked,
        }),
      });
      const ext = await resp.json();
      if (!resp.ok || !ext.ok) throw new Error(ext.error || `Extract failed (${resp.status})`);
      hydrateFromReplayResult(ext);
      $('replay-status').textContent = `Hydrated R${ext.round} ${ext.field} (${ext.kind})${ext.poolFrames?.length ? ` · ${ext.poolFrames.length} Boss Pool frames` : ''}.`;
      updatePanelBadges();
    };
    $('replay-load').onclick = () => extractAndLoadReplay().catch((e) => { $('replay-status').textContent = String(e?.message || e); status(String(e?.message || e), true); });
    $('replay-file').onchange = (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      f.arrayBuffer().then((buf) => inspectRecordBuf(f.name, buf)).catch((err) => { $('replay-status').textContent = String(err?.message || err); });
    };
    const dz = $('replay-drop');
    dz.onclick = () => $('replay-file').click();
    dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('is-over'); };
    dz.ondragleave = () => dz.classList.remove('is-over');
    dz.ondrop = (e) => {
      e.preventDefault();
      dz.classList.remove('is-over');
      const f = e.dataTransfer?.files?.[0];
      if (f) f.arrayBuffer().then((buf) => inspectRecordBuf(f.name, buf)).catch((err) => { $('replay-status').textContent = String(err?.message || err); });
    };
  }

  sb.leftOut = leftOut;
  sb.season = () => (season ? season.id : DEFAULT_VERSION);
  sb.generateWave = generateLiveWaveAndApply;
  sb.applyRules = (partial) => {
    rmState.rules = SM.normalizeRules({ ...rmState.rules, ...partial });
    try { data.setRules?.(rmState.rules); } catch { /* ignore */ }
    renderRulesDrawer();
    renderBonds();
    updateBossPoolReadout();
    sync();
    return rmState.rules;
  };
  sb.setBand = (bandId, prog = null) => {
    rmState.bandId = bandId || '';
    if ($('band-id')) $('band-id').value = rmState.bandId;
    if (prog) rmState.bandProgressCfg = { ...rmState.bandProgressCfg, ...prog };
    renderMatchSummary();
    sync();
  };
  sb.setQuickEquip = (presetId) => {
    board = SM.applyQuickEquipPreset(board, presetId);
    changed();
  };
  sb.toggleDevice = (alias, active = null) => {
    const cur = rmState.manualDeviceOverrides[alias];
    rmState.manualDeviceOverrides[alias] = active != null ? !!active : !cur;
    applyStageOverrides();
    return rmState.manualDeviceOverrides[alias];
  };
  sb.loadReplayRecord = async (recordObj, { round = null, field = null, seat = null, simulateSiblings = true } = {}) => {
    const resp = await fetch(genUrl('/dev/replay-record'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'extract', record: recordObj, round, field, seat, simulateSiblings }),
    });
    const ext = await resp.json();
    if (!resp.ok || !ext.ok) throw new Error(ext.error || 'Replay extract failed');
    hydrateFromReplayResult(ext);
    return ext;
  };
  sb.realMatchState = () => ({ ...rmState, devOverrides: activeDevOverrides() });
  sb.ready = true;
  if (goAt != null) await jumpTo(goAt);
  else if (q.get('fight') === '1') await fight();
}

main().catch((e) => { sb.error = String(e?.stack || e); status(String(e?.message || e), true); console.error(e); });
