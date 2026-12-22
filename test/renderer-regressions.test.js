import assert from 'node:assert/strict';
import { test } from 'node:test';
import { standardSpecials } from '../src/core/cards.js';
import { createPage, settle } from './dom.js';

const storage = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key),
} });
const calls = {};
const page = createPage(calls);
const { createTrolleyPanel } = await import('../src/renderer/trolley.js');
const { createTools } = await import('../src/renderer/tools.js');
const { createAisle } = await import('../src/renderer/aisle.js');
const retailer = 'newworld';
const state = { retailer, settings: { stores: { newworld: 'selected' } } };
const cheese = { retailer, id: 'c', name: 'Cheese', priceCents: 800, qtyMin: 1, qtyStep: 1, size: '500g' };
const view = (quantity) => ({
  retailer, account: { signedIn: true }, unavailable: [], problems: [],
  lines: quantity ? [{ product: cheese, quantity, totalCents: 800 * quantity }] : [],
  subtotalCents: 800 * quantity,
});

test('a refresh between two increments keeps both edits and follows the account store', async () => {
  const stores = [];
  const trolley = createTrolleyPanel({ state, onStoreChanged: (store) => stores.push(store) });
  trolley.show(view(1));
  const control = trolley.control(cheese);
  const refresh = Promise.withResolvers();
  const writes = [];
  const save = Promise.withResolvers();
  calls.refreshTrolley = () => refresh.promise;
  calls.setQuantity = async (_, product, quantity) => {
    writes.push(quantity);
    await save.promise;
    return view(quantity);
  };
  const reading = trolley.refresh(retailer);
  const first = control.querySelector('.step').lastChild.click();
  refresh.resolve({ ...view(1), account: { signedIn: false }, storeChanged: true });
  await reading;
  assert.deepEqual(stores, [retailer]);
  assert.equal(trolley.account(retailer).signedIn, false);
  const second = control.querySelector('.step').lastChild.click();
  save.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(writes, [2, 3]);
  assert.equal(trolley.quantity(cheese), 3);
  assert.equal(trolley.settled(retailer), true);
});

test('a refresh that finishes after an edit reconciles with the current trolley', async () => {
  const trolley = createTrolleyPanel({ state });
  trolley.show(view(1));
  const refresh = Promise.withResolvers();
  calls.refreshTrolley = () => refresh.promise;
  calls.setQuantity = () => view(2);
  calls.trolley = () => ({ ...view(2), account: { signedIn: false } });
  const reading = trolley.refresh(retailer);
  await trolley.set(cheese, 2);
  refresh.resolve(view(1));
  await reading;
  assert.equal(trolley.quantity(cheese), 2);
  assert.equal(trolley.account(retailer).signedIn, false);
});

for (const limited of [false, true]) {
  test(`an older list preserves a newer draft${limited ? ' and saves unmatched and short items separately' : ''}`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    storage.clear();
    const trolley = createTrolleyPanel({ state });
    trolley.show(view(0));
    const tools = createTools({ state, trolley });
    const saving = Promise.withResolvers();
    calls.setQuantity = () => saving.promise;
    const rows = [{ text: 'cheese', options: [{ product: cheese, quantity: 1 }] }];
    if (limited) rows.push({ text: 'missing', options: [] });
    calls.matchList = () => ({ rows });
    const type = async (value) => {
      const field = page.find('#tools textarea');
      field.value = value;
      await field.emit('input');
    };
    tools.shoppingList();
    await type(rows.map((row) => row.text).join('\n'));
    await page.find('#tools form').emit('submit');
    const adding = page.find('#tools .wide').click();
    await page.find('#tools .close').click();
    tools.shoppingList();
    await type('milk and bread');
    saving.resolve(view(limited ? 0 : 1));
    await adding;
    await page.find('#tools .close').click();
    tools.shoppingList();
    assert.equal(page.find('#tools textarea').value, 'milk and bread');
    const leftovers = limited ? '\nmissing\n1 x Cheese' : '';
    assert.equal(storage.get('shoppingList'), `milk and bread${leftovers}`);
    await type('a newer draft');
    assert.equal(storage.get('shoppingList'), `a newer draft${leftovers}`);
    await page.find('#tools .close').click();
    createTools({ state, trolley }).shoppingList();
    assert.equal(page.find('#tools textarea').value, `a newer draft${leftovers}`);
    await page.find('#tools .close').click();
  });
}

const root = document.createElement('div');
root.id = 'bays';
page.body.append(root);
globalThis.IntersectionObserver = class {
  constructor(cb) { this.cb = cb; }
  disconnect() {}
  unobserve() {}
  observe(target) { this.cb([{ target, isIntersecting: true }]); }
};
globalThis.requestAnimationFrame = (cb) => setImmediate(cb);

async function department(list, go) {
  calls.list = list;
  const trolley = createTrolleyPanel({ state });
  const aisle = createAisle({ state, trolley, go, order: (products) => products, serverSort: () => false, emptyPage: () => null, bayNote: () => [] });
  aisle.show({ bays: [{ title: 'Dairy', query: { department: 'Dairy', specials: true }, open: 'dairy' }] });
  await settle();
}

test('an empty page of member specials leads to the next public special', async () => {
  await department((_, { page }) => standardSpecials(async (n) => ({
    products: n < 4 ? [{ ...cheese, memberOnly: true }] : [{ ...cheese, wasCents: 950 }],
    hasMore: n < 4,
  }), { retailer, page }));
  assert.ok(root.querySelector('.bay .tile'));
  assert.ok(!root.querySelector('.bay').hidden);
});

test('an incomplete bay stops fetching and keeps See all available', async () => {
  const pages = [];
  const opened = [];
  await department((_, { page }) => {
    pages.push(page);
    return { products: [], partial: true, hasMore: true };
  }, (section) => opened.push(section));
  assert.deepEqual(pages, [1, 2, 3]);
  assert.ok(!root.querySelector('.bay').hidden);
  assert.equal(root.querySelector('.bayWaiting'), null);
  await root.querySelector('.seeAll').click();
  assert.deepEqual(opened, ['dairy']);
});

test('Home shows what was there earlier today until the store answers, and nothing older over newer', async (t) => {
  const { createHome } = await import('../src/renderer/home.js');
  const root = document.createElement('div');
  root.id = 'home';
  page.body.append(root);
  t.after(() => root.remove());
  const trolley = createTrolleyPanel({ state });
  trolley.show(view(0));
  const offer = (name) => ({ total: 1, capped: false, top: [{ ...cheese, id: name, name, wasCents: 1600, special: true }], aisles: [] });
  Object.assign(calls, {
    homePersonal: () => ({ session: undefined, usualShop: [], buyAgain: [], runningLow: [], onSpecial: [], picks: [], errors: [] }),
    homeEssentials: () => [], homePairs: () => [], watches: () => ({ watches: [] }), homeFeed: () => ({ groups: [], next: null }),
  });
  const open = () => createHome({ state: { ...state, categories: {} }, trolley, rewards: { summary: () => null } });
  const shows = (name) => root.textContent.includes(name);

  let answer = Promise.withResolvers();
  calls.homeDeals = () => answer.promise;
  calls.homeSeen = () => ({ deals: offer('Earlier cheese'), essentials: null, fresh: null });
  let home = open();
  home.show();
  await settle();
  assert.ok(shows('Earlier cheese'));
  answer.resolve(offer('Fresh cheese'));
  await settle();
  assert.ok(shows('Fresh cheese') && !shows('Earlier cheese'));
  home.hide();

  const slow = Promise.withResolvers();
  calls.homeSeen = () => slow.promise;
  home = open();
  home.show();
  await settle();
  assert.ok(shows('Fresh cheese'));
  slow.resolve({ deals: offer('Earlier cheese'), essentials: null, fresh: null });
  await settle();
  assert.ok(shows('Fresh cheese') && !shows('Earlier cheese'));
  home.hide();

  // A store that is down says so. Earlier prices would look as if they could be bought.
  const late = Promise.withResolvers();
  calls.homeSeen = () => late.promise;
  calls.homeDeals = async () => { throw new Error('New World answered HTTP 503'); };
  home = open();
  home.show();
  await settle();
  late.resolve({ deals: offer('Earlier cheese'), essentials: null, fresh: null });
  await settle();
  assert.ok(!shows('Earlier cheese'));
  home.hide();
  calls.homeSeen = () => ({ deals: null, essentials: null, fresh: null });
});

test('Home clears purchase cards between sessions and ignores replies for a different session', async (t) => {
  const { createHome } = await import('../src/renderer/home.js');
  const root = document.createElement('div');
  root.id = 'home';
  page.body.append(root);
  t.after(() => root.remove());
  const trolley = createTrolleyPanel({ state });
  const account = (session) => trolley.show({ ...view(0), account: { signedIn: !!session, session, name: 'Sam' } });
  const personal = (session) => ({
    session, usualShop: [{ product: cheese, quantity: 1 }], buyAgain: [], runningLow: [], onSpecial: [], picks: [], errors: [],
  });
  let reply = personal(1);
  Object.assign(calls, {
    homePersonal: () => reply,
    homeDeals: () => ({ total: 0, top: [], aisles: [] }),
    homeEssentials: () => [], homePairs: () => [], watches: () => ({ watches: [] }),
    homeFeed: () => ({ groups: [], next: null }),
  });
  account(1);
  const home = createHome({ state: { ...state, categories: {} }, trolley, rewards: { summary: () => null } });
  home.show();
  await settle();
  assert.ok(root.querySelector('.usual'));
  const next = Promise.withResolvers();
  reply = next.promise;
  account(2);
  home.onTrolley();
  assert.equal(root.querySelector('.usual'), null);
  next.resolve(personal(1));
  await settle();
  assert.equal(root.querySelector('.usual'), null);
  home.hide();
  home.show();
  assert.equal(root.querySelector('.usual'), null);
  home.hide();
});

test('hidden Home expires product cards, keeping omitted usuals only for the same shopper', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { createHome } = await import('../src/renderer/home.js');
  const root = document.createElement('div');
  root.id = 'home';
  page.body.append(root);
  t.after(() => root.remove());
  const trolley = createTrolleyPanel({ state });
  let session = 1;
  const signIn = () => trolley.show({ ...view(0), account: { signedIn: true, session } });
  Object.assign(calls, {
    homePersonal: () => ({ session, usualShop: [{ product: cheese, quantity: 1 }], buyAgain: [], runningLow: [], onSpecial: [], picks: [], errors: [] }),
    homeDeals: () => ({ total: 0, top: [], aisles: [] }),
    homeEssentials: () => [], homePairs: () => [], watches: () => ({ watches: [] }),
    homeFeed: () => ({ groups: [], next: null }),
  });
  signIn();
  const home = createHome({ state: { ...state, categories: {} }, trolley, rewards: { summary: () => null } });
  const face = () => root.querySelector('.usual .face');
  home.show();
  await settle();
  await face().click();
  home.hide();
  t.mock.timers.tick(30000);
  home.show();
  assert.equal(face().getAttribute('aria-pressed'), 'false');
  await settle();
  home.hide();
  t.mock.timers.tick(120001);
  home.show();
  assert.equal(face(), null);
  await settle();
  assert.equal(face().getAttribute('aria-pressed'), 'false');
  home.hide();
  session++;
  signIn();
  home.show();
  assert.equal(face(), null);
  await settle();
  assert.equal(face().getAttribute('aria-pressed'), 'true');
  home.hide();
});
