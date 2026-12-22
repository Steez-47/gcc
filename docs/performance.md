# Performance

GCC is meant to run well on an old laptop with 8 GB of memory. This page says what
was measured, what changed and how to measure it again.

## Opening GCC again (unreleased, after 3.1.0)

Compared with 3.1.0, old and new taking turns, medians of five runs for
reopening, three for a first launch and nine for the AppImage. The store is the
stand-in, answering in 35 ms. A real one takes longer, which widens the gap.

| From launching the program | 3.1.0 | After | |
| --- | ---: | ---: | ---: |
| **Reopened: first products** | 717 ms | 180 ms | −75% |
| **Reopened: home page and its first four shelves** | 2,226 ms | 377 ms | −83% |
| First launch ever: first products | 710 ms | 470 ms | −34% |
| First launch ever: home page and its first four shelves | 2,215 ms | 1,965 ms | −11% |
| **AppImage: window open** | 525 ms | 375 ms | −29% |
| AppImage: first paint | 761 ms | 617 ms | −19% |

GCC's own code was already only about 12 ms of a launch. The rest was waiting: for
the store, for the polite gap between requests, and for the AppImage to unpack.

**What the shops last said is kept on disk** (`src/core/lastseen.js`). That is
their locations, aisles, specials, best sellers and latest arrivals, about 180 KB
for New World and nothing from an account.

- Specials read in the last 15 minutes are used as they are, the same as if GCC
  had stayed open. Older ones from the same day are shown while today's are asked
  for. Yesterday's are never shown, because prices change overnight.
- They belong to one store, card and set of filters. Change any of those and they
  are ignored.
- Locations and aisles are used for up to a week, and read again in the
  background once they are a day old.
- `SHAPE` in that file has to go up when a product gains or loses a field.
  `test/lastseen.test.js` fails until it does.

**The main process asks for the home page while the window is still starting**,
and the pace between requests is now kept for each host by itself. New World's
sign-on and product services no longer wait for each other.

**The AppImage reads its program ahead** (`scripts/AppRun`, in place of
electron-builder's script). An AppImage is unpacked as it is read, on every
launch, and Electron wants 92% of its 235 MB program in small pieces. One reader
going straight through stays ahead of it. Several readers at once, other block
sizes and reading more files made no difference. An uncompressed AppImage would
be a 278 MB download instead of 119 MB.

### Memory

Memory did not go down. Nearly all of it is Electron itself.

| All processes, PSS | 3.1.0 | After |
| --- | ---: | ---: |
| Reopened, home page loaded | 343 MiB | 340 MiB |
| After scrolling the home feed | 366 MiB | 368 MiB |
| End of the full session | 339 MiB | 337 MiB |
| AppImage on the welcome screen | 245 MiB | 253 MiB |
| – of that, private to GCC | 103 MiB | 101 MiB |

- The AppImage's extra 8 MiB is more of the program file being mapped, which the
  system can take back whenever it is short.
- In 3 of 45 launches the graphics process held 20–50 MiB more than usual. 3.1.0
  did not do that in 45, though an earlier build once did. The cause was not found.
- Moving the network service into the main process saved 14 MB. It is not
  supported on desktop and it carries the store sign-ins, so it is not used.
- The page's drawing layers come to 12–16 MB, with nothing to trim.

Scrolling, trolley edits, sorting and photo downloads were within the spread of
the runs.

## GCC 3.1.0

The comparison starts at `15c15bb`, the last commit on main before this work.
Both versions used the same fixtures on Linux. Results are medians of three
runs per version. The desktop benchmark uses Classic at 1366 × 768, with
Chromium's renderer slowed 4× during interaction.

### Large catalogue exports

Each shop saved 25,000 synthetic products in its own version's format. A
fresh Node 24 process then exported both shops. Extra peak memory is the
increase in the process's peak resident set during the export. It excludes
generating the data, starting Electron and checking the file afterwards.

| Export of 50,000 products | Before | 3.1.0 |
| --- | ---: | ---: |
| CSV extra peak memory | 196 MiB | 50 MiB |
| JSON extra peak memory | 176 MiB | 41 MiB |
| CSV elapsed time | 290 ms | 256 ms |
| JSON elapsed time | 371 ms | 377 ms |

Both versions produced identical SHA-256 hashes for each format. Newly
downloaded catalogues remain ordinary JSON. A line break every 128 products
lets GCC read them in small batches. Older single-line catalogues still work
and load one shop at a time. The new file replaces the destination only after
GCC has finished writing it.

### Browsing and trolley edits

| Desktop benchmark | Before | 3.1.0 |
| --- | ---: | ---: |
| DOM nodes after scrolling Home | 11,444 | 5,556 |
| DOM nodes after browsing 480 products | 14,524 | 3,541 |
| Whole app after browsing 480 products | 379.8 MiB | 373.3 MiB |
| Whole app at the end of the session | 397.0 MiB | 394.5 MiB |
| Time to sort 480 products | 40 ms | 34 ms |
| Slowest frame while folding the trolley | 116.7 ms | 16.8 ms |
| First product on screen | 734 ms | 739 ms |
| Open a product page | 35.3 ms | 44.6 ms |
| Main-thread work scrolling Home | 3,246 ms | 3,646 ms |
| Main-thread work scrolling an aisle | 508 ms | 685 ms |
| Main-thread work scrolling 480 products | 5,129 ms | 4,678 ms |
| Main-thread work scrolling the finished list again | 1,209 ms | 1,314 ms |
| Scrolling Home | 58.9 fps | 58.7 fps |
| Scrolling 480 products | 60 fps | 60 fps |
| Tasks over 50 ms in the session | 3 | 5 |

The browser kept 76% fewer DOM nodes for the long list. Whole-app memory
(PSS across all processes) changed little in this short session. Sorting and
folding the trolley were faster. Scrolling Home and aisles took more work
on the main thread, and opening a product took about 9 ms longer. Frame rates
stayed close to 60 fps on this machine. Slower laptops may see a larger cost.

Long lists keep the product buttons in keyboard order. Prices and controls
are built near the visible area and released when a row moves away. A row
with keyboard focus stays active. Chromium can skip painting distant rows.
Home keeps the measured height of each row so the page stays in place.

Back and Forward can restore up to three recent pages of product data for
two minutes from the original load. GCC drops the old view and its controls
on navigation. A different shop, account, card or filter setting requires
fresh results. A search with more than 1,000 products or a Home feed with
more than 80 shelves reopens without a saved copy of the results.

In a separate 100-line trolley test, a `MutationObserver` watched for changes
to other product rows during 12 alternating quantity edits. The median was
1,560 mutations per edit before and zero after. Edits that change a shared
deal can still update other prices.

## Earlier performance work

The figures below predate 3.1.0. Compare columns within each table.
The window is a 1366 × 768 screen, and the page's own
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

**Lighter drawing.** Dialogs use a plain scrim. Navigation animates the visible
pane and incoming shelves move as a row, keeping the number of animation layers
independent of the number of products on a shelf. Both looks respect the system
preference for reduced motion.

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
uses a few techniques to keep drawing work low on older laptops.

- The side panels use translucent white gradients over a static background.
- The centre pane is opaque. Products share a continuous shelf edge, drawn
  with a repeating gradient on long lists.
- Folding a side panel updates the grid once, then slides the panes into place
  with opacity and translation. Classic animates the grid columns.

`test/layout.test.js` checks for expensive filters, blend modes, layout
transitions and a shadow on the scrolling pane in `glass.css`. The stylesheet is
loaded switched off (`media="not all"`) and only turned on when chosen, so
Classic never applies a rule of it.

Each figure is the median of three runs in a 1366 × 768 window with the
renderer slowed 4×, Classic and Glass measured back to back.

| | Classic | Glass |
|---|---:|---:|
| Memory with the home page loaded | 318 MB | 321 MB |
| Memory at the end of the session | 386 MB | 391 MB |
| Frames per second scrolling the home feed, an aisle, the 480-item list | 58–60 | 58–60 |
| Main-thread work to scroll the home feed | 3.7 s | 4.0 s |
| Main-thread work to scroll an aisle | 0.67 s | 0.71 s |
| Main-thread work to scroll the 480-item list | 8.3 s | 6.9 s |
| Main-thread work to scroll a finished list again | 2.9 s | 3.4 s |
| Graphics-process CPU while scrolling the home feed | 0.28 s | 0.27 s |
| Slowest frame folding the trolley, 480-item list on screen | 17 ms | 17 ms |

The machine was busier for this run than for the one that produced the earlier
figures (Classic's own scroll work was higher too), so compare the two columns
with each other, not with older tables. Main-thread work wobbles by about 10%
between runs.

Three things are worth knowing.

- **No shadow on the scrolling pane.** Giving the centre pane the same soft
  shadow as the side panels made the graphics process spend about five times as
  much CPU while scrolling (1.4 s against 0.28 s for the home feed, and 28% more
  graphics memory). A one-pixel border gives the same edge at no cost.
  `test/layout.test.js` fails if the shadow comes back. The panel shadows on the
  aisle list and the trolley are fine because they do not carry the page.
- **Folding is one layout, then a slide.** Glass updates the grid once and moves
  the panes with opacity and translation. In an earlier Glass layout this was a
  single frame of about 100 ms in roughly half the runs at 4× slowdown, where
  Classic spreads the work over 17 frames. The latest run shows 17 ms for both,
  but one dropped frame at the start of a fold is still possible on a slow machine.
- **Inter has to be one font face.** Glass uses Inter, in a single file with no
  `unicode-range`. Split into the usual Latin and Latin Extended files, the
  browser cuts every line of text into pieces by which file has each letter, and
  scrolling a finished list cost a third more main-thread work. As one face it is
  within the spread of Classic's own runs. The file has the macrons used in Māori
  names, and any letter it lacks falls back to Archivo, which Classic already loads.

## Measuring again

```sh
work=$(mktemp -d)
mkdir "$work/before"
git archive 15c15bb src assets package.json | tar -x -C "$work/before"
ln -s "$PWD/node_modules" "$work/before/node_modules"
npm run bench -- --app "$work/before" --out "$work/old.json"
npm run bench -- --out "$work/new.json"
node scripts/bench/compare.mjs "$work/old.json" "$work/new.json"
node scripts/bench/catalogue.mjs --app "$work/before"
node scripts/bench/catalogue.mjs
```

The harness measures whichever look the app starts in, which is Classic unless
`localStorage.look` is `glass`. To measure Glass, copy `src`, `assets` and
`package.json` somewhere, symlink `node_modules`, and replace the first line of the
`try` block in the copy's `src/renderer/look-boot.js` with
`localStorage.setItem('look', 'glass');`. Keep result files out of the app
folders (`out/before.json` beside `before/` is fine, `before.json` is not), and
use three or more runs: one run can differ from the next by 10% or more.

Run from the repository root after `npm ci`. The desktop benchmark reads
Linux process statistics from `/proc` and needs Node 22 or newer and
`openssl`. The harness starts the real app in headless Electron with
`NODE_OPTIONS=--import` pointing at the stand-in New World, serves the product
photos from a local server, and drives the window over the DevTools protocol.
`--runs 3` is the default; `--restart yes` measures opening GCC for the second
time instead of the first; `--quick yes` stops after the home page (about 25
seconds a run, enough for start-up and memory); `--flags "--some-switch"` tries a
Chromium switch without editing the app.
