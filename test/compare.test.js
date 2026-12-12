// Comparing a whole trolley across the two stores.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pickMatch, priceGap, summarise, unitGap } from '../src/core/compare.js';
import { createService } from '../src/core/service.js';

const thing = (retailer, id, name, priceCents, extra = {}) => ({
  retailer, id, name, brand: name.split(' ')[0], size: /\d+(g|kg|ml|L)$/.exec(name)?.[0] ?? '', priceCents, wasCents: null, perKg: false, inStock: true, qtyMin: 1, qtyStep: 1, unitPrice: null, ...extra,
});
const candidate = (product, score, extra = {}) => ({ product, score, similarity: score, sameBarcode: false, ...extra });

test('only the same product is counted; anything alike is just named', () => {
  const mine = thing('newworld', 'a', 'Anchor Butter 500g', 900);
  const alike = thing('woolworths', 'b', 'Anchor Butter 250g', 500);
  assert.deepEqual(pickMatch(mine, [candidate(alike, 0, { similarity: 1 })]), { match: null, kind: null, closest: alike, outOfStock: false });

  const same = thing('woolworths', 'c', 'Anchor Butter 500g', 850);
  assert.equal(pickMatch(mine, [candidate(same, 1)]).kind, 'name');
  assert.equal(pickMatch(mine, [candidate(same, 0, { sameBarcode: true })]).kind, 'barcode');

  const sold = { ...same, inStock: false };
  assert.deepEqual([pickMatch(mine, [candidate(sold, 1)]).match, pickMatch(mine, [candidate(sold, 1)]).outOfStock], [null, true]);

  // Loose food has no brand or pack size, so the name has to do.
  const loose = { perKg: true, brand: '' };
  const bananas = thing('newworld', 'd', 'Bananas', 349, loose);
  assert.equal(pickMatch(bananas, [candidate(thing('woolworths', 'e', 'Bananas', 399, loose), 0, { similarity: 1 })]).kind, 'name');
});

test('totals cover only what both stores have, with the other store’s multibuys', () => {
  const deal = { id: 'm', qty: 2, cents: 500, limit: 0, mix: false };
  const rows = [
    { quantity: 2, costCents: 600, match: thing('woolworths', 'a', 'Pams Beans 400g', 300, { multibuy: deal }) },
    { quantity: 1, costCents: 700, match: thing('woolworths', 'b', 'Pams Rice 1kg', 750) },
    { quantity: 1, costCents: 999, match: null },
  ];
  const result = summarise(rows);
  assert.deepEqual([result.hereCents, result.thereCents, result.leftOutCents, result.unmatched.length], [1300, 1250, 999, 1]);
  assert.deepEqual(result.compared.map((row) => row.thereCents), [500, 750]);
});

test('it says which store is cheaper, and by how much', () => {
  assert.deepEqual(priceGap(500, 380, 'New World', 'Woolworths'), { cheaper: 'Woolworths', cents: 120, text: '$1.20 cheaper at Woolworths' });
  assert.equal(priceGap(380, 500, 'New World', 'Woolworths').text, '$1.20 cheaper at New World');
  assert.equal(priceGap(500, 500, 'New World', 'Woolworths').text, 'Same price');
  const per = (cents) => ({ unitPrice: { cents, per: 'kg' } });
  assert.equal(unitGap(per(1200), per(1000), 'New World', 'Woolworths').text, '$2.00 per kg cheaper at Woolworths');
  assert.equal(unitGap(per(1200), { unitPrice: { cents: 90, per: 'L' } }, 'New World', 'Woolworths'), null);
  const pack = (cents, size) => ({ ...per(cents), size });
  assert.equal(unitGap(pack(3460, '150g'), pack(3000, '200g'), 'New World', 'Woolworths').text, '$0.46 per 100g cheaper at Woolworths');
  assert.equal(unitGap(pack(3460, '150g'), pack(3000, '1kg'), 'New World', 'Woolworths').text, '$4.60 per kg cheaper at Woolworths');
});

/** Two pretend stores, and a service over them with an empty data folder. */
async function twoStores(t, { woolworths, newworld }) {
  const directory = await mkdtemp(path.join(tmpdir(), 'gcc-compare-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const adapter = (store) => ({
    setStore() {},
    lookup: async (ids) => store.products.filter((product) => ids.includes(product.id)),
    list: async ({ query }) => {
      if (store.down) throw new Error('Woolworths answered HTTP 503');
      const words = query.toLowerCase().split(' ');
      if (store.fails?.some((word) => words.includes(word))) throw new Error('No answer');
      return { products: store.products.filter((product) => words.some((word) => product.name.toLowerCase().includes(word))) };
    },
    detail: async (id) => ({ barcode: store.barcodes?.[id] ?? null }),
  });
  return createService(directory, { adapters: { woolworths: adapter(woolworths), newworld: adapter(newworld) } });
}

test('a trolley is priced at the other store, with what has no match named', async (t) => {
  const butter = thing('newworld', 'n1', 'Anchor Butter 500g', 900);
  const honey = thing('newworld', 'n2', 'Pams Honey 500g', 800);
  const eggs = thing('newworld', 'n3', 'Farmer Eggs 12pk', 1100);
  const service = await twoStores(t, {
    newworld: { products: [butter, honey, eggs], barcodes: { n3: '94' } },
    woolworths: {
      products: [thing('woolworths', 'w1', 'Anchor Butter 500g', 750), thing('woolworths', 'w3', 'Farmer Free Range Dozen', 1200, { barcode: '94' })],
      fails: ['honey'],
    },
  });
  for (const [product, quantity] of [[butter, 2], [honey, 1], [eggs, 1]]) await service.setQuantity('newworld', product, quantity);
  const before = JSON.stringify(await service.trolley('woolworths'));

  const { rows } = await service.compareTrolley('newworld');
  assert.deepEqual(
    rows.map((row) => [row.product.id, row.costCents, row.match?.id ?? null, row.kind, Boolean(row.failed)]),
    [['n1', 1800, 'w1', 'name', false], ['n2', 800, null, null, true], ['n3', 1100, 'w3', 'barcode', false]],
  );
  const result = summarise(rows);
  assert.deepEqual([result.hereCents, result.thereCents, result.leftOutCents], [2900, 2700, 800]);
  // Looking changes neither trolley.
  assert.equal(JSON.stringify(await service.trolley('woolworths')), before);

  const one = await service.compareTrolley('newworld', ['n1']);
  assert.deepEqual(one.rows.map((row) => row.product.id), ['n1']);
});

test('a store that is down is reported, not shown as having nothing', async (t) => {
  const butter = thing('newworld', 'n1', 'Anchor Butter 500g', 900);
  const service = await twoStores(t, { newworld: { products: [butter] }, woolworths: { products: [], down: true } });
  await service.setQuantity('newworld', butter, 1);
  await assert.rejects(service.compareTrolley('newworld'), /HTTP 503/);
});

test('barcode matches take priority, then quantity pricing, then original order', () => {
  const mine = thing('newworld', 'a', 'Anchor Butter 500g', 900);
  const offer = (id, price, kind, extra) => ({ product: thing('woolworths', id, mine.name, price, extra), kind });
  const options = [
    offer('cheap', 200, 'name'),
    offer('single', 500, 'barcode'),
    offer('pair', 600, 'barcode', { multibuy: { qty: 2, cents: 900 } }),
    offer('tie', 450, 'barcode', { inStock: false }),
    offer('name', 100, 'name'),
  ];
  assert.equal(pickMatch(mine, options).match.id, 'single');
  options[3].product.inStock = true;
  assert.equal(pickMatch(mine, options, 2).match.id, 'pair');
});
