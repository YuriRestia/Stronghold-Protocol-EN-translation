## 2026-12-12

### Releases: art edited without changing size, and art the game no longer uses

- The release's art step now compares the content of files that have the same size on the PC and the server (the art
  hashes both sides already keep), so an edit that keeps a file's size is uploaded too. Before, only the size was
  compared and such an edit never left the PC.
- After the upload it lists the art no version on the server needs any more (not the new one, the running one, or one
  kept to go back to) and, on a typed y, moves it out of the art folder into the release backups. Before, nothing was
  ever removed, and the preload kept offering those files to players.

Kind: internal

Server cost: none (release tooling only; no game server code changes)

Operator notes:

- Live on 2026-12-12: 550 unused files, 105 MB, mostly the old `outfit/art/` folder (538 files) replaced by
  `outfit/art2k/` on 2026-11-24, and 1 file edited at the same size [src: Dev 109's read-only comparison of live's file
  list and hash cache with the PC, 2026-12-12].
- Moved files go to `/root/release-backups/<time>-unused/` and leave with the backup rotation (the newest 5 folders
  stay). Back: `sudo cp -al /root/release-backups/<time>-unused/public/. /opt/stronghold/app/public/`.
- The running version keeps the moved files in its preload list until it stops, so a player preloading between the
  release and the activation may see a few files fail; the next preload, on the new version, no longer lists them.
- Each round reads the server's hash cache, about 7 MB [src: live's `.cache/asset-hashes.json`, 7,344,687 bytes on
  2026-12-12]; files it has no current record of are hashed there at the lowest priority.
- `public/assets/local/` is only reported, never moved: the PC makes it, and an older version's code may name a file
  there directly.
