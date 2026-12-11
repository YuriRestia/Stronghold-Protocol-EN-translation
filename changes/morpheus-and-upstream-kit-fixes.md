## 2026-12-12

### Morpheus joins the custom operators

- Morpheus, a 6★ Shaper Caster from the Chinese server, can now be picked in the tier 5 and tier 6 custom slots, with all
  three skills, both talents and her SOC-X module. Her summon, the Coretton, appears when enemies fall in her range.
- Her kit starts from the one the original Stronghold Protocol project wrote and follows the Chinese game client's own
  rules: a stacked Coretton is healed to full, hits once more per stack, and loses a stack instead of falling; summons
  and rebirths queue one at a time and stack a Coretton when the limit is reached; S1's bonus multiplies its damage. Her
  English texts follow arknights.wiki.gg until the global server releases her.

### Fixes to custom operators from the original project

- Ch'en S3 and Irene S2 now wait for a ground enemy they can hit, and Ch'en the Dawnstreak S2 and Irene S3 for any enemy
  they can hit, before they fire (the official skill triggers). Before: Ch'en S3 and Irene S2 could fire on enemies they
  could not select.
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

Kind: player

Server cost: none (battle rules and data only; battles run in the players' browsers)

Operator notes:

- The default version's operator tables moved to CN 2.8.01 (`tools/versions/act2autochess.mjs`); its two new shop-chess
  modules stay out (`excludeModules`). Morpheus's art and voice are not in `data/assets.json` yet.
