import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { alike } from '../src/core/alike.js';
import { createNewWorld } from '../src/core/newworld.js';
import { createService } from '../src/core/service.js';
import { findSwaps } from '../src/core/swaps.js';
import { standardUnitPrice } from '../src/core/units.js';
import { createWoolworths } from '../src/core/woolworths.js';

const thing = (id, name, priceCents, size, extra = {}) => ({
  retailer: 'newworld', id, name, brand: name.split(' ')[0], size, priceCents, wasCents: null, perKg: false, inStock: true, qtyMin: 1, qtyStep: 1,
  category: 'Pantry', subcategory: 'Shelf', unitPrice: standardUnitPrice(priceCents, size), ...extra,
});
const named = (name, brand) => thing(name, name, 500, '500g', { brand });
const matches = ([mine, theirs]) => alike(named(...mine), named(...theirs), { sameShelf: true });

test('a different version of the same thing is not a swap', () => {
  const pairs = [
    [['Keri Premium Orange Juice', 'Keri'], ['Sunburst Orange Nectar', 'Sunburst']],
    [['Chelsea White Sugar', 'Chelsea'], ['Pams Brown Sugar', 'Pams']],
    [["Pic's Smooth Peanut Butter", "Pic's"], ['Pams Crunchy Peanut Butter', 'Pams']],
    [['Hellers Streaky Bacon', 'Hellers'], ['Pams Bacon Pieces', 'Pams']],
    [['Lupi Extra Virgin Olive Oil', 'Lupi'], ['Pams Pure Olive Oil', 'Pams']],
    [['Champion Standard Flour', 'Champion'], ['Pams High Grade Flour', 'Pams']],
    [["Whittaker's Creamy Milk Chocolate", "Whittaker's"], ["Pams Cookies 'n' Cream Chocolate", 'Pams']],
    [['Anchor Trim Milk', 'Anchor'], ['Pams Lite Milk', 'Pams']],
    [['Mutti Chopped Tomatoes', 'Mutti'], ['Pams Whole Peeled Tomatoes', 'Pams']],
    [['Dolmio Tomato Pasta Bake Sauce', 'Dolmio'], ['Pams Tomato Pasta Sauce', 'Pams']],
    [['Huggies Nappies Toddler', 'Huggies'], ['Pams Nappy Pants Toddler', 'Pams']],
    [['Kikkoman Soy Sauce', 'Kikkoman'], ['Pams Dark Soy Sauce', 'Pams']],
  ];
  assert.deepEqual(pairs.filter(matches).map(([mine, theirs]) => `${mine[0]} -> ${theirs[0]}`), []);
});

test('another brand of the same thing is a swap', () => {
  const pairs = [
    [["Wattie's Tomato Sauce", "Wattie's"], ['Pams Tomato Sauce', 'Pams']],
    [['Arataki Squeeze Me Honey', 'Arataki'], ['Pams Squeezable Liquid Honey', 'Pams']],
    [["Pic's Smooth Peanut Butter", "Pic's"], ['Pams Smooth Peanut Butter', 'Pams']],
    [['Mutti Chopped Tomatoes', 'Mutti'], ['Pams Value Chopped Tomatoes in Juice', 'Pams Value']],
    [['Bell Original Black Tea Bags', 'Bell'], ['Pams Classic Tea Bags', 'Pams']],
  ];
  assert.deepEqual(pairs.filter((pair) => !matches(pair)).map(([mine, theirs]) => `${mine[0]} -> ${theirs[0]}`), []);
});

test('a swap says whether you pay less, get less, or pay more for more', () => {
  const mine = thing('mine', 'Anchor Tasty Cheese', 1000, '500g');
  const found = findSwaps({ product: mine, quantity: 1 }, [
    thing('same', 'Pams Tasty Cheese', 800, '500g'),
    thing('smaller', 'Value Tasty Cheese', 700, '400g'),
    thing('bigger', 'Alpine Tasty Cheese', 1400, '1kg'),
  ]);
  assert.deepEqual(
    found.map((swap) => [swap.product.id, swap.kind, swap.savedCents, swap.amount]),
    [['same', 'save', 200, 500], ['smaller', 'less', 300, 400], ['bigger', 'more', -400, 1000]],
  );
});

test('things counted "per 100" with no unit can be compared', () => {
  assert.deepEqual(standardUnitPrice(319, '100 '), { cents: 3.19, per: 'ea' });
});

test('swaps can be looked for one trolley line at a time, and one failure does not lose the rest', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gcc-swaps-'));
  try {
    const cheese = thing('cheese', 'Anchor Tasty Cheese', 1000, '500g');
    const butter = thing('butter', 'Anchor Butter', 900, '500g');
    const asked = [];
    const store = {
      setStore() {},
      lookup: async (ids) => [cheese, butter].filter((product) => ids.includes(product.id)),
      list: async () => ({ products: [], total: 0, page: 1, hasMore: false }),
      similar: async (product) => {
        asked.push(product.id);
        if (product.id === 'butter') throw new Error('No answer');
        return [thing('pams', 'Pams Tasty Cheese', 800, '500g')];
      },
    };
    const service = await createService(directory, { adapters: { woolworths: store, newworld: store } });
    await service.setQuantity('newworld', cheese, 2);
    await service.setQuantity('newworld', butter, 1);

    const one = await service.swaps('newworld', ['cheese']);
    assert.deepEqual(asked, ['cheese']);
    assert.deepEqual([one.checked, one.failed, one.swaps[0].from.costCents, one.swaps[0].from.amount, one.swaps[0].options[0].savedCents], [1, 0, 2000, 1000, 400]);

    const all = await service.swaps('newworld');
    assert.deepEqual([all.checked, all.failed, all.swaps.length], [1, 1, 1]);
    await assert.rejects(service.swaps('newworld', ['butter']), /No answer/);
    await service.flush();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('New World reads one page of a shelf, once for everything on it', async () => {
  let searches = 0;
  const client = {
    async request(url) {
      if (url.endsWith('get-current-user')) return { access_token: 't', current_time: '2026-01-01T00:00:00Z', expires_time: '2026-01-01T00:30:00Z' };
      if (url.endsWith('/store')) return { stores: [{ id: 's1', banner: 'MNW', region: 'NI', name: 'New World One', address: '1 Main St' }] };
      searches++;
      return { products: [], totalHits: 150, totalPages: 3 };
    },
  };
  const nw = createNewWorld({ client });
  nw.setStore('s1');
  const butter = { id: 'a', subcategory: 'Butter' };
  await Promise.all([nw.similar(butter), nw.similar({ ...butter, id: 'b' })]);
  await nw.similar(butter);
  assert.equal(searches, 1);
  // Without a card the prices differ, so it is asked again.
  nw.setCard(false);
  await nw.similar(butter);
  assert.equal(searches, 2);
});

test('Woolworths searches once for the same kind of thing', async () => {
  let searches = 0;
  const client = {
    cookie: () => null,
    clearCookies() {},
    async request(url) {
      if (url.includes('/products')) searches++;
      return { products: { items: [], totalItems: 0 } };
    },
  };
  const ww = createWoolworths({ client });
  await Promise.all([ww.similar({ name: 'Anchor Salted Butter', brand: 'Anchor' }), ww.similar({ name: 'Pams Salted Butter', brand: 'Pams' })]);
  await ww.similar({ name: 'Anchor Salted Butter', brand: 'Anchor' });
  assert.equal(searches, 1);
});

test('swaps price the whole trolley even when checking one line of a shared deal', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gcc-swaps-'));
  const multibuy = { id: 'mix', mix: true, qty: 2, cents: 1500 };
  const original = thing('a', 'Anchor Tasty Cheese', 1000, '500g', { multibuy });
  const other = thing('b', 'Anchor Mild Cheese', 1000, '500g', { multibuy });
  const store = {
    setStore() {},
    lookup: async () => [original, other],
    similar: async () => [thing('c', 'Pams Tasty Cheese', 800, '500g'), thing('d', 'Value Tasty Cheese', 400, '500g')],
  };
  const service = await createService(directory, { adapters: { woolworths: store, newworld: store } });
  t.after(async () => {
    await service.flush();
    await rm(directory, { recursive: true, force: true });
  });
  await service.setQuantity('newworld', original, 1);
  const before = await service.setQuantity('newworld', other, 1);
  const { swaps } = await service.swaps('newworld', ['a']);
  // The $8 pack would raise the $15 trolley to $18. Only the $4 pack saves money.
  assert.deepEqual(swaps[0].options.map((option) => [option.product.id, option.savedCents]), [['d', 100]]);
  const [choice] = swaps[0].options;
  await service.setQuantity('newworld', choice.product, choice.quantity);
  const after = await service.setQuantity('newworld', original, 0);
  assert.equal(before.subtotalCents - after.subtotalCents, choice.savedCents);
});

test('swaps credit a newly completed deal and respect a special already used up', () => {
  const from = { product: thing('a', 'Anchor Tasty Cheese', 1000, '500g'), quantity: 1 };
  const pack = thing('b', 'Pams Tasty Cheese', 800, '500g');
  const quote = (product) => findSwaps(from, [product], { lines: [from, { product, quantity: 1 }] });
  const [choice] = quote({ ...pack, multibuy: { id: 'pair', qty: 2, cents: 1400 } });
  assert.equal(choice.savedCents, 400);
  assert.deepEqual(quote({ ...pack, limit: 1, wasCents: 1200 }), []);
});
