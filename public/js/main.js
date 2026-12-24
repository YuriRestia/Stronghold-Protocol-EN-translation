// Client entry: boot (fonts, identity, socket), net → store wiring, router, global overlays.
//
// Router (derived from the store, no URL routes):
//   not entered            → Title
//   m.public.phase ≠ LOBBY → Game (screens/game.js: briefing / band draft / match / result by phase)
//   room.inMatch           → Game (match starting, m.public on its way)
//   in a room              → Room
//   otherwise              → Lobby
// Deep link `?room=CODE`: remembered at boot, auto-joined once the player has entered and the
// session is online (after a short grace period in case the server restores a room on resume).
// Reloading a tab that already passed the title re-enters automatically (sessionStorage flag) and
// resumes the server session with the saved token; stale room/match state is dropped if the
// server does not re-push it within RESTORE_GRACE_MS after `welcome`. Boot waits for
// `identity.init()` (which token this tab may use without stealing another live tab's session)
// before the first connect; a page restored from the back/forward cache reloads.
// A `welcome` with a NEW playerId (the server restarted / the session expired) while a room or match was on screen:
// toast 「服务器会话已重置，上一局模拟已结束」 (store.js sessionResetNotice) and return to the lobby with nothing stale.
//
// Shared modules are imported relatively ('../../shared/…' resolves to /shared/… in the browser).
// Multi-device support (ui/device.js + css/devices.css): feature classes on <html>, no page zoom, safe areas, rotation
// re-layout; ui/compat.js polyfills are imported before anything else.
// 干员调配 (DESIGN §16): an overlay over any route (<LoadoutHost/>, opened from lobby / room / briefing); its loadout is
// kept in sync with the server by installLoadoutSync (room.loadout after every welcome and edit), its 干员持有 tab's
// not-owned list (0.2.0 补位) by installOwnershipSync (room.ownership, likewise), the 自选编队 picks (0.2.0 DIY) by
// installDiySync (room.diy, likewise; it also keeps welcome.diyKitted for the picker).
// Game data: every text of the game is static data (/data/*.json) downloaded once per page; the in-match files are
// warmed in the background as soon as the player is in a room (warmGameData), before the match needs them.
// Language (ui/lang.js, docs/I18N.md): chosen before the first render (initLang); App re-renders on a switch (useLang).
// Server texts are translated on arrival: m.toast / m.ticker frames (msgid + params, or the text as a msgid; a
// config.broadcasts line from its id + args), error codes (ui/toasts.js describeError) and room.closed reasons.
// Cosmetic plugins (DESIGN §32 P1a): installContent (content.js) lays the room's visual set and the player's personal
// plugins over the art manifest every screen reads. Gameplay plugins (§32.6): installContentSet (content.js) downloads and
// checks a room's content set and makes it the data every screen and the battle runner read.
// Official versions (DESIGN §35.23, versions.js): welcome.versions turns the lobby's version switch on; installContentSet
// also loads and checks the version the page shows (the lobby's choice, a room's version). A room whose version changes
// while a result is on screen drops that result (the server dropped the room's replay: its chess ids are the old
// version's), and a result that arrives after the room is gone keeps the version its frames name (m.result / m.public
// `version`, versions.js matchFrameVersion), also on a freshly loaded page that never saw the room.

// Polyfills first (older Safari / Firefox ESR): every module evaluated after this one sees them.
import './ui/compat.js';
import { ReleaseNotesHost } from './ui/releaseNotes.js';
import { render } from '../vendor/preact.module.js';
import { useErrorBoundary } from '../vendor/hooks.module.js';
import { html, UiHosts, Button, MicroLabel, closeAllDialogs } from './ui/components.js';
import { ConnectionBanner } from './ui/connBanner.js';
import { ToastHost, toast, toastError, describeError } from './ui/toasts.js';
import { TermTipHost } from './ui/termTip.js';
import { MaintenanceBar, applyMaintenance, clearMaintenance } from './ui/maintenance.js';
import { parseNews } from '../../shared/news.js';
import { net, identity, NetError, regions } from './net.js';
// (fork) the restored profile icon rides on the first hello (ui/avatars.js sets net.avatar when it loads)
import './ui/avatars.js';
import { PHASE } from '../../shared/constants.js';
import { store, useStore, emptyMatch, selectRoute, sessionResetNotice, isSpectating } from './store.js';
import { nextBubbleSeq, chatEntry, chatMuted } from './chatState.js';
import { installRoomChat, roomChatOnState } from './roomChat.js';
import { data } from './data.js';
import { GAME_FILES } from './ui/gameComponents.js';
import { TitleScreen, sanitizeName } from './screens/title.js';
import { LobbyScreen, rememberRoom, parseRoomParam, joinKnown } from './screens/lobby.js';
import { RoomScreen, TrustedNotice } from './screens/room.js';
import { GameScreen } from './screens/game.js';
import { preloadBootArt } from './ui/protocolBoot.js';
import { playEntryFilm, watchTitleReturns } from './ui/entryFilm.js';
import { afterOpening } from './ui/dynCards.js';
import { loadLater } from './loadLater.js';
import { audio, installAudio } from './audio.js';
import { installLobbyMedia } from './ui/lobbyMedia.js';
import { settingsStore } from './ui/settings.js';
import { GuideHost } from './ui/guide.js';
import { installDeviceSupport, useFullscreen, useScreenWakeLock } from './ui/device.js';
import { isCombatPhase } from './ui/gameLogic/phases.js';
import { registerImportedAssetWorker } from './assetCache.js';
import { LoadoutHost } from './screens/loadout.js';
import { StatsHost, useStatsOpen } from './screens/stats.js';
import { CoveredVersionVote } from './ui/versionVote.js';
import { installRehearsal } from './battle/rehearsal.js';
import { installBotHost } from './battle/botHost.js';
import { recordResult, installStatsRecorder } from './ui/stats.js';
import { completeFor } from './ui/challenges.js';
import { recordChallengeAttempt } from './challenges/customPersist.js';
import { installLoadoutSync, installOwnershipSync, installDiySync, installSkinsSync, installCardSync, installSettingsViews, loadoutStore } from './ui/loadoutSync.js';
import { installOutfitSync } from './ui/outfits.js';
import { startBuildGuard } from './ui/buildGuard.js';
import { installPresence } from './ui/presence.js';
import { installSoloQueue, soloQueue } from './ui/soloQueue.js';
import { PreloadHost } from './ui/preload.js';
import { installPreload } from './resources/index.js';
import { initLang, useLang, tickerText } from './ui/lang.js';
import { t, N_, translateWire } from '../../shared/i18n.js';
import { recordError, installTrafficMeter } from './diag.js';
import { GEN, genUrl, goHome, RETIRED_FLAG } from './gen.js';
import { installContent, installContentSet } from './content.js';
import { cosmetics } from './cosmetics.js';
import { sanitizeVersions, roomVersion, isDefaultVersion, matchFrameVersion } from './versions.js';

const RESTORE_GRACE_MS = 1500;
const JOIN_DELAY_MS = 350;
const TICKER_KEEP = 20;
const EMOTE_KEEP = 20;
const NOTICE_TOAST_MS = 15000;
/** sys.notice ids already shown on this page */
const seenNotices = new Set();
/** ui/buildGuard.js — set in boot(); sys.retire hands it the move to the new generation */
let buildGuard = null;
/** sys.retire before the guard started (a fast first hello): handed over once it does */
let retirePending = false;

const SCREENS = { title: TitleScreen, lobby: LobbyScreen, room: RoomScreen, game: GameScreen };

/**
 * (fork) A large room with squads (server/match/match/largeRoom.js): the strategy and 机变 drafts come as one lane per
 * squad (`draft.lanes`, `sp.lanes`). The page shows its own squad's lane as THE draft (a spectator or an eliminated
 * player: squad A's), and the step countdown is that lane's — so every draft screen reads it unchanged.
 * @param {any} pub m.public @param {any} myId
 */
export function squadView(pub, myId) {
  if (!pub || (!pub.draft?.lanes && !pub.sp?.lanes)) return pub;
  const pick = (lanes) => lanes.find((l) => Array.isArray(l.order) && l.order.includes(myId)) || lanes[0];
  const out = { ...pub };
  if (pub.draft?.lanes) {
    const lane = pick(pub.draft.lanes);
    out.draft = { ...pub.draft, ...lane, lanes: pub.draft.lanes };
    if (lane.turnDeadline) out.deadline = lane.turnDeadline;
  }
  if (pub.sp?.lanes) {
    const lane = pick(pub.sp.lanes);
    out.sp = { ...pub.sp, ...lane, lanes: pub.sp.lanes };
    if (lane.turnDeadline) out.deadline = lane.turnDeadline;
  }
  return out;
}

/** Copy of a server message without transport fields. */
function payload(msg) {
  const { t, rid, ...rest } = msg; // eslint-disable-line no-unused-vars
  return rest;
}

function clearRoomParam() {
  try {
    const url = new URL(location.href);
    if (!url.searchParams.has('room')) return;
    url.searchParams.delete('room');
    history.replaceState(history.state, '', url.pathname + (url.search || '') + url.hash);
  } catch { /* ignore */ }
}

// ---- net → store wiring ---------------------------------------------------------------------------

let seq = 0;
let welcomeAt = 0;
let roomStateAt = 0;
let matchAt = 0;
let restoreTimer = null;
let joinTimer = null;
let joinInFlight = false;
/** The rehearsal installer (battle/rehearsal.js): its tasks follow the match on screen (see wireNet's store hook). */
let rehearsal = null;
/** (fork) The bot work this browser does for the match (battle/botHost.js); it follows the match on screen the same way. */
let botHost = null;

function clearPendingJoin() {
  store.patch('ui', { pendingJoin: null });
  clearRoomParam();
}

/** Auto-join the deep-linked room once entered + online (idempotent). */
function schedulePendingJoin() {
  clearTimeout(joinTimer);
  joinTimer = setTimeout(async () => {
    const s = store.get();
    const code = s.ui.pendingJoin;
    if (!code || joinInFlight || !s.session.entered || net.status !== 'online') return;
    if (s.room) {
      if (s.room.code !== code) toast(t('你已在其他同盟中，请先离开当前同盟'), 'warn');
      clearPendingJoin();
      return;
    }
    joinInFlight = true;
    try {
      await joinKnown('room.join', code);
    } catch (err) {
      toastError(err);
    } finally {
      joinInFlight = false;
      clearPendingJoin();
    }
  }, JOIN_DELAY_MS);
}

/** End the post-resume "syncing" state early once the server re-pushed what we were showing. */
function maybeFinishRestore() {
  const s = store.get();
  if (!s.ui.restoring) return;
  const roomOk = !s.room || roomStateAt >= welcomeAt;
  const matchOk = !s.match.public || matchAt >= welcomeAt || !s.room?.inMatch;
  if (roomOk && matchOk) {
    clearTimeout(restoreTimer);
    store.patch('ui', { restoring: false });
  }
}

/**
 * Leave whatever room / match was on screen for the lobby with nothing stale left behind: open imperative dialogs,
 * the post-resume restore timer, ticker lines and emote bubbles of the old match (the battle runner and the 暂离 flag
 * follow the store themselves).
 */
function backToLobby() {
  identity.rememberMatch(null);
  clearTimeout(restoreTimer);
  const s = store.get();
  if (s.room || s.match.public) closeAllDialogs();
  store.set({ room: null, match: emptyMatch(), ticker: [], emotes: [] });
  store.patch('ui', { restoring: false });
}

/** The unofficial plugins a server counts in welcome / /healthz `content.plugins` (absent: none — DESIGN §32 P1a). */
const pluginCount = (content) => (content && Number.isInteger(content.plugins) && content.plugins > 0 ? content.plugins : 0);

function onWelcome(msg) {
  identity.saveToken(msg.token);
  identity.rememberMatch(null);
  const prev = store.get();
  const prevId = prev.me.playerId;
  const name = typeof msg.name === 'string' && msg.name ? msg.name : prev.me.name;
  identity.saveName(name);
  store.set({
    me: { playerId: msg.playerId ?? null, name, token: typeof msg.token === 'string' ? msg.token : null },
    // the server's content identity (DESIGN §32): the diagnostics name it (diag.js contentLine)
    content: msg.content && typeof msg.content.vanilla === 'string' ? { vanilla: msg.content.vanilla } : null,
    // how many unofficial plugins it has (P1a — absent: none; content.js fetches the catalogue only when there are some)
    installedPlugins: pluginCount(msg.content),
    installedNotices: msg.content?.notices === true,
    testMode: msg.testMode === true,
    // (fork) 8-seat rooms (shared/largeRoom.js): the lobby shows its Large rooms entry only then
    largeRooms: msg.largeRooms === true,
    // the official versions the server enables (protocol §2; absent: the switch is off — versions.js)
    versions: sanitizeVersions(msg.versions),
  });
  welcomeAt = Date.now();

  if (msg.takeoverFrom === prevId && prevId != null) {
    toast(t('你已接管AI席位，资金、阵容与席位已保留'), 'info');
  } else if (prevId != null && prevId !== msg.playerId) {
    // A brand-new server session (the server restarted — crashed / killed, so no room.closed arrived — or this session
    // expired on it): whatever we showed before is gone — back to the lobby cleanly and say why.
    const notice = sessionResetNotice(prev, msg.playerId);
    backToLobby();
    if (notice) toast(t(notice), 'warn', { ttl: 7000 });
  } else if (prev.room || prev.match.public) {
    // Resumed session: the server re-pushes room/match state; drop whatever it doesn't.
    store.patch('ui', { restoring: true });
    clearTimeout(restoreTimer);
    restoreTimer = setTimeout(() => {
      const s = store.get();
      const patch = {};
      if (s.room && roomStateAt < welcomeAt) patch.room = null;
      if (s.match.public && matchAt < welcomeAt) patch.match = emptyMatch();
      store.set(patch);
      store.patch('ui', { restoring: false });
    }, RESTORE_GRACE_MS);
  }
  schedulePendingJoin();
}

function onRoomState(msg) {
  const room = payload(msg);
  roomStateAt = Date.now();
  const myId = store.get().me.playerId;
  const seats = Array.isArray(room.seats) ? room.seats : [];
  if (myId != null && seats.length && !seats.some((s) => s && s.playerId === myId) && !isSpectating(room, myId)) {
    // We are no longer seated (kicked / left elsewhere) — neither in a player seat nor a spectator seat.
    if (store.get().room) toast(t('你已不在该同盟中'), 'warn');
    store.set({ room: null, match: emptyMatch() });
    return;
  }
  const prevRoom = store.get().room;
  // A (new) match starts: forget the previous match's state so stale results never show.
  if (room.inMatch && !(prevRoom && prevRoom.inMatch && prevRoom.code === room.code)) store.set({ match: emptyMatch() });
  // The room switched its version (DESIGN §35.23): a result still on screen (a settlement, a spectator's view) names the old
  // version's chess ids, and the server dropped the room's replay — it closes, back to the room.
  else if (prevRoom && prevRoom.code === room.code && !room.inMatch && roomVersion(prevRoom) !== roomVersion(room) && store.get().match.public) store.set({ match: emptyMatch() });
  store.set({ room });
  roomChatOnState(store, prevRoom, room); // (fork) room chat: a new room's empty log, or who joined / left
  identity.rememberMatch(room.inMatch && seats.some((seat) => seat?.playerId === myId)
    ? { name: store.get().me.name, code: room.code || '' } : null);
  if (room.mode === 'coop' && typeof room.code === 'string') rememberRoom(room.code, room.test === true);
  maybeFinishRestore();
}

const CLOSE_REASON = {
  // 'timeout' = this player was removed after staying disconnected past the lobby grace (server/lobby.js)
  host_left: N_('创建者已离开，同盟已解散'), timeout: N_('由于长时间断开连接，你已离开同盟'), empty: N_('同盟已解散'),
  kicked: N_('你已被移出同盟'),
  // (fork) a large room removed an idle seat (shared/largeRoom.js); the AI plays its board
  idle: N_('你已连续多个整备阶段没有操作，已被移出房间'), // en: "You did nothing for several prep rounds and were removed from the room"
  ended: N_('模拟已结束'), expired: N_('同盟已过期'), shutdown: N_('服务器维护中，同盟已关闭'),
  // a spectator left behind by a 搜寻队友 merge (no spectator seat free in the target room)
  merged: N_('同盟已与其他同盟合并，观战席已满'),
  // the server is closing for maintenance and nobody acted on a choice screen for a while (Lobby.sweepAfk)
  afk: N_('服务器即将维护，你长时间没有操作，已离开本局'),
  // (fork) a 搜寻队友 match on another server: room.move follows (public/js/regions.js)
  moved: N_('已找到队友，正在连接…'), // en: "Teammates found. Connecting…"
  // (fork) a matchmade room of another version: this page could not load its data in time (server/lobby.js waitContent)
  content: N_('未能载入该版本的数据，你已离开同盟'), // en: "This game version's data did not load, so you left the Alliance"
};

// the records the match's Custom Lobby Modifications change (data.js setRules: 煌 in 凯瑟琳's slot, 塑心's alliances) are
// shown while that match is on screen; any other state shows the files as they are
let shownRules = null;
store.subscribe(() => {
  const rules = store.get().match?.public?.rules ?? null;
  if (rules === shownRules) return;
  shownRules = rules;
  data.setRules(rules);
});

function wireNet() {
  net.on('status', (snap) => {
    const cur = store.get().connection;
    store.set({
      connection: {
        status: snap.status, ping: snap.ping, attempt: snap.attempt, retryAt: snap.retryAt,
        lastError: snap.lastError, everOnline: cur.everOnline || snap.status === 'online',
      },
    });
  });
  net.on('clock', (c) => store.set({ clock: { offset: c.offset, rtt: c.rtt, synced: c.synced } }));
  net.on('welcome', onWelcome);
  net.on('welcome', regions.onWelcome); // (fork) a token belongs to the server that issued it
  net.on('status', regions.onStatus); // (fork) another region that stays away: back to the page's own server
  net.on('room.move', regions.follow); // (fork) matched with a group on another server (server/crossMatch.js)
  net.on('welcome', clearMaintenance); // the server that says hello resends its maintenance, if any
  // (fork) and its live update news, if any (server/news.js): a news cleared while this page was away goes with it
  net.on('welcome', () => { if (store.get().liveNews) store.set({ liveNews: null }); });
  net.on('helloError', (err) => {
    if (err.code === 'SESSION_IN_USE') identity.rejectToken();
    toastError(err);
  });
  net.on('replaced', () => toast(t('该身份已在其他页面登录，本页已断开'), 'warn', { ttl: 6000 }));
  net.on('unhandledError', (err) => toastError(err));
  // operator notice (server/announce.js): once per page, since the server resends it after every hello; shown as
  // written, not translated. No expiry check: the server only sends active ones and the device clock may be off.
  net.on('sys.notice', (msg) => {
    if (typeof msg.text !== 'string' || !Number.isFinite(msg.id) || seenNotices.has(msg.id)) return;
    seenNotices.add(msg.id);
    toast(msg.text, 'warn', { ttl: NOTICE_TOAST_MS });
  });
  // a newer server generation took over (server/generation.js): leave for it as soon as no match is on screen
  net.on('sys.retire', () => {
    if (!GEN) return; // only a page served under a generation prefix can move
    if (buildGuard) buildGuard.retire(); else retirePending = true;
  });
  net.on('sys.maintenance', applyMaintenance);
  // (fork) the lobby's live update news (server/news.js): checked again here, null = the news built into the release
  net.on('sys.news', (msg) => store.set({ liveNews: parseNews(msg?.news) }));
  net.on('room.state', onRoomState);
  net.on('room.closed', (msg) => {
    backToLobby();
    const known = Object.hasOwn(CLOSE_REASON, String(msg.reason)) ? CLOSE_REASON[msg.reason] : null;
    toast(known ? t(known) : typeof msg.reason === 'string' && msg.reason.length < 60 ? t('同盟已关闭：{reason}', { reason: msg.reason }) : t('同盟已关闭'), 'warn');
  });
  net.on('m.public', (msg) => { matchAt = Date.now(); store.patch('match', { public: squadView(payload(msg), store.get().me.playerId) }); maybeFinishRestore(); });
  net.on('m.private', (msg) => { matchAt = Date.now(); store.patch('match', { private: payload(msg) }); });
  net.on('m.layer', (msg) => {
    const s = store.get();
    if (selectRoute(s) === 'game' && msg.playerId === s.me?.playerId) audio.layerGain(msg.bondId, msg.add);
  });
  net.on('m.field', (msg) => store.patch('match', { field: payload(msg) }));
  net.on('m.result', (msg) => {
    const res = payload(msg);
    store.patch('match', { result: res });
    // 本机统计 (PR #323): every arrival, including the lobby's result replay after a reconnect / reload —
    // replays dedupe by content id inside recordResult (spectator seats' copies build no record at all)
    // (`vs`: the room's cosmetic plugins, recorded — such a match still counts as the original game: ui/stats.js)
    // (`content`: the room's content set when it played gameplay plugins — such a match is unofficial: ui/stats.js)
    // (`version`: the official version the match played, DESIGN §35.23 — the room's, or the result's own `version` when
    // it arrives after the room is gone, also to a freshly loaded page; only a non-default one is written)
    const s = store.get();
    const version = s.room ? roomVersion(s.room) : matchFrameVersion({ result: res, public: s.match.public });
    if (s.room?.test !== true && s.match.public?.test !== true) {
      const rec = recordResult(res, { myId: s.me.playerId, roomMode: s.room?.mode ?? null, vs: s.room?.content?.vs ?? null, content: s.room?.content ?? null, rules: s.match.public?.rules ?? null, version: isDefaultVersion(version) ? null : version, now: Date.now() });
      // (fork, #192) Challenges: the match just stored is checked against the open cards (ui/challenges.js; local only)
      if (rec) completeFor(rec);
    }
    if (res?.challengeResult) {
      recordChallengeAttempt(res.challengeResult, {
        seed: res.seed ?? null,
        roundsPassed: res.roundsPassed ?? 0,
        reason: res.reason ?? null,
      });
    }
  });
  net.on('m.toast', (msg) => {
    const kind = ['info', 'success', 'warn', 'error'].includes(msg.kind) ? msg.kind : 'info';
    // msgid + params (server ≥ 0.2.0) or the text itself as a msgid, in the current language
    toast(translateWire(msg), kind);
  });
  net.on('m.ticker', (msg) => {
    if (typeof msg.text !== 'string') return;
    const text = tickerText(msg);
    // type, player + the round it came in: a BOSS_HIT line is dropped once its boss round is over and superseded by the
    // same player's next one (ui/ticker.js tickerLineLive / tickerSupersedes)
    const type = typeof msg.type === 'string' ? msg.type : null;
    const playerId = typeof msg.playerId === 'string' ? msg.playerId : null;
    // its broadcast priority: the strip plays the highest first (ui/ticker.js enqueueTickerLines)
    const priority = Number.isFinite(msg.priority) ? msg.priority : 0;
    store.set((s) => ({ ticker: [...s.ticker.slice(-(TICKER_KEEP - 1)), { id: ++seq, text, at: Date.now(), type, playerId, round: s.match?.public?.round ?? null, priority }] }));
  });
  net.on('m.emote', (msg) => {
    store.set((s) => ({ emotes: [...s.emotes.slice(-(EMOTE_KEEP - 1)), { seq: nextBubbleSeq(), playerId: msg.playerId, id: msg.id, at: Date.now() }] }));
  });
  // (fork) match chat: `p` is the sender's seat; a muted player's line stops here
  net.on('m.chat', (msg) => {
    const sender = store.get().match?.public?.players?.find((p) => p.seat === msg.p);
    if (!sender || typeof msg.x !== 'string' || chatMuted(store.get().chatMute, sender.playerId)) return;
    store.set((s) => ({ emotes: [...s.emotes.slice(-(EMOTE_KEEP - 1)), chatEntry(sender.playerId, msg.x, Date.now())] }));
  });
  // (fork) room chat: the room screen's log, bubbles, emotes and spam pauses (roomChat.js)
  installRoomChat(net, store);

  // Entering (title → lobby) while already online also needs the deep-link join.
  store.subscribe((s, prev) => {
    if (s.session.entered && !prev.session.entered) schedulePendingJoin();
    // in a room (co-op or solo, also a resumed one) a match is near: its data starts downloading
    if (s.room && !prev.room) warmGameData();
    // the match on screen is over (left, closed, kicked, a new session): a rehearsal task of it is dead, and the frame
    // that cancels it may never arrive (a disposed match sends nothing) — the page stops what it is running itself
    if (selectRoute(prev) === 'game' && selectRoute(s) !== 'game') { rehearsal?.clear(); botHost?.clear(); }
  });
}

/**
 * Download every data file of the match UI (gameComponents GAME_FILES: operators, skills, bonds, items, enemies, 特质 …)
 * and the pre-game sprites in the background once the player is in a room — a match is near (the lobby alone never
 * downloads them). The game's
 * texts are static data loaded once per page — never fetched during a match — and the match screen waits for these
 * files, so with them warmed it opens at once and no text ever appears late (user playtest #3 item 9). Idempotent (the
 * data store shares each file's promise).
 */
function warmGameData() {
  // a room with gameplay plugins: content.js downloads its content set's files instead (DESIGN §32.6). With the art list
  // in, the pre-game sprites (协议启动！ and the 请选择策略 band, ui/protocolBoot.js) start too: a solo player who starts
  // at once and skips through the briefing meets the band draft's first turn with them at hand (§35.18's leftover)
  // Another official version's room (DESIGN §35.23): its version set brings those files (content.js) — the server's
  // default ones would race it; only the art list the sprites need is fetched.
  const go = () => {
    const room = store.get().room;
    // (fork) the field's code ahead of the match: it must not meet the prep's art and the sim's files at once, on a first
    // visit that made it time out into the simplified view (ui/fieldHost.js)
    loadLater(() => import('./render/app.js').catch(() => null));
    if (room?.content?.vanilla === false) return;
    if (typeof room?.version === 'string') { data.load('assets').then(() => loadLater(preloadBootArt), () => {}); return; }
    data.loadAll(GAME_FILES).then(() => loadLater(preloadBootArt), () => {}); // (fork) after the room and briefing on screen; the draft asks for it itself
  };
  if (typeof globalThis.requestIdleCallback === 'function') globalThis.requestIdleCallback(go, { timeout: 2500 });
  else setTimeout(go, 600);
}

// ---- UI chrome (the connection banner lives in ui/connBanner.js) -----------------------------------

function ScreenCrashed({ error, reset }) {
  return html`<div class="screen crash">
    <div class="crash__box brackets">
      <${MicroLabel} tone="mint">SYSTEM FAULT<//>
      <h2>${t('界面发生错误')}</h2>
      <p class="t-lo">${String(error?.message || error).slice(0, 200)}</p>
      <${Button} variant="primary" icon="refresh" onClick=${reset}>${t('重新加载界面')}<//>
    </div>
  </div>`;
}

function App() {
  const route = useStore(selectRoute);
  const combatActive = useStore((s) => selectRoute(s) === 'game' && s.room?.inMatch === true
    && !s.match?.result && isCombatPhase(s.match?.public?.phase));
  const fullscreenWakeLock = useStore((s) => s.fullscreenWakeLock, Object.is, settingsStore);
  const fullscreenActive = useFullscreen();
  useScreenWakeLock(combatActive || (fullscreenWakeLock && fullscreenActive));
  useLang(); // a language switch re-renders the whole tree in place
  const [error, resetError] = useErrorBoundary((err) => console.error('[ui] screen crashed', err));
  const Screen = SCREENS[route] || LobbyScreen;
  return html`<div class="app-root">
    <div class="app-bg" aria-hidden="true"></div>
    ${error ? html`<${ScreenCrashed} error=${error} reset=${resetError} />` : html`<${Screen} key=${route} />`}
    <${TrustedNotice} />
    <${ConnectionBanner} />
    <${MaintenanceBar} />
    <${ToastHost} />
    <${PreloadHost} />
    <${UiHosts} />
    <${TermTipHost} />
    <${GuideHost} />
    <${ReleaseNotesHost} />
    <${LoadoutHost} />
    <${StatsHost} />
    <${VoteOverOverlays} />
  </div>`;
}

/** The room's version vote above 干员调配 / 统计数据 while one covers the room (ui/versionVote.js CoveredVersionVote). */
function VoteOverOverlays() {
  const lo = useStore((s) => !!s.open, Object.is, loadoutStore);
  const st = useStatsOpen();
  return html`<${CoveredVersionVote} covered=${lo || st} />`;
}

// ---- boot -----------------------------------------------------------------------------------------

async function waitForFonts(ms) {
  const fonts = document.fonts;
  if (!fonts || typeof fonts.load !== 'function') return;
  const loads = [
    fonts.load('900 1em "Noto Sans SC"', '卫戍协议盟约'), // i18n-ignore (font sample)
    fonts.load('700 1em "Noto Sans SC"', '开始'), // i18n-ignore (font sample)
    fonts.load('700 1em Bender', '0123456789'),
    fonts.load('700 1em Rajdhani', '0123456789'),
  ].map((p) => p.catch(() => null));
  await Promise.race([Promise.all(loads), new Promise((r) => setTimeout(r, ms))]);
}

function installGlobalErrorHandlers() {
  window.addEventListener('unhandledrejection', (ev) => {
    const err = ev.reason;
    // Media autoplay/abort rejections (audio.play() before a user gesture, interrupted loads) are
    // expected browser behaviour, not app errors: log quietly, never toast.
    if (err && (err.name === 'NotAllowedError' || err.name === 'AbortError')) { console.warn('[app] ignored rejection', err.name); return; }
    console.error('[app] unhandled rejection', err);
    recordError('rejection', err);
    if (err instanceof NetError) toastError(err);
    else toast(t('发生意外错误：{error}', { error: describeError(err) }).slice(0, 120), 'error');
  });
  window.addEventListener('error', (ev) => {
    if (!(ev instanceof ErrorEvent)) return; // resource load errors are not script errors
    console.error('[app] uncaught error', ev.error || ev.message);
    recordError('error', ev.error || ev.message, ev.error ? null : `${ev.filename || '?'}:${ev.lineno || 0}:${ev.colno || 0}`);
  });
}

/**
 * The battlefield renderer's libs (classic scripts, injected by render/app/pixi.js when a match view mounts): warm the
 * cache at low priority so entering the match doesn't wait on ~800 KB of script. (fork) Not from index.html any more: the
 * title screen needs none of it, and on a first visit it took the line ahead of the opening's files.
 */
function warmBattleScripts() {
  for (const file of ['/vendor/pixi.min.js', '/vendor/pixi-spine.js']) {
    const link = document.createElement('link');
    link.rel = 'prefetch';
    link.as = 'script';
    link.href = genUrl(file);
    document.head.append(link);
  }
}

async function boot() {
  installGlobalErrorHandlers();
  // what this page downloads, by category, for the 问题反馈 report's traffic line (diag.js; nothing is sent anywhere)
  installTrafficMeter();
  // touch / hover / fullscreen classes, zoom-gesture blocking, rotation re-layout (ui/device.js, css/devices.css)
  installDeviceSupport();
  // Hashed art a player imported. HTTPS or localhost only; a failure here must not stop boot.
  void registerImportedAssetWorker();
  // A page restored from the back/forward cache has a dead socket and a stale token choice: start over.
  window.addEventListener('pageshow', (ev) => { if (ev.persisted) location.reload(); });
  // Pick this tab's reconnect token (asks other live tabs; ≤150 ms) while fonts load.
  const identityReady = identity.init();

  const pendingJoin = parseRoomParam(location.search);
  const savedName = sanitizeName(identity.loadName());
  const entered = identity.wasEntered() && !!savedName;
  store.set((s) => ({
    me: { ...s.me, name: savedName },
    session: { entered },
    ui: { ...s.ui, pendingJoin },
  }));

  wireNet();
  // (fork) which server the socket uses (public/js/regions.js): a socket stays where a room, a queue or a match is
  regions.configure({
    busy: () => { const s = store.get(); return !!s.room || !!s.match.public || soloQueue.get().queued; },
    inMatch: () => selectRoute(store.get()) === 'game',
    notify: (what) => {
      if (what === 'down') toast(t('这台服务器暂时无法连接，已切换到其他服务器'), 'warn'); // en: "This server can't be reached, so you were moved to another one."
      else toast(t('无法连接到队友所在的服务器，请重新搜寻'), 'warn'); // en: "Couldn't reach your teammates' server. Please search again."
    },
  });
  store.set({ region: regions.snapshot() });
  regions.subscribe((info) => store.set({ region: info }));
  store.subscribe((s, prev) => {
    // out of the room or the match: back to this browser's own server, soon, so a new room is made there
    if (prev && (prev.room || prev.match?.public) && !s.room && !s.match?.public) setTimeout(() => regions.settle(), 500);
  });
  soloQueue.subscribe((q, old) => { if (old?.queued && !q.queued) setTimeout(() => regions.settle(), 500); });
  installStatsRecorder(store); // follows the match on screen, so a 放弃模拟 can be recorded (ui/stats.js)
  installPresence();
  installSoloQueue();
  // the loadout / 干员持有 / 自选 settings by operator, shown for the data on screen (DESIGN §35.23; a v1 store migrates)
  installSettingsViews();
  installLoadoutSync({ net });
  installOwnershipSync({ net });
  installDiySync({ net });
  installOutfitSync({ net }); // (fork, docs/OUTFITS.md) room.outfits
  // 干员皮肤 (docs/SKINS.md): keeps the server's copy of this browser's chosen appearances current (room.skins), from
  // ui/skins.js' own store — its 皮肤 section is rendered by screens/loadout.js.
  installSkinsSync({ net });
  // 名片干员 (PR #643 split 6): the operator on this browser's seat card (room.card, ui/seatArt.js cardStore) — after every
  // welcome, pick and content change, with the engine's retries (the room screen only reads and sets the pick)
  installCardSync({ net });
  // the room's cosmetic plugins and the player's own over the art manifest (content.js; nothing is fetched without them)
  installContent({ toast });
  // a room with gameplay plugins: its content set downloaded, checked and shown (content.js — DESIGN §32.6)
  installContentSet({ toast });
  // A bot prep's layout rehearsal the server offers this host's browser (DESIGN §14, SP_BOT_REHEARSAL=host on the
  // server): a same-origin module Worker simulates the candidates off the main thread and answers with its pick; a
  // browser that cannot run one answers `error` and the server rehearses itself. Nothing happens while the server
  // does not delegate. A gameplay-plugin room is never offered (the server keeps that rehearsal).
  rehearsal = installRehearsal({ net });
  // (fork) Bot fields' battles the server hands this browser (SP_BOT_BATTLES=host); no frame, no Worker.
  botHost = installBotHost({ net });
  net.attachBrowserHooks();
  // Audio: unlock on first gesture, BGM follows the route / match phase (js/audio.js).
  // a cosmetic plugin's sound that will not load falls back like its art (content.js, DESIGN §32 P1a)
  installAudio({ getManifest: () => data.get('assets'), subscribe: store.subscribe, getState: store.get, selectRoute, settings: settingsStore.get(),
    onFailed: (url) => cosmetics.fail(url) });
  // …and the music follows the art: the screen's track again when the cosmetic layers change its URLs
  cosmetics.subscribe(() => audio.refreshBgm());
  // (fork) 设置「匹配提示音」: a sound as the briefing opens (solo queue, room start or matchmaking alike), through an
  // <audio> element so a Doctor in another tab hears it too
  store.subscribe((s, prev) => {
    if (s.match?.public?.phase === PHASE.INFO_CHECK && prev?.match?.public?.phase !== PHASE.INFO_CHECK
      && settingsStore.get().matchAlert) audio.alert('matchSucceed');
  });
  // 自定义大厅背景与音乐 (ui/lobbyMedia.js): the player's own files of this browser, the music from the title on
  installLobbyMedia();
  data.load('assets').catch(() => {});
  // Warm the data cache in the background (missing files are tolerated).
  data.loadAll('config').catch(() => {});
  // Optional local-client art manifest (emotes, tutorial pages, official UI sprites; DESIGN §13).
  data.load('local').catch(() => {});

  const connectWhenReady = identityReady.then(() => {
    if (entered) net.setName(savedName);
    else net.connect();
  });
  // the language (and its UI translations) before the first render: no Chinese flash for an English player
  const langReady = initLang().catch((err) => console.warn('[app] language setup failed', err));
  await Promise.all([waitForFonts(1200), connectWhenReady, langReady]);
  const root = document.getElementById('app');
  render(html`<${App} />`, root);

  const splash = document.getElementById('boot');
  if (splash) {
    splash.classList.add('is-done');
    setTimeout(() => splash.remove(), 300);
  }
  // the event's entry animation before the title screen (ui/entryFilm.js); never over a restored match. (fork) In the same
  // tick as the first render: its cover is up before the title can show. What the opening needs loads first; anything for
  // later waits for `openingLoaded` (owner 2026-11-07: first the things the game needs now, then the rest).
  const filmOptions = { skip: () => selectRoute(store.get()) === 'game' };
  const openingLoaded = playEntryFilm(filmOptions)
    .catch((err) => console.warn('[app] entry film unavailable', err));
  watchTitleReturns(filmOptions); // (fork) again on every return to the login screen
  openingLoaded.then(warmBattleScripts);
  afterOpening(openingLoaded); // (fork) the room cards' animated illustrations wait for the film's files (ui/dynCards.js)
  globalThis.__SP__ = { store, net, regions, data, version: 1 };
  // Settings ▸ Preload assets: a preload that is on resumes a few seconds after the opening's files (resources/index.js)
  installPreload(openingLoaded);
  // A page keeps the modules it imported at load time for its whole lifetime, so a deploy cannot reach an open tab
  // (ui/buildGuard.js): watch `/healthz.build`. Outside a match the page reloads itself; during a match the guard says
  // so instead (the connection banner offers 刷新页面) and reloads once the match — settlement screen included — is over,
  // so a running game is never thrown away.
  try {
    buildGuard = startBuildGuard({
      healthUrl: genUrl('/healthz'),
      home: () => goHome(),
      inMatch: () => selectRoute(store.get()) === 'game',
      onStale: ({ waiting }) => { if (waiting) store.patch('ui', { buildStale: true }); },
      // the same /healthz names how many plugins the server has: the title screen shows it before any hello
      onHealth: (h) => {
        regions.onHealth(h); // (fork) which servers there are
        const n = pluginCount(h.content), notices = h.content?.notices === true;
        if (n !== store.get().installedPlugins || notices !== store.get().installedNotices) store.set({ installedPlugins: n, installedNotices: notices });
      },
    });
    // a pending reload / move happens the moment the match (settlement screen included) leaves the screen
    let route = selectRoute(store.get());
    store.subscribe(() => {
      const next = selectRoute(store.get());
      if (next !== route) { route = next; buildGuard?.settle(); }
    });
    if (retirePending) buildGuard.retire();
  } catch (err) {
    console.warn('[app] build guard failed to start', err);
  }
  // the page was moved here from a retired generation (gen.js goHome)
  try {
    if (sessionStorage.getItem(RETIRED_FLAG)) {
      sessionStorage.removeItem(RETIRED_FLAG);
      toast(t('服务器已更新到新版本'), 'info'); // en: "The server was updated to a new version."
    }
  } catch { /* private mode */ }
}

boot().catch((err) => {
  console.error('[app] boot failed', err);
  const el = document.getElementById('boot-err');
  if (el) el.textContent = t('启动失败，请刷新页面重试');
});
