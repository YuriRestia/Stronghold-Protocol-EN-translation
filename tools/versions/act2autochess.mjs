// tools/versions/act2autochess.mjs — build profile of the default version, 第二期下半: 盟约·下半 (act2autochess) in its
// final state V2_2 (docs/DATA.md "Official versions (M0)", DESIGN §35.22). It is today's build: the tables of
// Kengxxiao/ArknightsGameData at the pinned commits, the research in docs/research/, the 下半-measured tables of
// tools/build-data.mjs, and no config.version (test/versions-default-guard.test.js).
// Pinned since 2026-11-02 (DESIGN §37.91): master's activity_table lost the 盟约 season (CN 2.7.91, 卫戍协议·规程), so
// every file stays at CN 2.7.81 (the commit data/*.json was built from since 0.2.3) except the operator tables, which
// bring in the 2.7.91 operators and modules. (fork, 2026-12-12) The operator tables moved to CN 2.8.01 for 莫菲丝
// (Morpheus, a 自选 pick, the owner's request); the two modules that commit adds for shop chess (引星棘刺 ALC-Y,
// 蕾缪安 DEA-X) stay out (excludeModules), and the only other change it brings is 塔露拉 S3's reworded text.

export default Object.freeze({
  id: 'act2autochess',
  season: 'act2autochess',
  pins: Object.freeze({
    default: '17759cc8cdf37388414145d16262a3a06f3ab25e',   // CN 2.7.81, 2026-10-08
    character: '9a71210244df6a1db918b9637a43418c4727a5fd', // CN 2.8.01, 2026-12-02: 莫菲丝 (Morpheus); 2.7.91 (08ba2aea) brought 冻河 / 国度 / 塔露拉, 4 modules
    // (fork) keywords only: the CN data of 2026-12-04 adds the 噩梦 term (ba.nightmare) 莫菲丝's skill texts at the
    // `character` pin already tag; build-data takes a term from here only when no earlier pin has it
    terms: '9aeb1e8b025ba6719a299dd915161b92a989af3e',     // CN 2.8.01, data 26-12-04-09-48-45 (gamedata_const termDescriptionDict)
  }),
  // (fork) modules of the 2.8.01 operator tables this version does not offer (tools/build-data.mjs loadContext)
  excludeModules: Object.freeze(['uniequip_003_thorn2', 'uniequip_003_lemuen']),
  adapters: Object.freeze([]),
  research: null,                // docs/research/
  tables: 'default',             // stock / shopDraft / tacticDraft / bountyDrafts as measured on 下半
  config: Object.freeze({ hiddenCore: Object.freeze({ single: 350, multi: 1200 }) }), // no rules: no config.version
  // the official skill triggers (技能策略) of the live client, in place of the pinned table's (tools/versions/
  // official-skill-triggers.json; server/plugins/officialUnitBuilder.js officialTrigger): every skill casts as in the
  // official mode, and none of the deliberate deviations applies (the owner's decision of 2026-11-10)
  skillTriggers: 'official-skill-triggers.json',
  expect: Object.freeze({ bonds: 23, bands: 40, visibleNonDiy: 112, triggerDeviations: 'official' }),
});
