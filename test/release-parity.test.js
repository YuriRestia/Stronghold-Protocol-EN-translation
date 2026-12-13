// (fork) The release scripts work the same on Windows, Mac and Linux. CI runs this on Windows and Linux; each system's own
// way (tar, the kept password) runs on both with the other systems played by mocks, here and in release.test.js and
// ssh-sudo.test.js.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as regions from '../scripts/deploy-regions.mjs';
import * as sudoStore from '../scripts/release-sudo.mjs';
import { tarCall, unpackCommand } from '../scripts/release.mjs';
import { newsFile, newsDraftFile } from '../scripts/release-news.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS = ['release', 'release-news', 'release-sudo', 'release-art', 'ssh-sudo', 'deploy-regions', 'generations'].map((n) => `scripts/${n}.mjs`);
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

/** Lines around system-specific code in which the other systems' way has to be. */
const NEAR = 15;
const STARTS = String.raw`(?:spawn|spawnSync|exec|execSync|execFile|execFileSync|run)\(\s*['"\`]`;
const ONLY = {
  Windows: [new RegExp(`${STARTS}(?:powershell|pwsh|cmd|notepad|taskkill|reg|explorer|clip)\\b`, 'i'), /['"`][\w-]+\.(?:exe|cmd|bat)['"`]/i, /\b(?:LOCALAPPDATA|APPDATA|USERPROFILE|SystemRoot)\b/, /['"`][A-Za-z]:\\/],
  'Mac and Linux': [new RegExp(`${STARTS}(?:sh|bash|nano|vi|stty|which|sudo)\\b`), /'\/dev\/\w+'/, /\benv\.HOME\b/],
  Mac: [new RegExp(`${STARTS}(?:/usr/bin/security|security|osascript|open|pbcopy|defaults|brew)\\b`), /['"`]\/usr\/bin\/security['"`]/],
  Linux: [new RegExp(`${STARTS}(?:xdg-open|apt|secret-tool)\\b`), /['"`]\/proc\//],
};
const ASKS = /\bplatform\b|\bwin32\b|\bdarwin\b/;

/** The lines of a script with code for one system and nothing for another nearby. @param {string} text */
function oneSystemOnly(text) {
  let inBlock = false;
  const code = text.split(/\r?\n/).map((l) => {
    const t = l.trim();
    if (inBlock || t.startsWith('/*')) { inBlock = !t.includes('*/'); return ''; }
    return t.startsWith('//') || t.startsWith('*') ? '' : l;
  });
  const is = (system, l) => ONLY[system].some((re) => re.test(l));
  return code.flatMap((line, i) => Object.keys(ONLY)
    .filter((system) => is(system, line)
      && !code.slice(Math.max(0, i - NEAR), i + NEAR + 1).some((l) => ASKS.test(l) || Object.keys(ONLY).some((s) => s !== system && is(s, l))))
    .map((system) => `line ${i + 1} (${system} only): ${line.trim()}`));
}

describe('the release scripts on Windows, Mac and Linux', () => {
  test('each one loads here', async () => {
    for (const p of SCRIPTS) await import(pathToFileURL(join(ROOT, p)).href);
  });

  const starts = (root) => {
    for (const args of [['scripts/release.mjs', '--help'], ['scripts/deploy-regions.mjs']]) {
      const r = spawnSync(process.execPath, [join(root, args[0]), ...args.slice(1)], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /^usage: node scripts\//m);
    }
  };
  test('the release and the deploy commands start here', () => starts(ROOT));

  // on a Mac, /tmp and /var are links. Not on Windows: a link to this folder is no place for a cleanup there.
  test('they start through a link to the folder too', { skip: process.platform === 'win32' && 'no links on Windows' }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'sp-link-')), link = join(dir, 'game');
    symlinkSync(ROOT, link);
    try { starts(link); } finally { unlinkSync(link); rmSync(dir, { recursive: true, force: true }); }
  });

  test('no code for one system without the other systems\' way next to it', () => {
    for (const p of SCRIPTS) assert.deepEqual(oneSystemOnly(read(p)), [], `${p}: add the other systems' way, or a process.platform check`);
  });

  test('that check finds what it is for', () => {
    for (const bad of ["spawn('notepad.exe', [f]);", "spawnSync('powershell.exe', []);", 'const d = process.env.LOCALAPPDATA;', "run('sh', ['-c', x]);", "open('/dev/tty');",
      "run('/usr/bin/security', []);", "const S = '/usr/bin/security';", "spawnSync('osascript', []);", "spawnSync('secret-tool', []);"]) {
      assert.ok(oneSystemOnly(bad).length >= 1, bad);
    }
    for (const fine of ["// spawn('notepad.exe')", "const tar = process.platform === 'win32' ? 'tar.exe' : 'tar';", "ssh(h, 'sudo systemctl status x');", "spawn('ssh', [h]);",
      "if (platform === 'darwin') run('/usr/bin/security', []);"]) {
      assert.deepEqual(oneSystemOnly(fine), [], fine);
    }
    assert.equal(oneSystemOnly(`process.platform;\n${'\n'.repeat(NEAR)}spawn('notepad.exe');`).length, 1, 'too far from the platform check');
  });

  test('tar: the same list on each system, and a Mac packs none of its own files', () => {
    const list = ['-cf', '-', '-T', '-'];
    const win = tarCall('win32', { SystemRoot: 'D:\\Windows', A: '1' });
    assert.match(win.cmd, /^D:\\Windows.System32.tar\.exe$/);
    assert.deepEqual([win.args, win.env.COPYFILE_DISABLE], [list, undefined]);
    assert.deepEqual(tarCall('linux', { A: '1' }), { cmd: 'tar', args: list, env: { A: '1' } });
    assert.deepEqual(tarCall('darwin', { A: '1' }), { cmd: 'tar', args: ['--no-xattrs', ...list], env: { A: '1', COPYFILE_DISABLE: '1' } });
  });

  test('the sudo password: kept on Windows and Mac, asked each time on Linux', () => {
    const none = () => ({ status: 44, stdout: '' });
    assert.equal(sudoStore.isRemembered('pretend', { platform: 'win32' }), true);
    assert.equal(sudoStore.isRemembered('pretend', { platform: 'linux' }), false);
    assert.equal(sudoStore.isRemembered('pretend', { platform: 'darwin' }), false, 'not before the Keychain has it');
    assert.equal(sudoStore.load('pretend', { platform: 'linux', run: () => assert.fail('Linux keeps nothing') }), null);
    assert.equal(sudoStore.load('pretend', { platform: 'darwin', run: none }), null);
    assert.equal(sudoStore.remembers, process.platform !== 'linux');
  });

  test('what goes to a server is the same from each: no Windows path, no Windows line end', () => {
    const gen = '20260102-030405-abcd', commit = 'a'.repeat(40);
    const lines = [
      regions.prepareCommand({ gen, commit }), regions.prepareCommand({ gen, commit, noArt: true }), regions.activateCommand(gen), regions.checkCommand(gen),
      regions.sudoCheckCommand(gen), regions.statusCommand(), regions.announceCommand(5, 'hello'), regions.newsUploadCommand(),
      regions.newsCommand('show'), regions.newsCommand('clear'), regions.newsCommand('set', '/tmp/sp-news-abc123.json'),
      unpackCommand('/home/x/sp-release-abc123.tar', ['data/a.json'], '20260102-0304'), newsFile('1.2.3-4'), newsDraftFile('1.2.3-4'),
    ];
    for (const l of lines) {
      assert.doesNotMatch(l, /\r/, l);
      assert.doesNotMatch(l, /(?:^|[\s'"=])[A-Za-z]:[\\/]/, l);
      assert.doesNotMatch(l, /\w\\\w+\\\w/, l);
    }
  });

  test('names in imports have the right capitals: Linux tells them apart, Windows and most Macs do not', () => {
    for (const p of SCRIPTS) {
      for (const [, from] of read(p).matchAll(/(?:from|import\()\s*'(\.[^']+)'/g)) {
        let dir = dirname(join(ROOT, p));
        for (const part of from.split('/')) {
          if (part === '.') continue;
          if (part === '..') { dir = dirname(dir); continue; }
          assert.ok(readdirSync(dir).includes(part), `${p} imports ${from}: no "${part}" with those capitals`);
          dir = join(dir, part);
        }
      }
    }
  });
});
