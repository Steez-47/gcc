// A diary of prices GCC has seen, per store. The stores only say what something
// costs today, so history starts when it is first looked at.

import { jsonFile } from './jsonfile.js';

const DAY = 86400000;
const POINTS = 120; // price changes kept per product
const PRODUCTS = 4000; // products kept per store
const ENOUGH_DAYS = 7;

export const dayOf = (time) => Math.floor((time - new Date(time).getTimezoneOffset() * 60000) / DAY);
const timeOf = (day) => day * DAY + new Date(day * DAY).getTimezoneOffset() * 60000 + DAY / 2;

export async function createPriceHistory(file, { now = Date.now, keep = () => new Set(), delayMs = 2000 } = {}) {
  const store = await jsonFile(file, { delayMs });
  const data = store.data ?? {};
  // Count an existing diary once. Recording a small page should not have
  // to enumerate thousands of unrelated products on every visit.
  const counts = new WeakMap();
  const bookFor = (retailer, storeId) => {
    const shops = (data[retailer] ??= {});
    return (shops[storeId || 'default'] ??= {});
  };

  function trim(retailer, book) {
    const ids = Object.keys(book);
    const wanted = keep(retailer);
    const remove = ids.filter((id) => !wanted.has(id))
      .sort((a, b) => book[a].s - book[b].s)
      .slice(0, ids.length - PRODUCTS);
    for (const id of remove) delete book[id];
    return ids.length - remove.length;
  }

  return {
    record(retailer, storeId, products) {
      const today = dayOf(now());
      const book = bookFor(retailer, storeId);
      let count = counts.get(book) ?? Object.keys(book).length;
      let changed = false;
      for (const product of products) {
        const cents = product.priceCents;
        if (!product.id || !(cents > 0)) continue;
        let entry = book[product.id];
        if (!entry) {
          entry = book[product.id] = { p: [], s: today };
          count++;
        }
        const last = entry.p.at(-1);
        if (last?.[1] === cents) {
          changed ||= entry.s !== today;
        } else {
          if (last?.[0] === today) entry.p.pop();
          if (entry.p.at(-1)?.[1] !== cents) entry.p.push([today, cents]);
          if (entry.p.length > POINTS) entry.p.splice(0, entry.p.length - POINTS);
          changed = true;
        }
        entry.s = today;
      }
      if (changed && count > PRODUCTS * 1.1) count = trim(retailer, book);
      counts.set(book, count);
      if (!changed) return;
      store.save(data);
    },

    summary(retailer, storeId, id) {
      const entry = bookFor(retailer, storeId)[id];
      if (!entry?.p.length) return null;
      const held = new Map(); // how many days each price lasted
      let lowest = entry.p[0];
      let highest = entry.p[0];
      entry.p.forEach(([day, cents], index) => {
        const until = entry.p[index + 1]?.[0] ?? entry.s + 1;
        held.set(cents, (held.get(cents) ?? 0) + Math.max(1, until - day));
        if (cents <= lowest[1]) lowest = [day, cents];
        if (cents > highest[1]) highest = [day, cents];
      });
      return {
        points: entry.p.map(([day, cents]) => ({ time: timeOf(day), cents })),
        since: timeOf(entry.p[0][0]),
        lastSeen: timeOf(entry.s),
        days: entry.s - entry.p[0][0] + 1,
        currentCents: entry.p.at(-1)[1],
        lowest: { cents: lowest[1], time: timeOf(lowest[0]) },
        highestCents: highest[1],
        usualCents: [...held].sort((a, b) => b[1] - a[1])[0][0],
      };
    },

    flush: store.flush,
  };
}

const money = (cents) => `$${(cents / 100).toFixed(2)}`;
let shortDate;
const date = (time) => (shortDate ??= new Intl.DateTimeFormat('en-NZ', { day: 'numeric', month: 'short' })).format(time);

/** The answer to "is this really a special?". */
export function priceVerdict(summary, { special = false } = {}) {
  if (!summary) return { tone: 'unknown', text: 'No history yet.' };
  const { currentCents, lowest, highestCents, usualCents, days, since } = summary;
  if (highestCents === lowest.cents) {
    const text = days < ENOUGH_DAYS ? `Tracking since ${date(since)}. Check back after a week or so.` : `It has been ${money(currentCents)} the whole time since ${date(since)}.`;
    return { tone: days >= ENOUGH_DAYS && special ? 'poor' : 'unknown', text: days >= ENOUGH_DAYS && special ? `${text} This “special” is the usual price.` : text };
  }
  if (currentCents <= lowest.cents) return { tone: 'good', text: `The lowest price GCC has seen here since ${date(since)}.` };
  if (special && currentCents >= usualCents) return { tone: 'poor', text: `Not much of a special: it is usually ${money(usualCents)}, and was ${money(lowest.cents)} on ${date(lowest.time)}.` };
  return { tone: 'fair', text: `It has been cheaper: ${money(lowest.cents)} on ${date(lowest.time)}.` };
}
