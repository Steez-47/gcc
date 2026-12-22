// Gathers the home page. Split into separate calls so each part can appear as
// soon as it is ready, and the feed below arrives a few shelves at a time.

import { COLLECTIONS, pickForFeed, planFeed } from './feed.js';
import { NOTHING_SEEN } from './lastseen.js';
import { createMemo } from './memo.js';
import { dayOf } from './prices.js';
import { savingCents } from './pricing.js';
import { hasEach, inUnit } from './units.js';
import { aisleDeals, canSuggest, habits, pairIdeas, percentOff, pickEssentials, pickPair, rankDeals, runningLow } from './recommend.js';

const DAY = 86400000;
const FRESH_FOR = 15 * 60000;
const CACHE_LIMIT = 64;
// The clearance shops hand over their specials all at once.
const SPECIAL_PAGES = { woolworths: [{ page: 1, size: 120 }, { page: 2, size: 120 }], newworld: [{ page: 1 }, { page: 2 }, { page: 3 }, { page: 4 }], clearance: [{ page: 1 }] };
const LOOKUPS = 24; // products repriced per visit, of those bought and of those only added
const FEED_BATCH = 4; // sections handed over at a time
const FEED_FEWEST = 4; // a thinner shelf is not worth a section
const ADDED_SHOWN = 8; // offered to add again, where there is no account

/** A habit of buying by the item is said that way, where the item can still be bought so. */
function asBought(habit) {
  if (!habit.each || !habit.product) return habit;
  const product = inUnit(habit.product, false);
  // A count must never be read as that many kilograms.
  return product.perKg ? { ...habit, quantity: product.qtyMin } : { ...habit, product };
}

export function createHomeData({ adapters, accounts, trolley, storeOf, dietOf = () => [], cardOf = () => true, notUsualOf = () => new Set(), lastSeen = NOTHING_SEEN, random = Math.random }) {
  const { get: remember, put, forget } = createMemo(null, { max: CACHE_LIMIT, ttlMs: FRESH_FOR });
  const feeds = new Map(); // only the current location and filters per retailer

  const inTrolley = async (retailer) => (await trolley.view(retailer)).lines.map((line) => line.product);

  /** What a shopper with these settings is shown. Each part of the page that is kept goes under one of these. */
  const keyOf = (part, retailer) => `${part}:${retailer}:${storeOf(retailer)}:${dietOf(retailer)}:${cardOf(retailer)}`;

  /**
   * The specials, best sellers and latest arrivals on disk from the last time GCC
   * was open. Read recently enough, they are as good as if it had never been
   * closed, so the shop is not asked for them again.
   */
  const before = (retailer) =>
    remember(keyOf('before', retailer), async () => {
      const found = {};
      await Promise.all(
        ['specials', 'popular', 'fresh'].map(async (part) => {
          const key = keyOf(part, retailer);
          const kept = await lastSeen.read(`${retailer}-${part}`, key);
          if (!kept) return;
          found[part] = kept;
          put(key, kept.value, kept.at);
        }),
      );
      return found;
    });

  /** Settings changed while the shop was answering leave no telling which ones it answered for. */
  const keep = (part, retailer, key, value) => {
    if (key === keyOf(part, retailer)) lastSeen.save(`${retailer}-${part}`, key, value);
  };

  async function specials(retailer) {
    await before(retailer);
    const key = keyOf('specials', retailer);
    return remember(key, async () => {
      const diet = dietOf(retailer);
      // Without a card each page is thinner (and made of several of the store's own), so fewer are needed.
      const wanted = cardOf(retailer) ? SPECIAL_PAGES[retailer] : SPECIAL_PAGES[retailer].slice(0, 2);
      const results = await Promise.allSettled(wanted.map((options) => adapters[retailer].list({ ...options, specials: true, diet })));
      const pages = results.filter((result) => result.status === 'fulfilled').map((result) => result.value);
      if (!pages.length) throw results[0].reason;
      const products = pages.flatMap((page) => page.products);
      // A count of what was read is all there is when the store cannot be asked for card-free specials.
      const found = pages[0].partial
        ? { total: products.length, capped: pages.some((page) => page.hasMore), products }
        : { total: pages[0].total, capped: Boolean(pages[0].capped), products };
      if (products.length && pages.length === results.length && !pages.some((page) => page.notice)) keep('specials', retailer, key, found);
      return found;
    });
  }

  /** The first page of everything the store sells, which it puts best sellers at the top of. */
  async function popular(retailer) {
    await before(retailer);
    const key = keyOf('popular', retailer);
    return remember(key, async () => {
      const { products, notice } = await adapters[retailer].list({ diet: dietOf(retailer) });
      if (products.length && !notice) keep('popular', retailer, key, products);
      return products;
    });
  }

  const dealsAmong = ({ total, capped, products }) => ({ total, capped, top: rankDeals(products), aisles: aisleDeals(products) });

  async function feedFor(retailer, fromTop) {
    const context = () => JSON.stringify([storeOf(retailer), dietOf(retailer), cardOf(retailer)]);
    const key = context();
    const session = trolley.status(retailer).session;
    const current = feeds.get(retailer);
    // Signing in can reorder the feed, but never halfway down an open page.
    if (current?.key === key && (!fromTop || current.session === session)) return current.ready;

    // Share the plan while the category tree and purchase history are arriving.
    const feed = { key, session };
    feeds.set(retailer, feed);
    feed.ready = build();
    try {
      return await feed.ready;
    } catch (error) {
      if (feeds.get(retailer) === feed) feeds.delete(retailer);
      throw error;
    }

    async function build() {
      const [tree, best, mine, cart] = await Promise.all([
        remember(`tree:${retailer}:${storeOf(retailer)}`, () => adapters[retailer].categories()),
        popular(retailer).catch((error) => (console.warn(`No best sellers to order the feed by: ${error.message}`), [])),
        bought(retailer),
        inTrolley(retailer),
      ]);
      // A store change or sign-out may have invalidated this plan mid-read.
      if (feeds.get(retailer) !== feed || key !== context() || session !== trolley.status(retailer).session) {
        return feedFor(retailer, true);
      }
      const added = [...trolley.added(retailer).map((entry) => entry.product), ...cart];
      const shelves = (products) => new Set(products.map((product) => product.subcategory).filter(Boolean));
      const plan = planFeed(tree, { bought: shelves(mine.products), added: shelves(added), popular: shelves(pickEssentials(best, { count: 40 })), random, collections: adapters[retailer].collections });
      return { plan, claimed: new Map() };
    }
  }

  /** Today's prices for some products, or none of them if the store will not say. */
  async function repriced(retailer, ids, errors) {
    const wanted = ids.slice(0, LOOKUPS);
    if (!wanted.length) return [];
    try {
      return await remember(`prices:${retailer}:${storeOf(retailer)}:${cardOf(retailer)}:${wanted.join()}`, () => adapters[retailer].lookup(wanted));
    } catch (error) {
      errors.push(`Today’s prices: ${error.message}`);
      return [];
    }
  }

  /**
   * What has actually been bought, going by the store account's own records, so
   * nothing when signed out. Putting something in the trolley is not buying it.
   * `products` has the most often bought first.
   */
  async function bought(retailer) {
    let history = { buyAgain: [], purchases: [] };
    const errors = [];
    const { signedIn, session } = trolley.status(retailer);
    if (signedIn) {
      const key = `history:${retailer}:${session}:${storeOf(retailer)}:${cardOf(retailer)}`;
      try {
        history = await remember(key,
          () => accounts[retailer].history({ card: cardOf(retailer), lookup: (ids) => adapters[retailer].lookup(ids) }),
          (answer) => !answer.errors?.length || answer.buyAgain.length || answer.purchases.length);
        errors.push(...(history.errors ?? []));
      } catch (error) {
        errors.push(error.message);
      }
    }
    if (session !== trolley.status(retailer).session) return bought(retailer);
    const priced = new Map(history.buyAgain.map((product) => [product.id, product]));
    const counted = habits(history.purchases).sort((a, b) => b.times - a.times || b.last - a.last).map((habit) => habit.id);
    // Only so many are looked up, so none of those go on what is not shown as a usual.
    const notUsual = notUsualOf(retailer);
    // The "buy again" list does not always say what one of a loose thing weighs.
    const byItem = new Set(history.purchases.filter((purchase) => purchase.each).map((purchase) => purchase.id));
    const wanting = (id) => !priced.has(id) || (byItem.has(id) && priced.get(id).perKg && !hasEach(priced.get(id)));
    for (const product of await repriced(retailer, counted.filter((id) => wanting(id) && !notUsual.has(id)), errors)) priced.set(product.id, product);
    if (session !== trolley.status(retailer).session) return bought(retailer);
    return {
      ids: new Set([...priced.keys(), ...counted]),
      priced,
      products: [...new Set([...counted, ...priced.keys()])].map((id) => priced.get(id)).filter(Boolean),
      buyAgain: history.buyAgain,
      purchases: history.purchases,
      errors,
    };
  }

  /** The products for one place in the feed, before any are ruled out. */
  async function stock(retailer, entry) {
    if (entry.kind === 'collection') {
      const { fits, from } = (adapters[retailer].collections ?? COLLECTIONS).find((collection) => collection.id === entry.id);
      if (from) return from({ diet: dietOf(retailer) });
      const { products } = await specials(retailer);
      return products.filter(fits);
    }
    const diet = dietOf(retailer);
    const { department, aisle, shelf } = entry;
    const result = await remember(`shelf:${retailer}:${storeOf(retailer)}:${cardOf(retailer)}:${diet}:${department}>${aisle}>${shelf}`, () => adapters[retailer].list({ department, aisle, shelf, diet }));
    return result.products;
  }

  /** With no account to say what was bought, only what has been in the trolley here, to add again. */
  async function addedBefore(retailer) {
    const errors = [];
    const added = trolley.added(retailer).slice(0, ADDED_SHOWN).map((entry) => entry.product);
    const priced = new Map((await repriced(retailer, added.map((product) => product.id), errors)).map((product) => [product.id, product]));
    return {
      signedIn: false,
      usualShop: added.map((product) => priced.get(product.id) ?? product).filter(canSuggest).map((product) => ({ product, quantity: 1 })),
      regulars: [],
      buyAgain: [],
      runningLow: [],
      onSpecial: [],
      picks: [],
      errors,
    };
  }

  return {
    forget(retailer) {
      forget((key) => key.split(':', 2)[1] === retailer);
      feeds.delete(retailer);
    },

    deals: async (retailer) => dealsAmong(await specials(retailer)),

    /**
     * The top of the page as it was earlier today, to look at while the shop is
     * being asked. Prices change overnight, so nothing older than that will do.
     */
    async seen(retailer) {
      const kept = await before(retailer);
      const today = dayOf(Date.now());
      const [offers, best, fresh] = [kept.specials, kept.popular, kept.fresh].map((part) => (part && dayOf(part.at) === today ? part.value : null));
      const deals = offers && dealsAmong(offers);
      // Without the specials there is no knowing which basics are on screen above.
      const essentials = deals && best && pickEssentials(best, { shown: [...deals.top, ...trolley.added(retailer).map((entry) => entry.product)] });
      return { deals, essentials, fresh };
    },

    /** Basics to start a shop with, leaving out what the shopper already buys. */
    async essentials(retailer) {
      // The specials are asked for at the same time, and are on screen above these.
      const [best, shown, mine] = await Promise.all([
        popular(retailer),
        specials(retailer).then(({ products }) => rankDeals(products), () => []),
        bought(retailer),
      ]);
      // Something bought rules out its whole kind. Something only added is shown
      // among the picks, so just that one product is left out here.
      const added = trolley.added(retailer).map((entry) => entry.product);
      return pickEssentials(best, { have: mine.products, shown: [...shown, ...added] });
    },

    /** What has been bought, for the list of usuals, less what was taken off it. */
    async usuals(retailer) {
      const { products, errors } = await bought(retailer);
      if (!products.length && errors.length) throw new Error(errors[0]);
      const notUsual = notUsualOf(retailer);
      return products.filter((product) => !notUsual.has(product.id));
    },

    /** The latest arrivals, where a shop can say what they are. */
    async fresh(retailer) {
      await before(retailer);
      const key = keyOf('fresh', retailer);
      return remember(key, async () => {
        const products = await adapters[retailer].fresh({ diet: dietOf(retailer) });
        if (products.length) keep('fresh', retailer, key, products);
        return products;
      });
    },

    /** The next few sections from `cursor`. `next` is null at the very end. */
    async feed(retailer, cursor = 0) {
      let next = Math.max(0, Math.trunc(cursor) || 0);
      const { plan, claimed } = await feedFor(retailer, next === 0);
      const groups = [];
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

    /**
     * Anything called the shopper's own comes from what the account says they
     * have bought. What was only put in the trolley is offered back as a pick.
     */
    async personal(retailer) {
      if (!accounts[retailer]) return addedBefore(retailer);
      const { signedIn, session } = trolley.status(retailer);
      const mine = await bought(retailer);
      const errors = [...mine.errors];
      // Taken off the usuals: still bought, so not offered back as a pick either.
      const notUsual = notUsualOf(retailer);
      const kept = ({ id }) => !notUsual.has(id);

      const purchases = mine.purchases.filter(kept).map((purchase) => ({ ...purchase, product: mine.priced.get(purchase.id) }));
      const regular = habits(purchases)
        .map(asBought)
        .filter((habit) => habit.product && canSuggest(habit.product))
        .sort((a, b) => b.times - a.times || b.last - a.last);
      const buyAgain = [...new Map([...mine.buyAgain.filter(kept), ...regular.map((habit) => habit.product)].filter(canSuggest).map((product) => [product.id, product])).values()];
      // With a longer record, only repeat buys count; otherwise whatever there
      // is. Without order dates, the store's own list has to do.
      const repeats = regular.filter((habit) => habit.times >= 2);
      const usual = (regular.length ? (repeats.length >= 4 ? repeats : regular) : buyAgain.map((product) => ({ product, quantity: 1 }))).slice(0, 12);

      const have = new Set((await inTrolley(retailer)).map((product) => product.id));
      // Most often added first. Already in the trolley needs no suggesting.
      const added = trolley.added(retailer).filter((entry) => !mine.ids.has(entry.product.id) && !have.has(entry.product.id));
      // Saved products need today's prices before they are shown.
      const priced = new Map((await repriced(retailer, added.map((entry) => entry.product.id), errors)).map((product) => [product.id, product]));
      const picks = added
        .map((entry) => priced.get(entry.product.id) ?? entry.product)
        .filter(canSuggest)
        // A special on one of them is the best reason to bring it up.
        .sort((a, b) => (percentOff(b) > 0) - (percentOff(a) > 0));

      if (session !== trolley.status(retailer).session) return this.personal(retailer);
      return {
        signedIn,
        session,
        // How often and how lately, for the assistant.
        regulars: regular.slice(0, 30).map(({ product, times, last, quantity }) => ({ product, times, daysAgo: Math.max(0, Math.floor((Date.now() - last) / DAY)), quantity })),
        usualShop: usual.map((habit) => ({ product: habit.product, quantity: habit.product.perKg ? Math.max(habit.quantity, habit.product.qtyMin) : Math.max(1, Math.round(habit.quantity)) })),
        buyAgain: buyAgain.slice(0, 24),
        runningLow: runningLow(purchases).filter((entry) => entry.product && canSuggest(entry.product) && !have.has(entry.id)),
        onSpecial: buyAgain.filter((product) => percentOff(product) > 0).sort((a, b) => savingCents(b) - savingCents(a)).slice(0, 10),
        picks: picks.slice(0, 24),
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
