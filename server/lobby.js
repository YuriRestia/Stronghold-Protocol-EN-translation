// server/lobby.js — rooms, seats, host, AI seats, ready/start, reconnect, and room → Match wiring
// (DESIGN §2, §6.1 LOBBY, §8.1). Implements the handler interface consumed by server/net.js.
//
// Rules (the choices where DESIGN is silent are marked ▸):
//   * Rooms are keyed by 4-letter codes from an unambiguous alphabet (no I/O, letters only). Join codes are
//     case-insensitive.
//   * 'solo' rooms hold exactly one human and never bots. 'coop' rooms have 4 seats (humans + AI bots).
//     Humans and bots take the lowest free seat index; seat indexes never compact.
//   * ▸ Being in a LOBBY room and sending room.create / room.join implicitly leaves it. While your room is
//     in a match, create/join of another room fails with ROOM_STARTED (send g.leave or room.leave first).
//   * room.create {mode, difficulty?, test?}: ▸ without a difficulty the room starts at DEFAULT_DIFFICULTY (标准) and the
//     host changes it in the room — the event's 联合模拟 creates the room first (research 06 §3.2), the starting
//     difficulty is not recorded [ASSUMED: 标准, the first one unlocked; the event room research 06 §3.2 describes shows
//     ♜ 标准模拟 in its footer pill]. The game's own lobby always sends the remembered one.
//   * Host-only: room.setDifficulty, room.setAiPicksLast, room.setRules, room.setSoloUnlimited, room.addBot,
//     room.removeBot, room.kick, room.start; (fork, GitHub #107) room.setBot, room.fillBots; (fork) room.setOneForAll.
//     ▸ (fork) An AI seat plays a bot profile (shared/botProfiles.js): room.addBot { bot? }, room.setBot { seat, bot },
//       room.fillBots { preset } (every free seat). The default profile is stored as none; room.state names a seat's
//       `bot` only when it is another, and the match's opts.botStrategySeats exist only when some seat has one (merged
//       over SP_BOT_STRATEGY_SEATS), so a default room's state and opts keep their keys.
//     ▸ Changing the difficulty, the AI-picks-last option (co-op only) or the lobby rules un-readies the other humans.
//     ▸ 「不限时」 (room.setSoloUnlimited { on }, DESIGN §35.23.10): a solo room of a version whose rules.soloTimed is
//       true, off by default. On, the match is built with opts.soloUnlimited (preparation and 机变 untimed — the existing
//       Match opt-out). room.state carries `soloUnlimited: true` only while it is on, so a default room.state stays
//       identical. A switch to a version whose solo is not timed clears it. A create that sends the key on a co-op room
//       or an untimed version is ignored.
//     ▸ room.start requires every other human to be connected and ready; the host's start counts as the host's
//     ready (the host may still toggle room.ready for display).
//   * room.kick {seat, playerId} (community report #17, owner approved): before the match only, the host removes another
//     human like an AI seat (an AI seat stays room.removeBot's; never the host itself). `playerId` names the player the
//     host confirmed: a seat that changed hands meanwhile (left, someone else joined) is refused with BAD_TARGET. The
//     seat is freed at once and the player gets `room.closed {reason:'kicked'}` — now, or on the next resume when
//     offline (with the result replay, as the grace timeout) —, so the reconnect token no longer leads back to the seat
//     (it stays the player's identity: net.js sessions belong to players, not seats). ▸ No ban: the player may join
//     again with the code.
//   * Host migration: when the host leaves (or is removed), the lowest-seat remaining human (connected
//     ones first) becomes host. A room without humans is disposed (bots never keep a room alive).
//   * Disconnect in LOBBY: the seat shows connected=false and is freed after `lobbyGraceMs` (60 s); a
//     session that comes back after that gets `room.closed {reason:'timeout'}`.
//     Disconnect in a match: the seat is kept and match.onDisconnect(playerId) is called.
//   * Reconnect: `hello` with a known token (reconnect window, 10 min, see net.js) rebinds the session;
//     the lobby then broadcasts room.state and, in a match, calls match.onReconnect(playerId).
//     Solo runs (下半: "休整期及机变阶段没有时间限制…24小时内随时返回", research 01 §1 / 06 §17): a session that drops
//     while its solo room's match runs stays resumable for the official `config.constants.singleReconnectTime`
//     (86400 s; option `soloReconnectWindowMs` overrides it) instead of the 10-minute window (net.js
//     session.resumeWindowMs, set at every disconnect). 第一期's constData has no singleReconnectTime, so that solo
//     uses the same 24 h figure as a carried-over convenience [ASSUMED] — not because the run is untimed (a 第一期 solo
//     is timed unless the room's 「不限时」 is on, §35.23.10). Only after that does expiry turn into
//     match.onLeave ('abandoned'). The extension outlives the match, so a run that ended meanwhile (e.g. a server-run
//     Final Assault) still shows its result on the player's return.
//     A repeated hello on a live connection is a full resync: room.state goes to the requester only
//     (broadcast only when the seat visibly changed, e.g. a rename in LOBBY); the heavy part (match.onReconnect,
//     or the result replay below) runs at most once per `resyncMinGapMs` per session — extra requests inside
//     that window coalesce into one deferred resync, so hello spam cannot amplify into ~15 KB per request.
//   * Result replay: the match's final m.public and each human's m.result are kept after the match ends. A
//     human who resyncs (resume after a drop, a reloaded tab, a repeated hello) while the room is back in LOBBY
//     gets room.state followed by those two frames again, until they act in the room (ready, difficulty, the
//     AI-picks-last option, AI seats, start), leave it, or a new match starts. A human removed by the lobby grace
//     gets them right after `room.closed {timeout}` on their next resume (Match.onReconnect cannot do this: the
//     lobby drops the match reference at onEnd and disposes it on the next macrotask).
//   * Per-network limits (internet clients only, see net.js clientAddress): at most `maxRoomsPerAddr` rooms
//     created from one network may exist at once and at most `maxMatchesPerAddr` matches started from one
//     network may run at once (room.create / room.start → ERR.RATE). Without them a socket loop could fill
//     `maxRooms` or keep hundreds of unattended matches simulating for the whole reconnect window.
//   * Permanent departure during a match (room.leave, g.leave, reconnect window expired): the seat is
//     marked departed (shown as connected=false), match.onLeave(playerId) is called, and the seat is freed
//     when the match ends. 'g.leave' is handled here and never reaches match.handle().
//   * All other 'g.*' messages go to room.match.handle(playerId, msg); its {ok}/{error} becomes the reply.
//   * Match lifecycle: room.start → new Match({...}) → room.state (inMatch=true) → match.start(). The match gets
//     `matchNo` = the room's match number (1, 2, …): with the seed it keeps battleIds unique across the room's
//     matches, so a late b.progress / b.result of the previous match is ignored by the next one (DESIGN §14).
//     onEnd(summary) → room back to LOBBY (departed seats freed, humans un-readied, disconnected humans
//     get the lobby grace), dispose() on the next macrotask. Players can start again.
//   * room.closed reasons: 'timeout' (removed after lobby grace), 'kicked' (room.kick, room.removeSpectator), 'empty' (a
//     spectator whose room lost its last player), 'shutdown' (server stopping).
//   * Operator loadout (DESIGN §16): room.loadout { entries } is checked strictly against the game data
//     (shared/protocol.js checkLoadout: known visible chess, a skill index legal for the normal AND the elite status, a
//     module of the elite or 'none'; any bad entry rejects the whole message, nothing is stored). ▸ It is stored on the
//     session (it follows the player into every room they create/join, and survives a resume) and on the seat; the
//     match receives seats[].loadout (bots: none — they fight with the defaults). ▸ Accepted any time: in a LOBBY room
//     (or outside a room) it simply replaces the stored one; while the room's match runs it is also handed to
//     match.setLoadout(playerId, loadout), which accepts it only during INFO_CHECK (the 干员调配 entry of the briefing)
//     and refuses it afterwards (WRONG_PHASE: the match's loadout is locked, the stored one applies to the next match).
//     ▸ Its `ops` (0.2.2: the per-operator 潜能 / 练度, shared/protocol.js checkLoadoutOps — an operator of the 干员调配
//     roster or the 自选 owned pool, strict like the entries) travel with it: session.ops / seat.ops / seats[].ops and
//     match.setLoadout(playerId, loadout, ops); a message without `ops` sets none (every operator 潜能 6, 精英2 Lv.60).
//   * Operator ownership (干员持有, 0.2.0 补位, owner's decision 2026-10-05): room.ownership { notOwned } — the base chess
//     ids the player marked as not owned — is checked leniently (shared/protocol.js checkNotOwned: anything that is not
//     a droppable NORMAL chess is dropped, never the whole list; only a malformed list is BAD_MSG) and stored on the
//     session and the seat like the loadout. The match receives seats[].notOwned when it starts (bots: none — they own
//     every operator) and keeps it for its whole length: the setting is out of match ("局外设置，下一局生效"), so while
//     the room's match runs a new list is only stored for the next match (ROOM_STARTED 'stored for the next match',
//     never handed to the match). A spectator's list stays on its session.
//   * 自选编队 (0.2.0 DIY, the owner's decisions of 2026-10-05): room.diy { picks } — the player's picks for the four DIY
//     slots ({ [slotBaseId]: { charId, skillIndex?, uniEquipId? } | null }) — is checked leniently (shared/protocol.js
//     checkDiyPicks against the game data and the kit registry, server/sim/content/kits/index.js KITTED_CHARS: an
//     illegal pick — an operator without a kit, another tier's prototype, a prototype off its locked skill, a second slot
//     of one owned operator, the same operator twice in a tier, an unknown slot / skill / module — is dropped, never the
//     whole roster; only malformed picks are BAD_MSG) and stored on the session and the seat exactly like the
//     not-owned list: the match receives seats[].diy when it starts (bots: none — they field no 自选 piece [ASSUMED]),
//     and a change while it runs is stored for the next match (ROOM_STARTED 'stored for the next match'). Every
//     `welcome` carries `diyKitted` (welcomeInfo): the operators a DIY slot may field, so the client's picker offers
//     exactly what the server accepts.
//   * 干员皮肤 (docs/SKINS.md): room.skins { skins } — `{ [charId]: skinId }`, the appearance each operator wears — is
//     a plain map of charIds to skinIds, at most SKIN_LIMITS.entries (256 [ASSUMED]); a bad shape is BAD_MSG and does
//     not clear the stored choice. A charId the room's content does not have is dropped (shared/protocol.js
//     checkSkinSelection). An unknown skinId can do nothing worse than fail to resolve in the client's spineEntry.
//     Stored on the session and the seat. Unlike
//     the settings above there is NO phase gate: a match receives seats[].skins when it starts AND takes a later change
//     at once (match.setSkins, any phase), because the choice is public — a teammate sees your model — and cosmetic.
//     The room's members see a seat's map as room.state seats[].skins (human seats with a non-empty map only, so a room
//     without skins sends what it sent before): the waiting room's 名片干员 seat cards wear the outfit of the operator
//     they show (the maintainer's decision 4 of 2026-10-21; the client picks that operator's entry — ui/seatArt.js
//     seatCardSkin — exactly as a match card reads Match.publicView().players[].skins). A changed map is broadcast while
//     the room waits; during a match its m.public carries it, and the room.state at the match's end. [ASSUMED] The whole
//     map rides in room.state, not one skinId per card: a seat without a pick shows an operator its clients choose by
//     player id (ui/seatArt.js seatOperator), which the server does not compute.
//   * 名片干员 (PR #643 split 6): room.card { charId } — the operator whose portrait fills the player's seat card in the
//     waiting room, '' for none — is kept only when it is a visible charId of the room's chess.json (another id, a hidden
//     preset, a stand-in body or a 自选-only operator: BAD_MSG, the stored one stays). Stored on the session (it follows the player into
//     the next room) and the seat; the room's members see it as room.state seats[].card (human seats with a card only,
//     so a room without one sends what it sent before). Checked again when the player takes a seat (humanSeat): a card
//     the room's content does not have (a plugin operator picked in a room with gameplay plugins) is left off that seat
//     — the session keeps it, and the player's page sends the card it can show for the room (ui/loadoutSync.js
//     installCardSync). Cosmetic: no phase gate, never handed to a match. [ASSUMED] A card picked in this browser stands
//     in for the event's account assistant (名片形象, display_meta_table avatarTypeData ASSISTANT); the client's default
//     for a seat without one is ui/seatArt.js'.
//   * Content identity (DESIGN §32, the plugin system's first step): the lobby is given the server's vanilla content
//     (server/plugins/identity.js; none in unit tests that build a Lobby without it). Every `welcome` carries
//     `content: { vanilla: <cs> }` — and `plugins: <n>` when this server has n > 0 unofficial plugins (every class but a
//     language: the title screen's 「本服务器安装了 N 个插件」; a page fetches the catalogue only when n > 0 and something
//     needs it, so a server without plugins sends exactly what it sent before) —, every room's `room.state.content` is
//     `{ cs, vanilla: true, plugins: [] }` while it has
//     no plugin, and the match receives `cs`, which it copies into every BattleSpec (the sim never reads it;
//     diagnostics and replays name the content with it).
//   * The room's plugins (DESIGN §32 P1a — cosmetic plugins only): room.setPlugins { plugins: [{ id }] } — host-only,
//     before the match, and ▸ like a difficulty change it un-readies the other humans. The lobby asks the server's
//     visual sets (server/plugins/visualSet.js resolve: loaded cosmetic plugins of scope `room`, their requirements
//     switched on, in load order, within the size limit — PLUGIN_UNKNOWN / PLUGIN_BLOCKED / PLUGIN_DEPENDENCY /
//     PLUGIN_CONFLICT / PLUGIN_LIMIT otherwise; none given to the Lobby → PLUGIN_UNKNOWN) and the room's content becomes
//     `{ cs, vanilla: true, vs, plugins: [{ id, version, class, hash, auto? }], warnings, bytes }`: `cs` stays the vanilla
//     one — art never changes a battle, so the match, its BattleSpecs and the golden results are those of the original
//     content and ▸ such a match counts as the original game in the statistics overview (the owner's decision of
//     2026-10-13: gameplay and numbers unchanged) —, `vs` names the
//     art every member's page draws with (/vs/<vs16>/overlay.json, composed by public/js/content.js on the page's own
//     manifest). An empty list brings back
//     exactly the vanilla shape above. The set is the room's: kept across its matches and a host change, held in the
//     visual sets while the room uses it (hold / release) and gone with the room. The same set again (the same `vs`)
//     un-readies nobody; ▸ when only its 「自动」 marks changed (a plugin first switched on automatically is now chosen, or
//     the other way round) the new state is broadcast without un-readying. A request that changes nothing (the same `vs`
//     and the same marks) — or a refused one — leaves the host's result replay (a settlement screen still open:
//     dropReplay; a change is the host moving on). ▸ When a plugin of the room's set changes on disk while the room holds
//     it (the visual sets' onStale, after the registry read the folders again), the host is told once (an m.toast: apply
//     the room's plugins again — the panel's 「重新应用」 sends the same list, which resolves to the set of the files as
//     they are now) — during a match, once the room is back in its lobby (onMatchEnd), when it can be done; nothing
//     changes by itself — ▸ but in a room the plugin studio names (DESIGN §32.9: `autoApplyPlugins`, set by
//     server/studio/index.js — a room whose host is the plugin's author or whose host is its only player) the same choice
//     is applied again at once, during a match too (refreshPlugins: art never changes a battle, the `cs` stays the vanilla
//     one; nobody is un-readied), and the host is told only when that fails.
//   * Gameplay plugins (DESIGN §32.6, P1c): room.setPlugins also takes the server's content plugins (data: numbers,
//     records, modes). The lobby's `plugins` (server/plugins/roomSets.js) closes the list over its requirements, refuses
//     conflicts, other classes and scopes, what the server owner's plugins/config.json does not allow and — unless it
//     allows them — gameplay plugins made for other game versions (PLUGIN_INCOMPATIBLE), and builds the room's content set:
//     a `cs` of its own (server/plugins/contentSets.js; at most limits.maxSets such sets held by rooms at once, else
//     PLUGIN_BUSY). The room's content is then `{ cs, vanilla: false, plugins: [{ id, version, class, hash, auto? }],
//     warnings, bytes, dataBytes, vs?, modes?, modeId? }` and ▸ the room is held to it like to a visual set (holdContent /
//     releaseContent). Its members' pages load and check that set (/cs/<cs16>/…, public/js/content.js) and say so with
//     room.contentReady { cs } — `seats[].content` (and `spectators[].content`) is 'loading' | 'ready' | 'failed' in such a
//     room only, reset to 'loading' when the set changes and when the member's socket drops (a reloaded page loads it
//     again); room.ready { ready: true } and room.start wait for every player's 'ready' (CONTENT_NOT_READY). A new room
//     starts with the policy's `default` plugins (none: the original game).
//     room.setMode { modeId } (host, before the match): an official mode of the room's type sets the difficulty; a mode
//     of the room's content set (content.modes, same room type) becomes content.modeId — the match's modeId — until the
//     host picks a difficulty or the set no longer has it; ▸ like a difficulty change it un-readies the other humans.
//     The match of such a room runs in that set's match host (server/match/host/ — a child process, a worker thread with
//     SP_MATCH_HOST=worker: hosts.create — the match is a MatchProxy whose answers are Promises), with opts.cs = the set's cs, opts.requireCs (a b.result naming another
//     content is refused) and opts.vs; ▸ every message and event of such a room is handled in order, one at a time, on
//     the room's own queue (serial): a request waits for the previous one's answer. A vanilla room never queues — its
//     match is in this process and answers at once, exactly as before. A loadout, 干员持有 list or 自选 roster stored while
//     the player was in a room of another content is filtered to the room's data when its match starts (an id the set
//     does not know is dropped, the rest kept — design study §6.9), and room.loadout / room.ownership / room.diy are
//     checked against the room's own data (and its 自选 list). When the worker stops (a crash, the watchdog), the match
//     ends with summary.reason 'plugin-crash' | 'plugin-hang' | 'plugin-start' and the room is back in its lobby.
//   * Spectator seats (community report #26, owner's decision 2026-10-04 — a remake feature, the official room has none):
//     room.spectate { code } takes one of a co-op room's MAX_SPECTATORS (2) spectator seats, in its lobby or while its
//     match runs (▸ solo rooms: ROOM_FULL). A spectator is not a player: never in `seats`, never counted for the 1–4 players
//     or the start gate, never host, never keeps a room alive (a room whose last human leaves closes with room.closed
//     {empty} for its spectators). It receives room.state (`spectators: [{ playerId, name, connected }]`) and every match
//     broadcast (m.public, m.ticker, m.emote, b.pool — public data); the match registers it (opts.spectators /
//     addSpectator) and shows it fields like an eliminated player (b.start watch / m.field), never an m.private. It may
//     only g.watch (the heavy bucket, like every watcher), g.leave / room.leave, and room.loadout / room.ownership /
//     room.diy (stored for its session, never handed to the match); anything else → SPECTATOR (▸ emotes too). Host: room.removeSpectator { playerId } any
//     time → room.closed {kicked} to it. A spectator in a LOBBY room may take a free player seat with room.join of the same
//     code; a player never switches to spectating in place (ALREADY). Disconnect / grace / reconnect / expiry work as for
//     a player seat (the seat is kept and given back on resume).
//   * 搜寻队友 (DESIGN §90): room.search {on} (host, co-op, the others ready); server/matchmaker.js plans the merges,
//     mergeRooms / autoStart below carry them out. room.state carries `searching` / `searchSince`.
//   * 单人匹配 (DESIGN §90): queue.join {difficulty, versions?, large?} / queue.leave / queue.ai from the lobby, no room meanwhile
//     ((fork) the official versions to be matched for and the Grand Alliance opt-in, DESIGN §90.3 / §90.4);
//     server/soloQueue.js plans, placeSolos below seats and starts in one step. queue.state {queued, ...} answers.
//     Disconnect, expiry, room.create / room.join / room.spectate leave the queue.
//   * Official versions (DESIGN §35.23, M1; shared/versions.js, server/versions.js): a room plays one official version,
//     `room.version` — room.create { version? } (omitted: the server's default version; refused VERSION_UNKNOWN when this
//     server does not enable it, VERSION_UNSUPPORTED when it does not offer the room mode, its data failed to load
//     (server/versions.js available; welcome then omits it) or the server owner's fixed plugins (plugins/config.json
//     rooms: fixed) cannot play it; a difficulty the version lacks is lowered — the highest it
//     offers below, else its lowest: 终极 → 绝境). A room of 第二期下半 (act2autochess, the code constant DEFAULT_VERSION)
//     is exactly the room of before: no new key in its room.state, its match in this process. Another version's room:
//     room.state.version, its content `{ cs: <the version's cs>, vanilla: true, version, plugins }` (official — never
//     unofficial; cosmetic plugins only: gameplay plugins play 第二期下半 only, VERSION_UNSUPPORTED), every member's page
//     loads and checks that version's data like a gameplay plugin's set (room.needsContent: seats[].content, contentReady,
//     CONTENT_NOT_READY), room.setDifficulty / room.setMode accept only the version's modes (BAD_TARGET), settings are
//     checked against its data, and its match runs in that version's match host (server/match/host/, kind 'version':
//     opts.version, opts.requireCs) — never in this process, whose module singletons hold 第二期下半's data (INTERNAL
//     without one, unless a test gave its own MatchClass).
//     The version switch, before the match, modelled on 重刷 (server/match/match/setupVote.js): the host proposes
//     (room.proposeVersion { version }: refused NOT_IN_ROOM, SPECTATOR, NOT_HOST, ROOM_STARTED, VERSION_UNKNOWN,
//     VERSION_UNSUPPORTED — the room mode, or gameplay plugins on and the target not 第二期下半 —, ALREADY, VERSION_VOTE,
//     RATE — `versionProposeGapMs` (300 ms) since the last proposal, `versionRetryMs` (5 s) after a declined or expired
//     vote [ASSUMED] —, NOT_READY — a seated human offline —, VERSION_UNSUPPORTED when the target's data failed to load,
//     and VERSION_UNSUPPORTED again when the room's cosmetic plugins do not resolve on the target, checked last);
//     ▸ a lone active human switches at once; otherwise a vote opens: voters = the seated humans then (seat order; AI and
//     spectators never vote), the host counted as agreed, `versionVoteMs` (60 s [ASSUMED]: a room has no clock to pause,
//     unlike 重刷) to answer. room.versionVote { voteId, agree }: a decline cancels (toast to every member), the last
//     agreement switches. room.cancelVersionVote { voteId } (host). A seat taken by a human (a join, a spectator sitting
//     down), a player seat freed (leave, kick, grace timeout, expiry), a host change, a voter's socket dropping and a
//     match start void it (toast); spectators coming or going and AI seats do not. While it is open room.start,
//     room.setPlugins and room.setMode answer VERSION_VOTE. room.state.versionVote { id, proposerId, version, voters,
//     agreed, remainingMs } while open (remainingMs: a duration by the lobby's clock, never a wall clock).
//     The switch (applyVersion): room.version, the difficulty lowered as at create, the content the version's base with
//     the room's cosmetic plugins applied again (none when they do not resolve there), every member's page loading it
//     again, the other humans un-readied, the WHOLE result replay dropped (its frames name the old version's chess ids),
//     every human seat's loadout / 潜能 / 干员持有 / 自选 cleared (the pages send them again) and a seat card the version
//     lacks dropped. ▸ A setting sent in such a room before its page reported the room's content ready is kept unverified
//     (the version's chess ids are reused with other operators: chess_char_1_02 is 角峰 in 第二期, 讯使 in 第一期) — a
//     version room's match then drops that loadout's skill / module choices and that 干员持有 list whole, while 潜能 /
//     练度 and 自选 (keyed by charId) are checked again against the version's data (seatSettings); a setting checked for
//     another content keeps only the ids whose operator (charId) is the same in both data sets.

import { aiTakeover, resetAiTakeover, reconcileAiTakeover } from './aiTakeover.js';
import { randomBytes, randomInt } from 'node:crypto';
import { CODE_ALPHABET, DIFFICULTIES, ERR, MAX_SEATS, MAX_SPECTATORS, ROOM_CODE_LEN, modeIdFor, normalizeRules } from '../shared/constants.js';
import { anyRule, sameRuleValue, rulesInForce, ruleLabels, ruleOf } from '../shared/rules.js';
import { CHAT_BUSY_MS, CHAT_COOLDOWN_GRACE_MS, EMOTE_COOLDOWN_MS, ROOM_CHAT_GAP_MS, ROOM_CHAT_HISTORY_BYTES, ROOM_CHAT_HISTORY_LINES } from '../shared/constants.js';
import { chatLine } from '../shared/text.js';
import { chatBudgetTake, chatLimitCheck, chatLimitGate, chatLimitState, chatNetworkCheck, chatNetworkSweep, chatWireBytes, utf8Bytes } from './match/chatLimit.js';
import { CHAT_ON } from './match/chatWallet.js';
import { LARGE_ROOM_SEATS, IDLE_PREP_ROUNDS, SQUAD_SEATS, ROOM_PASSWORD_RE, ROOM_PASSWORD_TRIES, ROOM_PASSWORD_WINDOW_MS, squadOfSeat, squadMoveWait, squadMoveLog, SQUAD_MOVE_LOG_MAX } from '../shared/largeRoom.js';
import { checkLoadout, checkLoadoutOps, cultivationCharIds, checkNotOwned, checkDiyPicks, charPotentialChanges, checkSkinSelection, operatorCharIds, validateC2S, CROSS_CARRY_MAX_LEN } from '../shared/protocol.js';
import { cleanOutfits } from '../shared/outfits.js';
import { knownAvatar } from '../shared/avatars.js';
import { encode, isErrCode, sendRaw, sendSession } from './net.js';
import { getData as defaultGetData, lookup } from './data.js';
import { Match as DefaultMatch } from './match/Match.js';
import { altArtChance } from './match/results.js';
import { KITTED_CHARS } from './sim/content/kits/index.js';
import { Matchmaker, groupReady, isMatchable, roomSize, roomCap, poolKey, squadCounts, squadFree, fitSquads } from './matchmaker.js';
import { countPresence } from './presence.js';
import { SoloQueue, planSolos, entryDifficulty, entryVersions } from './soloQueue.js';
import { PeerRelay } from './peerRelay.js';

const VANILLA_KITTED = new Set(KITTED_CHARS);
import { isContentHash } from '../shared/plugins/identity.js';
import { ruleOption } from '../shared/plugins/rules.js';
import { msg, wireMessage } from '../shared/i18n.js';
import { DEFAULT_VERSION } from '../shared/versions.js';
import { DEFAULT_ROOM_BOT, FILL_PRESETS, isRoomBot } from '../shared/botProfiles.js';
import { validateCustomChallenge } from '../shared/customChallenge.js';
import { parseTestModeEnv, testModeGate, unrecognizedTestMode } from './testMode.js';

export { CODE_ALPHABET };

/** Tunables. */
export const LOBBY_DEFAULTS = Object.freeze({
  lobbyGraceMs: 60_000,   // disconnected humans keep their lobby seat this long
  // While the server is closed for maintenance (#193): a human silent this long on a choice screen is removed from the
  // match, and a match whose humans are all silent this long is ended (0 = off)
  afkKickMs: 120_000,
  afkEndMs: 150_000,
  maxRooms: 1000,
  maxRoomsPerAddr: 16,    // rooms created from one client network that may exist at once (0 = unlimited)
  maxMatchesPerAddr: 8,   // matches started from one client network that may run at once (0 = unlimited)
  resyncMinGapMs: 1000,   // heavy resyncs (match state / result replay) per session at most this often on repeated hellos
  soloReconnectWindowMs: null, // a dropped solo run stays resumable this long (null = data singleReconnectTime, 24 h)
  versionVoteMs: 60_000,  // an open version vote is cancelled after this long (header "Official versions") [ASSUMED]
  versionRetryMs: 5_000,  // no new version proposal this long after a declined or expired vote [ASSUMED]
  versionProposeGapMs: 300, // nor this soon after the last proposal (重刷's debounce)
  roomCode: null,         // --room-code / roomCode: a fixed alliance key for every new room (null = random per room)
  largeRooms: null,       // (fork) 8-seat rooms (shared/largeRoom.js): null = the env SP_LARGE_ROOMS=1
  roomListGapMs: 500,     // (fork) rooms.list is sent at most this often to the pages watching it
  publicLobbyGapMs: 2000, // (fork) publicLobbies.list is sent at most this often to homescreen watchers (#115)
});

const MAX_PUBLIC_LOBBIES = 50;

/** The stamp of a setting a version room's page sent before it reported the room's content ready (header). */
const UNVERIFIED_CS = 'unverified';

/**
 * The difficulty of a room created without one (room.create's `difficulty` left out; see the header) [ASSUMED: 标准 —
 * the event's room is changed by its creator after 创建同盟, its starting difficulty is not recorded; the event room of
 * research 06 §3.2 shows ♜ 标准模拟 in its footer pill].
 */
export const DEFAULT_DIFFICULTY = 'FUNNY';

/** Official `singleReconnectTime` (s) when the data lacks it (constData, research 01 §1). */
export const SOLO_RECONNECT_FALLBACK_SEC = 86_400;

/** Display names for AI teammates (the tutorial NPCs first, then a few familiar faces). */
export const BOT_NAMES = Object.freeze(['AI·华法琳', 'AI·阿米娅', 'AI·惊蛰', 'AI·杜宾', 'AI·凯尔希', 'AI·可露希尔']); // i18n-ignore: player names (docs/I18N.md)
/**
 * (fork) The same names in the other languages (GitHub #89): the host's client sends its language with room.addBot /
 * queue.ai, and the AI is named in it once, for everyone in the room. The official names (data/i18n names; 可露希尔 isn't
 * an operator there).
 */
export const BOT_NAMES_BY_LANG = Object.freeze({ // i18n-ignore: player names (docs/I18N.md)
  en: Object.freeze(['AI·Warfarin', 'AI·Amiya', 'AI·Leizi', 'AI·Dobermann', "AI·Kal'tsit", 'AI·Closure']),
  ja: Object.freeze(['AI·ワルファリン', 'AI·アーミヤ', 'AI·レイズ', 'AI·ドーベルマン', 'AI·ケルシー', 'AI·クロージャ']),
  ko: Object.freeze(['AI·와파린', 'AI·아미야', 'AI·레이즈', 'AI·도베르만', 'AI·켈시', 'AI·클로저']),
  'zh-TW': Object.freeze(['AI·華法琳', 'AI·阿米婭', 'AI·驚蟄', 'AI·杜賓', 'AI·凱爾希', 'AI·可露希爾']),  // i18n-ignore: player names
});
/** The AI names for a client language (`en`, `en-US`, `zh-TW` …); Chinese (BOT_NAMES) for any other. */
export function botNames(lang) {
  if (typeof lang !== 'string') return BOT_NAMES;
  return BOT_NAMES_BY_LANG[lang] || (lang.startsWith('zh') ? null : BOT_NAMES_BY_LANG[lang.split('-')[0]]) || BOT_NAMES;
}

/**
 * (fork) Seats a new AI at free seat `idx`: named in `lang` (botNames), playing `bot` (GitHub #107; the default profile is
 * stored as none, header).
 */
function seatBot(room, idx, lang, bot) {
  const used = new Set(room.seats.filter((s) => s && s.isBot).map((s) => s.name));
  const name = botNames(lang).find((n) => !used.has(n)) || `AI·${idx + 1}`;
  let playerId;
  do playerId = 'ai_' + randomBytes(4).toString('hex'); while (room.seatOf(playerId));
  room.seats[idx] = { seat: idx, playerId, name, isBot: true, ready: true, connected: true, left: false,
    ...(isRoomBot(bot) && bot !== DEFAULT_ROOM_BOT ? { bot } : null) };
}

/**
 * (fork, GitHub #107) Match opts.botStrategySeats for the room's AI seats that play another profile than the default,
 * over the operator's SP_BOT_STRATEGY_SEATS (which Match reads only when the opts have none): {} when no seat has one.
 * @returns {{ botStrategySeats?: Record<string, string> }}
 */
export function roomBotSeats(room, envSeats = process.env.SP_BOT_STRATEGY_SEATS) {
  const picks = Object.fromEntries(room.seats.filter((s) => s && s.isBot && s.bot).map((s) => [String(s.seat), s.bot]));
  if (!Object.keys(picks).length) return {};
  const fromEnv = typeof envSeats === 'string' && envSeats.trim()
    ? Object.fromEntries(envSeats.split(',').map((part) => part.split(':').map((x) => x.trim())).filter(([k, v]) => k && v))
    : {};
  return { botStrategySeats: { ...fromEnv, ...picks } };
}

const OK = Object.freeze({ ok: true });
const fail = (code, detail) => (detail ? { error: code, detail } : { error: code });
/** A match's answer to a request as the platform replies it: OK, or its error (an unknown code: INTERNAL). */
const matchAnswer = (res) => (res && typeof res === 'object' && res.error
  ? fail(isErrCode(res.error) ? res.error : ERR.INTERNAL, typeof res.detail === 'string' ? res.detail : undefined)
  : OK);
const noopLog = { info() {}, warn() {}, error() {}, debug() {} };
/** What a retiring lobby refuses (retire()): everything that opens a room, a queue or a match. */
const RETIRED_MSGS = new Set(['room.create', 'room.join', 'room.spectate', 'room.start', 'room.search', 'queue.join', 'queue.ai']);
/** (fork) Lines one match logs of refused frames (Lobby.onRejected), one per message type; then one "more suppressed". */
export const REJECTED_LOG_MAX = 10;

/**
 * @typedef {{ seat: number, playerId: string, name: string, isBot: boolean, ready: boolean,
 *             connected: boolean, left: boolean, loadout?: Record<string, { skill: number, module: string|null }> | null,
 *             ops?: Readonly<Record<string, { potential: number, cultivate: number }>> | null,
 *             notOwned?: readonly string[] | null, diy?: Readonly<Record<string, DiyLoadout>> | null,
 *             skins?: Readonly<Record<string, string>> | null,
 *             card?: string | null,
 *             content?: 'ready' | 'failed' | null, contentGen?: number, loadoutCs?: string | null, notOwnedCs?: string | null,
 *             diyCs?: string | null, consentCs?: string | null }} Seat
 *   content: a room with gameplay plugins — whether the player's page loaded and checked its content (header "Gameplay
 *   plugins"; null = still loading); contentGen: counts the seat's disconnects (a queued room.contentReady of an earlier
 *   page no longer counts); loadoutCs / notOwnedCs / diyCs: the content its settings were checked for
 * @typedef {{ charId: string, skillIndex: number, uniEquipId: string|null }} DiyLoadout
 */

/** Deep-frozen copy of a checked loadout (shared by the session, the seat and the match's PlayerState). */
function freezeLoadout(loadout) {
  const out = {};
  for (const [id, e] of Object.entries(loadout || {})) out[id] = Object.freeze({ skill: e.skill, module: e.module ?? null });
  return Object.freeze(out);
}

/** Deep-frozen copy of checked operator settings (0.2.2 潜能 / 练度; shared by the session, the seat and the match). */
function freezeOps(ops) {
  const out = {};
  for (const [id, e] of Object.entries(ops || {})) out[id] = Object.freeze({ potential: e.potential, cultivate: e.cultivate });
  return Object.freeze(out);
}

/** The charIds a player may set a potential / 练度 for, per data object (shared/protocol.js cultivationCharIds). */
const OPS_IDS = new WeakMap();
function opsCharIds(data) {
  if (!data || typeof data !== 'object') return new Set();
  let ids = OPS_IDS.get(data);
  if (!ids) { ids = cultivationCharIds(data.chess, data.backups); OPS_IDS.set(data, ids); }
  return ids;
}

/** The operator charIds a seat card may show (room.card's whitelist, the client's picker list): the visible, non-自选
 * chess records (no hidden preset) plus the 自选编队 pool (`backups.diy.ownedPool` — operators outside the chess pool with
 * no chess record of their own; a seat card shows their portrait like any other, the roster rules of the room unchanged). */
const CARD_IDS = new WeakMap();
function cardCharIds(data) {
  if (!data || typeof data !== 'object') return new Set();
  let ids = CARD_IDS.get(data);
  if (ids) return ids;
  ids = new Set();
  const chess = data.chess && typeof data.chess === 'object' ? data.chess : null;
  if (chess) for (const c of Object.values(chess)) if (c && !c.isDiy && c.visible !== false && typeof c.charId === 'string') ids.add(c.charId);
  const pool = data.backups && typeof data.backups === 'object' && data.backups.diy && typeof data.backups.diy === 'object'
    ? data.backups.diy.ownedPool : null;
  if (Array.isArray(pool)) for (const id of pool) if (typeof id === 'string' && id) ids.add(id);
  CARD_IDS.set(data, ids);
  return ids;
}

/** Deep-frozen copy of checked 自选 picks (shared by the session, the seat and the match's PlayerState). */
function freezeDiy(picks) {
  const out = {};
  for (const [id, p] of Object.entries(picks || {})) out[id] = Object.freeze({ charId: p.charId, skillIndex: p.skillIndex, uniEquipId: p.uniEquipId ?? null });
  return Object.freeze(out);
}

/**
 * Frozen copy of a skin selection (docs/SKINS.md), keyed by operator charId.
 *
 * A non-plain object, a key that is not a charId, a value that is not a skinId, or a map over the wire cap is refused
 * (`null` — the caller answers BAD_MSG and does not clear what is already stored). A charId `hasOperator` rejects is
 * dropped. The stored copy is then at most the operator count of the room's content, and ≤ 256 [ASSUMED].
 * @param {Record<string, string>} skins `{ [charId]: skinId }`
 * @param {(charId: string) => boolean} hasOperator
 * @returns {Readonly<Record<string, string>>|null}
 */
function freezeSkins(skins, hasOperator) {
  const res = checkSkinSelection(skins, hasOperator);
  if (!res.ok) return null;
  return Object.freeze({ ...res.skins });
}

/** Do two skin selections hold the same pairs (a resend of the same map is not broadcast again)? */
function sameSkins(a, b) {
  const ka = a ? Object.keys(a) : [], kb = b ? Object.keys(b) : [];
  return ka.length === kb.length && ka.every((k) => a[k] === b[k]);
}

/** One room: 4 seat slots, host, difficulty, optional running match. */
/** (fork) A Grand Alliance's password when it goes private without one and never had one: 4 random letters. */
const randomPassword = () => Array.from({ length: 4 }, () => String.fromCharCode(65 + randomInt(26))).join('');

/** (fork) Two squad counts are the same ([a, b]). @param {number[]} a @param {number[] | undefined} b */
const sameSquads = (a, b) => Array.isArray(b) && a[0] === b[0] && a[1] === b[1];

export class Room {
  /**
   * @param {string} code @param {'solo'|'coop'} mode @param {string} difficulty @param {number} now
   * @param {string} [version] the official version the room plays (header "Official versions")
   */
  constructor(code, mode, difficulty, now, version = DEFAULT_VERSION) {
    this.code = code;
    this.mode = mode;
    this.difficulty = difficulty;
    /** the official version the room plays (shared/versions.js id; header "Official versions") */
    this.version = version;
    /**
     * the open version vote, else null: `{ id, proposerId, version, voters, agreed, expiresAt, timer }`
     * @type {{ id: number, proposerId: string, version: string, voters: string[], agreed: Set<string>, expiresAt: number, timer: any } | null}
     */
    this.versionVote = null;
    /** the last vote id (room.state.versionVote.id: 1, 2, …) */
    this.versionVoteSeq = 0;
    /** the lobby clock of the last proposal, and the time before which no proposal is taken (a declined / expired vote) */
    this.versionProposeAt = -Infinity;
    this.versionRetryAt = -Infinity;
    /**
     * 「AI 队友最后选择」 (room.setAiPicksLast, GitHub #338; co-op only, off by default): the match's strategy and 机变 drafts
     * put every human seat before every AI seat (Match opts.aiPicksLast). Kept across the room's matches.
     */
    this.aiPicksLast = false;
    /** lobby rules (shared/constants.js RULE_KEYS), all off until the host sets them; kept across the room's matches */
    this.rules = normalizeRules(null);
    // [ASSUMED] Remake cooperation option, approved 2026-10-24; host opt-in before the match.
    this.aiTakeoverEnabled = false;
    /**
     * 「不限时」 (room.setSoloUnlimited, DESIGN §35.23.10; a timed solo only, off by default): the match is built with
     * opts.soloUnlimited. room.state omits the key unless this is true.
     */
    this.soloUnlimited = false;
    /** (fork, YuriRestia#122) solo vanilla custom challenge definition, else null */
    this.customChallenge = null;
    /** @type {string | null} */
    this.hostId = null;
    /** (fork) seats of the room: MAX_SEATS, or LARGE_ROOM_SEATS for a large room (shared/largeRoom.js), fixed at create */
    this.capacity = MAX_SEATS;
    /** (fork) a locked Grand Alliance room (room.setLock): joining or watching needs `password` (4 letters, upper case) */
    this.locked = false;
    /** @type {string | null} */
    this.password = null;
    /**
     * (fork) a Grand Alliance in the One for All strategy mode (room.create oneForAll / room.setOneForAll): one secret
     * room-wide strategy vote instead of the draft (server/match/match/oneForAll.js). Large rooms only; part of the
     * matchmaking pool (server/matchmaker.js poolKey), so a merge keeps it.
     */
    this.oneForAll = false;
    /** (fork) a Grand Alliance's recent squad moves per player (shared/largeRoom.js squadMoveWait), at most SQUAD_MOVE_LOG_MAX players @type {Map<string, number[]>} */
    this.squadMoves = new Map();
    /** @type {(Seat | null)[]} */
    this.seats = new Array(MAX_SEATS).fill(null);
    /** @type {{ playerId: string, name: string, connected: boolean }[]} spectator seats, ≤ MAX_SPECTATORS (header) */
    this.spectators = [];
    /** @type {any} running Match instance */
    this.match = null;
    /** @type {{ live: boolean, ended: boolean, disposed: boolean, match: any } | null} */
    this.matchCtx = null;
    this.matchCount = 0;
    /** @type {any} summary passed to onEnd by the last match */
    this.lastSummary = null;
    /**
     * Frames of the last match's end, replayed on resync to humans who have not moved on yet.
     * @type {{ publicFrame: string | null, frames: Map<string, string>, pending: Set<string> } | null}
     */
    this.replay = null;
    /** @type {string[] | null} plugins of the room's set that changed on disk — the host not told yet (Lobby.pluginsChanged) */
    this.pluginsChanged = null;
    this.pluginNoticeKeys = {};
    /** @type {string | null} per-network limit key of the creator (net.js clientAddress) */
    this.ownerKey = null;
    /** @type {string | null} per-network limit key of whoever started the running match */
    this.matchKey = null;
    this.createdAt = now;
    this.disposed = false;
    /** 搜寻队友 (server/matchmaker.js) */
    this.searching = false;
    /** @type {number | null} */
    this.searchSince = null;
    /**
     * (fork) What the room promised strangers when it opened to them (search, or a Grand Alliance made public): 'vanilla' =
     * the original game, the lobby rules are cleared and locked (see vanillaLocked); 'modded' = the host may still change
     * the rules, and only players who allow mods meet it. null until then. Part of the matchmaking pool (poolKey).
     * @type {'vanilla' | 'modded' | null}
     */
    this.searchKind = null;
    /**
     * (fork) the room was open to strangers before a match: it searched (搜寻队友), the solo queue formed or filled it, or
     * it was a public Grand Alliance. Its matches have no setup reroll (Lobby.rerollLock; user, 2026-11-13). Never cleared.
     */
    this.wentPublic = false;
    /** (fork) a full matchmade room waiting for its pages to load its content (Lobby.waitContent): since when, for whom */
    /** @type {{ since: number, key: string } | null} */
    this.contentWait = null;
    /**
     * The content set the room plays (DESIGN §32): `{ cs, vanilla, plugins }` — the server's vanilla set, or with the
     * cosmetic plugins its host switched on (header "The room's plugins": `vs`, `warnings`, `bytes` beside them), or a
     * content set with gameplay plugins (header "Gameplay plugins": `vanilla: false`, its own cs, `dataBytes`, `modes`,
     * `modeId`); null when the lobby has no content identity (room.state then carries none).
     * @type {Readonly<{ cs: string, vanilla: boolean, plugins: readonly object[], vs?: string, warnings?: readonly object[],
     *   bytes?: number, dataBytes?: number, modes?: readonly object[], modeId?: string }> | null}
     */
    this.content = null;
    /** Test room (DESIGN §34.8). Set only at create, and only when the process switch is on. Never flipped later. */
    this.test = false;
    /** the room's queue (header "Gameplay plugins": Lobby.serial): what is still waiting or running, and its tail */
    this.queue = { pending: 0, tail: Promise.resolve() };
  }

  /** (fork) An 8-seat room (shared/largeRoom.js): humans only; matchmaking fills it from other Grand Alliances and opted-in queued Doctors (DESIGN §90.4). */
  get large() { return this.capacity > MAX_SEATS; }

  /** Does the room play a content set with gameplay plugins (its own cs; header "Gameplay plugins")? */
  get modded() { return !!this.content && this.content.vanilla === false; }

  /**
   * (fork) A vanilla room's rules cannot change while strangers may be in it: it searches, it is a public Grand Alliance,
   * or another human is seated (a stranger matched in stays after the match). Alone and not searching, the host may edit again.
   * Pure: nothing is stored, so a stopped search, a maintenance stop or a match end cannot reopen the room.
   */
  get vanillaLocked() {
    if (this.searchKind !== 'vanilla') return false;
    if (this.searching || (this.large && !this.locked)) return true;
    return this.seats.filter((s) => s && !s.isBot && !s.left).length > 1 || this.seats.some((s) => s && s.matched);
  }

  /**
   * Must every member's page load and check the room's content before ready / start (header "Gameplay plugins",
   * "Official versions")? A set with gameplay plugins, or another official version than 第二期下半.
   */
  get needsContent() { return this.modded || this.version !== DEFAULT_VERSION; }

  /** @param {string} playerId @returns {Seat | null} */
  seatOf(playerId) {
    for (const s of this.seats) if (s && s.playerId === playerId) return s;
    return null;
  }

  /** @param {string} playerId @returns {{ playerId: string, name: string, connected: boolean } | null} */
  spectatorOf(playerId) { return this.spectators.find((s) => s.playerId === playerId) || null; }

  /** Lowest free seat index, or -1. */
  /**
   * The first free seat, or -1. (fork) Seats held for a group on its way from another server (DESIGN §90.2) are free only
   * to that group's ticket. @param {boolean} [ticket]
   */
  freeSeat(ticket = false) {
    const idx = this.seats.indexOf(null);
    if (idx < 0 || ticket || !this.reservations?.length) return idx;
    const open = this.seats.filter((s) => s === null).length;
    if (!(open > this.reservations.reduce((n, r) => n + r.seats, 0))) return -1;
    // (fork) a Grand Alliance's held seats are per squad (crossReserve): a seat in a squad with room beyond them
    if (!this.large) return idx;
    for (const q of [0, 1]) {
      const held = this.reservations.reduce((n, r) => n + (r.squads?.[q] ?? 0), 0);
      const free = this.seats.slice(q * SQUAD_SEATS, (q + 1) * SQUAD_SEATS).filter((s) => s === null).length;
      if (free > held) return this.freeSeatIn(q);
    }
    return -1;
  }

  /** (fork) The first empty seat of a Grand Alliance's squad `q` (0 = seats 1–4, 1 = seats 5–8), or -1. */
  freeSeatIn(q) {
    for (let i = q * SQUAD_SEATS; i < Math.min(this.seats.length, (q + 1) * SQUAD_SEATS); i++) if (this.seats[i] === null) return i;
    return -1;
  }

  /** Humans that have not departed, in seat order. @returns {Seat[]} */
  activeHumans() { return this.seats.filter((s) => s && !s.isBot && !s.left); }

  /**
   * `room.state` frame (DESIGN §8.1) plus `inMatch`.
   * @param {number} [now] the lobby's clock (an open version vote's remainingMs)
   */
  /** @param {string | null} [viewerId] (fork) who gets this copy: only the host's carries a locked room's password */
  toState(now = Date.now(), viewerId = null) {
    return {
      t: 'room.state',
      // (fork) the operator turned chat off (SP_CHAT=0): the room screen shows no chat log
      ...(CHAT_ON ? {} : { chatOff: true }),
      ...(this.aiTakeoverEnabled ? { aiTakeoverEnabled: true, aiTakeoverVotes: this.aiTakeoverVotes || [] } : {}),
      code: this.code,
      hostId: this.hostId,
      mode: this.mode,
      difficulty: this.difficulty,
      aiPicksLast: this.aiPicksLast,
      rules: { ...this.rules },
      // (fork) a Grand Alliance room's capacity and lock; the password only in the host's copy (the owner's rule: only the
      // host sees the lock settings). Omitted otherwise, so a normal room.state stays identical
      ...(this.large ? { capacity: this.capacity, locked: this.locked, oneForAll: this.oneForAll, ...(this.locked && viewerId != null && viewerId === this.hostId ? { password: this.password } : {}) } : {}),
      inMatch: !!this.match,
      seats: this.seats.map((s) => (s
        ? { seat: s.seat, playerId: s.playerId, name: s.name, isBot: s.isBot, ready: s.ready, connected: s.connected && !s.left,
          // (fork, docs/OUTFITS.md) the seat's outfit choice, when it has one
          ...(s.outfits && Object.keys(s.outfits).length ? { outfits: s.outfits } : null),
          // (fork, GitHub #107) an AI seat's bot profile, only when it is not the default
          ...(s.isBot && s.bot ? { bot: s.bot } : null),
          // a room with gameplay plugins (header "Gameplay plugins"): has this player's page loaded and checked its content?
          ...(this.needsContent && !s.isBot ? { content: s.content || 'loading' } : {}),
          // (fork) came by 搜寻队友 / 单人匹配: this player's page leaves the room's cosmetic plugins out (content.js)
          ...(s.matched ? { matched: true } : {}),
          // 名片干员 (room.card): only a human seat with a card carries the key
          ...(!s.isBot && s.card ? { card: s.card } : {}),
          // (fork) the profile icon (hello.avatar, shared/avatars.js): only a human seat with a known pick carries the key
          ...(!s.isBot && s.avatar ? { avatar: s.avatar } : {}),
          // 干员皮肤 (room.skins, PUBLIC like Match.publicView().players[].skins): the seat card's outfit (header);
          // only a human seat with a non-empty map carries the key
          ...(!s.isBot && s.skins && Object.keys(s.skins).length ? { skins: s.skins } : {}) }
        : null)),
      spectators: this.spectators.map((s) => ({ playerId: s.playerId, name: s.name, connected: s.connected, ...(this.needsContent ? { content: /** @type {any} */ (s).content || 'loading' } : {}), ...(s.matched ? { matched: true } : {}) })),
      searching: this.searching,
      searchSince: this.searchSince,
      ...(this.searchKind ? { searchKind: this.searchKind } : {}),
      ...(this.vanillaLocked ? { vanillaLock: true } : {}),
      ...(this.content ? { content: this.content.trusted ? {...this.content, trusted:{...this.content.trusted, consent:Object.fromEntries(this.seats.filter(x => x && !x.isBot).map(x => [x.seat,x.consentCs === this.content.cs]))}} : this.content } : {}),
      // another official version than 第二期下半, and its open vote (header "Official versions"): omitted otherwise, so a
      // default room's room.state stays identical
      ...(this.version !== DEFAULT_VERSION ? { version: this.version } : {}),
      ...(this.versionVote ? { versionVote: { id: this.versionVote.id, proposerId: this.versionVote.proposerId, version: this.versionVote.version,
        voters: [...this.versionVote.voters], agreed: this.versionVote.voters.filter((id) => this.versionVote?.agreed.has(id)),
        remainingMs: Math.max(0, Math.round(this.versionVote.expiresAt - now)) } } : {}),
      // omitted when false so a normal room.state stays identical
      ...(this.test ? { test: true } : {}),
      // 「不限时」 (header): omitted unless on, so a default room.state stays identical
      ...(this.soloUnlimited === true ? { soloUnlimited: true } : {}),
      ...(this.customChallenge ? { customChallenge: { id: this.customChallenge.id, rev: this.customChallenge.rev, name: this.customChallenge.name, description: this.customChallenge.description, start: this.customChallenge.start, endAt: this.customChallenge.endAt, goals: this.customChallenge.goals } } : {}),
    };
  }
}

/** Room registry + lobby message handlers. Pass an instance as the `handler` of net.js Network. */
export class Lobby {
  /**
   * @param {{
   *   registry: import('./net.js').SessionRegistry,
   *   log?: { info: Function, warn: Function, error: Function, debug?: Function },
   *   MatchClass?: new (opts: object) => any,
   *   getData?: () => object,
   *   now?: () => number,
   *   seedFn?: () => number,
   *   content?: { cs: string } | null,
   *   plugins?: { resolve: (ids: string[], opts?: { scope?: 'room' | 'personal', settings?: object, replacing?: object | null }) => any,
   *     hold?: (vs: string) => void, release?: (vs: string) => void, holdContent?: (cs: string) => void,
   *     releaseContent?: (cs: string) => void, onContentStale?: (fn: (cs: string, ids: string[]) => void) => () => void, onStale?: (fn: (vs: string, ids: string[]) => void) => () => void,
   *     unofficial?: () => number, hasNotices?: () => boolean, defaults?: () => string[], dataOf?: (cs: string) => any, kittedOf?: (cs: string) => any,
   *     contentInUse?: () => number } | null,
   *   hosts?: { create: (cs: string, opts: object) => any, stats?: () => object } | null,
   *   versions?: ReturnType<typeof import('./versions.js').createVersionSets> | null,
   *   versionHosts?: { create: (cs: string, opts: object) => any, stats?: () => object } | null,
   *   options?: Partial<typeof LOBBY_DEFAULTS>,
   * }} opts
   *   content: the server's vanilla content (server/plugins/identity.js; header "Content identity"); plugins: what a host
   *   chooses from — the room's sets (server/plugins/roomSets.js: visual sets and content sets; header "The room's
   *   plugins", "Gameplay plugins"); hosts: the match hosts a room with gameplay plugins runs its match in
   *   (server/match/host/index.js; none: such a match runs here, unit tests); versions: the official versions this server
   *   offers (server/versions.js; none: 第二期下半 alone — header "Official versions"); versionHosts: the match hosts of
   *   the other versions (server/match/host/index.js, kind 'version')
   */
  constructor({ registry, log = noopLog, MatchClass = DefaultMatch, getData = defaultGetData, now = Date.now, seedFn, content = null, plugins = null, hosts = null,
    versions = null, versionHosts = null, simPool = null, options = {} }) {
    this.registry = registry;
    /** the vanilla content set every room plays (header "Content identity"), or null */
    this.vanilla = content && isContentHash(content.cs) ? Object.freeze({ cs: content.cs, vanilla: true, plugins: Object.freeze([]) }) : null;
    /** the server's room sets — visual and content (header "The room's plugins", "Gameplay plugins"), or null */
    this.plugins = plugins;
    /** the match hosts (header "Gameplay plugins"), or null */
    this.hosts = hosts;
    /** the official versions this server offers and their match hosts (header "Official versions"), or null */
    this.versions = versions;
    this.versionHosts = versionHosts;
    /**
     * The server's own simulation pool for bot rehearsals (server/workers/roomPool.js), or null when the operator
     * started none — then every rehearsal stays on this thread, exactly as before.
     */
    this.simPool = simPool;
    this.log = log;
    /** (fork) onRejected: what each match has logged of the frames validateC2S refused (dropped with the match) */
    this._rejectedLog = new WeakMap();
    this.MatchClass = MatchClass;
    this.getData = getData;
    this.now = now;
    this.seedFn = seedFn || (() => randomInt(2 ** 32));
    const testModeOpt = options.testMode;
    const testHostOpt = options.testHost;
    if (Object.hasOwn(options, 'testMode') || Object.hasOwn(options, 'testHost')) {
      options = { ...options };
      delete options.testMode;
      delete options.testHost;
    }
    this.opts = { ...LOBBY_DEFAULTS, ...options };
    // A fixed alliance key (--room-code / roomCode): every room this process creates uses it. server/index.js parses
    // the argument once at startup; a test passes it directly. Nothing is read from the environment or persisted.
    if (this.opts.roomCode) {
      // The fixed key is an admission secret: ordinary room lifecycle logs must not expose it either.
      const key = this.opts.roomCode;
      this.log = Object.fromEntries(['info', 'warn', 'error', 'debug'].map(level => [level,
        (...args) => log[level]?.(...args.map(value => typeof value === 'string' ? value.split(key).join('[fixed room]') : value)),
      ]));
    }
    // Test rooms stay off until the bound address is known (setTestHost). An empty host fails closed, so a
    // server that is about to bind 0.0.0.0 does not briefly accept test rooms on the default. [ASSUMED] the
    // env words are parsed in server/testMode.js.
    const rawMode = testModeOpt != null ? testModeOpt : (typeof process !== 'undefined' && process.env ? process.env.SP_TEST_MODE : undefined);
    this.testMode = parseTestModeEnv(rawMode);
    this.testUnrecognized = unrecognizedTestMode(rawMode);
    this.testHost = '';
    this.testEnabled = false;
    this.testWarn = this.testUnrecognized;
    if (testHostOpt != null) this.setTestHost(testHostOpt);
    /** @type {Map<string, Room>} */
    this.rooms = new Map();
    /** @type {Map<string, NodeJS.Timeout>} lobby grace timers by playerId */
    this.graceTimers = new Map();
    /** @type {Map<string, NodeJS.Timeout>} deferred (coalesced) resyncs by playerId */
    this.resyncTimers = new Map();
    /** @type {Map<string, number[]>} (fork) room chat: recent line times per network address (server/match/chatLimit.js) */
    this.chatNets = new Map();
    /** per-network limit warnings: at most one log line per 10 s (the rest are counted) */
    this.limitLog = { at: -Infinity, suppressed: 0 };
    this.soloQueue = new SoloQueue();
    /** Planned maintenance (server/maintenance.js MaintenanceBoard), wired by server/index.js; null = none. */
    this.maintenance = null;
    this.matchmaker = new Matchmaker(this, options);
    /** a newer generation took over (server/generation.js): running matches finish, nothing new starts here */
    this.retiring = false;
    /** (fork) every match this process created, all rooms (results.js altArtResult counts them; resets on restart) */
    this.matchesCreated = 0;
    /** (fork) server/altArt.js AltArtLedger: picked rooms + the journal (server/index.js sets it; null = neither) */
    this.altArt = null;
    /** (fork) server/records.js RecordStore: the anonymous match records (server/index.js sets it with SP_RECORDS; null = off) */
    this.records = null;
    /** (fork, GitHub #250) server/ccLeaderboard.js CcLeaderboardStore: persistent SPA-CC leaderboard (null = off) */
    this.ccLeaderboard = null;
    this.peerRelay = new PeerRelay({ now, log });
    this.publicDeliveries = new WeakMap();
    /** log lines said once (warnOnce) */
    this.told = new Set();
    /** a held visual set whose plugins changed on disk: its rooms' hosts are told (header "The room's plugins") */
    this.offStale = typeof plugins?.onStale === 'function' ? plugins.onStale((vs, ids) => this.pluginsChanged(vs, ids)) : null;
    /**
     * Whether a room applies a change of its plugins on disk by itself (header "The room's plugins"): `({ code, hostId,
     * humans, inMatch }) => boolean`, set by the plugin studio (server/studio/index.js); null — every host is told.
     * @type {((room: { code: string, hostId: string, humans: number, inMatch: boolean }) => boolean) | null}
     */
    this.autoApplyPlugins = null;
    this.offContentStale = plugins?.onContentStale?.((cs, ids) => this.pluginsChanged(cs, ids, 'content')) || null;
    /** (fork) 8-seat rooms allowed (shared/largeRoom.js; option largeRooms, else the env SP_LARGE_ROOMS=1) */
    this.largeRooms = this.opts.largeRooms ?? (typeof process !== 'undefined' && process.env?.SP_LARGE_ROOMS === '1');
    /** @type {Set<any>} (fork) sessions watching the Large rooms list (rooms.watch) */
    this.roomWatchers = new Set();
    /** (fork) this server's region id and the other regions' rooms (server/peerLink.js), set by startServer; null: one server */
    this.region = null;
    /** @type {(() => any[]) | null} */
    this.peerRooms = null;
    this._roomListTimer = null;
    this._roomListAt = -Infinity;
    /** @type {Set<any>} (fork) sessions watching live public lobbies (publicLobbies.watch, #115) */
    this.publicLobbyWatchers = new Set();
    /** @type {(() => any[]) | null} */
    this.peerPublicLobbies = null;
    this._publicLobbyTimer = null;
    this._publicLobbyAt = -Infinity;
    this._lastPublicLobbiesJson = null;
    this._publicLobbyCodes = new Set();
  }

  /**
   * The address this process bound. Test rooms stay disabled until this runs. `host` empty fails closed.
   * @param {string} host
   * @returns {{ enabled: boolean, warn: string|null }}
   */
  setTestHost(host) {
    this.testHost = typeof host === 'string' ? host : '';
    const gate = testModeGate(this.testMode, this.testHost);
    this.testEnabled = gate.enabled === true;
    this.testWarn = this.testUnrecognized || gate.warn;
    return { enabled: this.testEnabled, warn: this.testWarn };
  }

  /**
   * The plugins `ids` of the visual set `vs` changed on disk: the host of every room using it is told to apply the room's
   * plugins again (header "The room's plugins") — a host offline now misses it; the panel's 「重新应用」 is always there.
   * @param {string} vs @param {string[]} ids
   */
  pluginsChanged(vs, ids, kind = 'visual') {
    for (const room of this.rooms.values()) {
      if (room.disposed || (kind === 'content' ? room.content?.cs : room.content?.vs) !== vs) continue;
      const noticeKey = `${room.content?.cs}|${room.content?.vs || ''}`;
      if (room.pluginNoticeKeys[kind] === noticeKey) continue;
      // the plugin studio's rooms (the author hosts, or plays alone): the same choice again at once (refreshPlugins)
      let auto;
      try { auto = !!this.autoApplyPlugins?.({ code: room.code, hostId: room.hostId, humans: room.activeHumans().length, inMatch: !!room.match }); } catch { auto = false; }
      if (kind === 'visual' && auto && this.refreshPlugins(room)) continue;
      room.pluginNoticeKeys[kind] = noticeKey;
      this.log.info(`[lobby] ${room.code} plugins changed on disk: ${ids.join(', ')} — the host is asked to apply them again`);
      // during a match the panel cannot change them: the host hears it once the room is back in its lobby (onMatchEnd)
      room.pluginsChanged = [...new Set([...(room.pluginsChanged || []), ...ids])];
      if (!room.match) this.tellPluginsChanged(room);
    }
  }

  /**
   * Apply a room's plugins again as they are on disk now (header "The room's plugins": the plugin studio's rooms) — the
   * plugins its host chose (not the 「自动」 ones), resolved again (resolveContent); the room's content becomes the new set,
   * held in its place, and every member hears it. Allowed during a match: a cosmetic set never changes a battle (the `cs`
   * stays the vanilla one) and nobody is un-readied. Only a room of cosmetic plugins: one with gameplay plugins (DESIGN
   * §32.6) would get another `cs` — every page loads and checks it again, the players are un-readied, a match keeps its
   * set — so its host is told instead, as is the host of a room whose plugins would now make one. Whether it worked
   * (false: the host is told).
   * @param {Room} room
   */
  refreshPlugins(room) {
    const before = room.content;
    if (!before?.vs || before.vanilla === false || !this.vanilla || !this.plugins) return false;
    const ids = before.plugins.filter((p) => !p.auto).map((p) => p.id);
    const r = this.resolveContent(room, ids);
    if (!('content' in r) || !r.content) { this.log.info(`[lobby] ${room.code} plugins changed on disk and no longer apply: ${'detail' in r && r.detail ? r.detail : ('error' in r ? r.error : '?')}`); return false; }
    const next = r.content;
    if (next.vanilla === false || !next.vs) return false;
    room.pluginsChanged = null;
    if (next.vs === before.vs) return true;
    room.content = next;
    this.holdContent(next);
    this.releaseContent(before);
    this.log.info(`[lobby] ${room.code} plugins applied again: ${next.plugins.map((p) => `${p.id}@${p.version}`).join(', ')}`);
    this.broadcastState(room);
    return true;
  }

  /** Tell the host of `room` that its plugins changed on disk (pluginsChanged), once. @param {Room} room */
  tellPluginsChanged(room) {
    const ids = room.pluginsChanged;
    room.pluginsChanged = null;
    // the room's set changed since (re-applied, switched off): nothing to tell
    if (!ids || !room.content?.plugins?.length) return;
    const names = ids.slice(0, 8).join('、');
    this.sendToPlayer(room, room.hostId, { t: 'm.toast', kind: 'warn', ...wireMessage(msg('房间插件「{names}」的文件在服务器上变了，请在插件面板中点「重新应用」', { names })) });
  }

  /**
   * Stop taking new rooms, queues and matches for good (server/generation.js). Running matches play on; the waiting
   * rooms and queues are left to the clients, which `sys.retire` sends to the new generation.
   */
  retire() {
    if (this.retiring) return;
    this.retiring = true;
    this.matchmaker.stop();
    this.soloQueue.clear();
    for (const r of this.rooms.values()) if (!r.match && r.searching) { r.searching = false; r.searchSince = null; }
  }

  /** room.join / room.spectate of the room the session is already in (a restore after a reload): allowed while retiring. */
  ownRoomMsg(session, msg) {
    if (msg.t !== 'room.join' && msg.t !== 'room.spectate') return false;
    const cur = this.roomOf(session);
    return !!cur && cur.code === String(msg.code ?? '').trim().toUpperCase();
  }

  /** @param {string} code @returns {Room | null} */
  getRoom(code) { return this.rooms.get(String(code).toUpperCase()) || null; }

  /** Counters for /healthz. */
  stats() {
    let matches = 0;
    let humanMatches = 0;
    let humans = 0;
    let bots = 0;
    let spectators = 0;
    let largeMatches = 0;
    for (const r of this.rooms.values()) {
      if (r.match) matches++;
      // (fork) a large room's match a human still plays: a retiring generation keeps it up to LARGE_MAX_AGE_MS (scripts/generations.mjs)
      if (r.large && r.match && r.seats.some((s) => s && !s.left && !s.isBot)) largeMatches++;
      // a match a human still plays (scripts/generations.mjs reap: a retiring generation stops at 0)
      if (r.match && r.seats.some((s) => s && !s.left && !s.isBot)) humanMatches++;
      for (const s of r.seats) if (s && !s.left) (s.isBot ? bots++ : humans++);
      spectators += r.spectators.length;
    }
    return { rooms: this.rooms.size, matches, humanMatches, humans, bots, spectators, ...(this.largeRooms === true ? { largeMatches } : {}) };
  }

  // ---------------------------------------------------------------------------------------------------
  // net.js handler interface
  // ---------------------------------------------------------------------------------------------------

  /**
   * After `welcome`: resend room state / match state for resumed (or repeated) hellos.
   * @param {import('./net.js').Session} session
   * @param {{ resumed: boolean, repeat: boolean }} info
   */
  onHello(session, { resumed, repeat }) {
    if (!resumed && !repeat) return;
    const room = this.roomOf(session);
    if (!room) {
      if (session.notice) {
        sendSession(session, { t: 'room.closed', reason: session.notice });
        session.notice = null;
      }
      if (session.pendingResult) {
        for (const frame of session.pendingResult) if (frame) sendRaw(session.ws, frame);
        session.pendingResult = null;
      }
      return;
    }
    session.notice = null;
    // A result kept for a seat that dropped *during* its match (onMatchEnd) must survive this resume too: the room's
    // replay may be gone (disposeRoom / every other player moved on). Held here and sent after this resume's state, in
    // the order a player who stayed connected gets them (room.state, m.public RESULT, m.result). (upstream PR #912)
    const kept = session.pendingResult;
    session.pendingResult = null;
    // a player seat, or a spectator seat (header): both carry `connected` / `name`
    const seat = room.seatOf(session.playerId) || room.spectatorOf(session.playerId);
    this.clearGrace(session.playerId);
    // Only a visible change (reconnect, rename, new host) is broadcast; a plain resync (repeated hello on a
    // live socket) answers the requester alone, so hello spam cannot amplify into room-wide traffic.
    let changed = !seat.connected;
    seat.connected = true;
    if (!room.match && seat.name !== session.name) { seat.name = session.name; changed = true; }
    // (fork) a new profile icon (a repeated hello from the picker) shows on the seat card at once
    const avatar = this.avatarOf(session, room);
    if (!room.match && (seat.avatar ?? null) !== avatar) { seat.avatar = avatar; changed = true; }
    // (fork, GitHub #118) the opted-in public name follows the profile until the match starts (records only: no broadcast)
    if (!room.match) seat.publicName = session.publicName ?? null;
    if (!room.hostId) { this.migrateHost(room); changed = true; }
    if (changed) this.broadcastState(room);
    else this.sendState(room, session);
    // the room no longer replays the result (resync would send nothing): the kept frames are the only copy
    if (kept && (room.disposed || !room.replay)) for (const frame of kept) if (frame) sendRaw(session.ws, frame);
    if (resumed) this.sendRoomChatLog(room, session);
    this.resync(session, !resumed);
  }

  /**
   * Validated client message from an identified session. A room whose match runs in a match host handles its
   * messages one at a time, in order (serial; header "Gameplay plugins"): the answer is then a Promise (server/net.js
   * replies when it settles).
   * @param {import('./net.js').Session} session
   * @param {any} msg
   * @returns {{ ok: true } | { error: string, detail?: string } | Promise<{ ok: true } | { error: string, detail?: string }>}
   */
  onMessage(session, msg) {
    // Transport handshakes/leases belong to the live socket, independently of a plugin match's IPC queue.
    // In particular, an old queued enable must never opt a replacement socket into peer delivery.
    if (msg?.t === 'p2p.enable' || msg?.t === 'p2p.signal' || msg?.t === 'p2p.ready') return this.handleMessage(session, msg);
    // (fork) a retiring generation refuses new rooms, queues and matches at once — before the room's queue, never delayed
    if (this.retiring && RETIRED_MSGS.has(msg.t) && !this.ownRoomMsg(session, msg)) return fail(ERR.RETIRING, 'this server is being replaced');
    const room = this.queuedRoom(session);
    if (!room) return this.handleMessage(session, msg);
    // a queued room.contentReady speaks for the page that sent it: the seat and its generation now — a disconnect in
    // between bumps it, and the page that comes back checks the set again (contentReady)
    const ctx = msg && msg.t === 'room.contentReady' ? { from: this.seatGen(room, session.playerId) } : null;
    return this.serial(room, () => this.handleMessage(session, msg, ctx));
  }

  /**
   * (fork) A frame of `session` that failed validateC2S (server/net.js): logged so a refused report is never silent again
   * (live 2026-11-13, room FKCJ: every browser's 联防 answer was refused for minutes and nothing showed in the log). Only
   * a member of a running match, one line per message type, at most REJECTED_LOG_MAX lines per match and then one
   * "more suppressed" line: bounded whatever a client sends.
   * @param {import('./net.js').Session} session @param {string} t @param {string} reason
   */
  onRejected(session, t, reason) {
    const room = session && session.roomCode ? this.rooms.get(session.roomCode) : null;
    const match = room && !room.disposed ? room.match : null;
    if (!match) return;
    let seen = this._rejectedLog.get(match);
    if (!seen) { seen = { types: new Set(), lines: 0, suppressed: false }; this._rejectedLog.set(match, seen); }
    if (seen.types.has(t)) return;
    if (seen.lines >= REJECTED_LOG_MAX) {
      if (!seen.suppressed) { seen.suppressed = true; this.log.warn?.(`[match ${room.code}] rejected frames: more suppressed`); }
      return;
    }
    seen.types.add(t);
    seen.lines++;
    this.log.warn?.(`[match ${room.code}] rejected ${t} from ${session.playerId}: ${String(reason).slice(0, 120)}`);
  }

  /** A seat (or spectator seat) of `room` and its content generation (header "Gameplay plugins"), or null. */
  seatGen(room, playerId) {
    const seat = room.seatOf(playerId) || room.spectatorOf(playerId);
    return seat ? { seat, gen: seat.contentGen || 0 } : null;
  }

  /**
   * The room of `session` when its messages go through the room's queue: its match runs in a match host
   * (MatchProxy `hosted`), or something of the room is still pending. Null for every vanilla room.
   * @param {import('./net.js').Session} session
   */
  queuedRoom(session) {
    const room = session.roomCode ? this.rooms.get(session.roomCode) : null;
    return room && !room.disposed && (room.queue.pending > 0 || room.match?.hosted === true) ? room : null;
  }

  /**
   * Run `fn` on the room's queue (header "Gameplay plugins"): at once when nothing of the room is pending — a synchronous
   * answer stays synchronous —, else after everything before it has settled. An answer that is a Promise keeps the room's
   * queue busy until it settles.
   * @template T
   * @param {Room} room @param {() => T} fn
   * @returns {T | Promise<Awaited<T>>}
   */
  serial(room, fn) {
    const q = room.queue;
    if (q.pending === 0) {
      const r = fn();
      if (!r || typeof /** @type {any} */ (r).then !== 'function') return r;
      q.pending++;
      const done = Promise.resolve(r).finally(() => { q.pending--; });
      q.tail = done.then(() => {}, () => {});
      return /** @type {any} */ (done);
    }
    q.pending++;
    const done = q.tail.then(() => fn()).finally(() => { q.pending--; });
    q.tail = done.then(() => {}, () => {});
    return /** @type {any} */ (done);
  }

  /** An event of the room (a disconnect, a resync, an expiry) on its queue: nothing waits for it; a failure is logged. */
  queueEvent(room, fn) {
    let r;
    try { r = this.serial(room, fn); } catch (e) { this.log.error(`[lobby] ${room.code} a room event failed`, e); return; }
    if (r && typeof r.then === 'function') r.then(null, (e) => this.log.error(`[lobby] ${room.code} a room event failed`, e));
  }

  /**
   * One message (onMessage), now. `ctx`: what onMessage noted when it queued the message (a contentReady's seat
   * generation), else null.
   * @param {import('./net.js').Session} session
   * @param {any} msg
   * @param {{ from?: { seat: Seat, gen: number } | null } | null} [ctx]
   */
  handleMessage(session, msg, ctx = null) {
    switch (msg.t) {
      case 'room.create': return this.create(session, msg);
      case 'room.join': return this.join(session, msg);
      case 'room.leave': return this.leave(session);
      case 'room.ready': return this.ready(session, msg);
      case 'room.setDifficulty': return this.setDifficulty(session, msg);
      case 'room.setAiPicksLast': return this.setAiPicksLast(session, msg);
      case 'room.setRules': return this.setRules(session, msg);
      case 'room.setSoloUnlimited': return this.setSoloUnlimited(session, msg);
      case 'room.setAiTakeover': return this.setAiTakeover(session, msg);
      case 'room.aiRequest':
      case 'room.aiVote': return aiTakeover(this, session, msg);
      case 'room.addBot': return this.addBot(session, msg);
      case 'room.removeBot': return this.removeBot(session, msg);
      case 'room.setBot': return this.setBot(session, msg);
      case 'room.fillBots': return this.fillBots(session, msg);
      case 'room.kick': return this.kick(session, msg);
      case 'room.start': return this.start(session);
      case 'room.rerollSetup': return this.rerollSetup(session, msg);
      case 'room.cancelReroll': return this.rerollSetup(session, msg, true);
      case 'room.loadout': return this.loadout(session, msg);
      case 'room.ownership': return this.ownership(session, msg);
      case 'room.diy': return this.diy(session, msg);
      case 'room.outfits': return this.outfits(session, msg);
      case 'room.skins': return this.skins(session, msg);
      case 'room.card': return this.card(session, msg);
      case 'room.chat': return this.roomChat(session, msg);
      case 'room.emote': return this.roomEmote(session, msg);
      case 'room.spectate': return this.spectate(session, msg);
      case 'room.removeSpectator': return this.removeSpectator(session, msg);
      case 'room.search': return this.search(session, msg);
      case 'room.moveSeat': return this.moveSeat(session, msg);
      case 'room.swapSeats': return this.swapSeats(session, msg);
      case 'room.setLock': return this.setLock(session, msg);
      case 'room.setOneForAll': return this.setOneForAll(session, msg);
      case 'rooms.watch': return this.watchRooms(session, msg);
      case 'publicLobbies.watch': return this.watchPublicLobbies(session, msg);
      case 'queue.join': return this.queueJoin(session, msg);
      case 'queue.leave': return this.queueLeave(session);
      case 'queue.ai': return this.queueAi(session, msg);
      case 'room.setPlugins': return this.setPlugins(session, msg);
      case 'room.setMode': return this.setMode(session, msg);
      case 'room.contentReady': return this.contentReady(session, msg, ctx);
      case 'room.consent': return this.consent(session,msg);
      case 'room.proposeVersion': return this.proposeVersion(session, msg);
      case 'room.versionVote': return this.versionVote(session, msg);
      case 'room.cancelVersionVote': return this.cancelVersionVote(session, msg);
      // A client that missed a state-delta frame asks for a full one (shared/stateDelta.js StateReceiver; server/net.js
      // throttles it like the other resend-heavy intents). This is the same heavy resync a repeated hello runs, so it
      // draws from the same per-session budget: the match resends its full state, or the lobby its room state.
      case 'state.resync': return this.resync(session, true) ?? { ok: true };
      case 'p2p.enable': {
        this.peerRelay.enable(session, msg.enabled);
        const room = this.roomOf(session);
        if (room) this.peerRelay.sync(room, [...this.memberSessions(room)], session);
        else sendSession(session, { t: 'p2p.config', enabled: false });
        return OK;
      }
      case 'p2p.signal':
      case 'p2p.ready': {
        const room = this.roomOf(session);
        if (!room) return fail(ERR.NOT_IN_ROOM);
        this.peerRelay.sync(room, [...this.memberSessions(room)]);
        return msg.t === 'p2p.signal' ? this.peerRelay.signal(room, session, msg) : this.peerRelay.ready(room, session, msg);
      }
      default:
        if (typeof msg.t === 'string' && msg.t.startsWith('g.')) return this.routeGameNow(session, msg);
        return fail(ERR.BAD_MSG, `unhandled type ${String(msg.t).slice(0, 32)}`);
    }
  }

  /** The session's socket closed. @param {import('./net.js').Session} session */
  onDisconnect(session) {
    this.peerRelay.disconnect(session);
    this.clearResync(session.playerId); // the next resume resyncs immediately
    this.soloQueue.remove(session.playerId); // 单人匹配: a lost connection leaves the queue (the client says so)
    this.roomWatchers.delete(session); // (fork) a page that comes back asks for the list again
    this.publicLobbyWatchers.delete(session);
    const room = this.roomOf(session);
    // a solo run may be resumed within singleReconnectTime (24 h); everything else keeps the registry's window
    session.resumeWindowMs = room && room.match && room.mode === 'solo' ? this.soloResumeWindowMs(room) : null;
    if (!room) return;
    const player = room.seatOf(session.playerId);
    const seat = player || room.spectatorOf(session.playerId);
    seat.connected = false;
    // the page may come back as a new one (a reload): it loads and checks the room's content again (header "Gameplay
    // plugins") — and a room.contentReady of the page that went, still on the room's queue, no longer counts (seatGen)
    if (room.needsContent) seat.content = null;
    seat.contentGen = (seat.contentGen || 0) + 1;
    // a voter's socket dropped: the version vote is void (header "Official versions")
    if (player && room.versionVote?.voters.includes(session.playerId)) this.voidVersionVote(room, 'members');
    // a spectator's seat is kept like a player's (nothing to tell the match: it plays no field)
    if (room.match) {
      if (player) {
        // a match in a match host hears it in order with the room's messages (header "Gameplay plugins") — not at
        // all when the player is back by then (the resync after the reconnect tells it onReconnect)
        if (this.queuedRoom(session)) this.queueEvent(room, () => { if (!session.connected) this.callMatch(room, 'onDisconnect', session.playerId); });
        else this.callMatch(room, 'onDisconnect', session.playerId);
      }
    } else this.startGrace(room, seat);
    this.broadcastState(room);
  }

  /** The session's reconnect window elapsed (already removed from the registry). */
  onExpire(session) {
    session.notice = null;
    session.pendingResult = null;
    this.clearResync(session.playerId);
    this.soloQueue.remove(session.playerId);
    const code = session.roomCode;
    const room = code ? this.rooms.get(code) : null;
    // in order with the room's messages when its match runs in a match host (header "Gameplay plugins")
    if (room && this.queuedRoom(session)) {
      this.queueEvent(room, () => { if (session.roomCode === code) session.roomCode = null; this.removeMember(room, session.playerId); });
      return;
    }
    session.roomCode = null;
    if (room) this.removeMember(room, session.playerId);
  }

  /**
   * Dispose every room (notifying members with room.closed) — used on server shutdown.
   * @param {string} [reason]
   */
  shutdown(reason = 'shutdown') {
    this.matchmaker.stop();
    this.soloQueue.clear();
    this.offStale?.();
    this.offContentStale?.();
    this.offStale = null;
    this.offContentStale = null;
    for (const room of [...this.rooms.values()]) this.disposeRoom(room, reason);
    for (const t of this.graceTimers.values()) clearTimeout(t);
    this.graceTimers.clear();
    for (const t of this.resyncTimers.values()) clearTimeout(t);
    this.resyncTimers.clear();
    if (this._roomListTimer) { clearTimeout(this._roomListTimer); this._roomListTimer = null; }
    if (this._publicLobbyTimer) { clearTimeout(this._publicLobbyTimer); this._publicLobbyTimer = null; }
    this.roomWatchers.clear();
    this.publicLobbyWatchers.clear();
    this.peerRelay.dispose();
  }

  // ---------------------------------------------------------------------------------------------------
  // room.* handlers
  // ---------------------------------------------------------------------------------------------------

  create(session, { mode, difficulty: asked, test, version: askedVersion, soloUnlimited, capacity, password, oneForAll, customChallenge } = {}) {
    let challenge = null;
    if (customChallenge != null) {
      const checked = validateCustomChallenge(customChallenge, this.getData());
      if (!checked.ok) return fail(ERR.BAD_MSG, `customChallenge: ${checked.error}`);
      challenge = checked.challenge;
      mode = 'solo';
      askedVersion = DEFAULT_VERSION;
      test = undefined;
      capacity = undefined;
      password = undefined;
      oneForAll = undefined;
      if (challenge.start.difficulty) asked = challenge.start.difficulty;
    }
    // A test room exists only when the process switch allowed it. The check runs before the room is built.
    if (test === true && this.testEnabled !== true) return fail(ERR.TEST_DISABLED);
    // (fork) an 8-seat room (shared/largeRoom.js): co-op on the default version, only while the server allows them
    const large = capacity === LARGE_ROOM_SEATS;
    if (large && this.largeRooms !== true) return fail(ERR.BAD_MSG, 'large rooms are off on this server');
    if (large && (mode !== 'coop' || (askedVersion != null && askedVersion !== DEFAULT_VERSION))) return fail(ERR.BAD_MSG, 'a large room is a co-op room of the default version');
    // (fork) a Grand Alliance created private (私密, the room's lock) with its 4-letter password
    if (password != null && (!large || typeof password !== 'string' || !ROOM_PASSWORD_RE.test(password))) return fail(ERR.BAD_MSG, 'a password is a Grand Alliance\'s 4 letters');
    // (fork) One for All is a Grand Alliance strategy mode only
    if (oneForAll === true && !large) return fail(ERR.BAD_MSG, 'One for All is a Grand Alliance mode');
    // the official version (header "Official versions"): left out, the server's default
    const version = askedVersion ?? this.defaultVersion();
    if (!this.versionEnabled(version)) return fail(ERR.VERSION_UNKNOWN);
    if (!this.offered(version, mode).length) return fail(ERR.VERSION_UNSUPPORTED, `${version} has no ${mode} rooms`);
    if (!this.versionAvailable(version)) return fail(ERR.VERSION_UNSUPPORTED, 'the data of this version is not available');
    // left out: the default (header); the protocol refuses any other value that is not a difficulty; one the version
    // lacks is lowered (终极 → 绝境)
    const difficulty = this.fallbackDifficulty(version, mode, DIFFICULTIES.includes(asked) ? asked : DEFAULT_DIFFICULTY);
    const cur = this.roomOf(session);
    if (cur && cur.match) return fail(ERR.ROOM_STARTED, 'leave your running match first');
    if (this.closedForMaintenance()) return fail(ERR.MAINTENANCE);
    if (this.rooms.size >= this.opts.maxRooms) return fail(ERR.INTERNAL, 'too many rooms');
    const key = session.limitKey || null;
    // The room being left disappears with this create when the creator is its only human (a spectator is none).
    const leaving = !!cur && cur.activeHumans().length === 1 && !cur.spectatorOf(session.playerId);
    if (key && this.opts.maxRoomsPerAddr > 0) {
      if (this.countRooms((r) => r.ownerKey === key) - (leaving && cur.ownerKey === key ? 1 : 0) >= this.opts.maxRoomsPerAddr) {
        this.limitWarn(`room limit (${this.opts.maxRoomsPerAddr}) reached for ${session.addr}`);
        return fail(ERR.RATE, 'too many rooms from your network');
      }
    }
    // A fixed key (--room-code) can only belong to one room. This player's own room may hold it and can be left
    // below (then the key is free again); any other room — or a room this session only watches as a spectator —
    // keeps it, and the create is refused before anything is removed.
    const fixed = this.opts.roomCode || null;
    const fixedIsMine = !!fixed && !!cur && this.rooms.get(fixed) === cur;
    if (fixed) {
      const taken = this.rooms.get(fixed);
      const mine = cur && cur.seatOf(session.playerId);
      const onlyMe = mine && cur.activeHumans().length === 1;
      if (taken && !(taken === cur && onlyMe)) {
        return fail(ERR.ROOM_CODE_TAKEN, 'the fixed alliance key is in use');
      }
    }
    // Treat this sole-human room as yielding its key, but keep membership until all content/version checks pass.
    const code = this.genCode(fixedIsMine ? cur : null);
    if (!code) return fixed ? fail(ERR.ROOM_CODE_TAKEN, 'the fixed alliance key is in use')
      : fail(ERR.INTERNAL, 'no room code available');
    // the server owner's default plugins (plugins/config.json `default`; header "Gameplay plugins"): none — the original
    // game. On another official version (header "Official versions") gameplay plugins are refused: a server whose rooms
    // must play them (rooms: fixed) cannot make that version's room; otherwise the room starts without them. Resolved
    // before the creator leaves the old room (a refusal keeps them there), so a set that room alone holds counts as freed
    // (limits.maxSets), as when the room went first before M1
    let initial = this.baseContent(version);
    const defaults = challenge ? [] : (this.plugins?.defaults?.() || []);
    if (defaults.length) {
      const r = this.resolveContent(null, defaults, {}, version, leaving ? cur.content : null);
      if ('error' in r) {
        const fixed = (() => { try { return this.plugins?.fixed?.() || null; } catch { return null; } })();
        if (fixed && fixed.length && version !== DEFAULT_VERSION) return fail(ERR.VERSION_UNSUPPORTED, `this server fixes every room's plugins (plugins/config.json rooms: fixed): ${r.error}`);
        this.warnOnce(`[lobby] the default plugins (${defaults.join(', ')}) cannot be applied${version !== DEFAULT_VERSION ? ` to ${version}` : ''}: ${r.error}${r.detail ? ` (${r.detail})` : ''}`);
      } else initial = r.content;
    }
    if (cur) this.removeMember(cur, session.playerId);
    this.unqueue(session);
    const room = new Room(code, mode, difficulty, this.now(), version);
    room.test = test === true;
    room.customChallenge = challenge;
    if (large) { room.capacity = LARGE_ROOM_SEATS; room.seats = new Array(LARGE_ROOM_SEATS).fill(null); }
    // (fork) a Grand Alliance opens private: a password (the host's, else 4 random letters) until the host makes it public
    // (setLock on false, with the choice vanilla / modded); the browser lists it, locked
    if (large) { room.locked = true; room.password = password != null ? password.toUpperCase() : randomPassword(); }
    if (large && oneForAll === true) room.oneForAll = true;
    // 「不限时」 only on a solo room of a version whose solo is timed (header). Anywhere else the key is ignored, so a
    // stray true cannot change a default or co-op create.
    if (mode === 'solo' && soloUnlimited === true && this.versionSoloTimed(version)) room.soloUnlimited = true;
    room.content = initial;
    if (initial !== this.baseContent(version)) this.holdContent(initial);
    room.ownerKey = key;
    room.seats[0] = this.humanSeat(0, session, room);
    room.hostId = session.playerId;
    this.rooms.set(code, room);
    session.roomCode = code;
    session.notice = null;
    session.pendingResult = null;
    this.log.info(`[lobby] ${code} created (${mode}/${difficulty}${version !== DEFAULT_VERSION ? `, ${version}` : ''}${room.test ? ', test' : ''}${large ? ', large' : ''}${room.oneForAll ? ', one for all' : ''}) by ${session.name}`);
    this.broadcastState(room);
    return OK;
  }

  join(session, { code, testAck, ticket, password, squad, carry }) {
    const norm = String(code).trim().toUpperCase();
    const room = norm.length === ROOM_CODE_LEN ? this.rooms.get(norm) : undefined;
    if (!room) return fail(ERR.ROOM_NOT_FOUND);
    // (fork) a group matchmaking moved here from another server (DESIGN §90.2)
    const held = ticket ? this.heldFor(room, ticket) : null;
    if (ticket && !held) return fail(ERR.ROOM_FULL, 'ticket not valid');
    if (room.test && testAck !== true) return fail(ERR.TEST_CONFIRM);
    const cur = this.roomOf(session);
    // idempotent for members; a spectator of this room goes on below: it may take a free player seat (header)
    if (cur === room && !room.spectatorOf(session.playerId)) { this.sendState(room, session); return OK; }
    if (cur && cur.match) return fail(ERR.ROOM_STARTED, 'leave your running match first');
    if (room.match) return fail(ERR.ROOM_STARTED);
    if (room.mode === 'solo') return fail(ERR.ROOM_FULL, 'solo room');
    // (fork) a locked Grand Alliance room: its password, unless this spectator already gave it
    if (room.locked && !held && !room.spectatorOf(session.playerId)) { const no = this.lockRefusal(session, room, password); if (no) return no; }
    // (fork) a Grand Alliance's held seats are per squad: the one room.move named (`squad`), else any with one left
    let idx;
    if (held?.squads) {
      const want = Number.isInteger(squad) && held.squads[squad] > 0 ? squad : held.squads.findIndex((n) => n > 0);
      idx = want >= 0 ? room.freeSeatIn(want) : -1;
      if (idx < 0) idx = room.freeSeat(true);
    } else idx = room.freeSeat(!!held);
    if (idx < 0) return fail(ERR.ROOM_FULL);
    // a human takes a player seat: the version vote is void (header "Official versions") — before the seat is taken, so
    // its toast reaches the members who saw the vote (a spectator sitting down too), never a joiner who did not
    if (room.versionVote) this.voidVersionVote(room, 'members');
    if (cur) this.removeMember(cur, session.playerId);
    this.unqueue(session);
    // (fork) a moved Doctor's settings from its own server, before the seat copies them (crossCarry)
    if (held && carry) this.applyCarry(session, room.code, carry);
    room.seats[idx] = this.humanSeat(idx, session, room);
    session.roomCode = room.code;
    session.notice = null;
    session.pendingResult = null;
    if (!room.hostId) room.hostId = session.playerId;
    if (held) this.seatHeld(room, room.seats[idx], held);
    this.broadcastState(room);
    if (held) this.afterReservation(room);
    return OK;
  }

  leave(session) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    this.removeMember(room, session.playerId);
    return OK;
  }

  /**
   * room.spectate: one of a co-op room's MAX_SPECTATORS spectator seats, in its lobby or during its match (header). In a
   * running match the match registers the spectator and resends what it may see (Match.addSpectator).
   */
  spectate(session, { code, testAck, password }) {
    const norm = String(code).trim().toUpperCase();
    const room = norm.length === ROOM_CODE_LEN ? this.rooms.get(norm) : undefined;
    if (!room) return fail(ERR.ROOM_NOT_FOUND);
    if (room.test && testAck !== true) return fail(ERR.TEST_CONFIRM);
    const cur = this.roomOf(session);
    if (cur === room) {
      if (!room.spectatorOf(session.playerId)) return fail(ERR.ALREADY, 'seated as a player');
      this.sendState(room, session);
      return OK;
    }
    if (cur && cur.match) return fail(ERR.ROOM_STARTED, 'leave your running match first');
    if (room.mode === 'solo') return fail(ERR.ROOM_FULL, 'solo room');
    if (room.spectators.length >= MAX_SPECTATORS) return fail(ERR.ROOM_FULL, 'no free spectator seat');
    // (fork) a locked Grand Alliance room: its password
    if (room.locked) { const no = this.lockRefusal(session, room, password); if (no) return no; }
    if (cur) this.removeMember(cur, session.playerId);
    this.unqueue(session);
    room.spectators.push({ playerId: session.playerId, name: session.name, connected: session.connected });
    session.roomCode = room.code;
    session.notice = null;
    session.pendingResult = null;
    this.broadcastState(room);
    if (room.match) this.callMatch(room, 'addSpectator', session.playerId);
    return OK;
  }

  /** room.removeSpectator (host, any time): the spectator gets room.closed {kicked} and its seat is freed. */
  removeSpectator(session, { playerId }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (!room.spectatorOf(playerId)) return fail(ERR.BAD_TARGET, 'not a spectator of this room');
    const target = this.registry.byId(playerId);
    const wasHere = !!target && target.roomCode === room.code;
    const replay = this.replayFor(room, playerId);
    this.removeMember(room, playerId);
    if (wasHere) {
      // like room.kick: now, or on the next resume (with the result replay, as after the grace timeout)
      if (target.connected) sendSession(target, { t: 'room.closed', reason: 'kicked' });
      else { target.notice = 'kicked'; target.pendingResult = replay; }
    }
    return OK;
  }

  ready(session, { ready }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.spectatorOf(session.playerId)) return fail(ERR.SPECTATOR);
    if (room.match) return fail(ERR.ROOM_STARTED);
    this.dropReplay(room, session.playerId);
    const seat = room.seatOf(session.playerId);
    // a room with gameplay plugins: ready once the page has loaded and checked its content (header "Gameplay plugins")
    if (ready && room.needsContent && seat.content !== 'ready') return fail(ERR.CONTENT_NOT_READY);
    if (seat.ready !== ready) {
      seat.ready = ready;
      this.broadcastState(room);
    }
    return OK;
  }

  setDifficulty(session, { difficulty }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (room.match) return fail(ERR.ROOM_STARTED);
    if (room.customChallenge?.start?.difficulty) return fail(ERR.CUSTOM_RULES, 'custom challenge locks difficulty');
    // the room's version offers it (header "Official versions": 第二期上半 / 第一期 have no 终极)
    if (!this.offered(room.version, room.mode).includes(difficulty)) return fail(ERR.BAD_TARGET, 'not a mode of this version');
    this.dropReplay(room, session.playerId);
    // a plugin mode chosen (header "Gameplay plugins") carries its own difficulty: picking one leaves it
    if (room.difficulty !== difficulty || room.content?.modeId) {
      room.difficulty = difficulty;
      if (room.content?.modeId) { const rest = { ...room.content }; delete rest.modeId; room.content = Object.freeze(rest); }
      for (const s of room.seats) if (s && !s.isBot && s.playerId !== room.hostId) s.ready = false;
      this.broadcastState(room);
    }
    return OK;
  }

  /** 「AI 队友最后选择」 (GitHub #338): host-only, before the match, co-op rooms only (a solo room has no AI seat). */
  /** Host-only opt-in, fixed before play; inherited seat metrics never become personal rewards (§35.100). */
  setAiTakeover(session, { on }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (room.match) return fail(ERR.ROOM_STARTED);
    if (room.mode === 'solo' || (on && (room.modded || room.version !== DEFAULT_VERSION || room.large))) return fail(ERR.BAD_TARGET);
    if (room.aiTakeoverEnabled !== on) {
      this.dropReplay(room, session.playerId);
      room.aiTakeoverEnabled = on;
      resetAiTakeover(room);
      for (const seat of room.seats) if (seat && !seat.isBot && seat.playerId !== room.hostId) seat.ready = false;
      this.broadcastState(room);
    }
    return OK;
  }

  setAiPicksLast(session, { on }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (room.match) return fail(ERR.ROOM_STARTED);
    if (room.mode === 'solo') return fail(ERR.BAD_TARGET, 'solo rooms have no AI teammates');
    this.dropReplay(room, session.playerId);
    if (room.aiPicksLast !== on) {
      room.aiPicksLast = on;
      for (const s of room.seats) if (s && !s.isBot && s.playerId !== room.hostId) s.ready = false;
      this.broadcastState(room);
    }
    return OK;
  }

  /** Lobby rules (Fish Edition, shared/constants.js RULE_KEYS): host-only, before the match; a partial update is merged. */
  setRules(session, { rules }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (room.match) return fail(ERR.ROOM_STARTED);
    if (room.customChallenge) return fail(ERR.CUSTOM_RULES, 'custom challenge enforces vanilla rules');
    const next = normalizeRules(rules, room.rules);
    // a vanilla room (it searches, is a public Grand Alliance, or has a stranger seated) plays the original game
    // (shared/rules.js); a room that searches as 'modded' may still change its rules
    if (room.vanillaLocked) return fail(ERR.CUSTOM_RULES, 'a vanilla room cannot change its rules');
    if (room.searching && room.searchKind !== 'modded' && anyRule(next)) return fail(ERR.CUSTOM_RULES);
    this.dropReplay(room, session.playerId);
    if (Object.keys(next).some((k) => !sameRuleValue(next[k], room.rules[k]))) {
      room.rules = next;
      for (const s of room.seats) if (s && !s.isBot && s.playerId !== room.hostId) s.ready = false;
      this.broadcastState(room);
    }
    return OK;
  }

  /**
   * 「不限时」 (DESIGN §35.23.10): host-only, before the match, a solo room of a version whose solo is timed. `on: false`
   * clears the flag and drops the room.state key. A co-op room or a version whose solo is already untimed is BAD_TARGET.
   */
  setSoloUnlimited(session, { on }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.spectatorOf(session.playerId)) return fail(ERR.SPECTATOR);
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (room.match) return fail(ERR.ROOM_STARTED);
    if (room.mode !== 'solo' || !this.versionSoloTimed(room.version)) return fail(ERR.BAD_TARGET, 'this version\'s solo is not timed');
    this.dropReplay(room, session.playerId);
    const next = on === true;
    if (room.soloUnlimited !== next) {
      room.soloUnlimited = next;
      this.broadcastState(room);
    }
    return OK;
  }

  /**
   * room.setPlugins (header "The room's plugins", "Gameplay plugins"): host-only, before the match; the set of the plugins
   * asked for becomes the room's content and the other humans are un-readied — nothing changes (and nobody is un-readied)
   * when it is the set the room already has. The host's result replay (a settlement screen still open) is dropped only
   * when the set did change: re-applying the same plugins, or a refused set, leaves it.
   */
  setPlugins(session, { plugins }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (room.match) return fail(ERR.ROOM_STARTED);
    if (room.customChallenge) return fail(ERR.CUSTOM_RULES, 'custom challenge enforces vanilla content');
    if (room.versionVote) return fail(ERR.VERSION_VOTE);
    const ids = [...new Set(plugins.map((p) => p.id))];
    /** @type {Record<string, Record<string, unknown>>} */
    const settings = {};
    for (const p of plugins) if (p.settings) settings[p.id] = p.settings;
    const r = this.resolveContent(room, ids, settings);
    if ('error' in r) return r;
    let content = r.content;
    // (fork) a vanilla room (Room.vanillaLocked) takes no gameplay plugins either
    if (content?.vanilla === false && room.vanillaLocked) return fail(ERR.PLUGIN_BLOCKED, 'a vanilla room cannot take gameplay plugins');
    const before = room.content;
    const sameSet = (before?.vs ?? null) === (content?.vs ?? null) && (before?.cs ?? null) === (content?.cs ?? null);
    const marks = (c) => JSON.stringify((c?.plugins || []).map((p) => [p.id, !!p.auto, p.settings || null]));
    if (sameSet && marks(before) === marks(content)) return OK;
    this.dropReplay(room, session.playerId);
    // another set: a notice still waiting for the end of a match (pluginsChanged) is moot
    if (!sameSet) { room.pluginsChanged = null; room.pluginNoticeKeys = {}; }
    // the plugin mode chosen stays while the set still provides it (header "Gameplay plugins")
    if (before?.modeId && content?.modes?.some((m) => m.id === before.modeId)) content = Object.freeze({ ...content, modeId: before.modeId });
    room.content = content;
    // (fork) gameplay plugins switched on while searching: the room leaves the search (joined by its code only, DESIGN §90)
    if (room.modded && room.searching) { room.searching = false; room.searchSince = null; }
    if (!sameSet) {
      this.holdContent(content);
      this.releaseContent(before);
      for (const s of room.seats) if (s && !s.isBot && s.playerId !== room.hostId) s.ready = false;
      // another content set: every page loads and checks it again (room.contentReady)
      if ((before?.cs ?? null) !== (content?.cs ?? null)) for (const s of [...room.seats, ...room.spectators]) if (s && !s.isBot)  { s.content = null; s.consentCs = null; }
      this.log.info(`[lobby] ${room.code} plugins: ${content?.plugins?.length ? content.plugins.map((p) => `${p.id}@${p.version}`).join(', ') : 'none'}${room.modded ? ` (content ${content.cs.slice(0, 8)})` : ''}`);
    }
    this.broadcastState(room);
    return OK;
  }

  /**
   * The content a room gets for the plugins `ids` (header "The room's plugins", "Gameplay plugins"): the vanilla set for
   * none, else what the room sets resolve — cosmetic plugins only: the vanilla cs with their `vs`; content plugins: the
   * content set's own cs (`vanilla: false`). Nothing is held yet (holdContent). On another official version (header
   * "Official versions") the base is that version's content (its cs, `version`) and gameplay plugins are refused
   * (VERSION_UNSUPPORTED).
   * @param {Room | null} room @param {string[]} ids @param {Record<string, Record<string, unknown>>} [settings]
   * @param {string} [version] the version the content is for (default: the room's)
   * @param {Room['content'] | null} [replacing] the content this change frees (default: the room's — room.create passes
   *   the creator's old room's when it goes away with the create: its set counts as freed against limits.maxSets)
   * @returns {{ content: Room['content'] } | { error: string, detail?: string }}
   */
  resolveContent(room, ids, settings = {}, version = room ? room.version : DEFAULT_VERSION, replacing = room?.content ?? null) {
    const base = this.baseContent(version);
    if (!ids.length) {
      // the server owner may fix every room's plugins (plugins/config.json rooms: fixed): the original game is not one
      const fixed = (() => { try { return this.plugins?.fixed?.() || null; } catch { return null; } })();
      if (fixed && fixed.length) return fail(ERR.PLUGIN_BLOCKED, 'this server fixes every room\'s plugins (plugins/config.json rooms: fixed)');
      return { content: base };
    }
    if (!this.vanilla || !this.plugins || !base) return fail(ERR.PLUGIN_UNKNOWN, 'this server applies no plugins');
    const gameplay = version === DEFAULT_VERSION;
    let r;
    try { r = this.plugins.resolve(ids, { scope: 'room', settings, replacing, gameplay }); } catch (e) {
      this.log.error(`[lobby] ${room?.code ?? '----'} plugin set failed`, e);
      return fail(ERR.INTERNAL);
    }
    if (!r || !r.ok) return fail(r && isErrCode(r.error) ? r.error : ERR.INTERNAL, r && typeof r.detail === 'string' ? r.detail.slice(0, 200) : undefined);
    const { cs, vs, plugins: list, warnings, bytes, dataBytes, modes, kitted, trusted, execution, rules } = r.set;
    const modded = isContentHash(cs) && cs !== this.vanilla.cs;
    // (roomSets refuses them itself; a room-sets object that does not know the option must not slip one through)
    if (modded && !gameplay) return fail(ERR.VERSION_UNSUPPORTED, 'gameplay plugins play the default version (act2autochess) only');
    const frozen = (a) => Object.freeze((Array.isArray(a) ? a : []).map((p) => Object.freeze({ ...p })));
    // the operators its plugins add to a 自选 slot's list (welcome.diyKitted holds the server's own): the pages' pickers
    const extra = modded && Array.isArray(kitted) ? kitted.filter((id) => typeof id === 'string' && !VANILLA_KITTED.has(id)).slice(0, 200) : [];
    return {
      content: Object.freeze({
        cs: modded ? cs : base.cs,
        vanilla: !modded,
        ...(base.version ? { version: base.version } : {}),
        ...(vs ? { vs } : {}),
        plugins: frozen(list),
        ...(trusted ? {trusted} : {}),
        ...(execution ? {execution} : {}),
        warnings: Object.freeze([...(warnings || [])]),
        bytes: Number(bytes) || 0,
        ...(modded ? { dataBytes: Number(dataBytes) || 0, modes: frozen(modes), ...(extra.length ? { kittedExtra: Object.freeze(extra) } : {}) } : {}),
        ...(rules ? { rules } : {}),
      }),
    };
  }

  /** A room now uses `content`: its visual set and its content set are held (released by releaseContent). */
  holdContent(content) {
    if (content?.vs) this.plugins?.hold?.(content.vs);
    if (content && content.vanilla === false) this.plugins?.holdContent?.(content.cs);
  }

  /** A room no longer uses `content`. */
  releaseContent(content) {
    if (content?.vs) this.plugins?.release?.(content.vs);
    if (content && content.vanilla === false) this.plugins?.releaseContent?.(content.cs);
  }

  /**
   * room.setMode (header "Gameplay plugins"): host-only, before the match. An official mode of the room's type sets its
   * difficulty (and leaves a plugin mode); a mode of the room's content set (content.modes, the room's type) becomes
   * content.modeId — its difficulty the room's. Like a difficulty change it un-readies the other humans.
   */
  setMode(session, { modeId }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (room.match) return fail(ERR.ROOM_STARTED);
    if (room.versionVote) return fail(ERR.VERSION_VOTE);
    const official = DIFFICULTIES.find((d) => modeIdFor(room.mode, d) === modeId);
    if (room.large && !official) return fail(ERR.BAD_TARGET, 'large rooms play the official modes'); // (fork) shared/largeRoom.js
    let difficulty = room.difficulty;
    let content = room.content;
    if (official) {
      // the room's version offers it (header "Official versions")
      if (!this.offered(room.version, room.mode).includes(official)) return fail(ERR.BAD_TARGET, 'not a mode of this version');
      difficulty = official;
      if (content?.modeId) { const rest = { ...content }; delete rest.modeId; content = Object.freeze(rest); }
    } else {
      const mode = Array.isArray(content?.modes) ? content.modes.find((m) => m && m.id === modeId) : null;
      if (!mode) return fail(ERR.BAD_TARGET, 'not a mode of this room');
      if (mode.roomMode !== room.mode) return fail(ERR.BAD_TARGET, `a mode of ${mode.roomMode} rooms`);
      if (DIFFICULTIES.includes(mode.difficulty)) difficulty = mode.difficulty;
      if (content.modeId !== modeId) content = Object.freeze({ ...content, modeId });
    }
    if (difficulty === room.difficulty && content === room.content) return OK;
    this.dropReplay(room, session.playerId);
    room.difficulty = difficulty;
    room.content = content;
    for (const s of room.seats) if (s && !s.isBot && s.playerId !== room.hostId) s.ready = false;
    this.broadcastState(room);
    return OK;
  }

  /**
   * room.contentReady { cs, ok? } (header "Gameplay plugins"): the member's page has loaded and checked the room's content
   * set (`ok: false`: it could not). Recorded for the room's current set only — a page that checked an older one is
   * answered OK and changes nothing — and only for the page that is there: a session whose socket is gone, or a message
   * that waited on the room's queue across a disconnect of its seat (`ctx.from`: the seat's generation when it was
   * queued), is answered OK and writes nothing (the page that comes back checks the set again).
   * @param {import('./net.js').Session} session @param {{ cs: string, ok?: boolean }} msg
   * @param {{ from?: { seat: Seat, gen: number } | null } | null} [ctx]
   */
  contentReady(session, { cs, ok }, ctx = null) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (!room.needsContent || room.content?.cs !== cs) return OK;
    if (!session.connected) return OK;
    const seat = room.seatOf(session.playerId) || room.spectatorOf(session.playerId);
    if (!seat) return OK;
    if (ctx && ctx.from && (ctx.from.seat !== seat || ctx.from.gen !== (seat.contentGen || 0))) return OK;
    if (ok !== false && room.content?.trusted && room.seatOf(session.playerId) && seat.consentCs !== cs) return fail(ERR.PLUGIN_CONSENT);
    const state = ok === false ? 'failed' : 'ready';
    if (seat.content === state) return OK;
    seat.content = state;
    if (state === 'failed') this.log.warn(`[lobby] ${room.code} ${session.name}: the room's content ${cs.slice(0, 8)} did not load or check on that page`);
    this.broadcastState(room);
    return OK;
  }

  /** Each live session consents only for its own seat and the current cs. Reconnect keeps the seat. */
  consent(session, {cs,accept}) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    const seat = room.seatOf(session.playerId);
    if (!seat || seat.isBot) return fail(ERR.SPECTATOR);
    if (!session.connected || !room.content?.trusted || room.content.cs !== cs) return fail(ERR.PLUGIN_CONSENT);
    if (room.match) return fail(ERR.ROOM_STARTED);
    const changed = (seat.consentCs === cs) !== accept;
    seat.consentCs = accept ? cs : null;
    if (changed) seat.content = null;
    if (!accept) { seat.ready = false; seat.content = null; }
    this.broadcastState(room);
    return OK;
  }

  // ---------------------------------------------------------------------------------------------------
  // Official versions (header "Official versions")
  // ---------------------------------------------------------------------------------------------------

  /**
   * The server's default version (a room created without one, the settings outside a room). When the configured one's
   * data failed to load: 第二期下半 if enabled, else the first enabled version that loads (server/versions.js welcome
   * marks the same one the default).
   */
  defaultVersion() {
    const v = this.versions;
    const id = v?.defaultId ?? DEFAULT_VERSION;
    if (!v || this.versionAvailable(id)) return id;
    if (v.isEnabled(DEFAULT_VERSION)) return DEFAULT_VERSION;
    return v.ids.find((x) => this.versionAvailable(x)) ?? id;
  }

  /** Does this server offer the version `id`? @param {unknown} id */
  versionEnabled(id) { return this.versions ? this.versions.isEnabled(id) : id === DEFAULT_VERSION; }

  /**
   * Can a room play the enabled version `id` now? Another version's data loads on first use (a room of it loads it
   * anyway); a failed load is remembered (server/versions.js available), and such a version is never offered again.
   * @param {string} id
   */
  versionAvailable(id) { return id === DEFAULT_VERSION || typeof this.versions?.available !== 'function' || this.versions.available(id); }

  /** A room's content base for a version: the vanilla content for 第二期下半, else the version's own. @param {string} v */
  baseContent(v) {
    if (v === DEFAULT_VERSION || !this.versions) return this.vanilla;
    return this.versions.content(v) || null;
  }

  /**
   * The difficulties a version offers a room mode (DIFFICULTIES for 第二期下半 / a server without versions).
   * @param {string} v @param {string} mode @returns {readonly string[]}
   */
  offered(v, mode) {
    if (!this.versions || v === DEFAULT_VERSION) return DIFFICULTIES;
    return this.versions.offered(v, /** @type {'solo' | 'coop'} */ (mode));
  }

  /**
   * Does this version's solo use the official per-round timers (`config.version.rules.soloTimed`)? 第二期下半, a server
   * without the versions service, and a version whose data cannot be read: no.
   * @param {string} id
   */
  versionSoloTimed(id) {
    if (!id || id === DEFAULT_VERSION || !this.versions) return false;
    try {
      const data = this.versions.data(id);
      return data?.config?.version?.rules?.soloTimed === true;
    } catch (e) {
      this.log.error(`[lobby] the solo timer of ${id} failed`, e);
      return false;
    }
  }

  /**
   * `d`, or the difficulty the version offers instead: the highest below it, else its lowest (终极 → 绝境).
   * @param {string} v @param {string} mode @param {string} d
   */
  fallbackDifficulty(v, mode, d) {
    const offered = this.offered(v, mode);
    if (!offered.length || offered.includes(d)) return d;
    const below = DIFFICULTIES.slice(0, Math.max(0, DIFFICULTIES.indexOf(d))).reverse().find((x) => offered.includes(x));
    return below || offered[0];
  }

  /**
   * room.proposeVersion { version } (host, before the match): a lone active human switches at once, else the seated
   * humans vote (header "Official versions").
   */
  proposeVersion(session, { version }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.spectatorOf(session.playerId)) return fail(ERR.SPECTATOR);
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (room.match) return fail(ERR.ROOM_STARTED);
    if (room.large) return fail(ERR.BAD_TARGET, 'large rooms play the default version'); // (fork) shared/largeRoom.js
    if (!this.versionEnabled(version)) return fail(ERR.VERSION_UNKNOWN);
    if (!this.offered(version, room.mode).length) return fail(ERR.VERSION_UNSUPPORTED, `${version} has no ${room.mode} rooms`);
    if (room.modded && version !== DEFAULT_VERSION) return fail(ERR.VERSION_UNSUPPORTED, 'gameplay plugins play the default version (act2autochess) only');
    if (version === room.version) return fail(ERR.ALREADY);
    if (room.versionVote) return fail(ERR.VERSION_VOTE);
    // (fork) seats held for a group from another server that queued for this version (DESIGN §90.2 / §90.3)
    if (room.reservations?.length) return fail(ERR.NOT_READY, 'seats are held for a group from another server');
    const now = this.now();
    if (now - room.versionProposeAt < this.opts.versionProposeGapMs || now < room.versionRetryAt) return fail(ERR.RATE);
    const humans = room.activeHumans();
    if (humans.some((s) => !s.connected)) return fail(ERR.NOT_READY);
    if (!this.versionAvailable(version)) return fail(ERR.VERSION_UNSUPPORTED, 'the data of this version is not available');
    room.versionProposeAt = now;
    // the room's cosmetic plugins must resolve on the target (the server owner's policy, a plugin refused there)
    const ids = (room.content?.plugins || []).filter((p) => !p.auto).map((p) => p.id);
    if (ids.length) {
      const r = this.resolveContent(room, ids, this.pluginSettings(room.content), version);
      if ('error' in r) return fail(ERR.VERSION_UNSUPPORTED, `the room's plugins do not apply to ${version}: ${r.error}`);
    }
    this.dropReplay(room, session.playerId);
    if (humans.length === 1) { this.applyVersion(room, version, 'alone'); return OK; }
    room.versionVoteSeq = room.versionVoteSeq >= 2 ** 31 ? 1 : room.versionVoteSeq + 1;
    const id = room.versionVoteSeq;
    const ms = Math.max(0, Number(this.opts.versionVoteMs) || 0);
    const timer = setTimeout(() => {
      const run = () => { if (!room.disposed && room.versionVote?.id === id) this.voidVersionVote(room, 'expired'); };
      // in order with the room's messages when something of the room is still pending (header "Gameplay plugins")
      if (room.queue.pending > 0) this.queueEvent(room, run); else run();
    }, ms);
    timer.unref?.();
    room.versionVote = { id, proposerId: session.playerId, version, voters: humans.map((s) => s.playerId), agreed: new Set([session.playerId]), expiresAt: now + ms, timer };
    this.log.info(`[lobby] ${room.code} version vote #${id} → ${version} (${humans.length} voters)`);
    this.broadcastState(room);
    return OK;
  }

  /** room.versionVote { voteId, agree } (a voter): a decline cancels the vote, the last agreement switches. */
  versionVote(session, { voteId, agree }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.spectatorOf(session.playerId)) return fail(ERR.SPECTATOR);
    const vote = room.versionVote;
    if (!vote) return fail(ERR.WRONG_PHASE);
    if (vote.id !== voteId) return fail(ERR.BAD_TARGET, 'vote changed');
    if (!vote.voters.includes(session.playerId)) return fail(ERR.BAD_TARGET, 'not a voter');
    this.dropReplay(room, session.playerId);
    if (!agree) {
      this.voidVersionVote(room, 'declined', session.name);
      return OK;
    }
    if (vote.agreed.has(session.playerId)) return OK;
    vote.agreed.add(session.playerId);
    if (vote.voters.every((id) => vote.agreed.has(id))) this.applyVersion(room, vote.version, 'vote');
    else this.broadcastState(room);
    return OK;
  }

  /** room.cancelVersionVote { voteId } (host): the vote ends, the room keeps its version. */
  cancelVersionVote(session, { voteId }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.spectatorOf(session.playerId)) return fail(ERR.SPECTATOR);
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (!room.versionVote) return fail(ERR.WRONG_PHASE);
    if (room.versionVote.id !== voteId) return fail(ERR.BAD_TARGET, 'vote changed');
    this.dropReplay(room, session.playerId);
    this.voidVersionVote(room, 'cancelled');
    return OK;
  }

  /**
   * End the room's open version vote without a switch and tell its members (header "Official versions"): `declined`
   * (by `name`; every member), `expired` (every member), `members` (a seat or the host changed, a voter dropped, a match
   * started; every member), `cancelled` (by the host; everyone but the host). A declined or expired vote holds the next
   * proposal back versionRetryMs. room.state is broadcast — but for `members`: every such caller broadcasts it next.
   * @param {Room} room @param {'declined' | 'expired' | 'members' | 'cancelled'} reason @param {string} [name]
   */
  voidVersionVote(room, reason, name = '') {
    const vote = room.versionVote;
    if (!vote) return;
    clearTimeout(vote.timer);
    room.versionVote = null;
    if (reason === 'declined' || reason === 'expired') room.versionRetryAt = this.now() + this.opts.versionRetryMs;
    this.log.info(`[lobby] ${room.code} version vote #${vote.id} ended (${reason})`);
    if (room.disposed) return;
    if (reason !== 'members') this.broadcastState(room);
    const text = reason === 'declined' ? msg('{name}拒绝了切换版本', { name })
      : reason === 'expired' ? msg('切换版本投票已超时，房间版本未改变')
        : reason === 'cancelled' ? msg('创建者取消了切换版本投票')
          : msg('同盟成员有变动，切换版本投票已取消');
    const toast = { t: 'm.toast', kind: reason === 'cancelled' ? 'info' : 'warn', ...wireMessage(text) };
    if (reason !== 'cancelled') { this.broadcastRoom(room, toast); return; }
    for (const s of [...room.seats, ...room.spectators]) if (s && !/** @type {any} */ (s).isBot && s.playerId !== room.hostId) this.sendToPlayer(room, s.playerId, toast);
  }

  /** The per-plugin settings of a room content's plugins (to resolve the same choice again). */
  pluginSettings(content) {
    /** @type {Record<string, Record<string, unknown>>} */
    const out = {};
    for (const p of content?.plugins || []) if (p.settings && typeof p.settings === 'object') out[p.id] = { ...p.settings };
    return out;
  }

  /**
   * Switch the room to `version` (header "Official versions"): its difficulty, its content (the version's base with the
   * room's cosmetic plugins again — none when they no longer resolve), every member's page loading it, the other humans
   * un-readied, the whole result replay and every human seat's stored settings dropped, a seat card the version lacks
   * dropped. Broadcast.
   * @param {Room} room @param {string} version @param {'vote' | 'alone'} how
   */
  applyVersion(room, version, how) {
    if (room.versionVote) { clearTimeout(room.versionVote.timer); room.versionVote = null; }
    const before = room.content;
    room.version = version;
    // 「不限时」 belongs to a timed solo only (header): a co-op room, or a version whose solo is not timed, drops it.
    // Switching between the two 第一期 versions keeps it.
    if (room.mode !== 'solo' || !this.versionSoloTimed(version)) room.soloUnlimited = false;
    room.difficulty = this.fallbackDifficulty(version, room.mode, room.difficulty);
    let next = this.baseContent(version);
    const ids = (before?.plugins || []).filter((p) => !p.auto).map((p) => p.id);
    if (ids.length) {
      const r = this.resolveContent(room, ids, this.pluginSettings(before));
      if ('content' in r && r.content && r.content.vanilla !== false) next = r.content;
      else this.warnOnce(`[lobby] ${room.code} plugins (${ids.join(', ')}) dropped on the switch to ${version}: ${'error' in r ? r.error : '?'}${'detail' in r && r.detail ? ` (${r.detail})` : ''}`);
    }
    room.content = next;
    this.holdContent(next);
    this.releaseContent(before);
    room.pluginsChanged = null;
    room.pluginNoticeKeys = {};
    room.replay = null;
    const data = this.dataFor(room);
    const operators = cardCharIds(data);
    for (const s of [...room.seats, ...room.spectators]) {
      if (!s || /** @type {any} */ (s).isBot) continue;
      const seat = /** @type {Seat} */ (s);
      seat.content = null;
      seat.consentCs = null;
    }
    for (const s of room.seats) {
      if (!s || s.isBot) continue;
      if (s.playerId !== room.hostId) s.ready = false;
      s.loadout = null; s.ops = null; s.notOwned = null; s.diy = null;
      s.loadoutCs = null; s.notOwnedCs = null; s.diyCs = null;
      if (s.card && !operators.has(s.card)) s.card = null;
    }
    this.log.info(`[lobby] ${room.code} version → ${version} (${how})`);
    this.broadcastState(room);
  }

  addBot(session, msg = {}) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (room.match) return fail(ERR.ROOM_STARTED);
    this.dropReplay(room, session.playerId);
    if (room.mode === 'solo') return fail(ERR.ROOM_FULL, 'solo rooms cannot have AI teammates');
    if (room.large) return fail(ERR.BAD_TARGET, 'large rooms are for humans only');
    const idx = room.freeSeat();
    if (idx < 0) return fail(ERR.ROOM_FULL);
    seatBot(room, idx, msg.lang, msg.bot);
    this.broadcastState(room);
    return OK;
  }

  /** (fork, GitHub #107) The host gives an AI seat another bot profile (header). */
  setBot(session, { seat, bot }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (room.match) return fail(ERR.ROOM_STARTED);
    const target = room.seats[seat];
    if (!target || !target.isBot) return fail(ERR.BAD_TARGET, 'seat does not hold an AI');
    if (!isRoomBot(bot)) return fail(ERR.BAD_MSG, 'unknown bot');
    this.dropReplay(room, session.playerId);
    if (bot === DEFAULT_ROOM_BOT) delete target.bot;
    else target.bot = bot;
    this.broadcastState(room);
    return OK;
  }

  /** (fork, GitHub #107) 「用 AI 填满空位」: every free seat gets an AI of the preset (header). */
  fillBots(session, { preset, lang }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (room.match) return fail(ERR.ROOM_STARTED);
    if (room.mode === 'solo') return fail(ERR.ROOM_FULL, 'solo rooms cannot have AI teammates');
    if (room.large) return fail(ERR.BAD_TARGET, 'large rooms are for humans only');
    const p = FILL_PRESETS.find((x) => x.id === preset);
    if (!p) return fail(ERR.BAD_MSG, 'unknown preset');
    const free = room.seats.flatMap((s, i) => (s ? [] : [i]));
    if (!free.length) return fail(ERR.ROOM_FULL);
    this.dropReplay(room, session.playerId);
    const bots = p.bots(free.length);
    free.forEach((idx, k) => seatBot(room, idx, lang, bots[k]));
    this.broadcastState(room);
    return OK;
  }

  removeBot(session, { seat }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (room.match) return fail(ERR.ROOM_STARTED);
    if (seat >= room.capacity) return fail(ERR.BAD_MSG, 'no such seat'); // (fork) the protocol allows 8 for a large room
    this.dropReplay(room, session.playerId);
    const target = room.seats[seat];
    if (!target || !target.isBot) return fail(ERR.BAD_TARGET, 'seat does not hold an AI');
    room.seats[seat] = null;
    this.broadcastState(room);
    return OK;
  }

  /** Host removes another human before the match (header: room.kick). */
  kick(session, { seat, playerId }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (room.match) return fail(ERR.ROOM_STARTED);
    if (seat >= room.capacity) return fail(ERR.BAD_MSG, 'no such seat'); // (fork) the protocol allows 8 for a large room
    this.dropReplay(room, session.playerId);
    const target = room.seats[seat];
    if (!target || target.left) return fail(ERR.BAD_TARGET, 'seat holds no player');
    if (target.playerId !== playerId) return fail(ERR.BAD_TARGET, 'seat changed hands'); // the confirmed player left meanwhile
    if (target.isBot) return fail(ERR.BAD_TARGET, 'seat holds an AI (room.removeBot)');
    if (target.playerId === session.playerId) return fail(ERR.BAD_TARGET, 'cannot kick yourself');
    const kicked = this.registry.byId(target.playerId);
    const wasHere = !!kicked && kicked.roomCode === room.code;
    const replay = this.replayFor(room, target.playerId);
    this.removeMember(room, target.playerId);
    if (wasHere) {
      if (kicked.connected) sendSession(kicked, { t: 'room.closed', reason: 'kicked' });
      else { kicked.notice = 'kicked'; kicked.pendingResult = replay; }
    }
    this.log.info(`[lobby] ${room.code} ${target.name} removed by the host`);
    return OK;
  }

  /**
   * (fork) room.moveSeat { squad } (an old page: { seat }, read as that seat's squad): a member moves to the other squad of
   * a large room before the match, into its lowest free seat (shared/largeRoom.js). Never inside the own squad: the seat
   * in a squad means nothing in play (the draft order is shuffled). [ASSUMED] (user 2026-11-11, seat-hopping spam) at most
   * one move per SQUAD_MOVE_GAP_MS and SQUAD_MOVES_PER_WINDOW per window, kept on the room per player (RATE), and the
   * mover is un-readied (their squad changed).
   */
  moveSeat(session, { seat, squad }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (!room.large) return fail(ERR.BAD_TARGET, 'only large rooms have squads');
    if (room.match) return fail(ERR.ROOM_STARTED);
    const mine = room.seatOf(session.playerId);
    if (!mine) return fail(ERR.SPECTATOR);
    const want = squad === 0 || squad === 1 ? squad : Number.isInteger(seat) && seat >= 0 && seat < room.capacity ? squadOfSeat(seat) : null;
    if (want == null) return fail(ERR.BAD_TARGET, 'no squad named');
    if (want === squadOfSeat(mine.seat)) return fail(ERR.BAD_TARGET, 'already in that squad');
    if (room.reservations?.length) return fail(ERR.BAD_TARGET, 'seats are held');
    const to = room.freeSeatIn(want);
    if (to < 0) return fail(ERR.BAD_TARGET, 'squad is full');
    const now = this.now();
    const moves = room.squadMoves.get(session.playerId);
    if (squadMoveWait(moves, now) > 0) return fail(ERR.RATE, 'squad moves too fast');
    room.squadMoves.delete(session.playerId); // re-inserted last: the map drops its least recent mover first
    room.squadMoves.set(session.playerId, squadMoveLog(moves, now));
    while (room.squadMoves.size > SQUAD_MOVE_LOG_MAX) room.squadMoves.delete(room.squadMoves.keys().next().value); // loop-cap: one per excess player
    this.dropReplay(room, session.playerId);
    room.seats[mine.seat] = null;
    mine.seat = to;
    room.seats[to] = mine;
    if (mine.playerId !== room.hostId) mine.ready = false;
    this.broadcastState(room);
    return OK;
  }

  /**
   * (fork) room.swapSeats: the host swaps two seats of different squads of a large room before the match (either may be
   * empty); the swapped players are un-readied. No limit: the host already controls the room.
   */
  swapSeats(session, { a, b }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (!room.large) return fail(ERR.BAD_TARGET, 'only large rooms have squads');
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (room.match) return fail(ERR.ROOM_STARTED);
    if (a === b || a >= room.capacity || b >= room.capacity) return fail(ERR.BAD_TARGET);
    if (squadOfSeat(a) === squadOfSeat(b)) return fail(ERR.BAD_TARGET, 'same squad');
    if (room.reservations?.length) return fail(ERR.BAD_TARGET, 'seats are held');
    this.dropReplay(room, session.playerId);
    const sa = room.seats[a], sb = room.seats[b];
    room.seats[a] = sb;
    room.seats[b] = sa;
    for (const [s, at] of [[sb, a], [sa, b]]) {
      if (!s) continue;
      s.seat = at;
      if (s.playerId !== room.hostId) s.ready = false;
    }
    this.broadcastState(room);
    return OK;
  }

  /**
   * (fork) room.setLock { on, password? }: the host makes the Grand Alliance room private (私密) with a 4-letter password
   * (a new one replaces the old) or public (公开). A public room keeps its last password, unsent, so private again
   * without one (`{ on: true }`) brings it back; a room that never had one gets 4 random letters. A private room still
   * shows in the room browser, marked; joining or watching it needs the password, its members are not asked again.
   */
  setLock(session, { on, password, kind }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (!room.large) return fail(ERR.BAD_TARGET, 'only Grand Alliance rooms lock');
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (on && password != null && !(typeof password === 'string' && ROOM_PASSWORD_RE.test(password))) return fail(ERR.BAD_MSG, 'a password of 4 letters');
    if (on) room.password = password != null ? password.toUpperCase() : room.password || randomPassword();
    // (fork) public (on false) opens the room to strangers: it says what for (vanilla by default; Room.searchKind)
    if (!on && room.locked) this.openToStrangers(room, kind === 'modded' ? 'modded' : 'vanilla');
    // private again: a vanilla room stays locked while another human is seated (Room.vanillaLocked)
    room.locked = on;
    if (!on) room.wentPublic = true;   // (fork) a public Grand Alliance (Lobby.rerollLock)
    this.broadcastState(room);
    return OK;
  }

  /**
   * (fork) room.setOneForAll { on }: the host switches the Grand Alliance's strategy mode, Free pick or One for All, before
   * the match. Nobody is un-readied (the rules of the match do not change, only how its strategy is chosen); a room that
   * is searching restarts its search, since the mode is part of its matchmaking pool (server/matchmaker.js poolKey).
   */
  setOneForAll(session, { on }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (!room.large) return fail(ERR.BAD_MSG, 'One for All is a Grand Alliance mode');
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (room.match) return fail(ERR.WRONG_PHASE, 'the match has started');
    if (room.oneForAll !== on) {
      this.dropReplay(room, session.playerId);
      room.oneForAll = on;
      if (room.searching) room.searchSince = this.now();
      this.broadcastState(room);
    }
    return OK;
  }

  /**
   * (fork) A join or watch of a locked room: null when `password` is right, else ROOM_LOCKED — or RATE after
   * ROOM_PASSWORD_TRIES wrong ones within ROOM_PASSWORD_WINDOW_MS from this session (no guessing the 4 letters).
   */
  lockRefusal(session, room, password) {
    const now = this.now();
    const tries = (session.lockTries || []).filter((t) => now - t < ROOM_PASSWORD_WINDOW_MS);
    session.lockTries = tries;
    if (tries.length >= ROOM_PASSWORD_TRIES) return fail(ERR.RATE, 'too many wrong passwords');
    if (typeof password === 'string' && password.toUpperCase() === room.password) return null;
    if (password != null) tries.push(now);
    return fail(ERR.ROOM_LOCKED, password == null ? 'password required' : 'wrong password');
  }

  /**
   * (fork) The open (not started, not full) Grand Alliance rooms of THIS server, locked ones marked, the longest-waiting
   * first, at most 50, each with its `at` (created, epoch ms) for ordering. No test rooms. What server/peerLink.js
   * shows the other regions.
   */
  ownRoomList() {
    const out = [];
    for (const room of this.rooms.values()) {
      if (!room.large || room.match || room.disposed || room.test) continue;
      // (fork) seats held for a group on its way from another server (DESIGN §90.2) count as taken: a key join cannot have them
      const held = room.reservations || [];
      const seats = room.seats.filter(Boolean).length + held.reduce((n, r) => n + (r.seats || 0), 0);
      if (seats >= room.capacity) continue;
      const host = room.seatOf(room.hostId);
      const heldIn = (sq) => held.reduce((n, r) => n + (r.squads?.[sq] || 0), 0);
      const squads = [0, 1].map((sq) => room.seats.slice(sq * SQUAD_SEATS, (sq + 1) * SQUAD_SEATS).filter(Boolean).length + heldIn(sq));
      out.push({ code: room.code, host: host ? host.name : '', seats, capacity: room.capacity, difficulty: room.difficulty, squads,
        ...(room.locked ? { locked: true } : {}), ...(room.oneForAll ? { oneForAll: true } : {}), ...(room.searchKind === 'modded' ? { modded: true } : {}), at: room.createdAt });
    }
    out.sort((x, y) => x.at - y.at);
    return out.slice(0, 50);
  }

  /**
   * (fork) The room browser: this server's Grand Alliance rooms (ownRoomList) and, with regions (server/regions.js), the
   * other servers' from the peer link (`peerRooms`, set by startServer: nothing while the link is down), each row
   * naming its server in `region`. The longest-waiting first, at most 50. A row's key already names its server
   * (shared/regions.js), so a join from the list needs nothing more.
   */
  roomList() {
    const own = this.ownRoomList().map((r) => (this.region ? { ...r, region: this.region } : r));
    let rows = own;
    if (this.peerRooms) {
      let more;
      try { more = this.peerRooms(); } catch { more = []; }
      if (more.length) rows = own.concat(more).sort((x, y) => (Number(x.at) || 0) - (Number(y.at) || 0));
    }
    return rows.slice(0, 50).map(({ at, ...row }) => row);
  }

  /** (fork) rooms.watch { on }: a page opens or closes the Large rooms list. On: the list now and on every change. */
  watchRooms(session, { on }) {
    if (!on) { this.roomWatchers.delete(session); return OK; }
    if (this.largeRooms !== true) return fail(ERR.BAD_TARGET, 'large rooms are off on this server');
    this.roomWatchers.add(session);
    sendSession(session, { t: 'rooms.list', rooms: this.roomList() });
    return OK;
  }

  /** (fork) A large room changed: the watchers get the list again, at most every roomListGapMs. */
  roomListChanged() {
    if (!this.roomWatchers.size || this._roomListTimer) return;
    const send = () => {
      this._roomListTimer = null;
      this._roomListAt = this.now();
      const msg = { t: 'rooms.list', rooms: this.roomList() };
      for (const session of this.roomWatchers) {
        if (!session.connected) { this.roomWatchers.delete(session); continue; }
        sendSession(session, msg);
      }
    };
    const wait = Math.max(0, this._roomListAt + this.opts.roomListGapMs - this.now());
    this._roomListTimer = setTimeout(send, wait);
    this._roomListTimer.unref?.();
  }

  /**
   * (fork) All public joinable co-op lobbies of THIS server (#115): searching 4-player co-op rooms and unlocked
   * Grand Alliance rooms that have not started, are not test/gameplay-plugin rooms, and still have an open seat.
   */
  ownPublicLobbyList() {
    const out = [];
    for (const room of this.rooms.values()) {
      if (room.disposed || room.match || room.test || room.modded || room.mode !== 'coop') continue;
      if (room.large ? room.locked : !room.searching) continue;
      const held = (room.reservations || []).reduce((n, r) => n + (r.seats || 0), 0);
      const occupied = room.seats.filter((s) => s && !s.left).length + held;
      if (occupied >= room.capacity) continue;
      let remHeld = held;
      const seats = room.seats.map((s) => {
        if (s && !s.left) {
          return {
            name: s.name || '',
            ...(s.isBot ? { isBot: true, ...(s.bot ? { bot: s.bot } : {}) } : { ...(s.avatar ? { avatar: s.avatar } : {}) }),
            ...(s.playerId === room.hostId ? { host: true } : {}),
          };
        }
        if (remHeld > 0) { remHeld--; return { name: '', reserved: true }; }
        return null;
      });
      const inForce = rulesInForce(room.rules);
      const risk = ruleLabels(room.rules).risk;
      const other = inForce.filter((k) => ruleOf(k)?.category !== 'risk').length;
      const vanilla = room.searchKind !== 'modded' && inForce.length === 0;
      out.push({
        code: room.code,
        difficulty: room.difficulty,
        capacity: room.capacity,
        seats,
        vanilla,
        ...(risk > 0 ? { risk } : {}),
        ...(other > 0 ? { other } : {}),
        ...(room.oneForAll ? { oneForAll: true } : {}),
        ...(room.version !== DEFAULT_VERSION ? { version: room.version } : {}),
        at: room.createdAt,
      });
    }
    out.sort((x, y) => x.at - y.at);
    return out;
  }

  /**
   * (fork) Public joinable lobbies across this server and linked regions (#115).
   * @returns {{ total: number, rooms: any[] }}
   */
  publicLobbyList() {
    const ownRaw = this.ownPublicLobbyList();
    this._publicLobbyCodes = new Set(ownRaw.map((r) => r.code));
    const own = ownRaw.map((r) => (this.region ? { ...r, region: this.region } : r));
    let rows = own;
    if (this.peerPublicLobbies) {
      let more;
      try { more = this.peerPublicLobbies(); } catch { more = []; }
      if (more.length) rows = own.concat(more).sort((x, y) => (Number(x.at) || 0) - (Number(y.at) || 0));
    }
    return { total: rows.length, rooms: rows.slice(0, MAX_PUBLIC_LOBBIES).map(({ at, ...row }) => row) };
  }

  /** (fork) publicLobbies.watch { on }: a homescreen subscribes to or unsubscribes from live public lobbies (#115). */
  watchPublicLobbies(session, { on }) {
    if (!on) { this.publicLobbyWatchers.delete(session); return OK; }
    this.publicLobbyWatchers.add(session);
    sendSession(session, { t: 'publicLobbies.list', ...this.publicLobbyList() });
    return OK;
  }

  /** (fork) A public lobby changed: notify homescreen watchers at most every publicLobbyGapMs, skipping identical payloads. */
  publicLobbiesChanged() {
    if (!this.publicLobbyWatchers.size || this._publicLobbyTimer) return;
    const send = () => {
      this._publicLobbyTimer = null;
      this._publicLobbyAt = this.now();
      const data = encode({ t: 'publicLobbies.list', ...this.publicLobbyList() });
      if (data == null || data === this._lastPublicLobbiesJson) return;
      this._lastPublicLobbiesJson = data;
      for (const session of this.publicLobbyWatchers) {
        if (!session.connected) { this.publicLobbyWatchers.delete(session); continue; }
        sendRaw(session.ws, data);
      }
    };
    const wait = Math.max(0, this._publicLobbyAt + this.opts.publicLobbyGapMs - this.now());
    this._publicLobbyTimer = setTimeout(send, wait);
    this._publicLobbyTimer.unref?.();
  }

  /**
   * (fork) A large room's match removed an idle seat (IDLE_PREP_ROUNDS idle prep rounds, shared/largeRoom.js): it leaves
   * like a kicked player and its page is told why. The match eliminates the seat (onLeave: leaving eliminates).
   */
  idleKick(room, ctx, playerId) {
    if (room.matchCtx !== ctx || room.disposed) return;
    const session = this.registry.byId(playerId);
    const wasHere = !!session && session.roomCode === room.code;
    this.removeMember(room, playerId);
    if (wasHere) {
      if (session.connected) sendSession(session, { t: 'room.closed', reason: 'idle' });
      else session.notice = 'idle';
    }
    this.log.info(`[lobby] ${room.code} a seat was removed after ${IDLE_PREP_ROUNDS} idle prep rounds`);
  }

  start(session) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (room.match) return fail(ERR.ROOM_STARTED);
    if (room.versionVote) return fail(ERR.VERSION_VOTE);
    const humans = room.activeHumans();
    if (room.content?.trusted && humans.some(s => s.consentCs !== room.content.cs)) return fail(ERR.PLUGIN_CONSENT);
    for (const s of humans) {
      if (s.playerId !== room.hostId && (!s.connected || !s.ready)) return fail(ERR.NOT_READY);
    }
    // a room with gameplay plugins, or of another official version, starts once every player's page has loaded and checked
    // its content (the host's too)
    if (room.needsContent && humans.some((s) => s.content !== 'ready')) return fail(ERR.CONTENT_NOT_READY);
    const bots = room.seats.filter((s) => s && s.isBot);
    if (humans.length < 1 || (room.mode === 'solo' && (humans.length !== 1 || bots.length > 0))) {
      return fail(ERR.BAD_MSG, 'invalid seat configuration');
    }
    const key = session.limitKey || null;
    if (key && this.opts.maxMatchesPerAddr > 0 && this.countRooms((r) => !!r.match && r.matchKey === key) >= this.opts.maxMatchesPerAddr) {
      this.limitWarn(`match limit (${this.opts.maxMatchesPerAddr}) reached for ${session.addr}`);
      return fail(ERR.RATE, 'too many running matches from your network');
    }
    return this.startMatch(room, key);
  }

  /**
   * (fork) Why a room's matches have no setup reroll, or null (user, 2026-11-13: rerolls are for friends playing
   * privately or solo, not for strangers to stall each other): 'public' for a public (unlocked) Grand Alliance,
   * 'matchmade' for a room that was ever open to strangers (Find teammates, the solo queue, a merge or a cross-server
   * move seat matched players). The match refuses room.rerollSetup and its m.public carries `rerollOff` for the client.
   */
  rerollLock(room) {
    if (room.large && !room.locked) return 'public';
    if (room.wentPublic || room.searching || room.seats.some((s) => s && s.matched)) return 'matchmade';
    return null;
  }

  /**
   * Any seated player may open or cancel the vote (issue #854); the match owns the vote, the per-seat cooldown and the
   * setup replacement itself. A spectator has no seat and therefore nothing to reroll.
   */
  rerollSetup(session, msg, cancel = false) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.spectatorOf(session.playerId)) return fail(ERR.SPECTATOR);
    const method = cancel ? 'cancelSetupReroll' : 'requestSetupReroll';
    if (!room.match || typeof room.match[method] !== 'function') return fail(ERR.WRONG_PHASE);
    return this.callMatch(room, method, session.playerId, cancel ? msg.voteId : msg.setupRevision) || fail(ERR.INTERNAL);
  }

  /**
   * room.loadout (DESIGN §16): check the operator loadout — and its per-operator 潜能 / 练度 `ops` (0.2.2) — against the
   * game data, store both on the session and the seat, and — while a match runs — hand them to the match (accepted only
   * during INFO_CHECK, see the header). Either part refused: nothing is stored.
   */
  loadout(session, { entries, ops }) {
    const room = this.roomOf(session);
    // checked against the room's own data: a room with gameplay plugins knows its plugins' operators (header "Gameplay plugins")
    const data = this.dataFor(room);
    const res = checkLoadout(entries, (id) => lookup('chess', id, data));
    if (!res || res.error) return fail(res && isErrCode(res.error) ? res.error : ERR.BAD_MSG, res && res.detail);
    const ids = opsCharIds(data);
    const resOps = checkLoadoutOps(ops, (id) => ids.has(id), (id) => charPotentialChanges(data, id));
    if (!resOps || resOps.error) return fail(resOps && isErrCode(resOps.error) ? resOps.error : ERR.BAD_MSG, resOps && resOps.detail);
    const loadout = freezeLoadout(res.loadout);
    const opsSet = freezeOps(resOps.ops);
    const cs = this.settingsCs(room, session.playerId);
    session.loadout = loadout;
    session.ops = opsSet;
    session.loadoutCs = cs;
    if (!room) return OK;
    const seat = room.seatOf(session.playerId);
    if (seat) { seat.loadout = loadout; seat.ops = opsSet; seat.loadoutCs = cs; }
    if (!room.match || !seat) return OK; // a spectator's loadout stays on its session, never reaching the match
    if (typeof room.match.setLoadout !== 'function') return fail(ERR.ROOM_STARTED, 'stored for the next match');
    let r;
    try {
      // Preserve named defaults for prep merging: normalisation drops them, but they mean reset this operator.
      r = ruleOption(room.content?.rules, 'prepLoadout') === 'prep'
        ? room.match.setLoadout(session.playerId, entries, ops)
        : room.match.setLoadout(session.playerId, loadout, opsSet);
    } catch (e) {
      this.log.error(`[lobby] ${room.code} match.setLoadout threw`, e);
      return fail(ERR.INTERNAL);
    }
    // a match in a match host answers later (header "Gameplay plugins")
    if (r && typeof r.then === 'function') return Promise.resolve(r).then(matchAnswer, () => fail(ERR.INTERNAL));
    return matchAnswer(r);
  }

  /**
   * room.ownership (0.2.0 补位): keep the droppable chess of the not-owned list, store it on the session and the seat
   * (see the header). A running match never takes it: it keeps the list its seat had at its start.
   */
  ownership(session, { notOwned }) {
    const room = this.roomOf(session);
    const data = this.dataFor(room);
    const res = checkNotOwned(notOwned, (id) => lookup('chess', id, data));
    if (!res || res.error) return fail(ERR.BAD_MSG, res && res.detail);
    const list = Object.freeze(res.notOwned.slice());
    const cs = this.settingsCs(room, session.playerId);
    session.notOwned = list;
    session.notOwnedCs = cs;
    if (!room) return OK;
    const seat = room.seatOf(session.playerId);
    if (seat) { seat.notOwned = list; seat.notOwnedCs = cs; }
    if (room.match && seat) return fail(ERR.ROOM_STARTED, 'stored for the next match');
    return OK;
  }

  /**
   * room.diy (0.2.0 自选编队): keep the legal picks (checkDiyPicks against the data and KITTED_CHARS — the room's own in a
   * room with gameplay plugins), store them on the session and the seat (see the header). A running match never takes
   * them: it keeps the picks its seat had at its start.
   */
  diy(session, { picks }) {
    const room = this.roomOf(session);
    const res = checkDiyPicks(picks, { data: this.dataFor(room), kitted: this.kittedFor(room) });
    if (!res || !('ok' in res)) return fail(ERR.BAD_MSG, res && res.detail);
    const kept = freezeDiy(res.picks);
    const cs = this.settingsCs(room, session.playerId);
    session.diy = kept;
    session.diyCs = cs;
    if (!room) return OK;
    const seat = room.seatOf(session.playerId);
    if (seat) { seat.diy = kept; seat.diyCs = cs; }
    if (room.match && seat) return fail(ERR.ROOM_STARTED, 'stored for the next match');
    return OK;
  }

  /**
   * room.outfits (fork, docs/OUTFITS.md): keep the outfits data/outfits.json knows, store them on the session and the
   * seat, and show them to the room (room.state seats[].outfits). Any phase: cosmetic, the match never reads them.
   */
  outfits(session, { outfits }) {
    const kept = Object.freeze(cleanOutfits(outfits, this.safeData()?.outfits || {}));
    const same = JSON.stringify(kept) === JSON.stringify(session.outfits || {});
    session.outfits = kept;
    const room = this.roomOf(session);
    if (!room) return OK;
    const seat = room.seatOf(session.playerId);
    if (seat) seat.outfits = kept;
    if (seat && !same) this.broadcastState(room);
    return OK;
  }

  /**
   * room.skins (docs/SKINS.md): store the appearances this player chose for their operators, on the session and the
   * seat, and hand them to a running match. A waiting room is shown a changed map (room.state seats[].skins: its seat
   * cards wear them — header 干员皮肤).
   *
   * Unlike room.loadout there is no phase gate. The loadout is frozen at INFO_CHECK because it changes what a unit
   * *does*; a skin changes only what it looks like, and it is public — a teammate switching model mid-match is
   * harmless, and the next `m.public` broadcast carries it to everyone.
   */
  skins(session, { skins }) {
    const room = this.roomOf(session);
    const ids = operatorCharIds(this.dataFor(room));
    const kept = freezeSkins(skins, (id) => ids.has(id));
    if (!kept) return fail(ERR.BAD_MSG, 'bad skin selection');
    session.skins = kept;
    if (!room) return OK;
    const seat = room.seatOf(session.playerId);
    if (seat) {
      const changed = !sameSkins(seat.skins, kept);
      seat.skins = kept;
      // the waiting room's seat cards wear them (room.state seats[].skins, header); a match shows them in its m.public
      if (changed && !room.match) this.broadcastState(room);
    }
    if (!room.match || !seat) return OK;
    if (typeof room.match.setSkins !== 'function') return fail(ERR.ROOM_STARTED, 'stored for the next match');
    return matchAnswer(this.callMatch(room, 'setSkins', session.playerId, kept));
  }

  /**
   * 名片干员 (room.card): the operator whose portrait fills the player's seat card — a visible charId of the room's
   * chess.json (the server's outside a room), '' for none. Kept on the session and the seat; a change is broadcast to the room.
   * Cosmetic: accepted in any phase, never touches a match.
   */
  /**
   * (fork) The session's profile icon when it is known (shared/avatars.js), else null — drawn as the default icon: an
   * icon of the server's own data/avatars.json, whatever the room's content (the icons are not game content), or an
   * operator a seat card of the room may show (cardCharIds, room.card's whitelist).
   * @param {{ avatar?: unknown }} session
   * @param {Room | null} [room]
   * @returns {string | null}
   */
  avatarOf(session, room = null) {
    return knownAvatar(session?.avatar, this.safeData()?.avatars, cardCharIds(this.dataFor(room)));
  }

  card(session, { charId }) {
    const room = this.roomOf(session);
    if (charId && !cardCharIds(this.dataFor(room)).has(charId)) return fail(ERR.BAD_MSG, 'unknown operator');
    session.card = charId || null;
    const seat = room ? room.seatOf(session.playerId) : null;
    if (seat && seat.card !== session.card) {
      seat.card = session.card;
      this.broadcastState(room);
    }
    return OK;
  }

  /**
   * (fork) room.chat: a seated player's line in the room screen (docs/design/network.md "Room chat"). Plain text and the
   * line cap (shared/text.js chatLine), the spam limits (server/match/chatLimit.js: gap, burst → escalating pause, duplicates,
   * the per-network cap); no kill wallet in the room (user, 2026-11-11). Not during a match (match chat has its own), not
   * from spectators or with chat off. A refused line gets no frame back; only a new pause is told, to the sender.
   * The room keeps its last lines in memory (roomChatKeep) for members who reconnect; nothing is written anywhere.
   */
  roomChat(session, { x }) {
    const room = this.roomOf(session);
    const seat = room && !room.match ? room.seatOf(session.playerId) : null;
    if (!CHAT_ON || !seat || seat.isBot) return OK;
    const now = this.now();
    if (!session.chatLimit) session.chatLimit = chatLimitState();
    if (!chatLimitGate(session.chatLimit, now, { gapMs: ROOM_CHAT_GAP_MS })) return OK;
    const text = chatLine(x);
    if (!text) return OK;
    const lim = chatLimitCheck(session.chatLimit, text, now, { gapMs: ROOM_CHAT_GAP_MS });
    if (!lim.ok) {
      if (lim.newPause) sendSession(session, { t: 'room.chatPause', ms: lim.pausedUntil - now });
      return OK;
    }
    if (this.chatNets.size > 512) chatNetworkSweep(this.chatNets, now);
    if (!chatNetworkCheck(this.chatNets, session.addr, now)) return OK;
    const line = { t: 'room.chat', id: session.playerId, n: seat.name, x: text };
    const to = [...this.memberSessions(room)];
    const data = encode(line);
    // the server-wide chat budget (server cost; this room's fair share of the shared pool): over it the line is dropped and the sender told, at most every 3 s
    if (!chatBudgetTake(chatWireBytes(utf8Bytes(data), to.length - 1), now, { room: room.code })) {
      if (now - (session.chatBusyAt ?? -Infinity) >= CHAT_BUSY_MS) {
        session.chatBusyAt = now;
        sendSession(session, { t: 'room.chatPause', ms: CHAT_BUSY_MS, busy: true });
      }
      return OK;
    }
    this.roomChatKeep(room, line, to.map((m) => m.playerId), now);
    for (const m of to) if (m !== session) sendSession(m, line, data);
    return OK;
  }

  /** (fork) A room's chat history: the last ROOM_CHAT_HISTORY_LINES lines within ROOM_CHAT_HISTORY_BYTES, oldest out. */
  roomChatKeep(room, line, to, now) {
    const log = room.chatLog || (room.chatLog = []);
    const bytes = line.x.length * 3 + line.n.length * 3 + 64; // a UTF-8 upper bound, plus the entry itself
    log.push({ id: line.id, n: line.n, x: line.x, at: now, to: new Set(to), bytes });
    room.chatBytes = (room.chatBytes || 0) + bytes;
    while (log.length > ROOM_CHAT_HISTORY_LINES || room.chatBytes > ROOM_CHAT_HISTORY_BYTES) room.chatBytes -= log.shift().bytes;
  }

  /** (fork) On a reconnect: the room's lines this member got before, each with its age (`ago` ms). */
  sendRoomChatLog(room, session) {
    const now = this.now();
    const lines = (room.chatLog || []).filter((l) => l.to.has(session.playerId)).map((l) => ({ id: l.id, n: l.n, x: l.x, ago: Math.max(0, now - l.at) }));
    if (lines.length) sendSession(session, { t: 'room.chatLog', lines });
  }

  /** (fork) room.emote: an emote in the room screen, at most one a second (the match's chatCD), from a seated player. */
  roomEmote(session, { id }) {
    const room = this.roomOf(session);
    const seat = room && !room.match ? room.seatOf(session.playerId) : null;
    if (!seat || seat.isBot) return OK;
    const now = this.now();
    if (now - (session.roomEmoteAt ?? -Infinity) < EMOTE_COOLDOWN_MS - CHAT_COOLDOWN_GRACE_MS) return OK;
    session.roomEmoteAt = now;
    const frame = { t: 'room.emote', id: session.playerId, e: id };
    const data = encode(frame);
    for (const m of this.memberSessions(room)) if (m !== session) sendSession(m, frame, data);
    return OK;
  }

  /**
   * The game data of a room's content (header "Gameplay plugins", "Official versions"): its content set's, else its
   * version's — outside a room, the server's default version's —, else the server's. Another version's data that cannot
   * be read is logged and nothing (every check then refuses), never 第二期下半's.
   * @param {Room | null} room
   */
  dataFor(room) {
    if (room?.modded) {
      try {
        const d = this.plugins?.dataOf?.(room.content.cs);
        if (d) return d;
      } catch (e) { this.log.error(`[lobby] ${room.code} content data failed`, e); }
    }
    const v = room ? room.version : this.defaultVersion();
    if (v !== DEFAULT_VERSION) {
      try {
        const d = this.versions?.data(v);
        if (d) return d;
        this.warnOnce(`[lobby] the data of ${v} is not available`);
      } catch (e) { this.log.error(`[lobby] ${room?.code ?? '----'} the data of ${v} failed`, e); }
      return Object.freeze({});
    }
    return this.safeData();
  }

  /** The operators a 自选 slot may field in a room (its content set's list, else the vanilla one). @param {Room | null} room */
  kittedFor(room) {
    if (room?.modded) {
      try {
        const k = this.plugins?.kittedOf?.(room.content.cs);
        if (Array.isArray(k)) return k;
      } catch (e) { this.log.error(`[lobby] ${room.code} content 自选 list failed`, e); }
    }
    return KITTED_CHARS;
  }

  /**
   * The content a setting stored now is checked for: the room's cs, else (outside a room) the server's default version's
   * — the vanilla one unless the server's default is another version. @param {Room | null} room
   */
  csOf(room) { return room?.content?.cs ?? this.baseContent(this.defaultVersion())?.cs ?? this.vanilla?.cs ?? null; }

  /**
   * The stamp of a setting a player sends now (loadout / ownership / diy): csOf(room) — but in a room whose pages must
   * load its content (needsContent) only once the sender's page reported that content ready; before, UNVERIFIED_CS: the
   * page may still show another version's data, whose chess ids name other operators (header "Official versions").
   * @param {Room | null} room @param {string} playerId
   */
  settingsCs(room, playerId) {
    if (!room || !room.needsContent) return this.csOf(room);
    const seat = room.seatOf(playerId) || room.spectatorOf(playerId);
    return seat && /** @type {any} */ (seat).content === 'ready' ? this.csOf(room) : UNVERIFIED_CS;
  }

  /**
   * The data a setting stamped with `cs` was checked against: the vanilla data, a version's, a content set's — null when
   * none is known (an unverified stamp, a set no longer kept). @param {string | null} cs
   */
  dataOfCs(cs) {
    if (!cs || cs === UNVERIFIED_CS) return null;
    if (this.vanilla && cs === this.vanilla.cs) return this.safeData();
    try {
      const v = this.versions?.dataOfCs?.(cs);
      if (v) return v;
      const p = this.plugins?.dataOf?.(cs);
      if (p) return p;
    } catch (e) { this.log.error(`[lobby] the data of content ${String(cs).slice(0, 8)} failed`, e); }
    return null;
  }

  /**
   * A human seat's stored settings for a match of `room` (header "Gameplay plugins", the design study's §6.9): kept as
   * they are when they were checked for the room's content; filtered to its data otherwise — an id it does not know is
   * dropped, the rest kept (never the whole setting refused). A loadout or 干员持有 list checked for another data set also
   * loses every chess id whose operator (charId) differs between the two (header "Official versions": chess ids are
   * reused across versions); in a room of another version than 第二期下半, one whose data is unknown (an unverified
   * stamp) is dropped whole.
   * @param {Room} room @param {Seat} s @param {Readonly<Record<string, any>>} data
   */
  seatSettings(room, s, data) {
    const cs = this.csOf(room);
    const vanillaCs = this.vanilla?.cs ?? null;
    const other = (checked) => !!cs && (checked ?? vanillaCs) !== cs;
    const versioned = room.version !== DEFAULT_VERSION;
    let loadout = s.loadout || null;
    let ops = s.ops || null;
    let notOwned = s.notOwned || null;
    let diy = s.diy || null;
    const chess = (id) => lookup('chess', id, data);
    /** the chess ids of `from` whose operator is the room data's too (null `from`: every id) */
    const sameOperator = (from, id) => !from || (lookup('chess', id, from)?.charId ?? null) === (chess(id)?.charId ?? undefined);
    if (loadout && other(s.loadoutCs)) {
      const from = this.dataOfCs(s.loadoutCs ?? vanillaCs);
      const keep = {};
      if (from || !versioned) {
        for (const [id, e] of Object.entries(loadout)) {
          if (!sameOperator(from, id)) continue;
          const r = checkLoadout({ [id]: { skill: e.skill, ...(e.module != null ? { module: e.module } : {}) } }, chess);
          if (r && !r.error && r.loadout[id]) keep[id] = r.loadout[id];
        }
      }
      loadout = freezeLoadout(keep);
      const ids = opsCharIds(data);
      const changes = (x) => charPotentialChanges(data, x);
      const keepOps = {};
      for (const [id, e] of Object.entries(ops || {})) {
        // a 潜能 that changes nothing on this content's operator (a plugin's char_x_ without a curve) is dropped, its 练度
        // kept — as the page's sanitizeOps does (public/js/ui/loadoutModel.js)
        const one = changes(id) === false ? { cultivate: e.cultivate } : { potential: e.potential, cultivate: e.cultivate };
        const r = checkLoadoutOps({ [id]: one }, (x) => ids.has(x), changes);
        if (r && !r.error && r.ops[id]) keepOps[id] = r.ops[id];
      }
      ops = freezeOps(keepOps);
    }
    if (notOwned && other(s.notOwnedCs)) {
      const from = this.dataOfCs(s.notOwnedCs ?? vanillaCs);
      const r = from || !versioned ? checkNotOwned(notOwned.filter((id) => sameOperator(from, id)), chess) : null;
      notOwned = r && !r.error ? Object.freeze(r.notOwned.slice()) : null;
    }
    if (diy && other(s.diyCs)) {
      const r = checkDiyPicks({ ...diy }, { data, kitted: this.kittedFor(room) });
      diy = r && 'ok' in r ? freezeDiy(r.picks) : null;
    }
    // 干员皮肤 (docs/SKINS.md): the skinId lives in a cosmetic overlay, not the content set, but the KEY is an operator
    // of this room. A charId the content does not have is dropped; a map that is no longer a plain charId→skinId
    // selection is left off the seat rather than handed to the match.
    let skins = null;
    if (s.skins && typeof s.skins === 'object') {
      const ids = operatorCharIds(data);
      const res = checkSkinSelection(s.skins, (id) => ids.has(id));
      if (res.ok) skins = Object.freeze({ ...res.skins });
    }
    return { loadout, ops, notOwned, diy, skins };
  }

  /**
   * Extra fields of every `welcome` (net.js): the operators a 自选 slot may field (shared/diy.js `kitted`) and the
   * server's content identity (header "Content identity").
   */
  welcomeInfo() {
    let info;
    if (!this.vanilla) info = { diyKitted: KITTED_CHARS };
    else {
      let n;
      try { n = Number(this.plugins?.unofficial?.()) || 0; } catch { n = 0; }
      info = { diyKitted: KITTED_CHARS, content: n > 0 ? { vanilla: this.vanilla.cs, plugins: n } : { vanilla: this.vanilla.cs } };
      // Catalogue metadata, never part of a room or match; omitted when no loaded plugin publishes a notice.
      if (this.plugins?.hasNotices?.()) info.content.notices = true;
    }
    // the official versions (header "Official versions"): only when the server offers more than 第二期下半, so a
    // welcome from a server narrowed to that version alone stays without `versions`
    let versions = null;
    try { versions = this.versions?.welcome?.() || null; } catch (e) { this.log.error('[lobby] the versions list failed', e); }
    if (versions) info.versions = versions;
    // Omitted when the switch is off, so a welcome from a normal server stays identical.
    if (this.testEnabled === true) info.testMode = true;
    // (fork) 8-seat rooms (shared/largeRoom.js): omitted while they are off
    if (this.largeRooms === true) info.largeRooms = true;
    return info;
  }

  // ---------------------------------------------------------------------------------------------------
  // Match wiring
  // ---------------------------------------------------------------------------------------------------

  /**
   * GitHub #193: while the server is closed for maintenance, matches nobody plays must not hold up the restart. On a choice
   * screen a human with no game action for `afkKickMs` is removed (as if they left: the match goes on without them, or
   * ends when they were the last), and a match whose humans have all been silent for `afkEndMs` is ended. The clock of a
   * screen starts when it comes up (Match.afkReport), so a battle in between gives everyone a fresh start.
   * @returns {{ kicked: number, ended: number }}
   */
  sweepAfk() {
    const out = { kicked: 0, ended: 0 };
    if (!this.closedForMaintenance()) return out;
    const { afkKickMs, afkEndMs } = this.opts;
    for (const room of [...this.rooms.values()]) {
      if (!room.match || room.disposed) continue;
      let rep = null;
      try { rep = room.match.afkReport?.() ?? null; } catch (e) { this.log.error(`[lobby] ${room.code} match.afkReport threw`, e); }
      if (!rep || !rep.humans.length) continue;
      if (afkEndMs > 0 && rep.humans.every((h) => h.idleMs >= afkEndMs)) {
        this.log.info(`[lobby] ${room.code} ended: every player silent for ${Math.round(afkEndMs / 1000)} s on ${rep.phase} while the server is closing`);
        this.disposeRoom(room, 'afk');
        out.ended++;
        continue;
      }
      if (!(afkKickMs > 0)) continue;
      for (const h of rep.humans) {
        if (room.disposed) break;
        if (h.idleMs < afkKickMs) continue;
        const seat = room.seatOf(h.playerId);
        if (!seat || seat.left) continue;
        const gone = this.registry.byId(h.playerId);
        const wasHere = !!gone && gone.roomCode === room.code;
        const replay = this.replayFor(room, h.playerId);
        this.removeMember(room, h.playerId);
        if (wasHere) {
          if (gone.connected) sendSession(gone, { t: 'room.closed', reason: 'afk' });
          else { gone.notice = 'afk'; gone.pendingResult = replay; }
        }
        this.log.info(`[lobby] ${room.code} ${seat.name} removed: silent for ${Math.round(h.idleMs / 1000)} s on ${rep.phase} while the server is closing`);
        out.kicked++;
      }
    }
    return out;
  }

  /** Planned maintenance closed the server to new matches (scripts/maintenance.mjs --close). */
  closedForMaintenance() {
    return this.maintenance?.closed() === true;
  }

  /** @param {Room} room @param {string | null} [key] per-network limit key of the starter */
  startMatch(room, key = null) {
    if (room.test && !this.testEnabled) return fail(ERR.TEST_DISABLED);
    if (this.retiring) return fail(ERR.RETIRING, 'this server is being replaced');
    // every new match starts here (room.start, 搜寻队友 / 单人匹配 placements): none during planned maintenance
    if (this.closedForMaintenance()) return fail(ERR.MAINTENANCE);
    // another official version's match runs in that version's match host — never here, where every module singleton
    // holds 第二期下半's data (header "Official versions"); a test that gave its own MatchClass runs it in place
    const versioned = room.version !== DEFAULT_VERSION;
    if (versioned && !this.versionHosts && this.MatchClass === DefaultMatch) {
      this.log.error(`[lobby] ${room.code} has no match host for ${room.version}`);
      return fail(ERR.INTERNAL, 'no match host for this version');
    }
    // (fork) a large room plays the official modes of the default version (shared/largeRoom.js)
    if (room.large && (room.modded || versioned)) return fail(ERR.BAD_TARGET, 'large rooms play the official game without gameplay plugins');
    // (room.start refuses during a vote; a start from elsewhere voids it)
    if (room.versionVote) this.voidVersionVote(room, 'members');
    const host = room.seatOf(room.hostId);
    if (host) host.ready = true;
    // the room's data: its content set's in a room with gameplay plugins (header "Gameplay plugins")
    const data = this.dataFor(room);
    const seats = room.seats.filter(Boolean).map((s) => {
      // a setting checked for another content is filtered to this room's data (header "Gameplay plugins")
      const own = s.isBot ? null : this.seatSettings(room, s, data);
      return {
        seat: s.seat, playerId: s.playerId, name: s.name, isBot: s.isBot, connected: s.connected,
        // (fork) the profile icon (PUBLIC: m.public players[].avatar)
        avatar: s.isBot ? null : s.avatar || null,
        // (fork, GitHub #118) the opted-in public name (match records only, server/match/records.js)
        publicName: s.isBot ? null : s.publicName || null,
        // DESIGN §16: the human's checked operator loadout and (0.2.2) per-operator 潜能 / 练度 (bots fight with the defaults)
        loadout: own ? own.loadout : null,
        ops: own ? own.ops : null,
        // 0.2.0 补位: the chess the human marked as not owned (bots own every operator)
        notOwned: own ? own.notOwned : null,
        // 0.2.0 自选编队: the human's checked DIY picks (bots field no 自选 piece [ASSUMED])
        diy: own ? own.diy : null,
        // 干员皮肤 (docs/SKINS.md): the appearances the human wears, keyed by operator charId (bots always default)
        skins: own ? own.skins : null,
      };
    });
    // lastPublic / results: the latest m.public broadcast and the m.result frames (encoded), kept for the replay.
    const ctx = { live: true, ended: false, disposed: false, match: null, lastPublic: null, sharedResult: null, results: new Map() };
    let seed = 0;
    try { seed = this.seedFn() >>> 0; } catch { seed = randomInt(2 ** 32); }
    const modded = room.modded;
    let altChance = null;
    try { altChance = altArtChance(this.matchesCreated + 1, !!this.altArt?.isPicked(room.code)); } catch { /* cosmetic */ }
    try {
      const opts = {
        roomCode: room.code,
        mode: room.mode,
        difficulty: room.difficulty,
        // a plugin mode the host chose (header "Gameplay plugins"), else the official mode of the difficulty
        modeId: room.content?.modeId || modeIdFor(room.mode, room.difficulty),
        // 「AI 队友最后选择」 (GitHub #338): fixed for the match
        aiPicksLast: room.mode !== 'solo' && room.aiPicksLast === true,
        // lobby rules (Fish Edition): fixed for the match
        lobbyRules: room.customChallenge ? normalizeRules(null) : room.rules,
        ...(room.customChallenge ? { customChallenge: room.customChallenge } : {}),
        // (fork, GitHub #107) the AI seats' bot profiles over SP_BOT_STRATEGY_SEATS; only when some seat has one
        ...roomBotSeats(room),
        seats,
        // the spectator seats (header): watched like eliminated players, never players
        spectators: room.spectators.map((s) => s.playerId),
        // the room's host: the current executor of a delegated bot layout rehearsal (DESIGN §14; setHost follows a
        // migration while the match runs)
        hostId: room.hostId,
        // (fork) bots run in a human's browser (docs/host-browser-bots.md); `SP_BOT_BATTLES=server` keeps their battles here
        ...(String(process.env.SP_BOT_EXECUTION ?? '').trim().toLowerCase() === 'host'
          ? { botExecution: 'host', botBattles: String(process.env.SP_BOT_BATTLES ?? '').trim().toLowerCase() === 'server' ? 'server' : 'host' } : {}),
        // (fork) a large room (shared/largeRoom.js): squads, one scaled pool, relay 联防; a seat under AI 托管 and a
        // dropped player's battles run in a browser, never here, whatever SP_BOT_EXECUTION / SP_BOT_BATTLES say (the owner's rule, 2026-11-08)
        ...(room.large ? { largeRoom: true, botExecution: 'host', botBattles: 'host', onIdle: (playerId) => this.idleKick(room, ctx, playerId) } : {}),
        // (fork) the One for All strategy vote (server/match/match/oneForAll.js); a Grand Alliance only
        ...(room.large && room.oneForAll ? { oneForAll: true } : {}),
        // (fork) no setup reroll in a room strangers could join (Lobby.rerollLock); a private room's opts keep their keys
        ...(this.rerollLock(room) ? { rerollLock: this.rerollLock(room) } : {}),
        // only a room created as a test room; a normal match opts object does not grow a test key
        ...(room.test === true ? { test: true } : {}),
        // (fork) the anonymous match record (server/records.js, SP_RECORDS); a test room's match is never recorded
        ...(this.records && room.test !== true ? { record: true } : {}),
        seed,
        // the room's match number: with the seed it keeps battleIds unique across the room's matches (DESIGN §14)
        matchNo: room.matchCount + 1,
        serverMatchNo: this.matchesCreated + 1,
        altArtChance: altChance,
        // the room's content hash (header "Content identity"): copied into every BattleSpec; its visual set too (a
        // replay names the art), and with gameplay plugins a b.result must name the room's cs (header "Gameplay plugins")
        ...(room.content ? { cs: room.content.cs } : {}),
        ...(room.content?.vs ? { vs: room.content.vs } : {}),
        ...(modded || versioned ? { requireCs: true } : {}),
        // another official version (header "Official versions"): its registry id; a default room's opts keep their keys
        ...(versioned ? { version: room.version } : {}),
        // 「不限时」 (header): only while the room's flag is on, so a default match's opts keep their keys
        ...(room.mode === 'solo' && room.soloUnlimited === true ? { soloUnlimited: true } : {}),
        // The list the lobby just checked the picks with (kittedFor). Vanilla rooms omit it: setDiy stays on
        // KITTED_CHARS, and the worker payload / test journal of a normal match do not grow a key.
        ...(modded ? { kitted: this.kittedFor(room) } : {}),
        ...(room.content?.rules ? { rules: room.content.rules } : {}),
        data,
        log: this.log,
        now: this.now,
        // the server's own simulation pool (server/workers/roomPool.js) for bot rehearsals, when the operator started
        // one: null keeps every rehearsal on this thread, exactly as before (Match.simPool / MatchRehearsal.poolRehearsal)
        ...(!modded && !versioned && this.simPool ? { simPool: this.simPool } : {}),
        send: (playerId, msg, encoded) => (ctx.live ? this.matchSend(room, ctx, playerId, msg, encoded) : false),
        broadcast: (msg, encoded, except) => { if (ctx.live) this.matchBroadcast(room, ctx, msg, encoded, except); },
        onEnd: (summary) => this.onMatchEnd(room, ctx, summary),
      };
      // a room with gameplay plugins plays in its content set's match host, a room of another official version in that
      // version's; every other room here, as always
      const match = modded && this.hosts ? this.hosts.create(room.content.cs, opts)
        : versioned && this.versionHosts ? this.versionHosts.create(room.content.cs, opts)
          : new this.MatchClass(opts);
      ctx.match = match;
      room.match = match;
      room.matchCtx = ctx;
      room.matchKey = key;
      room.replay = null;
      room.searching = false; // no re-queue after the match
      room.searchSince = null;
      room.matchCount++;
      this.matchesCreated++;
      this.log.info(`[lobby] ${room.code} match #${room.matchCount} starting (${room.mode}/${room.difficulty}, ${seats.length} seats, seed ${seed}${room.test ? ', test' : ''}${modded ? `, content ${room.content.cs.slice(0, 8)}${match.hosted ? ' in its match host' : ''}` : ''})`);
      if (altChance && this.altArt) {
        try {
          ctx.altArt = this.altArt.start({ code: room.code, matchNo: room.matchCount, serverMatchNo: this.matchesCreated, chance: altChance,
            players: seats.filter((s) => !s.isBot).map((s) => s.name) });
        } catch (e) { this.log.error('[lobby] alt-art start failed', e); }
      }
      this.broadcastState(room);
      match.start();
    } catch (e) {
      this.log.error(`[lobby] ${room.code} match failed to start`, e);
      if (room.matchCtx === ctx) {
        resetAiTakeover(room);
        room.match = null; room.matchCtx = null; room.matchKey = null;
      }
      this.disposeMatchCtx(ctx);
      this.broadcastState(room);
      // the match hosts refuse one content set more than they run (PLUGIN_BUSY: server/match/host/index.js)
      return fail(e && isErrCode(e.code) ? e.code : ERR.INTERNAL, 'match failed to start');
    }
    return OK;
  }

  /** onEnd callback: return the room to LOBBY and dispose the match on the next macrotask. */
  onMatchEnd(room, ctx, summary) {
    if (ctx.ended || !ctx.live || room.matchCtx !== ctx || room.disposed) return;
    ctx.ended = true;
    // (fork) the match record goes to its file, never into room.lastSummary
    if (summary && summary.record) {
      const { record, ...rest } = summary;
      summary = rest;
      if (this.records) void this.records.write(record);
    }
    if (this.ccLeaderboard && summary) {
      try { this.ccLeaderboard.ingestMatchEnd({ room, summary }); }
      catch (e) { this.log.error('[cc-leaderboard] ingest failed', e); }
    }
    room.lastSummary = summary ?? null;
    resetAiTakeover(room);
    room.match = null;
    room.matchCtx = null;
    room.matchKey = null;
    room.replay = this.buildReplay(room, ctx);
    setImmediate(() => this.disposeMatchCtx(ctx));
    // a match of gameplay plugins, or of an official version, whose match host stopped (header "Gameplay plugins",
    // "Official versions"; its members were told: proxy.js)
    const why = summary && typeof summary.reason === 'string' && /^(?:plugin|version)-/.test(summary.reason) ? ` (${summary.reason}${summary.detail ? `: ${summary.detail}` : ''})` : '';
    this.log.info(`[lobby] ${room.code} match #${room.matchCount} ended${why}`);
    if (ctx.altArt) { try { this.altArt?.end(ctx.altArt, summary); } catch (e) { this.log.error('[lobby] alt-art end failed', e); } }
    for (let i = 0; i < room.seats.length; i++) {
      const s = room.seats[i];
      if (!s || s.isBot) continue;
      if (s.left) { room.seats[i] = null; continue; }
      s.ready = false;
      if (!s.connected) this.startGrace(room, s);
    }
    for (const s of room.spectators) if (!s.connected) this.startGrace(room, s);
    // (upstream PR #912 by SatsumaUton) A seat that dropped *during* the match is still here, but `m.result` reached it
    // through sendSession, which drops frames of a disconnected session. The room's replay holds it only while the room
    // lives: a removal that skips the grace's copy (e.g. waitContent in a matchmade room) disposes the room and the
    // replay with it. Keep the frames on the session itself (two frames, freed on its resume or expiry); onHello hands
    // them over whether the room still exists or not.
    for (const s of room.seats) {
      if (!s || s.isBot || s.left || s.connected) continue;
      const session = this.registry.byId(s.playerId);
      if (!session) continue;
      const frames = this.replayFor(room, s.playerId);
      if (frames && frames.length) session.pendingResult = frames;
    }
    const host = room.hostId ? room.seatOf(room.hostId) : null;
    if (!host || host.isBot || host.left) this.migrateHost(room);
    if (room.activeHumans().length === 0) this.disposeRoom(room, 'empty');
    else {
      this.broadcastState(room);
      // its plugins changed on disk during the match: the host can apply them again now
      if (room.pluginsChanged) this.tellPluginsChanged(room);
    }
  }

  /** Match unicast; m.result frames are also kept for the replay. */
  matchSend(room, ctx, playerId, msg, encoded = null) {
    if (msg && msg.t === 'm.result') {
      const data = encoded ?? encode(msg);
      if (data != null) ctx.results.set(playerId, data);
    }
    return this.sendToPlayer(room, playerId, msg, encoded);
  }

  /** Match broadcast; the latest m.public and a broadcast m.result are also kept for the replay. */
  matchBroadcast(room, ctx, msg, encoded = null, except = null) {
    if (msg.t === 'm.public' && reconcileAiTakeover(this, room)) this.broadcastState(room);
    const data = this.broadcastRoom(room, msg, encoded, except);
    if (data == null) return;
    if (msg.t === 'm.public') ctx.lastPublic = data;
    else if (msg.t === 'm.result') ctx.sharedResult = data;
  }

  /**
   * Replay record for the humans still seated when a match ends (null when the match produced no m.result,
   * e.g. it was abandoned: those clients then see "simulation closed").
   * @param {Room} room @returns {Room['replay']}
   */
  buildReplay(room, ctx) {
    const frames = new Map();
    for (const s of [...room.seats, ...room.spectators]) {
      if (!s || s.isBot || s.left) continue;
      const frame = ctx.results.get(s.playerId) || ctx.sharedResult;
      if (frame) frames.set(s.playerId, frame);
    }
    if (frames.size === 0) return null;
    return { publicFrame: ctx.lastPublic, frames, pending: new Set(frames.keys()) };
  }

  /** The replay frames still owed to a player (null when they moved on). @returns {string[] | null} */
  replayFor(room, playerId) {
    const r = room.replay;
    if (!r || !r.pending.has(playerId)) return null;
    return [r.publicFrame, r.frames.get(playerId)].filter(Boolean);
  }

  /** The player moved on from the result screen (acted in the room, left): stop replaying it. */
  dropReplay(room, playerId) {
    const r = room.replay;
    if (!r || !r.pending.delete(playerId)) return;
    r.frames.delete(playerId);
    if (r.pending.size === 0) room.replay = null;
  }

  /**
   * The heavy part of a resync — full match state (match.onReconnect) or, back in LOBBY, the result replay.
   * Immediate after a (re)connect; for repeated hellos on a live socket at most once per resyncMinGapMs
   * (requests inside the window coalesce into one deferred resync).
   * @param {import('./net.js').Session} session @param {boolean} coalesce
   */
  resync(session, coalesce) {
    const pid = session.playerId;
    if (coalesce) {
      if (this.resyncTimers.has(pid)) return; // the scheduled resync answers this request too
      const wait = (Number.isFinite(session.resyncAt) ? session.resyncAt : -Infinity) + this.opts.resyncMinGapMs - this.now();
      if (wait > 0) {
        const t = setTimeout(() => { this.resyncTimers.delete(pid); this.runResync(session); }, wait);
        t.unref?.();
        this.resyncTimers.set(pid, t);
        return;
      }
    } else {
      this.clearResync(pid);
    }
    this.runResync(session);
  }

  /** @param {import('./net.js').Session} session */
  runResync(session) {
    if (!session.connected || this.registry.byId(session.playerId) !== session) return;
    const room = this.roomOf(session);
    if (!room) return;
    // in order with the room's messages when its match runs in a match host (header "Gameplay plugins")
    if (this.queuedRoom(session)) { this.queueEvent(room, () => this.resyncNow(session)); return; }
    this.resyncNow(session);
  }

  /** runResync, now. @param {import('./net.js').Session} session */
  resyncNow(session) {
    if (!session.connected || this.registry.byId(session.playerId) !== session) return;
    const room = this.roomOf(session);
    if (!room) return;
    session.resyncAt = this.now();
    if (room.match) {
      this.callMatch(room, room.spectatorOf(session.playerId) ? 'addSpectator' : 'onReconnect', session.playerId);
      return;
    }
    const frames = this.replayFor(room, session.playerId);
    if (frames) for (const frame of frames) sendRaw(session.ws, frame);
  }

  clearResync(playerId) {
    const t = this.resyncTimers.get(playerId);
    if (t) { clearTimeout(t); this.resyncTimers.delete(playerId); }
  }

  /** Log a per-network limit refusal without letting a refusal loop flood the log. */
  limitWarn(text) {
    const now = this.now();
    if (now - this.limitLog.at < 10_000) { this.limitLog.suppressed++; return; }
    const more = this.limitLog.suppressed ? ` (+${this.limitLog.suppressed} similar refusals)` : '';
    this.limitLog.at = now;
    this.limitLog.suppressed = 0;
    this.log.warn(`[lobby] ${text}${more}`);
  }

  /** A warning logged once per text (the default plugins that cannot be applied …). @param {string} line */
  warnOnce(line) {
    if (this.told.has(line)) return;
    if (this.told.size < 256) this.told.add(line);
    this.log.warn(line);
  }

  /** Number of rooms matching a predicate. */
  countRooms(pred) {
    let n = 0;
    for (const r of this.rooms.values()) if (pred(r)) n++;
    return n;
  }

  /**
   * Route a 'g.*' intent or a 'b.*' report (server/net.js) to the running match — on the room's queue when its match runs
   * in a match host (header "Gameplay plugins").
   */
  routeGame(session, msg) {
    const room = this.queuedRoom(session);
    return room ? this.serial(room, () => this.routeGameNow(session, msg)) : this.routeGameNow(session, msg);
  }

  /** routeGame, now. */
  routeGameNow(session, msg) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (msg.t === 'g.test') {
      if (!this.testEnabled) return fail(ERR.TEST_DISABLED);
      if (room.test !== true) return fail(ERR.TEST_FORBIDDEN);
    }
    if (!room.match) return fail(ERR.WRONG_PHASE, 'no running match');
    if (msg.t === 'g.leave') {
      this.removeMember(room, session.playerId);
      return OK;
    }
    // a spectator only watches (header): nothing else of it ever reaches the match
    if (msg.t !== 'g.watch' && !(room.test && msg.t === 'g.test') && room.spectatorOf(session.playerId)) return fail(ERR.SPECTATOR);
    let res;
    try {
      res = room.match.handle(session.playerId, msg);
      if (reconcileAiTakeover(this, room)) this.broadcastState(room);
    } catch (e) {
      this.log.error(`[lobby] ${room.code} match.handle(${msg.t}) threw`, e);
      return fail(ERR.INTERNAL);
    }
    if (res && typeof res.then === 'function') {
      // a match in a match host answers later (header "Gameplay plugins"): the reply waits for it
      if (room.match?.hosted === true) {
        return Promise.resolve(res).then((r) => matchAnswer(r), (e) => {
          this.log.error(`[lobby] ${room.code} match.handle(${msg.t}) rejected`, e);
          return fail(ERR.INTERNAL);
        });
      }
      // Contract violation (handle must be synchronous): never let the rejection go unhandled.
      this.log.error(`[lobby] ${room.code} match.handle(${msg.t}) returned a Promise; it must be synchronous`);
      Promise.resolve(res).catch((e) => this.log.error(`[lobby] ${room.code} match.handle(${msg.t}) rejected`, e));
      return OK;
    }
    return matchAnswer(res);
  }

  /** Call an optional match hook without letting it throw. onLeave falls back to onDisconnect. */
  callMatch(room, method, ...args) {
    const m = room.match;
    if (!m) return undefined;
    let fn = m[method];
    if (typeof fn !== 'function' && method === 'onLeave') fn = m.onDisconnect;
    if (typeof fn !== 'function') return undefined;
    try {
      return fn.apply(m, args);
    } catch (e) {
      this.log.error(`[lobby] ${room.code} match.${method} threw`, e);
      return undefined;
    }
  }

  disposeMatchCtx(ctx) {
    if (ctx.disposed) return;
    ctx.disposed = true;
    ctx.live = false;
    try { ctx.match?.dispose?.(); } catch (e) { this.log.error('[lobby] match.dispose threw', e); }
  }

  safeData() {
    try { return this.getData(); } catch (e) { this.log.error('[lobby] getData failed', e); return Object.freeze({}); }
  }

  /**
   * How long a dropped solo run stays resumable (ms): the option, else data singleReconnectTime — the room's version's
   * (header "Official versions": 第一期 has none, so the 24 h figure below) —, else 24 h. The 24 h fallback is a
   * carried-over convenience [ASSUMED]: 第一期's constData never gained singleReconnectTime, and M2 did not add it.
   * The code path is unchanged (§35.23.10). It is not official 第一期 data, and it is not "because the solo is untimed"
   * — a 第一期 solo is timed unless the room's 「不限时」 is on.
   * @param {Room | null} [room]
   */
  soloResumeWindowMs(room = null) {
    const o = this.opts.soloReconnectWindowMs;
    if (typeof o === 'number' && Number.isFinite(o) && o > 0) return o;
    const data = room && room.version !== DEFAULT_VERSION ? this.dataFor(room) : this.safeData();
    const sec = data?.config?.constants?.singleReconnectTime;
    return (typeof sec === 'number' && Number.isFinite(sec) && sec > 0 ? sec : SOLO_RECONNECT_FALLBACK_SEC) * 1000;
  }

  // ---------------------------------------------------------------------------------------------------
  // 搜寻队友 (server/matchmaker.js plans, these carry it out)
  // ---------------------------------------------------------------------------------------------------

  search(session, { on, kind }) {
    const room = this.roomOf(session);
    if (!room) return fail(ERR.NOT_IN_ROOM);
    if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
    if (room.match) return fail(ERR.ROOM_STARTED);
    if (on && this.closedForMaintenance()) return fail(ERR.MAINTENANCE);
    this.dropReplay(room, session.playerId);
    if (!on) {
      if (room.searching) { room.searching = false; room.searchSince = null; this.broadcastState(room); }
      return OK;
    }
    if (room.mode !== 'coop') return fail(ERR.ROOM_FULL, 'solo rooms do not search');
    // (fork) gameplay plugins: the room is joined by its code only (DESIGN §90; the matchmaker skips it too)
    if (room.modded) return fail(ERR.PLUGIN_BLOCKED, 'rooms with gameplay plugins are joined by room code only');
    // (fork) a test room is joined by its code only too (strangers would skip its testAck)
    if (room.test) return fail(ERR.BAD_TARGET, 'test rooms are joined by room code only');
    if (room.searching) return OK;
    // (fork) a room of any official version searches among rooms of its version (server/matchmaker.js poolKey); a Grand
    // Alliance (shared/largeRoom.js), locked or not, among Grand Alliances and opted-in queued Doctors
    if (roomSize(room) >= roomCap(room)) return fail(ERR.ROOM_FULL);
    if (!groupReady(room)) return fail(ERR.NOT_READY);
    // (fork) what the search promises strangers: the original game (the default, also for a client that sends no kind: the
    // lobby rules are cleared and locked) or 'modded' (the rules stay editable; only players who allow mods meet it)
    this.openToStrangers(room, kind === 'modded' ? 'modded' : 'vanilla');
    room.searching = true;
    room.searchSince = this.now();
    room.wentPublic = true;   // (fork) Find teammates: strangers may sit down (Lobby.rerollLock)
    this.log.info(`[lobby] ${room.code} searching (${roomSize(room)}/${roomCap(room)}, ${room.difficulty}${room.version !== DEFAULT_VERSION ? `, ${room.version}` : ''})`);
    this.broadcastState(room);
    return OK;
  }

  /**
   * (fork) A room opens to strangers (a search, a Grand Alliance made public) as 'vanilla' or 'modded' (Room.searchKind). Vanilla
   * clears the lobby rules; Room.vanillaLocked then keeps them off. Nobody is un-readied: an empty rule set is what the
   * others readied for, and the room.state they get says so.
   */
  openToStrangers(room, kind) {
    if (kind === 'vanilla' && anyRule(room.rules)) {
      room.rules = normalizeRules(null);
      for (const s of room.seats) if (s && !s.isBot && s.playerId !== room.hostId) s.ready = false;
    }
    room.searchKind = kind;
  }

  /**
   * Move whole rooms into `target` (spectators while seats last), dispose them, and start when full. Re-checks the
   * plan first: if anything changed meanwhile, nothing happens.
   * @param {Room} target @param {Room[]} sources @returns {boolean} merged
   */
  mergeRooms(target, sources) {
    const live = (r) => !r.disposed && this.rooms.get(r.code) === r && r.searching && !r.match && r.mode === 'coop' && groupReady(r);
    // (fork) the same pool only: version, difficulty and size (server/matchmaker.js poolKey)
    if (!live(target) || !sources.length || !sources.every((r) => r !== target && live(r) && poolKey(r) === poolKey(target))) return false;
    const cap = roomCap(target);
    const total = roomSize(target) + sources.reduce((n, r) => n + roomSize(r), 0);
    if (total > cap) return false;
    if (total === cap && !this.matchAllowed(target)) return false;
    // (fork) a Grand Alliance keeps every squad whole: where each source squad sits (server/matchmaker.js fitSquads)
    const squadsTo = target.large ? fitSquads(target, sources) : null;
    if (target.large && !squadsTo) return false;
    // (fork) new humans take seats: the version vote is void, as on a join (header "Official versions")
    if (target.versionVote) this.voidVersionVote(target, 'members');
    for (const [si, src] of sources.entries()) {
      // (fork) a page's content check belongs to its room's set: kept only when the target plays the same one
      const sameContent = (src.content?.cs ?? null) === (target.content?.cs ?? null);
      for (const [from, s] of src.seats.entries()) {
        if (!s || s.left) continue;
        const idx = squadsTo ? target.freeSeatIn(squadsTo[si][from >= SQUAD_SEATS ? 1 : 0]) : target.freeSeat();
        // searching implied ready, the old host included
        // (fork) matched: the target room's cosmetic plugins are not drawn for this player (room.state seats[].matched)
        target.seats[idx] = { ...s, seat: idx, ready: true, ...(s.isBot ? {} : { matched: true }), ...(s.isBot || sameContent ? {} : { content: null }) };
        if (s.isBot) {
          // both rooms named their AI from the start of BOT_NAMES (or its language's list: the one this name is from)
          const used = new Set(target.seats.filter((b) => b && b.isBot && b !== target.seats[idx]).map((b) => b.name));
          const names = Object.values(BOT_NAMES_BY_LANG).find((l) => l.includes(s.name)) || BOT_NAMES;
          if (used.has(s.name)) target.seats[idx].name = names.find((n) => !used.has(n)) || `AI·${idx + 1}`;
          while (target.seats.some((b) => b && b !== target.seats[idx] && b.playerId === target.seats[idx].playerId)) {
            target.seats[idx].playerId = 'ai_' + randomBytes(4).toString('hex');
          }
          continue;
        }
        this.clearGrace(s.playerId);
        this.dropReplay(src, s.playerId);
        const session = this.registry.byId(s.playerId);
        if (session && session.roomCode === src.code) session.roomCode = target.code;
      }
      for (const sp of src.spectators) {
        const session = this.registry.byId(sp.playerId);
        // a disconnected spectator's grace timer belongs to the old room, so it closes with it
        if (!sp.connected || target.spectators.length >= MAX_SPECTATORS || !session || session.roomCode !== src.code) continue;
        this.clearGrace(sp.playerId);
        target.spectators.push({ ...sp, matched: true });
        session.roomCode = target.code;
      }
      if (src.searchSince != null) target.searchSince = Math.min(target.searchSince ?? src.searchSince, src.searchSince);
      this.log.info(`[lobby] ${src.code} merged into ${target.code} (${roomSize(target)}/${cap})`);
      this.disposeRoom(src, 'merged');
    }
    this.broadcastState(target);
    if (roomSize(target) >= cap) this.autoStart(target);
    return true;
  }

  autoStart(room) {
    if (room.match || room.disposed) return false;
    if (!this.matchAllowed(room) || this.closedForMaintenance()) {
      // over the host network's match limit, or closed for planned maintenance: stop searching, the host can still
      // start by hand later (the start is refused while maintenance is closed)
      room.searching = false;
      room.searchSince = null;
      this.broadcastState(room);
      return false;
    }
    // (fork) a room of another version (or with plugins) starts once every page has loaded its data, as room.start
    // requires (CONTENT_NOT_READY): matched Doctors' pages load it after they sit down
    if (room.needsContent && this.waitContent(room)) return false;
    this.log.info(`[lobby] ${room.code} full: starting`);
    return !this.startMatch(room, this.registry.byId(room.hostId)?.limitKey || null).error;
  }

  /**
   * (fork) A full searching room whose pages have not all loaded its content: true while it waits. A page that could not
   * load it ('failed'), or any page still not ready after contentWaitMs, leaves the room (room.closed { reason:
   * 'content' }) and the room searches on.
   * @param {Room} room
   */
  waitContent(room) {
    const humans = room.activeHumans();
    const pending = humans.filter((s) => s.content !== 'ready');
    if (!pending.length) { room.contentWait = null; return false; }
    const now = this.now();
    // the wait is this full room's: another set of players starts it again
    const key = humans.map((s) => s.playerId).sort().join(',');
    if (room.contentWait?.key !== key) room.contentWait = { since: now, key };
    const late = now - room.contentWait.since >= this.matchmaker.opts.contentWaitMs;
    const out = late ? pending : pending.filter((s) => s.content === 'failed');
    for (const s of out) {
      const session = this.registry.byId(s.playerId);
      const wasHere = !!session && session.roomCode === room.code;
      this.removeMember(room, s.playerId);
      if (wasHere) {
        if (session.connected) sendSession(session, { t: 'room.closed', reason: 'content' });
        else session.notice = 'content';
      }
      this.log.info(`[lobby] ${room.code} ${s.name} left: the room's content did not load on that page`);
    }
    if (out.length) room.contentWait = null;
    return true;
  }

  // ---- (fork) matchmaking across regions (DESIGN §90.2; server/crossMatch.js decides, these carry it out) ----------------

  /**
   * Who waits here, for the arbiter: searches and queued Doctors, without their names. (fork) Each room names its version
   * when not 第二期下半 and a Grand Alliance its size and squads; each queued Doctor the versions queued for and the
   * Grand Alliance opt-in; `versions` lists what this server enables (the arbiter matches only versions every server has).
   */
  crossDigest() {
    if (this.retiring) return null;
    const now = this.now();
    const rooms = [];
    for (const r of this.rooms.values()) {
      // (fork) a room that searches as 'modded' matches on its own server only: other servers only ever see vanilla rooms
      if (!isMatchable(r) || r.test || r.searchKind === 'modded' || !this.matchAllowed(r)) continue;
      const humans = r.seats.filter((s) => s && !s.left && !s.isBot).length;
      // (fork) a One for All Grand Alliance says so (`oneForAll`): the arbiter pools it with One for All rooms and Doctors only
      rooms.push({ code: r.code, humans, bots: roomSize(r) - humans, difficulty: r.difficulty, wait: now - (r.searchSince ?? now),
        ...(r.version !== DEFAULT_VERSION ? { version: r.version } : {}),
        ...(r.large ? { cap: r.capacity, squads: squadCounts(r), ...(r.oneForAll ? { oneForAll: true } : {}),
          // (fork) holds a Doctor who already crossed servers: planCross never moves this room (nobody crosses twice)
          ...(r.seats.some((s) => s && !s.left && s.crossed) ? { crossed: true } : {}) } : {}) });
    }
    const solos = [];
    for (const e of this.soloQueue.list()) {
      const s = this.registry.byId(e.playerId);
      if (s?.connected && !this.roomOf(s)) solos.push({ id: e.playerId, difficulty: e.difficulty, wait: now - e.since, versions: [...e.versions], ...(e.large ? { large: true } : {}),
        ...(e.large && e.oneForAll ? { oneForAll: true } : {}), ...(e.at ? { at: { ...e.at } } : {}) });
    }
    return { rooms, solos, versions: this.versions ? [...this.versions.ids] : [DEFAULT_VERSION] };
  }

  /** The searching counts of sys.online, this server's own. */
  presenceCounts() { return countPresence({ connectionCount: 0 }, this); }

  /**
   * Queued sessions still placeable, or null if any is not. (fork) `version`: each queued for it; `large`: each opted in;
   * `oneForAll`: each also ticked One for All rooms.
   * @param {string[]} ids @param {string} difficulty @param {string} [version] @param {boolean} [large] @param {boolean} [oneForAll]
   */
  crossSolos(ids, difficulty, version = DEFAULT_VERSION, large = false, oneForAll = false) {
    const out = [];
    for (const id of ids || []) {
      const e = this.soloQueue.get(id);
      const fits = e && e.versions.includes(version) && entryDifficulty(e, version) === difficulty && (!large || e.large) && (!oneForAll || e.oneForAll);
      const s = fits ? this.registry.byId(id) : null;
      if (!s?.connected || this.roomOf(s)) return null;
      out.push(s);
    }
    return out;
  }

  /**
   * The target of a cross-region match: gather this server's members in one room and hold seats for the rest. All or
   * nothing: a member that stopped waiting refuses the whole plan before anything moves.
   * (fork) `version`: the plan's official version, every room and queued Doctor of it; `large`: a Grand Alliance plan,
   * whose target is `rooms[0]` here (no AI seats) and whose `incoming` groups — `{ region, rooms: [{ code, squads }],
   * solos }` — get held seats per squad, every squad whole (fitSquads): the answer's `assign` names the target squad of each
   * incoming room's squads and `soloSquads` each incoming region's queued Doctors' squads, in their order. `oneForAll`: a
   * One for All plan, every room One for All and every queued Doctor ticked it (a Free pick plan takes no One for All room).
   * @param {{ difficulty: string, version?: string, large?: boolean, oneForAll?: boolean, rooms: string[], solos: string[], humans: number, bots: number,
   *   ttlMs: number, incoming?: { region: string, rooms: { code: string, squads: number[] }[], solos: number }[] }} cmd
   */
  crossReserve({ difficulty, version = DEFAULT_VERSION, large = false, oneForAll = false, rooms: codes = [], solos: ids = [], humans, bots, ttlMs, incoming = [] }) {
    if (this.retiring || this.closedForMaintenance() || !this.crossTicket) return { ok: false };
    if (!this.versionEnabled(version) || !this.versionAvailable(version)) return { ok: false };
    if (oneForAll && !large) return { ok: false };
    const rooms = codes.map((c) => this.rooms.get(c));
    if (!rooms.every((r) => isMatchable(r) && r.difficulty === difficulty && r.version === version && !!r.large === large && !!r.oneForAll === oneForAll && !r.test && this.matchAllowed(r))) return { ok: false };
    const sessions = this.crossSolos(ids, difficulty, version, large, oneForAll);
    if (!sessions) return { ok: false };
    const cap = large ? LARGE_ROOM_SEATS : MAX_SEATS;
    const here = rooms.reduce((n, r) => n + roomSize(r), 0) + sessions.length;
    // a 4-seat plan fills the room exactly; (fork, 2026-12-12) a Grand Alliance plan may leave seats free (planCross partial)
    const total = here + humans + bots;
    if (humans < 1 || total > cap || (!large && total !== cap)) return { ok: false };
    if (large && (!rooms.length || bots > 0)) return { ok: false };
    let target = rooms[0] || null;
    if (target) {
      if (rooms.length > 1 && !this.mergeRooms(target, rooms.slice(1))) return { ok: false };
      if (sessions.length) this.seatSolos(target, sessions);
    } else {
      if (!sessions.length || this.matchLimited(sessions[0].limitKey || null)) return { ok: false };
      target = this.soloRoom(difficulty, sessions, version);
      if (!target) return { ok: false };
      target.searching = true;
      target.searchSince = this.now();
    }
    // (fork) a Grand Alliance: the incoming squads' seats, each squad whole, then the queued Doctors' in what is left
    let squads = null;
    let assign = null;
    let soloSquads = null;
    if (large) {
      const groups = incoming.flatMap((m) => (m.rooms || []).map((r) => ({ code: r.code, squads: Array.isArray(r.squads) ? r.squads : [0, 0] })));
      const free = squadFree(target);
      const fit = fitSquads(target, groups.map((g) => g.squads), free);
      if (!fit) { this.broadcastState(target); return { ok: false }; }
      squads = [0, 0];
      assign = {};
      groups.forEach((g, i) => {
        assign[g.code] = fit[i];
        g.squads.forEach((n, q) => { squads[fit[i][q]] += n; });
      });
      soloSquads = {};
      for (const m of incoming) {
        const list = [];
        for (let k = 0; k < (m.solos || 0); k++) {
          const q = free[0] - squads[0] >= free[1] - squads[1] ? 0 : 1;
          if (free[q] - squads[q] <= 0) { this.broadcastState(target); return { ok: false }; }
          squads[q]++;
          list.push(q);
        }
        soloSquads[m.region] = list;
      }
    }
    for (const s of sessions) this.sendQueue(s, { placed: true });
    const rid = randomBytes(6).toString('hex');
    const exp = this.now() + ttlMs;
    const addedBots = [];
    for (let i = 0; i < bots; i++) {
      const idx = target.freeSeat(true);
      const used = new Set(target.seats.filter((s) => s && s.isBot).map((s) => s.name));
      const playerId = `ai_${randomBytes(4).toString('hex')}`;
      target.seats[idx] = { seat: idx, playerId, name: BOT_NAMES.find((n) => !used.has(n)) || `AI·${idx + 1}`, isBot: true, ready: true, connected: true, left: false };
      addedBots.push(playerId);
    }
    (target.reservations ||= []).push({ id: rid, seats: humans, total: humans, bots: addedBots, exp, ...(squads ? { squads } : {}) });
    this.broadcastState(target);
    this.log.info(`[cross] ${target.code} holds ${humans} seat(s) for a group from another server`);
    return { ok: true, code: target.code, rid, ticket: this.crossTicket({ rid, code: target.code, exp }), ...(assign ? { assign, soloSquads } : {}) };
  }

  /**
   * A source of a cross-region match: everyone in these rooms and this queue goes to the target. A spectator stays behind,
   * as one that does not fit a local merge does. All or nothing.
   * (fork) `version` / `large` / `oneForAll` as crossReserve; `assign` / `soloSquads`: its answer, so each moved Doctor's
   * room.move names the Grand Alliance squad to sit in (`squad`).
   * @param {{ member?: string, region: string, code: string, ticket: string, rooms: string[], solos: string[], humans?: number, bots?: number,
   *   version?: string, large?: boolean, oneForAll?: boolean, assign?: Record<string, number[]> | null, soloSquads?: number[] | null,
   *   squads?: Record<string, number[]> | null }} cmd (`squads`: each room's squad counts in the plan)
   */
  crossMove({ member, region, code, ticket, rooms: codes = [], solos: ids = [], humans = null, bots = null, version = DEFAULT_VERSION, large = false, oneForAll = false, assign = null, soloSquads = null, squads = null }) {
    const rooms = codes.map((c) => this.rooms.get(c));
    if (this.retiring || !rooms.every((r) => isMatchable(r) && r.version === version && !!r.large === large && !!r.oneForAll === oneForAll)) return { ok: false, member };
    const first = this.soloQueue.get(ids[0]);
    const difficulty = rooms[0]?.difficulty ?? (first ? entryDifficulty(first, version) : undefined);
    const sessions = this.crossSolos(ids, difficulty, version, large, oneForAll);
    if (!sessions) return { ok: false, member };
    // the target holds exactly the seats this plan counted: a Doctor who joined since would find no seat and no room
    const humansHere = rooms.reduce((n, r) => n + r.seats.filter((s) => s && !s.left && !s.isBot).length, 0) + sessions.length;
    const botsHere = rooms.reduce((n, r) => n + r.seats.filter((s) => s && !s.left && s.isBot).length, 0);
    if ((humans != null && humans !== humansHere) || (bots != null && bots !== botsHere)) return { ok: false, member };
    // (fork) a Grand Alliance's squads as planned: a member who changed squad since would split one (fitSquads)
    if (large && squads && rooms.some((r) => !sameSquads(squadCounts(r), squads[r.code]))) return { ok: false, member };
    const frame = { t: 'room.move', region, code, ticket };
    // (fork) each Doctor's own settings ride along, signed (crossCarry): the target seats a new session
    const frameFor = (session) => { const carry = this.crossCarry(session, code, ticket); return carry ? { ...frame, carry } : frame; };
    for (const r of rooms) {
      for (const [i, s] of r.seats.entries()) {
        if (!s || s.isBot || s.left) continue;
        const session = this.registry.byId(s.playerId);
        const to = assign?.[r.code]?.[i >= SQUAD_SEATS ? 1 : 0];
        if (session) { const f = frameFor(session); sendSession(session, Number.isInteger(to) ? { ...f, squad: to } : f); }
      }
      this.log.info(`[cross] ${r.code} moves to ${code} on ${region}`);
      this.disposeRoom(r, 'moved');
    }
    for (const [k, s] of sessions.entries()) {
      this.soloQueue.remove(s.playerId);
      this.sendQueue(s, { placed: true });
      const to = soloSquads?.[k];
      const f = frameFor(s);
      sendSession(s, Number.isInteger(to) ? { ...f, squad: to } : f);
    }
    return { ok: true, member };
  }

  /**
   * (fork) A moved Doctor's settings for the target server (DESIGN §90.2 "Arrive"): the browser joins there on a socket
   * without a token, so the target seats a new session, and the match starts on the last moved Doctor's join — before
   * the page could resend anything (player report 2026-11-27: a 自选 Clementia missing after a cross-region match). This
   * server already holds them, checked, on the session: the loadout and 潜能 / 练度, 干员持有, 自选编队, outfits, skins
   * and card, signed with the peers' secret like the ticket (`kind: 'carry'`, so neither stands in for the other), bound
   * to the room and expiring with the ticket. The page hands it back in its room.join (applyCarry). Null without
   * settings, without the peers' signer, or when longer than CROSS_CARRY_MAX_LEN.
   * @param {any} session @param {string} code @param {string} ticket
   */
  crossCarry(session, code, ticket) {
    if (!this.crossTicket || !this.crossVerify || !session) return null;
    const exp = this.crossVerify(ticket)?.exp;
    if (!Number.isFinite(exp)) return null;
    /** @type {Record<string, any>} */
    const s = {};
    if (session.loadout) { s.loadout = session.loadout; if (session.ops) s.ops = session.ops; }
    if (session.notOwned) s.notOwned = session.notOwned;
    if (session.diy) s.diy = session.diy;
    if (session.outfits) s.outfits = session.outfits;
    if (session.skins) s.skins = session.skins;
    if (session.card) s.card = session.card;
    if (!Object.keys(s).length) return null;
    const carry = this.crossTicket({ kind: 'carry', code, exp, s });
    if (typeof carry !== 'string' || carry.length > CROSS_CARRY_MAX_LEN) {
      this.log.warn(`[cross] ${session.name}'s settings left behind: ${typeof carry === 'string' ? carry.length : 0} chars`);
      return null;
    }
    return carry;
  }

  /**
   * (fork) A moved Doctor's carried settings (crossCarry), on its join with a valid ticket: each goes through its own
   * handler — the same checks as the page's room.loadout / room.ownership / room.diy / room.outfits / room.skins /
   * room.card — before the seat is taken, so the seat and the match have them. A forged, expired or other room's
   * carry, or one setting the checks refuse, is left out; the page's own resend after the move still follows.
   * @param {any} session @param {string} code @param {unknown} carry
   */
  applyCarry(session, code, carry) {
    const p = carry ? this.crossVerify?.(carry) : null;
    if (!p || p.kind !== 'carry' || p.code !== code || !p.s || typeof p.s !== 'object') return;
    const s = p.s;
    const msgs = [
      s.loadout ? { t: 'room.loadout', entries: s.loadout, ...(s.ops ? { ops: s.ops } : {}) } : null,
      s.notOwned ? { t: 'room.ownership', notOwned: s.notOwned } : null,
      s.diy ? { t: 'room.diy', picks: s.diy } : null,
      s.outfits ? { t: 'room.outfits', outfits: s.outfits } : null,
      s.skins ? { t: 'room.skins', skins: s.skins } : null,
      typeof s.card === 'string' ? { t: 'room.card', charId: s.card } : null,
    ];
    for (const m of msgs) {
      if (!m || validateC2S(m)) continue;
      try {
        if (m.t === 'room.loadout') this.loadout(session, m);
        else if (m.t === 'room.ownership') this.ownership(session, m);
        else if (m.t === 'room.diy') this.diy(session, m);
        else if (m.t === 'room.outfits') this.outfits(session, m);
        else if (m.t === 'room.skins') this.skins(session, m);
        else this.card(session, m);
      } catch (e) { this.log.error(`[cross] carried ${m.t} failed`, e); }
    }
  }

  /**
   * A source's group is not coming after all: reopen its seats ((fork) `squads`: a Grand Alliance's, per squad).
   * @param {{ code: string, rid: string, humans: number, squads?: number[] | null }} cmd
   */
  crossRelease({ code, rid, humans, squads = null }) {
    const room = this.rooms.get(code);
    const held = room?.reservations?.find((r) => r.id === rid);
    if (!held) return { ok: true };
    held.seats = Math.max(0, held.seats - humans);
    held.total = Math.max(0, held.total - humans);
    if (held.squads && Array.isArray(squads)) held.squads = held.squads.map((n, q) => Math.max(0, n - (squads[q] || 0)));
    if (held.seats === 0) this.endReservation(room, held);
    return { ok: true };
  }

  /** The room's reservation a ticket names, with seats left. */
  heldFor(room, ticket) {
    const p = this.crossVerify?.(ticket);
    if (!p || p.code !== room.code) return null;
    return room.reservations?.find((r) => r.id === p.rid && r.seats > 0) ?? null;
  }

  /** A moved Doctor sits down, ready, as one a local merge moved. */
  seatHeld(room, seat, held) {
    seat.ready = true;
    seat.matched = true;
    // (fork) this Doctor already crossed servers once: a Grand Alliance holding one is only ever a target (planCross)
    seat.crossed = true;
    held.seats--;
    // (fork) a Grand Alliance's held seat of that squad (else of the other: a moved player who changed squad meanwhile)
    if (held.squads) {
      const q = seat.seat >= SQUAD_SEATS ? 1 : 0;
      if (held.squads[q] > 0) held.squads[q]--; else if (held.squads[1 - q] > 0) held.squads[1 - q]--;
    }
    if (held.seats === 0) room.reservations = room.reservations.filter((r) => r !== held);
    if (!room.reservations.length) room.reservations = null;
  }

  /** Everyone expected is here, or will not come: start when full, else the room searches on. */
  afterReservation(room) {
    if (room.reservations?.length || room.disposed || room.match) return;
    // (fork) a Grand Alliance is full at 8 (roomCap), not at 4
    if (roomSize(room) >= roomCap(room) && groupReady(room)) this.autoStart(room);
    else this.matchmaker.poke();
  }

  /** Close a reservation; its AI seats leave with it when none of its Doctors came. */
  endReservation(room, held) {
    room.reservations = room.reservations.filter((r) => r !== held);
    if (!room.reservations.length) room.reservations = null;
    if (held.seats === held.total || held.total === 0) {
      for (const id of held.bots) {
        const i = room.seats.findIndex((s) => s?.playerId === id);
        if (i >= 0) room.seats[i] = null;
      }
    }
    this.broadcastState(room);
    this.afterReservation(room);
  }

  /** Matchmaker pass: seats nobody claimed in time reopen. */
  expireReservations() {
    const now = this.now();
    for (const room of this.rooms.values()) {
      for (const held of room.reservations || []) {
        if (now < held.exp) continue;
        this.log.info(`[cross] ${room.code}: ${held.seats} held seat(s) expired`);
        held.seats = held.seats === held.total ? held.seats : 0;
        this.endReservation(room, held);
      }
    }
  }

  /** maxMatchesPerAddr for the host's network. */
  matchAllowed(room) {
    const key = this.registry.byId(room.hostId)?.limitKey || null;
    if (!key || !(this.opts.maxMatchesPerAddr > 0)) return true;
    if (this.countRooms((r) => !!r.match && r.matchKey === key) < this.opts.maxMatchesPerAddr) return true;
    this.limitWarn(`match limit (${this.opts.maxMatchesPerAddr}) reached for a searching room's host`);
    return false;
  }

  // 单人匹配 (server/soloQueue.js plans, these carry it out)

  /** queue.state for one session: `since` is server time, `aiAt` when queue.ai is accepted. */
  sendQueue(session, extra = {}) {
    const e = this.soloQueue.get(session.playerId);
    sendSession(session, e
      ? { t: 'queue.state', queued: true, difficulty: e.difficulty, since: e.since, aiAt: e.since + this.matchmaker.opts.soloAiAfterMs,
        // (fork) the versions queued for (omitted for 第二期下半 alone, so that queue.state stays as it was) and the Grand
        // Alliance opt-in and its One for All sub-opt-in (each omitted when off)
        ...(e.versions.length === 1 && e.versions[0] === DEFAULT_VERSION ? {} : { versions: [...e.versions] }), ...(e.large ? { large: true } : {}),
        ...(e.oneForAll ? { oneForAll: true } : {}),
        // (fork, 2026-11-15) each version queued at another difficulty than `difficulty` (it lacks the one picked); omitted when none
        ...(e.at ? { at: { ...e.at } } : {}) }
      : { t: 'queue.state', queued: false, ...extra });
  }

  /** Leave the queue silently (room.create / room.join / room.spectate already answer with a room). */
  unqueue(session) {
    if (this.soloQueue.remove(session.playerId)) this.sendQueue(session);
  }

  /**
   * queue.join { difficulty, versions?, large? }. (fork) `versions`: the official versions this Doctor plays (left out:
   * 第二期下半 alone, as before); one this server does not enable is refused (VERSION_UNKNOWN), and one whose data is not
   * available or that has no co-op rooms is dropped — none left is VERSION_UNSUPPORTED. (2026-11-15, the user's decision)
   * A version without the difficulty picked waits at its fallback (fallbackDifficulty, as room.create: 终极 → 绝境), each
   * version at its own (the entry's `at`, queue.state.at), so 终极 with every version ticked is 终极 for 第二期下半 and
   * 绝境 for the others. `large`: may
   * also be seated in a Grand Alliance (only while the server has them and 第二期下半 is queued for: they play it alone).
   * `oneForAll` (with `large` only): may also be seated in a One for All Grand Alliance (off by default).
   */
  queueJoin(session, { difficulty, versions: asked, large, oneForAll, mods }) {
    const cur = this.roomOf(session);
    if (cur && cur.match) return fail(ERR.ROOM_STARTED, 'leave your running match first');
    if (this.closedForMaintenance()) return fail(ERR.MAINTENANCE);
    const wanted = Array.isArray(asked) && asked.length ? [...new Set(asked)] : [DEFAULT_VERSION];
    if (wanted.some((v) => !this.versionEnabled(v))) return fail(ERR.VERSION_UNKNOWN);
    const versions = wanted.filter((v) => this.versionAvailable(v) && this.offered(v, 'coop').length);
    if (!versions.length) return fail(ERR.VERSION_UNSUPPORTED, 'none of these versions has co-op rooms');
    // (fork) the page offers the lobby version's difficulties: a version without the one picked waits at its own fallback
    /** @type {Record<string, string>} */
    const at = {};
    for (const v of versions) { const d = this.fallbackDifficulty(v, 'coop', difficulty); if (d !== difficulty) at[v] = d; }
    const opts = { versions, at: Object.keys(at).length ? at : null, large: large === true && this.largeRooms === true && versions.includes(DEFAULT_VERSION) };
    opts.oneForAll = opts.large && oneForAll === true;
    opts.mods = mods === true;   // (fork) allows rooms that search as 'modded'; left out: the original game only
    if (cur) this.removeMember(cur, session.playerId);
    const e = this.soloQueue.get(session.playerId);
    // a second click keeps the wait; another difficulty starts over; other versions or opt-in keep the wait
    if (!e || e.difficulty !== difficulty) this.soloQueue.add(session.playerId, difficulty, this.now(), opts);
    else {
      e.versions = opts.versions; e.large = opts.large; e.oneForAll = opts.oneForAll; e.mods = opts.mods;
      if (opts.at) e.at = { ...opts.at }; else delete e.at;
    }
    this.sendQueue(session);
    this.matchmaker.poke();
    return OK;
  }

  queueLeave(session) {
    this.soloQueue.remove(session.playerId);
    this.sendQueue(session);
    return OK;
  }

  /** queue.ai: after soloAiAfterMs, a co-op room of this Doctor and AI teammates, started at once. */
  queueAi(session, msg = {}) {
    const e = this.soloQueue.get(session.playerId);
    if (!e) return fail(ERR.NOT_READY, 'not queued');
    if (this.now() - e.since < this.matchmaker.opts.soloAiAfterMs) return fail(ERR.NOT_READY, 'still searching');
    if (this.roomOf(session)) return fail(ERR.ALREADY);
    // (fork) the first version queued for (the lobby's, as the page sends it)
    const v0 = e.versions[0] ?? DEFAULT_VERSION;
    const room = this.soloRoom(entryDifficulty(e, v0), [session], v0);
    if (!room) return fail(ERR.RATE, 'too many rooms');
    while (room.freeSeat() >= 0) {
      const idx = room.freeSeat();
      const used = new Set(room.seats.filter((s) => s && s.isBot).map((s) => s.name));
      let playerId;
      do playerId = 'ai_' + randomBytes(4).toString('hex'); while (room.seatOf(playerId));
      room.seats[idx] = { seat: idx, playerId, name: botNames(msg.lang).find((n) => !used.has(n)) || `AI·${idx + 1}`, isBot: true, ready: true, connected: true, left: false };
    }
    this.log.info(`[lobby] ${room.code} solo queue → AI teammates (${room.difficulty})`);
    // (fork) another version's room: the page loads its data first, so the full room searches and starts once it has
    // (waitContent; nobody can join it: no seat is free)
    if (room.needsContent) {
      room.searching = true;
      room.searchSince = this.now();
      this.broadcastState(room);
      this.sendQueue(session);
      this.matchmaker.poke();
      return OK;
    }
    const res = this.start(session); // its first room.state already says inMatch: no room screen
    this.sendQueue(session);
    return res;
  }

  /**
   * A new co-op room for queued sessions (the first hosts), seated ready and out of the queue. Sends nothing.
   * @returns {Room | null} null when no room may be made (the room limits)
   */
  soloRoom(difficulty, sessions, version = DEFAULT_VERSION) {
    const host = sessions[0];
    const key = host.limitKey || null;
    const overOwn = key && this.opts.maxRoomsPerAddr > 0 && this.countRooms((r) => r.ownerKey === key) >= this.opts.maxRoomsPerAddr;
    if (this.rooms.size >= this.opts.maxRooms || overOwn) {
      this.limitWarn(`solo queue: room limit reached for ${host.addr}`);
      return null;
    }
    const code = this.genCode();
    if (!code) return null;
    const room = new Room(code, 'coop', difficulty, this.now(), version);
    // (fork) another version's room plays its base content, which every page loads before the start (waitContent); a
    // default room stays exactly as before
    if (version !== DEFAULT_VERSION) room.content = this.baseContent(version);
    room.ownerKey = key;
    room.hostId = host.playerId;
    this.rooms.set(code, room);
    this.seatSolos(room, sessions);
    return room;
  }

  /** Seat queued sessions in `room`'s free seats, ready, and take them out of the queue. Sends nothing. */
  seatSolos(room, sessions) {
    if (sessions.length) room.wentPublic = true;   // (fork) the solo queue seats strangers (Lobby.rerollLock)
    if (sessions.length && !room.searchKind) room.searchKind = 'vanilla';   // a room the queue forms plays the original game
    // (fork) new humans take seats: the version vote is void, as on a join (header "Official versions")
    if (sessions.length && room.versionVote) this.voidVersionVote(room, 'members');
    for (const s of sessions) {
      const idx = room.freeSeat();
      room.seats[idx] = { ...this.humanSeat(idx, s, room), ready: true, matched: true }; // (fork) see mergeRooms
      this.soloQueue.remove(s.playerId);
      s.roomCode = room.code;
      s.notice = null;
      s.pendingResult = null;
    }
  }

  /** A host network already at maxMatchesPerAddr (no warning: the queue retries every tick). */
  matchLimited(key) {
    return !!key && this.opts.maxMatchesPerAddr > 0 && this.countRooms((r) => !!r.match && r.matchKey === key) >= this.opts.maxMatchesPerAddr;
  }

  /** Matchmaker pass: seat and start what planSolos finds. Each placed Doctor gets queue.state {queued: false, placed: true}. */
  placeSolos() {
    if (!this.soloQueue.size) return;
    const placeable = [];
    for (const e of this.soloQueue.list()) {
      const s = this.registry.byId(e.playerId);
      if (!s || !s.connected) { this.soloQueue.remove(e.playerId); continue; }
      if (this.roomOf(s)) { this.unqueue(s); continue; }
      placeable.push(e);
    }
    const diffs = new Set(placeable.flatMap((e) => entryVersions(e).map((v) => entryDifficulty(e, v))));
    const rooms = [...this.rooms.values()].filter((r) => r.searching && diffs.has(r.difficulty) && this.matchAllowed(r));
    for (const plan of planSolos(rooms, placeable, { now: this.now(), partialMergeAfterMs: this.matchmaker.opts.partialMergeAfterMs })) {
      const sessions = plan.entries.map((e) => this.registry.byId(e.playerId));
      let room = plan.room;
      if (!room) {
        // the host's network carries the match limit: the first queued Doctor whose network is under it
        const hostAt = sessions.findIndex((s) => !this.matchLimited(s.limitKey || null));
        if (hostAt < 0) continue;
        sessions.unshift(...sessions.splice(hostAt, 1));
        room = this.soloRoom(plan.difficulty, sessions, plan.version);
        if (!room) break;
        // (fork) another version's room waits for its pages (waitContent): searching, so each pass tries the start again
        if (room.needsContent) { room.searching = true; room.searchSince = this.now(); }
        this.log.info(`[lobby] ${room.code} formed from the solo queue (${room.difficulty}${plan.version !== DEFAULT_VERSION ? `, ${plan.version}` : ''})`);
      } else {
        this.seatSolos(room, sessions);
        this.log.info(`[lobby] ${room.code} filled from the solo queue (${sessions.length})`);
      }
      // a full room starts (its room.state goes out first, already inMatch; another version's once its pages loaded it);
      // (fork) a Grand Alliance not yet full searches on with them seated
      if (roomSize(room) >= roomCap(room)) this.autoStart(room);
      else this.broadcastState(room);
      for (const s of sessions) this.sendQueue(s, { placed: true });
    }
  }

  // ---------------------------------------------------------------------------------------------------
  // Membership helpers
  // ---------------------------------------------------------------------------------------------------

  /** The session's current room (self-heals stale `roomCode`). @returns {Room | null} */
  roomOf(session) {
    if (!session.roomCode) return null;
    const room = this.rooms.get(session.roomCode);
    const seat = room ? room.seatOf(session.playerId) : null;
    if (room && !seat && room.spectatorOf(session.playerId)) return room; // a spectator seat
    if (!room || !seat || seat.left || seat.isBot) { session.roomCode = null; return null; }
    return room;
  }

  /**
   * A human seat for `session` in `room`. The card is checked against the room's operators (header 名片干员): one the
   * room's content lacks is left off the seat, never cleared from the session.
   * @param {number} idx @param {any} session @param {Room} room
   * @returns {Seat}
   */
  humanSeat(idx, session, room) {
    const card = session.card && cardCharIds(this.dataFor(room)).has(session.card) ? session.card : null;
    return {
      seat: idx, playerId: session.playerId, name: session.name, isBot: false, ready: false, connected: session.connected, left: false,
      loadout: session.loadout || null,
      ops: session.ops || null,
      notOwned: session.notOwned || null,
      diy: session.diy || null,
      outfits: session.outfits || null,
      // 干员皮肤 (docs/SKINS.md): the appearances this player wears, keyed by operator charId (PUBLIC: the match
      // publishes them to teammates)
      skins: session.skins || null,
      // 名片干员 (room.card): the operator on this player's seat card (PUBLIC: room.state seats[].card)
      card,
      // (fork) the profile icon (PUBLIC: room.state seats[].avatar)
      avatar: this.avatarOf(session, room),
      // (fork, GitHub #118) the opted-in public name for this player's match records (never in room.state)
      publicName: session.publicName ?? null,
      // the content each was checked for (header "Gameplay plugins": filtered at the match start when it is another)
      loadoutCs: session.loadoutCs ?? null,
      notOwnedCs: session.notOwnedCs ?? null,
      diyCs: session.diyCs ?? null,
    };
  }

  /**
   * Remove a human from a room permanently (leave, grace timeout, expiry, switching rooms).
   * In LOBBY the seat is freed; during a match it is marked departed and match.onLeave is called.
   * @param {Room} room @param {string} playerId
   */
  removeMember(room, playerId) {
    const session = this.registry.byId(playerId);
    if (session && session.roomCode === room.code) session.roomCode = null;
    this.clearGrace(playerId);
    this.dropReplay(room, playerId);
    if (this.freeSpectatorSeat(room, playerId)) return;
    const seat = room.seatOf(playerId);
    if (!seat || seat.isBot || seat.left || room.disposed) return;
    if (room.match) {
      seat.left = true;
      seat.connected = false;
      seat.ready = false;
      this.callMatch(room, 'onLeave', playerId);
    } else {
      room.seats[seat.seat] = null;
      // a player seat freed: the version vote is void (header "Official versions")
      if (room.versionVote) this.voidVersionVote(room, 'members');
    }
    if (room.disposed) return; // onLeave may have ended the match and emptied the room
    if (room.hostId === playerId) this.migrateHost(room);
    if (room.activeHumans().length === 0) this.disposeRoom(room, 'empty');
    else this.broadcastState(room);
  }

  /**
   * Free a spectator seat (removeMember): the match forgets the spectator; never a host change or a disposal — a
   * spectator neither holds the host nor keeps a room alive. @returns {boolean} true when it was a spectator seat
   */
  freeSpectatorSeat(room, playerId) {
    const i = room.spectators.findIndex((s) => s.playerId === playerId);
    if (i < 0) return false;
    room.spectators.splice(i, 1);
    if (room.disposed) return true;
    this.callMatch(room, 'removeSpectator', playerId);
    this.broadcastState(room);
    return true;
  }

  /** Lowest-seat connected human becomes host (else lowest-seat human, else null). */
  migrateHost(room) {
    const humans = room.activeHumans();
    const pick = humans.find((s) => s.connected) || humans[0] || null;
    const prev = room.hostId;
    room.hostId = pick ? pick.playerId : null;
    if (pick && prev !== pick.playerId) this.log.info(`[lobby] ${room.code} host → ${pick.name}`);
    // a host change voids the version vote (header "Official versions") — defensive: while a vote is open (no match) the
    // host only changes by leaving, kick or grace timeout, whose freed seat voided it already (removeMember)
    if (room.hostId !== prev && room.versionVote) this.voidVersionVote(room, 'members');
    // a running match follows the host change: its delegated bot rehearsals fall back to the server and later ones ask
    // the new host (DESIGN §14, Match.setHost)
    if (room.match && room.hostId !== prev) this.callMatch(room, 'setHost', room.hostId);
  }

  startGrace(room, seat) {
    const playerId = seat.playerId;
    this.clearGrace(playerId);
    const t = setTimeout(() => {
      this.graceTimers.delete(playerId);
      if (room.disposed || room.match) return;
      const s = room.seatOf(playerId) || room.spectatorOf(playerId);
      if (!s || s.connected) return;
      const session = this.registry.byId(playerId);
      if (session && session.roomCode === room.code) {
        session.notice = 'timeout';
        session.pendingResult = this.replayFor(room, playerId); // still shown after room.closed on resume
      }
      this.removeMember(room, playerId);
    }, this.opts.lobbyGraceMs);
    t.unref?.();
    this.graceTimers.set(playerId, t);
  }

  clearGrace(playerId) {
    const t = this.graceTimers.get(playerId);
    if (t) { clearTimeout(t); this.graceTimers.delete(playerId); }
  }

  /**
   * Delete a room, detach its members (room.closed unless the room simply emptied) and dispose its match.
   * @param {Room} room @param {string} reason
   */
  disposeRoom(room, reason) {
    if (room.disposed) return;
    this.peerRelay.clear(room);
    room.disposed = true;
    if (room.large) this.roomListChanged();
    if (room.mode === 'coop' && (room.searching || room.large || this._publicLobbyCodes.has(room.code))) this.publicLobbiesChanged();
    if (this.rooms.get(room.code) === room) { this.trustedRuntime?.event('roomClosed',{room:room.toState(this.now())}); this.rooms.delete(room.code); }
    // an open version vote ends with the room (its timer)
    if (room.versionVote) { clearTimeout(room.versionVote.timer); room.versionVote = null; }
    const ctx = room.matchCtx;
    resetAiTakeover(room);
    room.match = null;
    room.matchCtx = null;
    room.matchKey = null;
    room.replay = null;
    for (const s of room.seats) {
      if (!s || s.isBot) continue;
      this.clearGrace(s.playerId);
      const session = this.registry.byId(s.playerId);
      if (!session || session.roomCode !== room.code) continue;
      session.roomCode = null;
      if (s.left || reason === 'empty') continue;
      if (session.connected) sendSession(session, { t: 'room.closed', reason });
      else session.notice = reason;
    }
    // spectators did not leave: they are told whatever closed the room (its last human leaving included)
    for (const s of room.spectators) {
      this.clearGrace(s.playerId);
      const session = this.registry.byId(s.playerId);
      if (!session || session.roomCode !== room.code) continue;
      session.roomCode = null;
      if (session.connected) sendSession(session, { t: 'room.closed', reason });
      else session.notice = reason;
    }
    if (ctx) this.disposeMatchCtx(ctx);
    // the room's visual set and content set are no longer held by it (server/plugins/visualSet.js, contentSets.js)
    this.releaseContent(room.content);
    this.log.info(`[lobby] ${room.code} disposed (${reason})`);
  }

  genCode(yieldingRoom = null) {
    // create() may reuse its caller's sole-human room only after validation; no membership changes here.
    const fixed = this.opts.roomCode || null;
    if (fixed) return this.rooms.has(fixed) && this.rooms.get(fixed) !== yieldingRoom ? null : fixed;
    for (let attempt = 0; attempt < 1000; attempt++) {
      // (fork) a region's keys start with its own letters (shared/regions.js): the key names the server
      const first = this.opts.codeLetters || CODE_ALPHABET;
      let code = first[randomInt(first.length)];
      for (let i = 1; i < ROOM_CODE_LEN; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
    return null;
  }

  // ---------------------------------------------------------------------------------------------------
  // Sending
  // ---------------------------------------------------------------------------------------------------

  /** Connected, non-departed human sessions of a room — its spectators included (room.state, match broadcasts). */
  *memberSessions(room) {
    for (const s of [...room.seats, ...room.spectators]) {
      if (!s || s.isBot || s.left) continue;
      const session = this.registry.byId(s.playerId);
      if (session && session.connected && session.roomCode === room.code) yield session;
    }
  }

  broadcastState(room) {
    if (room.disposed) return;
    reconcileAiTakeover(this, room);
    if (this.trustedRuntime) {
      const state = room.toState(this.now()), prev = room.trustedPrevious;
      const event = (name,extra={}) => this.trustedRuntime.event(name,{room:state,...extra});
      if (!prev) event('roomCreated');
      const before = new Set((prev?.seats || []).filter(Boolean).map(s => s.playerId));
      const after = new Set(state.seats.filter(Boolean).map(s => s.playerId));
      for (const id of after) if (!before.has(id)) event('playerJoined',{playerId:id});
      for (const id of before) if (!after.has(id)) event('playerLeft',{playerId:id});
      if (state.inMatch && !prev?.inMatch) event('matchStarted');
      room.trustedPrevious = state;
    }
    this.peerRelay.sync(room, [...this.memberSessions(room)]);
    const data = encode(room.toState(this.now()));
    // (fork) a locked Grand Alliance room: the host's copy carries the password, everyone else's not
    const own = room.large && room.locked ? encode(room.toState(this.now(), room.hostId)) : null;
    for (const session of this.memberSessions(room)) sendRaw(session.ws, own && session.playerId === room.hostId ? own : data);
    if (room.searching) this.matchmaker.poke();
    if (room.large) this.roomListChanged();
    if (room.mode === 'coop' && (room.searching || room.large || this._publicLobbyCodes.has(room.code))) this.publicLobbiesChanged();
  }

  sendState(room, session) {
    this.peerRelay.sync(room, [...this.memberSessions(room)], session);
    sendSession(session, room.toState(this.now(), session.playerId));
  }

  /** The room's delivery stream: one order shared by the WebSocket and the peer path. */
  publicStream(room) {
    let stream = this.publicDeliveries.get(room);
    if (!stream) {
      stream = { epoch: randomBytes(16).toString('hex'), seq: 0 };
      this.publicDeliveries.set(room, stream);
    }
    return stream;
  }

  /**
   * Append the room's delivery stamps to bytes a caller already produced (a lane Worker's m.public). Splicing them
   * into the finished JSON keeps the pass-through: the public view is still serialized exactly once per broadcast.
   * Bytes that are not a JSON object come back unchanged — that frame carries no cross-transport order to honour.
   * @param {string} bytes @param {string} epoch @param {number} seq
   * @returns {string}
   */
  stampPublicBytes(bytes, epoch, seq) {
    const end = bytes.lastIndexOf('}');
    if (end < 0) return bytes;
    let view;
    try { view = JSON.parse(bytes); } catch { return bytes; }
    if (!view || typeof view !== 'object' || Array.isArray(view)) return bytes;
    return `${bytes.slice(0, end)},"deliveryEpoch":${JSON.stringify(epoch)},"deliverySeq":${seq}}`;
  }

  /**
   * A public view joins the room's delivery stream: the peer route signs and forwards these stamped bytes, so a
   * delayed copy from either transport can never overwrite newer state. Inert while `SP_P2P` is not enabled, which
   * leaves the wire byte-identical with the merged state-delta transport (it owns its own per-connection baseline).
   * @param {object} room @param {object} msg @param {string | null} [encoded] bytes a caller already produced
   * @returns {{ msg: object, bytes: string }}
   */
  stampPublic(room, msg, encoded = null) {
    if (!this.peerRelay.enabled || msg?.t !== 'm.public') return { msg, bytes: encoded ?? encode(msg) };
    const stream = this.publicStream(room);
    const deliverySeq = ++stream.seq;
    const bytes = this.stampPublicBytes(encoded ?? encode(msg), stream.epoch, deliverySeq);
    return { msg: { ...msg, deliveryEpoch: stream.epoch, deliverySeq }, bytes };
  }

  /**
   * Match broadcast: encode once, send to every connected member but `except` (a playerId, or null).
   * @returns {string | null} the encoded frame
   */
  broadcastRoom(room, msg, encoded = null, except = null) {
    if (room.disposed) return null;
    let data = encoded ?? encode(msg);
    if (data == null) { this.log.error(`[lobby] ${room.code} unserializable broadcast ${msg && msg.t}`); return null; }
    const stamped = this.stampPublic(room, msg, data);
    msg = stamped.msg;
    data = stamped.bytes;
    const members = [...this.memberSessions(room)];
    // Peer delivery (server/peerRelay.js) takes the relay and its ready receivers out of the loop below: the relay
    // gets the signed frame over its own socket (never compressed into a delta — it forwards these exact bytes) and
    // each ready receiver is served by the channel, with the lobby's watchdog re-sending over WebSocket on timeout.
    const routed = this.peerRelay.enabled && msg.t === 'm.public' ? this.peerRelay.broadcast(room, members, data) : null;
    // per connection: sendSession runs the state transport, which owns each socket's delta baseline (and the
    // droppable/backpressure rules) - one shared byte string in, one frame per member out
    for (const session of members) {
      if (routed?.has(session) || session.playerId === except) continue;
      sendSession(session, msg, data);
    }
    return data;
  }

  /** Match unicast. @returns {boolean} */
  sendToPlayer(room, playerId, msg, encoded = null) {
    if (room.disposed) return false;
    const seat = room.seatOf(playerId) || room.spectatorOf(playerId);
    if (!seat || seat.isBot || seat.left) return false;
    const session = this.registry.byId(playerId);
    if (!session || session.roomCode !== room.code) return false;
    // A unicast m.public joins the room's delivery stream too (its stamps order it against peer frames).
    const stamped = this.stampPublic(room, msg, encoded ?? encode(msg));
    return sendSession(session, stamped.msg, stamped.bytes);
  }
}
