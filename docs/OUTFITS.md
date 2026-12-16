# Outfits (时装) — fork feature

Players can dress operators in their official outfits. It's cosmetic only: the battle sim, the golden results and the
match never read an outfit. This feature exists on this fork only (upstream turned a skin system down).

## Rules

- Every player owns every outfit. There is no unlock and no shop.
- A choice is `{ [charId]: skinId }`, stored in the browser (`sp.pref.outfits`) like the loadout. It has its own JSON
  导出 / 导入 (`{ v: 1, kind: 'outfits', outfits }`, shared/outfits.js).
- An outfit replaces the operator's whole look, the E2 (golden) art included, as in the official client:
  - the avatar and the half-body portrait (the 干员调配 rows and header, the shop cards, the bench, the detail card)
  - the battle model (Front and Back)
  - the full artwork (the picker's preview)
  - its summons' looks (`tokenSkinMap`)
  - its own voice set, when it has one
- 默认 (no entry) keeps today's art exactly: E0/E1 art, E2 art when golden. The picker's 默认 card previews the E2
  artwork.
- Other players see your outfits, and you see theirs: on the field, their detail card, a watched teammate's bond popup
  and the result screen's lineups (`UnitThumb` `outfitOwner`). Bots wear the default look. A 补位 stand-in is another operator and wears nothing of
  the one it replaces (it wears its own outfit, if you chose one for it). A 自选 piece wears its pick's outfit.
- The picker: a click on a card wears it, and the preview always shows the worn outfit (no hover preview: hard to use,
  2026-10-12). The artwork takes most of the preview; a click opens it full size. The sprite is drawn at the battle's
  scale (320 skeleton units = a tile, half the box's height), not fitted to its setup-pose bounds, which effect
  attachments make 150–1665 units tall; the canvas follows its box (ResizeObserver).
- 自选编队 operators have no 干员调配 detail: a filled slot whose operator has outfits gets a 时装 button that opens the
  same panel in a dialog (screens/diy.js, OutfitDialog). The slot picker's detail also lists the outfits of the
  operator being picked (OutfitPickSection: compact cards + 预览 for the full panel). Like the voice language next to
  it, a click there wears the outfit at once; it is not part of the pick, so 取消 keeps it.

## Where things live

| Part | File |
|---|---|
| Outfit data (official zh_CN `skin_table`) | `tools/build-outfits.mjs` → `data/outfits.json` (committed) |
| Outfit names in other languages | `tools/build-i18n.mjs` (walks `skin_table`; CN-only names from `tools/i18n/fallback-outfits-en.json`, arknights.wiki.gg) |
| Art, models, voices | `tools/assets/plan.mjs` planOutfits → manifest `outfits` + the voice trees |
| Artwork WebP conversion | `tools/assets/downloader.mjs` convertImage (sharp, optional dependency) |
| Choice rules, export format | `shared/outfits.js` |
| Choice store, sync, resolvers | `public/js/ui/outfits.js` |
| Picker (干员调配 → 时装 switch; 自选编队 slot → 时装 dialog) | `public/js/screens/outfits.js`, `public/js/screens/diy.js`, `public/css/screens/loadout.css` |
| Model / picture by outfit id | `public/js/assets.js` (outfitRec, spineEntry, unitPictureUrl, hasBackSpine) |
| 2D avatar / portrait | `public/js/ui/assetUrls.js` (setOutfitPicker) |
| Battle model | `public/js/render/units.js` (`info.model`, `_modelId`; resolved by `ctx.outfitOf`) |
| Voice | `public/js/audio.js` (setOutfitVoiceResolver, outfitVoiceLine) |
| Battle sounds | `tools/assets/audio.mjs` (outfitAudioView), `tools/assets/plan.mjs` (`sfx.outfits`), `public/js/audio.js` (setOutfitSfxResolver, unitSfx) |
| Server | `shared/protocol.js` `room.outfits`, `server/lobby.js` outfits() + room.state `seats[].outfits` |
| Preload | `shared/resources.js` pack `outfits` (optional, off by default) |
| Outfit effects check (fork) | `tools/assets/outfit-fx-check.mjs` (run by `tools/fetch-assets.mjs`; "Adding outfits" below) |
| Tests | `test/outfit-fx-check.test.js`, `test/outfits.test.js`, `test/outfits-sync.test.js`, `test/render/outfit-model.test.js`, `test/ui/diy-ui.test.js`, `test/ui/outfits.e2e.test.js` |

## Data: `data/outfits.json`

`{ [skinId]: { id, charId, name, series, model, avatar, portrait, voice, tokens, layout } }`, one record per line,
sorted by charId and then by the table's order. It covers the roster's operators (data/chess.json) and the 自选编队
ones (data/backups.json `diy.operators`, also the 补位 stand-ins), and the same of every other official version
(data/versions/<slug>/): `outfitRoster`, which tools/fetch-assets.mjs uses for
the 默认 artwork too. Only outfits with a battle model are kept (every one has one). Build it with `node tools/build-outfits.mjs` (`--check` compares,
`--offline` uses the cache).

- `model`: `battleSkin.skinOrPrefabId`. fexli's folder is the same id with `#` → `_`.
- `voice`: `voiceId` when the outfit has its own voice set (a charword word key), else null. Several outfits can share
  one set (Mudrock's four use `char_311_mudrok#1`).
- `tokens`: `{ [tokenId]: tokenSkinId }`, only summons data/tokens.json or data/backups.json has.
- `layout`: the model's folders on fexli. `fb` = Front + Back. `front` = Front only: the client draws it facing away
  too, and no Back is planned, so no 404 on every run. `single` = one `Spine/` model for both directions. The build
  reads the folders from one GitHub API listing; without it, it keeps the current file's layouts.

## Assets: manifest `outfits`

```js
outfits: {
  chars:    { [skinId]: { avatar, portrait, art, spine: { front: Spine, back?: Spine } } },
  tokens:   { [tokenSkinId]: { token: tokenId, avatar?, spine?: Spine } },
  defaults: { [charId]: { art } },   // the operator's own artwork (E2, else E1): the picker's 默认 card
}
```

- Files live under `public/assets/outfit/`: `avatar/`, `portrait/` (PNG), `art2k/` (WebP) and `spine/<skinId>/front|back/`.
  The paths are `safeName`d (`#` → `_`).
- The artwork is yuanyan's `skin/<portraitId>b.png` (~3 MB). The download converts it to WebP, fitted inside 2048 px
  (the user's pick of 2026-11-23: a co-op room's wide card draws it up to 2,650 px wide on a 4K screen), alpha kept. The
  ledger records the converted size, so a re-run skips it; that is why the 2048 copies have their own folder (`art2k/`;
  the 1024 copies in `art/` are no longer referenced, `--prune` removes them). Without sharp, the job fails and the next
  run retries it.
- Outfit voice sets sit in the voice trees (`audio.voice`, `voiceJp`, `voiceEn`, `voiceKr`) under their word key
  (`'char_4064_mlynar_epoque#28'`). The dump's folder keeps the `#` (URL-encoded `%23`); the local folder is
  `safeName`d. A dub that lacks a line leaves it out. CN-only outfits have no EN dub yet, so their EN tree misses them
  and the client falls back EN → JP → 中文.
- Outfit battle sounds: audio_data names an outfit's twin of an operator's bank with the outfit's part of its skinId
  (`battle.ON_ABILITY_ON.char_377_gdglow.attack_sanrio#1`). The plan builds the operator's sound entry again with each
  picked bank swapped for its twin (same picks, the twin's file and pool) and keeps it as `audio.sfx.outfits[skinId]`
  when it differs. A unit wearing that outfit plays it; any other outfit plays the operator's. New official twins are
  picked up by the next asset build. Today: Goldenglow, Executor the Ex Foedere and Eyjafjalla (Sanrio outfits).
- Size (2026-10-12, 273 outfits): ~455 MB on disk (models 311 MB, portraits 33 MB, avatars 19 MB, artwork 91 MB).
- The `outfits` preload pack is optional and off by default. Unticked, each file loads when it is first used. Its saved
  files have their own remove button ("删除未勾选的时装", resources/index.js removeOutfitsPack), separate from the
  voices' ("删除未勾选的语音", voice packs only).

## Protocol

- C2S `room.outfits { outfits }`: `shared/protocol.js` isOutfitMap checks the shape (≤ 256 entries, each an outfit of
  its own operator). The lobby keeps the outfits `data/outfits.json` knows and stores them on the session and the seat.
  When they changed, it broadcasts `room.state`. Accepted in any phase: a running match shows the change at once. It is
  one of `HEAVY_TYPES` (server/net.js: ~2 per second, a burst of 6, per connection), so a modified client can't flood
  the room with broadcasts; the client debounces its edits and retries a `RATE` refusal.
- S2C `room.state` `seats[].outfits`: present only when the seat has a choice.
- The client (`installOutfitSync`) sends after every `welcome` and every edit (debounced 500 ms).

## Rendering

A unit's owner is its `ownerId` (sim UnitInfo, scout views). A piece without one is the player's own (the own prep board
and bench). `outfitModelOf(info)` gives:

- an operator: the owner's outfit for `info.spine` (the charId)
- a summon: the look one of the owner's outfits gives it
- otherwise null

`render/units.js` keeps `info.spine` for FORMS, sounds and voice. It draws `info.model` when the manifest has that model
(`_modelId`), else the operator's own model. The outfit is read once, when the view is built, so a change shows on the
views built after it (a new piece, the next battle); a unit already on the board keeps its look until then.

An outfit's own official effects are twins of its operator's effect prefabs, `<key>_<outfit>#N`
(`halo2_skill_03_start_01_striker#4`), in the operator's `battle/prefabs/effects/<code>.ab`, plus the skinpack's
`_replaceEffectPairs`. The local fx index lists them (`skinFx` by suffix, `skinPairs` by outfit id) and
`render/vfx/wiring.js` skinKey plays the twin for a unit wearing that outfit. Without them the outfit plays the
operator's own effects.

- **Whose outfit.** An effect on another unit or on the ground plays the twin of the unit it comes from (`playOn`
  `by`): a sim state row's src (`skillfx.js _states`: Dark Proton's S3 link on each locked enemy), a kit fx binding's
  owner, a projectile's attacker (`flipFrom`).
- **Its own mount points.** An outfit's model has its own Muzzle, HitPoint and Special points (Dark Proton's gun is
  shorter: its muzzle sits at x 0.53, the default model's at 2.45). The fx index lists them under the outfit id
  (`skins['char_1047_halo2@striker#4']`, `fx.py outfit_skins`, read from the outfit's battle prefab in
  `skinpack/<charId>.ab`; 309 outfits on 2026-11-27) and `wiring.js skinOfView` uses them for a unit wearing it, each
  point the outfit's prefab lacks taken from the default model's (19 outfits name fewer Special points).

## Adding outfits

New outfits arrive with a CN client update. Their effects come with the client's hot update
(`Arknights_Data/PersistentData/Bundles`), which `tools/local-extract/fx.py` reads before the shipped bundles
(`hot_root` / `ab_path`, as dynillust.py and voice.py do). No merged AB root is needed. On 2026-11-27, Dark Proton
(`char_1047_halo2@striker#4`) and Beneath the Bark (`char_248_mgllan@epoque#60`) first shipped without their 26 twins
because the last fx run had read only the shipped bundles.

1. `node tools/build-outfits.mjs` (the roster's new outfits from the zh_CN `skin_table`), then the names: official EN
   text if the EN tables have it, else an entry in `tools/i18n/fallback-outfits-en.json`, then
   `node tools/build-i18n.mjs`.
2. The effects, staged when `public/assets/` is shared with other checkouts (docs/ASSETS.md "Id scope"): copy
   `fx/index.json`, `fx/textures.json` and `data/local-fx.json` into a scratch folder, run
   `extract.py --only fx --fx-skins --fx-add-only --game <CN install> --out <stage>/public/assets/local --manifest
   <stage>/data/local-assets.json`, then copy the new files and the three merged indexes back. `--fx-skins` adds only
   the outfit twins of effects already extracted; `--fx-add-only` keeps everything there.
3. `node tools/fetch-assets.mjs --add-only` (art, models, voices), then `npm run assets:pool-snapshot -- --update`.
4. `node tools/assets/outfit-fx-check.mjs` must report no outfit. fetch-assets runs it at its end too and prints
   the outfits whose own effects the index lacks, or whose client effect bundle changed since the last fx run (the
   extractor's `.cache/fx/effects.json` against the client's files, hot update first), with the command above. It finds
   the client as setup.mjs does (`--game`, `SP_GAME_DIR`, the remembered one, the usual install folders on drives C–Z).
5. The card art framing (`data/card-art-framing.json`, docs/design/client.md): a new full art — a new outfit's, or a
   new operator's own (`outfits.defaults`) — shows unplaced on the room, result and Grand Alliance cards until it is
   framed. Run `node tools/card-art-framing.mjs --frame-new [--game <CN install>]` and commit the table with the art's
   `data/assets.json`. It frames every art with no entry, leaving every other entry as it is: `--register <scratch>
   --keep-registered --keep-stills --stills` (the face from its official portrait), then per art, with `<name>` its file
   name without `.webp`, `.venv-extract/Scripts/python.exe -I -B tools/local-extract/illust_framing.py . <CN AB root>
   --out <scratch>/frames.json --only <name>` (the client prefab's box), `--official <scratch>/frames.json --only <name>`
   (the tall cards) and `--reface <scratch>/frames.json --only <name>` (a face matched wrongly). Without the client or
   the extractor's Python it frames the wide cards only and exits 1. Dark Proton and Beneath the Bark were framed this
   way on 2026-11-27 (scores 0.908, 0.916), 莫菲丝's own art on 2026-12-12 (0.951).
   **Nothing unframed gets through** (the user, 2026-12-12: "I would like any new skin or artwork to go through that
   pipeline"; 莫菲丝 came in with her operator from upstream, not through these steps, and her room card showed her ear
   and hair bow): `node tools/card-art-framing.mjs --check` lists the arts with no entry; fetch-assets prints them at
   its end, `npm run merge:generated` exits 1 on them after a merge, and `test/ui/card-art-framing.test.js` fails on
   them in CI, from `data/assets.json` and the table alone (an art counts when the list names its portrait).
