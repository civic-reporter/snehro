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

| | Quick link | Permanent page |
|---|---|---|
| Address | `…/snehro/#p=…` (long) | `…/snehro/?u=yourname` |
| How | Press **Copy share link** | Add `users/yourname.json` to this repository |
| After you change songs | Send the new link | Replace the file; the address stays the same |
| Who can do it | Anyone | Anyone with write access, or by pull request |

To publish a permanent page, enter a page name (lowercase letters, numbers, hyphens),
press **Download page file**, and upload it into the `users` folder on GitHub
(**Add file → Upload files**). [`users/demo.json`](users/demo.json) is an example, shown at `?u=demo`.

## Good to know

- Your unpublished list is saved only in your own browser.
- Anyone who has a page's address can see it, and everything in a public repository is public.
- Listeners choose when to play. Playback is **not** synchronised between people.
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
