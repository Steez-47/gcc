// Things you asked GCC to remember: bundles to add in one go, prices to watch
// for, and what you do not count as a usual. Kept on this computer, one set per
// store.

import { jsonFile } from './jsonfile.js';
import { bestRateCents } from './pricing.js';
import { hasEach, inUnit } from './units.js';

const NAME_LIMIT = 60;
const perShop = (make) => ({ woolworths: make(), newworld: make(), clearance: make() });
const empty = () => ({ bundles: perShop(() => []), watches: perShop(() => ({})), notUsual: perShop(() => ({})) });

/** A newer copy of a saved product, without losing what only the old one knew. */
export const freshen = (old, fresh) => {
  if (!fresh) return { ...old, stalePrice: true };
  const merged = {
    ...old,
    ...fresh,
    category: fresh.category ?? old?.category ?? null,
    subcategory: fresh.subcategory ?? old?.subcategory ?? null,
    // Not every answer from a store says what one weighs.
    each: fresh.each ?? (fresh.perKg ? old?.each : null) ?? null,
    shelf: null,
    stalePrice: false,
  };
  // The store prices it by weight; one kept by the item stays that way.
  return hasEach(old) && !old.perKg ? inUnit(merged, false) : merged;
};

export async function createSaved(file, { now = Date.now } = {}) {
  const store = await jsonFile(file);
  const base = empty();
  const data = {
    bundles: { ...base.bundles, ...store.data?.bundles },
    watches: { ...base.watches, ...store.data?.watches },
    notUsual: { ...base.notUsual, ...store.data?.notUsual },
  };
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

    /** What the shopper has taken off their usuals. The store's own history keeps it. */
    removedUsuals: (retailer) => Object.values(data.notUsual[retailer]),
    notUsualIds: (retailer) => new Set(Object.keys(data.notUsual[retailer])),

    // The size tells two of the same name apart when they are listed to be put back.
    async removeUsual(retailer, { id, name, size = '' }) {
      data.notUsual[retailer][id] = { id, name, size };
      await save();
    },

    async restoreUsual(retailer, id) {
      delete data.notUsual[retailer][id];
      await save();
    },

    ids: (retailer) =>
      new Set([...Object.keys(data.watches[retailer]), ...bundles(retailer).flatMap((bundle) => bundle.items.map((item) => item.product.id))]),

    /** Applies today's prices to everything saved. */
    async update(retailer, fresh, requested) {
      const update = (item) => {
        if (!requested || requested.has(item.product.id)) item.product = freshen(item.product, fresh.get(item.product.id));
      };
      for (const bundle of bundles(retailer)) bundle.items.forEach(update);
      watches(retailer).forEach(update);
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
