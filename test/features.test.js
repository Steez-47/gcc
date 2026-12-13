import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createPriceHistory, priceVerdict } from '../src/core/prices.js';
import { multibuyNudges, percentOff, priceLines, savingCents, totalCents } from '../src/core/pricing.js';
import { newWorldProtein, proteinPerDollar, woolworthsProtein } from '../src/core/protein.js';
import { rankDeals } from '../src/core/recommend.js';
import { checkAddress, fetchRecipe, ingredientItem, readRecipe } from '../src/core/recipe.js';
import { createSaved, freshen } from '../src/core/saved.js';
import { createService } from '../src/core/service.js';
import { LIST_LIMIT, parseList, quantityFor, rankChoices } from '../src/core/shoppinglist.js';
import { findSwaps } from '../src/core/swaps.js';
import { standardUnitPrice } from '../src/core/units.js';

const DAY = 86400000;
const scratch = async (name) => path.join(await mkdtemp(path.join(tmpdir(), 'gcc-')), name);
const item = (id, priceCents, extra = {}) => ({ id, name: id, brand: '', priceCents, wasCents: null, perKg: false, inStock: true, qtyMin: 1, qtyStep: 1, ...extra });
const twoFor = (cents, extra = {}) => ({ id: 'promo', qty: 2, cents, limit: null, mix: false, ...extra });

test('multibuys and limited specials are priced', () => {
  const soda = item('soda', 300, { multibuy: twoFor(500) });
  assert.equal(totalCents([{ product: soda, quantity: 1 }]), 300);
  assert.equal(totalCents([{ product: soda, quantity: 2 }]), 500);
  assert.equal(totalCents([{ product: soda, quantity: 5 }]), 1300);
  assert.deepEqual([savingCents(soda), percentOff(soda)], [100, 17]);

  const limited = item('butter', 500, { wasCents: 800, limit: 2 });
  assert.deepEqual(priceLines([{ product: limited, quantity: 3 }]).map((line) => [line.totalCents, line.savedCents]), [[1800, 600]]);

  // Two flavours in one mix-and-match offer count together; a plain one does not.
  const mix = twoFor(500, { mix: true });
  const pair = [{ product: item('a', 300, { multibuy: mix }), quantity: 1 }, { product: item('b', 300, { multibuy: mix }), quantity: 1 }];
  assert.equal(totalCents(pair), 500);
  assert.equal(totalCents(pair.map((line) => ({ ...line, product: { ...line.product, multibuy: twoFor(500) } }))), 600);
});

test('a part-finished multibuy is pointed out, even when taking it costs less', () => {
  const dear = item('chips', 519, { multibuy: twoFor(500) });
  const [nudge] = multibuyNudges([{ product: dear, quantity: 1 }]);
  assert.deepEqual([nudge.need, nudge.extraCents, nudge.savedCents], [1, -19, 538]);
  assert.deepEqual(multibuyNudges([{ product: dear, quantity: 2 }]), []);
  assert.deepEqual(multibuyNudges([{ product: item('capped', 300, { multibuy: twoFor(500, { limit: 1 }) }), quantity: 1 }]), []);
});

test('multibuys count as deals', () => {
  const found = rankDeals([item('multi', 300, { multibuy: twoFor(400), image: 'x' }), item('full', 300, { image: 'x' })]);
  assert.deepEqual(found.map((product) => product.id), ['multi']);
});

test('price history keeps one price a day and says whether a special is real', async () => {
  let clock = Date.UTC(2026, 9, 1, 0);
  const history = await createPriceHistory(await scratch('prices.json'), { now: () => clock, delayMs: 0 });
  const see = (cents, days) => {
    clock += days * DAY;
    history.record('newworld', 'store', [item('oil', cents)]);
  };
  see(900, 0);
  see(950, 0); // changed again the same day
  see(600, 20);
  see(950, 7);
  const summary = history.summary('newworld', 'store', 'oil');
  assert.deepEqual(summary.points.map((point) => point.cents), [950, 600, 950]);
  assert.deepEqual([summary.lowest.cents, summary.usualCents, summary.days], [600, 950, 28]);
  assert.equal(priceVerdict(summary, { special: true }).tone, 'poor');
  see(550, 1);
  assert.equal(priceVerdict(history.summary('newworld', 'store', 'oil')).tone, 'good');
  assert.equal(history.summary('newworld', 'elsewhere', 'oil'), null);
  await history.flush();
});

test('bundles are saved by name and a watched price is told once', async () => {
  const saved = await createSaved(await scratch('saved.json'));
  await saved.saveBundle('newworld', 'Tacos', [{ product: item('shells', 400), quantity: 1 }]);
  await saved.saveBundle('newworld', 'tacos', [{ product: item('mince', 900), quantity: 2 }]);
  assert.deepEqual(saved.bundles('newworld').map((bundle) => [bundle.name, bundle.items.length]), [['tacos', 1]]);
  await assert.rejects(saved.saveBundle('newworld', ' ', []), /name/);

  await saved.setWatch('newworld', item('coffee', 1200), 1000);
  const price = (cents) => saved.update('newworld', new Map([['coffee', item('coffee', cents)]]));
  assert.deepEqual(await saved.due('newworld'), []);
  await price(990);
  assert.equal((await saved.due('newworld')).length, 1);
  assert.deepEqual(await saved.due('newworld'), []);
  await price(1200);
  await saved.due('newworld');
  await price(990);
  assert.equal((await saved.due('newworld')).length, 1);
  assert.equal(freshen(item('x', 1), undefined).stalePrice, true);
  await saved.flush();
});

test('swaps are the same kind of thing and cheaper per unit', () => {
  const sized = (id, name, priceCents, size, extra = {}) => item(id, priceCents, { name, size, unitPrice: standardUnitPrice(priceCents, size), ...extra });
  const mine = sized('brand', 'Anchor Tasty Cheese Block', 1500, '1kg');
  const found = findSwaps({ product: mine, quantity: 1 }, [
    sized('cheap', 'Pams Tasty Cheese Block', 1100, '1kg'),
    sized('grated', 'Pams Grated Tasty Cheese', 900, '1kg'),
    sized('mild', 'Pams Mild Cheese Block', 900, '1kg'),
    sized('crumb', 'Pams Tasty Cheese Block', 90, '100g'),
    sized('same', 'Value Tasty Cheese Block', 1450, '1kg'),
  ]);
  assert.deepEqual(found.map((swap) => [swap.product.id, swap.percent, swap.savedCents]), [['cheap', 27, 400]]);

  // A multibuy only counts if the swap would buy enough to earn it.
  const deal = sized('deal', 'Pams Tasty Cheese Block', 1500, '1kg', { multibuy: twoFor(2000) });
  assert.deepEqual(findSwaps({ product: mine, quantity: 1 }, [deal]), []);
  assert.equal(findSwaps({ product: mine, quantity: 2 }, [deal])[0].costCents, 2000);
});

test('toilet paper is priced per hundred sheets', () => {
  assert.deepEqual(standardUnitPrice(40, '100 sheets'), { cents: 40, per: '100 sheets' });
});

test('a typed list becomes searches with quantities', () => {
  assert.deepEqual(
    parseList('- 2 x milk 2L\nbread\n6 eggs\n500g beef mince\nFruit:\n3 lemons').map((entry) => [entry.query, entry.quantity, entry.size?.total ?? null]),
    [['milk', 2, 2000], ['bread', 1, null], ['eggs', 1, 6], ['beef mince', 1, 500], ['lemons', 3, null]],
  );
  const [milk] = parseList('milk 2L');
  const ranked = rankChoices(milk, [item('a', 1, { name: 'Milk Chocolate', size: '200g' }), item('b', 1, { name: 'Standard Milk', size: '2L' })]);
  assert.equal(ranked[0].product.id, 'b');
  const loose = item('banana', 400, { perKg: true, qtyMin: 0.2, qtyStep: 0.1 });
  assert.equal(quantityFor({ quantity: 1, size: null }, loose), 0.5);
  assert.equal(quantityFor({ quantity: 1, size: { unit: 'g', total: 800 } }, loose), 0.8);
  // Dear loose food, and anything from a recipe without a weight, starts small.
  assert.equal(quantityFor({ quantity: 1, size: null }, { ...loose, priceCents: 4499 }), 0.2);
  assert.equal(quantityFor({ quantity: 1, size: null, recipe: true }, loose), 0.2);
  const salt = rankChoices({ query: 'cooking salt' }, [item('paste', 1, { name: 'Tomato Paste No Added Salt' }), item('salt', 1, { name: 'Table Salt' })]);
  assert.equal(salt[0].product.id, 'salt');
  const tomatoes = { quantity: 1, recipe: true, size: { unit: 'g', total: 800 } };
  assert.equal(quantityFor(tomatoes, item('can', 200, { size: '400g' })), 2);
});

test('list numbering leaves decimal weights intact and explicit counts multiply loose weights', () => {
  const loose = item('mince', 1800, { perKg: true, qtyMin: 0.05, qtyStep: 0.05 });
  const entries = parseList('1.5kg mince\n2. 0.25 kg ginger\n3) 2 × 400 g tomatoes\n2x2L milk\nsoda 6 × 330ml');
  assert.deepEqual(entries.map(({ query, quantity, size }) => [query, quantity, size.total]), [
    ['mince', 1, 1500], ['ginger', 1, 250], ['tomatoes', 2, 400], ['milk', 2, 2000], ['soda', 1, 1980],
  ]);
  assert.deepEqual(entries.slice(0, 3).map((entry) => quantityFor(entry, loose)), [1.5, 0.25, 0.8]);
  assert.equal(entries[0].text, '1.5kg mince');
  assert.equal(quantityFor(parseList('.5kg mince')[0], loose), 0.5);
  const [soda] = parseList('6 x 330ml soda');
  assert.equal(quantityFor(soda, item('can', 200, { size: '330ml' })), 6);
  assert.equal(quantityFor(soda, item('six-pack', 900, { size: '6 × 330ml' })), 1);
});

test('list searches reuse results, rank sizes independently and return unsearched lines', async () => {
  const queries = [];
  const store = {
    setStore() {},
    async list({ query }) {
      queries.push(query);
      return { products: ['1L', '2L'].map((size) => item(size, 300, { name: 'Milk', size })) };
    },
  };
  const service = await createService(await scratch('list'), { adapters: { woolworths: store, newworld: store } });
  const list = ['milk 1L', '2 x milk 2L', ...Array(LIST_LIMIT - 2).fill('milk'), '1.5kg mince', 'tea'];
  const { rows, remaining } = await service.matchList('newworld', list.join('\n'));
  assert.deepEqual(queries, ['milk']);
  assert.equal(rows.length, LIST_LIMIT);
  assert.deepEqual(rows.slice(0, 2).map(({ options }) => [options[0].product.size, options[0].quantity]), [['1L', 1], ['2L', 2]]);
  assert.deepEqual(remaining, ['1.5kg mince', 'tea']);
  await service.flush();
});

test('a recipe page gives its ingredients, and only public pages are read', async () => {
  const html = `<script type="application/ld+json">{"@graph":[{"@type":["Recipe"],"name":"Ragu","recipeIngredient":["1 x 400g can crushed tomatoes","2 tbsp olive oil, for frying","1 tsp cooking salt"]}]}</script>`;
  const recipe = readRecipe(html);
  assert.equal(recipe.title, 'Ragu');
  assert.deepEqual(recipe.ingredients.map((line) => ingredientItem(line)), [
    { query: 'crushed tomatoes', staple: false },
    { query: 'olive oil', staple: false },
    { query: 'cooking salt', staple: true },
  ]);
  for (const bad of ['https://localhost/x', 'https://192.168.1.1/', 'https://router.lan/', 'file:///etc/passwd', 'https://user:pw@example.com/']) {
    assert.throws(() => checkAddress(bad), bad);
  }
  const sneaky = async () => new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/' } });
  await assert.rejects(fetchRecipe('https://example.com/r', { fetchImpl: sneaky }), /public/);
  const page = async () => new Response(html);
  assert.equal((await fetchRecipe('https://example.com/r', { fetchImpl: page })).ingredients.length, 3);
});

test('protein per dollar is worked out from either store’s panel', () => {
  const nw = newWorldProtein({
    noServesPerPack: 2,
    nutrients: [
      { nutrientTypeDescription: 'Protein', nutrientUom: 'GRM', nutrientBasisQty: 100, nutrientBasisQtyUom: 'GRM', qtyContained: 25 },
      { nutrientTypeDescription: 'Protein', nutrientUom: 'GRM', nutrientBasisQuantityType: 'BY_SERVING', qtyContained: 22 },
    ],
  });
  assert.equal(proteinPerDollar(item('tuna', 200, { size: '185g' }), nw), 23.1);
  const ww = woolworthsProtein({ columns: ['', 'Per Serving', 'Per 100g'], rows: [['Protein', '10g', '20g']] }, 'Servings per pack: 4');
  assert.equal(proteinPerDollar(item('mince', 2000, { perKg: true }), ww), 10);
  assert.equal(proteinPerDollar(item('unknown', 200), null), null);
});

test('a saved trolley is repriced, and views are recorded', async () => {
  const directory = path.dirname(await scratch('x'));
  let cents = 500;
  const shelf = () => item('rice', cents, { retailer: 'newworld', name: 'Jasmine Rice' });
  const store = { setStore() {}, lookup: async () => [shelf()], list: async () => ({ products: [shelf()], total: 1, page: 1, hasMore: false }) };
  const service = await createService(directory, { adapters: { woolworths: store, newworld: store } });
  await service.setQuantity('newworld', shelf(), 2);

  cents = 650;
  await service.refreshPrices('newworld');
  assert.equal((await service.trolley('newworld')).subtotalCents, 1300);

  assert.equal((await service.priceHistory('newworld', shelf())).summary.currentCents, 650);
  await service.saveBundle('newworld', 'Pantry');
  assert.equal((await service.bundles('newworld')).bundles[0].totalCents, 1300);
  const { rows } = await service.matchList('newworld', '3 rice');
  assert.deepEqual([rows[0].options[0].usual, rows[0].options[0].quantity], [false, 3]); // added, not bought

  await service.setWatch('newworld', shelf(), 700);
  assert.equal((await service.checkWatches()).length, 1);
  assert.equal((await service.checkWatches()).length, 0);
  await service.setDiet(['Gluten Free', 'Made up']);
  await service.setBudget(15000);
  assert.deepEqual([service.getSettings().diet, service.getSettings().budgetCents], [['Gluten Free'], 15000]);
  await service.flush();
});

test('fractions in typed weights and recipe measures never turn a denominator into the amount', async () => {
  const lines = parseList('1/2kg beef,2x1/2kg mince\n½ kg pears\n1½kg rice\n1 3/4 L milk\n3/4kg apples');
  assert.deepEqual(lines.map(({ query, quantity, size }) => [query, quantity, size.total]), [
    ['beef', 1, 500], ['mince', 2, 500], ['pears', 1, 500], ['rice', 1, 1500], ['milk', 1, 1750], ['apples', 1, 750],
  ]);
  assert.equal(lines[0].text, '1/2kg beef');
  const store = {
    setStore() {},
    async list({ query }) {
      return { products: [item(query, 400, { perKg: true, qtyMin: 0.05, qtyStep: 0.05 })] };
    },
  };
  const service = await createService(await scratch('measures'), {
    adapters: { woolworths: store, newworld: store },
    readRecipe: async () => ({ title: 'Pie', ingredients: ['½kg mince', '1 1/4 kg potatoes'] }),
  });
  const { rows } = await service.matchList('newworld', 'https://example.com/pie');
  assert.deepEqual(rows.map(({ text, options }) => [text, options[0].product.name, options[0].quantity]), [
    ['½kg mince', 'mince', 0.5], ['1 1/4 kg potatoes', 'potatoes', 1.25],
  ]);
  await service.flush();
});

test('list matches share case variants, retry errors and never offer unavailable products', async () => {
  const requests = [];
  const store = {
    setStore() {},
    async list({ query }) {
      requests.push(query);
      if (query === 'bread') throw new Error('Try again');
      const products = [item('sold', 500, { name: query, inStock: false, boughtBefore: true }),
        item('old', 400, { name: query, stalePrice: true }), item('no-price', 0, { name: query })];
      if (query === 'Milk') products.push(item('good', 450, { name: 'Standard Milk', size: '2L' }));
      return { products };
    },
  };
  const service = await createService(await scratch('availability'), { adapters: { woolworths: store, newworld: store } });
  await service.setQuantity('newworld', item('usual-bread', 350, { name: 'Wholemeal bread', retailer: 'newworld' }), 1);
  for (let i = 0; i < 2; i++) {
    const { rows } = await service.matchList('newworld', 'Milk\n2 x milk\nSalt\nbread');
    assert.deepEqual(rows[0].options.map(({ product }) => product.id), ['good']);
    assert.equal(rows[1].options[0].quantity, 2);
    assert.equal(rows[2].unavailable, true);
    assert.equal(rows[2].options.length, 0);
    assert.equal(rows[3].failed, true);
    assert.equal(rows[3].options.length, 0);
  }
  assert.deepEqual(requests, ['Milk', 'Salt', 'bread', 'bread']);
  await service.flush();
});

test('shopping lists stop sending new searches through an outage and can retry every line', async () => {
  let calls = 0;
  let online = false;
  const store = {
    setStore() {},
    async list({ query }) {
      calls++;
      if (!online && query !== 'rice') throw new Error('Store offline');
      return { products: [item(query, 350)] };
    },
  };
  const service = await createService(await scratch('list-outage'), { adapters: { woolworths: store, newworld: store } });
  const entries = Array.from({ length: LIST_LIMIT }, (_, i) => `apples ${i}`);
  const text = entries.join('\n');
  await assert.rejects(service.matchList('newworld', text), /Store offline/);
  // Five reads can already be in flight when the first failure arrives.
  assert.ok(calls >= 3 && calls <= 7, `sent ${calls} requests`);
  const partial = await service.matchList('newworld', 'rice\n' + text);
  assert.equal(partial.rows[0].options[0].product.id, 'rice');
  assert.deepEqual(partial.rows.slice(1).filter((row) => row.failed).map((row) => row.text), entries.slice(0, -1));
  assert.deepEqual(partial.remaining, entries.slice(-1));
  online = true;
  const retry = await service.matchList('newworld', text);
  assert.deepEqual(retry.rows.map((row) => row.options[0].product.id), entries);
  await service.flush();
});

test('price diary pruning counts reloaded and duplicate products and protects watched items', async () => {
  const file = await scratch('prices.json');
  const options = { keep: () => new Set(['p0']) };
  let history = await createPriceHistory(file, options);
  const page = Array.from({ length: 4400 }, (_, id) => item('p' + id, 200));
  history.record('newworld', 'city', page);
  history.record('newworld', 'city', page.map((product) => ({ ...product, priceCents: 250 })));
  assert.equal(history.summary('newworld', 'city', 'p1').currentCents, 250);
  await history.flush();
  history = await createPriceHistory(file, options);
  history.record('newworld', 'town', [item('p1', 100)]);
  history.record('newworld', 'city', [item('extra', 500)]);
  assert.equal(history.summary('newworld', 'city', 'p1'), null);
  assert.equal(history.summary('newworld', 'city', 'p401'), null);
  assert.equal(history.summary('newworld', 'city', 'p402').currentCents, 250);
  assert.equal(history.summary('newworld', 'city', 'p0').currentCents, 250);
  assert.equal(history.summary('newworld', 'town', 'p1').currentCents, 100);
  await history.flush();
});
