// Hits the real sites with a handful of requests. Run: npm run smoke
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createNewWorldAccount, createWoolworthsAccount } from '../src/core/accounts.js';
import { createClient } from '../src/core/http.js';
import { createService, RETAILERS } from '../src/core/service.js';
import { BUY_AGAIN_QUERY, PROFILE_QUERY } from '../src/core/accounts.js';
import { normalizeSummary } from '../src/core/woolworths.js';

const accounts = {
  woolworths: createWoolworthsAccount({ client: createClient({ cookies: true }) }),
  newworld: createNewWorldAccount({ client: createClient({ cookies: true }) }),
};
const service = await createService(await mkdtemp(path.join(tmpdir(), 'gcc-smoke-')), { accounts });
let failures = 0;

async function check(name, run) {
  try {
    console.log(`ok    ${name}: ${await run()}`);
  } catch (error) {
    failures++;
    console.log(`FAIL  ${name}: ${error.message}`);
  }
}

const results = {};
for (const retailer of RETAILERS) {
  let stores = [];
  await check(`${retailer} stores`, async () => {
    stores = await service.stores(retailer);
    assert.ok(stores.length > 50);
    return `${stores.length} stores`;
  });
  await check(`${retailer} switch store`, async () => {
    const store = stores.find((s) => /Andersons Bay|Wellington City/.test(s.name));
    await service.setStore(retailer, store.id);
    const result = await service.list(retailer, { query: 'milk' });
    results[retailer] = result.products;
    assert.ok(result.products.length > 10);
    assert.ok(result.products.every((p) => p.priceCents > 0 && p.name));
    return `${store.name} -> reported "${result.store}", ${result.total} hits`;
  });
  await check(`${retailer} page 2`, async () => {
    const result = await service.list(retailer, { query: 'milk', page: 2 });
    assert.ok(result.products.length > 0);
    assert.notEqual(result.products[0].id, results[retailer][0].id);
    return `${result.products.length} more`;
  });
  await check(`${retailer} specials`, async () => {
    const result = await service.list(retailer, { specials: true });
    assert.ok(result.products.filter((p) => p.special).length > result.products.length / 2);
    return `${result.total} specials`;
  });
  await check(`${retailer} details of products on special`, async () => {
    const { products } = await service.list(retailer, { specials: true });
    const sample = [products.find((p) => p.memberOnly), products.find((p) => !p.memberOnly), products.find((p) => p.promo)].filter(Boolean);
    for (const product of sample) await service.detail(retailer, product.id);
    return `${sample.length} opened`;
  });
  await check(`${retailer} categories (every department and its first aisle)`, async () => {
    const tree = await service.categories(retailer);
    const empty = [];
    for (const department of tree) {
      const aisle = department.children[0];
      const result = await service.list(retailer, { department: department.value, aisle: aisle?.value });
      if (!result.products.length) empty.push(`${department.name}/${aisle?.name}`);
    }
    assert.ok(empty.length <= 2, `empty: ${empty.join(', ')}`);
    return `${tree.length} departments, empty: ${empty.join(', ') || 'none'}`;
  });
  await check(`${retailer} detail`, async () => {
    const detail = await service.detail(retailer, results[retailer][0].id);
    assert.ok(detail.barcode, 'no barcode');
    return `barcode ${detail.barcode}, sections ${detail.sections.map((s) => s.title).join('/')}, ${detail.nutrition?.rows.length ?? 0} nutrition rows`;
  });
}

await check('find in other store by barcode', async () => {
  const source = results.woolworths.find((p) => /anchor/i.test(p.brand)) ?? results.woolworths[0];
  const found = await service.counterpart(source, source.barcode);
  return `${source.name} ${source.size} -> ${found.map((f) => `${f.product.name} ${f.product.size}${f.sameBarcode ? ' [same barcode]' : ''}`).slice(0, 2).join('; ') || 'nothing'}`;
});

await check('New World trolley (anonymous visitor)', async () => {
  const account = accounts.newworld;
  assert.equal((await account.status()).signedIn, false);
  const items = results.newworld.filter((p) => !p.perKg).slice(0, 2);
  await account.setStore(service.getSettings().stores.newworld);
  await account.setQuantity(items[0], 2);
  let cart = await account.setQuantity(items[1], 1);
  assert.deepEqual(cart.lines.map((l) => l.quantity).sort(), [1, 2]);
  cart = await account.setQuantity(items[0], 0);
  assert.equal(cart.lines.length, 1);
  cart = await account.setQuantity(items[1], 0);
  assert.equal(cart.lines.length, 0);
  return `added, changed and removed items at ${cart.store?.name}`;
});

await check('Woolworths trolley (signed out)', async () => {
  const account = accounts.woolworths;
  assert.equal((await account.status()).signedIn, false);
  assert.equal((await account.cart()).lines.length, 0);
  // Visitors are refused; this shows the request itself is understood.
  await assert.rejects(account.setQuantity(results.woolworths[0], 1), /banned for cart type 'GuestCart'/);
  return 'trolley readable, adding refused until signed in (as expected)';
});

await check('Everyday Rewards requests (signed out)', async () => {
  const account = accounts.woolworths;
  const refused = /not authorized|not allowed for guest/;
  await assert.rejects(account.balance(), refused);
  await assert.rejects(account.offers(), refused);
  await assert.rejects(account.boost(['none']), refused);
  const cart = await account.cartRewards();
  assert.equal(cart.eligible, false);
  return 'balance and Boosts refused until signed in; trolley rewards readable';
});

for (const retailer of RETAILERS) {
  await check(`${retailer} home page deals`, async () => {
    const deals = await service.homeDeals(retailer);
    assert.ok(deals.top.length >= 5 && deals.aisles.length >= 3);
    return `best: ${deals.top[0].name}; ${deals.aisles.length} aisle tiles`;
  });
  await check(`${retailer} everyday essentials`, async () => {
    const basics = await service.homeEssentials(retailer);
    assert.ok(basics.length >= 12);
    return `${basics.length}, from ${basics.slice(0, 4).map((p) => p.name).join(', ')}`;
  });
  await check(`${retailer} purchase history (signed out)`, async () => {
    const history = await accounts[retailer].history({ lookup: async () => [] });
    assert.deepEqual([history.buyAgain, history.purchases], [[], []]);
    return history.errors.join('; ') || 'empty';
  });
}

await check('Woolworths newer product shape (used by Buy again)', async () => {
  // The same request Buy again makes, searching by word because a visitor has no history.
  const client = createClient({ cookies: true });
  const data = await client.request('https://www.woolworths.co.nz/api/graphql?op-name=ProductSearch', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-requested-with': 'OnlineShopping.WebApp' },
    body: JSON.stringify({ operationName: 'ProductSearch', query: BUY_AGAIN_QUERY, variables: { searchInput: { byKeyword: { value: 'milk', sortBy: 'RELEVANCE', pageIndex: 0, pageSize: 8 } } } }),
  });
  const products = data.data.My.products.results.map(normalizeSummary).filter(Boolean);
  assert.ok(products.length && products.every((p) => p.priceCents > 0 && p.name && p.image && p.variantKey));
  return `${products[0].name} $${products[0].priceCents / 100}`;
});

await check('Woolworths account name request (signed out)', async () => {
  const client = createClient({ cookies: true });
  const data = await client.request('https://www.woolworths.co.nz/api/graphql?op-name=GetMeProfile', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-requested-with': 'OnlineShopping.WebApp' },
    body: JSON.stringify({ operationName: 'GetMeProfile', query: PROFILE_QUERY }),
  });
  // Refused for being a visitor, which means the request itself is understood.
  assert.ok(data.errors.some((error) => /not allowed for guest|not authorized/.test(error.message)));
  return 'refused until signed in';
});

await check('trolley for a signed-out shopper', async () => {
  const [first] = results.woolworths;
  const view = await service.setQuantity('woolworths', first, 2);
  assert.equal(view.subtotalCents, first.priceCents * 2);
  const store = (await service.stores('woolworths')).find((s) => /Karori/.test(s.name));
  await service.setStore('woolworths', store.id);
  const repriced = await service.trolley('woolworths');
  assert.equal(repriced.lines[0].quantity, 2);
  const nw = await service.setStore('newworld', service.getSettings().stores.newworld).then(() => service.setQuantity('newworld', results.newworld[0], 1));
  assert.equal(nw.lines.length, 1);
  return `${first.name} x2, still there after moving to ${store.name}`;
});

// The two shops behind the experimental Clearance tab. These only warn: the tab
// is not worth an issue a day if either shop turns GitHub's runners away.
async function look(name, run) {
  try {
    console.log(`ok    ${name}: ${await run()}`);
  } catch (error) {
    console.log(`warn  ${name}: ${error.message}`);
  }
}

await look('clearance shops', async () => {
  const result = await service.list('clearance', { query: 'chocolate' });
  assert.equal(result.notice, undefined, result.notice);
  assert.ok(['crackerjack', 'reducedtoclear'].every((shop) => result.products.some((p) => p.shop === shop)));
  assert.ok(result.products.every((p) => p.priceCents > 0 && p.name && p.url));
  return `${result.total} hits`;
});
for (const shop of ['crackerjack', 'reducedtoclear']) {
  await look(`${shop} product page`, async () => {
    const { products } = await service.list('clearance', { query: 'chocolate' });
    const sample = products.find((p) => p.shop === shop);
    const detail = await service.detail('clearance', sample.id);
    assert.ok(detail.sections.length);
    return sample.name;
  });
}

await service.flush();
process.exit(failures ? 1 : 0);
