// Setting one store's prices against the other's. The interface imports this
// too, so it must stay free of Node.

import { priceLines, totalCents } from './pricing.js';
import { matchKind, packOf } from './sameitem.js';
import { shownUnitPrice } from './units.js';

const money = (cents) => `$${(cents / 100).toFixed(2)}`;

/**
 * 'barcode' or 'name' when a candidate from the other store is the same product,
 * else null. `entry` is one of the service's `counterpart` results.
 */
export function sameAs(product, entry) {
  const kind = 'kind' in entry ? entry.kind : entry.sameBarcode ? 'barcode' : matchKind(product, entry.product);
  return kind === 'size' ? null : kind;
}

export const available = (product) => product.inStock !== false && product.priceCents > 0 && !product.stalePrice;

/** Prefer verified matches, then the cheapest listing for the quantity being bought. */
export function pickMatch(product, candidates, quantity = 1) {
  let match = null;
  let kind = null;
  let closest = null;
  let outOfStock = false;
  let bestCost;
  for (const entry of candidates) {
    const next = sameAs(product, entry);
    if (!next) continue;
    const other = entry.product;
    closest ??= other;
    if (!available(other)) {
      outOfStock ||= other.inStock === false;
      continue;
    }
    if (kind === 'barcode' && next !== 'barcode') continue;
    const cost = totalCents([{ product: other, quantity }]);
    // Keep the first listing on ties, as in a stable sort.
    if (!match || (next === 'barcode' && kind !== 'barcode') || cost < bestCost) {
      match = other;
      kind = next;
      bestCost = cost;
    }
  }
  if (match) return { match, kind, closest: null, outOfStock: false };
  return { match, kind, closest: closest ?? candidates[0]?.product ?? null, outOfStock };
}

export const sourceAvailable = ({ product, costCents }) =>
  !product.stalePrice && product.inStock !== false && (costCents ?? product.priceCents) > 0;

// A different pack is never added to the totals. Prefer the best unit rate
// for roughly the same amount, taking account of multibuys.
function bestSize(product, quantity, here, candidates) {
  const mine = packOf(product);
  let best = null;
  for (const { product: other, kind } of candidates) {
    if (kind !== 'size' || !available(other)) continue;
    const theirs = packOf(other);
    const measure = mine.total && theirs.total ? 'total' : 'count';
    const ratio = theirs[measure] / mine[measure];
    if (!(ratio > 0)) continue;
    const packs = Math.max(1, Math.round(quantity / ratio));
    const cost = totalCents([{ product: other, quantity: packs }]);
    const rate = (cost * quantity) / (packs * ratio * here);
    if (!best || rate < best.rate) best = { product: other, packs, cost, rate };
  }
  return best;
}

// Shared by the trolley panel and Ask GCC.
export function compareLine(row, store) {
  const { product, quantity } = row;
  if (!sourceAvailable(row)) return { product, quantity, costCents: row.costCents ?? 0, match: null, sourceUnavailable: true };
  const candidates = row.found.filter((entry) => entry.store === store);
  const costCents = row.costCents ?? totalCents([{ product, quantity }]);
  const choice = pickMatch(product, candidates, quantity);
  const otherSize = choice.match ? null : bestSize(product, quantity, costCents, candidates);
  return { product, quantity, costCents, ...choice, otherSize };
}

/** Which of two prices is lower, in words. `here` and `there` are store names. */
export function priceGap(hereCents, thereCents, here, there) {
  const cents = Math.abs(hereCents - thereCents);
  if (!cents) return { cheaper: null, cents, text: 'Same price' };
  const cheaper = thereCents < hereCents ? there : here;
  return { cheaper, cents, text: `${money(cents)} cheaper at ${cheaper}` };
}

// A store may omit the unit price even when the pack gives enough information.
function withUnit(product) {
  if (product.unitPrice || !product.priceCents) return product;
  const { total, unit, count } = packOf(product);
  const per = { g: 'kg', ml: 'L', sheet: '100 sheets' }[unit];
  if (!total && !count) return product;
  const cents = total ? product.priceCents * (unit === 'sheet' ? 100 : 1000) / total : product.priceCents / count;
  return { ...product, unitPrice: { per: per ?? 'ea', cents } };
}

// For trolley alternatives, derive both unit prices from the quantities and
// amounts actually priced, including multibuys and limits on specials.
export function pricedPack(product, costCents, packs) {
  return withUnit({ ...product, priceCents: costCents / packs, unitPrice: null });
}

/** For different sizes, compare only on a common measure. */
export function unitGap(mine, theirs, here, there) {
  mine = withUnit(mine);
  theirs = withUnit(theirs);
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
