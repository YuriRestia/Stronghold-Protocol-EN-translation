// public/js/replay/replayWorker.js — Module Web Worker running deterministic 4-bot matches locally in the browser
// for the Interactive Match Replay Theater. Served with SIM_WORKER_CSP (no network fetch inside the Worker).
//
//   postMessage -> { t: 'ready' }
//   onmessage   <- { t: 'content', content }    (files: ArrayBuffer map from BOT_DATA_FILES, or data object)
//   postMessage -> { t: 'loaded', bots: string[], appVersion: string | null } | { t: 'load-failed', message }
//   onmessage   <- { t: 'run-match', id, opts }
//               <- { t: 'cancel', id }
//   postMessage -> { t: 'progress', id, ... }
//               |  { t: 'match-done', id, payload }
//               |  { t: 'cancelled', id }
//               |  { t: 'failed', id, message }
//   live theater (theater.html, replayMatchEnv.js runLiveMatch):
//   onmessage   <- { t: 'live-start', id, opts, expectActions?, runToEnd? }
//               <- { t: 'live-ctl', id, op: 'playhead', seq } | { t: 'live-ctl', id, op: 'runToEnd' }
//               <- { t: 'live-query', id, kind: 'unitStats'|'deck', seq, seat }
//   postMessage -> { t: 'live-step', id, step } | { t: 'live-answer', id, msg }
//               |  { t: 'live-done', id, record, errors, botIds, diverged } | { t: 'cancelled', id } | { t: 'failed', id, message }

const { genUrl } = await import('../gen.js');

let env = null;
let mods = null;
let appVersion = null;
let activeJobId = null;
let cancelled = false;
/** the live theater's match (theater.html): { id, ctl, seat, api } while one runs */
let live = null;

function deepFreeze(root) {
  const stack = [root];
  while (stack.length) {
    const o = stack.pop();
    if (o === null || typeof o !== 'object' || Object.isFrozen(o)) continue;
    Object.freeze(o);
    for (const v of Object.values(o)) {
      if (v !== null && typeof v === 'object') stack.push(v);
    }
  }
  return root;
}

const breathe = () => new Promise((resolve) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); resolve(); };
  port2.postMessage(0);
});

async function loadContent(content) {
  const { prepareScriptRuntime } = await import('../battle/simWorkerRuntime.js');
  const install = content.scripts?.length ? await prepareScriptRuntime(content) : null;
  const data = content.data ?? Object.fromEntries(
    Object.entries(content.files).map(([name, bytes]) => [name, JSON.parse(new TextDecoder('utf-8').decode(bytes))])
  );
  appVersion = content.appVersion ?? data?.config?.appVersion ?? null;
  const { loadBrowserSim } = await import('../battle/simLoader.js');
  await loadBrowserSim({ ...content, files: undefined, data, deferScripts: true });
  const full = deepFreeze(data);
  const simdata = await import(genUrl('/sim/simdata.js'));
  simdata.setSimData(full);
  const support = await import(genUrl('/sim/content/support/index.js'));
  support.setGameData?.(null);
  if (install) await install();
  mods = await import(genUrl('/match/replayMatchEnv.js'));
  env = mods.createReplayWorkerEnv(full);
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.t === 'cancel') {
    if (msg.id == null || msg.id === activeJobId) cancelled = true;
    if (live && (msg.id == null || msg.id === live.id)) live.ctl.cancel();
    return;
  }

  if (msg.t === 'content') {
    try {
      await loadContent(msg.content || {});
      const bots = mods.listReplayBots();
      self.postMessage({ t: 'loaded', bots, appVersion });
    } catch (e) {
      self.postMessage({ t: 'load-failed', message: String(e?.message || e) });
    }
    return;
  }

  if (msg.t === 'live-ctl') {
    if (!live || msg.id !== live.id) return;
    if (msg.op === 'playhead') live.ctl.setPlayhead(msg.seq);
    else if (msg.op === 'runToEnd') live.ctl.runToEnd();
    return;
  }

  if (msg.t === 'live-query') {
    if (!live || msg.id !== live.id || !live.api) return;
    const answer = live.api.query(msg.kind, msg.seq ?? null, msg.seat ?? 0);
    if (answer) self.postMessage({ t: 'live-answer', id: live.id, msg: answer });
    return;
  }

  if (msg.t === 'live-start') {
    if (!env || !mods) {
      self.postMessage({ t: 'failed', id: msg.id, message: 'Replay worker not initialized yet' });
      return;
    }
    if (live) live.ctl.cancel();
    const id = msg.id;
    const ctl = mods.createLeadGate();
    const job = { id, ctl, api: null };
    live = job;
    activeJobId = id;
    cancelled = false;
    if (msg.runToEnd) ctl.runToEnd();
    // a loaded record: its actions as comparison keys (the first difference is reported as `diverged`)
    const opts = { ...(msg.opts || {}) };
    if (Array.isArray(msg.expectActions)) opts.expect = msg.expectActions.map(mods.liveActionKey);
    try {
      const out = await mods.runLiveMatch(env, opts, {
        appVersion,
        attach: (api) => { job.api = api; },
        step: (step) => { if (live === job) self.postMessage({ t: 'live-step', id, step }); },
        gate: (seq) => ctl.gate(seq),
        isCancelled: () => ctl.cancelled || live !== job,
        yield: breathe,
      });
      if (out?.cancelled) self.postMessage({ t: 'cancelled', id });
      else self.postMessage({ t: 'live-done', id, record: out.record, errors: out.errors, botIds: out.botIds, diverged: out.diverged, reasoning: out.reasoning ?? null });
    } catch (e) {
      self.postMessage({ t: 'failed', id, message: String(e?.message || e) });
    } finally {
      if (live === job) live = null;
      if (activeJobId === id) activeJobId = null;
    }
    return;
  }

  if (msg.t === 'run-match') {
    if (!env || !mods) {
      self.postMessage({ t: 'failed', id: msg.id, message: 'Replay worker not initialized yet' });
      return;
    }
    const id = msg.id;
    activeJobId = id;
    cancelled = false;
    try {
      const payload = await mods.runBrowserMatch(env, msg.opts || {}, {
        appVersion,
        isCancelled: () => cancelled || activeJobId !== id,
        yield: breathe,
        onProgress: (info) => {
          if (activeJobId === id && !cancelled) {
            self.postMessage({ t: 'progress', id, ...info });
          }
        },
      });
      if (payload?.cancelled) {
        self.postMessage({ t: 'cancelled', id });
      } else {
        self.postMessage({ t: 'match-done', id, payload });
      }
    } catch (e) {
      self.postMessage({ t: 'failed', id, message: String(e?.message || e) });
    } finally {
      if (activeJobId === id) {
        activeJobId = null;
        cancelled = false;
      }
    }
  }
};

self.postMessage({ t: 'ready' });
