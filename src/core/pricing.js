// What a trolley costs once multibuys and "limit N" specials are applied. The
// interface imports this too, so it must stay free of Node.
//
// A multibuy is { id, qty, cents, limit, mix }: `qty` items for `cents`. With
// `mix`, any products sharing the id count towards it.

/** An account trolley line keeps the shelf price apart from what it was charged. */
const shelf = (product) => product.shelf ?? product;

const multibuyOf = (product) => {
  const deal = product.multibuy;
  return deal && !product.perKg && deal.qty > 1 && deal.cents > 0 ? deal : null;
};

/** What one item costs at the best rate on offer. */
export function bestRateCents(product) {
  const deal = multibuyOf(product);
  const { priceCents } = shelf(product);
  return deal ? Math.min(priceCents, Math.round(deal.cents / deal.qty)) : priceCents;
}

/** What taking up the deal saves: one special item, or one multibuy. */
export function savingCents(product) {
  const { priceCents, wasCents } = shelf(product);
  const deal = multibuyOf(product);
  if (deal) return Math.max(0, priceCents * deal.qty - deal.cents);
  return wasCents > priceCents && priceCents > 0 ? wasCents - priceCents : 0;
}

export function percentOff(product) {
  const { priceCents, wasCents } = shelf(product);
  const saved = savingCents(product);
  if (!saved) return 0;
  const deal = multibuyOf(product);
  return Math.round((saved / (deal ? priceCents * deal.qty : wasCents)) * 100);
}

export const dealText = (deal) => `${deal.qty} for $${(deal.cents / 100).toFixed(2)}`;

const groupKey = (product) => {
  const deal = multibuyOf(product);
  if (!deal) return null;
  return deal.mix ? `deal:${deal.id}` : `product:${product.id}`;
};

function priceLine(line) {
  const { priceCents, wasCents } = shelf(line.product);
  const price = priceCents ?? 0;
  const special = wasCents > price && price > 0;
  // Past the limit on a special, the rest pay the old price.
  const cheap = special && line.product.limit > 0 ? Math.min(line.quantity, line.product.limit) : line.quantity;
  return {
    ...line,
    totalCents: Math.round(price * cheap + (wasCents ?? price) * (line.quantity - cheap)),
    savedCents: special ? Math.round((wasCents - price) * cheap) : 0,
  };
}

/**
 * Prices `[{ product, quantity }]`, returning each with `totalCents` and
 * `savedCents`, in the same order.
 */
export function priceLines(lines) {
  const priced = lines.map(priceLine);

  const groups = new Map();
  for (const line of priced) {
    const key = groupKey(line.product);
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.push(line);
    else groups.set(key, [line]);
  }
  for (const members of groups.values()) {
    const deal = members[0].product.multibuy;
    const units = members.reduce((sum, line) => sum + Math.floor(line.quantity), 0);
    let left = Math.floor(Math.min(units, deal.limit || Infinity) / deal.qty) * deal.qty;
    if (!left) continue;
    // The dearest items are counted into the deal first.
    const taken = members
      .sort((a, b) => shelf(b.product).priceCents - shelf(a.product).priceCents)
      .map((line) => {
        const count = Math.min(left, Math.floor(line.quantity));
        left -= count;
        return { line, count, value: count * shelf(line.product).priceCents };
      })
      .filter((entry) => entry.count);
    const value = taken.reduce((sum, entry) => sum + entry.value, 0);
    const bundles = taken.reduce((sum, entry) => sum + entry.count, 0) / deal.qty;
    const saved = Math.max(0, value - bundles * deal.cents);
    let shared = 0;
    taken.forEach((entry, index) => {
      const part = index === taken.length - 1 ? saved - shared : Math.round((saved * entry.value) / value);
      shared += part;
      entry.line.totalCents -= part;
      entry.line.savedCents += part;
    });
  }
  return priced;
}

export function totalCents(lines) {
  // Swap and comparison searches price one candidate at a time.
  if (lines.length === 1 && !multibuyOf(lines[0].product)) return priceLine(lines[0]).totalCents;
  return priceLines(lines).reduce((sum, line) => sum + line.totalCents, 0);
}

/**
 * Multibuys that are part-way there. Each says how many more of `productId`
 * would complete it, and what that does to the total (it can go down).
 */
export function multibuyNudges(lines) {
  const groups = new Map();
  for (const line of lines) {
    const key = groupKey(line.product);
    if (!key) continue;
    let group = groups.get(key);
    if (!group) {
      group = { first: line, members: [], units: 0 };
      groups.set(key, group);
    }
    group.members.push(line);
    group.units += Math.floor(line.quantity);
  }
  const nudges = [];
  for (const { first: line, members, units } of groups.values()) {
    const deal = line.product.multibuy;
    const need = deal.qty - (units % deal.qty);
    if (!units || need === deal.qty || units + need > (deal.limit || Infinity)) continue;
    // Price only the affected multibuy group rather than re-pricing the entire trolley.
    const before = totalCents(members);
    const more = members.map((other) => (other === line ? { ...other, quantity: other.quantity + need } : other));
    const extraCents = totalCents(more) - before;
    const savedCents = need * shelf(line.product).priceCents - extraCents;
    if (savedCents <= 0) continue;
    nudges.push({ productId: line.product.id, need, extraCents, savedCents, deal });
  }
  return nudges;
}
