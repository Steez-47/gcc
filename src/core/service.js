// Everything the UI can ask for. No Electron imports, so it runs under plain Node.

import path from 'node:path';
import { standardSpecials } from './cards.js';
import { createCatalogueStore } from './catalogue.js';
import { createClearance } from './clearance.js';
import { pickMatch } from './compare.js';
import { createHomeData } from './home.js';
import { jsonFile } from './jsonfile.js';
import { brandKey, matchScore, nameScore } from './match.js';
import { multibuySpecials } from './multibuy.js';
import { createNewWorld, DEFAULT_STORE, DIETS } from './newworld.js';
import { createPriceHistory, priceVerdict } from './prices.js';
import { totalCents } from './pricing.js';
import { proteinPerDollar } from './protein.js';
import { fetchRecipe, ingredientItem, isLink } from './recipe.js';
import { matchKind, searchesFor, worthChecking } from './sameitem.js';
import { createSaved, isHit } from './saved.js';
import { LIST_LIMIT, parseList, quantityFor, rankChoices } from './shoppinglist.js';
import { CLEARANCE, FILTERS, IN_DATE, SHOP_NAMES, SHOPS } from './shops.js';
import { amountOf, findSwaps } from './swaps.js';
import { createTrolley } from './trolley.js';
import { inUnit, parseSize, quantityIn } from './units.js';
import { createWoolworths } from './woolworths.js';

export const RETAILERS = ['woolworths', 'newworld'];

const byConfidence = (a, b) => b.sameBarcode - a.sameBarcode || b.score - a.score || b.similarity - a.similarity;

const signedOutAccount = { status: async () => ({ signedIn: false, name: null }), setStore: async () => {}, forget() {} };

const SWAP_LINES = 60;
const COMPARE_LINES = 60;
const ELSEWHERE_LINES = 40;
const BARCODE_CHECKS = 3; // per item and store, closest names first
const GIVE_UP_AFTER = 3; // failures in a row before a store is left alone
const PROTEIN_BATCH = 60;
const LIST_CACHE_MAX = 120;
const LIST_CACHE_TTL_MS = 3 * 60000;
const DETAIL_CACHE_MAX = 100;
const DETAIL_CACHE_TTL_MS = 5 * 60000;

/** Bounded LRU + TTL cache that deduplicates in-flight promises and evicts rejections. */
function createLruCache(max, ttlMs) {
  const entries = new Map();
  return {
    get(key, compute) {
      const now = Date.now();
      const hit = entries.get(key);
      if (hit && now - hit.at < ttlMs) {
        entries.delete(key);
        entries.set(key, hit);
        return hit.promise;
      }
      const promise = Promise.resolve().then(compute);
      const record = { at: now, promise };
      entries.delete(key);
      entries.set(key, record);
      if (entries.size > max) entries.delete(entries.keys().next().value);
      promise.catch(() => {
        if (entries.get(key) === record) entries.delete(key);
      });
      return promise;
    },
    clearPrefix(prefix) {
      for (const key of entries.keys()) if (key.startsWith(prefix)) entries.delete(key);
    },
  };
}

/** Runs `fn` over `items` with bounded concurrency, preserving item order. */
async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export async function createService(
  dataDirectory,
  {
    adapters: stores = { woolworths: createWoolworths(), newworld: createNewWorld() },
    accounts = { woolworths: signedOutAccount, newworld: signedOutAccount },
    readRecipe = fetchRecipe,
    clearanceFetch,
  } = {},
) {
  const catalogues = createCatalogueStore(dataDirectory);
  const downloads = new Map();
  const listCache = createLruCache(LIST_CACHE_MAX, LIST_CACHE_TTL_MS);
  const detailCache = createLruCache(DETAIL_CACHE_MAX, DETAIL_CACHE_TTL_MS);
  // `retailer` stays null until the shopper has picked where to shop.
  // `storePicked` marks a location chosen in the app, which a store account does not override.
  let settings = { retailer: null, stores: { woolworths: '', newworld: DEFAULT_STORE }, storePicked: {}, cards: { woolworths: true, newworld: true }, budgetCents: null, diet: [], nightly: false, clearance: false, clearanceFilters: [], askStores: [] };

  let saved;
  let trolley = null;
  // Read independent persisted JSON files in parallel to minimize startup latency.
  const [settingsFile, loadedSaved, history, nutritionFile] = await Promise.all([
    jsonFile(path.join(dataDirectory, 'settings.json')),
    createSaved(path.join(dataDirectory, 'saved.json')),
    createPriceHistory(path.join(dataDirectory, 'prices.json'), {
      delayMs: 5000,
      keep: (retailer) => new Set([...(saved?.ids(retailer) ?? []), ...(trolley?.ids(retailer) ?? [])]),
    }),
    jsonFile(path.join(dataDirectory, 'nutrition.json'), { delayMs: 5000 }),
  ]);
  saved = loadedSaved;
  if (settingsFile.data) {
    const parsed = settingsFile.data;
    settings = { ...settings, ...parsed, stores: { ...settings.stores, ...parsed.stores }, cards: { ...settings.cards, ...parsed.cards } };
    // Settings saved by earlier versions: a New World other than the starting one was chosen.
    settings.storePicked = parsed.storePicked ?? { newworld: settings.stores.newworld !== DEFAULT_STORE };
  }
  const nutrition = { woolworths: {}, newworld: {}, ...nutritionFile.data };

  const hasCard = (retailer) => settings.cards[retailer] !== false;
  // Prices with and without a card are different prices, so each has its own diary.
  const bookOf = (retailer) => (hasCard(retailer) ? settings.stores[retailer] : `${settings.stores[retailer] || 'default'}:no-card`);

  const clearanceShops = stores[CLEARANCE] ?? createClearance({ fetchImpl: clearanceFetch });
  // Every price the app is shown goes into the price diary on the way past.
  const adapters = Object.fromEntries(
    SHOPS.map((retailer) => {
      const store = retailer === CLEARANCE ? clearanceShops : stores[retailer];
      const noting = async (work, pick) => {
        const book = bookOf(retailer);
        const result = await work;
        if (book === bookOf(retailer)) history.record(retailer, book, pick(result));
        return result;
      };
      const watched = Object.create(store);
      watched.lookup = (ids) => noting(store.lookup(ids), (products) => products);
      // The clearance adapter does its own sifting.
      if (retailer === CLEARANCE) {
        watched.list = (options) => noting(store.list(options), (result) => result.products);
        return [retailer, watched];
      }
      // Neither store can pick out multibuys, or leave card-only specials out, so both are sifted here.
      watched.list = ({ multibuy, ...options } = {}) => {
        const read = (page) => store.list({ ...options, page });
        let work;
        // Woolworths gives bigger pages when asked, so every special takes fewer requests.
        if (options.specials && multibuy) work = multibuySpecials((page) => store.list({ ...options, page, size: 120 }));
        else if (options.specials && !hasCard(retailer)) work = standardSpecials(read, { retailer, page: options.page ?? 1 });
        else work = store.list(options);
        return noting(work, (result) => result.products);
      };
      return [retailer, watched];
    }),
  );
  for (const retailer of RETAILERS) {
    adapters[retailer].setStore(settings.stores[retailer]);
    // Test doubles and old adapters may not know about cards.
    adapters[retailer].setCard?.(hasCard(retailer));
  }

  const adapter = (retailer) => {
    if (!SHOPS.includes(retailer)) throw new Error(`Unknown retailer: ${retailer}`);
    return adapters[retailer];
  };
  /** For what only the two supermarkets can do. */
  const supermarket = (retailer) => {
    if (retailer === CLEARANCE) throw new Error('The Clearance tab can’t do that');
    return adapter(retailer);
  };

  trolley = await createTrolley(path.join(dataDirectory, 'trolley.json'), {
    accounts: { ...accounts, [CLEARANCE]: signedOutAccount },
    adapters,
    // Woolworths account trolleys get their store on the Woolworths site.
    storeFor: (retailer) => (retailer === 'newworld' ? settings.stores.newworld : null),
  });

  // Only New World tags its products well enough to filter on. The Clearance tab's
  // own filters travel the same way.
  const dietOf = (retailer) => (retailer === 'newworld' ? (settings.diet ?? []) : retailer === CLEARANCE ? (settings.clearanceFilters ?? []) : []);
  const home = createHomeData({ adapters, accounts, trolley, storeOf: (retailer) => settings.stores[retailer], dietOf, cardOf: hasCard, notUsualOf: saved.notUsualIds });

  /** Today's prices for bundles and watched products. Old ones stay if the store is unreachable. */
  async function refreshSaved(retailer) {
    const ids = [...saved.ids(retailer)];
    if (!ids.length) return null;
    try {
      await saved.update(retailer, new Map((await adapter(retailer).lookup(ids)).map((product) => [product.id, product])));
      return null;
    } catch (error) {
      return `Could not check today’s prices: ${error.message}`;
    }
  }

  const watchList = (retailer) => saved.watches(retailer).map((watch) => ({ ...watch, hit: isHit(watch) }));
  const bundleList = (retailer) => saved.bundles(retailer).map((bundle) => ({ ...bundle, totalCents: totalCents(bundle.items) }));

  const forgetRetailerCache = (retailer) => {
    listCache.clearPrefix(`${retailer}:`);
    detailCache.clearPrefix(`${retailer}:`);
  };

  const saveSettings = () => settingsFile.save(settings);

  // A line from a New World account trolley may not say which shelf it is on.
  // All such are asked for in one request, shared by every swap being looked for.
  const shelves = createLruCache(4, LIST_CACHE_TTL_MS);
  async function shelvesOf(retailer, lines) {
    const ids = retailer === 'newworld' ? lines.filter((line) => !line.product.subcategory).map((line) => line.product.id) : [];
    if (!ids.length) return new Map();
    const found = shelves.get(`${settings.stores[retailer]}:${ids}`, () => adapter(retailer).lookup(ids));
    // Without it, each line still finds its own shelf.
    return new Map((await found.catch(() => [])).map((product) => [product.id, product.subcategory]));
  }

  async function useStore(retailer, id) {
    adapter(retailer).setStore(id);
    settings.stores[retailer] = id;
    forgetRetailerCache(retailer);
    home.forget(retailer);
    await saveSettings();
    await trolley.refreshPrices(retailer, { force: true }).catch((error) => console.warn(`Could not reprice the trolley: ${error.message}`));
  }

  return {
    getSettings: () => settings,
    homeDeals: (retailer) => (adapter(retailer), home.deals(retailer)),
    homeEssentials: (retailer) => (adapter(retailer), home.essentials(retailer)),
    homePersonal: (retailer) => (adapter(retailer), home.personal(retailer)),
    homePairs: (retailer) => (adapter(retailer), home.pairs(retailer)),
    homeFeed: (retailer, cursor) => (adapter(retailer), home.feed(retailer, cursor)),
    /** The latest at Reduced to Clear. */
    homeFresh: () => home.fresh(CLEARANCE),

    /** Which clearance shop to show, and whether to hide what is past its date. */
    async setFilters(tags) {
      const picked = FILTERS.filter((tag) => tags?.includes(tag));
      // Both shops is the same as neither being picked out.
      const both = Object.values(SHOP_NAMES).every((name) => picked.includes(name));
      settings.clearanceFilters = both ? picked.filter((tag) => tag === IN_DATE) : picked;
      await saveSettings();
      home.forget(CLEARANCE);
      return settings;
    },

    /** The stores Ask GCC may use besides the one being shopped at. */
    async setAskStores(wanted) {
      settings.askStores = SHOPS.filter((shop) => wanted?.includes(shop));
      await saveSettings();
      return settings;
    },

    /** Whether the shopper has the store's membership card; without one, member-only prices are left out. */
    async setCard(retailer, on) {
      supermarket(retailer);
      settings.cards[retailer] = Boolean(on);
      adapters[retailer].setCard?.(Boolean(on));
      forgetRetailerCache(retailer);
      await saveSettings();
      home.forget(retailer);
      // The trolley keeps the prices it last saw, which were for the other answer.
      await trolley.refreshPrices(retailer, { force: true }).catch((error) => console.warn(`Could not reprice the trolley: ${error.message}`));
      return settings;
    },

    async setNightly(on) {
      settings.nightly = Boolean(on);
      await saveSettings();
      return settings;
    },

    async setRetailer(retailer) {
      adapter(retailer);
      if (retailer === CLEARANCE && !settings.clearance) throw new Error('The Clearance tab is turned off');
      // Where to go back to if the Clearance tab is turned off.
      const supermarket = retailer === CLEARANCE ? settings.retailer : retailer;
      if (RETAILERS.includes(supermarket)) settings.supermarket = supermarket;
      settings.retailer = retailer;
      await saveSettings();
      return settings;
    },

    /** Shows or hides the experimental Clearance tab. */
    async setClearance(on) {
      settings.clearance = Boolean(on);
      if (!settings.clearance && settings.retailer === CLEARANCE) settings.retailer = settings.supermarket ?? 'newworld';
      await saveSettings();
      return settings;
    },

    async setStore(retailer, id) {
      supermarket(retailer);
      settings.storePicked[retailer] = true;
      await useStore(retailer, id);
      // A deliberate choice in the app also moves the account trolley.
      if (trolley.status(retailer).signedIn && id) {
        await accounts[retailer].setStore(id);
        await trolley.refresh(retailer);
      }
      return settings;
    },

    /** `followAccount` is for after a visit to the store's own pages, where the location may have been changed. */
    async refreshTrolley(retailer, { followAccount = false } = {}) {
      adapter(retailer);
      let view = await trolley.refresh(retailer);
      // The account may be set to another New World. A location picked here wins
      // and the account is moved to it; otherwise follow the account, so the
      // prices on screen match the trolley.
      const accountStore = trolley.accountStore(retailer);
      if (retailer === 'newworld' && accountStore && accountStore.id !== settings.stores[retailer]) {
        if (settings.storePicked[retailer] && !followAccount) {
          try {
            await accounts[retailer].setStore(settings.stores[retailer]);
            return { ...(await trolley.refresh(retailer)), notice: view.notice };
          } catch (error) {
            return { ...view, notice: view.notice ?? `Could not move your New World trolley to the store you picked: ${error.message}` };
          }
        }
        if (followAccount) settings.storePicked[retailer] = true;
        await useStore(retailer, accountStore.id);
        view = { ...(await trolley.view(retailer)), notice: view.notice ?? `Now showing ${accountStore.name}, the store on your account.`, storeChanged: true };
      }
      return view;
    },

    async setQuantity(retailer, product, quantity) {
      adapter(retailer);
      return trolley.set(retailer, product, quantity);
    },

    clearTrolley: (retailer) => (adapter(retailer), trolley.clear(retailer)),
    /** Fills one clearance shop's own cart with its part of the trolley. `fetchImpl` carries that shop's cookies. */
    async fillShopCart(shop, fetchImpl) {
      if (!Object.hasOwn(SHOP_NAMES, shop)) throw new Error(`Unknown shop: ${shop}`);
      // Behind any change still being saved.
      const { lines } = await trolley.exclusive(CLEARANCE, () => trolley.view(CLEARANCE));
      const wanted = lines.filter((line) => line.product.shop === shop).map(({ product, quantity }) => ({ id: product.id, name: product.name, quantity }));
      if (!wanted.length) throw new Error(`Nothing from ${SHOP_NAMES[shop]} is in your trolley`);
      return clearanceShops.fillCart(shop, wanted, fetchImpl);
    },
    trolley: (retailer) => trolley.view(retailer),
    refreshPrices: (retailer) => (adapter(retailer), trolley.refreshPrices(retailer)),
    usuals: async (retailer) => (supermarket(retailer), home.usuals(retailer)),
    removedUsuals: (retailer) => (supermarket(retailer), saved.removedUsuals(retailer)),

    async removeUsual(retailer, product) {
      supermarket(retailer);
      await saved.removeUsual(retailer, product);
      return saved.removedUsuals(retailer);
    },

    async restoreUsual(retailer, id) {
      supermarket(retailer);
      await saved.restoreUsual(retailer, id);
      return saved.removedUsuals(retailer);
    },

    // ---- budget and diet

    async setBudget(cents) {
      settings.budgetCents = cents > 0 ? Math.round(cents) : null;
      await saveSettings();
      return settings;
    },

    dietChoices: () => DIETS,

    async setDiet(tags) {
      settings.diet = DIETS.filter((tag) => tags?.includes(tag));
      await saveSettings();
      home.forget('newworld');
      return settings;
    },

    // ---- price history and watching

    async priceHistory(retailer, product) {
      adapter(retailer);
      if (!history.summary(retailer, bookOf(retailer), product.id)) await adapter(retailer).lookup([product.id]).catch(() => {});
      const summary = history.summary(retailer, bookOf(retailer), product.id);
      return { summary, verdict: priceVerdict(summary, { special: Boolean(product.special) }), watch: saved.watch(retailer, product.id) };
    },

    async watches(retailer) {
      adapter(retailer);
      const problem = await refreshSaved(retailer);
      return { watches: watchList(retailer), problem };
    },

    async setWatch(retailer, product, targetCents) {
      adapter(retailer);
      await saved.setWatch(retailer, product.shelf ? { ...product, ...product.shelf, shelf: null } : product, targetCents);
      return watchList(retailer);
    },

    async removeWatch(retailer, id) {
      adapter(retailer);
      await saved.removeWatch(retailer, id);
      return watchList(retailer);
    },

    /** Watches that have newly reached their price, for a notification. */
    async checkWatches() {
      const found = [];
      for (const retailer of settings.clearance ? SHOPS : RETAILERS) {
        if (!saved.watches(retailer).length || (await refreshSaved(retailer))) continue;
        found.push(...(await saved.due(retailer)));
      }
      return found;
    },

    // ---- bundles

    async bundles(retailer) {
      adapter(retailer);
      const problem = await refreshSaved(retailer);
      return { bundles: bundleList(retailer), problem };
    },

    async saveBundle(retailer, name) {
      adapter(retailer);
      const { lines } = await trolley.view(retailer);
      const items = lines.map(({ product, quantity }) => ({ product: product.shelf ? { ...product, ...product.shelf, shelf: null } : product, quantity }));
      await saved.saveBundle(retailer, name, items);
      return bundleList(retailer);
    },

    async deleteBundle(retailer, id) {
      adapter(retailer);
      await saved.deleteBundle(retailer, id);
      return bundleList(retailer);
    },

    // ---- cheaper swaps

    /** `only` names the trolley lines to look at, so each answer can be shown as it comes. */
    async swaps(retailer, only) {
      adapter(retailer);
      await trolley.refreshPrices(retailer).catch((error) => console.warn(`Could not update prices: ${error.message}`));
      const all = (await trolley.view(retailer)).lines;
      const lines = (only ? all.filter((line) => only.includes(line.product.id)) : all).slice(0, SWAP_LINES);
      const shelf = await shelvesOf(retailer, all);
      const results = await mapConcurrent(lines, 5, async ({ product, quantity }) => {
        try {
          const current = { ...product, ...product.shelf, subcategory: product.subcategory ?? shelf.get(product.id) ?? null };
          if (!current.unitPrice) return { status: 'fulfilled', value: null };
          const options = findSwaps({ product: current, quantity }, await adapter(retailer).similar(current, { diet: dietOf(retailer) }));
          const from = { product: current, quantity, costCents: totalCents([{ product: current, quantity }]), amount: amountOf(current, quantity) };
          return { status: 'fulfilled', value: options.length ? { from, options } : null };
        } catch (reason) {
          return { status: 'rejected', reason };
        }
      });
      const failed = results.filter((result) => result.status === 'rejected');
      if (lines.length && failed.length === lines.length) throw failed[0].reason;
      return {
        checked: lines.length - failed.length,
        failed: failed.length,
        swaps: results.map((result) => result.value).filter(Boolean),
      };
    },

    // ---- shopping lists and recipes

    /** `text` is a list, or a link to a recipe. Nothing is added: this only looks. */
    async matchList(retailer, text) {
      adapter(retailer);
      let title = null;
      let entries;
      if (isLink(text?.trim())) {
        const recipe = await readRecipe(text.trim());
        title = recipe.title;
        entries = recipe.ingredients.slice(0, LIST_LIMIT).flatMap((line) => {
          const item = ingredientItem(line);
          // A weight in the line ("500g mince") sets how much loose food to get.
          return item ? [{ text: line, query: item.query, quantity: 1, size: parseSize(line), staple: item.staple, recipe: true }] : [];
        });
      } else {
        entries = parseList(text);
      }
      if (!entries.length) throw new Error('Nothing to look for. Put one item on each line.');

      // What has been bought counts for far more than what was only added here.
      const usuals = await home.usuals(retailer).catch((error) => (console.warn(`Could not read your usuals: ${error.message}`), []));
      const usualIds = new Set(usuals.map((product) => product.id));
      const added = trolley.added(retailer).map((entry) => entry.product).filter((product) => !usualIds.has(product.id));
      const addedIds = new Set(added.map((product) => product.id));
      const notUsual = saved.notUsualIds(retailer);
      const results = await mapConcurrent(entries, 5, async (entry) => {
        try {
          return { status: 'fulfilled', value: await adapter(retailer).list({ query: entry.query, diet: dietOf(retailer) }) };
        } catch (reason) {
          return { status: 'rejected', reason };
        }
      });
      if (results.every((result) => result.status === 'rejected')) throw results[0].reason;
      const rows = entries.map((entry, index) => {
        // The store's own "bought before" mark does not outweigh taking it off the usuals.
        const found = (results[index].value?.products ?? []).map((product) => (notUsual.has(product.id) ? { ...product, boughtBefore: false } : product));
        const ids = new Set(found.map((product) => product.id));
        // Something you have had before may not be on the first page of results.
        const words = entry.query.toLowerCase().split(/\s+/).map((word) => word.replace(/s$/, ''));
        const mine = dietOf(retailer).length ? [] : [...usuals, ...added].filter((product) => !ids.has(product.id) && words.every((word) => product.name.toLowerCase().includes(word)));
        const options = rankChoices(entry, [...mine, ...found], usualIds, { addedIds }).map(({ product, usual }) => ({ product, usual, quantity: quantityFor(entry, product) }));
        return { text: entry.text, staple: Boolean(entry.staple), failed: results[index].status === 'rejected', options };
      });
      return { title, rows };
    },

    /** The title and ingredients of a recipe page. */
    recipe: (address) => readRecipe(address),

    // ---- protein per dollar

    /** Grams of protein per dollar, by product id. Null where the store does not say. */
    async protein(retailer, products) {
      supermarket(retailer);
      const book = nutrition[retailer];
      const wanted = products.slice(0, PROTEIN_BATCH);
      const results = await Promise.allSettled(
        wanted
          .filter((product) => !(product.id in book))
          .map(async (product) => {
            book[product.id] = (await adapter(retailer).detail(product.id)).protein ?? null;
          }),
      );
      if (results.length) {
        const failed = results.filter((result) => result.status === 'rejected');
        if (failed.length === results.length && failed.length === wanted.length) throw failed[0].reason;
        nutritionFile.save(nutrition);
      }
      return Object.fromEntries(wanted.map((product) => [product.id, proteinPerDollar(product, book[product.id])]));
    },

    /** Everyday Rewards: balance, Boosts and what this trolley earns or spends. */
    async rewards() {
      if (!trolley.status('woolworths').signedIn) return { signedIn: false };
      const account = accounts.woolworths;
      const parts = [['balance', 'Balance'], ['offers', 'Boosts'], ['cartRewards', 'This trolley']];
      const results = await Promise.allSettled(parts.map(([method]) => account[method]()));
      const value = (index) => (results[index].status === 'fulfilled' ? results[index].value : null);
      return {
        signedIn: true,
        balance: value(0),
        offers: value(1),
        cart: value(2),
        errors: results.flatMap((result, index) => (result.status === 'rejected' ? [`${parts[index][1]}: ${result.reason.message}`] : [])),
      };
    },

    async cartRewards() {
      return trolley.status('woolworths').signedIn ? accounts.woolworths.cartRewards() : null;
    },

    async boostOffers(offerIds) {
      if (!Array.isArray(offerIds) || !offerIds.length) throw new Error('No Boosts chosen');
      const results = await accounts.woolworths.boost(offerIds.map(String));
      const boosted = results.filter((result) => result.success).length;
      return { boosted, failed: offerIds.length - boosted, rewards: await this.rewards() };
    },

    async useRewards(on) {
      await trolley.exclusive('woolworths', async () => {
        const current = await accounts.woolworths.cartRewards();
        if (on && !(current.eligible && current.maxCents > 0)) throw new Error('Rewards cannot be used on this trolley yet');
        await accounts.woolworths.useRewards(on ? current.maxCents : 0);
      });
      return this.rewards();
    },

    async signedOut(retailer) {
      home.forget(retailer);
      accounts[retailer].forget();
      return trolley.signedOut(retailer);
    },

    stores: (retailer) => adapter(retailer).stores(),
    categories: (retailer) => adapter(retailer).categories(),
    list(retailer, { anyDiet = false, ...options } = {}) {
      const store = adapter(retailer);
      const fullOptions = { ...options, diet: anyDiet ? [] : dietOf(retailer) };
      const key = `${retailer}:${settings.stores[retailer]}:${hasCard(retailer)}:${JSON.stringify(fullOptions)}`;
      return listCache.get(key, async () => {
        const result = await store.list(fullOptions);
        // Half an answer (one of the clearance shops was down) is asked for afresh next time.
        if (result.notice) listCache.clearPrefix(key);
        return result;
      });
    },
    detail(retailer, id) {
      const store = adapter(retailer);
      const key = `${retailer}:${settings.stores[retailer]}:${hasCard(retailer)}:${id}`;
      return detailCache.get(key, () => store.detail(id));
    },
    /** Looks for `product` (with `barcode` if known) in the other store. */
    async counterpart(product, barcode) {
      if (!RETAILERS.includes(product.retailer)) return [];
      const other = product.retailer === 'woolworths' ? 'newworld' : 'woolworths';
      const brand = product.brand ?? ''; // an account trolley line may not say
      const nameWords = product.name.replace(new RegExp(`^${brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*`, 'i'), '').split(/\s+/);
      const queries = [`${brand} ${nameWords.slice(0, 3).join(' ')}`, `${brand} ${nameWords[0] ?? ''}`];
      const seen = new Map();
      for (const query of queries) {
        const result = await adapter(other).list({ query: query.trim() });
        for (const found of result.products) seen.set(found.id, found);
        if ([...seen.values()].some((found) => matchScore(product, found) >= 0.6 || (barcode && found.barcode === barcode))) break;
      }
      const ranked = [...seen.values()]
        .map((found) => ({
          product: found,
          score: matchScore(product, found),
          // Same brand and similar name, even if the sizes differ or cannot be read.
          similarity: brandKey(found.brand) === brandKey(product.brand) ? nameScore(product, found) : 0,
          sameBarcode: Boolean(barcode && found.barcode === barcode),
        }))
        .filter((entry) => entry.sameBarcode || entry.score >= 0.25 || entry.similarity >= 0.4)
        .sort(byConfidence)
        .slice(0, 5);
      // New World only reveals barcodes one product at a time; check candidates concurrently.
      if (barcode && other === 'newworld' && !ranked.some((entry) => entry.sameBarcode)) {
        await Promise.all(
          ranked.slice(0, 4).map(async (entry) => {
            try {
              const detail = await this.detail(other, entry.product.id);
              entry.product = { ...entry.product, barcode: detail.barcode };
              entry.sameBarcode = detail.barcode === barcode;
            } catch (error) {
              console.warn(`Barcode check failed for ${entry.product.id}: ${error.message}`);
            }
          }),
        );
        ranked.sort(byConfidence);
      }
      return ranked;
    },

    /**
     * What each line of `retailer`'s trolley costs there, and what the same thing
     * is at the other store. `only` names the lines to look at, so each answer
     * can be shown as it comes. Neither trolley is changed.
     */
    async compareTrolley(retailer, only) {
      supermarket(retailer);
      await trolley.refreshPrices(retailer).catch((error) => console.warn(`Could not update prices: ${error.message}`));
      const { lines } = await trolley.view(retailer);
      const wanted = (only ? lines.filter((line) => only.includes(line.product.id)) : lines).slice(0, COMPARE_LINES);
      const rows = await mapConcurrent(wanted, 4, async ({ product, quantity, totalCents: costCents }) => {
        // The other store may only sell it by weight, so that is how it is compared.
        const weighed = inUnit(product, true);
        const row = { product: weighed, quantity: quantityIn(product, quantity, true), costCents };
        try {
          const current = { ...weighed, ...weighed.shelf, retailer };
          // New World only says a barcode on the product's own page. It is the surest match there is.
          const barcode = current.barcode ?? (retailer === 'newworld' ? (await this.detail(retailer, current.id).catch(() => null))?.barcode : null);
          return { ...row, ...pickMatch(current, await this.counterpart(current, barcode)) };
        } catch (error) {
          return { ...row, match: null, kind: null, closest: null, failed: error.message };
        }
      });
      if (rows.length && rows.every((row) => row.failed)) throw new Error(rows[0].failed);
      return { rows };
    },

    /**
     * Looks in each of `shops` for the very same product as each line of
     * `retailer`'s trolley, or as each of `products` if given. A row per item:
     * `found` holds `{ store, product, kind }`, with `kind` as matchKind has it,
     * `unchecked` the stores that could not be asked and `partly` those that only
     * half answered. `problems` says why, by store, and `skipped` is how many items
     * were over the limit.
     */
    async findElsewhere(retailer, shops, products) {
      let items;
      if (products) items = products.map((product) => ({ product, quantity: product.qtyMin || 1 }));
      else {
        await trolley.refreshPrices(retailer).catch((error) => console.warn(`Could not update prices: ${error.message}`));
        const { lines } = await trolley.view(retailer);
        items = lines.map(({ product, quantity, totalCents: costCents }) => ({ product: { ...product, ...product.shelf, retailer }, quantity, costCents }));
      }
      // As in compareTrolley: what was bought by the item is looked for by weight.
      items = items.map((item) => ({ ...item, product: inUnit(item.product, true), quantity: quantityIn(item.product, item.quantity, true) }));
      const skipped = Math.max(0, items.length - ELSEWHERE_LINES);
      const problems = {};
      const failures = {}; // in a row, by store
      // New World and Reduced to Clear only give a barcode on the product's own page.
      const barcodeOf = async (store, product) => product.barcode || (await this.detail(store, product.id).catch(() => null))?.barcode || null;
      const rows = await mapConcurrent(items.slice(0, ELSEWHERE_LINES), 3, async (item) => {
        const row = { ...item, found: [], unchecked: [], partly: [] };
        let mine = null;
        for (const store of shops.filter((shop) => shop !== item.product.retailer)) {
          if (failures[store] >= GIVE_UP_AFTER) {
            row.unchecked.push(store);
            continue;
          }
          try {
            mine ??= { ...item.product, barcode: await barcodeOf(item.product.retailer, item.product) };
            const seen = new Map();
            for (const query of searchesFor(mine)) {
              // The same product is the same product, whatever the dietary filter says.
              const result = await this.list(store, { query, anyDiet: store !== CLEARANCE });
              if (result.notice) {
                problems[store] = result.notice;
                if (!row.partly.includes(store)) row.partly.push(store);
              }
              for (const other of result.products) seen.set(other.id, other);
              if ([...seen.values()].some((other) => ['barcode', 'name'].includes(matchKind(mine, other)))) break;
            }
            if (mine.barcode) {
              const close = [...seen.values()]
                .map((other) => ({ other, score: worthChecking(mine, other) }))
                .filter(({ score }) => score >= 0.3)
                .sort((a, b) => b.score - a.score)
                .slice(0, BARCODE_CHECKS);
              for (const { other } of close) seen.set(other.id, { ...other, barcode: await barcodeOf(store, other) });
            }
            for (const other of seen.values()) {
              const kind = matchKind(mine, other);
              if (kind) row.found.push({ store, product: { ...other, retailer: store }, kind });
            }
            failures[store] = 0;
          } catch (error) {
            failures[store] = (failures[store] ?? 0) + 1;
            problems[store] = error.message;
            row.unchecked.push(store);
          }
        }
        return row;
      });
      return { rows, problems, skipped };
    },

    async catalogueStatus() {
      const entries = await Promise.all(
        RETAILERS.map(async (retailer) => {
          const saved = await catalogues.status(retailer);
          return [
            retailer,
            {
              running: downloads.has(retailer),
              count: saved?.count ?? 0,
              downloadedAt: saved?.downloadedAt ?? null,
              storeId: saved?.storeId ?? null,
              store: saved?.store ?? null,
              warnings: saved?.warnings ?? [],
            },
          ];
        }),
      );
      return Object.fromEntries(entries);
    },

    async downloadCatalogue(retailer, onProgress) {
      supermarket(retailer);
      if (downloads.has(retailer)) throw new Error('That download is already running');
      const controller = new AbortController();
      downloads.set(retailer, controller);
      try {
        const storeId = settings.stores[retailer];
        const stores = await adapter(retailer).stores();
        const { products, warnings } = await adapter(retailer).catalogue({
          signal: controller.signal,
          onProgress: (progress) => {
            if (settings.stores[retailer] !== storeId) controller.abort(new Error('Store changed during the download'));
            onProgress?.({ retailer, ...progress });
          },
        });
        if (!products.length) throw new Error('The download returned no products');
        await catalogues.save(retailer, {
          retailer,
          storeId,
          store: stores.find((store) => store.id === storeId)?.name ?? 'Default store',
          downloadedAt: new Date().toISOString(),
          warnings,
          products,
        });
        return { count: products.length, warnings };
      } finally {
        downloads.delete(retailer);
      }
    },

    cancelDownload(retailer) {
      downloads.get(retailer)?.abort(new Error('Download cancelled'));
    },

    catalogueProducts: () => catalogues.products(RETAILERS),
    flush: () => Promise.all([settingsFile.flush(), trolley.flush(), history.flush(), saved.flush(), nutritionFile.flush()]),
  };
}
