// Exercise the same comparison through product pages, trolleys and Ask GCC.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { compareLine, pickMatch, summarise, unitGap } from '../src/core/compare.js';
import { matchKind, packOf } from '../src/core/sameitem.js';
import { createService } from '../src/core/service.js';
import { createShopTools } from '../src/core/shoptools.js';
import { createPage, settle } from './dom.js';

const milk = {
  id: 'n1', retailer: 'newworld', brand: 'Anchor', name: 'Anchor Blue Standard Milk', size: '2L',
  priceCents: 600, inStock: true, qtyMin: 1, qtyStep: 1, perKg: false,
};
const cheap = {
  ...milk, id: 'rtc:blue', retailer: 'clearance', shop: 'reducedtoclear', brand: '', name: 'Anchor Standard Blue Milk 2L',
  size: '2000ml', priceCents: 450, promo: 'Past BB 1 Jul 2026', pastDate: true,
};
const variant = { ...cheap, id: 'rtc:trim', name: 'Anchor Trim Standard Milk 2L', priceCents: 110 };
const smaller = { ...cheap, id: 'rtc:small', size: '1L', name: 'Anchor Standard Blue Milk 1L', priceCents: 200 };
const noAnswer = async () => { throw new Error('Woolworths answered HTTP 503'); };

async function serviceFor(t, shelf, { list, detail, newworld, woolworths = noAnswer } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'gcc-cross-'));
  const adapter = (products) => ({
    setStore() {},
    list: async () => ({ products }),
    lookup: async (ids) => products.filter((p) => ids.includes(p.id)),
    detail: async () => ({ barcode: null }),
  });
  const clearance = adapter(shelf);
  if (list) clearance.list = list;
  if (detail) clearance.detail = detail;
  const service = await createService(dir, { adapters: {
    newworld: newworld ?? adapter([milk]), woolworths: { ...adapter([]), list: woolworths }, clearance,
  } });
  t.after(async () => {
    await service.flush();
    await rm(dir, { recursive: true, force: true });
  });
  return service;
}

test('different flavours, strengths and packs never qualify by similarity', () => {
  const a = { ...milk, name: 'Anchor Extra Creamy Standard Blue Milk' };
  const b = { ...a, name: 'Anchor Extra Creamy Standard Trim Milk' };
  assert.equal(pickMatch(a, [{ product: b, score: 0.8, similarity: 0.8 }]).match, null);
  for (const [left, right] of [
    ['Caramel Chocolate', 'Caramel Chocolate Chip'],
    ['Sea Salt Corn Chips', 'Sea Salt Potato Chips'],
    ['Coca Cola Zero Sugar', 'Coca Cola Diet'],
    ['Cold Tablets 250mg', 'Cold Tablets 500mg'],
  ]) assert.equal(matchKind({ ...milk, name: left }, { ...milk, name: right }), null);
  assert.equal(matchKind(milk, variant), null);
  assert.equal(matchKind(milk, cheap), 'name');
  assert.equal(matchKind(milk, smaller), 'size');
  assert.equal(matchKind({ ...milk, size: '500g' }, { ...milk, size: '495g' }), 'size');
  assert.equal(matchKind({ ...milk, barcode: '123' }, { ...cheap, barcode: '321' }), null);
  assert.equal(matchKind({ ...milk, barcode: '123' }, { ...smaller, barcode: '123' }), null);
  assert.equal(matchKind({ ...milk, barcode: '123' }, { ...cheap, size: '2kg', barcode: '123' }), null);
});

test('multipacks work both ways, without guessing a missing size', () => {
  const drink = (size, name = 'Fizzy Cola') => ({ brand: 'Fizzy', size, name });
  const carton = drink('6 × 330 ml');
  assert.deepEqual(packOf(carton), { total: 1980, count: 6, unit: 'ml' });
  assert.equal(matchKind(carton, drink('330ml', 'Fizzy Cola 330ML X 6PK')), 'name');
  assert.equal(matchKind(carton, drink('1.98 litres')), 'name');
  assert.equal(matchKind(carton, drink('3 x 660ml')), 'size');
  assert.equal(matchKind(carton, drink('')), null);
  assert.equal(matchKind(drink('6-pack'), drink('6pk')), 'name');
  assert.equal(matchKind(drink('4 × 37.3g'), drink('149 grams')), 'name');
  assert.equal(matchKind(drink('8 x 270 sheets'), drink('8 x 180 sheets')), 'size');
  assert.equal(unitGap(milk, smaller, 'New World', 'Clearance').text, '$1.00 per L cheaper at Clearance');
});

test('barcode verification precedes early exit and checks the second page, with Clearance filters intact', async (t) => {
  const calls = [];
  const wrong = { ...cheap, id: 'rtc:wrong' };
  const service = await serviceFor(t, [], {
    list: async ({ query, page, diet }) => {
      calls.push({ query, page, diet });
      return { products: page === 1 ? [wrong] : [cheap], hasMore: page === 1, notice: 'CrackerJack is down' };
    },
    detail: async (id) => ({ barcode: id === wrong.id ? '222' : '000123' }),
  });
  await assert.rejects(service.compareProduct(milk, 'clearance'), /enabled/);
  assert.equal(calls.length, 0);
  await service.setClearance(true);
  await service.setFilters(['Reduced to Clear']);
  const { entries, notice } = await service.compareProduct({ ...milk, barcode: '123' }, 'clearance');
  assert.equal(notice, 'CrackerJack is down');
  assert.deepEqual(entries.filter((e) => e.kind).map((e) => [e.product.id, e.kind]), [[cheap.id, 'barcode']]);
  assert.deepEqual(calls.map(({ page, diet }) => [page, diet]), [[1, ['Reduced to Clear']], [2, ['Reduced to Clear']]]);
});

test('New World and Clearance compare both ways with Woolworths down, keeping store totals separate', async (t) => {
  const service = await serviceFor(t, [variant, smaller, cheap]);
  await service.setClearance(true);
  await service.setQuantity('newworld', milk, 2);
  await service.setQuantity('clearance', cheap, 1);
  for (const [here, there, expected] of [['newworld', 'clearance', [1200, 900]], ['clearance', 'newworld', [450, 600]]]) {
    const { rows } = await service.compareTrolley(here, null, there);
    const { hereCents, thereCents } = summarise(rows);
    assert.deepEqual([hereCents, thereCents], expected);
    assert.equal(rows[0].match.retailer, there);
    const cards = [];
    const result = await createShopTools({ service }).run('compare_stores', {
      retailer: here, stores: [here, 'woolworths', there], chat: { known: new Map(), matched: new Set() },
      onComparison: (card) => cards.push(card),
    }, { product_ids: null });
    assert.deepEqual(result.could_not_check, ['Woolworths']);
    assert.deepEqual(cards.map((card) => [card.hereCents, card.thereCents]), [expected]);
    assert.equal(result.matches[0].elsewhere[0].id, rows[0].match.id);
  }
});

test('Ask GCC never authorises a size change or sold-out product as a cross-store swap', async (t) => {
  const sold = { ...cheap, inStock: false };
  const service = await serviceFor(t, [sold, smaller, variant]);
  await service.setClearance(true);
  await service.setQuantity('newworld', milk, 1);
  const tools = createShopTools({ service });
  const context = { retailer: 'newworld', stores: ['newworld', 'clearance'], chat: { known: new Map(), matched: new Set() } };
  const result = await tools.run('compare_stores', context, { product_ids: null });
  assert.deepEqual(result.matches, []);
  assert.equal(result.would_save, undefined);
  assert.equal(result.other_sizes[0].per_unit, '33% cheaper');
  assert.equal(context.chat.matched.size, 0);
  await tools.run('search_products', context, { store: 'clearance', queries: ['milk'] });
  await assert.rejects(tools.run('compare_stores', context, { store: 'newworld', product_ids: [smaller.id] }), /New World only/);
  for (const { id } of [sold, smaller, variant]) {
    await assert.rejects(tools.run('suggest_items', context, { items: [{ product_id: id, quantity: 1, replaces_product_id: milk.id }] }), /has not matched/);
  }
});

test('product panel shows the working shop, date and its trolley while the other store is offline', async () => {
  const page = createPage({
    detail: async () => ({ images: [], sections: [] }),
    priceHistory: async () => ({ summary: null, verdict: { text: '' } }),
    compareProduct: async (_, store) => store === 'woolworths' ? noAnswer() : { entries: [{ product: cheap, kind: 'name' }], notice: 'CrackerJack is down' },
  });
  const { createDetail } = await import('../src/renderer/dialogs.js');
  const ensured = [];
  const trolley = {
    ensure: async (store) => ensured.push(store),
    priced: (_, node) => node,
    control: () => document.createElement('button'),
  };
  await createDetail({ trolley, settings: () => ({ clearance: true }) })(milk);
  const sections = page.findAll('#detail .compare');
  assert.match(sections[0].textContent, /Woolworths isn’t answering/);
  assert.match(sections[1].textContent, /CrackerJack is down.*Reduced to Clear.*Past BB.*\$1.50 cheaper/);
  assert.deepEqual(ensured, ['clearance']);
});

test('trolley shows completed matches without waiting, and can retry just the failed destination', async () => {
  let reject;
  const offline = new Promise((_, fail) => { reject = fail; });
  const calls = [];
  const page = createPage({
    compareTrolley: async (_, ids, other) => {
      calls.push(other);
      if (other === 'woolworths' && calls.length === 1) return offline;
      return { rows: [{ product: milk, quantity: 1, costCents: 600, match: other === 'clearance' ? cheap : null, kind: 'name' }] };
    },
  });
  const { createCompare } = await import('../src/renderer/compare.js');
  const body = page.find('#tools');
  const show = createCompare({
    open: () => ({ body, current: () => true }), state: { settings: { clearance: true } },
    trolley: { shopping: () => 'newworld', lines: () => [{ product: milk }] }, storeNote: () => null,
  });
  const pending = show();
  await settle();
  assert.match(body.textContent, /Clearance is \$1.50 cheaper/);
  reject(new Error('Woolworths answered HTTP 503'));
  await pending;
  const [ww, clearance] = page.findAll('.compareStores button');
  assert.match(ww.textContent, /Unavailable/);
  await ww.click();
  await page.find('.retry').click();
  assert.match(body.textContent, /No matching items/);
  await clearance.click();
  assert.match(body.textContent, /Reduced to Clear/);
  assert.deepEqual(calls, ['woolworths', 'clearance', 'woolworths']);
});

test('Ripples matches both ways when New World includes the cut in its brand and only detail has the barcode', async (t) => {
  const chips = { ...cheap, id: 'cj:ripples', shop: 'crackerjack', name: 'Eta Ripples Ready Salted Potato Chips 150g',
    barcode: '9414882439789', size: '150g', priceCents: 280 };
  const rippleCut = { ...milk, id: '5010826-EA-000', brand: 'Eta Ripple Cut', name: 'Eta Ripple Cut Ready Salted Potato Chips',
    size: '150g', priceCents: 349 };
  const service = await serviceFor(t, [chips], { newworld: {
    setStore() {},
    lookup: async () => [rippleCut],
    list: async ({ query }) => ({ products: query === chips.barcode ? [] : [rippleCut] }),
    detail: async () => ({ barcode: chips.barcode }),
  } });
  await service.setClearance(true);
  for (const product of [chips, rippleCut]) await service.setQuantity(product.retailer, product, 1);
  for (const [here, there] of [[chips, rippleCut], [rippleCut, chips]]) {
    const { rows } = await service.compareTrolley(here.retailer, null, there.retailer);
    assert.equal(rows[0].match?.id, there.id);
    assert.equal(rows[0].kind, 'barcode');
  }
});

test('barcode search verifies unfamiliar listings even after four name candidates', async (t) => {
  const barcode = '9420000000001';
  const candidates = Array.from({ length: 4 }, (_, i) => ({ ...milk, id: String(i) }));
  const other = { ...milk, id: 'different', name: 'Dairy Full Cream', brand: 'Dairy' };
  const service = await serviceFor(t, [cheap], { newworld: {
    setStore() {},
    list: async ({ query }) => ({ products: query === barcode ? [other, { ...other, id: 'wrong' }] : candidates }),
    detail: async (id) => ({ barcode: id === other.id ? barcode : '9420000000002' }),
  } });
  await service.setClearance(true);
  const { entries } = await service.compareProduct({ ...cheap, barcode }, 'newworld');
  assert.deepEqual(entries.filter((e) => e.kind).map((e) => [e.product.id, e.kind]), [[other.id, 'barcode']]);
});

test('a fallback barcode search can find a differently written listing after a near miss', async (t) => {
  const barcode = '9420000000001';
  const blue = { ...milk, retailer: 'woolworths', id: 'w1', name: 'Anchor Blue Top', barcode };
  const queries = [];
  const service = await serviceFor(t, [], { woolworths: async ({ query }) => {
    queries.push(query);
    return { products: query === barcode ? [blue] : [{ ...blue, id: 'w2', name: milk.name, barcode: '9420000000002' }] };
  } });
  const { entries } = await service.compareProduct({ ...milk, barcode }, 'woolworths');
  assert.equal(queries.at(-1), barcode);
  assert.deepEqual(entries.filter((entry) => entry.kind).map((entry) => [entry.product.id, entry.kind]), [['w1', 'barcode']]);
});

test('a stale source price and a missing destination price cannot generate savings', async (t) => {
  const service = await serviceFor(t, [{ ...cheap, priceCents: null }]);
  await service.setClearance(true);
  const chat = { known: new Map([[milk.id, milk]]), matched: new Set() };
  const run = () => createShopTools({ service }).run('compare_stores', { retailer: 'newworld', stores: ['newworld', 'clearance'], chat }, { product_ids: [milk.id] });
  const noPrice = await run();
  assert.deepEqual(noPrice.matches, []);
  assert.equal(noPrice.unavailable[0].reason, 'price unavailable');
  chat.known.set(milk.id, { ...milk, stalePrice: true });
  const stale = await run();
  assert.equal(stale.unavailable[0].store, 'New World');
  assert.equal(stale.would_save, undefined);
});

test('Ask GCC shows a completed comparison before the offline store finishes retrying', async (t) => {
  let fail;
  const pending = new Promise((_, reject) => { fail = reject; });
  const service = await serviceFor(t, [cheap], { woolworths: () => pending });
  await service.setClearance(true);
  const chat = { known: new Map([[milk.id, milk]]), matched: new Set() };
  const cards = [];
  const comparison = createShopTools({ service }).run('compare_stores', {
    retailer: 'newworld', stores: ['newworld', 'woolworths', 'clearance'], chat,
    onComparison: (card) => cards.push(card),
  }, { product_ids: [milk.id] });
  await settle();
  assert.deepEqual(cards.map((card) => card.store), ['clearance']);
  fail(new Error('Could not reach Woolworths'));
  assert.deepEqual((await comparison).could_not_check, ['Woolworths']);
});

test('a fifth namesake cannot bypass barcode verification when the first four disagree', async (t) => {
  const shelf = Array.from({ length: 5 }, (_, i) => ({ ...cheap, id: 'rtc:' + i }));
  const checked = [];
  const service = await serviceFor(t, shelf, { detail: async (id) => {
    checked.push(id);
    return { barcode: '9420000000002' };
  } });
  await service.setClearance(true);
  const { entries } = await service.compareProduct({ ...milk, barcode: '9420000000001' }, 'clearance');
  assert.equal(entries.some((entry) => entry.kind), false);
  assert.equal(new Set(checked).size, 5);
});

test('a barcode query can supply a missing code for a previously seen listing', async (t) => {
  const blue = { ...milk, retailer: 'woolworths', id: 'w1', name: 'Anchor Blue Top' };
  const barcode = '9420000000001';
  const service = await serviceFor(t, [], { woolworths: async ({ query }) => ({
    products: [query === barcode ? { ...blue, barcode } : blue],
  }) });
  const { entries } = await service.compareProduct({ ...milk, barcode: '9 420-000-000-001' }, 'woolworths');
  assert.equal(entries.find((entry) => entry.product.id === blue.id)?.kind, 'barcode');
});

test('Grain Waves in a different pack is a suggestion only, in both directions', () => {
  const can = { ...cheap, name: 'Sunbites Grainwaves Sour Cream & Chives Can 150g', size: '150g', barcode: '9310015259449' };
  const bag = { ...milk, name: 'Sunbites Grain Waves Sour Cream & Chives', brand: 'Sunbites', size: '140g' };
  for (const [a, b] of [[can, bag], [bag, can]]) {
    assert.equal(matchKind(a, b), 'size');
    assert.equal(pickMatch(a, [{ product: b }]).match, null);
  }
  assert.equal(matchKind(can, { ...bag, size: '150g' }), null);
  assert.equal(matchKind(can, { ...bag, name: 'Sunbites Grain Waves Salsa' }), null);
  assert.equal(matchKind(can, { ...bag, name: bag.name + ' Bottle' }), null);
  assert.equal(matchKind(can, { ...bag, name: bag.name + ' Gluten Free' }), null);
});

test('different-size trolley cards show the quantity and multibuy price used for the unit comparison', async () => {
  const twoForFive = { ...smaller, priceCents: 350, multibuy: { id: 'milk', qty: 2, cents: 500 } };
  const row = compareLine({ product: milk, quantity: 1, found: [{ store: 'clearance', kind: 'size', product: twoForFive }] }, 'clearance');
  assert.equal(row.otherSize.packs, 2);
  assert.equal(summarise([row]).thereCents, 0);
  const page = createPage({ compareTrolley: async () => ({ rows: [row] }) });
  const { createCompare } = await import('../src/renderer/compare.js');
  const body = page.find('#tools');
  await createCompare({
    open: () => ({ body, current: () => true }), state: { settings: { clearance: true } },
    trolley: { shopping: () => 'newworld', lines: () => [{ product: milk }] }, storeNote: () => null,
  })();
  await page.findAll('.compareStores button')[1].click();
  assert.match(body.textContent, /Different pack size.*2 packs.*\$5\.00.*\$0\.50 per L cheaper at Reduced to Clear/);
  assert.doesNotMatch(body.textContent, /\$3\.50/);
});

test('a verified barcode result takes priority over an earlier name-only match', async (t) => {
  const barcode = '9420000000001';
  const namesake = { ...milk, id: 'name', retailer: 'woolworths' };
  const verified = { ...namesake, id: 'verified', name: 'Anchor Blue Top', barcode };
  const service = await serviceFor(t, [], { woolworths: async ({ query }) => ({
    products: [query === barcode ? verified : namesake],
  }) });
  const { entries } = await service.compareProduct({ ...milk, barcode }, 'woolworths');
  assert.equal(pickMatch(milk, entries).match.id, verified.id);
});
