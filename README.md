<img src="assets/icon.svg" width="72" height="72" alt="">

# GCC

A desktop app for grocery shopping at New Zealand **Woolworths** or **New World**,
for Linux and Windows. Pick a store, fill your trolley, sign in to your own
account and check out on the store's own page.

> **Unofficial.** GCC is not affiliated with, endorsed by or supported by
> Woolworths, New World or Foodstuffs. Their names and trademarks belong to them.
> The app relies on the undocumented services their websites use, which can change
> or be blocked at any time. Check the stores' terms before using it; you use it
> at your own risk.

## Download

Get the latest build from the [Releases](https://github.com/Steez-47/gcc/releases) page.

| System | File | Notes |
| --- | --- | --- |
| Windows 10/11 (64-bit) | `GCC-…-windows-setup.exe` | Installer |
| Windows 10/11 (64-bit) | `GCC-…-windows-portable.exe` | Runs without installing |
| Linux (64-bit) | `GCC-…-linux-x86_64.AppImage` | `chmod +x`, then run. Needs FUSE 2 (`libfuse2`). |
| Linux (64-bit) | `GCC-…-linux-x64.tar.gz` | Unpack and run `gcc-desktop` |

The builds are **not code-signed**. Windows SmartScreen will warn the first time
(**More info → Run anyway**). On distributions that restrict unprivileged user
namespaces, such as recent Ubuntu, the Linux builds may refuse to start.
`SHA256SUMS.txt` on each release lets you check a download.

### Updates

GCC looks at GitHub for a newer release shortly after starting and every few
hours. **Settings → Check for updates** looks straight away.

- **Windows installer and AppImage:** the update downloads in the background and
  installs when you quit, or straight away with **Restart to update**. An AppImage
  with a version in its file name is replaced by one named for the new version.
- **Portable exe and tar.gz:** **Get the update** opens the download page.

Version 1.0.0 has no updater, so move from it to a later version by hand.

### Nightly builds

Turn on **Settings → Try new versions early (Nightly)** (1.2.1 or later) to get changes before they
are released. Every change pushed to `main` is built by the
[Nightly workflow](.github/workflows/nightly.yml) and published as a GitHub
*pre-release*, which GCC ignores unless Nightly is on. The last five are kept.
Turning it off again keeps the build you have until a newer release is out.

## What it does

- **Home:** what needs a look today, your usual shop in one click, things you are about to run out of, the week's biggest price drops, things you buy that are on special, ideas that go with your trolley, everyday essentials from the store's best sellers, picks from what you have had in your trolley, deals by aisle and a button for every aisle, then a feed that carries on as you scroll: one shelf of the store after another, the popular ones first, with collections of specials in between.
- **Browse** the store the way you would walk it. A department opens as its aisles and an aisle as its shelves, each one a labelled row of like products with the size and price per kg or litre, so *Dried Pasta* is all pasta. A sign at the top lists what is down the aisle. Sorting applies within each shelf, not across the whole department. At New World, Specials are grouped by department too.
- **Bought, or only added:** your usual shop, your usuals, running low and buy again come only from your store account's order history, so they stay empty until you are signed in and have bought something. Putting something in the trolley only brings it up as a suggestion, with far less weight. The bin on an item in **Your usuals** takes it off, there and wherever else GCC calls it yours, and you can put it back from the bottom of that page. Your store's order history is not changed.
- **Lists:** a single shelf, search results and your usuals are lists, sorted by price, price per kg or litre, or protein per dollar.
- **Trolley:** saved on your computer while signed out. Signed in, it is your real account trolley. The bin on a line removes it, and **Clear trolley** empties the lot, both with Undo.
- **Check out** on the store's own page. GCC never places an order itself.
- **Product pages:** photos, ingredients, allergens, nutrition and the same product at the other store.
- **Everyday Rewards** (Woolworths): balance, Boosts, and using Rewards on an order.
- **Membership cards:** some prices only apply with Clubcard (New World) or an Everyday Rewards card (Woolworths). If you have no card, switch it off in **Settings → Membership cards** and GCC shows only the prices anyone pays, everywhere: shelves, specials, the trolley estimate and price history. Rewards are hidden too.
- **Settings** (bottom left): store locations, membership cards, layout, data export and updates, with Ask GCC on its own tab.
- **Data & export** (in Settings): download a store's product list as CSV or JSON.

### Ask GCC (optional)

An assistant that runs on **your own ChatGPT plan** (Go, Plus, Pro or Business), so GCC needs no API key and no server. Open **Ask GCC** beside the aisles and choose **Continue with ChatGPT**; OpenAI's sign-in page opens in your browser. The account, which model answers and your usage are under **Settings → Ask GCC** (the cog at the top of the page).

- Ask things like *three cheap dinners*, *what am I about to run out of?*, *make my trolley cheaper*, or paste a recipe link.
- It can search and browse the store you are shopping at, read product details and price history, look at what you buy often and what you have added before, your trolley, budget, dietary needs, bundles and price watches, and compare with the other store.
- It **suggests**; you press **Add** or **Swap**. It cannot change your trolley, check out or place an order.
- It can be wrong. Check what you add, and read the label for allergies.

It uses OpenAI's [ChatGPT plan usage for open-source apps](https://developers.openai.com/siwc/token-sharing-open-source), which OpenAI calls a preview. Usage and limits are managed in [ChatGPT settings](https://chatgpt.com/settings/usage).

### Saving money

- **Multibuys** are counted in your estimate, and the trolley says when one more item would complete one. The **Multi buy** button on Specials shows only those.
- **Cheaper swaps:** looks for the same kind of thing at a lower price per kg, litre or item, for everything in your trolley. Each one shows yours above the swap, what you save and how much you get. Swap or keep them one by one, or take every saving at once.
- **Price history:** GCC notes the prices it sees, so a product page can say whether a "special" really is one. History starts when you install this version.
- **Price watch:** name your price and get a notification when it is reached.
- **Budget:** a limit for the shop, shown against your total.

### Saving time

- **Shopping list:** type or paste one item per line, or paste a link to a recipe. You check the matches before anything is added.
- **Bundles:** save a trolley under a name and add it again in one click.
- **Dietary needs** (New World): only show products tagged gluten free, vegan and so on.

Fold either side panel with its arrow or the `[` and `]` keys. `/` jumps to search, which offers your recent searches. The arrow beside the logo, **Alt + ←** or a mouse's back button goes back.

## Your account and data

- You type your password into the store's own sign-in page, in a separate window that GCC's interface cannot reach into.
- Each store's sign-in session, your trolley, settings, bundles, watched prices and price history are kept only on your computer (`~/.config/GCC` on Linux, `%APPDATA%\GCC` on Windows). **Sign out** erases that store's session.
- You stay signed in after closing GCC, until the store ends the session. A New World sign-in lasts half an hour at a time, so GCC renews it by loading New World's site out of sight.
- The New World location you pick is kept, and your account trolley is moved to it. A change made on New World's own checkout page is followed.
- GCC has no server of its own and sends no analytics. It talks to the two stores, their sign-in and image services, and GitHub to look for updates. If you paste a recipe link, it fetches that one page from that website.
- **Ask GCC is the exception, and only if you sign in with ChatGPT:** what you ask, your trolley and what you have added to it before, what you buy often (from your store purchase history, when signed in to the store), saved bundles and price watches, budget, dietary needs, your store location and the products it looks up are sent to OpenAI, as the question calls for them. Your store sign-ins and name are not. Conversations are not saved on your computer. The ChatGPT sign-in is kept in `chatgpt.json` beside your other data, encrypted where your system can; signing out ends it.

## Known limits

- **Several signed-in features have had little or no testing with real accounts:** trolley syncing, checkout, Everyday Rewards, purchase history, and New World sign-in. Check your trolley on the store's page before you pay.
- Multibuy totals are worked out by GCC and **have not been checked against a member's trolley**. Most need a Clubcard.
- Price watches are only checked while GCC is open.
- Swaps and shopping-list matches are best guesses from product names. Read them before accepting.
- **Ask GCC needs a paid ChatGPT plan**, depends on a preview service from OpenAI, and has no way to answer offline.
- Dietary filters rely on New World's own tags, which many suitable products (especially fresh food) lack. **For allergies, read the label.**
- Not every product has a protein figure; fresh meat usually has none.
- The Woolworths side of multibuys, swaps and protein sorting has not been tried against the live site.
- **Without a card, Specials is short.** Neither store can leave member-only specials out, so GCC reads several pages and drops them, and at New World nearly every discount needs a Clubcard. The count there is "at least", not a total. GCC's reading of Woolworths prices without a card (the regular price is taken to be the one shown struck through) has only been tried against a stand-in, as the site was down.
- Neither store can be asked for just its multibuys, so **Multi buy** reads every special in the department or list and can take several seconds. At New World nearly every multibuy needs a Clubcard, and no more than 1,000 specials of a department can be read.
- Without a card, "Lowest price" at New World sorts the items loaded so far, because the store sorts by its card prices.
- The card setting changes what GCC shows. Signed in, the store still prices your account trolley itself.
- A Woolworths account trolley is priced for the pickup or delivery choice on the account, which you change on Woolworths' pages.
- Woolworths' aisles are not split into shelves (GCC only reads its departments and aisles), so a Woolworths department opens as aisles but an aisle is one list, and its Specials are one list.
- Finding a product at the other store is a guess unless the barcode matches.
- New World Club+ points are not shown.

## Build from source

Needs Node.js 22 or newer.

```sh
npm install
node node_modules/electron/install.js   # only if Electron was not downloaded
npm start                               # run from source
npm run dist                            # Linux builds into dist/
npm run dist:win                        # Windows builds (needs Wine on Linux)
npm run install:local                   # Linux: add the built AppImage to your app menu
```

```sh
npm test        # offline tests
npm run smoke   # real requests to both stores, to check they still behave
node scripts/assistant-cli.mjs login            # try the assistant without the window
node scripts/assistant-cli.mjs ask "Plan three cheap dinners"
```

### Publishing a release

Installed copies only see a published (not draft or pre-release) release in a
**public** repository.

1. In `CHANGELOG.md`, move what is under **Unreleased** to a heading for the new
   version, such as `## [2.1.0] - 2026-12-20`, and update the links at the bottom.
2. Merge that, then tag it and push the tag: `git tag v2.1.0 && git push origin v2.1.0`.

The [Release workflow](.github/workflows/release.yml) builds the Windows and Linux
files, takes the version from the tag and the notes from the changelog, and
publishes the release with `SHA256SUMS.txt` and the files the updater reads.
Nightly tags are skipped.

A [daily workflow](.github/workflows/smoke.yml) runs `npm run smoke` and opens an
issue if the stores stop answering as expected.

## Website

The product site is in [`website/`](website/README.md).

## Licence

[MIT](LICENSE). The Archivo typeface is under the SIL Open Font License.

## Code layout

| Path | Contents |
| --- | --- |
| `src/core/` | Store adapters, accounts, trolley, pricing, price history, recommendations, and the assistant (`chatgpt.js` signs in, `responses.js` calls the model, `shoptools.js` is what it can do, `assistant.js` runs it). Plain Node, no Electron. |
| `src/main/` | Windows, store sign-in sessions and the bridge to the interface. |
| `src/renderer/` | Interface in plain HTML, CSS and JavaScript. Typeface: Archivo (SIL OFL). |
| `docs/research.md` | How the two sites work, what has been verified, and the legal status. |
| `docs/performance.md` | Memory, start-up and smoothness figures, what was done about them, and how to measure again (`npm run bench`). |
| `scripts/bench/` | The benchmark: the real app in headless Electron against a stand-in New World. |
