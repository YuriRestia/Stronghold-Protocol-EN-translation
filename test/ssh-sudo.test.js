// (fork, 2026-11-13) scripts/ssh-sudo.mjs — the remembered sudo password over ssh, shared by release.mjs and
// deploy-regions.mjs — and deploy-regions' use of it. No real ssh: spawn and the password store are fakes.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as sudoStore from '../scripts/release-sudo.mjs';
import { sudoLine, hostRunner, sudoRunners } from '../scripts/ssh-sudo.mjs';
import { main, runnerIo, statusCommand, newsUploadCommand } from '../scripts/deploy-regions.mjs';
import { sudoLine as releaseSudoLine } from '../scripts/release.mjs';

const RIGHT = 'right pw';

/** A fake ssh: `sg` needs no password; `us` takes RIGHT on stdin. Records every call. */
function fakeSpawn(calls = []) {
  const spawn = (cmd, args, opts) => {
    assert.equal(cmd, 'ssh');
    const [host, line] = args;
    calls.push({ host, line, input: opts.input });
    if (host === 'down') return { status: 255, stdout: '', stderr: 'ssh: connect to host down: Connection refused' };
    if (line === 'sudo -n true') return host === 'sg' ? { status: 0, stdout: '', stderr: '' } : { status: 1, stdout: '', stderr: 'sudo: a password is required' };
    if (line.startsWith("sudo -S -p '' ")) {
      return opts.input?.startsWith(`${RIGHT}\n`) ? { status: 0, stdout: 'ok', stderr: '' } : { status: 1, stdout: '', stderr: 'Sorry, try again.' };
    }
    return { status: 0, stdout: 'plain', stderr: '' };
  };
  return { spawn, calls };
}

/** A fake store: `stored` is what load() returns; askAndRemember() hands out `typed` in order. */
function fakeStore({ stored = null, typed = [] } = {}) {
  const log = [];
  const store = {
    load: (h) => { log.push(`load ${h}`); return stored; },
    askAndRemember: (h) => { log.push(`ask ${h}`); stored = typed.shift(); return stored; },
    forget: (h) => { log.push(`forget ${h ?? '*'}`); stored = null; return h ? [`sudo-${h}.dpapi`] : ['sudo-us.dpapi']; },
  };
  return { store, log };
}

const quiet = { say: () => {} };

describe('hostRunner', () => {
  test('the password goes to stdin only for a sudo line, never into the command line', () => {
    const { spawn, calls } = fakeSpawn();
    const r = hostRunner('us', RIGHT, { spawn, ...quiet });
    assert.equal(r.capture(statusCommand()).status, 0);
    r.stream(statusCommand());
    r.capture(newsUploadCommand(), { input: '{"news":1}' });
    assert.equal(calls[0].input, `${RIGHT}\n`);
    assert.equal(calls[1].input, `${RIGHT}\n`);
    assert.equal(calls[2].input, '{"news":1}', 'an upload without sudo never carries the password');
    for (const c of calls) assert.ok(!c.line.includes(RIGHT), c.line);
    assert.match(calls[0].line, /^sudo -S -p '' bash -c /);
  });

  test('a host without a password never prompts', () => {
    const { spawn, calls } = fakeSpawn();
    hostRunner('sg', null, { spawn, ...quiet }).capture(statusCommand());
    assert.match(calls[0].line, /^sudo -n bash -c /);
    assert.equal(calls[0].input, '');
  });

  test('release.mjs uses the same sudoLine', () => assert.equal(releaseSudoLine, sudoLine));
});

describe('sudoRunners', () => {
  const run = (hosts, o) => sudoRunners(hosts.map((host) => ({ host })), { ...quiet, ...o });

  test('a host that needs no password: no store access', () => {
    const { spawn } = fakeSpawn();
    const { store, log } = fakeStore();
    const m = run(['sg'], { spawn, store, interactive: false });
    assert.equal(m.get('sg').hasPassword, false);
    assert.deepEqual(log, []);
  });

  test('the remembered password is checked and used; nothing is asked', () => {
    const { spawn, calls } = fakeSpawn();
    const { store, log } = fakeStore({ stored: RIGHT });
    const m = run(['us', 'sg'], { spawn, store, interactive: false });
    assert.equal(m.get('us').hasPassword, true);
    assert.equal(m.get('sg').hasPassword, false);
    assert.deepEqual(log, ['load us']);
    assert.ok(calls.some((c) => c.host === 'us' && c.line === "sudo -S -p '' true"));
  });

  test('a wrong remembered password: said, forgotten, asked again once', () => {
    const { spawn } = fakeSpawn();
    const { store, log } = fakeStore({ stored: 'old', typed: [RIGHT] });
    const said = [];
    const m = run(['us'], { spawn, store, interactive: true, say: (s) => said.push(s) });
    assert.equal(m.get('us').hasPassword, true);
    assert.deepEqual(log, ['load us', 'forget us', 'ask us']);
    assert.match(said.join('\n'), /sudo refused the remembered password \(Sorry, try again\.\); it is forgotten\. Type it again/);
  });

  test('a second refusal stops, and the password stays forgotten', () => {
    const { spawn } = fakeSpawn();
    const { store, log } = fakeStore({ stored: 'old', typed: ['also wrong'] });
    assert.throws(() => run(['us'], { spawn, store, interactive: true }), /us: sudo refused the typed password .*it is forgotten: run again to type it/);
    assert.deepEqual(log, ['load us', 'forget us', 'ask us', 'forget us']);
  });

  test('a wrong remembered password without a terminal stops at once', () => {
    const { spawn } = fakeSpawn();
    const { store, log } = fakeStore({ stored: 'old' });
    assert.throws(() => run(['us'], { spawn, store, interactive: false }), /sudo refused the remembered password/);
    assert.deepEqual(log, ['load us', 'forget us']);
  });

  test('none remembered: asked once in a terminal; without one a stop, or a skipped host when allowed', () => {
    const { spawn } = fakeSpawn();
    let f = fakeStore({ typed: [RIGHT] });
    assert.equal(run(['us'], { spawn, store: f.store, interactive: true }).get('us').hasPassword, true);
    assert.deepEqual(f.log, ['load us', 'ask us']);
    f = fakeStore();
    assert.throws(() => run(['us'], { spawn, store: f.store, interactive: false }), /us asks for a sudo password: run this in a terminal once/);
    assert.equal(run(['us'], { spawn, store: fakeStore().store, interactive: false, allowMissing: true }).get('us'), null);
  });

  test('an ssh failure stops before any password is loaded', () => {
    const { spawn } = fakeSpawn();
    const { store, log } = fakeStore({ stored: RIGHT });
    assert.throws(() => run(['down'], { spawn, store }), /down: ssh failed: ssh: connect to host down/);
    assert.deepEqual(log, []);
  });
});

describe('macOS: the password is kept in the Keychain', () => {
  const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

  /**
   * A fake Mac: a terminal that types `typed` in order, and a `security` over `items`. Every call and everything printed
   * is recorded; `quietly` runs something and returns what it printed. `broken`: the Keychain refuses (locked).
   */
  function fakeMac({ typed = [], items = {}, broken = false } = {}) {
    const calls = [];
    const opt = (args, name) => args[args.indexOf(name) + 1];
    const run = (cmd, args, opts) => {
      calls.push({ cmd, args, input: opts.input });
      if (cmd === 'sh') return typed.length ? { status: 0, stdout: typed.shift() } : { status: 3, stdout: '' };
      assert.equal(cmd, '/usr/bin/security');
      assert.deepEqual(opts.stdio, ['pipe', 'pipe', 'pipe'], 'nothing it says is shown');
      assert.ok(opts.timeout > 0 && opts.timeout <= 120_000, 'it can never hang');
      if (broken) return { status: 36, stdout: '', stderr: 'User interaction is not allowed.' };
      const [sub] = args;
      if (sub === '-i') {
        assert.deepEqual(args, ['-i']);
        const m = /^add-generic-password -U -a stronghold-release-sudo -s (\S+) -w ([A-Za-z0-9+/=]+)\n$/.exec(opts.input);
        assert.ok(m, 'one command that needs no quoting');
        items[m[1]] = m[2];
        return { status: 0, stdout: 'security> ' };
      }
      assert.equal(opt(args, '-a'), 'stronghold-release-sudo');
      const name = args.includes('-s') ? opt(args, '-s') : Object.keys(items)[0];
      if (!(name in items)) return { status: 44, stdout: '', stderr: 'The specified item could not be found in the keychain.' };
      if (sub === 'find-generic-password') { assert.equal(args.at(-1), '-w'); return { status: 0, stdout: `${items[name]}\n` }; }
      assert.equal(sub, 'delete-generic-password');
      delete items[name];
      return { status: 0, stdout: `attributes:\n    "svce"<blob>="${name}"\npassword has been deleted.\n` };
    };
    const mac = { platform: 'darwin', run };
    const store = {
      remembers: true, isRemembered: (h) => sudoStore.isRemembered(h, mac), load: (h) => sudoStore.load(h, mac),
      askAndRemember: (h) => sudoStore.askAndRemember(h, mac), forget: (h) => sudoStore.forget(h, mac),
    };
    return { calls, items, store };
  }
  /** @returns what `fn` returned or threw, and all it printed */
  function quietly(fn) {
    const said = [], real = {};
    for (const k of ['log', 'error', 'warn']) { real[k] = console[k]; console[k] = (...a) => said.push(a.join(' ')); }
    try { return { value: fn(), said: said.join('\n') }; } catch (error) { return { error, said: said.join('\n') }; } finally { Object.assign(console, real); }
  }
  const ITEM = 'stronghold-release-sudo-us';

  test('typed once, then found again; never an argument of a program, never printed', () => {
    for (const pw of [RIGHT, ' p\\w $x `y` "z" \' % ', 'pässwörd 密码', '-w', 'x'.repeat(200)]) {
      const m = fakeMac({ typed: [pw] });
      const asked = quietly(() => m.store.askAndRemember('us'));
      assert.equal(asked.value, pw);
      assert.match(asked.said, /the password for us is in your Mac's Keychain: stronghold-release-sudo-us/);
      assert.equal(m.store.isRemembered('us'), true);
      assert.equal(m.items[ITEM], b64(pw));
      const again = quietly(() => m.store.load('us'));
      assert.deepEqual([again.value, again.said], [pw, '']);
      for (const c of m.calls) for (const secret of pw === '-w' ? [b64(pw)] : [pw, b64(pw)]) assert.ok(!c.args.some((a) => a.includes(secret)), `an argument of ${c.cmd}`);
      for (const secret of pw === '-w' ? [b64(pw)] : [pw, b64(pw)]) assert.ok(!asked.said.includes(secret));
      assert.ok(m.calls.some((c) => c.input?.includes(b64(pw))), 'it goes in on stdin');
    }
  });

  test('a wrong one is forgotten and replaced, and the messages say it is remembered', () => {
    const m = fakeMac({ typed: [RIGHT], items: { [ITEM]: b64('old') } });
    const { spawn } = fakeSpawn();
    const said = [];
    const r = quietly(() => sudoRunners([{ host: 'us' }], { spawn, store: m.store, interactive: true, say: (s) => said.push(s) }));
    assert.equal(r.value.get('us').hasPassword, true);
    assert.match(said.join('\n'), /refused the remembered password[\s\S]*using the password just typed \(remembered for next time\)/);
    assert.equal(m.items[ITEM], b64(RIGHT));
    const next = fakeMac({ items: m.items });
    const said2 = [];
    assert.equal(quietly(() => sudoRunners([{ host: 'us' }], { spawn, store: next.store, interactive: false, say: (s) => said2.push(s) })).value.get('us').hasPassword, true);
    assert.match(said2.join('\n'), /using the remembered sudo password/);
  });

  test('--forget-sudo deletes each one and says which', () => {
    const m = fakeMac({ items: { [ITEM]: b64(RIGHT), 'stronghold-release-sudo-eu': b64('x') } });
    assert.deepEqual(m.store.forget(), [`${ITEM} (Keychain)`, 'stronghold-release-sudo-eu (Keychain)']);
    assert.deepEqual([m.items, m.store.forget(), m.store.forget('us')], [{}, [], []]);
    assert.equal(m.store.isRemembered('us'), false);
  });

  test('a Keychain that is locked or missing: asked in the terminal, used for this run only', () => {
    const m = fakeMac({ typed: [RIGHT], broken: true });
    const { spawn } = fakeSpawn();
    const said = [];
    const r = quietly(() => sudoRunners([{ host: 'us' }], { spawn, store: m.store, interactive: true, say: (s) => said.push(s) }));
    assert.equal(r.value.get('us').hasPassword, true);
    assert.match(r.said, /Keychain did not give the password for us[\s\S]*Keychain did not keep the password for us/);
    assert.deepEqual(said, ['[sudo] us: using the password just typed (for this run only, not stored)']);
    const gone = quietly(() => m.store.forget('us'));
    assert.deepEqual([gone.value, /did not delete/.test(gone.said)], [[], true]);
    assert.throws(() => m.store.forget(), /did not delete the password/, '--forget-sudo never claims there was none');
  });

  test('something else under that name is not used, and a bad host name is refused', () => {
    const m = fakeMac({ items: { [ITEM]: 'not base64!' } });
    assert.equal(quietly(() => m.store.load('us')).value, null);
    assert.throws(() => m.store.load('us; rm'), /not an ssh host name/);
    assert.throws(() => m.store.askAndRemember('us\nx'), /not an ssh host name/);
  });

  test('nothing typed stops', () => {
    const m = fakeMac();
    assert.throws(() => m.store.askAndRemember('us'), /no password typed/);
    assert.ok(m.calls.every((c) => c.cmd === 'sh'), 'the Keychain is not touched');
  });
});

describe('Linux: the password is asked on each run, never stored', () => {
  const linux = { platform: 'linux' };
  const hasSh = spawnSync('sh', ['-c', 'exit 0']).status === 0;

  test('nothing is ever loaded or deleted, and no Windows folder is needed', () => {
    assert.equal(sudoStore.load('us', linux), null);
    assert.deepEqual(sudoStore.forget('us', linux), []);
    assert.deepEqual(sudoStore.forget(undefined, linux), []);
  });

  test('it is typed in the terminal and comes back through a pipe, never on a command line', () => {
    let call;
    const run = (cmd, args, opts) => { call = { cmd, args, opts }; return { status: 0, stdout: RIGHT }; };
    assert.equal(sudoStore.askAndRemember('us', { ...linux, run }), RIGHT);
    assert.equal(call.cmd, 'sh');
    assert.deepEqual(call.args.slice(0, 3), ['-c', sudoStore.ASK_SH, 'sh']);
    assert.match(call.args[3], /sudo password for us \(not stored/);
    assert.equal(call.args[4], '/dev/tty');
    assert.deepEqual(call.opts.stdio, ['inherit', 'pipe', 'inherit']);
  });

  test('nothing typed, no terminal, no sh, a bad host name: each stops with its reason', () => {
    const ask = (r, host = 'us') => () => sudoStore.askAndRemember(host, { ...linux, run: () => r });
    assert.throws(ask({ status: 3, stdout: '' }), /no password typed/);
    assert.throws(ask({ status: 4, stdout: '' }), /could not ask .* \(exit 4\)/);
    assert.throws(ask({ status: null, stdout: '', error: new Error('spawn sh ENOENT') }), /could not ask .*ENOENT/);
    assert.throws(ask({ status: 0, stdout: RIGHT }, 'us; rm'), /not an ssh host name/);
  });

  test('the messages never say it is remembered', () => {
    const { spawn } = fakeSpawn();
    const { store } = fakeStore({ typed: [RIGHT] });
    const said = [];
    const m = sudoRunners([{ host: 'us' }], { spawn, store: { ...store, remembers: false }, interactive: true, say: (s) => said.push(s) });
    assert.equal(m.get('us').hasPassword, true);
    assert.deepEqual(said, ['[sudo] us: using the password just typed (for this run only, not stored)']);
    assert.throws(() => sudoRunners([{ host: 'us' }], { ...quiet, spawn, store: { ...fakeStore().store, remembers: false }, interactive: false }), /run this in a terminal to type it$/);
  });

  // ASK_SH under a real sh: a file stands in for the terminal, a shell function for stty (it logs what it was asked)
  test('the prompt script: echo off while typing, restored after, the line printed as typed', { skip: !hasSh && 'no sh here' }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'sp-ask-'));
    const tty = join(dir, 'tty').replaceAll('\\', '/');
    const stty = 'stty() { if [ "$1" = -g ]; then echo SAVED; else echo "stty $1" >&2; fi; }\n';
    const ask = (typed) => {
      writeFileSync(tty, typed);
      const r = spawnSync('sh', ['-c', stty + sudoStore.ASK_SH, 'sh', 'Password: ', tty], { encoding: 'utf8' });
      return { status: r.status, out: r.stdout, err: r.stderr };
    };
    try {
      const odd = ' p\\w $x `y` "z" \' % ';
      const r = ask(`${odd}\nnext line\n`);
      assert.deepEqual([r.status, r.out], [0, odd], 'spaces, backslashes and quotes arrive untouched');
      assert.equal(r.err, 'stty -echo\nPassword: \nstty SAVED\n');
      assert.ok(!r.err.includes(odd), 'the password is not shown');
      const empty = ask('\n');
      assert.deepEqual([empty.status, empty.out], [3, '']);
      assert.match(empty.err, /stty SAVED\n$/, 'restored when nothing is typed');
      rmSync(tty);
      assert.equal(spawnSync('sh', ['-c', stty + sudoStore.ASK_SH, 'sh', 'x', tty], { encoding: 'utf8' }).status !== 0, true, 'no terminal');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('deploy-regions main', () => {
  /** Fake runners that record what each host was sent. */
  const fakeRunners = () => {
    const sent = [];
    const runner = (host) => ({
      host,
      stream: (l) => sent.push(`${host} stream ${l}`),
      capture: (l, o) => { sent.push(`${host} capture ${l}${o?.input ? ' <input>' : ''}`); return { status: 0, stdout: '/tmp/sp-news-abc123.json\n', stderr: '' }; },
    });
    return { sent, runnersFor: (hosts) => new Map(hosts.map((h) => [h.host, runner(h.host)])) };
  };
  const silenced = (fn) => {
    const { log, error } = console;
    console.log = () => {}; console.error = () => {};
    try { return fn(); } finally { console.log = log; console.error = error; }
  };

  test('--forget-sudo deletes the remembered passwords and contacts no server', () => {
    const { store, log } = fakeStore({ stored: RIGHT });
    let used = false;
    const code = silenced(() => main(['--forget-sudo'], { store, runnersFor: () => { used = true; return new Map(); } }));
    assert.equal(code, 0);
    assert.deepEqual(log, ['forget *']);
    assert.equal(used, false);
  });

  test('status goes through each host\'s runner, so a remembered password is used', () => {
    const { sent, runnersFor } = fakeRunners();
    assert.equal(silenced(() => main(['status', '--hosts', 'sg,us'], { runnersFor })), 0);
    assert.deepEqual(sent, [`sg stream ${statusCommand()}`, `us stream ${statusCommand()}`]);
  });

  test('a bad command line contacts no server', () => {
    let used = false;
    assert.equal(silenced(() => main(['nope', '--hosts', 'sg'], { runnersFor: () => { used = true; return new Map(); } })), 1);
    assert.equal(used, false);
  });

  test('runnerIo refuses a host without a runner', () => {
    assert.throws(() => runnerIo(new Map([['us', null]])).ssh('us', 'x'), /us: no ssh runner/);
  });
});
