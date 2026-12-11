// Loose things that can be bought by weight or by the item.

import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createNewWorldAccount, createWoolworthsAccount } from '../src/core/accounts.js';
import { normalizeProduct as newWorld } from '../src/core/newworld.js';
import { priceLines } from '../src/core/pricing.js';
import { freshen } from '../src/core/saved.js';
import { createService } from '../src/core/service.js';
import { inUnit, nearestQuantity, quantityIn, shownUnitPrice } from '../src/core/units.js';
import { normalizeProduct as woolworths } from '../src/core/woolworths.js';

const DAY = 86400000;

// As New World describes brown onions.
const raw = (saleType = 'BOTH') => ({
  productId: '5045856-KGM-000',
  name: 'Brown Onions',
  displayName: 'kg',
  saleType,
  variableWeight: { unitOfMeasure: 'g', averageWeight: 180, minOrderQuantity: 200, stepSize: 100 },
  singlePrice: { price: 399, comparativePrice: { pricePerUnit: 399, unitQuantity: 1, unitQuantityUom: 'kg' } },
});
const onion = () => newWorld(raw());

test('only what New World sells both ways can be bought by the item', () => {
  assert.deepEqual(onion().each, { grams: 180, min: 0.2, step: 0.1, size: 'kg' });
  assert.equal(onion().perKg, true);
  assert.equal(newWorld(raw('WEIGHT')).each, null);
});

test('Woolworths says the same with a weight in kilograms', () => {
  const item = { sku: 1, name: 'onions', unit: 'Kg', supportsBothEachAndKgPricing: true, averageWeightPerUnit: 0.15, price: { salePrice: 3.5 }, quantity: { min: 0.15, increment: 0.1 } };
  assert.deepEqual(woolworths(item).each, { grams: 150, min: 0.15, step: 0.1, size: 'per kg' });
  assert.equal(woolworths({ ...item, supportsBothEachAndKgPricing: false }).each, null);
  assert.equal(woolworths({ ...item, unit: 'Each' }).each, null);
});

test('by the item, the price is that of one of average weight', () => {
  const each = inUnit(onion(), false);
  assert.deepEqual([each.perKg, each.qtyMin, each.qtyStep, each.size], [false, 1, 1, 'About 180g each']);
  // New World charges three by their 540g, not three times a rounded 72 cents.
  assert.equal(priceLines([{ product: each, quantity: 3 }])[0].totalCents, 215);
  assert.equal(priceLines([{ product: each, quantity: 7 }])[0].totalCents, 503);
  // The unit price stays per kilogram, not per 100g as for a small pack.
  assert.deepEqual(shownUnitPrice(each), { cents: 399, per: 'kg' });

  const back = inUnit(each, true);
  assert.deepEqual([back.perKg, back.priceCents, back.qtyMin, back.qtyStep, back.size], [true, 399, 0.2, 0.1, 'kg']);
  assert.equal(quantityIn(each, 3, true), 0.54);
  assert.equal(nearestQuantity(back, 0.54), 0.5);
  assert.equal(nearestQuantity(each, quantityIn(back, 0.5, false)), 3);
  assert.equal(nearestQuantity(each, quantityIn(back, 0.2, false)), 1);
});

test('today’s price does not turn items back into kilograms', () => {
  const dearer = { ...onion(), priceCents: 500 };
  const kept = freshen(inUnit(onion(), false), dearer);
  assert.deepEqual([kept.perKg, kept.priceCents, kept.size], [false, 90, 'About 180g each']);
  // An answer that leaves the weight out does not take it away.
  assert.equal(freshen(inUnit(onion(), false), { ...dearer, each: null }).priceCents, 90);
  assert.equal(freshen(onion(), dearer).perKg, true);
});

const newService = async (options) => createService(await mkdtemp(path.join(tmpdir(), 'gcc-each-')), options);
const adapter = { setStore() {}, lookup: async () => [onion()], list: async () => ({ products: [onion()], total: 1 }) };

/** A New World trolley that answers as the real one does: one line a product. */
function newWorldCart() {
  const lines = new Map();
  const client = {
    request: async (url, options) => {
      if (url.endsWith('get-current-user')) return { access_token: `a.${Buffer.from('{"roles":["MEMBER"]}').toString('base64url')}.c` };
      for (const { productId, quantity, sale_type } of options.body ? (JSON.parse(options.body).products ?? []) : []) {
        const price = Math.round((399 * (sale_type === 'WEIGHT' ? quantity : quantity * 180)) / 1000);
        if (quantity) lines.set(productId, { productId, quantity, sale_type, price, name: 'Brown Onions' });
        else lines.delete(productId);
      }
      return { products: [...lines.values()], subtotal: [...lines.values()].reduce((sum, line) => sum + line.price, 0), store: { storeId: 's', storeName: 'Shop' } };
    },
  };
  return createNewWorldAccount({ client });
}

test('an account trolley holds a line by the item or by weight, and claims no saving', async () => {
  const account = newWorldCart();
  const service = await newService({ adapters: { newworld: adapter, woolworths: adapter }, accounts: { newworld: account, woolworths: account } });
  await service.refreshTrolley('newworld');

  let view = await service.setQuantity('newworld', inUnit(onion(), false), 3);
  let [line] = view.lines;
  assert.deepEqual([line.quantity, line.product.perKg, line.totalCents, line.product.shelf.priceCents, view.savingsCents], [3, false, 215, 71.82, 0]);

  view = await service.setQuantity('newworld', inUnit(line.product, true), 0.5);
  [line] = view.lines;
  assert.deepEqual([view.lines.length, line.quantity, line.product.perKg, line.product.shelf.priceCents, view.savingsCents], [1, 0.5, true, 399, 0]);
});

test('Woolworths takes out the line in the other unit', async () => {
  const sent = [];
  const kg = { lineItems: [{ productVariantSku: '1-KG', quantity: 0.5, lineTotal: { afterDiscountAsCents: 200 } }] };
  const account = createWoolworthsAccount({
    client: { request: async (_url, options) => (sent.push(JSON.parse(options.body)), { data: { customerCart: kg, setCartLineItemQuantity: {} } }) },
  });
  await account.cart();
  // The key it was last known by is the one for kilograms.
  await account.setQuantity({ id: '1', perKg: false, variantKey: '1-KG' }, 3);
  assert.deepEqual(sent.at(-1).variables.input.cartLineItemQuantityUpdates, [
    { variantKey: '1-KG', quantity: 0 },
    { variantKey: '1-EA', quantity: 3 },
  ]);
});

test('what was bought by the item is offered again by the item', async () => {
  const account = {
    status: async () => ({ signedIn: true, name: 'Sam' }),
    cart: async () => ({ lines: [], subtotalCents: 0, savingsCents: 0, store: null, unavailable: [], problems: [] }),
    history: async () => ({ buyAgain: [], purchases: [14, 7].map((n) => ({ id: onion().id, date: Date.now() - n * DAY, quantity: 3, each: true })), errors: [] }),
    setStore: async () => {},
    forget() {},
  };
  const service = await newService({ adapters: { newworld: adapter, woolworths: adapter }, accounts: { newworld: account, woolworths: account } });
  await service.refreshTrolley('newworld');
  const [{ product, quantity }] = (await service.homePersonal('newworld')).usualShop;
  assert.deepEqual([product.perKg, quantity], [false, 3]);
});

test('bought by the item, it is still found at a store that sells it by weight', async () => {
  const theirs = woolworths({ sku: 1, name: 'brown onions', unit: 'Kg', price: { salePrice: 3.5 }, quantity: { min: 0.2, increment: 0.1 } });
  const service = await newService({ adapters: { newworld: adapter, woolworths: { ...adapter, list: async () => ({ products: [theirs], total: 1 }) } } });
  const stores = ['newworld', 'woolworths'];
  const seen = ([{ product, quantity, found }]) => [product.perKg, quantity, found.map((match) => match.kind)];

  await service.setQuantity('newworld', inUnit(onion(), false), 3);
  assert.deepEqual(seen((await service.findElsewhere('newworld', stores)).rows), [true, 0.54, ['name']]);
  // The same when a product is named, as Ask GCC does.
  assert.deepEqual(seen((await service.findElsewhere('newworld', stores, [{ ...inUnit(onion(), false), retailer: 'newworld' }])).rows), [true, 0.18, ['name']]);
});
