// Membership cards: Everyday Rewards at Woolworths, Clubcard at New World. Some
// prices and deals only apply to members. A shopper without the card can switch
// that off, and then every price shown is the one anybody pays.

import { savingCents } from './pricing.js';

export const CARDS = {
  woolworths: { name: 'Everyday Rewards', short: 'Rewards card', a: 'an Everyday Rewards card' },
  newworld: { name: 'Clubcard', short: 'Clubcard', a: 'a Clubcard' },
};

/** Whether `settings` has the card for `retailer`; people have one until they say otherwise. */
export const hasCard = (settings, retailer) => settings?.cards?.[retailer] !== false;

/** How many server pages one page of card-free specials is read from (see `standardSpecials`). */
const SPAN = { woolworths: 1, newworld: 3 };

/**
 * One page of specials without the ones that need a card. Neither store can
 * filter those out, so a few of the store's own pages are read together and the
 * card-only ones dropped. So are "specials" that cost the same as ever, which
 * New World marks too. The count is then "at least", never an exact total.
 *
 * `read(page)` is the store's list for one of its own pages (1-based).
 */
export async function standardSpecials(read, { retailer, page = 1 } = {}) {
  const span = SPAN[retailer] ?? 1;
  const first = (page - 1) * span + 1;
  // The first page says whether there are any more, which saves asking for ones that are not there.
  const pages = [await read(first)];
  if (pages[0].hasMore && span > 1) {
    const rest = await Promise.allSettled(Array.from({ length: span - 1 }, (_, index) => read(first + 1 + index)));
    // Skipping a failed page would quietly hide its specials, so it is an error.
    const failed = rest.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
    pages.push(...rest.map((result) => result.value));
  }
  const seen = new Set();
  const products = pages
    .flatMap((entry) => entry.products)
    .filter((product) => !product.memberOnly && savingCents(product) > 0 && !seen.has(product.id) && seen.add(product.id));
  const more = Boolean(pages.at(-1).hasMore);
  return {
    ...pages[0],
    products,
    total: products.length,
    capped: more,
    page,
    hasMore: more,
    partial: true,
  };
}
