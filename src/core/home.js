// Gathers the home page. Split into separate calls so each part can appear as
// soon as it is ready, and the feed below arrives a few shelves at a time.

import { COLLECTIONS, pickForFeed, planFeed } from './feed.js';
import { savingCents } from './pricing.js';
import { aisleDeals, canSuggest, habits, pairIdeas, percentOff, pickEssentials, pickPair, rankDeals, runningLow } from './recommend.js';

const DAY = 86400000;
const FRESH_FOR = 15 * 60000;
const CACHE_LIMIT = 64;
const SPECIAL_PAGES = { woolworths: [{ page: 1, size: 120 }, { page: 2, size: 120 }], newworld: [{ page: 1 }, { page: 2 }, { page: 3 }, { page: 4 }] };
const LOOKUPS = 24; // saved products repriced per visit
const FEED_BATCH = 4; // sections handed over at a time
const FEED_FEWEST = 4; // a thinner shelf is not worth a section

export function createHomeData({ adapters, accounts, trolley, storeOf, dietOf = () => [], cardOf = () => true, random = Math.random }) {
  const cache = new Map();
  const feeds = new Map(); // the order of each feed, kept for as long as the app runs

  /** Remembers an answer for a while; a failure is not remembered. */
  function remember(key, work) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < FRESH_FOR) {
      cache.delete(key);
      cache.set(key, hit);
      return hit.value;
    }
    const value = work();
    const record = { at: Date.now(), value };
    cache.delete(key);
    cache.set(key, record);
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
    value.catch(() => {
      if (cache.get(key) === record) cache.delete(key);
    });
    return value;
  }

  const inTrolley = async (retailer) => (await trolley.view(retailer)).lines.map((line) => line.product);

  const specials = (retailer) =>
    remember(`specials:${retailer}:${storeOf(retailer)}:${dietOf(retailer)}:${cardOf(retailer)}`, async () => {
      const diet = dietOf(retailer);
      // Without a card each page is thinner (and made of several of the store's own), so fewer are needed.
      const wanted = cardOf(retailer) ? SPECIAL_PAGES[retailer] : SPECIAL_PAGES[retailer].slice(0, 2);
      const results = await Promise.allSettled(wanted.map((options) => adapters[retailer].list({ ...options, specials: true, diet })));
      const pages = results.filter((result) => result.status === 'fulfilled').map((result) => result.value);
      if (!pages.length) throw results[0].reason;
      const products = pages.flatMap((page) => page.products);
      // A count of what was read is all there is when the store cannot be asked for card-free specials.
      if (pages[0].partial) return { total: products.length, capped: pages.some((page) => page.hasMore), products };
      return { total: pages[0].total, capped: Boolean(pages[0].capped), products };
    });

  /** The first page of everything the store sells, which it puts best sellers at the top of. */
  const popular = (retailer) =>
    remember(`popular:${retailer}:${storeOf(retailer)}:${dietOf(retailer)}:${cardOf(retailer)}`, async () => (await adapters[retailer].list({ diet: dietOf(retailer) })).products);

  async function feedFor(retailer) {
    const key = `${retailer}:${storeOf(retailer)}:${dietOf(retailer)}`;
    if (!feeds.has(key)) {
      const [tree, best] = await Promise.all([
        remember(`tree:${retailer}:${storeOf(retailer)}`, () => adapters[retailer].categories()),
        // Only the order depends on this, so the feed carries on without it.
        popular(retailer).catch((error) => (console.warn(`No best sellers to order the feed by: ${error.message}`), [])),
      ]);
      const bought = [...trolley.history(retailer).map((entry) => entry.product), ...(await inTrolley(retailer))];
      const shelves = (products) => new Set(products.map((product) => product.subcategory).filter(Boolean));
      const plan = planFeed(tree, { familiar: shelves(bought), popular: shelves(pickEssentials(best, { count: 40 })), random });
      // Two requests can get here together; both must see the same order.
      if (!feeds.has(key)) feeds.set(key, { plan, claimed: new Map() });
    }
    return feeds.get(key);
  }

  /** The products for one place in the feed, before any are ruled out. */
  async function stock(retailer, entry) {
    if (entry.kind === 'collection') {
      const { fits } = COLLECTIONS.find((collection) => collection.id === entry.id);
      const { products } = await specials(retailer);
      return products.filter(fits);
    }
    const diet = dietOf(retailer);
    const { department, aisle, shelf } = entry;
    const result = await remember(`shelf:${retailer}:${storeOf(retailer)}:${cardOf(retailer)}:${diet}:${department}>${aisle}>${shelf}`, () => adapters[retailer].list({ department, aisle, shelf, diet }));
    return result.products;
  }

  return {
    forget(retailer) {
      for (const key of cache.keys()) if (key.includes(retailer)) cache.delete(key);
    },

    async deals(retailer) {
      const { total, capped, products } = await specials(retailer);
      return { total, capped, top: rankDeals(products), aisles: aisleDeals(products) };
    },

    /** Basics to start a shop with, leaving out what the shopper already buys. */
    async essentials(retailer) {
      // The specials are asked for at the same time, and are on screen above these.
      const [best, shown] = await Promise.all([
        popular(retailer),
        specials(retailer).then(({ products }) => rankDeals(products), () => []),
      ]);
      return pickEssentials(best, { have: trolley.history(retailer).map((entry) => entry.product), shown });
    },

    /** The next few sections from `cursor`. `next` is null at the very end. */
    async feed(retailer, cursor = 0) {
      const { plan, claimed } = await feedFor(retailer);
      const groups = [];
      let next = Math.max(0, Math.trunc(cursor) || 0);
      // Empty shelves are passed over, but only so far in one go.
      for (let round = 0; round < 3 && groups.length < FEED_BATCH && next < plan.length; round++) {
        const entries = plan.slice(next, next + FEED_BATCH - groups.length);
        const results = await Promise.allSettled(entries.map((entry) => stock(retailer, entry)));
        // Nothing at all came back: say so, and let the same place be asked again.
        if (!groups.length && results.every((result) => result.status === 'rejected')) throw results[0].reason;
        results.forEach((result, index) => {
          if (result.status === 'rejected') return console.warn(`No ${entries[index].title} in the feed: ${result.reason.message}`);
          const products = pickForFeed(result.value, next + index, claimed);
          if (products.length >= FEED_FEWEST) groups.push({ ...entries[index], products });
        });
        next += entries.length;
      }
      return { groups, next: next < plan.length ? next : null };
    },

    /** Built from the account's purchases when signed in, plus what was added here. */
    async personal(retailer) {
      const signedIn = trolley.status(retailer).signedIn;
      const errors = [];
      let history = { buyAgain: [], purchases: [] };
      if (signedIn) {
        try {
          history = await remember(`history:${retailer}:${storeOf(retailer)}:${cardOf(retailer)}`, () => accounts[retailer].history({ card: cardOf(retailer), lookup: (ids) => adapters[retailer].lookup(ids) }));
          errors.push(...(history.errors ?? []));
        } catch (error) {
          errors.push(error.message);
        }
      }

      // Saved products need today's prices before they are shown.
      const saved = trolley.history(retailer);
      const priced = new Map(history.buyAgain.map((product) => [product.id, product]));
      const wanted = [...new Set([...habits(history.purchases).sort((a, b) => b.times - a.times).map((habit) => habit.id), ...saved.map((entry) => entry.product.id)])]
        .filter((id) => !priced.has(id))
        .slice(0, LOOKUPS);
      if (wanted.length) {
        try {
          const found = await remember(`prices:${retailer}:${storeOf(retailer)}:${cardOf(retailer)}:${wanted.join()}`, () => adapters[retailer].lookup(wanted));
          for (const product of found) priced.set(product.id, product);
        } catch (error) {
          errors.push(`Today’s prices: ${error.message}`);
        }
      }
      for (const entry of saved) if (!priced.has(entry.product.id)) priced.set(entry.product.id, entry.product);

      const purchases = [
        ...history.purchases,
        ...saved.flatMap((entry) => (entry.dates ?? [entry.last]).map((date) => ({ id: entry.product.id, date, quantity: entry.quantity }))),
      ].map((purchase) => ({ ...purchase, product: priced.get(purchase.id) }));
      const known = habits(purchases).filter((habit) => habit.product && canSuggest(habit.product));
      const regular = [...known].sort((a, b) => b.times - a.times || b.last - a.last);

      const have = new Set((await inTrolley(retailer)).map((product) => product.id));
      const buyAgain = [...new Map([...history.buyAgain, ...regular.map((habit) => habit.product)].filter(canSuggest).map((product) => [product.id, product])).values()];
      // With a longer record, only repeat buys count; otherwise whatever there is.
      const repeats = regular.filter((habit) => habit.times >= 2);
      const usual = (repeats.length >= 4 ? repeats : regular).slice(0, 12);

      return {
        signedIn,
        fromAccount: history.buyAgain.length > 0 || history.purchases.length > 0,
        // How often and how lately, for the assistant.
        regulars: regular.slice(0, 30).map(({ product, times, last, quantity }) => ({ product, times, daysAgo: Math.max(0, Math.floor((Date.now() - last) / DAY)), quantity })),
        usualShop: usual.map((habit) => ({ product: habit.product, quantity: habit.product.perKg ? Math.max(habit.quantity, habit.product.qtyMin) : Math.max(1, Math.round(habit.quantity)) })),
        buyAgain: buyAgain.slice(0, 24),
        runningLow: runningLow(purchases).filter((entry) => entry.product && canSuggest(entry.product) && !have.has(entry.id)),
        onSpecial: buyAgain.filter((product) => percentOff(product) > 0).sort((a, b) => savingCents(b) - savingCents(a)).slice(0, 10),
        errors,
      };
    },

    async pairs(retailer) {
      const products = await inTrolley(retailer);
      const ideas = pairIdeas(products);
      if (!ideas.length) return [];
      const diet = dietOf(retailer);
      const store = storeOf(retailer);
      const results = await Promise.allSettled(
        ideas.map((idea) => remember(`search:${retailer}:${store}:${diet}:${idea.term}`, () => adapters[retailer].list({ query: idea.term, diet }))),
      );
      const taken = new Set(products.map((product) => product.id));
      const found = [];
      results.forEach((result, index) => {
        const idea = ideas[index];
        if (result.status === 'rejected') {
          console.warn(`No ideas for ${idea.term}: ${result.reason.message}`);
          return;
        }
        const product = pickPair(result.value.products, idea.term, taken);
        if (!product) return;
        taken.add(product.id);
        found.push({ because: idea.because.name, product });
      });
      return found;
    },
  };
}
