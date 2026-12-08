// Gathers the home page. Split into three calls so each part can appear as soon
// as it is ready.

import { savingCents } from './pricing.js';
import { aisleDeals, canSuggest, habits, pairIdeas, percentOff, pickPair, rankDeals, runningLow } from './recommend.js';

const FRESH_FOR = 15 * 60000;
const SPECIAL_PAGES = { woolworths: [{ page: 1, size: 120 }, { page: 2, size: 120 }], newworld: [{ page: 1 }, { page: 2 }, { page: 3 }, { page: 4 }] };
const LOOKUPS = 24; // saved products repriced per visit

export function createHomeData({ adapters, accounts, trolley, storeOf, dietOf = () => [] }) {
  const cache = new Map();

  /** Remembers an answer for a while; a failure is not remembered. */
  function remember(key, work) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < FRESH_FOR) return hit.value;
    const value = work();
    cache.set(key, { at: Date.now(), value });
    value.catch(() => cache.delete(key));
    return value;
  }

  const inTrolley = async (retailer) => (await trolley.view(retailer)).lines.map((line) => line.product);

  return {
    forget(retailer) {
      for (const key of cache.keys()) if (key.includes(retailer)) cache.delete(key);
    },

    deals: (retailer) =>
      remember(`deals:${retailer}:${storeOf(retailer)}:${dietOf(retailer)}`, async () => {
        const diet = dietOf(retailer);
        const results = await Promise.allSettled(SPECIAL_PAGES[retailer].map((options) => adapters[retailer].list({ ...options, specials: true, diet })));
        const pages = results.filter((result) => result.status === 'fulfilled').map((result) => result.value);
        if (!pages.length) throw results[0].reason;
        const products = pages.flatMap((page) => page.products);
        return { total: pages[0].total, capped: Boolean(pages[0].capped), top: rankDeals(products), aisles: aisleDeals(products) };
      }),

    /** Built from the account's purchases when signed in, plus what was added here. */
    async personal(retailer) {
      const signedIn = trolley.status(retailer).signedIn;
      const errors = [];
      let history = { buyAgain: [], purchases: [] };
      if (signedIn) {
        try {
          history = await remember(`history:${retailer}:${storeOf(retailer)}`, () => accounts[retailer].history({ lookup: (ids) => adapters[retailer].lookup(ids) }));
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
          const found = await remember(`prices:${retailer}:${storeOf(retailer)}:${wanted.join()}`, () => adapters[retailer].lookup(wanted));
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
        usualShop: usual.map((habit) => ({ product: habit.product, quantity: habit.product.perKg ? Math.max(habit.quantity, habit.product.qtyMin) : Math.max(1, Math.round(habit.quantity)) })),
        buyAgain: buyAgain.slice(0, 24),
        runningLow: runningLow(purchases).filter((entry) => entry.product && canSuggest(entry.product) && !have.has(entry.id)),
        onSpecial: buyAgain.filter((product) => percentOff(product) > 0).sort((a, b) => savingCents(b) - savingCents(a)).slice(0, 10),
        errors,
      };
    },

    async pairs(retailer) {
      const products = await inTrolley(retailer);
      const taken = new Set(products.map((product) => product.id));
      const found = [];
      for (const idea of pairIdeas(products)) {
        try {
          const diet = dietOf(retailer);
          const result = await remember(`search:${retailer}:${storeOf(retailer)}:${diet}:${idea.term}`, () => adapters[retailer].list({ query: idea.term, diet }));
          const product = pickPair(result.products, idea.term, taken);
          if (!product) continue;
          taken.add(product.id);
          found.push({ because: idea.because.name, product });
        } catch (error) {
          console.warn(`No ideas for ${idea.term}: ${error.message}`);
        }
      }
      return found;
    },
  };
}
