// What GCC keeps on disk so that it opens onto something, and when it must not be believed.

import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { normalizeProduct as crackerjackProduct } from '../src/core/crackerjack.js';
import { createHomeData } from '../src/core/home.js';
import { createLastSeen, SHAPE } from '../src/core/lastseen.js';
import { createNewWorld, DEFAULT_STORE, normalizeProduct as newWorldProduct } from '../src/core/newworld.js';
import { normalizeProduct as reducedProduct } from '../src/core/reducedtoclear.js';
import { createService } from '../src/core/service.js';
import { normalizeProduct as woolworthsProduct, normalizeSummary } from '../src/core/woolworths.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const folder = () => mkdtemp(path.join(tmpdir(), 'gcc-seen-'));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Quietens the warnings a test means to cause, and hands them over. */
const quiet = (t) => t.mock.method(console, 'warn', () => {}).mock;

test('an answer is there after a restart, for the same question only', async () => {
  const directory = path.join(await folder(), 'last-seen');
  const before = createLastSeen(directory, { now: () => 1000 });
  assert.equal(await before.read('newworld-specials', 'a'), null);
  before.save('newworld-specials', 'a', { total: 1 });
  before.save('newworld-specials', 'a', { total: 2 });
  await before.flush();
  assert.deepEqual(await readdir(directory), ['newworld-specials.json']);

  const after = createLastSeen(directory, { now: () => 5000 });
  assert.deepEqual(await after.read('newworld-specials', 'a'), { at: 1000, value: { total: 2 } });
  assert.equal(await after.read('newworld-specials', 'b'), null);
  assert.equal(await after.read('newworld-popular', 'a'), null);
});

test('a damaged file, another shape or a time still to come is passed over', async (t) => {
  const warnings = quiet(t);
  const directory = await folder();
  const lastSeen = createLastSeen(directory, { now: () => 5000 });
  const put = (text) => writeFile(path.join(directory, 'x.json'), text);
  const good = { shape: SHAPE, key: '', at: 4000, value: ['milk'] };
  await put(JSON.stringify(good));
  assert.deepEqual(await lastSeen.read('x'), { at: 4000, value: ['milk'] });
  for (const bad of [{ shape: SHAPE + 1 }, { at: 5001 }, { at: undefined }, { value: null }]) {
    await put(JSON.stringify({ ...good, ...bad }));
    assert.equal(await lastSeen.read('x'), null, JSON.stringify(bad));
  }
  assert.equal(warnings.callCount(), 0);
  for (const broken of ['', '{"shape":1,"key":"","at":40', 'null']) {
    await put(broken);
    assert.equal(await lastSeen.read('x'), null, broken);
  }
  assert.equal(warnings.callCount(), 3);
});

test('having nowhere to write is not the shopper’s problem', async (t) => {
  const warnings = quiet(t);
  const file = path.join(await folder(), 'in-the-way');
  await writeFile(file, '');
  const lastSeen = createLastSeen(file);
  lastSeen.save('x', '', ['milk']);
  await lastSeen.flush();
  assert.equal(await lastSeen.read('x'), null);
  assert.ok(warnings.callCount() >= 1);
});

test('a list that hardly changes is read again a day later, for next time', async () => {
  let clock = 10 * DAY;
  let asked = 0;
  const lastSeen = createLastSeen(await folder(), { now: () => clock, refreshAfterMs: 5 });
  const stores = (options) => lastSeen.lasting('stores', '', async () => [`answer ${++asked}`], options);
  assert.deepEqual(await stores(), ['answer 1']);
  await lastSeen.flush();

  clock += DAY - 1;
  assert.deepEqual(await stores(), ['answer 1']);
  await wait(20);
  assert.equal(asked, 1, 'today’s is good enough');

  clock += 1;
  assert.deepEqual(await stores(), ['answer 1'], 'no waiting for the shop');
  await wait(20);
  await lastSeen.flush();
  assert.equal(asked, 2);
  assert.deepEqual(await stores(), ['answer 2']);

  assert.deepEqual(await stores({ usable: () => false }), ['answer 3'], 'one that will not do is not used');
  await lastSeen.flush();
  clock += 7 * DAY;
  assert.deepEqual(await stores(), ['answer 4'], 'nor is one from last week');
});

test('an empty list, a failure or an answer to an old question is never kept', async () => {
  const lastSeen = createLastSeen(await folder());
  assert.deepEqual(await lastSeen.lasting('stores', '', async () => []), []);
  await assert.rejects(lastSeen.lasting('stores', '', async () => { throw new Error('offline'); }), /offline/);
  assert.deepEqual(await lastSeen.lasting('stores', '', async () => ['other'], { still: () => false }), ['other']);
  await lastSeen.flush();
  assert.equal(await lastSeen.read('stores'), null);
});

test('a New World store that opened since the list was kept is not swapped for the default', async () => {
  const store = (id) => ({ id, name: `New World ${id}`, address: '1 Road', region: 'NI', banner: 'MNW', openingHours: ['kept by nobody'] });
  let open = [store(DEFAULT_STORE)];
  let listed = 0;
  const searched = [];
  const client = {
    async request(url, { body } = {}) {
      if (url.endsWith('/get-current-user')) return { access_token: 't', expires_time: '2030-01-01T01:00:00Z', current_time: '2030-01-01T00:00:00Z' };
      if (url.endsWith('/store')) return listed++, { stores: open };
      searched.push(JSON.stringify(body));
      return { products: [], totalHits: 0, totalPages: 0 };
    },
  };
  const directory = await folder();
  const opened = () => {
    const lastSeen = createLastSeen(directory);
    return { lastSeen, adapter: createNewWorld({ client, lastSeen }) };
  };
  const first = opened();
  await first.adapter.list({ query: 'milk' });
  await first.lastSeen.flush();
  assert.equal(listed, 1);
  assert.ok(!(await readFile(path.join(directory, 'newworld-stores.json'), 'utf8')).includes('nobody'), 'only what GCC uses is kept');

  await opened().adapter.list({ query: 'milk' });
  assert.equal(listed, 1, 'the next launch does not ask');

  open = [store(DEFAULT_STORE), store('brand-new')];
  const { adapter } = opened();
  await adapter.stores(); // the kept list, read before the choice is made
  adapter.setStore('brand-new');
  await adapter.list({ query: 'milk' });
  assert.equal(listed, 2);
  assert.match(searched.at(-1), /brand-new/);
  assert.equal((await adapter.stores()).length, 2);
});

const goods = (name, count = 12) => Array.from({ length: count }, (_, id) => ({ id: `${name}-${id}`, name: `${name} ${id}`, priceCents: 300, wasCents: 400, special: true }));

/** A home page that has been closed and opened again, at a shop that counts its questions. */
async function homes() {
  const directory = await folder();
  const shop = { asked: 0, says: 'Milk', notice: null, store: 'one', clock: new Date(2026, 5, 10, 12).getTime() };
  const adapter = {
    async list({ specials, page }) {
      shop.asked++;
      await shop.hold;
      return { products: page > 1 ? [] : goods(`${shop.says} ${specials ? 'special' : 'best'}`), total: 12, notice: shop.notice };
    },
  };
  const open = () => {
    const lastSeen = createLastSeen(directory, { now: () => shop.clock });
    const home = createHomeData({
      adapters: { newworld: adapter },
      accounts: { newworld: { summary: async () => null } },
      trolley: { status: () => ({}), view: async () => ({ lines: [] }), added: () => [] },
      storeOf: () => shop.store,
      lastSeen,
    });
    return { home, flush: lastSeen.flush };
  };
  return { shop, open };
}

test('Home opens onto what was there earlier the same day, and only then', async (t) => {
  const { shop, open } = await homes();
  t.mock.timers.enable({ apis: ['Date'], now: shop.clock });
  const at = (clock) => t.mock.timers.setTime((shop.clock = clock));
  const morning = open();
  assert.deepEqual(await morning.home.seen('newworld'), { deals: null, essentials: null, fresh: null });
  const deals = await morning.home.deals('newworld');
  await morning.flush();
  const asked = shop.asked;

  at(shop.clock + 10 * 60000);
  const again = open();
  assert.deepEqual((await again.home.seen('newworld')).deals, deals);
  assert.deepEqual(await again.home.deals('newworld'), deals);
  assert.equal(shop.asked, asked, 'closing GCC for ten minutes costs no questions');

  at(shop.clock + 2 * HOUR);
  shop.says = 'Bread';
  const later = open();
  assert.deepEqual((await later.home.seen('newworld')).deals, deals, 'something to look at');
  assert.match((await later.home.deals('newworld')).top[0].name, /^Bread/, 'while today’s are asked for');
  await later.flush();

  at(new Date(2026, 5, 11, 0, 5).getTime());
  assert.equal((await open().home.seen('newworld')).deals, null, 'prices change overnight');
});

test('Home keeps nothing half-read, or read for a store that was changed meanwhile', async () => {
  const { shop, open } = await homes();
  shop.clock = Date.now();
  shop.notice = 'One of the shops is not answering';
  const partial = open();
  await partial.home.deals('newworld');
  await partial.flush();
  assert.equal((await open().home.seen('newworld')).deals, null);

  shop.notice = null;
  const answer = Promise.withResolvers();
  shop.hold = answer.promise;
  const moved = open();
  const asked = shop.asked;
  const reading = moved.home.deals('newworld');
  while (shop.asked === asked) await wait(1);
  shop.store = 'two';
  answer.resolve();
  await reading;
  await moved.flush();
  assert.equal((await open().home.seen('newworld')).deals, null);
  shop.store = 'one';
  assert.equal((await open().home.seen('newworld')).deals, null);
});

test('the service warms up the shop last used, and nothing from an account is kept', async () => {
  const directory = await folder();
  await writeFile(path.join(directory, 'settings.json'), JSON.stringify({ retailer: 'newworld', stores: { newworld: 'one', woolworths: null } }));
  const asked = { newworld: 0, woolworths: 0 };
  const adapter = (retailer) => ({ setStore() {}, stores: async () => [], categories: async () => [], list: async () => (asked[retailer]++, { products: goods('Milk'), total: 12 }) });
  const summary = { signedIn: true, name: 'Marama Shopper', email: 'marama@example.com', card: '9400123456789' };
  const account = { summary: async () => summary, orders: async () => [], status: () => summary };
  const open = () =>
    createService(directory, {
      adapters: { newworld: adapter('newworld'), woolworths: adapter('woolworths') },
      accounts: { newworld: account, woolworths: account },
    });
  const service = await open();
  await service.warmUp();
  assert.ok(asked.newworld > 0);
  assert.equal(asked.woolworths, 0);
  const before = asked.newworld;
  await service.homeDeals('newworld');
  assert.equal(asked.newworld, before, 'the window finds it done');
  await service.flush();
  const reopened = await open();
  assert.ok((await reopened.homeSeen('newworld')).deals);
  assert.ok((await reopened.homeSeen('newworld')).essentials);
  const kept = path.join(directory, 'last-seen');
  const files = await readdir(kept);
  assert.ok(files.length);
  for (const file of files) assert.doesNotMatch(await readFile(path.join(kept, file), 'utf8'), /marama|9400123456789/i, file);
});

test('a product that gains or loses a field needs a new SHAPE', () => {
  const chip = {
    description: 'chips', department: 'Grocery', prodgroup: 'Chips',
    stylecolour: { urlkey: 'chips', attributes: { HeliumProductDescription: 'Chips', HeliumSize: '100g' }, images: [], variants: [{ barcode: '9', unitprice: 2, baseunitprice: '2.00', availablestorestock: 3 }] },
  };
  const products = {
    newworld: newWorldProduct({ productId: '1', name: 'Milk' }),
    woolworths: woolworthsProduct({ sku: '1', name: 'Milk' }),
    summary: normalizeSummary({ sku: '1', productName: 'Milk', variants: [{}] }),
    crackerjack: crackerjackProduct(chip),
    reducedtoclear: reducedProduct({ handle: 'chips', title: 'CHIPS', body_html: '', images: [], variants: [{ price: '2.00', available: true }] }),
  };
  const fields = Object.fromEntries(Object.entries(products).map(([shop, product]) => [shop, Object.keys(product).sort().join(' ')]));
  // Changed one of these? Raise SHAPE in src/core/lastseen.js, then put the new list here:
  // copies of GCC that update would otherwise open onto products missing the new field.
  assert.deepEqual({ SHAPE, ...fields }, {
    SHAPE: 1,
    newworld: 'barcode boughtBefore brand category each id image inStock limit memberOnly multibuy name perKg priceCents promo qtyMin qtyStep retailer size special subcategory unitPrice url wasCents',
    woolworths: 'barcode brand category each id image inStock memberOnly multibuy name perKg priceCents promo qtyMin qtyStep retailer size special unitPrice url wasCents',
    summary: 'barcode brand category id image inStock memberOnly name perKg priceCents promo qtyMin qtyStep retailer size special unitPrice url variantKey wasCents',
    crackerjack: 'barcode boughtBefore brand category id image inStock limit listCents memberOnly multibuy name perKg priceCents promo qtyMin qtyStep retailer shop size special subcategory unitPrice url wasCents',
    reducedtoclear: 'barcode boughtBefore brand category id image inStock limit memberOnly multibuy name pastDate perKg priceCents promo qtyMin qtyStep retailer shop size special subcategory unitPrice url variantId wasCents',
  });
});
