import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createClearance } from '../src/core/clearance.js';
import { DEPARTMENTS, placeOfIds, placeOfName } from '../src/core/clearanceaisles.js';
import { createCrackerJack, normalizeProduct as crackerjackProduct, readProductPage } from '../src/core/crackerjack.js';
import { createClient } from '../src/core/http.js';
import { photoFor } from '../src/core/images.js';
import { totalCents } from '../src/core/pricing.js';
import { bestBefore, createReducedToClear, normalizeProduct as reducedProduct, search, sizeOf, titleCase } from '../src/core/reducedtoclear.js';
import { createService } from '../src/core/service.js';

const NOW = new Date(2026, 11, 11);

/** One entry as CrackerJack's list gives it. */
const entry = (urlkey, { unit = 2, base = '2.00', ...variant } = {}) => ({
  description: urlkey,
  department: 'Grocery',
  prodgroup: 'Chips & Snacks',
  stylecolour: {
    urlkey,
    attributes: { HeliumProductDescription: `Chips ${urlkey}`, HeliumSize: '100g' },
    images: [{ src: `https://www.crackerjack.co.nz/content/products/${urlkey}.jpg`, primary: true }],
    variants: [{ barcode: '9400000000000', unitprice: unit, baseunitprice: base, availablestock: 0, availablestorestock: 3, ...variant }],
  },
});

const shopify = (handle, price, extra = {}) => ({
  handle,
  title: handle.replaceAll('-', ' ').toUpperCase(),
  body_html: '<p>BBD: 23-01-27</p>',
  published_at: '2026-12-01T00:00:00+13:00',
  images: [{ src: 'https://cdn.shopify.com/s/files/1/photo.jpg?v=1' }],
  variants: [{ price, available: true, compare_at_price: null }],
  ...extra,
});

/** A web server made of a function from address to what it answers; undefined is a 404. */
const web = (answer, asked = []) => async (url) => {
  asked.push(url);
  const body = answer(new URL(url));
  const text = typeof body === 'string' ? body : JSON.stringify(body ?? {});
  return { ok: body !== undefined, status: body === undefined ? 404 : 200, headers: new Headers(), text: async () => text };
};
const client = (fetchImpl) => createClient({ fetchImpl, minIntervalMs: 0, retries: 0 });

test('a CrackerJack product: special, multibuy, stock and unit price', () => {
  const sale = crackerjackProduct(entry('sale', { unit: 1.5, base: '2.00', saleprice: true, quantitativePricing: { error: null, unit: '100g', cost: 1.5 } }));
  assert.deepEqual([sale.id, sale.priceCents, sale.wasCents, sale.listCents, sale.special, sale.inStock], ['cj:sale', 150, 200, 200, true, true]);
  assert.deepEqual(sale.unitPrice, { cents: 1500, per: 'kg' });
  assert.equal(sale.image, 'https://www.crackerjack.co.nz/content/products/sale.jpg?width=400&height=400&fit=bounds');

  const offer = (name) => crackerjackProduct(entry(name, { unit: '1.60', base: '1.60', upsell: { type: 'multibuy', quantity: 3, price: 3.48 }, upselloptions: [{ saleid: 726 }] }));
  const [one, two] = [offer('chicken'), offer('cheese')];
  assert.deepEqual(one.multibuy, { id: 'cj:726', qty: 3, cents: 348, limit: null, mix: true });
  // Flavours under the same offer count together.
  assert.equal(totalCents([{ product: one, quantity: 2 }, { product: two, quantity: 1 }]), 348);

  assert.equal(crackerjackProduct(entry('hidden', { unit: 1, base: '2.00', saleprice: true, hidewasprice: true })).wasCents, null);
  assert.equal(crackerjackProduct(entry('none', { availablestorestock: 0 })).inStock, false);
  assert.equal(crackerjackProduct({ banner: true }), null);
});

test('a multipack holds all its pieces, and a unit price that does not fit the name is left off', () => {
  const pack = (name, sourceMeasure, unitsPerItem, cost, sourceUnit = 'g') => {
    const item = entry('pack', { quantitativePricing: { error: null, unit: `100${sourceUnit}`, cost, sourceMeasure, sourceUnit, unitsPerItem } });
    item.stylecolour.attributes = { HeliumProductDescription: name, HeliumSize: `${sourceMeasure}${sourceUnit}` };
    const { size, unitPrice } = crackerjackProduct(item);
    return [size, unitPrice?.cents ?? null];
  };
  assert.deepEqual(pack('Cola Bottle 250ml 12pk', 250, 12, 0.2667, 'ml'), ['12 x 250ml', 267]);
  assert.deepEqual(pack('Snack Bar 17g 12pk', 17, 12, 2.94), ['12 x 17g', 2940]);
  assert.deepEqual(pack('Starz Multi Pack Soft Drink 24pk', 350, 24, 0.161, 'ml'), ['24 x 350ml', 161]);
  // The weight in the name is the whole pack's, and their sum splits it.
  assert.deepEqual(pack('Flake 80g 4pk', 20, 4, 7.5), ['4 x 20g', 7500]);
  // Counted again: 12 packs of 153g.
  assert.deepEqual(pack('Almonds Snack Size 153g 12pk', 153, 12, 0.38), ['153g', null]);
  // One piece taken for the whole pack.
  assert.deepEqual(pack('Cups Snack Size 187g 12pk', 15.6, 1, 41.67), ['15.6g', null]);
});

test('CrackerJack is asked for food only, and stops at the last page', async () => {
  const asked = [];
  const shop = createCrackerJack({ client: client(web(() => ({ items: [entry('a'), { advert: true }], pagination: { totalItems: 30 } }), asked)) });
  const first = await shop.list({ query: 'chips' });
  assert.deepEqual([first.products.length, first.total, first.pages], [1, 30, 2]);
  const url = new URL(asked[0]);
  assert.deepEqual(url.searchParams.getAll('f[category][]'), ['17', '4', '372', '376', '584', '813']);
  assert.equal(url.searchParams.get('s[relevance]'), 'desc');
  // The site answers a page too far with the last one again.
  assert.deepEqual((await shop.list({ query: 'chips', page: 3 })).products, []);
});

test('a CrackerJack product page is read, and a missing one is null', async () => {
  const product = { ...entry('mayo'), extdescription: '<p>Creamy "real" {mayo}</p>' };
  const html = `<script>window.product = ${JSON.stringify(product)};\nwindow.other = {};</script>`;
  assert.equal(readProductPage(html).extdescription, product.extdescription);
  assert.equal(readProductPage('<html>Checking your browser…</html>'), null);

  const shop = createCrackerJack({ client: client(web((url) => ({ '/mayo': html, '/odd': '<html></html>' })[url.pathname])) });
  const found = await shop.page('mayo');
  assert.deepEqual([found.product.id, found.detail.sections[0].text], ['cj:mayo', 'Creamy "real" {mayo}']);
  assert.equal(await shop.page('gone'), null);
  await assert.rejects(shop.page('odd'), /could not be read/);
});

test('Reduced to Clear names, sizes and best-before dates', () => {
  assert.equal(titleCase('KELLOGG’S LCMs  R/BERRY 3G X 10PK 1.5L BBQ'), 'Kellogg’s LCMs R/Berry 3g x 10pk 1.5L BBQ');
  assert.deepEqual(['SEEDS 3G X 10PK', 'COLA 6 X 330ML', 'TORTILLAS 10PK 208G', 'BARS 4PK', 'TINSEL 5CM X 2M'].map(sizeOf), ['10 x 3g', '6 x 330ml', '208g', '4pk', '']);

  const said = (text) => bestBefore(`<p>${text}</p>`, NOW);
  assert.equal(said('BBD: 23-01-27'), 'Best before 23 Jan 2027');
  assert.equal(said('BBD -18-08-2026'), 'Past BB 18 Aug 2026');
  assert.equal(said('BBD - 01-27'), 'Best before Jan 2027');
  assert.equal(said('BBD: 12-2026'), 'Best before Dec 2026');
  assert.equal(said('EXP - 27-06-27'), 'Best before 27 Jun 2027');
  assert.equal(said('USE BY DATE - 17-10-2027'), 'Use by 17 Oct 2027');
  // A mistyped year and no date at all say nothing.
  assert.equal(said('BBD:01-12-36'), '');
  assert.equal(said('Crunchy'), '');
});

test('Reduced to Clear is read whole and searched here', async () => {
  const items = [shopify('old-oreo-136g', '0.99', { published_at: '2026-11-01T00:00:00+13:00' }), shopify('milkybar-12g', '0.50'), shopify('goat-milk-1l', '2.00', { variants: [{ price: '2.00', compare_at_price: '3.00', available: false }] })];
  const asked = [];
  const shop = createReducedToClear({ client: client(web(() => ({ products: items }), asked)) });
  const all = await shop.list();
  assert.equal(all.at(-1).id, 'rtc:old-oreo-136g', 'newest first');
  const goat = all.find((product) => product.id === 'rtc:goat-milk-1l');
  assert.deepEqual([goat.priceCents, goat.wasCents, goat.inStock, goat.size, goat.unitPrice], [200, 300, false, '1L', { cents: 200, per: 'L' }]);
  assert.deepEqual((await shop.list({ query: 'Milk' })).map((product) => product.id), ['rtc:goat-milk-1l', 'rtc:milkybar-12g'], 'the whole word ranks first');
  assert.deepEqual(search(all, 'oreos').map((product) => product.id), ['rtc:old-oreo-136g']);
  assert.equal(asked.length, 1, 'the catalogue is read once');
  assert.equal(reducedProduct(shopify('free', '0.00')), null);
});

// ---- the two together

const item = (shop, number, priceCents) => ({ id: `${shop}${number}`, shop: shop === 'cj:' ? 'crackerjack' : 'reducedtoclear', priceCents, listCents: priceCents, category: 'Lollies' });
/** CrackerJack with `prices` in pages of 24, as its feed would send them. */
const paged = (prices) => ({
  async list({ page, sort }) {
    const all = prices.map((price, number) => item('cj:', number, price));
    if (sort === 'price') all.sort((a, b) => a.priceCents - b.priceCents);
    const pages = Math.ceil(all.length / 24);
    return { products: all.slice((page - 1) * 24, page * 24), total: all.length, pages };
  },
});
const whole = (prices) => ({ list: async () => prices.map((price, number) => item('rtc:', number, price)) });
const down = { list: async () => { throw new Error('answered HTTP 500'); } };

async function everyPage(shop, options) {
  const found = [];
  for (let page = 1; page < 20; page++) {
    const result = await shop.list({ ...options, page });
    found.push(...result.products);
    if (!result.hasMore) return found;
  }
  throw new Error('never ended');
}

test('both shops are paged as one list, with nothing lost or repeated', async () => {
  const prices = (count, from, step) => Array.from({ length: count }, (_, index) => from + ((index * step) % 977));
  for (const [crackers, reduced] of [[60, 40], [10, 80], [0, 30], [50, 0]]) {
    const shop = createClearance({ crackerjack: paged(prices(crackers, 100, 37)), reducedtoclear: whole(prices(reduced, 40, 91)) });
    for (const sort of [undefined, 'price']) {
      const found = await everyPage(shop, { sort });
      assert.equal(new Set(found.map((product) => product.id)).size, crackers + reduced, `${crackers} + ${reduced} ${sort}`);
      assert.equal(found.length, crackers + reduced);
      if (sort) assert.deepEqual(found.map((product) => product.priceCents), found.map((product) => product.priceCents).sort((a, b) => a - b));
    }
  }
  const mixed = await createClearance({ crackerjack: paged(prices(48, 100, 1)), reducedtoclear: whole(prices(24, 100, 1)) }).list({});
  assert.deepEqual(mixed.products.slice(0, 6).map((product) => product.shop[0]), ['c', 'r', 'c', 'c', 'r', 'c']);
});

test('one shop being down leaves the other, and says so', async () => {
  const noCrackers = await createClearance({ crackerjack: down, reducedtoclear: whole([300, 100]) }).list({ sort: 'price' });
  assert.deepEqual([noCrackers.products.map((product) => product.priceCents), noCrackers.hasMore], [[100, 300], false]);
  assert.match(noCrackers.notice, /CrackerJack isn’t answering/);

  const noReduced = await createClearance({ crackerjack: paged([100]), reducedtoclear: down }).list({});
  assert.equal(noReduced.products.length, 1);
  assert.match(noReduced.notice, /Reduced to Clear isn’t answering/);

  await assert.rejects(createClearance({ crackerjack: down, reducedtoclear: down }).list({}), /HTTP 500/);
  // Further down a list, failing beats silently skipping a page.
  await assert.rejects(createClearance({ crackerjack: down, reducedtoclear: whole([100]) }).list({ page: 2 }), /HTTP 500/);
});

test('trolley items that have been taken down are marked as sold out', async () => {
  const crackerjack = { page: async (key) => (key === 'here' ? { product: { id: 'cj:here', priceCents: 200 } } : key === 'gone' ? null : Promise.reject(new Error('timed out'))) };
  const shop = createClearance({ crackerjack, reducedtoclear: whole([100]) });
  const found = await shop.lookup(['cj:here', 'cj:gone', 'cj:unreachable', 'rtc:0', 'rtc:sold']);
  const byId = Object.fromEntries(found.map((product) => [product.id, product.inStock ?? true]));
  // One that could not be checked is left out, so the trolley says its price may be old.
  assert.deepEqual(byId, { 'cj:here': true, 'cj:gone': false, 'rtc:0': true, 'rtc:sold': false });
  await assert.rejects(shop.lookup(['cj:unreachable']), /timed out/);
});

test('the tab is off until turned on, and keeps a trolley here with bundles and price watches', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gcc-clearance-'));
  // Settings from before this tab existed: no note of which supermarket was last.
  await writeFile(path.join(directory, 'settings.json'), JSON.stringify({ retailer: 'woolworths' }));
  const store = { setStore() {}, setCard() {}, list: async () => ({ products: [] }) };
  const product = { retailer: 'clearance', shop: 'crackerjack', id: 'cj:x', name: 'X', priceCents: 250, qtyMin: 1, qtyStep: 1, inStock: true };
  let answers = 0;
  const asked = [];
  const clearance = {
    setStore() {},
    setCard() {},
    lookup: async (ids) => (asked.push(ids), ids.map((id) => ({ ...product, id }))),
    list: async () => ({ products: [], notice: ++answers === 1 ? 'half' : undefined }),
    categories: async () => [],
  };
  const service = await createService(directory, { adapters: { woolworths: store, newworld: store, clearance } });

  await assert.rejects(service.setRetailer('clearance'), /turned off/);
  await service.setClearance(true);
  assert.equal((await service.setRetailer('clearance')).retailer, 'clearance');

  // Half an answer is not kept; a whole one is.
  await service.list('clearance', {});
  await service.list('clearance', {});
  await service.list('clearance', {});
  assert.equal(answers, 2);

  const view = await service.setQuantity('clearance', product, 2);
  assert.deepEqual([view.subtotalCents, view.account.signedIn], [500, false]);
  await service.setQuantity('clearance', { ...product, id: 'cj:y' }, 1);
  await service.setQuantity('clearance', { ...product, id: 'cj:y' }, 0);
  await service.flush();
  const saved = JSON.parse(await readFile(path.join(directory, 'trolley.json'), 'utf8'));
  assert.deepEqual([Object.keys(saved.local.clearance), Object.keys(saved.usuals.clearance)], [['cj:x'], ['cj:x', 'cj:y']]);
  // A clearance item is checked a page at a time, so repricing asks only about the trolley.
  asked.length = 0;
  await service.refreshPrices('clearance');
  assert.deepEqual(asked, [['cj:x']]);

  // With no account, the home page offers what has been in the trolley before.
  const home = await service.homePersonal('clearance');
  // Both were added once, so which leads depends on the clock.
  assert.deepEqual([home.usualShop.map((entry) => entry.product.id).sort(), home.signedIn], [['cj:x', 'cj:y'], false]);

  const [bundle] = await service.saveBundle('clearance', 'Snacks');
  assert.equal(bundle.totalCents, 500);
  const [watch] = await service.setWatch('clearance', product, 300);
  assert.equal(watch.hit, true);
  assert.equal((await service.checkWatches()).length, 1);

  assert.deepEqual(await service.counterpart(product), []);
  await assert.rejects(service.usuals('clearance'), /can’t do that/);
  assert.equal((await service.compareTrolley('clearance', null, 'newworld')).rows[0].match, null);
  await assert.rejects(service.setStore('clearance', 'x'), /can’t do that/);

  // Picking out both shops is the same as picking out neither.
  const filtered = await service.setFilters(['CrackerJack', 'Reduced to Clear', 'in date', 'nonsense']);
  assert.deepEqual(filtered.clearanceFilters, ['in date']);

  // Turning it off while on it goes back to the supermarket that was open.
  assert.equal((await service.setClearance(false)).retailer, 'woolworths');
});

// ---- aisles, specials and filters

test('products are placed in the aisles by CrackerJack’s numbers, or by name', () => {
  assert.deepEqual(placeOfIds([86, 83, 17, 344, 453]), { category: 'Sauces & cooking', subcategory: 'Sauces & dressings' });
  // The kind of thing comes before where it is from.
  assert.deepEqual(placeOfIds([4, 293, 295, 8, 9]), { category: 'Lollies', subcategory: 'Bagged lollies' });
  assert.deepEqual(placeOfIds([145, 372]), { category: 'Seasonal sweets', subcategory: null });
  assert.deepEqual(placeOfIds(), { category: null, subcategory: null });

  const where = (name) => Object.values(placeOfName(name)).join(' / ');
  assert.equal(where('MARS COOKIE DOUGH CHOCOLATE BAR 2PK 64G'), 'Chocolate / Bars & blocks');
  assert.equal(where('KELLOGG’S LCMs MARSHMALLOW CEREAL 295G'), 'Breakfast & spreads / Cereal');
  assert.equal(where('CAPTAINS TABLE WATER CRACKERS 125G'), 'Biscuits & crackers / Crackers');
  assert.equal(where('V ENERGY DRINK COTTON CANDY 250ML'), 'Cold drinks / Sports & energy drinks');
  assert.equal(where('JELLY BELLY BUBBLE TEA 125G'), 'Lollies / Bagged lollies');
  assert.equal(where('AEROPLANE BLUE RASPBERRY SOURZ JELLY 85G'), 'Baking / Baking ingredients');
  // Not food, so in no aisle.
  assert.equal(where('TIMOTEI CONDITIONER WITH ARGAN OIL 300ML'), ' / ');
  assert.equal(new Set(DEPARTMENTS.map((department) => department.value)).size, DEPARTMENTS.length);
});

/** A CrackerJack whose list depends on what it is asked for, and notes the asking. */
const shelves = (asked = []) => ({
  async list({ categories, within, page = 1 }) {
    asked.push({ categories, within, page });
    const made = (id, extra) => ({ id, shop: 'crackerjack', priceCents: 200, listCents: 200, multibuy: null, ...extra });
    if (within === 619) return { products: [made('cj:drop')], total: 1, pages: 1 };
    const products = [made(`cj:plain${page}`), made(`cj:multi${page}`, { multibuy: { qty: 2, cents: 300 } })];
    return { products, total: 6, pages: 3 };
  },
});
const placed = (id, category, subcategory, extra = {}) => ({ id, shop: 'reducedtoclear', priceCents: 90, listCents: 90, category, subcategory, ...extra });
const cheap = [
  placed('rtc:cola', 'Cold drinks', 'Soft drinks', { pastDate: true }),
  placed('rtc:juice', 'Cold drinks', 'Juice & cordial', { priceCents: 300 }),
  placed('rtc:soap', null, null),
];

test('specials are CrackerJack’s markdowns and multi buys, and every multi buy when asked', async () => {
  const asked = [];
  const shop = createClearance({ crackerjack: shelves(asked), reducedtoclear: { list: async () => cheap } });
  const specials = await shop.list({ specials: true, department: 'drinks' });
  assert.deepEqual(specials.products.map((product) => product.id).sort(), ['cj:drop', 'cj:multi1', 'cj:multi2']);
  assert.deepEqual([specials.total, specials.hasMore], [3, false]);
  assert.ok(asked.every((call) => String(call.categories) === '427'), 'only that department is asked for');
  const multibuys = await shop.list({ specials: true, department: 'drinks', multibuy: true });
  assert.deepEqual(multibuys.products.map((product) => product.id), ['cj:multi1', 'cj:multi2', 'cj:multi3']);
  // Reduced to Clear shows no former prices, so on its own there are none.
  assert.deepEqual((await shop.list({ specials: true, diet: ['Reduced to Clear'] })).products, []);

  const broken = createClearance({ crackerjack: down, reducedtoclear: { list: async () => cheap } });
  await assert.rejects(broken.list({ specials: true }), /only it publishes specials/);
});

test('an aisle holds both shops, and the filters thin it', async () => {
  const asked = [];
  const shop = createClearance({ crackerjack: shelves(asked), reducedtoclear: { list: async () => cheap } });
  const ids = async (options) => (await shop.list(options)).products.map((product) => product.id).sort();

  assert.deepEqual(await ids({ department: 'drinks', aisle: 'soft' }), ['cj:multi1', 'cj:plain1', 'rtc:cola']);
  assert.deepEqual(asked.at(-1).categories, [433]);
  assert.deepEqual(await ids({ department: 'drinks' }), ['cj:multi1', 'cj:plain1', 'rtc:cola', 'rtc:juice']);
  assert.deepEqual(await ids({ department: 'drinks', diet: ['in date'] }), ['cj:multi1', 'cj:plain1', 'rtc:juice']);
  assert.deepEqual(await ids({ department: 'drinks', diet: ['CrackerJack'] }), ['cj:multi1', 'cj:plain1']);
  assert.deepEqual(await ids({ department: 'drinks', diet: ['Reduced to Clear'], sort: 'price' }), ['rtc:cola', 'rtc:juice']);
  // Browsing everything leaves out what is not food; searching does not.
  assert.deepEqual(await ids({ diet: ['Reduced to Clear'] }), ['rtc:cola', 'rtc:juice']);
  assert.deepEqual(await ids({ query: 'soap', diet: ['Reduced to Clear'] }), ['rtc:cola', 'rtc:juice', 'rtc:soap']);
  // With the other shop filtered out, CrackerJack being down is simply down.
  const broken = createClearance({ crackerjack: down, reducedtoclear: { list: async () => cheap } });
  await assert.rejects(broken.list({ diet: ['CrackerJack'] }), /HTTP 500/);
});

test('clearance photos are asked for at the size they are shown', () => {
  assert.equal(photoFor('https://www.crackerjack.co.nz/content/products/a.jpg?width=400&height=400&fit=bounds', 172), 'https://www.crackerjack.co.nz/content/products/a.jpg?width=200&height=200&fit=bounds');
  assert.equal(photoFor('https://cdn.shopify.com/s/files/1/a.jpg?v=2&width=400', 48), 'https://cdn.shopify.com/s/files/1/a.jpg?v=2&width=100');
});

/** CrackerJack's cart as its site keeps it: one per browser, quantities cut to its stock. */
function crackerCart(stock, lines = [], notOnline = []) {
  const did = [];
  let key = 1;
  const reply = (body) => ({ ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify(body) });
  const fetchImpl = async (url, options) => {
    const action = new URL(url).pathname.replace('/checkout-api/', '');
    const asked = Object.fromEntries(new URLSearchParams(options.body));
    if (action !== 'loadcartslider') did.push([action, asked.i ?? asked.k, asked.q ?? asked.v].filter(Boolean).join(' '));
    const found = () => lines.find((line) => String(line.cartitemkey) === asked.k);
    if (action === 'addproducttocart') lines.push({ cartitemkey: 100 + key++, barcode: Number(asked.i), quantity: Math.min(Number(asked.q), stock[asked.i]) });
    if (action === 'updatequantity') found().quantity = Math.min(Number(asked.v), stock[found().barcode]);
    if (action === 'removecartitem') lines.splice(lines.indexOf(found()), 1);
    return reply({ http: 200, status: true, data: { cartitems: Object.fromEntries(lines.map((line) => [line.cartitemkey, { ...line, available: !notOnline.includes(line.barcode) }])) } });
  };
  return { fetchImpl, lines, did };
}

/** The product pages those items have, by address. */
const productPages = (items) => client(web((url) => {
  const item = items[url.pathname.slice(1)];
  return item && `<script>window.product = ${JSON.stringify(entry(url.pathname.slice(1), item))};\n</script>`;
}));

const wantedFrom = (names, quantities) => names.map((name, index) => ({ id: `cj:${name}`, name, quantity: quantities[index] }));

test('CrackerJack’s cart is made to match the list, however often the button is pressed', async () => {
  const shop = createCrackerJack({ client: productPages({ keep: { barcode: '111' }, more: { barcode: '222' }, few: { barcode: '333' }, sold: { barcode: '444', availablestorestock: 0 } }) });
  const theirs = crackerCart({ 111: 50, 222: 50, 333: 2, 999: 50 }, [
    { cartitemkey: 7, barcode: 222, quantity: 1 },
    { cartitemkey: 8, barcode: 999, quantity: 1 }, // no longer on the list
    { cartitemkey: 9, barcode: 555, quantity: 1, giftitem: true },
  ]);
  const wanted = wantedFrom(['keep', 'more', 'few', 'sold', 'gone'], [2, 3, 5, 1, 1]);

  const first = await shop.fillCart(wanted, theirs.fetchImpl);
  assert.equal(first.url, 'https://www.crackerjack.co.nz/checkout');
  assert.deepEqual(first.missed, ['sold', 'gone']);
  assert.deepEqual(first.short, [{ name: 'few', got: 2 }]);
  assert.deepEqual(theirs.did, ['removecartitem 8', 'addproducttocart 111 2', 'updatequantity 7 3', 'addproducttocart 333 5']);

  theirs.did.length = 0;
  await shop.fillCart(wantedFrom(['keep', 'more'], [2, 3]), theirs.fetchImpl);
  assert.deepEqual(theirs.did, ['removecartitem 102']);
  assert.deepEqual(theirs.lines.map((line) => [line.barcode, line.quantity]), [[222, 3], [555, 1], [111, 2]]);

  // Sold in their shops only, it goes in the cart but they are told.
  const inShops = await shop.fillCart(wantedFrom(['keep'], [2]), crackerCart({ 111: 50 }, [], [111]).fetchImpl);
  assert.deepEqual([inShops.shopsOnly, inShops.missed], [['keep'], []]);

  // With nothing left to buy, their cart is not touched.
  theirs.did.length = 0;
  await assert.rejects(shop.fillCart(wantedFrom(['gone'], [1]), theirs.fetchImpl), /still for sale/);
  assert.deepEqual(theirs.did, []);
});

test('when CrackerJack wants a person, the shopper is sent to answer it', async () => {
  const shop = createCrackerJack({ client: productPages({ keep: { barcode: '111' } }) });
  const page = '<!doctype html><html><head><title>Client Challenge</title></head></html>';
  let asked = 0;
  const challenged = async () => (asked++, { ok: true, status: 200, headers: new Headers(), text: async () => page });
  const result = await shop.fillCart(wantedFrom(['keep'], [1]), challenged);
  assert.deepEqual(result, { url: 'https://www.crackerjack.co.nz/checkout', missed: [], short: [], shopsOnly: [], check: true });
  assert.equal(asked, 1); // not tried again

  const changed = async () => ({ ok: true, status: 200, headers: new Headers(), text: async () => '<html>Something new</html>' });
  await assert.rejects(shop.fillCart(wantedFrom(['keep'], [1]), changed), /unexpected/);
});

test('Reduced to Clear’s cart is filled by a link, without what has sold out', async () => {
  const stocked = (handle, id, available = true) => shopify(handle, '2.00', { variants: [{ id, price: '2.00', available, compare_at_price: null }] });
  const shop = createReducedToClear({ client: client(web(() => ({ products: [stocked('chips', 11), stocked('soup', 22), stocked('jam', 33, false)] }))) });
  const wanted = ['chips', 'soup', 'jam', 'gone'].map((handle) => ({ id: `rtc:${handle}`, name: handle, quantity: handle === 'soup' ? 3 : 1 }));
  assert.deepEqual(await shop.cartLink(wanted), { url: 'https://reducedtoclearonline.co.nz/cart/11:1,22:3?storefront=true', missed: ['jam', 'gone'], short: [], shopsOnly: [] });
  await assert.rejects(shop.cartLink(wanted.slice(2)), /still for sale/);
});

test('each shop is sent only its own part of the trolley', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'gcc-'));
  const sent = [];
  const clearance = {
    setStore() {},
    lookup: async () => [],
    fillCart: async (shop, wanted) => (sent.push([shop, wanted.map((item) => `${item.id}x${item.quantity}`)]), { url: 'https://example.test/cart', missed: [], short: [], shopsOnly: [] }),
  };
  const idle = { setStore() {} };
  const service = await createService(dir, { adapters: { woolworths: idle, newworld: idle, clearance } });
  await service.setClearance(true);
  const item = (id, shop) => ({ id, retailer: 'clearance', shop, name: id, priceCents: 100, qtyMin: 1, qtyStep: 1 });
  service.setQuantity('clearance', item('cj:a', 'crackerjack'), 2);
  service.setQuantity('clearance', item('rtc:b', 'reducedtoclear'), 1);
  // Not awaited above: the cart waits behind the saves.
  await service.fillShopCart('crackerjack');
  await service.fillShopCart('reducedtoclear');
  assert.deepEqual(sent, [['crackerjack', ['cj:ax2']], ['reducedtoclear', ['rtc:bx1']]]);
  await assert.rejects(service.fillShopCart('newworld'), /Unknown shop/);
});

test('Reduced to Clear reads the barcode of the variant it priced', async () => {
  const record = {
    title: 'COLA 330ML', handle: 'cola',
    variants: [
      { id: 1, available: false, barcode: '9420000000001', price: '1.99' },
      { id: 2, available: true, barcode: '9420000000002', price: '2.49' },
    ],
  };
  const shop = createReducedToClear({ client: { request: async () => record } });
  const product = reducedProduct(record);
  assert.equal(product.variantId, 2);
  assert.equal(product.priceCents, 249);
  assert.equal((await shop.detail(record.handle)).barcode, record.variants[1].barcode);
});
