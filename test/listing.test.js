import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appendPage, emptyListing, readProtein } from '../src/renderer/listing.js';

const product = (id, priceCents = 500) => ({ id: String(id), priceCents, name: 'Milk' });

test('a growing list ignores duplicate results within a page as well as across pages', () => {
  const listing = emptyListing();
  const a = product(1);
  const b = product(2);
  const c = product(3);
  assert.deepEqual(appendPage(listing, { products: [a, product(1), b], total: 4, page: 1, hasMore: true }), [a, b]);
  assert.equal(listing.total, 4);
  assert.equal(listing.hasMore, true);
  assert.deepEqual(appendPage(listing, { products: [b, c, c], partial: true, total: 2, page: 2, hasMore: false }), [c]);
  assert.equal(listing.total, 3);
  assert.deepEqual(listing.products, [a, b, c]);
  assert.equal(listing.page, 2);
});

test('protein ranking scans the list once per set of results and accepts pages added during a lookup', async () => {
  const listing = emptyListing();
  const products = Array.from({ length: 480 }, (_, i) => product(i));
  appendPage(listing, { products: products.slice(0, 472) });
  const requests = [];
  let scans = 0;
  let progress;
  const has = listing.protein.has.bind(listing.protein);
  listing.protein.has = (id) => { scans++; return has(id); };
  await readProtein(listing, {
    current: () => true,
    progress: (done, total) => { progress = [done, total]; },
    async read(batch) {
      assert.ok(batch.length <= 8);
      requests.push(...batch);
      if (requests.length === 8) appendPage(listing, { products: products.slice(472) });
      return Object.fromEntries(batch.slice(1).map((item) => [item.id, 10]));
    },
  });
  assert.deepEqual(requests, products);
  assert.ok(scans <= products.length * 3);
  assert.deepEqual(progress, [472, 480]);
  assert.equal(listing.protein.get('0'), null);
  assert.equal(listing.protein.get('1'), 10);
  const changed = emptyListing();
  appendPage(changed, { products: [product(1, 350)] });
  assert.equal(changed.protein.size, 0, 'a different price cannot inherit the old grams per dollar');
});

test('leaving the page stops protein work and a retry only requests unresolved products', async () => {
  const listing = emptyListing();
  appendPage(listing, { products: Array.from({ length: 20 }, (_, i) => product(i)) });
  let current = true;
  const counts = [];
  const options = { current: () => current, progress() {} };
  await readProtein(listing, { ...options, read: async (batch) => {
    counts.push(batch.length);
    if (counts.length === 2) current = false;
    return {};
  } });
  assert.deepEqual(counts, [8, 8]);
  assert.equal(listing.protein.size, 8);
  current = true;
  await assert.rejects(readProtein(listing, { ...options, read: async () => { throw new Error('offline'); } }), /offline/);
  await readProtein(listing, { ...options, read: async (batch) => {
    counts.push(batch.length);
    return {};
  } });
  assert.deepEqual(counts, [8, 8, 8, 4]);
  assert.equal(listing.protein.size, 20);
});
