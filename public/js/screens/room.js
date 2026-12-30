// Room screen (同盟等待室), laid out like the event's room: 4 tall seat cards (the 名片干员 portrait or the avatar frame,
// 创建者, the ready state at the bottom, the name plate under the card; an empty seat offers 邀请 — copies the key — and,
// to the host, 添加 AI 队友; the host's 移出 / 移除 AI 队友 at a card's top right), the top bar (leave, mode and ping, 统计 /
// 设置 / 玩法说明, 干员调配 and the 同盟密钥 with 复制 / the link), the bottom: the ready count and status line, the
// difficulty pill and ⚙ 同盟设置 (co-op; a timed solo's ⚙ is 模拟设置 and holds 「不限时」, DESIGN §35.23.10; the ⚙ sits where the event's pill has 快速搜寻 — matchmaking is dropped by the
// maintainer's PR #643 keep / drop list of 2026-10-15), and the big 开始模拟 / 准备就绪 button (its disabled reason in
// the project's Tooltip: hover, or a long press on touch; the status line says it too).
// (fork) 搜寻队友 is back (ui/matchSearch.js, DESIGN §90): the host's switch above the big button, the search button in
// place of 开始模拟 while it is on, the searching status line and the empty seats' 搜寻中.
// Room settings: a co-op room is created at once from the lobby's 创建同盟 (the event's 联合模拟, research 06 §3.2; the
// maintainer's decision of 2026-10-21), so the difficulty is chosen here — the host's pill (or ⚙'s 模拟难度 row) opens
// 选择模拟协议 (screens/lobby.js ProtocolSelect) whose 确认 sends room.setDifficulty; the dialog closes only once the
// server took it (a refusal keeps it open with the error toast), and its hint states the server's rules: the other
// doctors have to ready again, a plugin mode the host chose is left. ⚙ 同盟设置 lists the 模拟难度 and the
// 「AI 队友最后选择」 switch. The other doctors (and spectators) open the same screens read-only — the cards shown,
// not chosen, 由创建者选择 / 由创建者设置 — and a toast tells them when the host changed the difficulty [ASSUMED: a
// remake aid, since the change reset their ready state; how the event tells the others is not recorded].
// (fork) Custom Lobby Modifications: the rules button (ui/lobbyRules.js RulesButton) in the bottom pill, left of the ⚙;
// the host edits, the others see the rules read-only.
//
// Start rule (server/lobby.js): room.start needs every *other* human connected and ready; the
// host's start counts as the host's ready. So 开始模拟 is enabled exactly then and sends room.start
// alone (no separate room.ready round trip that could leave the host "ready" after a failed start).
// Solo rooms show a single seat.
// Spectator seats (community report #26, a remake feature): a co-op room with spectators shows the 观战席 strip under
// the seats — names, offline marks, the host's ✕ (room.removeSpectator) — and a spectator's own view swaps the ready
// button for 观战中 and offers 入座 (room.join of the room) while a player seat is free.
// Plugins (DESIGN §32 P1a): the tag under the title — 「原版」 or 「插件 ×N」 — opens the 插件 panel (ui/pluginPanel.js:
// the host switches the room's plugins, everybody else reads them). With gameplay plugins (§32.6: a content set of its
// own — the tag reads 「非官方」 too) every seat shows whether its page has loaded and checked the room's content
// (seats[].content: 载入中 / 就绪 / 校验失败), 准备就绪 and 开始模拟 wait for it (the server refuses them before:
// CONTENT_NOT_READY), and a plugin mode the host chose shows beside the mode name in the top bar (the orange chip).
// 名片干员 (PR #643 split 6): a doctor's seat card shows an operator's portrait — the one the player picked (更换立绘 on
// one's own seat opens the picker: search, rarity, 默认; kept as a pref — ui/seatArt.js cardStore — and sent as
// room.card by ui/loadoutSync.js installCardSync, so the room sees it as seats[].card), else one of the 5★/6★ operators
// chosen by the player id (ui/seatArt.js), the same on every client. [ASSUMED] The pick made here and kept in this
// browser stands in for the event's account assistant (名片形象); [ASSUMED] the default by player id is a remake rule.
// Outfits (docs/SKINS.md; the maintainer's decision 4 of 2026-10-21): the portrait wears the player's outfit — one's own
// card this browser's choice at once, another doctor's the map that seat published (room.state seats[].skins) unless
// 「显示其他玩家的皮肤」 is off; an outfit this page's appearance plugins do not have draws the default art (ui/seatArt.js
// seatCardSkin). The picker is one's own picker, so its tiles wear one's own outfits too (like 干员调配's).
// (fork, docs/OUTFITS.md) The fork's outfits ride on room.state seats[].outfits: another doctor's card wears that seat's
// outfit for the operator (ui/outfits.js outfitOptsOf), one's own card this browser's choice; the default portrait stays
// the fallback when the outfit has no portrait or it fails to load.
// Without the art pack the card keeps its avatar frame; a bot keeps its robot frame.
// Official versions (DESIGN §35.23, M1; versions.js): a room plays one version (room.state.version; absent = 第二期下半).
// Another version's name shows beside the mode in the top bar (ui/pluginTag.js VersionTag) and every page loads and checks
// its data like a gameplay plugin's content set (content.js) — the seat tags read 版本数据载入中 / 就绪 / 校验失败 and
// 准备就绪 / 开始模拟 wait for it (needsContent: gameplay plugins or another version; 非官方 stays the plugins' alone).
// The version pill beside the difficulty (and ⚙'s 版本 row in co-op) opens the version picker (ui/versionPicker.js): the
// host's pick proposes the switch (room.proposeVersion: a lone human's room switches at once; otherwise the seated humans
// vote — ui/versionVote.js, the strip between the 观战席 and the footer); everybody else reads it (由创建者发起). It is off
// during a vote, with gameplay plugins on (they play 第二期下半 only) and offline. A switch is told to everybody (a toast,
// never on entering a room), and a room whose version is not this browser's lobby choice says that leaving restores it.
// Texts go through t() (docs/I18N.md).

import { useEffect, useMemo, useRef, useState } from '../../vendor/hooks.module.js';
import { DIFFICULTY_NAMES, DIFFICULTY_COLORS, EMOTE_BUBBLE_MS, MAX_SEATS, MAX_SPECTATORS } from '../../../shared/constants.js';
import { SQUAD_SEATS, ROOM_PASSWORD_RE, squadOfSeat, squadMoveWait, squadMoveLog } from '../../../shared/largeRoom.js';
import {
  html, Button, Icon, MicroLabel, PingPill, AvatarFrame, DifficultyIcon, Tooltip, Spinner, confirmDialog, doctorNo, Modal,
  TextField, useTicker,
} from '../ui/components.js';
import { RulesButton, RoomRules, RulesStatusNote, roomRules } from '../ui/lobbyRules.js';
import { toast, toastError } from '../ui/toasts.js';
import { TestMark } from '../ui/testConsole.js';
import { copyText } from '../ui/clipboard.js';
import { GuideButton } from '../ui/guide.js';
import { DiscordButton } from '../ui/discord.js';
import { openStats } from './stats.js';
import { SettingsButton } from '../ui/settings.js';
import { LoadoutButton } from './loadout.js';
import { PluginTag, VersionTag, isModdedRoom } from '../ui/pluginTag.js';
import { VersionVote, versionVoteOf } from '../ui/versionVote.js';
import { VersionPicker } from '../ui/versionPicker.js';
import { StrategySwitch, OneForAllTag } from '../ui/largeRooms.js';
import { OpenKindDialog } from '../ui/modsPref.js';
import { rulesInForce } from '../../../shared/rules.js';
import { DEFAULT_VERSION, lobbyVersion, needsContent, offeredDifficulties, roomVersion, serverDefaultVersion, soloTimedOf, soloTimeMsgid, versionLabel } from '../versions.js';
import { hasScriptConsent, rememberScriptConsent, pageVersion } from '../content.js';
import { net } from '../net.js';
import { store, useStore, shallowEqual, emptyMatch, isSpectating, savePref } from '../store.js';
import { data, useData, getConfig } from '../data.js';
import { chessAvatarUrl, chessPortraitUrl, chessFullArtUrl } from '../ui/assetUrls.js';
import { CARD_KEY, cardStore, setCard, cardOperators, cardContext, seatOperator, seatCardSkin, seatArtSrc, botCharId } from '../ui/seatArt.js';
import { outfitOptsOf } from '../ui/outfits.js';
import { IllustArt, CardArt, cardArtOf, cardAnimates, useDynIllustMode } from '../ui/dynCards.js';
import { useLobbyVoice } from '../ui/lobbyVoice.js';
import { useAvatarArt } from '../ui/avatars.js';
import { AvatarPicker, useAvatarPickerReady } from '../ui/avatarPicker.js';
import { skinsStore, SKINS_KEY, ownerSkin } from '../ui/skins.js';
import { settingsStore } from '../ui/settingsStore.js';
import { difficultyInfo, ProtocolSelect } from './lobby.js';
import { useRise } from '../ui/transitions.js';
import { audio } from '../audio.js';
import { SearchBar, SearchButton, SearchStatus, useSearchNotice, useFindMates, canFindMates } from '../ui/matchSearch.js';
import { OnlinePill } from '../ui/presence.js';
import { publicPath } from '../gen.js';
import { t, tc, getLang, tName, botNameParts as splitBotName } from '../../../shared/i18n.js';
import { ROOM_BOTS, FILL_PRESETS, roomBot, botScoreSuffix } from '../../../shared/botProfiles.js';
import { BotInfoModal } from '../ui/botInfo.js';
import { RoomChat } from '../ui/chatLog.js';
import { ChatMuteButton } from '../ui/chat.js';
import { ChatBubble, EmoteBubble } from '../ui/emotes.js';
import { chatMuted } from '../chatState.js';
import { activeBubbles } from '../ui/gameLogic/watch.js';

/**
 * Seats padded to the room's capacity (co-op 4, solo 1), each null or a seat record.
 * @param {any} room room.state payload
 * @returns {(null | {seat:number, playerId:any, name:string, isBot:boolean, ready:boolean, connected:boolean})[]}
 */
export function normalizeSeats(room) {
  // (fork) a large room (shared/largeRoom.js) has 8
  const cap = room?.mode === 'solo' ? 1 : isLargeRoom(room) ? room.capacity : MAX_SEATS;
  const src = Array.isArray(room?.seats) ? room.seats : [];
  const out = [];
  for (let i = 0; i < cap; i++) {
    const s = src[i];
    out.push(s && typeof s === 'object' ? { ...s, seat: Number.isInteger(s.seat) ? s.seat : i } : null);
  }
  return out;
}

/** (fork) An 8-seat room (shared/largeRoom.js): room.state carries its capacity. */
export function isLargeRoom(room) { return Number.isInteger(room?.capacity) && room.capacity > MAX_SEATS; }

/**
 * (fork) A large room's seat cards in their two squads (seats 1–4 = A, 5–8 = B), each under its heading line — the
 * squad's name, a rule and its doctors' ready count (the bar's count, per squad; the user's pick of 2026-11-22); any other
 * room's cards as they are.
 */
function squadGroups(room, facts, cards) {
  // msgid 小队 {name} — en: "Squad {name}"
  if (!isLargeRoom(room)) return cards;
  return [0, 1].map((sq) => {
    const humans = facts.seats.slice(sq * SQUAD_SEATS, (sq + 1) * SQUAD_SEATS).filter((s) => s && !s.isBot);
    return html`<section key=${`sq${sq}`} class="rs-squad" data-squad=${sq ? 'B' : 'A'}>
      <header class="rs-squad__head">
        <h3 class="rs-squad__k">${t('小队 {name}', { name: sq ? 'B' : 'A' })}</h3>
        <i class="rs-squad__rule" aria-hidden="true"></i>
        ${humans.length ? html`<span class="rs-squad__ready num"><b>${humans.filter(facts.isReady).length}</b>/${humans.length} <span class="rs-squad__word">${t('已就绪')}</span></span>` : null}
      </header>
      <div class="rs-squad__cards">${cards.slice(sq * SQUAD_SEATS, (sq + 1) * SQUAD_SEATS)}</div>
    </section>`;
  });
}

/**
 * Derived room facts for the local player.
 * @param {any} room
 * @param {any} myId
 */
export function roomFacts(room, myId) {
  const seats = normalizeSeats(room);
  const occupied = seats.filter(Boolean);
  const humans = occupied.filter((s) => !s.isBot);
  const mine = occupied.find((s) => s.playerId === myId) || null;
  const isHost = room?.hostId != null && room.hostId === myId;
  const others = humans.filter((s) => s.playerId !== myId);
  // The host never readies: starting the match is the host's ready (server rule), so the count
  // treats the host as ready — "已就绪 0/1" next to "准许进入模拟" would contradict itself.
  const isReady = (s) => !!s.ready || s.playerId === room?.hostId;
  const readyHumans = humans.filter(isReady).length;
  const othersReady = others.every((s) => s.ready && s.connected !== false);
  // server/matchmaker.js groupReady; unlike othersReady it reads the same for a guest (whose "others" include the host)
  const groupReady = humans.every((s) => s.connected !== false && isReady(s));
  // a room with gameplay plugins (DESIGN §32.6) or another official version (§35.23): every player's page has loaded and
  // checked its content (the host's too); `modded` (非官方) is the plugins' alone
  const modded = isModdedRoom(room);
  const loadsContent = needsContent(room);
  const contentReady = !loadsContent || humans.every((s) => s.content === 'ready');
  return {
    seats, occupied, humans, mine, isHost, readyHumans, isReady,
    emptySeats: seats.filter((s) => !s).length,
    canStart: isHost && othersReady && !!mine && contentReady && (!room?.content?.trusted || humans.every(s => room.content.trusted.consent[s.seat])),
    othersReady,
    groupReady,
    modded,
    needsContent: loadsContent,
    // another official version (its seat tags and texts; a gameplay plugin room keeps the plugins' words)
    versionRoom: loadsContent && !modded,
    contentReady,
    myContent: loadsContent ? (mine?.content || 'loading') : 'ready',
    // spectator seats (never players: not in `humans`, never counted for ready / start)
    spectators: Array.isArray(room?.spectators) ? room.spectators.filter((s) => s && typeof s === 'object') : [],
    spectating: isSpectating(room, myId),
  };
}

/**
 * (fork, GitHub #107) Whether this player gets 「用 AI 填满空位」 (全部填满, beside the empty seats' 添加 AI 队友; user,
 * 2026-12-11: out of the chat's corner): the host of a co-op room with more than one free seat, while it isn't
 * searching for teammates (搜寻队友 fills the seats). Never in a Grand Alliance room, which takes no AI
 * (shared/largeRoom.js).
 * @param {any} room room.state payload
 * @param {ReturnType<typeof roomFacts>} facts
 */
export function fillAiShown(room, facts) {
  return !!room && room.mode !== 'solo' && !isLargeRoom(room) && facts.isHost && !room.searching && facts.emptySeats > 1;
}

/**
 * The co-op room option 「AI 队友最后选择」 (GitHub #338; room.setAiPicksLast, room.state.aiPicksLast): in the strategy and
 * 机变 drafts every human picks before the AI teammates. null in a solo room (no AI teammates); otherwise its state (off
 * when the server sends none) and whether this player may switch it — the host only, the others see it read-only.
 * @param {any} room room.state payload
 * @param {any} myId
 * @returns {{ on: boolean, editable: boolean } | null}
 */
export function aiLastOption(room, myId) {
  if (!room || room.mode === 'solo') return null;
  return { on: room.aiPicksLast === true, editable: room.hostId != null && room.hostId === myId };
}

/** Spectator handover is available only in original default-version co-op rooms, with a host opt-in. */
export function aiTakeoverOption(room, myId) {
  if (!room || room.mode === 'solo' || roomVersion(room) !== DEFAULT_VERSION || room.content?.vanilla === false) return null;
  return { on: room.aiTakeoverEnabled === true, editable: room.hostId != null && room.hostId === myId && !room.inMatch };
}

/**
 * The solo room option 「不限时」 (DESIGN §35.23.10; room.setSoloUnlimited). null unless the room is solo AND `timed`
 * is exactly true (a version whose solo is timed, and whose data is on screen). Off when room.state omits the key.
 * The host switches it; everybody else sees it read-only.
 * @param {any} room room.state payload
 * @param {any} myId
 * @param {boolean | null} timed soloTimedOf(config, room version)
 * @returns {{ on: boolean, editable: boolean } | null}
 */
export function soloUnlimitedOption(room, myId, timed) {
  if (!room || room.mode !== 'solo' || timed !== true) return null;
  return { on: room.soloUnlimited === true, editable: room.hostId != null && room.hostId === myId };
}

/**
 * An AI teammate's name split into its 「AI·」 prefix and the rest in the current language, for the plate (room.css hides the prefix on a phone:
 * the avatar's badge and the card's AI 队友 tag say it, and at 特大 the prefix left one character of the name,
 * 「AI·华…」). Null for a human seat and for a name that is only a number after the prefix (`AI·2`).
 * @param {{ isBot?: boolean, name?: string } | null | undefined} seat
 * @returns {[string, string] | null}
 */
export function botNameParts(seat) {
  const m = seat?.isBot ? splitBotName(seat.name) : null;
  return m ? [m[0], tName(m[1])] : null;
}

/** Invite link for a room code (current page URL with ?room=CODE; without a generation prefix, public/js/gen.js). */
export function inviteLink(code) {
  const loc = globalThis.location;
  const base = loc ? `${loc.origin}${publicPath(loc.pathname)}` : '';
  return `${base}?room=${encodeURIComponent(code)}`;
}

/**
 * Copy text to the clipboard (async API with a textarea fallback for insecure contexts). Moved to ui/clipboard.js so
 * 干员调配 can use it without importing this screen (which imports loadout.js): re-exported here for existing callers.
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export { copyText };

/** A picker tile's avatar; the name's first character when the art pack has none or it fails to load. */
function CardThumb({ src, name }) {
  const [bad, setBad] = useState(false);
  return html`<span class="cardpick__img">${src && !bad
    ? html`<img src=${src} alt="" loading="lazy" draggable=${false} onError=${() => setBad(true)} />`
    : html`<span class="cardpick__glyph">${[...(name || '?')][0]}</span>`}</span>`;
}

/**
 * 名片干员 picker (更换立绘 on one's own seat card): the operators a seat card can show (ui/seatArt.js cardOperators —
 * search by name, rarity tabs) and 默认, no pick: the card shows the operator chosen by the player id. Picking closes it;
 * the current choice takes the focus (no on-screen keyboard on a phone). A local picker: each tile wears this browser's
 * outfit for that operator (`localSkins`, docs/SKINS.md), as the card will.
 */
function CardPicker({ current, list, m, localSkins = {}, onPick, onClose }) {
  const [q, setQ] = useState('');
  const [star, setStar] = useState(0);
  const stars = useMemo(() => [...new Set(list.map((c) => c.rarity).filter((r) => r > 0))].sort((a, b) => b - a), [list]);
  const known = !!current && list.some((c) => c.charId === current);
  const needle = q.trim().toLowerCase();
  const shown = list.filter((c) => (!star || c.rarity === star)
    && (!needle || [c.name, c.appellation].some((v) => String(v || '').toLowerCase().includes(needle))));
  return html`<${Modal} open=${true} class="cardpick" micro="SEAT CARD OPERATOR" title=${t('名片干员')} width="min(10.4rem, 96vw)"
      onClose=${onClose} actions=${html`<${Button} variant="ghost" onClick=${onClose}>${t('关闭')}<//>`}>
    <div class="cardpick__bar">
      <${TextField} class="cardpick__search" size="sm" icon="search" value=${q} onInput=${setQ} placeholder=${t('搜索干员')} />
      <div class="cardpick__stars" role="radiogroup" aria-label=${t('稀有度')}>
        ${[0, ...stars].map((v) => html`<button key=${v} type="button" role="radio" aria-checked=${star === v ? 'true' : 'false'}
          class=${star === v ? 'is-on' : ''} onClick=${() => setStar(v)}>${v ? html`<span class="num">${v}★</span>` : t('全部')}</button>`)}
      </div>
    </div>
    <div class="cardpick__grid" data-testid="card-picker">
      <button type="button" class=${`cardpick__op cardpick__op--auto${known ? '' : ' is-on'}`} aria-pressed=${known ? 'false' : 'true'}
          data-char="" data-autofocus=${known ? undefined : ''} title=${t('按博士编号自动分配')} onClick=${() => onPick('')}>
        <span class="cardpick__img"><${Icon} name="refresh" /></span><span class="cardpick__name">${t('默认')}</span>
      </button>
      ${shown.map((c) => {
        const src = chessAvatarUrl(m, c, { skin: ownerSkin(c.charId, { localSkins }) });
        const on = known && c.charId === current;
        return html`<button key=${c.charId} type="button" class=${`cardpick__op r${c.rarity}${on ? ' is-on' : ''}`} aria-pressed=${on ? 'true' : 'false'}
            data-char=${c.charId} data-autofocus=${on ? '' : undefined} title=${c.name} onClick=${() => onPick(c.charId)}>
          <${CardThumb} src=${src} name=${c.name} />
          <span class="cardpick__name">${c.name}</span>${c.rarity ? html`<span class="cardpick__star num">${c.rarity}★</span>` : null}
        </button>`;
      })}
    </div>
    ${shown.length ? null : html`<p class="cardpick__empty">${t('没有符合条件的干员')}</p>`}
    <p class="cardpick__note"><${Icon} name="info" />${t('选择后，同盟里的博士都会看到这张立绘')}</p>
  <//>`;
}

/**
 * One seat: a tall card — the top strip (P#), the 名片干员 portrait (or the avatar frame: a bot, no art pack), 创建者, the
 * state at the bottom (准备中 / 待命中 / 已就绪 with its box) — and the name plate under it. The art's text sits in two
 * groups in flow, `.rseat__top` (the badge, 更换立绘, the tags) and `.rseat__low` (the operator's name, the state), so a
 * larger 文字大小 wraps and pushes them apart rather than drawing one over another (§35.18 review). One's own card offers 更换立绘
 * (`onPickCard`); the host gets 移出 / 移除 AI 队友 at the top right. An empty seat: 邀请 (copies the key) and, for the
 * host of a co-op room, 添加 AI 队友. `portrait` is the outfit's picture, `portraitDefault` the operator's default one
 * (given when an outfit is worn): a picture that fails to load gives way to the next, the last to the avatar frame.
 * (fork) `fullArt` / `fullArtDefault`: on a co-op room's wide card, the outfit's (else the operator's) official full art
 * in place of the portrait — the default's once the outfit's picture gave way —, placed where the card's illustration
 * draws, or framed on the face (dynCards.js CardArt, the user's pick of 2026-11-23); the portrait when it has no
 * placement or fails to load.
 */
function SeatCard({ seat, index, room, facts, myId, busy, onAddBot, onFillBots = null, onRemoveBot, onSetBot = null, onKick, onInvite, portrait = null, portraitDefault = null, botAvatar = null, operator = null, onPickCard = null, onPickAvatar = null, fresh = false,
  onMoveSquad = null, mySquad = null, moveWait = 0, swapFrom = null, onSwap = null, bubble = null, chatOn = false, muted = false, illust = null, fullArt = null, fullArtDefault = null, onBotInfo = null }) {
  const [badArt, setBadArt] = useState([]);
  // (fork) the profile icon (ui/avatars.js): the name plate's frame, and the card's frame without portrait art
  const iconSrc = useAvatarArt(seat, !!seat && seat.playerId === myId);
  const coop = room.mode !== 'solo';
  // the 转场 flash: a seat that turns ready (or becomes the host's), and an AI teammate added while the room is open
  // (`fresh`: this card mounted after the room was already on screen)
  const flash = useRise(!!seat && (seat.ready || seat.isBot || seat.playerId === room.hostId), 700, fresh);
  // (fork) a large room's seat moves (shared/largeRoom.js): join the other squad (from its empty seats; the server picks
  // its lowest free seat, with a cooldown shown here), or the host swaps two seats of different squads. Never inside a
  // squad: the seat in a squad means nothing in play (user 2026-11-11, seat-hopping spam).
  // msgids — 加入小队 {name} en: "Join Squad {name}"; 加入小队 {name}（{s} 秒） en: "Join Squad {name} ({s}s)";
  // 与此交换 en: "Swap here"; 与另一个座位交换 en: "Swap with another seat"; 取消交换 en: "Cancel swap"
  const large = isLargeRoom(room);
  const swapping = large && facts.isHost && swapFrom != null;
  const squad = squadOfSeat(index), squadName = squad ? 'B' : 'A';
  const swapHere = swapping && swapFrom !== index && squadOfSeat(swapFrom) !== squad ? html`<button type="button" class="rseat__swapto" data-testid="seat-swap-here" disabled=${!!busy}
    onClick=${() => onSwap?.(swapFrom, index)}><${Icon} name="swap" />${t('与此交换')}</button>` : null; // en: "Swap here"
  if (!seat) {
    const canAdd = coop && facts.isHost && !large;
    const canSit = large && !facts.spectating && !!facts.mine && !swapping && mySquad != null && mySquad !== squad;
    const waitS = Math.ceil(moveWait / 1000);
    const invitable = coop && !facts.spectating;
    return html`<article class="seat seat--empty rseat rseat--empty" style=${`--i:${index}`}>
      <span class="rseat__clip" aria-hidden="true"></span>
      <header class="rseat__strip"><i></i><span class="num">P${index + 1}</span></header>
      <div class="rseat__art">
        ${room.searching ? html`<span class="rseat__wait"><small>${t('搜寻中')}</small></span>`
          : invitable
          ? html`<button type="button" class="rseat__invite" onClick=${onInvite} title=${t('复制同盟密钥以邀请队友')}>
              <span class="rseat__plus" aria-hidden="true"></span><b>${t('邀请')}</b><small>${t('复制同盟密钥以邀请队友')}</small></button>`
          : html`<span class="rseat__wait"><small>${t('等待博士加入')}</small></span>`}
        ${canAdd ? html`<div class="rseat__adds">
          <${Button} variant="secondary" size="sm" icon="robot" class="rseat__add" loading=${busy === 'add'} onClick=${onAddBot}>${t('添加 AI 队友')}<//>
          ${onFillBots ? FILL_PRESETS.map((p) => html`<${Button} key=${p.id} variant="secondary" size="sm" class="rseat__add" data-testid="room-fill-ai" loading=${busy === 'fill'}
            title=${t('用 AI 填满空位')} onClick=${() => onFillBots(p.id)}>${FILL_PRESETS.length > 1 ? t(p.label) : t('全部填满' /* en: "Fill all" */)}<//>`) : null}
        </div>` : null}
        ${canSit ? html`<${Button} variant="secondary" size="sm" icon="user" class="rseat__add" data-testid="seat-sit" disabled=${waitS > 0}
          loading=${busy === `sq${squad}`} onClick=${() => onMoveSquad?.(squad)}>${waitS > 0 ? t('加入小队 {name}（{s} 秒）', { name: squadName, s: waitS }) : t('加入小队 {name}', { name: squadName })}<//>` : null}
        ${swapHere}
        <span class="rseat__noinfo" aria-hidden="true">NOINFO</span>
      </div>
      <div class="rseat__plate rseat__plate--empty"><span class="seat__state t-dim">${t('空位')}</span></div>
    </article>`;
  }
  const consent = room.content?.trusted?.consent?.[seat.seat];
  const isMe = seat.playerId === myId;
  const isHostSeat = seat.playerId === room.hostId;
  const offline = seat.connected === false && !seat.isBot;
  // The host never needs to toggle ready: starting the match readies them (server rule).
  const state = offline ? 'offline' : seat.ready || seat.isBot ? 'ready' : isHostSeat ? 'host' : 'waiting';
  const lit = state === 'ready' || state === 'host';
  const art = seat.isBot ? null : seatArtSrc([portrait, portraitDefault], badArt);
  const portraitImg = art ? html`<img key=${art} class="seat__portrait" src=${art} alt="" draggable=${false} onError=${() => setBadArt((b) => (b.includes(art) ? b : [...b, art]))} />` : null;  const canPick = isMe && !seat.isBot && !!onPickCard;
  // an AI teammate's name without its 「AI·」 prefix on a phone (room.css; botNameParts)
  const botPrefix = botNameParts(seat);
  // (fork, GitHub #107) an AI seat's bot profile: the host picks it, the others see it when it isn't the default
  const prof = seat.isBot ? roomBot(seat.bot) : null;
  // (fork) a co-op room's wide card (the user's layout I of 2026-11-22, the 4-seat room like it the same day): nothing over
  // the art — the ready state, the AI tag and the buttons sit in the name plate, the host's 创建者 is a crown on the card's
  // top edge, one's own card a ring (room.css .rs-seats--wide); the solo room keeps its tall card beside the briefing
  const wide = coop;
  // the wide card's full art follows the portrait: the outfit's while its picture shows, the default's once it gave way
  // (the solo room's tall card too: the same art, framed for its shape, dynCards.js CardArt `shape`)
  const fullSrc = art ? (art === portrait ? fullArt : fullArtDefault) : null;
  const botTag = seat.isBot ? html`<span class="rseat__bot"><${Icon} name="robot" /><span class="rseat__botname">${t('AI 队友')}</span></span>` : null;
  const pickBtn = canPick ? html`<button type="button" class="rseat__pick" data-testid="seat-card-pick" onClick=${onPickCard}
    title=${t('更换名片干员')} aria-label=${t('更换名片干员')}><${Icon} name="edit" /><span>${t('更换立绘')}</span></button>` : null;
  const stateBox = html`<span class=${`rseat__state seat__state--${state}`}>
    <span class="rseat__box">${lit ? html`<${Icon} name="check" />` : null}</span>
    <span class="rseat__said">${state === 'ready' ? t('已就绪') : state === 'host' ? t('待命中') : state === 'offline' ? t('连接中断') : t('准备中')}</span>
  </span>`;
  const seatBtns = html`${large && facts.isHost && !swapping ? html`<button type="button" class="rseat__swap" data-testid="seat-swap" onClick=${() => onSwap?.(index, null)}
      title=${t('与另一个座位交换')} aria-label=${t('与另一个座位交换')}><${Icon} name="swap" /></button>` : null}
    ${swapping && swapFrom === index ? html`<button type="button" class="rseat__swap is-on" onClick=${() => onSwap?.(null, null)}
      title=${t('取消交换')} aria-label=${t('取消交换')}><${Icon} name="close" /></button>` : null}
    ${seat.isBot && facts.isHost ? html`<button type="button" class="rseat__kick" disabled=${busy === `rm${index}`} onClick=${() => onRemoveBot(index)}
      title=${t('移除该 AI 队友')} aria-label=${t('移除 AI 队友')}><${Icon} name="robot" /><${Icon} name="close" /></button>` : null}
    ${!seat.isBot && !isMe && facts.isHost ? html`<button type="button" class="rseat__kick" disabled=${busy === `kick${index}`}
      onClick=${() => onKick(index, seat.name, seat.playerId)} title=${t('将该博士移出同盟')} aria-label=${t('移出该博士')}><${Icon} name="user" /><${Icon} name="close" /></button>` : null}`;
  return html`<article class=${`seat rseat${isMe ? ' is-me' : ''}${isHostSeat ? ' is-host' : ''}${seat.isBot ? ' is-bot' : ''}${art ? ' has-art' : ''}${lit ? ' is-lit' : ''}${flash ? ' is-flash' : ''} is-${state}`}
      style=${`--i:${index}`} data-voice-seat=${seat.isBot ? undefined : seat.playerId}>
    ${wide && isHostSeat
      ? html`<span class="rseat__crown" role="img" aria-label=${t('创建者')} title=${t('创建者')}><${Icon} name="crown" /></span>`
      : html`<span class="rseat__clip" aria-hidden="true"></span>`}
    <header class="rseat__strip"><i></i><span class="num">P${index + 1}</span></header>
    <div class="seat__art rseat__art">
      ${art
        ? html`<${IllustArt} art=${illust?.art || null} animate=${!!illust?.animate} wait="settled" own=${isMe} backdrop=${!wide} fill=${wide} framing=${wide ? 'cover' : null} class="rseat__dyn">
            ${fullSrc ? html`<${CardArt} key=${fullSrc} src=${fullSrc} shape=${wide ? 'wide' : 'tall'} class="seat__portrait" fallback=${portraitImg} />` : portraitImg}
          </${IllustArt}>`
        : html`<${AvatarFrame} size="xl" name=${seat.name} src=${botAvatar || iconSrc} seat=${index} bot=${seat.isBot} self=${isMe} ready=${state === 'ready'} offline=${offline} />`}
      <div class="rseat__top">
        ${isHostSeat && !wide ? html`<span class="rseat__host"><${Icon} name="crown" />${t('创建者')}</span>` : null}
        ${wide ? null : botTag}
        ${wide ? null : pickBtn}
        ${consent ? html`<span class="rseat__tag" data-testid="script-consented">${t('已同意')}</span>` : null}
        ${facts.needsContent && !seat.isBot ? html`<span class=${`rseat__tag seat__content is-${seat.content || 'loading'}`} data-testid="seat-content">
          ${facts.versionRoom
            ? seat.content === 'ready' ? t('版本数据就绪') : seat.content === 'failed' ? t('版本数据校验失败') : t('版本数据载入中')
            : seat.content === 'ready' ? t('插件内容就绪') : seat.content === 'failed' ? t('插件内容校验失败') : t('插件内容载入中')}
        </span>` : null}
      </div>
      ${offline && !wide ? html`<span class="rseat__lost"><${Icon} name="wifiOff" />${t('连接中断')}</span>` : null}
      ${bubble ? html`<div class="rseat__bubble" data-testid="seat-bubble">${bubble.text != null
        ? html`<${ChatBubble} key=${bubble.seq} text=${bubble.text} at=${bubble.at} ttl=${bubble.ttl} />`
        : html`<${EmoteBubble} key=${bubble.seq} id=${bubble.id} />`}</div>` : null}
      ${wide && art ? html`<span class="seat__op sr-only">${operator?.name || ''}</span>` : null}
      ${wide ? null : html`<div class="rseat__low">
        ${art ? html`<span class="seat__op">${operator?.name || ''}</span>` : null}
        ${stateBox}
      </div>`}
      ${wide && prof ? html`<div class="rseat__botbar">
        ${facts.isHost && onSetBot
          ? html`<select class="rseat__botpick" data-testid="seat-bot" value=${prof.id} disabled=${busy === `bot${index}`} title=${t(prof.desc)}
              aria-label=${t('AI 方案')} onChange=${(e) => onSetBot(index, e.currentTarget.value)}>
              ${ROOM_BOTS.map((b) => html`<option key=${b.id} value=${b.id}>${t(b.label)}${botScoreSuffix(b.id)}</option>`)}</select>`
          : html`<span class="rseat__botlabel" title=${t(prof.desc)}>${t(prof.label)}${botScoreSuffix(prof.id)}</span>`}
        ${onBotInfo ? html`<button type="button" class="rseat__botinfo" data-testid="seat-bot-info" onClick=${() => onBotInfo(prof.id)}
            title=${t('AI 方案说明')} aria-label=${t('AI 方案说明')}><${Icon} name="info" /></button>` : null}
      </div>` : null}
    </div>
    ${wide ? null : seatBtns}
    ${swapping && swapFrom !== index ? html`<div class="rseat__swapbox">${swapHere}</div>` : null}
    <div class="rseat__plate">
      ${isMe && !wide ? html`<span class="rseat__me" role="img" aria-label=${t('你')} title=${t('你')}><${Icon} name="info" /></span>` : null}
      ${isMe && wide ? html`<span class="sr-only">${t('你')}</span>` : null}
      ${isMe && !seat.isBot && onPickAvatar
        ? html`<button type="button" class="avedit rseat__face" data-testid="seat-avatar-pick" onClick=${onPickAvatar}
            title=${/* en: "Change profile icon" */ t('更换头像')} aria-label=${t('更换头像')}>
            <${AvatarFrame} size="sm" name=${seat.name} src=${iconSrc} seat=${index} self=${isMe} />
            <span class="avedit__pen" aria-hidden="true"><${Icon} name="edit" /></span></button>`
        : html`<${AvatarFrame} size="sm" name=${seat.name} src=${botAvatar || iconSrc} seat=${index} bot=${seat.isBot} self=${isMe} />`}
      <span class="rseat__who"><b class="seat__name">${botPrefix ? html`<span class="seat__name-pre">${botPrefix[0]}</span>${botPrefix[1]}` : seat.name || t('博士')}</b>${isMe && !wide ? html`<span class="seat__you" aria-hidden="true">${t('你')}</span>` : null}</span>
      ${wide ? html`<span class="rseat__num num" aria-hidden="true">P${index + 1}</span>
        <span class="rseat__acts">${botTag}${stateBox}${pickBtn}${seatBtns}</span>` : null}
      ${!wide && prof && facts.isHost && onSetBot
        ? html`<select class="rseat__botpick" data-testid="seat-bot" value=${prof.id} disabled=${busy === `bot${index}`} title=${t(prof.desc)}
            aria-label=${t('AI 方案')} onChange=${(e) => onSetBot(index, e.currentTarget.value)}>
            ${ROOM_BOTS.map((b) => html`<option key=${b.id} value=${b.id}>${t(b.label)}${botScoreSuffix(b.id)}</option>`)}</select>`
        : !wide ? html`<small class="rseat__doc" title=${prof ? t(prof.desc) : undefined}>${prof ? (seat.bot ? t(prof.label) + botScoreSuffix(prof.id) : 'AUTONOMOUS UNIT') : `DOCTOR #${doctorNo(seat.playerId)}`}</small>` : null}
      ${!wide && prof && onBotInfo ? html`<button type="button" class="rseat__botinfo" data-testid="seat-bot-info" onClick=${() => onBotInfo(prof.id)}
          title=${t('AI 方案说明')} aria-label=${t('AI 方案说明')}><${Icon} name="info" /></button>` : null}
      ${chatOn && !isMe && !seat.isBot ? html`<${ChatMuteButton} player=${seat} muted=${muted} class="team__mute rseat__mute" />` : null}
    </div>
  </article>`;
}

/** 观战席: the room's spectators (host: ✕ frees a seat), and 入座 for a spectator while a player seat is free. */
function SpectatorBar({ facts, myId, busy, onRemove, onSit }) {
  if (!facts.spectators.length) return null;
  return html`<section class="specbar" aria-label=${t('观战席')}>
    <span class="specbar__label"><${Icon} name="eye" />${t('观战席')}<b class="num">${facts.spectators.length}</b><span class="num t-dim">/${MAX_SPECTATORS}</span></span>
    ${facts.spectators.map((s) => html`<span key=${s.playerId} class=${`specbar__who${s.playerId === myId ? ' is-me' : ''}${s.connected === false ? ' is-offline' : ''}`}>
      ${s.connected === false ? html`<${Icon} name="wifiOff" />` : null}${s.name || t('博士')}${s.playerId === myId ? html`<span class="seat__you">${t('你')}</span>` : null}
      ${facts.isHost ? html`<${Button} variant="ghost" size="sm" square=${true} icon="close" loading=${busy === `rs${s.playerId}`}
        onClick=${() => onRemove(s.playerId)} aria-label=${t('移出观战者 {name}', { name: s.name || '' })} title=${t('移出该观战者')} />` : null}
    </span>`)}
    ${facts.spectating && facts.emptySeats > 0 ? html`<${Button} size="sm" icon="user" loading=${busy === 'sit'} onClick=${onSit}>${t('入座')}<//>` : null}
  </section>`;
}

/** The 「不限时」 switch (a timed solo): the host toggles it, everybody else sees its state. */
function SoloUnlimitedToggle({ option, busy, onToggle }) {
  if (!option) return null;
  return html`<div class="ailast">
    <${Tooltip} text=${t('关闭本局休整与机变的计时。官方为休整期每轮 300 秒、机变 150 秒。')}>
      <button type="button" role="switch" aria-checked=${option.on ? 'true' : 'false'} data-testid="room-solo-unlimited"
          class=${`dpick__opt ailast__opt${option.on ? ' is-active' : ''}`} disabled=${!option.editable || !!busy}
          onClick=${() => option.editable && onToggle(!option.on)}>
        <${Icon} name="check" class=${option.on ? 'is-on' : ''} />${t('不限时')}
      </button>
    <//>
    ${option.editable ? null : html`<span class="t-dim">${t('由创建者设置')}</span>`}
  </div>`;
}

/** The 「AI 队友最后选择」 switch (co-op): the host toggles it, everybody else sees its state. */
function AiLastToggle({ option, busy, onToggle }) {
  if (!option) return null;
  return html`<div class="ailast">
    <${Tooltip} text=${t('策略与机变轮选时，所有博士先于 AI 队友选择')}>
      <button type="button" role="switch" aria-checked=${option.on ? 'true' : 'false'}
          class=${`dpick__opt ailast__opt${option.on ? ' is-active' : ''}`} disabled=${!option.editable || !!busy}
          onClick=${() => option.editable && onToggle(!option.on)}>
        <${Icon} name="check" class=${option.on ? 'is-on' : ''} />${t('AI 队友最后选择')}
      </button>
    <//>
    ${option.editable ? null : html`<span class="t-dim">${t('由创建者设置')}</span>`}
  </div>`;
}

/**
 * (fork) A Grand Alliance room's access (room.setLock, shared/largeRoom.js), its own box beside the alliance key. The host
 * gets one button with the current one, 公开 or 私密, opening both (user, 2026-12-12: the switch and the labels pushed the
 * top bar's tools onto a second row, which came out of the seats); a choice applies at once: 私密 brings back the room's last password, or gives it 4 random letters
 * the first time (the server keeps it while public and sends it in the host's room.state alone, only while private), shown beside the switch in a field the host types into directly: 4 letters
 * save on Enter or when the field loses focus, Esc or fewer letters put the old ones back. Everyone else sees which one it
 * is. A private room still shows in the room browser; joining it — from the browser, by key or by invite link — asks for
 * the password. msgids — 公开 en: "Public"; 私密 en: "Private"; 房间权限 en: "Room access"; 密码 en: "Password";
 * 修改密码 en: "Change password".
 */
function RoomAccess({ room, isHost, busy, onLock, askKind }) {
  const on = room.locked === true;
  const [pw, setPw] = useState(room.password || '');
  useEffect(() => { setPw(room.password || ''); }, [room.password]);
  // the choice opens under the button; a press elsewhere or Esc closes it
  const [menu, setMenu] = useState(false);
  const nowRef = useRef(null);
  useEffect(() => {
    if (!menu) return undefined;
    const out = (e) => { if (!nowRef.current?.contains(e.target)) setMenu(false); };
    const key = (e) => { if (e.key === 'Escape') setMenu(false); };
    document.addEventListener('pointerdown', out);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', key); };
  }, [menu]);
  if (!isHost) {
    return html`<div class=${`rs-access rs-access--ro${on ? ' is-private' : ''}`} data-testid="room-access" title=${t('房间权限')}>
      <${Icon} name=${on ? 'lock' : 'users'} /><span>${on ? t('私密') : t('公开')}</span>
    </div>`;
  }
  const clean = (v) => v.replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 4);
  // private again: the server brings back the room's last password (room.setLock { on: true } without one)
  // public asks vanilla or modded first (server/lobby.js Room.searchKind)
  const pick = (priv) => { setMenu(false); if (busy || priv === on) return; if (priv) onLock?.(true); else askKind?.((kind) => onLock?.(false, undefined, kind)); };
  // 4 letters that differ: saved; anything else: the room's own back in the field
  const commit = () => {
    if (ROOM_PASSWORD_RE.test(pw) && pw !== room.password) onLock?.(true, pw);
    else setPw(room.password || '');
  };
  const btn = (priv, icon, label, id) => html`<button type="button" role="radio" aria-checked=${on === priv ? 'true' : 'false'} data-testid=${id}
      class=${`rs-access__opt${on === priv ? ' is-on' : ''}`} disabled=${!!busy} onClick=${() => pick(priv)}><${Icon} name=${icon} />${label}</button>`;
  // (fork) Public: rerolls stay off for this room from then on (server/lobby.js rerollLock; user, 2026-11-13)
  const opt = (priv, icon, label, id) => (priv ? btn(priv, icon, label, id)
    : html`<${Tooltip} text=${t('房间公开或搜寻队友后，不能再重刷本局。' /* en: "Once a room is public or uses Find Teammates, it has no stage setup reroll." */)}>${btn(priv, icon, label, id)}<//>`);
  const short = pw.length < 4;
  return html`<div class=${`rs-access${on ? ' is-private' : ''}`} data-testid="room-access">
    <div class="rs-access__now" ref=${nowRef}>
      <button type="button" class="rs-access__cur" data-testid="room-access-menu" aria-haspopup="true" aria-expanded=${menu ? 'true' : 'false'}
        title=${t('房间权限')} disabled=${!!busy} onClick=${() => setMenu((v) => !v)}><${Icon} name=${on ? 'lock' : 'users'} />${on ? t('私密') : t('公开')}<${Icon} name="chevronDown" /></button>
      ${menu ? html`<div class="rs-access__menu" role="radiogroup" aria-label=${t('房间权限')}>
        ${opt(false, 'users', t('公开'), 'room-public')}${opt(true, 'lock', t('私密'), 'room-private')}
      </div>` : null}
    </div>
    ${on ? html`<label class=${`rs-access__pw${short ? ' is-short' : ''}`} title=${t('修改密码')}>
      <input class="num" data-testid="room-password" value=${pw} maxLength=${4} autoComplete="off" spellCheck=${false} aria-label=${t('修改密码')}
        onFocus=${(e) => e.currentTarget.select()}
        onInput=${(e) => setPw(clean(e.currentTarget.value))}
        onBlur=${commit}
        onKeyDown=${(e) => {
          if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setPw(room.password || ''); setTimeout(() => e.target.blur(), 0); }
        }} />
      <${Icon} name="edit" />
    </label>` : null}
  </div>`;
}

function AiTakeoverToggle({ option, busy, onToggle }) {
  if (!option) return null;
  return html`<div class="ailast">
    <${Tooltip} text=${t('默认关闭。开启后，观战者可在休整期经同房间真人投票接替 AI；继承记录不计个人统计或奖励。')}>
      <button type="button" role="switch" aria-checked=${option.on ? 'true' : 'false'} data-testid="room-ai-takeover"
          class=${`dpick__opt ailast__opt${option.on ? ' is-active' : ''}`} disabled=${!option.editable || !!busy}
          onClick=${() => option.editable && onToggle(!option.on)}>
        <${Icon} name="check" class=${option.on ? 'is-on' : ''} />${t('允许观战者接替 AI')}
      </button>
    <//>
    ${option.editable ? null : html`<span class="t-dim">${t('由创建者设置')}</span>`}
  </div>`;
}

/**
 * ⚙ of the bottom pill (co-op): 同盟设置 — the 模拟难度 (opens 选择模拟协议: the host's 确认, the others' read-only view)
 * and the 「AI 队友最后选择」 switch. Closes on a click outside it or Esc.
 */
function RoomOptions({ option, takeoverOption, onAiTakeover, soloOption = null, room, isHost, busy, onAiLast, onSoloUnlimited, onDifficulty, onClose, version = null }) {
  const large = isLargeRoom(room);
  const info = difficultyInfo(room.mode, room.difficulty);
  const title = soloOption ? t('模拟设置') : t('同盟设置');
  useEffect(() => {
    const away = (e) => { if (!e.target.closest?.('.rs-opts, .rs-pill__gear')) onClose(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    addEventListener('pointerdown', away);
    addEventListener('keydown', onKey);
    return () => { removeEventListener('pointerdown', away); removeEventListener('keydown', onKey); };
  }, []);
  return html`<div class="rs-opts" role="dialog" aria-label=${title}>
    <h4>${title}</h4>
    ${soloOption ? null : html`<div class="rs-opts__row" data-testid="room-opt-difficulty">
      <span class="rs-opts__k">${t('模拟难度')}</span>
      <button type="button" class="rs-opts__diff" disabled=${isHost && !!busy} onClick=${onDifficulty}
          title=${isHost ? t('更改模拟难度') : t('由创建者选择')}>
        <${DifficultyIcon} difficulty=${room.difficulty} />${DIFFICULTY_NAMES[room.difficulty] ? t(DIFFICULTY_NAMES[room.difficulty]) : ''}<span class="num rs-pill__code">${info.code}</span>
        ${isHost ? html`<em>${t('更改')}</em>` : null}
      </button>
      ${isHost ? null : html`<span class="t-dim">${t('由创建者选择')}</span>`}
    </div>`}
    ${!soloOption && version ? html`<div class="rs-opts__row" data-testid="room-opt-version">
      <span class="rs-opts__k">${t('版本')}</span>
      <${Tooltip} text=${version.why}>
        <button type="button" class="rs-opts__diff rs-opts__ver" disabled=${version.disabled} onClick=${version.onOpen}
            title=${version.editable ? t('发起切换版本') : t('由创建者发起')}>
          <${Icon} name="book" />${versionLabel(version.id)}${version.editable ? html`<em>${t('切换')}</em>` : null}
        </button>
      <//>
      ${version.editable ? null : html`<span class="t-dim">${t('由创建者发起')}</span>`}
    </div>` : null}
    ${large ? null : html`<${AiTakeoverToggle} option=${takeoverOption} busy=${busy} onToggle=${onAiTakeover} />`}
    ${soloOption
      ? html`<${SoloUnlimitedToggle} option=${soloOption} busy=${busy} onToggle=${onSoloUnlimited} />`
      : large ? null : html`<${AiLastToggle} option=${option} busy=${busy} onToggle=${onAiLast} />`}
  </div>`;
}

/** A gear (the pill's ⚙, in the place of the event's 快速搜寻: matchmaking is dropped — the maintainer's PR #643 keep / drop list, 2026-10-15). */
function GearGlyph() {
  return html`<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill-rule="evenodd" d="M10.3 2h3.4l.5 2.6 1.9.8 2.2-1.5 2.4 2.4-1.5 2.2.8 1.9 2.6.5v3.4l-2.6.5-.8 1.9 1.5 2.2-2.4 2.4-2.2-1.5-1.9.8-.5 2.6h-3.4l-.5-2.6-1.9-.8-2.2 1.5-2.4-2.4 1.5-2.2-.8-1.9L2 13.7v-3.4l2.6-.5.8-1.9-1.5-2.2 2.4-2.4 2.2 1.5 1.9-.8zM12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z" /></svg>`;
}

/**
 * The big button of the bottom right (开始模拟 / 准备就绪 / 已就绪 / 观战中), styled like 选择模拟协议's. A disabled reason goes in
 * the project's Tooltip around it (review of PR #813: a native title never shows on touch).
 */
function GoButton({ label, onClick, disabled, loading = false, ready = null, icon = null, tone = null }) {
  return html`<button type="button" class=${`proto-start rs-go${ready ? ' is-ready' : ''}`} data-tone=${tone} disabled=${disabled} onClick=${onClick}
      aria-busy=${loading ? 'true' : 'false'}>
    ${ready != null
      ? html`<span class="rs-go__box" aria-hidden="true">${ready ? html`<${Icon} name="check" />` : null}</span>`
      : icon
        // (a spectator's 观战中: its eye in the mark's place, so the label keeps the width — §35.18 review)
        ? html`<span class="rs-go__icon" aria-hidden="true"><${Icon} name=${icon} /></span>`
        : html`<span class="proto-start__mark" aria-hidden="true"><span class="proto-start__rook"><i>[</i><${Icon} name="rook" /><i>]</i></span><small>STRONGHOLD<br />PROTOCOL</small></span>`}
    <span class="proto-start__label">${loading ? html`<${Spinner} size="sm" />` : null}${label}</span>
    <span class="proto-start__deco" aria-hidden="true"></span>
  </button>`;
}

/** How long a version proposal refused as too frequent (RATE) waits before it is sent once more [ASSUMED]. */
const PROPOSE_RETRY_MS = 1200;

/** Room screen component. */
/**
 * (fork) The seat area's content box as CSS variables `--rs-cw` / `--rs-ch` (px) on the element the returned ref is put
 * on, kept current with a ResizeObserver: a co-op room's wide cards take their width from it (room.css .rs-seats--wide),
 * in place of container query units (Firefox ESR 115 and Safari < 16 lack them, client-static.test.js).
 */
function useSeatArea(on) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!on || !el) return undefined;
    const measure = () => {
      const cs = getComputedStyle(el);
      const w = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const h = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      if (w > 0) el.style.setProperty('--rs-cw', `${w}px`);
      if (h > 0) el.style.setProperty('--rs-ch', `${h}px`);
    };
    measure();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [on]);
  return ref;
}

export function RoomScreen() {
  const room = useStore((s) => s.room);
  const me = useStore((s) => s.me, shallowEqual);
  const conn = useStore((s) => s.connection, shallowEqual);
  const [busy, setBusy] = useState(null);
  const alive = useRef(true);
  const inFlight = useRef(false); // synchronous guard against double clicks (state updates are async)
  useEffect(() => () => { alive.current = false; }, []);
  // 名片干员: the operators a seat card can show and the default pool (ui/seatArt.js), one's own pick (a pref the sync
  // engine sends: ui/loadoutSync.js installCardSync), and the outfits the cards wear — this browser's choices and the
  // 「显示其他玩家的皮肤」 switch (docs/SKINS.md)
  useData('chess', 'assets', 'config', 'backups');
  const chess = data.get('chess');
  const backups = data.get('backups');
  // the room version's chess records and 自选编队 pool (ui/seatArt.js cardOperators — the server's cardCharIds)
  const cardList = useMemo(() => cardOperators(data.list('chess'), backups), [chess, backups]);
  const cards = useMemo(() => cardContext(cardList, { pending: !backups }), [cardList, backups]);
  const myCard = useStore((s) => s[CARD_KEY], Object.is, cardStore);
  const localSkins = useStore((s) => s[SKINS_KEY], Object.is, skinsStore);
  const otherSkins = useStore((s) => s.otherSkins !== false, Object.is, settingsStore);
  const dynMode = useDynIllustMode(); // (fork) 动态立绘 (ui/dynCards.js)
  const [picking, setPicking] = useState(false);
  // (fork) the profile icon picker (ui/avatarPicker.js), offered once this server has the icon art
  const [pickingAvatar, setPickingAvatar] = useState(false);
  // (fork, GitHub #87) the 「AI 方案」 popup: the bot id of the seat it was opened from
  const [botInfo, setBotInfo] = useState(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rulesRestored, setRulesRestored] = useState(false);
  useEffect(() => { setRulesRestored(false); }, [room?.code]);
  // (fork) opening the room to strangers asks vanilla or modded first (ui/modsPref.js OpenKindDialog): what to do with the answer
  const [kindAsked, setKindAsked] = useState(null);
  const askKind = (then) => setKindAsked({ then });
  const avatarReady = useAvatarPickerReady();
  // the room whose seats are on screen: a seat card that mounts after its first render is new (an AI teammate added)
  const shownRoom = useRef('');
  useEffect(() => { shownRoom.current = room?.code || ''; });
  // 选择模拟协议 over the room — open, and the host's pick before 确认 (the others read it: the room's difficulty) — and
  // the ⚙ menu
  const [protoOpen, setProtoOpen] = useState(false);
  const [protoPick, setProtoPick] = useState(null);
  const [opts, setOpts] = useState(false);
  useSearchNotice(room, me.playerId);
  // (fork) a Grand Alliance's switch is remembered apart from a normal room's, on by default (DESIGN §90.4)
  const [findMates, setFindMates] = useFindMates(isLargeRoom(room));
  // the host's change of difficulty, told to the others (see the header); never on entering a room or switching rooms
  const seenDiff = useRef(room ? `${room.code}|${room.difficulty}` : '');
  useEffect(() => {
    if (!room) return;
    const key = `${room.code}|${room.difficulty}`;
    const before = seenDiff.current;
    seenDiff.current = key;
    if (!before || before === key || !before.startsWith(`${room.code}|`) || room.hostId === me.playerId) return;
    const name = DIFFICULTY_NAMES[room.difficulty] ? t(DIFFICULTY_NAMES[room.difficulty]) : room.difficulty;
    toast(t('创建者已将模拟难度改为「{name}」', { name }), 'info');
  }, [room?.code, room?.difficulty]);
  // official versions (DESIGN §35.23): the room's switch is told to everybody (the host's own page included — a vote's
  // result arrives later than the pick); never on entering a room or switching rooms
  const versions = useStore((s) => s.versions);
  const myLobby = useStore(lobbyVersion);
  const serverDefault = useStore(serverDefaultVersion);
  const [versionOpen, setVersionOpen] = useState(false);
  const seenVersion = useRef(room ? `${room.code}|${roomVersion(room)}` : '');
  useEffect(() => {
    if (!room) return;
    const key = `${room.code}|${roomVersion(room)}`;
    const before = seenVersion.current;
    seenVersion.current = key;
    if (!before || before === key || !before.startsWith(`${room.code}|`)) return;
    setVersionOpen(false);
    toast(t('同盟已切换到「{version}」', { version: versionLabel(roomVersion(room)) }), 'success');
  }, [room?.code, room?.version]);
  // the room sees one's pick once the server has it (seats[].card): ui/loadoutSync.js installCardSync sends it after
  // every pick, welcome and content change and retries a RATE / TIMEOUT / OFFLINE refusal (review of PR #813)
  const pickCard = (charId) => { setCard(charId); setPicking(false); };

  // (fork) room chat (ui/chatLog.js): the seat bubbles — match chat's store.emotes and its rule (each player's newest, for
  // its time) — and the page's mutes; the operator's SP_CHAT=0 shows none of it
  const emotes = useStore((s) => s.emotes);
  const chatMute = useStore((s) => s.chatMute);
  const bubbles = activeBubbles(emotes, Date.now(), EMOTE_BUBBLE_MS);
  useTicker(bubbles.size ? 500 : 0);
  // (fork) the wide cards' seat area, measured (room.css --rs-cw / --rs-ch): their width follows it
  const seatsRef = useSeatArea(!!room && room.mode !== 'solo');
  // (fork) the animated cards' lobby voices (ui/lobbyVoice.js): the seats whose card plays its illustration on this screen
  const voiceCards = room ? normalizeSeats(room).map((s) => {
    if (!s || s.isBot || !s.playerId) return null;
    const op = seatOperator(s, cards, { myId: me.playerId, myCard });
    return op && cardAnimates(dynMode, s.playerId === me.playerId) ? { id: String(s.playerId), charId: op.chess.charId, ownerId: s.playerId } : null;
  }).filter(Boolean) : [];
  useLobbyVoice({ roomCode: room?.code || null, cards: voiceCards, myId: me.playerId != null ? String(me.playerId) : null, seatsRef });
  if (!room) return null;
  const chatOn = !room.chatOff;
  const online = conn.status === 'online';
  const coop = room.mode !== 'solo';
  const facts = roomFacts(room, me.playerId);
  const myReady = !!facts.mine?.ready;
  const info = difficultyInfo(room.mode, room.difficulty);

  /** Runs one request at a time; resolves true once the server took it (false: not sent, or refused — toasted). */
  const run = async (kind, fn) => {
    if (inFlight.current) return false;
    if (!online) { toast(t('连接中断，请稍候重试'), 'warn'); return false; }
    inFlight.current = true;
    setBusy(kind);
    try { await fn(); return true; } catch (err) { toastError(err); return false; } finally {
      inFlight.current = false;
      if (alive.current) setBusy(null);
    }
  };

  // the strategy draft's 确认选择 sound on ready (gameActions SUCCESS_SFX g.band), 'back' on cancel — as the HUD's g.ready
  const toggleReady = () => run('ready', async () => { const on = !myReady; await net.request('room.ready', { ready: on }); audio.sfx(on ? 'confirm' : 'back'); });
  const start = () => run('start', () => net.request('room.start', {}));
  // (fork) the AI is named in this client's language (GitHub #89)
  const addBot = () => run('add', () => net.request('room.addBot', { lang: getLang() }));
  const removeBot = (seat) => run(`rm${seat}`, () => net.request('room.removeBot', { seat }));
  // (fork, GitHub #107) an AI seat's bot profile, and 「用 AI 填满空位」 (named in this client's language like addBot)
  const setBot = (seat, bot) => run(`bot${seat}`, () => net.request('room.setBot', { seat, bot }));
  const fillBots = (preset) => run('fill', () => net.request('room.fillBots', { preset, lang: getLang() }));
  // the host removes a human before the match (community report #17): asked first; the player may join again. The
  // confirmed player's id goes along: if they left and someone else took the seat meanwhile, the server refuses it.
  const kick = async (seat, name, playerId) => {
    if (inFlight.current) return;
    const ok = await confirmDialog({ title: t('移出同盟'), text: t('确定将「{name}」移出同盟吗？对方可以凭同盟密钥重新加入。', { name: name || t('博士') }), okText: t('移出'), danger: true });
    if (ok) run(`kick${seat}`, () => net.request('room.kick', { seat, playerId }));
  };
  const setDifficulty = (difficulty) => run('diff', () => net.request('room.setDifficulty', { difficulty }));
  const setAiTakeover = (on) => run('aihandover', () => net.request('room.setAiTakeover', { on }));
  const setAiLast = (on) => run('ailast', () => net.request('room.setAiPicksLast', { on }));
  const setRules = (partial) => run('rules', () => net.request('room.setRules', { rules: partial }));
  // (fork) a large room (shared/largeRoom.js): the list switch, sitting elsewhere, the host's seat swap (two taps)
  const setLock = (on, password, kind) => run('lock', () => net.request('room.setLock', { on, ...(on && password ? { password } : {}), ...(!on && kind ? { kind } : {}) }));
  // (fork) One for All (ui/largeRooms.js StrategySwitch): the host's strategy mode; nobody is un-readied, a search restarts
  const setOneForAll = (on) => run('ofa', () => net.request('room.setOneForAll', { on }));
  const [swapFrom, setSwapFrom] = useState(null);
  // this page's own squad moves (shared/largeRoom.js squadMoveWait, the server's rule): the join button shows the wait
  const moveLog = useRef([]);
  const [moveWait, setMoveWait] = useState(0);
  useEffect(() => {
    if (!(moveWait > 0)) return undefined;
    const id = setTimeout(() => setMoveWait(squadMoveWait(moveLog.current, Date.now())), Math.min(moveWait, 250));
    return () => clearTimeout(id);
  }, [moveWait]);
  const moveSquad = (squad) => run(`sq${squad}`, async () => {
    if (squadMoveWait(moveLog.current, Date.now()) > 0) return;
    try {
      await net.request('room.moveSeat', { squad });
    } finally {
      // a refused move (RATE: the server counted moves this page did not, e.g. before a reload) waits too
      moveLog.current = squadMoveLog(moveLog.current, Date.now());
      if (alive.current) setMoveWait(squadMoveWait(moveLog.current, Date.now()));
    }
  });
  const myIndex = facts.seats.findIndex((x) => x && x.playerId === me.playerId);
  const mySquad = myIndex >= 0 ? squadOfSeat(myIndex) : null;
  const swap = (a, b) => {
    if (a == null || b == null) { setSwapFrom(a); return; }
    setSwapFrom(null);
    run('swap', () => net.request('room.swapSeats', { a, b }));
  };
  // the room is the authority; the lobby card reads the same pref the next time this browser creates a solo room
  const setSoloUnlimited = async (on) => {
    const sent = await run('solofree', () => net.request('room.setSoloUnlimited', { on }));
    if (sent) savePref('lobby.soloUnlimited', on === true);
  };
  // spectator seats: the host frees one; a spectator takes a free player seat with room.join of this room
  const removeSpectator = (playerId) => run(`rs${playerId}`, () => net.request('room.removeSpectator', { playerId }));
  const sit = () => run('sit', () => net.request('room.join', { code: room.code, ...(room.test ? { testAck: true } : {}) }));
  const leave = async () => {
    if (inFlight.current) return;
    const othersHere = facts.humans.some((s) => s.playerId !== me.playerId);
    if (facts.isHost && othersHere) {
      const ok = await confirmDialog({ title: t('离开同盟'), text: t('你是同盟的创建者，离开后创建者身份将移交或同盟解散。确定离开吗？'), okText: t('离开'), danger: true });
      if (!ok) return;
    }
    inFlight.current = true;
    setBusy('leave');
    try {
      await net.request('room.leave', {});
    } catch (err) {
      if (err?.code !== 'NOT_IN_ROOM') toastError(err);
    } finally {
      // Leaving locally is always safe: the server either confirmed or no longer has us in the room.
      store.set({ room: null, match: emptyMatch() });
      inFlight.current = false;
      if (alive.current) setBusy(null);
    }
  };

  const statusLine = !online
    ? html`<span class="t-orange"><${Icon} name="wifiOff" />${t('连接中断，正在重连…')}</span>`
    : facts.spectating
      ? html`<span class="t-lo"><${Icon} name="eye" />${t('观战中 · 不占博士席位，模拟开始后可切换观看各位博士')}</span>`
    : !coop
      ? html`<span class="t-mint">${t('*模拟协议已就绪，准许进入模拟')}</span>`
    : room.searching
      ? html`<${SearchStatus} room=${room} facts=${facts} />`
    : facts.versionRoom && !facts.contentReady
      ? html`<span class="t-lo">${t('等待所有博士载入「{version}」的数据', { version: versionLabel(roomVersion(room)) })}</span>`
    : facts.needsContent && !facts.contentReady
      ? html`<span class="t-lo">${t('等待所有博士载入房间的插件内容')}</span>`
    : facts.isHost
      ? facts.canStart
        ? html`<span class="t-mint">${t('*同盟人数达标，准许进入模拟')}</span>`
        : html`<span class="t-lo">${t('等待所有博士准备就绪')}</span>`
      : myReady
        ? html`<span class="t-mint">${t('已就绪 · 等待创建者开始模拟')}</span>`
        : html`<span class="t-lo">${t('准备就绪后，创建者即可开始模拟')}</span>`;

  const copy = async (what) => {
    // the copied link carries an invitation line (#103): 「{name}邀请你加入卫戍协议：盟约【{difficulty}】」 — with the
    // version's name for another official version (DESIGN §35.23)
    const params = { name: me.name ?? '', difficulty: DIFFICULTY_NAMES[room.difficulty] ? t(DIFFICULTY_NAMES[room.difficulty]) : '' };
    const invite = roomVersion(room) !== DEFAULT_VERSION
      ? t('{name}邀请你加入卫戍协议：盟约·{version}【{difficulty}】', { ...params, version: versionLabel(roomVersion(room)) })
      : t('{name}邀请你加入卫戍协议：盟约【{difficulty}】', params);
    const ok = await copyText(what === 'code' ? room.code : `${inviteLink(room.code)} ${invite}`);
    if (ok) toast(what === 'code' ? t('已复制同盟密钥 {code}', { code: room.code }) : t('已复制邀请链接'), 'success');
    else toast(t('复制失败，请手动复制'), 'warn');
  };
  // 选择模拟协议 over the room: the host picks and sends the difficulty on 确认 (nothing to send when it did not change —
  // unless a plugin mode is on, which picking a difficulty leaves: server/lobby.js setDifficulty); it closes only once the
  // server took it, and the accepted pick becomes the remembered difficulty (`lobby.difficulty`, the one 创建同盟 and
  // 独立模拟's 选择模拟协议 start from — README / PLAYING 难度沿用上次选的). Everybody else opens it read-only.
  const openProto = () => { setOpts(false); setProtoPick(room.difficulty); setProtoOpen(true); };
  const closeProto = () => { setProtoOpen(false); setProtoPick(null); };
  const pluginMode = room.content?.modeId ? (room.content.modes || []).find((m) => m.id === room.content.modeId)?.name || room.content.modeId : null;
  const confirmDifficulty = async () => {
    const d = protoPick || room.difficulty;
    if (d === room.difficulty && !pluginMode) { closeProto(); return; }
    if (!(await setDifficulty(d))) return;
    savePref('lobby.difficulty', d);
    // the plugin mode is gone: said, as a same-difficulty 确认 changes nothing else the host sees (§35.51; §35.18's nit)
    if (pluginMode) toast(t('已退出插件模式「{name}」', { name: pluginMode }), 'info');
    if (alive.current) closeProto();
  };
  // the difficulties the room's version offers (its config's modes, versions.js) — the page shows that version's data
  // once it is loaded; until then (or for a gameplay plugin room's own modes) all four
  const protoDifficulties = offeredDifficulties(pageVersion() === roomVersion(room) ? getConfig() : null, room.mode);
  const protoHint = pluginMode
    ? t('确认后将退出插件模式「{name}」', { name: pluginMode })
    : facts.humans.length > 1 ? t('更改难度后，其他博士需要重新准备就绪') : '';
  const aiLast = aiLastOption(room, me.playerId);
  const soloTimed = soloTimedOf(pageVersion() === roomVersion(room) ? getConfig() : null, roomVersion(room));
  const soloOpt = soloUnlimitedOption(room, me.playerId, soloTimed);
  const soloBrief = soloTimeMsgid('brief', { timed: soloTimed, unlimited: room.soloUnlimited === true });
  const modeName = isLargeRoom(room) ? t('大同盟') : coop ? t('同盟模拟') : t('独立模拟'); // (fork) 大同盟 en: "Grand Alliance"
  // the room's version (DESIGN §35.23): the pill and ⚙'s row on a server that enables versions (or in a version room)
  const vote = versionVoteOf(room);
  const curVersion = roomVersion(room);
  // (fork) a large room plays the default version only (shared/largeRoom.js): no switch
  const showVersion = !isLargeRoom(room) && (Array.isArray(versions) || curVersion !== DEFAULT_VERSION);
  const versionWhy = !online ? t('连接中断，请稍候重试')
    : vote ? t('切换版本投票进行中，请等投票结束')
    : facts.modded ? t('请先关闭改变玩法的插件')
    : !Array.isArray(versions) || versions.length < 2 ? t('本服务器只启用了这一个版本') : null;
  const versionEditable = facts.isHost && !facts.spectating && !room.inMatch;
  // the room's version is not this browser's lobby choice: the banner says leaving restores it (on a short screen, where
  // the banner gives its room to the seats, the pill's tooltip says it)
  const bannerText = curVersion !== myLobby && Array.isArray(versions) ? t('本房间为「{room}」，离开后恢复你的大厅版本「{mine}」', { room: versionLabel(curVersion), mine: versionLabel(myLobby) }) : null;
  const versionCtl = showVersion ? {
    id: curVersion, editable: versionEditable, why: [versionEditable ? versionWhy : t('由创建者发起'), bannerText].filter(Boolean).join(' · ') || null,
    disabled: versionEditable ? !!versionWhy || !!busy : !Array.isArray(versions),
    onOpen: () => { setOpts(false); setVersionOpen(true); },
  } : null;
  // (a switch makes every page send its settings again, which share the server's budget of heavy messages with
  // room.proposeVersion: a RATE right after one is tried once more a moment later; the server's own 5 s pause after a
  // declined or expired vote answers RATE again and is told)
  const proposeVersion = async (version) => {
    const send = () => net.request('room.proposeVersion', { version });
    const sent = await run('version', async () => {
      try { await send(); } catch (err) {
        if (err?.code !== 'RATE') throw err;
        await new Promise((r) => setTimeout(r, PROPOSE_RETRY_MS));
        await send();
      }
    });
    if (sent && alive.current) setVersionOpen(false);
  };

  // (fork) rs--chat: the room chat is on (room.css keeps the phone's chat button clear of the seat cards)
  return html`<div class=${`screen room-screen rs${coop ? '' : ' rs--solo'}${coop && chatOn ? ' rs--chat' : ''}`} style=${`--d-color:${DIFFICULTY_COLORS[room.difficulty] || 'var(--amber)'}; --n:${facts.seats.length}`}>
    <div class="rs__bg" aria-hidden="true"></div>
    <header class="topbar rs-top">
      <div class="topbar__left rs-top__left">
        <${Tooltip} text=${t('离开同盟')} placement="bottom">
          <button type="button" class="rs-exit" disabled=${busy === 'leave'} onClick=${leave} aria-label=${t('离开同盟')}><${Icon} name="exit" /></button>
        <//>
        <div class="rs-clock">
          <b>${modeName}${isLargeRoom(room) && room.oneForAll ? html`<${OneForAllTag} class="rs-clock__ofa" />` : null}${room.test ? html` <${TestMark} />` : null}<${VersionTag} room=${room} class="rs-clock__ver" />
            ${pluginMode ? html`<span class="rs-clock__sep"></span><span class="room-mode" data-testid="room-mode">${pluginMode}</span>` : null}</b>
          <span class="rs-clock__ping"><span class="sr-only">${t('当前延迟')}</span><${PingPill} ms=${conn.ping} online=${online} /><${OnlinePill} /></span>
        </div>
        <div class="rs-tools">
          <${Button} variant="secondary" size="sm" square=${true} icon="chart" class="stats-entry" onClick=${openStats} title=${t('统计数据')} aria-label=${t('统计数据')} />
          <${SettingsButton} class="room-settings" variant="secondary" square=${true} />
          <${GuideButton} class="room-guide" variant="secondary" square=${true} />
          <${DiscordButton} class="room-discord" variant="secondary" square=${true} />
        </div>
        <${PluginTag} room=${room} myId=${me.playerId} />
      </div>
      <div class="rs-top__right">
        <${LoadoutButton} from="room" size="md" class="hub-plate hub-plate--loadout rs-loadout room-loadout" label=${t('干员调配')} />
        ${isLargeRoom(room) ? html`<${RoomAccess} room=${room} isHost=${facts.isHost && !facts.spectating} busy=${busy} onLock=${setLock} askKind=${askKind} />` : null}
        ${coop ? html`<div class="rs-key">
          <span class="rs-key__k" title=${t('同盟密钥')}><${Icon} name="key" /></span>
          <b class="rs-key__code num selectable" aria-label=${t('同盟密钥 {code}', { code: room.code })}>${room.code}</b>
          <button type="button" class="rs-key__copy" onClick=${() => copy('code')} title=${t('复制密钥')} aria-label=${t('复制密钥')}><${Icon} name="copy" /></button>
          <button type="button" class="rs-key__link" onClick=${() => copy('link')} title=${t('复制链接')} aria-label=${t('复制链接')}><${Icon} name="link" /></button>
        </div>` : html`<div class="rs-key rs-key--solo"><${MicroLabel}>SINGLE OPERATOR<//><span>${t('仅限 1 名博士')}</span></div>`}
      </div>
    </header>

    <main ref=${seatsRef} class=${`seats rs-seats${coop ? ' rs-seats--wide' : ' seats--solo'}${isLargeRoom(room) ? ' rs-seats--large' : ''}`}>
      ${squadGroups(room, facts, facts.seats.map((s, i) => {
        const op = seatOperator(s, cards, { myId: me.playerId, myCard });
        // the player's outfit for that operator (header "Outfits"); null = the default art
        const skin = op ? seatCardSkin(s, op.chess.charId, { myId: me.playerId, localSkins, players: facts.occupied, otherSkins }) : null;
        // (fork) that seat's outfit for the operator (undefined for one's own seat: the own choice applies by itself);
        // `plain` is the default portrait, the fallback when the outfit's picture fails to load
        const outfit = op ? outfitOptsOf(op.chess.charId, s.playerId) : undefined;
        const art = op ? chessPortraitUrl(data.get('assets'), op.chess, { skin, ...outfit }) : null;
        const plain = op ? chessPortraitUrl(data.get('assets'), op.chess, { outfit: null }) : null;
        // the card shows the full art (the solo room's tall card too; SeatCard fullArt)
        const full = op ? chessFullArtUrl(data.get('assets'), op.chess, { skin, ...outfit }) : null;
        const fullPlain = op ? chessFullArtUrl(data.get('assets'), op.chess, { outfit: null }) : null;
        // (fork) the card's animated illustration (ui/dynCards.js; the result card's rules, D5): the room card's operator
        // in the seat's outfit, when 动态立绘 lets this card play it
        const dyn = op ? cardArtOf(op.chess, s.playerId) : null;
        return html`<${SeatCard} key=${s ? `p${s.playerId}` : `e${i}`} seat=${s} index=${i} room=${room} facts=${facts}
          illust=${dyn ? { art: dyn, animate: cardAnimates(dynMode, s.playerId === me.playerId) } : null}
          myId=${me.playerId} busy=${busy} onAddBot=${addBot} onFillBots=${fillAiShown(room, facts) ? fillBots : null} onRemoveBot=${removeBot} onSetBot=${setBot} onKick=${kick} onInvite=${() => copy('code')}
          portrait=${art} fullArt=${full} fullArtDefault=${fullPlain} botAvatar=${chessAvatarUrl(data.get('assets'), { charId: botCharId(s) }, { outfit: null })}
          portraitDefault=${art && plain !== art ? plain : null} operator=${op?.chess} onPickCard=${() => setPicking(true)} onPickAvatar=${avatarReady ? () => setPickingAvatar(true) : null}
          fresh=${shownRoom.current === room.code} onMoveSquad=${moveSquad} mySquad=${mySquad} moveWait=${moveWait} swapFrom=${swapFrom} onSwap=${swap}
          bubble=${s ? bubbles.get(s.playerId) || null : null} chatOn=${chatOn} muted=${!!s && chatMuted(chatMute, s.playerId)} onBotInfo=${setBotInfo} />`;
      }))}
      ${coop ? null : html`<aside class="solo-brief rs-brief brackets">
        <${MicroLabel} tone="mint">BRIEFING<//>
        <h2>${DIFFICULTY_NAMES[room.difficulty] ? t(DIFFICULTY_NAMES[room.difficulty]) : ''} <span class="num t-dim">${info.code}</span></h2>
        <p>${info.desc}</p>
        <ul>
          ${info.effects.map((e) => html`<li key=${e}>${e}</li>`)}
          <li>${t('共')} <b class="num">${info.rounds}</b> ${tc('rounds', '回合')}${info.hidden ? t('，满足条件时进入隐秘核心') : ''}</li>
          ${soloBrief ? html`<li>${t(soloBrief)}</li>` : null}
        </ul>
      </aside>`}
    </main>
    <${SpectatorBar} facts=${facts} myId=${me.playerId} busy=${busy} onRemove=${removeSpectator} onSit=${sit} />
    <${VersionVote} room=${room} />
    ${bannerText ? html`<p class="rs-verbanner" data-testid="version-banner"><${Icon} name="info" />${bannerText}</p>` : null}

    <footer class="room-bar rs-foot">
      <div class="rs-foot__left">${coop && chatOn ? html`<${RoomChat} room=${room} myId=${me.playerId} seated=${!!facts.mine} online=${online} />` : null}</div>
      <div class="rs-foot__center">
        <p class="rs-hint">${coop ? html`<span class="rs-ready num" title=${t('已就绪')}>${facts.humans.map((s) => html`<${Icon} key=${s.playerId} name="user" class=${facts.isReady(s) ? 'is-on' : ''} />`)}<b>${facts.readyHumans}</b>/${facts.humans.length}</span>` : null}<span class="room-bar__status">${statusLine}</span></p>
        <div class="rs-pill">
          <button type="button" class=${`rs-pill__diff${facts.isHost ? '' : ' is-ro'}`} disabled=${facts.isHost && !!busy} onClick=${openProto}
            title=${facts.isHost ? t('更改模拟难度') : t('由创建者选择')}><${DifficultyIcon} difficulty=${room.difficulty} />${DIFFICULTY_NAMES[room.difficulty] ? t(DIFFICULTY_NAMES[room.difficulty]) : ''}<span class="num rs-pill__code">${info.code}</span></button>
          ${versionCtl ? html`<${Tooltip} text=${versionCtl.why} class="rs-pill__version"><button type="button" class=${`rs-pill__ver${versionCtl.editable ? '' : ' is-ro'}`} data-testid="room-version"
            disabled=${versionCtl.disabled} onClick=${versionCtl.onOpen} aria-label=${t('游戏版本：{name}', { name: versionLabel(curVersion) })}><${Icon} name="book" /><span class="rs-pill__vername">${versionLabel(curVersion)}</span></button><//>` : null}
          ${isLargeRoom(room) ? html`<${StrategySwitch} on=${room.oneForAll === true} onPick=${setOneForAll} editable=${facts.isHost && !facts.spectating && !room.inMatch}
            busy=${!!busy || !online} class="rs-pill__ofa" />` : null}
          <${RulesButton} room=${room} open=${rulesOpen} onOpen=${() => { setOpts(false); setRulesOpen(true); setRulesRestored(false); }} />
          ${aiLast || soloOpt ? html`<button type="button" class=${`rs-pill__gear${opts ? ' is-on' : ''}`} onClick=${() => setOpts((v) => !v)} title=${aiLast ? t('同盟设置') : t('模拟设置')} aria-label=${aiLast ? t('同盟设置') : t('模拟设置')}
            aria-expanded=${opts ? 'true' : 'false'}><${GearGlyph} /></button>` : null}
          ${opts && (aiLast || soloOpt) ? html`<${RoomOptions} takeoverOption=${aiTakeoverOption(room, me.playerId)} onAiTakeover=${setAiTakeover} option=${aiLast} soloOption=${soloOpt} room=${room} isHost=${facts.isHost} busy=${busy} onAiLast=${setAiLast}
            onSoloUnlimited=${setSoloUnlimited} onDifficulty=${openProto} onClose=${() => setOpts(false)} version=${versionCtl} />` : null}
        </div>
        <${RulesStatusNote} rules=${roomRules(room)} restored=${rulesRestored} />
      </div>
      <div class="room-bar__right rs-foot__right">
        <${SearchBar} room=${room} facts=${facts} findMates=${findMates} setFindMates=${setFindMates} />
        ${facts.isHost && canFindMates(room, facts) && (findMates || room.searching)
          ? html`<${SearchButton} room=${room} facts=${facts} busy=${busy} online=${online} run=${run} askKind=${askKind} Go=${GoButton} />`
          : facts.isHost
          ? html`<${Tooltip} text=${facts.canStart ? null : vote ? t('切换版本投票进行中，请等投票结束') : !facts.contentReady ? (facts.versionRoom ? t('仍有博士未载入「{version}」的数据', { version: versionLabel(curVersion) }) : t('仍有博士未载入房间的插件内容')) : t('仍有博士未准备就绪')}>
              <${GoButton} label=${t('开始模拟')} loading=${busy === 'start'} disabled=${!facts.canStart || !online || busy === 'start' || !!vote} onClick=${start} />
            <//>`
          : facts.spectating
            ? html`<${GoButton} label=${t('观战中')} icon="eye" disabled=${true} />`
          : html`<${Tooltip} text=${!myReady && facts.myContent !== 'ready' ? (facts.versionRoom ? t('「{version}」的数据载入并通过校验后才能准备', { version: versionLabel(curVersion) }) : t('房间的插件内容载入并通过校验后才能准备')) : null}>
              <${GoButton} label=${myReady ? t('已就绪') : t('准备就绪')} ready=${myReady} loading=${busy === 'ready'}
                disabled=${!online || !facts.mine || busy === 'ready' || (!myReady && facts.myContent !== 'ready')} onClick=${toggleReady} />
            <//>`}
      </div>
    </footer>
    ${picking ? html`<${CardPicker} current=${myCard} list=${cardList} m=${data.get('assets')} localSkins=${localSkins} onPick=${pickCard} onClose=${() => setPicking(false)} />` : null}
    ${pickingAvatar ? html`<${AvatarPicker} onClose=${() => setPickingAvatar(false)} />` : null}
    <${RoomRules} room=${room} isHost=${facts.isHost} busy=${busy} open=${rulesOpen} onClose=${() => setRulesOpen(false)} onSet=${setRules} onRestored=${setRulesRestored} />
    <${OpenKindDialog} open=${!!kindAsked} hasRules=${rulesInForce(room.rules).length > 0} onClose=${() => setKindAsked(null)}
      onPick=${(kind) => { setKindAsked(null); kindAsked?.then(kind); }} />
    <${BotInfoModal} open=${botInfo != null} current=${botInfo} onClose=${() => setBotInfo(null)} />
    ${protoOpen ? facts.isHost
      ? html`<${ProtocolSelect} roomMode=${room.mode} difficulty=${protoPick || room.difficulty} onDifficulty=${setProtoPick} onClose=${closeProto}
          onCreate=${confirmDifficulty} busy=${busy === 'diff' ? 'create' : null} online=${online} action=${t('确认')} hint=${protoHint} difficulties=${protoDifficulties} />`
      : html`<${ProtocolSelect} roomMode=${room.mode} difficulty=${room.difficulty} onDifficulty=${() => {}} onClose=${closeProto}
          online=${online} readOnly=${true} difficulties=${protoDifficulties} />` : null}
    ${versionOpen && versionCtl ? html`<${VersionPicker} mode="room" versions=${versions || [{ id: curVersion, roomModes: [room.mode] }]} current=${curVersion}
      serverDefault=${serverDefault} roomMode=${room.mode} editable=${versionEditable && !versionWhy} busy=${busy === 'version'}
      note=${versionEditable ? versionWhy || (facts.humans.length > 1 ? t('其他博士同意后才会切换；切换后需要重新准备。') : null) : t('由创建者发起')}
      onPick=${proposeVersion} onClose=${() => setVersionOpen(false)} />` : null}
  </div>`;
}

/** Persistent across room/game routes, including spectators who never consent. */
export function TrustedNotice() {
  const state = useStore(s => s);
  const room = state.room, cs = room?.content?.cs, trusted = room?.content?.trusted;
  const seat = room?.seats?.find(s => s && s.playerId === state.me?.playerId);
  const [dismissed,setDismissed] = useState(null);
  const [busy,setBusy] = useState(false);
  const [review,setReview] = useState(false);
  const choose = async accept => {
    setBusy(true);
    try {
      if (seat) await net.request('room.consent',{cs,accept});
      rememberScriptConsent(cs,accept);
      setDismissed(cs); setReview(false);
      if (accept && trusted.plugins.some(p => p.permissions.includes('trusted.page'))) {
        const url = new URL(location.href); url.searchParams.set('cs',cs); url.searchParams.set('room',room.code);
        location.assign(url.href); return;
      }
      store.set({room:{...store.get().room}}); // wake the content loader after local persistence
    } catch (e) { toastError(e); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    if (trusted && seat && hasScriptConsent(cs) && !trusted.consent?.[seat.seat] && !room.inMatch) {
      net.request('room.consent',{cs,accept:true}).catch(toastError);
    }
  },[cs,seat?.seat,!!trusted?.consent?.[seat?.seat]]);
  if (!trusted) return null;
  return html`<aside class="trusted-banner" data-testid="trusted-banner">
    <strong>${t('受信任插件')}</strong>
    <button onClick=${() => setReview(true)}>${t('查看风险与同意状态')}</button>
    <${Modal} open=${review || (dismissed !== cs && !hasScriptConsent(cs))} title=${t('受信任插件')} tone="red" closeOnBackdrop=${false}
      onClose=${() => room.inMatch ? setReview(false) : choose(false)} actions=${html`<${Button} disabled=${busy} onClick=${() => choose(false)} data-testid="script-decline">${t('拒绝')}<//>
        <${Button} disabled=${busy} onClick=${() => choose(true)} data-testid="script-accept">${t('同意运行')}<//>`}>
      <p>${t('它可以完全控制你的游戏页面')}</p>
      <p>${t('仅在你信任所有作者及以下代码时同意。换了内容组合需要重新同意。')}</p>
      <ul>${trusted.plugins.map(p => html`<li key=${p.id}><strong>${p.id} ${p.version}</strong>
        <p>${t('作者：{authors}',{authors:(p.authors || []).join(', ') || '—'})}</p>
        <p class="trusted-hash">SHA-256: ${p.hash}</p><p>${t('权限：{permissions}',{permissions:p.permissions.join(', ')})}</p></li>`)}</ul>
    <//>
  </aside>`;
}
