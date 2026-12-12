import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createCatalogueStore } from '../src/core/catalogue.js';
import { createClient } from '../src/core/http.js';
import { createNewWorld } from '../src/core/newworld.js';
import { createService } from '../src/core/service.js';
import { createShopTools } from '../src/core/shoptools.js';
import { createWoolworths } from '../src/core/woolworths.js';

async function tempDir() {
  return mkdtemp(path.join(tmpdir(), 'gcc-perf-test-'));
}

test('HTTP client skips wasted sleep after final attempt and fast-fails during host outage', async () => {
  let calls = 0;
  const client = createClient({
    minIntervalMs: 0,
    retries: 2,
    retryDelayMs: 5,
    fetchImpl: async () => {
      calls++;
      return new Response('down', { status: 503 });
    },
  });

  // First two failing requests retry normally (3 attempts each)
  await assert.rejects(client.request('https://outage.test/a'), /HTTP 503/);
  assert.equal(calls, 3);
  await assert.rejects(client.request('https://outage.test/b'), /HTTP 503/);
  assert.equal(calls, 6);

  // Third request during outage cooldown fails fast with 1 attempt instead of hammering 3x
  await assert.rejects(client.request('https://outage.test/c'), /HTTP 503/);
  assert.equal(calls, 7);
});

test('New World adapter deduplicates concurrent store and category requests', async () => {
  let storeCalls = 0;
  let catCalls = 0;
  const client = {
    async request(url) {
      await new Promise((r) => setTimeout(r, 10));
      if (url.endsWith('get-current-user')) return { access_token: 't', current_time: '2026-01-01T00:00:00Z', expires_time: '2026-01-01T00:30:00Z' };
      if (url.endsWith('/store')) {
        storeCalls++;
        return { stores: [{ id: 's1', banner: 'MNW', region: 'NI', name: 'New World One', address: '1 Main St' }] };
      }
      if (url.endsWith('/categories')) {
        catCalls++;
        return [{ name: 'Pantry', children: [] }];
      }
      return { products: [], totalHits: 0, totalPages: 0 };
    },
  };
  const nw = createNewWorld({ client });
  nw.setStore('s1');
  await Promise.all([nw.stores(), nw.stores(), nw.categories(), nw.categories(), nw.list({ query: 'milk' })]);
  assert.equal(storeCalls, 1);
  assert.equal(catCalls, 1);
});

test('Woolworths adapter caches stores, reuses /shell for categories, and invalidates on setStore', async () => {
  let storeCalls = 0;
  let shellCalls = 0;
  const client = {
    cookie: () => null,
    clearCookies() {},
    async request(url) {
      await new Promise((r) => setTimeout(r, 5));
      if (url.includes('/addresses/pickup-addresses')) {
        storeCalls++;
        return { storeAreas: [{ storeAddresses: [{ id: 1, name: 'City', address: '1 Queen St, Auckland' }] }] };
      }
      if (url.endsWith('/shell')) {
        shellCalls++;
        return { mainNavs: [{ label: 'Browse', navigationItems: [{ label: 'Department', items: [{ label: 'Pantry', url: '/shop/browse/pantry', dasFacets: [] }] }] }] };
      }
      return {};
    },
  };
  const ww = createWoolworths({ client });
  ww.setStore('1');
  await Promise.all([ww.stores(), ww.stores(), ww.categories(), ww.categories()]);
  assert.equal(storeCalls, 1);
  assert.equal(shellCalls, 1);

  ww.setStore('2');
  await ww.categories();
  assert.equal(shellCalls, 2);
});

test('service caches repeated list and detail calls and clears cache on setCard / setStore', async () => {
  const dir = await tempDir();
  try {
    let listCalls = 0;
    let detailCalls = 0;
    const nw = {
      setStore() {},
      setCard() {},
      lookup: async () => [],
      list: async () => {
        listCalls++;
        return { products: [{ retailer: 'newworld', id: 'p1', name: 'Milk', priceCents: 400 }], total: 1, page: 1, hasMore: false };
      },
      detail: async (id) => {
        detailCalls++;
        return { retailer: 'newworld', id, barcode: '12345678', sections: [], images: [], raw: {} };
      },
    };
    const ww = { setStore() {}, setCard() {}, lookup: async () => [], list: async () => ({ products: [], total: 0, page: 1, hasMore: false }), detail: async () => ({}) };
    const service = await createService(dir, { adapters: { woolworths: ww, newworld: nw } });

    await Promise.all([service.list('newworld', { query: 'milk' }), service.list('newworld', { query: 'milk' })]);
    await service.list('newworld', { query: 'milk' });
    assert.equal(listCalls, 1);

    await Promise.all([service.detail('newworld', 'p1'), service.detail('newworld', 'p1')]);
    await service.detail('newworld', 'p1');
    assert.equal(detailCalls, 1);

    await service.setCard('newworld', false);
    await service.list('newworld', { query: 'milk' });
    await service.detail('newworld', 'p1');
    assert.equal(listCalls, 2);
    assert.equal(detailCalls, 2);

    await service.setStore('newworld', 'other-store');
    await service.list('newworld', { query: 'milk' });
    assert.equal(listCalls, 3);

    await service.flush();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('catalogue store writes lightweight metadata sidecar for status checks', async () => {
  const dir = await tempDir();
  try {
    const store = createCatalogueStore(dir);
    await store.save('newworld', {
      retailer: 'newworld',
      storeId: 's1',
      store: 'Test Store',
      downloadedAt: '2026-12-10T00:00:00Z',
      warnings: [],
      products: [{ id: '1', name: 'Milk' }, { id: '2', name: 'Bread' }],
    });
    const metaStat = await stat(path.join(dir, 'catalogue-newworld.meta.json'));
    assert.ok(metaStat.size > 0 && metaStat.size < 500);

    // A fresh store instance reads status straight from the tiny sidecar
    const freshStore = createCatalogueStore(dir);
    const meta = await freshStore.status('newworld');
    assert.equal(meta.count, 2);
    assert.equal(meta.store, 'Test Store');
    assert.equal((await freshStore.products(['newworld'])).length, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

async function countedWoolworths(t) {
  const dir = await tempDir();
  const calls = [];
  const woolworths = createWoolworths({ client: {
    clearCookies() {},
    async request(url) {
      calls.push(url);
      return { sku: url.split('/').at(-1), price: { salePrice: 5 }, name: 'Milk' };
    },
  } });
  const service = await createService(dir, { adapters: { woolworths, newworld: { setStore() {} } } });
  t.after(async () => {
    await service.flush();
    await rm(dir, { recursive: true, force: true });
  });
  const items = Array.from({ length: 20 }, (_, i) => ({
    retailer: 'woolworths', id: String(100 + i), name: 'Milk', priceCents: 500,
  }));
  return { calls, service, items };
}

test('Ask GCC shares one saved-price check across bundles and watches, then allows a fresh check', async (t) => {
  const { calls, service, items } = await countedWoolworths(t);
  for (const item of items) await service.setWatch('woolworths', item, 200);
  const reply = await createShopTools({ service }).run('shopping_habits', {
    retailer: 'woolworths', chat: { known: new Map() },
  }, {});
  assert.equal(reply.price_watches.length, 20);
  assert.equal(new Set(calls).size, 20);
  assert.equal(calls.length, 20);
  await service.watches('woolworths');
  assert.equal(calls.length, 40);
});

test('protein ranking shares cached and in-flight product details', async (t) => {
  const { calls, service, items } = await countedWoolworths(t);
  const batch = items.slice(0, 8);
  await Promise.all(batch.slice(0, 4).map((p) => service.detail('woolworths', p.id)));
  await Promise.all([
    ...batch.slice(4).map((p) => service.detail('woolworths', p.id)),
    service.protein('woolworths', batch),
  ]);
  assert.equal(new Set(calls).size, 8);
  assert.equal(calls.length, 8);
});

test('saved prices ignore a late response for a different store and retry failed checks', async (t) => {
  const dir = await tempDir();
  const first = Promise.withResolvers();
  const product = { retailer: 'newworld', id: 'tea', name: 'Tea', priceCents: 500 };
  let calls = 0;
  const store = {
    setStore() {},
    async lookup() {
      calls++;
      if (calls === 1) return first.promise;
      if (calls === 2) throw new Error('offline');
      return [{ ...product, priceCents: 400 }];
    },
  };
  const service = await createService(dir, { adapters: { woolworths: store, newworld: store } });
  t.after(async () => {
    await service.flush();
    await rm(dir, { recursive: true, force: true });
  });
  await service.setWatch('newworld', product, 450);
  const previous = service.watches('newworld');
  await service.setStore('newworld', 'other');
  const [bundles, watches] = await Promise.all([service.bundles('newworld'), service.watches('newworld')]);
  assert.match(watches.problem, /offline/);
  assert.equal(bundles.problem, watches.problem);
  assert.equal((await service.watches('newworld')).watches[0].hit, true);
  first.resolve([product]);
  assert.equal((await previous).watches[0].product.priceCents, 400);
  assert.equal(calls, 3);
});
