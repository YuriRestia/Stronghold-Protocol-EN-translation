// public/js/battle/botWorker.js — (fork) a module Worker that does the bot work the server hands this browser
// (docs/host-browser-bots.md Part B1): a bot seat's whole prep on a restored copy of the match, and a bot field's real battle.
// It never touches the page's game store, so no screen can draw what it holds. One job at a time, in the order they came:
// a bot's moves change what the next one sees, and battle work and prep work belong to different phases anyway.
//
// One content set per Worker, as with the simulation Worker: the official data, a gameplay plugin set with its scripts, or an old
// version's set. This file is served with SIM_WORKER_CSP, and it has no fetch: the page hands it checked content. A set with
// scripts locks down (SES) before any engine module is imported, so nothing here imports the engine at the top.
//
//   postMessage → { t: 'ready' }                                once, when this script has been evaluated
//   onmessage ← { t: 'content', content }                       once, before any job (`files`: the official data's bytes, or
//                                                               `data`, `cs`, `scripts`, `hashInput`, … as content.js holds them)
//   postMessage → { t: 'loaded' } | { t: 'load-failed', message }
//   onmessage ← { t: 'battle', id, spec }                       a bot field's BattleSpec
//             ← { t: 'live', id, spec, elapsed, speed }         a bot-only boss field, played on its clock beside other work
//             ← { t: 'pool', hp, acked, risk }                  the server's b.pool; { t: 'end', id, reason } its b.end
//             ← { t: 'task', id, world, budgetMs? }             a bot seat's prep (server/match/botWorld.js buildWorld)
//             ← { t: 'ack', id, stale? }                        the server took the plan batch: go on, or stop on `stale`
//             ← { t: 'hurry', id }                              stop rehearsing at the best layout so far
//             ← { t: 'cancel', id }                             drop that job, running or waiting
//   postMessage → { t: 'battle-done', id, result, timeline }
//               | { t: 'live-progress', id, msg } (4 Hz)
//               | { t: 'live-done', id, msg, result }
//               | { t: 'batch', id, batch: 'plan', moves, ms }  then, after the ack:
//               | { t: 'batch', id, batch: 'final', moves, memo, ms, finished }
//               | { t: 'failed', id, message }
// (fork, docs/host-browser-bots.md B14) the simulation pool:
//   onmessage ← { t: 'task', …, pool?, parallel?, fullWindow? }  `pool`: the page has a pool, a PRTS seat's wave-round
//                                                               rehearsal goes to it; `parallel`: post the plan, then let the
//                                                               next task start while this one rehearses; `fullWindow`: a
//                                                               hurry does not cut the rehearsal (the deadline still does)
//             ← { t: 'ack', id, stale?, budgetMs? }             `budgetMs`: the window from this ack, in place of the task's
//   postMessage → { t: 'candidates', id, playerId, cap, items: [{ index, spec }] } | { t: 'candidates-cancel', id }
//   onmessage ← { t: 'candidate-result', id, index, outcome?, failed? }
//   as a pool Worker: onmessage ← { t: 'candidate', id, spec, cap, playerId } → postMessage { t: 'candidate-done', id, outcome }
//   A PRTS seat's buy probes use the same `candidates` frames before its plan batch (indices from 1000, botRunner.js
//   planWithProbes); its final batch's `rehearsal` then carries `probes: { asked, completed, passes, ms, changed }`.
//
// A running job stops at its next slice when cancelled. `budgetMs` bounds the rehearsal; past it the best layout so far stands.

const { genUrl } = await import('../gen.js');

/** Wall-clock ms of work between two looks at the message queue. */
const SLICE_MS = 50;

/** The loaded modules and the content's environment; null until the content is in. */
let mods = null;
/** @type {any} */
let world = null;
/** @type {any[]} */
const queue = [];
let running = null;
/** @type {Map<string, (ack: any) => void>} */
const waitingAck = new Map();

function deepFreeze(root) {
  const stack = [root];
  while (stack.length) {
    const o = stack.pop();
    if (o === null || typeof o !== 'object' || Object.isFrozen(o)) continue;
    Object.freeze(o);
    for (const v of Object.values(o)) if (v !== null && typeof v === 'object') stack.push(v);
  }
  return root;
}

/**
 * Lock down when the set has scripts, load the engine, install the scripts, then the match's modules, in the order the server's
 * match host does it (server/match/host/entry.js). The match code reads the whole data set, not only the simulation's files.
 */
async function loadContent(content) {
  const { prepareScriptRuntime } = await import('./simWorkerRuntime.js');
  const install = content.scripts?.length ? await prepareScriptRuntime(content) : null;
  const data = content.data ?? Object.fromEntries(Object.entries(content.files).map(([name, bytes]) => [name, JSON.parse(new TextDecoder('utf-8').decode(bytes))]));
  const { loadBrowserSim } = await import('./simLoader.js');
  await loadBrowserSim({ ...content, files: undefined, data, deferScripts: true });
  const full = deepFreeze(data);
  const simdata = await import(genUrl('/sim/simdata.js'));
  simdata.setSimData(full);
  const support = await import(genUrl('/sim/content/support/index.js'));
  support.setGameData?.(null);
  if (install) await install();
  mods = await import(genUrl('/match/botWorkerEnv.js'));
  world = mods.createBotWorkerEnv(full);
}

/** Let waiting messages (a cancel, an ack) be read. A channel, since a nested timer waits at least 4 ms each time. */
const breathe = () => new Promise((resolve) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); resolve(); };
  port2.postMessage(0);
});

/** Wait `ms`, or until `promise` settles, whichever is first. */
const waitFor = (promise, ms) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  promise.then(() => { clearTimeout(timer); resolve(); }, () => { clearTimeout(timer); resolve(); });
});

/**
 * @param {any} job @param {(budgetMs: number) => boolean} step @param {number} [deadline]
 * @param {() => (Promise<void> | null)} [idle] (fork) a pooled rehearsal with nothing to simulate here: wait for its next
 *   outcome (at most one slice) instead of spinning
 */
async function slices(job, step, deadline = Infinity, idle = null) {
  for (;;) {
    if (step(SLICE_MS)) return true;
    const wait = idle ? idle() : null;
    if (wait) await waitFor(wait, SLICE_MS);
    else await breathe();
    // (fork) a seat with a full window (`fullWindow`: PRTS) ignores the humans' hurry; its deadline still stands
    if (job.cancelled || (job.hurried && !job.fullWindow) || performance.now() >= deadline) return false;
  }
}

/**
 * (fork) The pool of this task's rehearsal (botRehearsalPool.js): the candidates go to the page, which hands them to its
 * simulation Workers (candidatePool.js), and each outcome comes back as `candidate-result`.
 * @type {Map<string, (index: number, outcome: any, failed: boolean) => void>}
 */
const candidateWaits = new Map();
function pagePool(taskId) {
  return {
    // `offset`: a later batch of the same task (its list grew) carries its candidates' own indices
    submit({ specs, playerId, cap, offset = 0 }, onResult) {
      candidateWaits.set(taskId, onResult);
      self.postMessage({ t: 'candidates', id: taskId, playerId, cap, items: specs.map((spec, i) => ({ index: offset + i, spec })) });
      return {
        cancel() {
          if (!candidateWaits.delete(taskId)) return;
          self.postMessage({ t: 'candidates-cancel', id: taskId });
        },
      };
    },
  };
}

/** (fork) One pooled candidate, when this Worker is a pool Worker: stepped in slices, its outcome posted. */
async function runCandidate(job) {
  const run = new mods.CandidateRun(() => mods.candidateBattle(job.spec, world.ds), job.cap);
  const step = (ms) => {
    const t0 = performance.now();
    return run.run(() => performance.now() - t0 >= ms);
  };
  await slices(job, step);
  if (!job.cancelled) self.postMessage({ t: 'candidate-done', id: job.id, outcome: run.outcome(job.playerId) });
}

/** Live boss fields, stepped together on a timer: they do not wait in the queue, and nothing in the queue waits for them. */
const LIVE_TICK_MS = 50;
const LIVE_REPORT_MS = 250;
/** @type {Map<string, any>} */
const live = new Map();
let liveTimer = null;

function pumpLive() {
  const now = performance.now();
  for (const job of [...live.values()]) {
    try {
      job.run.stepTo((job.elapsed + (now - job.t0) / 1000) * job.speed, LIVE_TICK_MS / 2);
      if (job.run.finished) finishLive(job);
      else if (now - job.reportedAt >= LIVE_REPORT_MS) {
        job.reportedAt = now;
        self.postMessage({ t: 'live-progress', id: job.id, msg: job.run.progress() });
      }
    } catch (e) {
      live.delete(job.id);
      self.postMessage({ t: 'failed', id: job.id, message: String((e && e.message) || e) });
    }
  }
  if (!live.size && liveTimer) { clearInterval(liveTimer); liveTimer = null; }
}

function finishLive(job) {
  live.delete(job.id);
  self.postMessage({ t: 'live-done', id: job.id, msg: job.run.progress(), result: job.run.result() });
}

function startLive(msg) {
  try {
    if (!world) throw new Error('simulation data not loaded');
    const now = performance.now();
    live.set(msg.id, { id: msg.id, elapsed: msg.elapsed, speed: msg.speed, t0: now, reportedAt: 0,
      fieldId: msg.spec.fieldId, run: mods.createBotBossRun(msg.spec, { ds: world.ds, battleId: msg.id }) });
    if (!liveTimer) liveTimer = setInterval(pumpLive, LIVE_TICK_MS);
  } catch (e) {
    self.postMessage({ t: 'failed', id: msg.id, message: String((e && e.message) || e) });
  }
}

async function runBattle(job) {
  const run = mods.createBotBattleRun(job.spec, { ds: world.ds });
  await slices(job, run.run);
  if (!job.cancelled) self.postMessage({ t: 'battle-done', id: job.id, ...run.output() });
}

/**
 * (fork) Tasks past their plan batch whose rehearsal runs beside the next task (`parallel`, PRTS seats with the page's
 * pool): their cancel, hurry and outcomes find them here.
 * @type {Map<string, any>}
 */
const rehearsing = new Map();

async function runTask(job) {
  const env = world.envFor(job.world.match.modeId);
  // (fork) the page has a simulation pool: a PRTS seat's wave-round rehearsal goes to it (botRehearsalPool.js)
  const runEnv = job.pool ? { ...env, candidatePool: pagePool(job.id) } : env;
  const t0 = performance.now();
  if (job.world.pick) { // a band or card pick: one move, nothing to rehearse
    const run = mods.createBotRun(job.world, runEnv);
    self.postMessage({ t: 'batch', id: job.id, batch: 'final', ms: performance.now() - t0, finished: true, ...run.pick() });
    return;
  }
  // (fork, docs/host-browser-bots.md B14) with the pool, a PRTS seat's buy probes go to it before the plan batch
  // (botRunner.js planWithProbes, at most PROBE_STAGE_MS); their time comes out of her rehearsal window below
  let run;
  let plan;
  let probes = null;
  if (job.pool) {
    const staged = await mods.planWithProbes(job.world, runEnv, { pool: pagePool(job.id), cancelled: () => job.cancelled });
    if (!staged || job.cancelled) return;
    ({ run, plan, probes } = staged);
  } else {
    run = mods.createBotRun(job.world, runEnv);
    plan = run.plan();
  }
  self.postMessage({ t: 'batch', id: job.id, batch: 'plan', ms: performance.now() - t0, ...plan });
  const ack = await new Promise((resolve) => waitingAck.set(job.id, resolve));
  waitingAck.delete(job.id);
  if (job.cancelled || ack.stale) return;
  const rehearse = async () => {
    const t1 = performance.now();
    // (fork) the server's window for this seat, counted from its ack (botTasks.js): the ack's own when it names one; the
    // probe stage's time is taken out of it, so probes and rehearsal together stay inside the seat's window
    const budget = mods.rehearsalWindowMs(Number.isFinite(ack.budgetMs) ? ack.budgetMs : job.budgetMs, probes);
    const deadline = Number.isFinite(budget) ? t1 + budget : Infinity;
    const finished = await slices(job, run.rehearse, deadline, run.idle);
    if (job.cancelled) { dropPool(job.id); return; }
    const final = run.finish();
    const stats = run.rehearsalStats?.();
    self.postMessage({ t: 'batch', id: job.id, batch: 'final', ms: performance.now() - t1, finished, ...final,
      ...(stats ? { rehearsal: probes ? { ...stats, probes } : stats } : {}) });
  };
  if (!job.parallel) { await rehearse(); return; }
  // the next task's plan does not wait for this rehearsal: it runs on, and posts its final batch when it is done
  rehearsing.set(job.id, job);
  rehearse().catch((e) => {
    if (!job.cancelled) self.postMessage({ t: 'failed', id: job.id, message: String((e && e.message) || e) });
  }).finally(() => rehearsing.delete(job.id));
}

/** (fork) A task's pooled candidates are no longer wanted: the page drops them. */
function dropPool(taskId) {
  if (candidateWaits.delete(taskId)) self.postMessage({ t: 'candidates-cancel', id: taskId });
}

async function pump() {
  if (running) return;
  while (queue.length) {
    running = queue.shift();
    try {
      if (!world) throw new Error('simulation data not loaded');
      if (running.t === 'battle') await runBattle(running);
      else if (running.t === 'candidate') await runCandidate(running); // (fork) a pool Worker's job
      else await runTask(running);
    } catch (e) {
      if (!running.cancelled) self.postMessage({ t: 'failed', id: running.id, message: String((e && e.message) || e) });
    }
    running = null;
  }
}

self.onmessage = (ev) => {
  const msg = ev && ev.data;
  if (!msg || typeof msg !== 'object') return;
  switch (msg.t) {
    case 'content':
      loadContent(msg.content).then(() => self.postMessage({ t: 'loaded' }), (e) => self.postMessage({ t: 'load-failed', message: String((e && e.message) || e) }));
      break;
    case 'battle':
    case 'task':
    case 'candidate':
      queue.push({ ...msg, cancelled: false });
      pump();
      break;
    case 'candidate-result': // (fork) one pooled candidate's outcome, or `failed`: simulate it here
      candidateWaits.get(msg.id)?.(msg.index, msg.outcome ?? null, msg.failed === true);
      break;
    case 'ack':
      waitingAck.get(msg.id)?.(msg);
      break;
    case 'live':
      startLive(msg);
      break;
    case 'pool':
      for (const job of live.values()) job.run.syncPool(msg.hp, msg.acked ? msg.acked[job.fieldId] : undefined, msg.risk);
      break;
    case 'end': {
      const job = live.get(msg.id);
      if (!job) break;
      job.run.forceEnd(msg.reason);
      finishLive(job);
      break;
    }
    case 'hurry': {
      const job = running && running.id === msg.id ? running : rehearsing.get(msg.id) || queue.find((x) => x.id === msg.id);
      if (job) job.hurried = true;
      break;
    }
    case 'cancel': {
      live.delete(msg.id);
      const i = queue.findIndex((job) => job.id === msg.id);
      if (i >= 0) queue.splice(i, 1);
      if (running && running.id === msg.id) running.cancelled = true;
      const parallel = rehearsing.get(msg.id);
      if (parallel) parallel.cancelled = true;
      waitingAck.get(msg.id)?.({ stale: true });
      dropPool(msg.id);
      break;
    }
    default:
  }
};

// The page holds its content until this arrives: a message posted to a module Worker before its graph is evaluated is lost.
self.postMessage({ t: 'ready' });
