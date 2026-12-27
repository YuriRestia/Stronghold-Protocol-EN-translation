// Lobby screen, laid out like the event's entry (PR #643 split 6, PR #812): the official entry backdrop (assets
// `entry/entry_bkg_01` / `entry_bkg_02`, a plain dark field without the art pack; their position, size and opacity in
// css/screens/lobby.css are eyeballed from the event video [ASSUMED]), the emblem in radar rings and the title in the
// middle, the 成就统计 card, the 密钥加入 tile and 作战提示 at the left, the light S.W.E.E.P.报告 (screens/sweep.js: 盟约 /
// 策略 / 敌方资料 and the enemy codex) and 干员调配 plates at the right, and the two entries at the bottom right:
//   - 独立模拟 → 选择模拟协议 (ProtocolSelect): the difficulty (标准/险境/绝境/终极) cards beside its official picture
//     (`modeChoice/*_rhodes_island`), then 开始独立模拟.
//   - 同盟模拟 (or 密钥加入) → 选择同盟方式 (AllianceSelect), as in the event's 联合模拟 (research 06 §3.2): 创建同盟 creates
//     the room at once — at the remembered difficulty (`sp.pref.lobby.difficulty`, 标准 at first), which the host changes
//     in the room (screens/room.js: the difficulty pill opens this module's ProtocolSelect with 确认; the maintainer's
//     decision of 2026-10-21 — the event's own 选择模拟协议 before a co-op room belongs to 搜寻队友 (finding
//     teammates), which the remake dropped) — or join one with a 同盟密钥 (recent codes remembered) as a player
//     (加入同盟) or in one of its MAX_SPECTATORS spectator seats (观战: room.spectate, also while its match runs;
//     community report #26, a remake feature — the official room has none). The key field is the project's TextField (IME-safe Enter, the normalised
//     key written back, no length cap before normalizeCode: a long pasted invite link must reach it whole).
// The 成就统计 card is the lobby's statistics entry (the maintainer's decision of 2026-10-21: the top bar's 统计数据 chip
// is gone): it opens the 成就统计 window (screens/stats.js AchievementDialog), whose 查看完整统计 opens 统计数据. The
// 密钥加入 tile is a remake shortcut to 选择同盟方式 [ASSUMED: the event's hub has no such tile].
// Both dialogs are the project's Modal (focus trap, Esc, focus restored) styled to fill the screen. The top bar shows
// connection status + ping, and 大厅背景与音乐 (ui/lobbyMedia.js, PR #643 split 8): a lobby scene, the player's own
// picture / video over the official backdrop and own lobby music, kept in this browser only.
// (fork) A third entry, 单人匹配 (ui/soloQueue.js, DESIGN §90), opens 选择模拟协议 at the co-op difficulties and joins the
// queue (default version only: the server seats it in a 第二期下半 room); while queued the entries give way to the queue
// panel and the 密钥加入 tile is off. The left column also shows the update announcement until dismissed (UpdateNews),
// the top bar the online count (OnlinePill) and the Discord link.
//
// Difficulty descriptions come from data/config.json `modes[modeId]` when present, else from the
// official act2autochess `modeDataDict` texts embedded below (desc + effectDescList), so the
// screen is complete before data is generated. Rounds: solo 标准 = 9, everything else 14 (+R15
// hidden core on 险境+), per research 00-INDEX §2. Battlefield pool (`modes[].stages`): 标准 always
// plays 战场#01, 险境 draws one of 8, 绝境 / 终极 one of 7 (m01 excluded).
// Official versions (DESIGN §35.23, M1; versions.js): with welcome.versions the top bar shows the version chip (ui/
// versionPicker.js VersionSwitch — this browser's choice, its data loaded and checked by content.js), the title names a
// version other than 第二期下半, 选择模拟协议 offers the difficulties of the version shown (its config's modes: 第一期 and
// 第二期上半 have no 终极; the remembered difficulty, when it is not offered, shows as the server's fallback — the highest
// offered below it — and stays remembered until the player picks one; the cards wait while the version loads), 创建同盟 /
// 独立模拟 create the room in that version (room.create `version`), and the 成就统计 card counts the records of its season.
// Texts go through t() (docs/I18N.md); the module-level tables hold msgids (N_) translated where they are shown, the
// config.json mode texts come localized from data.js.

import { TestMark } from '../ui/testConsole.js';
import { ResumeMatchButton } from '../ui/resumeMatch.js';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from '../../vendor/hooks.module.js';
import { DIFFICULTIES, DIFFICULTY_NAMES, DIFFICULTY_COLORS, ROOM_CODE_LEN, MAX_SEATS, MAX_SPECTATORS, modeIdFor, ERR } from '../../../shared/constants.js';
import { html, confirmDialog, AvatarFrame, Button, Icon, MicroLabel, Modal, Spinner, DifficultyIcon, TextField } from '../ui/components.js';
import { useAvatarArt } from '../ui/avatars.js';
import { AvatarPicker, useAvatarPickerReady } from '../ui/avatarPicker.js';
import { Sprite, Img } from '../ui/gameComponents.js';
import { uiUrl } from '../ui/assetUrls.js';
import { peekStatsRecords, trophyMedalOf, aggregateStats, recordsOfSeason } from '../ui/stats.js';
import { levelProgress, levelOf } from './settle.js';
import { OwnBackdrop, LobbyScene, LobbyMediaButton } from '../ui/lobbyMedia.js';
import { toast, toastError } from '../ui/toasts.js';
import { GuideButton, openGuide } from '../ui/guide.js';
import { RadarScene, CreateArt, JoinArt } from '../ui/allyArt.js';
import { ProtocolScene } from '../ui/protocolScene.js';
import { AchievementDialog, useStatsOpen } from './stats.js';
import { SweepReport } from './sweep.js';
import { Emblem } from './title.js';
import { AllianceBackdrop, useLobbyArt } from '../ui/allianceScene.js';
import { SettingsButton } from '../ui/settings.js';
import { PwaInstallButton, detectFeatures, useMediaQuery, SHORT_SCREEN_QUERY } from '../ui/device.js';
import { LoadoutButton } from './loadout.js';
import { net, identity, regions } from '../net.js';
import { store, useStore, shallowEqual, loadPref, savePref } from '../store.js';
import { data, getConfig, getMode, getStage, useData } from '../data.js';
import { t, tc, N_ } from '../../../shared/i18n.js';
import { scriptOf } from '../../../shared/i18nPacks.js';
import { DiscordButton } from '../ui/discord.js';
import { UpdateNews } from '../ui/matchSearch.js';
import { ModsPrefButton, OpenKindDialog, useAllowMods } from '../ui/modsPref.js';
import { OnlinePill } from '../ui/presence.js';
import { QueuePanel, useSoloQueue } from '../ui/soloQueue.js';
import { DifficultyDetailsButton } from '../ui/difficultyDetails.js';
import { NoticesButton } from '../ui/notices.js';
import { VersionSwitch } from '../ui/versionPicker.js';
import { RoomBrowser, askRoomPassword, PrivacyFields, StrategySwitch } from '../ui/largeRooms.js';
import { PublicLobbiesPanel, PublicLobbiesDialog, usePublicLobbies } from '../ui/publicLobbies.js';
import { ROOM_PASSWORD_RE } from '../../../shared/largeRoom.js';
import { RegionPing } from '../ui/regionPicker.js';
import { contentSet, retryContentSet } from '../content.js';
import { ChallengesPlate } from '../ui/challenges.js';
import { ChallengeEditorPlate, ChallengeEditorModal } from '../ui/challengeEditor.js';
import { DEFAULT_VERSION, lobbyVersion, offeredDifficulties, fallbackDifficulty, seasonOf, soloTimedOf, soloTimeMsgid, versionLabel } from '../versions.js';

/** Official mode texts (activity_table act2autochess.modeDataDict), fallback when config.json is absent. */
export const MODE_TEXT = {
  single: {
    FUNNY: { code: 'AC-1', desc: N_('时长较短的模拟训练'), effects: [N_('可以快速完成作战'), N_('常规奖励')] },
    NORMAL: { code: 'AC-2', desc: N_('敌方攻击强度较高的模拟训练'), effects: [N_('可使用盟约数增加'), N_('大幅增加奖励')] },
    HARD: { code: 'AC-3', desc: N_('敌方攻击强度极高的模拟训练'), effects: [N_('作战环境困难'), N_('出现更加危险的敌人')] },
    ABYSS: { code: 'AC-4', desc: N_('敌方攻击强度到达极限的模拟训练'), effects: [N_('作战环境无比困难'), N_('出现极度危险的敌人')] },
  },
  multi: {
    FUNNY: { code: 'AC-1', desc: N_('敌方攻击强度较低的模拟训练'), effects: [N_('作战环境较为温和'), N_('常规奖励')] },
    NORMAL: { code: 'AC-2', desc: N_('敌方攻击强度较高的模拟训练'), effects: [N_('可使用盟约数增加'), N_('大幅增加奖励')] },
    HARD: { code: 'AC-3', desc: N_('敌方攻击强度极高的模拟训练'), effects: [N_('作战环境困难'), N_('出现更加危险的敌人')] },
    ABYSS: { code: 'AC-4', desc: N_('敌方攻击强度到达极限的模拟训练'), effects: [N_('作战环境无比困难'), N_('出现极度危险的敌人')] },
  },
};

/** Battlefield pool per difficulty when config.json is absent (the modes' `stages` lists; same for solo and co-op). */
export const STAGE_POOL = { FUNNY: ['act1autochess_m01'], NORMAL: 8, HARD: 7, ABYSS: 7 };

/**
 * Display name of a stage: stages.json when it is loaded, else derived from the id (act1 m0N → 战场#0N, act2 m0N → 战场#0(N+4)).
 * From the data name only its 战场#NN part (with a (上半) / (下半) mark) — 'Battlefield #NN (First Half)' in English.
 * @param {string} id e.g. 'act1autochess_m01'
 */
export function stageLabel(id) {
  const rec = getStage(id);
  if (rec && typeof rec.name === 'string' && rec.name) {
    const m = rec.name.match(/^(.*?#\d+(?:\s*[(（][^)）]*[)）])?)/);
    return m ? m[1] : rec.name.split(/\s+/)[0];
  }
  const m = String(id || '').match(/^act(\d)autochess_m(\d+)$/);
  return m ? t('战场#{no}', { no: String(Number(m[2]) + (m[1] === '2' ? 4 : 0)).padStart(2, '0') }) : '';
}

/**
 * The battlefield note of a difficulty (official wording): a single-stage pool is fixed ("战场固定为 战场#01"), a larger
 * one is drawn at random ("战场随机（共8张）").
 * @param {string[] | number | null | undefined} stages the mode's `stages` list (or a count)
 * @returns {string} '' when unknown
 */
export function stageNote(stages) {
  if (Array.isArray(stages)) {
    const ids = stages.filter((s) => typeof s === 'string' && s);
    if (ids.length === 1) { const name = stageLabel(ids[0]); return name ? t('战场固定为 {name}', { name }) : t('战场固定'); }
    return ids.length > 1 ? t('战场随机（共{n}张）', { n: ids.length }) : '';
  }
  return Number.isInteger(stages) && stages > 1 ? t('战场随机（共{stages}张）', { stages }) : '';
}

const MODE_CARDS = [
  {
    id: 'solo', name: N_('独立模拟'), en: 'SOLO SIMULATION', icon: 'user',
    desc: N_('独自调配资金与干员，以自己的节奏完成整场模拟。'),
    points: [N_('1 名博士'), N_('休整期与机变阶段不限时')],
  },
  {
    id: 'coop', name: N_('同盟模拟'), en: 'ALLIANCE SIMULATION', icon: 'users',
    desc: N_('与至多 {n} 名博士组成同盟，共享干员池，联防协作抵御敌潮。'), params: { n: MAX_SEATS - 1 },
    points: [N_('1–{n} 名博士 · 可由 AI 队友补位'), N_('可搜寻队友补满空位'), N_('联防阶段 · 最终攻势合并生命值')], pointParams: { n: MAX_SEATS },
    // the hub's line above the entry on a short screen, where the whole line is wider than the entry (§35.51)
    pointShort: N_('1–{n} 名博士'),
  },
  // (fork) 单人匹配 (ui/soloQueue.js)
  {
    // en: "Solo Matchmaking"
    id: 'match', name: N_('单人匹配'), en: 'SOLO MATCHMAKING', icon: 'search',
    // en: "Join automatically when a room is found."
    desc: N_('自动加入找到的房间。'),
    points: [
      N_('{n} 名博士 · 自动组队'), // en: "{n} Doctors · matched automatically"
      N_('2 分钟内未能找到博士时，可选择改为与 AI 队友模拟'), // en: "If no Doctors can be found within 2 minutes, you can choose to play with AI Teammates instead"
    ],
    pointParams: { n: MAX_SEATS },
  },
  // (fork) 大同盟 (Grand Alliance, ui/largeRooms.js, shared/largeRoom.js): opens the room browser; only when the server allows
  // these rooms. Team Simulation (选择同盟方式) keeps its Grand Alliance card too.
  {
    // en: "Grand Alliance"
    id: 'grand', name: N_('大同盟'), en: 'GRAND ALLIANCE', icon: 'users',
    // en: "Up to 8 Doctors in two squads, fighting over one shared operator pool, then one shared Enemy Leader together."
    desc: N_('最多 8 名博士分为两个小队，争夺同一个干员池，最终一起对抗同一个敌方领袖。'),
    points: [N_('最多 8 名博士 · 两个小队'), N_('仅限真人 · 房间可设为私密')], // en: "Up to 8 Doctors · two squads", "Humans only · rooms can be private"
    pointShort: N_('最多 8 名博士'), // en: "Up to 8 Doctors"
  },
];

/**
 * Text for a difficulty card, preferring data/config.json.
 * @param {'solo'|'coop'} roomMode
 * @param {string} difficulty
 * @returns {{ code: string, desc: string, effects: string[], rounds: number, hidden: boolean, stageNote: string }}
 */
export function difficultyInfo(roomMode, difficulty) {
  const fallback = MODE_TEXT[roomMode === 'solo' ? 'single' : 'multi'][difficulty] || { code: '', desc: '', effects: [] };
  // modeIdFor() lower-cases the difficulty: never call it with a value the server did not validate.
  const m = DIFFICULTIES.includes(difficulty) ? getMode(modeIdFor(roomMode, difficulty)) : null;
  const effects = Array.isArray(m?.effectDescList)
    ? m.effectDescList.map((e) => String(e).replace(/^[·•・･\s]+/, '')).filter(Boolean)
    : fallback.effects.map((e) => t(e));
  const rounds = Number.isFinite(m?.lastRound) ? m.lastRound : roomMode === 'solo' && difficulty === 'FUNNY' ? 9 : 14;
  return {
    code: typeof m?.code === 'string' ? m.code : fallback.code,
    desc: typeof m?.desc === 'string' ? m.desc : t(fallback.desc),
    effects,
    rounds,
    hidden: difficulty !== 'FUNNY',
    stageNote: stageNote(Array.isArray(m?.stages) && m.stages.length ? m.stages : STAGE_POOL[difficulty]),
  };
}

const CODE_RE = new RegExp(`^[A-Z0-9]{${ROOM_CODE_LEN}}$`);
/**
 * Normalise user input into a room code: accepts a pasted invite link (`…?room=ABCD`), keeps
 * upper-cased alphanumerics and clamps to the code length.
 * @param {string} v
 * @returns {string}
 */
export function normalizeCode(v) {
  let s = String(v ?? '');
  const m = s.match(/[?&]room=([A-Za-z0-9]+)/);
  if (m) s = m[1];
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, ROOM_CODE_LEN);
}

/**
 * A handler that Preact binds as `onClick=${fn}` receives the click EVENT as its first argument, and a default
 * parameter only applies to `undefined` — so `fn(c = code)` would normalise the event target into a nonsense code
 * (`String(el)` → `"[object HTMLElement]"` → "OBJE"). Only a string is ever a code; anything else falls back to the
 * input field. Returns null when neither yields a well-formed code.
 * @param {unknown} arg the argument a handler was called with
 * @param {string} field the current input-field value
 * @returns {string|null}
 */
export function codeArg(arg, field) {
  const k = normalizeCode(typeof arg === 'string' ? arg : field);
  return CODE_RE.test(k) ? k : null;
}

/**
 * Room code from a deep link query string (`?room=CODE`), or null when absent/malformed.
 * Accepts ROOM_CODE_LEN..ROOM_CODE_LEN+2 alphanumerics (the protocol's join limit).
 * @param {string} search e.g. location.search
 * @returns {string|null}
 */
export function parseRoomParam(search) {
  try {
    const raw = new URLSearchParams(search || '').get('room');
    if (!raw) return null;
    const code = raw.trim().toUpperCase();
    if (!/^[A-Z0-9]+$/.test(code)) return null;
    return code.length >= ROOM_CODE_LEN && code.length <= ROOM_CODE_LEN + 2 ? code : null;
  } catch {
    return null;
  }
}

/** Recently joined/created co-op room codes (most recent first). */
export function recentRooms() {
  const list = loadPref('recentRooms', []);
  return Array.isArray(list) ? list.filter((c) => typeof c === 'string' && CODE_RE.test(c)).slice(0, 4) : [];
}

/** @param {string} code */
export function rememberRoom(code, test = false) {
  if (!CODE_RE.test(code)) return;
  const recent = [code, ...recentRooms().filter((c) => c !== code)].slice(0, 4);
  const marks = loadPref('recentTestRooms', []);
  savePref('recentTestRooms', recent.filter(c => c === code ? test : Array.isArray(marks) && marks.includes(c)));
  savePref('recentRooms', recent);
}

/**
 * (fork) A join or watch that a locked Grand Alliance room refuses (ROOM_LOCKED, shared/largeRoom.js) asks for its password
 * and tries again until it is right or the player cancels (then undefined).
 */
async function joinUnlocked(type, fields) {
  try { return await regions.join(type, fields); } catch (err) {
    if (err?.code !== ERR.ROOM_LOCKED) throw err;
    for (let retry = fields.password != null; ; retry = true) { // loop-cap: the player cancels; the server rate-limits wrong passwords
      const password = await askRoomPassword(fields.code, retry);
      if (!password) return undefined;
      try { return await regions.join(type, { ...fields, password }); } catch (e) { if (e?.code !== ERR.ROOM_LOCKED) throw e; }
    }
  }
}

export async function joinKnown(type, key) {
  // (fork) the key names its server (public/js/regions.js): one server without regions, exactly net.request
  try { return await joinUnlocked(type, { code: key }); } catch (err) {
    if (err?.code !== ERR.TEST_CONFIRM) throw err;
    const text = type === 'room.spectate'
      ? t('这是测试房间，不计入任何记录。确认观战？')
      : t('这是测试房间，不计入任何记录。确认加入？');
    if (await confirmDialog({ title: t('测试'), text })) {
      return joinUnlocked(type, { code: key, testAck: true });
    }
  }
}

const FALLBACK_TIPS = [
  N_('联合模拟在选择策略时可以进行一次跳过'),
  N_('调度中心即使冻结，依然可以主动刷新'),
  N_('两件同名装备可以合成一件更强力的装备'),
  N_('只有达成完美作战的队友可以进行联防'),
];
const TIP_ROTATE_MS = 5000; // matchingTipRotateInterval
/** (fork) 观战 refused RATE (the heavy-message budget, server/net.js): tried again after this pause, at most this often. */
const SPECTATE_RETRY_MS = 1200;
const SPECTATE_RATE_TRIES = 2;

/** Rotating tactical tips (config.json `tips`, weighted list of { tip, weight }). */
function TipsPanel() {
  const cfg = getConfig();
  const fallback = FALLBACK_TIPS.map((x) => t(x));
  const tips = Array.isArray(cfg?.tips)
    ? cfg.tips.map((x) => (typeof x === 'string' ? x : x?.tip)).filter((x) => typeof x === 'string' && x)
    : fallback;
  const list = tips.length ? tips : fallback;
  const [idx, setIdx] = useState(() => Math.floor(Math.random() * list.length));
  useEffect(() => {
    const id = setInterval(() => setIdx((i) => i + 1), TIP_ROTATE_MS);
    return () => clearInterval(id);
  }, []);
  const i = ((idx % list.length) + list.length) % list.length;
  return html`<div class="tips brackets">
    <div class="tips__head">
      <${Icon} name="info" />
      <span>${t('作战提示')}</span>
      <span class="tips__sub"><${MicroLabel}>TACTICAL TIPS<//></span>
      <span class="tips__pager">
        <span class="tips__idx num">${String(i + 1).padStart(2, '0')}<span class="t-dim">/${String(list.length).padStart(2, '0')}</span></span>
        <button type="button" class="tips__nav" onClick=${() => setIdx(i - 1 + list.length)} aria-label=${t('上一条')}><${Icon} name="chevronLeft" /></button>
        <button type="button" class="tips__nav" onClick=${() => setIdx(i + 1)} aria-label=${t('下一条')}><${Icon} name="chevronRight" /></button>
      </span>
    </div>
    <div class="tips__stack">
      ${list.map((tip, j) => (j === i
        ? html`<p key=${`on-${i}`} class="tips__text">${tip}</p>`
        : html`<p key=${String(j)} class="tips__text is-ghost" aria-hidden="true">${tip}</p>`))}
    </div>
  </div>`;
}

/** The hand-drawn ring of the 已选定 stamp (two loose strokes). */
function StampRing() {
  return html`<svg class="pcard__ring" viewBox="0 0 120 100" aria-hidden="true" focusable="false">
    <path pathLength="1" d="M18 62C6 34 34 8 70 10c34 2 48 30 38 54-10 24-46 32-72 22C20 80 10 66 16 50" />
    <path pathLength="1" d="M30 20c22-14 62-12 78 10 12 18 4 44-16 54" />
  </svg>`;
}

/** A difficulty's rounds (+ 隐秘核心) and battlefields: on its card's meta line, and in the brief when the cards show only their names. */
function DifficultyRounds({ info }) {
  return [
    html`<span key="r"><b class="num">${info.rounds}</b> ${tc('rounds', '回合')}${info.hidden ? html` ${t('+ 隐秘核心')}` : null}</span>`,
    info.stageNote ? html`<span key="s" class="pcard__stage"><${Icon} name="rook" />${info.stageNote}</span>` : null,
  ];
}

/**
 * One difficulty of 选择模拟协议: name, text, effects, then code / rounds / 隐秘核心 / battlefields; the selected one slides
 * out with a glow in the difficulty's colour and the 已选定 stamp. `disabled`: shown, not chosen (a room's other doctors).
 */
function DifficultyCard({ roomMode, difficulty, selected, onSelect, disabled = false }) {
  const info = difficultyInfo(roomMode, difficulty);
  return html`<button type="button" class=${`pcard diff-card${selected ? ' is-on is-selected' : ''}`} style=${`--d-color:${DIFFICULTY_COLORS[difficulty]}`}
      disabled=${disabled} onClick=${() => onSelect(difficulty)} aria-pressed=${selected ? 'true' : 'false'}>
    <span class="pcard__glow" aria-hidden="true"></span>
    <span class="pcard__head">
      <${DifficultyIcon} difficulty=${difficulty} class="pcard__glyph" />
      <span class="pcard__name">${t(DIFFICULTY_NAMES[difficulty])}</span>
    </span>
    <span class="pcard__desc">${info.desc}</span>
    <span class="pcard__effects">${info.effects.map((e) => html`<span key=${e}>${e}</span>`)}</span>
    <span class="pcard__meta">
      ${info.code ? html`<span class="num">${info.code}</span>` : null}
      <${DifficultyRounds} info=${info} />
    </span>
    <span class="pcard__stamp" aria-hidden="true"><${StampRing} /><span class="pcard__tick"><${Icon} name="check" /></span><span class="pcard__ok">${t('已选定')}</span></span>
  </button>`;
}

/**
 * How much 选择模拟协议's cards show on a screen taller than 520 px (§35.18's leftover there: at 大 / 特大, in a small
 * window or a long language the four cards ran under 开始独立模拟, 终极模拟 out of view, even at 小 in 16:9 by a few px):
 * the first level at which they fit their column — 'full' (the name, the description, the effects, the rounds), 'brief'
 * (the description only in the brief at the left, where the chosen difficulty's already is), 'names' (a line each, as on
 * a phone; the brief adds the chosen difficulty's effects and rounds). A list that still does not fit scrolls.
 * `overflows(level)` lays the cards out at that level and says whether they spill. [ASSUMED] the levels and their order
 */
export const CARD_FIT_LEVELS = ['full', 'brief', 'names'];
export function pickCardFit(overflows) {
  return CARD_FIT_LEVELS.find((level) => !overflows(level)) || CARD_FIT_LEVELS[CARD_FIT_LEVELS.length - 1];
}

/**
 * Sets 选择模拟协议's `data-fit` (pickCardFit; css/screens/lobby.css) before the screen paints: at every render (a new
 * difficulty, language or label), when the list's box changes (the window, 文字大小 through the header and the button) and
 * whenever a font finishes loading (a web font that arrives late — after a resize, say — makes the lines taller). A level
 * only changes what the cards show, never the list's box, so measuring cannot loop. (fork) Nor its width: only 'names'
 * may scroll (css/screens/lobby.css), so 'full' and 'brief' are measured at the same width whatever shows now, and the
 * observer watches the border box, which a scrollbar coming or going leaves alone. Before, a 'full' that overflowed by
 * under the 1 px allowance kept a scrollbar, the narrower list measured differently, and the cards flipped between
 * 'full' and 'brief' every few frames (a player's report, 2026-11-12).
 */
function ProtoFit() {
  const ref = useRef(null);
  const fit = () => {
    const body = ref.current?.closest('.proto__body');
    const list = body?.querySelector('.proto-list');
    if (!list) return;
    body.dataset.fit = pickCardFit((level) => { body.dataset.fit = level; return list.scrollHeight > list.clientHeight + 1; });
  };
  useLayoutEffect(fit);
  useLayoutEffect(() => {
    const list = ref.current?.closest('.proto__body')?.querySelector('.proto-list');
    if (!list) return undefined;
    let live = true;
    const refit = () => { if (live) fit(); };
    // (fork) the observer's refit waits for the next frame (as ui/bondStrip.js does), so a box that changes during a refit
    // is measured there, not reported as "ResizeObserver loop completed with undelivered notifications"
    let frame = null;
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => { frame = null; refit(); });
    }) : null;
    ro?.observe(list, { box: 'border-box' });
    const fonts = document.fonts;
    fonts?.ready?.then(refit);
    fonts?.addEventListener?.('loadingdone', refit);
    return () => {
      live = false; ro?.disconnect(); if (frame !== null) cancelAnimationFrame(frame);
      fonts?.removeEventListener?.('loadingdone', refit);
    };
  }, []);
  return html`<i ref=${ref} class="proto__fit" hidden></i>`;
}

/**
 * One of the two entries at the bottom right of the hub (独立模拟 / 同盟模拟), with its line above it: opens its dialog.
 * `timePoint` (the solo card only): the version's time rule after 「1 名博士」. Absent, the markup is today's — the
 * co-op card's long/short pair, or the solo card's single line. `timeShort` replaces the phone line; absent, the phone
 * keeps points[0] (「1 名博士」).
 */
export function HubEntry({ card, onOpen, timePoint = null, timeShort = null }) {
  // (fork) the description above the card, as wide as the card: who plays on its first line, the rest on its own lines
  // under it (each pack writes the point as 「who · rest」). A short screen shows only the first line
  const point = t(card.points[0], card.pointParams);
  const [who, ...rest] = (timePoint ? `${point} · ${t(timePoint)}` : point).split(' · ');
  const short = timeShort ? t(timeShort) : card.pointShort ? t(card.pointShort, card.pointParams) : who;
  return html`<div class="hub-entry-wrap">
    <div class="hub-entry__group">
      <span class="hub-entry__who"><${Icon} name=${card.icon} /><span class="hub-entry__long">${who}</span><span class="hub-entry__short">${short}</span></span>
      ${rest.length ? html`<span class="hub-entry__more">${rest.join(' · ')}</span>` : null}
    </div>
    <button type="button" class=${`mode-card hub-entry hub-entry--${card.id}`} data-mode=${card.id} onClick=${() => onOpen(card.id)}
        title=${t(card.desc, card.params)}>
      <span class="hub-entry__icon" aria-hidden="true"><${Icon} name=${card.icon} /></span>
      <span class="hub-entry__en">${card.en}</span>
      <span class="hub-entry__name">${t(card.name)}</span>
      <span class="hub-entry__corner" aria-hidden="true"></span>
    </button>
  </div>`;
}

/**
 * The hub's top-left 成就统计 card (#643's, from the event video) — the lobby's statistics entry: a dusk scene with the
 * emblem, the trophy medal and count, and the label strip with the LV, all from this browser's records (ui/stats.js
 * peekStatsRecords, read only; no account). The LV is counted as the settlement counts it (screens/settle.js
 * levelProgress), the trophies as the window it opens counts them (ui/stats.js aggregateStats, the same number as its
 * 获得奖杯 and 统计数据's). Read again whenever 统计数据 closes (an import or 清空 there changes them). Opens the 成就统计
 * window (screens/stats.js AchievementDialog; its 查看完整统计 opens 统计数据).
 */
function AchievementCard({ onOpen }) {
  useData('config'); useData('assets');
  const cfg = data.get('config');
  const statsOpen = useStatsOpen();
  // the LV of the season shown (DESIGN §35.23: 第一期's records count toward 第一期's levels)
  const season = useStore((s) => seasonOf(lobbyVersion(s)));
  const { prog, trophies } = useMemo(() => {
    const records = recordsOfSeason(peekStatsRecords(), season);
    return { prog: levelProgress(records, { counted: false, rewards: cfg?.rewards }), trophies: aggregateStats(records).trophies };
  }, [cfg, statsOpen, season]);
  const lv = levelOf(prog.before, cfg?.rewards?.milestones);
  const medal = trophyMedalOf(trophies, cfg?.trophies?.medals);
  return html`<button type="button" class="hub-ach" onClick=${onOpen} title=${t('成就统计（本机记录）')}>
    <span class="hub-ach__scene" aria-hidden="true">
      <svg class="hub-ach__land" viewBox="0 0 320 110" preserveAspectRatio="none">
        <defs><linearGradient id="hubAchSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#2a2114" /><stop offset=".5" stop-color="#b8741c" /><stop offset="1" stop-color="#f0a636" /></linearGradient></defs>
        <rect width="320" height="110" fill="url(#hubAchSky)" />
        <path d="M0 110V80l28-12 22 9 34-27 27 18 30-13 41 23 27-11 31 17 33-21 47 25V110z" fill="#3a2a16" />
        <path d="M0 110V94l46-11 41 8 50-15 44 13 50-9 40 11 49-7V110z" fill="#18120b" />
        <path d="M262 110V70M262 80l-9-8M262 76l8-7M262 86l10-6" stroke="#18120b" stroke-width="2.5" fill="none" />
      </svg>
      <span class="hub-ach__mark"><${Emblem} /></span>
      <span class="hub-ach__rank">
        <${Img} src=${medal ? uiUrl(data.get('assets'), `medalIcon/${medal.iconId}`) : null} class="hub-ach__medal" fallback=${html`<${Icon} name="rook" />`} />
        <small><${Icon} name="crown" /><b class="num">${trophies}</b></small>
      </span>
    </span>
    <span class="hub-ach__label">
      <${AchBadge} class="hub-ach__badge" />
      <span>${t('成就统计')}</span><b class="hub-ach__lv num">LV.${lv.lv}</b>
    </span>
  </button>`;
}

/** The 成就统计 label's badge (original drawing). */
function AchBadge({ class: cls }) {
  return html`<svg class=${cls} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 3h14v12l-7 6-7-6zm4 5v2h2V8zm4 0v2h2V8zm-4.5 4.2a4.5 4.5 0 0 0 7 0l-1.3-1a3 3 0 0 1-4.4 0z" fill-rule="evenodd" /></svg>`;
}

/**
 * 成就统计 on short screens (≤ 520 px tall, a phone in landscape), where the left column with the card gives way: a plate
 * under S.W.E.E.P. and 干员调配 that opens the same window, so the lobby keeps its statistics entry there too [ASSUMED: a
 * remake layout for small screens; css/screens/lobby.css shows it only then].
 */
function AchievementPlate({ onOpen }) {
  return html`<button type="button" class="hub-plate hub-plate--ach" onClick=${onOpen} title=${t('成就统计（本机记录）')}>
    <span class="hub-plate__glyph"><${AchBadge} /></span>
    <span class="hub-plate__label">${t('成就统计')}</span>
  </button>`;
}

/** A tile of the hub's left column (密钥加入). */
function HubTile({ icon, label, en, onClick, class: cls = '', disabled = false }) {
  return html`<button type="button" class=${`hub-tile ${cls}`} disabled=${disabled} onClick=${onClick}>
    <span class="hub-tile__icon" aria-hidden="true"><${Icon} name=${icon} /></span>
    <span class="hub-tile__text"><span class="hub-tile__label">${label}</span><span class="hub-tile__en">${en}</span></span>
  </button>`;
}

/** Crossed blades in a hexagon: the S.W.E.E.P. plate's glyph (original drawing). */
function SweepGlyph() {
  return html`<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false">
    <path d="M16 2.5 27.7 9.2v13.6L16 29.5 4.3 22.8V9.2z" fill="none" stroke="currentColor" stroke-width="1.5" />
    <path d="M9 9l12.5 12.5M23 9 10.5 21.5" stroke="currentColor" stroke-width="2.2" />
    <path d="M19.2 23.8l4.6-4.6M8.2 19.2l4.6 4.6M21.6 21.6l2.2 2.2M10.4 21.6l-2.2 2.2" stroke="currentColor" stroke-width="1.8" />
  </svg>`;
}

/** S.W.E.E.P.报告: a light plate with bracket marks; opens the report (screens/sweep.js). */
function SweepPlate({ onClick }) {
  return html`<button type="button" class="hub-plate hub-plate--sweep lobby-sweep" onClick=${onClick} title=${t('S.W.E.E.P.报告：盟约、策略与敌方资料')}>
    <span class="hub-plate__glyph"><${SweepGlyph} /></span>
    <span class="hub-plate__label">${t('S.W.E.E.P.报告')}</span>
    <span class="hub-plate__tag">REPORT</span>
  </button>`;
}

/**
 * The event's lobby backdrop: its night map giving way to the dusk dunes on a 20 s cycle, as the recording of the
 * official event shows it (ui/allianceScene.js; still under reduced motion). Until those sprites have loaded — a
 * listed URL whose file fails never counts — the entry's glow (`entry/entry_bkg_01`) and Rhodes Island hologram
 * (`entry/entry_bkg_02`) over a dark field with a faint grid; without the art pack only the field and the grid.
 */
function HubBackdrop() {
  const alliance = useLobbyArt();
  return html`<div class="hub-bg" aria-hidden="true">
    ${alliance ? html`<${AllianceBackdrop} />` : html`
    <${Sprite} k="entry/entry_bkg_01" class="hub-bg__glow" />
    <${Sprite} k="entry/entry_bkg_02" class="hub-bg__ship" />
    <span class="hub-bg__grid"></span>`}
    <${LobbyScene} />
    <${OwnBackdrop} />
  </div>`;
}

/** The radar rings behind the emblem (original drawing; the sweep stops under 减少动态效果). */
function HubRadar() {
  return html`<div class="hub-radar" aria-hidden="true">
    <svg viewBox="-240 -240 480 480">
      <circle r="92" /><circle r="152" /><circle class="hub-radar__ticks" r="214" />
      <path d="M-236 0H-176M176 0H236M0 -236V-176M0 176V236" />
    </svg>
    <i class="hub-radar__sweep"></i>
  </div>`;
}

/** The emblem (official `entry/season_logo`, the title's dot emblem without the art pack) in its radar, and the title. */
/**
 * (fork) The lobby's profile chip (topbar): one's own profile icon (ui/avatars.js) and Doctor name; a tap opens the icon
 * picker (ui/avatarPicker.js). Without the icon art on this server it shows the letter and opens nothing.
 */
function ProfileChip() {
  const me = useStore((s) => s.me, shallowEqual);
  const src = useAvatarArt({ playerId: me?.playerId, avatar: null }, true);
  const ready = useAvatarPickerReady();
  const [open, setOpen] = useState(false);
  const label = t('更换头像'); // en: "Change profile icon"
  return html`<button type="button" class="avedit lobby-me" data-testid="lobby-profile" disabled=${!ready}
      title=${ready ? label : me?.name || ''} aria-label=${label} onClick=${() => setOpen(true)}>
    <span class="lobby-me__face"><${AvatarFrame} size="sm" name=${me?.name || ''} src=${src} self=${false} />
      ${ready ? html`<span class="avedit__pen" aria-hidden="true"><${Icon} name="edit" /></span>` : null}</span>
    <span class="lobby-me__name">${me?.name || t('博士')}</span>
  </button>
  ${open ? html`<${AvatarPicker} onClose=${() => setOpen(false)} />` : null}`;
}

function HubTitle() {
  // a title in an alphabetic script (English …) is set like the title screen's: no wordmark above it, ": " between
  const alphabetic = scriptOf(t('卫戍协议')) === 'alphabetic';
  // another official version (DESIGN §35.23): its name under the title
  const version = useStore(lobbyVersion);
  return html`<div class="hub-center">
    <div class="hub-center__mark"><${HubRadar} /><${Sprite} k="entry/season_logo" class="hub-center__logo" fallback=${html`<${Emblem} />`} /></div>
    ${alphabetic ? null : html`<div class="hub-center__en">STRONGHOLD PROTOCOL <b>ALLIANCE</b></div>`}
    <h1 class=${`hub-center__title${alphabetic ? ' hub-center__title--latin' : ''}`}>${t('卫戍协议')}<span>${alphabetic ? ': ' : '：'}</span><em>${t('盟约')}</em></h1>
    ${version !== DEFAULT_VERSION ? html`<div class="hub-center__ver" data-testid="hub-version">· ${versionLabel(version)}</div>` : null}
  </div>`;
}

/** File names of the official 选择模拟协议 pictures (assets `modeChoice/<name>_rhodes_island`). */
const PROTOCOL_ART = { FUNNY: 'funny', NORMAL: 'normal', HARD: 'hard', ABYSS: 'abyss' };

/** The selected difficulty's scene (ui/protocolScene.js): the official picture on the drawn grid, squares and cable. */
function ProtocolArt({ difficulty }) {
  useData('assets');
  return html`<${ProtocolScene} difficulty=${difficulty} art=${uiUrl(data.get('assets'), `modeChoice/${PROTOCOL_ART[difficulty]}_rhodes_island`)} />`;
}

/** The ‹ + dotted rook plate at the top left of the full-screen dialogs: back to the hub (or the dialog below). */
function BackPlate({ onClick, class: cls = '' }) {
  return html`<button type="button" class=${`proto-back ${cls}`} onClick=${onClick} title=${t('返回')} aria-label=${t('返回')}>
    <${Icon} name="chevronLeft" /><span class="proto-back__home"><${Icon} name="rook" /></span>
  </button>`;
}

/**
 * 选择模拟协议 (laid out after the event's second screen): full screen — the selected difficulty's official picture and
 * brief at the left, the four difficulty cards down the right (the chosen one slides out with the 已选定 stamp), the hint
 * and 开始独立模拟 below them (with the test-room box while the server runs in test mode). The project's Modal (focus
 * trap, Esc, focus restored) styled to fill the screen. The lobby opens it for 独立模拟 only (a co-op room is created
 * from 选择同盟方式 and its difficulty changed in the room); the room (screens/room.js) opens it with `action` / `hint`
 * replacing the button's label and the hint (the host's 确认), or `readOnly` — the cards shown, not chosen, and no
 * button (the other doctors: the host chooses).
 */
export function ProtocolSelect({ roomMode, difficulty, onDifficulty, onClose, onCreate, busy, online, testMode, asTest, onTest, action = null, hint = null, readOnly = false,
  difficulties = DIFFICULTIES, loading = false, failed = false, soloTime = null, modeId = roomMode, queueOpts = null, privacy = null, strategy = null }) {
  // (fork) `hint` false: no hint line; `privacy`: a Grand Alliance's 公开 / 私密 (ui/largeRooms.js PrivacyFields), whose
  // 私密 needs a valid password before the button creates; `strategy`: its 策略：自由选择 | 一策同心 (StrategySwitch)
  const hintText = hint === false ? null : hint ?? (roomMode === 'solo' ? t('创建后即可开始模拟') : t('创建后可邀请好友、添加 AI 队友或搜寻队友'));
  const blocked = !!privacy && privacy.priv && !ROOM_PASSWORD_RE.test(privacy.pw);
  // (fork) `modeId`: the entry named in the title — 'match' (单人匹配) shows the co-op difficulties under its own name
  const card = MODE_CARDS.find((c) => c.id === modeId) || MODE_CARDS[0];
  const info = difficultyInfo(roomMode, difficulty);
  const label = action || (roomMode === 'solo' ? t('开始独立模拟') : t('创建同盟'));
  return html`<${Modal} open=${true} onClose=${onClose} class="proto" veilClass="proto-veil">
    <div class="proto__body" style=${`--d-color:${DIFFICULTY_COLORS[difficulty]}`} data-difficulty=${difficulty} data-mode=${roomMode}>
      <div class="proto__bg" aria-hidden="true"></div>
      <${ProtoFit} />
      <header class="proto-top">
        <${BackPlate} onClick=${onClose} class="proto__back" />
        <div class="proto-title">
          <h2 class="modal__title">${t('选择模拟协议')}</h2>
          <span class="proto-title__mode"><${Icon} name=${card.icon} />${t(card.name)}<i>${card.en}</i></span>
        </div>
      </header>
      <div class="proto-body">
        <section class="proto-stage">
          <div key=${difficulty} class="proto__pic"><${ProtocolArt} difficulty=${difficulty} /></div>
          <div class="proto-brief">
            <span class="proto-brief__code num">${info.code}</span>
            <b class="proto-brief__name">${t(DIFFICULTY_NAMES[difficulty])}</b>
            <p>${info.desc}</p>
            <div class="proto-brief__more" data-testid="proto-brief-more">
              <span class="proto-brief__effects">${info.effects.map((e) => html`<span key=${e}>${e}</span>`)}</span>
              <span class="proto-brief__meta"><${DifficultyRounds} info=${info} /></span>
            </div>
          </div>
        </section>
        <section class="proto-side">
          <div class="proto-list" role="group" aria-label=${t('模拟难度')} aria-busy=${loading ? 'true' : 'false'}>
            ${failed ? html`<p class="proto-list__wait is-failed" data-testid="proto-failed"><${Icon} name="warn" />${t('版本数据校验失败')}
                <${Button} size="sm" variant="secondary" data-testid="proto-retry" onClick=${retryContentSet}>${t('重试')}<//></p>`
              : loading ? html`<p class="proto-list__wait" data-testid="proto-loading"><${Spinner} size="sm" />${t('正在载入版本数据…')}</p>` : null}
            ${difficulties.map((d) => html`<${DifficultyCard} key=${d} roomMode=${roomMode} difficulty=${d} selected=${difficulty === d} onSelect=${onDifficulty} disabled=${readOnly || loading} />`)}
          </div>
          <${DifficultyDetailsButton} roomMode=${roomMode} />
          ${readOnly ? html`<div class="proto-foot proto-foot--ro">
            <p class="proto-hint proto-hint--ro"><${Icon} name="info" />${hint || t('由创建者选择')}</p>
          </div>` : html`<div class="proto-foot create-box">
            ${soloTime && !readOnly ? html`<label class="create-box__test" data-testid="solo-unlimited">
              <input type="checkbox" role="switch" checked=${soloTime.on} onChange=${(e) => soloTime.onToggle(e.target.checked)} />
              <span>${t('不限时')}</span>
              <em class="t-dim">${t('关闭本局休整与机变的计时。官方为休整期每轮 300 秒、机变 150 秒。')}</em>
            </label>` : null}
            ${queueOpts ? html`<${QueueOptions} opts=${queueOpts} />` : null}
            ${privacy ? html`<${PrivacyFields} priv=${privacy.priv} pw=${privacy.pw} onPriv=${privacy.onPriv} onPw=${privacy.onPw} onEnter=${blocked ? null : onCreate} />` : null}
            ${strategy ? html`<${StrategySwitch} on=${strategy.on} onPick=${strategy.onPick} class="create-box__strategy" />` : null}
            ${testMode ? html`<label class="create-box__test" data-testid="create-test">
              <input type="checkbox" checked=${asTest} onChange=${(e) => onTest(e.target.checked)} />
              <span>${t('测试房间')}</span>
              <em class="t-dim">${t('不计入战绩。房间会标明「测试」，只有房主能使用测试指令。')}</em>
            </label>` : null}
            ${online && !hintText ? null : html`<p class="proto-hint">
              ${online ? hintText : html`<${Spinner} size="sm" label="CONNECTING" /> ${t('正在连接服务器…')}`}
            </p>`}
            <button type="button" class="proto-start" disabled=${!online || busy === 'create' || loading || blocked} aria-busy=${busy === 'create' ? 'true' : 'false'} onClick=${onCreate}>
              <span class="proto-start__mark" aria-hidden="true"><span class="proto-start__rook"><i>[</i><${Icon} name="rook" /><i>]</i></span><small>STRONGHOLD<br />PROTOCOL</small></span>
              <span class="proto-start__label">${busy === 'create' ? html`<${Spinner} size="sm" />` : null}${label}</span>
              <span class="proto-start__deco" aria-hidden="true"></span>
            </button>
          </div>`}
        </section>
      </div>
    </div>
  <//>`;
}

/**
 * (fork) 单人匹配's choices on 选择模拟协议: the official versions to be matched for (shown when the server offers more
 * than one; at least one stays ticked) and the Grand Alliance opt-in (when the server has them; they play 第二期下半 only),
 * with its One for All sub-opt-in under it (enabled only while the Grand Alliance one is ticked; off by default).
 * @param {{ opts: { versions: { id: string, on: boolean }[] | null, onVersion: (id: string, on: boolean) => void,
 *   large: { on: boolean, disabled: boolean, onToggle: (on: boolean) => void } | null,
 *   oneForAll?: { on: boolean, disabled: boolean, onToggle: (on: boolean) => void } | null } }} props
 */
function QueueOptions({ opts }) {
  const ticked = (opts.versions || []).filter((v) => v.on).length;
  return html`<div class="create-box__queue">
    ${opts.versions && opts.versions.length > 1 ? html`<div class="create-box__versions" role="group" aria-label=${t('匹配版本')} data-testid="queue-versions">
      <span class="create-box__legend">${/* en: "Game versions to match for" */ t('匹配版本')}</span>
      ${opts.versions.map((v) => html`<label key=${v.id} class="create-box__test">
        <input type="checkbox" checked=${v.on} disabled=${v.on && ticked === 1} onChange=${(e) => opts.onVersion(v.id, e.target.checked)} />
        <span>${versionLabel(v.id)}</span>
      </label>`)}
    </div>` : null}
    ${opts.large ? html`<label class="create-box__test" data-testid="queue-large">
      <input type="checkbox" checked=${opts.large.on && !opts.large.disabled} disabled=${opts.large.disabled} onChange=${(e) => opts.large.onToggle(e.target.checked)} />
      <span>${/* en: "Also join Grand Alliances" */ t('也可加入大同盟')}</span>
      <em class="t-dim">${/* en: "Rooms of 8 in two squads. If one is not full yet, you wait in its room." */ t('8 人房间，分为两支小队。房间未满时，你会先在房间中等待。')}</em>
    </label>` : null}
    ${opts.large && opts.oneForAll ? html`<label class=${`create-box__test create-box__sub${opts.oneForAll.disabled ? ' is-off' : ''}`} data-testid="queue-one-for-all">
      <input type="checkbox" checked=${opts.oneForAll.on && !opts.oneForAll.disabled} disabled=${opts.oneForAll.disabled} onChange=${(e) => opts.oneForAll.onToggle(e.target.checked)} />
      <span>${/* en: "Include One for All rooms" */ t('也可加入一策同心房间')}</span>
    </label>` : null}
  </div>`;
}

/**
 * 选择同盟方式 (laid out after the event's screen after 同盟模拟, research 06 §3.2): full screen — a radar at the left with
 * 玩法说明 under it, at the right the 创建同盟 card (creates the room at once at `difficulty`, the remembered one, which the
 * host changes in the room; the test-room box under it while the server runs in test mode; AI teammates are added in the
 * room) and the 加入同盟 card (the key field — the project's TextField — with 观战, the recent keys that only fill it,
 * 加入同盟). The project's Modal styled to fill the screen. `short`: the screen is at most 520 px tall (the lobby's
 * useMediaQuery(SHORT_SCREEN_QUERY)) — the key field, beside 观战 in a column about 300 px wide, is about 150 px there,
 * so its placeholder is the field's name alone (同盟密钥) instead of the whole 输入同盟密钥 / 粘贴邀请链接, which ran under
 * 观战 at 特大 in English and Japanese (§35.18's leftover); the line under the field still tells where a key comes from.
 * On a taller screen the field's name stands in too wherever the whole sentence does not fit the field (TextField
 * `placeholderShort`, by the field's width: English and Japanese at 特大 on every desktop, the default Chinese at 特大
 * in a 1024 px window — it ended in an ellipsis there).
 */
export function AllianceSelect({ onClose, onCreate, difficulty = 'FUNNY', code, onCode, codeOk, online, busy, onJoin, onSpectate, recent, marks, focusKey,
  testMode = false, asTest = false, onTest = () => {}, short = false, grand = null }) {
  const diffName = DIFFICULTY_NAMES[difficulty] ? t(DIFFICULTY_NAMES[difficulty]) : '';
  return html`<${Modal} open=${true} onClose=${onClose} class="ally" veilClass="proto-veil">
    <div class="ally__body">
      <div class="proto__bg ally__bg" aria-hidden="true"></div>
      <header class="proto-top">
        <${BackPlate} onClick=${onClose} class="ally__back" />
        <div class="proto-title">
          <h2 class="modal__title">${t('选择同盟方式')}</h2>
          <span class="proto-title__mode ally__mode"><${Icon} name="users" />${t('同盟模拟')}<i>ALLIANCE SIMULATION</i></span>
        </div>
      </header>
      <div class="proto-body ally-body">
        <section class="ally-stage">
          <${RadarScene} />
          <button type="button" class="ally-guide" onClick=${() => openGuide(0)}><span class="ally-guide__icon"><${Icon} name="book" /></span>${t('玩法说明')}</button>
        </section>
        <section class="ally-side">
          <button type="button" class="ally-card ally-card--create ally-create" data-testid="alliance-create" data-difficulty=${difficulty}
              disabled=${!online || busy === 'create'} aria-busy=${busy === 'create' ? 'true' : 'false'} onClick=${() => onCreate()}>
            <span class="ally-card__art"><${CreateArt} /></span>
            <span class="ally-card__bar"><span class="ally-card__icon">${busy === 'create' ? html`<${Spinner} size="sm" />` : html`<${Icon} name="plus" />`}</span><span class="ally-card__name">${t('创建同盟')}</span>
              <small>${online ? t('难度：{name}（可在同盟内更改）', { name: diffName }) : t('正在连接服务器…')}</small></span>
          </button>
          ${testMode ? html`<label class="create-box__test ally-test" data-testid="create-test">
            <input type="checkbox" checked=${asTest} onChange=${(e) => onTest(e.target.checked)} />
            <span>${t('测试房间')}</span>
            <em class="t-dim">${t('不计入战绩。房间会标明「测试」，只有房主能使用测试指令。')}</em>
          </label>` : null}
          <div class="ally-card ally-card--join ally-join join-row">
            <span class="ally-card__art"><${JoinArt} /></span>
            <div class="ally-key">
              <${TextField} class="ally-key__field" size="key" icon="key" value=${code} transform=${normalizeCode} onInput=${onCode} onEnter=${() => onJoin()}
                placeholder=${short ? t('同盟密钥') : t('输入同盟密钥 / 粘贴邀请链接')} placeholderShort=${t('同盟密钥')} ariaLabel=${t('同盟密钥')}
                modalFocus=${!!focusKey} />
              <button type="button" class="ally-key__spec join-spectate" disabled=${!codeOk || !online || busy === 'spectate'} onClick=${() => onSpectate()}
                title=${t('以观战者身份进入：不占博士席位，只能观看（每个同盟最多 {MAX_SPECTATORS} 名，模拟进行中也可进入）', { MAX_SPECTATORS })}>
                ${busy === 'spectate' ? html`<${Spinner} size="sm" />` : html`<${Icon} name="eye" />`}${t('观战')}</button>
            </div>
            <span class="ally-recent join-foot">
              ${recent.length ? html`<span class="t-lo">${t('最近的同盟')}</span>
                ${recent.map((c) => html`<button key=${c} type="button" class="code-chip num" title=${t('填入密钥（不会直接加入）')}
                  onClick=${() => onCode(c)}>${c}${Array.isArray(marks) && marks.includes(c) ? html` <${TestMark} />` : null}</button>`)}`
                : html`<span class="t-dim">${t('向同伴索取 {ROOM_CODE_LEN} 位同盟密钥，或直接打开邀请链接', { ROOM_CODE_LEN })}</span>`}
            </span>
            <button type="button" class="ally-card__bar ally-card__bar--join" disabled=${!codeOk || !online || busy === 'join'} onClick=${() => onJoin()}>
              <span class="ally-card__icon"><${Icon} name="users" /></span>${t('加入同盟')}${busy === 'join' ? html`<${Spinner} size="sm" />` : null}
            </button>
          </div>
          ${grand ? html`<${GrandAllianceCard} grand=${grand} online=${online} busy=${busy} />` : null}
        </section>
      </div>
    </div>
  <//>`;
}

/**
 * (fork) 大同盟 (Grand Alliance, shared/largeRoom.js) inside 选择同盟方式: up to 8 Doctors in two squads — the room browser
 * and a new 8-seat room. msgids — 大同盟 en: "Grand Alliance"; 最多 8 名博士 · 两个小队 en: "Up to 8 Doctors · two squads";
 * 浏览房间 en: "Browse Rooms"; 创建大同盟 en: "Create Grand Alliance"
 */
function GrandAllianceCard({ grand, online, busy }) {
  return html`<div class="ally-card ally-grand" data-testid="grand-card">
    <div class="ally-grand__head"><span class="ally-card__icon"><${Icon} name="users" /></span>
      <span class="ally-grand__name"><b>${t('大同盟')}</b><small>${t('最多 8 名博士 · 两个小队')}</small></span></div>
    <div class="ally-grand__actions">
      <${Button} variant="secondary" icon="search" data-testid="grand-browse" disabled=${!online} onClick=${grand.onBrowse}>${t('浏览房间')}<//>
      <${Button} icon="plus" data-testid="grand-create-ally" loading=${busy === 'create'} disabled=${!online} onClick=${grand.onCreate}>${t('创建大同盟')}<//>
    </div>
  </div>`;
}

/** Lobby screen component. */
export function LobbyScreen() {
  const conn = useStore((s) => s.connection, shallowEqual);
  useData('config', 'assets');
  const [difficulty, setDifficulty] = useState(() => {
    const d = loadPref('lobby.difficulty', 'FUNNY');
    return DIFFICULTIES.includes(d) ? d : 'FUNNY';
  });
  // 「不限时」 for the next timed solo (DESIGN §35.23.10; default off). The room's 模拟设置 is the authority once the
  // room exists; this pref is what the lobby card and the create message say before that.
  const [soloFree, setSoloFree] = useState(() => loadPref('lobby.soloUnlimited', false) === true);
  // the open dialogs: 选择同盟方式 (同盟模拟 / 密钥加入) and 选择模拟协议 (独立模拟)
  const [allyOpen, setAllyOpen] = useState(false);
  const [soloOpen, setSoloOpen] = useState(false);
  const [matchOpen, setMatchOpen] = useState(false);   // (fork) 选择模拟协议 for 单人匹配
  const [largeOpen, setLargeOpen] = useState(false);   // (fork) the Grand Alliance room browser (ui/largeRooms.js)
  const [cedOpen, setCedOpen] = useState(false);
  const [pubOpen, setPubOpen] = useState(false);       // (fork) live public lobbies dialog (#115)
  const largeRooms = useStore((s) => s.largeRooms === true);
  const queue = useSoloQueue();
  const [code, setCode] = useState('');
  const [asTest, setAsTest] = useState(false);
  const testMode = useStore((s) => s.testMode === true);
  const [busy, setBusy] = useState(null);
  const [recent] = useState(recentRooms);
  const marks = loadPref('recentTestRooms', []);
  // the report: null (closed) | { restore } — restore: how 干员调配's 返回 brings it back (screens/sweep.js)
  const [sweep, setSweep] = useState(null);
  const [achOpen, setAchOpen] = useState(false);
  const [coarse] = useState(() => detectFeatures().coarse);
  const shortScreen = useMediaQuery(SHORT_SCREEN_QUERY);
  const alive = useRef(true);
  const inFlight = useRef(false); // synchronous guard against double clicks (state updates are async)
  useEffect(() => () => { alive.current = false; }, []);

  const online = conn.status === 'online';
  const pub = usePublicLobbies(online);
  const codeOk = CODE_RE.test(code);
  // official versions (DESIGN §35.23): the lobby's version, the difficulties it offers and the one shown — the remembered
  // one, or the server's fallback when the version lacks it (the pref is only overwritten when the player picks)
  const versions = useStore((s) => s.versions);
  const version = useStore(lobbyVersion);
  const versionLoading = useStore((c) => version !== DEFAULT_VERSION && (c.kind !== 'version' || c.version !== version || c.status !== 'ready'), Object.is, contentSet);
  // its set failed to load or its check (the chip's 重试 sits under the modal): 选择模拟协议 says so and offers 重试 too
  const versionFailed = useStore((c) => version !== DEFAULT_VERSION && c.kind === 'version' && c.version === version && c.status === 'failed', Object.is, contentSet);
  const cfg = getConfig();
  // null while that version's data is not on screen: the card states no time rule and the dialog hides the switch
  const soloTimed = soloTimedOf(versionLoading ? null : cfg, version);
  const solo = offeredDifficulties(versionLoading ? null : cfg, 'solo');
  const coop = offeredDifficulties(versionLoading ? null : cfg, 'coop');
  const shownSolo = fallbackDifficulty(solo, difficulty);
  const shownCoop = fallbackDifficulty(coop, difficulty);

  const openMode = (m) => { if (m === 'solo') setSoloOpen(true); else if (m === 'match') setMatchOpen(true); else if (m === 'grand') setLargeOpen(true); else setAllyOpen(true); };
  const pickDifficulty = (d) => { setDifficulty(d); savePref('lobby.difficulty', d); };
  const setSoloFreePref = (on) => { const next = on === true; setSoloFree(next); savePref('lobby.soloUnlimited', next); };
  // (fork) 单人匹配: the versions ticked (remembered; none of them offered here: the lobby's) and the Grand Alliance opt-in
  const [queueVersionsPref, setQueueVersionsPref] = useState(() => { const v = loadPref('lobby.queueVersions', null); return Array.isArray(v) ? v : null; });
  const [queueLarge, setQueueLarge] = useState(() => loadPref('lobby.queueLarge', false) === true);
  // (fork) its One for All sub-opt-in: off by default (design Q7), sent only with the Grand Alliance one
  const [queueOfa, setQueueOfa] = useState(() => loadPref('lobby.queueOneForAll', false) === true);
  const offeredIds = Array.isArray(versions) ? versions.map((v) => v.id) : [DEFAULT_VERSION];
  const keptIds = (queueVersionsPref || []).filter((id) => offeredIds.includes(id));
  const queueVersions = keptIds.length ? keptIds : [offeredIds.includes(version) ? version : offeredIds[0]];
  const tickVersion = (id, on) => {
    const next = on ? [...new Set([...queueVersions, id])] : queueVersions.filter((v) => v !== id);
    if (!next.length) return;
    setQueueVersionsPref(next);
    savePref('lobby.queueVersions', next);
  };
  const queueLargeOk = largeRooms && queueVersions.includes(DEFAULT_VERSION);
  const queueOpts = {
    versions: offeredIds.length > 1 ? offeredIds.map((id) => ({ id, on: queueVersions.includes(id) })) : null,
    onVersion: tickVersion,
    large: largeRooms ? { on: queueLarge, disabled: !queueLargeOk, onToggle: (on) => { setQueueLarge(on === true); savePref('lobby.queueLarge', on === true); } } : null,
    oneForAll: largeRooms ? { on: queueOfa, disabled: !(queueLargeOk && queueLarge), onToggle: (on) => { setQueueOfa(on === true); savePref('lobby.queueOneForAll', on === true); } } : null,
  };

  const run = async (kind, fn) => {
    if (inFlight.current) return;
    if (!online) { toast(t('尚未连接到服务器，请稍候'), 'warn'); return; }
    inFlight.current = true;
    setBusy(kind);
    try { await fn(); } catch (err) { toastError(err); } finally {
      inFlight.current = false;
      if (alive.current) setBusy(null);
    }
  };
  // 独立模拟: at the difficulty picked on 选择模拟协议; 创建同盟: at the remembered one, changed in the room by the host
  // (`version`: the lobby's, only when welcome.versions is present — protocol §4; omitted when the server offers 第二期下半 alone)
  const create = (mode) => run('create', () => net.request('room.create', {
    mode, difficulty: mode === 'solo' ? shownSolo : shownCoop, ...(testMode && asTest ? { test: true } : {}), ...(versions ? { version } : {}),
    ...(mode === 'solo' && soloFree && soloTimed === true ? { soloUnlimited: true } : {}),
  }));
  // (fork) a Grand Alliance room (shared/largeRoom.js): co-op, 8 seats, the default version, at the co-op difficulty shown
  // (fork) 创建大同盟 opens 选择模拟协议 first: the difficulty and 公开 / 私密 (with its password) are chosen before the room exists
  const [grandOpen, setGrandOpen] = useState(false);
  // (fork) the create screen starts on 公开 (user, 2026-12-11); 私密 offers 4 random letters as the password
  const [grandPriv, setGrandPriv] = useState(false);
  const [grandPw, setGrandPw] = useState(() => Array.from({ length: 4 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join(''));
  const [grandAsk, setGrandAsk] = useState(false);
  const [grandOfa, setGrandOfa] = useState(false);
  const createLarge = () => setGrandOpen(true);
  const createGrand = (kind) => {
    if (grandPriv && !ROOM_PASSWORD_RE.test(grandPw)) return;
    // public asks vanilla or modded first (ui/modsPref.js), then makes the new private room public with that answer
    if (!grandPriv && typeof kind !== 'string') { setGrandAsk(true); return; }
    run('create', async () => {
      await net.request('room.create', { mode: 'coop', capacity: 8, difficulty: shownCoop, ...(grandPriv ? { password: grandPw } : {}),
        ...(grandOfa ? { oneForAll: true } : {}), ...(testMode && asTest ? { test: true } : {}) });
      if (!grandPriv) await net.request('room.setLock', { on: false, kind });
    });
  };
  // (fork) 单人匹配: the queue at the co-op difficulty shown; the lobby stays on screen while queued
  const [allowMods] = useAllowMods();
  const joinQueue = () => run('create', async () => {
    await net.request('queue.join', { difficulty: shownCoop, ...(allowMods ? { mods: true } : {}), ...(Array.isArray(versions) ? { versions: queueVersions } : {}), ...(queueLargeOk && queueLarge ? { large: true, ...(queueOfa ? { oneForAll: true } : {}) } : {}) });
    if (alive.current) setMatchOpen(false);
  });
  const join = (c = code) => {
    // `onClick=${join}` hands the click EVENT as the first argument, and a default parameter only applies to
    // `undefined` — codeArg keeps an event target out of the key and falls back to the input field
    const k = codeArg(c, code);
    if (!k) { toast(t('同盟密钥为 {ROOM_CODE_LEN} 位字母或数字', { ROOM_CODE_LEN }), 'warn'); return; }
    run('join', () => joinKnown('room.join', k));
  };
  // a spectator seat: no player seat taken, nothing to do but watch (also a match already running)
  const spectate = (c = code) => {
    // same guard as join: `onClick=${spectate}` passes the click event, not a code
    const k = codeArg(c, code);
    if (!k) { toast(t('同盟密钥为 {ROOM_CODE_LEN} 位字母或数字', { ROOM_CODE_LEN }), 'warn'); return; }
    // (fork) room.spectate shares the server's budget of heavy messages (server/net.js HEAVY_TYPES) with the settings a
    // page sends as it enters the lobby (loadout, ownership, 自选, outfits, appearance, 名片): a 观战 pressed right after
    // entering can find it spent — a RATE is tried again a moment later, twice at most (room.js proposeVersion does the same)
    const once = () => joinKnown('room.spectate', k);
    const tries = async () => {
      for (let i = 0; ; i++) { // loop-cap: SPECTATE_RATE_TRIES
        try { return await once(); } catch (err) {
          if (err?.code !== 'RATE' || i >= SPECTATE_RATE_TRIES) throw err;
          await new Promise((r) => setTimeout(r, SPECTATE_RETRY_MS));
        }
      }
    };
    run('spectate', () => tries().catch((err) => {
      // Clearer than the bare ERR_TEXT: the usual cause is a code that is not the host's (a remembered one from an
      // earlier room, or another machine's) — the server can only answer "no such room".
      if (err?.code === ERR.ROOM_NOT_FOUND) {
        toast(t('没有找到密钥 {k} 对应的同盟：请和房主核对密钥（同盟结束后密钥即失效）', { k }), 'warn');
        return;
      }
      if (err?.code === ERR.ALREADY) {
        toast(t('你已经是该同盟的博士：先离开同盟，才能以观战身份进入'), 'warn');
        return;
      }
      throw err;
    }));
  };
  const backToTitle = () => {
    if (queue.queued) net.request('queue.leave', {}).catch(() => {});
    identity.setEntered(false);
    store.set((s) => ({ session: { ...s.session, entered: false } }));
  };

  return html`<div class="screen lobby-screen lobby-hub">
    <${HubBackdrop} />
    <header class="topbar">
      <div class="topbar__left">
        <${Button} variant="ghost" size="sm" icon="chevronLeft" onClick=${backToTitle} title=${t('返回标题')}>${t('返回')}<//>
        <${RegionPing} ms=${conn.ping} online=${online} />
        <${OnlinePill} />
        <span class="topbar__sep" aria-hidden="true"></span>
        <div class="topbar__tools">
          <${NoticesButton} />
          <${SettingsButton} class="lobby-settings" variant="secondary" square=${true} />
          <${GuideButton} class="lobby-guide" variant="secondary" square=${true} />
          <${LobbyMediaButton} />
          <${DiscordButton} class="lobby-discord" variant="secondary" square=${true} />
          <${PwaInstallButton} class="lobby-pwa" square=${true} />
        </div>
      </div>
      <div class="topbar__right">
        <${ProfileChip} />
        <${VersionSwitch} />
        <${ResumeMatchButton} />
      </div>
    </header>

    <main class="hub-stage">
      <${HubTitle} />
      <aside class="hub-side">
        <${UpdateNews} />
        <${AchievementCard} onOpen=${() => setAchOpen(true)} />
        <${HubTile} icon="key" label=${t('密钥加入')} en="JOIN WITH KEY" class="hub-tile--key" disabled=${queue.queued} onClick=${() => setAllyOpen(true)} />
        <${TipsPanel} />
      </aside>
      <aside class="hub-right">
        <${SweepPlate} onClick=${() => setSweep({ restore: null })} />
        <${LoadoutButton} from="lobby" size="lg" class="hub-plate hub-plate--loadout lobby-loadout" label=${t('干员调配')} />
        <${AchievementPlate} onOpen=${() => setAchOpen(true)} />
        <${ChallengesPlate} />
        <${ChallengeEditorPlate} onOpen=${() => setCedOpen(true)} />
      </aside>
      <div class="hub-entries-area">
        <${PublicLobbiesPanel} rooms=${pub.rooms} total=${pub.total} loaded=${pub.loaded} onExpand=${() => setPubOpen(true)} />
        <${ModsPrefButton} class="hub-mods-pref" />
        <section class=${`hub-entries${queue.queued ? ' is-queued' : ''}`} aria-label=${t('模拟方式')}>
          ${queue.queued ? html`<div class="create-box hub-queue"><${QueuePanel} busy=${busy} online=${online} run=${run} /></div>`
            : MODE_CARDS.filter((c) => c.id !== 'grand' || (largeRooms && version === DEFAULT_VERSION)).map((c) => {
            const timedCard = c.id === 'solo';
            const timePoint = timedCard ? soloTimeMsgid('card', { timed: soloTimed, unlimited: soloFree }) : '';
            const timeShort = timedCard ? soloTimeMsgid('short', { timed: soloTimed, unlimited: soloFree }) : '';
            return html`<${HubEntry} key=${c.id} card=${c} onOpen=${openMode} timePoint=${timePoint || null} timeShort=${timeShort || null} />`;
          })}
        </section>
      </div>
    </main>

    ${allyOpen ? html`<${AllianceSelect} onClose=${() => setAllyOpen(false)} onCreate=${() => create('coop')} difficulty=${shownCoop}
      code=${code} onCode=${(v) => setCode(normalizeCode(v))} codeOk=${codeOk} online=${online} busy=${busy}
      onJoin=${join} onSpectate=${spectate} recent=${recent} marks=${marks} focusKey=${!coarse}
      grand=${largeRooms && version === DEFAULT_VERSION ? { onBrowse: () => { setAllyOpen(false); setLargeOpen(true); }, onCreate: createLarge } : null}
      testMode=${testMode} asTest=${asTest} onTest=${setAsTest} short=${shortScreen} />` : null}
    ${soloOpen ? html`<${ProtocolSelect} roomMode="solo" difficulty=${shownSolo} onDifficulty=${pickDifficulty}
      onClose=${() => setSoloOpen(false)} onCreate=${() => create('solo')} busy=${busy} online=${online}
      testMode=${testMode} asTest=${asTest} onTest=${setAsTest} difficulties=${solo} loading=${versionLoading} failed=${versionFailed}
      soloTime=${soloTimed === true ? { on: soloFree, onToggle: setSoloFreePref } : null} />` : null}
    ${matchOpen && !queue.queued ? html`<${ProtocolSelect} roomMode="coop" modeId="match" difficulty=${shownCoop} onDifficulty=${pickDifficulty}
      onClose=${() => setMatchOpen(false)} onCreate=${joinQueue} busy=${busy} online=${online} difficulties=${coop}
      loading=${versionLoading} failed=${versionFailed} queueOpts=${queueOpts} action=${/* en: "Start Matchmaking" */ t('开始匹配')} hint=${false} />` : null}
    ${largeOpen ? html`<${RoomBrowser} onClose=${() => setLargeOpen(false)} onCreate=${createLarge} onJoin=${(k) => join(k)} busy=${busy} online=${online} />` : null}
    ${pubOpen ? html`<${PublicLobbiesDialog} rooms=${pub.rooms} total=${pub.total} onClose=${() => setPubOpen(false)} onJoin=${(k) => join(k)} busy=${busy} online=${online} />` : null}
    ${grandOpen ? html`<${ProtocolSelect} roomMode="coop" modeId="grand" difficulty=${shownCoop} onDifficulty=${pickDifficulty}
      onClose=${() => setGrandOpen(false)} onCreate=${createGrand} busy=${busy} online=${online} difficulties=${coop}
      testMode=${testMode} asTest=${asTest} onTest=${setAsTest} action=${t('创建大同盟')} hint=${false}
      privacy=${{ priv: grandPriv, pw: grandPw, onPriv: setGrandPriv, onPw: setGrandPw }} strategy=${{ on: grandOfa, onPick: setGrandOfa }} />` : null}
    <${OpenKindDialog} open=${grandAsk} hasRules=${false} onClose=${() => setGrandAsk(false)} onPick=${(kind) => { setGrandAsk(false); createGrand(kind); }} />
    ${sweep ? html`<${SweepReport} restore=${sweep.restore} onClose=${() => setSweep(null)} onReopen=${(restore) => setSweep({ restore })} />` : null}
    ${achOpen ? html`<${AchievementDialog} onClose=${() => setAchOpen(false)} />` : null}
    ${cedOpen ? html`<${ChallengeEditorModal} open=${true} onClose=${() => setCedOpen(false)} />` : null}
  </div>`;
}
