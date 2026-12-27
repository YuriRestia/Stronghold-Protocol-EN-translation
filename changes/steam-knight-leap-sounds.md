## 2026-11-28

### Steam Knight slice: his leap plays the game's own sounds (dev sandbox only)

- When his airstrike picks its targets (the first wave of a leap's or the entrance's airstrike, once), the target mark sting and the lock-on play: his Hero Bomb's MarkMaxHpDes and BombAttack sounds, the mark at its bank's double volume. An artillery leap leaves them out: its opening already plays its own mark sound. [src: .cache/gamedata/excel/audio_data.json soundFXBanks battle.ON_ABILITY_HIT.HeroBomb[first_state].2, battle.ON_ABILITY_START.HeroBomb[first_state].3; public/js/render/steamKnightFx.js markDue]
- As his landing clip starts, his fall plays DownToTile's own sound, as the client times it: no pre-delay and no wait for a clip event (Skill_2_End_A has none), so it leads into the touchdown 0.4 s later. [src: client bundle battle/enm_pfb_18.ab enemy_1533_stmkgt HeroBomb[first_state] DownToTile _preDelay 0, _waitForAttackEvent 0; enemy_1533_stmkgt.skel Skill_2_End_A events; server/sim/content/steamKnight.js CLIP.landTouch]
- His take-off, the mark, the lock-on and the fall each play on their own bank's rules: pitch 0.8 to 1.2, at most 2 at once, the oldest giving way. Before, the take-off played at one pitch with no cap. [src: audio_data soundFXBanks HeroBomb[first_state].1-.4; public/js/audio.js playSteamKnight `leap`]

Kind: internal

Server cost: none (dev sandbox and client audio only)
