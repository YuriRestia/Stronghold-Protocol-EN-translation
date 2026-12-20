// public/js/replay/replayApp.js — Interactive 3D Match Replay Theater UI (Preact + htm + FieldView).
// Runs 100% browser-side: simulates seeded 4-bot matches in replayWorker.js or unpacks .json.gz records locally.

import { render } from '../../vendor/preact.module.js';
import { useEffect, useMemo, useRef, useState } from '../../vendor/hooks.module.js';
import { html } from '../ui/components.js';
import { createFieldView } from '../render/app.js';
import { data } from '../data.js';
import { assets } from '../assets.js';
import { audio } from '../audio.js';
import { loadLangIndex, loadLangChain } from '../ui/lang.js';
import { setLang } from '../../../shared/i18n.js';
import { chessAvatarUrl, chessPortraitUrl, bondIconUrl, bandIconUrl, itemIconUrl } from '../ui/assetUrls.js';
import { unpackRecordFile, packRecordGzip, buildReplayTimeline } from './recordModel.js';
import { createReplayWorkerClient, createBattlePlayer } from './replayHost.js';

const DATA_FILES = [
  'assets', 'chess', 'bonds', 'items', 'bands', 'enemies', 'bosses',
  'stages', 'tokens', 'choices', 'config', 'backups', 'terms', 'garrisons',
];
const DIFFS = ['ABYSS', 'HARD', 'NORMAL', 'FUNNY'];
const SPEEDS = [0.5, 1, 2, 4];

const cx = (...parts) => parts.flat().filter(Boolean).join(' ');

function randomSeed() {
  return Math.max(1, Math.floor(Math.random() * 2147483646));
}

function bossHalfForSeat(battleEntry, seatId) {
  const players = battleEntry?.spec?.players || [];
  const p = players.find((x) => x.playerId === seatId || x.seat === Number(String(seatId).slice(1)));
  if (!p) return 'L';
  return p.side === 'R' || Number(p.colOffset) >= 8 ? 'R' : 'L';
}

function nameOfBond(bondId) {
  return data.lookup('bonds', bondId)?.name || bondId || '';
}

function nameOfBand(bandId) {
  return data.lookup('bands', bandId)?.name || bandId || 'No Band';
}

function nameOfChess(chessId) {
  return data.lookup('chess', chessId)?.name || chessId || '';
}

function nameOfItem(itemId) {
  return data.lookup('items', itemId)?.name || itemId || '';
}

function ShopSlotCard({ slot, highlight }) {
  if (!slot) {
    return html`<div class="rp-scard is-sold"><div class="rp-scard__sold">EMPTY</div></div>`;
  }
  const manifest = data.get('assets');
  const isItem = slot.kind === 'item';
  const rec = isItem ? data.lookup('items', slot.id) : data.lookup('chess', slot.id);
  const tier = rec?.tier ?? 1;
  const imgUrl = isItem
    ? itemIconUrl(manifest, rec || slot.id)
    : (chessPortraitUrl(manifest, rec) || chessAvatarUrl(manifest, rec));
  const title = isItem ? nameOfItem(slot.id) : nameOfChess(slot.id);
  return html`
    <div class=${cx('rp-scard', `rp-scard--t${tier}`, slot.sold && 'is-sold', slot.frozen && 'is-frozen', highlight && 'is-hit')}
         title=${title}>
      ${imgUrl ? html`<img class=${isItem ? 'rp-scard__item' : 'rp-scard__img'} src=${imgUrl} alt=${title} />` : null}
      <div class="rp-scard__top">
        <span class="rp-scard__tier">${isItem ? 'ITEM' : `T${tier}`}</span>
        <span class="rp-scard__price">${slot.price ?? rec?.price ?? 0}g</span>
      </div>
      <div class="rp-scard__foot">${title}</div>
      ${slot.sold ? html`<div class="rp-scard__sold">SOLD</div>` : null}
    </div>
  `;
}

const STAGE_SHORT = Object.freeze({
  BAND_DRAFT: 'Band',
  SP_DRAFT: 'SP',
  MACRO: 'Macro',
  PLANNER: 'Planner',
  INFINITE: 'Infinite',
  FORESIGHT: 'Foresight',
  BOSS_PREP: 'Boss',
  PLACEMENT: 'Layout',
});

function stageLabelOf(stage) {
  return STAGE_SHORT[stage] || stage || 'Note';
}

function ThoughtBubble({ trace, roundTraces = [], botId, onSelectTrace }) {
  const label = botId ? `${botId.toUpperCase()} Thought` : 'Bot Thought';
  const pillBar = roundTraces.length ? html`
    <div class="rp-thought__pills">
      ${roundTraces.map((t, idx) => {
        const isActive = trace && (t === trace || (t.seq != null && t.seq === trace.seq));
        return html`
          <button key=${t.seq ?? idx} type="button"
                  class=${cx('rp-thought__pill', isActive && 'is-active')}
                  title=${t.goal || stageLabelOf(t.stage)}
                  onClick=${() => onSelectTrace?.(t.seq ?? idx)}>
            ${stageLabelOf(t.stage)}
          </button>
        `;
      })}
    </div>
  ` : null;

  if (!trace) {
    return html`
      <div class="rp-panel rp-thought">
        <div class="rp-thought__head">
          <span>${label}</span>
          <span class="rp-pill rp-pill--muted">No trace on step</span>
        </div>
        ${pillBar}
        <div class="rp-thought__body">
          Decision traces appear when the bot emits opt-in diagnostic notes for this step.
        </div>
      </div>
    `;
  }

  const tags = [];
  if (trace.role) tags.push(`Role: ${trace.role}`);
  if (trace.targetBond) tags.push(`Bond: ${nameOfBond(trace.targetBond)}`);
  const addons = trace.secondBonds?.length ? trace.secondBonds : (trace.secondBond ? [trace.secondBond] : []);
  if (addons.length) tags.push(`Addon: ${addons.map(nameOfBond).join(', ')}`);
  if (trace.engineMode && trace.engineMode !== 'none') tags.push(`Engine: ${trace.engineMode}`);
  if (trace.econGate) tags.push(trace.econGate);

  return html`
    <div class="rp-panel rp-thought">
      <div class="rp-thought__head">
        <span>${label}</span>
        ${trace.stage ? html`<span class="rp-thought__stage">${stageLabelOf(trace.stage)} · R${trace.round ?? ''}</span>` : null}
      </div>
      ${pillBar}
      ${trace.goal ? html`<div class="rp-thought__goal">${trace.goal}</div>` : null}
      ${tags.length ? html`
        <div class="rp-thought__tags">
          ${tags.map((tag, i) => html`<span key=${i} class="rp-thought__tag">${tag}</span>`)}
        </div>
      ` : null}
      ${trace.reason ? html`<div class="rp-thought__body">${trace.reason}</div>` : null}
      ${Array.isArray(trace.plannerTop) && trace.plannerTop.length ? html`
        <ul class="rp-thought__cands">
          ${trace.plannerTop.slice(0, 4).map((c, i) => html`
            <li key=${i}>#${i + 1} ${typeof c === 'string' ? c : `${c.label || c.id || 'Cand'} (${c.score ?? '?'})`}</li>
          `)}
        </ul>
      ` : null}
    </div>
  `;
}

function LauncherModal({ open, canClose, bots, busy, progress, error, onRun, onCancel, onFile, onClose }) {
  const [mode, setMode] = useState('coop');
  const [players, setPlayers] = useState(4);
  const [difficulty, setDifficulty] = useState('ABYSS');
  const [seed, setSeed] = useState(42);
  const [globalBot, setGlobalBot] = useState('legacy');
  const [rehearsal, setRehearsal] = useState(2);
  const [seatStreams, setSeatStreams] = useState(false);
  const [seatBots, setSeatBots] = useState({ 0: '', 1: '', 2: '', 3: '' });
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => {
    if (!bots.length) return;
    if (bots.includes('prts')) setGlobalBot('prts');
    else if (bots.includes('evobot')) setGlobalBot('evobot');
    else setGlobalBot(bots[0]);
  }, [bots]);

  if (!open) return null;

  const seatCount = mode === 'solo' ? 1 : players;
  const startRun = () => {
    const overrides = {};
    for (let i = 0; i < seatCount; i++) {
      if (seatBots[i]) overrides[i] = seatBots[i];
    }
    onRun({
      mode,
      players: seatCount,
      difficulty,
      seed: Number(seed) || 1,
      botStrategy: globalBot,
      botStrategySeats: overrides,
      botRehearsal: Number(rehearsal),
      seatStreams,
      trace: true,
    });
  };

  const pct = progress?.lastRound ? Math.min(100, Math.round(((progress.round || 0) / progress.lastRound) * 100)) : 0;

  return html`
    <div class="rp-backdrop" role="dialog" aria-modal="true" aria-label="Match Replay Launcher">
      <div class="rp-panel rp-modal">
        <div class="rp-modal__head">
          <h2>Interactive 3D Match Replay Theater</h2>
          <a href="/theater.html" style="color:var(--text-lo);font-size:12px">Live theater on the real match screen</a>
          ${canClose ? html`<button type="button" class="rp-btn" onClick=${onClose}>Close</button>` : null}
        </div>

        <div class="rp-grid2">
          <div class="rp-card">
            <h3>Run Bot Match (In Browser)</h3>
            <div class="rp-form-grid">
              <label class="rp-field">
                Mode
                <select value=${mode} disabled=${busy} onChange=${(e) => setMode(e.target.value)}>
                  <option value="coop">Co-op (1-4 seats)</option>
                  <option value="solo">Solo</option>
                </select>
              </label>
              <label class="rp-field">
                Difficulty
                <select value=${difficulty} disabled=${busy} onChange=${(e) => setDifficulty(e.target.value)}>
                  ${DIFFS.map((d) => html`<option key=${d} value=${d}>${d}</option>`)}
                </select>
              </label>
              <label class="rp-field">
                Seats
                <select value=${seatCount} disabled=${busy || mode === 'solo'} onChange=${(e) => setPlayers(Number(e.target.value))}>
                  ${[1, 2, 3, 4].map((n) => html`<option key=${n} value=${n}>${n} Player${n > 1 ? 's' : ''}</option>`)}
                </select>
              </label>
              <label class="rp-field">
                Layout Rehearsal
                <select value=${rehearsal} disabled=${busy} onChange=${(e) => setRehearsal(Number(e.target.value))}>
                  <option value="6">6 layouts (Full)</option>
                  <option value="2">2 layouts (Fast)</option>
                  <option value="1">1 layout (Quick)</option>
                  <option value="0">0 (Heuristic only)</option>
                </select>
              </label>
              <label class="rp-field" style="grid-column: 1 / -1">
                Seed
                <div class="rp-seed-row">
                  <input type="number" value=${seed} min="1" step="1" disabled=${busy}
                         onInput=${(e) => setSeed(Number(e.target.value) || 1)} />
                  <button type="button" class="rp-btn" disabled=${busy}
                          onClick=${() => setSeed(randomSeed())}>Random</button>
                </div>
              </label>
              <label class="rp-field" style="grid-column: 1 / -1">
                Bot Strategy
                <select value=${globalBot} disabled=${busy || !bots.length} onChange=${(e) => setGlobalBot(e.target.value)}>
                  ${(bots.length ? bots : ['loading...']).map((b) => html`<option key=${b} value=${b}>${b}</option>`)}
                </select>
              </label>
            </div>

            ${mode === 'coop' && seatCount > 1 ? html`
              <details>
                <summary style="cursor:pointer;font-size:12px;color:var(--text-lo)">Per-Seat Bot Overrides</summary>
                <div class="rp-form-grid" style="margin-top:8px">
                  ${Array.from({ length: seatCount }, (_, idx) => html`
                    <label key=${idx} class="rp-field">
                      Seat ${idx + 1}
                      <select value=${seatBots[idx] || ''} disabled=${busy}
                              onChange=${(e) => setSeatBots({ ...seatBots, [idx]: e.target.value })}>
                        <option value="">Default (${globalBot})</option>
                        ${bots.map((b) => html`<option key=${b} value=${b}>${b}</option>`)}
                      </select>
                    </label>
                  `)}
                </div>
              </details>
            ` : null}

            <label class="rp-check">
              <input type="checkbox" checked=${seatStreams} disabled=${busy}
                     onChange=${(e) => setSeatStreams(e.target.checked)} />
              Per-seat RNG streams (seatStreams)
            </label>

            ${busy ? html`
              <div class="rp-progress">
                <div>Simulating in Web Worker: R${progress?.round || 1}/${progress?.lastRound || 14} (${progress?.phase || 'PREP'}) · ${progress?.actions || 0} actions</div>
                <div class="rp-progress__bar"><i style=${`width:${pct}%`}></i></div>
                <button type="button" class="rp-btn" onClick=${onCancel}>Cancel</button>
              </div>
            ` : html`
              <button type="button" class="rp-btn rp-btn--mint" disabled=${!bots.length} onClick=${startRun}>
                ${bots.length ? 'Simulate & Watch Match' : 'Loading Simulation Engine...'}
              </button>
            `}
          </div>

          <div class="rp-card">
            <h3>Open Replay File (.json.gz / .json)</h3>
            <p style="margin:0;font-size:12px;color:var(--text-lo)">
              Works 100% in your browser on localhost, staging, or saved match records from CI botbench runs. Zero server traffic.
            </p>
            <div class=${cx('rp-dropzone', dragOver && 'is-drag')}
                 onClick=${() => fileRef.current?.click()}
                 onDragOver=${(e) => { e.preventDefault(); setDragOver(true); }}
                 onDragLeave=${() => setDragOver(false)}
                 onDrop=${(e) => {
                   e.preventDefault();
                   setDragOver(false);
                   const f = e.dataTransfer?.files?.[0];
                   if (f) onFile(f);
                 }}>
              <strong style="color:var(--text-hi)">Drop .json.gz or .json here</strong>
              <span style="font-size:12px;color:var(--text-lo)">or click to browse local files</span>
              <input ref=${fileRef} type="file" accept=".json,.gz,.json.gz" hidden
                     onChange=${(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
            </div>
            ${error ? html`<div class="rp-error">${error}</div>` : null}
          </div>
        </div>
      </div>
    </div>
  `;
}

function ReplayApp() {
  const [ready, setReady] = useState(false);
  const [bots, setBots] = useState([]);
  const [launcherOpen, setLauncherOpen] = useState(true);
  const [simBusy, setSimBusy] = useState(false);
  const [simProgress, setSimProgress] = useState(null);
  const [loadError, setLoadError] = useState(null);

  const [timeline, setTimeline] = useState(null);
  const [roundIndex, setRoundIndex] = useState(0);
  const [seatId, setSeatId] = useState('s0');
  const [phaseMode, setPhaseMode] = useState('prep'); // 'prep' | 'combat'
  const [prepStepIdx, setPrepStepIdx] = useState(0);
  const [prepPlaying, setPrepPlaying] = useState(false);
  const [prepSpeed, setPrepSpeed] = useState(1);

  const [rightOpen, setRightOpen] = useState(true);
  const [meterOpen, setMeterOpen] = useState(false);
  const [muted, setMuted] = useState(true);
  const [selectedTraceSeq, setSelectedTraceSeq] = useState(null);
  const [combatState, setCombatState] = useState({
    active: false, playing: false, speed: 1, baking: false, tick: 0, maxTick: 0, gt: 0, camSide: 'ALL', meter: null,
  });
  const [selectedUnit, setSelectedUnit] = useState(null);

  const viewRef = useRef(null);
  const workerRef = useRef(null);
  const battleRef = useRef(null);
  const activeStepBtnRef = useRef(null);

  // Boot game data, assets, FieldView, and background replay Worker
  useEffect(() => {
    let alive = true;
    const worker = createReplayWorkerClient();
    workerRef.current = worker;

    (async () => {
      try {
        try {
          await loadLangIndex();
          if (await loadLangChain('en')) setLang('en');
        } catch { /* fallback Chinese names */ }
        await Promise.all([data.loadAll(...DATA_FILES), assets.ready()]);
        try { await data.setLocale('en'); } catch { /* ignore */ }
        if (!alive) return;

        audio.setMuted?.(true);
        const hostEl = document.getElementById('field');
        const view = await createFieldView(hostEl, {
          data,
          assets,
          audio,
          settings: { quality: 'high', officialFx: 'full', damageNumbers: true, officialDamageNumbers: true },
          hud: (kind) => ({
            top: 98,
            bottom: kind === 'prep' || kind === 'bossPrep' ? 236 : 112,
          }),
        });
        if (!alive) { view.destroy?.(); return; }
        viewRef.current = view;

        view.on?.('pieceClick', (ev) => {
          if (!ev) return;
          if (ev.unit) {
            const liveSnap = ev.unitId != null ? battleRef.current?.getSnapUnit?.(ev.unitId) : null;
            setSelectedUnit({
              name: ev.unit.name || nameOfChess(ev.unit.defId) || ev.unit.defId || 'Unit',
              kind: ev.unit.side || 'ally',
              defId: ev.unit.defId,
              hp: liveSnap ? `${Math.round(liveSnap[3] ?? 0)} / ${Math.round(liveSnap[4] ?? 0)}` : null,
              items: ev.unit.items || [],
            });
          } else if (ev.piece) {
            setSelectedUnit({
              name: nameOfChess(ev.piece.id) || nameOfItem(ev.piece.id) || ev.piece.id,
              kind: ev.piece.kind,
              defId: ev.piece.id,
              tier: ev.piece.tier,
              golden: ev.piece.golden,
              items: ev.piece.items || [],
            });
          }
        });

        battleRef.current = createBattlePlayer({
          view,
          audio,
          onState: (st) => { if (alive) setCombatState(st); },
        });
        setReady(true);

        // (live theater, theater.html) a record it cannot re-run comes here: ?handoff=1, the file by postMessage
        const opener = globalThis.opener;
        if (new URLSearchParams(globalThis.location.search).get('handoff') === '1' && opener) {
          globalThis.addEventListener('message', (ev) => {
            if (ev.source !== opener || ev.origin !== globalThis.location.origin || ev.data?.t !== 'theater-file') return;
            if (ev.data.file instanceof Blob) handleOpenFile(ev.data.file);
          });
          opener.postMessage({ t: 'theater-ready' }, globalThis.location.origin);
        }

        const bootInfo = await worker.init();
        if (alive) setBots(bootInfo.bots || ['legacy']);

        // Optional URL auto-run (?bot=prts&seed=42&difficulty=ABYSS&autorun=1)
        const qs = new URLSearchParams(globalThis.location.search);
        if (qs.get('autorun') === '1') {
          const reqBot = qs.get('bot') || (bootInfo.bots.includes('prts') ? 'prts' : bootInfo.bots[0]);
          await handleRunMatch({
            mode: qs.get('mode') === 'solo' ? 'solo' : 'coop',
            players: Number(qs.get('players')) || 4,
            difficulty: String(qs.get('difficulty') || 'ABYSS').toUpperCase(),
            seed: Number(qs.get('seed')) || 42,
            botStrategy: reqBot,
            botRehearsal: qs.has('rehearsal') ? Number(qs.get('rehearsal')) : 2,
            seatStreams: qs.get('seatStreams') === '1',
            trace: true,
          });
        }
      } catch (err) {
        if (alive) setLoadError(err?.message || String(err));
      }
    })();

    return () => {
      alive = false;
      battleRef.current?.stop();
      workerRef.current?.dispose();
      viewRef.current?.destroy?.();
    };
  }, []);

  const loadPayloadIntoViewer = async (payload) => {
    await data.loadAll(...DATA_FILES);
    const tl = buildReplayTimeline({
      record: payload.record,
      snapshots: payload.snapshots || null,
      traces: payload.traces || null,
      data,
      appVersion: workerRef.current?.getAppVersion() || null,
    });
    const st = data.lookup('stages', tl.meta.stageId);
    if (st && viewRef.current) viewRef.current.setStage?.(st);
    setTimeline(tl);
    setRoundIndex(0);
    setSeatId(tl.meta.seats[0]?.seatId || 's0');
    setPhaseMode('prep');
    setPrepStepIdx(0);
    setPrepPlaying(false);
    setSelectedUnit(null);
    setLauncherOpen(false);
    setLoadError(null);
  };

  const handleRunMatch = async (opts) => {
    setSimBusy(true);
    setSimProgress(null);
    setLoadError(null);
    try {
      const payload = await workerRef.current.runMatch(opts, (prog) => setSimProgress(prog));
      if (payload && !payload.cancelled) {
        await loadPayloadIntoViewer(payload);
      }
    } catch (err) {
      if (!err?.cancelled) setLoadError(err?.message || String(err));
    } finally {
      setSimBusy(false);
    }
  };

  const handleOpenFile = async (file) => {
    setLoadError(null);
    try {
      const payload = await unpackRecordFile(file);
      await loadPayloadIntoViewer(payload);
    } catch (err) {
      setLoadError(err?.message || 'Could not parse replay file');
    }
  };

  const handleExport = async () => {
    if (!timeline?.record) return;
    try {
      const blob = await packRecordGzip(timeline.record);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${timeline.meta.mode}-${timeline.meta.difficulty}-seed-${timeline.meta.seed}.json.gz`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      setLoadError(err?.message || 'Export failed');
    }
  };

  const curRound = timeline?.rounds?.[roundIndex] || null;
  const curSteps = useMemo(
    () => (curRound?.prepBySeat?.[seatId] || []),
    [curRound, seatId]
  );
  const clampedStepIdx = Math.max(0, Math.min(curSteps.length - 1, prepStepIdx));
  const curStep = curSteps[clampedStepIdx] || null;
  const curPrepState = useMemo(() => (curStep ? curStep.getState() : null), [curStep]);
  const curBattle = useMemo(() => (curRound ? curRound.battleForSeat(seatId) : null), [curRound, seatId]);

  // Keep FieldView synchronized when Prep state or phase changes
  useEffect(() => {
    const view = viewRef.current;
    if (!ready || !view || !timeline || !curRound) return;

    if (phaseMode === 'prep') {
      battleRef.current?.stop();
      const stageId = curPrepState?.pub?.stageId || timeline.meta.stageId;
      const st = data.lookup('stages', stageId);
      if (st) view.setStage?.(st);
      const isBossPrep = curRound.isBoss || curRound.isHidden;
      const camKind = isBossPrep ? 'bossPrep' : 'prep';
      const side = isBossPrep ? bossHalfForSeat(curBattle, seatId) : undefined;
      view.setCamera?.(camKind, { side, shop: true, instant: false });
      if (curPrepState?.priv) {
        view.setPrep?.(curPrepState.priv, { editable: false });
      }
      return;
    }

    if (phaseMode === 'combat' && curBattle) {
      setPrepPlaying(false);
      battleRef.current?.load(curBattle, { preferredSeatId: seatId, autoplay: true });
    }
  }, [ready, timeline, roundIndex, seatId, phaseMode]);

  // Fast light updates when scrubbing Prep step within same round/seat
  useEffect(() => {
    const view = viewRef.current;
    if (!ready || !view || !timeline || phaseMode !== 'prep' || !curPrepState?.priv) return;
    view.setPrep?.(curPrepState.priv, { editable: false });
    activeStepBtnRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [ready, phaseMode, clampedStepIdx, curPrepState]);

  // Prep auto-play ticker -> transitions into Combat at end of Prep
  useEffect(() => {
    if (!prepPlaying || phaseMode !== 'prep' || !curSteps.length) return undefined;
    const ms = Math.max(110, Math.round(620 / prepSpeed));
    const timer = setTimeout(() => {
      if (clampedStepIdx + 1 < curSteps.length) {
        setPrepStepIdx(clampedStepIdx + 1);
      } else {
        setPrepPlaying(false);
        if (curBattle) setPhaseMode('combat');
      }
    }, ms);
    return () => clearTimeout(timer);
  }, [prepPlaying, phaseMode, clampedStepIdx, curSteps.length, prepSpeed, curBattle]);

  // Mute toggle sync
  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    audio.setMuted?.(next);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e) => {
      if (launcherOpen) return;
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (phaseMode === 'prep') setPrepPlaying((p) => !p);
        else if (combatState.playing) battleRef.current?.pause();
        else battleRef.current?.play();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        if (phaseMode === 'prep') { setPrepPlaying(false); setPrepStepIdx((i) => Math.max(0, i - 1)); }
        else battleRef.current?.stepBy(-15);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        if (phaseMode === 'prep') { setPrepPlaying(false); setPrepStepIdx((i) => Math.min(curSteps.length - 1, i + 1)); }
        else battleRef.current?.stepBy(15);
      } else if (e.key >= '1' && e.key <= '4' && timeline) {
        const idx = Number(e.key) - 1;
        if (timeline.meta.seats[idx]) setSeatId(timeline.meta.seats[idx].seatId);
      } else if (e.key === '[') {
        setRoundIndex((r) => Math.max(0, r - 1));
        setPrepStepIdx(0);
      } else if (e.key === ']' && timeline) {
        setRoundIndex((r) => Math.min(timeline.rounds.length - 1, r + 1));
        setPrepStepIdx(0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [launcherOpen, phaseMode, combatState.playing, curSteps.length, timeline]);

  const manifest = data.get('assets');
  const watchedSeat = timeline?.meta?.seats?.find((s) => s.seatId === seatId) || null;
  const priv = curPrepState?.priv || null;
  const bondsList = Array.isArray(priv?.bonds) ? priv.bonds : [];
  const roundTraces = curRound?.tracesBySeat?.[seatId] || [];
  let defaultTrace = curStep?.trace || roundTraces[0] || null;
  if (phaseMode === 'combat' && roundTraces.length) {
    let pick = null;
    for (let i = roundTraces.length - 1; i >= 0; i--) {
      if (roundTraces[i].stage === 'PLACEMENT' || roundTraces[i].stage === 'PLANNER') {
        pick = roundTraces[i];
        break;
      }
    }
    defaultTrace = pick || roundTraces[roundTraces.length - 1];
  }
  const activeTrace = (selectedTraceSeq != null
    ? roundTraces.find((t, idx) => (t.seq ?? idx) === selectedTraceSeq)
    : null) || defaultTrace;
  const isSplitBattle = phaseMode === 'combat' && ['unite', 'boss', 'hidden'].includes(curBattle?.kind);

  useEffect(() => {
    setSelectedTraceSeq(null);
  }, [roundIndex, seatId, prepStepIdx, phaseMode]);

  return html`
    <div class="rp-root">
      <div class="rp-panel rp-topbar">
        <span class="rp-brand">Replay Theater</span>
        ${timeline ? html`
          <span class="rp-pill">
            ${timeline.meta.mode.toUpperCase()} ${timeline.meta.seats.length}P · ${timeline.meta.difficulty} · Seed #${timeline.meta.seed}
          </span>
          <span class=${cx('rp-pill', timeline.meta.result?.victory ? 'rp-pill--win' : 'rp-pill--loss')}>
            ${timeline.meta.result?.hiddenCleared ? 'HIDDEN CLEAR' : timeline.meta.result?.victory ? 'VICTORY' : `DEFEAT (R${timeline.meta.result?.roundsPassed ?? '?'})`}
          </span>
          ${timeline.meta.versionMismatch ? html`
            <span class="rp-pill rp-pill--warn" title="Record was captured on a different app build; combat physics may differ.">
              Build ${timeline.meta.app} ≠ ${timeline.meta.appVersion}
            </span>
          ` : null}
        ` : html`<span class="rp-pill rp-pill--muted">No match loaded</span>`}
        <div class="rp-spacer"></div>
        <button type="button" class="rp-btn rp-btn--mint" onClick=${() => setLauncherOpen(true)}>New / Open</button>
        ${timeline ? html`
          <button type="button" class="rp-btn" onClick=${handleExport}>Export .json.gz</button>
          ${phaseMode === 'combat' ? html`
            <button type="button" class=${cx('rp-btn', meterOpen && 'rp-btn--active')}
                    onClick=${() => setMeterOpen((v) => !v)}>Meter</button>
          ` : null}
          <button type="button" class=${cx('rp-btn', rightOpen && 'rp-btn--active')}
                  onClick=${() => setRightOpen((v) => !v)}>Thought & Feed</button>
        ` : null}
        <button type="button" class="rp-btn" onClick=${toggleMute}>${muted ? 'Unmute' : 'Mute'}</button>
      </div>

      ${timeline && curRound ? html`
        <div class=${cx('rp-bonds', !rightOpen && 'is-wide')}>
          ${bondsList.filter((b) => b && (b.active || b.count > 0)).slice(0, 10).map((b) => {
            const bId = b.bondId || b.id;
            const url = bondIconUrl(manifest, bId);
            return html`
              <div key=${bId} class=${cx('rp-bond-chip', b.active && 'is-active')} title=${nameOfBond(bId)}>
                ${url ? html`<img src=${url} alt="" />` : null}
                <span>${nameOfBond(bId)}</span>
                <b>${b.layers || 0}</b>
              </div>
            `;
          })}
        </div>

        <aside class="rp-team">
          ${timeline.meta.seats.map((s, idx) => {
            const ss = curRound.seatSummary?.[s.seatId] || {};
            const isCur = s.seatId === seatId;
            const liveLp = isCur && priv?.lp != null ? priv.lp : (ss.lp ?? 100);
            const band = (isCur && priv?.bandId) || ss.band || s.band;
            const bUrl = band ? bandIconUrl(manifest, band) : null;
            const level = isCur && priv?.shop?.level != null ? priv.shop.level : (ss.level ?? 1);
            const funds = isCur && priv?.funds != null ? priv.funds : ss.funds;
            return html`
              <button key=${s.seatId} type="button"
                      class=${cx('rp-seat', isCur && 'is-watched', ss.alive === false && 'is-dead')}
                      onClick=${() => setSeatId(s.seatId)}>
                <div class="rp-seat__head">
                  ${bUrl ? html`<img class="rp-seat__band" src=${bUrl} alt=${nameOfBand(band)} />` : null}
                  <span class="rp-seat__title">S${idx + 1} · ${nameOfBand(band)}</span>
                  <span class="rp-seat__bot">${s.botId || 'bot'}</span>
                </div>
                <div class="rp-seat__meta">
                  <span class="rp-seat__lp">LP ${liveLp}</span>
                  <span>L${level}${funds != null ? html` · <span class="rp-seat__gold">${funds}g</span>` : null}</span>
                  ${ss.leaks > 0
                    ? html`<span class="rp-seat__leak">-${ss.leaks} leak</span>`
                    : ss.perfect
                      ? html`<span class="rp-seat__perfect">Perfect</span>`
                      : null}
                </div>
                <div class="rp-seat__bar"><i style=${`width:${Math.max(0, Math.min(100, liveLp))}%`}></i></div>
              </button>
            `;
          })}
        </aside>

        ${rightOpen ? html`
          <aside class="rp-right">
            <${ThoughtBubble} trace=${activeTrace} roundTraces=${roundTraces} botId=${watchedSeat?.botId}
                              onSelectTrace=${(seq) => setSelectedTraceSeq(seq)} />
            ${phaseMode === 'prep' ? html`
              <div class="rp-panel rp-feed">
                <div class="rp-feed__head">
                  <span>Prep Steps · R${curRound.round} · S${(watchedSeat?.seatIndex ?? 0) + 1}</span>
                  <span style="color:var(--text-lo)">${clampedStepIdx}/${Math.max(0, curSteps.length - 1)}</span>
                </div>
                <div class="rp-feed__list">
                  ${curSteps.map((st, idx) => html`
                    <button key=${idx} type="button"
                            ref=${idx === clampedStepIdx ? activeStepBtnRef : null}
                            class=${cx('rp-step', idx === clampedStepIdx && 'is-active')}
                            onClick=${() => { setPrepPlaying(false); setPrepStepIdx(idx); }}>
                      <span class="rp-step__idx">${String(idx).padStart(2, '0')}</span>
                      <span>${st.label}</span>
                    </button>
                  `)}
                </div>
              </div>
            ` : null}
          </aside>
        ` : null}

        ${phaseMode === 'prep' && priv?.shop ? html`
          <div class="rp-panel rp-shop">
            <div class="rp-shop__stats">
              <div class="rp-shop__lvl">Shop L${priv.shop.level ?? 1}</div>
              <div class="rp-shop__gold">${priv.funds ?? 0} Gold</div>
              ${priv.shop.frozen ? html`<div class="rp-shop__frozen">FROZEN</div>` : null}
            </div>
            <div class="rp-shop__cards">
              ${(priv.shop.slots || []).map((slot, idx) => html`
                <${ShopSlotCard} key=${idx} slot=${slot} highlight=${curStep?.highlightSlot === idx} />
              `)}
            </div>
          </div>
        ` : null}

        ${phaseMode === 'combat' && meterOpen && combatState.meter ? html`
          <div class="rp-panel rp-meter">
            <div class="rp-meter__title">
              <span>Damage Meter</span>
              <span>${(combatState.gt || 0).toFixed(1)}s</span>
            </div>
            ${(() => {
              const rows = [...(combatState.meter.rows || [])].sort((a, b) => (b.damage || 0) - (a.damage || 0)).slice(0, 8);
              const top = Math.max(1, rows[0]?.damage || 1);
              return rows.map((r) => html`
                <div key=${r.key} class="rp-meter__row">
                  <div class="rp-meter__label">
                    <span>${nameOfChess(r.defId) || r.name || r.defId}</span>
                    <span>${Math.round(r.damage || 0)}</span>
                  </div>
                  <div class="rp-meter__bar"><i style=${`width:${Math.round(((r.damage || 0) / top) * 100)}%`}></i></div>
                </div>
              `);
            })()}
          </div>
        ` : null}

        ${selectedUnit ? html`
          <div class="rp-panel rp-unit-pop">
            <div class="rp-unit-pop__head">
              <span>${selectedUnit.name}</span>
              <button type="button" class="rp-btn" style="min-height:22px;padding:1px 6px"
                      onClick=${() => setSelectedUnit(null)}>×</button>
            </div>
            <div style="font-size:12px;color:var(--text-lo)">
              ${selectedUnit.defId}${selectedUnit.tier ? ` · Tier ${selectedUnit.tier}${selectedUnit.golden ? ' Elite' : ''}` : ''}
            </div>
            ${selectedUnit.hp ? html`<div style="font-size:12px;color:var(--mint-400)">HP: ${selectedUnit.hp}</div>` : null}
            ${selectedUnit.items?.length ? html`
              <div style="font-size:11.5px;color:var(--text-md)">
                Items: ${selectedUnit.items.map((it) => nameOfItem(it.id || it)).join(', ')}
              </div>
            ` : null}
          </div>
        ` : null}

        <div class="rp-panel rp-dock">
          <div class="rp-dock__top">
            <div class="rp-rounds">
              ${timeline.rounds.map((rObj, idx) => {
                const leaked = (rObj.seatSummary?.[seatId]?.leaks || 0) > 0;
                return html`
                  <button key=${rObj.round} type="button"
                          class=${cx('rp-rbtn', idx === roundIndex && 'is-active', rObj.isBoss && 'is-boss', rObj.isHidden && 'is-hidden', leaked && 'is-leak', rObj.hasUnite && 'is-unite')}
                          onClick=${() => { setPrepPlaying(false); setRoundIndex(idx); setPrepStepIdx(0); }}>
                    R${rObj.round}
                  </button>
                `;
              })}
            </div>

            <button type="button" class=${cx('rp-btn', phaseMode === 'prep' && 'rp-btn--active')}
                    onClick=${() => setPhaseMode('prep')}>Prep</button>
            <button type="button" class=${cx('rp-btn', phaseMode === 'combat' && 'rp-btn--active')}
                    disabled=${!curBattle}
                    onClick=${() => setPhaseMode('combat')}>
              ${curBattle?.kind === 'unite' ? 'Unite' : curRound.isBoss ? 'Final Assault' : curRound.isHidden ? 'Hidden Core' : 'Combat'}
            </button>

            ${isSplitBattle ? html`
              ${['L', 'ALL', 'R'].map((side) => html`
                <button key=${side} type="button"
                        class=${cx('rp-btn', combatState.camSide === side && 'rp-btn--active')}
                        onClick=${() => battleRef.current?.setCameraSide(side)}>${side}</button>
              `)}
            ` : null}
          </div>

          ${phaseMode === 'prep' ? html`
            <div class="rp-dock__transport">
              <button type="button" class="rp-btn" onClick=${() => { setPrepPlaying(false); setPrepStepIdx(0); }}>${'|<'}</button>
              <button type="button" class="rp-btn" onClick=${() => { setPrepPlaying(false); setPrepStepIdx((i) => Math.max(0, i - 1)); }}>Prev</button>
              <button type="button" class="rp-btn rp-btn--mint" onClick=${() => setPrepPlaying((p) => !p)}>
                ${prepPlaying ? 'Pause' : 'Play'}
              </button>
              <button type="button" class="rp-btn" onClick=${() => { setPrepPlaying(false); setPrepStepIdx((i) => Math.min(curSteps.length - 1, i + 1)); }}>Next</button>
              ${SPEEDS.map((sp) => html`
                <button key=${sp} type="button" class=${cx('rp-btn', prepSpeed === sp && 'rp-btn--active')}
                        onClick=${() => setPrepSpeed(sp)}>${sp}x</button>
              `)}
              <input class="rp-slider" type="range" min="0" max=${Math.max(0, curSteps.length - 1)} step="1"
                     value=${clampedStepIdx}
                     onInput=${(e) => { setPrepPlaying(false); setPrepStepIdx(Number(e.target.value) || 0); }} />
              <span class="rp-readout">Step ${clampedStepIdx} / ${Math.max(0, curSteps.length - 1)}</span>
            </div>
          ` : html`
            <div class="rp-dock__transport">
              <button type="button" class="rp-btn" onClick=${() => battleRef.current?.scrubTo(0)}>${'|<'}</button>
              <button type="button" class="rp-btn" onClick=${() => battleRef.current?.stepBy(-15)}>-0.5s</button>
              <button type="button" class="rp-btn rp-btn--mint"
                      onClick=${() => (combatState.playing ? battleRef.current?.pause() : battleRef.current?.play())}>
                ${combatState.playing ? 'Pause' : 'Play'}
              </button>
              <button type="button" class="rp-btn" onClick=${() => battleRef.current?.stepBy(15)}>+0.5s</button>
              ${SPEEDS.map((sp) => html`
                <button key=${sp} type="button" class=${cx('rp-btn', combatState.speed === sp && 'rp-btn--active')}
                        onClick=${() => battleRef.current?.setSpeed(sp)}>${sp}x</button>
              `)}
              <input class="rp-slider" type="range" min="0" max=${Math.max(1, combatState.maxTick || 0)} step="1"
                     value=${combatState.tick || 0}
                     onInput=${(e) => battleRef.current?.scrubTo(Number(e.target.value) || 0, { dragging: true })}
                     onChange=${(e) => battleRef.current?.scrubTo(Number(e.target.value) || 0, { dragging: false })} />
              <span class="rp-readout">${(combatState.gt || 0).toFixed(1)}s / ${((combatState.maxTick || 0) / 30).toFixed(1)}s</span>
            </div>
          `}
        </div>
      ` : null}

      <${LauncherModal}
        open=${launcherOpen}
        canClose=${!!timeline}
        bots=${bots}
        busy=${simBusy}
        progress=${simProgress}
        error=${loadError}
        onRun=${handleRunMatch}
        onCancel=${() => workerRef.current?.cancelMatch()}
        onFile=${handleOpenFile}
        onClose=${() => setLauncherOpen(false)} />
    </div>
  `;
}

render(html`<${ReplayApp} />`, document.getElementById('replay-ui'));
