// A list owns its product index and price-dependent nutrition scores. Leaving
// the list releases them. New prices always get a fresh score.
export const emptyListing = () => ({
  started: Date.now(),
  products: [], ids: new Set(), protein: new Map(),
  total: 0, page: 0, hasMore: false, loading: false, error: null, capped: false,
});

/** Keep the first occurrence, even when a store repeats a product within a page. */
export function appendPage(listing, result) {
  const fresh = [];
  for (const product of result.products) {
    if (listing.ids.has(product.id)) continue;
    listing.ids.add(product.id);
    fresh.push(product);
    listing.products.push(product);
  }
  // Card-free specials are thinned out of larger pages. Only count what arrived.
  const total = result.partial ? listing.products.length : result.total;
  Object.assign(listing, { total, page: result.page, hasMore: result.hasMore, capped: Boolean(result.capped), loading: false });
  if (result.notice) listing.notice = result.notice;
  return fresh;
}

/** Scan once per set of products, including any appended during a slow request. */
export async function readProtein(listing, { read, current, progress }) {
  while (current()) {
    const waiting = listing.products.filter((product) => !listing.protein.has(product.id));
    if (!waiting.length) return;
    const total = listing.products.length;
    for (let i = 0; i < waiting.length; i += 8) {
      progress(total - waiting.length + i, total);
      const batch = waiting.slice(i, i + 8);
      const found = await read(batch);
      if (!current()) return;
      for (const product of batch) listing.protein.set(product.id, found[product.id] ?? null);
    }
  }
}
