// (fork) The Steam Knight's leap sounds (dev sandbox slice): each HeroBomb[first_state] sub-ability plays its own
// official file on its own bank's rules (audio.js playSteamKnight), since the manifest has no pool for those banks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { AudioManager } from '../../public/js/audio.js';

const AUDIO_DATA = '.cache/gamedata/excel/audio_data.json';

/** Every _playBank call of one playSteamKnight(kind). */
function plays(kind) {
  const a = new AudioManager({ getManifest: () => ({ audio: { sfx: {} } }) });
  const calls = [];
  a._playBank = (url, pool, volume, group) => calls.push({ url, pool, volume, group });
  a.playSteamKnight(kind);
  return calls;
}

const KINDS = { takeoff: ['ON_ABILITY_START', 1], mark: ['ON_ABILITY_HIT', 2], lockOn: ['ON_ABILITY_START', 3], fall: ['ON_ABILITY_HIT', 4] };

test('each leap part plays its HeroBomb[first_state] bank\'s file, at most 2 at once, the oldest giving way, pitch 0.8-1.2', () => {
  for (const [kind, [on, n]] of Object.entries(KINDS)) {
    const [p, ...more] = plays(kind);
    assert.equal(more.length, 0, kind);
    assert.equal(p.pool, `battle.${on}.HeroBomb[first_state].${n}`, kind);
    assert.equal(p.group.group, 'Battle_BE_NAtk', kind);
    assert.equal(p.group.maxSoundAllowed, 2, kind);
    assert.equal(p.group.popOldest, true, kind);
    const sounds = Object.entries(p.group.sounds);
    assert.equal(sounds.length, 1, kind);
    assert.ok(p.url.endsWith(sounds[0][0]), `${kind}: the bank's rules are keyed by the played file (${sounds[0][0]})`);
    assert.deepEqual([sounds[0][1].minPitch, sounds[0][1].maxPitch], [0.8, 1.2], kind);
  }
  // the mark sting's bank plays at volume 2, the others at 1
  assert.equal(plays('mark')[0].volume, 2 * plays('takeoff')[0].volume);
  assert.equal(plays('lockOn')[0].volume, plays('takeoff')[0].volume);
});

test('the rules match the official banks (audio_data soundFXBanks)', { skip: !existsSync(AUDIO_DATA) && 'no local audio_data' }, () => {
  const banks = JSON.parse(readFileSync(AUDIO_DATA, 'utf8')).soundFXBanks;
  for (const kind of Object.keys(KINDS)) {
    const [p] = plays(kind);
    const b = banks.find((x) => x.name === p.pool);
    assert.ok(b, p.pool);
    assert.equal(b.sounds.length, 1, p.pool);
    const file = b.sounds[0].asset.split('/').pop();
    assert.ok(p.url.endsWith(`/${file}.mp3`), `${p.pool}: ${p.url} is ${file}`);
    assert.equal(b.maxSoundAllowed, p.group.maxSoundAllowed, p.pool);
    assert.equal(b.popOldest, p.group.popOldest, p.pool);
    assert.equal(b.customMixerGroup, p.group.group, p.pool);
    const s = Object.values(p.group.sounds)[0];
    assert.deepEqual([b.sounds[0].minPitch, b.sounds[0].maxPitch], [s.minPitch, s.maxPitch], p.pool);
    assert.equal(b.sounds[0].minVolume, p.volume / plays('takeoff')[0].volume, `${p.pool}: volume`);
  }
});
