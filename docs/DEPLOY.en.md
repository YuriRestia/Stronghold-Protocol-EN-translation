# Deployment guide

> English translation of [DEPLOY.md](DEPLOY.md). The Chinese original is the authoritative version.

Goal: run a long-lived server on a small Windows home PC so friends can play over the LAN or the internet. macOS / Linux / Docker come later.
All commands run in the project root. When something goes wrong, run `node tools/doctor.mjs` first (read-only diagnostics).

## 0. Resource requirements

| Item | Notes |
|---|---|
| Server CPU | Battles are simulated in each player's browser (DESIGN §14); the server handles rounds, the economy and validation; the figure measured in the original mode, without P2P, is: **about 1 ms of CPU per room per battle round**. P2P relay adds state-signing overhead and keeps the watchdog's WebSocket re-send, so downstream traffic cannot be estimated as one copy for four players. The battlefields of AI teammates / disconnected players are simulated by the server: at the start of a battle, 3 AI battlefields take about 0.2–0.5 s of CPU on a dev machine, and possibly several seconds on a mini PC (run in 8 ms slices, so other rooms don't stall). `SP_VERIFY=all` re-simulates every human battlefield and noticeably increases CPU; on a mini PC keep it at `off` or `sample`. The bots' trial runs of their placements also cost CPU; in an original-rules room you can set `SP_BOT_REHEARSAL=host` to let the room host's browser compute them instead (see below). |
| Server memory | About 100 MB idle, plus a few MB per running match. |
| Network | In a 4-player match the server sends about 0.25 MB per round (measured, DESIGN §14). On first entering the game the browser downloads the images / Spine models / audio it needs from the host (loaded on demand, browser-cached afterwards); over a low-bandwidth internet tunnel the first time will be slower. |
| Disk | About 720 MB of assets (`public/assets`, including the Operator voices: about 65 MB Chinese, 85 MB Japanese, 71 MB English, 80 MB Korean and 18 MB native-language) + about 125 MB of dependencies (`node_modules`; the bundles carry only the runtime dependencies, about 65 MB); the optional local extraction adds about 40 MB (`.venv-extract`) + about 330 MB (textures, each battlefield's official scene and the official battle effects; see section 6). The full bundle is about 1.16 GB unzipped. |
| Player devices | A modern browser with WebGL (latest Chrome / Edge / Firefox / Safari), on PC, phone or tablet (landscape). Older devices can lower the graphics quality in Settings or open `/?board=2d`. |

Rooms and matches exist only in memory; there is no database and no match save files. Restarting the server ends running matches (including a Solo Simulation you could otherwise have returned to within 24 hours after a disconnect). Plugins you installed or made yourself, `plugins/config.json` and the studio key are stored on disk; back up `plugins/` as needed.

## 1. Windows mini PC: step by step

### 1.1 Install and first start

1. Install Node.js 22 LTS and Git (in PowerShell or "Terminal"; Git is not needed when using the bundles below):
   ```powershell
   winget install OpenJS.NodeJS.LTS
   winget install Git.Git
   ```
   After installing, **close and reopen** the terminal; `node -v` should show v22 or later (winget's LTS is currently v24.x, which also works). Without winget, download the installers from <https://nodejs.org/en/download> and <https://git-scm.com/download/win>.
2. Download — pick one of three. Put it in a fixed, short directory that is **not synced by OneDrive**, e.g. `C:\Stronghold-Protocol`:
   - **Full bundle (recommended)**: download the latest version's `Stronghold-Protocol-v<version>.zip` from the repository's [Releases](https://github.com/sganggs/Stronghold-Protocol/releases) page (about 800 MB, about 1.16 GB unzipped; it already contains the runtime dependencies, front-end libraries and all assets, including the Chinese, Japanese, English, Korean and native-language Operator voices and local-client assets such as the official 3D board, each battlefield's official scene and the official battle effects), unzip it and put the `Stronghold-Protocol` folder inside at the location above. No Git needed, and the first start doesn't download assets again. The assets are copyright of Hypergryph / Yostar and for non-commercial use only; see [NOTICE.en.md](../NOTICE.en.md).
   - **Lite bundle**: `Stronghold-Protocol-v<version>-lite.zip` on the same page (about 25 MB). The code, runtime dependencies and front-end libraries are the same as in the full bundle, but without assets: the art, Spine models, audio (including all Operator voices), fonts, emotes and "How to Play" tutorial images are downloaded by setup from public mirrors on first start (about 720 MB, with progress, resumable if interrupted; for the mirror settings see "Mirror downloads in mainland China" below). Local-client assets such as the official 3D board have to be extracted with a local client, or copied from the full bundle of the same version (section 6). Useful when downloading large files is inconvenient, or to start with a small download; place it the same way as the full bundle.
   - **Source**:
     ```powershell
     git clone https://github.com/sganggs/Stronghold-Protocol.git C:\Stronghold-Protocol
     ```
3. Double-click `C:\Stronghold-Protocol\scripts\start-windows.bat`. The first time it will: install dependencies (`npm ci`; included in the bundles, skipped) → copy the front-end libraries (included in the bundles, skipped) → download about 550 MB of assets (included in the full bundle, skipped; the lite bundle and the source download them at this step, with progress, resuming if interrupted and started again) → if it detects a local Arknights client, ask whether to extract the official textures (can be skipped) → start the server and open the browser.
4. The window prints addresses friends can use, e.g. `http://192.168.1.23:3000`. Open it on another device to confirm you can get in. Closing the window stops the server.

Equivalent manual commands: `npm ci`, `node tools/setup.mjs`, `npm start`.

**Official data tables needed by plugins (0.3.1):** neither the full nor the lite bundle ships the official excel cache. Only when a Forge import has to derive official Operators outside the roster, or setup (including the missing-items check at start and before an update) finds an installed plugin that references such Operators, does it fill in `character_table.json`, `skill_table.json`, `range_table.json`, `uniequip_table.json`, `battle_equip_table.json` and `activity_table.json` under `.cache/gamedata/excel/` (about 50 MB, an uncompressed estimate; the log lists the tables missing this time, their size and the reason).
The source is the same as for the voice tables: the zh_CN official data mirror of Kengxxiao/ArknightsGameData, raw source → jsDelivr, using the source and proxy options below.
Tables already present are not downloaded again; only `--refresh-index` fetches them again. They are written atomically only after the JSON, table structure and size checks pass.
`--check` and `--no-assets` do not download these tables; the new `--offline` / `--no-network` is equivalent to a read-only `--check`, and the whole setup stays offline.
A failed or declined download does not block setup / the import: the import report still lists the skipped Operators and the reason, and art / effect discovery with missing tables keeps its old fallback.
Downloading the tables does not mean agreeing to extract art; client asset extraction is still a separate choice, as in section 6. The lobby, matches and the game client never fetch these tables.
Rules and limits are in [§34.33](history/0.3.1.md#3433-official-tables-for-plugin-operators-outside-the-roster-downloaded-when-needed) (maintainer decision, 2026-10-17).

#### Mirror downloads in mainland China

By default setup uses "raw GitHub source → jsDelivr"; it does not look up your public IP and does not contact gh-proxy.com. When a GitHub download fails it tells you how to turn on the mirror by hand; it only adds the hint and never switches to a third-party proxy by itself.

The mirror works by putting `https://gh-proxy.com/` in front of the full GitHub URL, for example:

```text
https://gh-proxy.com/https://raw.githubusercontent.com/OWNER/REPO/BRANCH/file.png
```

Once turned on by hand, the order is "prefix mirror → raw source → jsDelivr". Indexes, images, Spine, audio and fonts all follow this rule (the audio voice branch skips jsDelivr). The mirror is a third-party proxy; for now only the format and size are checked, with no content hash check, so decide for yourself whether to trust and enable it. npm / pip dependencies don't use the GitHub prefix.

```powershell
node tools/setup.mjs --asset-source=mirror  # prefer the mirror, set by hand
node tools/setup.mjs --asset-source=direct  # default: raw source and jsDelivr only, no prefix proxy
$env:SP_ASSET_SOURCE = 'mirror'             # or turn it on explicitly with the environment variable
```

`node tools/fetch-assets.mjs` supports `--asset-source=direct|mirror` too. The command line takes precedence over `SP_ASSET_SOURCE`. The default mirror prefix is `https://gh-proxy.com/`; `SP_GITHUB_PROXY` sets another HTTPS prefix, and setting only the prefix does not turn the mirror on. Setting `SP_GITHUB_PROXY` to an empty string (or only spaces) disables the prefix proxy completely, even in `mirror` mode; leaving the variable unset is different from setting it empty, since unset uses the default prefix. Some versions of Windows PowerShell treat an empty value as deleting the variable: set `$env:SP_GITHUB_PROXY = ' '` or use `--asset-source=direct` to disable it explicitly. The prefix is only applied to GitHub download URLs, and never added twice.

Each URL is tried only once through the mirror, with an 8-second timeout for the response headers and a separate idle timeout for the body; on failure the raw source is tried. 3 network errors, HTTP errors or invalid contents in a row turn the mirror off for the rest of the run, a state the following indexes, assets and fonts share; mirror requests in flight are aborted and fall back too. A success resets the failure count; 404 / 410 means the resource doesn't exist and does not trip the breaker. Running the script again retries a mirror turned on by hand. The raw source's retries, skipping of existing files and 0.1.1's manifest-shrink protection are unchanged.

Supplementary Spine textures derived from the earlier download records also choose their source by the current setting, so after disabling the mirror they don't keep the old proxy URL.

### 1.2 Firewall

- On first start Windows shows a "Windows Security Alert": tick **Private networks** and click "Allow access".
- If there was no prompt or you clicked the wrong thing, add the rule from an **administrator** PowerShell (the start-on-boot script below also adds it automatically):
  ```powershell
  netsh advfirewall firewall add rule name="Stronghold Protocol" dir=in action=allow protocol=TCP localport=3000 profile=private,domain
  ```
- If your home network is a "Public network", Windows blocks incoming connections. Change it to private (administrator PowerShell; find the adapter name with `Get-NetConnectionProfile`):
  ```powershell
  Set-NetConnectionProfile -InterfaceAlias "Ethernet" -NetworkCategory Private
  ```
- `node tools/doctor.mjs` shows whether the rule exists, the type of each network, and the addresses friends can use.

### 1.3 Fixed LAN IP (recommended)

If the host's IP changes, the address your friends bookmarked stops working. The recommended fix is to bind the mini PC's MAC address to a fixed IP (e.g. `192.168.1.50`) under "DHCP static allocation / address reservation" in the **router** admin page. You can also set it by hand in Windows under "Settings → Network & Internet → Properties → IP assignment → Edit" (IP, subnet mask, gateway and DNS must match the router, and must not clash with other devices).

### 1.4 Run automatically in the background on boot

First close the `start-windows.bat` window (otherwise the port clashes), then run in the project directory (it requests administrator rights automatically):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-service-windows.ps1
```

It will: run `tools/setup.mjs` once → write the settings to `scripts\service.env.cmd` (node.exe path, port, etc.) → register the scheduled task **StrongholdProtocol** (runs `scripts\run-server.cmd` as SYSTEM 20 seconds after boot, no login needed; restarts automatically 5 seconds after the server exits) → add the firewall rule → start immediately and show the status. Logs are in `logs\server.log` (rotated automatically above 10 MB).

| Need | Command (all appended after `powershell -ExecutionPolicy Bypass -File scripts\install-service-windows.ps1`) |
|---|---|
| Change port / other settings | `-Port 8080`, `-Verify sample`, `-Combat server`, `-BindHost 127.0.0.1` (for use behind a reverse proxy only) |
| Also allow public networks | `-AllowPublicNetwork` (usually not needed; may be needed when the Tailscale adapter is detected as a public network) |
| Show status and recent logs | `-Status` |
| Restart (after updating the code) | `-Restart` |
| Stop | `-Stop` (still starts automatically on next boot) |
| Uninstall | `-Uninstall` (removes the scheduled task, the firewall rule and `service.env.cmd`) |

Also disable sleep, or the mini PC will sleep when idle: `powercfg /change standby-timeout-ac 0`.

<details>
<summary>Alternative: register a real Windows service with NSSM</summary>

```powershell
winget install NSSM.NSSM            # or download from https://nssm.cc
nssm install StrongholdProtocol "C:\Program Files\nodejs\node.exe" server\index.js
nssm set StrongholdProtocol AppDirectory C:\Stronghold-Protocol
nssm set StrongholdProtocol AppEnvironmentExtra PORT=3000 HOST=::
nssm set StrongholdProtocol AppStdout C:\Stronghold-Protocol\logs\server.log
nssm set StrongholdProtocol AppStderr C:\Stronghold-Protocol\logs\server.log
nssm start StrongholdProtocol
```

The firewall rule still has to be added by hand as in 1.2. Use only one of the two approaches.
</details>

### 1.5 Updating

```powershell
cd C:\Stronghold-Protocol
powershell -ExecutionPolicy Bypass -File scripts\install-service-windows.ps1 -Stop   # if start-on-boot is installed
git checkout -- data/assets.json    # the asset manifest is regenerated by setup; restore it first to avoid git pull conflicts
git pull
npm ci
node tools/setup.mjs                # download any newly added assets (existing files are skipped)
powershell -ExecutionPolicy Bypass -File scripts\install-service-windows.ps1 -Restart
```

Without start-on-boot, replace the last step with double-clicking `start-windows.bat` again.

#### Installed from a bundle: the update bundle

From 0.2.1 on, besides the full and lite bundles, every version in Releases has an update bundle `Stronghold-Protocol-v<version>-update.zip`: it contains only the files changed since the earlier versions listed in its notes (program, data, runtime dependencies, and changed assets), usually only a few MB. It upgrades a folder installed from a 0.2.0-or-later full or lite bundle (the versions it applies to are listed in the Releases notes); for a fresh install, 0.1.x or GitHub's "Download ZIP" source archive use the full or lite bundle, and a `git clone` uses the `git pull` above.

```powershell
cd C:\Stronghold-Protocol
powershell -ExecutionPolicy Bypass -File scripts\install-service-windows.ps1 -Stop   # with start-on-boot; otherwise close the server window
Expand-Archive -Force <download folder>\Stronghold-Protocol-v<version>-update.zip C:\       # extract into the install folder's parent, merging into C:\Stronghold-Protocol and overwriting files with the same name
powershell -ExecutionPolicy Bypass -File scripts\install-service-windows.ps1 -Restart
```

Without start-on-boot, replace the last step with double-clicking `start-windows.bat`. You can also open the zip in Explorer, copy the entire contents of its `Stronghold-Protocol` folder into the install folder, and choose "Replace the files in the destination". macOS / Linux: after stopping the server run `unzip -o Stronghold-Protocol-v<version>-update.zip -d <the install folder's parent>` (the install folder is named `Stronghold-Protocol`); don't drag and drop in Finder, which replaces the whole folder of the same name.

On start (double-click, `npm start`, the start-on-boot scheduled task, NSSM / systemd alike) the server first finishes the update: it checks every program file against `MANIFEST.json` (code, data, runtime dependencies, front-end libraries and documentation; assets belong to setup and are not included), deletes the old files listed in `UPDATE.json` that the new version no longer uses (only files whose content is exactly as the old version shipped them: files you changed, content packs you installed, `logs` and `.cache` are never touched), renames `UPDATE.json` to `.update-applied.json`, and then starts as usual, with a line "updated to v<version>" in the log.

- **The folder is not the version the update bundle is for** (e.g. 0.1.x, only partly extracted, program files modified): the server **does not start**, says "this update bundle can only be applied over a bundle install of v0.2.0 … (N files differ from v<version> or are missing)" and names a few of the files (with start-on-boot, they are in the log `-Status` shows). Running old and new files mixed together easily causes errors that look like game bugs, so it would rather not start. Download the full bundle and reinstall, or extract the whole update bundle again and start (`UPDATE.json` is still there and is checked again; nothing is deleted before that).
- Only files in the documentation, `scripts\` or `tools\` differ: it starts as usual and lists those files in the log. A damaged `UPDATE.json`: skipped with a notice, and it starts with the existing files.
- **Lite-bundle installs work too**: the program part is exactly the same as the full bundle's; the update bundle carries the assets that changed in the full bundle, and setup fills in the rest. If the update bundle brings a new local-client asset manifest (`data/local-assets.json`) and this machine doesn't have the matching assets, the start tells you: copy `public/assets/local/` from the full bundle of the same version (section 6), or run `node tools/setup.mjs --local` to extract them, or just delete `data/local-assets.json` if you don't need them.
- The update bundle does not go online and does not update itself; like the full bundle you download it from Releases by hand. The "File check MANIFEST.json" line of `npm run doctor` shows at any time whether every program file matches this version (a source checkout has no such file and is not checked).

You can also do without the update bundle: stop the server, unzip the new version's bundle into a new directory and start from there (the full bundle includes the assets; if start-on-boot is installed, run `install-service-windows.ps1` once more from the new directory). With the lite bundle or GitHub's "Download ZIP" source archive: after unzipping the new version, copy `public\assets`, `public\fonts`, `.cache` and `data\local-assets.json` (if present) over from the old directory to avoid re-downloading (setup only downloads the newly added assets).

### 1.6 Planned maintenance (before an update)

Updating needs a restart, and a restart ends the matches in progress. `scripts/maintenance.mjs` (also `npm run maintenance -- …`) warns the players, stops new matches and stops the server once the matches are over. It never updates or starts anything itself.

**Started by hand from source:** the one line in the README (section "Updating a running server") does everything:
`npm run maintenance -- --close --stop-when-idle --back-in 20 --wait && git checkout -- data/assets.json && git pull && npm ci && scripts/start.sh`.

**The options** (they combine, and each run adds to what is already set):

```powershell
node scripts/maintenance.mjs --status            # live matches, rooms and players, and the maintenance in force (--json for scripts)
node scripts/maintenance.mjs --in 15             # every player sees a countdown at the top: "Server maintenance in 14:59"
node scripts/maintenance.mjs --at 21:30          # or a clock time (this machine's time; tomorrow if it has passed)
node scripts/maintenance.mjs --close             # no new simulations from now on; matches in progress play on (--open undoes)
node scripts/maintenance.mjs --stop-when-idle    # stop the server as soon as no match is live, once (--keep-running undoes)
node scripts/maintenance.mjs --back-in 20        # the downtime players are told to expect (or --back-at 21:45)
node scripts/maintenance.mjs --message "Update 0.2.3"   # a line of text in the players' bar (--message "" removes it)
node scripts/maintenance.mjs --wait              # wait until the server has stopped (needs --stop-when-idle)
node scripts/maintenance.mjs --cancel            # remove all of it; the bar disappears
```

- **Players** see a bar at the top of every screen: the countdown, "restarting once the current matches end", "no new simulations", the expected downtime and your message. Starting a simulation (including matchmaking and Find Teammates) is refused with an explanation. Matches in progress are never interrupted, and the countdown reaching 0 does nothing by itself. When the server stops, players see "Server restarting, back around 21:45" while their page waits to reconnect; it reconnects by itself once the server is back.
- **Ctrl+C** in the server's window is a normal, clean stop. While matches are running it asks first (press it again within 10 s to stop anyway); a stop from a service manager (SIGTERM) is never delayed.
- **Use `--close --stop-when-idle`** rather than watching `--status` and stopping the server by hand: a match can start between your check and your Ctrl+C, while the server checks and stops in one step. Without `--close`, new matches keep the server running.
- **Starting again** is up to whatever runs the server: started by hand, start it again (or use the README line, which does); the start-on-boot task and NSSM restart it; systemd with `Restart=always` restarts it, but **`Restart=on-failure` does not**, because the idle stop exits with code 0. A service restarts the **old** version unless you update it first: with a service, update its files and then restart it (section 1.5, `install-service-windows.ps1 -Restart`), and don't use the README line, which starts a second server.
- **Announcements:** `scripts/announce.mjs` stays for a one-off message; for a planned restart use this script.
- The setting is one-shot: the server removes `logs/maintenance.json` when it stops, and ignores (and removes) a file written while it was not running. On a VPS run the script as the service user (`sudo -u stronghold node scripts/maintenance.mjs …`).

**For scripts and your own tooling.** These are stable (changed only with care, and noted in the CHANGELOG):
- `logs/maintenance.json`: `{ "createdAt": ms, "at": ms|null, "closed": bool, "stopWhenIdle": bool, "backIn": minutes|null, "backAt": ms|null, "message": string|null }`. Writing it yourself works the same as running the script; the server reads it within about 2 seconds and only if `createdAt` is after its own start.
- `GET /healthz`: `matches`, `rooms`, `humans`, `uptimeSec`, and `maintenance` (the fields above without `createdAt`, or `null`).
- `node scripts/maintenance.mjs --status --json`: `{ "file": …, "server": <the /healthz body> | null }`.
- `--wait` exit codes: `0` stopped, `1` no server answering (nothing changed), `3` the server was started again meanwhile (a service manager; don't continue), `130` interrupted (the maintenance stays set).
- The server exits with code 0 after an idle stop.

The script's normal text output and the wording of the players' bar are for people and may change. Our tools never run `git pull` or touch your service setup; to build on them, start from `server/maintenance.js` (the server side), `public/js/ui/maintenance.js` (the bar) and `docs/design/network.md` (the `sys.maintenance` message).

### 1.7 Live update news (hosted servers, fork)

The lobby's "Update" banner can change without a new release. A news file holds every language; the servers send it to every player, and players who are online see it within about 10 seconds, without a reload.

```bash
node scripts/deploy-regions.mjs news --hosts spa,usspa news.json   # from your PC: every server
node scripts/deploy-regions.mjs news --hosts spa,usspa --show      # what each server shows
node scripts/deploy-regions.mjs news --hosts spa,usspa --clear     # back to the release's own banner
```

On one server: `sudo -u stronghold node scripts/news.mjs set news.json` (also `check`, `show`, `clear`).

- **The file:** `{ "id": "0.3.4-2", "langs": { "en": { "title": "…", "highlights": ["…"], "points": ["…"] }, "zh": { … }, "ja": { … }, "ko": { … }, "zh-TW": { … } } }`. `highlights` are the bold headline lines, `points` the list under them. A small example is in `test/news.test.js`.
- **Which language:** the page's language, else its fallback languages, else the file's `en`, else the banner built into the release.
- **Closing the banner** remembers its `id`: a new `id` shows it again to everyone; the same `id` with a fixed typo does not.
- **Formatting:** plain text, plus the game's own colour tags: `<@ba.vup>blue</>`, `<@ba.vdown>red</>`, `<@ba.rem>orange</>`, `<@autochess.green>mint</>`, `<@autochess.gray>grey</>`. No HTML and no links; anything else stays as written.
- **Checks** (the command before it sends, the server before it uses it): at most 32 KB, a title of up to 60 characters, up to 8 highlights and 16 points of up to 200 characters each, no line breaks or control characters. A refused file changes nothing. A file broken by hand on the server keeps the last good news (the server logs why).
- `logs/` is shared by every server generation, so the news stays through restarts and new releases until you clear it.

## 2. Letting friends on other networks join

### 2.1 Tailscale / ZeroTier (recommended for a home mini PC)

Build a virtual LAN: no public IP, no router changes, nothing exposed to the internet.

- **Tailscale**: the host and friends all install <https://tailscale.com/download> (Windows: `winget install Tailscale.Tailscale`) and log in. When friends use their own accounts, "Share" this host with them in the Tailscale admin console, or invite them to your tailnet. Friends open `http://<host's 100.x.y.z address>:3000` (check it with `tailscale ip -4`; with MagicDNS on you can also use `http://<hostname>:3000`).
- **ZeroTier**: create a network at <https://my.zerotier.com>, the host and friends install the client and join the same Network ID, and you tick to authorize members in the console; open `http://<host's ZeroTier IP>:3000`.
- If it won't connect, run `node tools/doctor.mjs`: check whether Windows detects the VPN adapter as a "Public network"; if so, change it to private as in 1.2, or add `-AllowPublicNetwork` when installing start-on-boot.

### 2.2 cloudflared quick tunnel (friends install nothing)

```powershell
winget install --id Cloudflare.cloudflared      # macOS: brew install cloudflared
cloudflared tunnel --url http://localhost:3000
```

Send friends the `https://xxxx.trycloudflare.com` it prints. When the page is https the client switches to `wss://` automatically, no configuration needed; the server identifies the real source through the `CF-Connecting-IP` forwarded by the tunnel (`TRUST_PROXY=auto`). A quick tunnel's address changes every start and has no availability guarantee; for a fixed address use a "named tunnel" with a Cloudflare account + your own domain.

### 2.3 Router port forwarding

Only if you have a **public IPv4 address** (many broadband connections are behind carrier-grade NAT with no public IP; in that case use 2.1 / 2.2):

1. First fix the host's LAN IP as in 1.3.
2. In the router's "virtual server / port forwarding": external port 3000 (or any port) → internal `hostIP:3000`, TCP.
3. Friends open `http://<your public IP>:external port`.

Note: the game has no account system — anyone who knows the address can get in. The server limits internet connections per network (at most 64 connections per network, and room / match counts are capped too), but it's still best to turn the forwarding off when not playing, or prefer Tailscale.

### 2.4 Reverse proxy and HTTPS (when you have a domain)

It must be deployed at the **root path of the domain** (the client uses absolute paths such as `/data/`, `/vendor/` and `/ws`; mounting under a sub-path is not supported). The proxy must forward WebSocket upgrades (path `/ws`). Have the server listen on the local machine only: `HOST=127.0.0.1` (Windows start-on-boot: `-BindHost 127.0.0.1`).

**Caddy** (obtains HTTPS certificates automatically; WebSocket needs no extra configuration):

```caddy
game.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

**Nginx**:

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}
server {
    listen 443 ssl http2;   # newer Nginx (from 1.25.1): write listen 443 ssl; and add a line http2 on;
    server_name game.example.com;
    ssl_certificate     /etc/letsencrypt/live/game.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/game.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 1h;      # long-lived WebSocket connections
    }
}
```

**HTTP/2**: the client is made of hundreds of small script modules (about 340 when entering a match, from 0.2.0 on). Across the internet, have the proxy serve the page over HTTP/2: all modules share one connection, and distant players enter their first match noticeably faster. Caddy uses HTTP/2 by default; for Nginx see `http2` above. The server itself only speaks HTTP/1.1; LAN or local play is not affected.

**Cloudflare and generations**: behind zero-downtime generations (`scripts/generations.mjs`), the scripts, styles, `/shared/` and `/sim/` modules under `/_build/<gen>/` are sent with `Cache-Control: public, max-age=31536000, immutable`: one generation is one commit, and every deploy starts a new generation id, so those bytes never change under that address. Cloudflare caches `.js` and `.css` by default and follows that header, so no cache rule is needed for them. Only the generation's few files of other types (its translation `.json`, a vendor `.mjs`) need a rule to be kept at the edge; the browser keeps them either way. The page, `sw.js`, `/healthz` and `/data/` stay uncached as before, and a server without generations (`npm start`) keeps sending `no-cache` for everything it serves, so an edited file shows on reload.

About https / wss: when the page is opened over https the client connects to `wss://same-domain/ws` automatically; over http it uses `ws://`. The server itself only speaks http; certificates are the proxy's / tunnel's job. When the proxy is on the same machine or private network as the server, `TRUST_PROXY=auto` trusts its `X-Forwarded-For` / `X-Real-IP`; when the proxy is on another machine on the public internet, set `TRUST_PROXY=1` (and make sure the game port is open only to the proxy).

### 2.5 Players importing assets they already have (needs HTTPS)

> **(fork)** This fork has neither title-screen button. Players use **Settings → Preload Assets** (or the Preload card on the title screen): it downloads the art from this server, and its **Import zip** takes a preload zip the host offers elsewhere. Build that zip with `npm run package:preload` (`tools/preload-pack.mjs`; one zip of every file the preload lists except the Live2D card art, the official battle effects included once extracted, about 1.6 GB, not split; `npm run package:preload -- --live2d` writes the Live2D card art, about 616 MB, as a second zip, and the same Import zip button takes either), host it yourself and share the link. The import keeps only files whose size and SHA-1 match this server's preload list; the rest still download. The upstream text below describes the upstream buttons.

Below the login box on the title screen there are two buttons side by side: "Download all assets" downloads every asset from this server (it starts as soon as the window opens); "Import asset pack" reads the player's own folder or zip, to avoid transferring duplicate art. Opening the import window requests no assets from the server and starts no download; when the import actually starts, the browser reads only the three asset manifests from the server.

- Importing only works over **HTTPS** or on **localhost**. Browsers only provide Service Workers and a usable Cache Storage in a secure context. `http://LAN-IP:3000` plays the game normally and can use "Download all assets", but cannot import; the downloaded assets then go only into the browser's HTTP cache (at most about 320 MB in Chrome on Windows), which cannot hold the full assets, so they are downloaded again after a refresh. Over HTTPS or localhost, downloaded assets are stored in the site storage just like imported ones (#725). The reason is explained below the button and in the import window, rather than shown as an error.
- Players import files they already have: the asset pack `Stronghold-Protocol-v<version>-assets.zip` the maintainer provides separately (see section 7; not in GitHub Releases), the `public/assets` that setup produced, or a full release bundle zip. Files that pass the check are stored in this browser, separated by address: a different domain or port needs a new import. The whole asset pack is about 31,000 files, and importing takes about 1–2 minutes in desktop Chrome; zips are read in segments, never loaded into memory whole.
- Files matching the SHA-256 in the server's manifest are no longer requested from this server. The whole art set is about 1 GB (about 720 MB downloaded, plus the locally extracted scenes and official battle effects); what a player actually uses in their first match is usually about 20–50 MB. What the import saves is these bytes that would otherwise be sent out from your machine. Files from an old version whose hash doesn't match are rejected and still go through the download.
- The import doesn't go through the server, so these files don't show in the server log. The Service Worker only answers `/assets/`, `/fonts/` and `/media/` requests that carry a content hash. Pages, `/data/` and `/ws` still go to the network every time, and so do scripts, styles and `/sim/` on a plain server. Behind zero-downtime generations (`scripts/generations.mjs`) the browser keeps a generation's scripts, styles and `/sim/` for a year under its `/_build/<gen>/` address and asks for them again only after a deploy, which gives them a new address.

### 2.6 P2P public-state relay (optional, off by default)

This is an **optional relay path** and is off by default: when `SP_P2P` is not set, all public match state is still distributed directly by the server, with behaviour exactly as before. Only after the server owner explicitly sets `SP_P2P=1` (or `true`) do Alliance rooms set up a WebRTC star topology between players and spectators, in which one browser relays the server-signed public match state (`m.public`). Members whose connection is ready receive it from that browser; members who are not ready keep being served by the server. The server first sends one copy to the relay; after a watchdog of about 2.5 seconds (`P2P_ACK_MS`) expires, it still re-sends the latest snapshot to each recipient's WebSocket. An acknowledged sequence number does not cancel the timer or the re-send, and a newer snapshot inside the window only replaces the older pending one. So the server's total send volume does not go from 4 copies to 1, and you cannot promise bandwidth savings on that basis; the actual bytes depend on update frequency, state size, signing and compression. Battles are still computed in the browser. Private data, player actions, battle reports, the live Leader HP stream (`b.pool`) and other events keep going over WebSocket; assets are still downloaded over HTTP or taken from the local cache. The Leader HP snapshot in `m.public` is relayed together with the public state.

- Access through **HTTPS** (or the machine's own `localhost`) is recommended, so that WebCrypto can verify the server signature. When the browser does not support the relevant APIs, WebSocket is used directly.
- By default no public STUN / TURN service is contacted, which suits direct connections inside one network. For crossing NAT over the public internet, the server owner can configure their own ICE services:

  ```powershell
  $env:SP_P2P = '1'
  $env:SP_P2P_ICE_SERVERS = '[{"urls":"stun:stun.example.com:3478"}]'
  npm start
  ```

  The TURN format is `[{"urls":"turn:turn.example.com:3478","username":"temporary-username","credential":"temporary-password"}]`. These settings are sent to the browsers taking part in the connection, so use TURN credentials that expire and have limited permissions. TURN relaying incurs its own traffic charges, so prefer direct connections.
- WebRTC needs network reachability between the clients; configuring only the reverse proxy's `/ws` does not open UDP.
- **Host candidate addresses may expose LAN addresses**: while setting up a connection, browsers exchange ICE candidate addresses, which include host candidates (the machine's address on the internal network, e.g. `192.168.x.x`, `10.x.x.x`). This information goes to the members of the same room who are setting up the connection, which is equivalent to telling them your internal address. Use it the way you would share a network connection with friends; if you do not want to expose internal addresses, do not turn on `SP_P2P`, or restrict the clients' network permissions.
- **Fallback gap of about 2.5 seconds**: when the relay channel still shows as connected but no longer forwards state (or a forwarded snapshot is lost or fails signature verification), the server's watchdog re-sends the latest signed snapshot to that member from its own WebSocket after about 2.5 seconds (`P2P_ACK_MS`); the channel is disabled only if the acknowledged sequence number did not advance at all during the timer. That is, the recovery time for a single failure on this path is bounded at about 2.5 seconds, during which that member sees the previous frame's state; a sequence number self-reported by the client is not taken as evidence that it was "applied", so the re-send happens even when a wrong acknowledgement arrives.
- Switches: off by default for the whole server, turned on by an explicit `SP_P2P=1`; a single browser turns it off by adding `?p2p=off` after the address (`&p2p=off` when there are already parameters). A wrong ICE JSON configuration turns P2P off and logs a hint, and the game keeps running over WebSocket.

### 2.7 Several servers (optional, off by default)

One game can run on several servers, so players connect to the nearest one and can still join alliances and matchmake across them. Without these environment variables a server behaves exactly as a single server. The rules are in [DESIGN §8.7, §90.2](design/network.md).

- The page always comes from the first server's domain, and only the game connection (WebSocket) goes to another server. The other servers therefore need no art, and origin traffic doesn't double.
- The first letter of an alliance key names the server the alliance is on, so keys and invite links need no directory.

| Variable | Example | Meaning |
|---|---|---|
| `SP_REGIONS` | `sg=example.com,us=us.example.com` | Every server, the same text on each. The first is the page's server, and it also runs cross-server matchmaking. |
| `SP_REGION` | `us` | Which one this server is |
| `SP_REGION_AUTO` | `1` | Browsers pick a server by ping, and players can change the choice by tapping the server name and ping at the lobby's top left (Auto or a server, each with its ping). While off, only a tab opened with `?region=us` uses another server (for a private test). |
| `SP_CROSS_MATCH` | `1` | Matchmaking across servers (needs `SP_PEER_SECRET`) |
| `SP_PEER_SECRET` | 32 characters or more | Links the servers: the online count becomes their total, with each server's own count in its tooltip. Signs the calls between servers and a moved group's tickets. The same on every server; keep it out of git and out of world-readable files. |
| `SP_CROSS_AFTER_MS` | `15000` | How long a search stays on its own server before it may cross |

Deployment notes:

- Another server's reverse proxy only needs to forward `/ws`, `/_build/<gen>/_/ws`, `/healthz`, `/_build/<gen>/_/healthz` and `/_peer/`, and can redirect everything else to the main domain.
- A page and its server must be the same build, so every server deploys the same generation id and commit. On your own PC, run `node scripts/deploy-regions.mjs deploy --hosts main-server,other-server:no-art`. It prepares the new generation on every server and only switches once all have succeeded. If any server fails, players aren't affected. `:no-art` marks a server that doesn't download art. To test a release privately on the real servers first, split it: `prepare --hosts …` starts the new generation everywhere without sending anyone there and prints its id and test addresses (`https://main-domain/_build/<id>/`, plus `?region=<id>` for each other server); `activate <id> --hosts …` then switches every server, and refuses without switching any if the generation isn't ready on all of them. A prepared generation that isn't activated within 4 hours is stopped. The servers link up (combined online count, cross-server matchmaking) only after activate.
- Don't run `generations.mjs deploy` or `rollback` on one server alone: the new generation would exist only there, and pages from it couldn't reach the other server. `generations.mjs status` and `deploy` warn when this happens; another `deploy-regions.mjs` deploy fixes it.
- Notices must reach every server too: `node scripts/deploy-regions.mjs announce --hosts … --minutes 5 "…"`.
- (fork) The whole PC side of a release in one command, in the project folder on `dev-0.2`: `node scripts/release.mjs`. It folds the changelog fragments, drafts the live update news from them for you to edit in Notepad (Linux and macOS: `$VISUAL` or `$EDITOR`, else nano or vi), pushes `dev-0.2`, checks GitHub's CI (a release that is a `staging` commit's code: that commit's full CI run, which every `staging` push starts, decides — green goes on without waiting for the `dev-0.2` run, running waits, red or missing stops already in step 0; a release with other changes waits for the `dev-0.2` run, and answering y ships anyway; `--skip-ci` skips it and says the code is untested), uploads only the art the art server lacks and checks that nothing the release lists is missing there, then runs `prepare` on every server and prints the `activate` command, and the `news` command to run right after it (live news reaches every generation, so it waits for the switch). It never activates. `--dry-run` does every read (server status, art list, CI) and changes nothing. A server whose sudo asks for a password: you type it once; it's stored encrypted for your Windows user only (DPAPI) or, on a Mac, in your login Keychain, and `--forget-sudo` deletes it. On Linux nothing is stored: each run asks for it. `node scripts/deploy-regions.mjs` (status, prepare, activate, deploy, announce, news) uses the same stored password, and takes `--forget-sudo` too.
- The servers talk over signed HTTPS, so no firewall change is needed. While that link is down each server matches locally, and joining by key still works.
- If the first server goes down, new visitors can't load the page. Pages already open and matches on other servers keep running.

#### (fork) Direct game connections, and a page behind a password

| Variable | Example | Meaning |
|---|---|---|
| `SP_REGION_SOCKETS` | `sg=sg.example.com` | A second host name per region that reaches its server directly (DNS only), while the page and its art come through a CDN. Browsers open the game connection and the ping test there; a browser that can't reach it uses the region's host (and checks the direct one again every 10 minutes). The same text on every server. |
| `SP_SOCKET_PASS_SECRET` | 32 characters or more | For a page behind a password (a private test server): the other servers' hosts and the direct hosts can't ask for it, so they take a game connection only with a pass the page got from `/healthz` (valid 30 minutes, renewed every minute). The same on every server; keep it out of git and out of world-readable files. |

- A host behind a pass has a reverse proxy that forwards only `/ws`, `/_build/<gen>/_/ws` and `/_peer/`, sets the header `X-SP-Socket-Gate: 1` on what it forwards (Caddy: `header_up X-SP-Socket-Gate 1`), and answers everything else itself (404). The server serves such a request only as the game connection with a valid pass or as the link between the servers (signed with `SP_PEER_SECRET`), and refuses every connection when `SP_SOCKET_PASS_SECRET` isn't set. The page's own host keeps its password, except for `/_peer/` (the link between the servers posts there when the direct host can't be reached).
- A pass lets whoever holds it open game connections until it expires; nothing else. Changing the secret on every server and restarting them voids every pass.

## 3. Docker

```bash
# A) download the assets at build time (needs internet, about 720 MB)
docker build -t stronghold-protocol --build-arg FETCH_ASSETS=1 .
docker run -d --name stronghold -p 3000:3000 --restart unless-stopped stronghold-protocol

# B) keep the assets out of the image: run node tools/setup.mjs on the host first, then mount them
docker build -t stronghold-protocol .
docker run -d --name stronghold -p 3000:3000 --restart unless-stopped \
  -v "$PWD/public/assets:/app/public/assets:ro" stronghold-protocol
```

The image is built from source (`git clone`); the Releases bundles don't contain the `Dockerfile`. The image is based on `node:22-alpine`, multi-stage, with production dependencies only (including `ses@2.3.0` and `acorn@8.18.0`); `public/vendor` (including `ses.umd.js` / `acorn.mjs`) is generated at build time. `node_modules` consists of real files in the image's install directory, not symlinks pointing outside the image, so the script sandbox child process can read it within the `--allow-fs-read` scope. `.dockerignore` excludes `public/assets` (host assets are not sent into the build context); `public/fonts`, `data/assets.json` and `data/local-assets.json` are copied in if present. Environment variables are the same as in the README (`-e SP_VERIFY=sample`, etc.). Health check: `GET /healthz`.

**Persistent plugins**: mount a named volume or a host directory at `/app/plugins`, e.g. add `-v stronghold-plugins:/app/plugins`.
The image keeps a read-only `_template/`, `README.md` and `AGENTS.md` in `/app/plugin-resources`; use
`SP_PLUGIN_RESOURCES=/app/plugin-resources` to let the studio read the templates; don't mount a volume on this resources directory.
Even when `/app/plugins` is empty, the interface and script templates are still available. The CLI, Schemas, author docs and test helpers are in the image too.
A named volume inherits the directory's `node` user permissions on first use; a host bind mount must allow the container's `node` user to write (the studio key and drafts are written here too).
The image does not copy the build machine's own plugins, plugin package outputs or backups.

Script mode is enabled explicitly with `-e SP_PLUGIN_SCRIPTS=sandbox`; it stays off by default. The container listens on `0.0.0.0` by default,
so native trusted execution must choose `trusted-force` and follow section 10's review and hash pinning. When you need the studio, access it from a local or LAN address.

Docker Compose example (the plugin named volume kept separate from the read-only templates; scripts off by default):

```yaml
services:
  stronghold:
    build:
      context: .
      args: { FETCH_ASSETS: "1" }
    ports: ["3000:3000"]
    restart: unless-stopped
    environment:
      SP_VERIFY: "off"
      # SP_PLUGIN_SCRIPTS: sandbox
    volumes:
      - stronghold-plugins:/app/plugins
volumes:
  stronghold-plugins:
```

## 4. Long-running on macOS / Linux

- Temporary hosting: `scripts/start.sh` (or `npm start`), keeping the terminal window open. On first run macOS asks whether to allow node to accept incoming connections; choose "Allow".
- Linux systemd (`/etc/systemd/system/stronghold.service`; adjust the paths and user to your setup):

  ```ini
  [Unit]
  Description=Stronghold Protocol game server
  After=network-online.target
  Wants=network-online.target

  [Service]
  WorkingDirectory=/opt/Stronghold-Protocol
  ExecStart=/usr/bin/node server/index.js
  Environment=PORT=3000 HOST=::
  Restart=always
  RestartSec=5
  User=stronghold

  [Install]
  WantedBy=multi-user.target
  ```

  `sudo systemctl daemon-reload && sudo systemctl enable --now stronghold`; logs with `journalctl -u stronghold -f`; firewall `sudo ufw allow 3000/tcp`.

## 5. Troubleshooting

| Symptom | Fix |
|---|---|
| Any problem | `node tools/doctor.mjs`: Node version, dependencies, asset completeness, port, LAN addresses, firewall, network type |
| `Port already in use / EADDRINUSE` | A server is already running (the start-on-boot task?) or another program is using 3000: change the port with `scripts\start-windows.bat --port 3001` |
| Friends can't open the page | Firewall rule / network type (1.2); make sure they use the `LAN` address, not `localhost`; guest Wi-Fi often has "AP isolation" enabled; if not on the same network, see section 2 |
| Placeholder graphics, no sound | The assets didn't finish downloading: run `node tools/setup.mjs` again (it resumes); details of what's missing are in `.cache/assets-report.json`. By default only the raw source and jsDelivr are used; `--asset-source=mirror` turns on the prefix mirror by hand (see above) |
| Asset download slow / failing | You can interrupt at any time on network problems; re-running skips completed files; `node tools/fetch-assets.mjs --concurrency=4` lowers concurrency. If some files fail to download, the asset manifest `data/assets.json` stays unchanged (the script lists the missing entries and exits non-zero; in game, missing images use placeholders and missing sounds don't play); just re-run to fill them in |
| Emotes show as default icons, "How to Play" shows only bullet-point text | The assets aren't fully downloaded: run `node tools/setup.mjs` again (emotes and tutorial images are downloaded from public mirrors with the other assets; no client needed); details of what's missing are in `.cache/assets-report.json` |
| Local extraction fails | The game runs normally; only the few items in the section 6 table use substitutes. Make sure the client has downloaded all resources; if a too-new Python makes the dependency install fail, install Python 3.12, delete `.venv-extract` and run `node tools/setup.mjs --local` again |
| No 3D board | Needs the locally extracted board textures (`node tools/doctor.mjs` shows "3D board available") and a browser with WebGL2. A server without a client can copy the local assets from the bundle of the same version (section 6) |
| Disconnects | Reopen the page in the same browser within 10 minutes (Team Simulation) or 24 hours (Solo Simulation; `config.constants.singleReconnectTime`) to return to your seat automatically. While disconnected from a Team Simulation your formation fights automatically and readies up when time runs out (it won't buy anything for you; to have the AI play for you use "Leave Simulation → Step Away (AI Autopilot)"); a Solo Simulation isn't timed and waits for you |

## 6. Local-client assets (optional)

`public/assets/local/` and `data/local-assets.json` are official assets extracted from an *Arknights* client installed on the local machine (`tools/local-extract`, DESIGN §13): `node tools/setup.mjs` asks whether to extract when it detects a client; afterwards you can re-extract with `node tools/setup.mjs --local`, or point at the client directory with `--game "<…/StreamingAssets/AB/Windows>"`. The assets setup downloads from public mirrors don't include these, so a deployment from source or the lite bundle on a machine without a client (e.g. a Linux server) won't have them; the full bundles in Releases already include them.

Without the local assets the game runs normally; only the following items use substitutes:

| Content | Without local assets |
|---|---|
| Official 3D board (textures, models, map effects) | 2D board with procedurally drawn tiles |
| Each battlefield's official scene (11 battlefields such as the sand ones; the full bundle carries them once extracted, the lite bundle and source installs can download and extract them locally, see below) | The 3D board uses procedurally generated metal tiles |
| Some official UI icons and backplates: the frames of the Chat button and emote panel, the pause panel, the Equipment replace dialog, the Operator loadout screen, teammate status and leak markers, Module type icons, etc. | Similar-looking substitute graphics, icons or text |
| Official models of the Blazing / Pyric Originium Slugs | Regular Originium Slugs tinted orange / red-orange |
| Official models of 39 summons (most Custom Squad summons, plus Catherine's Crawler Protection Unit and SilverAsh the Reignfrost's Eye of the Blizzard; not on the public mirrors) | Summon avatars (on a diamond backplate) |
| Official battle effects (0.3.0's "Official Effects": normal attacks, projectiles, hits, statuses, deaths, deployment and skills; extracted separately with `extract.py --only fx --fx-set used`, about 8800 files and about 190 MB on disk, manifest `data/local-fx.json`; the full bundle comes with a copy, the lite bundle and source installs need a local extraction) | This game's own drawn effects; the "Official Effects" setting is not shown |

The emotes (6 sets × 6) and the 19 tutorial pages of "How to Play" are also on the public mirrors: `node tools/setup.mjs` downloads them with the other assets (about 21 MB), no client needed; when local assets exist, the local ones are shown first.

**For a server without a client** that wants the official assets in the table above, the easiest way is `npm run assets:release-local` (see "Or let a script do the copy" below). By hand: from the full bundle of **the same version** ([Releases](https://github.com/sganggs/Stronghold-Protocol/releases)), copy the `public/assets/local/` folder and `data/local-assets.json` (plus the official battle effects' manifest `data/local-fx.json`) to the same locations under the server's project directory. The server re-reads both on every request, so no restart is needed; players just refresh the page. Always use a full bundle of the same version as the server code: each version's extracted content and manifest may differ (for example the Blazing / Pyric Originium Slug models were only added after 0.1.0, and the summon models in 0.2.0), and mixing in files from another version leads to missing or wrong images. After copying, `node tools/doctor.mjs` shows the number of local asset entries and "3D board available". When the groups or the official effects manifest don't match this version, it says how many there are and how many this version expects.

**Or let a script do the copy** (Linux, macOS or Windows; Node only): `npm run assets:release-local` (`node tools/fetch-release-local.mjs`) reads only the release zip's file list and those two parts of it, over HTTP range requests, about 200 MB of the ~800 MB zip, so nothing is unpacked by hand. It picks the release of this checkout's `package.json` version (`--tag v0.3.1` picks another, `--latest` the newest), checks each file's CRC, resumes an interrupted run, and moves the current `public/assets/local/` and `data/local-*.json` to `.cache/release-local/previous-<time>/` instead of deleting them. Since 0.3.0 that includes `data/local-fx.json`, the list of official battle effects the server offers. The rest of the checkout (code, data, other assets, local changes) is not touched. `--dry-run` only lists what it would fetch.

**Groups that don't match this version's extractor**: `node tools/setup.mjs` compares against the groups the current extractor writes (`expectedGroups` in `tools/local-extract/extract.py --print-jobs`; no client needed). When groups are missing, or the entry count in the manifest differs from what the groups list, it says how many groups and items there are and how many groups this version expects. When what is missing is not a battlefield scene, run `node tools/setup.mjs --local` to extract again. If the missing groups are all `scene/` (a battlefield, or the shared textures `scene/tex`), use `node tools/setup.mjs --scenes` instead when you have a client, or copy `public/assets/local` and `data/local-assets.json` from the full bundle of the same version when you don't: `--local` does not download battlefield scenes. The summon models are a new extraction item in 0.2.0 (`spine/token/<id>`); to add only this item, run `tools/local-extract/extract.py --only spine/token` in the Python environment used for extraction (the new files go into `public/assets/local/spine/token/`; the other manifest entries stay as they are). The official effects manifest `data/local-fx.json` is a separate step: run `tools/local-extract/extract.py --only fx --fx-set used` with the project's `.venv-extract/bin/python` (`.venv-extract\Scripts\python.exe` on Windows). Without it setup only notes one line, "not extracted", and does not count the local art as failed; when it exists but its groups, entry count or version are wrong, it warns separately.

**Each battlefield's official scene** (shipped with the full bundle since the maintainer's decision of 2026-10-12; the lite bundle and source installs can download them locally): the official board is one prebuilt scene per battlefield (11 battlefields, 9 of them sand). When the extraction is incomplete (a battlefield is missing, or the shared textures `scene/tex`), setup does not report it as done, but says how many battlefields there are and how many this version expects. When all groups are there but a battlefield's `scene` record in the manifest (kind Scene) is not this version's `scenes.version` from `--print-jobs`, it does not count as done either: with a client run `node tools/setup.mjs --scenes` once more, without one copy from the full bundle of the same version. The mesh version of `scene.json` is unchanged, so old scenes still display until they are extracted again. With a client, fill them in with `--scenes`; without one, copy from the full bundle instead, and setup does not suggest `--scenes`. When some battlefields are already there, pressing Enter or waiting does not extract from the client, and neither does answering "yes"; only `--scenes` or `--yes` does. When all groups are there and only the scene version in the manifest is old, it is still the same question (default no; Enter and waiting do not extract). Answering "yes" downloads and runs `extract.py --only scene` as on the first run; answering "no" is remembered and it does not ask again. The scene packs are only distributed with the client while the season is open; a client outside the season does not have them. The repository does not store these official files. A computer with a client can run `node tools/setup.mjs --scenes` (asks, or forces the download and extraction; `--no-scenes` skips it). Or in two steps: `python3 tools/local-extract/fetch_scenes.py` (downloads the 33 scene packs of season version `26-04-13-12-31-42_e9b560` from the official CDN, 22,801,308 bytes in total, into `.cache/official-scenes/`; `--list` only shows the list without downloading), then run `tools/local-extract/extract.py --only scene` with the extraction environment's Python (materials and textures still come from the local client; `--game` sets the client folder). Without Python 3.8+, or without a working UnityPy / lz4 / Pillow, setup only warns and continues, and the 3D board uses metal tiles. Without a client the textures cannot be extracted: copy `public/assets/local/` and `data/local-assets.json` from the full bundle of the same version. The author estimates each scene adds a download of about 2–7 MB when entering a match, plus about 3 MB of textures shared by the scenes; extraction has not been run on the author's machine, so the full bundle's added unzipped size has not been measured.

**Download size of the 3D board textures**: every player downloads the 12 textures of the 3D board from the host when entering a match. Extraction writes a WebP of each of the 12 (color textures lossy at quality 95, normal and data textures lossless); the manifest lists the WebPs, and the PNGs of the same name stay alongside for the cropping tool and setup. This cuts the download from about 6.7 MB to about 2 MB, most noticeable for remote play on slow connections. Local assets with only PNGs (e.g. extracted before this change) can get the WebPs in place by running `tools/local-extract/extract.py --webp` in the extraction Python environment; it only needs Pillow, no client.

**Impostor clip bounds** (`data/clip-bounds.json`, fork, 2026-11-09): in a big fight each unit is drawn as a light-weight copy (an impostor) whose size comes from the outline of every animation its model plays. Instead of every player's browser measuring those outlines during the battle, the server ships them measured: `npm run assets` and `npm run assets:release-local` write the file at their end, and **after a local-client extraction (`tools/local-extract`, or `node tools/setup.mjs` extracting) or any other change under `public/assets/`, run `npm run clip-bounds`** (`node tools/assets/clip-bounds.mjs`; `SP_NO_CLIP_BOUNDS=1` skips it in the two asset steps). It measures every Spine model on disk exactly as the browser would (about 6 minutes for ~1,440 skeletons on the maintainer's PC with other work running) and writes about 270 KB (about 98 KB gzip, 94 KB brotli as served). The file is made from the art, so it is not in git. The server serves it at a content-hashed URL (`/data/h/…`, cached for a year) as soon as it is there, and a regenerated file gets its new hash at once, without a restart. On a server with zero-downtime generations (`scripts/generations.mjs`) the file lives in `app/data/` and every release links it; a deploy that has to fetch missing art regenerates it there, and after a local extraction you run `npm run clip-bounds` in `app/`. `node tools/doctor.mjs` warns when the file is missing or older than a model on disk. Without the file, or for a model it does not match (plugins, DIY, art added later), nothing breaks: that model is measured in the browser as before, and a crowd of such models plays slowly for the first seconds of a battle.

## 7. Packaging a release (maintainers)

By default the packaging commands run a startup smoke check after generating the ZIPs (#568): the full and lite bundles are each extracted into a temporary directory; the update bundle is applied over a temporary copy of each `--from` base bundle. Using only the bundle's own files and runtime dependencies it runs `node server/index.js`, binds a random free local port, and in turn verifies the version reported by `/healthz`, the home page and `/vendor/pixi.min.js`. It downloads no assets, plays no match and is not added to the system CI matrix. The asset-only ZIP contains no server and still goes through the asset-pack validation.
A failure makes the packaging command return non-zero, and the error names the stage: extract / start / the specific request; the log is kept as `.smoke.log` next to the ZIP (`.base-N.smoke.log` for an update bundle). Whether it succeeds or fails, the child process of this run is shut down and the temporary installation is cleaned up.
It can be re-run on its own: `node tools/package-smoke.mjs <release.zip> [base.zip or directory]`. `--no-install` does not skip the smoke check either, so a debug bundle missing its runtime dependencies will fail; `--dry-run` produces no ZIP and does not start the check.

The Releases zips (full and lite bundles, plus the update bundle from 0.2.1 on) are generated by `tools/package.mjs`, run in the **source repository** (the bundles don't include this tool):

```bash
npm run package -- --dry-run --list   # check only: list every file and its size, write nothing (add --lite for the lite bundle)
npm run package -- --out <dir>        # full bundle Stronghold-Protocol-v<version>.zip
npm run package:lite -- --out <dir>   # lite bundle Stronghold-Protocol-v<version>-lite.zip
npm run package -- --update --from <earlier full bundle>[,<…>] --out <dir>   # update bundle Stronghold-Protocol-v<version>-update.zip
node tools/package.mjs --assets --out <dir>   # asset pack Stronghold-Protocol-v<version>-assets.zip (for "Import asset pack"; not put in Releases)
```

When the packaging machine has extracted the battlefield scenes, the full bundle carries `public/assets/local/scene/` (the `battlefield scenes` line in the `--dry-run` summary). Before they are extracted the full bundle can still be built, and the board uses metal tiles. To include the 11 official scenes, first run `python3 tools/local-extract/fetch_scenes.py`, then `tools/local-extract/extract.py --only scene` with the extraction environment's Python (or `node tools/setup.mjs --scenes`), then `npm run package`. The lite bundle carries no scenes. `.cache/official-scenes/` is on the deny list and goes into no bundle. `tools/local-extract/scenes.py` and `fetch_scenes.py` must be committed first: packaging reads `git ls-files`, so uncommitted scripts do not reach the player bundles.

- **What goes in**: from `git ls-files`, `server/`, `shared/`, `data/`, `public/` (without `public/dev/`), `packs/` (the content packs committed with the repository; ones only installed locally and not committed are left out), `plugins/` (only `README.md`, `AGENTS.md` and `_template/` are allowed, so even a server owner's plugin tracked by mistake is left out; plugins the server owner puts in are not committed and not packaged, see [PLUGINS.md](PLUGINS.md)), the start scripts, the tools players run (setup, vendor, fetch-assets and `tools/assets/`, doctor, plus the `tools/local-extract/` and `crop-board-atlas.mjs` setup calls), `tools/plugin.mjs`, `schemas/`, the plugin author docs (`docs/PLUGINS.md`, `docs/PLUGIN-GUIDE.md`, `docs/PLUGIN-DSL.md`, `docs/PLUGIN-API.md` and the catalogue example), `test/helpers/battleHarness.js` (used by authors' tests; depends only on the server/shared in the bundle), the 4 research data tables the server and fetch-assets read (the `03-operators`, `05-enemies`, `05-maps` and `07-assets` JSONs in `docs/research/`), `package.json` / `package-lock.json`, the licenses and notices (`LICENSE`, `NOTICE.md`, `THIRD-PARTY-NOTICES.md`, `README.md`, `CHANGELOG.md`), `docs/PLAYING.md` and this document; then `packs/index.json` is generated in the staging directory (the list of the language and content packs included, for purely static hosting; the server lists them live itself, see [PACKS.md](PACKS.md)), and `npm ci --omit=dev` installs the runtime dependencies and `public/vendor` (including SES / Acorn, which the sandbox needs, and their browser files; players don't install anything else). The full bundle adds the assets `data/assets.json` lists, `public/fonts`, and the locally extracted `public/assets/local/` and `data/local-assets.json`. Files on disk that the manifest doesn't list are left out (e.g. the old assets of 焰狐龙梓兰, removed from Custom Squad in 0.2.0). The Japanese Operator voices (`audio.voiceJp`, 2674 files in `public/assets/audio/voice/jp/`, about 85 MB, about 76 MB zipped) go into the full bundle by default too; when the switch `FULL_ZIP_JP_VOICE` in `tools/package.mjs` is set to `false`, the full bundle (and the update bundle compared against it) leaves these files out: setup downloads them on the player's first start as for the lite bundle, choosing "日本語" plays the Chinese voices until the download finishes, and the update bundle does not delete Japanese voices a player already has. The English, Korean and native-language dubs (`audio.voiceEn` / `audio.voiceKr` / `audio.voiceNative`) also go into the full bundle by default (5712 files, about 169 MB, about 157 MB zipped); their switch is `FULL_ZIP_OPTIONAL_VOICE` (`tools/package.mjs`, `true` by default). When set to `false` the full bundle leaves these files out, setup downloads them on the player's first start, a missing line plays in Chinese until the download finishes, and the update bundle does not delete these dubs a player already has.
- **What stays out**: the files of `test/` other than the author helper above, the maintenance tools (data build, golden, botbench, i18n, import checks, this tool, etc.), `scripts/make-windows-bundle.mjs` (the Windows portable bundle, see [WINDOWS.en.md](WINDOWS.en.md)), the other docs, research notes and `docs/img/`, `handoff/`, `.github/`, `types/`, and lint / editor / Docker configuration. Compared with 0.1.x's whole-tree packaging (every tracked file plus the whole of `public/assets`), the 0.2.0 full bundle has about 640 fewer files, is about 26 MB smaller unzipped and about 8 MB smaller zipped.
- **Checks before packaging** (all done for `--dry-run` too): a deny list (`pv`, `review`, `.cache`, `.claude`, `.git`, `logs`, `.env`, `scripts/service.env.cmd`, `handoff`, `test` except the exactly allowed author helper, the server owner's own plugins, `plugins/_dist/` / `_moved/`, etc.); every included module's relative imports and the npm scripts players use (start / setup / doctor / launch / postinstall / vendor / assets) point at files in the bundle; in the full bundle, the files `data/assets.json` and `data/local-assets.json` list are all there (if any are missing, run `node tools/fetch-assets.mjs` first); no two paths differ only in case; the files in the bundle (binary assets checked too) contain no personal directory paths (`/Users/…`, `C:\Users\…`, `/home/…`) or the local account name (read from the system at run time; `SP_PACKAGE_SCAN_NAMES=a,b` adds more names); the included tracked files have no uncommitted changes (a regenerated `data/assets.json` has to be committed first). Any problem is listed with its reason, the tool exits non-zero and writes no zip; a real packaging run also checks that the files in the staging directory match the plan exactly.
- **Scripts and doc links in the player bundles**: the `package.json` in the temporary folder keeps only the scripts whose every `node <file>` points at a file in the bundle and that name at least one file (`start`, `dev`, `setup`, `doctor`, `launch`, `postinstall`, `vendor`, `assets`). `test`, `golden`, the data build, lint, this tool, etc. are dropped, so a player running `npm test` without the test files does not get "0 tests, exit success". In `README.md`, `CHANGELOG.md`, `NOTICE.md`, `THIRD-PARTY-NOTICES.md`, `docs/PLAYING.md`, this document, the plugin reference and the author guide, relative links to files not in the bundle are rewritten to the same path on that version's GitHub tag (the version without a trailing `-dev`, prefixed with `v`; `raw` for images, `blob` for the rest); `../../releases/latest` becomes the repository's Releases address. In the source repository these files keep relative links.
- **MANIFEST.json**: at the root of all three bundles (written after `npm ci`): the size and sha256 of every file except the assets (`public/assets/`, `public/fonts/`, `data/assets.json`, `data/local-assets.json`, which belong to setup); identical across the three bundles of one version. `npm run doctor` and the update bundle's start check (`server/update.js`) use it to verify the install.
- **Update bundle** (from 0.2.1 on, released with every version): after `--from`, list **the full bundle of every earlier version this release supports upgrading from** (the zips in Releases, or the untouched folders they extract to; comma-separated or several `--from`), e.g. for releasing 0.2.2 `--from Stronghold-Protocol-v0.2.0.zip,Stronghold-Protocol-v0.2.1.zip`. The tool builds the full bundle's staging directory as usual (`npm ci`, etc.) and compares it file by file (size + sha256) with each earlier version: every file that differs from any earlier version, or that an earlier version lacks, goes in, so one update bundle can be applied over every listed version; files an earlier version has and the new version doesn't are recorded under `removed` in `UPDATE.json` (with their sha256 in each earlier version, so players only delete files with matching content; same-name files differing only in case and local file names such as `.env` are not deleted, and the summary lists them). The earlier versions must be older than the current version, contain assets (not a lite or update bundle), and each be given only once; `--dry-run` only reads and checks the earlier versions. The update bundle also contains the new version's `MANIFEST.json` and `UPDATE.json` (the earlier versions it applies to, file count, byte count, file list and `removed`), which go through the same deny-list and personal-information checks; the summary lists the changed / added / deleted file counts against each earlier version and the counts of each kind of file in the update bundle. When releasing, state in the Releases notes which versions the update bundle applies to (the versions listed after `--from`). 0.3.0 uses at least the 0.2.6 full bundle as its baseline; the new plugin modules, Schemas, author tools, templates, SES / Acorn and front-end libraries all go into the update bundle as added or changed files. The removal list follows the actual baseline comparison; don't write it by hand from page names that came up during development. `--keep-stage` keeps the update bundle directory and the full bundle's staging directory (`Stronghold-Protocol/` and `.full/` in `<dir>/Stronghold-Protocol-v<version>-update/`).
- **Asset pack** (`--assets`, from 0.3.0 on, optional): a sample for the title screen's "Import asset pack", containing only the art this version's import accepts: the files `data/assets.json`, `data/local-assets.json` and `data/local-fx.json` list (fonts included), chosen by the packaging machine's voice and official-effects switches, the same as the full bundle; it contains no manifests themselves (the browser reads the manifests on the server), no leftover locally extracted files the manifests don't list, and no code at all. The zip holds a single folder `Stronghold-Protocol-v<version>-assets/` containing `public/assets/…`, `public/fonts/…` and a Chinese/English `README.txt` (what it is, which version's manifests it matches, how to import; on servers of other versions, files whose content changed fail the check and are not accepted). Every path carries `public/`, so the import recognises the whole pack by the same prefix; the readme is the only "skipped" file in the import result. Before packaging it runs the same checks as the full bundle: every file the manifests list is there, no paths differ only in case, the personal-information scan (assets checked too), `data/assets.json` is committed (`--allow-dirty` skips this one), and a development version needs `--allow-dev`; `--dry-run [--list]` only checks and writes no file. It doesn't run `npm ci` and has no `MANIFEST.json`. Build the asset pack from the same assets as the released full bundle: if local assets (e.g. the official effects) were re-extracted after packaging, rebuild it, since changed files fail the check on other people's servers; the locally extracted part (scenes, official effects, etc.) is also only valid for servers that provide the same extraction result (this version's full bundle), and servers that extracted from another client version themselves reject those files while the rest imports as usual. The 0.3.0 asset pack is 30936 files, 990 MB, about 711 MB zipped. The asset pack is **not attached to the GitHub Release and not committed to the repository**: the maintainer can put it on a cloud drive or similar for separate download; Releases still only has the full, lite and update bundles.
- **Requirements**: a repository with the assets downloaded (for the full bundle) — run `node tools/fetch-assets.mjs` once online before packaging to fill in the assets the manifest plans but this machine doesn't have yet (the manifest only lists files present on disk, so the packaging tool can't tell what is missing; commit `data/assets.json` first if it changed); network access to npm (`npm ci`); `zip` (or bsdtar's `tar`, built into Windows 10 and later); and for the update bundle, the full bundles of the earlier versions (the tool reads the zips itself, no `unzip` needed; they can be downloaded again from Releases). `--out` defaults to `stronghold-protocol-release` under the system temp directory and cannot be inside the repository; `--force` overwrites an existing zip, and `--keep-stage` keeps the packaging directory for inspection.

## 8. Plugins: the server owner's policy file (from 0.3.0 on)

Plugins live in `plugins/<id>/` (see [PLUGINS.md](PLUGINS.md) §2). The room host turns them on and off in the room's "Plugins" panel: cosmetic plugins only change visuals and sound, and the match stays original; **plugins that change gameplay** (data / DSL, and explicitly enabled scripts) make the room play its own content set, which every Doctor's page downloads and verifies byte for byte; the match is marked "Unofficial" and by default is not counted in the stats Overview (PLUGINS.md §11).

Which plugins rooms may use is the server owner's decision: put an optional `config.json` in `plugins/` (like the server's own plugins it is not committed and not overwritten by updates). Without this file, and with script execution not enabled, the defaults below apply:

```json
{
  "rooms": "host",
  "default": [],
  "allow": ["*"],
  "classes": { "cosmetic": true, "content": true },
  "limits": { "maxSets": 4 },
  "allowIncompatible": false
}
```

| Field | Meaning |
|---|---|
| `rooms` | `"host"`: the room host chooses the plugins (default); `"fixed"`: every room always uses the plugins in `default`, and the host can't change them; `"off"`: rooms only play the original game (cosmetic plugins players turn on for themselves in "Settings" are not affected; they don't enter the room) |
| `default` | Plugin ids turned on from the start in new rooms (none by default: original) |
| `allow` | Plugins rooms may use: `["*"]` for all, or a list of ids |
| `classes` | Turn off a class: e.g. `{ "content": false }` allows only cosmetic plugins; `classes` overrides the defaults per entry: cosmetic/content are allowed by default; with sandbox enabled script is also allowed by default, and in trusted mode trusted too. Other unlisted classes are not allowed. ui is only for personal use and never enters a room's set |
| `limits.maxSets` | Maximum number of gameplay-changing content sets running at once (0–64, default 4); beyond it the room host sees "This server's simultaneous plugin sets have reached the limit, please try again later" |
| `allowIncompatible` | Gameplay-changing plugins made for other game versions can't be enabled by default; with `true` the lobby lets them through (with a notice in the room) — but for now building the content set itself still rejects such plugins, so they can't be turned on yet (DESIGN §32.6 to-do). Cosmetic plugins only get a notice, not a block |
| `allowDownloadHosts` | Extra hosts allowed for installing by address (array of strings, none by default). Each entry is a hostname (any port) or `host:port`; IPv6 is written `[address]` or `[address]:port`. No wildcards. Only named hosts may be non-public addresses or use ports other than 443. A catalogue file can't add to this list itself. This field takes no part in the room policy; if it's wrong or the file is broken it counts as no extra hosts, and public https downloads are not affected. The environment variable `SP_PLUGIN_DOWNLOAD_ALLOW` (comma-separated) also works, together with the list in the file |

- The environment variable `SP_PLUGINS=off|host|fixed` takes precedence over `rooms` in the file, e.g. `SP_PLUGINS=off npm start` temporarily makes every room play only the original game.
- Changes to the file need no restart: they take effect on the room host's next action (checked at most once a second). Wrong fields keep their defaults, with one notice in the server log (`[plugins] …`).
- Rooms using gameplay-changing plugins run their matches in a separate child process (one per content set, shared by rooms with the same set): measured on a dev machine, a child starts in about 0.2 s and, after loading the data and match code, takes about 117 MB of memory (RSS); each has a 768 MB heap limit, at most 4 run at once, and they end automatically after 10 idle minutes. When a child hangs (no heartbeat for 10 s), crashes or runs out of memory, only that set's matches end, the rooms return to the lobby with the reason shown, and the server and other rooms are not affected.
- `SP_MATCH_HOST=worker` uses worker threads instead (running inside the server process, without starting another Node process). **Don't use it on a public server**: measured on Node 22, a one-off huge allocation running out of memory in a worker thread makes **the whole server process** exit (`FATAL ERROR: … Allocation failed`, exit code 134), disconnecting original-rules rooms too; the same situation in a child process only ends the child. Child processes are the default (DESIGN §32.6).
- `content.sets` in `http://localhost:3000/healthz` is the number of gameplay-changing content sets currently in use.
- Installing by address ([PLUGINS.md](PLUGINS.md) §17) only accepts public https on port 443, and the zip's SHA-256 must be verified; the server checks the download before putting it in `plugins/` and runs none of the code in the package. Private networks, the local machine, link-local and `.local` are refused by default, and so are redirects to these addresses or away from https. One timeout covers the whole wait including the body; it doesn't restart at every hop. To allow a host, the server owner writes it in `allowDownloadHosts` above or in `SP_PLUGIN_DOWNLOAD_ALLOW`.
- When someone reports a problem, the `content:` line of the diagnostics shows the content the room used (`MODDED cs=… plugins=…` means gameplay-changing plugins were on), and the issue template also asks "were plugins on". For problems in plugin rooms, contact the plugin author first, and try to reproduce in the original game.


### Test console (0.3.1)

Open the plugin studio from the local machine or the LAN, use the same key as in the start window, and click "Test console" in the top bar; or visit `/studio/console.html`. It uses the studio's access limits and the `SP_STUDIO=off` switch, and adds no port.
Scenarios are validated on the server and battles run in the browser; it creates no match, records no results and does not change normal rooms. Scenarios are only saved in the browser; download the JSON to keep them long-term or move them. How to use it: see the [plugin beginner's guide](PLUGIN-GUIDE.md#测试控制台).

The battle sandbox runs only a single battle and creates no room. Test rooms for full matches are off by default.

Turning them on: the environment variable `SP_TEST_MODE=1`, or the start script `scripts/start.sh --test-mode 1` (the same for `scripts\start-windows.bat`).
`--test-mode` without a value is the same as `--test-mode 1`. Values are `off` / `1` / `force`. `off` removes an inherited variable. `1` (and `true` / `yes` / `on` / `local`) takes effect on an explicit local-machine or LAN address. With the default binding `::` / `0.0.0.0`, it looks at this machine's network interfaces: when every non-internal address is loopback, private (including CGNAT `100.64.0.0/10`), link-local or IPv6 ULA, `1` is accepted as LAN ([ASSUMED] port forwarding on the router is the server owner's own responsibility, the same as writing a LAN address). With any public address, or when the listen address itself is public, `1` does not turn it on, and the start script and server log explain (in Chinese): use `--host 127.0.0.1` for the local machine only, `--host <LAN IP>` for the LAN, and `--test-mode force` (or `SP_TEST_MODE=force`) to turn it on with a public listener. `force` still warns on a public listener. A value it doesn't recognise (e.g. `forced`) keeps it off and warns at start.
A public reverse proxy forwarding to the local loopback is still treated as a public deployment: the process only looks at the address it binds and the machine's network interfaces. While the address is not known yet (not bound), it never turns on. Without this variable it is off: the welcome message has no `testMode`, the lobby shows no "Test room", and every test request is refused.
`--test-mode` does not change a server that is already running; stop it first, then start it again.

Who can use it: only the host can create a test room, and only the current host can send test commands. An Alliance test room can have other people; they must confirm the "Test" notice before joining or spectating, the recent-rooms entry and the room card keep the mark, and only the host can still send commands. A normal room cannot be turned into a test room before the match starts or during it. Spectators cannot send commands.

Commands go through the match's own actions (add Funds, gain units and Equipment, start a round, shop Refresh, upgrade, Bounties, choose a Strategy, the Rest Phase countdown); there is no separate set of rules. You can change Funds, put units / Equipment / owned summons that exist in the content into your hand, change your own LP, the Leader pool HP and the team HP, jump to a round or phase, set the next shop, turn the phase timers off or back on, set extra Alliance members to activate an Alliance and stack it to a given number of Stacks, change the Strategy, upgrade the Dispatch Center one level, add a Bounty, and pick an Improv card for yourself. Wrong amounts and ids are refused, never quietly changed into legal values. Overlong ids or strings are refused outright too; they are not cut short and not written into the input log. Each command type allows at most 8 in 10 seconds; attempts by guests and spectators count too, and they are counted before being audited. When your LP is already 0, jumping a round eliminates you the same way settlement does; with no living player left the match ends instead of entering a new round. Setting LP to 0 does not eliminate you by itself; the next battle still goes to settlement. When jumping into the Hidden Core round, if the team HP has not been merged yet, it is merged the way it is when the Final Assault starts.

What is recorded: every command that reaches a test match (including refused ones) goes into the `[test-audit ROOM]` log (who, which command, scheduler time, success or error code), and the in-match panel shows the latest entries. The result screen and replay carry "Test" and how many commands succeeded. Test results and exits are not saved to the local match history. The server grants no titles, trophies or rewards, and stats, achievements, badges and Stronghold Certification don't count it; there is no "include test matches" switch. The mark is created by the server and cannot be changed by the client.

In addition, the `[test-input ROOM]` JSON log records the initial setup, platform input and the timer callbacks that actually fired. A callback split by time slicing also records how many steps it took, and the replay stops at that step count instead of reading the wall clock. One match's log has at most 4096 lines; once full, the match is marked as not replayable and the log ends with a capped record rather than being cut off silently. Keep the complete log of one match from its init line, and replay it offline with `server/match/testReplay.js` from the same version and the same content set; it is not a client interface. The log goes through the existing server logger, with no separate file. Rooms can be reused; matches are told apart by their init lines. Test matches on the real scheduler still use the 8 ms bot Rest Phase and server battle time slices; only virtual time is unlimited.

Test commands only change the host's own seat in the current room; they never reach other rooms, other people's private state, server files or plugin scripts. The battle sandbox still runs only in the browser and writes no server match. The official 3D scenes and effects still depend on the local assets of section 6.


## 9. Script sandbox and CSP (from 0.3.0 on)

`SP_PLUGIN_SCRIPTS=sandbox` turns on SES sandbox execution for the script class; it is off by default. The trusted class follows section 10's native-execution threshold and never
enters this sandbox. When starting the server with the start scripts you can also skip the environment variable and add a parameter: `scripts/start.sh --scripts sandbox`,
`scripts\start-windows.bat --scripts sandbox`; on Windows double-clicking `scripts\start-windows-sandbox.bat` equals the latter (the parameter takes
`off` / `sandbox` / `trusted` / `trusted-force`; `off` removes an inherited environment variable; the parameter has no effect while the server is already running, so stop it first). This switch allows public deployment and requires a valid lock and all file bytes to match, but requires no trusted pin and no per-player consent
(confirmed by the maintainer on 2026-10-14). The room is labelled "Script (sandbox)"; the same SDK, descriptors and budgets are wired up, with no downgraded execution. Every gameplay plugin's browser battle runs in a dedicated Worker, with a hang watchdog of 2 seconds by default.
When an uncached script is first applied, each plugin's registration probe takes up to 5 seconds by default, and the lobby (original-rules rooms included) may pause briefly; `SP_SCRIPT_PROBE_MS` can be set to 500–60000 ms, higher on slow machines. Successes and failures are both cached; changed files or settings need a new probe.
The server host of sandboxed scripts forces a child process and ignores `SP_MATCH_HOST=worker`; Node 22 `--permission` only opens reading of the install directory, with no permission to write files,
start child processes, start threads or load native addons; it receives content over JSON IPC, and keeps the existing memory limit and heartbeat watchdog.

The Node 22 permission model is not a security boundary against malicious code, and it does not restrict the network. After an SES/V8 escape, code may still reach the private network, the install directory and already opened file descriptors;
symlinks inside the install directory pointing outside may widen what is visible, or may be refused by Node's real-path permission check. `node_modules` must actually be installed inside the install directory, not linked to an outside directory, or the sandbox may fail to load SES / Acorn. Use a low-privilege user, ideally deployed in a container that restricts outbound/private-network access, memory and CPU
[ASSUMED]. Don't treat enabling the sandbox as meaning plugins from any source are safe to run. Official documentation:
[Node 22 permissions](https://nodejs.org/docs/latest-v22.x/api/permissions.html).

The whole site sends a CSP by default, covering the main page, the dev pages and `/studio/`; the importmap is allowed by the SHA-256 of its exact content, and pages have no unsafe-eval.
Fonts keep the Google Fonts domains, styles allow unsafe-inline, images allow data/blob, and WebSocket and same-origin connections and blob Workers
are kept. Pixi uses a uniform adapter without dynamic evaluation. The server owner can set `SP_CSP=off` to turn the site-wide policy off [ASSUMED], or `SP_CF_ANALYTICS=1` to let the Cloudflare Web Analytics beacon through (script from `https://static.cloudflareinsights.com`, reports to `https://cloudflareinsights.com`), and `SP_CSP_NONCE=1` to add a fresh random nonce to every response's `script-src` so Cloudflare's JavaScript Detections can run (Cloudflare copies the header's nonce onto the script it injects); the interface plugins' `/p/` and
the simulation Worker's own CSP are not turned off by this switch. The site-wide connect-src keeps only 'self', and the existing same-origin WebSocket still connects. A reverse proxy should keep the CSP response header and not add extra policies that would block the importmap or Workers.
Worker responses separately allow unsafe-eval for SES evaluate, and set `connect-src 'none'`.
Trusted page scripts are served from the same-origin `/cs/<cs16>/scripts/<id>/<entry>`, with the descriptor and response bytes verified before a native import;
the page's script-src needs no data:, blob: or unsafe-eval. A mixed set of script and trusted is treated as trusted as a whole, with per-player consent.

CSP and the sandbox have browser tests in Chrome (`SP_E2E=1 node --test test/ui/sandbox.e2e.test.js` and the suites listed in DESIGN §32.11);
Firefox and Safari haven't been specifically tested yet; if you hit problems, please report them with your browser version.

## 10. Trusted script plugins (native trusted execution, experimental interface)

Scripts are off by default. After reviewing every file, pack the plugin and set `SP_PLUGIN_SCRIPTS=trusted`.
In `plugins/config.json`, add `"trusted": { "<id>": "<SHA-256 of plugin.lock.json>" }`. The exact lock and every
file must match; repack and repin after edits. The catalogue still lists disabled scripts with a refusal reason.

Bind to an explicit loopback or private LAN IP. Public addresses and wildcard listeners (`0.0.0.0`, `::`) refuse
trusted code; `SP_PLUGIN_SCRIPTS=trusted-force` explicitly overrides this [ASSUMED name]. The check uses the listening
address, never a request's address. If a public reverse proxy fronts the server, make the same public-deployment
`trusted-force` decision even when the listener is on a loopback address. Existing room class/allow policy still applies.
All numeric spellings of IPv6 zero, IPv4 0/8 and IPv4-mapped equivalents are refused;
the actual address returned after binding is checked again, and any refused trusted service is killed and reaped.

This executes native third-party code: it can control a player's whole game page, and server code can access the
server account's files and network. The lexical “sandboxable” label is not isolation. Every seated player must accept
the current content hash before starting; a red banner stays visible. Unconsenting spectators receive data/snapshots
only. Infinite loops in the page are not stopped by P3a's action budget. Use only code all participants trust.

Gameplay code always runs in a match child, including bots and SP_VERIFY; it never runs in the main server.
Experimental trusted server entries use a separate child and become active at startup. Restart to change/revoke those
entries; end an active match to revoke its already pinned snapshot. Activation/request timeouts (5 s), startup failures
and shutdown use SIGKILL and wait for that child to exit. Its 128 MB old-space heap limit is not a total memory or
subprocess sandbox. Health extensions are limited to 16 KiB of UTF-8 JSON per plugin.

Composition keeps the synchronous C1 interface: an uncached registration probe pauses the lobby for up to 5 s per
plugin (`SP_SCRIPT_PROBE_MS`, 500–60000: raise it on a slow machine, where starting the engine and SES takes longer),
including vanilla rooms — once per plugin version and settings, since results are cached. Probes use SIGKILL and cache successes/failures by plugin, lock, source descriptor and
settings (256 recent results). The explicit local `node tools/plugin.mjs test <id>` command authorizes execution
without server mode or trusted-pin checks; it is not evidence that those files match the production pin.
Full SDK, pinning, consent and limitations:
[PLUGINS §13](PLUGINS.md#13-scripts-p3a).

Node 22's `--permission` **does not restrict the network** (TCP/UDP/DNS/listening may all be available). Symlinks inside the install root pointing outside also
widen the readable scope: don't put such links in the install root, including externally linked node_modules, npm link and config/storage links. Use a container or
network namespace to restrict outbound and private-network access, and set OS memory/CPU limits. The parent process re-checks the shape and length of IPC such as logs, startup errors, sent frames and RPC replies
(DESIGN §32.11), but Node has already decoded the IPC before the check, so this can't be claimed as immunity to memory bombs or message floods.

## 11. Match records (optional, Fish Edition)

A server can keep an anonymous record of every finished match, for statistics: human vs. AI win rates per difficulty,
lobby rule and strategy, the SPA-CC Risk curve, how players spend their prep. **Off by default**: without the setting
nothing is recorded or written.

Turning it on: the environment variable `SP_RECORDS`, e.g. `SP_RECORDS=on npm start`. For the Windows background service (§1.4), add the line `set "SP_RECORDS=on"` to `scripts\service.env.cmd` (running the installer again rewrites that file); for systemd, an `Environment=SP_RECORDS=on` line.

| `SP_RECORDS` | Records |
|---|---|
| unset, empty, `0`, `off`, `false`, `no` | off |
| `1`, `on`, `true`, `yes` | in `logs/records/` of the install directory (gitignored, like all of `logs/`) |
| any other value | in that folder (a relative path is relative to the install directory) |

The server log says `[records] match records on: <folder>` at start. Every finished match writes one file,
`<folder>/<YYYY-MM-DD>/<random id>.json.gz` (gzipped JSON, about 10 KB for a solo match and 30–35 KB for a 4-seat
co-op match). The file and folder times are set to that day's midnight (UTC), so an archive of the folder doesn't date the matches either. Test rooms are never recorded. Any set of these files is a valid data set: to share your data, zip a
day's folder (or several) and send it.

**Disk usage cap**: `SP_RECORDS_MAX_MB` (default `100`). After every match write, and once at startup, the server
deletes the oldest records — whole day-folders first, then individual files within the oldest remaining day — until
the folder is back at or under the cap; lowering the value takes effect on the next restart. This only runs while
the server process is up; it is not a separate background job.

**What a record holds**: the app version and the date; the mode, difficulty, lobby rules, the content hash of plugin
rooms, and the seed; per seat (`s0`–`s3`): human or AI, strategy, rounds passed, title and the end-screen statistics;
the outcome; every action that changed the game, in order, without times (buys, sells, refreshes, level-ups, moves,
equips, Arts, rewards, draft picks, AI takeover on or off; an action made by the AI for a seat is marked), every shop
roll and every operator or item gained; a row per round (LP, shop level, funds, board, bonds, layers); and every
battle's spec with the digest of its result; every round has its row, including the one the match ended in and a Final Assault won before the Hidden Core. The battles are deterministic, so a battle replays from its spec.
(fork) The bot benchmark (`tools/botbench.mjs --records`) writes the same records in a detail mode (`detail: 1`), with
Funds income by source, the bench, the AI role, each battle's time and end, the boss outcome and the joint defence's
detail (fields: the header of `server/match/records.js`); a server never turns detail mode on. With `--trace` as well,
each record gets a `.trace.jsonl.gz` beside it: the PRTS bot's lineup decisions and hook counters (who decided each hook call, what legacy did in it; `server/match/botPrtsTrace.js`), at
most 20 MB of JSON lines per game; the botbench workflow's `trace` input uploads them as `traces-*` artifacts.

**What a record never holds**: player names or ids, room codes, IP addresses, tokens, browser or device details, times
of day (only the date), emotes or chat, the "Report a problem" text. Seats are only `s0`–`s3`, human or AI: nothing
links a player's matches to each other.

Reading them: `node tools/records.mjs [folder…]` (default `logs/records`) prints tables (matches per mode and
difficulty, human vs. AI seats, by lobby rule, by Risk, by strategy, human prep activity per round); Matches that ended before their first battle (everyone left during the briefing or the drafts) are counted apart and left out of the tables. `--json` gives the
same numbers as JSON; `--verify` replays each recorded normal battle from its spec with this checkout and checks it
gives the recorded result. A record of this version that differs is an error; records of other versions are replayed
too, but a gameplay change between versions may explain a difference, so theirs are listed apart as "maybe" and do not
fail.

**Admin dashboard** (fork, GitHub #249): a browser page at `/admin/` to download and delete records without ssh-ing
in. Off by default — set `SP_ADMIN_TOKENS` to `name:token` pairs separated by commas to turn it on, e.g.
`SP_ADMIN_TOKENS=fish:<30+ random characters>,yuri:<30+ random characters>`; each token must be at least 20
characters, or the server refuses to start the dashboard at all (loudly, at startup) rather than accept a weak one.
Open `/admin/` and log in with one of those names and its token — a password manager can save the pair like any
other login form, and the token field stays masked on screen either way.

- `SP_ADMIN=off` turns the dashboard off regardless of `SP_ADMIN_TOKENS` — a separate kill switch for when you are
  not sure it is ready for your server, without losing the tokens you already generated. Unset `SP_ADMIN_TOKENS`
  has the same effect (the whole path 404s, exactly like the plugin studio when `SP_STUDIO=off`), but keeps nothing
  to restore if you turn it back on.
- Every request to `/admin/` must be HTTPS, or come from the local network — plain HTTP from the open internet gets
  a plain 403, so a login token or the session cookie it grants never has a path to leak in the clear.
- The page charts how much disk space (or how many games) the match records folder is using, one bar per day; drag
  across the chart to select a day range, then "Download selected" (or "download all time" / "last 7 days") for a
  zip of just those days.
- "Delete the records I just downloaded" removes exactly the files that completed download covered — never a
  blanket wipe, and only for the admin session that made it.
- Every login, download and delete is written to the server log with the admin's name.
