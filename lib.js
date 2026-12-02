// Pure helpers (no DOM), shared by the site and the tests.

export const MAX_SONGS = 200;
const MAX_TEXT = 150;
const ID = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID = /^[A-Za-z0-9_-]{10,80}$/;

function parseUrl(text) {
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    return { url, host: url.hostname.replace(/^(www|m|music)\./, '') };
  } catch {
    return null;
  }
}

const YOUTUBE_HOSTS = ['youtube.com', 'youtube-nocookie.com', 'youtu.be'];

/** Returns the playlist ID from a YouTube link that has one, else null. */
export function parsePlaylistId(input) {
  const parsed = parseUrl(String(input ?? '').trim());
  if (!parsed || !YOUTUBE_HOSTS.includes(parsed.host)) return null;
  const list = parsed.url.searchParams.get('list');
  return list && PLAYLIST_ID.test(list) ? list : null;
}

/** Returns the 11-character video ID from a YouTube link or bare ID, else null. */
export function parseVideoId(input) {
  const text = String(input ?? '').trim();
  if (ID.test(text)) return text;
  const parsed = parseUrl(text);
  if (!parsed) return null;
  const { url, host } = parsed;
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

const clean = (value, fallback) =>
  (typeof value === 'string' && value.trim().slice(0, MAX_TEXT)) || fallback;

/** Playlists come from links and live hosts anyone can write, so validate everything. */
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

// ---------- Live sessions ----------

/**
 * A host position this many seconds away from where playback should be is a seek.
 * Updates come every 2 seconds, so ordinary progress and delay stay well inside it.
 */
export const SEEK_JUMP = 3;

/**
 * True when the host has moved to a new point in the same song: it was not simply
 * playing on. `elapsed` is the seconds since the previous update.
 */
export function hostJumped(previous, host, elapsed) {
  if (!previous || previous.videoId !== host.videoId || !host.videoId) return false;
  const expected = previous.position + (previous.playing ? elapsed : 0);
  return Math.abs(host.position - expected) > SEEK_JUMP;
}

/** Validates a playback update received from a live host. Returns null if unusable. */
export function normalizeState(data) {
  if (data?.type !== 'state') return null;
  const { videoId, index, position, playing, ads } = data;
  // `ads` is set by the host while an advertisement is playing. Listeners then see a note instead of the song.
  if (videoId === null) return { videoId: null, index: -1, position: 0, playing: false, ads: false };
  if (typeof videoId !== 'string' || !ID.test(videoId)) return null;
  if (!Number.isInteger(index) || !Number.isFinite(position) || position < 0) return null;
  return { videoId, index, position, playing: playing === true, ads: ads === true };
}

/**
 * What a listener should do to match the host.
 * `local` is { videoId, position, playing, paused, buffering }. A player that is
 * none of the last three is stopped: only cued, not started, or ended.
 * Listeners only move to a new point when the host jumped (`seek`). They do not
 * correct small differences, because an ad on either side moves the clock without
 * the song moving.
 */
export function syncActions(local, host, jumped = false) {
  if (!host.videoId) return local.videoId ? ['stop'] : [];
  if (local.videoId !== host.videoId) return ['load'];
  // Seeking while buffering would restart the buffering, over and over.
  if (local.buffering) return host.playing ? [] : ['pause'];
  const actions = [];
  // A stopped player is started first; the next update then moves it to the host's point.
  const started = local.playing || local.paused;
  if (jumped && started) actions.push('seek');
  if (host.playing && !local.playing) actions.push('play');
  if (!host.playing && local.playing) actions.push('pause');
  return actions;
}

// ---------- Share links that open partway through ----------

/** Reads the song number and time from a share link. Returns null if absent or invalid. */
export function parseStart(params, songCount) {
  const song = params.get('s');
  const time = params.get('t');
  if (!/^\d{1,3}$/.test(song ?? '') || !/^\d{1,6}$/.test(time ?? '')) return null;
  const index = Number(song);
  return index < songCount ? { index, seconds: Number(time) } : null;
}

export const formatTime = (seconds) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

// ---------- Host name ----------

const MAX_NAME = 40;

/** Tidies a host's name, which listeners receive from links and live messages. */
export const cleanName = (value) =>
  // Cut by whole characters, so that an emoji is never split in half.
  (typeof value === 'string' ? Array.from(value.trim()).slice(0, MAX_NAME).join('').trim() : '');

export const notPlayingMessage = (name) => `${cleanName(name) || 'The host'} is not playing right now`;

// ---------- Chat (live sessions) ----------

export const MAX_CHAT = 200;
export const CHAT_GAP_MS = 2000; // one message per listener at this interval

/** Plain text only: control characters removed, trimmed and cut to MAX_CHAT characters. */
export const cleanChat = (value) =>
  (typeof value === 'string'
    ? Array.from(value.replace(/\p{Cc}/gu, ' ').trim()).slice(0, MAX_CHAT).join('').trim()
    : '');

/** True when enough time has passed since this sender's last accepted message. */
export const chatAllowed = (lastAt, now) => now - lastAt >= CHAT_GAP_MS;
