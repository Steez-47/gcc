// Things you asked GCC to remember: bundles to add in one go, and prices to
// watch for. Kept on this computer, one set per store.

import { jsonFile } from './jsonfile.js';
import { bestRateCents } from './pricing.js';

const NAME_LIMIT = 60;
const empty = () => ({ bundles: { woolworths: [], newworld: [] }, watches: { woolworths: {}, newworld: {} } });

/** A newer copy of a saved product, without losing what only the old one knew. */
export const freshen = (old, fresh) =>
  fresh
    ? { ...old, ...fresh, category: fresh.category ?? old?.category ?? null, subcategory: fresh.subcategory ?? old?.subcategory ?? null, shelf: null, stalePrice: false }
    : { ...old, stalePrice: true };

export async function createSaved(file, { now = Date.now } = {}) {
  const store = await jsonFile(file);
  const base = empty();
  const data = { bundles: { ...base.bundles, ...store.data?.bundles }, watches: { ...base.watches, ...store.data?.watches } };
  const save = () => store.save(data);

  const bundles = (retailer) => data.bundles[retailer];
  const watches = (retailer) => Object.values(data.watches[retailer]);

  return {
    bundles,
    watches,
    watch: (retailer, id) => data.watches[retailer][id] ?? null,

    /** Saving under an existing name replaces that bundle. */
    async saveBundle(retailer, name, items) {
      const title = String(name ?? '').trim().slice(0, NAME_LIMIT);
      if (!title) throw new Error('Give the bundle a name');
      const kept = items.filter((item) => item.product?.id && item.quantity > 0).map(({ product, quantity }) => ({ product, quantity }));
      if (!kept.length) throw new Error('There is nothing to save');
      const existing = bundles(retailer).find((bundle) => bundle.name.toLowerCase() === title.toLowerCase());
      if (existing) Object.assign(existing, { name: title, items: kept });
      else bundles(retailer).push({ id: `${now().toString(36)}-${bundles(retailer).length}`, name: title, items: kept });
      await save();
      return bundles(retailer);
    },

    async deleteBundle(retailer, id) {
      data.bundles[retailer] = bundles(retailer).filter((bundle) => bundle.id !== id);
      await save();
      return bundles(retailer);
    },

    async setWatch(retailer, product, targetCents) {
      const target = Math.round(Number(targetCents));
      if (!(target > 0)) throw new Error('Enter the price you are waiting for');
      data.watches[retailer][product.id] = { product, targetCents: target, told: null };
      await save();
    },

    async removeWatch(retailer, id) {
      delete data.watches[retailer][id];
      await save();
    },

    ids: (retailer) =>
      new Set([...Object.keys(data.watches[retailer]), ...bundles(retailer).flatMap((bundle) => bundle.items.map((item) => item.product.id))]),

    /** Applies today's prices to everything saved. */
    async update(retailer, fresh) {
      for (const bundle of bundles(retailer)) for (const item of bundle.items) item.product = freshen(item.product, fresh.get(item.product.id));
      for (const watch of watches(retailer)) watch.product = freshen(watch.product, fresh.get(watch.product.id));
      await save();
    },

    /** Watches that have just reached their price. Each price is only told once. */
    async due(retailer) {
      const found = [];
      let changed = false;
      for (const watch of watches(retailer)) {
        if (watch.product.stalePrice) continue;
        const paid = bestRateCents(watch.product);
        if (isHit(watch)) {
          if (watch.told !== paid) {
            watch.told = paid;
            found.push(watch);
            changed = true;
          }
        } else if (watch.told !== null) {
          watch.told = null;
          changed = true;
        }
      }
      if (changed) await save();
      return found;
    },

    flush: store.flush,
  };
}

/** True when a watched product can be had at or under the price asked for. */
export const isHit = ({ product, targetCents }) => !product.stalePrice && product.inStock !== false && bestRateCents(product) <= targetCents;
