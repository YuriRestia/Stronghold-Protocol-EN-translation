## 2026-12-15

### Sandbox Docked Studio Layout & Operator/Item Workflow Overhaul

- Converted `public/dev/sandbox.html` into a docked/detachable studio grid (`.sb-studio`) with collapsible and floating Left Workbench (`336px`) and Right Unit/Inspector/Meter Dock (`372px`), keeping all 10 bench slots and board units uncovered with zero transition lag.
- Consolidated the Left Panel into 4 tabs (`Squad`, `Wave`, `Match`, `Replay`) with contextual Unite/Boss sections, a `Wave Source` selector (`Live Match`, `Dummy`, `Saved Preset`), and a slim 1-row bottom battle bar with a `View ▾` popover.
- Added 1-click operator `+ Auto-Place` and upgraded Operator Palette (`Normal | Elite`, `Auto-Place | To Bench`, `Keep open`, Tier/Custom/Bond-vs-Flat filters, `+ Deploy Bond`, placement badges) alongside a dense searchable item grid with clickable slot pills.
- Added `BattleUnitView` and facing-direction buttons directly in the Right Unit Panel while preserving board drag/drop/facing-wheel interactions and URL/E2E compatibility.

Kind: internal

Server cost: none (dev-only browser UI under public/dev/; no server, network or bot code)
