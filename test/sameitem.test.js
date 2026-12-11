// The very same product in two stores, and Ask GCC's comparison across them.

import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { matchKind, worthChecking } from '../src/core/sameitem.js';
import { createService } from '../src/core/service.js';
import { createShopTools } from '../src/core/shoptools.js';

const item = (name, size, extra = {}) => ({ name, size, brand: '', perKg: false, barcode: null, ...extra });
const nice = { brand: 'Nice & Natural' };
const strings = item('Nice & Natural Strings Fruit Snacks', '8 x 17g', nice);

test('only the very same product matches', () => {
  const others = [
    item('Sun-Maid Californian Raisins', '6pk'),
    item('Sunreal Seedless Raisins', '136g'),
    item('Nice & Natural Watches Strawberry Flavour Fruit Snacks', '8 x 17g', nice),
    item('Nice & Natural Fruit Blocks Fruit Snacks', '8 x 17g', nice),
    item('Nice & Natural Fun Mix Watches & Strings Fruit Snacks', '8 x 17g', nice),
    item('Nice & Natural Fruit Unicorns Raspberry, Orange & Blueberry 8pk', '8pk'),
    item('Pams Strings Fruit Snacks', '8 x 17g', { brand: 'Pams' }),
  ];
  assert.deepEqual(others.filter((other) => matchKind(strings, other)).map((other) => other.name), []);
  // Another brand or flavour is not even worth a barcode check.
  assert.equal(worthChecking(strings, others[0]), 0);
  assert.equal(worthChecking(strings, others.at(-1)), 0);

  const differ = [
    [item('Whittaker’s 62% Cocoa Dark Chocolate', '250g'), item('Whittaker’s 72% Cocoa Dark Chocolate', '250g')],
    [item('Coca-Cola Zero', '1.5L'), item('Coca-Cola Diet', '1.5L')],
    [item('Nice & Natural Salted Caramel Nut Bars', '180g'), item('Nice & Natural Caramel Nut Bars', '180g')],
    [item('Panadol Tablets 500mg', '20pk'), item('Panadol Tablets 665mg', '20pk')],
    [item('Anchor Blue Milk', '2L'), item('Anchor Trim Milk', '2L')],
  ];
  assert.deepEqual(differ.filter(([a, b]) => matchKind(a, b)), []);
});

test('the same product is known however a store writes it', () => {
  assert.equal(matchKind(strings, item('NICE & NATURAL FRUIT STRINGS 136G', '136g')), 'name');
  assert.equal(matchKind(item('Kettle Chip Company Sea Salt Potato Chips', '150g', { brand: 'Kettle Chip Company' }), item('Kettle Chip Co Sea Salt 150g', '150g')), 'name');
  assert.equal(matchKind(item('Cadbury Brunch Choc Bars', '112g'), item('Cadbury Brunch Chocolate Bars 112g 4pk', '4 x 28g')), 'name');
  // In another size it is said to be so, and not taken as like for like.
  assert.equal(matchKind(item('Foxs Glacier Mints', '100g'), item('Fox’s Glacier Mints 200g', '200g')), 'size');
  assert.equal(matchKind(item('Wispa Bars', '4 x 23.7g'), item('Wispa Bars', '36g')), 'size');
  // With no size on one side there is no telling.
  assert.equal(matchKind(item('Foxs Glacier Mints', ''), item('Foxs Glacier Mints', '200g')), null);
  // Loose fruit has neither brand nor size.
  assert.equal(matchKind(item('Bananas', 'per kg', { perKg: true }), item('Bananas', 'per kg', { perKg: true })), 'name');
});

test('a barcode settles it', () => {
  const named = item('Skittles Cloudz Fruits Chewy Lollies Snack & Share Bag', '120g', { brand: 'Skittles', barcode: '09300613120166' });
  assert.equal(matchKind(named, item('Skittles Cloudz', '120g', { barcode: '9300613120166' })), 'barcode');
  assert.equal(matchKind(named, item(named.name, '120g', { barcode: '9400000000000' })), null);
});

const product = (retailer, id, name, priceCents, size, extra = {}) => ({
  retailer, id, name, brand: '', size, priceCents, wasCents: null, perKg: false, qtyMin: 1, qtyStep: 1, inStock: true, barcode: null, unitPrice: null, image: 'x', ...extra,
});

/** A New World trolley, a Clearance shelf with one thing the same and some near misses, and Woolworths down. */
async function town({ notice } = {}) {
  const mine = [
    product('newworld', 'n1', 'Skittles Cloudz Fruits Lollies', 399, '120g', { brand: 'Skittles' }),
    product('newworld', 'n2', 'Nice & Natural Strings Fruit Snacks', 419, '8 x 17g', { brand: 'Nice & Natural' }),
  ];
  const shelf = [
    product('clearance', 'cj:skittles', 'Skittles Cloudz 120g', 199, '120g', { barcode: '93', shop: 'crackerjack' }),
    product('clearance', 'cj:raisins', 'Sun-Maid Raisins Fruit Snacks', 100, '8 x 17g', { barcode: '55', shop: 'crackerjack' }),
    product('clearance', 'rtc:unicorns', 'Nice & Natural Fruit Unicorns 8pk', 300, '8pk', { shop: 'reducedtoclear' }),
  ];
  const adapter = (products, extra = {}) => ({ setStore() {}, lookup: async (ids) => products.filter((entry) => ids.includes(entry.id)), list: async () => ({ products, total: products.length }), detail: async (id) => ({ barcode: { n1: '93', n2: '94' }[id] ?? null }), ...extra });
  const down = async () => {
    throw new Error('Woolworths answered HTTP 500');
  };
  const clearance = adapter(shelf, { list: async () => ({ products: shelf, total: shelf.length, notice }) });
  const service = await createService(await mkdtemp(path.join(tmpdir(), 'gcc-')), { adapters: { newworld: adapter(mine), woolworths: adapter([], { list: down }), clearance } });
  await service.setClearance(true);
  for (const entry of mine) await service.setQuantity('newworld', entry, 1);
  const tools = createShopTools({ service });
  const chat = { known: new Map(), matched: new Set(), said: [] };
  const stores = ['newworld', 'woolworths', 'clearance'];
  const run = (name, args, extra = {}) => tools.run(name, { retailer: 'newworld', stores, chat, ...extra }, args);
  return { run, chat };
}

const suggest = (product_id, replaces_product_id) => ({ product_id, quantity: 1, replaces_product_id, why: null });

test('comparing the trolley finds the same things and nothing merely like them', async () => {
  const { run } = await town();
  const result = await run('compare_stores', { store: 'newworld', product_ids: null });
  assert.deepEqual(result.matches.map((match) => [match.in_trolley.id, match.elsewhere.map((entry) => [entry.id, entry.matched_on, entry.saves])]), [['n1', [['cj:skittles', 'same barcode', '$2.00']]]]);
  assert.deepEqual(result.no_match, [{ name: 'Nice & Natural Strings Fruit Snacks', not_found_at: ['Clearance'] }]);
  assert.deepEqual([result.would_save, result.could_not_check], ['$2.00', ['Woolworths']]);
});

test('one store being down does not lose what another said about a single thing', async () => {
  const { run } = await town({ notice: 'Reduced to Clear isn’t answering, so only CrackerJack is shown.' });
  await run('view_trolley', { store: 'newworld' });
  const result = await run('compare_stores', { store: 'newworld', product_ids: ['n2'] });
  assert.deepEqual(result.matches, []);
  assert.deepEqual(result.no_match[0].not_found_at, ['Clearance (only partly checked)']);
});

test('across stores, only a matched product can be offered in place of one in the trolley', async () => {
  const { run } = await town();
  await run('compare_stores', { store: 'newworld', product_ids: null });
  for (const store of ['clearance', 'newworld']) await run('search_products', { store, queries: ['fruit'], sort: 'best_match', specials_only: false });
  const cards = [];
  const result = await run(
    'suggest_items',
    // The match, a look-alike posing as one, a second thing for the same line, and the look-alike on its own.
    { title: 'Cheaper', items: [suggest('cj:skittles', 'n1'), suggest('cj:raisins', 'n2'), suggest('n2', 'n1'), suggest('rtc:unicorns', null)] },
    { onSuggestion: (card) => cards.push(card) },
  );
  assert.deepEqual(cards[0].items.map((line) => [line.product.id, line.replaces?.id ?? null]), [['cj:skittles', 'n1'], ['rtc:unicorns', null]]);
  assert.deepEqual(result.not_shown.map((entry) => entry.product_id), ['cj:raisins', 'n2']);
});

test('equivalent pack notation and names match in either direction', () => {
  for (const [a, b] of [
    [item('Fizz Cola 6-pack x 330 mL', '330ml'), item('Fizz Cola', '6 × 330ml')],
    [item('Fizz Cola 330ml × 6-pack', ''), item('Fizz Cola', '6 x 330 ml')],
    [item('Farm Oats 1,000 grams', ''), item('Farm Oats', '1kg')],
    [item('Farm Oats 1 kilogram', ''), item('Farm Oats', '1000g')],
    [item('Sparkling Water 1.5 liters', ''), item('Sparkling Water', '1500ml')],
    [item('Beans 400-g', ''), item('Beans', '400g')],
    [item('Sunbites Grainwaves Sour Cream & Chives', '140g'), item('Sunbites Grain Waves Sour Cream and Chives', '140g')],
    [item("Griffin's Super Wine Biscuits", '250g'), item('Griffins Biscuits Superwine 250g', '')],
    [item('Red Bull Sugar Free Energy Drink', '250ml'), item('Red Bull Energy Drink Sugarfree 250ml', '')],
    [item('Zero Sugar Soft Drink', '1L'), item('Zero Sugar Soft-Drink', '1000ml')],
    [item('Tablets 500 mg', '20pk'), item('Tablets 500mg', '20 pack')],
    [item('Milk 1.50% Fat', '1L'), item('Milk 1.5 % Fat', '1 litre')],
  ]) {
    for (const [left, right] of [[a, b], [b, a]]) {
      assert.equal(matchKind(left, right), 'name', left.name + ' / ' + right.name);
    }
  }
});

test('conflicting counts, strengths and units stay out of comparisons in both directions', () => {
  const coded = (size) => item('Fizz Cola', size, { barcode: '0123456789012' });
  for (const [a, b] of [
    [coded('6pk'), coded('4 x 330ml')],
    [coded('4 x 330ml'), coded('6 x 220ml')],
    [coded('1kg'), coded('1L')],
    [item('Fizz Cola 6-pack x 330ml', '330ml'), item('Fizz Cola', '330ml')],
    [item('Milk 1.5% Fat', '1L'), item('Milk 5.1% Fat', '1L')],
    [item('Tablets 0.5mg', '20pk'), item('Tablets 5mg', '20pk')],
    [item('Red Bull Sugar Free Energy Drink', '250ml'), item('Red Bull Energy Drink', '250ml')],
    [item('Farm Gluten-Free Bread', '500g'), item('Farm Bread', '500g')],
    [item('Grade 6 Eggs', '12pk'), item('Grade 7 Eggs', '12pk')],
    [item('Vitamin A', '60pk'), item('Vitamin', '60pk')],
    [item('Beans', '1kg', { perKg: true }), item('Beans', '1kg')],
  ]) {
    for (const [left, right] of [[a, b], [b, a]]) {
      assert.ok([null, 'size'].includes(matchKind(left, right)), JSON.stringify([left, right]));
    }
  }
  assert.equal(matchKind(coded('6pk'), coded('6 x 330ml')), 'barcode');
  assert.equal(worthChecking(coded('1kg'), coded('1L')), 0);
});

test('multipack comparisons are symmetric across counts, unit sizes and title formats', () => {
  const packs = [];
  for (const count of [2, 4, 6, 12]) {
    for (const ml of [125, 250, 330, 500]) {
      const formats = [
        item('Fizz Cola', count + ' × ' + ml + ' ml'),
        item('Fizz Cola ' + ml + 'ml x ' + count + 'pk', ml + 'ml'),
        item('Fizz Cola ' + count + '-pack x ' + ml + 'ml', ''),
        item('Fizz Cola ' + count + 'pk', count * ml / 1000 + 'L'),
      ];
      for (const product of formats) packs.push({ count, ml, product });
    }
  }
  for (const a of packs) {
    for (const b of packs) {
      const expected = a.count === b.count && a.ml === b.ml ? 'name' : 'size';
      assert.equal(matchKind(a.product, b.product), expected, JSON.stringify([a, b]));
    }
  }
});
