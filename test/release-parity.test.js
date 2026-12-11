// (fork) The release scripts work the same on Windows and Linux. CI runs this on both. What each system does its own way
// (the editor, the sudo password prompt) has its tests in release.test.js and ssh-sudo.test.js.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as regions from '../scripts/deploy-regions.mjs';
import { unpackCommand } from '../scripts/release.mjs';
import { newsFile, newsDraftFile } from '../scripts/release-news.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS = ['release', 'release-news', 'release-sudo', 'release-art', 'ssh-sudo', 'deploy-regions', 'generations'].map((n) => `scripts/${n}.mjs`);
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

/** Lines around system-specific code in which the other system's way has to be. */
const NEAR = 15;
const STARTS = String.raw`(?:spawn|spawnSync|exec|execSync|execFile|execFileSync|run)\(\s*['"\`]`;
const ONLY = {
  Windows: [new RegExp(`${STARTS}(?:powershell|pwsh|cmd|notepad|taskkill|reg|explorer|clip)\\b`, 'i'), /['"`][\w-]+\.(?:exe|cmd|bat)['"`]/i, /\b(?:LOCALAPPDATA|APPDATA|USERPROFILE|SystemRoot)\b/, /['"`][A-Za-z]:\\/],
  Linux: [new RegExp(`${STARTS}(?:sh|bash|nano|vi|stty|which|xdg-open|sudo)\\b`), /'\/dev\/\w+'/, /\benv\.HOME\b/],
};
const ASKS = /\bplatform\b|\bwin32\b/;

/** The lines of a script with code for one system and nothing for the other nearby. @param {string} text */
function oneSystemOnly(text) {
  let inBlock = false;
  const code = text.split(/\r?\n/).map((l) => {
    const t = l.trim();
    if (inBlock || t.startsWith('/*')) { inBlock = !t.includes('*/'); return ''; }
    return t.startsWith('//') || t.startsWith('*') ? '' : l;
  });
  return code.flatMap((line, i) => Object.entries(ONLY)
    .filter(([system, res]) => res.some((re) => re.test(line))
      && !code.slice(Math.max(0, i - NEAR), i + NEAR + 1).some((l) => ASKS.test(l) || ONLY[system === 'Windows' ? 'Linux' : 'Windows'].some((re) => re.test(l))))
    .map(([system]) => `line ${i + 1} (${system} only): ${line.trim()}`));
}

describe('the release scripts on Windows and Linux', () => {
  test('each one loads here', async () => {
    for (const p of SCRIPTS) await import(pathToFileURL(join(ROOT, p)).href);
  });

  test('the release and the deploy commands start here', () => {
    for (const args of [['scripts/release.mjs', '--help'], ['scripts/deploy-regions.mjs']]) {
      const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', windowsHide: true });
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /^usage: node scripts\//m);
    }
  });

  test('no code for one system without the other system\'s way next to it', () => {
    for (const p of SCRIPTS) assert.deepEqual(oneSystemOnly(read(p)), [], `${p}: add the other system's way, or a process.platform check`);
  });

  test('that check finds what it is for', () => {
    for (const bad of ["spawn('notepad.exe', [f]);", "spawnSync('powershell.exe', []);", 'const d = process.env.LOCALAPPDATA;', "run('sh', ['-c', x]);", "open('/dev/tty');"]) {
      assert.equal(oneSystemOnly(bad).length, 1, bad);
    }
    for (const fine of ["// spawn('notepad.exe')", "const tar = process.platform === 'win32' ? 'tar.exe' : 'tar';", "ssh(h, 'sudo systemctl status x');", "spawn('ssh', [h]);"]) {
      assert.deepEqual(oneSystemOnly(fine), [], fine);
    }
    assert.equal(oneSystemOnly(`process.platform;\n${'\n'.repeat(NEAR)}spawn('notepad.exe');`).length, 1, 'too far from the platform check');
  });

  test('what goes to a server is the same from both: no Windows path, no Windows line end', () => {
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

  test('names in imports have the right capitals: Linux tells them apart, Windows does not', () => {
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
