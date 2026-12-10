// Setting one store's prices against the other's. The interface imports this
// too, so it must stay free of Node.

import { priceLines } from './pricing.js';
import { shownUnitPrice } from './units.js';

/** How much of two names must be shared for them to be taken as the same product. */
const SAME_NAME = 0.6;

const money = (cents) => `$${(cents / 100).toFixed(2)}`;

/**
 * 'barcode' or 'name' when a candidate from the other store is the same product,
 * else null. `entry` is one of the service's `counterpart` results.
 */
export function sameAs(product, entry) {
  if (entry.sameBarcode) return 'barcode';
  if (product.perKg !== entry.product.perKg) return null;
  // Brand, pack size and name. Loose food mostly has no brand or size to go on.
  if (entry.score >= SAME_NAME) return 'name';
  return product.perKg && !product.brand && !entry.product.brand && entry.similarity >= SAME_NAME ? 'name' : null;
}

/**
 * The product to price `product` against, from the other store's candidates.
 * Anything merely similar is only offered as the `closest`, and never counted.
 */
export function pickMatch(product, candidates) {
  const same = candidates.filter((entry) => sameAs(product, entry));
  const found = same.find((entry) => entry.product.inStock !== false && entry.product.priceCents > 0);
  if (found) return { match: found.product, kind: sameAs(product, found), closest: null, outOfStock: false };
  return { match: null, kind: null, closest: candidates[0]?.product ?? null, outOfStock: same.length > 0 };
}

/** Which of two prices is lower, in words. `here` and `there` are store names. */
export function priceGap(hereCents, thereCents, here, there) {
  const cents = Math.abs(hereCents - thereCents);
  if (!cents) return { cheaper: null, cents, text: 'Same price' };
  const cheaper = thereCents < hereCents ? there : here;
  return { cheaper, cents, text: `${money(cents)} cheaper at ${cheaper}` };
}

/** For things that are only alike: the price per kg (or 100g), litre or item, if both give one. */
export function unitGap(mine, theirs, here, there) {
  const [a, b] = [mine.unitPrice, theirs.unitPrice];
  if (!a || !b || a.per !== b.per) return null;
  // Per 100g only when both are shown that way.
  const shown = [shownUnitPrice(mine), shownUnitPrice(theirs)];
  const [x, y] = shown.every((unit) => unit.per === '100g') ? shown : [a, b];
  const gap = priceGap(Math.round(x.cents), Math.round(y.cents), here, there);
  return gap.cheaper && { ...gap, text: `${money(gap.cents)} per ${x.per} cheaper at ${gap.cheaper}` };
}

/**
 * Adds up a compared trolley. Only lines with a match are in either total, so the
 * two are for the same shopping. `rows` are `{ quantity, costCents, match }`.
 */
export function summarise(rows) {
  const matched = rows.filter((row) => row.match);
  // Priced together, so a multibuy that takes several of them is counted.
  const there = priceLines(matched.map((row) => ({ product: row.match, quantity: row.quantity })));
  const compared = matched.map((row, index) => ({ ...row, thereCents: there[index].totalCents }));
  const sum = (list, key) => list.reduce((total, row) => total + row[key], 0);
  const unmatched = rows.filter((row) => !row.match);
  return { compared, unmatched, hereCents: sum(compared, 'costCents'), thereCents: sum(compared, 'thereCents'), leftOutCents: sum(unmatched, 'costCents') };
}
