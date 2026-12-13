## 2026-12-13

### Dev sandbox: jump to a moment, a timeline, and slow motion

- The sandbox's battle bar has a "Jump to" row: type a battle time in seconds or a tick, step back or ahead 5 s / 1 s (or 10 / 1 ticks), and the battle lands paused on that exact tick. "Start here next time" puts `&at=` in the link so the page opens there [src: public/dev/sandbox.js REL].
- Under it a timeline of the battle: click or drag to jump, with markers where the own operators cast their skills and summons appear (the "Markers" list picks whose). A marker click finds its exact tick.
- A 0.1× speed button (and `&speed=0.1`) for slow-motion effect checks; a speed switch mid-battle now takes hold at once instead of drifting for a few seconds [src: public/js/render/app.js setLocalFeed].

Kind: internal

Server cost: none (dev page and client rendering clock only; no server, network or bot code)
