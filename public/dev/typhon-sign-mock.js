// public/dev/typhon-sign-mock.js — Interactive UI mock editor for Typhon Mod V <Sign> (#48 Step 2).
// Classic IIFE script (no inline script, no ES module) so it obeys server CSP over HTTP and also runs via file://.
(function () {
  'use strict';

  const SCHEMA_VERSION = 1;
  const ELEMENT_ID = 'typhon-v-sign';
  const MODEL_SCALE = 1 / 320; // matches UNIT.modelScale in public/js/render/style.js
  const HEADROOM_TILES = 1.18; // matches UNIT.headroom in public/js/render/style.js
  const BAR_WIDTH_TILES = 0.64; // matches UNIT.barWidth in public/js/render/style.js

  const OUTFITS = {
    default: {
      label: 'Default',
      avatar: '../assets/char/avatar/char_2012_typhon.png',
      portrait: '../assets/char/portrait/char_2012_typhon_2.png',
      frontSkel: '../assets/spine/op/char_2012_typhon/front/char_2012_typhon.skel',
      backSkel: '../assets/spine/op/char_2012_typhon/back/char_2012_typhon.skel',
    },
    summer_17: {
      label: 'Coral Coast (summer_17)',
      avatar: '../assets/outfit/avatar/char_2012_typhon_summer_17.png',
      portrait: '../assets/outfit/portrait/char_2012_typhon_summer_17.png',
      frontSkel: '../assets/outfit/spine/char_2012_typhon_summer_17/front/char_2012_typhon_summer_17.skel',
      backSkel: '../assets/outfit/spine/char_2012_typhon_summer_17/back/char_2012_typhon_summer_17.skel',
    },
    wild_9: {
      label: 'Achievement Star (wild_9)',
      avatar: '../assets/outfit/avatar/char_2012_typhon_wild_9.png',
      portrait: '../assets/outfit/portrait/char_2012_typhon_wild_9.png',
      frontSkel: '../assets/outfit/spine/char_2012_typhon_wild_9/front/char_2012_typhon_wild_9.skel',
      backSkel: '../assets/outfit/spine/char_2012_typhon_wild_9/back/char_2012_typhon_wild_9.skel',
    },
  };

  function defaultConfig() {
    return {
      schemaVersion: SCHEMA_VERSION,
      element: ELEMENT_ID,
      grid: {
        cols: 2,
        rows: 4,
        fillOrder: 'bl-tr',
        pipShape: 'circle',
        pipSize: 12,
        scaleWithTile: true,
        colGap: 3,
        rowGap: 3,
        skewX: 0,
        rotation: 0,
        unusedMode: 'hide',
      },
      style: {
        fullColor: '#ffffff',
        fullOpacity: 1,
        emptyColor: '#737880',
        emptyOpacity: 0.9,
        outlineColor: '#0d1014',
        outlineWidth: 2.2,
        outlineOpacity: 1,
        backingStyle: 'merged-halo',
        backingColor: '#0d1014',
        backingOpacity: 0.85,
        backingPadding: 3.5,
        backingRadius: 6,
        shading: 'subtle-3d',
        glowEnabled: true,
        glowColor: '#ffffff',
        glowBlur: 7,
        glowIntensity: 0.65,
        dropShadow: true,
        shadowBlur: 4,
        shadowOffsetY: 2,
        shadowOpacity: 0.45,
      },
      flash: {
        flashStyle: 'blink',
        flashColor: '#ffffff',
        flashDurationMs: 420,
        flashBlinks: 2,
        flashGlowBoost: 2.2,
        flashScalePunch: 1.24,
        fadeToGreyMs: 140,
        flashEasing: 'ease-out',
      },
      gain: {
        gainAnim: 'pop',
        gainDurationMs: 240,
        refillStaggerMs: 35,
      },
      placement: {
        context: 'sprite',
        anchor: 'bottom-left',
        offsetX: -48,
        offsetY: -22,
        scale: 1,
        mirrorWithFacing: false,
        countBadge: 'off',
        countFontSize: 11,
      },
      visibility: {
        hideWhenEmpty: 'show',
        emptyDimOpacity: 0.42,
        emptyHideDelayMs: 900,
      },
    };
  }

  function defaultPreview() {
    return {
      currentSign: 4,
      maxSign: 8,
      autoCycle: false,
      autoIntervalMs: 1400,
      speed: 1,
      tilePx: 140,
      isolatedZoom: 2,
      outfit: 'default',
      spineAnim: 'Idle',
      facing: 'RIGHT',
      showBars: true,
      backdrop: 'battle',
      showIndices: false,
      showAnchorGuide: true,
    };
  }

  const PRESETS = {
    reference: {
      label: 'Reference Default (2x4 Sprite BL)',
      apply: () => defaultConfig(),
    },
    compact: {
      label: 'Compact Sprite',
      apply: () => {
        const c = defaultConfig();
        c.grid.pipSize = 9;
        c.grid.colGap = 2;
        c.grid.rowGap = 2;
        c.style.outlineWidth = 1.6;
        c.style.backingPadding = 2.5;
        c.style.glowBlur = 5;
        c.placement.context = 'sprite';
        c.placement.anchor = 'bottom-left';
        c.placement.offsetX = -38;
        c.placement.offsetY = -18;
        return c;
      },
    },
    kjeragIce: {
      label: 'Kjerag Ice Glow',
      apply: () => {
        const c = defaultConfig();
        c.style.fullColor = '#f4fbff';
        c.style.emptyColor = '#5d6b78';
        c.style.glowColor = '#8ce3ff';
        c.style.glowBlur = 10;
        c.style.glowIntensity = 0.9;
        c.style.shading = 'gloss';
        c.flash.flashStyle = 'burst-ring';
        c.flash.flashColor = '#9be8ff';
        c.flash.flashScalePunch = 1.32;
        return c;
      },
    },
    portraitRight: {
      label: 'Right of Portrait',
      apply: () => {
        const c = defaultConfig();
        c.grid.pipSize = 9;
        c.grid.colGap = 2.5;
        c.grid.rowGap = 2.5;
        c.grid.scaleWithTile = false;
        c.style.outlineWidth = 1.6;
        c.style.backingStyle = 'rounded-plate';
        c.style.backingPadding = 4;
        c.style.backingRadius = 5;
        c.placement.context = 'portrait';
        c.placement.anchor = 'custom';
        c.placement.offsetX = -32;
        c.placement.offsetY = -12;
        return c;
      },
    },
    belowKjerag: {
      label: 'Below Kjerag Bond',
      apply: () => {
        const c = defaultConfig();
        c.grid.cols = 4;
        c.grid.rows = 2;
        c.grid.pipSize = 8.5;
        c.grid.colGap = 2.5;
        c.grid.rowGap = 2.5;
        c.grid.scaleWithTile = false;
        c.style.outlineWidth = 1.5;
        c.style.backingStyle = 'rounded-plate';
        c.style.backingPadding = 4;
        c.style.backingRadius = 5;
        c.placement.context = 'bond';
        c.placement.anchor = 'custom';
        c.placement.offsetX = -76;
        c.placement.offsetY = 58;
        return c;
      },
    },
    wide4x2: {
      label: 'Wide 4x2',
      apply: () => {
        const c = defaultConfig();
        c.grid.cols = 4;
        c.grid.rows = 2;
        c.grid.pipSize = 11;
        c.grid.colGap = 3;
        c.grid.rowGap = 3;
        c.placement.offsetX = -56;
        c.placement.offsetY = -14;
        return c;
      },
    },
  };

  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function applyEasing(t, kind) {
    t = clamp(t, 0, 1);
    if (kind === 'linear') return t;
    if (kind === 'ease-in-out') return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    if (kind === 'cubic-out') return 1 - Math.pow(1 - t, 3);
    return 1 - (1 - t) * (1 - t); // ease-out
  }

  function hexToRgba(hex, alpha) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return `rgba(255,255,255,${alpha})`;
    const n = parseInt(m[1], 16);
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    return `rgba(${r},${g},${b},${clamp(alpha, 0, 1)})`;
  }

  function mergeConfig(base, raw) {
    const out = clone(base);
    if (!raw || typeof raw !== 'object') return out;
    for (const sec of ['grid', 'style', 'flash', 'gain', 'placement', 'visibility']) {
      if (raw[sec] && typeof raw[sec] === 'object') {
        Object.assign(out[sec], raw[sec]);
      }
    }
    return out;
  }

  // Application state
  let config = defaultConfig();
  let preview = defaultPreview();
  const undoStack = [];
  const redoStack = [];
  let pipAnims = []; // per-slot { spendAt, spendDur, gainAt, gainDur, emptySince }
  let lastEmptyAt = null;
  let lastAutoCycleAt = 0;

  // DOM refs
  const $ = (id) => document.getElementById(id);
  const stageWrap = $('stageWrap');
  const sceneCanvas = $('sceneCanvas');
  const pixiMount = $('pixiMount');
  const hudContextLayer = $('hudContextLayer');
  const widgetAnchor = $('widgetAnchor');
  const signCanvas = $('signCanvas');
  const modePill = $('modePill');
  const simCurrent = $('simCurrent');
  const simVal = $('simVal');
  const filterInput = $('filterInput');
  const sidebarControls = $('sidebarControls');
  const stageHintRight = $('stageHintRight');
  const jsonModal = $('jsonModal');
  const jsonTextarea = $('jsonTextarea');
  const jsonError = $('jsonError');
  const jsonModalTitle = $('jsonModalTitle');
  const toastEl = $('toast');

  let toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('is-shown');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-shown'), 1900);
  }

  function pushUndo() {
    undoStack.push(JSON.stringify(config));
    if (undoStack.length > 60) undoStack.shift();
    redoStack.length = 0;
    syncUndoButtons();
  }

  function syncUndoButtons() {
    $('btnUndo').disabled = undoStack.length === 0;
    $('btnRedo').disabled = redoStack.length === 0;
  }

  function doUndo() {
    if (!undoStack.length) return;
    redoStack.push(JSON.stringify(config));
    config = mergeConfig(defaultConfig(), JSON.parse(undoStack.pop()));
    syncUndoButtons();
    syncAllUI();
  }

  function doRedo() {
    if (!redoStack.length) return;
    undoStack.push(JSON.stringify(config));
    config = mergeConfig(defaultConfig(), JSON.parse(redoStack.pop()));
    syncUndoButtons();
    syncAllUI();
  }

  // Fallback image loader (avatars/portraits/kjerag icon)
  const imageCache = new Map();
  function getImg(src) {
    if (imageCache.has(src)) return imageCache.get(src);
    const entry = { img: new Image(), status: 'loading' };
    entry.img.onload = () => {
      entry.status = 'ok';
      renderHudContext();
    };
    entry.img.onerror = () => {
      entry.status = 'err';
      renderHudContext();
    };
    entry.img.src = src;
    imageCache.set(src, entry);
    return entry;
  }

  // Pixi / Spine state (active over HTTP when PIXI.spine is present)
  const isFileProtocol = location.protocol === 'file:';
  let pixiApp = null;
  let spineActor = null;
  let spineLoadingKey = '';
  let spineStatus = isFileProtocol ? 'file' : (window.PIXI && window.PIXI.spine ? 'loading' : 'no-pixi');
  const spineCache = new Map();

  function updateModePill() {
    if (isFileProtocol) {
      modePill.textContent = 'file:// fallback mode (run PORT=3100 node server/index.js for live Spine)';
      modePill.className = 'mode-pill is-file';
    } else if (spineStatus === 'ready') {
      modePill.textContent = `HTTP live Spine (${OUTFITS[preview.outfit].label})`;
      modePill.className = 'mode-pill is-live';
    } else if (spineStatus === 'loading') {
      modePill.textContent = 'HTTP loading Typhon Spine…';
      modePill.className = 'mode-pill';
    } else {
      modePill.textContent = 'HTTP static fallback (Spine unavailable)';
      modePill.className = 'mode-pill is-file';
    }
  }

  function initPixi() {
    if (isFileProtocol || !window.PIXI || !window.PIXI.spine) {
      updateModePill();
      return;
    }
    try {
      pixiApp = new window.PIXI.Application({
        backgroundAlpha: 0,
        antialias: true,
        resolution: Math.min(window.devicePixelRatio || 1, 2),
        autoDensity: true,
        resizeTo: stageWrap,
      });
      pixiMount.appendChild(pixiApp.view);
      loadSelectedSpine();
    } catch (_err) {
      spineStatus = 'err';
      pixiApp = null;
      updateModePill();
    }
  }

  async function loadSelectedSpine() {
    if (!pixiApp || !window.PIXI?.Assets) return;
    const outfit = OUTFITS[preview.outfit] || OUTFITS.default;
    const useBack = preview.facing === 'UP';
    const skelUrl = useBack ? outfit.backSkel : outfit.frontSkel;
    const key = `${preview.outfit}:${useBack ? 'back' : 'front'}`;
    if (spineLoadingKey === key && spineActor) return;
    spineLoadingKey = key;
    spineStatus = 'loading';
    updateModePill();
    try {
      let spineData = spineCache.get(key);
      if (!spineData) {
        const resolvedUrl = new URL(skelUrl, location.href).href;
        const res = await window.PIXI.Assets.load(resolvedUrl);
        spineData = res && (res.spineData || res);
        if (!spineData) throw new Error('missing spineData');
        spineCache.set(key, spineData);
      }
      if (spineLoadingKey !== key) return;
      if (spineActor) {
        pixiApp.stage.removeChild(spineActor);
        spineActor.destroy();
        spineActor = null;
      }
      spineActor = new window.PIXI.spine.Spine(spineData);
      pixiApp.stage.addChild(spineActor);
      spineStatus = 'ready';
      applySpineAnimation(preview.spineAnim, true);
      updateModePill();
    } catch (_err) {
      if (spineLoadingKey !== key) return;
      spineStatus = 'err';
      updateModePill();
    }
  }

  function applySpineAnimation(name, loop) {
    if (!spineActor || !spineActor.state) return;
    const anims = spineActor.spineData?.animations || [];
    const has = (n) => anims.some((a) => a.name === n);
    const chosen = has(name) ? name : (has('Idle') ? 'Idle' : anims[0]?.name);
    if (!chosen) return;
    try {
      spineActor.state.setAnimation(0, chosen, !!loop);
    } catch (_e) {}
  }

  function triggerSpineSpendPulse() {
    if (!spineActor || !spineActor.state) return;
    const anims = spineActor.spineData?.animations || [];
    if (anims.some((a) => a.name === 'Skill_3_Loop') && preview.spineAnim !== 'Skill_3_Loop') {
      try {
        spineActor.state.setAnimation(0, 'Skill_3_Loop', false);
        spineActor.state.addAnimation(0, preview.spineAnim || 'Idle', true, 0.35);
      } catch (_e) {}
    }
  }

  // Pip ordering: maps slot index 0..(N-1) to grid (col, row) with row 0 at top, col 0 at left.
  // Returns array of { slot, col, row } ordered by slot index (0-based fill order).
  function computeSlotGrid() {
    const cols = clamp(Math.round(config.grid.cols), 1, 8);
    const rows = clamp(Math.round(config.grid.rows), 1, 8);
    const order = config.grid.fillOrder;
    const coords = [];
    if (order === 'bl-tr') {
      for (let r = rows - 1; r >= 0; r--) {
        for (let c = 0; c < cols; c++) coords.push({ col: c, row: r });
      }
    } else if (order === 'br-tl') {
      for (let r = rows - 1; r >= 0; r--) {
        for (let c = cols - 1; c >= 0; c--) coords.push({ col: c, row: r });
      }
    } else if (order === 'tl-br') {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) coords.push({ col: c, row: r });
      }
    } else if (order === 'col-bl-tr') {
      for (let c = 0; c < cols; c++) {
        for (let r = rows - 1; r >= 0; r--) coords.push({ col: c, row: r });
      }
    } else {
      for (let c = 0; c < cols; c++) {
        for (let r = 0; r < rows; r++) coords.push({ col: c, row: r });
      }
    }
    return coords.map((pt, slot) => ({ slot, col: pt.col, row: pt.row }));
  }

  function ensureAnimSlots(count) {
    while (pipAnims.length < count) {
      pipAnims.push({ spendAt: -1, spendDur: 0, gainAt: -1, gainDur: 0 });
    }
  }

  function setSignCount(nextVal, { animate = true } = {}) {
    const maxS = clamp(Math.round(preview.maxSign), 1, 16);
    const prevVal = preview.currentSign;
    const next = clamp(Math.round(nextVal), 0, maxS);
    preview.currentSign = next;
    simCurrent.max = String(maxS);
    simCurrent.value = String(next);
    simVal.textContent = `${next} / ${maxS}`;

    const totalSlots = clamp(Math.round(config.grid.cols), 1, 8) * clamp(Math.round(config.grid.rows), 1, 8);
    ensureAnimSlots(Math.max(totalSlots, maxS));
    const now = performance.now();
    const speed = Math.max(0.1, Number(preview.speed) || 1);

    if (animate && next < prevVal) {
      const totalSpendMs = config.flash.flashStyle === 'ring-only'
        ? config.flash.flashDurationMs
        : config.flash.flashDurationMs + config.flash.fadeToGreyMs;
      const dur = totalSpendMs / speed;
      for (let i = next; i < prevVal; i++) {
        pipAnims[i].spendAt = now;
        pipAnims[i].spendDur = dur;
        pipAnims[i].gainAt = -1;
      }
      triggerSpineSpendPulse();
    } else if (animate && next > prevVal) {
      const stagger = config.gain.refillStaggerMs / speed;
      const dur = config.gain.gainDurationMs / speed;
      for (let i = prevVal; i < next; i++) {
        pipAnims[i].gainAt = now + (i - prevVal) * stagger;
        pipAnims[i].gainDur = dur;
        pipAnims[i].spendAt = -1;
      }
    }
    if (next === 0 && prevVal > 0) lastEmptyAt = now;
    if (next > 0) lastEmptyAt = null;
  }

  function setMaxSign(nextMax) {
    preview.maxSign = clamp(Math.round(nextMax), 1, 16);
    if (preview.currentSign > preview.maxSign) {
      setSignCount(preview.maxSign, { animate: false });
    } else {
      setSignCount(preview.currentSign, { animate: false });
    }
    for (const btn of document.querySelectorAll('#maxButtons button')) {
      btn.classList.toggle('is-active', Number(btn.dataset.max) === preview.maxSign);
    }
  }

  // Effective scale factor of the widget
  function effectiveWidgetScale() {
    let sc = config.placement.scale;
    if (config.placement.context === 'isolated') {
      return sc * (preview.isolatedZoom || 2);
    }
    if (config.placement.context === 'sprite' && config.grid.scaleWithTile) {
      sc *= preview.tilePx / 140;
    }
    return sc;
  }

  // Shape path helper centered at (cx, cy) with radius r
  function tracePipPath(ctx, cx, cy, r, shape) {
    ctx.beginPath();
    if (shape === 'circle') {
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
    } else if (shape === 'rounded-rect') {
      const rr = r * 0.42;
      const x = cx - r, y = cy - r, w = r * 2, h = r * 2;
      ctx.moveTo(x + rr, y);
      ctx.lineTo(x + w - rr, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
      ctx.lineTo(x + w, y + h - rr);
      ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
      ctx.lineTo(x + rr, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
      ctx.lineTo(x, y + rr);
      ctx.quadraticCurveTo(x, y, x + rr, y);
      ctx.closePath();
    } else if (shape === 'diamond') {
      ctx.moveTo(cx, cy - r * 1.12);
      ctx.lineTo(cx + r * 1.12, cy);
      ctx.lineTo(cx, cy + r * 1.12);
      ctx.lineTo(cx - r * 1.12, cy);
      ctx.closePath();
    } else if (shape === 'hexagon') {
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i - Math.PI / 6;
        const px = cx + Math.cos(a) * r * 1.06;
        const py = cy + Math.sin(a) * r * 1.06;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    } else {
      // pill
      const w = r * 2.15, h = r * 1.38, rr = h / 2;
      const x = cx - w / 2, y = cy - h / 2;
      ctx.moveTo(x + rr, y);
      ctx.lineTo(x + w - rr, y);
      ctx.arc(x + w - rr, cy, rr, -Math.PI / 2, Math.PI / 2);
      ctx.lineTo(x + rr, y + h);
      ctx.arc(x + rr, cy, rr, Math.PI / 2, (Math.PI * 3) / 2);
      ctx.closePath();
    }
  }

  function drawSignWidget(now) {
    const g = config.grid;
    const st = config.style;
    const fl = config.flash;
    const gn = config.gain;
    const pl = config.placement;
    const vis = config.visibility;
    const speed = Math.max(0.1, Number(preview.speed) || 1);

    const sc = effectiveWidgetScale();
    const cols = clamp(Math.round(g.cols), 1, 8);
    const rows = clamp(Math.round(g.rows), 1, 8);
    const pipD = g.pipSize * sc;
    const pipR = pipD / 2;
    const colGap = g.colGap * sc;
    const rowGap = g.rowGap * sc;
    const pad = (st.backingStyle === 'none' ? 4 : st.backingPadding + 4) * sc + st.glowBlur * sc + st.outlineWidth * sc + 16 * sc;
    const badgeExtra = pl.countBadge === 'off' ? 0 : (pl.countFontSize + 10) * sc;

    const gridW = cols * pipD + (cols - 1) * colGap;
    const gridH = rows * pipD + (rows - 1) * rowGap;
    const skewPad = Math.abs(Math.tan((g.skewX * Math.PI) / 180)) * gridH * 0.5;
    const canvasW = Math.ceil(gridW + pad * 2 + skewPad * 2 + (pl.countBadge === 'right' ? badgeExtra + 18 * sc : 0));
    const canvasH = Math.ceil(gridH + pad * 2 + (pl.countBadge === 'below' || pl.countBadge === 'above' ? badgeExtra : 0));

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (signCanvas.width !== canvasW * dpr || signCanvas.height !== canvasH * dpr) {
      signCanvas.width = canvasW * dpr;
      signCanvas.height = canvasH * dpr;
      signCanvas.style.width = `${canvasW}px`;
      signCanvas.style.height = `${canvasH}px`;
    }

    const ctx = signCanvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvasW, canvasH);

    // Visibility when empty
    let widgetAlpha = 1;
    if (preview.currentSign === 0) {
      if (vis.hideWhenEmpty === 'hide-immediately') {
        widgetAlpha = 0;
      } else if (vis.hideWhenEmpty === 'dim') {
        widgetAlpha = vis.emptyDimOpacity;
      } else if (vis.hideWhenEmpty === 'hide-after-delay' && lastEmptyAt !== null) {
        const elapsed = (now - lastEmptyAt) * speed;
        const anyFlashing = pipAnims.some((a) => a.spendAt > 0 && now - a.spendAt < a.spendDur);
        if (!anyFlashing && elapsed > vis.emptyHideDelayMs) {
          widgetAlpha = clamp(1 - (elapsed - vis.emptyHideDelayMs) / 220, 0, 1);
        }
      }
    }
    if (widgetAlpha <= 0.005) return { width: canvasW, height: canvasH };

    ctx.save();
    ctx.globalAlpha = widgetAlpha;

    const slots = computeSlotGrid();
    ensureAnimSlots(slots.length);
    const originX = canvasW / 2 - gridW / 2 - (pl.countBadge === 'right' ? badgeExtra * 0.45 : 0);
    const originY = canvasH / 2 - gridH / 2 + (pl.countBadge === 'above' ? badgeExtra * 0.4 : pl.countBadge === 'below' ? -badgeExtra * 0.35 : 0);

    // Apply rotation + skew around grid center
    const gcx = originX + gridW / 2;
    const gcy = originY + gridH / 2;
    ctx.translate(gcx, gcy);
    if (g.rotation) ctx.rotate((g.rotation * Math.PI) / 180);
    if (g.skewX) ctx.transform(1, 0, Math.tan((g.skewX * Math.PI) / 180), 1, 0, 0);
    ctx.translate(-gcx, -gcy);

    const activeSlots = slots.filter((s) => s.slot < preview.maxSign || g.unusedMode !== 'hide');

    // Drop shadow behind backing/pips
    if (st.dropShadow) {
      ctx.save();
      ctx.shadowColor = hexToRgba('#000000', st.shadowOpacity);
      ctx.shadowBlur = st.shadowBlur * sc;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = st.shadowOffsetY * sc;
      if (st.backingStyle === 'merged-halo') {
        ctx.fillStyle = hexToRgba(st.backingColor, st.backingOpacity);
        for (const s of activeSlots) {
          const cx = originX + s.col * (pipD + colGap) + pipR;
          const cy = originY + s.row * (pipD + rowGap) + pipR;
          tracePipPath(ctx, cx, cy, pipR + st.backingPadding * sc, g.pipShape);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // Backing layer
    if (st.backingStyle === 'merged-halo') {
      ctx.save();
      ctx.fillStyle = hexToRgba(st.backingColor, st.backingOpacity);
      for (const s of activeSlots) {
        const cx = originX + s.col * (pipD + colGap) + pipR;
        const cy = originY + s.row * (pipD + rowGap) + pipR;
        tracePipPath(ctx, cx, cy, pipR + st.backingPadding * sc, g.pipShape);
        ctx.fill();
      }
      ctx.restore();
    } else if (st.backingStyle === 'rounded-plate' || st.backingStyle === 'chamfer-plate') {
      const bp = st.backingPadding * sc + st.outlineWidth * sc * 0.5;
      const bx = originX - bp;
      const by = originY - bp;
      const bw = gridW + bp * 2;
      const bh = gridH + bp * 2;
      const rad = Math.min(st.backingRadius * sc, bw / 2, bh / 2);
      ctx.save();
      ctx.beginPath();
      if (st.backingStyle === 'chamfer-plate') {
        ctx.moveTo(bx + rad, by);
        ctx.lineTo(bx + bw - rad, by);
        ctx.lineTo(bx + bw, by + rad);
        ctx.lineTo(bx + bw, by + bh - rad);
        ctx.lineTo(bx + bw - rad, by + bh);
        ctx.lineTo(bx + rad, by + bh);
        ctx.lineTo(bx, by + bh - rad);
        ctx.lineTo(bx, by + rad);
      } else {
        ctx.moveTo(bx + rad, by);
        ctx.lineTo(bx + bw - rad, by);
        ctx.quadraticCurveTo(bx + bw, by, bx + bw, by + rad);
        ctx.lineTo(bx + bw, by + bh - rad);
        ctx.quadraticCurveTo(bx + bw, by + bh, bx + bw - rad, by + bh);
        ctx.lineTo(bx + rad, by + bh);
        ctx.quadraticCurveTo(bx, by + bh, bx, by + bh - rad);
        ctx.lineTo(bx, by + rad);
        ctx.quadraticCurveTo(bx, by, bx + rad, by);
      }
      ctx.closePath();
      ctx.fillStyle = hexToRgba(st.backingColor, st.backingOpacity);
      ctx.fill();
      ctx.strokeStyle = hexToRgba('#4ed8af', 0.25);
      ctx.lineWidth = Math.max(1, sc);
      ctx.stroke();
      ctx.restore();
    }

    // Draw each pip
    for (const s of activeSlots) {
      const isUnused = s.slot >= preview.maxSign;
      const isFull = !isUnused && s.slot < preview.currentSign;
      const cx = originX + s.col * (pipD + colGap) + pipR;
      const cy = originY + s.row * (pipD + rowGap) + pipR;
      const anim = pipAnims[s.slot];

      let pipScale = 1;
      let pipAlpha = isUnused && g.unusedMode === 'dim' ? 0.24 : 1;
      let fillHex = isFull ? st.fullColor : st.emptyColor;
      let fillAlpha = isFull ? st.fullOpacity : st.emptyOpacity;
      let flashMix = 0;
      let glowBoost = 1;
      let ringProgress = -1;

      // Spend flash animation
      if (!isUnused && !isFull && anim.spendAt > 0) {
        const elapsed = (now - anim.spendAt) * speed;
        const flashMs = fl.flashDurationMs;
        const fadeMs = fl.flashStyle === 'ring-only' ? 0 : fl.fadeToGreyMs;
        if (elapsed >= 0 && elapsed < flashMs + fadeMs && fl.flashStyle !== 'none') {
          if (elapsed < flashMs) {
            const p = elapsed / Math.max(1, flashMs);
            const ep = applyEasing(p, fl.flashEasing);
            if (fl.flashStyle === 'ring-only') {
              ringProgress = ep;
            } else if (fl.flashStyle === 'blink') {
              const wave = Math.cos(p * fl.flashBlinks * Math.PI * 2);
              flashMix = wave > 0 ? 1 : 0.15;
              pipScale = lerp(1, fl.flashScalePunch, 1 - ep);
              glowBoost = flashMix > 0.5 ? fl.flashGlowBoost : 0.4;
            } else if (fl.flashStyle === 'solid-hold') {
              flashMix = 1;
              pipScale = lerp(fl.flashScalePunch, 1, ep);
              glowBoost = fl.flashGlowBoost;
            } else if (fl.flashStyle === 'burst-ring') {
              flashMix = 1 - ep * 0.4;
              pipScale = lerp(fl.flashScalePunch, 1, ep);
              glowBoost = fl.flashGlowBoost * (1 - ep * 0.5);
              ringProgress = ep;
            } else if (fl.flashStyle === 'pop-fade') {
              flashMix = 1 - ep;
              pipScale = lerp(fl.flashScalePunch, 0.92, ep);
              glowBoost = fl.flashGlowBoost * (1 - ep);
            } else if (fl.flashStyle === 'shrink-out') {
              flashMix = 1 - ep;
              pipScale = lerp(1, 0.55, Math.sin(ep * Math.PI));
              glowBoost = fl.flashGlowBoost * (1 - ep);
            }
          } else {
            const fp = applyEasing((elapsed - flashMs) / Math.max(1, fadeMs), fl.flashEasing);
            flashMix = 1 - fp;
            glowBoost = lerp(fl.flashGlowBoost * 0.6, 1, fp);
          }
        }
      }

      // Gain animation
      if (!isUnused && isFull && anim.gainAt > 0) {
        const elapsed = (now - anim.gainAt) * speed;
        if (elapsed >= 0 && elapsed < gn.gainDurationMs && gn.gainAnim !== 'none') {
          const p = applyEasing(elapsed / Math.max(1, gn.gainDurationMs), 'ease-out');
          if (gn.gainAnim === 'pop') {
            pipScale = elapsed < gn.gainDurationMs * 0.5 ? lerp(0.55, 1.25, p * 2) : lerp(1.25, 1, (p - 0.5) * 2);
          } else if (gn.gainAnim === 'fade') {
            pipAlpha *= p;
          } else if (gn.gainAnim === 'pulse') {
            glowBoost = lerp(2.2, 1, p);
          }
        }
      }

      ctx.save();
      ctx.globalAlpha = widgetAlpha * pipAlpha;

      // Glow when full or flashing
      const effectiveGlow = (isFull || flashMix > 0.08) && st.glowEnabled;
      if (effectiveGlow) {
        ctx.shadowColor = hexToRgba(flashMix > 0.25 ? fl.flashColor : st.glowColor, clamp(st.glowIntensity * glowBoost, 0, 1));
        ctx.shadowBlur = st.glowBlur * sc * glowBoost;
      }

      const r = pipR * pipScale;

      // Base fill (empty or full)
      tracePipPath(ctx, cx, cy, r, g.pipShape);
      ctx.fillStyle = hexToRgba(fillHex, fillAlpha);
      ctx.fill();

      // Flash overlay color
      if (flashMix > 0.01) {
        tracePipPath(ctx, cx, cy, r, g.pipShape);
        ctx.fillStyle = hexToRgba(fl.flashColor, flashMix);
        ctx.fill();
      }

      // Shading highlight
      ctx.shadowBlur = 0;
      if (st.shading === 'subtle-3d' || st.shading === 'gloss') {
        const grad = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.08, cx, cy, r);
        if (isFull || flashMix > 0.4) {
          grad.addColorStop(0, 'rgba(255,255,255,0.45)');
          grad.addColorStop(0.65, 'rgba(255,255,255,0)');
          grad.addColorStop(1, 'rgba(0,0,0,0.14)');
        } else {
          grad.addColorStop(0, 'rgba(255,255,255,0.16)');
          grad.addColorStop(0.6, 'rgba(0,0,0,0)');
          grad.addColorStop(1, 'rgba(0,0,0,0.32)');
        }
        tracePipPath(ctx, cx, cy, r, g.pipShape);
        ctx.fillStyle = grad;
        ctx.fill();

        if (st.shading === 'gloss' && (isFull || flashMix > 0.4)) {
          ctx.beginPath();
          ctx.ellipse(cx - r * 0.24, cy - r * 0.34, r * 0.34, r * 0.16, -0.45, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255,255,255,0.68)';
          ctx.fill();
        }
      }

      // Black outline
      if (st.outlineWidth > 0 && st.outlineOpacity > 0) {
        tracePipPath(ctx, cx, cy, r, g.pipShape);
        ctx.strokeStyle = hexToRgba(st.outlineColor, st.outlineOpacity);
        ctx.lineWidth = st.outlineWidth * sc;
        ctx.stroke();
      }

      // Locked X for unusedMode === 'locked'
      if (isUnused && g.unusedMode === 'locked') {
        ctx.beginPath();
        const xr = r * 0.42;
        ctx.moveTo(cx - xr, cy - xr);
        ctx.lineTo(cx + xr, cy + xr);
        ctx.moveTo(cx + xr, cy - xr);
        ctx.lineTo(cx - xr, cy + xr);
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.lineWidth = Math.max(1, 1.3 * sc);
        ctx.stroke();
      }

      // Burst ring effect
      if (ringProgress >= 0) {
        const ringR = r * (1 + ringProgress * 1.15);
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctx.strokeStyle = hexToRgba(fl.flashColor, (1 - ringProgress) * 0.9);
        ctx.lineWidth = Math.max(1, 2.2 * sc * (1 - ringProgress * 0.5));
        ctx.stroke();
      }

      // Optional index number overlay
      if (preview.showIndices && !isUnused) {
        ctx.font = `700 ${Math.max(8, Math.round(pipD * 0.54))}px ui-monospace, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isFull || flashMix > 0.5 ? '#0c1012' : '#e6ecef';
        ctx.fillText(String(s.slot + 1), cx, cy + 0.5);
      }

      ctx.restore();
    }

    // Optional count badge
    if (pl.countBadge !== 'off') {
      ctx.save();
      const fz = Math.max(9, Math.round(pl.countFontSize * sc));
      ctx.font = `700 ${fz}px ui-monospace, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      let tx = gcx;
      let ty = originY + gridH + (st.backingPadding + 8) * sc;
      if (pl.countBadge === 'above') ty = originY - (st.backingPadding + 8) * sc;
      else if (pl.countBadge === 'right') {
        ctx.textAlign = 'left';
        tx = originX + gridW + (st.backingPadding + 8) * sc;
        ty = gcy;
      }
      const txt = `${preview.currentSign}/${preview.maxSign}`;
      ctx.lineWidth = 3 * sc;
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeText(txt, tx, ty);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(txt, tx, ty);
      ctx.restore();
    }

    ctx.restore();
    return { width: canvasW, height: canvasH };
  }

  // Draws the battlefield / fallback chibi / HP+SP bars + anchor crosshair
  function drawSceneCanvas(now) {
    const rect = stageWrap.getBoundingClientRect();
    const w = Math.max(300, Math.round(rect.width));
    const h = Math.max(240, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (sceneCanvas.width !== w * dpr || sceneCanvas.height !== h * dpr) {
      sceneCanvas.width = w * dpr;
      sceneCanvas.height = h * dpr;
    }
    const ctx = sceneCanvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const ctxKind = config.placement.context;
    const cx = w / 2;
    const cy = h / 2 + 28;
    const tilePx = preview.tilePx;

    if (ctxKind === 'sprite') {
      // Battle tile grid (centered around Typhon's ranged tile)
      const cols = 5, rows = 3;
      const startX = cx - (cols * tilePx) / 2;
      const startY = cy - tilePx * 1.4;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = startX + c * tilePx;
          const y = startY + r * tilePx;
          const isCenter = r === 1 && c === 2;
          ctx.fillStyle = isCenter ? 'rgba(78, 216, 175, 0.13)' : 'rgba(255, 255, 255, 0.025)';
          ctx.fillRect(x + 2, y + 2, tilePx - 4, tilePx - 4);
          ctx.strokeStyle = isCenter ? 'rgba(78, 216, 175, 0.52)' : 'rgba(255, 255, 255, 0.09)';
          ctx.lineWidth = isCenter ? 1.5 : 1;
          ctx.strokeRect(x + 2, y + 2, tilePx - 4, tilePx - 4);
        }
      }

      // Shadow under feet
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(cx, cy + 4, tilePx * 0.28, tilePx * 0.09, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.48)';
      ctx.fill();
      ctx.restore();

      // Position live Spine if active, else draw crisp fallback Typhon card/chibi
      if (spineActor && spineStatus === 'ready') {
        spineActor.x = cx;
        spineActor.y = cy;
        const sc = tilePx * MODEL_SCALE;
        spineActor.scale.set(preview.facing === 'LEFT' ? -sc : sc, sc);
      } else {
        const outfit = OUTFITS[preview.outfit] || OUTFITS.default;
        const cardW = tilePx * 0.72;
        const cardH = tilePx * 1.02;
        const x0 = cx - cardW / 2;
        const y0 = cy - cardH;
        const imgEntry = getImg(outfit.portrait);
        ctx.save();
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(x0, y0, cardW, cardH, 6) : ctx.rect(x0, y0, cardW, cardH);
        ctx.clip();
        if (imgEntry.status === 'ok') {
          if (preview.facing === 'LEFT') {
            ctx.translate(cx * 2, 0);
            ctx.scale(-1, 1);
          }
          ctx.drawImage(imgEntry.img, x0, y0, cardW, cardH);
        } else {
          ctx.fillStyle = '#202b33';
          ctx.fillRect(x0, y0, cardW, cardH);
          ctx.fillStyle = '#c8d7e0';
          ctx.font = `700 ${Math.round(tilePx * 0.14)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText('TYPHON', cx, cy - cardH * 0.5);
        }
        ctx.restore();
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x0, y0, cardW, cardH);
      }

      // In-game proportion HP / SP bars above head
      if (preview.showBars) {
        const bw = tilePx * BAR_WIDTH_TILES;
        const bh = Math.max(4, tilePx * 0.062);
        const bx = cx - bw / 2;
        const by = cy - tilePx * HEADROOM_TILES;
        ctx.fillStyle = 'rgba(0,0,0,0.75)';
        ctx.fillRect(bx - 1, by - 1, bw + 2, bh + bh * 0.65 + 4);
        ctx.fillStyle = '#4ad67a';
        ctx.fillRect(bx, by, bw * 0.88, bh);
        const spY = by + bh + 1.5;
        const spFrac = 0.5 + 0.5 * Math.sin(now * 0.0018);
        ctx.fillStyle = '#334047';
        ctx.fillRect(bx, spY, bw, bh * 0.6);
        ctx.fillStyle = '#62d9ff';
        ctx.fillRect(bx, spY, bw * spFrac, bh * 0.6);
      }
    }

    // Anchor position computation
    const anchorPos = computeWidgetStagePoint(w, h, cx, cy, tilePx);
    if (preview.showAnchorGuide) {
      ctx.save();
      ctx.strokeStyle = 'rgba(78, 216, 175, 0.55)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(anchorPos.x - 14, anchorPos.y);
      ctx.lineTo(anchorPos.x + 14, anchorPos.y);
      ctx.moveTo(anchorPos.x, anchorPos.y - 14);
      ctx.lineTo(anchorPos.x, anchorPos.y + 14);
      ctx.stroke();
      ctx.restore();
    }
    return anchorPos;
  }

  function computeWidgetStagePoint(stageW, stageH, cx, cy, tilePx) {
    const pl = config.placement;
    let baseX = stageW / 2;
    let baseY = stageH / 2;

    if (pl.context === 'sprite') {
      const spriteW = tilePx * 0.72;
      const spriteH = tilePx * HEADROOM_TILES;
      if (pl.anchor === 'bottom-left') {
        baseX = cx - spriteW * 0.35;
        baseY = cy - tilePx * 0.08;
      } else if (pl.anchor === 'bottom-right') {
        baseX = cx + spriteW * 0.35;
        baseY = cy - tilePx * 0.08;
      } else if (pl.anchor === 'top-left') {
        baseX = cx - spriteW * 0.45;
        baseY = cy - spriteH;
      } else if (pl.anchor === 'top-right') {
        baseX = cx + spriteW * 0.45;
        baseY = cy - spriteH;
      } else if (pl.anchor === 'left-of-bars') {
        baseX = cx - (tilePx * BAR_WIDTH_TILES) / 2 - 14;
        baseY = cy - spriteH;
      } else if (pl.anchor === 'below-feet') {
        baseX = cx;
        baseY = cy + 28;
      } else {
        baseX = cx;
        baseY = cy - spriteH * 0.5;
      }
    }

    let ox = pl.offsetX;
    if (pl.context === 'sprite' && pl.mirrorWithFacing && preview.facing === 'LEFT') {
      ox = -ox;
    }
    if (pl.context === 'sprite' && config.grid.scaleWithTile) {
      ox *= tilePx / 140;
    }
    const oy = pl.context === 'sprite' && config.grid.scaleWithTile ? pl.offsetY * (tilePx / 140) : pl.offsetY;
    return { x: baseX + ox, y: baseY + oy };
  }

  // Render context HTML overlays (portrait row / bond strip)
  function renderHudContext() {
    const ctxKind = config.placement.context;
    if (ctxKind === 'portrait') {
      const outfit = OUTFITS[preview.outfit] || OUTFITS.default;
      const avatarOk = getImg(outfit.avatar).status === 'ok';
      hudContextLayer.innerHTML = `
        <div class="mock-team-panel">
          <div class="mock-player-row">
            <div class="mock-avatar-box">
              ${avatarOk ? `<img src="${outfit.avatar}" alt="Player avatar" />` : `<span class="mock-bdisc-fallback">TY</span>`}
            </div>
            <div class="mock-player-meta">
              <div class="mock-player-name">Doctor (You)</div>
              <div class="mock-player-sub">Kjerag 4 · Typhon V</div>
            </div>
            <div class="mock-lp-tower">30</div>
          </div>
          <div class="mock-player-row is-dim">
            <div class="mock-avatar-box"><span class="mock-bdisc-fallback">P2</span></div>
            <div class="mock-player-meta">
              <div class="mock-player-name">Teammate</div>
              <div class="mock-player-sub">Ready</div>
            </div>
            <div class="mock-lp-tower">28</div>
          </div>
        </div>
      `;
    } else if (ctxKind === 'bond') {
      const kjeragSrc = '../assets/bond/kjeragShip.png';
      const kjeragOk = getImg(kjeragSrc).status === 'ok';
      hudContextLayer.innerHTML = `
        <div class="mock-bond-strip">
          <div class="mock-bslot">
            <div class="mock-bdisc">
              ${kjeragOk ? `<img src="${kjeragSrc}" alt="Kjerag" />` : `<span class="mock-bdisc-fallback">KJ</span>`}
              <span class="mock-bcount">12</span>
            </div>
            <span class="mock-bname">Kjerag</span>
          </div>
          <div class="mock-bslot">
            <div class="mock-bdisc">
              <span class="mock-bdisc-fallback">SN</span>
              <span class="mock-bcount">6</span>
            </div>
            <span class="mock-bname">Sniper</span>
          </div>
          <div class="mock-bslot">
            <div class="mock-bdisc is-off">
              <span class="mock-bdisc-fallback">VA</span>
              <span class="mock-bcount">1</span>
            </div>
            <span class="mock-bname">Vanguard</span>
          </div>
        </div>
      `;
    } else {
      hudContextLayer.innerHTML = '';
    }
  }

  // Animation loop
  function frame(now) {
    if (preview.autoCycle && now - lastAutoCycleAt >= preview.autoIntervalMs / Math.max(0.1, preview.speed)) {
      lastAutoCycleAt = now;
      if (preview.currentSign > 0) setSignCount(preview.currentSign - 1, { animate: true });
      else setSignCount(preview.maxSign, { animate: true });
    }

    const anchorPos = drawSceneCanvas(now);
    const size = drawSignWidget(now);
    widgetAnchor.style.left = `${Math.round(anchorPos.x - size.width / 2)}px`;
    widgetAnchor.style.top = `${Math.round(anchorPos.y - size.height / 2)}px`;

    requestAnimationFrame(frame);
  }

  // Drag-to-reposition on #widgetAnchor
  let dragState = null;
  widgetAnchor.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    pushUndo();
    widgetAnchor.setPointerCapture(e.pointerId);
    dragState = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origOffX: config.placement.offsetX,
      origOffY: config.placement.offsetY,
    };
  });
  widgetAnchor.addEventListener('pointermove', (e) => {
    if (!dragState || e.pointerId !== dragState.id) return;
    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;
    const tileNorm = config.placement.context === 'sprite' && config.grid.scaleWithTile ? preview.tilePx / 140 : 1;
    const signX = config.placement.context === 'sprite' && config.placement.mirrorWithFacing && preview.facing === 'LEFT' ? -1 : 1;
    config.placement.offsetX = Math.round(clamp(dragState.origOffX + (dx / tileNorm) * signX, -220, 220));
    config.placement.offsetY = Math.round(clamp(dragState.origOffY + dy / tileNorm, -220, 220));
    syncBoundInputs();
  });
  widgetAnchor.addEventListener('pointerup', (e) => {
    if (dragState && e.pointerId === dragState.id) {
      dragState = null;
    }
  });

  // Control schema for the right-hand inspector
  const SECTIONS = [
    {
      id: 'grid',
      title: '1. Grid & Shape',
      open: true,
      controls: [
        { path: 'grid.cols', label: 'Columns', type: 'range', min: 1, max: 8, step: 1 },
        { path: 'grid.rows', label: 'Rows', type: 'range', min: 1, max: 8, step: 1 },
        {
          path: 'grid.fillOrder',
          label: 'Fill Order',
          type: 'select',
          options: [
            ['bl-tr', 'Row: Bottom-Left → Top-Right'],
            ['br-tl', 'Row: Bottom-Right → Top-Left'],
            ['tl-br', 'Row: Top-Left → Bottom-Right'],
            ['col-bl-tr', 'Col: Bottom-Left → Top-Right'],
            ['col-tl-br', 'Col: Top-Left → Bottom-Right'],
          ],
        },
        {
          path: 'grid.pipShape',
          label: 'Pip Shape',
          type: 'select',
          options: [
            ['circle', 'Circle'],
            ['rounded-rect', 'Rounded Square'],
            ['diamond', 'Diamond'],
            ['hexagon', 'Hexagon'],
            ['pill', 'Pill'],
          ],
        },
        { path: 'grid.pipSize', label: 'Pip Size (px)', type: 'range', min: 4, max: 32, step: 0.5 },
        { path: 'grid.scaleWithTile', label: 'Scale With Tile', type: 'checkbox' },
        { path: 'grid.colGap', label: 'Column Gap', type: 'range', min: 0, max: 20, step: 0.5 },
        { path: 'grid.rowGap', label: 'Row Gap', type: 'range', min: 0, max: 20, step: 0.5 },
        { path: 'grid.skewX', label: 'Skew X (deg)', type: 'range', min: -20, max: 20, step: 1 },
        { path: 'grid.rotation', label: 'Rotation (deg)', type: 'range', min: -45, max: 45, step: 1 },
        {
          path: 'grid.unusedMode',
          label: 'Unused Slots',
          type: 'select',
          options: [
            ['hide', 'Hide (> Max Sign)'],
            ['dim', 'Dim'],
            ['locked', 'Locked (X)'],
          ],
        },
      ],
    },
    {
      id: 'style',
      title: '2. Colors, Outline & Backing',
      open: true,
      controls: [
        { path: 'style.fullColor', label: 'Full Color', type: 'color', swatches: ['#ffffff', '#e6f9ff', '#ffe9a8', '#4ed8af'] },
        { path: 'style.fullOpacity', label: 'Full Opacity', type: 'range', min: 0.2, max: 1, step: 0.05 },
        { path: 'style.emptyColor', label: 'Empty Color', type: 'color', swatches: ['#737880', '#5a6068', '#40464e', '#8c949e'] },
        { path: 'style.emptyOpacity', label: 'Empty Opacity', type: 'range', min: 0.1, max: 1, step: 0.05 },
        { path: 'style.outlineColor', label: 'Outline Color', type: 'color', swatches: ['#0d1014', '#000000', '#18242c'] },
        { path: 'style.outlineWidth', label: 'Outline Width', type: 'range', min: 0, max: 8, step: 0.2 },
        { path: 'style.outlineOpacity', label: 'Outline Opacity', type: 'range', min: 0, max: 1, step: 0.05 },
        {
          path: 'style.backingStyle',
          label: 'Backing Style',
          type: 'select',
          options: [
            ['merged-halo', 'Merged Halo (Reference)'],
            ['rounded-plate', 'Rounded Plate'],
            ['chamfer-plate', 'Chamfered Plate'],
            ['none', 'None'],
          ],
        },
        { path: 'style.backingColor', label: 'Backing Color', type: 'color' },
        { path: 'style.backingOpacity', label: 'Backing Opacity', type: 'range', min: 0, max: 1, step: 0.05 },
        { path: 'style.backingPadding', label: 'Backing Padding', type: 'range', min: 0, max: 16, step: 0.5 },
        { path: 'style.backingRadius', label: 'Plate Radius', type: 'range', min: 0, max: 24, step: 1 },
        {
          path: 'style.shading',
          label: 'Pip Shading',
          type: 'select',
          options: [
            ['subtle-3d', 'Subtle 3D'],
            ['flat', 'Flat'],
            ['gloss', 'Gloss Highlight'],
          ],
        },
        { path: 'style.glowEnabled', label: 'Full Pip Glow', type: 'checkbox' },
        { path: 'style.glowColor', label: 'Glow Color', type: 'color', swatches: ['#ffffff', '#8ce3ff', '#4ed8af'] },
        { path: 'style.glowBlur', label: 'Glow Blur', type: 'range', min: 0, max: 24, step: 0.5 },
        { path: 'style.glowIntensity', label: 'Glow Intensity', type: 'range', min: 0, max: 1.5, step: 0.05 },
        { path: 'style.dropShadow', label: 'Drop Shadow', type: 'checkbox' },
        { path: 'style.shadowBlur', label: 'Shadow Blur', type: 'range', min: 0, max: 16, step: 0.5 },
        { path: 'style.shadowOffsetY', label: 'Shadow Offset Y', type: 'range', min: -6, max: 12, step: 0.5 },
        { path: 'style.shadowOpacity', label: 'Shadow Opacity', type: 'range', min: 0, max: 1, step: 0.05 },
      ],
    },
    {
      id: 'flash',
      title: '3. Spend Flash & Gain Animation',
      open: true,
      controls: [
        {
          path: 'flash.flashStyle',
          label: 'Spend Flash Style',
          type: 'select',
          options: [
            ['blink', 'Blink (White Flash → Grey)'],
            ['solid-hold', 'Solid White Hold → Grey'],
            ['burst-ring', 'Burst Ring + Flash'],
            ['ring-only', 'Ring Only (No Flash)'],
            ['pop-fade', 'Pop & Fade to Grey'],
            ['shrink-out', 'Shrink & Fade'],
            ['none', 'None (Instant Grey)'],
          ],
        },
        { path: 'flash.flashColor', label: 'Flash Color', type: 'color', swatches: ['#ffffff', '#9be8ff', '#ffe38a'] },
        { path: 'flash.flashDurationMs', label: 'Flash Duration (ms)', type: 'range', min: 80, max: 1200, step: 20 },
        { path: 'flash.flashBlinks', label: 'Blink Count', type: 'range', min: 1, max: 4, step: 1 },
        { path: 'flash.flashGlowBoost', label: 'Flash Glow Boost', type: 'range', min: 1, max: 4, step: 0.1 },
        { path: 'flash.flashScalePunch', label: 'Flash Scale Punch', type: 'range', min: 1, max: 1.8, step: 0.02 },
        { path: 'flash.fadeToGreyMs', label: 'Fade to Grey (ms)', type: 'range', min: 0, max: 600, step: 20 },
        {
          path: 'flash.flashEasing',
          label: 'Flash Easing',
          type: 'select',
          options: [
            ['ease-out', 'Ease Out'],
            ['cubic-out', 'Cubic Out'],
            ['ease-in-out', 'Ease In-Out'],
            ['linear', 'Linear'],
          ],
        },
        {
          path: 'gain.gainAnim',
          label: 'Gain / Refill Anim',
          type: 'select',
          options: [
            ['pop', 'Pop'],
            ['fade', 'Fade In'],
            ['pulse', 'Glow Pulse'],
            ['none', 'None'],
          ],
        },
        { path: 'gain.gainDurationMs', label: 'Gain Duration (ms)', type: 'range', min: 80, max: 800, step: 20 },
        { path: 'gain.refillStaggerMs', label: 'Refill Stagger (ms)', type: 'range', min: 0, max: 150, step: 5 },
      ],
    },
    {
      id: 'placement',
      title: '4. Placement & Visibility',
      open: false,
      controls: [
        {
          path: 'placement.anchor',
          label: 'Sprite Anchor',
          type: 'select',
          options: [
            ['bottom-left', 'Bottom-Left of Sprite'],
            ['bottom-right', 'Bottom-Right of Sprite'],
            ['top-left', 'Top-Left'],
            ['top-right', 'Top-Right'],
            ['left-of-bars', 'Left of HP/SP Bars'],
            ['below-feet', 'Below Feet'],
            ['custom', 'Center / Custom'],
          ],
        },
        { path: 'placement.offsetX', label: 'Offset X (px)', type: 'range', min: -220, max: 220, step: 1 },
        { path: 'placement.offsetY', label: 'Offset Y (px)', type: 'range', min: -220, max: 220, step: 1 },
        { path: 'placement.scale', label: 'Widget Scale', type: 'range', min: 0.4, max: 3, step: 0.05 },
        { path: 'placement.mirrorWithFacing', label: 'Mirror X on Left Face', type: 'checkbox' },
        {
          path: 'placement.countBadge',
          label: 'Count Text (n/max)',
          type: 'select',
          options: [
            ['off', 'Off'],
            ['below', 'Below'],
            ['right', 'Right'],
            ['above', 'Above'],
          ],
        },
        { path: 'placement.countFontSize', label: 'Count Font Size', type: 'range', min: 9, max: 24, step: 1 },
        {
          path: 'visibility.hideWhenEmpty',
          label: 'When Sign == 0',
          type: 'select',
          options: [
            ['show', 'Keep Visible'],
            ['dim', 'Dim'],
            ['hide-after-delay', 'Hide After Delay'],
            ['hide-immediately', 'Hide Immediately'],
          ],
        },
        { path: 'visibility.emptyDimOpacity', label: 'Empty Dim Opacity', type: 'range', min: 0.1, max: 0.85, step: 0.05 },
        { path: 'visibility.emptyHideDelayMs', label: 'Hide Delay (ms)', type: 'range', min: 200, max: 3000, step: 100 },
      ],
    },
    {
      id: 'preview',
      title: '5. Preview Scene (Not Exported)',
      open: false,
      isPreview: true,
      controls: [
        { path: 'preview.tilePx', label: 'Tile Size (px)', type: 'range', min: 64, max: 220, step: 4 },
        { path: 'preview.isolatedZoom', label: 'Isolated Zoom', type: 'range', min: 1, max: 4, step: 0.5 },
        {
          path: 'preview.outfit',
          label: 'Typhon Outfit',
          type: 'select',
          options: [
            ['default', 'Default'],
            ['summer_17', 'Coral Coast (summer_17)'],
            ['wild_9', 'Achievement Star (wild_9)'],
          ],
        },
        {
          path: 'preview.spineAnim',
          label: 'Spine Animation',
          type: 'select',
          options: [
            ['Idle', 'Idle'],
            ['Skill_3_Idle', 'Skill_3_Idle'],
            ['Skill_3_Loop', 'Skill_3_Loop'],
            ['Attack_Loop', 'Attack_Loop'],
          ],
        },
        {
          path: 'preview.facing',
          label: 'Facing',
          type: 'select',
          options: [
            ['RIGHT', 'Right (Front)'],
            ['LEFT', 'Left (Mirrored)'],
            ['UP', 'Up (Back Skeleton)'],
          ],
        },
        { path: 'preview.showBars', label: 'Show HP/SP Bars', type: 'checkbox' },
        {
          path: 'preview.backdrop',
          label: 'Backdrop',
          type: 'select',
          options: [
            ['battle', 'Battle Dark'],
            ['kjerag', 'Kjerag Snow'],
            ['vfx', 'Bright Skill VFX'],
            ['dark', 'Solid Dark'],
            ['light', 'Solid Light'],
            ['checker', 'Transparency Checker'],
          ],
        },
        { path: 'preview.autoIntervalMs', label: 'Auto-Cycle (ms)', type: 'range', min: 400, max: 4000, step: 100 },
        { path: 'preview.showIndices', label: 'Show Pip Numbers', type: 'checkbox' },
        { path: 'preview.showAnchorGuide', label: 'Anchor Crosshair', type: 'checkbox' },
      ],
    },
  ];

  function getByPath(path) {
    const parts = path.split('.');
    let obj = parts[0] === 'preview' ? preview : config;
    const start = parts[0] === 'preview' ? 1 : 0;
    for (let i = start; i < parts.length; i++) obj = obj[parts[i]];
    return obj;
  }

  function setByPath(path, val) {
    const parts = path.split('.');
    const isPreview = parts[0] === 'preview';
    if (!isPreview) pushUndo();
    let obj = isPreview ? preview : config;
    const start = isPreview ? 1 : 0;
    for (let i = start; i < parts.length - 1; i++) obj = obj[parts[i]];
    obj[parts[parts.length - 1]] = val;
    onStateChanged(path);
  }

  function onStateChanged(path) {
    if (path === 'preview.outfit' || path === 'preview.facing') {
      loadSelectedSpine();
      renderHudContext();
    } else if (path === 'preview.spineAnim') {
      applySpineAnimation(preview.spineAnim, true);
    } else if (path === 'preview.backdrop') {
      applyBackdropClass();
    } else if (path === 'placement.context') {
      syncContextButtons();
      renderHudContext();
    }
    stageHintRight.textContent = `${config.grid.cols}x${config.grid.rows} · ${config.grid.fillOrder.toUpperCase()} · ${config.placement.context}`;
  }

  function applyBackdropClass() {
    stageWrap.className = `stage-wrap stage-bg-${preview.backdrop}`;
  }

  function syncContextButtons() {
    for (const btn of document.querySelectorAll('#ctxTabs button')) {
      btn.classList.toggle('is-active', btn.dataset.ctx === config.placement.context);
    }
    pixiMount.style.display = config.placement.context === 'sprite' ? '' : 'none';
  }

  const boundInputs = [];
  function buildSidebar() {
    sidebarControls.innerHTML = '';
    boundInputs.length = 0;

    for (const sec of SECTIONS) {
      const det = document.createElement('details');
      det.className = 'sec';
      det.open = sec.open;
      const sum = document.createElement('summary');
      sum.textContent = sec.title;
      det.appendChild(sum);

      const body = document.createElement('div');
      body.className = 'sec-body';

      for (const c of sec.controls) {
        const row = document.createElement('div');
        row.className = c.type === 'range' ? 'ctrl' : 'ctrl is-two';
        row.dataset.filterText = `${sec.title} ${c.label} ${c.path}`.toLowerCase();

        const lbl = document.createElement('span');
        lbl.className = 'ctrl-label';
        lbl.textContent = c.label;
        lbl.title = c.path;
        row.appendChild(lbl);

        if (c.type === 'range') {
          const inp = document.createElement('input');
          inp.type = 'range';
          inp.min = String(c.min);
          inp.max = String(c.max);
          inp.step = String(c.step);
          const valSpan = document.createElement('span');
          valSpan.className = 'ctrl-val';
          inp.addEventListener('pointerdown', () => {
            if (!c.path.startsWith('preview.')) pushUndo();
          });
          inp.addEventListener('input', () => {
            const parts = c.path.split('.');
            const isPreview = parts[0] === 'preview';
            let obj = isPreview ? preview : config;
            const start = isPreview ? 1 : 0;
            for (let i = start; i < parts.length - 1; i++) obj = obj[parts[i]];
            obj[parts[parts.length - 1]] = Number(inp.value);
            valSpan.textContent = inp.value;
            onStateChanged(c.path);
          });
          row.appendChild(inp);
          row.appendChild(valSpan);
          boundInputs.push({ c, inp, valSpan });
        } else if (c.type === 'checkbox') {
          const wrap = document.createElement('div');
          wrap.className = 'ctrl-inline';
          const inp = document.createElement('input');
          inp.type = 'checkbox';
          inp.addEventListener('change', () => setByPath(c.path, inp.checked));
          wrap.appendChild(inp);
          row.appendChild(wrap);
          boundInputs.push({ c, inp });
        } else if (c.type === 'select') {
          const sel = document.createElement('select');
          for (const [val, text] of c.options) {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = text;
            sel.appendChild(opt);
          }
          sel.addEventListener('change', () => setByPath(c.path, sel.value));
          row.appendChild(sel);
          boundInputs.push({ c, inp: sel });
        } else if (c.type === 'color') {
          const wrap = document.createElement('div');
          wrap.className = 'ctrl-inline';
          const inp = document.createElement('input');
          inp.type = 'color';
          inp.addEventListener('change', () => setByPath(c.path, inp.value));
          wrap.appendChild(inp);
          if (c.swatches) {
            for (const sw of c.swatches) {
              const b = document.createElement('button');
              b.type = 'button';
              b.className = 'swatch-btn';
              b.style.background = sw;
              b.title = sw;
              b.addEventListener('click', () => {
                setByPath(c.path, sw);
                syncBoundInputs();
              });
              wrap.appendChild(b);
            }
          }
          row.appendChild(wrap);
          boundInputs.push({ c, inp });
        }
        body.appendChild(row);
      }

      det.appendChild(body);
      sidebarControls.appendChild(det);
    }
  }

  function syncBoundInputs() {
    for (const item of boundInputs) {
      const val = getByPath(item.c.path);
      if (item.c.type === 'checkbox') {
        item.inp.checked = !!val;
      } else {
        item.inp.value = String(val);
        if (item.valSpan) item.valSpan.textContent = String(val);
      }
    }
  }

  function syncAllUI() {
    syncBoundInputs();
    syncContextButtons();
    applyBackdropClass();
    renderHudContext();
    setMaxSign(preview.maxSign);
    onStateChanged('');
  }

  // Exportable JSON payload
  function exportJsonText() {
    const payload = {
      schemaVersion: SCHEMA_VERSION,
      element: ELEMENT_ID,
      grid: config.grid,
      style: config.style,
      flash: config.flash,
      gain: config.gain,
      placement: config.placement,
      visibility: config.visibility,
    };
    return JSON.stringify(payload, null, 2);
  }

  function applyImportedJson(text) {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object') throw new Error('Expected a JSON object');
    pushUndo();
    config = mergeConfig(defaultConfig(), parsed);
    syncAllUI();
  }

  // Share URL (#cfg=...)
  function loadFromHash() {
    const m = /[#&]cfg=([^&]+)/.exec(location.hash || '');
    if (!m) return;
    try {
      const json = decodeURIComponent(escape(atob(decodeURIComponent(m[1]))));
      const parsed = JSON.parse(json);
      config = mergeConfig(defaultConfig(), parsed);
    } catch (_e) {}
  }

  function makeShareUrl() {
    const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(config))));
    return `${location.origin}${location.pathname}#cfg=${encodeURIComponent(b64)}`;
  }

  // Wire topbar, simbar, presets, filter, modal
  function wireControls() {
    $('btnUndo').addEventListener('click', doUndo);
    $('btnRedo').addEventListener('click', doRedo);

    $('btnCopyJson').addEventListener('click', async () => {
      const text = exportJsonText();
      try {
        await navigator.clipboard.writeText(text);
        showToast('Copied Sign JSON config to clipboard');
      } catch (_e) {
        openModal('export', text);
      }
    });

    $('btnDownloadJson').addEventListener('click', () => {
      const blob = new Blob([exportJsonText()], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'typhon-sign-config.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      showToast('Downloaded typhon-sign-config.json');
    });

    $('btnImportJson').addEventListener('click', () => openModal('import', exportJsonText()));
    $('btnCopyUrl').addEventListener('click', async () => {
      const url = makeShareUrl();
      if (location.protocol !== 'file:') history.replaceState(null, '', url);
      try {
        await navigator.clipboard.writeText(url);
        showToast('Copied shareable URL with #cfg=');
      } catch (_e) {
        openModal('export', url);
      }
    });

    for (const btn of document.querySelectorAll('#ctxTabs button')) {
      btn.addEventListener('click', () => {
        pushUndo();
        config.placement.context = btn.dataset.ctx;
        if (btn.dataset.ctx === 'isolated') {
          config.placement.offsetX = 0;
          config.placement.offsetY = 0;
        }
        syncAllUI();
      });
    }

    simCurrent.addEventListener('input', () => setSignCount(Number(simCurrent.value), { animate: false }));
    for (const btn of document.querySelectorAll('#maxButtons button')) {
      btn.addEventListener('click', () => setMaxSign(Number(btn.dataset.max)));
    }

    $('btnSpend1').addEventListener('click', () => setSignCount(preview.currentSign - 1, { animate: true }));
    $('btnSpend2').addEventListener('click', () => setSignCount(preview.currentSign - 2, { animate: true }));
    $('btnGain1').addEventListener('click', () => setSignCount(preview.currentSign + 1, { animate: true }));
    $('btnRefill').addEventListener('click', () => setSignCount(preview.maxSign, { animate: true }));
    $('btnEmpty').addEventListener('click', () => setSignCount(0, { animate: true }));

    $('btnAutoCycle').addEventListener('click', () => {
      preview.autoCycle = !preview.autoCycle;
      lastAutoCycleAt = performance.now();
      $('btnAutoCycle').classList.toggle('is-active', preview.autoCycle);
    });
    $('simSpeed').addEventListener('change', (e) => {
      preview.speed = Number(e.target.value) || 1;
    });

    for (const btn of document.querySelectorAll('[data-preset]')) {
      btn.addEventListener('click', () => {
        const p = PRESETS[btn.dataset.preset];
        if (!p) return;
        pushUndo();
        config = p.apply();
        syncAllUI();
        showToast(`Applied preset: ${p.label}`);
      });
    }

    $('btnReset').addEventListener('click', () => {
      pushUndo();
      config = defaultConfig();
      preview = defaultPreview();
      syncAllUI();
      showToast('Reset to Reference Default');
    });

    filterInput.addEventListener('input', () => {
      const q = filterInput.value.trim().toLowerCase();
      for (const sec of sidebarControls.querySelectorAll('details.sec')) {
        let hits = 0;
        for (const row of sec.querySelectorAll('.ctrl')) {
          const match = !q || row.dataset.filterText.includes(q);
          row.style.display = match ? '' : 'none';
          if (match) hits++;
        }
        sec.style.display = hits > 0 ? '' : 'none';
        if (q && hits > 0) sec.open = true;
      }
    });

    $('btnExpandAll').addEventListener('click', () => {
      for (const sec of sidebarControls.querySelectorAll('details.sec')) sec.open = true;
    });
    $('btnCollapseAll').addEventListener('click', () => {
      for (const sec of sidebarControls.querySelectorAll('details.sec')) sec.open = false;
    });

    $('btnCloseModal').addEventListener('click', () => jsonModal.classList.remove('is-open'));
    $('btnModalCopy').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(jsonTextarea.value);
        showToast('Copied to clipboard');
      } catch (_e) {}
    });
    $('btnModalApply').addEventListener('click', () => {
      try {
        applyImportedJson(jsonTextarea.value);
        jsonError.textContent = '';
        jsonModal.classList.remove('is-open');
        showToast('Applied JSON configuration');
      } catch (err) {
        jsonError.textContent = err && err.message ? err.message : String(err);
      }
    });

    window.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        doRedo();
      } else if (e.code === 'Space') {
        e.preventDefault();
        setSignCount(preview.currentSign - 1, { animate: true });
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        setSignCount(preview.maxSign, { animate: true });
      }
    });
  }

  function openModal(mode, text) {
    jsonError.textContent = '';
    jsonTextarea.value = text;
    jsonModalTitle.textContent = mode === 'import' ? 'Import / Edit Sign JSON Configuration' : 'Export Sign JSON Configuration';
    $('btnModalApply').style.display = mode === 'import' ? '' : 'none';
    jsonModal.classList.add('is-open');
  }

  // Expose tiny debug hook for automated browser smoke checks
  window.__typhonSignMock = {
    getConfig: () => JSON.parse(exportJsonText()),
    getPreview: () => clone(preview),
    spend: (n = 1) => setSignCount(preview.currentSign - n, { animate: true }),
    refill: () => setSignCount(preview.maxSign, { animate: true }),
    setContext: (ctx) => {
      config.placement.context = ctx;
      syncAllUI();
    },
  };

  loadFromHash();
  buildSidebar();
  wireControls();
  syncUndoButtons();
  syncAllUI();
  initPixi();
  requestAnimationFrame(frame);
})();
