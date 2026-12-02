import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SONGS, parseVideoId, parsePlaylistId, normalizePlaylist, encodePlaylist,
  decodePlaylist, normalizeState, syncActions, parseStart, formatTime,
  cleanName, notPlayingMessage, hostJumped,
} from '../lib.js';
import { cleanChat, chatAllowed, MAX_CHAT, CHAT_GAP_MS } from '../lib.js';

const ID = 'dQw4w9WgXcQ';

test('reads IDs from common YouTube link forms', () => {
  for (const link of [
    ID,
    `https://www.youtube.com/watch?v=${ID}&list=abc&t=4`,
    `https://youtu.be/${ID}?si=xyz`,
    `youtube.com/shorts/${ID}`,
    `https://music.youtube.com/watch?v=${ID}`,
    `https://m.youtube.com/live/${ID}`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
  ]) assert.equal(parseVideoId(link), ID, link);
});

test('rejects other links', () => {
  for (const link of ['', 'hello', `https://evil.com/watch?v=${ID}`,
    `https://youtube.com.evil.com/watch?v=${ID}`, 'https://youtube.com/watch?v=short',
    'https://youtube.com/@channel']) {
    assert.equal(parseVideoId(link), null, link);
  }
});

test('share links round-trip, including non-Latin titles', () => {
  const list = { name: 'സ്നേഹം 🎵', songs: [{ id: ID, title: 'गीत — "quoted" <b>' }] };
  const encoded = encodePlaylist(list);
  assert.match(encoded, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodePlaylist(encoded), list);
});

test('damaged share links return null', () => {
  for (const bad of ['', '!!!', 'abcd', encodePlaylist({ songs: [] }).slice(0, 5)]) {
    assert.equal(decodePlaylist(bad), null, bad);
  }
});

test('invalid songs are dropped and the list is capped', () => {
  const songs = [null, { id: '"><script>' }, ...Array(MAX_SONGS + 5).fill({ id: ID })];
  const result = normalizePlaylist({ name: 5, songs });
  assert.equal(result.name, 'My songs');
  assert.equal(result.songs.length, MAX_SONGS);
});

test('reads playlist IDs only from YouTube links', () => {
  const list = 'PLabcdefghij1234567890';
  assert.equal(parsePlaylistId(`https://www.youtube.com/playlist?list=${list}`), list);
  assert.equal(parsePlaylistId(`https://youtube.com/watch?v=${ID}&list=${list}`), list);
  for (const bad of ['', ID, `https://evil.com/playlist?list=${list}`,
    'https://youtube.com/playlist?list=WL', `https://youtu.be/${ID}`]) {
    assert.equal(parsePlaylistId(bad), null, bad);
  }
});

test('bad live updates are rejected', () => {
  const good = { type: 'state', videoId: ID, index: 0, position: 3.5, playing: true };
  assert.deepEqual(normalizeState(good), { videoId: ID, index: 0, position: 3.5, playing: true, ads: false });
  assert.equal(normalizeState({ ...good, ads: true }).ads, true);
  for (const change of [{ type: 'x' }, { videoId: 'nope' }, { index: 1.5 }, { position: -1 },
    { position: NaN }, { position: '3' }]) {
    assert.equal(normalizeState({ ...good, ...change }), null, JSON.stringify(change));
  }
  assert.equal(normalizeState(null), null);
});

test('listeners follow the host', () => {
  const host = { videoId: ID, position: 60, playing: true };
  const local = { videoId: ID, position: 60.4, playing: true, paused: false, buffering: false };
  const cued = { ...local, position: 0, playing: false };
  assert.deepEqual(syncActions(local, host), []);
  assert.deepEqual(syncActions({ ...local, videoId: null }, host), ['load']);
  // Ads move a listener's clock, so a difference alone is not a reason to seek.
  assert.deepEqual(syncActions({ ...local, position: 40 }, host), []);
  assert.deepEqual(syncActions({ ...local, position: 40 }, host, true), ['seek']);
  assert.deepEqual(syncActions({ ...local, playing: false, paused: true }, host), ['play']);
  // The host skipped while paused, then the new song started.
  assert.deepEqual(syncActions(cued, host), ['play']);
  assert.deepEqual(syncActions(cued, { ...host, playing: false }), []);
  assert.deepEqual(syncActions(local, { ...host, playing: false }), ['pause']);
  assert.deepEqual(syncActions({ ...local, position: 0, playing: false, buffering: true }, host), []);
  assert.deepEqual(syncActions(local, { videoId: null }), ['stop']);
});

test('a listener moves only when the host jumps', () => {
  const at = (position, playing = true) => ({ videoId: ID, position, playing });
  assert.equal(hostJumped(at(60), at(62), 2), false); // normal progress
  assert.equal(hostJumped(at(60), at(64), 2), false); // a little delay
  assert.equal(hostJumped(at(60, false), at(60), 2), false); // paused
  assert.equal(hostJumped(at(60), at(120), 2), true); // host seeked forward
  assert.equal(hostJumped(at(60), at(10), 2), true); // host seeked back
  assert.equal(hostJumped(null, at(10), 2), false); // first update
  assert.equal(hostJumped(at(60), { ...at(10), videoId: 'aaaaaaaaaaa' }, 2), false); // new song is a load
});

test('share links can open partway through a song', () => {
  const read = (text) => parseStart(new URLSearchParams(text), 3);
  assert.deepEqual(read('s=2&t=95'), { index: 2, seconds: 95 });
  for (const bad of ['', 's=1', 't=5', 's=3&t=5', 's=-1&t=5', 's=1&t=-5', 's=1&t=abc', 's=1.5&t=5']) {
    assert.equal(read(bad), null, bad);
  }
  assert.equal(formatTime(95), '1:35');
});

test('listeners are told who is not playing', () => {
  assert.equal(notPlayingMessage(' Anna '), 'Anna is not playing right now');
  for (const none of ['', '   ', undefined, null, 5, {}]) {
    assert.equal(notPlayingMessage(none), 'The host is not playing right now');
  }
  const long = cleanName('🎵'.repeat(60));
  assert.equal(Array.from(long).length, 40);
  assert.doesNotThrow(() => encodeURIComponent(long));
});

test('chat is plain text, trimmed and capped', () => {
  assert.equal(cleanChat('  hello  '), 'hello');
  assert.equal(cleanChat('a\u0007b\nc'), 'a b c');
  assert.equal(cleanChat(42), '');
  assert.equal(cleanChat('   '), '');
  assert.equal(cleanChat('x'.repeat(500)).length, MAX_CHAT);
});

test('chat is limited to one message per interval', () => {
  assert.equal(chatAllowed(0, CHAT_GAP_MS - 1), false);
  assert.equal(chatAllowed(0, CHAT_GAP_MS), true);
});
