import { cleanName, cleanChat, chatAllowed } from './lib.js?v=6';

// Live sessions: the host's browser sends its playback position to each approved
// listener over WebRTC. PeerJS's free public server only introduces the two browsers.
// Nobody hears or chats until the host approves them.

const PEERJS = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
const PEERJS_HASH = 'sha384-nlUQ8ZqCbvStErob+biJNzSgltf6urV3VGqhfIfzhmg9RXmpeRm76ELw0pYnKlTR';
const PEER_ID = /^snehro-[a-f0-9-]{36}$/;
const MAX_LISTENERS = 20;
const MAX_PENDING = 10; // people waiting for approval at once
const ASK_MS = 120000; // a request not answered in two minutes is declined

export const isSessionId = (id) => PEER_ID.test(id);

let library = null;

/** Loaded only when somebody uses a live session. */
function loadPeerJs() {
  library ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = PEERJS;
    // The browser refuses the file if its contents ever change.
    script.integrity = PEERJS_HASH;
    script.crossOrigin = 'anonymous';
    script.onload = () => resolve(window.Peer);
    script.onerror = () => {
      library = null;
      script.remove();
      reject(new Error('PeerJS unavailable'));
    };
    document.head.append(script);
  });
  return library;
}

function openPeer(Peer, id) {
  return new Promise((resolve, reject) => {
    const peer = id ? new Peer(id) : new Peer();
    const timer = setTimeout(() => fail(new Error('timeout')), 15000);
    function fail(error) {
      clearTimeout(timer);
      peer.destroy();
      reject(error);
    }
    peer.once('error', fail);
    peer.once('open', () => {
      clearTimeout(timer);
      peer.off('error', fail);
      resolve(peer);
    });
  });
}

/**
 * Starts hosting. Listeners ask to join first; nothing is sent to them until the
 * host approves. Each request and listener is identified by its connection's token.
 * `welcome` returns the messages a newly approved listener needs.
 * `onChange` is called with { pending, listeners } whenever either list changes.
 * `onChat` is called with { name, text, at } for chat from approved listeners.
 */
export async function hostSession({ welcome, onChange, onChat }) {
  const Peer = await loadPeerJs();
  const id = `snehro-${crypto.randomUUID()}`;
  const peer = await openPeer(Peer, id);
  const pending = new Map(); // token -> { conn, name, timer }
  const listeners = new Map(); // token -> { conn, name, muted, lastChat }

  const snapshot = () => ({
    pending: [...pending].map(([token, p]) => ({ token, name: p.name })),
    listeners: [...listeners].map(([token, l]) => ({ token, name: l.name, muted: l.muted })),
  });
  const notify = () => onChange(snapshot());

  const forget = (token) => {
    const p = pending.get(token);
    if (p) clearTimeout(p.timer);
    const hadAny = pending.delete(token) || listeners.delete(token);
    if (hadAny) notify();
  };
  const finish = (conn, message) => {
    if (conn.open) conn.send(message);
    // Give the message a moment to arrive before closing the connection.
    setTimeout(() => conn.close(), 300);
  };

  const onData = (token, conn, message) => {
    const approved = listeners.get(token);
    if (approved) {
      if (message?.type !== 'chat' || approved.muted) return;
      const now = Date.now();
      if (!chatAllowed(approved.lastChat, now)) return;
      const text = cleanChat(message.text);
      if (!text) return;
      approved.lastChat = now;
      // The host sets the name and time, so a listener cannot pretend to be someone else.
      const chat = { type: 'chat', name: approved.name, text, at: now };
      for (const other of listeners.values()) if (other.conn.open) other.conn.send(chat);
      onChat({ name: approved.name, text, at: now });
      return;
    }
    if (pending.has(token)) return; // waiting: nothing to say yet
    if (message?.type !== 'join') return finish(conn, { type: 'declined', reason: 'refused' });
    if (pending.size >= MAX_PENDING || listeners.size >= MAX_LISTENERS) {
      return finish(conn, { type: 'declined', reason: 'full' });
    }
    const timer = setTimeout(() => {
      if (pending.delete(token)) {
        finish(conn, { type: 'declined', reason: 'timeout' });
        notify();
      }
    }, ASK_MS);
    pending.set(token, { conn, name: cleanName(message.name) || 'Listener', timer });
    notify();
  };

  peer.on('connection', (conn) => {
    const token = conn.peer;
    conn.on('data', (message) => onData(token, conn, message));
    conn.on('close', () => forget(token));
    conn.on('error', () => forget(token));
  });
  // Errors here are about single connections or the introduction server;
  // listeners already connected keep working.
  peer.on('error', () => {});
  peer.on('disconnected', () => {
    if (!peer.destroyed) peer.reconnect();
  });

  return {
    id,
    snapshot,
    /** Lets a waiting listener in. */
    approve(token) {
      const p = pending.get(token);
      if (!p) return;
      clearTimeout(p.timer);
      pending.delete(token);
      listeners.set(token, { conn: p.conn, name: p.name, muted: false, lastChat: 0 });
      if (p.conn.open) for (const message of welcome()) p.conn.send(message);
      notify();
    },
    /** Turns away a waiting listener. */
    decline(token) {
      const p = pending.get(token);
      if (!p) return;
      clearTimeout(p.timer);
      pending.delete(token);
      finish(p.conn, { type: 'declined', reason: 'refused' });
      notify();
    },
    /** Disconnects an approved listener. They can ask again with the same link. */
    remove(token) {
      const l = listeners.get(token);
      if (!l) return;
      listeners.delete(token);
      finish(l.conn, { type: 'removed' });
      notify();
    },
    /** Stops an approved listener's chat without disconnecting them. */
    setMuted(token, muted) {
      const l = listeners.get(token);
      if (!l) return;
      l.muted = muted;
      notify();
    },
    send(message) {
      for (const { conn } of listeners.values()) if (conn.open) conn.send(message);
    },
    stop() {
      for (const p of pending.values()) clearTimeout(p.timer);
      this.send({ type: 'end' });
      // Give the goodbye a moment to leave before closing.
      setTimeout(() => peer.destroy(), 300);
    },
  };
}

/**
 * Joins a host and asks to listen. Calls onMessage for each message from the host and
 * onClose once if the link drops. `send` passes a chat message to the host.
 */
export async function joinSession(id, { name, onMessage, onClose }) {
  const Peer = await loadPeerJs();
  const peer = await openPeer(Peer);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    peer.destroy();
    onClose();
  };
  const connection = peer.connect(id, { reliable: true });
  const timer = setTimeout(close, 20000);
  connection.on('open', () => {
    clearTimeout(timer);
    connection.send({ type: 'join', name });
  });
  connection.on('data', onMessage);
  connection.on('close', close);
  connection.on('error', close);
  // Before connecting, any error means the join failed. Afterwards, errors such as
  // losing the introduction server (common when a phone is in the background) leave
  // the direct connection working, so it must not be closed because of them.
  peer.on('error', () => {
    if (!connection.open) close();
  });
  return {
    send(message) {
      if (connection.open) connection.send(message);
    },
    leave() {
      closed = true;
      clearTimeout(timer);
      peer.destroy();
    },
  };
}
