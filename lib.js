// Pure helpers (no DOM), shared by the site and the tests.

export const MAX_SONGS = 200;
const MAX_TEXT = 150;
const ID = /^[A-Za-z0-9_-]{11}$/;
const USERNAME = /^[a-z0-9][a-z0-9-]{0,38}$/;

/** Returns the 11-character video ID from a YouTube link or bare ID, else null. */
export function parseVideoId(input) {
  const text = String(input ?? '').trim();
  if (ID.test(text)) return text;
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') {
    id = url.pathname.split('/')[1];
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const [, first, second] = url.pathname.split('/');
    if (first === 'watch') id = url.searchParams.get('v');
    else if (['shorts', 'embed', 'live', 'v'].includes(first)) id = second;
  }
  return id && ID.test(id) ? id : null;
}

export const isUsername = (name) => USERNAME.test(name);

const clean = (value, fallback) =>
  (typeof value === 'string' && value.trim().slice(0, MAX_TEXT)) || fallback;

/** Playlists come from links and files anyone can write, so validate everything. */
export function normalizePlaylist(data) {
  const songs = Array.isArray(data?.songs) ? data.songs : [];
  return {
    name: clean(data?.name, 'My songs'),
    songs: songs
      .filter((song) => typeof song?.id === 'string' && ID.test(song.id))
      .slice(0, MAX_SONGS)
      .map((song) => ({ id: song.id, title: clean(song.title, `Video ${song.id}`) })),
  };
}

/** Compact, URL-safe form of a playlist for share links. */
export function encodePlaylist(playlist) {
  const { name, songs } = normalizePlaylist(playlist);
  const json = JSON.stringify([name, songs.map((s) => [s.id, s.title])]);
  const binary = Array.from(new TextEncoder().encode(json), (b) => String.fromCharCode(b)).join('');
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Reverses encodePlaylist. Returns null if the text is damaged. */
export function decodePlaylist(text) {
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const [name, songs] = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return normalizePlaylist({ name, songs: songs.map(([id, title]) => ({ id, title })) });
  } catch {
    return null;
  }
}
