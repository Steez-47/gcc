// The endless part of the home page: what to put where. One shelf of the store
// after another, mixed so neighbours come from different departments, with
// collections of specials in between.

import { canSuggest, percentOff } from './recommend.js';

// Not things to put in front of someone who has not gone looking for them.
const QUIET = /\b(beer|wine|cider|liquor|spirits|smoking|tobacco|contraception|condoms|lubricant|formula)\b/i;
// Its shelves only repeat the departments, and the specials are covered anyway.
const REPEATS = /cracker deals/i;
const quiet = (name) => QUIET.test(name) && !/ginger beer/i.test(name);

/** Where each collection goes, counted in shelves from the top of the feed. */
const COLLECTION_AT = [1, 5, 10, 16];
const FAMILIAR_AT = 3; // one in this many near the top is a shelf you know

export const COLLECTIONS = [
  { id: 'deep', title: 'Prices cut deepest', note: 'A third off or more', fits: (product) => percentOff(product) >= 33 },
  { id: 'cheap', title: 'Specials under $5', note: 'Small prices, still marked down', fits: (product) => !product.perKg && product.priceCents <= 500 && percentOff(product) > 0 },
  { id: 'multi', title: 'Buy more, pay less', note: 'This week’s multibuys', fits: (product) => Boolean(product.multibuy) },
  { id: 'fresh', title: 'Fresh for less', note: 'Fruit, vegetables, meat and bakery', fits: (product) => /fruit|vegetable|meat|seafood|bakery/i.test(product.category ?? '') && percentOff(product) > 0 },
];

/** Every shelf worth showing. Stores without a third level give their aisles. */
export function shelvesOf(tree) {
  const seen = new Set();
  const found = [];
  for (const department of tree) {
    if (REPEATS.test(department.name) || quiet(department.name)) continue;
    for (const aisle of department.children ?? []) {
      if (quiet(aisle.name)) continue;
      for (const shelf of aisle.shelves?.length ? aisle.shelves : [null]) {
        const title = shelf ?? aisle.name;
        // The same shelf can hang under two departments.
        if (quiet(title) || seen.has(title.toLowerCase())) continue;
        seen.add(title.toLowerCase());
        found.push({ kind: 'shelf', title, from: department.name, department: department.value, aisle: aisle.value, aisleName: aisle.name, shelf });
      }
    }
  }
  return found;
}

const shuffled = (list, random) => {
  const copy = [...list];
  for (let index = copy.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
};

/** Shelves dealt out one from each department in turn, so neighbours differ. */
function dealt(shelves, random) {
  const departments = new Map();
  for (const shelf of shelves) {
    if (!departments.has(shelf.from)) departments.set(shelf.from, []);
    departments.get(shelf.from).push(shelf);
  }
  // Deal without reallocating on every step.
  const mixed = [];
  const buckets = [...departments.values()];
  while (buckets.length) {
    for (let index = buckets.length - 1; index > 0; index--) {
      const other = Math.floor(random() * (index + 1));
      [buckets[index], buckets[other]] = [buckets[other], buckets[index]];
    }
    let write = 0;
    for (let read = 0; read < buckets.length; read++) {
      const list = buckets[read];
      mixed.push(list.pop());
      if (list.length) buckets[write++] = list;
    }
    buckets.length = write;
  }
  return mixed;
}

/**
 * The order of the whole feed. `bought` holds names of shelves you have bought
 * from, `added` those you have only put things in the trolley from, and
 * `popular` those the store sells most from. Every shelf bought from comes
 * before any that was only added from, and only the first sort says so.
 * `collections` are the shop's own, where it has some.
 */
export function planFeed(tree, { bought = new Set(), added = new Set(), popular = new Set(), random = Math.random, collections = COLLECTIONS } = {}) {
  const shelves = shuffled(shelvesOf(tree), random);
  const known = [
    ...shelves.filter((shelf) => bought.has(shelf.title)).map((shelf) => ({ ...shelf, familiar: true })),
    ...shelves.filter((shelf) => !bought.has(shelf.title) && added.has(shelf.title)),
  ];
  const rest = shelves.filter((shelf) => !bought.has(shelf.title) && !added.has(shelf.title));
  // Milk and bread come long before bird seed.
  const mixed = [...dealt(rest.filter((shelf) => popular.has(shelf.title)), random), ...dealt(rest.filter((shelf) => !popular.has(shelf.title)), random)];
  const plan = [];
  let mixedIdx = 0;
  let knownIdx = 0;
  while (mixedIdx < mixed.length || knownIdx < known.length) {
    const familiarTurn = knownIdx < known.length && (plan.length % FAMILIAR_AT === 0 || mixedIdx >= mixed.length);
    plan.push(familiarTurn ? known[knownIdx++] : mixed[mixedIdx++]);
  }
  collections.slice(0, COLLECTION_AT.length).forEach(({ id, title, note, all }, index) => {
    // `all: false` is for one that is not specials, so has no "All specials" to go to.
    plan.splice(Math.min(COLLECTION_AT[index], plan.length), 0, { kind: 'collection', id, title, note, ...(all === false && { all }) });
  });
  return plan;
}

/**
 * Up to `count` products for one place in the feed. `claimed` remembers which
 * place showed a product first, so it is not shown again further down.
 */
export function pickForFeed(products, place, claimed, { count = 12 } = {}) {
  const picked = [];
  for (const product of products) {
    if (picked.length >= count) break;
    if (!canSuggest(product) || (claimed.get(product.id) ?? place) !== place) continue;
    claimed.set(product.id, place);
    picked.push(product);
  }
  return picked;
}
