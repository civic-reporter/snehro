import {
  MAX_SONGS, parseVideoId, parsePlaylistId, normalizePlaylist,
  decodePlaylist, normalizeState, syncActions, hostJumped, parseStart, formatTime,
  cleanName, cleanChat, CHAT_GAP_MS, notPlayingMessage,
} from './lib.js?v=6';
import { isSessionId, hostSession, joinSession } from './live.js?v=6';

const DRAFT_KEY = 'snehro.playlist';
const NAME_KEY = 'snehro.name';
const LISTENER_NAME_KEY = 'snehro.listenerName';
const ALERTS_KEY = 'snehro.alerts';
// A live host sends an update every 2 seconds.
const FRESH_MS = 4000; // older updates no longer say where the host is
const SILENT_MS = 10000; // this long without one means the connection is dead
const $ = (id) => document.getElementById(id);
const THEME_KEY = 'snehro.theme';

// Light or dark. With no saved choice, the page follows the system setting.
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const dark = theme === 'dark' || (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  $('theme-icon').setAttribute('href', dark ? '#i-sun' : '#i-moon');
  $('theme').setAttribute('aria-pressed', String(dark));
  document.querySelector('meta[name="theme-color"]').content = dark ? '#0a0b10' : '#f4f5f9';
}
let savedTheme = null;
try { savedTheme = localStorage.getItem(THEME_KEY); } catch { /* private window: no saved choice */ }
applyTheme(savedTheme === 'light' || savedTheme === 'dark' ? savedTheme : 'system');
$('theme').addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme === 'dark'
    || (document.documentElement.dataset.theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  const next = dark ? 'light' : 'dark';
  try { localStorage.setItem(THEME_KEY, next); } catch { /* the choice lasts only this page */ }
  applyTheme(next);
});

// Why a listener was turned away, in words they can read.
const DECLINED = {
  refused: 'The host did not let you in.',
  full: 'The session is full right now.',
  timeout: 'The host did not answer in time. Try again later.',
};

let playlist = normalizePlaylist(null);
let editing = true;
let current = -1;
let startAt = null; // where a share link asks playback to begin
let player = null;
let playerReady = null;
let failures = 0;
let apiReady = null;
let pendingPlaylist = null;

// Live sessions: at most one of these is set.
let hosting = null;
let following = null;
let sessionId = null; // set when this page was opened from a live link
let hostState = null;
let lastStateAt = 0; // when the last host update arrived
let seekPending = false; // the host jumped; listeners move once they can
let songChanged = false; // the host started a new song while this listener was connected
let hostName = ''; // yours when hosting, the host's when listening
let adsPlaying = false; // the host has marked that an advertisement is playing
let hostGone = false; // the session ended or could not be reached
let lastHeard = 0; // when a connected listener last got an update
let heartbeat = null;
let alerts = false; // the host wants to hear about join requests and chat while the page is hidden
let unread = 0; // alerts shown since the page was last visible
let knownPending = new Set(); // tokens of join requests already announced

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

/** Clears the owner's list and reloads, for a completely new screen. Your name is kept. */
function startFresh() {
  const warning = hosting ? ' Your live session will end, and listeners will need a new link.' : '';
  if (!window.confirm(`Start fresh? This removes all songs and the list name from this browser. It cannot be undone.${warning}`)) return;
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    // Storage is blocked, so nothing was saved: reloading is enough.
  }
  const wasHosting = Boolean(hosting);
  if (wasHosting) stopHosting();
  history.scrollRestoration = 'manual'; // open the new screen at the top
  window.scrollTo(0, 0);
  // Leave time for listeners to be told that the session ended.
  setTimeout(() => location.replace(pageUrl()), wasHosting ? 500 : 0);
}

// ---------- UI ----------

function status(message) {
  $('status').textContent = message;
}

const PANELS = ['editor', 'together'];

/** Opens one panel under the tab buttons (or closes them all). */
function setPanel(name, open) {
  for (const key of PANELS) {
    const isOpen = open && key === name;
    $(key).classList.toggle('open', isOpen);
    $(`tab-${key}`).setAttribute('aria-expanded', String(isOpen));
  }
}

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.classList.add('icon');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

function button(iconName, title, onClick) {
  const el = document.createElement('button');
  el.type = 'button';
  if (iconName) {
    el.className = 'tool';
    el.append(icon(iconName));
  }
  el.title = title;
  el.setAttribute('aria-label', title);
  el.addEventListener('click', onClick);
  return el;
}

/** Keeps the poster, "now playing" text and view buttons in step with the selection. */
function renderStage() {
  const song = playlist.songs[current];
  const cover = song ?? playlist.songs[startAt?.index ?? 0];
  const image = $('poster-image');
  image.hidden = !cover;
  if (cover) image.src = `https://i.ytimg.com/vi/${cover.id}/hqdefault.jpg`;
  $('poster').disabled = !cover;
  $('poster').hidden = Boolean(song);
  $('player-box').hidden = !song;
  $('view-modes').hidden = !song;
  $('now-label').textContent = song ? `Track ${current + 1} of ${playlist.songs.length}` : 'Ready';
  $('now-title').textContent = song?.title ?? (cover ? 'Press play to start' : 'Nothing to play yet');
  if (following && hostState?.ads) $('now-title').textContent = 'Ads playing on host';
  if (!song && cover && startAt) {
    $('now-title').textContent = `Press play to start “${cover.title}” at ${formatTime(startAt.seconds)}`;
  }
  for (const id of ['previous', 'toggle-play', 'next', 'shuffle']) $(id).disabled = !cover;

  // Listeners: say so when the connected host is silent, or has gone.
  const idle = Boolean(sessionId)
    && (following ? Boolean(hostState) && !(hostState.videoId && hostState.playing) : hostGone);
  $('idle').hidden = !idle;
  if (idle) {
    $('now-label').textContent = following ? 'Live' : 'Offline';
    $('now-title').textContent = notPlayingMessage(hostName);
  }
  $('idle-text').textContent = notPlayingMessage(hostName);
}

function setPlaying(playing) {
  document.body.classList.toggle('is-playing', playing);
  $('play-icon').setAttribute('href', playing ? '#i-pause' : '#i-play');
  const label = playing ? 'Pause' : 'Play';
  $('toggle-play').title = label;
  $('toggle-play').setAttribute('aria-label', label);
}

// ---------- View sizes ----------

/** Docks the video in a corner so it stays in view while you scroll. */
function setMini(on) {
  $('player-box').classList.toggle('mini', on);
  document.body.classList.toggle('docked', on);
  $('mini').setAttribute('aria-pressed', String(on));
  $('restore').hidden = !on;
  $('docked-note').hidden = !on;
}

function goFullScreen() {
  const frame = player?.getIframe?.();
  if (!frame?.requestFullscreen) {
    return status('Use the full screen button inside the video.');
  }
  frame.requestFullscreen().catch(() => status('Use the full screen button inside the video.'));
}

function togglePlay() {
  if (following) return;
  if (current < 0) return next(1);
  // The player may still be loading, or may have failed to load; try the song again.
  if (!player?.getPlayerState) return playAt(current);
  const state = player.getPlayerState();
  const { PLAYING, BUFFERING } = window.YT.PlayerState;
  if (state === PLAYING || state === BUFFERING) player.pauseVideo();
  else player.playVideo();
}

function render() {
  $('eyebrow').textContent = sessionId ? 'Live session' : editing ? 'You and me, listening together' : 'Shared playlist';
  const total = playlist.songs.length;
  $('count').textContent = `${total} ${total === 1 ? 'song' : 'songs'}`;
  $('heading').textContent = editing ? 'Our music' : playlist.name;
  updateTitle();
  const list = $('songs');
  list.replaceChildren();
  playlist.songs.forEach((song, i) => {
    const item = document.createElement('li');
    if (i === current) item.className = 'playing';

    const play = button(null, `Play ${song.title}`, () => playAt(i));
    play.className = 'song';
    const frame = document.createElement('span');
    frame.className = 'thumb';
    const thumb = document.createElement('img');
    thumb.src = `https://i.ytimg.com/vi/${song.id}/default.jpg`;
    thumb.alt = '';
    thumb.loading = 'lazy';
    const bars = document.createElement('span');
    bars.className = 'bars';
    bars.append(...[0, 1, 2].map(() => document.createElement('i')));
    frame.append(thumb, bars);
    const title = document.createElement('span');
    title.className = 'song-title';
    title.textContent = song.title;
    play.append(frame, title);
    item.append(play);

    if (editing) {
      const up = button('up', `Move ${song.title} up`, () => move(i, -1));
      const down = button('down', `Move ${song.title} down`, () => move(i, 1));
      up.disabled = i === 0;
      down.disabled = i === playlist.songs.length - 1;
      const tools = document.createElement('div');
      tools.className = 'tools';
      tools.append(
        up,
        down,
        button('edit', `Rename ${song.title}`, () => rename(i)),
        button('remove', `Remove ${song.title}`, () => remove(i)),
      );
      item.append(tools);
    }
    list.append(item);
  });
  $('empty').hidden = total > 0;
  renderStage();
}

function changed() {
  saveDraft();
  render();
  hosting?.send(listMessage());
  broadcast();
}

function stopPlayback() {
  current = -1;
  player?.stopVideo?.();
  setPlaying(false);
  setMini(false);
}

/** Moves on after a song. A live session stops after the last one instead of repeating. */
function advance() {
  if (hosting && !$('shuffle').checked && current === playlist.songs.length - 1) {
    stopPlayback();
    render();
    broadcast();
    status('You reached the end of your list. Add a song and it will start playing.');
  } else {
    next(1);
  }
}

/** While live with nothing selected, a newly added song starts straight away. */
function playIfLiveAndIdle(index) {
  if (hosting && current < 0) playAt(index);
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
  const wasCurrent = i === current;
  if (i < current) current -= 1;
  if (wasCurrent) stopPlayback();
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
  const link = $('url').value;
  const id = parseVideoId(link);
  const listId = parsePlaylistId(link);
  if (!id && !listId) return status('That does not look like a YouTube video or playlist link.');
  $('add-playlist').hidden = true;
  $('add-form').reset();
  if (!id) return importPlaylist(listId);

  if (playlist.songs.length >= MAX_SONGS) return status(`A list can hold ${MAX_SONGS} songs.`);
  status('Adding…');
  const title = await fetchTitle(id);
  if (playlist.songs.length >= MAX_SONGS) return status(`A list can hold ${MAX_SONGS} songs.`);
  playlist.songs.push({ id, title: (title || `Video ${id}`).slice(0, 150) });
  changed();
  status(title ? `Added “${title}”.` : 'Added. The title could not be loaded; use the pencil button to name it.');
  // A video opened from inside a playlist: add just the video unless asked for more.
  pendingPlaylist = listId;
  $('add-playlist').hidden = !listId;
  playIfLiveAndIdle(playlist.songs.length - 1);
}

/** Reads a playlist's video IDs with a temporary off-screen player (no API key needed). */
async function readPlaylist(listId) {
  await loadApi();
  const holder = document.createElement('div');
  holder.className = 'offscreen';
  const target = document.createElement('div');
  holder.append(target);
  document.body.append(holder);
  let reader;
  try {
    return await new Promise((resolve) => {
      let poll;
      const finish = (ids) => {
        clearInterval(poll);
        clearTimeout(timer);
        resolve(ids);
      };
      const timer = setTimeout(() => finish([]), 15000);
      reader = new window.YT.Player(target, {
        width: 200,
        height: 200,
        events: {
          onReady: () => {
            reader.cuePlaylist({ listType: 'playlist', list: listId });
            poll = setInterval(() => {
              const ids = reader.getPlaylist();
              if (ids?.length) finish(ids);
            }, 300);
          },
        },
      });
    });
  } finally {
    reader?.destroy();
    holder.remove();
  }
}

async function importPlaylist(listId) {
  status('Reading the playlist…');
  let ids;
  try {
    ids = await readPlaylist(listId);
  } catch {
    return status('Could not reach YouTube. Check your connection or content blocker.');
  }
  if (!ids.length) {
    return status('That playlist could not be read. It must be public or unlisted and allow playing on other sites.');
  }
  const have = new Set(playlist.songs.map((song) => song.id));
  const fresh = [...new Set(ids)].filter((id) => !have.has(id));
  const wanted = fresh.slice(0, MAX_SONGS - playlist.songs.length);
  const songs = [];
  // A few at a time, to go easy on YouTube.
  for (let i = 0; i < wanted.length; i += 6) {
    status(`Adding songs… ${i} of ${wanted.length}`);
    const batch = wanted.slice(i, i + 6);
    const titles = await Promise.all(batch.map(fetchTitle));
    batch.forEach((id, j) => songs.push({ id, title: (titles[j] || `Video ${id}`).slice(0, 150) }));
  }
  // The list may have grown while titles were loading.
  const added = songs.slice(0, MAX_SONGS - playlist.songs.length);
  const firstNew = playlist.songs.length;
  playlist.songs.push(...added);
  changed();
  if (added.length) playIfLiveAndIdle(firstNew);
  if (!fresh.length) return status('Those songs are already in your list.');
  const left = fresh.length - added.length;
  status(`Added ${added.length} ${added.length === 1 ? 'song' : 'songs'} from the playlist.${
    left ? ` ${left} did not fit: a list can hold ${MAX_SONGS}.` : ''}`);
}

// ---------- Player (YouTube IFrame API) ----------

function loadApi() {
  apiReady ??= new Promise((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => resolve();
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => {
      apiReady = null;
      script.remove();
      reject(new Error('YouTube unavailable'));
    };
    document.head.append(script);
  });
  return apiReady;
}

async function loadPlayer() {
  await loadApi();
  playerReady ??= new Promise((resolve) => {
    player = new window.YT.Player('player', {
      width: '100%',
      height: '100%',
      playerVars: { playsinline: 1, rel: 0 },
      events: {
        onReady: () => resolve(player),
        onStateChange: ({ data }) => {
          setPlaying(data === window.YT.PlayerState.PLAYING);
          if (data === window.YT.PlayerState.PLAYING) failures = 0;
          // A listener waits for the host to choose the next song.
          if (data === window.YT.PlayerState.ENDED && !following) advance();
          broadcast();
        },
        // Removed videos, or ones whose owner disabled embedding.
        onError: () => {
          failures += 1;
          const name = playlist.songs[current]?.title ?? 'That video';
          status(`“${name}” can't be played here.`);
          if (!following && failures < playlist.songs.length) advance();
        },
      },
    });
  });
  return playerReady;
}

async function playAt(i) {
  const song = playlist.songs[i];
  if (!song || following) return;
  // Used once: afterwards songs start from the beginning as usual.
  const startSeconds = startAt?.index === i ? startAt.seconds : 0;
  startAt = null;
  current = i;
  status('');
  render();
  broadcast();
  try {
    await loadPlayer();
  } catch {
    return status('Could not reach YouTube. Check your connection or content blocker.');
  }
  // The selection may have changed while the player was loading.
  if (playlist.songs[current] === song) player.loadVideoById({ videoId: song.id, startSeconds });
}

function next(step) {
  const count = playlist.songs.length;
  if (!count) return;
  if (current < 0 && startAt) return playAt(startAt.index);
  if ($('shuffle').checked && count > 1) {
    // Any song if nothing is selected, otherwise any song except the current one.
    let pick = Math.floor(Math.random() * (current < 0 ? count : count - 1));
    if (current >= 0 && pick >= current) pick += 1;
    return playAt(pick);
  }
  playAt(current < 0 ? 0 : (current + step + count) % count);
}

// ---------- Live sessions ----------

const pageUrl = () => `${location.origin}${location.pathname}`;

const listMessage = () => ({ type: 'list', playlist, host: hostName });

function stateMessage() {
  const song = playlist.songs[current];
  const state = player?.getPlayerState?.();
  const PLAYER = window.YT?.PlayerState;
  return {
    type: 'state',
    videoId: song?.id ?? null,
    index: song ? current : -1,
    // Until the new video has loaded, the player still reports the old one's time.
    position: song && player?.getVideoData?.()?.video_id === song.id ? player.getCurrentTime() : 0,
    playing: Boolean(PLAYER) && (state === PLAYER.PLAYING || state === PLAYER.BUFFERING),
    ads: adsPlaying,
  };
}

// The name goes in the link so it can be shown even when you are offline.
const liveLink = () =>
  `${pageUrl()}#live=${hosting.id}${hostName ? `&n=${encodeURIComponent(hostName)}` : ''}`;

function broadcast() {
  hosting?.send(stateMessage());
}

function showLive({ on, heading, info, action }) {
  $('together').hidden = false;
  $('tab-together').hidden = false;
  $('tab-together').classList.toggle('on', on);
  $('together').classList.toggle('on', on);
  // Open the panel when a session is running or a listener has a link to join.
  if (on || sessionId) setPanel('together', true);
  $('live-heading').textContent = heading;
  $('live-info').textContent = info;
  $('live-button').textContent = action;
  $('copy-live').hidden = true; // only a host with a running session has a link to copy
  $('ads-button').hidden = !hosting;
  if (!hosting) setAdsPlaying(false);
}

/** The host marks an advertisement, so listeners see a note instead of the song. */
function setAdsPlaying(on) {
  adsPlaying = on;
  $('ads-button').setAttribute('aria-pressed', String(on));
  $('ads-button').classList.toggle('on', on);
  broadcast();
}

function showHostIdle() {
  $('live-link').hidden = true;
  showLive({
    on: false,
    heading: 'Listen together',
    info: 'Start a live session and send the link. Others hear the same song at the same point, and follow when you pause or skip.',
    action: 'Start live session',
  });
}

function showHosting(count) {
  showLive({
    on: true,
    heading: 'You are live',
    info: `${count} ${count === 1 ? 'person is' : 'people are'} listening. Keep this page open. When nothing is playing, a song you add starts at once.`,
    action: 'End session',
  });
  $('copy-live').hidden = false;
}

async function copyLiveLink() {
  try {
    await navigator.clipboard.writeText($('live-link').value);
    status('Live link copied. Send it to your listeners.');
  } catch {
    $('live-link').select();
    status('Copy the live link and send it to your listeners.');
  }
}

// ---------- Approval and chat ----------

const CHAT_KEEP = 50; // older messages scroll out of the log

function personRow(name, buttons) {
  const item = document.createElement('li');
  item.className = 'person';
  const label = document.createElement('span');
  label.className = 'person-name';
  label.textContent = name;
  const actions = document.createElement('div');
  actions.className = 'person-actions';
  actions.append(...buttons);
  item.append(label, actions);
  return item;
}

function textButton(label, onClick, primary = false) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = primary ? 'button primary small' : 'button small';
  el.textContent = label;
  el.addEventListener('click', onClick);
  return el;
}

/** The host's two lists: people waiting to be let in, and people listening. */
function renderPeople({ pending, listeners }) {
  for (const p of pending) {
    if (!knownPending.has(p.token)) alertHost('Join request', `${p.name} wants to listen`);
  }
  knownPending = new Set(pending.map((p) => p.token));
  $('request-list').replaceChildren(...pending.map((p) => personRow(p.name, [
    textButton('Let in', () => hosting?.approve(p.token), true),
    textButton('Decline', () => hosting?.decline(p.token)),
  ])));
  $('requests').hidden = pending.length === 0;
  $('listener-list').replaceChildren(...listeners.map((l) => personRow(l.name, [
    textButton(l.muted ? 'Allow chat' : 'Mute chat', () => hosting?.setMuted(l.token, !l.muted)),
    textButton('Remove', () => hosting?.remove(l.token)),
  ])));
  $('listeners-box').hidden = listeners.length === 0;
}

function hidePeople() {
  $('requests').hidden = true;
  $('listeners-box').hidden = true;
}

function addChat({ name, text }) {
  const body = cleanChat(text);
  if (!body) return;
  const item = document.createElement('li');
  const who = document.createElement('strong');
  who.textContent = cleanName(name) || 'Listener';
  item.append(who, ` ${body}`);
  const log = $('chat-log');
  log.append(item);
  while (log.children.length > CHAT_KEEP) log.firstElementChild.remove();
  log.scrollTop = log.scrollHeight;
}

function clearChat() {
  $('chat-log').replaceChildren();
  $('chat-text').value = '';
}

/** Chat shows while live. Only people the host let in can type. */
function renderChat() {
  const approved = Boolean(hosting) || Boolean(following?.approved);
  $('chat').hidden = !(hosting || following);
  $('chat-text').disabled = !approved;
  $('chat-form').querySelector('button').disabled = !approved;
  $('chat-note').textContent = hosting
    ? 'Only the people you let in can chat.'
    : approved ? '' : 'You can chat once the host lets you in.';
  renderAlerts();
}

// ---------- Host alerts (optional) ----------

const desktopAlerts = () => 'Notification' in window && Notification.permission === 'granted';

function renderAlerts() {
  $('alerts-field').hidden = !hosting;
  $('alerts').checked = alerts;
  $('alerts-note').textContent = alerts && !desktopAlerts()
    ? 'Desktop notifications are off in this browser, so only the page title will show new activity.'
    : '';
}

function updateTitle() {
  const title = `${editing ? 'Our music' : playlist.name} · Snehro`;
  document.title = unread ? `(${unread}) ${title}` : title;
}

/**
 * Tells the host about a join request or chat message, but only while the page is hidden,
 * so nothing pops up while they are already looking at it.
 */
function alertHost(title, body) {
  if (!alerts || !document.hidden) return;
  unread += 1;
  updateTitle();
  if (desktopAlerts()) {
    try {
      new Notification(title, { body });
    } catch {
      // This browser refused to show it: the page title still counts it.
    }
  }
}

$('alerts').addEventListener('change', async () => {
  alerts = $('alerts').checked;
  try {
    localStorage.setItem(ALERTS_KEY, String(alerts));
  } catch {
    // Storage is blocked: the choice lasts until the page is closed.
  }
  // Asking has to come from this click, so the browser may show its permission prompt.
  if (alerts && 'Notification' in window && Notification.permission === 'default') {
    try {
      await Notification.requestPermission();
    } catch {
      // Some browsers cannot ask: the page title still shows new activity.
    }
  }
  renderAlerts();
});

function sendChat(event) {
  event.preventDefault();
  const text = cleanChat($('chat-text').value);
  if (!text) return;
  if (hosting) {
    const name = hostName || 'Host';
    hosting.send({ type: 'chat', name, text });
    addChat({ name, text });
  } else if (following?.approved) {
    following.send({ type: 'chat', text });
    // The host accepts one message every few seconds, so pause the button to match.
    const button = $('chat-form').querySelector('button');
    button.disabled = true;
    setTimeout(() => { button.disabled = !following?.approved; }, CHAT_GAP_MS);
  } else {
    return;
  }
  $('chat-text').value = '';
}

async function startHosting() {
  showLive({ on: false, heading: 'Listen together', info: 'Starting…', action: 'Start live session' });
  $('live-button').disabled = true;
  try {
    hosting = await hostSession({
      welcome: () => [listMessage(), stateMessage()],
      onChange: (people) => {
        if (!hosting) return;
        showHosting(people.listeners.length);
        renderPeople(people);
      },
      onChat: (chat) => {
        addChat(chat);
        alertHost(`Chat from ${chat.name}`, chat.text);
      },
    });
  } catch {
    showHostIdle();
    return status('Could not start a live session. Check your connection or content blocker.');
  } finally {
    $('live-button').disabled = false;
  }
  // The regular update also picks up seeking, which raises no event of its own.
  heartbeat = setInterval(broadcast, 2000);
  showHosting(0);
  renderChat();
  const link = liveLink();
  $('live-link').value = link;
  $('live-link').hidden = false;
  await copyLiveLink();
}

function stopHosting() {
  clearInterval(heartbeat);
  hosting.stop();
  hosting = null;
  hidePeople();
  clearChat();
  knownPending = new Set();
  unread = 0;
  updateTitle();
  renderChat();
  showHostIdle();
  status('Live session ended.');
}

async function applyHostState() {
  const host = hostState;
  // Never start or resume video while the page is out of sight: YouTube does not
  // allow background playback. The listener catches up when the page is shown again.
  if (!following || !host || document.hidden) return;
  if (Date.now() - lastHeard > FRESH_MS) return;
  if (!host.videoId) {
    if (current >= 0) {
      current = -1;
      player?.stopVideo?.();
      setPlaying(false);
      setMini(false);
      render();
    }
    return;
  }
  if (playlist.songs[host.index]?.id !== host.videoId) return;
  if (current !== host.index) {
    current = host.index;
    render();
  }
  try {
    await loadPlayer();
  } catch {
    return status('Could not reach YouTube. Check your connection or content blocker.');
  }
  // A newer update, leaving, or hiding the page replaces this one.
  if (!following || host !== hostState || document.hidden) return;

  const { PLAYING, PAUSED, BUFFERING } = window.YT.PlayerState;
  const state = player.getPlayerState();
  const actions = syncActions({
    videoId: player.getVideoData?.()?.video_id || null,
    position: player.getCurrentTime?.() ?? 0,
    playing: state === PLAYING,
    paused: state === PAUSED,
    buffering: state === BUFFERING,
  }, host, seekPending);
  // The seek waits until the player is started, so a jump is never lost.
  if (actions.includes('seek') || actions.includes('load')) seekPending = false;
  if (actions.includes('load')) songChanged = false;
  for (const action of actions) {
    if (action === 'load') {
      // Someone joining mid-song starts at the host's point; otherwise a new song starts at 0.
      const video = { videoId: host.videoId, startSeconds: songChanged ? 0 : host.position };
      if (host.playing) player.loadVideoById(video);
      else player.cueVideoById(video);
    } else if (action === 'seek') player.seekTo(host.position, true);
    else if (action === 'play') player.playVideo();
    else if (action === 'pause') player.pauseVideo();
  }
}

function onHostMessage(message) {
  if (!following) return;
  lastHeard = Date.now();
  if (message?.type === 'list') {
    // Only an approved listener gets the list, so this is also where they are let in.
    following.connected = true;
    following.approved = true;
    renderChat();
    const playingId = playlist.songs[current]?.id;
    playlist = normalizePlaylist(message.playlist);
    hostName = cleanName(message.host);
    current = playlist.songs.findIndex((song) => song.id === playingId);
    $('empty').textContent = 'The host has no songs yet.';
    render();
    showLive({
      on: true,
      heading: 'Listening live',
      info: 'You hear what the host plays. If the video does not start by itself, tap it once.',
      action: 'Leave',
    });
  } else if (message?.type === 'end') {
    stopFollowing('The host ended the session.', true);
  } else if (message?.type === 'declined') {
    stopFollowing(DECLINED[message.reason] ?? DECLINED.refused, true);
  } else if (message?.type === 'removed') {
    stopFollowing('The host removed you from the session.', true);
  } else if (message?.type === 'chat') {
    addChat({ name: message.name, text: message.text });
  } else {
    const state = normalizeState(message);
    if (!state) return;
    const now = Date.now();
    if (hostJumped(hostState, state, (now - lastStateAt) / 1000)) seekPending = true;
    // A new song starts from the beginning. The host's position at that moment can be
    // the clock of a pre-roll ad, which would make listeners skip the start of the song.
    if (hostState && hostState.videoId !== state.videoId) songChanged = true;
    lastStateAt = now;
    hostState = state;
    renderStage();
    applyHostState();
  }
}

function showJoin(info) {
  $('listener-field').hidden = false;
  showLive({ on: false, heading: 'Join the live session', info, action: 'Join and listen' });
}

function stopFollowing(reason, gone = false) {
  following?.leave?.();
  following = null;
  hostState = null;
  hostGone = gone;
  clearChat();
  document.body.classList.remove('following');
  player?.pauseVideo?.();
  renderStage();
  renderChat();
  showJoin(reason);
}

async function follow() {
  // Set straight away so that messages arriving during the join are accepted.
  const attempt = {};
  following = attempt;
  hostGone = false;
  seekPending = false;
  songChanged = false;
  renderStage();
  renderChat();
  document.body.classList.add('following');
  showLive({ on: false, heading: 'Joining…', info: 'Connecting to the host.', action: 'Leave' });
  // Load YouTube now, while the click still counts as permission to play.
  loadPlayer().catch(() => {});
  const lost = 'The connection to the host closed. The session may have ended.';
  try {
    const session = await joinSession(sessionId, {
      name: cleanName($('listener-name').value),
      onMessage: (message) => following && onHostMessage(message),
      onClose: () => following && stopFollowing(lost, true),
    });
    // The listener may have pressed Leave while this was connecting.
    if (following !== attempt) return session.leave();
    attempt.leave = () => session.leave();
    attempt.send = (message) => session.send(message);
    // Until the host lets them in, a listener only waits. The host's first list sets connected.
    $('listener-field').hidden = true;
    showLive({
      on: false,
      heading: 'Waiting for the host',
      info: 'The host lets people in one at a time. You will hear the music once you are in.',
      action: 'Leave',
    });
    renderChat();
    lastHeard = Date.now();
  } catch {
    if (following === attempt) stopFollowing('Could not connect. The host may be offline.', true);
  }
}

/**
 * A connection can die without saying so, for example after a phone has been in the
 * background. If the host's updates stop, join again.
 */
function checkConnection() {
  if (!following?.connected || document.hidden || Date.now() - lastHeard < SILENT_MS) return;
  following.leave();
  following = null;
  hostState = null;
  follow();
}

function onLiveButton() {
  if (sessionId) return following ? stopFollowing('You left the session.') : follow();
  return hosting ? stopHosting() : startHosting();
}

// ---------- Which page are we showing? ----------

function start() {
  try {
    alerts = localStorage.getItem(ALERTS_KEY) === 'true';
  } catch {
    alerts = false; // Storage is blocked: the choice lasts until the page is closed.
  }
  const hash = new URLSearchParams(location.hash.slice(1));
  const shared = hash.get('p');
  const live = hash.get('live');
  sessionId = live !== null && isSessionId(live) ? live : null;
  editing = shared === null && live === null;

  if (live !== null) {
    hostName = cleanName(hash.get('n'));
    try {
      // The name this listener used last time on this device.
      $('listener-name').value = cleanName(localStorage.getItem(LISTENER_NAME_KEY));
    } catch {
      // Storage is blocked: the name can still be typed for this visit.
    }
    playlist = { name: 'Live session', songs: [] };
    $('empty').textContent = 'The songs appear when you join.';
    if (sessionId) showJoin('Press join to hear what the host is playing.');
    else status('This live link is damaged or incomplete.');
  } else if (editing) {
    playlist = loadDraft();
    $('name').value = playlist.name;
    try {
      hostName = cleanName(localStorage.getItem(NAME_KEY));
    } catch {
      // Storage is blocked: the name can still be typed for this visit.
    }
    $('host-name').value = hostName;
  } else {
    const loaded = decodePlaylist(shared);
    playlist = loaded ?? { name: 'Page not found', songs: [] };
    startAt = parseStart(hash, playlist.songs.length);
    if (!loaded) status('This share link is damaged or incomplete.');
    $('empty').textContent = 'No songs here.';
  }

  $('listener-field').hidden = !sessionId;
  $('editor').hidden = !editing;
  $('tab-editor').hidden = !editing;
  $('home').hidden = editing;
  $('fresh').hidden = !editing;
  if (editing) {
    showHostIdle();
    setPanel('editor', true);
  }
  render();
}

$('add-form').addEventListener('submit', addSong);
$('name').addEventListener('input', () => {
  playlist.name = $('name').value.slice(0, 150) || 'My songs';
  saveDraft();
  hosting?.send(listMessage());
});
$('listener-name').addEventListener('input', () => {
  try {
    localStorage.setItem(LISTENER_NAME_KEY, cleanName($('listener-name').value));
  } catch {
    // Storage is blocked: the name lasts until the page is closed.
  }
});
$('host-name').addEventListener('input', () => {
  hostName = cleanName($('host-name').value);
  try {
    localStorage.setItem(NAME_KEY, hostName);
  } catch {
    // Storage is blocked: the name lasts until the page is closed.
  }
  // The link on screen holds the old name; listeners already connected get the new one.
  if (hosting) $('live-link').value = liveLink();
  hosting?.send(listMessage());
});
$('add-playlist').addEventListener('click', () => {
  $('add-playlist').hidden = true;
  importPlaylist(pendingPlaylist);
});
for (const key of PANELS) {
  $(`tab-${key}`).addEventListener('click', () => setPanel(key, !$(key).classList.contains('open')));
}
$('live-button').addEventListener('click', onLiveButton);
$('ads-button').addEventListener('click', () => setAdsPlaying(!adsPlaying));
$('chat-form').addEventListener('submit', sendChat);
$('fresh').addEventListener('click', startFresh);
$('copy-live').addEventListener('click', copyLiveLink);
$('poster').addEventListener('click', () => next(1));
$('toggle-play').addEventListener('click', togglePlay);
$('mini').addEventListener('click', () => setMini(!$('player-box').classList.contains('mini')));
$('restore').addEventListener('click', () => setMini(false));
$('fullscreen').addEventListener('click', goFullScreen);
// iPhone Safari cannot do this; YouTube's own button still works there.
$('fullscreen').hidden = !document.fullscreenEnabled;
$('previous').addEventListener('click', () => next(-1));
$('next').addEventListener('click', () => next(1));
// A listener coming back gets a few seconds for updates to resume before the
// connection is judged dead. The next update brings the player into step.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  lastHeard = Math.max(lastHeard, Date.now() - SILENT_MS + FRESH_MS);
  unread = 0;
  updateTitle();
});
setInterval(checkConnection, 2000);
// Opening a share link from the same tab only changes the hash.
window.addEventListener('hashchange', () => location.reload());

start();
