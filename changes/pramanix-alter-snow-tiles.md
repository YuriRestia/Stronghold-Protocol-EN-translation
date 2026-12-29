## 2026-12-13

### Pramanix the Prerita's snow shows on the tiles

- Pramanix the Prerita's snow now covers each snowy tile as in the game, in three looks for 1, 2 to 4 and 5 layers, and goes away when an enemy walking off the tile clears it; her Ambience Synesthesia outfit shows its own snow [src: docs/design/client.md §Official battle effects]. Before, the tiles showed no snow at all, only a brief pale circle at her feet each time she laid a layer.
- Her snow no longer falls on shooting platforms, which count as high ground in the game; snow under a standing barricade crate stays hidden behind the crate until the crate breaks, and 3D scenery props (benches, trees, umbrellas, walls) occlude snow to the exact scene mesh without cutting into neighboring tiles [src: official trap_1106_achplat, trap_1105_accrate, Tile.RefreshTileOptionsViaToken, and docs/design/client.md §Official battle effects].
- In her Ambience Synesthesia outfit, the frozen protection point her S2 makes now shows the outfit's own ice, as in the game [src: docs/design/client.md §Official battle effects].
- Fixed her S3 cyan mountain lure marker (`sbell2_skill_03_hint`) so it appears on attracted enemies' heads instead of Pramanix herself, capped `sbell2_skill_03_flow` at 10.5 s (stopping looping outfit particles after the lure ends), prevented `bodyScale` from leaking onto bone-mounted `sbell2_skill_03_buff_03`, allowed S2 attack cast effects (`sbell2_skill_02_start_01`) to finish their clip past 0.6 s, and fixed a 0.33 ms cast rounding mismatch in `windup.js` that played her S3 attack effect twice per attack and cut her S3 attack follow-through short [src: official config/buff_template_holder.ab, sbell2_skill_03_flow_ambiencesynesthesia#8, and public/js/render/app/windup.js].
- Fixed stretched-billboard orientation collapsing particles with `startSpeed = 1e-7` onto camera-right (`geom.js` / `gpuparticles.js` cutoff lowered to `1e-12`) so her outfit S3 hit effect's 4-pointed golden diamond star radiates symmetrically, and wired her official T1 snow-step (`sbell2_buff_01_hit_01`) and S2 snow DoT (`sbell2_buff_01_hit_02`) hit effects via innermost template matching in `TalentFx.buffRows` so snow ticks no longer stack generic procedural Arts sparks onto her S3 hits [src: official sbell2_skill_03_hit_ambiencesynesthesia#8, index.json units.char_1046_sbell2.talents["1"]].
- Fixed `ShapeModule` mesh emission (`m_MeshSpawn` Loop/PingPong/BurstSpread vertex/edge/triangle sequencing and birth-time evaluation in `shapes.js` and `psys.js`) so every corner of Pramanix the Prerita's Ambience Synesthesia S2 and S3 range (`sbell2_range_ambiencesynesthesia#8` and `sbell2_skill_03_range_ambiencesynesthesia#8`) displays its vertical 5-star pillar instead of dropping corners; also covered her S1 `frostNova` procedural burst with official S1 cast/hit VFX (`skchr_sbell2_1` in `FX_COVER`) and wired T2 `sbell2_revive` onto `'blessing'` (`TalentFx.fx`) [src: official sbell2_range_ambiencesynesthesia#8, sbell2_skill_03_range_ambiencesynesthesia#8, index.json skchr_sbell2_1 and char_1046_sbell2.talents["2"]].
- Wired Pramanix the Prerita's remaining official SFX banks in the asset plan and kit fx triggers (S1 `frostNova`, S2 strike release + toggle close, T1 snow refresh & snow-step damage, S2 snow DoT, and T2 revival) [src: official .cache/gamedata/excel/audio_data.json].

Kind: player

Server cost:

| Measure | Typical | Worst case |
|---|---|---|
| Bandwidth out / in, per player (client combat, the default) | 0 / 0 MB/s [src: docs/design/network.md §14: b.snap is not sent for combat in client mode] | 0 / 0 MB/s [src: same] |
| Bandwidth out / in, per room (4 players, client combat) | 0 / 0 MB/s [src: docs/design/network.md §14] | 0 / 0 MB/s; legacy mode: 4 × 0.006 = 0.024 MB/s (estimated) [unverified] |
| Bandwidth out, per watched field with her, legacy `SP_COMBAT=server` only | 0.0024 MB/s: about 12 tiles × 9 B + 10 B per snapshot at 20 Hz (estimated) [src: data/chess.json chess_char_6_02_b rangeGrid 13 tiles] | 0.006 MB/s: 32 tiles with S2's 20 spreads (estimated) [src: data/chess.json chess_char_6_02_b skill bb talent@max_cast_tile_count] |
| Bandwidth out, 300 players, legacy mode only | 0 MB/s in client mode [src: docs/design/network.md §14] | 1.8 MB/s (156 GB/day) if all 300 watch a field with her at 5 layers, before deflate (estimated) [unverified] |
| Server CPU | 0 % in client mode; legacy: one Map walk of ≤ 32 entries per snapshot (estimated) [unverified] | under 0.1 % of one core (estimated) [unverified] |
| Memory | 0 MB [src: server/sim/snapshot.js tileStackView builds the list per snapshot and keeps nothing] | 0 MB |
| Disk | 0 MB/day [src: no file writes] | 0 MB/day |
| Bot budget | 0 ms/round [src: no bot code changed; the list is built only when a snapshot is taken] | 0 ms/round |

- Cap: at most 399 rows per unit (`TILE_STACK_MAX`, every tile of the 19 × 21 field) [src: server/sim/snapshot.js TILE_STACK_MAX]; in practice her range plus S2's 20 spreads.
- Estimated from the row size; client combat sends no snapshots, so the headline is 0.
