// Live sessions: the host's browser sends its playback position to each listener
// over WebRTC. PeerJS's free public server only introduces the two browsers.

const PEERJS = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
const PEERJS_HASH = 'sha384-nlUQ8ZqCbvStErob+biJNzSgltf6urV3VGqhfIfzhmg9RXmpeRm76ELw0pYnKlTR';
const PEER_ID = /^snehro-[a-f0-9-]{36}$/;
const MAX_LISTENERS = 20;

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

/** Starts hosting. `welcome` returns the messages a new listener needs. */
export async function hostSession({ welcome, onCount }) {
  const Peer = await loadPeerJs();
  const id = `snehro-${crypto.randomUUID()}`;
  const peer = await openPeer(Peer, id);
  const listeners = new Set();
  const drop = (connection) => {
    if (listeners.delete(connection)) onCount(listeners.size);
  };

  peer.on('connection', (connection) => {
    connection.on('open', () => {
      if (listeners.size >= MAX_LISTENERS) return connection.close();
      listeners.add(connection);
      onCount(listeners.size);
      for (const message of welcome()) connection.send(message);
    });
    // Anything a listener sends is ignored: only the host controls playback.
    connection.on('close', () => drop(connection));
    connection.on('error', () => drop(connection));
  });
  // Errors here are about single connections or the introduction server;
  // listeners already connected keep working.
  peer.on('error', () => {});
  peer.on('disconnected', () => {
    if (!peer.destroyed) peer.reconnect();
  });

  return {
    id,
    send(message) {
      for (const connection of listeners) if (connection.open) connection.send(message);
    },
    stop() {
      this.send({ type: 'end' });
      // Give the goodbye a moment to leave before closing.
      setTimeout(() => peer.destroy(), 300);
    },
  };
}

/** Joins a host. Calls onMessage for each update and onClose once if the link drops. */
export async function joinSession(id, { onMessage, onClose }) {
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
  connection.on('open', () => clearTimeout(timer));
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
    leave() {
      closed = true;
      clearTimeout(timer);
      peer.destroy();
    },
  };
}
