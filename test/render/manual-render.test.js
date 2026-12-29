// (fork, dev) Tests for render/app.js deterministic manual render stepping (setManualRender / stepRender).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installFakePixi } from './fakepixi.js';

describe('createFieldView manual render stepping (render/app.js)', () => {
  let fake;
  let createFieldView;

  before(async () => {
    fake = installFakePixi();
    globalThis.document.body = { appendChild() {}, removeChild() {} };
    globalThis.document.head = { appendChild() {} };
    globalThis.document.addEventListener = () => {};
    globalThis.document.removeEventListener = () => {};
    globalThis.window = {
      addEventListener() {},
      removeEventListener() {},
      devicePixelRatio: 1,
    };

    const { P } = fake;
    P.ShaderSystem = class {};
    const BaseTiling = P.TilingSprite;
    P.TilingSprite = class extends BaseTiling {
      constructor(...a) {
        super(...a);
        this.tilePosition = { x: 0, y: 0, set(x = 0, y = x) { this.x = x; this.y = y; } };
        this.tileScale = { x: 1, y: 1, set(x = 1, y = x) { this.x = x; this.y = y; } };
      }
    };
    class Application {
      constructor() {
        const c = globalThis.document.createElement('canvas');
        c.width = 1280;
        c.height = 720;
        c.setAttribute = () => {};
        c.addEventListener = () => {};
        c.removeEventListener = () => {};
        c.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1280, height: 720 });
        c.remove = () => {};
        this.view = c;
        this.stage = new P.Container();
        this.renders = 0;
        this.renderer = {
          resolution: 1,
          plugins: {},
          resize() {},
          reset() {},
          render: () => { this.renders++; },
        };
        this.ticker = {
          started: true,
          callbacks: [],
          add(fn) { this.callbacks.push(fn); },
          remove(fn) {
            const i = this.callbacks.indexOf(fn);
            if (i >= 0) this.callbacks.splice(i, 1);
          },
          stop() { this.started = false; },
          start() { this.started = true; },
        };
      }
      render() { this.renders++; }
      destroy() {}
    }
    P.Application = Application;

    ({ createFieldView } = await import('../../public/js/render/app.js'));
  });

  after(() => {
    fake?.restore();
  });

  async function makeView(t, extraSettings = {}) {
    const host = {
      clientWidth: 1280,
      clientHeight: 720,
      appendChild() {},
    };
    const view = await createFieldView(host, {
      board: '2d',
      settings: { spineGpu: false, officialFx: 'off', quality: 'high', ...extraSettings },
      data: {
        stage: () => ({ id: 'stage_1', width: 14, height: 10, tiles: [] }),
        chess: () => null,
        enemy: () => null,
        token: () => null,
        item: () => null,
        diy: () => null,
        standIn: () => null,
        trap: () => null,
      },
      assets: {
        ready: async () => ({ chars: {}, enemies: {}, tokens: {}, items: {}, ui: {} }),
        local: async () => ({}),
        onChange: () => () => {},
        manifest: { chars: {}, enemies: {}, tokens: {}, items: {}, ui: {} },
        board: () => null,
        boardShadow: () => null,
        mountains: () => null,
      },
    });
    t.after(() => view.destroy());
    return view;
  }

  test('setManualRender stops and restarts Pixi ticker; stepRender requires manual mode', async (t) => {
    const view = await makeView(t);
    const ticker = view.debug.app.ticker;
    assert.equal(ticker.started, true);
    assert.equal(view.stepRender(1 / 60), null, 'stepRender is a no-op outside manual mode');

    assert.equal(view.setManualRender(true), true);
    assert.equal(ticker.started, false, 'ticker stopped in manual mode');

    const beforeRenders = view.debug.app.renders;
    const step = view.stepRender(1 / 60);
    assert.ok(step && Number.isFinite(step.clock));
    assert.equal(view.debug.app.renders, beforeRenders + 1, 'stepRender draws one frame via app.render()');

    assert.equal(view.setManualRender(false), true);
    assert.equal(ticker.started, true, 'ticker restarts when leaving manual mode');
  });

  test('stepRender pins exact targetRenderT, clamps to newestT, and keeps loadLevel at 0', async (t) => {
    const view = await makeView(t);
    view.enterBattle({ battleId: 'b1', rect: { width: 14, height: 10 }, units: [] });
    view.setLocalFeed({ on: true, speed: 1, oneClock: true });
    view.pushSnapshot({ t: 0.0, units: [[1, 2, 2, 100, 100, 0, 10, 0, 0]] });
    view.pushSnapshot({ t: 0.5, units: [[1, 3, 2, 100, 100, 0, 10, 0, 0]] });

    view.setManualRender(true);
    const s1 = view.stepRender(1 / 60, 0.25);
    assert.equal(s1.renderT, 0.25, 'pins exact requested targetRenderT');
    assert.equal(s1.newestT, 0.5);

    const s2 = view.stepRender(1 / 60, 0.9);
    assert.equal(s2.renderT, 0.5, 'clamps targetRenderT to interp.newestT');

    for (let i = 0; i < 240; i++) {
      view.stepRender(0.05, 0.5);
    }
    assert.equal(view.stats().lod, 0, 'adaptLoad is skipped during manual render');
  });

  test('fpsCap and setFrozen update app.ticker.maxFPS without restarting manualRender ticker', async (t) => {
    const view = await makeView(t);
    const ticker = view.debug.app.ticker;
    assert.equal(ticker.maxFPS, 60, 'defaults to 60 fps');

    view.setSettings({ fpsCap: 120 });
    assert.equal(ticker.maxFPS, 120, 'setSettings updates ticker.maxFPS to 120');

    view.setSettings({ fpsCap: 0 });
    assert.equal(ticker.maxFPS, 0, '0 = uncapped');

    view.setFrozen(true);
    assert.equal(ticker.maxFPS, 15, 'paused view throttles ticker.maxFPS to 15');

    view.setFrozen(false);
    assert.equal(ticker.maxFPS, 0, 'unfreezing restores configured fpsCap');

    view.setManualRender(true);
    assert.equal(ticker.started, false);
    view.setSettings({ fpsCap: 30 });
    assert.equal(ticker.started, false, 'setSettings never restarts ticker in manual mode');
    assert.equal(ticker.maxFPS, 30);

    view.setFrozen(true);
    assert.equal(ticker.started, false, 'setFrozen never restarts ticker in manual mode');
    assert.equal(ticker.maxFPS, 15);

    view.setManualRender(false);
    assert.equal(ticker.started, true);
    assert.equal(ticker.maxFPS, 15, 'still frozen after leaving manual mode');

    view.setFrozen(false);
    assert.equal(ticker.maxFPS, 30, 'restores 30 fps after unfreezing');
  });

  test('createFieldView respects initial opts.settings.fpsCap', async (t) => {
    const uncapped = await makeView(t, { fpsCap: 0 });
    assert.equal(uncapped.debug.app.ticker.maxFPS, 0);

    const capped = await makeView(t, { fpsCap: 30 });
    assert.equal(capped.debug.app.ticker.maxFPS, 30);
  });
});
