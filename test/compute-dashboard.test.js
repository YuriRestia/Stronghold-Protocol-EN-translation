import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { buildDashboardData, renderDashboardHtml, writeDashboard } from '../tools/compute-dashboard.mjs';

test('buildDashboardData and renderDashboardHtml handle an empty directory safely', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-dash-empty-'));
  try {
    const data = buildDashboardData(tmp);
    assert.equal(data.daemon.running, false);
    assert.deepEqual(data.activeJobs, []);
    const html = renderDashboardHtml(data);
    assert.ok(html.includes('Stronghold Compute & ML Dashboard'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('writeDashboard aggregates jobs, boost, benchmarks, elov3, evolution SVG, and legacy redirect', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-dash-full-'));
  try {
    const comp = path.join(tmp, 'compute');
    fs.mkdirSync(path.join(comp, 'local', 'jobs'), { recursive: true });
    fs.mkdirSync(path.join(comp, 'out', 'ml-c4-confirm-solo-400', 'evobot'), { recursive: true });
    fs.mkdirSync(path.join(comp, 'out', 'ml-c4-confirm-solo-400', 'c4-evo-solo-best'), { recursive: true });
    fs.mkdirSync(path.join(comp, 'out', 'ml-c4-elov3-solo', 'ULT'), { recursive: true });
    fs.mkdirSync(path.join(comp, 'out', 'ml-v4'), { recursive: true });

    fs.writeFileSync(path.join(comp, 'local', 'runtime.json'), JSON.stringify({
      boostCpu: 100,
      boostMax: 26,
      boostUntil: new Date(Date.now() + 3600_000).toISOString(),
    }));
    fs.writeFileSync(path.join(comp, 'status.json'), JSON.stringify({
      load: { cpu: 92, mem: 64 },
      target: 20,
      running: [{ key: 'ml-c4-confirm-solo-400:1', jobId: 'ml-c4-confirm-solo-400', started: Date.now() }],
      jobs: {},
    }));
    fs.writeFileSync(path.join(comp, 'local', 'jobs', 'ml-c4-confirm-solo-400.json'), JSON.stringify({
      id: 'ml-c4-confirm-solo-400',
      ref: 'feature/rlbot-ml-pipeline',
      argv: ['tools/botbench.mjs'],
      seed: 1,
      size: 2,
      count: 1,
      variants: [{ name: 'evobot' }, { name: 'c4-evo-solo-best' }],
    }));

    fs.writeFileSync(path.join(comp, 'out', 'ml-c4-confirm-solo-400', 'evobot', '1.json'), JSON.stringify([
      { config: 'solo:ABYSS', victory: false },
      { config: 'solo:ABYSS', victory: true },
    ]));
    fs.writeFileSync(path.join(comp, 'out', 'ml-c4-confirm-solo-400', 'c4-evo-solo-best', '1.json'), JSON.stringify([
      { config: 'solo:ABYSS', victory: true },
      { config: 'solo:ABYSS', victory: true },
    ]));
    fs.writeFileSync(path.join(comp, 'out', 'ml-c4-elov3-solo', 'ULT', '417731.json'), JSON.stringify([
      { config: 'solo:ABYSS', victory: true },
      { config: 'solo:ABYSS', victory: false },
    ]));
    fs.writeFileSync(path.join(comp, 'out', 'ml-v4', 'evo-archive-solo-v2-s64.json'), JSON.stringify({
      totalEvals: 2,
      totalCpuHrs: 1.5,
      maxCpuHrs: 10,
      best: { evalId: 2, winrate: 55.0, hiddenRate: 25.0, fitness: 70.0, avgPrepMs: 1200 },
      history: [
        { evalId: 1, winrate: 40.0, fitness: 50.0, origin: 'seed' },
        { evalId: 2, winrate: 55.0, fitness: 70.0, origin: 'mutate' },
      ],
    }));
    fs.writeFileSync(path.join(comp, 'run.log'), 'compute: ml-c4-confirm-solo-400:0 done in 42s\n');

    const { outPath, data } = writeDashboard({ root: tmp });
    assert.equal(data.daemon.boostActive, true);
    assert.equal(data.activeJobs.length, 1);
    assert.equal(data.archives.length, 1);

    const html = fs.readFileSync(outPath, 'utf8');
    assert.ok(html.includes('ml-c4-confirm-solo-400'));
    assert.ok(html.includes('+50.0 pp'));
    assert.ok(html.includes('<svg'));
    assert.ok(html.includes('compute: ml-c4-confirm-solo-400:0 done in 42s'));

    const redirect = fs.readFileSync(path.join(comp, 'out', 'rlbot-dashboard.html'), 'utf8');
    assert.ok(redirect.includes('../dashboard.html'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
