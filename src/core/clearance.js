// The experimental Clearance tab: CrackerJack and Reduced to Clear, searched as
// though they were one shop. It answers like a supermarket's adapter, with aisles
// and specials, but there is no account, no store to pick and no card.

import { DEPARTMENTS } from './clearanceaisles.js';
import { createCrackerJack, FOOD, PRICE_DROP } from './crackerjack.js';
import { COLLECTIONS } from './feed.js';
import { multibuySpecials } from './multibuy.js';
import { createReducedToClear, search } from './reducedtoclear.js';
import { CLEARANCE, IN_DATE, SHOP_NAMES } from './shops.js';

const CRACKERJACK_PAGE = 24;
const SHARE = 12; // how many from Reduced to Clear go with each page from CrackerJack
const MOST_PAGES = 20; // of markdowns, which run to about five
const FRONT_PAGES = 2; // of the best sellers, looked through for multi buys
const NEWEST = 18; // the latest at Reduced to Clear, for the home page

/** Two or more ranked lists as one, each page of one beside a page of the others. */
const mix = (lists) =>
  lists
    .flatMap(([list, perPage]) => list.map((product, index) => ({ product, rank: (index + 0.5) / perPage })))
    .sort((a, b) => a.rank - b.rank)
    .map((entry) => entry.product);

const cheapestFirst = (a, b) => a.priceCents - b.priceCents;
const dearest = (products) => Math.max(0, ...products.map((product) => product.listCents));
const once = (products) => [...new Map(products.map((product) => [product.id, product])).values()];

/** What a trolley is told about something that has been taken down. */
const gone = (id, shop) => ({ id, retailer: CLEARANCE, shop, inStock: false, special: false, wasCents: null, multibuy: null });

/** What to ask each shop for to stock one place in the aisles. No department is the whole of both. */
function shelfOf(department, aisle) {
  const found = DEPARTMENTS.find((entry) => entry.value === department);
  const one = found?.aisles.find((entry) => entry.value === aisle);
  return {
    crackerjack: (one ?? found)?.crackerjack ?? FOOD,
    holds: (product) => !found || (product.category === found.name && (!one || product.subcategory === one.name)),
  };
}

/** Which shops are wanted, and whether anything past its date is. */
function narrowed(filters = []) {
  const picked = Object.keys(SHOP_NAMES).filter((shop) => filters.includes(SHOP_NAMES[shop]));
  return {
    crackerjack: !picked.length || picked.includes('crackerjack'),
    reducedtoclear: !picked.length || picked.includes('reducedtoclear'),
    inDate: filters.includes(IN_DATE),
  };
}

/** A list that is all there at once. */
const whole = (products, { sort, page = 1 } = {}) => ({
  products: page > 1 ? [] : sort === 'price' ? [...products].sort(cheapestFirst) : products,
  total: products.length,
  page,
  hasMore: false,
  capped: false,
});

/**
 * `fetchImpl` is how both shops are asked; the app passes the browser's. The
 * app's filters arrive as `diet`, as New World's dietary needs do.
 */
export function createClearance({ fetchImpl, crackerjack = createCrackerJack({ fetchImpl }), reducedtoclear = createReducedToClear({ fetchImpl }) } = {}) {
  /** What Reduced to Clear has for one place. Without a search, only what is placed as food. */
  async function reduced({ query = '', shelf = shelfOf(), shops }) {
    if (!shops.reducedtoclear) return [];
    const products = await reducedtoclear.list({ query });
    return products.filter((product) => shelf.holds(product) && (query || product.category) && !(shops.inDate && product.pastDate));
  }

  /** Every page of one of CrackerJack's lists. */
  async function everyPage(options) {
    const first = await crackerjack.list({ ...options, page: 1 });
    const count = Math.min(first.pages, MOST_PAGES);
    const rest = await Promise.all(Array.from({ length: Math.max(0, count - 1) }, (_, index) => crackerjack.list({ ...options, page: index + 2 })));
    return [first, ...rest].flatMap((page) => page.products);
  }

  /**
   * Specials: what CrackerJack has marked down, and the multi buys among its best
   * sellers; or, asked for multi buys, every one there is. Reduced to Clear shows
   * no former prices, so nothing of its counts as a special.
   */
  async function specialsOn(shelf, multibuy) {
    const categories = shelf.crackerjack;
    const front = (page) => crackerjack.list({ categories, page });
    try {
      if (multibuy) return (await multibuySpecials(front)).products;
      const [drops, first] = await Promise.all([everyPage({ categories, within: PRICE_DROP }), front(1)]);
      const more = await Promise.all(Array.from({ length: Math.max(0, Math.min(first.pages, FRONT_PAGES) - 1) }, (_, index) => front(index + 2)));
      const offers = [first, ...more].flatMap((page) => page.products).filter((product) => product.multibuy);
      return once(mix([[drops, drops.length], [offers, offers.length]]));
    } catch (error) {
      console.warn(`Clearance specials: ${error.message}`);
      throw new Error('CrackerJack isn’t answering, and only it publishes specials. Try again shortly.');
    }
  }

  async function list({ query = '', page = 1, department, aisle, specials = false, multibuy = false, sort, diet } = {}) {
    const shelf = shelfOf(department, aisle);
    const shops = narrowed(diet);
    const typed = query.trim();
    if (specials) {
      const found = shops.crackerjack ? await specialsOn(shelf, multibuy) : [];
      return whole(typed ? search(found, typed) : found, { page });
    }
    if (!shops.crackerjack) return whole(await reduced({ query: typed, shelf, shops }), { sort, page });

    const asked = { query: typed, categories: shelf.crackerjack, sort };
    const [cj, rtc] = await Promise.allSettled([crackerjack.list({ ...asked, page }), reduced({ query: typed, shelf, shops })]);
    const down = (shop, other) => `${SHOP_NAMES[shop]} isn’t answering, so only ${SHOP_NAMES[other]} is shown.`;
    for (const failed of [cj, rtc]) if (failed.status === 'rejected') console.warn(`Clearance: ${failed.reason.message}`);

    if (cj.status === 'rejected') {
      // Part way down a list, trying again is better than silently skipping a page.
      if (rtc.status === 'rejected' || page > 1 || !shops.reducedtoclear) throw cj.reason;
      return { ...whole(rtc.value, { sort }), notice: down('crackerjack', 'reducedtoclear') };
    }
    const found = rtc.status === 'fulfilled' ? rtc.value : [];
    const { products, total, pages } = cj.value;

    let beside;
    let hasMore;
    if (sort === 'price') {
      // CrackerJack sends cheapest first, going by the price before specials. Each of
      // Reduced to Clear's goes with the page of CrackerJack's that its price falls on.
      const below = page > 1 ? dearest((await crackerjack.list({ ...asked, page: page - 1 })).products) : -1;
      const above = page >= pages ? Infinity : dearest(products);
      beside = page > Math.max(pages, 1) ? [] : found.filter((product) => product.priceCents > below && product.priceCents <= above).sort(cheapestFirst);
      hasMore = page < pages;
    } else {
      beside = found.slice((page - 1) * SHARE, page * SHARE);
      hasMore = page < Math.max(pages, Math.ceil(found.length / SHARE));
    }

    return {
      products: sort === 'price' ? [...products, ...beside].sort(cheapestFirst) : mix([[products, CRACKERJACK_PAGE], [beside, SHARE]]),
      total: total + found.length,
      page,
      hasMore,
      capped: false,
      ...(rtc.status === 'rejected' && { notice: down('reducedtoclear', 'crackerjack') }),
    };
  }

  /** The latest food to reach Reduced to Clear, newest first. */
  const fresh = async ({ diet } = {}) => (await reduced({ shops: narrowed(diet) })).filter((product) => product.inStock !== false).slice(0, NEWEST);

  return {
    /**
     * Puts one shop's part of the trolley in that shop's own cart. `fetchImpl` is
     * the browser the shopper will see it in. Gives the page to show them.
     */
    fillCart: (shop, wanted, fetchImpl) => (shop === 'crackerjack' ? crackerjack.fillCart(wanted, fetchImpl) : reducedtoclear.cartLink(wanted)),
    setStore() {},
    setCard() {},
    stores: async () => [],
    categories: async () => DEPARTMENTS.map(({ value, name, glyph, aisles }) => ({ value, name, glyph, children: aisles.map((aisle) => ({ value: aisle.value, name: aisle.name })) })),
    list,
    fresh,

    /** The collections of the home page's feed. */
    collections: [
      ...COLLECTIONS.filter((collection) => collection.id !== 'fresh'),
      {
        id: 'dollar',
        title: 'A dollar or less',
        note: 'Small change at Reduced to Clear',
        all: false, // not specials, so there is no "All specials" to go to
        from: async ({ diet } = {}) => (await reduced({ shops: narrowed(diet) })).filter((product) => product.priceCents <= 100),
      },
    ],

    /** What else is on the same aisle, to find a cheaper swap among. */
    async similar(product, { diet } = {}) {
      const department = DEPARTMENTS.find((entry) => entry.name === product.category);
      if (!department) return [];
      const aisle = department.aisles.find((entry) => entry.name === product.subcategory);
      const options = { department: department.value, aisle: aisle?.value, diet };
      const first = await list(options);
      return [...first.products, ...(first.hasMore ? (await list({ ...options, page: 2 })).products : [])];
    },

    /** Today's copies of trolley items. One that cannot be checked is left out. */
    async lookup(ids) {
      const found = [];
      const failures = [];
      const cheap = ids.filter((id) => id.startsWith('rtc:'));
      const crackers = ids.filter((id) => id.startsWith('cj:'));
      await Promise.all([
        cheap.length &&
          reducedtoclear.list().then(
            (products) => {
              const byId = new Map(products.map((product) => [product.id, product]));
              found.push(...cheap.map((id) => byId.get(id) ?? gone(id, 'reducedtoclear')));
            },
            (error) => failures.push(error),
          ),
        ...crackers.map((id) =>
          crackerjack.page(id.slice(3)).then(
            (page) => found.push(page ? page.product : gone(id, 'crackerjack')),
            (error) => failures.push(error),
          ),
        ),
      ]);
      if (!found.length && failures.length) throw failures[0];
      return found;
    },

    async detail(id) {
      const colon = id.indexOf(':');
      const key = id.slice(colon + 1);
      const found = id.slice(0, colon) === 'cj' ? (await crackerjack.page(key))?.detail : await reducedtoclear.detail(key);
      if (!found) throw new Error('This is no longer listed');
      return {
        ...found,
        sections: [...found.sections, { title: 'Allergens and nutrition', text: 'GCC gets no allergen or nutrition figures from this shop. Read the label.' }],
      };
    },
  };
}
