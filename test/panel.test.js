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
const control = (product) => {
  const node = document.createElement('div');
  node.className = `control ${product.retailer}`;
  return node;
};
const read = [];
const priced = (product, node, build) => {
  node.append(...build(product).filter(Boolean));
  return node;
};
const trolley = { control, priced, ensure: async (retailer) => read.push(retailer) };

test('the other store’s price comes straight after the product’s own name and price', async () => {
  const open = createDetail({ trolley, shopAt: async () => {} });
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

test('looking at the other store’s product does not change the store you are shopping at', async () => {
  const switched = [];
  const open = createDetail({ trolley, shopAt: async (...args) => switched.push(args), viewing: () => 'woolworths' });
  await open(mine);
  await settle();

  assert.match(page.find('#detail .compare').textContent, /\$1\.20 cheaper at New World/);
  // It can be added from here, to a trolley that has been read first.
  assert.ok(page.find('#detail .match .control.newworld'));
  assert.ok(read.includes('newworld'));

  await page.find('#detail .matchOpen').click();
  await settle();
  assert.equal(page.find('#detail').dataset.retailer, 'newworld');
  assert.match(page.find('#detail .elsewhere').textContent, /still shopping at Woolworths/);
  assert.deepEqual(switched, []);

  // Switching is its own button, and says what it does.
  await page.find('#detail .elsewhere button').click();
  assert.deepEqual(switched.map(([retailer, product]) => [retailer, product.id]), [['newworld', 'n1']]);
});
