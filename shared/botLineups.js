// shared/botLineups.js — (fork) the strategy lineups the bot sweeps force, for the live match theater's start form
// (public/js/replay/theaterApp.js): a copy of tools/botbench-suites.mjs TOP_TEAM_LINEUPS and of the `notouch` entry
// of its all3 pack, served under /shared/ (tools/ is not served). test/match/replay-live.test.js compares them with
// tools/botbench-suites.mjs, so the two cannot drift. Band ids only (data/bands.json), in seat order.

/** No Touch lineup (botbench all3 `notouch`: `0:band_justin,1:band_mlyss,2:band_duyaoy,3:band_cannot`). */
export const NO_TOUCH_LINEUP = Object.freeze(['band_justin', 'band_mlyss', 'band_duyaoy', 'band_cannot']);

/** The band lineups of the top 10% human teams (tools/botbench-suites.mjs TOP_TEAM_LINEUPS, same order). */
export const TOP_TEAM_LINEUPS = Object.freeze([
  ['band_amedic', 'band_damaztic', 'band_duyaoy', 'band_jesica'],
  ['band_amedic', 'band_duyaoy', 'band_lisa', 'band_malkie'],
  ['band_amedic', 'band_lisa', 'band_narant', 'band_orchid'],
  ['band_amiya', 'band_damaztic', 'band_jesica', 'band_lisa'],
  ['band_bldsk', 'band_damaztic', 'band_jesica', 'band_lisa'],
  ['band_bldsk', 'band_harold', 'band_justin', 'band_lisa'],
  ['band_cannot', 'band_cathy', 'band_duyaoy', 'band_jesica'],
  ['band_cannot', 'band_chen', 'band_mlyss', 'band_pepe'],
  ['band_cannot', 'band_chiave', 'band_ioleta', 'band_justin'],
  ['band_cannot', 'band_chiave', 'band_justin', 'band_narant'],
  ['band_cannot', 'band_chiave', 'band_mlyss', 'band_paganini'],
  ['band_cannot', 'band_damaztic', 'band_ducklord', 'band_paganini'],
  ['band_cannot', 'band_damaztic', 'band_duyaoy', 'band_lisa'],
  ['band_cannot', 'band_ducklord', 'band_jesica', 'band_mlyss'],
  ['band_cannot', 'band_duyaoy', 'band_fang', 'band_jesica'],
  ['band_cannot', 'band_duyaoy', 'band_justin', 'band_lisa'],
  ['band_cannot', 'band_emperor', 'band_ermengard', 'band_jesica'],
  ['band_cannot', 'band_ermengard', 'band_paganini', 'band_quintus'],
  ['band_cathy', 'band_jesica', 'band_lisa', 'band_paganini'],
  ['band_cathy', 'band_jesica', 'band_lisa', 'band_yu'],
  ['band_chen', 'band_duyaoy', 'band_lisa', 'band_mlyss'],
  ['band_chiave', 'band_duyaoy', 'band_jesica', 'band_lisa'],
  ['band_chiave', 'band_jesica', 'band_justin', 'band_mlyss'],
  ['band_chiave', 'band_jesica', 'band_mlyss', 'band_sciurus'],
  ['band_clementia', 'band_ducklord', 'band_jesica', 'band_lisa'],
  ['band_damaztic', 'band_duyaoy', 'band_sciurus', 'band_vodfox'],
  ['band_damaztic', 'band_fang', 'band_lmlee', 'band_paganini'],
  ['band_ducklord', 'band_jesica', 'band_lisa', 'band_paganini'],
  ['band_duyaoy', 'band_emperor', 'band_jesica', 'band_lisa'],
  ['band_duyaoy', 'band_emperor', 'band_orchid', 'band_pepe'],
  ['band_duyaoy', 'band_fang', 'band_jesica', 'band_qalaisa'],
  ['band_duyaoy', 'band_jesica', 'band_lisa', 'band_quintus'],
  ['band_duyaoy', 'band_jesica', 'band_mlyss', 'band_pith'],
  ['band_duyaoy', 'band_lisa', 'band_narant', 'band_paganini'],
  ['band_emperor', 'band_justin', 'band_lisa', 'band_sciurus'],
  ['band_emperor', 'band_justin', 'band_mlyss', 'band_pepe'],
  ['band_fang', 'band_justin', 'band_lisa', 'band_sciurus'],
  ['band_jesica', 'band_lisa', 'band_paganini', 'band_quintus'],
  ['band_justin', 'band_lisa', 'band_mlyss', 'band_paganini'],
  ['band_justin', 'band_lisa', 'band_mlyss', 'band_paganini'],
  ['band_justin', 'band_malkie', 'band_mlyss', 'band_orchid'],
  ['band_justin', 'band_mlyss', 'band_pepe', 'band_pith'],
  ['band_lisa', 'band_mlyss', 'band_narant', 'band_qalaisa'],
].map((l) => Object.freeze(l)));
