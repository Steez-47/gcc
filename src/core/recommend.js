// What the home page suggests. Plain functions over product lists, so each rule
// can be tested without a store.

import { percentOff, savingCents } from './pricing.js';

export { percentOff };

const DAY = 86400000;

// Never pushed as a recommendation; still available to anyone who looks for it.
const RESTRICTED = /\b((?<!ginger |root )beer|wine|cider|liquor|spirits?|tobacco|cigarettes?|vapes?|vaping)\b/i;
export const canSuggest = (product) => !RESTRICTED.test(`${product.category ?? ''} ${product.name}`) && product.inStock !== false;

/** The deals worth shouting about: deep and worth real money, without repeats. */
export function rankDeals(products, { count = 13 } = {}) {
  // Precompute deal score once per product instead of recomputing during O(N log N) sort.
  const seen = new Set();
  const scored = [];
  for (const product of products) {
    if (seen.has(product.id)) continue;
    const pct = percentOff(product);
    if (pct < 10 || !canSuggest(product)) continue;
    seen.add(product.id);
    const score = (pct / 100) * (product.multibuy ? 0.8 : 1) + Math.min(savingCents(product) / 2000, 0.3);
    scored.push({ product, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const picked = [];
  const pickedSet = new Set();
  const brands = new Map();
  const aisles = new Map();
  // First pass keeps the line-up varied; the second fills any gaps.
  for (const strict of [true, false]) {
    for (const { product } of scored) {
      if (picked.length >= count) break;
      if (pickedSet.has(product)) continue;
      const brand = product.brand?.toLowerCase() || product.id;
      const aisle = product.category || product.id;
      if (strict && (brands.get(brand) >= 1 || aisles.get(aisle) >= 3)) continue;
      picked.push(product);
      pickedSet.add(product);
      brands.set(brand, (brands.get(brand) ?? 0) + 1);
      aisles.set(aisle, (aisles.get(aisle) ?? 0) + 1);
    }
  }
  return picked;
}

// Sells in great numbers, but nobody thinks of it as part of the shop.
const NOT_AN_ESSENTIAL = /\b(shopping|carry|reusable) bags?\b|\bgift ?cards?\b/i;

/**
 * The basics, from a store's best sellers: one of each kind, so it reads as milk,
 * bread and bananas rather than six kinds of milk. `have` is what the shopper
 * already buys, which they need no reminding of; `shown` is already on screen.
 */
export function pickEssentials(products, { count = 20, have = [], shown = [] } = {}) {
  const ids = new Set([...have, ...shown].map((product) => product.id));
  const kinds = new Set(have.map((product) => product.subcategory).filter(Boolean));
  const departments = new Map();
  const picked = [];
  for (const product of products) {
    if (picked.length >= count) break;
    const kind = product.subcategory;
    if (ids.has(product.id) || kinds.has(kind) || !canSuggest(product) || NOT_AN_ESSENTIAL.test(product.name)) continue;
    if (kind) kinds.add(kind);
    else {
      // Woolworths does not say which shelf, so a department only gets so many.
      const taken = departments.get(product.category) ?? 0;
      if (taken >= 4) continue;
      departments.set(product.category, taken + 1);
    }
    ids.add(product.id);
    picked.push(product);
  }
  return picked;
}

/** For each aisle with deals: how deep they go, and a face for the tile. */
export function aisleDeals(products, { count = 8 } = {}) {
  const aisles = new Map();
  for (const product of products) {
    const off = percentOff(product);
    if (!off || !product.category || !canSuggest(product)) continue;
    const entry = aisles.get(product.category) ?? { name: product.category, deals: 0, upTo: 0, image: null };
    entry.deals++;
    if (off > entry.upTo && product.image) Object.assign(entry, { upTo: off, image: product.image });
    aisles.set(product.category, entry);
  }
  return [...aisles.values()].filter((entry) => entry.image).sort((a, b) => b.deals - a.deals).slice(0, count);
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** One entry per product: how often and how lately it has been bought. */
export function habits(purchases) {
  const byId = new Map();
  for (const purchase of purchases) {
    if (!purchase.id || !Number.isFinite(purchase.date)) continue;
    const entry = byId.get(purchase.id) ?? { id: purchase.id, days: new Map(), product: null, quantity: 1, last: 0 };
    entry.days.set(Math.floor(purchase.date / DAY), purchase.date);
    // How much, and whether that was a count of items, go by the latest time.
    if (purchase.date >= entry.last) Object.assign(entry, { last: purchase.date, quantity: purchase.quantity ?? entry.quantity, each: Boolean(purchase.each) });
    entry.product = purchase.product ?? entry.product;
    byId.set(purchase.id, entry);
  }
  return [...byId.values()].map(({ days, ...entry }) => ({ ...entry, times: days.size, dates: [...days.keys()].sort((a, b) => a - b) }));
}

/**
 * Things bought at a steady rhythm that are about due again. `due` is the share
 * of the usual gap that has passed: 1 means due today.
 */
export function runningLow(purchases, { now = Date.now(), count = 8 } = {}) {
  const today = Math.floor(now / DAY);
  return habits(purchases)
    .filter((habit) => habit.times >= 2)
    .map((habit) => {
      const gaps = habit.dates.slice(1).map((day, index) => day - habit.dates[index]);
      const every = Math.round(median(gaps));
      const since = today - habit.dates.at(-1);
      return { id: habit.id, product: habit.product, every, since, due: since / every };
    })
    // Long overdue usually means it is no longer wanted.
    .filter((entry) => entry.every >= 3 && entry.every <= 90 && entry.due >= 0.75 && entry.due <= 3)
    .sort((a, b) => Math.abs(a.due - 1.1) - Math.abs(b.due - 1.1))
    .slice(0, count);
}

const PAIRS = [
  [/spaghetti|penne|fettuccine|\bpasta\b(?!.*sauce)/i, 'pasta sauce'],
  [/pasta sauce|passata/i, 'parmesan'],
  [/\bmince\b/i, 'taco shells'],
  [/taco|tortilla|wraps?\b/i, 'salsa'],
  [/sausages?\b(?!.*roll)/i, 'tomato sauce'],
  [/\bbread\b|toast|bagels?|crumpets?/i, 'butter'],
  [/\bbutter\b(?!.*chicken)/i, 'jam'],
  [/\beggs\b/i, 'bacon'],
  [/cereal|muesli|weet.?bix|oats/i, 'milk'],
  [/coffee/i, 'chocolate biscuits'],
  [/\btea\b|tea bags/i, 'biscuits'],
  [/chips|crisps|crackers/i, 'dip'],
  [/chicken (breast|thigh|drum)/i, 'stir fry vegetables'],
  [/curry|butter chicken/i, 'basmati rice'],
  [/\brice\b(?!.*(pudding|cracker))/i, 'curry sauce'],
  [/lettuce|salad/i, 'salad dressing'],
  [/strawberr|\bberries\b/i, 'yoghurt'],
  [/ice cream/i, 'ice cream cones'],
  [/pizza/i, 'garlic bread'],
  [/burger|patties/i, 'burger buns'],
  [/nappies/i, 'baby wipes'],
  [/dog food|cat food/i, 'pet treats'],
];

/** Searches worth running because of what is already in the trolley. */
export function pairIdeas(products, { count = 6 } = {}) {
  const ideas = [];
  const used = new Set();
  const names = products.map((product) => product.name);
  // Most recently added first.
  for (const product of [...products].reverse()) {
    const match = PAIRS.find(([pattern, term]) => pattern.test(product.name) && !used.has(term));
    if (!match) continue;
    const [, term] = match;
    // Nothing to suggest if something like it is already in the trolley.
    const words = term.split(' ');
    if (names.some((name) => words.every((word) => name.toLowerCase().includes(word.replace(/s$/, ''))))) continue;
    used.add(term);
    ideas.push({ because: product, term });
    if (ideas.length >= count) break;
  }
  return ideas;
}

/** The best-value, relevant search result to offer for one idea. */
export function pickPair(results, term, taken) {
  const words = term.split(' ').map((word) => word.replace(/s$/, ''));
  const fits = results.filter((product) => canSuggest(product) && !taken.has(product.id) && words.every((word) => product.name.toLowerCase().includes(word)));
  return fits.slice(0, 8).sort((a, b) => percentOff(b) - percentOff(a))[0] ?? null;
}
