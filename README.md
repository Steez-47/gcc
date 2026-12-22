<img src="assets/icon.svg" width="72" height="72" alt="">

# GCC

A desktop app for grocery shopping at New Zealand **Woolworths** or **New World**,
for Linux and Windows. Pick a store, fill your trolley, sign in to your own
account and check out on the store's own page.

If one supermarket is offline during setup, choose the other one to start.
You can set the missing location later under **Settings → Shopping**. Setup also
asks whether you have a Clubcard or an Everyday Rewards card, since that decides
which prices you would pay.

> **Unofficial.** GCC is not affiliated with, endorsed by or supported by
> Woolworths, New World, Foodstuffs, CrackerJack or Reduced to Clear. Their names
> and trademarks belong to them.
> The app relies on the undocumented services their websites use, which can change
> or be blocked at any time. Check the stores' terms before using it; you use it
> at your own risk.

## Download

Get the latest build from the [Releases](https://github.com/Steez-47/gcc/releases) page.

| System | File | Notes |
| --- | --- | --- |
| Windows 10/11 (64-bit) | `GCC-…-windows-setup.exe` | Installer |
| Windows 10/11 (64-bit) | `GCC-…-windows-portable.exe` | Runs without installing |
| Linux (64-bit) | `GCC-…-linux-x86_64.AppImage` | `chmod +x`, then run. Needs FUSE. |
| Linux (64-bit) | `GCC-…-linux-x64.tar.gz` | Unpack and run `gcc-desktop` |

The builds are **not code-signed**. Windows SmartScreen will warn the first time
(**More info → Run anyway**). On distributions that restrict unprivileged user
namespaces, such as recent Ubuntu, the Linux builds may refuse to start.
`SHA256SUMS.txt` on each release lets you check a download.

### Updates

GCC looks at GitHub for a newer release shortly after starting and every few
hours. **Settings → Data & updates → Check for updates** looks straight away.

- **Windows installer and AppImage:** the update downloads in the background and
  installs when you quit, or straight away with **Restart to update**. An AppImage
  with a version in its file name is replaced by one named for the new version.
- **Portable exe and tar.gz:** **Get the update** opens the download page.

After an update GCC offers to show what changed. **Settings → Help → What’s new** has
it at any time.

Version 1.0.0 has no updater, so move from it to a later version by hand.

### Nightly builds

Turn on **Settings → Data & updates → Try new versions early (Nightly)** (1.2.1 or later) to get changes before they
are released. Every change pushed to `main` is built by the
[Nightly workflow](.github/workflows/nightly.yml) and published as a GitHub
*pre-release*, which GCC ignores unless Nightly is on. The last five are kept.
Turning it off again keeps the build you have until a newer release is out.

## What it does

- **Home:** what needs a look today, your usual shop in one click, things you are about to run out of, the week's biggest price drops, things you buy that are on special, ideas that go with your trolley, everyday essentials from the store's best sellers, picks from what you have had in your trolley, deals by aisle and, when the sidebar is folded, a button for every aisle, then a feed that carries on as you scroll: one shelf of the store after another, the popular ones first, with collections of specials in between.
- **Browse** the store the way you would walk it. A department opens as its aisles and an aisle as its shelves, each one a labelled row of like products with the size and price per kg or litre, so *Dried Pasta* is all pasta. A sign at the top lists what is down the aisle. Sorting applies within each shelf, not across the whole department. At New World, Specials are grouped by department too.
- **Bought, or only added:** your usual shop, your usuals, running low and buy again come only from your store account's order history, so they stay empty until you are signed in and have bought something. Putting something in the trolley only brings it up as a suggestion, with far less weight. The bin on an item in **Your usuals** takes it off, there and wherever else GCC calls it yours, and you can put it back from the bottom of that page. Your store's order history is not changed.
- **Lists:** a single shelf, search results and your usuals are lists, sorted by price, price per kg or litre, or protein per dollar.
- **Trolley:** saved on your computer while signed out. Signed in, it is your real account trolley. If the store accepts only part of a quantity at sign-in, GCC keeps the original request on this computer and retries it on refresh. To set an amount, use **−** and **+**, hold one to keep going, or select the number and type it (`750g` and `1.5` both work for loose food). The bin on a line removes it, and **Clear trolley** empties the lot. Each has its own Undo for a short while, and **Ctrl+Z** presses the latest. Use the bookmark beside a line to **Save for later**. Restore checks availability and brings the quantity back up to the saved amount. Saved items are kept on this computer for each retailer.
- **Price changes** appears in the trolley when comparable lines cost more or less than last session. Expand it to see the old and new totals. Only unchanged quantities and units at the same location, card setting and sign-in state count.
- **Print** in the trolley makes a list to take to the shop, grouped by the store's departments. Print it, copy it as text for your phone, or save it as a PDF, with or without prices. Neither store says which numbered aisle anything is in, so the list does not either.
- **Check out** on the store's own page. GCC never places an order itself.
- **Product pages** show photos, ingredients, allergens, nutrition and prices at the other enabled stores. Open a match to check the label or add it to that store’s trolley.
- **Compare** in the trolley checks up to 60 lines against each other enabled store. Select a store to see both totals for the items it could supply, including multibuys. Check the matched count before comparing totals, as each store may carry a different set of items. If one store is down, the others still work and you can retry that store separately. **Review copy** lets you choose matching items to copy before switching stores. The preview uses the destination trolley known to GCC. After confirmation GCC checks the supermarket account, keeps higher quantities and leaves the original trolley intact. Different pack sizes and unmatched items stay out of the copy.
- **Everyday Rewards** (Woolworths): balance, Boosts, and using Rewards on an order.
- **Membership cards:** some prices only apply with Clubcard (New World) or an Everyday Rewards card (Woolworths). If you have no card, switch it off in **Settings → Shopping → Membership cards** and GCC shows only the prices anyone pays, everywhere: shelves, specials, the trolley estimate and price history. Rewards are hidden too.
- **Settings** (bottom left): store locations, membership cards, layout, data export and updates, with Ask GCC and Help on their own tabs. **Layout** has the **Classic** or **Glass** look and the size of products: **Compact** fits about twice as many on a laptop screen. The grid button beside the sort buttons switches it too.
- **The window** opens where you left it, at the size you left it. On Wayland the desktop chooses the place.
- **Data & export** (in Settings): download a store's product list as CSV or JSON.

### Clearance tab (experimental)

Turn on **Settings → Shopping → Experimental → Clearance tab** for a third tab that shops
[CrackerJack](https://www.crackerjack.co.nz) and
[Reduced to Clear](https://reducedtoclearonline.co.nz) together, as though they
were one shop. It is off unless you turn it on, and may break.

It works much like the supermarket tabs:

- A **home page** with the biggest drops, what has just arrived at Reduced to Clear, what is popular, deals by aisle and shelves that carry on as you scroll.
- **Aisles** (chocolate, lollies, chips, drinks and so on), search, and sorting by price or unit price.
- **Specials** and **Multi buy**. These are CrackerJack's: Reduced to Clear shows no former prices.
- **Filters** (bottom left): one shop or both, and hide what is past its date.
- Shopping lists, bundles, price watches, price history and cheaper swaps.
- **Ask GCC**, if you use it (below).

Things to know:

- From CrackerJack you get its grocery and confectionery shelves, including the seasonal sweets. Its household, health, pet and other goods are left out.
- All of Reduced to Clear's online shop can be searched, but only its food is in the aisles. It is placed there by what its name says, so some of it will be on the wrong shelf.
- Each item says which shop it is from. Reduced to Clear's show their best-before date where the shop gives one, and many are **past it** (“Past BB”).
- The trolley is kept on your computer, split by shop. **Check out at CrackerJack** and **Check out at Reduced to Clear** each put that shop's items in its cart, in a GCC window like a supermarket's checkout, where you can sign in or check out as a guest. You pay on their pages, once for each shop.
- Pressing the button again makes that cart match your list, so anything else in it is taken out. What you change or buy in the window does not come back to GCC's trolley.
- GCC tells you what a shop could not take: sold out, fewer in stock than you asked for, or only available in CrackerJack's own shops. CrackerJack sometimes asks you to prove you are a person; answer it in its window, then press the button again.
- With no account there are no usuals or order history (**Add again** offers what you have had in this trolley) and neither shop gives allergen or nutrition information. **Compare** works in both directions and respects your Clearance shop and date filters.

### Ask GCC (optional)

An assistant that runs on **your own ChatGPT plan** (Go, Plus, Pro or Business), so GCC needs no API key and no server. Open **Ask GCC** beside the aisles and choose **Continue with ChatGPT**; OpenAI's sign-in page opens in your browser. The account, which model answers and your usage are under **Settings → Ask GCC** (the cog at the top of the page).

- Ask things like *three cheap dinners*, *what am I about to run out of?*, *make my trolley cheaper*, or paste a recipe link.
- It can search and browse the store you are shopping at, read product details and price history, and look at what you buy often and what you have added before, your trolley, budget, dietary needs, bundles and price watches.
- **It uses only that store unless you say otherwise.** Press **+** beside the question box to add Woolworths, New World or Clearance (once its tab is on), or switch them on under **Settings → Ask GCC**. A store you add stays added until you remove it. With more than one it can search them all; suggestions are grouped by store and each **Add** goes into that store's trolley.
- **Is it cheaper somewhere else?** With another store added, ask about one product or the trolley. Open the comparison in the answer to see each pair of listings, sizes, prices and how GCC matched them. GCC checks barcodes where available and otherwise looks for the same brand, name and pack size. It reports other pack sizes separately by unit price. Only available same-size matches count toward savings or qualify for a cross-store swap.
- It **suggests**; you press **Add** or **Swap**. It cannot change your trolley, check out or place an order.
- It can be wrong. Check what you add, and read the label for allergies.

It uses OpenAI's [ChatGPT plan usage for open-source apps](https://developers.openai.com/siwc/token-sharing-open-source), which OpenAI calls a preview. Usage and limits are managed in [ChatGPT settings](https://chatgpt.com/settings/usage).

### Saving money

- **Multibuys** are counted in your estimate, and the trolley says when one more item would complete one. The **Multi buy** button on Specials shows only those.
- **Cheaper swaps:** looks for the same kind of thing at a lower price per kg, litre or item, for everything in your trolley. Each one shows yours above the swap, what you save and how much you get. Swap or keep them one by one, or take every saving at once.
- **Price history:** GCC notes the prices it sees, so a product page can say whether a "special" really is one. History starts when you install this version.
- **Price watch:** name your price and get a notification when it is reached.
- **Budget:** a limit for the shop, shown against your total. When over budget, review the fewest like-for-like swaps needed at the quoted savings. GCC stops applying them once the trolley meets the budget. Store pricing and combined deals may change the result.

### Saving time

- **Shopping list** accepts one item per line or a link to a recipe. You can include quantities and weights such as `2 x milk 2L`, `1/2 kg mince` or `1½ kg potatoes`. GCC searches up to 40 items at a time and keeps the rest for your next search. Check the matches and estimated extra cost before adding. GCC combines duplicate requests and only tops up what you need. Unmatched items, failed additions and anything you leave unticked stay on the list.
- **One list for every store:** the list is kept on this computer until you add it or clear it, whichever store you are at. **Price at every store** looks it up at each one you use and shows the totals side by side. Only what every supermarket has is compared, so check how many items that is, and look through the matches: it points out pairs that come in different amounts. **Shop at** carries your choices on to that store to check and add. The Clearance tab's shops stock too little to be ranked against two supermarkets, so there they are only totalled.
- **Bundles:** save a trolley under a name and add it again in one click. Expand the bundle in your trolley to see or edit its products. The bin beside the bundle name removes all its current products, including their full quantities, with one **Undo**. The saved bundle stays available. Shared products appear once, under the most recently added bundle. GCC tells you which items were unavailable or short.
- **Dietary needs** (New World): only show products tagged gluten free, vegan and so on.

### Keyboard shortcuts

| To | Press |
| --- | --- |
| Search the store | **Ctrl+K** or **/** |
| Choose a recent search | **↑** or **↓**, then **Enter** to search or **Delete** to remove it |
| Find an item in the trolley | **Ctrl+F**, then **Enter** for the next match or **Shift+Enter** for the previous one |
| Go to the matching trolley item | **Escape** while finding |
| Undo what was just removed | **Ctrl+Z** |
| Go back or forward | **Alt+←** or **Alt+→**, or the side buttons on your mouse |
| Fold or unfold the aisles or trolley | `[` or `]` |
| Make everything bigger or smaller, or go back | **Ctrl+=**, **Ctrl+−** or **Ctrl+0** |
| See these in GCC | **F1** or **?** |

GCC stores up to six recent searches on this computer and filters them as you type.
Finding a trolley item opens its bundle if needed and leaves the total unchanged.
The trolley also shows a search button once it has six different items.

## Your account and data

- You type your password into the store's own sign-in page, in a separate window that GCC's interface cannot reach into.
- Each store's sign-in session, your trolley, shopping list, settings, bundles, watched prices and price history are kept only on your computer (`~/.config/GCC` on Linux, `%APPDATA%\GCC` on Windows). **Sign out** erases that store's session.
- To open quickly, GCC also keeps the stores' lists of locations and aisles, and the specials and best sellers it last read, in the `last-seen` folder there. Nothing in it comes from your account, and you can delete it at any time.
- You stay signed in after closing GCC, until the store ends the session. A New World sign-in lasts half an hour at a time, so GCC renews it by loading New World's site out of sight.
- The New World location you pick is kept, and your account trolley is moved to it. A change made on New World's own checkout page is followed.
- GCC has no server of its own and sends no analytics. It talks to the two stores, their sign-in and image services, and GitHub to look for updates, and to CrackerJack and Reduced to Clear if you turn on the Clearance tab. If you paste a recipe link, it fetches that one page from that website.
- **Ask GCC is the exception, and only if you sign in with ChatGPT:** what you ask is sent to OpenAI, along with the products it looks up and, for each store you let it use, your trolley and what you have added to it before, what you buy often (from your store purchase history, when signed in to the store), saved bundles and price watches, budget, dietary needs and your store location, as the question calls for them. Your store sign-ins and name are not. Conversations are not saved on your computer. The ChatGPT sign-in is kept in `chatgpt.json` beside your other data, encrypted where your system can; signing out ends it.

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
- **The Clearance tab is experimental.** Sorting by unit price sorts the items loaded so far. CrackerJack sorts by the price before a special, so a marked-down item can move up the list as more loads. Its item count can be a little high. Where its unit price for a multipack does not fit the weight in the name, none is shown. Either shop can change its site or turn GCC away; if one does, the other is still shown.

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

[MIT](LICENSE). The Archivo and Inter typefaces are under the SIL Open Font License.

## Code layout

| Path | Contents |
| --- | --- |
| `src/core/` | Store adapters, accounts, trolley, pricing, price history, recommendations, and the assistant (`chatgpt.js` signs in, `responses.js` calls the model, `shoptools.js` is what it can do, `assistant.js` runs it). Plain Node, no Electron. |
| `src/main/` | Windows, store sign-in sessions and the bridge to the interface. |
| `src/renderer/` | Interface in plain HTML, CSS and JavaScript. Typefaces: Archivo and Inter (SIL OFL). |
| `docs/research.md` | How the two sites work, what has been verified, and the legal status. |
| `docs/performance.md` | Memory, start-up and smoothness figures, what was done about them, and how to measure again (`npm run bench`). |
| `scripts/bench/` | The benchmark: the real app in headless Electron against a stand-in New World. |
