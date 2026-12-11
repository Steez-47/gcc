# How the two stores can be used as APIs

Tested against the live sites on 6 December 2026. Neither company offers a public
API; these are the JSON endpoints their own websites use. They are undocumented
and can change without warning. `npm run smoke` shows quickly whether they have.

## Approach

| Option | Verdict |
| --- | --- |
| Call the sites' JSON endpoints directly | **Chosen.** Both answer plain HTTP requests with no login. Structured data, fast. |
| Parse the HTML pages | Rejected. Slower, breaks with any redesign, and New World's pages returned 403 to a plain request. |
| Embed the websites in browser views | Rejected. Shows the sites but cannot combine or compare their data. |

Browsing requests are identified as `GCC/1.0 (desktop app)`. Account requests go
through the app's own browser session, with that browser's normal identity.
Woolworths reset `curl`'s HTTP/2 connections, while HTTP/1.1 (what Node's
`fetch` uses) worked.

## Woolworths NZ (`https://www.woolworths.co.nz/api/v1`)

Every request sends `x-requested-with: OnlineShopping.WebApp`.

| Purpose | Request |
| --- | --- |
| Search | `GET /products?target=search&search=milk&page=1&size=48` |
| Browse | `GET /products?target=browse&dasFilter=Department;;fridge-deli;false&dasFilter=Aisle;;milk;false` |
| Specials | `GET /products?target=specials` |
| Product detail | `GET /products/{sku}` |
| Department tree | `GET /shell`, under `mainNavs` > `Browse` |
| Pickup stores | `GET /addresses/pickup-addresses` |
| Choose store | `PUT /fulfilment/my/pickup-addresses` `{"addressId": n}` with session cookies and `x-xsrf-token` |

- `size` up to 120. Browse results stop at 10,000, so a full download goes department by department.
- Prices are dollars. With `isClubPrice`, `salePrice` needs a rewards card.
- Search and detail both include the barcode.
- Server-side price sorting of searches gave inconsistent totals, so the app sorts locally instead.
- With no store chosen the site assumes a default delivery area (Glenfield in testing).
- Loose food also sold by the item has `supportsBothEachAndKgPricing: true`, `unit: "Kg"` and `averageWeightPerUnit` in kg. **Not tried against the site**: taken from sample responses in public repositories. Its trolley keys the two as `{sku}-KG` and `{sku}-EA`.

## New World (`https://api-prod.newworld.co.nz/v1/edge`)

`POST https://www.newworld.co.nz/api/user/get-current-user` returns an anonymous
token valid for 30 minutes, sent as `Authorization: Bearer …`.

| Purpose | Request |
| --- | --- |
| Stores | `GET /store` |
| Category tree | `GET /store/{storeId}/categories` |
| Search, browse, specials | `POST /search/paginated/products` |
| Product detail | `GET /store/{storeId}/product/{productId}` |
| Images | `https://a.fsimg.co.nz/product/retail/fan/image/400x400/{number}.png` |

- Filters are Algolia syntax: `stores:{id}`, `category0NI:"Pantry"`, `onPromotion:{id}`. The suffix is the store's region (`NI` or `SI`).
- 50 results per page and 1,000 per query at most. A full download splits by category until each slice fits.
- Prices are cents. `cardDependencyFlag` marks Clubcard prices; `threshold > 1` is a multibuy.
- Only the detail endpoint has the barcode (field `sku`), and its `promotions` field holds no prices.

Checked on 9 December 2026:

- `sortOrder` accepts `PRICE_ASC`, `PRICE_DESC`, `UNIT_PRICE_ASC`, `UNIT_PRICE_DESC`, `AOV_RANK_ASC` and `NI_`/`SI_POPULARITY_ASC`. `PRICE_ASC` sorts by the price shown; `UNIT_PRICE_ASC` mixes per-kg, per-litre and per-each.
- Dietary tags filter with `productFacets:"Gluten Free"`. Fruit & Vegetables returned nothing for it, so an untagged product is not an unsuitable one.
- A promotion has `promoId`, `rewardValue` (the total for `threshold` items), `threshold`, `limit`, `multiProducts`, `cardDependencyFlag` and `bestPromotion`.
- Every multibuy among 1,000 specials needed a Clubcard, and a visitor's trolley does not apply card prices. So **how multibuys are charged is unverified**: GCC assumes that products sharing a `promoId` with `multiProducts` can be mixed, and that `limit` counts items (`src/core/pricing.js`).
- `decorateProducts` takes 100 ids at a time and returns promotions and categories.
- Loose food also sold by the item has `saleType: "BOTH"`, with `variableWeight.averageWeight` in grams; its price is per kg. Checked on 11 December 2026 on a visitor's trolley: `sale_type: "UNITS"` is charged at that average weight (3 onions of 180 g at $3.99 a kg is $2.15), and replaces any `WEIGHT` line of the same product.
- Nutrition is in `nutritionalInfo` on the detail endpoint (`noServesPerPack`, `nutrients[]` per 100 g/ml and per serving). Fresh meat had none.

## Accounts, trolleys and checkout

Each store has its own persistent browser session. Sign-in and payment happen on
the store's own pages; the app reads the account and trolley through that session.

| | Woolworths | New World |
| --- | --- | --- |
| Sign in | `https://www.woolworths.co.nz/auth/login` (goes to `auth.woolworths.co.nz`) | `https://login.clubplus.co.nz/?banner=MNW&channel=WEB&callback_url=…/auth/callback` |
| Am I signed in? | `GET /auth/profile` (401 when not) | roles inside the token from `get-current-user` (`ANONYMOUS` when not) |
| Read trolley | GraphQL `customerCart` at `/api/graphql` | `GET /v1/edge/cart` |
| Set quantity | GraphQL `setCartLineItemQuantity`, `{variantKey: "282819-EA" or "…-KG", quantity}` | `POST /v1/edge/cart` `{products:[{productId, quantity, sale_type}]}`; grams for `WEIGHT`; 0 removes |
| Set trolley store | on Woolworths' pages | `POST /v1/edge/cart/store/{storeId}`, needed before the first item |
| Checkout page | `/cart` | `/shop/shopping-cart` |

### What has and has not been verified (6 December 2026)

- **Confirmed by the owner with a real account:** signing in on the Woolworths page.
- **Verified live:** New World's trolley as an anonymous visitor (add, change, remove, weighed items, assigning a store). Reading an empty Woolworths trolley. Both sign-in pages open inside the app.
- **Partly verified:** Woolworths refuses visitors with `banned for cart type 'GuestCart'`, which shows the server accepts the shape of the request, not that it works for a member.
- **Not verified, needs a real account:** New World sign-in, Woolworths adding and weighed quantities, New World's member trolley, and both checkout pages when signed in.

## Everyday Rewards (Woolworths)

All through `/api/graphql` with the signed-in session.

| Purpose | Operation |
| --- | --- |
| Balance and points | `me { loyaltyBalance { displayBalance … redeemableBalance … } }` |
| Boosts | `availableBoostOffers`; switch on with `boostOffers(offerIds)` |
| What the trolley earns, and what can be spent | `customerCart { rewardsEstimated, rewardsEligibility, checkout }` |
| Spend on this order | `setCartRewardsValue({rewardsValueAsCents})`; `0` removes it |

Checked as a visitor on 6 December 2026: the live server accepts the shape of each
request and refuses it only for not being signed in (trolley rewards read back
empty). The values a member gets, including the wording of offer states, are
**not verified**. Nothing is boosted or spent unless the shopper clicks it. New
World's Club+ points have not been looked into.

## Purchase history and the home page

| | Woolworths (`/api/graphql`) | New World (`/v1/edge`) |
| --- | --- | --- |
| The store's own "buy again" | `My.products(searchInput: {byBuyAgain: {sortBy: FREQUENCY}})` | `POST /order/previousPurchases`, then `decorateProducts` |
| Past orders | `orders(input)`, then `order(orderNumber)` for the lines | `GET /order/paged`, then `/order/{id}` or `/order/instore?orderId=` |

As a visitor, Woolworths' buy-again returns nothing and its orders are refused;
New World's previous purchases returns nothing and its orders answer 401. **None
of this has been read from a real account.** In particular the field holding a
New World order's date is a guess (`orderDate` in `src/core/accounts.js`).

The rules are in `src/core/recommend.js`:

- **Bought or only added:** only the account's records count as bought. What was only put in the trolley is offered as a pick, and comes after bought things in the feed order and in list matching.
- **Running low:** needs two or more purchases on different days; shown once 75% of the median gap has passed, dropped after three gaps.
- **Biggest drops:** ranked by percentage off, then dollars saved, with at most one per brand and three per aisle at first.
- **Goes with your trolley:** a hand-written list of pairings, searched in the store. It is not a store's own recommendation engine.
- Alcohol and tobacco are never recommended.

## Price history, lists and recipes

- Neither store publishes past prices, so GCC keeps its own record, per store, of what it has been shown (`src/core/prices.js`).
- Recipe links are read from the page's schema.org `Recipe` block. Only public `https` addresses are fetched, including after redirects. Some sites refuse the request.
- A swap needs a lower price per kg, litre or item, and is one of three sorts (`src/core/swaps.js`): it costs less for at least 90% as much; it costs less for a smaller amount (70% or more); or it costs more for a good deal more. Only the first sort counts towards the total and **Swap all**, so that figure is what comes off the till.
- Whether two products are the same kind of thing is judged from their names: flavour, fat, cut, form and the like must agree (`src/core/alike.js`). The word lists are hand-written and will miss things.
- At New World only the first 50 products of a shelf are read, cheapest per unit first. For 35 real products on longer shelves, reading two more pages changed none of the suggestions.

## Clearance shops (experimental, looked at 11 December 2026)

**CrackerJack** (`https://www.crackerjack.co.nz`), its own site, no published API.

- `GET /api/collection/nz?p=1&q=milk&f[category][]=17&f[category][]=4&s[relevance]=desc` is what its search page asks. Without `q`, `cid=83` is everything and `s[popular]=desc` orders it. Several `f[category][]` are OR'd. Food: 17 Grocery, 4 Confectionery, 372, 376, 584 and 813 the seasonal sweets.
- Pages are 24, though some come back shorter. A page past the last repeats the last.
- `s[price]=asc` orders by `baseunitprice`, the price before any special.
- Multibuys are `variants[].upsell` with `type: "multibuy"`; items sharing `upselloptions[].saleid` count together.
- `cid` narrows what the filters pick: `cid=83` with an aisle's number is that aisle, and `cid=619` (Price Drop) is the markdowns, about 108 of them food.
- Each product lists its categories in `stylecolour.categoryids`. The numbers used for aisles are in `src/core/clearanceaisles.js`.
- There is no filter for multibuys (a filter it does not know gets HTTP 422) and no way to ask for bigger pages.
- `quantitativePricing` is its own unit price. Some multipacks are wrong: where the name gives the whole pack's weight (“153g 12pk”), it is multiplied by 12 again. GCC drops a unit price that does not fit the name. On a multipack, `size` holds one piece.
- There is no endpoint for one product. Its page holds it as `window.product = {…};`, in plain JSON.
- Photos are over 1 MB unless asked with `?width=400&height=400&fit=bounds`.
- It lists no ingredients, allergens or nutrition.
- Plain `curl` was answered HTTP 406; Node and Chromium were answered.

**Reduced to Clear** (`https://reducedtoclearonline.co.nz`), Shopify. `reducedtoclear.co.nz` is only a brochure.

- `GET /products.json?limit=250&page=N` is the whole range (219 products), and `/collections/{handle}/products.json` a part of it. `GET /products/{handle}.js` adds the barcode, with prices in cents.
- No product had a `compare_at_price`, so there are no former prices and nothing to call a special.
- Best-before dates are typed into the description, day first, in a dozen shapes (`BBD: 23-01-27`, `BBD - 08-2026`, `USE BY DATE - 17-10-2027`).
- From the same computer, with the same headers, it answered **Electron's Node** `fetch` with HTTP 429 (4 of 4 tries) and Chromium's `net.fetch` with 200 (4 of 4). The app therefore asks both clearance shops through `net.fetch`.

GCC fills both carts, in a window with its own cookies for each shop. Neither shop's terms have been read. Tried 11 December 2026; never taken to payment.

- Reduced to Clear: `/cart/{variant}:{qty},{variant}:{qty}?storefront=true` fills the cart of whichever browser opens it, **replacing** what was there. It adds sold-out variants all the same, so GCC leaves those out.
- CrackerJack: `POST /checkout-api/{action}` with form fields `handle=sitepeppercheckout`, `pagename=undefined` and: `loadcartslider` (read), `addproducttocart` (`i` barcode, `q`, `e`), `updatequantity` (`k` line key, `v`), `removecartitem` (`k`). The cart belongs to the browser's cookies. Its cart and checkout are one page, `/checkout`; `/cart` is a 404.
- A quantity over stock is cut down without saying. A line with `available: false` has no stock for delivery, only in some of their shops, though GCC's `inStock` counts both.
- **Bot check:** after one fill, once its checkout page had run in the headless test window, that session's requests were answered with a page titled `Client Challenge`, then a CAPTCHA, while a new session still got data. GCC shows it to the shopper to answer and does not try to get past it. Not seen how often this happens on a real desktop.

## Matching products across stores

New World search results have no barcode, so candidates are ranked on brand, pack
size and shared words in the name, then confirmed by barcode where possible.

## Legal status

**This project has not had a legal review.**

- New World's [website terms](https://www.newworld.co.nz/terms-and-conditions): an automated summary of the page found no clause naming scraping or bots, but did find restrictions on copying or reposting content without permission and on interfering with the service. Only part of the page was checked word for word, and the separate online shopping terms were not read.
- Woolworths' [online shopping, website and app terms](https://www.woolworths.co.nz/help/terms-conditions/online-shopping-website-app) have **not been read in full** (the page timed out). Search excerpts showed a clause against manipulating or getting around its automated tools, and the right to suspend accounts for suspected breaches. No excerpt named scraping.
- Permission has not been asked of either company.
- Neither company's logo is used, and no endorsement is implied.
- The app changes real account trolleys.
- The GCC logo has not been checked against existing trademarks.
- Full catalogue downloads load the sites far more than ordinary browsing.

## Sources

- Live requests to both sites (the main source for everything above).
- [Unofficial New World / PAK'nSAVE endpoint list](https://gist.github.com/Arefu/b12d83a5dffb6573a1b1907044ad8de4)
