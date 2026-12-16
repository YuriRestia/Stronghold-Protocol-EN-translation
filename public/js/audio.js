// Audio manager (Web Audio): BGM per phase, UI SFX, per-unit battle SFX, operator battle voice. Never throws.
//
// Sources: data/assets.json → audio (docs/ASSETS.md):
//   bgm { lobby, prep, combat, combatAlts?: [ {intro?, loop}, … ], boss: { intro?, loop } },
//   bossBgm { [bossId]: { intro?, loop } },
//   voice { [charId]: { start, faceEnemy, select, place, skill1…skill4, squad, squadFirst, result*, gacha } },
//   voiceJp / voiceEn / voiceKr / voiceNative { [charId]: { …the same slots } } (日本語 / English / 한국어 / the
//   operator's own-language dub; settings 语音语言 and the per-operator override; see voiceLine / VOICE_TREES),
//   voiceNativeLangType { [charId]: 'ITA' | 'RUS' | … } (the official voiceLangType of the own-language dub: its label),
//   sfx.ui { click, buy, sell, refresh, freeze, levelup, merge, equip, ready, timer, yourTurn, … },
//   sfx.battle { deploy, tokenDeploy, charDie, tokenDie?, enemyDie, enemyHit, heal, killCoin, … },
//   sfx.units { [charId|tokenId|enemyId]: { attack?, hit?, skill?, die?, born?, mix?: { [role]: { p?, vol? } } } }
//   (`skills`, by skill index, replaces `skill` for a unit that has it: see unit()).
//
// - The AudioContext is created on the first user gesture (pointerdown/keydown/touchend), so browsers
//   never block or warn; everything requested before that is remembered (BGM) or dropped (SFX).
// - Channels: (fork) the official MainMixer (audioMixer.js) → master (mute); the settings volumes (0..1) drive its
//   music / voice / SFX control groups, and every sound plays at its bank's volume into its bank's mixer group
//   (manifest pools[id].group, units[id].groups / skillGroups, sfx.groups). Tab hidden ⇒ suspend.
// - BGM: `intro` then `loop` (1 s crossfade); switching tracks fades out/in (0.8 s). The same loop URL
//   keeps playing across phases (prep and combat share a track). While the music is silent — muted, or the BGM volume
//   at 0 — no track is downloaded (≈ 14 MB a match): the wanted one is remembered, another one playing stops, and the
//   track the screen wants then starts once the music is audible again (`setVolumes`; host bandwidth, layer 0).
// - 开战 BGM: `bgm.combatAlts` are the mode's own battle tracks (塞壬唱片 骑士之日 / 无畏者). The track is fixed per
//   round, not drawn: 无畏者 through rounds 1–7 and 骑士之日 from round 8 on (`combatTrackFor`, the official
//   schedule), so every client of a match hears the same one, a fight never switches track halfway through and the
//   联防 that follows a 作战 keeps its round's track.
// - 干员战斗语音 (`audio.voice`, user request): an operator says the official line of the moment it is in —
//   行动出发 start, 行动开始 faceEnemy, 部署 place, 作战中1-4 skillN and the settlement's 结算 result* (battle-only),
//   and 选中干员 select whenever the player taps an operator — in the prep, the shop and the hand too (the owner's
//   request of 2026-10-08 「添加一下干员点击上去的语气一样的语音」, which lifts 2026-10-03's 「整备阶段不需要干员语音」 for
//   this line only). Voices are seconds long and a battle deploys eight
//   operators, then fires dozens of skills, so they run on their own channel (own gain, settings 干员语音) through
//   VoiceGate: one line at a time, a global gap, a per-unit per-slot cooldown, and a higher-priority line taking the
//   channel over — the official scheduling of `audio_data.json battleVoice.voiceTypeOptions` (a tap's 选中 line skips
//   the gap: VOICE_TAP_SLOTS). Dubs: 中文 `audio.voice` (default), 日本語 `audio.voiceJp`, English `audio.voiceEn`,
//   한국어 `audio.voiceKr` and the operator's own-language dub `audio.voiceNative` (settings 语音语言, the 本土语言
//   switch and the per-operator override; not tied to the interface language). A line the chosen tree or the host
//   lacks falls back to the Chinese file of the same name (voiceLine).
// - Battle SFX from `b.ev` tuples (`handleBattleEvents`): attack / hit use their official bank's maxSoundAllowed,
//   popOldest, and the played file's minPitch / maxPitch / delay (audio_data.json, #680). Aliases share a pool; distinct
//   banks sharing a file do not. The MAX_VOICES ceiling is the official client's 32 real voices (fork).
//   [ASSUMED] The remake's 160 ms per-unit cooldown and 45 ms per-URL gap remain on top to guard high game speeds (user OK 2026-12-12);
//   sounds without pool metadata keep the legacy two-copy cap.
//   A `['skill', id, 1]` that arrives before its
//   unit is known is held and played once the unit is tracked (`pendingSkill`): a unit that casts inside its own deploy
//   tick emits that first cue before its `['spawn', unitInfo]`, and dropping it left the one cast silent while every
//   later one played (GitHub PR #292 by @LimitlessHPPK).
// - (fork, 2026-12-12) The swing (a unit's attack bank, the client's ON_ABILITY_START) rings when its attack cast starts
//   (['atkCast', …], server/sim/ai.js), the hit ('atk') windUp later plays only the impact; an attack with no cast
//   swings at its 'atk' as before. The official START delays (阿米娅 0.35 s, 陈 0.6 s) count from the ability's start.
// - Impact sounds (user playtest #4 item 6): a 'dmg' plays the `hit` sound of the unit whose hostile attack ('atk' on a
//   unit of the other side) aimed at the target — once, within IMPACT_WINDOW_MS, and only for phys / arts / true damage.
//   A heal "attack" ('atk' of a healer on an ally, chain heals) never makes the healer the author of the next damage
//   on that ally (纯烬艾雅法拉's heals made every later hit on a healed ally ring her impact sound), element gauge fills
//   and DoTs play none, and a chain bounce ('chain' / 'chainHeal': its first id is the previous target) plays no attack
//   sound of that target. An operator's attack / hit sound that is a skill-mode file of its own (official names end in
//   `_n` for the normal attack, `_d` / `_h` / `_s` for its skill modes — the manifest picked 纯烬艾雅法拉's S3 impact
//   p_imp_gtshpbrnch_s as her `hit`) never plays for a normal attack (normalAttackSfx).
// - The attack sound of the RUNNING skill (`attacks`, 技能1 / 2 / 3 = `_d` / `_h` / `_s`): an operator whose every attack
//   belongs to a skill mode has no normal attack bank at all — 司霆惊蛰 (解放者: she only attacks while a skill runs) was
//   completely silent when she attacked (report 「三技能攻击没有音效」). The manifest then carries that mode's own file
//   per skill index (`attacks`, tools/assets/audio.mjs pickModeAttacks) and it plays while the skill is active, from the
//   `['skill', id, 1]` / `0` events; a unit with a normal bank too (能天使 S2 过载模式, 史尔特尔 S2) keeps that bank
//   outside the skill. Being the official file of that very skill, it is not the normalAttackSfx case above.
// - …and its impact (`hits`): a mode's swing is not always the whole difference — 赤刃明霄陈 S3's slashes swing
//   p_atk_hljdswd_s AND land p_imp_hljdswd_s, while her normal attack uses p_atk_hljdswd_n / p_imp_hljdswd_n
//   (report 「开启三技能后斩击音效应该和普通攻击不一样」). Same mechanism and the same window: the `hit` of an attack
//   aimed while the skill ran — the attacker's state travels with `lastAttacker`.
// - The official bank mix of a unit's own attack / hit / die / born sound (`mix`, tools/assets/audio.mjs bankMix; community
//   report #30): it plays with chance `p` — 猎狗pro / 深池侦察犬's attack bank is 80 % silence, so they bark on about one
//   attack in five (never replaced by the generic enemy sound) — at its base gain × `vol`, capped at 1: an official volume
//   below 1 is quieter (妖怪's 0.7), none is louder than before (unitGain).
// - Deaths/deployments follow the official per-class defaults (unitSoundClass): only operators play the
//   operator-knocked-down sound; summons use the token sounds; a summon used up by its own effect (fx `consumed`,
//   香槟炸弹) plays its impact sound instead of a death sound.
// - A prep piece that plays its Start clip again (render/units.js land(), PR #416: the round start's replay of the own
//   board, a purchase, a move onto or across the board) makes its battle deploy sound once (`deployCue`): the same file
//   and gain through the SFX channel's volume and mute, in its own voices (LAND_VOICES) instead of the battle limiter —
//   a full pool hands the oldest landing's voice to the newest, so every piece of the chain is heard.
// - Buffers are fetched once and cached (LRU); failed fetch/decode ⇒ silent (logged once as a warning). A cosmetic
//   plugin's sound that fails (DESIGN §32 P1a) is reported (`onFailed`, main.js: the cosmetic layers — its entry falls
//   back to the art beneath it) and the entry the manifest names then plays instead, once: the BGM track, the voice line
//   of the same slot, the same UI / battle / unit sound, the bond cue (`fellBack`). When the manifest changes under the music (a room's
//   set arriving, a personal plugin switched — main.js), the screen's track plays again if its URLs changed
//   (`refreshBgm`; the same loop keeps playing).
//
// `bgmKeyFor(route, pub)` picks the track for the current screen/phase (main.js calls `audio.install()`,
// which follows the store).

import { sanitizeVoiceOverrides, voiceLangFor, VOICE_LANGS, VOICE_TREES, VOICE_PICKS } from './voicePrefs.js';
export { VOICE_TREES } from './voicePrefs.js';
import { PHASE } from '../../shared/constants.js';
import { mediaUrl } from './media.js';
import { needNow } from './loadLater.js';
import { unhashedUrl } from '../../shared/assetPaths.js';
import { AudioMixer, groupGain, spatialGain } from './audioMixer.js';

/**
 * (fork) The official mixer (audioMixer.js) sets the balance between sounds: every sound plays at its bank's own volume
 * (1, or the bank's `mix.vol`) into its bank's mixer group. A sound whose bank names no group: [ASSUMED] UI sounds on
 * `UI`, battle sounds on `FX_Battle_Normal` (compressed, ducked under voice lines like the client's normal sounds).
 * Per-sound official `minVolume..maxVolume` entries (clamped to `[0, 1]`) are honored in `_admitBank` / `_startPool`.
 */
const UI_GROUP = 'UI';
const BATTLE_GROUP = 'FX_Battle_Normal';

// (fork) The official client's real voice count: Unity's AudioManager plays at most 32 sounds at once [src: official CN
// client globalgamemanagers AudioManager m_RealVoiceCount 32 (m_VirtualVoiceCount 512)]. It was 8, a remake guess that
// dropped about a quarter of the battle sounds of a busy fight.
const MAX_VOICES = 32;
export const MAX_VIRTUAL_VOICES = 512; // [src: official CN client globalgamemanagers AudioManager m_VirtualVoiceCount 512]
// [ASSUMED] 20 ms RMS frame size for precomputed AudioBuffer audibility envelopes (user OK 2026-12-14).
export const ENVELOPE_STEP_S = 0.02;

/**
 * Official audio_data.json snapshotBanks hooks [src: official CN audio_data.json snapshotBanks].
 * Skadi the Corrupting Heart (born + S1–S3, base + iteration#2, all voice-language variants) and
 * Specter the Unchained (dollkeeper switch) trigger AllLowpass_Reverb.
 */
const SKADI2_SNAPSHOT_BANKS = [
  'battle.ON_UNIT_BORN.char_1012_skadi2',
  'battle.ON_UNIT_BORN.char_1012_skadi2.iteration#2',
  'battle.ON_SKILL_START.skchr_skadi2_1',
  'battle.ON_SKILL_START.skchr_skadi2_2',
  'battle.ON_SKILL_START.skchr_skadi2_3',
  'battle.ON_SKILL_START.skchr_skadi2_1.iteration#2',
  'battle.ON_SKILL_START.skchr_skadi2_2.iteration#2',
  'battle.ON_SKILL_START.skchr_skadi2_3.iteration#2',
];
const SKADI2_SNAPSHOT_LANGS = ['', '@JP', '@CN_MANDARIN', '@EN', '@KR'];

export const SNAPSHOT_HOOKS = Object.freeze({
  ...Object.fromEntries(
    SKADI2_SNAPSHOT_BANKS.flatMap((bank) =>
      SKADI2_SNAPSHOT_LANGS.map((suffix) => [`${bank}${suffix}`, Object.freeze({ snapshot: 'AllLowpass_Reverb', duration: 0.1 })]),
    ),
  ),
  'battle.ON_BUFF_START.ghost2_switch2stand': Object.freeze({ snapshot: 'AllLowpass_Reverb', duration: 5.0 }),
});

/**
 * Official soundFXCtrlBanks stop hooks for buff-driven SFX [src: official CN audio_data.json soundFXCtrlBanks].
 */
export const FX_CTRL_STOP = Object.freeze({
  swap: Object.freeze([
    Object.freeze({ bank: 'battle.ON_BUFF_SHOW_EFFECT.ghost2_standin[switch]', fadeS: 0.8 }),
  ]),
  dollEnd: Object.freeze([
    Object.freeze({ bank: 'battle.ON_BUFF_SHOW_EFFECT.ghost2_standin[switch]', fadeS: 0.8 }),
    Object.freeze({ bank: 'battle.ON_BUFF_START.ghost2_switch2stand', fadeS: 0.2 }),
  ]),
  die: Object.freeze([
    Object.freeze({ bank: 'battle.ON_BUFF_SHOW_EFFECT.ghost2_standin[switch]', fadeS: 0.8 }),
    Object.freeze({ bank: 'battle.ON_BUFF_START.ghost2_switch2stand', fadeS: 0.2 }),
  ]),
});

/**
 * Official ON_SKILL_START banks with `loop: true` and their `soundFXCtrlBanks` stop fade times (s)
 * [src: official CN audio_data.json soundFXBanks (loop: true) & soundFXCtrlBanks].
 */
export const SKILL_LOOP_BANKS = Object.freeze({
  'battle.ON_SKILL_START.skchr_cetsyr_3': 0.2,
  'battle.ON_SKILL_START.skchr_cello_3': 0.2,
  'battle.ON_SKILL_START.skchr_amgoat_3': 0.4,
  'battle.ON_SKILL_START.skchr_amgoat_3_sanrio#2': 0.4,
  'battle.ON_SKILL_START.skchr_cgbird_3': 0.2,
  'battle.ON_SKILL_START.skchr_slbell_1': 0.4,
  'battle.ON_SKILL_START.skchr_slbell_2': 0.4,
  'battle.ON_SKILL_START.skchr_sntlla_2': 0.2,
  'battle.ON_SKILL_START.skchr_skgoat_2': 0.2,
  'battle.ON_SKILL_START.skchr_phatm2_3': 0.2,
});
// [ASSUMED] Remake anti-spam intervals, retained at high game speeds; not official audio pool parameters (#680).
const UNIT_COOLDOWN_MS = 160;
const URL_GAP_MS = 45;
const MAX_PER_URL = 2;
// [ASSUMED] Bound decoding/delayed attack requests independently of playing voices (#680 review). Stalled URLs
// keep one decode subscriber across field changes; only the latest request per bank/unit waits for that decode.
const POOL_PENDING_MAX = 64;
const POOL_DECODE_MAX_MS = 2500; // [ASSUMED] Older undecoded attacks are obsolete, like the impact attribution window.
/**
 * 漏怪: the original Arknights exit alarm (`sfx.battle.leak`, `battle/b_ui/b_ui_alarmenter`) runs **1.44 s**, and the
 * official bank is a one-shot: `battle.ON_ENEMY_REACHED_EXIT` carries `maxSoundAllowed: 1` with `popOldest: true` on the
 * `Battle_UI_Important` mixer, i.e. **never two at once** (a new escape replaces the one still ringing). We keep the
 * "never two at once" half and leave the rest of the cue alone: leaks closer together than the cue is long are the same
 * disaster and share one alarm, so a line that breaks costs one clear ring per 1.5 s instead of a stutter of restarts.
 * (The SFX limiter still applies on top.)
 */
const LEAK_SFX_GAP_MS = 1500;
/** (fork) One battle tick in game seconds: the sim's fixed step (server/sim/constants.js TICK, DESIGN §4). _battleDelay
 *  reads the playback rate once per tick. */
const BATTLE_TICK_S = 1 / 30;
const BUFFER_CACHE = 180;
/** Decoded-PCM budget of the buffer cache beside its entry count: a voice line decodes to 0.4–1.3 MB (see _buffer). */
const BUFFER_BYTES = 64 * 1024 * 1024;
/**
 * An idle buffer above this much PCM is a music track (≈ 44 s of 48 kHz stereo; a voice line is 0.4–1.3 MB): when the
 * budget is over, such tracks leave first, before the LRU walk would flush the small sounds older than them (_trimBuffers).
 * [ASSUMED] The line (a quarter of the budget) is a remake choice, no official counterpart.
 */
const BIG_BUFFER = BUFFER_BYTES / 4;
/** Decoded PCM bytes of an AudioBuffer (float32 per channel). */
const pcmBytes = (buf) => (buf?.length || 0) * (buf?.numberOfChannels || 1) * 4;
/** The URL scheme of the player's own lobby track (setLobbyTrack): never fetched, the bytes come from this browser. */
export const LOCAL_BGM = 'local-bgm:';
const XFADE_S = 1;
/**
 * (fork) 丰川祥子's per-note sounds (b.ev ['fx', 'note', …, { look, on }]; manifest sfx.units[charId].notes[look]), her
 * skill stings and S3's held loop: bank volume 1, on the bank's mixer group. They play as the official client does
 * (owner 2026-10-18): each on its bank's pool (every projectile_chr_oblvns* bank: max 2 at once, the oldest giving
 * way, pitch 0.8–1.2; Battle_P_NAtk / NImp, the S1–S3 notes P_SAtk / SImp), see _playBank.
 */
const NOTE_GAIN = 1;
const STING_GAIN = 1;
/** S3's loop stops over this (s): soundFXCtrlBanks ON_SKILL_FINISH.skchr_oblvns_3 ctrlStopFadetime 0.2. */
const STING_LOOP_FADE_S = 0.2;
/**
 * The Fever track (manifest bgm.fever: the vocal KiLLKiSS, owner 2026-10-15) starts at full volume the moment Fever
 * starts (owner 2026-10-16: no fade in) and plays as fully as it can (owner 2026-10-17): only this (s) at its very
 * end ramps it to 0, against a click.
 */
const FEVER_END_S = 0.05;
/** After the Fever song the round's track comes back over this (s). */
const FEVER_BACK_S = 1.2;
/**
 * (fork) The round's track fades out under the Fever song over this (s): audio_data `duckings`
 * battle.ON_CUSTOM_TRIGGER.fever_mid / fever_full → volume 0, fadeTime 2 (was a 0.08 s cut).
 */
const FEVER_DUCK_S = 2;
const FADE_S = 0.8;
/** Voice: shortest gap between two lines, and the crossfade of a higher-priority line taking the channel (official 0.1 s). */
const VOICE_GAP_MS = 1200;
const VOICE_XFADE_S = 0.1;
/** 'atk' projectile kinds whose first id is the previous bounce target (sim ai.js), not the attacker. */
const CHAIN_KINDS = new Set(['chain', 'chainHeal']);
/**
 * (fork) Kit layer counts (fx 'buffLayers' { id, n, skill: tag }) whose layers make a unit's normal attacks a skill's
 * own — its `attacks` / `hits[index]` —, by unit → tag → that skill index. 塔露拉 S2 'oxi:stack': while oxi_s_2_stack
 * holds she attacks with BuffedAttack (attack.0.1, impact p_imp_xtlfgbw_h), not Attack (attack.0.2, p_imp_xtlfgbw_n).
 */
export const HELD_ATTACK_LAYERS = Object.freeze({ char_4247_oxi: Object.freeze({ 'oxi:stack': 1 }) });
/** 'dmg' types that are an attack's impact (element gauge fills / 元素伤害 carry the element's name instead). */
const IMPACT_TYPES = new Set(['phys', 'arts', 'true']);
/** A 'dmg' later than this (real ms) after the attack aimed at the target is not that attack's impact. */
const IMPACT_WINDOW_MS = 2500;
/** Casts held for a unit that is not tracked yet (`pendingSkill`): a hold per unit of a field, never more than this. */
const PENDING_SKILL_MAX = 64;
/**
 * Prep landing sounds (deployCue, PR #416) at once: their own pool, apart from the battle limiter. A landing over the cap
 * takes the oldest landing's voice (it fades out in LAND_STEAL_S) instead of being dropped — 192 of the 210 operators
 * land with the same 1.41 s b_char_set and the round start lands one every 50 ms, so the battle rule (≤ 2 copies of a
 * file, the rest dropped) left all but the first two silent. 3: at the replay's 50 ms rhythm every copy still rings for
 * 150 ms before it is taken over — b_char_set's attack, its loudest part, lies in its first 100 ms, and b_char_tokenset
 * (0.5 s) has 95 % of its energy in 150 ms — while three copies sum at most one more than the battle's two; a fourth would
 * add ~2.5 dB of level to a dense chain and no further attack. [ASSUMED] (no source gives the official cap: its born bank
 * allows any number of copies).
 */
export const LAND_VOICES = 3;
/** Seconds a landing sound taken over by a newer one fades out (a hard stop clicks). */
const LAND_STEAL_S = 0.03;
/** Official operator sound files of a skill mode: `…_d` / `…_h` / `…_s` (+ digits) — the normal attack's end in `_n`. */
const SKILL_MODE_FILE = /_(d|h|s)\d*\.mp3$/i;

// ---- pure helpers (unit-tested) -----------------------------------------------------------------------

/**
 * BGM key for a route + match phase.
 * @param {'title'|'lobby'|'room'|'game'|string} route
 * @param {any} pub m.public (may be null)
 * @param {0|1|null} [combatTrack] the round's own 开战 track index into `bgm.combatAlts` (combatTrackFor; omitted ⇒
 *   plain 'combat', i.e. the manifest's default combat track)
 * @returns {string|null} 'lobby' | 'prep' | 'combat' | 'combat:<i>' | 'unite' | 'boss' | 'boss:<bossId>' | null
 */
export function bgmKeyFor(route, pub, combatTrack = null) {
  if (route !== 'game') return route === 'title' || route === 'lobby' || route === 'room' ? 'lobby' : null;
  const phase = pub?.phase;
  if (!phase) return 'lobby';
  switch (phase) {
    case PHASE.INFO_CHECK: case PHASE.BAND_DRAFT: case PHASE.BATTLE_CHECK: case PHASE.RESULT: case PHASE.LOBBY:
      return 'lobby';
    case PHASE.UNITE:
      // 联防 has its own track: the official `escaped_single` / `escaped_multi` levels declare
      // `bgmEvent = corrosion` (level_act1autochess_escaped_*.json), so the rescue phase is not the 作战's track.
      // resolveBgm falls back to `bgm.combat` when a manifest predates it.
      return 'unite';
    case PHASE.COMBAT:
      // 开战 BGM: the round's own track — 骑士之日 / 无畏者 are fixed per round, not drawn (combatTrackFor)
      return combatTrack == null ? 'combat' : `combat:${combatTrack ? 1 : 0}`;
    case PHASE.FINAL_ASSAULT:
      return pub.bossId ? `boss:${pub.bossId}` : 'boss';
    case PHASE.HIDDEN_CORE:
      return pub.hiddenBossId ? `boss:${pub.hiddenBossId}` : pub.bossId ? `boss:${pub.bossId}` : 'boss';
    default:
      return 'prep';
  }
}

/**
 * Resolve a BGM key to { intro?, loop } URLs from the manifest: `boss:<id>` falls back to the generic boss track,
 * `combat:<i>` to the i-th `bgm.combatAlts` entry (and to `bgm.combat` when the manifest has none), and `unite`
 * (联防's own track) to `bgm.combat` when the manifest predates it.
 * @param {any} manifest
 * @param {string|null} key
 * @returns {{ intro: string|null, loop: string }|null}
 */
export function resolveBgm(manifest, key) {
  const a = manifest?.audio;
  if (!a || !key) return null;
  let t = null;
  if (key.startsWith('boss:')) t = a.bossBgm?.[key.slice(5)] || a.bgm?.boss;
  else if (key.startsWith('combat:')) t = a.bgm?.combatAlts?.[Number(key.slice('combat:'.length))] || a.bgm?.combat;
  else if (key === 'unite') t = a.bgm?.unite || a.bgm?.combat;
  else t = a.bgm?.[key];
  if (!t || typeof t.loop !== 'string') return null;
  return { intro: typeof t.intro === 'string' ? t.intro : null, loop: t.loop };
}

/**
 * The last round that plays 无畏者 (1–7); from the next round on it is 骑士之日 (8–13) — the official schedule
 * (docs/ASSETS.md "BGM"; the two tracks are the 塞壬唱片 act13side battle themes).
 */
export const COMBAT_TRACK_SWITCH_ROUND = 7;

/**
 * The round's own 开战 track index into `bgm.combatAlts` (plan.mjs order: 0 = `m_bat_kazimierz2_1` 骑士之日,
 * 1 = `m_bat_kazimierz2_2` 无畏者). The mode does not draw these: the official schedule plays one per round, 无畏者
 * through the early rounds (1–7) and 骑士之日 from round 8 to the last normal round (8–13). Everything after that is
 * the boss rounds (最终攻势 / 隐秘核心), which have their own tracks and never ask for `combat:<i>`.
 * @param {number|null|undefined} round m.public.round
 * @returns {0|1|null} null when the round is unknown ⇒ the manifest's plain `combat` track
 */
export function combatTrackFor(round) {
  const r = Number(round);
  if (!Number.isFinite(r) || r < 1) return null;
  return r <= COMBAT_TRACK_SWITCH_ROUND ? 1 : 0;
}

/**
 * Official sound class of a battle unit (audio_data `battle.ON_UNIT_DEAD|BORN.<class>` defaults):
 * 'enemy' | 'char' (operators: b_char_dead “干员被击倒” / b_char_set) | 'token' (summons: b_char_tokendead /
 * b_char_tokenset) | 'device' (stage devices: the act crate trap_1105 dies with b_char_tokendead, no born sound).
 * Band map characters (预备干员-医疗 / Touch, `char_*` ids) are characters although the sim runs them as tokens.
 * @param {{ side?: string, kind?: string, defId?: string, def?: string }|null} info tracked unit (UnitInfo subset)
 */
export function unitSoundClass(info) {
  if (!info) return 'char';
  if (info.side === 'enemy') return 'enemy';
  const id = String(info.defId ?? info.def ?? '');
  if (info.kind === 'device') return 'device';
  if (info.kind === 'token') return /^char_/.test(id) ? 'char' : 'token';
  return 'char';
}

/**
 * URL of the generic token death sound (b_char_tokendead): sfx.battle.tokenDie, else next to charDie — without charDie's
 * content-hash segment, which names charDie's bytes, not this file's (the plain URL is cached for a day).
 */
function tokenDieUrl(manifest) {
  const b = manifest?.audio?.sfx?.battle;
  if (typeof b?.tokenDie === 'string') return b.tokenDie;
  return typeof b?.charDie === 'string' && /b_char_dead\.mp3$/.test(b.charDie) ? unhashedUrl(b.charDie).replace(/b_char_dead\.mp3$/, 'b_char_tokendead.mp3') : null;
}

/**
 * Death sound of a battle unit ('die' event): the unit's own ON_UNIT_DEAD sound, else its class default — only
 * operators play the operator-knocked-down sound (charDie). A summon that fired and was used up (香槟炸弹: its
 * explosion is the sound) is silent, and so is an operator leaving without being knocked out, when the event says so
 * (`reason` ≠ 'killed').
 * @param {any} manifest data/assets.json
 * @param {{ side?: string, kind?: string, defId?: string, def?: string, boss?: boolean }|null} info
 * @param {{ consumed?: boolean, reason?: string|null }} [o]
 * @returns {string|null} sound URL
 */
export function deathSfxUrl(manifest, info, { consumed = false, reason = null } = {}) {
  if (!info || consumed) return null;
  const cls = unitSoundClass(info);
  if (cls === 'char' && reason && reason !== 'killed') return null;
  const own = unitSfx(manifest?.audio?.sfx, info.def, info.outfit)?.die;
  if (typeof own === 'string') return own;
  const b = manifest?.audio?.sfx?.battle ?? {};
  if (cls === 'enemy') return (info.boss ? b.enemyDieHeavy : null) ?? b.enemyDie ?? null;
  if (cls === 'char') return typeof b.charDie === 'string' ? b.charDie : null;
  return tokenDieUrl(manifest);
}

/**
 * Deployment sound of an allied unit ('deploy' event): its own ON_UNIT_BORN sound, else operators b_char_set
 * (sfx.battle.deploy), summons b_char_tokenset (tokenDeploy); stage devices have none.
 * @returns {string|null}
 */
export function deploySfxUrl(manifest, info) {
  if (!info || info.side === 'enemy') return null;
  const own = unitSfx(manifest?.audio?.sfx, info.def, info.outfit)?.born;
  if (typeof own === 'string') return own;
  const b = manifest?.audio?.sfx?.battle ?? {};
  const cls = unitSoundClass(info);
  if (cls === 'device') return null;
  const url = cls === 'token' ? (b.tokenDeploy ?? b.deploy) : b.deploy;
  return typeof url === 'string' ? url : null;
}

/**
 * Whether a unit's manifest `attack` / `hit` sound may play for its normal attacks: an operator's (`char_*`) sound file
 * of one of its skill modes (`_d` / `_h` / `_s`, see header) may not. Enemy files use `_h` for heavy weapons (always
 * allowed), and so may summons.
 * @param {string} defId the unit's model id (sfx.units key)
 * @param {string} url
 */
export function normalAttackSfx(defId, url) {
  return typeof url === 'string' && !(typeof defId === 'string' && defId.startsWith('char_') && SKILL_MODE_FILE.test(url));
}

/**
 * (fork) The base gain of a unit's own sound (attack / hit / skill / die / born): 1, the official bank volume — the mixer
 * group of its bank sets its level against the rest (was attack / hit 0.55, the others 0.8, before the mixer).
 */
export const UNIT_BASE_GAIN = 1;
/** (fork) The Steam Knight slice (dev sandbox): his model id, and the one gain every sound of his plays at — a mix by
 * the user's ear (2026-11-24: his boss banks at their own volume were barely heard), not an official value. */
const STEAM_KNIGHT_ID = 'enemy_1533_stmkgt';
const STEAM_KNIGHT_GAIN = 2;
/** (fork) His sounds and music the manifest does not list: a git-ignored folder of the dev sandbox (absent = silent). */
const STEAM_KNIGHT_AUDIO = '/dev/steam-knight-audio/';
/**
 * (fork) BGM keys of the dev sandbox while he is on the field: his own battle tracks [src: official audio_data bgmBanks
 * battle.ON_GAME_READY.stmkgt_01 / stmkgt_02], and the Victorian boss Alistair's (bat_boss_vtlionk, in the manifest's files).
 */
// (flow v2 A2) his tracks hand the intro over to the loop with a 0.02 s crossfade instead of the usual 1 s (XFADE_S), so the
// loop's first beat (the drop, when a track's drop is that seam) is heard on its time and not faded in over a second
const SK_XFADE_S = 0.02;
const skTrack = (f, intro = true) => Object.freeze({ intro: intro ? `${STEAM_KNIGHT_AUDIO}${f}_intro.mp3` : null, loop: `${STEAM_KNIGHT_AUDIO}${f}_loop.mp3`, xfade: SK_XFADE_S });
const STEAM_KNIGHT_BGM = Object.freeze({
  'steamKnight:1': skTrack('m_bat_stmkgt_01', false), 'steamKnight:2': skTrack('m_bat_stmkgt_02'),
  'steamKnight:3': Object.freeze({ intro: '/assets/audio/bgm/m_bat_vtlionk_intro.mp3', loop: '/assets/audio/bgm/m_bat_vtlionk_loop.mp3', xfade: SK_XFADE_S }),
  // (the user, 2026-11-25: those were "sombre"; picked from 272 of the client's battle loops by key, drive and brightness)
  'steamKnight:A': skTrack('m_bat_act43d0_1'), 'steamKnight:B': skTrack('m_bat_act43d0_2'), 'steamKnight:C': skTrack('m_act1mainss_bat2'),
  'steamKnight:D': skTrack('m_bat_act26side'), 'steamKnight:E': skTrack('m_act29side_bat2', false), 'steamKnight:F': skTrack('m_bat_museum'),
  'steamKnight:G': skTrack('m_bat_ccs_v2_5'), 'steamKnight:H': skTrack('m_bat_bldkgt'),
  // stage 14-10's music (the user, 2026-11-25) [src: CN client stage_table 14-10 = level main_14-09: its bgm event main14_2
  // (C above), its mid-battle scene main_14_09_AVG plays fightback, its story level_main_14-09_beg / _end the others]
  'steamKnight:I': skTrack('m_avg_fightback'), 'steamKnight:J': skTrack('m_avg_fightback', false), 'steamKnight:K': skTrack('m_avg_frontline'),
  'steamKnight:L': skTrack('m_avg_batmeeting'), 'steamKnight:M': skTrack('m_dia_newhope01'),
  // the user's own song (2026-11-28: "add this song into the bgm list for him"; "the very start is kinda weak"), its audio
  // from their video (private folder, not game music): it starts at 1:06, where it turns loud and stays loud (measured:
  // about −8 dB RMS for 37 s against −10 to −44 before), and loops from 0:28 (its first loud bars), not the quiet opening
  'steamKnight:N': skTrack('m_user_centuries'),
});
/** (fork) The track of one of his music keys (STEAM_KNIGHT_BGM: `{ intro, loop, xfade }`), or null: the sandbox's music panel. */
export const steamKnightTrack = (key) => STEAM_KNIGHT_BGM[key] ?? null;

/**
 * Gain of a unit's own sound with its manifest mix (sfx.units[id].mix[role]: the official bank's volume): `base` × `vol`,
 * clamped to `[0, 1]` scaling (`Math.min(1, v)` matches Unity `AudioSource.set_volume` `[0.0, 1.0]`).
 * @param {number} base the role's base gain (UNIT_BASE_GAIN; the generic fallbacks their own)
 * @param {{ vol?: number }|null|undefined} mix
 */
export function unitGain(base, mix) {
  const v = mix && Number(mix.vol);
  return Number.isFinite(v) && v >= 0 ? base * Math.min(1, v) : base;
}

/**
 * (fork, 2026-12-14) Per-sound official volume (`audio_data.json soundFXBanks[].sounds[].minVolume..maxVolume`),
 * clamped to `[0, 1]` to match UnityEngine.AudioSource.set_volume [src: CN dump.cs & GameAssembly.dll].
 * @param {{ minVolume?: number, maxVolume?: number }|null|undefined} sound
 * @param {number} [roll] uniform draw in [0, 1]
 */
export function soundVolume(sound, roll = 0.5) {
  const lo = Number(sound?.minVolume);
  const hi = Number(sound?.maxVolume);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo < 0 || hi < 0) return 1;
  const t = Math.max(0, Math.min(1, roll));
  const drawn = hi >= lo ? lo + (hi - lo) * t : lo;
  return Math.min(1, drawn);
}

/**
 * Whether a unit's own sound plays this time: its official bank's chance `mix.p` (sounds with a file over all the weights;
 * 猎狗pro's attack bank 20 of 100). `roll` ∈ [0, 1).
 */
export function unitSoundPlays(mix, roll) {
  const p = mix && Number(mix.p);
  return !(Number.isFinite(p) && p >= 0 && p < 1) || roll < p;
}

/**
 * Voice priorities — the official battle voice types (`audio_data.json battleVoice.voiceTypeOptions`) mapped onto the
 * manifest's slots: BATTLE_START 100, BATTLE_FACE_ENEMY 90, SKILL_ACTIVE 70, PASSIVE_IMP 60, PASSIVE_NOR 50,
 * PLACE_CHAR 20, FOCUS_CHAR 10 (选中干员). The settlement lines are no battle voice of the official scheduler: they sit at
 * 85, above 作战中 (70) but below 接敌 (90), so a battle's last word is never cut off by an ordinary line. The three
 * prep-only slots (编入队伍 / 任命队长 / 干员报到) keep their levels although nothing plays them (see the header).
 */
export const VOICE_PRIORITY = Object.freeze({
  start: 100, faceEnemy: 90,
  skill1: 70, skill2: 70, skill3: 70, skill4: 70,
  resultFour: 85, resultThree: 85, resultTwo: 85, resultLose: 85,
  gacha: 60, squadFirst: 45, squad: 30, place: 20, select: 10,
});

/**
 * Per-unit per-slot cooldowns (ms): the official 10 s of the 作战中 (passive skill) lines, 3 s between 接敌 lines. 选中干员
 * has none — official FOCUS_CHAR `cooldown: 0` (it was 1.5 s until 0.2.2, when a tap in the prep made it audible).
 */
export const VOICE_COOLDOWN_MS = Object.freeze({
  start: 0, faceEnemy: 3000,
  skill1: 10000, skill2: 10000, skill3: 10000, skill4: 10000,
  resultFour: 0, resultThree: 0, resultTwo: 0, resultLose: 0,
  gacha: 0, squadFirst: 0, squad: 0, place: 0, select: 0,
});

/**
 * The slot a player's tap asks for: 选中干员 (official FOCUS_CHAR — priority 10, cooldown 0, `overlapIfSamePriority:
 * true`). The battle lines are timed by the gate's global gap; a tap is the player's own request and answers at once:
 * on an idle channel it always plays (no gap, no cooldown), a newer tap replaces the 选中 line still on air (the same
 * priority, overlapIfSamePriority), and it still never interrupts a higher-priority line (部署, 作战中, 开战 …). Nor does
 * it start a gap of its own: the battle lines keep the gap of the last battle line (a tap restarting it dropped a 部署 /
 * 技能 / 接敌, which the battle asks for once, after a 选中 line shorter than the gap had already ended — many are).
 */
export const VOICE_TAP_SLOTS = Object.freeze(['select']);

/**
 * The line an operator says for a slot, in the chosen dub (settings 语音语言, ui/gameLogic/settings.js VOICE_LANGS,
 * or 'native'): { url, fallback }, or null for an operator no dub voices (the 预备干员 / 原型干员 stand-ins,
 * 盟约·辅助干员, summons) or a slot it lacks. 'cn' draws from `audio.voice`. Any other lang draws from
 * VOICE_TREES (`voiceJp` / `voiceEn` / `voiceKr` / `voiceNative`), the same slots and file names, and falls back
 * to the Chinese line twice over: per slot when that tree lacks it (a file the fetch could not get is left out of
 * the manifest), and per line at play time — `fallback` is the Chinese file of the same name, played when the host
 * does not have the chosen one. A slot with several lines draws one (`random` ∈ [0, 1)); (fork) a whole number as
 * `random` takes that line instead (modulo the slot's count: the Operator Loadout's rotation, ui/loadoutVoice.js).
 * @param {any} audio the manifest's `audio`
 * @param {string} charId
 * @param {string} slot
 * @param {'cn'|'jp'|'en'|'kr'|'native'|string} [lang]
 * @param {(() => number)|number} [random]
 * @returns {{ url: string, fallback: string|null } | null}
 */
export function voiceLine(audio, charId, slot, lang = 'cn', random = Math.random) {
  const at = Number.isInteger(random) && random >= 0 ? random : null;
  const draw = (list) => (!list.length ? null : at != null ? list[at % list.length]
    : list[Math.min(list.length - 1, Math.floor(random() * list.length))]);
  const { cn, dub: dubs } = slotLines(audio, charId, slot, lang);
  const dub = draw(dubs);
  if (dub) {
    const file = (u) => u.slice(u.lastIndexOf('/') + 1);
    return { url: dub, fallback: cn.find((u) => file(u) === file(dub)) ?? draw(cn) };
  }
  const url = draw(cn);
  return url ? { url, fallback: null } : null;
}

/** A slot's lines: the Chinese ones and the chosen dub's ([] for 'cn' or a dub that lacks the slot). */
function slotLines(audio, charId, slot, lang) {
  const lines = (line) => (Array.isArray(line) ? line : [line]).filter((u) => typeof u === 'string' && u);
  const tree = VOICE_TREES[lang];
  return { cn: lines(audio?.voice?.[charId]?.[slot]), dub: tree ? lines(audio?.[tree]?.[charId]?.[slot]) : [] };
}

// ---- outfit voices (fork, docs/OUTFITS.md) -------------------------------------------------------------------
// An outfit with its own voice set (data/outfits.json `voice`) has it in the voice trees under its word key
// ('char_4064_mlynar_epoque#28'). The operator's language pick still applies (it is the operator's), and the dub falls
// back like any line (voiceLangFor: the dub, else JP, else 中文; an outfit not dubbed in EN yet speaks JP). A slot the set lacks is the operator's.

let voiceKeyResolver = null;
/** Set the function that names a unit's outfit voice key ((unitInfo | { charId, ownerId }) => key | null; ui/outfits.js). */
export function setOutfitVoiceResolver(fn) { voiceKeyResolver = typeof fn === 'function' ? fn : null; }
/** The outfit voice key of a tracked unit / an operator, or null. */
export function outfitVoiceKey(u) {
  try { return (voiceKeyResolver && voiceKeyResolver(u)) || null; } catch { return null; }
}

// (fork, docs/OUTFITS.md) An outfit with official battle banks of its own (Goldenglow's, Executor's and Eyjafjalla's
// Sanrio outfits) has its own whole sound entry, `sfx.outfits[skinId]` (tools/assets/plan.mjs outfitSfx); every other
// outfit is the operator's.
let outfitResolver = null;
/** Set the function that names the outfit a unit wears ((unitInfo) => skinId | null; ui/outfits.js outfitSkinOf). */
export function setOutfitSfxResolver(fn) { outfitResolver = typeof fn === 'function' ? fn : null; }
/** The outfit (skinId) a tracked unit / an operator piece wears, or null. */
export function outfitSfxKey(u) {
  try { return (outfitResolver && outfitResolver(u)) || null; } catch { return null; }
}
/** The sound entry of unit `def` wearing `outfit`: the outfit's own when it has one, else the unit's. */
export function unitSfx(sfx, def, outfit = null) {
  return (outfit && sfx?.outfits?.[outfit]) || sfx?.units?.[def];
}

/** The language outfit voice set `key` of `charId` speaks: the operator's language pick, else the global dub. */
function outfitLangOf(am, charId, key, a) {
  const own = am.voiceOverrides?.[charId];
  return voiceLangFor(key, VOICE_LANGS.includes(own) ? own : am.voiceLang, null, { native: false, audio: a });
}

/** The line of `slot` in outfit voice set `key` (outfitLangOf), or null. `random`: as voiceLine's. */
function outfitVoiceLine(am, charId, slot, key, random = Math.random) {
  if (typeof key !== 'string' || !key) return null;
  const a = am.getManifest()?.audio;
  if (!a?.voice?.[key]?.[slot]) return null;
  return voiceLine(a, key, slot, outfitLangOf(am, charId, key, a), random);
}

/**
 * The settlement slot of a finished 作战: 完美作战 ⇒ 3星结束行动 (绝境 / 终极 ⇒ 完成高难行动 instead), a leaked enemy
 * ⇒ 非3星结束行动, nothing killed at all ⇒ 行动失败.
 * @param {{perfect?:boolean, leaked?:number, killed?:number, total?:number, hard?:boolean}} [o]
 * @returns {'resultFour'|'resultThree'|'resultTwo'|'resultLose'}
 */
export function resultVoiceSlot(o = {}) {
  const leaked = Number.isFinite(o.leaked) ? o.leaked : 0;
  const killed = Number.isFinite(o.killed) ? o.killed : 0;
  const total = Number.isFinite(o.total) ? o.total : 0;
  if (o.perfect) return o.hard ? 'resultFour' : 'resultThree';
  if (total > 0 && killed <= 0) return 'resultLose';
  if (leaked > 0) return 'resultTwo';
  return o.hard ? 'resultFour' : 'resultThree';
}

/**
 * Who says a battle's **result** line (结算): an operator of THAT battle's own field. Never the field the player happens
 * to be looking at (review on #73): reading the tracked units of the field on screen made a teammate's operator say the
 * viewer's 作战结束 line while the viewer was watching them.
 * `pp` is that battle's own `perPlayer` entry (BattleResult, sim/Battle.js): `unitsEnd` lists what stood on its field
 * when the battle ended. Its `defId` names the CHESS (`chess_char_*`) or a summon piece (`token_*`, which does not talk);
 * the voice bank belongs to the operator (`char_*`), so `charOf` maps a chess id to its charId (the chess record's
 * `charId`). Without it only ids that already are a charId count — a real result then has no speaker, which is how the
 * line stayed silent in every battle until 0.1.4's fix.
 * Survivors speak first — the line reports how the battle went, and a wiped-out squad is the only case where a fallen
 * operator ends up saying it. Ties are drawn like every other unit sound.
 * @param {{ unitsEnd?: Array<{ defId?: string|null, alive?: boolean }> } | null | undefined} pp that battle's perPlayer
 * @param {() => number} [random]
 * @param {((defId: string) => string|null|undefined) | null} [charOf] chess id → charId
 * @returns {string|null} charId, or null when that battle fielded no operator at all
 */
export function resultSpeaker(pp, random = Math.random, charOf = null) {
  const ops = [];
  for (const u of Array.isArray(pp?.unitsEnd) ? pp.unitsEnd : []) {
    if (!u || typeof u.defId !== 'string') continue;
    const id = u.defId.startsWith('char_') ? u.defId : charOf ? charOf(u.defId) : null;
    if (typeof id === 'string' && id.startsWith('char_')) ops.push({ id, alive: !!u.alive });
  }
  const standing = ops.filter((o) => o.alive);
  const pool = standing.length ? standing : ops;   // only a wiped-out squad is spoken for by a fallen operator
  if (!pool.length) return null;
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))].id;
}

/**
 * The languages operator `charId` has on this server: 中文 (`audio.voice`), then each dub tree (VOICE_TREES) that
 * voices it, in button order, the own-language dub last. A manifest built with --no-optional-voice has 中文 and the JP
 * tree only.
 * @param {any} a manifest `audio`
 * @param {string} charId
 * @returns {string[]} e.g. ['cn', 'jp', 'en', 'kr', 'native']; [] when the operator has no voice at all
 */
export function voiceLangsOf(a, charId) {
  if (!a?.voice?.[charId]) return [];
  const has = (l) => l === 'cn' || Object.keys(a[VOICE_TREES[l]]?.[charId] || {}).length > 0;
  return [...VOICE_LANGS, 'native'].filter(has);
}

/**
 * The language `charId` speaks for the dub preference `pref` — { default: settings 语音语言, native: the 本土语言 switch,
 * byChar: settings.voiceOverrides } — on the manifest `a` (voicePrefs.js voiceLangFor: its own pick, the own-language
 * dub, the default, JP, 中文), or null for an operator no dub voices. The voice picker and the preload's voice packs.
 * @param {any} a manifest `audio`
 * @param {string} charId
 * @param {{ default?: string, native?: boolean, byChar?: Record<string, string> } | null | undefined} pref
 */
export function effectiveVoiceLang(a, charId, pref) {
  if (!a?.voice?.[charId]) return null;
  return voiceLangFor(charId, pref?.default ?? 'en', pref?.byChar || null, { native: pref?.native === true, audio: a });
}


/** Concurrency + cooldown gate for battle SFX. Pure (time is passed in). */
/** Gestures that may unlock audio: iOS Safari only accepts touchend / click / keydown; pointerdown covers the rest. */
const UNLOCK_EVENTS = ['pointerdown', 'touchend', 'click', 'keydown'];

/** (fork) Seconds a sound cut by a newer one of its bank (popOldest) takes to fall silent: a hard stop clicks. */
export const POP_FADE_S = 0.015;
/** (fork) Fade a playing source out over `fadeS` (default POP_FADE_S) and stop it then (its onended does the rest). False when it cannot. */
function fadeOut(ctx, src, gain, fadeS = POP_FADE_S) {
  if (!ctx || !src || !gain) return false;
  try {
    const t = ctx.currentTime;
    const dur = fadeS > 0 ? fadeS : POP_FADE_S;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setValueAtTime(gain.gain.value, t);
    gain.gain.linearRampToValueAtTime(0, t + dur);
    src.stop(t + dur + 0.005);
    return true;
  } catch { return false; }
}

const bufferEnvelopes = new WeakMap();

/**
 * (fork) Compute (and cache) per-ENVELOPE_STEP_S RMS envelope across all channels of `buf`.
 * Returns null for minimal test stubs that omit PCM sample data (`getChannelData` / `sampleRate` / `length`).
 * @param {AudioBuffer | { duration?: number, sampleRate?: number, length?: number, numberOfChannels?: number, getChannelData?: (ch: number) => Float32Array }} buf
 * @returns {Float32Array | null}
 */
export function bufferEnvelope(buf) {
  if (!buf || typeof buf !== 'object') return null;
  if (bufferEnvelopes.has(buf)) return bufferEnvelopes.get(buf);
  const sampleRate = buf.sampleRate;
  const length = buf.length;
  const channels = buf.numberOfChannels || 1;
  if (
    typeof buf.getChannelData !== 'function'
    || !(sampleRate > 0)
    || !(length > 0)
    || !(channels > 0)
  ) {
    bufferEnvelopes.set(buf, null);
    return null;
  }
  const hop = Math.max(1, Math.round(sampleRate * ENVELOPE_STEP_S));
  const frameCount = Math.ceil(length / hop);
  const env = new Float32Array(frameCount);
  const chData = [];
  for (let c = 0; c < channels; c++) {
    chData.push(buf.getChannelData(c));
  }
  for (let f = 0; f < frameCount; f++) {
    const start = f * hop;
    const end = Math.min(length, start + hop);
    let sumSq = 0;
    let count = 0;
    for (let c = 0; c < chData.length; c++) {
      const data = chData[c];
      for (let i = start; i < end; i++) {
        const s = data[i];
        sumSq += s * s;
      }
      count += end - start;
    }
    env[f] = count > 0 ? Math.sqrt(sumSq / count) : 0;
  }
  bufferEnvelopes.set(buf, env);
  return env;
}

/**
 * Sample a precomputed RMS envelope at `offsetS` seconds.
 * Missing envelopes (synthetic test buffers) default to 1 so ranking reduces to bus gain * effVol.
 * @param {Float32Array | null | undefined} env
 * @param {number} offsetS
 * @returns {number}
 */
export function envelopeAt(env, offsetS) {
  if (!env || !env.length) return 1;
  const idx = Math.floor(Math.max(0, offsetS) / ENVELOPE_STEP_S);
  return idx < env.length ? env[idx] : 0;
}

export class SfxLimiter {
  /** @param {{ maxVoices?: number, unitCooldownMs?: number, urlGapMs?: number, maxPerUrl?: number }} [o] */
  constructor(o = {}) {
    this.maxVoices = o.maxVoices ?? MAX_VOICES;
    this.unitCooldownMs = o.unitCooldownMs ?? UNIT_COOLDOWN_MS;
    this.urlGapMs = o.urlGapMs ?? URL_GAP_MS;
    // [ASSUMED] Legacy fallback for sounds without official pool metadata (and prep landing voices).
    this.maxPerUrl = o.maxPerUrl ?? MAX_PER_URL;
    this.active = 0;
    this.lastByUnit = new Map();
    this.lastByUrl = new Map();
    this.activeByUrl = new Map();
  }

  /**
   * Whether a sound may start now; records it when allowed (call `release(url)` when it ends).
   * Pool-backed sounds pass `{ skipGaps: true }` so only the global 32-voice cap and the bank's official
   * `maxSoundAllowed` / `popOldest` govern admission, matching CN `SoundFX.Play`.
   * @param {number} now ms
   * @param {string|number|null} unitKey e.g. `${unitId}:atk`
   * @param {string} url
   * @param {number} [maxPerUrl]
   * @param {{ skipGaps?: boolean }} [opts]
   */
  tryAcquire(now, unitKey, url, maxPerUrl = this.maxPerUrl, { skipGaps = false } = {}) {
    if (this.active >= this.maxVoices) return false;
    if ((this.activeByUrl.get(url) || 0) >= maxPerUrl) return false;
    if (!skipGaps && !this.gapsAllow(now, unitKey, url)) return false;
    if (!skipGaps) {
      if (unitKey != null) this.lastByUnit.set(unitKey, now);
      this.lastByUrl.set(url, now);
      if (this.lastByUnit.size > 600) this.lastByUnit.clear();
      if (this.lastByUrl.size > 400) this.lastByUrl.clear();
    }
    this.active += 1;
    this.activeByUrl.set(url, (this.activeByUrl.get(url) || 0) + 1);
    return true;
  }

  /** Read-only gap check before a pool takes over its oldest instance. */
  gapsAllow(now, unitKey, url) {
    if (unitKey != null) {
      const t = this.lastByUnit.get(unitKey);
      if (t != null && now - t < this.unitCooldownMs) return false;
    }
    const u = this.lastByUrl.get(url);
    if (u != null && now - u < this.urlGapMs) return false;
    return true;
  }

  /** A sound started by tryAcquire ended. */
  release(url) {
    this.active = Math.max(0, this.active - 1);
    const n = this.activeByUrl.get(url) || 0;
    if (n <= 1) this.activeByUrl.delete(url); else this.activeByUrl.set(url, n - 1);
  }

  /**
   * Whether `unitKey` is still inside its cooldown at `now` (ms) — read only; a caller that takes a voice by stealing
   * (AudioManager._playLanding) asks first, so a refused key never costs another sound its voice.
   * @param {number} now ms
   * @param {string|number|null} unitKey
   */
  cooling(now, unitKey) {
    if (unitKey == null) return false;
    const t = this.lastByUnit.get(unitKey);
    return t != null && now - t < this.unitCooldownMs;
  }
}

/**
 * Voice gate: one line at a time, a global gap between two lines, a per-unit per-slot cooldown, and takeover by a
 * clearly more important line (the caller fades the playing one out first). A tap's 选中干员 skips the gap and the
 * cooldown on an idle channel, replaces a 选中 line on air and starts no gap itself (VOICE_TAP_SLOTS). Pure — the clock
 * is passed in.
 */
export class VoiceGate {
  /** @param {{ gapMs?: number, preemptMargin?: number, maxUnits?: number }} [o] */
  constructor(o = {}) {
    this.gapMs = Number.isFinite(o.gapMs) ? o.gapMs : VOICE_GAP_MS;
    // a line only takes the channel over when its priority beats the playing one by this margin: an equal-priority
    // line (two 作战中 of different operators) waits for its turn instead of cutting the other off
    this.preemptMargin = Number.isFinite(o.preemptMargin) ? o.preemptMargin : 10;
    this.maxUnits = Number.isFinite(o.maxUnits) ? o.maxUnits : 400;
    this.playing = null;      // { slot, pri } of the line on air
    this.lastAt = -Infinity;
    this.unitUntil = new Map();
  }

  /** Drop all state (a new field must not inherit the previous battle's cooldowns). */
  reset() {
    this.playing = null;
    this.lastAt = -Infinity;
    this.unitUntil.clear();
  }

  /**
   * May a `slot` line from `unitKey` start now?
   * @param {string} slot
   * @param {string|number|null} unitKey the cooldown key (a battle unit id; null = no per-unit cooldown)
   * @param {number} now ms
   * @returns {'play'|'preempt'|'drop'}
   */
  request(slot, unitKey, now) {
    const pri = VOICE_PRIORITY[slot] ?? 0;
    const tap = VOICE_TAP_SLOTS.includes(slot);
    if (this.playing) {
      if (tap && this.playing.slot === slot) return 'preempt';   // a newer tap replaces the 选中 line on air
      if (pri < this.playing.pri + this.preemptMargin) return 'drop';
      return 'preempt';                       // a clearly more important line takes the channel
    }
    if (tap) return 'play';                   // a tap on an idle channel always answers (FOCUS_CHAR cooldown 0, no gap)
    if (now - this.lastAt < this.gapMs) return 'drop';
    if (unitKey != null && now < (this.unitUntil.get(`${unitKey}:${slot}`) || 0)) return 'drop';
    return 'play';
  }

  /** Record a line that started (call right after request() answered play / preempt). */
  start(slot, unitKey, now) {
    this.playing = { slot, pri: VOICE_PRIORITY[slot] ?? 0 };
    if (!VOICE_TAP_SLOTS.includes(slot)) this.lastAt = now;   // the gap is between battle lines: a tap starts none
    const cd = VOICE_COOLDOWN_MS[slot] ?? 0;
    if (unitKey != null && cd > 0) {
      if (this.unitUntil.size > this.maxUnits) this.unitUntil.clear();
      this.unitUntil.set(`${unitKey}:${slot}`, now + cd);
    }
  }

  /** The line ended (naturally, by takeover or by a stop). */
  release() { this.playing = null; }
}

// ---- manager -----------------------------------------------------------------------------------------------

/**
 * Could Web Audio decode this response? A host without the `/media/` route answers 404; some static hosts answer a
 * missing path with 200 + the SPA's index.html instead, and fetching *that* would fail to decode as silently as a
 * 404 would — so the fallback looks at the declared type too.
 *
 * A response that declares no type at all is not treated as wrong: absence of a header is not evidence of an HTML
 * page, and fetch stubs / minimal hosts legitimately omit it.
 * @param {{ ok?: boolean, headers?: { get?: (n: string) => string | null } }} res
 */
function isAudioResponse(res) {
  if (!res || !res.ok) return false;
  const type = res.headers?.get?.('content-type');
  return !type || /^\s*audio\//i.test(type);
}
export class AudioManager {
  /**
   * @param {{ getManifest?: () => any, win?: any, onFailed?: (url: string) => boolean }} [opts]
   *   onFailed: a sound did not load — whether that made the manifest fall back (a cosmetic plugin's file: see the header)
   */
  constructor(opts = {}) {
    this.getManifest = typeof opts.getManifest === 'function' ? opts.getManifest : () => null;
    this.onFailed = typeof opts.onFailed === 'function' ? opts.onFailed : null;
    /** sounds whose failure made the manifest fall back (a cosmetic plugin's file): a caller picks its entry again */
    this.fellBack = new Set();
    this.random = typeof opts.random === 'function' ? opts.random : Math.random;   // a unit sound's chance (mix.p)
    this.win = opts.win ?? (typeof window !== 'undefined' ? window : null);
    this.ctx = null;
    this.master = null;
    this.bgmGain = null;
    this.fever = null;        // the Fever song playing (feverStart): { url, token, node }
    this.feverToken = 0;
    this.stingLoops = new Map(); // unit id → its skill's held sting loop (_sting): { token, node }
    this.stingToken = 0;
    this.stingVoices = new Map(); // bank id → its playing stings / note sounds in start order (_playBank)
    this.stingField = 0;          // bumped by stopPoolSounds: a sting decoded after it belongs to the old battle
    this.fxCtrlGen = new Map();   // '<unitId>|<bankId>' → generation bumped by FX_CTRL_STOP to cancel in-flight decodes
    this.sfxGain = null;      // (fork) the battle sounds' slider (the mixer's FX_Battle_Control)
    this.uiGain = null;       // (fork) the UI sounds' slider (FX_UI_Control), set with sfxGain
    this.voiceGain = null;
    this.mixer = null;        // (fork) the official MainMixer (audioMixer.js): _out(group) feeds a sound into it
    // (fork) all three equal: the official client defaults them alike (SettingManager.CommonSettingData, all 1), so the
    // mixer's balance between music, SFX and voices holds; 0.8 keeps headroom under the official full volume
    this.volumes = { bgm: 0.8, sfx: 0.8, voice: 0.8, muted: false };
    this.buffers = new Map(); // url → Promise<AudioBuffer|null> (insertion order = LRU)
    this.bufBytes = new Map(); // url → decoded PCM bytes (the byte budget of the LRU, see _buffer)
    this.prefetched = new Map(); // (fork) url → Promise<ArrayBuffer|null> downloaded ahead, until _buffer takes it (prefetch)
    this.warned = new Set();
    this.limiter = new SfxLimiter();
    this.realVoices = new Set();    // active real battle voices holding a limiter slot (<= MAX_VOICES)
    this.virtualVoices = new Set(); // demoted/virtual battle voices advancing silently (<= MAX_VIRTUAL_VOICES)
    this.voiceSeq = 0;              // monotonic tie-breaker for audibility ordering
    this.snapshotStack = [];        // active snapshot bankIds (top = last), matching SnapshotBank.s_activeSnapshotBank
    this.snapshotCounts = new Map(); // bankId -> active playing instance count
    this.snapshotGen = 0;           // field-cleanup generation guard against stale onended callbacks
    this.battlePaused = false;      // true while solo battle or dev sandbox is paused (AllLowpass snapshot)
    this.poolVoices = new Map(); // official bank id → playing/virtual instances in start order
    this.poolRequests = new Set(); // decoding / delayed requests; no playing slots reserved
    this.poolLoads = new Map(); // url → coalesced decode requests (one subscriber per URL, even across fields)
    this.poolFieldToken = 0;
    // prep landings (deployCue): their own voices — a full pool hands the oldest one's voice to the newest (_playLanding);
    // no per-file gap (one landing per piece, the cap bounds the overlap), the per-piece cooldown of the battle sounds
    this.landLimiter = new SfxLimiter({ maxVoices: LAND_VOICES, maxPerUrl: LAND_VOICES, urlGapMs: 0 });
    this.landVoices = [];      // the landing sounds holding a voice, oldest first: { url, src, gain, over, release }
    this.landStats = { started: 0, stolen: 0 }; // landing sounds started / taken over since the page opened (dev / tests)
    this.landWarm = false;     // the field view asked for the landing sounds ahead while they could not be fetched (warmLandings)
    this.voiceGate = new VoiceGate();
    this.voiceNode = null;    // { src, gain, url, token } of the line on air
    this.voiceToken = 0;
    this.bondCueNode = null;
    this.bondCueToken = 0;
    this.bondCueScope = null;
    this.voiceOverrides = {};
    this.voiceLang = 'cn';    // settings 语音语言: cn | jp | en | kr (VOICE_TREES; a missing line falls back to audio.voice)
    this.voiceNative = false; // settings 本土语言: an operator with an own-language dub speaks it unless their own pick wins
    this.startVoiceDone = false; // 行动出发 of this field (the first operator deployed says it)
    this.uiVoices = 0;
    this.wantBgm = null;      // desired key (kept while locked)
    this.lastBgmKey = null;   // the key the screen asked for last (refreshBgm)
    this.bgm = null;          // { key, loopUrl, nodes: [{src, gain}], gain }
    this.bgmToken = 0;
    this.bgmStarting = null;  // { url, token } of the loop _startBgm is loading (kept by _trimBuffers while the token holds)
    this.ticks = [];          // (fork) playBgmTimed's touchdown ticks still to play (stopTimedBgm stops them)
    this.lobbyTrack = null;   // 自定义大厅音乐: { id, read } of the player's own file (setLobbyTrack), else null
    this.onLobbyTrackFailed = null; // called when that file would not decode (the official track plays instead)
    this.units = new Map();   // battle unit id → defId
    this.pendingSkill = new Map(); // unit id → the 'skill' tuple that arrived before the unit was known (see _track)
    this.castKeys = null;         // (fork) { sfx, map }: effect key → enemy skill impact part (fxKey)
    this.fxHitAt = new Map();     // (fork) '<unit>><to>|<tag>' → when that fx last came (_enemyFxHit's `gap`)
    this.turnHit = new Map();     // (fork) enemy id → its attack-turn skill's impact (fxHits['turn|<pk>'], _enemyCast)
    this.battleView = null;       // (fork) { pos(id) → {x, y} tiles | null, rate() → battle s per real s } (setBattleView)
    this.lastAttacker = new Map(); // target id → { def, at, skillIndex, skillActive } of the hostile attack aimed at it (its impact sound,
                                   // including the running skill's own `hits` — 赤刃明霄陈 S3's slash)
    this.consumed = new Set();     // summons used up by their own effect (香槟炸弹 exploded): no death sound
    this.installed = false;
    this._unlock = this._unlock.bind(this);
    this._onVis = this._onVis.bind(this);
  }

  /** Attach gesture unlock + visibility handling. Idempotent. */
  install() {
    if (this.installed || !this.win) return;
    this.installed = true;
    try {
      for (const ev of UNLOCK_EVENTS) this.win.addEventListener(ev, this._unlock, { capture: true, passive: true });
      this.win.document?.addEventListener?.('visibilitychange', this._onVis);
      // iOS / iPadOS: a phone call, Siri or another app puts the context into 'interrupted'; coming back to the page
      // (pageshow / focus) resumes it (plus the next gesture, below)
      this.win.addEventListener?.('pageshow', this._onVis);
      this.win.addEventListener?.('focus', this._onVis);
    } catch { /* ignore */ }
  }

  get unlocked() { return !!this.ctx; }

  /**
   * First user gesture: create the context. The gesture listeners stay until the context actually runs — iOS Safari
   * only counts touchend / click (not pointerdown / touchstart) as activation, so a context created on pointerdown can
   * stay 'suspended' until the finger lifts. A 1-sample silent buffer is played inside the gesture (older WebKit only
   * unlocks output after something was started in a gesture).
   */
  _unlock() {
    if (this.ctx) {
      const st = this.ctx.state;
      if (st === 'running') { this._dropUnlock(); return; }
      if (!this.win?.document?.hidden) {
        this._primeOutput();
        const p = this.ctx.resume?.();
        if (p && typeof p.then === 'function') p.then(() => { if (this.ctx?.state === 'running') this._dropUnlock(); }, () => {});
      }
      return;
    }
    try {
      const AC = this.win?.AudioContext || this.win?.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      // master (mute) → the official mixer; the sliders are its three ~…_VolumeControl groups, the music and voice
      // inputs its Music / Voice groups (a sound of the SFX channel picks its group: _out)
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      this.mixer = new AudioMixer(this.ctx, this.master);
      [this.bgmGain] = this.mixer.controls('bgm');
      [this.voiceGain] = this.mixer.controls('voice');
      [this.sfxGain, this.uiGain] = this.mixer.controls('sfx');
      this.musicIn = this.mixer.input('Music');
      this.voiceIn = this.mixer.input('Voice');
      // iOS / iPadOS: a call, Siri or another app's audio moves a running context to 'interrupted' (or 'suspended');
      // a resume without a gesture may then be refused — listen for the next gesture again (dropped once it runs)
      try {
        this.ctx.addEventListener?.('statechange', () => {
          const s = this.ctx?.state;
          if (s && s !== 'running' && s !== 'closed' && !this.win?.document?.hidden) this._armUnlock();
        });
      } catch { /* ignore */ }
      this._applyVolumes();
      this._primeOutput();
      if (this.landWarm) this.warmLandings();
      if (this.ctx.state === 'running') this._dropUnlock();
      else {
        const p = this.ctx.resume?.();
        if (p && typeof p.then === 'function') p.then(() => { if (this.ctx?.state === 'running') this._dropUnlock(); }, () => {});
      }
      if (this.wantBgm) { const k = this.wantBgm; this.wantBgm = null; this.playBgm(k); }
    } catch (err) {
      this._warn('ctx', err);
      this.ctx = null;
    }
  }

  /** (Re-)attach the gesture listeners after the context stopped running while visible (see _unlock / _onVis). */
  _armUnlock() {
    if (!this._unlockDropped || !this.win) return;
    this._unlockDropped = false;
    try { for (const ev of UNLOCK_EVENTS) this.win.addEventListener(ev, this._unlock, { capture: true, passive: true }); } catch { /* ignore */ }
  }

  /** Remove the first-gesture listeners (the context runs). */
  _dropUnlock() {
    if (this._unlockDropped || !this.win) return;
    this._unlockDropped = true;
    try { for (const ev of UNLOCK_EVENTS) this.win.removeEventListener(ev, this._unlock, { capture: true }); } catch { /* ignore */ }
  }

  /** Start a silent 1-sample buffer (inside a user gesture: unlocks output on older WebKit). */
  _primeOutput() {
    try {
      const c = this.ctx;
      if (!c || typeof c.createBuffer !== 'function') return;
      const src = c.createBufferSource();
      src.buffer = c.createBuffer(1, 1, c.sampleRate || 44100);
      src.connect(c.destination);
      src.start ? src.start(0) : src.noteOn?.(0);
    } catch { /* ignore */ }
  }

  _onVis() {
    try {
      if (!this.ctx) return;
      if (this.win?.document?.hidden) this.ctx.suspend().catch(() => {});
      else if (this.ctx.state !== 'running') {
        // back on the page: resume, and keep a gesture ready in case the browser wants one first (iOS after a call)
        this._armUnlock();
        this.ctx.resume().then(() => { if (this.ctx?.state === 'running') this._dropUnlock(); }, () => {});
      }
    } catch { /* ignore */ }
  }

  _warn(key, err) {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    try { console.warn(`[audio] ${key} unavailable`, err?.message || err || ''); } catch { /* ignore */ }
  }

  /**
   * Set channel volumes (0..1) and mute.
   * @param {{ bgm?: number, sfx?: number, voice?: number, muted?: boolean }} v
   */
  setVolumes(v) {
    const n = (x, d) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : d);
    const wasSilent = this.bgmSilent;
    this.volumes = {
      bgm: n(v?.bgm, this.volumes.bgm),
      sfx: n(v?.sfx, this.volumes.sfx),
      voice: n(v?.voice, this.volumes.voice),
      muted: typeof v?.muted === 'boolean' ? v.muted : this.volumes.muted,
    };
    this._applyVolumes();
    if (this.volumes.muted || this.volumes.sfx <= 0) this.stopBondCue();
    // the music became audible again: download and start the track the screen wants now (none was fetched meanwhile)
    if (wasSilent && !this.bgmSilent && this.ctx && this.wantBgm) { const k = this.wantBgm; this.wantBgm = null; this.playBgm(k); }
    if (this.landWarm && this.ctx && !this.volumes.muted && this.volumes.sfx > 0) this.warmLandings();
  }

  /** Is the music silent — muted, or the BGM volume at 0? Then no BGM is downloaded (playBgm). */
  get bgmSilent() { return this.volumes.muted || this.volumes.bgm <= 0; }

  /**
   * The voice dub (settings 语音语言): a VOICE_LANGS value plays that tree (voiceLine), anything else `audio.voice`
   * (中文, the default). The line on air finishes in its own dub; the next one follows the setting. A per-operator
   * override (the second argument, settings.voiceOverrides) wins when this server has that tree (voiceLangFor).
   * (fork) Changing the global language clears those overrides — ui/settings.js updateSettings does it, not this.
   * @param {string} lang
   * @param {Record<string, string>} [overrides]
   */
  setVoiceLang(lang, overrides = this.voiceOverrides) {
    this.voiceLang = VOICE_LANGS.includes(lang) ? lang : 'cn';
    this.voiceOverrides = sanitizeVoiceOverrides(overrides);
  }

  /**
   * The settings' 本土语言 switch: an operator with an own-language dub (`audio.voiceNative`) speaks it instead of
   * the global dub; the operator's own pick still wins (voiceLangFor).
   * @param {boolean} on
   */
  setVoiceNative(on) {
    this.voiceNative = on === true;
  }

  /** The dub `charId` speaks now (voiceLangFor), given the manifest this manager reads. */
  _voiceLangOf(charId) {
    return voiceLangFor(charId, this.voiceLang, this.voiceOverrides, { native: this.voiceNative, audio: this.getManifest()?.audio });
  }

  /**
   * Resolve the dub language (`cn` | `jp` | `en` | `kr`) for per-language SFX banks (`bornLangs` / `skillLangs`).
   * Uses the operator/outfit voice tree when present in the manifest, or falls back directly to override/global dub
   * when testing with an SFX-only manifest.
   */
  _sfxVoiceLang(charId, voiceKey = null) {
    const audio = this.getManifest()?.audio;
    if (audio?.voice?.[charId]) {
      if (typeof voiceKey === 'string' && voiceKey && audio.voice?.[voiceKey]) {
        return outfitLangOf(this, charId, voiceKey, audio);
      }
      return this._voiceLangOf(charId);
    }
    const own = this.voiceOverrides?.[charId];
    return VOICE_LANGS.includes(own) ? own : this.voiceLang;
  }

  _applyVolumes() {
    if (!this.ctx) return;
    try {
      const t = this.ctx.currentTime;
      this.master.gain.setTargetAtTime(this.volumes.muted ? 0 : 1, t, 0.03);
      // Official curve (CN GameAssembly.dll AudioHelper$$VolumePercentToLevel 0x6afabe0):
      // 20 * log10(clamp(v, 0.0001, 10)) dB = linear amplitude `v` on the three ~*_VolumeControl groups.
      this.bgmGain.gain.setTargetAtTime(this.volumes.bgm, t, 0.05);
      this.sfxGain.gain.setTargetAtTime(this.volumes.sfx, t, 0.03);
      this.uiGain?.gain.setTargetAtTime(this.volumes.sfx, t, 0.03);
      this.voiceGain.gain.setTargetAtTime(this.volumes.voice, t, 0.03);
    } catch { /* ignore */ }
  }

  /**
   * (fork) Where an SFX-channel sound connects: its official mixer group's input (UI_GROUP / BATTLE_GROUP when the bank
   * names none). Without the mixer (a test rig that set the gains by hand), the SFX channel's gain.
   * @param {string|null|undefined} group @param {boolean} [ui] a UI sound (its fallback group is UI_GROUP)
   */
  _out(group, ui = false) {
    return this.mixer ? this.mixer.input(group, ui ? UI_GROUP : BATTLE_GROUP) : this.sfxGain;
  }

  /** (fork) A UI / battle sound's mixer group by its sfx.ui / sfx.battle name (manifest sfx.groups). */
  _groupOf(kind, name) {
    return this.getManifest()?.audio?.sfx?.groups?.[kind]?.[name] ?? null;
  }

  /** A sound did not load: tell `onFailed` (a cosmetic plugin's file falls back) and remember that it did. */
  _failed(url) {
    try { if (this.onFailed?.(url)) { this.fellBack.add(url); return true; } } catch { /* ignore */ }
    return false;
  }

  /**
   * A sound's bytes from the network. Throws when they cannot be had.
   * @param {string} url @param {RequestInit} [init] (prefetch: the request's priority)
   */
  async _fetchBytes(url, init) {
    // Extension-less URL first so download managers leave the BGM alone; a host without /media/ still works.
    const media = mediaUrl(url);
    let res = await fetch(media, init);
    if (media !== url && !isAudioResponse(res)) {
      // Drop the unusable response (404, or a 200 that is really index.html) before trying the original URL.
      try { await res.body?.cancel?.(); } catch { /* the fallback request matters more than draining this one */ }
      res = await fetch(url, init);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.arrayBuffer();
  }

  /**
   * (fork) Download a sound's bytes now, before the first gesture if need be (a download needs no gesture; decoding waits
   * for the context): the entry film must have its sound ready when it starts (ui/entryFilm.js). `_buffer` takes the bytes
   * over, so nothing is requested twice.
   * @param {string} url @param {RequestInit} [init] the request's options (its priority)
   * @returns {Promise<ArrayBuffer|null>} null when they could not be had
   */
  prefetch(url, init) {
    // already decoded (the film again, on a return to the login screen): nothing to download, and _buffer would never take it
    if (typeof url !== 'string' || !url || url.startsWith(LOCAL_BGM) || this.buffers.has(url)) return Promise.resolve(null);
    let p = this.prefetched.get(url);
    if (!p) {
      p = this._fetchBytes(url, init).catch(() => null);
      this.prefetched.set(url, p);
    }
    return p;
  }

  /** Fetch + decode (cached, LRU). Resolves null on failure. */
  _buffer(url) {
    if (!this.ctx || typeof url !== 'string' || !url) return Promise.resolve(null);
    const hit = this.buffers.get(url);
    if (hit) {
      this.buffers.delete(url);
      this.buffers.set(url, hit);
      return hit;
    }
    const p = (async () => {
      try {
        let ab;
        if (url.startsWith(LOCAL_BGM)) {
          // 自定义大厅音乐: the bytes of the player's own file (setLobbyTrack), never a request
          const own = this.lobbyTrack;
          if (!own || url !== LOCAL_BGM + own.id) return null;
          ab = await own.read();
        } else {
          // (fork) a download already running or finished (prefetch) is used, not started again; one that failed retries
          const early = this.prefetched.get(url);
          this.prefetched.delete(url);
          ab = (early && await early) || await this._fetchBytes(url);
        }
        const buf = await this.decodeBytes(ab);
        if (!buf && !url.startsWith(LOCAL_BGM)) this._failed(url);
        return buf;
      } catch (err) {
        this._warn(url, err);
        if (!url.startsWith(LOCAL_BGM)) this._failed(url);
        return null;
      }
    })();
    this.buffers.set(url, p);
    p.then((buf) => {
      // a decode that finishes after its entry left the cache (evicted while loading, or the player's own track
      // replaced or switched off meanwhile — setLobbyTrack) records nothing: bufBytes only ever counts entries of
      // `buffers`, so the budget of _trimBuffers can never keep a size it has no entry to evict (#814 review)
      if (!buf || this.buffers.get(url) !== p) return;
      try {
        this.bufBytes.set(url, pcmBytes(buf));
        this._trimBuffers();
      } catch { /* ignore */ }
    }, () => {});
    this._trimBuffers();
    return p;
  }

  /**
   * Decode audio bytes in this manager's context (null before the first gesture, or when the bytes do not decode).
   * ui/lobbyMedia.js checks the player's own music with it, and hands the result to setLobbyTrack (no second decode).
   * @param {ArrayBuffer} ab @returns {Promise<AudioBuffer|null>}
   */
  decodeBytes(ab) {
    const ctx = this.ctx;
    if (!ctx) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const r = ctx.decodeAudioData(ab, resolve, () => resolve(null));
        if (r && typeof r.then === 'function') r.then(resolve, () => resolve(null));
      } catch { resolve(null); }
    });
  }

  /** The loops the music needs now: the playing one, and the one being started (the latest playBgm's). */
  _bgmInUse() {
    const urls = new Set();
    if (this.bgm?.loopUrl) urls.add(this.bgm.loopUrl);
    if (this.bgmStarting && this.bgmStarting.token === this.bgmToken) urls.add(this.bgmStarting.url);
    for (const u of this.bgmArmed ?? []) urls.add(u);
    return urls;
  }

  /**
   * (fork, the Steam Knight slice) Decode `key`'s track now and keep it out of _trimBuffers' reach until another key (or
   * null) is armed, so a timed start (playBgmTimed: his entrance, the sandbox's listen buttons) begins on time: an idle
   * track past the budget was dropped right after decoding (his 6-minute Centuries decodes to about 138 MB, the budget
   * is 64 MB), and its next start waited about 2 s for a new decode. Before the context exists: nothing.
   */
  armBgm(key) {
    try {
      const track = key ? this._bgmTrack(key) : null;
      this.bgmArmed = track ? [track.intro, track.loop].filter(Boolean) : null;
      if (this.ctx && this.bgmArmed) for (const u of this.bgmArmed) this._buffer(u);
    } catch (err) { this._warn('bgm-arm', err); }
  }

  /**
   * Evict least-recently-used buffers until both the entry count and the decoded-PCM budget hold. The count alone is
   * not enough once voice lines are in the cache: 180 of them are ~100 MB of PCM (a voice decodes to 0.4–1.3 MB).
   * The loop that plays or is being started is never evicted. It counts, but the other sounds always keep at least half
   * the budget: one track alone can be past it (the official 190.9 s m_bat_kazimierz2_2_loop is ~73 MB of PCM at
   * 48 kHz stereo, the player's own lobby music up to ~140 MB), and before, such a track flushed every sound and then
   * itself on each start, as `bgm` is still null while it loads (#814 review) [ASSUMED: the half]. Over the budget,
   * idle tracks (BIG_BUFFER) leave first, then the LRU walk.
   */
  _trimBuffers() {
    const keep = this._bgmInUse();
    let bytes = 0;
    let kept = 0;
    for (const [url, n] of [...this.bufBytes]) {
      if (!this.buffers.has(url)) { this.bufBytes.delete(url); continue; } // never a size without its entry (see _buffer)
      if (keep.has(url)) kept += n; else bytes += n;
    }
    const limit = Math.max(BUFFER_BYTES - kept, BUFFER_BYTES / 2);
    if (this.buffers.size <= BUFFER_CACHE && bytes <= limit) return;
    const drop = (url) => {
      bytes -= this.bufBytes.get(url) || 0;
      this.buffers.delete(url);
      this.bufBytes.delete(url);
    };
    if (bytes > limit) {
      for (const url of [...this.buffers.keys()]) {
        if (bytes <= limit) break;
        if (!keep.has(url) && (this.bufBytes.get(url) || 0) > BIG_BUFFER) drop(url);
      }
    }
    for (const url of [...this.buffers.keys()]) {
      if (this.buffers.size <= BUFFER_CACHE && bytes <= limit) break;
      // never evict the music in use (a voice keeps its own reference to its buffer)
      if (!keep.has(url)) drop(url);
    }
  }

  /** Preload a list of URLs (e.g. UI SFX) once unlocked. */
  preload(urls) {
    if (!this.ctx) return;
    for (const u of Array.isArray(urls) ? urls : []) this._buffer(u);
  }

  // ---- BGM ------------------------------------------------------------------------------------------------

  /**
   * Switch BGM (null stops). Same loop URL ⇒ no restart. Before the first gesture, or while the music is silent
   * (`bgmSilent`), the key is only remembered (`wantBgm`) and nothing is downloaded; a different track that is still
   * playing stops. `_unlock` / `setVolumes` start the remembered track once it can be heard.
   * @param {string|null} key see bgmKeyFor
   */
  playBgm(key) {
    try {
      this.lastBgmKey = key;
      if (!this.ctx) { this.wantBgm = key; return; }
      if (this.bgmSilent) {
        this.wantBgm = key;
        const silentTrack = this._bgmTrack(key);
        if (this.bgm && silentTrack && this.bgm.loopUrl === silentTrack.loop) { this.bgm.key = key; return; }
        ++this.bgmToken; // a start still waiting for its download stays silent too
        this._fadeOutBgm();
        return;
      }
      this.wantBgm = null;
      const track = this._bgmTrack(key);
      if (this.bgm && track && this.bgm.loopUrl === track.loop) { this.bgm.key = key; return; }
      if (!track && !this.bgm) return;
      const token = ++this.bgmToken;
      this._fadeOutBgm();
      if (!track) return;
      this._startBgm(key, track, token);
    } catch (err) { this._warn('bgm', err); }
  }

  /**
   * (fork, the Steam Knight slice: flow v2 A2) Play `key` so that its track time `dropAt` (s on the track as it plays:
   * the intro, then the loop from the intro's end) is heard `inS` real seconds from now. A drop further away than the
   * run-up to it means silence first, then the track from its start; a nearer one starts the track part-way. The track
   * playing before fades out over `fade` s (the new one fades in over it only when it starts part-way). `click`: a short
   * tick at the drop (the panel's "hear the entrance"). `remember: false` (a preview) leaves the screen's track
   * (`lastBgmKey`) alone, so stopTimedBgm brings it back. Silent music (or before the first gesture): as playBgm.
   * @returns {boolean} the start was scheduled
   */
  playBgmTimed(key, { dropAt = 0, inS = 0, fade = FADE_S, click = false, remember = true } = {}) {
    try {
      const track = this._bgmTrack(key);
      if (!this.ctx || this.bgmSilent || !track || !Number.isFinite(dropAt) || !Number.isFinite(inS)) {
        if (remember) this.playBgm(key);
        return false;
      }
      if (remember) this.lastBgmKey = key;
      this.wantBgm = null;
      const token = ++this.bgmToken;
      this._fadeOutBgm(fade);
      for (const t of this.ticks.splice(0)) { try { t.stop(); } catch { /* ignore */ } }
      const now = this.ctx.currentTime;
      const at = now + Math.max(0, inS) - Math.max(0, dropAt);   // the AudioContext time of the track's 0:00
      if (click) this._tick(now + Math.max(0, inS));
      this._startBgm(key, track, token, { at, fade });
      return true;
    } catch (err) { this._warn('bgm-timed', err); return false; }
  }

  /**
   * (fork) Where the playing track is: { key, t } with `t` in s on the track as it plays (the intro, then the loop,
   * wrapped on the loop's repeats); negative while a timed start still waits in silence. null: no track.
   */
  bgmPosition() {
    const b = this.bgm;
    if (!b || !this.ctx || !Number.isFinite(b.base)) return null;
    let t = this.ctx.currentTime - b.base;
    if (b.loopDur > 0 && t > b.loopAt + b.loopDur) t = b.loopAt + ((t - b.loopAt) % b.loopDur);
    return { key: b.key, t };
  }

  /** (fork) End a timed start or preview (playBgmTimed): the music fades out over `fade` s; `back`: the screen's track again. */
  stopTimedBgm({ fade = FADE_S, back = true } = {}) {
    try {
      ++this.bgmToken;
      this._fadeOutBgm(fade);
      for (const t of this.ticks.splice(0)) { try { t.stop(); } catch { /* ignore */ } }
      if (back && this.lastBgmKey != null) this.playBgm(this.lastBgmKey);
    } catch (err) { this._warn('bgm-timed', err); }
  }

  /** (fork) A short tick at AudioContext time `t` on the music's path (the panel's touchdown mark). */
  _tick(t) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 1800;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.6, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    o.connect(g); g.connect(this.musicIn ?? this.bgmGain);
    o.start(t); o.stop(t + 0.08);
    this.ticks.push(o);
    o.onended = () => { const i = this.ticks.indexOf(o); if (i >= 0) this.ticks.splice(i, 1); try { g.disconnect(); } catch { /* ignore */ } };
  }

  /**
   * The manifest changed under the music (a cosmetic plugin switched on or off, a room's set arriving, a file that fell
   * back — main.js): the screen's track again — playBgm keeps the same loop playing and starts another one.
   */
  refreshBgm() {
    if (this.lastBgmKey != null) this.playBgm(this.lastBgmKey);
  }

  /**
   * 自定义大厅音乐 (ui/lobbyMedia.js): the player's own file in place of the lobby's track, wherever bgmKeyFor answers
   * 'lobby' (title, lobby, room, briefing, draft, 协议启动, result) — through the same BGM gain, fades and volume. `own` = { id, read }
   * (`read` resolves the file's bytes, decoded here: nothing is fetched), or null for the manifest's track again. The
   * screen's track changes at once. `decoded`: the AudioBuffer the file's check already made in this context
   * (decodeBytes), cached as the track instead of a second decode; like any idle track it leaves the cache first when
   * no lobby screen plays it (_trimBuffers).
   * @param {{ id: string, read: () => Promise<ArrayBuffer>, decoded?: AudioBuffer | null } | null} own
   */
  setLobbyTrack(own) {
    const prev = this.lobbyTrack;
    this.lobbyTrack = own && typeof own.read === 'function' && own.id ? { id: String(own.id), read: own.read } : null;
    if (prev && prev.id !== this.lobbyTrack?.id) { this.buffers.delete(LOCAL_BGM + prev.id); this.bufBytes.delete(LOCAL_BGM + prev.id); }
    const url = this.lobbyTrack ? LOCAL_BGM + this.lobbyTrack.id : null;
    if (url && own.decoded && this.ctx && !this.buffers.has(url) && pcmBytes(own.decoded) > 0) {
      this.buffers.set(url, Promise.resolve(own.decoded));
      this.bufBytes.set(url, pcmBytes(own.decoded));
    }
    this.refreshBgm();
    this._trimBuffers();
  }

  /** The track of a BGM key: the player's own lobby music (setLobbyTrack), else the manifest's (resolveBgm). */
  _bgmTrack(key) {
    if (key === 'lobby' && this.lobbyTrack) return { intro: null, loop: LOCAL_BGM + this.lobbyTrack.id };
    if (STEAM_KNIGHT_BGM[key]) return STEAM_KNIGHT_BGM[key];
    return resolveBgm(this.getManifest(), key);
  }

  /** `timed` (playBgmTimed): { at: the AudioContext time of the track's 0:00, fade }; the start may be part-way in. */
  async _startBgm(key, track, token, timed = null) {
    // kept by _trimBuffers while it loads (before the first await: a cache miss below trims at once)
    this.bgmStarting = { url: track.loop, token };
    const [intro, loop] = await needNow(Promise.all([track.intro ? this._buffer(track.intro) : null, this._buffer(track.loop)]));
    if (token !== this.bgmToken || !this.ctx) return;
    // the player's own lobby track that would not load (its file gone or no longer decodable): the official track, and
    // ui/lobbyMedia.js is told (onLobbyTrackFailed) so the switch shows it off
    if (!loop && this.lobbyTrack && track.loop === LOCAL_BGM + this.lobbyTrack.id) {
      this.buffers.delete(track.loop);
      this.lobbyTrack = null;
      try { this.onLobbyTrackFailed?.(); } catch { /* ignore */ }
      const official = this._bgmTrack(key);
      if (official) this._startBgm(key, official, token, timed);
      return;
    }
    // a cosmetic plugin's track that would not load: the track the manifest names now (its entry fell back)
    if ((!loop && this.fellBack.has(track.loop)) || (track.intro && !intro && this.fellBack.has(track.intro))) {
      const again = this._bgmTrack(key);
      if (again && (again.loop !== track.loop || again.intro !== track.intro)) { this._startBgm(key, again, token, timed); return; }
    }
    if (!loop) return;
    try {
      const ctx = this.ctx;
      const gain = ctx.createGain();
      gain.connect(this.musicIn ?? this.bgmGain);
      // t0: when the first sound starts; base: the time of the track's 0:00 (before t0 when a timed start is part-way in)
      const t0 = Math.max(ctx.currentTime + 0.05, timed ? timed.at : 0);
      const base = timed ? timed.at : t0;
      const fadeIn = !timed ? FADE_S : t0 - base > 0.01 ? timed.fade : 0.005;
      gain.gain.setValueAtTime(0, t0);
      // under a playing Fever song the new round track waits silent; the song's end brings it in (_duckBgm)
      if (!this.fever) gain.gain.linearRampToValueAtTime(1, t0 + fadeIn);
      const nodes = [];
      let loopAt = base;
      let xf = 0;
      if (intro) {
        xf = Math.min(track.xfade ?? XFADE_S, intro.duration / 2);
        const end = base + intro.duration;
        loopAt = end - xf;
        if (t0 < end) {
          const s = ctx.createBufferSource();
          s.buffer = intro;
          const g = ctx.createGain();
          s.connect(g); g.connect(gain);
          s.start(t0, t0 - base);
          g.gain.setValueAtTime(1, Math.max(t0, end - xf));
          g.gain.linearRampToValueAtTime(0, end);
          nodes.push({ src: s, gain: g });
        }
      }
      const s = ctx.createBufferSource();
      s.buffer = loop;
      s.loop = true;
      const g = ctx.createGain();
      s.connect(g); g.connect(gain);
      if (loopAt >= t0) {
        if (xf > 0) {
          g.gain.setValueAtTime(0, loopAt);
          g.gain.linearRampToValueAtTime(1, loopAt + xf);
        }
        s.start(loopAt);
      } else {
        // a timed start past the intro's end: into the loop where the track is by now
        if (xf > 0 && t0 < loopAt + xf) {
          g.gain.setValueAtTime((t0 - loopAt) / xf, t0);
          g.gain.linearRampToValueAtTime(1, loopAt + xf);
        }
        s.start(t0, (t0 - loopAt) % loop.duration);
      }
      nodes.push({ src: s, gain: g });
      // (fork) base / loopAt / loopDur: where the track is now (bgmPosition, the sandbox's music panel playhead)
      this.bgm = { key, loopUrl: track.loop, nodes, gain, base, loopAt: loopAt - base, loopDur: loop.duration };
    } catch (err) { this._warn('bgm-start', err); }
  }

  _fadeOutBgm(fade = FADE_S) {
    const cur = this.bgm;
    this.bgm = null;
    if (!cur || !this.ctx) return;
    try {
      const t = this.ctx.currentTime;
      cur.gain.gain.cancelScheduledValues(t);
      cur.gain.gain.setValueAtTime(cur.gain.gain.value, t);
      cur.gain.gain.linearRampToValueAtTime(0, t + fade);
      for (const n of cur.nodes) { try { n.src.stop(t + fade + 0.05); } catch { /* ignore */ } }
      setTimeout(() => { try { cur.gain.disconnect(); } catch { /* ignore */ } }, (fade + 0.3) * 1000);
    } catch { /* ignore */ }
  }

  // ---- Fever (Ave Mujica) -------------------------------------------------------------------------------
  /**
   * A Fever started on the watched field (b.ev ['fx', 'fever', …, { on: 1 }]): the Fever track (manifest `bgm.fever`, the
   * vocal KiLLKiSS — owner 2026-10-15) plays ONCE over the round's music, which drops out under it and fades back
   * after it. It starts at once at full volume and plays to its end even when Fever is over (the mode runs at 2×:
   * Fever is shorter than the song), to its last note (FEVER_END_S); a Fever that starts while it plays changes nothing (no
   * queue: owner 2026-10-16). Fever ending does nothing.
   */
  feverStart() {
    try {
      const url = this.getManifest()?.audio?.bgm?.fever?.intro || this.getManifest()?.audio?.bgm?.fever?.loop;
      if (!this.ctx || !url || this.volumes.muted || this.bgmSilent) return;
      if (this.fever) return;
      this._feverPlay(url);
    } catch (err) { this._warn('fever', err); }
  }

  _feverPlay(url) {
    const token = (this.feverToken = (this.feverToken || 0) + 1);
    this.fever = { url, token, node: null };
    this._duckBgm(true);
    this._buffer(url).then((buf) => {
      if (!buf || !this.ctx || !this.fever || this.fever.token !== token) return;
      try {
        const ctx = this.ctx;
        const src = ctx.createBufferSource(), gain = ctx.createGain();
        src.buffer = buf;
        src.connect(gain); gain.connect(this.musicIn ?? this.bgmGain);
        const t0 = ctx.currentTime, end = t0 + buf.duration;
        gain.gain.setValueAtTime(1, t0);
        gain.gain.setValueAtTime(1, Math.max(t0, end - FEVER_END_S));
        gain.gain.linearRampToValueAtTime(0, end);
        src.start(t0);
        this.fever.node = { src, gain };
        src.onended = () => {
          try { src.disconnect(); gain.disconnect(); } catch { /* ignore */ }
          if (!this.fever || this.fever.token !== token) return;
          this.fever = null;
          this._duckBgm(false);
        };
      } catch (err) { this._warn('fever-start', err); }
    }, () => { if (this.fever?.token === token) { this.fever = null; this._duckBgm(false); } });
  }

  /** Stop the Fever track now (a new field, leaving the battle): the round's music comes back. */
  feverStop() {
    const f = this.fever;
    this.fever = null;
    if (!f) return;
    this.feverToken = (this.feverToken || 0) + 1;
    try {
      if (f.node && this.ctx) {
        const t = this.ctx.currentTime;
        f.node.gain.gain.cancelScheduledValues(t);
        f.node.gain.gain.setValueAtTime(f.node.gain.gain.value, t);
        f.node.gain.gain.linearRampToValueAtTime(0, t + FADE_S);
        f.node.src.stop(t + FADE_S + 0.05);
      }
    } catch { /* ignore */ }
    this._duckBgm(false);
  }

  /** The round's track under the Fever song: cut out (`down`, FEVER_DUCK_S) and faded back (FEVER_BACK_S). */
  _duckBgm(down) {
    const cur = this.bgm;
    if (!cur || !this.ctx) return;
    try {
      const t = this.ctx.currentTime;
      cur.gain.gain.cancelScheduledValues(t);
      cur.gain.gain.setValueAtTime(cur.gain.gain.value, t);
      cur.gain.gain.linearRampToValueAtTime(down ? 0 : 1, t + (down ? FEVER_DUCK_S : FEVER_BACK_S));
    } catch { /* ignore */ }
  }

  /**
   * (fork) The official sound a kit fx stands for (manifest sfx.units[charId].fxSounds['<kind>|<skill tag>'], 塔露拉 S3's
   * 簇火 and overload), on its bank's pool. A volley's launch sound plays once [ASSUMED: its bank allows one at a time, so
   * the client's per-shot births cut each other], with the volley rather than each shot's birth delay.
   */
  _fxSound(kind, ex, x = NaN, y = NaN) {
    if (kind === 'burst') { this._burstSound(ex, x, y); return; }
    if (ex?.id != null && FX_CTRL_STOP[kind]) {
      this._ctrlStopFx(kind, ex.id);
    }
    // (fork) the unit the fx names (`id`), else its shooter (`src`: 蕾缪安's locks and shots name the enemy); a key with
    // '#<skill index>' is that equipped skill's own (her S2 aim and S3 lock are both 'lock')
    // (fork, enemy sound audit job 3) an enemy's moments: its table (plan.mjs ENEMY_MOMENT_SOUND_BANKS) keyed by the fx's
    // `kind` / `form` instead, and a beam's / link's shooter (`from`) counts too
    for (const id of [ex.id, ex.src, ex.from]) {
      const u = id != null ? this.units.get(id) : null;
      if (u && id === ex.from && id !== ex.id && id !== ex.src && u.side !== 'enemy') continue;
      const table = u ? unitSfx(this.getManifest()?.audio?.sfx, u.def, u.outfit)?.fxSounds : null;
      if (!table) continue;
      const tag = `${kind}|${ex.skill ?? ''}`;
      let e = (Number.isInteger(u.skillIndex) ? table[`${tag}#${u.skillIndex}`] : null) ?? table[tag];
      if (!e && u.side === 'enemy') e = table[`${kind}|${ex.kind ?? ex.form ?? ''}`];
      // an enemy's moment, or a held loop (炎佑, an ally built from an enemy record)
      if (e && (u.side === 'enemy' || e.loop || e.endLoop)) { this._enemyMoment(id, e, x, y); return; }
      if (typeof e?.url === 'string') { this._playParts(e, NOTE_GAIN, this._panOf(id, x, y), id); return; }
    }
  }

  /**
   * Apply official `soundFXCtrlBanks` stop rules for an fx/death event (`swap`, `dollEnd`, `die`) on `unitId`.
   */
  _ctrlStopFx(event, unitId) {
    const rules = FX_CTRL_STOP[event];
    if (!rules || unitId == null) return;
    for (const { bank, fadeS } of rules) {
      const ctrlKey = `${unitId}|${bank}`;
      this.fxCtrlGen.set(ctrlKey, (this.fxCtrlGen.get(ctrlKey) || 0) + 1);
      const voices = this.stingVoices.get(bank);
      if (!voices?.length) continue;
      for (const v of [...voices]) {
        if (v.unitId === unitId) {
          this._killVoice(v, { fade: true, fadeS, promote: true });
        }
      }
    }
  }

  /**
   * (fork, enemy sound audit job 3) One enemy moment (sfx.units[id].fxSounds entry): its sounds on their pools, then its
   * held loop — started (`loop`, until the unit's skill ends, it dies or the field changes) or ended (`endLoop`).
   * Only the bank's own limits apply (audio_data maxSoundAllowed / popOldest, in `_playBank`). A part's `after` is its
   * spine event's time in the official clip (seconds of game time, plan.mjs ENEMY_MOMENT_SOUND_BANKS cites each): divided by
   * the battle's playback rate (_battleRate, setBattleView), dropped when the field changed meanwhile.
   */
  _enemyMoment(id, e, x = NaN, y = NaN) {
    const speed = this._battleRate();
    const pan = this._panOf(id, x, y);
    for (const p of [e, ...(Array.isArray(e.also) ? e.also : [])]) {
      if (typeof p?.url !== 'string') continue;
      if (!(p.after > 0)) { this._playBank(p.url, p.pool, UNIT_BASE_GAIN, pan); continue; }
      const token = this.poolFieldToken;
      setTimeout(() => { if (token === this.poolFieldToken) this._playBank(p.url, p.pool, UNIT_BASE_GAIN, this._panOf(id, x, y)); }, p.after * 1000 / speed);
    }
    if (e.endLoop) { this._stopStingLoop(id); return; }
    if (typeof e.loop !== 'string') return;
    const cur = this.stingLoops.get(id);
    if (!cur || cur.url !== e.loop) {
      const pools = this.getManifest()?.audio?.sfx?.pools;
      const spatial = !!(e.loopPool && pools?.[e.loopPool]?.spatial);
      this._stingLoop(id, e.loop, this._unitUrlGroup?.(this.units.get(id)?.def, 'skill', e.loop, null) ?? null, { spatial, pan });
      const now = this.stingLoops.get(id);
      if (now) now.url = e.loop;
    }
  }

  /**
   * (fork) A sound and the ones listed with it (`also`: one official moment's several banks, tools/assets/plan.mjs
   * FX_SOUND_BANKS / attackAlso), each on its bank's pool; one with `after` waits that many seconds [ASSUMED: real time,
   * not the battle speed] and is dropped when the field changed meanwhile.
   */
  /**
   * (fork, enemy sound audit chunk 2) An enemy skill cast (b.ev ['cast', id, slot]): manifest sfx.units[enemyId].casts[slot]
   * .start, its official ON_ABILITY_START / ON banks (and a projectile's BORN), at once. The skill's impact rings later,
   * when its own impact effect spawns (fxKey).
   */
  _enemyCast(id, slot) {
    const u = this.units.get(id);
    if (!u || u.side !== 'enemy') return;
    const ue = unitSfx(this.getManifest()?.audio?.sfx, u.def, null);
    const c = ue?.casts?.[String(slot)];
    const pan = this._panOf(id);
    for (const p of Array.isArray(c?.start) ? c.start : []) this._castPart(p, pan);
    // (fork, enemy sound audit job 3) a moment that rings with this cast (fxSounds 'cast|<skill pk>', a spine event)
    const m = typeof c?.pk === 'string' ? ue?.fxSounds?.[`cast|${c.pk.toLowerCase()}`] : null;
    if (m) this._enemyMoment(id, m);
    // (fork, enemy sound leftovers job 2) an attack-turn skill (castSlot, then the attack): its impact is that attack's
    const turn = c?.pk != null ? ue?.fxHits?.[`turn|${c.pk}`] : null;
    if (turn) {
      if (this.turnHit.size >= PENDING_SKILL_MAX) this.turnHit.delete(this.turnHit.keys().next().value);
      this.turnHit.set(id, turn);
    }
  }

  /**
   * (fork, enemy sound leftovers job 2) A kit fx (b.ev ['fx', kind, x, y, extra]) that times an enemy skill's impact:
   * manifest sfx.units[def].fxHits['<kind>|<extra.kind>'] of the unit the fx names (`id`, `from`, `src`), else of an enemy
   * dying in this batch (`died`: 新手祭司学徒's flask names nobody). Battle effects on or off alike. `gap`: the same fx of
   * the same pair again within that many battle seconds stays silent (one chain while the sim re-sends it every second).
   * @param {string} kind
   * @param {any} ex
   * @param {Map<any, string>} [died] enemy id → def of the 'die' events in this batch
   * @param {number} [x] the fx's point (tiles): where the shot starts or lands when a unit's position is unknown
   * @param {number} [y]
   */
  _enemyFxHit(kind, ex, died, x, y) {
    const sfx = this.getManifest()?.audio?.sfx;
    if (!sfx || !ex || typeof ex !== 'object') return;
    const tag = `${kind}|${typeof ex.kind === 'string' ? ex.kind : ''}`;
    const named = [ex.id, ex.from, ex.src].filter((x) => x != null);
    const cands = named.length ? named.map((id) => [id, this.units.get(id)?.def]) : [...(died || [])];
    for (const [id, def] of cands) {
      const e = def ? unitSfx(sfx, def, null)?.fxHits?.[tag] : null;
      if (typeof e?.url !== 'string') continue;
      if (e.gap > 0) {
        const at = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const k = `${id}>${ex.to ?? ''}|${tag}`;
        const last = this.fxHitAt.get(k);
        if (this.fxHitAt.size > 256) this.fxHitAt.clear();
        this.fxHitAt.set(k, at);
        if (last != null && at - last < (e.gap * 1000) / this._battleRate()) return;
      }
      this._castParts(e, this._flightAfter(e, id, ex, x, y), this._panOf(ex.to ?? id, x, y));
      return;
    }
  }

  /**
   * (fork) An fxHits entry and its `also` parts on their pools (_castPart): each `after` its own battle seconds (plus
   * `flight`: the lead part's shot in the air, _flightAfter), in real time at the battle's playback rate.
   */
  _castParts(e, flight = 0, pan = 0) {
    const rate = this._battleRate();
    for (const p of [e, ...(Array.isArray(e?.also) ? e.also : [])]) {
      if (typeof p?.url !== 'string') continue;
      const s = (p.after > 0 ? p.after : 0) + (p === e && flight > 0 ? flight : 0);
      if (!(s > 0)) { this._castPart(p, pan); continue; }
      const token = this.poolFieldToken;
      setTimeout(() => { if (token === this.poolFieldToken) this._castPart(p, pan); }, (s * 1000) / rate);
    }
  }

  _panOf(id = null, x = NaN, y = NaN) {
    const bv = this.battleView;
    if (!bv || typeof bv.pan !== 'function') return 0;
    try {
      if (id != null && typeof bv.pos === 'function') {
        const p = bv.pos(id);
        if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
          return Math.max(-1, Math.min(1, Number(bv.pan(p.x, p.y)) || 0));
        }
      }
      if (Number.isFinite(x) && Number.isFinite(y)) {
        return Math.max(-1, Math.min(1, Number(bv.pan(x, y)) || 0));
      }
    } catch { /* ignore */ }
    return 0;
  }

  _connectSpatial(ctx, gain, out, spatial, pan = 0) {
    if (spatial && typeof ctx?.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, Number.isFinite(pan) ? pan : 0));
      gain.connect(panner);
      panner.connect(out);
      return panner;
    }
    gain.connect(out);
    return null;
  }

  /**
   * (fork) Battle seconds an fxHits entry's shot flies (`speed`: its official projectile speed, tiles per s): from the
   * shooter `id` to the fx's `to`, each where the latest snapshot has it (setBattleView), else at the fx's point. 0 with
   * no speed, or when neither end is known.
   */
  _flightAfter(e, id, ex, x, y) {
    if (!(e?.speed > 0)) return 0;
    const at = Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
    const pos = (u) => { try { const p = u != null ? this.battleView?.pos?.(u) : null; return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null; } catch { return null; } };
    const a = pos(id) || at, b = pos(ex?.to) || at;
    return a && b ? Math.hypot(b.x - a.x, b.y - a.y) / e.speed : 0;
  }

  /** (fork) Battle seconds per real second now (the view's playback rate; 1 without a view). */
  _battleRate() {
    let r = 1;
    try { r = Number(this.battleView?.rate?.()); } catch { r = 1; }
    return r > 0 ? r : 1;
  }

  /** (fork) _battleRate, but 0 while the view reports the battle paused (rate 0): _battleDelay holds then. */
  _battleRateNow() {
    let r = 1;
    try { r = this.battleView?.rate ? Number(this.battleView.rate()) : 1; } catch { r = 1; }
    return r === 0 ? 0 : r > 0 ? r : 1;
  }

  /**
   * (fork) Where the units of the watched battle are and how fast it plays (screens/game.js): skill impact sounds timed in
   * battle seconds (sfx.units[id].fxHits) wait the real time that makes, and a shot's flight its real distance.
   * @param {{ pos?: (id: any) => ({ x: number, y: number } | null), rate?: () => number } | null} v
   */
  setBattleView(v) {
    this.battleView = v && typeof v === 'object' ? v : null;
  }

  /**
   * (fork, enemy sound audit chunk 2) An official effect started (render/vfx/system.js OfficialFx.onSpawn): when it is an
   * enemy skill's impact effect (sfx.units[id].casts[slot].keys), that skill's impact sound (its ON_ABILITY_HIT or
   * projectile HIT / REACH bank). Effects off (no spawns): no skill impact sounds.
   */
  fxKey(key) {
    const sfx = this.getManifest()?.audio?.sfx;
    if (!sfx || typeof key !== 'string') return;
    if (this.castKeys?.sfx !== sfx) {
      const map = new Map();
      for (const u of Object.values(sfx.units || {})) {
        for (const c of Object.values(u?.casts || {})) {
          if (typeof c?.hit?.url !== 'string') continue;
          for (const k of Array.isArray(c.keys) ? c.keys : []) if (!map.has(k)) map.set(k, c.hit);
        }
        // (fork, enemy sound audit job 3) an effect's own official sound (plan.mjs ENEMY_KEY_SOUND_BANKS)
        for (const [k, p] of Object.entries(u?.keySounds || {})) if (typeof p?.url === 'string' && !map.has(k.toLowerCase())) map.set(k.toLowerCase(), p);
      }
      this.castKeys = { sfx, map };
    }
    const part = this.castKeys.map.get(key.toLowerCase());
    // (fork, 2026-12-12) an operator's key sound may carry later parts (`also`, each `after` battle seconds: 克莱门莎 S3's
    // strikes after her mark — plan.mjs OPERATOR_KEY_SOUND_BANKS)
    if (part?.also) this._playParts(part, UNIT_BASE_GAIN);
    else if (part) this._castPart(part);
  }

  /**
   * (fork, 2026-12-13) A projectile of unit `id` reached its target as the official effects draw it (render/vfx/wiring.js
   * _arrive → OfficialFx onProjectileHit): the unit's own sound for that projectile's hit, manifest
   * sfx.units[charId].projHits[projectileKey] (plan.mjs PROJECTILE_HIT_BANKS: the client's ON_PROJECTILE_HIT / _REACH
   * bank of that projectile — 流星's arrow lands with p_imp_arrow_n), on its bank's pool. Effects off: no drawn arrival,
   * no such sound.
   */
  projectileHit(pk, id) {
    const u = typeof pk === 'string' && id != null ? this.units.get(id) : null;
    if (!u) return;
    const part = unitSfx(this.getManifest()?.audio?.sfx, u.def, u.outfit)?.projHits?.[pk];
    if (typeof part?.url === 'string') this._castPart(part, this._panOf(id));
  }

  /**
   * (fork, enemy sound leftovers job 1) A unit's sim form from a form fx: its `form` (shared/protocol.js fxForm — setForm,
   * a 重生's 'revive'), else a 'phase' fx's kind (“余音”'s setEchoForm: 'echo_gold' / 'echo_dark').
   */
  _noteForm(kind, ex) {
    const form = typeof ex.form === 'string' ? ex.form : kind === 'phase' && typeof ex.kind === 'string' ? ex.kind : undefined;
    const u = form !== undefined ? this.units.get(ex.id) : null;
    if (u) u.form = form;
  }

  /**
   * (fork, enemy sound leftovers job 1) The attack variant of an impact (unit()): its attacker's form when it has a variant
   * for it, else `dmg:<type>` when it has one for the damage type dealt (萨卡兹枯朽前锋's Originium mode: arts on an
   * infection tile), else none.
   */
  _hitVariant(by, type) {
    const vs = unitSfx(this.getManifest()?.audio?.sfx, by.def, by.outfit)?.variants;
    if (!vs) return null;
    if (by.form != null && vs[by.form]) return by.form;
    return vs[`dmg:${type}`] ? `dmg:${type}` : null;
  }

  /**
   * One enemy skill-cast part on its pool, every time it comes: a crowd casting together is held to the bank's own cap
   * alone (`maxSoundAllowed`, the oldest giving way with `popOldest`), as the official client's SoundFXBank holds only
   * its playing atoms (`Bank.m_activeAtoms`) and no time between plays (Il2Cpp dump.cs SoundFXBank / Bank fields;
   * audio_data soundFXBanks have no interval field).
   */
  _castPart(p, pan = 0) {
    if (typeof p?.url === 'string') this._playBank(p.url, p.pool, UNIT_BASE_GAIN, pan);
  }

  /**
   * (fork) The Steam Knight slice's sounds (dev sandbox, render/steamKnightFx.js), from the files the manifest already
   * lists for enemy_1533_stmkgt (sfx.units) and its Zantetsuken: the stance's ON_ABILITY_START (e_atk_stmwpn_d1), the hold
   * of the dash (spine event zan_hold: e_atk_stmwpn_d2), the blow's ON_ABILITY_ON (e_imp_stmwpn_d) and the skill hit
   * (e_imp_stmkgt_h1), a shove's normal hit (e_imp_stmwpn_n). The official second hit (e_imp_stmkgt_h2) and the death
   * sound (e_atk_stmkgtdie) are in neither local client: absent.
   * @param {'stance'|'hold'|'dash'|'boost'|'impact'|'landing'|'shove'|'takeoff'|'mark'|'lockOn'|'fall'} kind
   */
  playSteamKnight(kind) {
    const E = '/assets/audio/sfx/enemy/', K = STEAM_KNIGHT_AUDIO;
    // his own bank's mixer group (it used to borrow projectile_enemy_vtsk_s, another enemy's, on a louder group)
    // [src: audio_data soundFXBanks battle.ON_PROJECTILE_HIT.projectile_enemy_stmkgt_s customMixerGroup Battle_BE_NImp]
    const H1 = { url: `${E}e_imp/e_imp_stmkgt_h1.mp3`, pool: 'battle.ON_PROJECTILE_HIT.projectile_enemy_stmkgt_s', group: 'Battle_BE_NImp' };
    // that bank as the client plays it, for the airstrike's hits (keys as _playBank looks them up: the path under
    // /assets/audio/sfx/, or the whole path of a file served from the knight's own folder)
    const pitch = { minPitch: 0.8, maxPitch: 1.2, delay: 0 };
    const bank = { maxSoundAllowed: 4, popOldest: true,
      sounds: { 'enemy/e_imp/e_imp_stmkgt_h1.mp3': pitch, [`${K}e_imp_stmkgt_h2.mp3`]: pitch } };
    const BOMB_HIT = [{ ...H1, pool: 'sk.bombHit', bank }, { url: `${K}e_imp_stmkgt_h2.mp3`, pool: 'sk.bombHit', group: 'Battle_BE_NImp', bank }];
    // his leap's own banks, HeroBomb[first_state] sub-ability n (.1 FlyToMoon, .2 MarkMaxHpDes, .3 BombAttack, .4
    // DownToTile): each one file, pitch 0.8-1.2, at most 2 at once, the oldest giving way, on Battle_BE_NAtk [src:
    // audio_data soundFXBanks battle.ON_ABILITY_START.HeroBomb[first_state].1 / ON_ABILITY_HIT .2 / ON_ABILITY_START .3 /
    // ON_ABILITY_HIT .4]. The manifest has no pool for them, so their rules ride along (`bank`)
    const leap = (n, on, url, path, gain) => ({ url, pool: `battle.${on}.HeroBomb[first_state].${n}`, group: 'Battle_BE_NAtk', ...(gain ? { gain } : {}),
      bank: { maxSoundAllowed: 2, popOldest: true, sounds: { [path]: pitch } } });
    const PARTS = {
      stance: [{ url: `${E}e_atk/e_atk_stmwpn_d1.mp3`, pool: 'battle.ON_ABILITY_START.enemy_1533_stmkgt.Zantetsuken' }],
      // the stance clip's OnPlayAudio(zan_hold) event (bank battle.ON_SPINE_EVENT_TRIGGER.enemy_1533_stmkgt.zan_hold).
      // These two spine-event banks are not in the manifest's pools, so they would play on FX_Battle_Normal; they take
      // his own banks' group instead (Battle_BE_NAtk, like ON_ABILITY_START.enemy_1533_stmkgt.combat), so they are not
      // louder than the rest of him (the user, 2026-11-24: "other sounds are kinda too loud")
      hold: [{ url: `${E}e_atk/e_atk_stmwpn_d2.mp3`, pool: 'battle.ON_SPINE_EVENT_TRIGGER.enemy_1533_stmkgt.zan_hold', group: 'Battle_BE_NAtk' }],
      // the boost: his own steam-boost burst (bank battle.ON_SPINE_EVENT_TRIGGER.enemy_1533_stmkgt.second_boost, the Die_A
      // clip's OnPlayAudio(second_boost) as he boosts back up), borrowed for the pile bunker's boost
      dash: [{ url: `${E}e_atk/e_atk_chargeboost.mp3`, pool: 'battle.ON_SPINE_EVENT_TRIGGER.enemy_1533_stmkgt.second_boost', group: 'Battle_BE_NAtk' }],
      // his Boost (Boost_A, as the steam gauge reaches 50 %: render/steamKnightFx.js): the official Boost has no bank and
      // Boost_A no audio event [src: audio_data soundFXBanks — no enemy_1533_stmkgt.Boost; his skel's Boost_A has no
      // events], so it borrows the same burst (the user, 2026-11-28: give the Boost a sound)
      boost: [{ url: `${E}e_atk/e_atk_chargeboost.mp3`, pool: 'battle.ON_SPINE_EVENT_TRIGGER.enemy_1533_stmkgt.second_boost', group: 'Battle_BE_NAtk' }],
      // the pile's hit (the user, 2026-11-25: "isnt very satisfying"): his official Zantetsuken sound takes 130 ms to peak
      // [src: measured, e_imp_stmwpn_d 10 ms RMS], so a crunch that peaks at once (e_imp_rhcarcrash) leads it and his
      // official second bomb hit (e_imp_stmkgt_h2, bank projectile_enemy_stmkgt_s) is the weight under it; the boost's
      // adds his first hit and an explosion's low end. Which layers and how loud is a look, no official mix
      zanHit: [{ url: `${K}e_imp_rhcarcrash.mp3`, pool: 'sk.crunch', group: 'Battle_BE_NImp', gain: 1.4 }, { url: `${K}e_imp_stmkgt_h2.mp3`, pool: 'sk.h2', group: 'Battle_BE_NImp' }, { url: `${E}e_imp/e_imp_stmwpn_d.mp3`, pool: 'battle.ON_ABILITY_ON.enemy_1533_stmkgt.Zantetsuken' }],
      impact: [{ url: `${K}e_imp_rhcarcrash.mp3`, pool: 'sk.crunch', group: 'Battle_BE_NImp', gain: 1.6 }, { url: `${K}e_imp_stmkgt_h2.mp3`, pool: 'sk.h2', group: 'Battle_BE_NImp', gain: 1.2 }, { url: `${K}e_imp_explo.mp3`, pool: 'sk.explo', group: 'Battle_BE_NImp', gain: 1.2 }, { url: `${E}e_imp/e_imp_stmwpn_d.mp3`, pool: 'battle.ON_ABILITY_ON.enemy_1533_stmkgt.Zantetsuken' }],
      // the leap's take-off (FlyToMoon's start): his own official sound
      takeoff: [leap(1, 'ON_ABILITY_START', `${K}e_atk_stmkgt_h.mp3`, `${K}e_atk_stmkgt_h.mp3`)],
      // his targets picked, once a leap (the airstrike's first wave: render/steamKnightFx.js): MarkMaxHpDes's hit, the mark
      // sting, at its bank's volume 2 [src: audio_data soundFXBanks battle.ON_ABILITY_HIT.HeroBomb[first_state].2 minVolume 2,
      // maxVolume 2], then BombAttack's start, the lock-on. Both sub-abilities start as FlyToMoon ends, the mark first, with
      // no pre-delay and no wait for a clip event [src: client bundle battle/enm_pfb_18.ab enemy_1533_stmkgt
      // HeroBomb[first_state] MarkMaxHpDes / BombAttack _preDelay 0, _waitForAttackEvent 0]
      mark: [leap(2, 'ON_ABILITY_HIT', `${E}e_atk/e_atk_martyrselect.mp3`, 'enemy/e_atk/e_atk_martyrselect.mp3', 2)],
      lockOn: [leap(3, 'ON_ABILITY_START', `${E}e_skill/e_skill_stmblock_u.mp3`, 'enemy/e_skill/e_skill_stmblock_u.mp3')],
      // his fall (DownToTile's hit): as Skill_2_End starts, 0.4 s before his feet touch the ground — DownToTile has no
      // pre-delay and waits for no clip event [src: enm_pfb_18.ab DownToTile _animKey Skill_2_End, _preDelay 0,
      // _waitForAttackEvent 0; dump.cs AbstractAnimatedAbility._preDelay Inspect("waitForAttackEvent", False)], and
      // Skill_2_End_A has no events [src: enemy_1533_stmkgt.skel]
      fall: [leap(4, 'ON_ABILITY_HIT', `${E}e_atk/e_atk_sfsuiborn_u.mp3`, 'enemy/e_atk/e_atk_sfsuiborn_u.mp3')],
      // [src: audio_data soundFXBanks battle.ON_SPINE_EVENT_TRIGGER.enemy_1533_stmkgt.first_die]
      die: [{ url: `${K}e_atk_stmkgtdie.mp3`, pool: 'battle.ON_SPINE_EVENT_TRIGGER.enemy_1533_stmkgt.first_die', group: 'Battle_BE_NAtk' }],
      // the laser blade: an ON_ABILITY_START bank, so it starts with the arm's rise (the cast), not at the strike; it peaks
      // 0.40-0.45 s in and the blade lights at 0.5 s [src: audio_data soundFXBanks battle.ON_ABILITY_START.enemy_1533_stmkgt
      // .combat; official stmkgt_attack_weapon_01 FxDelay 0.5]
      swing: [{ url: `${E}e_atk/e_atk_stmwpn_n.mp3`, pool: 'battle.ON_ABILITY_START.enemy_1533_stmkgt.combat' }],
      landing: [H1],
      shove: [{ url: `${E}e_imp/e_imp_stmwpn_n.mp3`, pool: 'battle.ON_ABILITY_HIT.enemy_1533_stmkgt.combat' }],
      // the artillery opening: Armor of the Empire's own Appear banks (the user, 2026-11-27: "i'm not hearing the shooting
      // sound") — its start, each shot, a shell landing, a mark's end [src: audio_data soundFXBanks
      // battle.ON_ABILITY_START.enemy_10027_vtsk.Appear / .Appear.1, battle.ON_ABILITY_ON.enemy_10027_vtsk.Appear.3,
      // battle.ON_PROJECTILE_HIT.projectile_enemy_vtsk_s (h1 / h2), battle.ON_CUSTOM_TRIGGER.enemy_vtsk_skillRange; all
      // customMixerGroup Battle_E_NAtk / Battle_E_NImp]
      arty: [{ url: `${E}e_atk/e_atk_martyrselect.mp3`, pool: 'battle.ON_ABILITY_START.enemy_10027_vtsk.Appear', group: 'Battle_E_NAtk' },
        { url: `${E}e_atk/e_atk_chargeboost.mp3`, pool: 'battle.ON_ABILITY_START.enemy_10027_vtsk.Appear.1', group: 'Battle_E_NAtk' }],
      artyShot: [{ url: `${E}e_atk/e_atk_cannonrot.mp3`, pool: 'battle.ON_ABILITY_ON.enemy_10027_vtsk.Appear.3', group: 'Battle_E_NAtk' }],
      artyHit: [Math.random() < 0.5 ? { url: `${E}e_imp/e_imp_stmkgt_h1.mp3`, pool: 'battle.ON_PROJECTILE_HIT.projectile_enemy_vtsk_s', group: 'Battle_E_NImp' }
        : { url: `${K}e_imp_stmkgt_h2.mp3`, pool: 'battle.ON_PROJECTILE_HIT.projectile_enemy_vtsk_s', group: 'Battle_E_NImp' }],
      artyRange: [{ url: `${E}e_skill/e_skill_stmblock_u.mp3`, pool: 'battle.ON_CUSTOM_TRIGGER.enemy_vtsk_skillRange', group: 'Battle_E_NAtk' }],
      // the airstrike's missile hits: his own bomb's hit (the user, 2026-11-28: "we can use his bomb's hit instead of the
      // grenade sounds"), its bank's two files at even odds, pitch 0.8-1.2, at most 4 at once, the oldest giving way
      // [src: audio_data soundFXBanks battle.ON_PROJECTILE_HIT.projectile_enemy_stmkgt_s: weights 40 / 40, minPitch 0.8,
      // maxPitch 1.2, maxSoundAllowed 4, popOldest, customMixerGroup Battle_BE_NImp]. The manifest has no pool for it, so
      // its rules ride along (`bank`)
      airHit: [BOMB_HIT[Math.random() < 0.5 ? 0 : 1]],
    };
    // (a warm-up: every file decoded ahead, so the first hit is not late)
    if (kind === 'warm') { for (const p of [...Object.values(PARTS).flat(), ...BOMB_HIT]) this._buffer(p.url); return; }
    for (const p of PARTS[kind] || []) this._playBank(p.url, p.pool, UNIT_BASE_GAIN * STEAM_KNIGHT_GAIN * (p.gain || 1), p.bank ? { ...p.bank, group: p.group, spatial: true } : p.group);
  }

  _playParts(e, gain, pan = 0, unitId = null) {
    // (fork, 2026-12-12) a part's `after` is battle seconds (an official behaviour's `_preDelay` / `_delay`, plan.mjs
    // FX_SOUND_BANKS), divided by the battle's playback rate as _enemyMoment does: at 2× it waits half
    const speed = this._battleRate();
    for (const p of [e, ...(Array.isArray(e?.also) ? e.also : [])]) {
      if (typeof p?.url !== 'string') continue;
      if (!(p.after > 0)) { this._playBank(p.url, p.pool, gain, pan, gain, unitId); continue; }
      const token = this.poolFieldToken;
      setTimeout(() => { if (token === this.poolFieldToken) this._playBank(p.url, p.pool, gain, pan, gain, unitId); }, p.after * 1000 / speed);
    }
  }

  /**
   * (fork) An element burst's official sound (b.ev ['fx', 'burst', x, y, { id, element }], server/sim/attack/element.js):
   * manifest sfx.burst['<element>.<side>'], every listed bank at once on its own pool (burn: its START and SHOW_EFFECT
   * banks). The side is the bursting unit's, as render/vfx/wiring.js burstSide decides; a side with no entry (an enemy's
   * burn / neural / erosion burst, as in the official client) stays silent.
   */
  _burstSound(ex, x = NaN, y = NaN) {
    const u = this.units.get(ex.id);
    if (!u || typeof ex.element !== 'string') return;
    const side = u.kind === 'enemy' || String(u.defId || '').startsWith('enemy_') ? 'enemy' : 'char';
    const list = this.getManifest()?.audio?.sfx?.burst?.[`${ex.element}.${side}`];
    const pan = this._panOf(ex.id, x, y);
    for (const e of Array.isArray(list) ? list : []) {
      if (typeof e?.url === 'string') {
        const vol = Number(e.vol) > 0 ? Number(e.vol) : 1;
        this._playBank(e.url, e.pool, NOTE_GAIN * vol, pan, NOTE_GAIN);
      }
    }
  }

  /**
   * (fork) A skill's own sound at its start beside its ON_SKILL_START sting (`skillOn[index]`; `hold`: cut when the
   * skill ends — 莫斯提马 S2's time lock; `loop`: its bank loops until then — 伊芙利特 S3's flamethrower) or at its end (`skillOff[index]`: 蕾缪安's last bullet; 锏 S3's EndAttack swing as she reappears), on its bank's pool;
   * (fork) an entry's `more`: the other banks of that edge, each on its own pool (烛煌 S3's end: b_char_boostclose and its
   * ability's end p_skill_hcnsrfrfld).
   */
  _skillEdge(id, u, on) {
    const e = Number.isInteger(u?.skillIndex) ? unitSfx(this.getManifest()?.audio?.sfx, u.def, u.outfit)?.[on ? 'skillOn' : 'skillOff']?.[u.skillIndex] : null;
    if (typeof e?.url !== 'string') return;
    const ctx = this.ctx;
    const field = this.stingField;
    const pools = this.getManifest()?.audio?.sfx?.pools;
    const panNow = () => this._panOf(id);
    if (on && e.hold) {
      this._stingLoop(id, e.url, pools?.[e.pool]?.group ?? null, { loop: !!e.loop, spatial: !!pools?.[e.pool]?.spatial, pan: panNow() });
    } else {
      this._playEdgePart(ctx, field, u, e, panNow);
    }
    for (const m of Array.isArray(e.more) ? e.more : []) {
      if (typeof m?.url === 'string') this._playEdgePart(ctx, field, u, m, panNow);
    }
  }

  _playEdgePart(ctx, field, u, part, panNow) {
    if (!(part?.after > 0)) {
      this._playBank(part.url, part.pool, NOTE_GAIN, panNow());
      return;
    }
    if (!ctx) return;
    this._battleDelay(
      ctx,
      part.after,
      false,
      () => ctx === this.ctx && field === this.stingField && !this.volumes.muted && !u.dead,
      () => this._playBank(part.url, part.pool, NOTE_GAIN, panNow()),
    );
  }

  /** One note's born / hit sound (handleBattleEvents 'fx' 'note'): on its official bank's pool (_playBank). */
  _noteSound(ex, x = NaN, y = NaN) {
    const u = this.units.get(ex.owner);
    if (!u) return;
    const look = typeof ex.look === 'string' ? (ex.look.startsWith('s1_') ? 's1' : ex.look) : '';
    const e = unitSfx(this.getManifest()?.audio?.sfx, u.def, u.outfit)?.notes?.[look];
    const role = ex.on === 'hit' ? 'hit' : 'born';
    if (typeof e?.[role] !== 'string') return;
    const pan = ex.on === 'hit' ? this._panOf(ex.tgt, x, y) : this._panOf(ex.owner, x, y);
    this._playBank(e[role], e[role + 'Pool'], NOTE_GAIN, pan);
  }

  /**
   * (fork) A cast's sting (b.ev ['skill', id, 1, { sting, loop? }]: the sim's skill `cue` says when — 丰川祥子's kit,
   * op-oblvns.js STING): one file of the equipped skill's `stings[index].clips`, drawn by its official weight, on that
   * bank's own pool (S1 max 2 popOldest, S2 / S3 unlimited); `loop` also starts the skill's held loop (S3, stopped by
   * _stopStingLoop when the skill ends, the unit dies or the field changes).
   */
  _sting(id, u, cue) {
    const st = Number.isInteger(u.skillIndex) ? unitSfx(this.getManifest()?.audio?.sfx, u.def, u.outfit)?.stings?.[u.skillIndex] : null;
    if (!st) return;
    const pan = this._panOf(id);
    const clips = Array.isArray(st.clips) ? st.clips.filter((c) => typeof c?.url === 'string') : [];
    if (cue.sting && clips.length) {
      const total = clips.reduce((s, c) => s + (c.w > 0 ? c.w : 1), 0);
      let r = Math.max(0, Math.min(0.999999, this.random())) * total;
      let pick = clips[clips.length - 1];
      for (const c of clips) { r -= c.w > 0 ? c.w : 1; if (r < 0) { pick = c; break; } }
      this._playBank(pick.url, st.pool, STING_GAIN, pan);
    }
    if (cue.loop && typeof st.loop === 'string') this._stingLoop(id, st.loop, st.loopGroup, { pan });
  }

  /** Decode a unit's stings, loops and note sounds ahead (a tracked unit with them): they then play at once, never late. */
  _warmStings(def, outfit = null) {
    const sfx = unitSfx(this.getManifest()?.audio?.sfx, def, outfit);
    if (!this.ctx) return;
    for (const e of Object.values(sfx?.stings || {})) {
      for (const c of Array.isArray(e?.clips) ? e.clips : []) if (typeof c?.url === 'string') this._buffer(c.url);
      if (typeof e?.loop === 'string') this._buffer(e.loop);
    }
    for (const e of Object.values(sfx?.notes || {})) for (const r of ['born', 'hit']) if (typeof e?.[r] === 'string') this._buffer(e[r]);
    for (const e of Object.values(sfx?.fxSounds || {})) for (const x of [e, ...(Array.isArray(e?.also) ? e.also : [])]) if (typeof x?.url === 'string') this._buffer(x.url);
    for (const list of [...Object.values(sfx?.attackAlso || {}), ...Object.values(sfx?.attackOn || {})]) for (const x of Array.isArray(list) ? list : []) if (typeof x?.url === 'string') this._buffer(x.url);
    for (const e of Object.values(sfx?.fxSounds || {})) if (typeof e?.loop === 'string') this._buffer(e.loop);
    for (const t of [sfx?.skillOn, sfx?.skillOff]) {
      for (const e of Object.values(t || {})) for (const x of [e, ...(Array.isArray(e?.more) ? e.more : [])]) if (typeof x?.url === 'string') this._buffer(x.url);
    }
  }

  /**
   * (fork) One sound of 丰川祥子's (a sting, a note's born / hit) on its official bank alone, outside the battle limiter
   * (32 voices, unit / URL gaps: the gaps are remake guards the official client does not have): only the bank's own cap holds (max
   * `maxSoundAllowed` at once, 0 = unlimited; `popOldest` = the oldest gives way, else the new one is dropped) and the
   * played file's pitch is drawn in its minPitch–maxPitch; it starts after its official `delay`. A field change drops a
   * decode or a delay still in flight (stingField). Enemy cast parts, moments and timed impacts play here too.
   */
  _playBank(url, poolId, volume, pan = 0, baseVolume = volume, unitId = null) {
    const ctx = this.ctx;
    if (!ctx || this.volumes.muted || this.volumes.sfx <= 0) return;
    // (fork) `pan`: number for stereo panning, or a custom group/bank object for banks absent from the manifest (Steam Knight)
    const group = typeof pan === 'string' || (pan && typeof pan === 'object') ? pan : null;
    const resolvedPan = group ? 0 : (Number.isFinite(pan) ? pan : 0);
    url = this._variant(url, poolId);
    const params = this.getManifest()?.audio?.sfx?.pools?.[poolId]
      ?? (group && typeof group === 'object' ? group : group ? { group, spatial: true } : null);
    const field = this.stingField;
    const ctrlKey = unitId != null && poolId ? `${unitId}|${poolId}` : null;
    const ctrlGen = ctrlKey ? (this.fxCtrlGen.get(ctrlKey) || 0) : 0;
    const alive = () => (
      ctx === this.ctx
      && field === this.stingField
      && !this.volumes.muted
      && (!ctrlKey || (this.fxCtrlGen.get(ctrlKey) || 0) === ctrlGen)
    );
    this._buffer(url).then((buf) => {
      if (!buf || !alive()) return;
      const sound = params?.sounds?.[unhashedUrl(url).replace(/^\/assets\/audio\/sfx\//, '')];
      // (fork) the file's official `delay` (audio_data soundFXBanks[].sounds[].delay, pools[id].sounds[path].delay): it is
      // admitted to its bank that many battle seconds later (_battleDelay)
      const delay = Math.max(0, Number(sound?.delay) || 0);
      if (!(delay > 0)) { this._admitBank(ctx, buf, url, poolId, params, sound, volume, resolvedPan, baseVolume, unitId); return; }
      this._battleDelay(ctx, delay, sound?.ignoreTimeScale === true, alive,
        () => this._admitBank(ctx, buf, url, poolId, params, sound, volume, resolvedPan, baseVolume, unitId));
    }, () => {});
  }

  /**
   * (fork) Wait `seconds` of battle time, then `done()`, while `alive()` holds. The official SoundFX keeps its `delay` on
   * game time: it carries `ignoreTimeScale`, false on every official sound (Il2Cpp dump.cs SoundFXBank.SoundFX fields;
   * audio_data soundFXBanks[].sounds[].ignoreTimeScale). So the delay runs at the battle's playback rate now (the view's
   * rate, setBattleView: 2× halves it, a speed change mid-wait takes effect from then on, 0 = paused holds it) and on the
   * audio clock (a suspended context holds it too). `real` (ignoreTimeScale true) keeps real seconds. `onTimer` gets each
   * pending timer, so an owner can cancel the wait (the attack pools' _dropPoolRequest clears `req.timer`).
   */
  _battleDelay(ctx, seconds, real, alive, done, onTimer = null) {
    let left = seconds;
    let last = ctx.currentTime;
    let rate = null;   // the rate read at the start of the interval now running
    const step = () => {
      if (!alive()) return;
      const now = ctx.currentTime;
      if (rate != null) left -= Math.max(0, now - last) * rate;
      last = now;
      if (left <= 1e-6) { done(); return; }
      // the rate is read again each battle tick (as the sim counts its own timers) and holds for that tick, so a speed
      // change or a pause takes hold within one tick and a paused tick consumes nothing; paused, it looks again one tick
      // of real time later
      rate = real ? 1 : this._battleRateNow();
      const t = setTimeout(step, (Math.min(BATTLE_TICK_S, left) / (rate > 0 ? rate : 1)) * 1000);
      onTimer?.(t);
    };
    step();
  }

  /**
   * (fork) _playBank's admission: the bank's own cap (`maxSoundAllowed`, 0 = unlimited; `popOldest`), then unified
   * 32-real / 512-virtual audibility pool playback.
   */
  _admitBank(ctx, buf, url, poolId, params, sound, volume, pan = 0, baseVolume = volume, unitId = null) {
    const key = poolId || url;
    const voices = this.stingVoices.get(key) || [];
    const limit = params?.maxSoundAllowed > 0 ? params.maxSoundAllowed : Infinity;
    if (voices.length >= limit) {
      if (!params?.popOldest) return;
      voices[0].pop();
    }
    const lo = sound?.minPitch > 0 ? sound.minPitch : 1;
    const hi = sound?.maxPitch >= lo ? sound.maxPitch : lo;
    const rate = lo + (hi - lo) * Math.max(0, Math.min(1, this.random()));
    const hasSoundVol = sound?.minVolume != null && sound?.maxVolume != null;
    const effVol = hasSoundVol
      ? Math.max(0, Math.min(1, baseVolume * soundVolume(sound, this.random())))
      : Math.max(0, Math.min(1, volume));
    this._admitBattleVoice({
      ctx,
      url,
      buf,
      rate,
      effVol,
      group: params?.group ?? null,
      spatial: !!params?.spatial,
      pan,
      bankMap: this.stingVoices,
      bankKey: key,
      unitId,
    });
  }

  /** The skill's held loop of unit `id` (one per unit: a new one replaces it), inside the unified 32/512 pool. */
  _stingLoop(id, url, group = null, { loop = true, spatial = false, pan = 0, fadeS = STING_LOOP_FADE_S, pool = null, poolId = null, volume = STING_GAIN, baseVolume = STING_GAIN } = {}) {
    this._stopStingLoop(id);
    const ctx = this.ctx;
    if (!ctx || this.volumes.muted || this.volumes.sfx <= 0) return;
    const token = ++this.stingToken;
    const resolvedPoolId = poolId || pool?.id || null;
    const cur = { token, node: null, voice: null, fadeS: fadeS > 0 ? fadeS : STING_LOOP_FADE_S };
    this.stingLoops.set(id, cur);
    this._buffer(url).then((buf) => {
      if (!buf || ctx !== this.ctx || this.stingLoops.get(id) !== cur) return;
      const bankKey = resolvedPoolId || `loop:${id}`;
      const existing = this.stingVoices.get(bankKey) || [];
      const limit = pool?.maxSoundAllowed > 0 ? pool.maxSoundAllowed : Infinity;
      if (existing.length >= limit) {
        if (!pool?.popOldest) {
          if (this.stingLoops.get(id) === cur) this.stingLoops.delete(id);
          return;
        }
        existing[0].pop();
      }
      const path = unhashedUrl(url).replace(/^\/assets\/audio\/sfx\//, '');
      const sound = pool?.sounds?.[path];
      const lo = sound?.minPitch > 0 ? sound.minPitch : 1;
      const hi = sound?.maxPitch >= lo ? sound.maxPitch : lo;
      const rate = lo + (hi - lo) * Math.max(0, Math.min(1, this.random()));
      const hasSoundVol = sound?.minVolume != null && sound?.maxVolume != null;
      const effVol = hasSoundVol
        ? Math.max(0, Math.min(1, baseVolume * soundVolume(sound, this.random())))
        : Math.max(0, Math.min(1, volume));
      cur.voice = this._admitBattleVoice({
        ctx,
        url,
        buf,
        rate,
        effVol,
        group: pool?.group ?? group ?? null,
        spatial: !!(pool?.spatial ?? spatial),
        pan,
        bankMap: this.stingVoices,
        bankKey,
        loop,
        onHandle: (h) => { cur.node = h; },
        onDead: () => { if (this.stingLoops.get(id) === cur) this.stingLoops.delete(id); },
      });
    }, () => { if (this.stingLoops.get(id) === cur) this.stingLoops.delete(id); });
  }

  /** Stop unit `id`'s held loop (null: every unit's) over its official stop fade (default STING_LOOP_FADE_S). */
  _stopStingLoop(id, { promote = true } = {}) {
    const all = id == null;
    for (const [k, cur] of [...this.stingLoops]) {
      if (!all && k !== id) continue;
      this.stingLoops.delete(k);
      if (cur.voice) {
        this._killVoice(cur.voice, { fade: true, fadeS: cur.fadeS, promote });
      }
    }
  }

  // ---- SFX ------------------------------------------------------------------------------------------------

  /**
   * True while a cue of `scope` started less than `ms` ago. One preparation update can both add layers (m.layer → layerGain)
   * and raise the active-bond count (screens/game.js): the second trigger of that same update keeps the playing cue
   * instead of cutting it off and starting it again. A later gain still replaces the cue at once (no cooldown).
   */
  bondCueRecent(scope, ms = 400) {
    if (this.bondCueScope !== scope || typeof performance === 'undefined') return false;
    return performance.now() - (this.bondCueAt || 0) < ms;
  }

  /** The official ADD_BOND bank has maxSoundAllowed=1 / popOldest=true. No extra cooldown. */
  stopBondCue(scope = null) {
    if (scope && this.bondCueScope !== scope) return;
    this.bondCueToken++;
    this.bondCueScope = null;
    const cur = this.bondCueNode;
    this.bondCueNode = null;
    if (!cur) return;
    try { cur.src.stop(); } catch { /* already ended */ }
    cur.end();
  }

  /**
   * @param {string} url @param {number} volume @param {string} [scope]
   * @param {(() => unknown) | null} [again] the cue's URL picked from the manifest again — played instead once when this
   *   one was a cosmetic plugin's file that would not load (its entry fell back: see the header), like _play's
   */
  _playBondCue(url, volume, scope = 'prep', again = null) {
    this.stopBondCue();
    const token = this.bondCueToken, ctx = this.ctx;
    if (!ctx || !url || this.volumes.muted || this.volumes.sfx <= 0) return;
    this.bondCueScope = scope;
    this.bondCueAt = typeof performance !== 'undefined' ? performance.now() : 0;
    this._buffer(url).then((buf) => {
      if (!buf && again && this.fellBack.has(url) && token === this.bondCueToken && ctx === this.ctx) {
        const next = again();
        if (typeof next === 'string' && next !== url) this._playBondCue(next, volume, scope);
        return;
      }
      if (!buf || token !== this.bondCueToken || ctx !== this.ctx || this.volumes.muted || this.volumes.sfx <= 0) return;
      let src, gain;
      const end = () => {
        try { src?.disconnect(); gain?.disconnect(); } catch { /* ignore */ }
        if (this.bondCueNode?.src === src) this.bondCueNode = null;
      };
      try {
        src = ctx.createBufferSource(); gain = ctx.createGain();
        src.buffer = buf;
        gain.gain.value = Math.max(0, Math.min(1.5, volume));
        src.connect(gain); gain.connect(this._out(this._groupOf('ui', 'bondUp'), true));
        src.onended = end;
        this.bondCueNode = { src, gain, end };
        src.start();
      } catch { end(); }
    }, () => {});
  }

  /** One cue per real gain, including several layers at once or an inactive bond. */
  layerGain(bondId, add, scope = 'prep') {
    if (typeof bondId === 'string' && bondId && Number.isFinite(add) && add > 0) this.sfx('bondUp', { volume: 0.7, scope });
  }

  /** Apply the active MainMixer snapshot (battle pause `AllLowpass` overrides stack; else top of `snapshotStack` or `Default`). */
  _applyActiveSnapshot(duration = 0.1) {
    if (this.battlePaused) {
      this.mixer?.transitionToSnapshot?.('AllLowpass', duration);
      return;
    }
    const top = this.snapshotStack.length > 0 ? SNAPSHOT_HOOKS[this.snapshotStack.at(-1)] : null;
    this.mixer?.transitionToSnapshot?.(top ? top.snapshot : 'Default', duration);
  }

  /** Transition between `AllLowpass` (battle paused) and active gameplay snapshot (`AllLowpass_Reverb` / `Default`). */
  setBattlePaused(paused) {
    const next = !!paused;
    if (next === this.battlePaused) return;
    this.battlePaused = next;
    this._applyActiveSnapshot(0.1);
  }

  /** Push `bankId` onto the active SnapshotBank stack and transition MainMixer to its target snapshot. */
  _snapshotEnter(bankId) {
    const hook = bankId ? SNAPSHOT_HOOKS[bankId] : null;
    if (!hook) return null;
    this.snapshotCounts.set(bankId, (this.snapshotCounts.get(bankId) || 0) + 1);
    const idx = this.snapshotStack.indexOf(bankId);
    if (idx >= 0) this.snapshotStack.splice(idx, 1);
    this.snapshotStack.push(bankId);
    this._applyActiveSnapshot(hook.duration);
    return { bankId, gen: this.snapshotGen };
  }

  /** Decrement refcount for `token` and pop from the SnapshotBank stack, reverting or restoring the previous snapshot. */
  _snapshotLeave(token) {
    if (!token || token.gen !== this.snapshotGen) return;
    const { bankId } = token;
    const hook = SNAPSHOT_HOOKS[bankId];
    if (!hook) return;
    const nextCount = (this.snapshotCounts.get(bankId) || 0) - 1;
    if (nextCount > 0) {
      this.snapshotCounts.set(bankId, nextCount);
      return;
    }
    this.snapshotCounts.delete(bankId);
    const idx = this.snapshotStack.indexOf(bankId);
    if (idx >= 0) this.snapshotStack.splice(idx, 1);
    this._applyActiveSnapshot(hook.duration);
  }

  /** Clear all active SnapshotBank hooks (field exit / stopPoolSounds) and smoothly revert unless paused. */
  _snapshotReset() {
    this.snapshotGen += 1;
    const hadActive = this.snapshotStack.length > 0;
    this.snapshotStack.length = 0;
    this.snapshotCounts.clear();
    if (hadActive) this._applyActiveSnapshot(0.1);
  }

  /**
   * @param {string} url
   * @param {{ volume?: number, rate?: number, limited?: boolean, unitKey?: string | null, again?: (() => unknown) | null, pool?: any, group?: string | null, snapshotBank?: string | null }} [o]
   *   again: the sound's URL picked from the manifest again — played instead once when this one was a cosmetic plugin's
   *   file that would not load (its entry fell back: see the header); pool: the official bank pool (_playPool); group:
   *   (fork) its official mixer group (_out); snapshotBank: (fork) audio_data snapshotBanks hook name; (fork) shape, all off by default: pan (-1..1, StereoPanner), lowpass (Hz),
   *   offset / len (s: a slice of the file, faded out over its last 45 %; the One for All reveal, ui/protocolBoot.js)
   */
  _play(url, { volume = 1, baseVolume = undefined, rate = 1, limited = false, unitKey = null, pool = null, again = null, onMissing = null, group = null, snapshotBank = null, pan = 0, lowpass = 0, offset = 0, len = 0 } = {}) {
    if (!this.ctx || !url || this.volumes.muted || this.volumes.sfx <= 0) return;
    if (limited && pool) { this._playPool(url, { volume, baseVolume, unitKey, again, onMissing, pool, pan }); return; }
    // (fork) its mixer group: the call's, else the UI / battle default (_out)
    const out = this._out(group, !limited);
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (limited) { if (!this.limiter.tryAcquire(now, unitKey, url)) return; }
    else if (this.uiVoices >= 12) return;
    else this.uiVoices += 1;
    const release = () => {
      if (limited) this.limiter.release(url);
      else this.uiVoices = Math.max(0, this.uiVoices - 1);
    };
    const fieldToken = this.poolFieldToken;
    this._buffer(url).then((buf) => {
      // Generic battle cues share the pools' field lifetime, including a late plugin failure's fallback.
      if (limited && fieldToken !== this.poolFieldToken) { release(); return; }
      if (!buf && again && this.fellBack.has(url)) {
        release();
        const next = again();
        if (typeof next === 'string' && next !== url) this._play(next, { volume, baseVolume, rate, limited, unitKey, group, snapshotBank, pan, lowpass, offset, len });
        return;
      }
      if (!buf && typeof onMissing === 'function') {
        release();
        if (limited && unitKey != null) this.limiter.lastByUnit.delete(unitKey);
        onMissing();
        return;
      }
      if (!buf || !this.ctx) { release(); return; }
      try {
        const s = this.ctx.createBufferSource();
        s.buffer = buf;
        s.playbackRate.value = rate;
        const g = this.ctx.createGain();
        g.gain.value = Math.max(0, Math.min(1.5, volume));
        // (fork) the optional shape: high cut before the gain, the slice's fade on it, the pan after it
        const shaped = [];
        let head = s;
        if (lowpass > 0 && typeof this.ctx.createBiquadFilter === 'function') {
          const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lowpass; head.connect(f); head = f; shaped.push(f);
        }
        const cut = len > 0 ? Math.min(len, Math.max(0, buf.duration - offset)) : 0;
        if (cut > 0 && g.gain.setValueAtTime) {
          const t0 = this.ctx.currentTime;
          g.gain.setValueAtTime(g.gain.value, t0 + cut * 0.55);
          g.gain.linearRampToValueAtTime(0, t0 + cut);
        }
        head.connect(g);
        let tail = g;
        if (pan && typeof this.ctx.createStereoPanner === 'function') {
          const p = this.ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p); tail = p; shaped.push(p);
        }
        tail.connect(out);
        let done = false;
        let snapToken = null;
        const end = () => {
          if (done) return;
          done = true; release();
          if (snapToken) { const tok = snapToken; snapToken = null; this._snapshotLeave(tok); }
          if (limited) this._promoteVirtual();
          try { g.disconnect(); } catch { /* ignore */ }
          for (const n of shaped) { try { n.disconnect(); } catch { /* ignore */ } }
        };
        s.onended = end;
        const plays = cut > 0 ? cut : Math.max(0, buf.duration - offset);
        setTimeout(end, (plays / rate) * 1000 + 250); // safety if onended never fires
        if (offset > 0 || cut > 0) s.start(0, Math.max(0, offset), cut > 0 ? cut : undefined); else s.start();
        if (!done && snapshotBank) snapToken = this._snapshotEnter(snapshotBank);
      } catch { release(); }
    }, release);
  }

  /**
   * Official attack/hit pool (#680, audio_data.json soundFXBanks). Decode and delay are bounded separately from
   * playing voices: admission/takeover happens only when playback is due, so a sustained stream cannot keep
   * replacing sources before any start. [ASSUMED] Pending caps/coalescing/expiry, audio-clock due admission and
   * field-owned cancellation are web-client scheduling guards (review #680).
   */
  _playPool(url, { volume, baseVolume = volume, unitKey, again, onMissing = null, pool, pan = 0 }) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let load = this.poolLoads.get(url);
    const key = `${pool.id}:${unitKey ?? ''}`;
    const previous = load?.get(key);
    if (previous) { this._dropPoolRequest(previous); load.delete(key); }
    if (this.poolRequests.size >= POOL_PENDING_MAX || (!load && this.poolLoads.size >= POOL_PENDING_MAX)) return;
    const req = { url, volume, baseVolume, unitKey, again, onMissing, pool, pan, ctx: this.ctx, token: this.poolFieldToken, at: now, timer: null };
    this.poolRequests.add(req);
    if (load) { load.set(key, req); return; }
    load = new Map([[key, req]]);
    this.poolLoads.set(url, load);
    try {
      this._buffer(url).then(buf => this._poolDecoded(url, load, buf), () => this._poolDecoded(url, load, null));
    } catch { this._poolDecoded(url, load, null); }
  }

  _poolRequestCurrent(req) {
    return this.poolRequests.has(req) && req.token === this.poolFieldToken && req.ctx === this.ctx
      && !this.volumes.muted && this.volumes.sfx > 0;
  }

  _dropPoolRequest(req) {
    clearTimeout(req.timer);
    this.poolRequests.delete(req);
  }

  _poolDecoded(url, load, buf) {
    this.poolLoads.delete(url);
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    for (const req of load.values()) {
      if (!this._poolRequestCurrent(req) || now - req.at > POOL_DECODE_MAX_MS) { this._dropPoolRequest(req); continue; }
      if (!buf) {
        this._dropPoolRequest(req);
        const next = req.again && this.fellBack.has(url) ? req.again() : null;
        if (typeof next === 'string' && next !== url) this._play(next, { volume: req.volume, baseVolume: req.baseVolume, limited: true, unitKey: req.unitKey, pool: req.pool, pan: req.pan });
        else if (typeof req.onMissing === 'function') req.onMissing();
        continue;
      }
      const path = unhashedUrl(url).replace(/^\/assets\/audio\/sfx\//, '');
      const sound = req.pool.sounds?.[path];
      const delay = Math.max(0, sound?.delay || 0);
      // (fork) the file's official delay in battle seconds (_battleDelay: the official SoundFX keeps it on game time,
      // ignoreTimeScale false on every official sound), on the audio clock; a request dropped meanwhile (field change,
      // mute, a newer request of its bank and unit) clears its pending timer as before
      this._battleDelay(req.ctx, delay, sound?.ignoreTimeScale === true,
        () => { if (this._poolRequestCurrent(req)) return true; this._dropPoolRequest(req); return false; },
        () => { this._dropPoolRequest(req); this._startPool(req, buf, sound); },
        (t) => { req.timer = t; });
    }
    load.clear();
  }

  /** Current playback offset (audio buffer seconds) of a BattleVoice, wrapping modulo duration for loops. */
  _voiceOffset(v, t = v.ctx?.currentTime ?? 0) {
    const elapsed = Math.max(0, (t - v.startedAt) * v.rate);
    return v.loop && v.duration > 0 ? elapsed % v.duration : elapsed;
  }

  /** Remaining playback duration (real seconds) of a BattleVoice (Infinity for loops). */
  _voiceRemainingRealS(v, t = v.ctx?.currentTime ?? 0) {
    if (v.loop) return Infinity;
    return (v.duration - this._voiceOffset(v, t)) / v.rate;
  }

  /** Current FMOD-style audibility score: precomputed 20 ms RMS envelope * bus gain * clip volume. */
  _voiceScore(v, t = v.ctx?.currentTime ?? 0) {
    return envelopeAt(v.env, this._voiceOffset(v, t)) * v.busGain * v.effVol;
  }

  /** Remove a BattleVoice from its per-bank active/virtual tracking array. */
  _removeFromBank(v) {
    const voices = v.bankMap.get(v.bankKey);
    if (!voices) return;
    const index = voices.indexOf(v);
    if (index >= 0) voices.splice(index, 1);
    if (!voices.length) v.bankMap.delete(v.bankKey);
  }

  /**
   * Release a BattleVoice's real Web Audio node and limiter slot immediately, optionally fading out over `fadeS`.
   * Assigns a disconnect-only `onended` handler before stopping so mock synchronous `onended` never re-enters `_killVoice`.
   */
  _detachVoiceNode(v, fade = false, fadeS = POP_FADE_S) {
    const handle = v.handle;
    v.handle = null;
    if (handle?.timer != null) clearTimeout(handle.timer);
    if (v.isReal) {
      v.isReal = false;
      this.realVoices.delete(v);
      this.limiter.release(v.url);
    }
    if (!handle) return;
    let disconnected = false;
    const disconnectHandle = () => {
      if (disconnected) return;
      disconnected = true;
      try { handle.src?.disconnect(); handle.gain?.disconnect(); handle.panner?.disconnect(); } catch { /* ignore */ }
    };
    if (handle.src) handle.src.onended = disconnectHandle;
    if (fade) {
      if (!fadeOut(v.ctx, handle.src, handle.gain, fadeS)) {
        try { handle.src?.stop(); } catch { /* already ended */ }
        disconnectHandle();
      }
      return;
    }
    try { handle.src?.stop(); } catch { /* already ended */ }
    disconnectHandle();
  }

  /** Terminate a BattleVoice cleanly whether real or virtual; promotes a waiting virtual voice unless suppressed. */
  _killVoice(v, { fade = false, fadeS = POP_FADE_S, promote = true } = {}) {
    if (v.dead) return;
    v.dead = true;
    if (v.virtualTimer != null) {
      clearTimeout(v.virtualTimer);
      v.virtualTimer = null;
    }
    this._removeFromBank(v);
    try { v.onDead?.(); } catch { /* ignore */ }
    if (v.snapshotToken) {
      const tok = v.snapshotToken;
      v.snapshotToken = null;
      this._snapshotLeave(tok);
    }
    const wasReal = v.isReal;
    if (v.isVirtual) {
      v.isVirtual = false;
      this.virtualVoices.delete(v);
    }
    if (v.handle || wasReal) {
      this._detachVoiceNode(v, fade, fadeS);
    }
    if (wasReal && promote) {
      this._promoteVirtual();
    }
  }

  /** Demote a playing real BattleVoice to virtual status, freeing its 32-voice hardware slot immediately. */
  _demoteVoice(v) {
    if (v.dead || !v.isReal) return;
    this._detachVoiceNode(v, true);
    this._parkVirtual(v);
  }

  /** Track a voice in the silent virtual voice pool until it expires or a real slot frees up. */
  _parkVirtual(v) {
    const rem = this._voiceRemainingRealS(v);
    if (v.dead || (!v.loop && !(rem > POP_FADE_S))) {
      this._killVoice(v, { fade: false, promote: false });
      return;
    }
    v.isVirtual = true;
    this.virtualVoices.add(v);
    if (!v.loop && Number.isFinite(rem)) {
      v.virtualTimer = setTimeout(() => this._killVoice(v, { fade: false, promote: false }), rem * 1000 + 250);
    }
    if (this.virtualVoices.size > MAX_VIRTUAL_VOICES) {
      const t = v.ctx?.currentTime ?? 0;
      let worst = null;
      let worstScore = Infinity;
      for (const cand of this.virtualVoices) {
        const s = this._voiceScore(cand, t);
        if (!worst || s < worstScore || (s === worstScore && cand.seq < worst.seq)) {
          worst = cand;
          worstScore = s;
        }
      }
      if (worst) this._killVoice(worst, { fade: false, promote: false });
    }
  }

  /** Allocate a Web Audio BufferSource + GainNode (+ StereoPannerNode if spatial) and start playback at `offset`. */
  _startVoiceReal(v, { offset = 0, fadeIn = false, unitKey = null } = {}) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!this.limiter.tryAcquire(now, unitKey, v.url, Infinity, { skipGaps: true })) return false;
    try {
      const ctx = v.ctx;
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      src.buffer = v.buf;
      if (v.loop) src.loop = true;
      src.playbackRate.value = v.rate;
      const targetGain = v.effVol * spatialGain(v.spatial, v.buf.numberOfChannels);
      if (fadeIn && gain.gain.setValueAtTime && gain.gain.linearRampToValueAtTime) {
        const t0 = ctx.currentTime;
        gain.gain.setValueAtTime(0, t0);
        gain.gain.linearRampToValueAtTime(targetGain, t0 + POP_FADE_S);
      } else {
        gain.gain.value = targetGain;
      }
      src.connect(gain);
      const panner = this._connectSpatial(ctx, gain, this._out(v.group), v.spatial, v.pan);
      const handle = { src, gain, panner, timer: null };
      v.handle = handle;
      v.isReal = true;
      this.realVoices.add(v);
      v.onHandle?.(handle);
      const onNaturalEnd = () => {
        if (v.handle !== handle) return;
        this._killVoice(v, { fade: false, promote: true });
      };
      src.onended = onNaturalEnd;
      if (offset > 0) src.start(ctx.currentTime, offset);
      else src.start(ctx.currentTime);
      if (!v.loop) {
        const remMs = Math.max(0, (v.duration - offset) / v.rate * 1000) + 250;
        handle.timer = setTimeout(onNaturalEnd, remMs);
      }
      return true;
    } catch {
      if (!v.isReal) {
        this.limiter.release(v.url);
      } else {
        this._detachVoiceNode(v, false);
      }
      return false;
    }
  }

  /** Promote the highest-audibility non-expired virtual voice whenever real slots (< 32) open up. */
  _promoteVirtual() {
    while (this.limiter.active < this.limiter.maxVoices && this.virtualVoices.size > 0) {
      const t = this.ctx?.currentTime ?? 0;
      let best = null;
      let bestScore = -Infinity;
      for (const v of [...this.virtualVoices]) {
        if (v.dead || v.ctx !== this.ctx || (!v.loop && !(this._voiceRemainingRealS(v, t) > POP_FADE_S))) {
          this._killVoice(v, { fade: false, promote: false });
          continue;
        }
        const s = this._voiceScore(v, t);
        if (!best || s > bestScore || (s === bestScore && v.seq > best.seq)) {
          best = v;
          bestScore = s;
        }
      }
      if (!best) break;
      best.isVirtual = false;
      this.virtualVoices.delete(best);
      if (best.virtualTimer != null) {
        clearTimeout(best.virtualTimer);
        best.virtualTimer = null;
      }
      const offset = this._voiceOffset(best, t);
      if (!this._startVoiceReal(best, { offset, fadeIn: true })) {
        this._killVoice(best, { fade: false, promote: false });
        break;
      }
    }
  }

  /**
   * Admit a pool-backed, bank-backed, or looping battle SFX into the unified 32-real / 512-virtual voice pool.
   * When all 32 hardware slots are full, compares audibility (envelope * busGain * effVol): louder/newer
   * incoming voices demote the quietest/oldest real voice to virtual; quieter ones start virtual directly.
   */
  _admitBattleVoice({ ctx, url, buf, rate, effVol, group, spatial, pan, bankMap, bankKey, unitKey = null, unitId = null, loop = false, onHandle = null, onDead = null }) {
    const v = {
      ctx,
      url,
      buf,
      rate,
      effVol,
      group,
      spatial,
      pan,
      bankMap,
      bankKey,
      unitId,
      loop: !!loop,
      onHandle,
      onDead,
      startedAt: ctx.currentTime ?? 0,
      seq: ++this.voiceSeq,
      duration: buf.duration || 0,
      env: bufferEnvelope(buf),
      busGain: groupGain(group, BATTLE_GROUP),
      isReal: false,
      isVirtual: false,
      dead: false,
      handle: null,
      virtualTimer: null,
      snapshotToken: null,
      stop: () => this._killVoice(v, { fade: false, promote: false }),
      pop: () => this._killVoice(v, { fade: true, promote: false }),
    };
    const voices = bankMap.get(bankKey) || [];
    voices.push(v);
    bankMap.set(bankKey, voices);

    if (this.limiter.active < this.limiter.maxVoices) {
      if (this._startVoiceReal(v, { offset: 0, fadeIn: false, unitKey })) {
        v.snapshotToken = this._snapshotEnter(bankKey);
      } else {
        this._killVoice(v, { fade: false, promote: false });
      }
      return v;
    }

    const t = v.startedAt;
    const inScore = this._voiceScore(v, t);
    let victim = null;
    let victimScore = Infinity;
    for (const cand of this.realVoices) {
      const s = this._voiceScore(cand, t);
      if (!victim || s < victimScore || (s === victimScore && cand.seq < victim.seq)) {
        victim = cand;
        victimScore = s;
      }
    }

    if (victim && (inScore > victimScore || (inScore === victimScore && v.seq > victim.seq))) {
      this._demoteVoice(victim);
      if (this._startVoiceReal(v, { offset: 0, fadeIn: false, unitKey })) {
        v.snapshotToken = this._snapshotEnter(bankKey);
      } else {
        this._killVoice(v, { fade: false, promote: false });
        this._promoteVirtual();
      }
      return v;
    }

    this._parkVirtual(v);
    if (v.isVirtual && !v.dead) {
      v.snapshotToken = this._snapshotEnter(bankKey);
    }
    return v;
  }

  /** Admit only playing instances. Official pool limits (`maxSoundAllowed`, 0 = unlimited; `popOldest`) + unified 32/512 virtualization govern admission without 160 ms / 45 ms gaps. */
  _startPool({ ctx, url, volume, baseVolume = volume, unitKey, pool, pan = 0 }, buf, sound) {
    const voices = this.poolVoices.get(pool.id) || [];
    const limit = pool.maxSoundAllowed > 0 ? pool.maxSoundAllowed : Infinity;
    const oldest = voices.length >= limit ? voices[0] : null;
    if (oldest && !pool.popOldest) return;
    if (oldest) oldest.pop();
    const lo = sound?.minPitch > 0 ? sound.minPitch : 1;
    const hi = sound?.maxPitch >= lo ? sound.maxPitch : lo;
    // [ASSUMED] Uniform draw within the played file's official range; absent cosmetic files use pitch 1 / delay 0.
    const rate = lo + (hi - lo) * Math.max(0, Math.min(1, this.random()));
    const hasSoundVol = sound?.minVolume != null && sound?.maxVolume != null;
    const effVol = hasSoundVol
      ? Math.max(0, Math.min(1, baseVolume * soundVolume(sound, this.random())))
      : Math.max(0, Math.min(1.5, volume));
    this._admitBattleVoice({
      ctx,
      url,
      buf,
      rate,
      effVol,
      group: pool.group ?? null,
      spatial: !!pool.spatial,
      pan,
      bankMap: this.poolVoices,
      bankKey: pool.id,
      unitKey,
    });
  }

  /** Field replacement, battle exit and screen cleanup invalidate downloads/delays and stop every playing/virtual pool source (and every sting loop). */
  stopPoolSounds() {
    this.poolFieldToken++;
    for (const req of this.poolRequests) this._dropPoolRequest(req);
    // Keep empty loads subscribed: clearing this map would attach more handlers to the same stalled promise next field.
    for (const load of this.poolLoads.values()) load.clear();
    for (const v of [...this.virtualVoices]) this._killVoice(v, { fade: false, promote: false });
    this._stopStingLoop(null, { promote: false });
    for (const voices of this.poolVoices.values()) for (const voice of [...voices]) voice.stop();
    // (fork) the skills' stings and held loops belong to the same battle
    this.stingField++;
    this.fxCtrlGen.clear();
    for (const voices of this.stingVoices.values()) for (const voice of [...voices]) voice.stop();
    this._snapshotReset();
  }

  /** End the field's sounds, including operator lines and prep landings still loading. UI/BGM/bond cues are separate. */
  stopFieldSounds() {
    this.setBattlePaused(false);
    this.stopPoolSounds();
    this._stopVoice();
    for (const voice of [...this.landVoices]) this._stopLanding(voice);
  }

  /**
   * UI sound by name (sfx.ui keys). Unknown names are ignored.
   * @param {string} name
   * @param {{ volume?: number, scope?: string, pan?: number, lowpass?: number, offset?: number, len?: number }} [o] (fork) pan /
   *   lowpass / offset / len: _play's optional shape (the One for All reveal)
   */
  sfx(name, o = {}) {
    try {
      const pick = () => this.getManifest()?.audio?.sfx?.ui?.[name];
      const url = pick();
      if (typeof url === 'string') {
        if (name === 'bondUp') this._playBondCue(url, o.volume ?? 0.9, o.scope, pick);
        else this._play(url, { volume: o.volume ?? 0.9, again: pick, group: this._groupOf('ui', name), pan: o.pan || 0, lowpass: o.lowpass || 0, offset: o.offset || 0, len: o.len || 0 });
      }
    } catch { /* ignore */ }
  }

  /**
   * (fork) A UI sound through an <audio> element, heard from a background tab: the context is suspended there
   * (_onVis), an element still plays once the page has had a click. Mute and the SFX volume apply.
   * @param {string} name sfx.ui key
   */
  alert(name) {
    try {
      const url = this.getManifest()?.audio?.sfx?.ui?.[name];
      const El = this.win?.Audio;
      if (typeof url !== 'string' || typeof El !== 'function' || this.volumes.muted || this.volumes.sfx <= 0) return;
      const media = mediaUrl(url);
      const el = new El(media);
      el.volume = Math.min(1, this.volumes.sfx);
      // a host without /media/: the original URL, as _buffer does
      if (media !== url) el.addEventListener('error', () => { el.src = url; el.play().catch(() => {}); }, { once: true });
      el.play().catch(() => {});
    } catch { /* ignore */ }
  }

  /**
   * (fork) A UI sound torn apart for `seconds`, the alternate result background's signal loss (screens/result.js): the clip is cut
   * into short grains that play on, stutter (one grain repeated), jump to a random spot at another pitch, or drop out
   * to a burst of static; everything runs through a bit-crush. One UI voice for the whole cue.
   * @param {string} name sfx.ui key
   * @param {{ seconds?: number, volume?: number }} [o]
   */
  glitchSfx(name, { seconds = 1.5, volume = 0.9 } = {}) {
    try {
      const url = this.getManifest()?.audio?.sfx?.ui?.[name];
      if (typeof url !== 'string' || !this.ctx || this.volumes.muted || this.volumes.sfx <= 0 || this.uiVoices >= 12) return;
      this.uiVoices += 1;
      let released = false;
      const release = () => { if (!released) { released = true; this.uiVoices = Math.max(0, this.uiVoices - 1); } };
      this._buffer(url).then((buf) => {
        if (!buf || !this.ctx) { release(); return; }
        try { this._glitchCue(buf, seconds, volume); } catch { /* ignore */ }
        setTimeout(release, (seconds + 0.4) * 1000);
      }, release);
    } catch { /* ignore */ }
  }

  _glitchCue(buf, seconds, volume) {
    const ctx = this.ctx, t0 = ctx.currentTime + 0.02, rnd = Math.random;
    const out = ctx.createGain();
    out.gain.value = Math.max(0, Math.min(1.5, volume));
    out.connect(this._out(null, true));
    // bit-crush: overdrive, then snap to 10 levels (a stair-step curve)
    const crush = ctx.createWaveShaper();
    const curve = new Float32Array(2048);
    for (let i = 0; i < curve.length; i++) { const x = (i / (curve.length - 1)) * 2 - 1; curve[i] = Math.round(Math.tanh(x * 2.2) * 10) / 10; }
    crush.curve = curve;
    crush.connect(out);
    // static for the dropouts: white noise, high-passed
    const noiseBuf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.25), ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = rnd() * 2 - 1;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = 1800;
    hp.connect(out);
    const nodes = [];
    const grain = (when, offset, dur, rate) => {
      const s = ctx.createBufferSource();
      s.buffer = buf; s.playbackRate.value = rate; s.connect(crush);
      s.start(when, Math.max(0, Math.min(buf.duration - 0.01, offset)), dur * rate);
      nodes.push(s);
    };
    const hiss = (when, dur) => {
      const s = ctx.createBufferSource(), g = ctx.createGain();
      s.buffer = noiseBuf; s.loop = true; g.gain.value = 0.22;
      s.connect(g); g.connect(hp);
      s.start(when, rnd() * 0.2); s.stop(when + dur);
      nodes.push(s);
    };
    let t = 0, pos = 0, last = 0;
    while (t < seconds) {
      const r = rnd();
      const len = 0.03 + rnd() * 0.09;
      if (r < 0.35) { grain(t0 + t, pos, len, 1); last = pos; pos += len; t += len; } // plays on
      else if (r < 0.6) { // stutter: the same sliver 2–4 times
        const sl = 0.02 + rnd() * 0.03, n = 2 + Math.floor(rnd() * 3);
        for (let k = 0; k < n; k++) grain(t0 + t + k * sl, last, sl, 1);
        t += sl * n;
      } else if (r < 0.8) { grain(t0 + t, rnd() * buf.duration * 0.9, len, 0.55 + rnd() * 1.1); t += len; } // pitch jump
      else { hiss(t0 + t, len); t += len; } // the signal drops to static
      if (pos >= buf.duration * 0.95) pos = 0;
    }
    setTimeout(() => { for (const n of nodes) { try { n.disconnect(); } catch { /* ignore */ } } try { out.disconnect(); } catch { /* ignore */ } }, (seconds + 0.4) * 1000);
  }

  /** Battle sound by name (sfx.battle keys), limited like unit sounds. */
  battle(name, o = {}) {
    try {
      const pick = () => this.getManifest()?.audio?.sfx?.battle?.[name];
      const url = pick();
      // (fork) bank volume 1 on the sound's mixer group (sfx.groups.battle); was a flat 0.7 before the mixer
      if (typeof url === 'string') this._play(url, { volume: o.volume ?? 1, limited: true, unitKey: o.unitKey ?? `b:${name}`, again: pick, group: this._groupOf('battle', name) });
    } catch { /* ignore */ }
  }

  /**
   * Per-unit sound (attack/hit/skill/die/born), throttled.
   * @param {string} defId charId/tokenId/enemyId (or chess id — mapped via its spine/char id by the caller)
   * @param {'attack'|'hit'|'skill'|'die'|'born'} kind
   * @param {number|string} unitId battle unit id (cooldown key)
   * @param {number} [skillIndex] the unit's equipped skill slot (0-based)
   * @param {boolean} [skillActive] whether that skill runs right now (`attacks` / `hits` need it, see header)
   * @param {string|null} [outfit]
   * @param {boolean} [melee] (fork) an enemy's melee attack (the sim's 'atk' kind 'none'): its `melee` set, when it has
   *   one, stands for its attack / hit / pools / mix / attackNext (tools/assets/audio.mjs pickEnemySfx)
   * @param {string|null} [variant] (fork, enemy sound leftovers job 1) an enemy's attack in another official mode: its
   *   `variants[variant]` set (tools/assets/audio.mjs ENEMY_ATTACK_VARIANTS) stands for them instead, when it has one
   * @returns {boolean} whether a unit-specific sound exists
   */
  unit(defId, kind, unitId, skillIndex, skillActive = false, outfit = null, melee = false, variant = null, pan = null) {
    try {
      const tracked = this.units.get(unitId);
      const voiceKey = tracked?.voiceKey ?? null;
      const pick = () => {
        const all = unitSfx(this.getManifest()?.audio?.sfx, defId, outfit);
        const strike = kind === 'attack' || kind === 'hit';
        const v = strike && variant != null ? all?.variants?.[variant] : null;
        const m = v || (melee && strike ? all?.melee : null);
        const u = m ? { ...all, attack: m.attack, hit: m.hit, pools: m.pools, mix: m.mix, attackNext: m.attackNext, hitNext: m.hitNext } : all;
        // DESIGN §16: the equipped skill's own ON_SKILL_START sound (`skills[index]`). (fork) A unit with `skills` plays by
        // index only: an index without a sound is a skill the official bank table leaves silent, never `skill` (the
        // primary skill's sound, which rang on 54 operators' other skills)
        const byIndex = kind === 'skill' && Number.isInteger(skillIndex) && !!u?.skills;
        const own = byIndex ? u.skills[skillIndex] : null;
        // the running skill's own swing / impact (header); only while it runs — otherwise 能天使 S2's file would ring
        // on every normal attack of hers (exactly what normalAttackSfx keeps out). 赤刃明霄陈 S3: `attacks[2]` = the S3
        // swing, `hits[2]` = the S3 slash's impact.
        const table = kind === 'attack' ? u?.attacks : kind === 'hit' ? u?.hits : null;
        const mode = skillActive && Number.isInteger(skillIndex) && table ? table[skillIndex] : null;
        const defaultUrl = byIndex ? own : typeof mode === 'string' ? mode : u?.[kind];
        let langEntry = null;
        if (kind === 'skill' && Number.isInteger(skillIndex) && u?.skillLangs?.[skillIndex]) {
          const lang = this._sfxVoiceLang(defId, voiceKey);
          const cand = u.skillLangs[skillIndex][lang];
          if (typeof cand?.url === 'string') langEntry = cand;
        }
        return { u, mode, own, defaultUrl, langEntry, url: langEntry ? langEntry.url : defaultUrl };
      };
      const { u, mode, url, own, defaultUrl, langEntry } = pick();
      // (fork) a skill whose attacks land no impact of their own (`quietHits`: 莫斯提马 S3's ripple has its swing only)
      if (kind === 'hit' && skillActive && Number.isInteger(skillIndex) && Array.isArray(u?.quietHits) && u.quietHits.includes(skillIndex)) return true;
      if (typeof url !== 'string') return false;
      // a skill-mode file is fine here when it IS the running skill's (mode); the gate is for normal attacks
      // (丰川祥子's normal swing IS an `_h` file, ON_ABILITY_ON.attack.0.1: an operator with per-note banks is exempt)
      if ((kind === 'attack' || kind === 'hit') && typeof mode !== 'string' && !u?.notes && !normalAttackSfx(defId, url)) return false;
      // the official bank's mix (header): a silent roll still counts as the unit's own sound (no generic fallback)
      const mix = kind === 'skill' ? null : typeof mode === 'string'
        ? (kind === 'attack' ? u?.attackMix : u?.hitMix)?.[skillIndex] : u?.mix?.[kind];
      if (!unitSoundPlays(mix, this.random())) return true;
      const defaultPoolId = kind === 'skill' && typeof own === 'string'
        ? u?.skillPools?.[skillIndex]
        : typeof mode === 'string'
          ? (kind === 'attack' ? u?.attackPools : u?.hitPools)?.[skillIndex]
          : u?.pools?.[kind];
      const poolId = langEntry?.pool ?? defaultPoolId;
      const pools = this.getManifest()?.audio?.sfx?.pools;
      const params = pools?.[poolId];
      const pool = params ? { ...params, id: poolId } : null;
      // (fork) its mixer group: an attack / hit's is in its pool; a skill's in skillGroups, a die / born's in groups
      const defaultGroup = kind === 'skill' && typeof own === 'string' ? u?.skillGroups?.[skillIndex] : u?.groups?.[kind];
      const group = langEntry ? (pool?.group ?? defaultGroup) : defaultGroup;
      const resolvedPan = pan ?? this._panOf(unitId);
      const baseVol = unitGain(UNIT_BASE_GAIN, mix);
      // (fork) the Steam Knight slice's normal attacks at the same gain as his other sounds (playSteamKnight)
      // They play as his bank sounds (_playBank, like an enemy's): through _play they were held to its 1.5 ceiling
      if (defId === STEAM_KNIGHT_ID) {
        if (kind === 'attack') return true;   // his blade's sound came with the arm's rise (playSteamKnight 'swing')
        // one swing on several blocked enemies is one sound (an 'atk' comes per target): the unit cooldown _play keeps
        // (a 'hit' comes with its target's id, so the key is his own)
        const key = `${STEAM_KNIGHT_ID}:${kind}`, now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (this.limiter.cooling(now, key)) return true;
        this.limiter.lastByUnit.set(key, now);
        const skVol = baseVol * STEAM_KNIGHT_GAIN;
        this._playBank(url, poolId, skVol, resolvedPan, skVol, unitId);
        return true;
      }
      const playUrl = this._variant(url, poolId);
      let onMissing = null;
      if (langEntry && typeof defaultUrl === 'string' && defaultUrl !== url) {
        const fbParams = defaultPoolId ? pools?.[defaultPoolId] : null;
        const fbPool = fbParams ? { ...fbParams, id: defaultPoolId } : null;
        const fbUrl = this._variant(defaultUrl, defaultPoolId);
        onMissing = () => {
          this._play(fbUrl, {
            volume: baseVol,
            baseVolume: UNIT_BASE_GAIN,
            limited: true,
            unitKey: `${unitId}:${kind}`,
            pool: fbPool,
            group: defaultGroup,
            snapshotBank: defaultPoolId ?? null,
            pan: resolvedPan,
          });
        };
      }
      if (kind === 'skill' && (pool?.loop === true || (poolId && SKILL_LOOP_BANKS[poolId] != null))) {
        const fadeS = pool?.stopFade ?? SKILL_LOOP_BANKS[poolId] ?? STING_LOOP_FADE_S;
        this._stingLoop(unitId, playUrl, group ?? pool?.group ?? null, {
          loop: true,
          spatial: !!pool?.spatial,
          pan: resolvedPan,
          fadeS,
          pool,
          poolId,
          volume: baseVol,
          baseVolume: UNIT_BASE_GAIN,
        });
        return true;
      }
      this._play(playUrl, { volume: baseVol, baseVolume: UNIT_BASE_GAIN, limited: true, unitKey: `${unitId}:${kind}`, again: () => pick().url, onMissing, pool, group, snapshotBank: poolId ?? null, pan: resolvedPan });
      const also = kind === 'hit' ? (typeof mode === 'string' ? null : u?.hitNext)
        : kind !== 'attack' ? null : typeof mode === 'string' ? u?.attackAlso?.[skillIndex] : u?.attackNext;
      const alsoKey = `${unitId}:${kind === 'hit' ? 'hitAlso' : 'attackAlso'}`, at = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (Array.isArray(also) && !this.limiter.cooling(at, alsoKey)) {
        this.limiter.lastByUnit.set(alsoKey, at);
        this._playParts({ also }, unitGain(UNIT_BASE_GAIN, mix), resolvedPan);
      }
      return true;
    } catch { return false; }
  }

  // ---- operator battle voice ----------------------------------------------------------------------------------

  /**
   * Play an operator's battle line (the tree voiceLangFor picks — voiceLine; a slot with several lines draws one
   * at random).
   * Every caller is a running battle's own event stream or its settlement, except 选中干员: the detail panel opening on
   * an operator the player tapped, in every phase (ui/detailPanel.js `voice`; the owner's request of 2026-10-08). The
   * line must pass VoiceGate: one at a time, a global gap, a per-unit cooldown, higher priority wins.
   * @param {string} charId e.g. 'char_263_skadi'
   * @param {'start'|'faceEnemy'|'select'|'place'|'skill1'|'skill2'|'skill3'|'skill4'|'squad'|'squadFirst'
   *   |'resultFour'|'resultThree'|'resultTwo'|'resultLose'|'gacha'} slot
   * @param {{ unitKey?: string|number|null, volume?: number, voiceKey?: string|null, line?: number, takeover?: boolean,
   *   onStart?: (seconds: number) => void }} [o]
   *   `unitKey` = the cooldown key (a battle unit id); (fork) `line` = which of the slot's lines (voiceLine), `takeover`
   *   = outside a battle (the Operator Loadout, ui/loadoutVoice.js; the lobby, ui/lobbyVoice.js): no VoiceGate, the newest
   *   line cuts the one on air off; `onStart` = called with the length (s) of the file that plays, as it starts
   * @returns {boolean} whether such a line exists and started (decoding; `voiceToken` is the line's own)
   */
  voice(charId, slot, o = {}) {
    try {
      if (!this.ctx || !this.voiceGain || this.volumes.muted || this.volumes.voice <= 0) return false;
      if (typeof charId !== 'string' || typeof slot !== 'string') return false;
      // the chosen dub's line (settings 语音语言), with the Chinese file of the same name as its fallback (voiceLine);
      // (fork) the outfit's own voice set first: a battle unit's (o.voiceKey, null = none), else the player's own choice
      const voiceKey = o.voiceKey !== undefined ? o.voiceKey : outfitVoiceKey({ charId });
      const at = Number.isInteger(o.line) ? o.line : undefined;
      const pick = () => outfitVoiceLine(this, charId, slot, voiceKey, at) || voiceLine(this.getManifest()?.audio, charId, slot, this._voiceLangOf(charId), at);
      const line = pick();
      if (!line) return false;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const verdict = o.takeover ? 'preempt' : this.voiceGate.request(slot, o.unitKey ?? null, now);
      if (verdict === 'drop') return false;
      if (verdict === 'preempt') this._stopVoice();
      this.voiceGate.start(slot, o.takeover ? null : o.unitKey ?? null, now);
      const token = ++this.voiceToken;
      this._playVoice(line.url, token, o.volume, line.fallback, pick, typeof o.onStart === 'function' ? o.onStart : null);
      return true;
    } catch (err) { this._warn('voice', err); return false; }
  }

  /** (fork) Whether a voice line holds the channel (decoding or playing): ui/lobbyVoice.js speaks only into silence. */
  voiceBusy() { return !!this.voiceGate.playing; }

  /** (fork) Whether the line started with `token` (`voiceToken` right after `voice` answered true) still holds the channel. */
  voiceOnAir(token) { return !!this.voiceGate.playing && token === this.voiceToken; }

  /** (fork) Fade the line of `token` out (the official 0.1 s, VOICE_XFADE_S) if it still holds the channel: leaving the lobby. */
  stopVoice(token) { if (this.voiceOnAir(token)) this._stopVoice(); }

  /**
   * (fork) How many lines `slot` has in the set `voice` would draw it from: outfit voice set `voiceKey` (a string; the
   * slot must be in it), else the operator's own (null) — in the dub that set speaks (0 = none). ui/loadoutVoice.js
   * rotates over these.
   * @param {string} charId
   * @param {string} slot
   * @param {string|null} [voiceKey]
   */
  voiceCount(charId, slot, voiceKey = null) {
    try {
      const a = this.getManifest()?.audio;
      if (typeof charId !== 'string' || typeof slot !== 'string' || !a) return 0;
      const key = typeof voiceKey === 'string' && voiceKey ? voiceKey : null;
      if (key && !a.voice?.[key]?.[slot]) return 0;
      const { cn, dub } = slotLines(a, key || charId, slot, key ? outfitLangOf(this, charId, key, a) : this._voiceLangOf(charId));
      return dub.length || cn.length;
    } catch { return 0; }
  }

  /**
   * 试听 (the voice picker): one line of `charId` in `lang`, outside a battle — the loadout and the 自选 picker are
   * no battle, so it skips VoiceGate's cooldowns and takes the voice channel over from whatever is on air.
   * An omitted `lang` (跟随全局, or a saved choice this server does not have) uses voiceLangFor. An explicit lang
   * plays that tree, with the Chinese file of the same name when the line is missing.
   * @param {string} charId
   * @param {string} [lang] cn | jp | en | kr | native
   * @returns {boolean} whether a line exists and started
   */
  previewVoice(charId, lang) {
    try {
      if (!this.ctx || !this.voiceGain || this.volumes.muted || this.volumes.voice <= 0) return false;
      if (typeof charId !== 'string') return false;
      const slots = this.getManifest()?.audio?.voice?.[charId];
      if (!slots || typeof slots !== 'object') return false;
      const slot = ['select', 'place', 'start'].find((s) => slots[s]) || Object.keys(slots)[0];
      if (!slot) return false;
      const resolved = VOICE_PICKS.includes(lang) ? lang : this._voiceLangOf(charId);
      const line = voiceLine(this.getManifest()?.audio, charId, slot, resolved);
      if (!line) return false;
      this._stopVoice();
      this.voiceGate.start(slot, null, typeof performance !== 'undefined' ? performance.now() : Date.now());
      const token = ++this.voiceToken;
      this._playVoice(line.url, token, 1, line.fallback);
      return true;
    } catch (err) { this._warn('voice-preview', err); return false; }
  }

  /**
   * Fetch/decode and start one voice line through the voice channel. `fallback`: the line to play instead when this one
   * cannot be loaded (a JP file the host lacks → the Chinese file of the same name; voiceLine) — same token, same gate.
   * `again`: the slot's line picked from the manifest again — played instead (once) when this one was a cosmetic plugin's
   * file that would not load (its entry fell back: see the header). (fork) `onStart`: told the file's length (s) as it
   * starts.
   */
  _playVoice(url, token, volume, fallback = null, again = null, onStart = null) {
    // `token` is the line's own `voiceToken`. Every deferred step below — the decode, a failed fetch, `onended` and the
    // safety timer — can land AFTER this line was taken over or stopped: `voiceToken` has moved on and the channel then
    // belongs to the line that replaced it. So each step re-checks its token and, when it is stale, touches NOTHING:
    // `_stopVoice` (takeover / stop) and `setFieldUnits` released the gate themselves. An unconditional release here let
    // a stale callback free the channel the NEW line had just taken, and the next line walked in on top of it (review
    // on #73).
    const failed = () => {
      if (token !== this.voiceToken) return;   // taken over / stopped meanwhile: not ours to release
      const next = again && this.fellBack.has(url) ? again() : null;
      if (next && next.url !== url && this.ctx && this.voiceGain) this._playVoice(next.url, token, volume, next.fallback, null, onStart);
      else if (fallback && fallback !== url && this.ctx && this.voiceGain) this._playVoice(fallback, token, volume, null, null, onStart);
      else this.voiceGate.release();
    };
    this._buffer(url).then((buf) => {
      if (token !== this.voiceToken) return;   // taken over / stopped while it decoded: not ours to release
      if (!buf) { failed(); return; }
      if (!this.ctx || !this.voiceGain) { this.voiceGate.release(); return; }
      try {
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        const gain = this.ctx.createGain();
        gain.gain.value = Math.max(0, Math.min(1.5, Number.isFinite(volume) ? volume : 1));
        src.connect(gain); gain.connect(this.voiceIn ?? this.voiceGain);
        // (fork) the line is the duck's sidechain: the normal battle sounds go down under it (audioMixer.js)
        this.mixer?.voiceStart();
        const node = { src, gain, url, token };
        let done = false;
        const end = () => {
          if (done) return;
          done = true;
          this.mixer?.voiceEnd();
          // this line's own end (natural, or the safety timer): only the line that still owns the channel may free it.
          // A stale end is the takeover's leftovers — `_stopVoice` already faded it out and released the gate.
          if (token === this.voiceToken) {
            if (this.voiceNode === node) this.voiceNode = null;
            this.voiceGate.release();
          }
          try { gain.disconnect(); } catch { /* ignore */ }
        };
        src.onended = end;
        setTimeout(end, (buf.duration + 0.3) * 1000); // safety if onended never fires
        src.start();
        this.voiceNode = node;
        if (onStart) { try { onStart(buf.duration); } catch (err) { this._warn('voice-start', err); } }
      } catch (err) {
        this._warn('voice-play', err);
        if (token === this.voiceToken) this.voiceGate.release();
      }
    }, failed);
  }

  /** Fade the line on air out (a higher priority line is taking the channel over). */
  _stopVoice() {
    const cur = this.voiceNode;
    this.voiceNode = null;
    this.voiceToken += 1;              // a line still decoding must not start afterwards
    this.voiceGate.release();
    if (!cur || !this.ctx) return;
    try {
      const t = this.ctx.currentTime;
      cur.gain.gain.cancelScheduledValues(t);
      cur.gain.gain.setValueAtTime(cur.gain.gain.value, t);
      cur.gain.gain.linearRampToValueAtTime(0, t + VOICE_XFADE_S);
      cur.src.stop(t + VOICE_XFADE_S + 0.02);
    } catch { /* ignore */ }
  }

  // ---- battle events ------------------------------------------------------------------------------------------

  /** Reset the unit map for a new field (m.field.units = UnitInfo[]). */
  setFieldUnits(units) {
    this.stopFieldSounds();
    this.stopBondCue();
    this.units.clear();
    // unit ids belong to one battle: a cast still held for a unit of the field left must not sound for a unit of the new
    // one that happens to share its id
    this.pendingSkill.clear();
    this.turnHit.clear(); // (fork) a held attack-turn impact goes with the field
    this.lastAttacker.clear();
    this.consumed.clear();
    // the Fever song belongs to the field it started on
    this.feverStop();
    // a new field is a new battle: the first operator deployed says 行动出发 again and no cooldown carries over
    this.startVoiceDone = false;
    this.voiceGate.reset();
    for (const u of Array.isArray(units) ? units : []) this._track(u);
  }

  _track(u) {
    if (!u || typeof u !== 'object' || u.id == null) return;
    // UnitInfo.spine is the model id (charId / tokenId / enemyId) — the key of sfx.units; kind/defId pick the
    // official class sounds (operator vs summon vs device). `skillActive` follows the ['skill', id, 1] / 0 events.
    // (fork, docs/OUTFITS.md) `voiceKey`: the voice set of the outfit its owner chose (null = the operator's own)
    this.units.set(u.id, { def: u.spine || u.defId, voice: u.voice || u.spine || u.defId, defId: u.defId ?? null, kind: u.kind ?? null, side: u.side, boss: !!u.boss,
      voiceKey: u.side === 'enemy' ? null : outfitVoiceKey(u), outfit: u.side === 'enemy' ? null : outfitSfxKey(u),
      skillIndex: Number.isInteger(u.skillIndex) ? u.skillIndex : null, skillActive: !!u.skillActive });
    // (fork) its skill stings and note sounds decode now, so its first cast / note is not late (or dropped)
    if (u.side !== 'enemy') {
      this._warmStings(u.spine || u.defId, this.units.get(u.id)?.outfit);
      // (fork, 2026-12-13) its projectiles' hit sounds (projectileHit) decode now, so its first arrival is on time
      const uo = unitSfx(this.getManifest()?.audio?.sfx, u.spine || u.defId, this.units.get(u.id)?.outfit);
      for (const p of Object.values(uo?.projHits || {})) if (typeof p?.url === 'string') this._buffer(p.url);
    } else {
      // (fork) an enemy's skill-cast sounds decode now, so its first cast is not late
      const ue = unitSfx(this.getManifest()?.audio?.sfx, u.spine || u.defId, null);
      for (const c of Object.values(ue?.casts || {})) for (const p of [...(Array.isArray(c?.start) ? c.start : []), c?.hit]) if (typeof p?.url === 'string') this._buffer(p.url);
      // …and its moments (fxSounds, keySounds), held loops included
      for (const m of Object.values(ue?.fxSounds || {})) {
        for (const x of [m?.url, m?.loop, ...(Array.isArray(m?.also) ? m.also.map((p) => p?.url) : [])]) if (typeof x === 'string') this._buffer(x);
      }
      for (const p of Object.values(ue?.keySounds || {})) if (typeof p?.url === 'string') this._buffer(p.url);
    }
    // a cast that arrived before this unit was known (handleBattleEvents): it sounds now, once
    const held = this.pendingSkill.get(u.id);
    if (held) {
      this.pendingSkill.delete(u.id);
      this.handleBattleEvents([held]);
    }
  }

  /** Play a resolved battle sound for a unit event, on its bank pool when present, else through the limiter. */
  _playUnitUrl(url, unitKey, volume = UNIT_BASE_GAIN, group = null, snapshotBank = null, opts = {}) {
    if (typeof url !== 'string') return;
    this._play(url, {
      volume,
      baseVolume: opts.baseVolume ?? UNIT_BASE_GAIN,
      limited: true,
      unitKey,
      group,
      snapshotBank,
      pool: opts.pool ?? null,
      pan: opts.pan ?? 0,
    });
  }

  /** Resolve a unit role's (`die` / `born`) bank pool metadata from the manifest, preserving an explicit unit group. */
  _unitRolePool(m, u, role, group = null) {
    const poolId = unitSfx(m?.audio?.sfx, u.def, u.outfit)?.pools?.[role];
    const params = poolId ? m?.audio?.sfx?.pools?.[poolId] : null;
    if (!params) return null;
    return params.group == null && group ? { ...params, id: poolId, group } : { ...params, id: poolId };
  }

  /**
   * (fork) The mixer group of a unit's die / born sound `url`: its own bank's (sfx.units[def].groups), else the generic
   * file's (sfx.groups.battle by its sfx.battle name).
   */
  _unitUrlGroup(def, role, url, outfit = null) {
    const s = this.getManifest()?.audio?.sfx;
    const own = unitSfx(s, def, outfit);
    if (url === own?.[role]) return own.groups?.[role] ?? null;
    for (const [name, u] of Object.entries(s?.battle || {})) if (u === url) return this._groupOf('battle', name);
    return null;
  }

  /**
   * The landing sound of a prep piece that plays its Start clip again (render/units.js land(), PR #416: the round start's
   * replay of the own board, a purchase, a move onto or across the board): the sound its battle deployment makes
   * (deploySfxUrl — its own ON_UNIT_BORN sound with the bank's mix, else b_char_set / b_char_tokenset) at the same gains,
   * through the SFX channel (volume, mute) and the landing voices (_playLanding: at most LAND_VOICES at once, the oldest
   * taken over by the newest, a cooldown per piece) — every landing is heard, one after another.
   * @param {{ def?: string|null, defId?: string|null, kind?: string|null }} info the piece: its model id (the sfx.units
   *   key), its chess / token id and its kind ('op' | 'token' — the official sound class, unitSoundClass)
   * @param {string|number} key the piece (its cooldown key)
   * @returns {boolean} whether the piece has a landing sound (a silent roll of its bank still counts)
   */
  deployCue(info, key) {
    try {
      const m = this.getManifest();
      const u = { def: info?.def ?? null, defId: info?.defId ?? null, kind: info?.kind ?? null, side: 'ally' };
      u.outfit = outfitSfxKey({ ...u, spine: u.def, ownerId: info?.ownerId ?? null });
      const voiceKey = outfitVoiceKey({ ...u, spine: u.def, ownerId: info?.ownerId ?? null });
      const e = unitSfx(m?.audio?.sfx, u.def, u.outfit);
      const bornLang = e?.bornLangs ? e.bornLangs[this._sfxVoiceLang(u.def, voiceKey)] : null;
      const defaultUrl = deploySfxUrl(m, u);
      if (typeof bornLang?.url === 'string') {
        const playUrl = this._variant(bornLang.url, bornLang.pool);
        const poolGroup = bornLang.pool ? m?.audio?.sfx?.pools?.[bornLang.pool]?.group : null;
        const group = poolGroup ?? e?.groups?.born ?? null;
        const onMissing = defaultUrl ? () => {
          const own = defaultUrl === e?.born;
          const mix = own ? e.mix?.born : null;
          if (unitSoundPlays(mix, this.random())) {
            this._playLanding(defaultUrl, `land:${key}`, own ? unitGain(UNIT_BASE_GAIN, mix) : 1, this._unitUrlGroup(u.def, 'born', defaultUrl, u.outfit));
          }
        } : null;
        this._playLanding(playUrl, `land:${key}`, UNIT_BASE_GAIN, group, onMissing);
        return true;
      }
      if (!defaultUrl) return false;
      const own = defaultUrl === e?.born;
      const mix = own ? e.mix?.born : null;
      if (unitSoundPlays(mix, this.random())) this._playLanding(defaultUrl, `land:${key}`, own ? unitGain(UNIT_BASE_GAIN, mix) : 1, this._unitUrlGroup(u.def, 'born', defaultUrl, u.outfit));
      return true;
    } catch { return false; }
  }

  /**
   * Play a landing sound in the landing voices: never dropped for want of a voice — over LAND_VOICES (any file) the oldest
   * landing, playing or still loading, gives its voice up (_stopLanding) and the new one starts; only the per-piece
   * cooldown refuses one (the same piece twice within UNIT_COOLDOWN_MS: one landing never sounds twice), checked before
   * anything is taken over. The battle limiter is not touched. Muted or at SFX volume 0, nothing happens.
   * @param {string} url
   * @param {string} unitKey the piece's cooldown key (`land:<view id>`)
   * @param {number} volume gain of this sound under the SFX channel
   * @param {string|null} [group] (fork) its mixer group (_out)
   * @param {(() => void)|null} [onMissing] fallback if the file fails to fetch/decode
   */
  _playLanding(url, unitKey, volume, group = null, onMissing = null) {
    if (!this.ctx || typeof url !== 'string' || !url || this.volumes.muted || this.volumes.sfx <= 0) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const pool = this.landLimiter;
    if (pool.cooling(now, unitKey)) return;
    while (!pool.tryAcquire(now, unitKey, url)) {
      if (!this.landVoices.length) return;   // (a full pool always holds voices; never loop on a refusal it cannot lift)
      this._stopLanding(this.landVoices[0]);
      this.landStats.stolen += 1;
    }
    const v = { url, src: null, gain: null, over: false, release: null };
    v.release = () => {
      if (v.over) return;
      v.over = true;
      pool.release(url);
      const i = this.landVoices.indexOf(v);
      if (i >= 0) this.landVoices.splice(i, 1);
    };
    this.landVoices.push(v);
    this._buffer(url).then((buf) => {
      if (v.over || !buf || !this.ctx) {
        const wasOver = v.over;
        v.release();
        if (!wasOver && !buf && this.ctx && typeof onMissing === 'function') {
          if (unitKey != null) pool.lastByUnit.delete(unitKey);
          onMissing();
        }
        return;
      }   // taken over while it loaded: it never starts
      try {
        const s = this.ctx.createBufferSource();
        s.buffer = buf;
        const g = this.ctx.createGain();
        g.gain.value = Math.max(0, Math.min(1.5, volume));
        s.connect(g); g.connect(this._out(group));
        v.src = s; v.gain = g;
        let done = false;
        const end = () => { if (done) return; done = true; v.release(); try { g.disconnect(); } catch { /* ignore */ } };
        s.onended = end;
        setTimeout(end, (buf.duration || 0) * 1000 + 250); // safety if onended never fires
        s.start();
        this.landStats.started += 1;
      } catch { v.release(); }
    }, v.release);
  }

  /** Release a landing on takeover or field cleanup; a playing source fades out over LAND_STEAL_S. */
  _stopLanding(v) {
    v.release();
    if (!v.src || !v.gain || !this.ctx) return;
    try {
      const t = this.ctx.currentTime;
      const g = v.gain.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(0, t + LAND_STEAL_S);
      v.src.stop(t + LAND_STEAL_S + 0.005);
    } catch { /* ignore */ }
  }

  /**
   * (fork) Fetch these sfx.ui sounds ahead (One for All's reveal, ui/protocolBoot.js warmOfaSounds): a sound's first
   * play waits for its download and decode, which bunched the reveal's beats together. Nothing before the first gesture
   * or while the SFX are silent (the play would be silent too).
   * @param {string[]} names sfx.ui keys
   */
  warmUi(names) {
    if (!this.ctx || this.volumes.muted || this.volumes.sfx <= 0) return;
    const ui = this.getManifest()?.audio?.sfx?.ui;
    for (const n of Array.isArray(names) ? names : []) if (typeof ui?.[n] === 'string') this._buffer(ui[n]);
  }

  /**
   * Fetch the generic landing sounds ahead (b_char_set / b_char_tokenset, ~30 KB together), so the round start's first
   * landings never wait for a download (a wait would bunch the chain's first sounds together). The field view asks when a
   * match screen comes up (render/app.js createFieldView); before the first gesture, or while the SFX are silent, the wish
   * is kept (`landWarm`) and _unlock / setVolumes fetch then. An own deploy sound loads with the first landing that uses it.
   */
  warmLandings() {
    if (!this.ctx || this.volumes.muted || this.volumes.sfx <= 0) { this.landWarm = true; return; }
    this.landWarm = false;
    const b = this.getManifest()?.audio?.sfx?.battle;
    for (const url of [b?.deploy, b?.tokenDeploy]) if (typeof url === 'string') this._buffer(url);
  }

  /**
   * (fork) The attack mode of a unit's attack now: a held layer count (HELD_ATTACK_LAYERS) makes a normal attack that
   * skill's own, as while it runs; an enemy's melee strike (the sim's kind 'none' — blocked, or no range) plays its
   * melee set; an enemy's form picks its attack variant (ENEMY_ATTACK_VARIANTS, enemy sound leftovers job 1).
   * @param {any} src tracked unit
   * @param {any} strike the sim's strike kind ('atk' e[3], 'atkCast' e[4])
   */
  /**
   * (fork) The file a bank plays this time: a bank of several files (manifest sfx.variants[poolId]: each file's URL and
   * official weight, audio_data soundFXBanks sounds[].weight) draws one by weight, as the client's SoundFXBank does —
   * 锏's normal swing is p_atk_blkswrdphyc_n_1 or _n_2, half and half; before, only the first file ever rang. A URL that
   * is not one of the bank's files (an outfit's replacement) stays as it is.
   */
  _variant(url, poolId) {
    const list = poolId ? this.getManifest()?.audio?.sfx?.variants?.[poolId] : null;
    if (!Array.isArray(list) || typeof url !== 'string') return url;
    const files = list.filter((x) => typeof x?.url === 'string');
    const own = unhashedUrl(url);
    if (files.length < 2 || !files.some((x) => unhashedUrl(x.url) === own)) return url;
    const total = files.reduce((s, x) => s + (x.w > 0 ? x.w : 1), 0);
    let r = Math.max(0, Math.min(0.999999, this.random())) * total;
    for (const x of files) { r -= x.w > 0 ? x.w : 1; if (r < 0) return x.url; }
    return files[files.length - 1].url;
  }

  _attackState(src, strike) {
    const held = Number.isInteger(src.heldAttack) && !src.skillActive;
    return {
      sIdx: held ? src.heldAttack : src.skillIndex ?? null,
      sOn: held || !!src.skillActive,
      melee: src.side === 'enemy' && strike === 'none',
      form: src.side === 'enemy' ? src.form ?? null : null,
    };
  }

  /** (fork) A unit's swing (its attack bank) in mode `st` (_attackState); an enemy without one plays the generic hit. */
  _swing(src, id, st) {
    if (!this.unit(src.def, 'attack', id, st.sIdx ?? undefined, st.sOn, src.outfit, st.melee, st.form) && src.side === 'enemy') this.battle('enemyHit', { unitKey: `${id}:atk` });
  }

  /**
   * React to `b.ev` tuples (DESIGN §8.2).
   * @param {any[]} ev
   */
  handleBattleEvents(ev) {
    if (!this.ctx || !Array.isArray(ev)) return;
    // (fork) this batch's number: the 'atk' tuples of one hit arrive together ('atkCast' / 'atk' below)
    this.evBatch = (this.evBatch ?? 0) + 1;
    try {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      // (fork) the enemies dying in this batch (an fx that names nobody, _enemyFxHit), before 'die' forgets them
      let died = null;
      for (const e of ev) {
        if (!Array.isArray(e) || e[0] !== 'die') continue;
        const u = this.units.get(e[1]);
        if (u?.side === 'enemy') (died ??= new Map()).set(e[1], u.def);
      }
      for (const e of ev) {
        if (!Array.isArray(e)) continue;
        const kind = e[0];
        if (kind === 'spawn') { this._track(e[1]); continue; }
        if (kind === 'layer') {
          this.layerGain(e[2], e[3], 'battle');
        } else if (kind === 'atk') {
          // a chain bounce: its first id is the previous target, whose attack sound this is not (see header)
          if (CHAIN_KINDS.has(e[3])) { this.lastAttacker.delete(e[2]); continue; }
          // 丰川祥子's targetless 持续攻击 (['atk', id, 0, 'note']): no attack animation, so no attack sound either — the
          // notes' own born sounds play ('fx' 'note')
          if (e[3] === 'note' && !e[2]) continue;
          const src = this.units.get(e[1]);
          if (!src) continue;
          // only a hostile attack authors the target's next impact (a heal — an ally aiming at an ally — never does)
          const tgt = this.units.get(e[2]);
          // (fork, 2026-12-12) the hit of a cast whose swing already rang ('atkCast' below): no second swing, and its
          // impact keeps the mode the swing had; every target of that one hit (one 'atk' each, same batch) likewise
          const sw = src.swing;
          const cast = !!sw && (sw.hit == null || sw.hit === this.evBatch);
          if (sw) { if (cast) sw.hit = this.evBatch; else src.swing = null; }
          const st = cast ? sw : this._attackState(src, e[3]);
          // (fork) an enemy's attack-turn skill (_enemyCast): this attack's impact is the skill's
          const turnHit = src.side === 'enemy' ? this.turnHit.get(e[1]) ?? null : null;
          if (turnHit) this.turnHit.delete(e[1]);
          if (tgt && tgt.side !== src.side) this.lastAttacker.set(e[2], { def: src.def, outfit: src.outfit ?? null, at: now, skillIndex: st.sIdx, skillActive: st.sOn, melee: st.melee, form: st.form, turnHit });
          if (!cast && src.swingBatch !== this.evBatch) {
            src.swingBatch = this.evBatch;
            this._swing(src, e[1], st);
          }
          // (fork) the running skill's strike (`attackOn`, its ON_ABILITY_ON bank: 锏 S1's p_atk_blkswrdphyc_d), once per
          // strike — every target of one hit is an 'atk' of the same batch
          const on = st.sOn && Number.isInteger(st.sIdx) && src.strikeBatch !== this.evBatch
            ? unitSfx(this.getManifest()?.audio?.sfx, src.def, src.outfit)?.attackOn?.[st.sIdx] : null;
          if (Array.isArray(on)) {
            src.strikeBatch = this.evBatch;
            const pan = this._panOf(e[1]);
            for (const p of on) if (typeof p?.url === 'string') this._playBank(p.url, p.pool, NOTE_GAIN, pan);
          }
        } else if (kind === 'atkCast') {
          // (fork, 2026-12-12) an attack cast starts (['atkCast', id, windUp, targetId, kind?], server/sim/ai.js): its swing
          // rings now, as the client's ON_ABILITY_START bank does when the ability starts — the hit ('atk') comes windUp
          // game s later and plays only the impact. Before, the swing rang with the hit: 克莱门莎's slash came 0.45 s
          // late on her impact, and an official START delay (阿米娅 0.35 s, 临光 0.47 s, 陈 0.6 s) counted from the hit
          // [src: official audio_data soundFXBanks battle.ON_ABILITY_START.char_*.attack sounds[].delay; CN footage of
          // 克莱门莎 S3, p_atk_wtsdrvr_s ~0.45 s before p_imp_wtsdrvr_s]. A targetless cast has no swing (as 'atk' 'note' 0).
          const src = e[3] ? this.units.get(e[1]) : null;
          if (!src) continue;
          src.swing = { ...this._attackState(src, e[4]), hit: null };
          this._swing(src, e[1], src.swing);
        } else if (kind === 'atkCancel') {
          // the cast was cut: its swing has rung (the ability had started), no hit follows
          const u = this.units.get(e[1]);
          if (u) u.swing = null;
        } else if (kind === 'dmg') {
          const by = this.lastAttacker.get(e[1]);
          if (!by || !IMPACT_TYPES.has(e[3])) continue;
          this.lastAttacker.delete(e[1]); // one impact per attack
          if (!(now - by.at <= IMPACT_WINDOW_MS)) continue;
          if (by.turnHit) this._castParts(by.turnHit, 0, this._panOf(e[1]));
          else this.unit(by.def, 'hit', `h${e[1]}`, by.skillIndex ?? undefined, by.skillActive, by.outfit, !!by.melee, this._hitVariant(by, e[3]), this._panOf(e[1]));
        } else if (kind === 'heal') {
          this.battle('heal', { unitKey: `heal:${e[1]}`, volume: 0.8 }); // (fork) the bank's own volume 0.8, on the mixer
        } else if (kind === 'skill' && e[2]) {
          const u = this.units.get(e[1]);
          if (u) {
            // the running skill's own swing / impact (`attacks` / `hits`, header) follow this flag
            u.skillActive = true;
            const hasSting = !!(e[3] && typeof e[3] === 'object'
              && Number.isInteger(u.skillIndex)
              && unitSfx(this.getManifest()?.audio?.sfx, u.def, u.outfit)?.stings?.[u.skillIndex]);
            if (!hasSting) this.unit(u.def, 'skill', e[1], u.skillIndex ?? undefined, false, u.outfit);
            // (fork) a cast cue (the sim's skill `cue`, 丰川祥子): the skill's sting, and its held loop
            if (e[3] && typeof e[3] === 'object') this._sting(e[1], u, e[3]);
            this._skillEdge(e[1], u, true);
            // (fork, enemy sound audit job 3) a loop held while the skill runs (fxSounds 'skill|on': 炎佑's flame, the
            // official ON_ABILITY_ON bank; the end below stops it)
            const on = unitSfx(this.getManifest()?.audio?.sfx, u.def, u.outfit)?.fxSounds?.['skill|on'];
            if (on) this._enemyMoment(e[1], on);
            // 作战中N: the equipped skill's own slot (0-based; 作战中4 is the fallback of a 4th slot)
            if (unitSoundClass(u) === 'char') {
              const n = Number.isInteger(u.skillIndex) ? Math.min(4, u.skillIndex + 1) : 1;
              this.voice(u.voice, `skill${n}`, { unitKey: e[1], voiceKey: u.voiceKey });
            }
          } else {
            // The unit is not tracked yet. The sim emits the cast of a deployment that fires inside its own first tick
            // (`initSp` already at `spCost`, 宴's deploy-timed skill) BEFORE the unit's `['spawn', unitInfo]` — the same
            // batch or the next one — so the cue waits here and `_track` plays it when the spawn arrives. Only a skill
            // turning ON is a cast; a hold for a unit that never appears goes with the field (`setFieldUnits`).
            if (this.pendingSkill.size >= PENDING_SKILL_MAX) this.pendingSkill.delete(this.pendingSkill.keys().next().value);
            this.pendingSkill.set(e[1], e);
          }
        } else if (kind === 'skill') {
          // ['skill', id, 0] = the skill ENDED (the sim's skills.js: `b._ev(['skill', u.id, 0])`): back to the unit's own
          // attack / impact. The end carries no sound of its own (the activation sound belongs to the start).
          const u = this.units.get(e[1]);
          const was = !!u?.skillActive;
          if (u) u.skillActive = false;
          this.pendingSkill.delete(e[1]);
          this._stopStingLoop(e[1]);
          if (was && !u?.dead) this._skillEdge(e[1], u, false);
        } else if (kind === 'cast') {
          // (fork, enemy sound audit) an enemy's skill cast ['cast', id, slot, dur?, clip?]: that skill's own start sounds
          this._enemyCast(e[1], e[2] | 0);
        } else if (kind === 'engage') {
          // 行动开始: the first attack a unit makes on an enemy (the sim's ENGAGE, official ENCOUNTER_ENEMY, 3 s apart)
          const u = this.units.get(e[1]);
          if (u && unitSoundClass(u) === 'char') this.voice(u.voice, 'faceEnemy', { unitKey: e[1], voiceKey: u.voiceKey });
        } else if (kind === 'die') {
          this._stopStingLoop(e[1]);
          this._ctrlStopFx('die', e[1]);
          const u = this.units.get(e[1]);
          if (!u) continue;
          u.dead = true;
          const consumed = this.consumed.delete(e[1]);
          const m = this.getManifest();
          const url = deathSfxUrl(m, u, { consumed, reason: typeof e[2] === 'string' ? e[2] : null });
          if (!url) continue;
          const ue = unitSfx(m?.audio?.sfx, u.def, u.outfit);
          const own = url === ue?.die;
          const mix = own ? ue.mix?.die : null;
          if (!unitSoundPlays(mix, this.random())) continue;
          const grp = this._unitUrlGroup(u.def, 'die', url, u.outfit);
          const pool = own ? this._unitRolePool(m, u, 'die', grp) : null;
          this._playUnitUrl(
            url,
            own ? `${e[1]}:die` : `die:${e[1]}`,
            own ? unitGain(UNIT_BASE_GAIN, mix) : 1,
            grp,
            null,
            { pool, pan: this._panOf(e[1]) },
          );
        } else if (kind === 'leak') {
          // 漏怪: an enemy reached its goal (Battle.leak emits the sim's own EV.LEAK — it is NOT a `die`, so until now a
          // leak was completely silent, for the player's own field and for a 联防 the helpers could not hold alike).
          // The cue is the ORIGINAL Arknights stage alarm — the one an enemy entering the exit plays in any normal
          // stage (manifest `sfx.battle.leak`, bank battle.ON_ENEMY_REACHED_EXIT, file b_ui_alarmenter).
          // `LEAK_SFX_GAP_MS` keeps it to one alarm at a time (the official bank's own maxSoundAllowed 1).
          if (now - (this.lastLeakSfxAt ?? -Infinity) < LEAK_SFX_GAP_MS) continue;
          if (typeof this.getManifest()?.audio?.sfx?.battle?.leak !== 'string') continue;
          this.lastLeakSfxAt = now;
          this.battle('leak', { unitKey: 'leak' });
        } else if (kind === 'deploy') {
          const u = this.units.get(e[1]);
          if (!u || u.side === 'enemy') continue;
          const m = this.getManifest();
          const url = deploySfxUrl(m, u);
          // 行动出发 / 部署: the first operator of the battle says the battle-start line, the others their deploy line
          // (a knocked-out operator redeploying in the same battle is one of the others; a summon says nothing).
          // Kept ahead of the deploy-SFX guards below: the voice channel is independent of the unit sound's roll.
          if (unitSoundClass(u) === 'char') {
            if (!this.startVoiceDone) {
              this.startVoiceDone = true;
              if (!this.voice(u.voice, 'start', { voiceKey: u.voiceKey })) this.voice(u.voice, 'place', { unitKey: e[1], voiceKey: u.voiceKey });
            } else this.voice(u.voice, 'place', { unitKey: e[1], voiceKey: u.voiceKey });
          }
          const ue = unitSfx(m?.audio?.sfx, u.def, u.outfit);
          const bornLang = ue?.bornLangs ? ue.bornLangs[this._sfxVoiceLang(u.def, u.voiceKey)] : null;
          const playDefaultBorn = () => {
            if (!url) return;
            const own = url === ue?.born;
            const mix = own ? ue.mix?.born : null;
            if (!unitSoundPlays(mix, this.random())) return;
            const grp = this._unitUrlGroup(u.def, 'born', url, u.outfit);
            const pool = own ? this._unitRolePool(m, u, 'born', grp) : null;
            const bornSnap = own ? (pool?.id || ue?.pools?.born || `battle.ON_UNIT_BORN.${u.def}`) : null;
            this._playUnitUrl(
              url,
              own ? `${e[1]}:born` : 'deploy',
              own ? unitGain(UNIT_BASE_GAIN, mix) : 1,
              grp,
              bornSnap,
              { pool, pan: this._panOf(e[1]) },
            );
          };
          if (typeof bornLang?.url === 'string') {
            const poolId = bornLang.pool ?? ue?.pools?.born ?? null;
            const params = poolId ? m?.audio?.sfx?.pools?.[poolId] : null;
            const pool = params ? { ...params, id: poolId } : null;
            const playUrl = this._variant(bornLang.url, poolId);
            const group = pool?.group ?? ue?.groups?.born ?? null;
            this._play(playUrl, {
              volume: UNIT_BASE_GAIN,
              baseVolume: UNIT_BASE_GAIN,
              limited: true,
              unitKey: `${e[1]}:born`,
              pool,
              group,
              snapshotBank: poolId || `battle.ON_UNIT_BORN.${u.def}`,
              pan: this._panOf(e[1]),
              onMissing: url ? playDefaultBorn : null,
            });
          } else {
            playDefaultBorn();
          }
        } else if (kind === 'fx' && e[1] === 'note') {
          if (e[4] && typeof e[4] === 'object') this._noteSound(e[4], e[2], e[3]);
        } else if (kind === 'fx' && e[1] === 'fever') {
          if (e[4] && e[4].on) this.feverStart();
        } else if (kind === 'fx' && e[1] === 'buffLayers') {
          // (fork) a layer count that makes her attacks a skill's own (HELD_ATTACK_LAYERS); no sound of its own
          const ex = e[4];
          const u = ex && typeof ex === 'object' ? this.units.get(ex.id) : null;
          const idx = u ? HELD_ATTACK_LAYERS[u.def]?.[ex.skill] : undefined;
          if (u && Number.isInteger(idx)) u.heldAttack = Number(ex.n) > 0 ? idx : null;
        } else if (kind === 'fx' && e[1] === 'mode') {
          // (fork, enemy sound audit job 3) an enemy's attack mode (泥岩巨像's tiers): its next attacks play that mode's
          // own swing / impact (sfx.units[id].attacks[n]) when it has them, else the plain ones
          const ex = e[4];
          const u = ex && typeof ex === 'object' ? this.units.get(ex.id) : null;
          if (u?.side === 'enemy') {
            const n = Number(ex.n);
            u.heldAttack = Number.isInteger(n) && unitSfx(this.getManifest()?.audio?.sfx, u.def, null)?.attacks?.[String(n)] ? n : null;
          }
        } else if (kind === 'fx') {
          // an enemy's animation-event sound (manifest sfx.units[def].events, planned for the fork's enemies): 爱国者
          // kneels into his revive, rises from it, and his spear lands (FX_EVENT_SFX)
          const ex = e[4];
          // (fork, enemy sound leftovers job 2) an enemy skill impact this fx times (sfx.units[def].fxHits)
          this._enemyFxHit(e[1], ex, died, e[2], e[3]);
          // (fork, enemy sound leftovers job 1) an enemy's form from now on (its attack variant: unit())
          if (ex && typeof ex === 'object' && ex.id != null) this._noteForm(e[1], ex);
          const evName = ex && typeof ex === 'object' ? FX_EVENT_SFX[`${e[1]}:${ex.form ?? ''}`] ?? FX_EVENT_SFX[e[1]] : null;
          if (evName) {
            const uid = ex.id ?? ex.from;
            const u = uid != null ? this.units.get(ex.from ?? uid) : null;
            const url = u ? this.getManifest?.()?.audio?.sfx?.units?.[u.def]?.events?.[evName] : null;
            // only a planned event sound replaces the rest (Yuri's moments still play for an enemy without one)
            if (url) { this._playUnitUrl(url, `${ex.from ?? uid}:${evName}`, 0.8); continue; }
          }
          if (ex && typeof ex === 'object' && ex.id != null) this._fxSound(e[1], ex, e[2], e[3]);
          // a summon used up by its own effect (香槟炸弹 exploding: `consumed`): its impact sound now, no death sound
          if (!ex || typeof ex !== 'object' || !ex.consumed || ex.id == null) continue;
          const u = this.units.get(ex.id);
          if (!u || u.side === 'enemy') continue;
          this.consumed.add(ex.id);
          if (this.consumed.size > 200) this.consumed.delete(this.consumed.values().next().value);
          this.unit(u.def, 'hit', `${ex.id}:boom`, undefined, false, u.outfit);
        } else if (kind === 'bounty') {
          this.battle('killCoin', { unitKey: 'coin' });
        }
      }
    } catch (err) { this._warn('events', err); }
  }
}

/**
 * fx tuple → animation-event sound name (`kind:form`, or the kind alone): the revive's knock-out ('telegraph', form
 * 'reborn'), its end ('revive', form 'form2'), 爱国者's spear impact ('patriotSpear', anchored on him by `from`).
 */
const FX_EVENT_SFX = Object.freeze({ 'telegraph:reborn': 'reborn_1', 'revive:form2': 'reborn_3', patriotSpear: 'spear_1' });

let manifestGetter = () => null;
/** App-wide audio manager. */
export const audio = new AudioManager({ getManifest: () => manifestGetter() });

/**
 * Wire the singleton to the app (called once by main.js): manifest source, settings, store-driven BGM and room-ready SFX.
 * @param {{ getManifest: () => any, subscribe: (fn: (s:any, prev:any) => void) => () => void, getState: () => any,
 *   selectRoute: (s:any) => string, settings?: { bgm:number, sfx:number, voice:number, muted:boolean, voiceLang?:string, voiceOverrides?:Record<string,string>, voiceNative?:boolean },
 *   onFailed?: (url: string) => boolean }} deps  onFailed: a sound did not load (the cosmetic layers: see the header)
 */
export function installAudio(deps) {
  try {
    manifestGetter = typeof deps?.getManifest === 'function' ? deps.getManifest : manifestGetter;
    if (typeof deps?.onFailed === 'function') audio.onFailed = deps.onFailed;
    audio.install();
    if (deps?.settings) { audio.setVolumes(deps.settings); audio.setVoiceLang(deps.settings.voiceLang, deps.settings.voiceOverrides); audio.setVoiceNative(deps.settings.voiceNative); }
    if (typeof deps?.subscribe === 'function' && typeof deps?.getState === 'function') {
      const sync = (s) => {
        try {
          const pub = s.match?.public ?? null;
          if (deps.selectRoute(s) !== 'game') audio.stopBondCue();
          else if (![PHASE.COMBAT, PHASE.UNITE, PHASE.FINAL_ASSAULT, PHASE.HIDDEN_CORE].includes(pub?.phase)) {
            // A new prep gain can precede its m.public phase update. Cancel only the previous battle's cue.
            audio.stopBondCue('battle');
          }
          // 开战 BGM: the round's own track out of bgm.combatAlts (骑士之日 / 无畏者 are fixed per round, not drawn),
          // so every client of a room hears the same one, a mid-fight re-render (or a teammate view) never switches,
          // and the next round moves on by the table. 联防 shares its round ⇒ same key ⇒ the loop keeps playing.
          audio.playBgm(bgmKeyFor(deps.selectRoute(s), pub, combatTrackFor(pub?.round)));
        } catch { /* ignore */ }
      };
      sync(deps.getState());
      return deps.subscribe((s, prev) => {
        const room = s.room, prevRoom = prev?.room;
        // Every room member, including the sender and spectators, hears the same cue as g.infoReady after an accepted
        // ready action. [ASSUMED] Shared waiting-room feedback follows the player's 2026-10-25 report; no official
        // multiplayer recording was checked. Each accepted edge sounds without a cooldown; initial/resumed snapshots,
        // cancellations and AI additions stay silent.
        if (room !== prevRoom && room?.mode === 'coop' && prevRoom?.mode === 'coop' && room.code === prevRoom.code
          && !room.inMatch && !prevRoom.inMatch && s.connection?.status === 'online' && prev?.connection?.status === 'online'
          && !s.ui?.restoring && !prev?.ui?.restoring) {
          const before = new Map((Array.isArray(prevRoom.seats) ? prevRoom.seats : [])
            .filter((p) => p && !p.isBot).map((p) => [p.playerId, !!p.ready]));
          if ((Array.isArray(room.seats) ? room.seats : []).some((p) => p && !p.isBot && p.ready
            && before.has(p.playerId) && !before.get(p.playerId))) audio.sfx('ready');
        }
        if (s.match?.public?.phase !== prev?.match?.public?.phase || s.room !== prev?.room || s.session !== prev?.session
          || s.match?.public?.bossId !== prev?.match?.public?.bossId) sync(s);
      });
    }
  } catch (err) { console.warn('[audio] install failed', err); }
  return () => {};
}
