# Performance

GCC is meant to run well on an old laptop with 8 GB of memory. This page says what
was measured, what changed and how to measure it again.

## Results

Measured on the same machine, median of 3 runs each, before and after the
changes in this branch. The window is a 1366 × 768 screen, and the page's own
JavaScript, layout and painting are slowed 4× to stand in for a slow processor.
Memory is the real memory of every process the app starts (PSS, so shared
libraries are counted once). Figures come from `scripts/bench`, below.

| | before | after | |
|---|---:|---:|---:|
| **Memory after browsing a 480-item list** | 473 MB | 395 MB | −16% |
| **Memory at the end of the session** (home, aisle, a 480-item list, trolley) | 550 MB | 410 MB | −25% |
| – the window's own process | 256 MB | 133 MB | −48% |
| Memory with the home page just loaded | 336 MB | 336 MB | the same: this is Electron itself |
| **First products on screen** (from launching the program) | 3.24 s | 0.73 s | −77% |
| Home page and its first four shelves loaded | 4.50 s | 1.98 s | −56% |
| Window opens | 155 ms | 126 ms | −19% |
| **Press + on a product** (480-item list on screen) | 59 ms | 23 ms | −61% |
| **Open a product page** | 174 ms | 27 ms | −84% |
| Change the sort order of that list | 45 ms | 35 ms | −22% |
| Search results first on screen | 83 ms | 54 ms | −35% |
| Slowest frame while scrolling the 480-item list | 33.4 ms | 16.8 ms | −50% |
| Main-thread work to scroll the home feed | 4.9 s | 3.2 s | −36% |
| Main-thread work to scroll the 480-item list | 9.5 s | 6.3 s | −34% |
| Graphics-process CPU to scroll a finished list | 0.86 s | 0.56 s | −35% |
| Long tasks (over 50 ms) in the whole session | 29 | 0 | −100% |
| Photos downloaded in the session | 126 MB | 31 MB | −75% |
| CPU used by the whole app doing nothing for 8 s | 190 ms | 50 ms | −74% |

Frames per second while scrolling were already about 60 on the machine used here
(a fast one), so that figure did not move. What moved is how much work each
frame costs, which is what decides whether a slow laptop keeps up.

The full table is in the output of `node scripts/bench/compare.mjs before.json after.json`.

### What the figures do not tell you

- They come from a fast 12-core machine with the renderer slowed down in software.
  That models a slow processor, not a slow graphics chip, a hard disk or an actual
  8 GB machine, so read them as relative changes.
- The stores are a stand-in (`scripts/bench/fixtures.mjs`) with fixed data and a
  35 ms delay per answer. Woolworths was down when this was measured, so only New
  World was exercised; the changes to the Woolworths adapter are covered by tests
  with a fake client, not by the live site.
- Electron itself costs about 320 MB with the app open and nothing loaded (the
  main process 112 MB, graphics 70–90 MB, the window 80 MB, two helpers 60 MB).
  Chromium's low-memory switches (`--enable-low-end-device-mode`,
  `--in-process-gpu`) were tried and saved 2–4 MB, so they are not used.

## What changed

**Long lists no longer get heavier as you scroll.** A list or aisle page keeps
everything it has loaded, so a long scroll meant thousands of elements to lay
out and paint on every change. Rows far off screen are now skipped
(`content-visibility: auto`; every row is the same height, so nothing shifts).
That is what makes pressing **+**, opening a product and scrolling cheap even
with hundreds of products on the page.

**Smaller photos.** Products were shown from 400-pixel pictures into tiles about
140 pixels wide. Tiles, the trolley and the little round pictures now ask the
store for 100 or 200 pixel versions on an ordinary screen, and the full size on a
sharper one (`src/core/images.js`). That is a quarter of the memory per picture
and a quarter of the download. New World's picture server answers only 100, 200
and 400, so only those are asked for. Woolworths is only asked for 200 or 400.

**Faster start.** The window opens while the saved data is still being read, and
the update library is loaded after the first page is up. More important, the
app asked New World for its store list seven times and its aisles twice as it
opened, each answer queued behind a polite quarter-second gap. They are now asked
for once (`src/core/memo.js`), and a short burst of four requests goes out at
once after a quiet moment. The pace over any longer time is unchanged.

**Lighter, calmer drawing.** The dark blur behind dialogs, a fade-in on every
product and a fade-in of the whole home page are gone. Each one created extra
layers for the graphics process to hold and paint.

**Smaller things.**
- The store's raw product record, which is long and rarely read, is only written
  out when its section is opened.
- The downloaded catalogue (tens of thousands of products) is read from disk when
  exporting instead of being kept in memory for as long as the app runs.
- Spell checking is off in the window; nothing in it needs the dictionaries.

**A bug found on the way.** The word "false" was shown next to the item count
under list titles and under lists, from passing `false` straight to
`replaceChildren`. Fixed.

## The Glass look

**Settings → Layout → Look** switches between Classic and Glass (`src/renderer/glass.css`). Glass
is meant to cost no more to draw than Classic, so it leaves out everything that
makes an old graphics chip work harder:

- no `backdrop-filter`, blur, `filter` or blend modes. A "glass" panel is a
  translucent white gradient with a white rim, painted once;
- the wallpaper is a single static background, kept to the two side columns, so
  the page in the middle is flat and opaque and scrolls without blending;
- only the aisle panel and the trolley carry a shadow, and it is short; cards use a
  one-pixel ring instead of a blurred shadow;
- folding a panel is instant, where Classic animates the whole layout for a
  quarter of a second.

`test/layout.test.js` fails if `glass.css` gains any of those. The stylesheet is
loaded switched off (`media="not all"`) and only turned on when chosen, so
Classic never applies a rule of it.

Measured the same way as above (Classic against Glass, median of 3 runs each, a
1366 × 768 window, the renderer slowed 4×):

| | Classic | Glass |
|---|---:|---:|
| Memory with the home page loaded | 316 MB | 316 MB |
| Memory at the end of the session | 386 MB | 391 MB |
| Frames per second scrolling the home feed, an aisle, the 480-item list | 59–60 | 59–60 |
| Main-thread work to scroll the home feed | 2.65 s | 2.60 s |
| Main-thread work to scroll an aisle | 0.63 s | 0.67 s |
| Main-thread work to scroll the 480-item list | 6.5 s | 5.3 s |
| Main-thread work to scroll a finished list again | 2.1 s | 2.5 s |
| Long tasks (over 50 ms) in the session | 1 | 0 |

Two things are worth knowing.

- **Folding is one frame, not many.** With the 480-item list on screen and the
  renderer slowed 4×, folding the trolley is a single frame of about 100 ms in
  roughly half the runs, where Classic spreads the same work over 17 smooth
  frames. It is the layout change itself, not the wallpaper (a flat background
  measured the same).
- **Inter has to be one font face.** Glass uses Inter, in a single file with no
  `unicode-range`. Split into the usual Latin and Latin Extended files, the
  browser cuts every line of text into pieces by which file has each letter, and
  scrolling a finished list cost a third more main-thread work. As one face it is
  within the spread of Classic's own runs. The file has the macrons used in Māori
  names, and any letter it lacks falls back to Archivo, which Classic already loads.

## Measuring again

```sh
git archive <older commit> | tar -x -C /tmp/before && ln -s "$PWD/node_modules" /tmp/before/node_modules
npm run bench -- --app /tmp/before --out before.json
npm run bench -- --out after.json
node scripts/bench/compare.mjs before.json after.json
```

Needs Node 22 or newer (for the built-in WebSocket) and `openssl`. Nothing is
installed. The harness starts the real app in headless Electron with
`NODE_OPTIONS=--import` pointing at the stand-in New World, serves the product
photos from a local server, and drives the window over the DevTools protocol.
`--runs 3` is the default; `--quick yes` stops after the home page (about 25
seconds a run, enough for start-up and memory); `--flags "--some-switch"` tries a
Chromium switch without editing the app.
