// (fork) Live display of public joinable lobbies (#115): protocol validation, visibility filtering,
// seat/rules payload shape, throttled & deduplicated live updates, direct join, PeerLink forwarding,
// and client normalization.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Lobby } from '../server/lobby.js';
import { SessionRegistry } from '../server/net.js';
import { getData } from '../server/data.js';
import { peerPublicLobbyRow } from '../server/peerLink.js';
import { validateC2S } from '../shared/protocol.js';
import { publicLobbyRows } from '../public/js/ui/publicLobbies.js';

const VANILLA = 'a0'.repeat(32);
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

class Rec {
  constructor(opts) { this.opts = opts; }
  start() {}
  dispose() {}
  onLeave() {}
  onDisconnect() {}
}

function harness({ largeRooms = true, publicLobbyGapMs = 0, now = Date.now } = {}) {
  const registry = new SessionRegistry();
  const lobby = new Lobby({
    registry,
    log: quiet,
    MatchClass: Rec,
    content: { cs: VANILLA },
    getData,
    now,
    options: { largeRooms, roomListGapMs: 0, publicLobbyGapMs },
  });
  const frames = new Map();
  const player = (name) => {
    const s = registry.create(name);
    s.connected = true;
    s.disconnectedAt = null;
    const box = [];
    frames.set(s.playerId, box);
    s.ws = { readyState: 1, bufferedAmount: 0, send(data) { box.push(JSON.parse(data)); }, terminate() {} };
    return s;
  };
  const last = (s, t) => [...frames.get(s.playerId)].reverse().find((m) => m.t === t);
  const countType = (s, t) => frames.get(s.playerId).filter((m) => m.t === t).length;
  return { lobby, player, last, countType, frames };
}

const ok = (r) => assert.deepEqual(r, { ok: true });

test('protocol: publicLobbies.watch validation', () => {
  assert.equal(validateC2S({ t: 'publicLobbies.watch', on: true }), null);
  assert.equal(validateC2S({ t: 'publicLobbies.watch', on: false }), null);
  assert.notEqual(validateC2S({ t: 'publicLobbies.watch' }), null);
  assert.notEqual(validateC2S({ t: 'publicLobbies.watch', on: 'yes' }), null);
});

test('public lobbies visibility filtering: searching 4p co-op & unlocked Grand Alliance only', () => {
  const h = harness();
  const watcher = h.player('Watcher');

  // 1. Solo room -> hidden
  const pSolo = h.player('Solo');
  ok(h.lobby.create(pSolo, { mode: 'solo' }));

  // 2. Private 4p co-op (not searching) -> hidden
  const pPriv = h.player('Priv');
  ok(h.lobby.create(pPriv, { mode: 'coop' }));

  // 3. Searching 4p co-op -> shown
  const pPub4 = h.player('Pub4');
  ok(h.lobby.create(pPub4, { mode: 'coop' }));
  ok(h.lobby.search(pPub4, { on: true, kind: 'vanilla' }));
  const code4 = h.last(pPub4, 'room.state').code;

  // 4. Locked Grand Alliance -> hidden
  const pLargeLocked = h.player('LargeLocked');
  ok(h.lobby.create(pLargeLocked, { mode: 'coop', capacity: 8 }));

  // 5. Unlocked Grand Alliance -> shown
  const pLargeOpen = h.player('LargeOpen');
  ok(h.lobby.create(pLargeOpen, { mode: 'coop', capacity: 8 }));
  ok(h.lobby.setLock(pLargeOpen, { on: false, kind: 'vanilla' }));
  const code8 = h.last(pLargeOpen, 'room.state').code;

  ok(h.lobby.watchPublicLobbies(watcher, { on: true }));
  const list = h.last(watcher, 'publicLobbies.list');
  assert.equal(list.total, 2);
  assert.deepEqual(list.rooms.map((r) => r.code), [code4, code8]);
  h.lobby.shutdown();
});

test('public lobbies payload: seats, avatars, bots, vanilla/modded, risk & other settings counts', () => {
  const h = harness();
  const watcher = h.player('Watcher');
  const host = h.player('Host');
  host.avatar = 'char_498_inside';

  ok(h.lobby.create(host, { mode: 'coop', difficulty: 'HARD' }));
  ok(h.lobby.setRules(host, {
    rules: {
      extraDeploy: true,   // cheat -> other
      extraFunds: true,    // cheat -> other
      ccBoss: 2,           // risk -> +2
    },
  }));
  ok(h.lobby.addBot(host, {}));
  ok(h.lobby.search(host, { on: true, kind: 'modded' }));
  const code = h.last(host, 'room.state').code;

  ok(h.lobby.watchPublicLobbies(watcher, { on: true }));
  const list = h.last(watcher, 'publicLobbies.list');
  assert.equal(list.total, 1);
  const row = list.rooms[0];
  assert.equal(row.code, code);
  assert.equal(row.difficulty, 'HARD');
  assert.equal(row.capacity, 4);
  assert.equal(row.vanilla, false);
  assert.equal(row.risk > 0, true);
  assert.equal(row.other, 2);
  assert.equal(row.seats.length, 4);
  assert.deepEqual(row.seats[0], { name: 'Host', avatar: 'char_498_inside', host: true });
  assert.equal(row.seats[1].isBot, true);
  assert.equal(row.seats[2], null);
  assert.equal(row.seats[3], null);

  // Modded room with 0 rules still reports vanilla: false
  const host2 = h.player('Host2');
  ok(h.lobby.create(host2, { mode: 'coop' }));
  ok(h.lobby.search(host2, { on: true, kind: 'modded' }));
  const list2 = h.lobby.publicLobbyList();
  const row2 = list2.rooms.find((r) => r.code === h.last(host2, 'room.state').code);
  assert.equal(row2.vanilla, false);
  assert.equal(row2.risk, undefined);
  assert.equal(row2.other, undefined);
  h.lobby.shutdown();
});

test('live updates on join, search stop, match start, dispose, and unwatch', async () => {
  const h = harness();
  const watcher = h.player('Watcher');
  const host = h.player('Host');
  const joiner = h.player('Joiner');

  ok(h.lobby.watchPublicLobbies(watcher, { on: true }));
  assert.equal(h.last(watcher, 'publicLobbies.list').total, 0);

  ok(h.lobby.create(host, { mode: 'coop' }));
  ok(h.lobby.search(host, { on: true, kind: 'vanilla' }));
  const code = h.last(host, 'room.state').code;
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(h.last(watcher, 'publicLobbies.list').total, 1);

  // Direct join by code from the listed lobby
  ok(h.lobby.join(joiner, { code }));
  await new Promise((r) => setTimeout(r, 10));
  const afterJoin = h.last(watcher, 'publicLobbies.list');
  assert.equal(afterJoin.total, 1);
  assert.equal(afterJoin.rooms[0].seats.filter(Boolean).length, 2);

  // Stopping search removes 4p lobby from watchers immediately
  ok(h.lobby.search(host, { on: false }));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(h.last(watcher, 'publicLobbies.list').total, 0);

  // Starting search again restores it (once joiner is ready), then unwatch stops further pushes
  ok(h.lobby.ready(joiner, { ready: true }));
  ok(h.lobby.search(host, { on: true, kind: 'vanilla' }));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(h.last(watcher, 'publicLobbies.list').total, 1);
  const countBeforeUnwatch = h.countType(watcher, 'publicLobbies.list');
  ok(h.lobby.watchPublicLobbies(watcher, { on: false }));
  ok(h.lobby.leave(host));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(h.countType(watcher, 'publicLobbies.list'), countBeforeUnwatch);
  h.lobby.shutdown();
});

test('throttling & deduplication: identical payloads do not re-send', async () => {
  let nowMs = 1000;
  const h = harness({ publicLobbyGapMs: 50, now: () => nowMs });
  const watcher = h.player('Watcher');
  const host = h.player('Host');

  ok(h.lobby.watchPublicLobbies(watcher, { on: true }));
  const initialCount = h.countType(watcher, 'publicLobbies.list');

  ok(h.lobby.create(host, { mode: 'coop' }));
  ok(h.lobby.search(host, { on: true, kind: 'vanilla' }));
  nowMs += 60;
  await new Promise((r) => setTimeout(r, 70));
  const afterFirst = h.countType(watcher, 'publicLobbies.list');
  assert.equal(afterFirst, initialCount + 1);

  // Trigger publicLobbiesChanged manually with no actual change -> deduplicated
  h.lobby.publicLobbiesChanged();
  nowMs += 60;
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(h.countType(watcher, 'publicLobbies.list'), afterFirst);
  h.lobby.shutdown();
});

test('peerPublicLobbyRow sanitization and client publicLobbyRows normalization', () => {
  assert.equal(peerPublicLobbyRow(null, 'us'), null);
  assert.equal(peerPublicLobbyRow({ code: 'ABCD', capacity: 6, seats: [] }, 'us'), null);

  const sanitized = peerPublicLobbyRow({
    code: 'WXYZ',
    difficulty: 'NORMAL',
    capacity: 4,
    seats: [
      { name: 'Alice', avatar: 'char_002_amiya', host: true },
      { name: 'AI', isBot: true, bot: 'default' },
      { reserved: true },
      null,
    ],
    vanilla: false,
    risk: 3,
    other: 1,
    at: 12345,
  }, 'us');
  assert.equal(sanitized.region, 'us');
  assert.equal(sanitized.risk, 3);
  assert.equal(sanitized.other, 1);
  assert.deepEqual(sanitized.seats[2], { name: '', reserved: true });

  const normalized = publicLobbyRows({
    total: 5,
    rooms: [sanitized, { bad: true }],
  });
  assert.equal(normalized.total, 5);
  assert.equal(normalized.rooms.length, 1);
  assert.equal(normalized.rooms[0].code, 'WXYZ');
  assert.equal(normalized.rooms[0].vanilla, false);
});
