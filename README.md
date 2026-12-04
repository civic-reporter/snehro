# Snehro

Make a list of YouTube videos and watch or listen to them together live with others.
It is a static site for GitHub Pages: no server, accounts, API keys or build step.

## Put it online

1. Push these files to the `main` branch.
2. In the GitHub repository, open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, then `main` and `/ (root)`.
4. After a minute or two the site is at <https://civic-reporter.github.io/snehro/>
   (unless the account uses a custom domain).

## Use it

Open the site, paste YouTube links into **Add songs**, then start a live session to share
what you are watching (see below).

Your list stays in this browser, so refreshing the page keeps it. For a completely new screen,
press **Start fresh**. After you confirm, it removes your songs and list name (your name is kept)
and ends any live session.

## YouTube playlists

Paste a playlist link to copy its songs into your list (up to 200 in total). If you paste a
video link that is part of a playlist, only the video is added, with a button to add the rest.
This is a one-time copy: later changes on YouTube do not appear. Private playlists cannot be read.

## Watch together (live)

On your page, press **Start live session** and send the link. Listeners enter a name and press
**Join and watch**. The name is remembered on that device, so it is filled in next time; a listener
can change it before joining. You then choose who to let in: each request shows under **Waiting to join**
with **Let in** and **Decline** buttons. Only people you let in see and hear the video, at about the same
point, and follow when you play, pause, seek or skip.

Approved listeners can chat, and you can chat too. Messages are plain text of up to 200 characters,
one every 2 seconds per listener, and nothing is stored. Under **Watching now** you can
**Mute chat** for someone (they stay connected but their messages are hidden) or **Remove** them
from the session. A removed person can ask to join again with the same link.

Tick **Tell me when someone asks to join or chats** to be alerted while the page is in the background:
the tab title shows a count, and the browser shows a notification if you allow it. Nothing is
shown while the page is open, and the choice is remembered on this device. Notifications can show
chat text on a locked screen, so turn them off on a shared device.

You can add songs one at a time while live. If nothing is playing, a song you add starts at once;
otherwise it joins the end of the list. After the last song the session goes quiet instead of
repeating (unless Shuffle is on). Whenever you are
paused, have nothing playing, or have ended the session, listeners see
**Anna is not playing right now**, using the name you enter under **Your name**
(or **The host** if you leave it empty). Enter it before you copy the live link.

- Keep your page open: the session ends if you close or reload it, and the next one has a new link.
- It uses [PeerJS](https://peerjs.com): its free public server introduces the browsers, which then
  connect with WebRTC. No account is needed, but there is no guarantee the service stays available,
  and some office or mobile networks block this kind of connection.
- Because of WebRTC, people in a session may be able to learn each other's IP address.
  Share live links only with people you trust. Up to 20 listeners are accepted.
- Ads and slow connections can put someone a little behind. Listeners move back into step only when the host seeks or starts a new song.
- On a phone, playback pauses when the page is out of sight. When the listener returns, the page
  catches up, reconnecting by itself if needed. The host's listener count can include
  connections that have dropped, and these may count towards the limit of 20.

## Watching

Anyone with a page's link can watch the videos in three sizes: the normal player,
a **Small player** that stays in the corner while they scroll, and **Full screen**.
Where a browser does not allow the Full screen button (such as Safari on iPhone),
use the controls inside the video.

## Good to know

- Your list is saved only in your own browser.
- Anyone who has a page's address can see it, and everything in a public repository is public.
- Some videos cannot be played on other sites (their owner disabled embedding) or are
  blocked in some countries. The player skips them.
- Songs play in YouTube's own player, so ads and YouTube's terms apply. Phones may
  need a tap to start playback, and may pause it when the screen locks.

## Develop

```bash
python3 -m http.server 8765
```

Then open <http://localhost:8765>. Opening `index.html` directly from disk will not work.

```bash
npm test
```
