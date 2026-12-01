import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  MAX_SONGS, parseVideoId, parsePlaylistId, isUsername, normalizePlaylist, encodePlaylist,
  decodePlaylist, normalizeState, syncActions, parseStart, formatTime,
} from '../lib.js';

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

test('page names cannot escape the users folder', () => {
  assert.ok(isUsername('anna-2'));
  for (const bad of ['', '../x', 'a/b', '-a', 'A', 'a.json']) assert.ok(!isUsername(bad), bad);
});

test('every published page is valid', () => {
  const folder = new URL('../users/', import.meta.url);
  for (const file of readdirSync(folder).filter((f) => f.endsWith('.json'))) {
    assert.ok(isUsername(file.slice(0, -5)), `bad file name: ${file}`);
    const data = JSON.parse(readFileSync(new URL(file, folder)));
    assert.deepEqual(normalizePlaylist(data), data, `invalid content: ${file}`);
  }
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
  assert.deepEqual(normalizeState(good), { videoId: ID, index: 0, position: 3.5, playing: true });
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
  assert.deepEqual(syncActions({ ...local, position: 40 }, host), ['seek']);
  assert.deepEqual(syncActions({ ...local, playing: false, paused: true }, host), ['play']);
  // The host skipped while paused, then the new song started.
  assert.deepEqual(syncActions(cued, host), ['play']);
  assert.deepEqual(syncActions(cued, { ...host, playing: false }), []);
  assert.deepEqual(syncActions(local, { ...host, playing: false }), ['pause']);
  assert.deepEqual(syncActions({ ...local, position: 0, playing: false, buffering: true }, host), []);
  assert.deepEqual(syncActions(local, { videoId: null }), ['stop']);
});

test('share links can open partway through a song', () => {
  const read = (text) => parseStart(new URLSearchParams(text), 3);
  assert.deepEqual(read('s=2&t=95'), { index: 2, seconds: 95 });
  for (const bad of ['', 's=1', 't=5', 's=3&t=5', 's=-1&t=5', 's=1&t=-5', 's=1&t=abc', 's=1.5&t=5']) {
    assert.equal(read(bad), null, bad);
  }
  assert.equal(formatTime(95), '1:35');
});
