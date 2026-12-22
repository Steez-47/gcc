// One shopping list priced at several stores. The interface imports this, so it
// must stay free of Node.

import { totalCents } from './pricing.js';
import { CLEARANCE } from './shops.js';
import { parseSize } from './units.js';

const SAME_SIZE = 0.06;

/** How much is being bought in all, or null when the pack does not say. */
function bought({ product, quantity }) {
  if (product.perKg) return { total: quantity * 1000, unit: 'g' };
  const size = parseSize(product.size);
  return size && { total: size.total * quantity, unit: size.unit };
}

/** Whether two picks come to different amounts, as far as anyone can tell. */
export function sizesDiffer(a, b) {
  const [one, other] = [bought(a), bought(b)];
  if (!one || !other || one.unit !== other.unit) return false;
  return Math.abs(one.total - other.total) / Math.max(one.total, other.total) > SAME_SIZE;
}

/**
 * Which of a store's choices to compare with `anchor`, the pick at the first
 * store: the likeliest one that comes to the same amount. A list that just says
 * "milk" would otherwise set two litres against three. Something bought there
 * before stays the pick.
 */
export function pickLike(anchor, options) {
  if (!anchor || !options.length || options[0].usual) return 0;
  const same = options.findIndex((option) => bought(option) && bought(anchor)?.unit === bought(option).unit && !sizesDiffer(anchor, option));
  return Math.max(same, 0);
}

/**
 * Prices the wanted lines at each store. Each line is { wanted, picks }, with a
 * { product, quantity } or nothing for every store.
 *
 * Totals for different sets of things cannot be compared, so `shared` counts the
 * lines that every store in `ranked` could supply, and `ranked` prices only
 * those, cheapest first. `uneven` has the ones that come to different amounts.
 * The clearance shops stock so little that they would leave nothing to compare,
 * so they are only ranked when there is no pair of supermarkets.
 */
export function priceList(lines, stores) {
  const wanted = lines.filter((line) => line.wanted);
  const at = (store, set) => totalCents(set.map((line) => line.picks[store]));
  const totals = Object.fromEntries(
    stores.map((store) => {
      const found = wanted.filter((line) => line.picks[store]);
      return [store, { found: found.length, cents: at(store, found) }];
    }),
  );
  const stocked = stores.filter((store) => totals[store].found);
  const supermarkets = stocked.filter((store) => store !== CLEARANCE);
  const compared = supermarkets.length > 1 ? supermarkets : stocked;
  if (compared.length < 2) return { wanted: wanted.length, totals, shared: 0, uneven: [], ranked: [] };
  const shared = wanted.filter((line) => compared.every((store) => line.picks[store]));
  const uneven = shared.filter(({ picks }) => compared.some((store) => sizesDiffer(picks[compared[0]], picks[store])));
  const ranked = compared.map((store) => ({ store, cents: at(store, shared) })).sort((a, b) => a.cents - b.cents);
  return { wanted: wanted.length, totals, shared: shared.length, uneven, ranked };
}
