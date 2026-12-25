// server/match/botWorkerEnv.js — (fork) the static side of a bot seat's prep in a browser Worker (docs/host-browser-bots.md
// Part B5): the page's game data as the restored match reads it, one GameData per mode. It is also the root of what
// server/http/botModules.js serves under /match/: everything the Worker needs is imported from here.
//
// Runs in Node and in a browser Worker: no Node APIs.

import { createBotRun, planWithProbes, rehearsalWindowMs } from './botRunner.js';
import { createBotBattleRun, createBotBossRun } from './botBattleRun.js';
import { builtinBotStrategy } from './botStrategyList.js';
import { registerDslMeta } from './dslMeta.js';
import { getDefaultRegistry } from './effectsMeta.js';
import { GameData } from './gamedata.js';
import { Battle } from '../sim/Battle.js';
import { DataSource } from '../sim/simdata.js';

// (fork) a pooled rehearsal candidate (botRehearsalPool.js): what a pool Worker runs
export { CandidateRun, candidateBattle } from './botRehearsalPool.js';
export { createBotBattleRun, createBotBossRun, createBotRun };
// (fork, docs/host-browser-bots.md B14) a PRTS seat's plan stage with her buy probes on the page's pool
export { planWithProbes, rehearsalWindowMs };

/**
 * @param {any} data the game data (the Worker: the page's /data/*.json as it loaded them)
 * @returns {{ ds: any, envFor: (modeId: string) => any }}
 */
export function createBotWorkerEnv(data) {
  const ds = new DataSource(data, null);
  const registry = getDefaultRegistry();
  // a content set's DSL prep effects, on this Worker's own registry (server/match/host/entry.js installPrepDsl). The seats' grants
  // of them arrive in the snapshot.
  for (const [pluginId, specs] of Object.entries(data?.dsl ?? {})) for (const spec of specs) registerDslMeta(registry, spec, { pluginId });
  /** @type {Map<string, any>} */
  const gds = new Map();
  return {
    ds,
    envFor(modeId) {
      if (!gds.has(modeId)) gds.set(modeId, new GameData(data, modeId));
      return { data, gd: gds.get(modeId), ds, registry, BattleClass: Battle, strategyOf: builtinBotStrategy };
    },
  };
}
