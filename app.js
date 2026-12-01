import {
  MAX_SONGS, parseVideoId, isUsername, normalizePlaylist, encodePlaylist, decodePlaylist,
} from './lib.js';

const DRAFT_KEY = 'snehro.playlist';
const $ = (id) => document.getElementById(id);

let playlist = normalizePlaylist(null);
let editing = true;
let current = -1;
let player = null;
let playerReady = null;
let failures = 0;

// ---------- Draft storage (the owner's browser only) ----------

function loadDraft() {
  try {
    return normalizePlaylist(JSON.parse(localStorage.getItem(DRAFT_KEY)));
  } catch {
    return normalizePlaylist(null);
  }
}

function saveDraft() {
  if (!editing) return;
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(playlist));
  } catch {
    status('This browser is blocking storage, so your list will be lost when you close the page.');
  }
}

// ---------- UI ----------

function status(message) {
  $('status').textContent = message;
}

function button(label, title, onClick) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  el.title = title;
  el.setAttribute('aria-label', title);
  el.addEventListener('click', onClick);
  return el;
}

function render() {
  $('heading').textContent = editing ? 'My page' : playlist.name;
  document.title = `${editing ? 'My page' : playlist.name} · Snehro`;
  const list = $('songs');
  list.replaceChildren();
  playlist.songs.forEach((song, i) => {
    const item = document.createElement('li');
    if (i === current) item.className = 'playing';

    const play = button('', `Play ${song.title}`, () => playAt(i));
    play.className = 'song';
    const thumb = document.createElement('img');
    thumb.src = `https://i.ytimg.com/vi/${song.id}/default.jpg`;
    thumb.alt = '';
    thumb.loading = 'lazy';
    const title = document.createElement('span');
    title.textContent = song.title;
    play.append(thumb, title);
    item.append(play);

    if (editing) {
      const up = button('↑', `Move ${song.title} up`, () => move(i, -1));
      const down = button('↓', `Move ${song.title} down`, () => move(i, 1));
      up.disabled = i === 0;
      down.disabled = i === playlist.songs.length - 1;
      item.append(
        up,
        down,
        button('✎', `Rename ${song.title}`, () => rename(i)),
        button('✕', `Remove ${song.title}`, () => remove(i)),
      );
    }
    list.append(item);
  });
  $('empty').hidden = playlist.songs.length > 0;
  $('controls').hidden = playlist.songs.length === 0;
}

function changed() {
  saveDraft();
  $('share-link').hidden = true;
  render();
}

function move(i, step) {
  const { songs } = playlist;
  const playing = songs[current];
  [songs[i], songs[i + step]] = [songs[i + step], songs[i]];
  current = songs.indexOf(playing);
  changed();
}

function rename(i) {
  const title = window.prompt('Song title', playlist.songs[i].title)?.trim();
  if (!title) return;
  playlist.songs[i].title = title.slice(0, 150);
  changed();
}

function remove(i) {
  playlist.songs.splice(i, 1);
  if (i === current) {
    current = -1;
    player?.stopVideo?.();
    $('player-box').hidden = true;
  } else if (i < current) {
    current -= 1;
  }
  changed();
}

async function fetchTitle(id) {
  try {
    const watch = encodeURIComponent(`https://www.youtube.com/watch?v=${id}`);
    const response = await fetch(`https://www.youtube.com/oembed?url=${watch}&format=json`);
    if (!response.ok) return null;
    return (await response.json()).title;
  } catch {
    return null;
  }
}

async function addSong(event) {
  event.preventDefault();
  const id = parseVideoId($('url').value);
  if (!id) return status('That does not look like a YouTube video link.');
  if (playlist.songs.length >= MAX_SONGS) return status(`A list can hold ${MAX_SONGS} songs.`);
  const typed = $('title').value.trim();
  $('add-form').reset();
  status('Adding…');
  const title = typed || (await fetchTitle(id));
  if (playlist.songs.length >= MAX_SONGS) return status(`A list can hold ${MAX_SONGS} songs.`);
  playlist.songs.push({ id, title: (title || `Video ${id}`).slice(0, 150) });
  changed();
  status(title ? `Added “${title}”.` : 'Added. The title could not be loaded; use ✎ to name it.');
}

// ---------- Player (YouTube IFrame API) ----------

function loadPlayer() {
  playerReady ??= new Promise((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => {
      player = new window.YT.Player('player', {
        width: '100%',
        height: '100%',
        playerVars: { playsinline: 1, rel: 0 },
        events: {
          onReady: () => resolve(player),
          onStateChange: ({ data }) => {
            if (data === window.YT.PlayerState.PLAYING) failures = 0;
            if (data === window.YT.PlayerState.ENDED) next(1);
          },
          // Removed videos, or ones whose owner disabled embedding.
          onError: () => {
            failures += 1;
            const name = playlist.songs[current]?.title ?? 'That video';
            status(`“${name}” can't be played here.`);
            if (failures < playlist.songs.length) next(1);
          },
        },
      });
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => {
      playerReady = null;
      script.remove();
      reject(new Error('YouTube unavailable'));
    };
    document.head.append(script);
  });
  return playerReady;
}

async function playAt(i) {
  const song = playlist.songs[i];
  if (!song) return;
  current = i;
  status('');
  $('player-box').hidden = false;
  render();
  try {
    await loadPlayer();
  } catch {
    return status('Could not reach YouTube. Check your connection or content blocker.');
  }
  // The selection may have changed while the player was loading.
  if (playlist.songs[current] === song) player.loadVideoById(song.id);
}

function next(step) {
  const count = playlist.songs.length;
  if (!count) return;
  if ($('shuffle').checked && count > 1) {
    // Any song if nothing is selected, otherwise any song except the current one.
    let pick = Math.floor(Math.random() * (current < 0 ? count : count - 1));
    if (current >= 0 && pick >= current) pick += 1;
    return playAt(pick);
  }
  playAt(current < 0 ? 0 : (current + step + count) % count);
}

// ---------- Sharing ----------

const pageUrl = () => `${location.origin}${location.pathname}`;

async function copyShareLink() {
  if (!playlist.songs.length) return status('Add a song first.');
  const link = `${pageUrl()}#p=${encodePlaylist(playlist)}`;
  $('share-link').value = link;
  $('share-link').hidden = false;
  try {
    await navigator.clipboard.writeText(link);
    status('Link copied. Anyone who opens it can play your songs.');
  } catch {
    $('share-link').select();
    status('Copy the link below.');
  }
}

function downloadPageFile() {
  if (!playlist.songs.length) return status('Add a song first.');
  const username = $('username').value.trim().toLowerCase();
  if (!isUsername(username)) {
    return status('Page name: use letters, numbers and hyphens, starting with a letter or number.');
  }
  const blob = new Blob([`${JSON.stringify(playlist, null, 2)}\n`], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${username}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
  status(`Put ${username}.json in the users folder of the repository. Your page will be ${pageUrl()}?u=${username}`);
}

// ---------- Which page are we showing? ----------

async function loadUserPage(username) {
  if (!isUsername(username)) return null;
  try {
    // no-cache: show the owner's latest songs after they republish.
    const response = await fetch(`users/${username}.json`, { cache: 'no-cache' });
    return response.ok ? normalizePlaylist(await response.json()) : null;
  } catch {
    return null;
  }
}

async function start() {
  const username = new URLSearchParams(location.search).get('u');
  const shared = new URLSearchParams(location.hash.slice(1)).get('p');
  editing = username === null && shared === null;

  if (editing) {
    playlist = loadDraft();
    $('name').value = playlist.name;
  } else {
    const loaded = shared !== null
      ? decodePlaylist(shared)
      : await loadUserPage(username.toLowerCase());
    playlist = loaded ?? { name: 'Page not found', songs: [] };
    if (!loaded) {
      status(shared !== null ? 'This share link is damaged or incomplete.' : 'No page has that name.');
    }
    $('empty').textContent = 'No songs here.';
  }

  $('editor').hidden = !editing;
  $('publish').hidden = !editing;
  $('home').hidden = editing;
  render();
}

$('add-form').addEventListener('submit', addSong);
$('name').addEventListener('input', () => {
  playlist.name = $('name').value.slice(0, 150) || 'My songs';
  saveDraft();
  $('share-link').hidden = true;
});
$('play-all').addEventListener('click', () => {
  current = -1;
  next(1);
});
$('previous').addEventListener('click', () => next(-1));
$('next').addEventListener('click', () => next(1));
$('share').addEventListener('click', copyShareLink);
$('download').addEventListener('click', downloadPageFile);
// Opening a share link from the same tab only changes the hash.
window.addEventListener('hashchange', () => location.reload());

start();
