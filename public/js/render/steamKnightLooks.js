// public/js/render/steamKnightLooks.js — the Steam Knight slice's look picks for his blasts and shells: one table read by
// both the sandbox panel (its named dropdowns, dev/sandbox-steamknight.js PICKS) and the render (steamKnightFx.js). Looks
// only: the sim passes the picked number through on its events (airHit / artyHit `blast`, artyShot `shell`).
// Every blast is an official client effect, played at its own size. The candidates are the ones the user was shown
// (Dev 65's explosion clips, 2026-11-28); names come from the EN tables by id (enemy_handbook_table, character_table,
// skin_table), an outfit missing from EN by its CN name.

/** [id, effect key, name] — the id is what the panel and the sim carry; never reuse one. */
export const SK_BLASTS = Object.freeze([
  [1, 'enemy_emppnt_attack_01_hit', 'Imperial Artillery Targeteer hit'],
  [2, 'enemy_acstmr_explode', 'Armor Piercer explosion'],
  [3, 'enemy_vtsk_skill_01_hit_01', 'Armor of the Empire shell hit'],
  [4, 'enemy_uacann_attack_hit_01', 'Army Light Artillery hit'],
  [5, 'enemy_mnctpt_attack_hit', 'Handmade Catapult hit'],
  [6, 'enemy_nhtank_attack_hit_01', 'Sarkaz Wither Tank hit'],
  [7, 'enemy_stmgun_attack_hit', 'Londinium Mobile Defense Artillery hit'],
  [8, 'enemy_stmgun_skill_hit', 'Londinium Mobile Defense Artillery skill hit'],
  [9, 'enemy_acfort_attack_hit', 'OpFor: BlackCloud hit'],
  [10, 'enemy_acfort_skill_02_hit', 'OpFor: BlackCloud skill hit'],
  [11, 'enemy_actrpb_skill_b_hit', "'Gunshatter' skill hit"],
  [12, 'enemy_cqbw_attack_01_hit', 'W (enemy) hit'],
  [13, 'enemy_cqbw_skill_02_hit', 'W (enemy) skill hit'],
  [14, 'enemy_vtlionk_skill_01_hit_01', 'Alistair, Final Flame of the Empire: skill 1 hit'],
  [15, 'enemy_vtlionk_skill_02_hit_01', 'Alistair, Final Flame of the Empire: skill 2 hit'],
  [16, 'enemy_dwlock_skill_hit_02', 'Sarkaz Royal Court Caster skill hit'],
  [17, 'enemy_reid_attack_02_hit', "'Hateful Avenger' hit"],
  [18, 'enemy_mhslim_attack_hit', 'Blazing Originium Slug burst'],
  [19, 'enemy_sfhu_attack_hit_range_01', 'Fountainboil hit'],
  [20, 'enemy_ftsjc_boom_01', 'Burning Vine burst'],
  [21, 'enemy_ftzlc_boom_01', 'Cabbage Seedling burst'],
  [22, 'horn_skill_03_hit_02', 'Horn S3 hit'],
  [23, 'horn_skill_03_hit_02_epoque#24', 'Horn S3 hit, outfit To Effloresce Whitely'],
  [24, 'horn_skill_03_hit_02_epoque#59', 'Horn S3 hit, outfit The First Gleam'],
  [25, 'jesca2_skill_03_hit_02', 'Jessica the Liberated S3 blast'],
  [26, 'jesca2_skill_03_hit_02_cfa#1', "Jessica the Liberated S3 blast, outfit 'Ride to Davistown'"],
  [27, 'cqbw_skill_03_hit', 'W S3 hit'],
  [28, 'cqbw_skill_03_hit_epoque#7', 'W S3 hit, outfit Fugue'],
  [29, 'cqbw_skill_02_hit_01_epoque#7', 'W S2 hit, outfit Fugue'],
  [30, 'phenxi_skill_03_hit_witch#4', 'Fiammetta S3 hit, outfit Divine Oath'],
  [31, 'phenxi_skill_02_hit_02_boc#9', 'Fiammetta S2 hit, outfit Judgment Day'],
  [32, 'reed2_skill_03_hit_epoque#30', 'Reed the Flame Shadow S3 hit, outfit Curator'],
  [33, 'reed2_debuff_boom_01', 'Reed the Flame Shadow burst'],
  [34, 'token_mgllan_skill_03_hit_02_epoque#60', 'Magallan S3 missile hit, outfit Beneath the Bark'],
  [35, 'token_mgllan_skill_03_hit_kitchen#1', 'Magallan S3 missile hit, outfit Shaved-Ice Memories'],
  [36, 'wisdel_skill_03_hit_02_sale#14', "Wiš'adel S3 hit, outfit Supernova"],
  [37, 'wisdel_skill_03_hit_game#9', "Wiš'adel S3 hit, outfit I am Wiš'adel"],
  [38, 'token_ironmn_pile3_skill_03_hit', 'Stainless S3 device hit'],
]);

/** Today's picks: the missile's own blast and the Armor Piercer's (the user's pick, 2026-11-28). */
export const SK_MISSILE_BLAST = 1;
export const SK_SHELL_BLAST = 2;
/** The Armor of the Empire hit: its own falling shell is hidden when it plays (steamKnightFx.js HIT_NO_SHELL). */
export const SK_EMPIRE_HIT = 3;

/** [id, name] of the artillery's shell (going up and coming down). */
export const SK_SHELLS = Object.freeze([
  [1, 'Armor Piercer shell'],
  [2, "Armor of the Empire's own steam shell (the old one)"],
]);
export const SK_SHELL = 1;

/** The effect key of blast `id`, or null. */
export const skBlastKey = (id) => SK_BLASTS.find(([i]) => i === Number(id))?.[1] ?? null;
