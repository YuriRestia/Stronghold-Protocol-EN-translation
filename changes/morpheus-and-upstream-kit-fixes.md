## 2026-12-12

### Morpheus joins the custom operators

- Morpheus, a 6★ Shaper Caster from the Chinese server, can now be picked in the tier 5 and tier 6 custom slots, with all
  three skills, both talents and her SOC-X module. Her summon, the Coretton, appears when enemies fall in her range.
- Her kit starts from the one the original Stronghold Protocol project wrote and follows the Chinese game client's own
  rules: a Coretton holds at most one stack (a further stack only heals it), a stacked Coretton is healed to full,
  blocks more, hits once more per attack, and loses its stack instead of falling; summons
  and rebirths queue one at a time and stack a Coretton when the limit is reached, choosing the one with the fewest
  stacks, nearest the knock-out first; a falling Coretton crashes into a random enemy within 2 tiles; S3's splash
  covers 1.5 tiles; S1's bonus multiplies its damage. Her English texts follow arknights.wiki.gg until the global server releases her.
- With official effects on, the Coretton looks as it does in the game: a little white cat-eared ghost (the game draws
  its model invisible and shows this effect instead), two ghosts with its stack, with a puff
  at each change; a falling Coretton vanishes at once in a puff, as in the game, and its crash into an enemy now shows
  as the game's ghost trail; Morpheus's attacks, skills and her Corettons have their official sounds. With official effects off, its model
  shows as before.

### Fixes to custom operators from the original project

- Ch'en S3 and Irene S2 now wait for a ground enemy they can hit, and Ch'en the Dawnstreak S2 and Irene S3 for any enemy
  they can hit, before they fire (the official skill triggers). Before: Ch'en S3 and Irene S2 could fire on enemies they
  could not select. Stainless's Prototype of Feist's Metal Crab counts for Ch'en S3 and Irene S2 as it does in the official game: it
  alone can set them off, and it takes their hits after every enemy.
- Clementia S2: huge enemies never ride the cabin, and riders are banished (cannot act, cannot be hit or blocked) and
  join the cabin only once it has passed them, as the official notes say. A rider that drops out (defeated, or cut off
  from the cabin) no longer frees its seat or its weight for another enemy until the next use of the skill, as in the
  official game. Before: its weight and seat were freed at once.
- Bellone: two Bellones on one enemy now keep their own Means stacks, and only the stronger DEF reduction counts.
- Toska: her talent's damage over time keeps the higher value when it is applied again.
- Territoriya S3: the burst on his Kingdom hits ground enemies only.
- Silence the Paradigmatic: her module's barrier mark is given again to an operator who is redeployed.
- Rosa S2 and Necrass S2 are interrupted only by a real Stun, not by Sleep or being Levitated.
- Viviana's module damage counts as additional damage, not damage over time, so effects that skip additional damage
  skip it too. Angelina the Mellow Wish's extra hit no longer reacts to additional damage.
- Wang's chess pieces no longer take damage from map terrain such as Active Originium.
- Saga S2 no longer acts on enemies that are immune to it.

### Fixes to shop operators from the original project

- Skills that used a generic stand-in now work as written: Vigna, Akkord, Kjera, Beeswax, Ptilopsis and Record Keeper
  S1, Swire's alternate S2, Civilight Eterna S1 and S2, Nymph S1 and S3, Warfarin S2, Gavial the Invincible S1, S3 and
  her module, and more.
- "ATK increased to X%" effects now raise the attack before DEF, as in the official game (Blemishine, Vigil, Kroos the
  Keen Glint, Gladiia, Gavial the Invincible, Bagpipe, Pepe).
- Passenger S3 and Degenbrecher S2 and S3 wait for an enemy they can hit before they fire.
- Earthspirit S2 now slows enemies; Enforcer's long stun needs a high tile; Rose Salt S1 no longer sets off her S2;
  Hoshiguma S3 cuts the tile in front 0.4 seconds after it starts and then once a second
  [src: server/sim/content/kits/ops/chess_char_4_17-hsguma.js:15], and a Stun, Freeze or Sleep
  ends the cutting for the rest of the skill, as in the official game; Civilight Eterna's motes circle at the game's own
  speeds, about 57 degrees a second and 52 on S2's wider ring
  [src: server/sim/content/kits/ops/chess_char_5_09-cetsyr.js:23]; Skadi the Corrupting Heart S3 can now knock her out, as officially;
  Thorns the Lodestar S2 also cuts regeneration; Wild Mane's discount survives the free opening placement; Swire the
  Elegant Wit's champagne bombs leave with her; Exusiai's blessing goes to one ally per deployment and is taken back
  when she leaves; two copies of an aura keep the stronger one.

Kind: player

Server cost: none (battle rules and data only; battles run in the players' browsers)

Operator notes:

- The default version's operator tables moved to CN 2.8.01 (`tools/versions/act2autochess.mjs`); its two new shop-chess
  modules stay out (`excludeModules`).
- Morpheus's and the Coretton's effects come from the local client: after the merge, on the server's checkout,
  `python tools/local-extract/extract.py --only fx --fx-set used --fx-add-only --game <client AB root>` (adds 59
  prefabs, 19.7 MB, about a minute; it also adds one enemy the library lacked)
  [src: crew-docs/coretton-fx-stage.log, the staged run of 2026-12-12].
- The effects extractor now finds the CN client's hashed bundle names (since its 2026-12-04 update:
  `[uc]shaders.<hex>.ab`, every `charpack/<charId>.<hex>.ab`); before, a run on that client skipped every operator and
  exported its materials without shaders (black quads behind glows, effects cut by the floor).
