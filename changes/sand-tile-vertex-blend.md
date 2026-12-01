## 2026-12-01

### Sand maps: patterned tiles sit partly under sand

- The sand maps' patterned floor tiles are now drawn partly buried under drifted sand, as in the game: the tile shader
  blends toward the sand colour where the map's vertex colours say so, flattening the bump and the shine there.
- Before: every patterned tile showed clean. The extractor read the meshes' vertex colours as 0 or 255 only, so the
  blend would have buried every tile in full, and the shader left it out.
- The scene record version is now 5: `node tools/setup.mjs` asks once to re-extract the scenes (`--scenes`).
- Contributed in [#26](https://github.com/YuriRestia/Stronghold-Protocol-EN-translation/pull/26), thanks to @rumyndra.

Kind: player

Server cost: none (client shader; the scenes need extracting again)
