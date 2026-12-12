import assert from 'node:assert/strict';
import { test } from 'node:test';
import { additions, budgetPlan, priceChanges, receipt } from '../src/core/shop-plan.js';
import { createPage } from './dom.js';

const milk = { id: 'm', retailer: 'newworld', name: 'Milk', priceCents: 400, qtyMin: 1, qtyStep: 1, size: '2L' };
const tea = { ...milk, id: 't', name: 'Tea', priceCents: 500 };
const line = (product, quantity = 1) => ({ product, quantity, totalCents: product.priceCents * quantity });
const view = (lines) => ({ retailer: 'newworld', lines, subtotalCents: lines.reduce((sum, item) => sum + item.totalCents, 0), account: {}, unavailable: [] });

test('a shopping plan combines duplicates, tops up and counts a mix-and-match discount', () => {
  const multibuy = { id: 'mix', mix: true, qty: 3, cents: 850 };
  const a = { ...milk, multibuy };
  const b = { ...tea, multibuy };
  const { changes, extra } = additions([line(a), line(b)], [line(a), line(a), line(b)]);
  assert.deepEqual(changes, [{ product: a, quantity: 2, held: 1 }]);
  assert.equal(extra, -50);
  assert.deepEqual(additions([line(a, 4)], [line(a)]), { changes: [], extra: 0 });
});

test('loose food already held by item counts towards a weight target', () => {
  const apple = { ...milk, each: { grams: 150 }, perKg: true, qtyMin: 0.1, qtyStep: 0.1 };
  const current = [line({ ...apple, perKg: false }, 4)];
  assert.equal(additions(current, [line(apple, 0.6)]).changes.length, 0);
  assert.equal(additions(current, [line(apple, 0.86)]).changes[0].quantity, 0.9);
});

test('budget plans choose one outright saving per line and stop at the target', () => {
  const entry = (...amounts) => ({ found: { options: amounts.map((savedCents) => ({ kind: 'save', savedCents })) } });
  const entries = [entry(60), entry(20, 80), entry(50), { found: { options: [{ kind: 'less', savedCents: 500 }] } }];
  assert.deepEqual(budgetPlan(entries, 140).map(({ choice }) => choice.savedCents), [80, 60]);
  assert.deepEqual(budgetPlan(entries, 191), []);
  assert.deepEqual(budgetPlan(entries, 0), []);
});

test('price reminders ignore differences in quantity, units, availability and new items', () => {
  const before = receipt([line(milk)]);
  for (const change of [{ perKg: true }, { stalePrice: true }, { inStock: false }]) {
    assert.deepEqual(priceChanges(before, [line({ ...milk, priceCents: 420, ...change })]), []);
  }
  assert.deepEqual(priceChanges(before, [line(milk, 2), line(tea)]), []);
  assert.deepEqual(priceChanges(before, [line({ ...milk, priceCents: 370 })]), [{ id: 'm', was: 400, cents: 370 }]);
});

const calls = {};
const page = createPage(calls);
const { createTrolleyPanel } = await import('../src/renderer/trolley.js');
const { createTools } = await import('../src/renderer/tools.js');
const state = { retailer: 'newworld', settings: { stores: { newworld: 'a' } } };
const storage = new Map();
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) }, configurable: true });

test('saved items survive reopening, stay saved if unavailable and restore at the fresh price', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const panel = createTrolleyPanel({ state });
  panel.show(view([line(milk, 2)]));
  calls.setQuantity = (_, product, quantity) => view(quantity ? [line(product, quantity)] : []);
  await page.find('.later').click();
  assert.equal(panel.total('newworld'), 0);
  assert.equal(page.findAll('.trolleyMemory')[1].open, false);
  assert.equal(page.find('#toast button').textContent, 'Undo');
  const reopened = createTrolleyPanel({ state });
  reopened.show(view([]));
  calls.savedProduct = () => null;
  await page.find('.laterItem button').click();
  assert.ok(page.find('.laterItem'));
  calls.savedProduct = () => ({ ...milk, priceCents: 420 });
  await page.find('.laterItem button').click();
  assert.equal(reopened.total('newworld'), 840);
  assert.equal(page.find('.laterItem'), null);
});

test('a price notice keeps the previous session as baseline and respects store changes', () => {
  storage.clear();
  createTrolleyPanel({ state }).show(view([line(milk)]));
  const reopened = createTrolleyPanel({ state });
  reopened.show(view([line(milk)]));
  reopened.show(view([line({ ...milk, priceCents: 425 })]));
  assert.match(page.find('.trolleyMemory').textContent, /0.25 more.*Milk.*4.00.*4.25/);
  const elsewhere = createTrolleyPanel({ state: { ...state, settings: { stores: { newworld: 'b' } } } });
  elsewhere.show(view([line(milk)]));
  assert.ok(page.find('.trolleyMemory').hidden);
});

test('copy review skips misses and excess holdings, then switches only on confirmation', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const match = { ...milk, retailer: 'woolworths', id: 'other' };
  const held = { ...tea, retailer: 'woolworths', id: 'had' };
  const destination = [line(held, 3), line(match)];
  const actions = [];
  calls.compareTrolley = () => ({ rows: [
    { product: milk, quantity: 2, costCents: 800, match },
    { product: tea, quantity: 1, costCents: 500, match: held },
    { product: { ...tea, name: 'Coffee' }, quantity: 1, costCents: 300 },
  ] });
  const trolley = {
    shopping: () => 'newworld', settled: () => true, refresh: async () => { actions.push('sync'); return view(destination); }, load: async () => {},
    lines: (store) => store === 'newworld' ? [line(milk, 2), line(tea)] : destination,
    quantity: (product) => destination.find((item) => item.product === product).quantity,
    set: async (product, quantity) => {
      actions.push([product.id, quantity]);
      destination.find((item) => item.product === product).quantity = quantity;
      return true;
    },
  };
  await createTools({ state, trolley, storeNote: () => null, shopAt: (store) => actions.push(store) }).compare();
  await page.find('.compareList .plain').click();
  assert.equal(page.findAll('.pickCopy').length, 1);
  assert.equal(page.find('.compared'), null);
  await page.find('.copyReview .link').click();
  assert.ok(page.find('.compared'));
  assert.equal(page.find('.copyReview'), null);
  await page.find('.compareList .plain').click();
  assert.deepEqual(actions, []);
  await page.find('.copyReview .solid').click();
  assert.deepEqual(actions, ['sync', ['other', 2], 'woolworths']);
});

test('shopping list charges only the top-up and keeps unmatched text', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const trolley = createTrolleyPanel({ state });
  trolley.show(view([line(milk)]));
  const tools = createTools({ state, trolley });
  calls.setQuantity = (_, product, quantity) => view([line(product, quantity)]);
  calls.matchList = () => ({ rows: [{ text: 'Milk', options: [{ product: milk, quantity: 2 }] }, { text: 'Missing', options: [] }] });
  tools.shoppingList();
  page.find('#tools textarea').value = 'Milk\nMissing';
  await page.find('#tools form').emit('submit');
  assert.equal(page.find('#tools textarea'), null);
  assert.doesNotMatch(page.find('#tools').textContent, /★ marks/);
  await page.find('#tools .link').click();
  assert.equal(page.find('#tools textarea').value, 'Milk\nMissing');
  await page.find('#tools form').emit('submit');
  const add = page.find('#tools .wide');
  assert.match(add.textContent, /4.00 extra/);
  await add.click();
  assert.equal(trolley.quantity(milk), 2);
  createTools({ state, trolley }).shoppingList();
  assert.equal(page.find('#tools textarea').value, 'Missing');
});

test('budget review applies only the necessary swap and leaves undo available', async () => {
  const settings = { ...state.settings, budgetCents: 800 };
  const trolley = createTrolleyPanel({ state: { ...state, settings } });
  const lines = [milk, tea].map((item) => line({ ...item, unitPrice: { per: 'L', cents: 200 } }));
  calls.refreshPrices = () => view([...lines]);
  calls.swaps = (_, [id]) => {
    const from = lines.find((item) => item.product.id === id);
    const savedCents = id === 'm' ? 110 : 50;
    const costCents = from.totalCents - savedCents;
    const product = { ...from.product, id: id + '2', name: 'Cheaper ' + from.product.name, priceCents: costCents };
    return { swaps: [{ from: { ...from, costCents: from.totalCents }, options: [
      { product, quantity: 1, costCents, savedCents, kind: 'save', percent: 10 },
    ] }] };
  };
  calls.setQuantity = (_, product, quantity) => {
    if (quantity) lines.push(line(product, quantity));
    else lines.splice(lines.findIndex((item) => item.product.id === product.id), 1);
    return view([...lines]);
  };
  const tools = createTools({ state: { ...state, settings }, trolley });
  await tools.swaps();
  assert.equal(page.findAll('#cart button').filter((button) => /swap/i.test(button.textContent)).length, 1);
  const plan = page.find('.budgetPlan');
  assert.match(plan.textContent, /Review 1 swap.*Cheaper Milk.*7.90/);
  await plan.querySelector('button').click();
  assert.equal(trolley.total('newworld'), 790);
  assert.equal(trolley.quantity(tea), 1);
  assert.ok(plan.hidden);
  await page.find('.swapped button').click();
  assert.equal(trolley.total('newworld'), 900);
  assert.equal(plan.hidden, false);
  settings.budgetCents = 100;
  await tools.swaps();
  assert.ok(page.find('.budgetPlan').hidden);
});
