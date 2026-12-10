// Specials you only get by buying more than one. Neither store can be asked for
// just these, and few specials are, so every page of the specials in question is
// read and the rest dropped.

/** The most pages read for one list. New World stops at 20 itself. */
const MAX_PAGES = 60;
const AT_ONCE = 3; // few enough that a search made meanwhile is not left waiting long

/**
 * Every multibuy among a store's specials, as one list. `read(page)` is the
 * store's list for one of its own pages (1-based), which says how many `pages`
 * there are. A store without a card has already left card-only deals out.
 */
export async function multibuySpecials(read) {
  const first = await read(1);
  const last = Math.min(first.pages ?? 1, MAX_PAGES);
  const pages = [first];
  let next = 2;
  let failed = false;
  const worker = async () => {
    while (!failed && next <= last) {
      const page = next++;
      try {
        pages[page - 1] = await read(page);
      } catch (error) {
        // Skipping a page would quietly hide its multibuys, so it is an error.
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  const seen = new Set();
  const products = pages.flatMap((entry) => entry.products).filter((product) => product.multibuy && !seen.has(product.id) && seen.add(product.id));
  return {
    ...first,
    products,
    total: products.length,
    // "At least" when the store has more specials than could be read.
    capped: Boolean(first.capped) || first.pages > MAX_PAGES,
    page: 1,
    pages: 1,
    hasMore: false,
  };
}
