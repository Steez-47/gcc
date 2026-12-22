# Changelog

All notable changes to GCC (Grocery Cart Compare) are listed here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions
follow [Semantic Versioning](https://semver.org/). Nightly builds are not listed.

## [Unreleased]

In Nightly builds, not yet in a release.

## [3.2.0] - 2026-12-22

### Added

- **Price at every store:** see what your shopping list costs at each store side by side, change any match, then carry on at the store you choose.
- Type an amount: select the number between **−** and **+**, in the trolley, on a shelf or in a list. For loose food, **750g** and **1.5** both work. Hold either button to keep going.
- **Print** in the trolley turns it into a list to take shopping, grouped by department. Print it, copy it as text or save it as a PDF.
- **Compact** shows about twice as many products on a laptop screen. Use the grid button beside the sort buttons, or **Settings → Layout → Product size**.
- Removing several things one after another leaves an **Undo** for each. **Ctrl+Z** undoes the latest.
- Setting up GCC asks whether you have a Clubcard and an Everyday Rewards card, so it shows the prices you would pay from the start.
- A **Help** tab in Settings (**F1** or **?**) lists the keyboard shortcuts, says what is new and links to where to report a problem. After an update, GCC offers to show what changed.
- Right-click text for cut, copy and paste, in the stores' own windows too.

### Changed

- GCC opens onto today's specials straight away when you have already had it open that day, then updates them if they are more than 15 minutes old. Yesterday's prices are never shown.
- The Linux AppImage opens its window sooner, including after **Restart to update**.
- The first launch shows products sooner too. GCC asks for them while its window is still opening.
- One shopping list for every store. It stays until you add the items or clear it, even after closing GCC, and what you leave unticked stays on it.
- The trolley shows each item's pack size, and the shopping list's choices show sizes and prices, so two milks with the same name can be told apart.
- The bin and **Save for later** on a trolley line are always in sight, not only under the pointer.
- The window opens where you left it, at the size you left it.
- A new search starts in the store's own order instead of the order picked for the last one.
- When a store is down, its page says what is still safe on your computer, and the shopping list offers to look at the other store.
- **Ctrl+=** makes everything bigger without Shift, and so does **+** on the number pad with **Ctrl**.
- Messages wait while the pointer is on them.

### Fixed

- "Toilet paper" on a shopping list finds toilet tissue, not paper towels.
- Comparing with a store that is down no longer says which area its prices are for.

## [3.1.0] - 2026-12-14

### Added

- Press **Ctrl+F** to find an item in your trolley, even inside a folded bundle. **Enter** and **Shift+Enter** move between matches. **Escape** takes you to the selected product.
- Bundles now expand in the trolley. The bin beside a bundle removes all its current items in one go, with **Undo**. The saved bundle stays available.
- Use **Alt+←** and **Alt+→** or the side buttons on a mouse to go back and forward. GCC remembers your place in recent searches, aisles and Home shelves.
- Press **Ctrl+K** or **/** to search. Recent searches narrow as you type. Remove just one with its cross or highlight it with the arrow keys and press **Delete**.

### Changed

- Long product lists and the Home feed keep fewer controls in memory. Changing one quantity leaves unrelated trolley rows alone.
- Saving and exporting large catalogues uses smaller batches. GCC checks the export is complete before replacing your chosen file.
- Store selection works with the arrow keys and matches names with or without macrons. If a shop is offline during setup, you can start at the other one and choose the missing location later.

### Fixed

- Shopping lists and recipes read weights such as **1/2 kg** and **1½ kg** correctly. Sold-out items and items without current prices stay out of the choices.
- The shopping list estimate updates when you change the trolley from a product page. Searches stop after repeated store failures and keep the remaining lines for another try.
- Repeated products from the same page appear only once. Protein per dollar is recalculated for the prices in the current list.
- Closing a product page returns keyboard focus to the panel underneath. Late replies from a previous store or account no longer replace the current shelves or purchase cards.

## [3.0.0] - 2026-12-13

### Added

- Review and copy matched items to another store from Compare, keeping the original trolley intact.
- Shopping lists show quantities already in the trolley, estimate the extra cost and keep unmatched items for later.
- Save trolley items for later and restore them after a fresh stock check.
- Review a set of cheaper swaps to bring an over-budget trolley within the spending limit.
- See changes in line prices since the last session for the same quantities and units.
- A **Glass** look, chosen under **Settings → Layout**: lighter and rounder, with floating panels on a soft wallpaper and the Inter typeface. It draws with no blur, filters or animated layout, so it is as easy on an old laptop as Classic, which stays the default. Both can be folded the same way.
- A **kg / ea** switch on loose food that the store also sells by the item, such as onions at New World. By the item the price is for one of average weight, and the store charges what it weighs.
- Ask GCC, an optional assistant that runs on your own ChatGPT plan. It suggests
  things to add or swap and cannot change your trolley or check out.
- Home picks from what you have had in your trolley.
- A **Multi buy** filter on Specials, showing only what gets cheaper when you buy more than one.
- Compare products and trolleys across New World, Woolworths and the optional Clearance tab. Each store shows its own matched items and totals, so you can still compare when another store is down.
- Ask GCC can say whether what is in your trolley is cheaper at a store you have added, Clearance included. It counts only the very same product, by barcode or by brand, name and size, and says when it is a different pack size.
- Clear trolley, which empties the whole trolley at once, with Undo.
- Remove anything from Your usuals that is not a usual of yours, and put it back later.
- Choose which stores Ask GCC may use. It uses only the one you are shopping at until you add others, with **+** beside the question box or in **Settings → Ask GCC**.
- An experimental Clearance tab, turned on in Settings, that shops CrackerJack (food only) and Reduced to Clear as one. It has its own home page and aisles, CrackerJack's specials and multi buys, filters by shop and best-before date, shopping lists, bundles, price watches and cheaper swaps. It keeps its own trolley on your computer, with a button for each shop that fills that shop's cart in a GCC window for you to check out. Ask GCC works there too.

### Changed

- Refreshed app and installer icons with the new GCC brand and Penny illustrations.
- Lower memory use across product lists, shelves and cross-store comparisons, with bundled release builds for faster start-up.
- Your usual shop, your usuals, running low and buy again come only from your
  store account's order history. Things only added to the trolley are weaker
  suggestions.
- Product pages, the trolley and Ask GCC use the same barcode and pack checks. Ask GCC shows the paired listings and keeps other sizes and sold-out items out of savings and cross-store swaps.
- Packs of 500 g or less show their unit price per 100 g instead of per kg.
- The arrows for the biggest drops sit above the row they scroll.
- First run asks for your Woolworths and your New World store before you start shopping. If either was never chosen, GCC says so and offers to set it.
- Opening the other store's product no longer switches stores. You can look at it and add it to that store's trolley, and switching is its own button.

### Fixed

- The smallest window shows two products side by side instead of one.
- On smaller or scaled screens the window no longer opens behind the taskbar, which hid the Ask GCC chat box.
- The welcome screen no longer leaves the covered header reachable from the keyboard.
- The end of an Ask GCC answer, or all of a very quick one, could be dropped before it showed.
- Hardened account sessions, trolley sync, cheaper-swap pricing across shared deals, and Linux desktop icon updates.

## [2.0.0] - 2026-12-10

### Added

- A home feed that carries on as you scroll, with everyday essentials from the
  store's best sellers and lists of what is running low, cheaper or at your price.
- Browsing by aisle and shelf, with New World specials grouped by department.
- Membership card settings: switch off Clubcard or Everyday Rewards to see only
  the prices anyone pays.
- A back button, recent searches, sort buttons and Undo for removed trolley lines.
- Nightly builds, turned on in Settings.

### Changed

- Cheaper swaps is rebuilt: yours is shown above the swap, and swaps are the
  same sort of thing for about as much.
- Faster start-up and browsing, and less memory use on older laptops.
- One plain message with **Try again** when a store is not answering.

### Fixed

- Store sign-ins and the chosen New World location are kept across restarts.
- Faster detection that you have signed in.
- Resizing the window no longer moves your place, and lists sorted on your
  computer no longer reshuffle as you scroll.

## [1.2.0] - 2026-12-09

### Added

- Multibuys counted in the trolley estimate.
- Cheaper swaps, price history, price watches and a budget.
- Sorting by protein per dollar.
- Shopping lists from typed or pasted items or a recipe link, and bundles.
- Dietary needs filters at New World.
- A Settings screen with data export and **Check for updates**.

## [1.1.0] - 2026-12-09

### Added

- Updates from GitHub releases. The Windows installer and the AppImage install
  them; the portable exe and the tar.gz link to the download page.

## [1.0.0] - 2026-12-06

### Added

- Shop at New Zealand Woolworths or New World from one desktop app, for Linux
  and Windows.
- Home page, browsing and search with your local store's prices.
- Account trolleys with checkout on the store's own page.
- Woolworths Everyday Rewards, product details and the same product at the other
  store.
- CSV and JSON export.

[Unreleased]: https://github.com/Steez-47/gcc/compare/v3.2.0...main
[3.2.0]: https://github.com/Steez-47/gcc/compare/v3.1.0...v3.2.0
[3.1.0]: https://github.com/Steez-47/gcc/compare/v3.0.0...v3.1.0
[3.0.0]: https://github.com/Steez-47/gcc/compare/v2.0.0...v3.0.0
[2.0.0]: https://github.com/Steez-47/gcc/compare/v1.2.0...v2.0.0
[1.2.0]: https://github.com/Steez-47/gcc/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/Steez-47/gcc/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/Steez-47/gcc/releases/tag/v1.0.0
