import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createNewWorldAccount, createWoolworthsAccount, normalizeBalance, normalizeCartRewards, normalizeNewWorldCart, normalizeOffers, normalizeWoolworthsCart } from '../src/core/accounts.js';
import { toCsv } from '../src/core/catalogue.js';
import { createClient, HttpError } from '../src/core/http.js';
import { matchScore } from '../src/core/match.js';
import { createNewWorld, normalizeProduct as newWorld } from '../src/core/newworld.js';
import { createService } from '../src/core/service.js';
import { createTrolley } from '../src/core/trolley.js';
import { parseSize, shownUnitPrice, standardUnitPrice } from '../src/core/units.js';
import { normalizeProduct as woolworths, plainText } from '../src/core/woolworths.js';

test('pack sizes and unit prices', () => {
  assert.deepEqual(parseSize('6 x 330ml'), { total: 1980, unit: 'ml', count: 6 });
  assert.deepEqual(parseSize('2L'), { total: 2000, unit: 'ml', count: 1 });
  assert.equal(parseSize('assorted'), null);
  assert.deepEqual(standardUnitPrice(51, '100g'), { cents: 510, per: 'kg' });
  assert.deepEqual(standardUnitPrice(405, '1L'), { cents: 405, per: 'L' });
});

test('packs of 500g or less are priced per 100g', () => {
  const shown = (size, extra = {}) => shownUnitPrice({ size, unitPrice: { cents: 3460, per: 'kg' }, ...extra });
  const small = { cents: 346, per: '100g' };
  const large = { cents: 3460, per: 'kg' };
  for (const size of ['150g', '500g', '0.5kg', '12 x 25g']) assert.deepEqual(shown(size), small, size);
  for (const size of ['501g', '1kg', '4 x 150g', 'ea', '']) assert.deepEqual(shown(size), large, size);
  assert.deepEqual(shown('', { name: 'Anchor Butter 500g' }), small);
  assert.deepEqual(shown('per kg', { perKg: true }), large);
  assert.deepEqual(shownUnitPrice({ size: '330ml', unitPrice: { cents: 500, per: 'L' } }), { cents: 500, per: 'L' });
  assert.equal(shownUnitPrice({ size: '150g', unitPrice: null }), null);
});

test('Woolworths card price', () => {
  const p = woolworths({ sku: 1, name: 'maltesers chocolate', brand: 'maltesers', unit: 'Each', price: { salePrice: 4.49, originalPrice: 7.59, isClubPrice: true, isSpecial: true } });
  assert.equal(p.priceCents, 449);
  assert.equal(p.wasCents, 759);
  assert.equal(p.memberOnly, true);
  assert.equal(p.name, 'Maltesers Chocolate');
});

test('New World single-item promotion replaces the price', () => {
  const p = newWorld({ productId: '1-EA-000', name: 'Rolls', brand: 'Sorbent', singlePrice: { price: 1099 }, promotions: [{ bestPromotion: true, rewardType: 'NEW_PRICE', rewardValue: 839, threshold: 1, limit: 12, cardDependencyFlag: true }] });
  assert.equal(p.priceCents, 839);
  assert.equal(p.wasCents, 1099);
  assert.equal(p.memberOnly, true);
  assert.equal(p.promo, 'limit 12');
});

test('New World multibuy keeps the single price', () => {
  const p = newWorld({ productId: '2-EA-000', name: 'Soft Drink', singlePrice: { price: 499 }, promotions: [{ rewardType: 'NEW_PRICE', rewardValue: 600, threshold: 2, cardDependencyFlag: true }] });
  assert.equal(p.priceCents, 499);
  assert.equal(p.promo, '2 for $6.00');
});

const product = (retailer, id, brand, name, size, priceCents = 100) => ({ retailer, id, brand, name, size, priceCents, perKg: false });

test('matching needs the same brand and size', () => {
  const left = [product('woolworths', 'a', 'Anchor', 'Anchor Milk Standard Blue', '2L')];
  const right = [
    product('newworld', 'b', 'Anchor', 'Anchor Blue Standard Milk', '3l'),
    product('newworld', 'c', 'Pams', 'Pams Blue Standard Milk', '2l'),
    product('newworld', 'd', 'Anchor', 'Anchor Blue Standard Milk', '2l'),
  ];
  assert.deepEqual(right.filter((r) => matchScore(left[0], r) >= 0.5).map((r) => r.id), ['d']);
});

test('CSV export defuses spreadsheet formulas', () => {
  assert.match(toCsv([product('woolworths', 'a', 'X', '=HYPERLINK("x")', '700g', 300)]), /"'=HYPERLINK\(""x""\)"/);
});

test('HTTP client retries server errors and keeps cookies', async () => {
  const seen = [];
  const replies = [new Response('', { status: 503 }), new Response('{"n":1}', { headers: { 'set-cookie': 'a=1; Path=/' } }), new Response('{"n":2}')];
  const client = createClient({ cookies: true, minIntervalMs: 0, fetchImpl: async (_url, options) => (seen.push(options.headers.cookie), replies.shift()) });
  assert.deepEqual(await client.request('https://example.test/'), { n: 1 });
  assert.deepEqual(await client.request('https://example.test/'), { n: 2 });
  assert.deepEqual(seen, [undefined, undefined, 'a=1']);
});

test('New World catalogue splits categories that hit the result cap', async () => {
  const bodies = [];
  const client = {
    async request(url, options) {
      if (url.endsWith('get-current-user')) return { access_token: 't', current_time: '2026-01-01T00:00:00Z', expires_time: '2026-01-01T00:30:00Z' };
      if (url.endsWith('/store')) return { stores: [{ id: 's', banner: 'MNW', region: 'SI', name: 'Test' }] };
      const body = JSON.parse(options.body);
      bodies.push(body);
      const filters = body.algoliaQuery.filters;
      const facets = (name, values) => ({ facets: { [name]: Object.fromEntries(values.map((v) => [v, 1])) } });
      if (!filters.includes('category')) return { totalHits: 1000, algoliaSearchResult: facets('category0SI', ['Pantry']) };
      if (!filters.includes('category1SI')) return { totalHits: 1000, totalPages: 1, products: [{ productId: 'loose-EA' }], algoliaSearchResult: facets('category1SI', ['Rice']) };
      return { totalHits: 1, totalPages: 1, products: [{ productId: 'rice-EA' }] };
    },
  };
  const adapter = createNewWorld({ client });
  adapter.setStore('s');
  const { products, warnings } = await adapter.catalogue();
  assert.deepEqual(products.map((p) => p.id).sort(), ['loose-EA', 'rice-EA']);
  assert.deepEqual(warnings, []);
  assert.ok(bodies.every((b) => b.sortOrder === 'SI_POPULARITY_ASC'));
});

test('New World detail copes with the promotion object that endpoint returns', async () => {
  const client = {
    async request(url) {
      if (url.endsWith('get-current-user')) return { access_token: 't' };
      if (url.endsWith('/store')) return { stores: [{ id: 's', banner: 'MNW', region: 'NI', name: 'Test' }] };
      return { productId: '3-EA-000', name: 'Rolls', sku: '9415077379187', price: 1099, promotions: { limit: [12] } };
    },
  };
  const adapter = createNewWorld({ client });
  adapter.setStore('s');
  assert.equal((await adapter.detail('3-EA-000')).barcode, '9415077379187');
});

test('other-store lookup offers a similar product when sizes cannot be read', async () => {
  const wanted = product('newworld', 'n', 'Sorbent', 'Sorbent Silky White Toilet Rolls', '8 x 270 sheets');
  const offered = product('woolworths', 'w', 'Sorbent', 'Sorbent Toilet Paper Silky White', '8pack');
  const fake = (products) => ({ setStore() {}, list: async () => ({ products }) });
  const service = await createService('/nonexistent-gcc-test', { adapters: { woolworths: fake([offered]), newworld: fake([]) } });
  const found = await service.counterpart(wanted, null);
  assert.deepEqual(found.map((f) => [f.product.id, f.sameBarcode]), [['w', false]]);
});

test('writes are never repeated after a server error', async () => {
  let calls = 0;
  const client = createClient({ minIntervalMs: 0, fetchImpl: async () => (calls++, new Response('', { status: 500 })) });
  await assert.rejects(client.request('https://example.test/', { method: 'POST', idempotent: false }), /HTTP 500/);
  assert.equal(calls, 1);
});

test('store trolleys are read into one shape', () => {
  const nw = normalizeNewWorldCart({ products: [{ productId: '5-KGM-000', quantity: 500, price: 190, name: 'Bananas', sale_type: 'WEIGHT' }], subtotal: 190, store: { storeId: 's', storeName: 'New World Test' } });
  assert.deepEqual([nw.lines[0].quantity, nw.lines[0].priceCents, nw.store.id], [0.5, 380, 's']);
  const ww = normalizeWoolworthsCart({ lineItems: [{ productVariantSku: '133211-KG', quantity: 1.5, lineTotal: { afterDiscountAsCents: 599 }, unitPrice: { afterDiscountAsCents: 399 }, product: { name: 'Bananas' } }], pricing: { productSubtotal: { afterDiscountAsCents: 599 } } });
  assert.deepEqual([ww.lines[0].id, ww.lines[0].perKg, ww.subtotalCents], ['133211', true, 599]);
});

test('account requests send the quantities each store expects', async () => {
  const sent = [];
  const nw = createNewWorldAccount({ client: { request: async (url, options) => (url.endsWith('get-current-user') ? { access_token: 'a.b.c' } : (sent.push(JSON.parse(options.body)), { products: [] })) } });
  await nw.setQuantity({ id: '5-KGM-000', perKg: true }, 0.5);
  assert.deepEqual(sent.at(-1), { products: [{ productId: '5-KGM-000', quantity: 500, sale_type: 'WEIGHT' }] });
  const ww = createWoolworthsAccount({ client: { request: async (_url, options) => (sent.push(JSON.parse(options.body)), { data: { setCartLineItemQuantity: {} } }) } });
  await ww.setQuantity({ id: '282819', perKg: false }, 2);
  assert.deepEqual(sent.at(-1).variables.input, { cartLineItemQuantityUpdates: [{ variantKey: '282819-EA', quantity: 2 }] });
});

test('Woolworths sign-in state comes from the profile page', async () => {
  const signedOut = createWoolworthsAccount({ client: { request: async () => Promise.reject(new HttpError('no', 401)) } });
  assert.equal((await signedOut.status()).signedIn, false);
});

function fakeAccount() {
  const lines = new Map();
  const account = {
    signedIn: false,
    fail: false,
    lines,
    status: async () => ({ signedIn: account.signedIn, name: 'Sam' }),
    cart: async () => ({ lines: [...lines.values()], subtotalCents: [...lines.values()].reduce((s, l) => s + l.totalCents, 0), savingsCents: 0, store: null, unavailable: [], problems: [] }),
    setQuantity: async (p, quantity) => {
      if (account.fail) throw new Error('sold out');
      if (quantity) lines.set(p.id, { id: p.id, perKg: false, quantity, totalCents: quantity * p.priceCents, priceCents: p.priceCents, name: p.name, image: 'x' });
      else lines.delete(p.id);
      return account.cart();
    },
  };
  return account;
}

const item = (id, priceCents) => ({ retailer: 'woolworths', id, name: id, priceCents, perKg: false, qtyMin: 1, qtyStep: 1 });

async function freshTrolley(account) {
  const file = path.join(await mkdtemp(path.join(tmpdir(), 'gcc-test-')), 'trolley.json');
  const accounts = { woolworths: account, newworld: fakeAccount() };
  const adapters = { woolworths: { lookup: async () => [] }, newworld: { lookup: async () => [] } };
  return { file, make: () => createTrolley(file, { accounts, adapters }) };
}

test('signed-out trolley is saved, and moves into the account on sign-in without doubling', async () => {
  const account = fakeAccount();
  const { make } = await freshTrolley(account);
  let trolley = await make();
  await trolley.set('woolworths', item('milk', 500), 2);
  await trolley.set('woolworths', item('bread', 400), 1);
  trolley = await make(); // restart
  assert.equal((await trolley.view('woolworths')).subtotalCents, 1400);
  assert.deepEqual(trolley.added('woolworths').map((entry) => entry.product.id).sort(), ['bread', 'milk']);

  await account.setQuantity(item('milk', 500), 3); // already in the account
  account.signedIn = true;
  const view = await trolley.refresh('woolworths');
  assert.deepEqual(view.lines.map((l) => [l.product.id, l.quantity]), [['milk', 3], ['bread', 1]]);
  assert.match(view.notice, /2 items are now in your account/);
  account.signedIn = false;
  assert.equal((await trolley.refresh('woolworths')).lines.length, 0);
});

test('items the account refuses stay on this computer', async () => {
  const account = fakeAccount();
  const { make } = await freshTrolley(account);
  const trolley = await make();
  await trolley.set('woolworths', item('eggs', 900), 1);
  Object.assign(account, { signedIn: true, fail: true });
  assert.match((await trolley.refresh('woolworths')).notice, /eggs \(sold out\)/);
  await assert.rejects(trolley.set('woolworths', item('milk', 500), 1), /sold out/);
  account.signedIn = false;
  assert.deepEqual((await trolley.refresh('woolworths')).lines.map((l) => l.product.id), ['eggs']);
});

test('quick repeated changes are applied in order', async () => {
  const account = fakeAccount();
  account.signedIn = true;
  const { make } = await freshTrolley(account);
  const trolley = await make();
  await trolley.refresh('woolworths');
  const views = await Promise.all([1, 2, 3].map((q) => trolley.set('woolworths', item('milk', 500), q)));
  assert.equal(views.at(-1).lines[0].quantity, 3);
});

test('a trolley with no store is given one before items are moved in', async () => {
  const account = fakeAccount();
  const add = account.setQuantity;
  let store = null;
  const cart = account.cart;
  account.cart = async () => ({ ...(await cart()), store });
  account.setStore = async (id) => (store = { id, name: 'Test' });
  account.setQuantity = async (...args) => {
    if (!store) throw new Error('no store');
    await add(...args);
    return account.cart();
  };
  const file = path.join(await mkdtemp(path.join(tmpdir(), 'gcc-test-')), 'trolley.json');
  const trolley = await createTrolley(file, { accounts: { newworld: account }, adapters: { newworld: { lookup: async () => [] } }, storeFor: () => 'chosen' });
  await trolley.set('newworld', { ...item('milk', 500), retailer: 'newworld' }, 1);
  account.signedIn = true;
  const view = await trolley.refresh('newworld');
  assert.deepEqual([view.lines.length, view.store.id], [1, 'chosen']);
});

test('Woolworths product text is cleaned up', () => {
  assert.equal(plainText('Wattie&#39;s&nbsp;meal<br><br>Wattie&#39;s meal \n\nSkim <b>Milk</b>, &lt;1g &amp; more'), "Wattie's meal\n\nSkim Milk, <1g & more");
});

test('Everyday Rewards figures are read into one shape', () => {
  const balance = normalizeBalance({ displayBalance: { pointsAsVoucherDollars: 15, pointsPerReward: 2000, pointsUntilNextReward: 750 }, redeemableBalance: { isPointsRedeemable: true, redeemablePointsAsVoucherDollars: 15 } });
  assert.deepEqual([balance.dollars, balance.readyDollars, balance.points, balance.toGo], [15, 15, 1250, 750]);
  assert.equal(normalizeBalance(null), null);
  const offers = normalizeOffers([
    { id: 'on', heading: 'Triple points', status: 'ACTIVATED' },
    { id: 'off', heading: 'Wattie&#39;s bonus', status: 'NotActivated', description: { listShortDescription: 'On <b>beans</b>' } },
    { id: 'done', heading: 'Old', offerStatus: 'EXPIRED' },
  ]);
  assert.deepEqual(offers.map((o) => [o.id, o.boosted, o.title]), [['off', false, "Wattie's bonus"], ['on', true, 'Triple points']]);
  assert.equal(offers[0].detail, 'On beans');
  const cart = normalizeCartRewards({ rewardsEstimated: { totalPoints: 24 }, rewardsEligibility: null, checkout: { loyaltySpendAsCents: 0 } });
  assert.deepEqual([cart.points, cart.eligible, cart.maxCents], [24, false, 0]);
});

test('Rewards are only spent when asked for and allowed', async () => {
  const sent = [];
  let eligible = false;
  const account = Object.assign(fakeAccount(), {
    signedIn: true,
    balance: async () => { throw new Error('balance down'); },
    offers: async () => [],
    cartRewards: async () => ({ eligible, maxCents: 1500, spendingCents: sent.at(-1) ?? 0 }),
    useRewards: async (cents) => sent.push(cents),
    boost: async (ids) => ids.map((id) => ({ id, success: id !== 'bad' })),
  });
  const directory = await mkdtemp(path.join(tmpdir(), 'gcc-test-'));
  const fake = { setStore() {}, lookup: async () => [] };
  const service = await createService(directory, { adapters: { woolworths: fake, newworld: fake }, accounts: { woolworths: account, newworld: fakeAccount() } });
  assert.deepEqual(await service.rewards(), { signedIn: false });
  await service.refreshTrolley('woolworths');
  const view = await service.rewards();
  assert.deepEqual([view.offers, view.balance, view.errors], [[], null, ['Balance: balance down']]);
  await assert.rejects(service.useRewards(true), /cannot be used/);
  assert.deepEqual(sent, []);
  eligible = true;
  await service.useRewards(true);
  await service.useRewards(false);
  assert.deepEqual(sent, [1500, 0]);
  const boosted = await service.boostOffers(['good', 'bad']);
  assert.deepEqual([boosted.boosted, boosted.failed], [1, 1]);
});

test('sign-in compares loose items in the same unit before replacing an account quantity', async () => {
  const account = fakeAccount();
  const { make } = await freshTrolley(account);
  const trolley = await make();
  const apple = { ...item('apple', 100), each: { grams: 200, min: 0.2, step: 0.1, size: 'kg' } };
  await trolley.set('woolworths', apple, 3);
  account.lines.set('apple', { id: 'apple', perKg: true, quantity: 1, totalCents: 500, priceCents: 500, image: 'x' });
  account.signedIn = true;
  const view = await trolley.refresh('woolworths');
  assert.equal(view.lines[0].quantity, 1);
  assert.equal(view.lines[0].product.perKg, true);
  assert.equal((await trolley.signedOut('woolworths')).lines.length, 0);
});

test('a partial account transfer keeps the full local target across a restart', async () => {
  const account = fakeAccount();
  const { make } = await freshTrolley(account);
  const trolley = await make();
  await trolley.set('woolworths', item('milk', 400), 3);
  const add = account.setQuantity;
  account.setQuantity = (product) => add(product, 1);
  account.signedIn = true;
  const partial = await trolley.refresh('woolworths');
  assert.match(partial.notice, /full quantity not confirmed/);
  assert.equal(partial.lines[0].quantity, 1);
  const reopened = await make();
  assert.equal((await reopened.view('woolworths')).lines[0].quantity, 3);
  account.setQuantity = add;
  assert.equal((await reopened.refresh('woolworths')).lines[0].quantity, 3);
  assert.equal((await reopened.signedOut('woolworths')).lines.length, 0);
});

test('price lookups are shared and an older price cannot replace a forced refresh', async () => {
  const { file } = await freshTrolley(fakeAccount());
  const slow = Promise.withResolvers();
  let calls = 0;
  const adapter = { lookup: async () => ++calls === 1 ? slow.promise : [item('tea', 290)] };
  const trolley = await createTrolley(file, { accounts: {}, adapters: { woolworths: adapter } });
  await trolley.set('woolworths', item('tea', 400), 2);
  const first = trolley.refreshPrices('woolworths');
  const duplicate = trolley.refreshPrices('woolworths');
  assert.equal(calls, 1);
  const latest = await trolley.refreshPrices('woolworths', { force: true });
  assert.equal(latest.subtotalCents, 580);
  slow.resolve([item('tea', 500)]);
  await Promise.all([first, duplicate]);
  assert.equal((await trolley.refreshPrices('woolworths')).subtotalCents, 580);
  assert.equal(calls, 2);
});

test('a confirmed account removal cancels a pending transfer for that item', async () => {
  const account = fakeAccount();
  const { make } = await freshTrolley(account);
  const trolley = await make();
  const milk = item('milk', 400);
  await trolley.set('woolworths', milk, 3);
  const add = account.setQuantity;
  account.setQuantity = (product, quantity) => add(product, Math.min(quantity, 1));
  account.signedIn = true;
  await trolley.refresh('woolworths');
  await trolley.set('woolworths', milk, 0);
  assert.deepEqual((await trolley.refresh('woolworths')).lines, []);
});
