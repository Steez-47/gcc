// Everything the UI can ask for. No Electron imports, so it runs under plain Node.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createCatalogueStore } from './catalogue.js';
import { createHomeData } from './home.js';
import { brandKey, matchScore, nameScore } from './match.js';
import { createNewWorld, DEFAULT_STORE } from './newworld.js';
import { createTrolley } from './trolley.js';
import { createWoolworths } from './woolworths.js';

export const RETAILERS = ['woolworths', 'newworld'];

const byConfidence = (a, b) => b.sameBarcode - a.sameBarcode || b.score - a.score || b.similarity - a.similarity;

const signedOutAccount = { status: async () => ({ signedIn: false, name: null }), setStore: async () => {}, forget() {} };

export async function createService(
  dataDirectory,
  { adapters = { woolworths: createWoolworths(), newworld: createNewWorld() }, accounts = { woolworths: signedOutAccount, newworld: signedOutAccount } } = {},
) {
  const settingsFile = path.join(dataDirectory, 'settings.json');
  const catalogues = createCatalogueStore(dataDirectory);
  const downloads = new Map();
  // `retailer` stays null until the shopper has picked where to shop.
  let settings = { retailer: null, stores: { woolworths: '', newworld: DEFAULT_STORE } };

  try {
    const saved = JSON.parse(await readFile(settingsFile, 'utf8'));
    settings = { ...settings, ...saved, stores: { ...settings.stores, ...saved.stores } };
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`Ignoring unreadable settings: ${error.message}`);
  }
  for (const retailer of RETAILERS) adapters[retailer].setStore(settings.stores[retailer]);

  const adapter = (retailer) => {
    if (!RETAILERS.includes(retailer)) throw new Error(`Unknown retailer: ${retailer}`);
    return adapters[retailer];
  };

  const trolley = await createTrolley(path.join(dataDirectory, 'trolley.json'), {
    accounts,
    adapters,
    // Woolworths account trolleys get their store on the Woolworths site.
    storeFor: (retailer) => (retailer === 'newworld' ? settings.stores.newworld : null),
  });

  const home = createHomeData({ adapters, accounts, trolley, storeOf: (retailer) => settings.stores[retailer] });

  async function saveSettings() {
    await mkdir(dataDirectory, { recursive: true });
    await writeFile(settingsFile, JSON.stringify(settings, null, 2));
  }

  async function useStore(retailer, id) {
    adapter(retailer).setStore(id);
    settings.stores[retailer] = id;
    await saveSettings();
    await trolley.reprice(retailer).catch((error) => console.warn(`Could not reprice the trolley: ${error.message}`));
  }

  return {
    getSettings: () => settings,
    homeDeals: (retailer) => (adapter(retailer), home.deals(retailer)),
    homePersonal: (retailer) => (adapter(retailer), home.personal(retailer)),
    homePairs: (retailer) => (adapter(retailer), home.pairs(retailer)),

    async setRetailer(retailer) {
      adapter(retailer);
      settings.retailer = retailer;
      await saveSettings();
      return settings;
    },

    async setStore(retailer, id) {
      await useStore(retailer, id);
      // A deliberate choice in the app also moves the account trolley.
      if (trolley.status(retailer).signedIn && id) {
        await accounts[retailer].setStore(id);
        await trolley.refresh(retailer);
      }
      return settings;
    },

    async refreshTrolley(retailer) {
      adapter(retailer);
      let view = await trolley.refresh(retailer);
      // If the account is already set to another New World, follow the account
      // so the prices on screen match the trolley.
      const accountStore = trolley.accountStore(retailer);
      if (retailer === 'newworld' && accountStore && accountStore.id !== settings.stores[retailer]) {
        await useStore(retailer, accountStore.id);
        view = { ...(await trolley.view(retailer)), notice: view.notice ?? `Now showing ${accountStore.name}, the store on your account.`, storeChanged: true };
      }
      return view;
    },

    async setQuantity(retailer, product, quantity) {
      adapter(retailer);
      return trolley.set(retailer, product, quantity);
    },

    trolley: (retailer) => trolley.view(retailer),
    usuals: (retailer) => (adapter(retailer), trolley.usuals(retailer)),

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
    list: (retailer, options) => adapter(retailer).list(options),
    detail: (retailer, id) => adapter(retailer).detail(id),
    /** Looks for `product` (with `barcode` if known) in the other store. */
    async counterpart(product, barcode) {
      const other = product.retailer === 'woolworths' ? 'newworld' : 'woolworths';
      const nameWords = product.name.replace(new RegExp(`^${product.brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*`, 'i'), '').split(/\s+/);
      const queries = [`${product.brand} ${nameWords.slice(0, 3).join(' ')}`, `${product.brand} ${nameWords[0] ?? ''}`];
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
      // New World only reveals barcodes one product at a time.
      if (barcode && other === 'newworld' && !ranked.some((entry) => entry.sameBarcode)) {
        for (const entry of ranked.slice(0, 4)) {
          try {
            const detail = await adapter(other).detail(entry.product.id);
            entry.product = { ...entry.product, barcode: detail.barcode };
            entry.sameBarcode = detail.barcode === barcode;
          } catch (error) {
            console.warn(`Barcode check failed for ${entry.product.id}: ${error.message}`);
          }
          if (entry.sameBarcode) break;
        }
        ranked.sort(byConfidence);
      }
      return ranked;
    },

    async catalogueStatus() {
      const status = {};
      for (const retailer of RETAILERS) {
        const saved = await catalogues.load(retailer);
        status[retailer] = {
          running: downloads.has(retailer),
          count: saved?.products.length ?? 0,
          downloadedAt: saved?.downloadedAt ?? null,
          storeId: saved?.storeId ?? null,
          store: saved?.store ?? null,
          warnings: saved?.warnings ?? [],
        };
      }
      return status;
    },

    async downloadCatalogue(retailer, onProgress) {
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
    flush: () => trolley.flush(),
  };
}
