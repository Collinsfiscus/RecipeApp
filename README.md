# Recipe Box

A recipe keeper that runs entirely in your browser. Add recipes by pasting a link,
by dropping in phone screenshots, or by typing them. Installable to your home
screen, works offline, and costs nothing to run — no server, no account, no API keys.

## Three ways to add a recipe

**From a link.** Paste a recipe page address. Most recipe sites embed a
`schema.org/Recipe` block for Google; the app reads that, so the title,
ingredients, steps, times and tags come through clean. If a site has no such
block, it falls back to the page's markup, then to reading the page as plain text.

**From screenshots.** Drop in one or several screenshots of the same recipe —
ingredients and method get stitched together into one entry. Text recognition runs
on your device with [Tesseract](https://tesseract.projectnaptha.com/). The first
run downloads the engine (about 5 MB); after that it works offline.

**By hand.** One ingredient per line, one step per line. End an ingredient line
with `:` to make it a heading, like `For the sauce:`.

**Macros and notes.** Where a page publishes nutrition information it is kept and
shown per serving, and the recipe's own notes and tips sections — the "chill the
dough or the cookies spread flat" kind of advice — are carried across too. Both
are editable, and both are skipped silently when a page has neither.

Every import opens the editor before anything is saved, so you can fix whatever
the parser got wrong.

## While you cook

- Tick off ingredients and steps; the ticks survive leaving the app and coming back
- Scale ingredients ½×, 2× or 3× — quantities rewrite as fractions, not decimals
- Keep the screen awake
- Search across titles, ingredients and steps; filter by tag or favourite
- Print a clean copy

## Your data

Everything lives in your browser's IndexedDB on the device you added it on.
Nothing is uploaded, and there is nothing to sign in to.

That also means **clearing site data erases your recipes**. Settings → *Export
backup* writes a single JSON file with every recipe and photo inside it; *Import
backup* reads it back, on any device. Do this before reinstalling or switching
phones.

### One exception: importing from a link

Browsers are not allowed to fetch other websites directly, so recipe pages come
through a relay. **The relay sees the addresses you paste** — nothing else, but it
does see those. Settings lets you pick between three free public relays or point
the app at your own.

If the chosen relay fails, the app tries the others automatically before giving up.
AllOrigins and CodeTabs return the page's real markup, which gives the cleanest
import. Jina Reader returns the page as plain text — rougher, but it gets through
some sites the others cannot. When a site serves a bot check instead of the recipe,
the app says so rather than saving the challenge page.

Running your own takes a few minutes on a free Cloudflare Worker:

```js
export default {
  async fetch(request) {
    const target = new URL(request.url).searchParams.get('url');
    if (!target) return new Response('missing url', { status: 400 });
    const upstream = await fetch(target, {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; RecipeBox/1.0)' },
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { 'content-type': upstream.headers.get('content-type') || 'text/html',
                 'access-control-allow-origin': '*' },
    });
  },
};
```

Then put `https://your-worker.workers.dev/?url={url}` in Settings → *Your own relay*.

Screenshot import and everything else never touch the network.

## Running it

It is plain HTML, CSS and JavaScript — no build step, no dependencies to install.
It does need to be served over HTTP rather than opened as a file, because it uses
modules and a service worker.

```powershell
python -m http.server 8765 --bind 127.0.0.1
```

Then open <http://127.0.0.1:8765>.

## Putting it on your phone

A PWA needs HTTPS to install, so it needs hosting. All of these are free:

**GitHub Pages** — make a repository, push these files, then Settings → Pages →
deploy from `main` / root. You get `https://<you>.github.io/<repo>/`.

**Netlify Drop** — drag the folder onto <https://app.netlify.com/drop>. No account
needed to start.

**Cloudflare Pages** — connect the repository, leave the build command empty and
set the output directory to `/`.

Nothing is hardcoded to a domain, so any of them works as-is, including from a
subfolder.

Once it is hosted, open the URL on your phone:

- **iPhone** — Safari → Share → *Add to Home Screen*
- **Android** — Chrome → menu → *Install app*. You then also get Recipe Box in the
  share sheet, so you can share a screenshot straight into it from your photos.

## Files

```
index.html             markup and app shell
manifest.webmanifest   install metadata, share target, shortcuts
sw.js                  offline cache; share-target receiver
css/app.css            all styling, dark and light
js/app.js              router, views, import flows
js/db.js               IndexedDB: recipes, images, backup/restore
js/parse.js            turns loose text into title/ingredients/steps; scaling
js/ocr.js              image preprocessing and Tesseract
js/url-import.js       fetch a page and read schema.org/Recipe
js/categorise.js       files a recipe into a category and labels
icons/                 app icons
```

## Known limits

- OCR is good on clean screenshots and weaker on stylised fonts, text over photos,
  and multi-column layouts. The editor opens first for exactly this reason.
- Some large recipe sites sit behind bot protection that blocks public relays. If a
  link fails, try the other relay in Settings, use your own, or screenshot the page.
- Recipes do not sync between devices. Export and import a backup instead.
