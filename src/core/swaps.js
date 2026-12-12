// Finds a cheaper way to buy the same kind of thing, and says plainly what
// changes: what you pay, how much you get, and the price per kg, litre or each.

import { alike, likeness } from './alike.js';
import { totalCents } from './pricing.js';
import { swappedLines } from './shop-plan.js';
import { hasEach, parseSize } from './units.js';

const MEASURES = { kg: 'g', L: 'ml', ea: 'ea', '100 sheets': 'sheet' };
const ENOUGH = 0.9; // this share of the amount you had counts as the same amount
const SMALLEST = 0.7; // less than this and it is not a swap, whatever it costs
const LIMITS = {
  // How much cheaper per unit it has to be, and by how much at the till.
  save: { share: 0.95, cents: 20 },
  less: { share: 0.9, cents: 20 },
  more: { share: 0.85, cents: -Infinity },
};
const ORDER = { save: 0, less: 1, more: 2 };

const shelfPrice = (product) => product.shelf?.priceCents ?? product.priceCents;
const cost = (product, quantity) => totalCents([{ product, quantity }]);

/** Unit price after any deal that buying `quantity` would earn. */
const rate = (product, quantity, cents = cost(product, quantity)) => (product.unitPrice.cents * cents) / (shelfPrice(product) * quantity);

/** What one pack holds, in the same measure as the unit price, or null if unsure. */
function packOf(product) {
  const size = parseSize(product.size);
  return size && size.unit === MEASURES[product.unitPrice?.per] ? size.total : null;
}

/** How much `quantity` of a product comes to (grams, ml, items or sheets), or null if the size is not known. */
export function amountOf(product, quantity) {
  if (product.perKg) return Math.round(quantity * 1000);
  const pack = packOf(product);
  return pack && Math.round(pack * quantity * 1000) / 1000;
}

/** A weight of something sold loose, in the steps the store sells it in. */
function loose(product, grams) {
  const step = product.qtyStep || 0.1;
  const kilos = Math.max(product.qtyMin || step, Math.round(grams / 1000 / step) * step);
  return Number(kilos.toFixed(3));
}

/**
 * The ways of buying `other` in place of what you have: `{ kind, quantity }`.
 * `save` costs less for about as much, `less` costs less for a smaller amount, and
 * `more` costs more but gets a good deal more for it.
 */
function buy(other, need, quantity, quote) {
  const pack = other.perKg ? null : packOf(other);
  if (need === null || (!other.perKg && pack === null)) {
    // Without sizes all that can be compared is like for like.
    const same = quote(quantity);
    return same.savedCents > 0 ? { kind: 'save', ...same } : null;
  }
  if (other.perKg) {
    const wanted = loose(other, need);
    const gets = wanted * 1000;
    if (gets < need * SMALLEST) return null;
    const loosePrice = quote(wanted);
    if (loosePrice.savedCents > 0) return { kind: gets >= need * ENOUGH ? 'save' : 'less', ...loosePrice };
    return gets >= need * 1.2 && gets <= need * 3 ? { kind: 'more', ...loosePrice } : null;
  }
  const enough = quote(Math.max(1, Math.ceil((need * ENOUGH) / pack - 1e-9)));
  if (enough.savedCents > 0) return { kind: 'save', ...enough };
  const near = Math.max(1, Math.round(need / pack));
  if (near < enough.quantity && near * pack >= need * SMALLEST) {
    const smaller = quote(near);
    if (smaller.savedCents > 0) return { kind: 'less', ...smaller };
  }
  const gets = enough.quantity * pack;
  return gets >= need * 1.2 && gets <= need * 3 ? { kind: 'more', ...enough } : null;
}

/**
 * The best alternatives to one trolley line, from `candidates`, best first.
 *
 * Each is `{ product, quantity, kind, costCents, savedCents, percent, amount }`:
 * `savedCents` is what comes off the till (below zero for `more`), `percent` how
 * much cheaper it is per unit, and `amount` what you would get, if known.
 */
export function findSwaps(from, candidates, { count = 3, lines = [from] } = {}) {
  const { product, quantity } = from;
  const unit = product.unitPrice;
  if (!unit?.cents || !(shelfPrice(product) > 0) || !(quantity > 0)) return [];
  const paying = cost(product, quantity);
  const held = new Set(lines.map((line) => line.product.id));
  let before;
  const mine = rate(product, quantity, paying);
  const need = amountOf(product, quantity);
  // Loose food has no pack, however it is counted.
  const onePack = need && (product.perKg || hasEach(product) ? need : need / quantity);
  const sameShelf = Boolean(product.subcategory);
  let similarity;

  const found = [];
  for (const other of candidates) {
    if (other.id === product.id || other.inStock === false) continue;
    if (other.unitPrice?.per !== unit.per || !(other.unitPrice.cents > 0) || !(other.priceCents > 0)) continue;
    // A tiny packet or a huge sack is not a swap for what you chose.
    const pack = other.perKg ? null : packOf(other);
    if (onePack && pack && (pack < onePack * 0.4 || pack > Math.max(onePack * 3, need * 1.25))) continue;
    // Cheap test first: almost every candidate is dearer, and reading names costs more.
    if (!other.multibuy && rate(other, quantity) > mine * 1.6) continue;
    if (!alike(product, other, { sameShelf })) continue;
    // Most substitutions affect only the two products. For shared discounts
    // or a top-up, compare both trolleys before ranking or truncating options.
    const combined = product.multibuy?.mix || other.multibuy?.mix || held.has(other.id);
    const way = buy(other, need, quantity, (n) => {
      const costCents = cost(other, n);
      const savedCents = combined
        ? (before ??= totalCents(lines)) - totalCents(swappedLines(lines, from, { product: other, quantity: n }))
        : paying - costCents;
      return { quantity: n, costCents, savedCents };
    });
    if (!way) continue;
    const share = rate(other, way.quantity, way.costCents) / mine;
    const limit = LIMITS[way.kind];
    if (share > limit.share || way.savedCents < limit.cents) continue;
    // Only build shelf-wide word frequencies if a swap needs ranking.
    similarity ??= likeness(product, candidates);
    found.push({
      product: other,
      ...way,
      percent: Math.round((1 - share) * 100),
      amount: amountOf(other, way.quantity),
      similarity: similarity(other),
    });
  }

  // The more like what you had, the less it has to save to come first.
  const worth = (swap) => (swap.kind === 'more' ? swap.percent : swap.savedCents) * (0.25 + swap.similarity ** 2);
  found.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || worth(b) - worth(a));
  // A bigger pack is a different sort of offer, so the best of those is not crowded out.
  const bulk = found.find((swap) => swap.kind === 'more');
  const best = found.slice(0, count);
  if (bulk && !best.includes(bulk)) best[best.length - 1] = bulk;
  return best.map(({ similarity: _, ...swap }) => swap);
}
