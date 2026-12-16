// scripts/release-sudo.mjs — (fork) the remembered sudo password of a server that asks for one (the US server), for
// scripts/release.mjs and scripts/deploy-regions.mjs (through scripts/ssh-sudo.mjs).
//
// Linux: nothing is remembered. Each run asks in the terminal with the echo off (ASK_SH), and the password stays in this
// process's memory until the run ends.
//
// macOS: asked the same way once, then kept in the login Keychain (item stronghold-release-sudo-<host>), through
// /usr/bin/security. The password goes to `security -i` on stdin and comes back on stdout: it is never an argument of a
// process, which any user of the Mac could read. What is kept is the base64 of the password, because security prints a
// password with other characters in another form, and it is read back at once: a Keychain that did not keep it (locked,
// missing) is only a note, and the password is used for this run. As on Windows, programs running as you can read it.
//
// Windows, where: %LOCALAPPDATA%\Stronghold-Protocol\release\sudo-<host>.dpapi, encrypted with Windows DPAPI for the current
// Windows user (PowerShell ConvertFrom-SecureString). Only this Windows account on this PC can decrypt it: another
// account, another PC, or a copy of the file (a backup, a synced folder, the repo) cannot. It does not protect against
// programs running as you on this PC: those can decrypt it the way this script does.
//
// The password is typed into PowerShell's own hidden prompt (Read-Host -AsSecureString), never echoed, never on a
// command line, never in the repo or a log. To use it, it is decrypted into memory and written to `sudo -S` on the
// server through ssh's stdin. `--forget-sudo` (release.mjs or deploy-regions.mjs) deletes the file. The server's
// sudoers stay as they are.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const HOST_RE = /^[A-Za-z0-9._@-]+$/;
const MAX_BLOB = 64 * 1024;

export function storeDir(env = process.env) {
  const base = env.LOCALAPPDATA || (env.USERPROFILE && join(env.USERPROFILE, 'AppData', 'Local'));
  if (!base) throw new Error('no %LOCALAPPDATA%: the remembered sudo password needs Windows');
  return join(base, 'Stronghold-Protocol', 'release');
}

/** @param {string} host */
export function storeFile(host, env = process.env) {
  if (!HOST_RE.test(host)) throw new Error(`not an ssh host name: ${host}`);
  return join(storeDir(env), `sudo-${host}.dpapi`);
}

/** Can this computer remember a typed password? Windows (DPAPI) and macOS (the Keychain); on Linux each run asks. */
export const remembers = process.platform === 'win32' || process.platform === 'darwin';

/** macOS: the hosts whose password is in the Keychain as far as this run knows. */
const inKeychain = new Set();

/** Is the password of `host` remembered now? A Mac's Keychain may have refused it. @param {string} host @param {{ platform?: string }} [o] */
export const isRemembered = (host, { platform = process.platform } = {}) => platform === 'win32' || (platform === 'darwin' && inKeychain.has(host));

// ---- macOS: the Keychain ----

const SECURITY = '/usr/bin/security';
const ACCOUNT = 'stronghold-release-sudo';
const NOT_FOUND = 44; // security's exit code for "no such item"
/** Long enough to answer the Keychain's own unlock window. */
const KEYCHAIN_MS = 120_000;

function item(host) {
  if (!HOST_RE.test(host)) throw new Error(`not an ssh host name: ${host}`);
  return `${ACCOUNT}-${host}`;
}

const security = (run, args, input = '') => run(SECURITY, args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'], timeout: KEYCHAIN_MS, maxBuffer: MAX_BLOB });

/** @returns {{ pw?: string, status: number | null }} */
function readKeychain(host, run) {
  const r = security(run, ['find-generic-password', '-a', ACCOUNT, '-s', item(host), '-w']);
  const text = String(r.stdout || '').trim();
  if (r.status !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return { status: r.status };
  return { status: 0, pw: Buffer.from(text, 'base64').toString('utf8') };
}

/** Keep the password, and read it back. @returns {boolean} kept? */
function writeKeychain(host, pw, run) {
  inKeychain.delete(host);
  security(run, ['-i'], `add-generic-password -U -a ${ACCOUNT} -s ${item(host)} -w ${Buffer.from(pw, 'utf8').toString('base64')}\n`);
  if (readKeychain(host, run).pw !== pw) return false;
  inKeychain.add(host);
  return true;
}

/** Delete one item; null when there is none. @param {string[]} which */
function deleteFromKeychain(which, run) {
  const r = security(run, ['delete-generic-password', '-a', ACCOUNT, ...which]);
  if (r.status === NOT_FOUND) return null;
  if (r.status !== 0) throw new Error(`your Mac's Keychain did not delete the password (locked?); delete ${ACCOUNT}-… in the Keychain Access app`);
  return `${/"svce"<blob>="([^"]+)"/.exec(String(r.stdout || ''))?.[1] || 'the password'} (Keychain)`;
}

/**
 * Linux / macOS: ask on the terminal `$2` with the prompt `$1` and the echo off, and print the typed line to stdout
 * (the pipe this process reads; `printf` is the shell's own, so the password is never a process argument). The terminal
 * is restored however it ends. Exit 3: nothing typed; 4: no terminal.
 */
export const ASK_SH = `
exec 3<"$2" || exit 4
saved=$(stty -g <&3) || exit 4
trap 'stty "$saved" <&3' EXIT
trap 'exit 130' INT TERM HUP
stty -echo <&3 || exit 4
printf '%s' "$1" >&2
IFS= read -r pw <&3
printf '\\n' >&2
[ -n "$pw" ] || exit 3
printf '%s' "$pw"
`;

/** Ask for the password in the terminal; nothing is stored. @param {string} host @param {typeof spawnSync} run @param {string} note */
function askOnTerminal(host, run, note) {
  if (!HOST_RE.test(host)) throw new Error(`not an ssh host name: ${host}`);
  const r = run('sh', ['-c', ASK_SH, 'sh', `sudo password for ${host} (${note}): `, '/dev/tty'],
    { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'], maxBuffer: MAX_BLOB });
  if (r.status === 3) throw new Error('no password typed');
  if (r.status !== 0) throw new Error(`could not ask for the sudo password in this terminal (${r.error?.message || `exit ${r.status}`})`);
  return String(r.stdout);
}

const ps = (script, opts = {}) => spawnSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8', windowsHide: false, maxBuffer: MAX_BLOB, ...opts });

/**
 * Ask for the password in PowerShell's hidden prompt and store it encrypted (macOS: ask in the terminal, keep it in the
 * Keychain; Linux: ask in the terminal, store nothing). Returns the plain text (memory only).
 * @param {string} host @param {{ platform?: string, run?: typeof spawnSync }} [o] swapped in tests
 */
export function askAndRemember(host, { platform = process.platform, run = spawnSync } = {}) {
  if (platform === 'darwin') {
    const pw = askOnTerminal(host, run, "typed once, kept in your Mac's Keychain");
    console.log(writeKeychain(host, pw, run) ? `[sudo] the password for ${host} is in your Mac's Keychain: ${item(host)}`
      : `[sudo] your Mac's Keychain did not keep the password for ${host} (locked?): it is used for this run only`);
    return pw;
  }
  if (platform !== 'win32') return askOnTerminal(host, run, 'not stored; each run asks');
  const file = storeFile(host);
  // the prompt goes to the console, the encrypted text to stdout; the plain password never leaves PowerShell here
  const r = ps(`$s = Read-Host -AsSecureString -Prompt 'sudo password for ${host} (typed once, stored encrypted for your Windows user)'; if ($s.Length -eq 0) { exit 3 }; ConvertFrom-SecureString $s`,
    { stdio: ['inherit', 'pipe', 'inherit'] });
  if (r.status === 3) throw new Error('no password typed');
  const blob = String(r.stdout || '').trim();
  if (r.status !== 0 || !/^[0-9a-f]+$/i.test(blob)) throw new Error(`PowerShell could not encrypt the password (exit ${r.status})`);
  if (blob.length > MAX_BLOB) throw new Error(`the encrypted password is over ${MAX_BLOB} bytes; nothing was stored`);
  mkdirSync(storeDir(), { recursive: true });
  writeFileSync(file, blob, { mode: 0o600 });
  console.log(`[sudo] the password for ${host} is stored encrypted for your Windows user: ${file}`);
  return load(host);
}

/**
 * The stored password in plain text (memory only), or null when none is stored (Linux: never one; macOS: also when the
 * Keychain cannot be read, so it is asked for).
 * @param {string} host @param {{ platform?: string, run?: typeof spawnSync }} [o]
 */
export function load(host, { platform = process.platform, run = spawnSync } = {}) {
  if (platform === 'darwin') {
    const { pw, status } = readKeychain(host, run);
    if (pw !== undefined) { inKeychain.add(host); return pw; }
    if (status !== NOT_FOUND) console.log(`[sudo] your Mac's Keychain did not give the password for ${host} (locked?)`);
    return null;
  }
  if (platform !== 'win32') return null;
  const file = storeFile(host);
  if (!existsSync(file)) return null;
  const blob = readFileSync(file, 'utf8').trim();
  if (blob.length > MAX_BLOB || !/^[0-9a-f]+$/i.test(blob)) throw new Error(`${file} is not a stored password; delete it with --forget-sudo`);
  // the encrypted text goes in through stdin, the plain text comes back through stdout: neither is on a command line
  const r = ps('$b = [Console]::In.ReadToEnd().Trim(); $s = ConvertTo-SecureString $b; '
    + '$p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); '
    + 'try { [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p) }',
  { input: blob, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  if (r.status !== 0) throw new Error(`the stored password for ${host} cannot be decrypted (another Windows user or PC?); delete it with --forget-sudo`);
  return r.stdout;
}

/**
 * Delete the stored password of `host`, or of every host. Returns what was deleted: files, or Keychain items (Linux:
 * none to delete). A Keychain that cannot be changed is an error when every host is forgotten (--forget-sudo), else a
 * note: the password is asked for again, and the new one replaces it.
 * @param {string} [host] @param {{ platform?: string, run?: typeof spawnSync }} [o]
 */
export function forget(host, { platform = process.platform, run = spawnSync } = {}) {
  if (platform === 'darwin') {
    if (!host) inKeychain.clear(); else inKeychain.delete(host);
    if (host) {
      try { const one = deleteFromKeychain(['-s', item(host)], run); return one ? [one] : []; } catch (e) { console.log(`[sudo] ${e.message}`); return []; }
    }
    const gone = [];
    for (let one; gone.length < 50 && (one = deleteFromKeychain([], run)); ) gone.push(one);
    return gone;
  }
  if (platform !== 'win32') return [];
  if (host) { const f = storeFile(host); if (!existsSync(f)) return []; unlinkSync(f); return [f]; }
  let dir;
  try { dir = storeDir(); } catch { return []; }
  if (!existsSync(dir)) return [];
  const gone = [];
  for (const n of readdirSync(dir)) if (/^sudo-[A-Za-z0-9._@-]+\.dpapi$/.test(n)) { unlinkSync(join(dir, n)); gone.push(join(dir, n)); }
  return gone;
}
