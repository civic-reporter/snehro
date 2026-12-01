# Snehro

Make a page of your YouTube songs and share it, so others can open it and play them.
It is a static site for GitHub Pages: no server, accounts, API keys or build step.

## Put it online

1. Push these files to the `main` branch.
2. In the GitHub repository, open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, then `main` and `/ (root)`.
4. After a minute or two the site is at <https://civic-reporter.github.io/snehro/>
   (unless the account uses a custom domain).

## Use it

Open the site, paste YouTube links, and then share your list in one of two ways.

| | Playlist link | Permanent page |
|---|---|---|
| Address | `…/snehro/#p=…` (long) | `…/snehro/?u=yourname` |
| How | Press **Copy share link** | Add `users/yourname.json` to this repository |
| After you change songs | Send the new link | Replace the file; the address stays the same |
| Who can do it | Anyone | Anyone with write access, or by pull request |

To publish a permanent page, enter a page name (lowercase letters, numbers, hyphens),
press **Download page file**, and upload it into the `users` folder on GitHub
(**Add file → Upload files**). [`users/demo.json`](users/demo.json) is an example, shown at `?u=demo`.

A playlist link copied while a song is selected opens at that song and the time you had reached.
That time is fixed when you copy it. To follow along as you keep listening, use a live session.

## YouTube playlists

Paste a playlist link to copy its songs into your list (up to 200 in total). If you paste a
video link that is part of a playlist, only the video is added, with a button to add the rest.
This is a one-time copy: later changes on YouTube do not appear. Private playlists cannot be read.

## Listen together (live)

On your page, press **Start live session** and send the link. Listeners press **Join and listen**.
They then hear the same song at about the same point, and follow when you play, pause, seek or skip.

You can add songs one at a time while live. If nothing is playing, a song you add starts at once;
otherwise it joins the end of the list. After the last song the session goes quiet instead of
repeating (unless Shuffle is on). Listeners see **Not playing anything now** whenever you are
paused, have nothing playing, or have ended the session.

- Keep your page open: the session ends if you close or reload it, and the next one has a new link.
- It uses [PeerJS](https://peerjs.com): its free public server introduces the browsers, which then
  connect with WebRTC. No account is needed, but there is no guarantee the service stays available,
  and some office or mobile networks block this kind of connection.
- Because of WebRTC, people in a session may be able to learn each other's IP address.
  Share live links only with people you trust. Up to 20 listeners are accepted.
- Ads and slow connections can put someone a little behind; they are moved back into step.

## Watching

Anyone with a page's link can watch the videos in three sizes: the normal player,
a **Small player** that stays in the corner while they scroll, and **Full screen**.
Where a browser does not allow the Full screen button (such as Safari on iPhone),
use the controls inside the video.

## Good to know

- Your unpublished list is saved only in your own browser.
- Anyone who has a page's address can see it, and everything in a public repository is public.
- With a playlist link or permanent page, listeners play at their own pace. Only live sessions are in step.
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
