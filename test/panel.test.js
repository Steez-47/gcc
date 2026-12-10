// The product panel, built in a stand-in page.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPage, settle } from './dom.js';

const theirs = { retailer: 'newworld', id: 'n1', name: 'Anchor Milk 2L', brand: 'Anchor', size: '2L', priceCents: 520, wasCents: null, perKg: false, inStock: true, qtyMin: 1, qtyStep: 1, image: '' };
const mine = { ...theirs, retailer: 'woolworths', id: 'w1', priceCents: 640 };

const page = createPage({
  detail: async () => ({ images: [], sections: [], nutrition: null, raw: {}, barcode: '9400000000000' }),
  counterpart: async () => [{ product: theirs, sameBarcode: true, score: 1, similarity: 1 }],
  priceHistory: async () => ({ summary: null, verdict: { tone: '', text: 'No history yet' }, watch: null }),
});
const { createDetail } = await import('../src/renderer/dialogs.js');
const control = () => document.createElement('div');

test('the other store’s price comes straight after the product’s own name and price', async () => {
  const open = createDetail({ trolley: { control }, shopAt: async () => {} });
  const opening = open(mine);
  const order = () => page.find('#detail .db').children.map((node) => node.className.split(' ')[0] || node.tagName.toLowerCase());

  // Its place is held while the store is still being asked.
  assert.deepEqual(order().slice(0, 2), ['hero', 'compare']);
  assert.match(page.find('#detail .compare').textContent, /At New World.*Looking/);

  await opening;
  await settle();
  assert.deepEqual(order().slice(0, 4), ['hero', 'compare', 'note', 'history']);
  assert.match(page.find('#detail .hero').textContent, /\$6.*Anchor Milk 2L/s);
  assert.match(page.find('#detail .compare').textContent, /\$5\.20/);
});
