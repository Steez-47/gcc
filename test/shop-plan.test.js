import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createService } from '../src/core/service.js';
import { additions, budgetPlan, priceChanges, receipt } from '../src/core/shop-plan.js';
import { createPage, settle } from './dom.js';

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

test('unsearched lines can advance even when the first batch needs no trolley changes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const trolley = createTrolleyPanel({ state });
  trolley.show(view([line(milk)]));
  calls.matchList = () => ({
    rows: [{ text: 'Milk', options: [{ product: milk, quantity: 1 }] }, { text: 'Missing', options: [] }],
    remaining: ['1.5kg mince', 'Tea'],
  });
  calls.setQuantity = () => assert.fail('should not edit the trolley');
  createTools({ state, trolley }).shoppingList();
  page.find('#tools textarea').value = 'Milk\nMissing\n1.5kg mince\nTea';
  await page.find('#tools form').emit('submit');
  assert.match(page.find('#tools').textContent, /first 2 items/);
  await page.find('#tools .wide').click();
  createTools({ state, trolley }).shoppingList();
  assert.equal(page.find('#tools textarea').value, '1.5kg mince\nTea\nMissing');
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

test('slow background reads cannot roll back a completed quantity edit', async () => {
  const trolley = createTrolleyPanel({ state });
  trolley.show(view([line(milk)]));
  const slow = Promise.withResolvers();
  calls.refreshPrices = calls.trolley = () => slow.promise;
  calls.setQuantity = (_, product, quantity) => view([line(product, quantity)]);
  const reads = [trolley.load('newworld'), trolley.reprice('newworld')];
  await trolley.set(milk, 4);
  slow.resolve(view([line(milk)]));
  await Promise.all(reads);
  assert.equal(trolley.quantity(milk), 4);
});

test('a delayed recovery from a failed trolley edit respects later edits', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const trolley = createTrolleyPanel({ state });
  trolley.show(view([line(milk)]));
  const started = Promise.withResolvers();
  const recovery = Promise.withResolvers();
  calls.trolley = () => {
    started.resolve();
    return recovery.promise;
  };
  calls.setQuantity = () => { throw new Error('Unavailable'); };
  const failed = trolley.set(milk, 2);
  await started.promise;
  calls.setQuantity = () => view([line(milk, 3)]);
  await trolley.set(milk, 3);
  recovery.resolve(view([line(milk)]));
  assert.equal(await failed, false);
  assert.equal(trolley.quantity(milk), 3);
  assert.ok(trolley.settled('newworld'));
});

test('undoing a clear restores missing lines without lowering a newer quantity', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const trolley = createTrolleyPanel({ state });
  trolley.show(view([line(milk), line(tea)]));
  calls.clearTrolley = () => ({ ...view([]), removed: [line(milk), line(tea)] });
  await page.find('#cart .clear').click();
  const edits = [];
  calls.setQuantity = (_, product, quantity) => {
    edits.push([product.id, quantity]);
    return view([line(milk, 3), ...(product === tea ? [line(tea)] : [])]);
  };
  await trolley.set(milk, 3);
  await page.find('#toast button').click();
  assert.deepEqual(edits, [['m', 3], ['t', 1]]);
});

test('adding a bundle shows one expandable row with the live subtotal and editable products', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  storage.clear();
  const trolley = createTrolleyPanel({ state });
  const bread = { ...milk, id: 'b', name: 'Bread' };
  const items = [line(milk), line(tea)];
  const breakfast = { id: 'breakfast', name: 'Breakfast', items, totalCents: 900 };
  const current = (quantity) => view([line(bread), line(milk, 2), ...(quantity ? [line(tea, quantity)] : [])]);
  trolley.show(current(0));
  calls.bundles = () => ({ bundles: [breakfast] });
  calls.setQuantity = (_, product, quantity) => {
    assert.equal(product.id, tea.id);
    return current(quantity);
  };
  createTools({ state, trolley }).bundles();
  await settle();
  await page.find('#tools .cards .solid').click();
  const group = page.find('#cart details.cartBundle');
  assert.ok(group && !group.open);
  assert.match(group.querySelector('summary').textContent, /Breakfast.*2 products.*\$13\.00/);
  assert.deepEqual(group.querySelectorAll('.lnName').map((node) => node.textContent), ['Milk', 'Tea']);
  assert.equal(page.findAll('#cart .ln').length, 3);
  assert.equal(trolley.total('newworld'), 1700);
  assert.equal(page.find('#cart .cartCount').textContent, '4');
  group.open = true;
  await group.querySelectorAll('.step button').at(-1).click();
  assert.ok(group.open && group === page.find('.cartBundle'));
  assert.match(group.querySelector('summary').textContent, /\$18\.00/);
  assert.equal(trolley.total('newworld'), 2200);
  await group.querySelectorAll('.ln .bin')[2].click();
  await settle();
  assert.match(group.querySelector('summary').textContent, /1 product.*\$8\.00/);
  await page.find('#toast button').click();
  await settle();
  assert.match(group.querySelector('summary').textContent, /2 products.*\$18\.00/);

  const reopened = createTrolleyPanel({ state });
  reopened.show(current(2));
  assert.match(page.find('.cartBundle summary').textContent, /Breakfast.*\$18\.00/);
  calls.clearTrolley = () => ({ ...view([]), removed: current(2).lines });
  await page.find('#cart .clear').click();
  assert.equal(page.find('.cartBundle'), null);
  reopened.show(current(2));
  assert.equal(page.find('.cartBundle'), null);
});

test('one click removes a collapsed bundle and Undo restores its products, quantities and group', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  storage.clear();
  const directory = await mkdtemp(path.join(tmpdir(), 'gcc-bundle-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const adapter = { setStore() {}, lookup: async () => [] };
  const service = await createService(directory, { adapters: { newworld: adapter, woolworths: adapter } });
  const retailer = 'newworld';
  const bread = { ...milk, id: 'b', name: 'Bread' };
  await service.setQuantity(retailer, milk, 2);
  await service.setQuantity(retailer, tea, 1);
  const [bundle] = await service.saveBundle(retailer, 'Breakfast');
  const trolley = createTrolleyPanel({ state });
  trolley.show(await service.setQuantity(retailer, bread, 1));
  trolley.groupBundle(retailer, bundle);
  await settle();
  const group = page.find('.cartBundle');
  assert.ok(!group.open);
  const remove = group.querySelector('summary .removeBundle');
  assert.match(remove.getAttribute('aria-label'), /Remove.*Breakfast/);
  calls.clearTrolley = service.clearTrolley;
  calls.setQuantity = service.setQuantity;
  await remove.click();
  assert.equal(page.find('.cartBundle'), null);
  assert.equal(trolley.total(retailer), 400);
  assert.deepEqual(trolley.lines(retailer).map(({ product }) => product.id), ['b']);
  assert.equal((await service.bundles(retailer)).bundles[0].id, bundle.id);
  await page.find('#toast button').click();
  await service.flush();
  await settle();
  assert.match(page.find('.cartBundle summary').textContent, /Breakfast.*2 products.*\$13\.00/);
  assert.equal(trolley.quantity(milk), 2);
  assert.equal(trolley.total(retailer), 1700);
  assert.equal((await service.trolley(retailer)).subtotalCents, 1700);
});

test('overlapping bundles count and remove a shared line once and stay with the current account', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  storage.clear();
  const trolley = createTrolleyPanel({ state });
  const items = [line(milk), line(tea)];
  const account = (session) => ({ ...view(items), account: { signedIn: true, session } });
  trolley.show(view(items));
  trolley.groupBundle('newworld', { id: 'one', name: 'Breakfast', items });
  trolley.show(account(1));
  trolley.groupBundle('newworld', { id: 'two', name: 'Afternoon tea', items: [line(tea)] });
  trolley.show(account(1));
  const summaries = page.findAll('.cartBundle summary');
  assert.equal(summaries.length, 2);
  assert.match(summaries[0].textContent, /Breakfast.*1 product.*\$4\.00/);
  assert.match(summaries[1].textContent, /Afternoon tea.*1 product.*\$5\.00/);
  assert.equal(page.findAll('#cart .ln').length, 2);
  let removed;
  calls.clearTrolley = (_, ids) => {
    removed = ids;
    return { ...view([line(tea)]), account: { signedIn: true, session: 1 }, removed: [line(milk)] };
  };
  await summaries[0].querySelector('.removeBundle').click();
  assert.deepEqual(removed, [milk.id]);
  assert.match(page.find('.cartBundle summary').textContent, /Afternoon tea.*\$5\.00/);
  trolley.show(account(2));
  assert.equal(page.find('.cartBundle'), null);
});

test('clearance bundles show shop subtotals and one click removes both parts', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const retailer = 'clearance';
  const trolley = createTrolleyPanel({ state: { ...state, retailer } });
  const items = [line({ ...milk, retailer, shop: 'crackerjack' }), line({ ...tea, retailer, shop: 'reducedtoclear' })];
  trolley.show({ ...view(items), retailer });
  trolley.groupBundle(retailer, { id: 'one', name: 'Breakfast', items });
  await settle();
  const shops = page.findAll('.shopGroup');
  assert.match(shops[0].querySelector('.cartBundle summary').textContent, /Breakfast.*1 product.*\$4\.00/);
  assert.match(shops[1].querySelector('.cartBundle summary').textContent, /Breakfast.*1 product.*\$5\.00/);
  assert.equal(trolley.total(retailer), 900);
  const requests = [];
  calls.clearTrolley = (store, ids) => {
    requests.push([store, ids]);
    return { ...view([]), retailer, removed: items };
  };
  await shops[1].querySelector('.removeBundle').click();
  assert.deepEqual(requests, [[retailer, ['m', 't']]]);
  assert.equal(page.find('.cartBundle'), null);
  assert.equal(trolley.total(retailer), 0);
});

test('bundles wait for confirmation and report unavailable, capped and rejected items', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sold = { ...milk, id: 'b', name: 'Bread', inStock: false };
  const coffee = { ...tea, id: 'c', name: 'Coffee' };
  const pending = Promise.withResolvers();
  const writes = [];
  const trolley = createTrolleyPanel({ state });
  trolley.show(view([line(milk, 3)]));
  calls.trolley = () => view([line(milk, 3), line(tea)]);
  calls.setQuantity = async (_, product, quantity) => {
    writes.push([product.id, quantity]);
    await pending.promise;
    if (product === coffee) throw new Error('Offline');
    return calls.trolley();
  };
  const items = [line(milk), line(sold), line(tea, 2), line(coffee)];
  calls.bundles = () => ({ bundles: [{ id: 'breakfast', name: 'Breakfast', items, totalCents: 2300 }] });
  createTools({ state, trolley }).bundles();
  await settle();
  const add = page.find('#tools .cards .solid');
  const adding = add.click();
  assert.ok(add.disabled);
  await add.click();
  assert.deepEqual(writes, [['t', 2], ['c', 1]]);
  pending.resolve();
  await adding;
  assert.equal(add.disabled, false);
  assert.match(page.find('#toast').textContent, /Out of stock: Bread.*full quantity: Tea, Coffee/);
  assert.equal(trolley.quantity(milk), 3);
  assert.match(page.find('.cartBundle summary').textContent, /Breakfast.*2 products.*\$17\.00/);
  assert.deepEqual(page.findAll('.cartBundle .lnName').map((node) => node.textContent), ['Milk', 'Tea']);
});

test('a price check started during an edit cannot replace its confirmation', async () => {
  const trolley = createTrolleyPanel({ state });
  trolley.show(view([line(milk)]));
  const slow = Promise.withResolvers();
  calls.refreshPrices = () => slow.promise;
  calls.setQuantity = () => view([line(milk, 2)]);
  const edit = trolley.set(milk, 3);
  const read = trolley.reprice('newworld');
  await edit;
  slow.resolve(view([line(milk)]));
  await read;
  assert.equal(trolley.quantity(milk), 2);
});

test('budget plans cannot spend the same limited discount twice', () => {
  const cheap = { ...milk, id: 'discount', priceCents: 300, wasCents: 600, limit: 1 };
  const lines = [line(milk), line(tea)];
  const entries = lines.map((from) => ({
    found: { from, options: [{ kind: 'save', product: cheap, quantity: 1, savedCents: from.totalCents - 300 }] },
  }));
  assert.deepEqual(budgetPlan(entries, 250, lines), []);
  const plan = budgetPlan(entries, 200, lines);
  assert.deepEqual(plan.map(({ choice }) => choice.savedCents), [200]);
});

test('a trolley refresh updates photos, labels and loose units without replacing the stepper', async () => {
  storage.clear();
  const details = [];
  const panel = createTrolleyPanel({ state, openDetail: (product) => details.push(product) });
  panel.show(view([line(milk)]));
  const row = page.find('#cart .ln');
  const steps = row.querySelector('.step');
  assert.equal(row.querySelector('.units'), null);
  assert.ok(row.querySelector('img').classList.contains('missing'));

  const apple = { ...milk, name: 'Apple', image: 'apple.jpg', each: { grams: 140 }, stalePrice: true };
  panel.show(view([line(apple, 2)]));
  assert.equal(row.querySelector('.step'), steps);
  assert.equal(steps.textContent, '−2 ea+');
  assert.equal(steps.lastChild.getAttribute('aria-label'), 'Add more Apple');
  assert.match(row.querySelector('.units').title, /140g/);
  assert.match(row.textContent, /out of date/);
  assert.equal(row.querySelector('img').src, 'apple.jpg');
  assert.equal(page.find('#cart .stack img').alt, 'Apple');
  assert.equal(page.find('#cart .stack img').src, 'apple.jpg');

  const fresh = { ...apple, each: { grams: 145 }, stalePrice: false, perKg: true };
  panel.show(view([line(fresh, 0.6)]));
  assert.match(row.querySelector('.units').title, /145g/);
  assert.equal(steps.textContent, '−0.6 kg+');
  assert.doesNotMatch(row.textContent, /out of date/);
  const corrected = { ...fresh, qtyStep: 0.125 };
  panel.show(view([line(corrected, 0.6)]));
  await row.querySelector('.thumb').click();
  assert.equal(details[0], corrected);
  panel.show(view([line(milk)]));
  assert.ok(row.querySelector('.units').hidden);
  assert.ok(row.querySelector('img').classList.contains('missing'));
  assert.ok(page.find('#cart .stack img').classList.contains('missing'));
});

test('a burst of trolley edits has immediate quantities and correct shared discounts before confirmation', async () => {
  storage.clear();
  const multibuy = { id: 'mix', mix: true, qty: 3, cents: 850 };
  const a = { ...milk, multibuy };
  const b = { ...tea, multibuy };
  const panel = createTrolleyPanel({ state });
  const replies = [];
  calls.setQuantity = () => new Promise((resolve) => replies.push(resolve));
  panel.show(view([]));
  const edits = [panel.set(a, 1), panel.set(b, 1)];
  assert.equal(panel.quantity(b), 1);
  assert.equal(panel.total('newworld'), 900);
  await settle();
  assert.match(page.find('#cart .nudge').textContent, /pay \$0.50 less/);
  edits.push(panel.set(a, 2));
  assert.equal(panel.quantity(a), 2);
  assert.equal(panel.lines('newworld').reduce((sum, item) => sum + item.totalCents, 0), 850);
  assert.equal(panel.total('newworld'), 850);
  await settle();
  assert.ok(!page.find('#cart .nudge') || page.find('#cart .nudge').hidden);
  edits.push(panel.set(a, 0), panel.set(b, 2), panel.set(b, 1));
  assert.equal(panel.quantity(a), 0);
  assert.equal(panel.total('newworld'), 500);
  for (const reply of replies) reply(view([line(b)]));
  await Promise.all(edits);
  assert.equal(page.findAll('#cart .ln').length, 1);
  assert.equal(panel.total('newworld'), 500);
});

test('Undo for a single removed line stays with the account it came from', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  storage.clear();
  const panel = createTrolleyPanel({ state });
  const account = (session, items) => ({ ...view(items), account: { signedIn: true, session } });
  const edits = [];
  calls.setQuantity = (_, product, quantity) => {
    edits.push(quantity);
    return account(1, []);
  };
  panel.show(account(1, [line(milk)]));
  await page.find('#cart .ln .bin').click();
  await settle();
  panel.show(account(2, []));
  await page.find('#toast button').click();
  assert.deepEqual(edits, [0]);
  assert.match(page.find('#toast').textContent, /account has changed/);
});

test('find in trolley reveals bundled products, cycles in display order and leaves the total intact', async () => {
  storage.clear();
  const panel = createTrolleyPanel({ state });
  const other = { ...milk, id: 'b', name: 'Mānuka honey milk' };
  const items = [milk, other, tea, ...[1, 2, 3].map((id) => ({ ...tea, id: String(id) }))].map((p) => line(p));
  panel.show(view(items));
  panel.groupBundle('newworld', { id: 'one', name: 'Breakfast', items: [line(other)] });
  await settle();
  const total = panel.total('newworld');
  const button = page.find('#cart .findLine');
  assert.equal(button.hidden, false);
  await button.click();
  const bar = page.find('#cart .cartFind');
  const input = bar.querySelector('input');
  assert.equal(document.activeElement, input);
  input.value = 'milk';
  await input.emit('input');
  assert.equal(page.find('.ln.found .lnName').textContent, 'Milk');
  assert.equal(bar.querySelector('span').textContent, '1/2');
  await input.emit('keydown', { key: 'Enter', shiftKey: true });
  assert.equal(page.find('.cartBundle').open, true);
  assert.equal(page.find('.ln.found .lnName').textContent, other.name);
  await input.emit('keydown', { key: 'ArrowDown' });
  assert.equal(page.find('.ln.found .lnName').textContent, 'Milk');
  input.value = 'honey MANUKA';
  await input.emit('input');
  assert.equal(page.findAll('.ln.found').length, 1);
  assert.equal(page.findAll('.ln').length, 6);
  assert.equal(panel.total('newworld'), total);
  const photo = page.find('.ln.found .thumb');
  await bar.emit('keydown', { key: 'Escape' });
  assert.equal(document.activeElement, photo);
  assert.equal(page.find('.ln.found'), null);
  assert.equal(bar.hidden, true);
  assert.equal(input.value, '');
});

test('trolley find follows additions and removals and clears on an account change', async () => {
  storage.clear();
  const panel = createTrolleyPanel({ state });
  panel.show(view([]));
  assert.equal(panel.find(), false);
  panel.show(view([line(milk)]));
  assert.equal(page.find('.findLine').hidden, true);
  assert.equal(panel.find(), true);
  const input = page.find('.cartFind input');
  input.value = 'Tea';
  await input.emit('input');
  assert.equal(page.find('.cartFind span').textContent, 'None');
  panel.show(view([line(milk), line(tea)]));
  assert.equal(page.find('.ln.found .lnName').textContent, 'Tea');
  panel.show(view([line(milk)]));
  assert.equal(page.find('.ln.found'), null);
  assert.equal(page.find('.cartFind span').textContent, 'None');
  panel.show({ ...view([line(tea)]), account: { signedIn: true, session: 2 } });
  assert.equal(page.find('.cartFind').hidden, true);
  assert.equal(input.value, '');
});

test('a list only containing misses can be kept and retried after reopening', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  storage.clear();
  const trolley = createTrolleyPanel({ state });
  trolley.show(view([]));
  calls.matchList = () => ({ rows: [
    { text: 'Out of stock', unavailable: true, options: [] },
    { text: 'Lost connection', failed: true, options: [] },
  ] });
  calls.setQuantity = () => assert.fail('should not edit the trolley');
  createTools({ state, trolley }).shoppingList();
  page.find('#tools textarea').value = 'Out of stock\nLost connection';
  await page.find('#tools form').emit('submit');
  assert.match(page.find('#tools').textContent, /current price.*search failed/);
  assert.match(page.find('#tools .wide').textContent, /Keep 2 unmatched/);
  await page.find('#tools .wide').click();
  assert.equal(storage.get('unmatched:newworld'), 'Out of stock\nLost connection');
  createTools({ state, trolley }).shoppingList();
  assert.equal(page.find('#tools textarea').value, 'Out of stock\nLost connection');
  await page.find('#tools .close').click();
});

test('a shopping list review prices once, keeps photos and tracks items added from details', async () => {
  storage.clear();
  const local = { ...state };
  const trolley = createTrolleyPanel({ state: local });
  trolley.show(view([]));
  let reads = 0;
  const tools = createTools({ state: local, trolley: { ...trolley, lines(retailer) { reads++; return trolley.lines(retailer); } } });
  local.onTrolley = tools.onTrolley;
  calls.matchList = () => ({ rows: [milk, tea].map((product) => ({ text: product.name, options: [{ product, quantity: 1 }] })) });
  tools.shoppingList();
  page.find('#tools textarea').value = 'Milk\nTea';
  await page.find('#tools form').emit('submit');
  assert.equal(reads, 1);
  const photo = page.find('.picks .thumb');
  await page.find('.picks .step').lastChild.click();
  assert.equal(page.find('.picks .thumb'), photo);
  assert.match(page.find('#tools .wide').textContent, /13.00 extra/);
  trolley.show(view([line(milk, 2)]));
  assert.match(page.find('.picks small').textContent, /2 already in trolley/);
  assert.match(page.find('#tools .wide').textContent, /Add 1 item.*5.00 extra/);
  await page.find('#tools .link').click();
  const before = reads;
  trolley.show(view([]));
  assert.equal(reads, before);
  await page.find('#tools .close').click();
});
