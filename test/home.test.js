import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { normalizeOrderLines, orderDate } from '../src/core/accounts.js';
import { planFeed } from '../src/core/feed.js';
import { aisleDeals, pairIdeas, pickEssentials, pickPair, rankDeals, runningLow } from '../src/core/recommend.js';
import { createService } from '../src/core/service.js';
import { normalizeSummary } from '../src/core/woolworths.js';

const DAY = 86400000;
const deal = (id, priceCents, wasCents, extra = {}) => ({ id, name: id, brand: id, priceCents, wasCents, image: 'x', category: 'Pantry', ...extra });

test('best deals are ranked, varied, and leave out alcohol and tobacco', () => {
  const list = [
    deal('small', 90, 100),
    deal('half', 500, 1000),
    deal('twin', 500, 1000, { brand: 'half' }),
    deal('wine', 100, 2000, { category: 'Beer & Wine' }),
    deal('smokes', 100, 900, { name: 'Rolling Tobacco' }),
    deal('gone', 100, 900, { inStock: false }),
    deal('full', 500, null),
  ];
  assert.deepEqual(rankDeals(list, { count: 2 }).map((p) => p.id), ['half', 'small']);
  assert.deepEqual(rankDeals(list).map((p) => p.id), ['half', 'small', 'twin']);
  assert.deepEqual(aisleDeals(list).map((a) => [a.name, a.deals, a.upTo]), [['Pantry', 3, 50]]);
});

test('running low follows the usual gap between purchases', () => {
  const now = Date.UTC(2026, 11, 20, 12);
  const bought = (id, ...daysAgo) => daysAgo.map((days) => ({ id, date: now - days * DAY, product: { id } }));
  const purchases = [...bought('milk', 22, 15, 8), ...bought('rice', 70, 40, 10), ...bought('once', 7), ...bought('dropped', 200, 193, 186), ...bought('same-day', 7, 7)];
  assert.deepEqual(runningLow(purchases, { now }).map((e) => [e.id, e.every, e.since]), [['milk', 7, 8]]);
});

test('trolley pairings skip what is already there', () => {
  const trolley = [{ name: 'Barilla Spaghetti Pasta' }, { name: 'White Toast Bread' }, { name: 'Anchor Butter' }];
  assert.deepEqual(pairIdeas(trolley).map((idea) => idea.term), ['jam', 'pasta sauce']);
  const results = [deal('Tomato Pasta Sauce', 300, null), deal('Basil Pasta Sauce', 200, 400), deal('Pesto', 100, 500)];
  assert.equal(pickPair(results, 'pasta sauce', new Set()).id, 'Basil Pasta Sauce');
});

test('essentials are one of each kind, without what is already bought or on screen', () => {
  const on = (id, subcategory, extra = {}) => deal(id, 300, null, { subcategory, ...extra });
  const best = [on('bananas', 'Bananas'), on('blue milk', 'Milk'), on('lite milk', 'Milk'), on('New World Shopping Bag', 'Bags'), on('tea bags', 'Tea'), on('lager', 'Lager', { category: 'Beer' }), on('bread', 'Bread'), on('corn', 'Corn'), on('eggs', 'Eggs')];
  assert.deepEqual(pickEssentials(best).map((p) => p.id), ['bananas', 'blue milk', 'tea bags', 'bread', 'corn', 'eggs']);
  // Buying one milk covers milk; a special on screen only rules out that product.
  assert.deepEqual(pickEssentials(best, { have: [on('other milk', 'Milk')], shown: [on('corn', 'Corn')] }).map((p) => p.id), ['bananas', 'tea bags', 'bread', 'eggs']);
  // Without shelves a department only gets so many.
  const flat = Array.from({ length: 6 }, (_, i) => deal(`fruit ${i}`, 300, null, { category: 'Fruit' }));
  assert.equal(pickEssentials(flat).length, 4);
});

test('the home page offers the store’s best sellers that the shopper has not bought', async () => {
  const shelf = (id, extra = {}) => deal(id, 300, null, { subcategory: id, perKg: false, qtyMin: 1, ...extra });
  const best = [shelf('milk'), shelf('bread'), shelf('eggs'), shelf('jam')];
  const adapter = {
    setStore() {},
    list: async ({ specials }) => ({ total: 1, products: specials ? [{ ...best[3], priceCents: 150, wasCents: 300 }] : best }),
  };
  const directory = await mkdtemp(path.join(tmpdir(), 'gcc-basics-'));
  const service = await createService(directory, { adapters: { woolworths: adapter, newworld: adapter } });
  await service.setQuantity('newworld', best[1], 1);
  assert.deepEqual((await service.homeEssentials('newworld')).map((p) => p.id), ['milk', 'eggs']);
});

test('purchase history shapes from both stores are read', () => {
  const summary = normalizeSummary({
    sku: '133211',
    productName: 'Bananas',
    imageUrl: 'https://assets.woolworths.com.au:443/images/2010/133211.jpg?impolicy=a',
    variants: [
      { variantKey: '133211-EA', unitOfMeasure: 'EACH' },
      { variantKey: '133211-KG', unitOfMeasure: 'KG', availabilityStatus: 'IN_STOCK', variantPrice: { sellingPrice: 3.99, cupPrice: 3.99, cupUnit: '1KG' }, purchaseUnit: { minimumQty: 0.25, incrementQty: 0.1 } },
    ],
  });
  assert.deepEqual([summary.id, summary.variantKey, summary.priceCents, summary.qtyMin, summary.inStock], ['133211', '133211-KG', 399, 0.25, true]);
  assert.equal(summary.image, 'https://assets.woolworths.com.au/images/2010/133211.jpg?impolicy=a&w=400&h=400');
  assert.deepEqual(normalizeOrderLines({ lineItems: [{ skuId: '282819-EA', quantity: 2 }, { productKey: 'none' }] }, 5), [{ id: '282819', date: 5, quantity: 2, each: true }]);
  assert.equal(orderDate({ timeslot: { cutOffDate: '2026-11-01T00:00:00Z' } }), Date.UTC(2026, 10, 1));
  assert.equal(orderDate({}), null);
});

test('home page is built from account purchases', async () => {
  const goods = {
    milk: deal('milk', 500, null, { retailer: 'woolworths', perKg: false, qtyMin: 1 }),
    jam: deal('jam', 300, 600, { retailer: 'woolworths', perKg: false, qtyMin: 1 }),
  };
  const account = {
    status: async () => ({ signedIn: true, name: 'Sam' }),
    cart: async () => ({ lines: [], subtotalCents: 0, savingsCents: 0, store: null, unavailable: [], problems: [] }),
    history: async () => ({ buyAgain: [goods.jam], purchases: [21, 14, 7].map((n) => ({ id: 'milk', date: Date.now() - n * DAY, quantity: 2 })), errors: ['Past orders: partly'] }),
    setStore: async () => {},
    forget() {},
  };
  const adapter = { setStore() {}, lookup: async (ids) => ids.map((id) => goods[id]).filter(Boolean) };
  const directory = await mkdtemp(path.join(tmpdir(), 'gcc-test-'));
  const service = await createService(directory, { adapters: { woolworths: adapter, newworld: adapter }, accounts: { woolworths: account, newworld: account } });
  await service.refreshTrolley('woolworths');
  const home = await service.homePersonal('woolworths');
  assert.deepEqual(home.usualShop.map((e) => [e.product.id, e.quantity]), [['milk', 2]]);
  assert.deepEqual(home.runningLow.map((e) => [e.id, e.every, e.since]), [['milk', 7, 7]]);
  assert.deepEqual(home.buyAgain.map((p) => p.id), ['jam', 'milk']);
  assert.deepEqual(home.onSpecial.map((p) => p.id), ['jam']);
  assert.deepEqual(home.errors, ['Past orders: partly']);
  assert.deepEqual((await service.usuals('woolworths')).map((p) => p.id), ['milk', 'jam']);
});

test('putting something in the trolley does not make it bought', async () => {
  const goods = Object.fromEntries(
    ['Fancy Rice', 'Plain Rice', 'Home Rice'].map((name, i) => [name, deal(name, 300, i === 2 ? 600 : null, { retailer: 'newworld', perKg: false, qtyMin: 1, qtyStep: 1 })]),
  );
  let signedIn = false;
  const account = {
    status: async () => ({ signedIn, name: 'Sam' }),
    cart: async () => ({ lines: [], subtotalCents: 0, savingsCents: 0, store: null, unavailable: [], problems: [] }),
    setQuantity: async () => account.cart(),
    history: async () => ({ buyAgain: [], purchases: [{ id: 'Plain Rice', date: Date.now() - 9 * DAY, quantity: 1 }], errors: [] }),
    setStore: async () => {},
    forget() {},
  };
  const adapter = { setStore() {}, lookup: async (ids) => ids.map((id) => goods[id]).filter(Boolean), list: async () => ({ products: Object.values(goods), total: 3 }) };
  const directory = await mkdtemp(path.join(tmpdir(), 'gcc-added-'));
  const service = await createService(directory, { adapters: { woolworths: adapter, newworld: adapter }, accounts: { woolworths: account, newworld: account } });
  for (const name of ['Fancy Rice', 'Home Rice']) {
    await service.setQuantity('newworld', goods[name], 1);
    await service.setQuantity('newworld', goods[name], 0);
  }

  const before = await service.homePersonal('newworld');
  assert.deepEqual([before.usualShop, before.buyAgain, before.runningLow, before.onSpecial, before.regulars], [[], [], [], [], []]);
  assert.deepEqual(before.picks.map((p) => p.id), ['Home Rice', 'Fancy Rice']); // the one on special first
  assert.deepEqual(await service.usuals('newworld'), []);

  signedIn = true;
  await service.refreshTrolley('newworld');
  const after = await service.homePersonal('newworld');
  assert.deepEqual([after.usualShop.map((e) => e.product.id), after.buyAgain.map((p) => p.id)], [['Plain Rice'], ['Plain Rice']]);
  assert.deepEqual(after.picks.map((p) => p.id), ['Home Rice', 'Fancy Rice']);
  // In a list, what was bought comes first, then what was only added.
  const { rows } = await service.matchList('newworld', 'rice');
  assert.deepEqual(rows[0].options.map((o) => [o.product.id, o.usual]).slice(0, 2), [['Plain Rice', true], ['Fancy Rice', false]]);
});

test('shelves bought from lead the feed, ahead of ones only added from', () => {
  const tree = [{ name: 'Pantry', value: 'Pantry', children: [{ name: 'Aisle', value: 'Aisle', shelves: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] }] }];
  const plan = planFeed(tree, { bought: new Set(['E']), added: new Set(['B', 'E']), random: () => 0 }).filter((entry) => entry.kind === 'shelf');
  assert.deepEqual(plan.filter((entry) => ['B', 'E'].includes(entry.title)).map((entry) => [entry.title, Boolean(entry.familiar)]), [['E', true], ['B', false]]);
  assert.equal(plan[0].title, 'E');
});

const emptyCart = { subtotalCents: 0, savingsCents: 0, store: null, unavailable: [], problems: [] };

test('something taken off the usuals stays off until it is put back', async () => {
  const goods = Object.fromEntries(['milk', 'jam', 'rice'].map((name) => [name, deal(name, 300, 600, { retailer: 'newworld', perKg: false, qtyMin: 1, qtyStep: 1 })]));
  const account = {
    status: async () => ({ signedIn: true, name: 'Sam' }),
    cart: async () => ({ ...emptyCart, lines: [] }),
    setQuantity: async () => account.cart(),
    history: async () => ({ buyAgain: [goods.jam], purchases: [21, 14, 7].flatMap((n) => ['milk', 'rice'].map((id) => ({ id, date: Date.now() - n * DAY, quantity: 1 }))), errors: [] }),
    setStore: async () => {},
    forget() {},
  };
  const adapter = { setStore() {}, lookup: async (ids) => ids.map((id) => goods[id]).filter(Boolean), list: async () => ({ products: [{ ...goods.milk, boughtBefore: true }], total: 1 }) };
  const directory = await mkdtemp(path.join(tmpdir(), 'gcc-not-usual-'));
  const options = { adapters: { woolworths: adapter, newworld: adapter }, accounts: { woolworths: account, newworld: account } };
  const service = await createService(directory, options);
  await service.refreshTrolley('newworld');
  // Once added here as well, so it would be a pick if it did not count as bought.
  await service.setQuantity('newworld', goods.milk, 1);
  await service.setQuantity('newworld', goods.milk, 0);

  assert.deepEqual(await service.removeUsual('newworld', { ...goods.milk, size: '2l' }), [{ id: 'milk', name: 'milk', size: '2l' }]);
  await service.removeUsual('newworld', goods.jam);
  const ids = (products) => products.map((product) => product.id);
  assert.deepEqual(ids(await service.usuals('newworld')), ['rice']);
  const home = await service.homePersonal('newworld');
  assert.deepEqual(ids(home.usualShop.map((entry) => entry.product)), ['rice']);
  assert.deepEqual(ids(home.regulars.map((entry) => entry.product)), ['rice']);
  assert.deepEqual(ids(home.runningLow), ['rice']);
  assert.deepEqual([ids(home.buyAgain), ids(home.onSpecial), ids(home.picks)], [['rice'], ['rice'], []]);
  // A shopping list no longer counts it as a usual.
  assert.equal((await service.matchList('newworld', 'milk')).rows[0].options[0].usual, false);
  // The other store's list is its own.
  assert.deepEqual(service.removedUsuals('woolworths'), []);

  // It is remembered after a restart.
  await service.flush();
  const again = await createService(directory, options);
  await again.refreshTrolley('newworld');
  assert.deepEqual(ids(again.removedUsuals('newworld')), ['milk', 'jam']);
  assert.deepEqual(await again.restoreUsual('newworld', 'milk'), [{ id: 'jam', name: 'jam', size: '' }]);
  assert.deepEqual(ids(await again.usuals('newworld')).sort(), ['milk', 'rice']);
});

test('clearing empties a trolley kept here, and says what came out', async () => {
  const adapter = { setStore() {}, lookup: async () => [] };
  const directory = await mkdtemp(path.join(tmpdir(), 'gcc-clear-'));
  const service = await createService(directory, { adapters: { woolworths: adapter, newworld: adapter } });
  const goods = (id) => deal(id, 300, null, { retailer: 'newworld', perKg: false, qtyMin: 1, qtyStep: 1 });
  await service.setQuantity('newworld', goods('milk'), 2);
  await service.setQuantity('newworld', goods('jam'), 1);
  await service.setQuantity('woolworths', { ...goods('other'), retailer: 'woolworths' }, 1);

  const view = await service.clearTrolley('newworld');
  assert.deepEqual([view.lines, view.subtotalCents, view.notice], [[], 0, null]);
  assert.deepEqual(view.removed.map(({ product, quantity }) => [product.id, quantity]), [['milk', 2], ['jam', 1]]);
  assert.equal((await service.trolley('woolworths')).lines.length, 1);
});

test('clearing an account trolley removes every line, and owns up to any it could not', async () => {
  let held = [];
  const cart = () => ({ ...emptyCart, store: { id: 's', name: 'Shop' }, lines: held.map(([id, quantity]) => ({ id, name: id, quantity, totalCents: 300 * quantity, perKg: false })) });
  const account = {
    status: async () => ({ signedIn: true, name: 'Sam' }),
    cart: async () => cart(),
    setQuantity: async (product, quantity) => {
      if (product.id === 'stuck') throw new Error('Try later');
      held = held.filter(([id]) => id !== product.id);
      if (quantity) held.push([product.id, quantity]);
      return cart();
    },
    setStore: async () => {},
    forget() {},
  };
  const adapter = { setStore() {}, lookup: async () => [] };
  const directory = await mkdtemp(path.join(tmpdir(), 'gcc-clear-account-'));
  const service = await createService(directory, { adapters: { woolworths: adapter, newworld: adapter }, accounts: { woolworths: account, newworld: account } });
  await service.refreshTrolley('woolworths');
  // Added on the store's own site since the trolley was last read.
  held = [['milk', 2], ['stuck', 1], ['jam', 1]];

  const unchanged = await service.clearTrolley('woolworths', []);
  assert.deepEqual(unchanged.removed, []);
  assert.equal(unchanged.lines.length, 3);
  assert.equal(unchanged.notice, null);
  const partial = await service.clearTrolley('woolworths', ['milk', 'stuck']);
  assert.deepEqual(partial.lines.map((line) => line.product.id), ['stuck', 'jam']);
  assert.deepEqual(partial.removed.map(({ product, quantity }) => [product.id, quantity]), [['milk', 2]]);
  assert.equal(partial.notice, '1 item is still in your account trolley. Try later');

  held = [['milk', 2], ['stuck', 1], ['jam', 1]];
  const view = await service.clearTrolley('woolworths');
  assert.deepEqual(view.lines.map((line) => line.product.id), ['stuck']);
  assert.deepEqual(view.removed.map(({ product, quantity }) => [product.id, quantity]), [['milk', 2], ['jam', 1]]);
  assert.equal(view.notice, '1 item is still in your account trolley. Try later');
});
