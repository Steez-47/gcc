// The shopping list: kept for every store, looked up properly, and priced at all of them.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickLike, priceList, sizesDiffer } from '../src/core/listprices.js';
import { parseLine, rankChoices } from '../src/core/shoppinglist.js';
import { createPage, settle } from './dom.js';

const calls = {};
const page = createPage(calls);
const storage = new Map();
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) }, configurable: true });
const { createTrolleyPanel } = await import('../src/renderer/trolley.js');
const { createTools } = await import('../src/renderer/tools.js');

const product = (retailer, id, name, cents, size = '2L', more = {}) => ({ retailer, id, name, size, priceCents: cents, qtyMin: 1, qtyStep: 1, inStock: true, ...more });
const view = (retailer, lines = []) => ({ retailer, lines, account: { signedIn: false }, unavailable: [], subtotalCents: 0 });

function shop(retailer = 'newworld') {
  const state = { retailer, settings: { stores: { newworld: 'a', woolworths: '9' }, storePicked: { newworld: true, woolworths: true } } };
  const trolley = createTrolleyPanel({ state });
  calls.trolley = (store) => view(store);
  trolley.show(view(retailer));
  const went = [];
  const tools = createTools({
    state,
    trolley,
    storeNote: () => null,
    async shopAt(store) {
      went.push(store);
      state.retailer = store;
      trolley.show(view(store));
    },
  });
  return { state, trolley, tools, went };
}
const box = () => page.find('#tools textarea');
const press = (label) => page.findAll('#tools button').find((button) => button.textContent.startsWith(label)).click();
const type = async (text) => {
  box().value = text;
  await box().emit('input');
};

// ---------------------------------------------------------------- what is meant

const item = (id, name) => product('newworld', id, name, 500, '4pk');

test('toilet paper finds toilet tissue, not paper towels', () => {
  const results = [item('t1', 'Paseo Toilet Tissue'), item('t2', 'Purex Toilet Tissue'), item('t3', 'Sorbent Toilet Tissue'), item('t4', 'Quilton Toilet Tissue'), item('t5', 'Cottonsoft Toilet Tissue'), item('towel', 'Handee Paper Towels')];
  assert.match(rankChoices({ query: 'toilet paper' }, results)[0].product.name, /Toilet Tissue/);
  // Where the last word does turn up near the top, it is still the thing itself.
  const sauces = [item('s1', 'Soy Sauce'), item('s2', 'Soy Milk'), item('s3', 'Soy Beans')];
  assert.equal(rankChoices({ query: 'soy milk' }, sauces)[0].product.id, 's2');
});

test('a list copied out of GCC can be pasted back in', () => {
  assert.equal(parseLine('☐ 2 × Bread 700g').quantity, 2);
  assert.equal(parseLine('☑ eggs').query, 'eggs');
});

// ---------------------------------------------------------------- one list, kept

test('the list stays for next time and for the other store', async () => {
  storage.clear();
  shop('newworld').tools.shoppingList();
  await type('milk\nbread');
  await page.find('#tools .close').click();
  shop('woolworths').tools.shoppingList();
  assert.equal(box().value, 'milk\nbread');
  await type('');
  assert.equal(storage.has('shoppingList'), false);
  await page.find('#tools .close').click();
});

test('lists kept for each store before 3.2 become the one list', () => {
  storage.clear();
  storage.set('unmatched:newworld', 'saffron\nmilk');
  storage.set('unmatched:woolworths', 'milk\ncapers');
  shop().tools.shoppingList();
  assert.deepEqual(box().value.split('\n').sort(), ['capers', 'milk', 'saffron']);
  assert.ok(storage.has('shoppingList') && ![...storage.keys()].some((key) => key.startsWith('unmatched')));
});

test('what was left unticked stays on the list, apart from a recipe’s staples', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  storage.clear();
  const { tools } = shop();
  const [milk, tea, salt] = ['Milk', 'Tea', 'Salt'].map((name) => product('newworld', name, name, 400));
  calls.matchList = () => ({ rows: [{ text: 'milk', options: [{ product: milk, quantity: 1 }] }, { text: 'tea', options: [{ product: tea, quantity: 1 }] }, { text: 'salt', staple: true, options: [{ product: salt, quantity: 1 }] }] });
  calls.setQuantity = (retailer, bought, quantity) => ({ ...view(retailer), lines: [{ product: bought, quantity, totalCents: 400 }] });
  tools.shoppingList();
  await type('milk\ntea\nsalt');
  await page.find('#tools form').emit('submit');
  assert.match(page.find('#tools select').textContent, /Milk · 2L · \$4\.00/);
  const teaTick = page.findAll('.picks input')[1];
  teaTick.checked = false;
  await teaTick.emit('change');
  await page.find('#tools .wide').click();
  assert.equal(storage.get('shoppingList'), 'tea');
  assert.match(page.find('#toast').textContent, /Added 1 item\. Kept 1 on your shopping list/);
});

test('a store that is down keeps the list and offers the other store', async () => {
  storage.clear();
  const { tools, went } = shop('woolworths');
  const milk = product('newworld', 'milk', 'Milk', 400);
  calls.matchList = (retailer) => {
    if (retailer === 'woolworths') throw new Error('www.woolworths.co.nz answered HTTP 503');
    return { rows: [{ text: 'milk', options: [{ product: milk, quantity: 1 }] }] };
  };
  tools.shoppingList();
  await type('milk');
  await page.find('#tools form').emit('submit');
  const said = page.find('.listFound').textContent;
  assert.match(said, /Your list is saved/);
  assert.doesNotMatch(said, /HTTP|503/);
  await press('Find these at New World');
  await settle();
  assert.deepEqual(went, ['newworld']);
  assert.match(page.find('.picks').textContent, /Milk/);
  assert.equal(storage.get('shoppingList'), 'milk');
  await page.find('#tools .close').click();
});

// ---------------------------------------------------------------- at every store

const pick = (retailer, cents, size = '2L', quantity = 1) => ({ product: product(retailer, `${retailer}${cents}`, 'Milk', cents, size), quantity });

test('only what every store has is compared, and everything found is totalled', () => {
  const lines = [
    { wanted: true, picks: { newworld: pick('newworld', 400), woolworths: pick('woolworths', 450) } },
    { wanted: true, picks: { newworld: pick('newworld', 900) } },
    { wanted: false, picks: { newworld: pick('newworld', 100), woolworths: pick('woolworths', 5000) } },
  ];
  const { wanted, totals, shared, ranked } = priceList(lines, ['newworld', 'woolworths']);
  assert.equal(wanted, 2);
  assert.deepEqual(totals, { newworld: { found: 2, cents: 1300 }, woolworths: { found: 1, cents: 450 } });
  assert.equal(shared, 1);
  assert.deepEqual(ranked, [{ store: 'newworld', cents: 400 }, { store: 'woolworths', cents: 450 }]);
});

test('clearance does not shrink the comparison between two supermarkets', () => {
  const picks = (...stores) => Object.fromEntries(stores.map((store) => [store, pick(store, 400)]));
  const lines = [{ wanted: true, picks: picks('newworld', 'woolworths', 'clearance') }, { wanted: true, picks: picks('newworld', 'woolworths') }];
  assert.equal(priceList(lines, ['newworld', 'woolworths', 'clearance']).shared, 2);
  // With one supermarket down, it is what there is to compare with.
  const two = priceList(lines, ['newworld', 'clearance']);
  assert.equal(two.shared, 1);
  assert.deepEqual(two.ranked.map(({ store }) => store).sort(), ['clearance', 'newworld']);
});

test('like is set against like, and different amounts are pointed out', () => {
  const two = pick('newworld', 400);
  const options = [pick('woolworths', 600, '3L'), pick('woolworths', 420)];
  assert.equal(pickLike(two, options), 1);
  assert.equal(pickLike(two, [{ ...options[0], usual: true }, options[1]]), 0);
  assert.equal(pickLike(two, [pick('woolworths', 600, '3L')]), 0);
  assert.equal(sizesDiffer(two, options[0]), true);
  assert.equal(sizesDiffer(two, pick('woolworths', 250, '1L', 2)), false);
  assert.equal(sizesDiffer(two, pick('woolworths', 250, 'each')), false);
  const { uneven } = priceList([{ wanted: true, picks: { newworld: two, woolworths: options[0] } }], ['newworld', 'woolworths']);
  assert.equal(uneven.length, 1);
});

test('one list is priced at both stores and carried on to the cheaper one', async () => {
  storage.clear();
  const { tools, went } = shop();
  const found = {
    newworld: [[product('newworld', 'n1', 'Pams Milk', 471)], [product('newworld', 'n2', 'Bread', 400, '700g')]],
    woolworths: [[product('woolworths', 'w1', 'Big Milk', 640, '3L'), product('woolworths', 'w2', 'Milk', 450)], []],
  };
  calls.matchList = (retailer) => ({ rows: ['milk', 'bread'].map((text, index) => ({ text, options: found[retailer][index].map((bought) => ({ product: bought, quantity: 1 })) })), remaining: [] });
  tools.shoppingList();
  await type('milk\nbread');
  await press('Price at every store');
  await settle();
  assert.match(page.find('.listVerdict').textContent, /Woolworths is \$0\.21 cheaper.*For the 1 item both have/);
  const [here, there] = page.findAll('.listStore').map((card) => card.textContent);
  assert.match(here, /New World\$8\.712 of 2 found/);
  assert.match(there, /Woolworths\$4\.501 of 2 found/);

  // Another choice changes the answer.
  const select = page.findAll('.everywhere select')[1];
  assert.equal(select.selectedIndex, 1);
  select.selectedIndex = 0;
  await select.emit('change');
  assert.match(page.find('.listVerdict').textContent, /New World is \$1\.69 cheaper.*different amounts/);
  assert.equal(page.find('.everywhere .uneven').hidden, false);

  await press('Shop at Woolworths');
  await settle();
  assert.deepEqual(went, ['woolworths']);
  // What was chosen is what is offered to add.
  assert.equal(page.find('.picks select').selectedIndex, 0);
  assert.match(page.find('.picks select').firstChild.textContent, /Big Milk/);
  assert.match(page.find('.picks').textContent, /breadNothing found/);
  await page.find('#tools .close').click();
});

test('pricing everywhere still answers for the store that works', async () => {
  storage.clear();
  const { tools } = shop();
  let down = true;
  calls.matchList = (retailer) => {
    if (retailer === 'woolworths' && down) throw new Error('www.woolworths.co.nz answered HTTP 503');
    return { rows: [{ text: 'milk', options: [{ product: product(retailer, 'm', 'Milk', retailer === 'newworld' ? 400 : 390), quantity: 1 }] }], remaining: [] };
  };
  tools.shoppingList();
  await type('milk');
  await press('Price at every store');
  await settle();
  assert.match(page.find('.listVerdict').textContent, /Only New World answered/);
  const card = page.findAll('.listStore')[1];
  assert.doesNotMatch(card.textContent, /503/);
  down = false;
  await card.querySelector('button').click();
  await settle();
  assert.match(page.find('.listVerdict').textContent, /Woolworths is \$0\.10 cheaper/);
  await page.find('#tools .close').click();
});

// ---------------------------------------------------------------- on paper

test('the trolley can be printed, one sheet at a time, and says why when it cannot', async () => {
  const { trolley, tools } = shop();
  const milk = product('newworld', 'milk', 'Milk', 400, '2L', { category: 'Fridge' });
  trolley.show({ ...view('newworld'), lines: [{ product: milk, quantity: 2, totalCents: 800 }], subtotalCents: 800 });
  const printing = Promise.withResolvers();
  let sheets = '';
  calls.printPage = () => {
    sheets = page.find('#paper').textContent;
    return printing.promise;
  };
  calls.savePdf = () => assert.fail('the sheet is already in use');
  tools.take();
  const [print, , save] = page.findAll('.takeActions button');
  const done = print.click();
  await save.click();
  assert.match(sheets, /New World.*1 item · about \$8\.00.*2 × Milk 2L\$8\.00/);
  printing.reject(new Error('No printer was found. You can save the list as a PDF instead.'));
  await done;
  assert.match(page.find('#toast').textContent, /No printer was found/);
  assert.equal(page.find('#paper').textContent, '');
  calls.savePdf = () => 'Saved to list.pdf';
  await save.click();
  assert.match(page.find('#toast').textContent, /Saved to list\.pdf/);
  await page.find('#tools .close').click();
});
