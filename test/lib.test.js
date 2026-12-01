import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  MAX_SONGS, parseVideoId, isUsername, normalizePlaylist, encodePlaylist, decodePlaylist,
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
