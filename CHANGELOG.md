# Changelog

All notable changes to GCC (Grocery Cart Compare) are listed here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions
follow [Semantic Versioning](https://semver.org/). Nightly builds are not listed.

## [Unreleased]

In Nightly builds, not yet in a release.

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

[Unreleased]: https://github.com/Steez-47/gcc/compare/v3.0.0...main
[3.0.0]: https://github.com/Steez-47/gcc/compare/v2.0.0...v3.0.0
[2.0.0]: https://github.com/Steez-47/gcc/compare/v1.2.0...v2.0.0
[1.2.0]: https://github.com/Steez-47/gcc/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/Steez-47/gcc/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/Steez-47/gcc/releases/tag/v1.0.0
