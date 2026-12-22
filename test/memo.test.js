import assert from 'node:assert/strict';
import test from 'node:test';
import { createMemo } from '../src/core/memo.js';
import { createNewWorld, DEFAULT_STORE } from '../src/core/newworld.js';
import { createWoolworths } from '../src/core/woolworths.js';

test('callers that arrive together share one answer', async () => {
  let runs = 0;
  const memo = createMemo(async () => (runs++, new Promise((resolve) => setTimeout(() => resolve('answer'), 20))));
  assert.deepEqual(await Promise.all([memo.get(), memo.get(), memo.get()]), ['answer', 'answer', 'answer']);
  assert.equal(runs, 1);
  assert.equal(await memo.get(), 'answer');
  assert.equal(runs, 1, 'and a good answer is kept');
});

test('each key has its own answer', async () => {
  const memo = createMemo(async (key) => `for ${key}`);
  assert.deepEqual(await Promise.all([memo.get('a'), memo.get('b')]), ['for a', 'for b']);
});

test('a failure is not remembered', async () => {
  let runs = 0;
  const memo = createMemo(async () => {
    if (++runs === 1) throw new Error('offline');
    return 'back';
  });
  await assert.rejects(memo.get(), /offline/);
  assert.equal(await memo.get(), 'back');
});

test('an answer is only kept for so long', async () => {
  let clock = 0;
  let runs = 0;
  const memo = createMemo(async () => ++runs, { ttlMs: 1000, now: () => clock });
  assert.equal(await memo.get(), 1);
  clock = 999;
  assert.equal(await memo.get(), 1);
  clock = 1000;
  assert.equal(await memo.get(), 2);
  memo.forget();
  assert.equal(await memo.get(), 3);
});

test('an answer from earlier lasts only as long as if it had been asked for then', async () => {
  let clock = 5000;
  let runs = 0;
  const memo = createMemo(async () => ++runs, { ttlMs: 1000, now: () => clock });
  memo.put('a', 'earlier', 4500);
  assert.equal(await memo.get('a'), 'earlier');
  clock = 5500;
  assert.equal(await memo.get('a'), 1);
  memo.put('a', 'earlier', 5400);
  assert.equal(await memo.get('a'), 1, 'and never replaces a newer one');
  memo.put('b', 'too old', 4500);
  assert.equal(await memo.get('b'), 2);
  memo.forget();
});

/** A New World that counts what it is asked. */
function fakeNewWorld() {
  const asked = [];
  const client = {
    async request(url) {
      asked.push(new URL(url).pathname);
      if (url.endsWith('/get-current-user')) return { access_token: 't', expires_time: '2030-01-01T01:00:00Z', current_time: '2030-01-01T00:00:00Z' };
      if (url.endsWith('/store')) return { stores: [{ id: DEFAULT_STORE, name: 'New World Test', banner: 'MNW', region: 'NI', address: '1 Road' }] };
      if (url.endsWith('/categories')) return [{ name: 'Pantry', children: [{ name: 'Pasta', children: [{ name: 'Dried' }] }] }];
      if (url.endsWith('/search/paginated/products')) return { products: [], totalHits: 0, totalPages: 0 };
      throw new Error(`unexpected ${url}`);
    },
  };
  return { adapter: createNewWorld({ client }), asked };
}

test('opening New World asks for the store list and the aisles once, however many parts want them', async () => {
  const { adapter, asked } = fakeNewWorld();
  const [stores, aisles, again] = await Promise.all([adapter.stores(), adapter.categories(), adapter.categories(), adapter.list({ query: 'milk' }), adapter.list({ query: 'eggs' })]);
  assert.equal(stores.length, 1);
  assert.equal(aisles[0].children[0].shelves[0], 'Dried');
  assert.deepEqual(aisles, again);
  assert.equal(asked.filter((path) => path.endsWith('/store')).length, 1);
  assert.equal(asked.filter((path) => path.endsWith('/categories')).length, 1);
});

test('Woolworths asks for its aisles once while they are wanted by both the window and the feed', async () => {
  const asked = [];
  const shell = { mainNavs: [{ label: 'Browse', navigationItems: [{ label: 'Department', items: [{ label: 'Pantry', url: '/shop/browse/pantry', dasFacets: [{ name: 'Dried Pasta' }] }] }] }] };
  const client = {
    cookie: () => 'token',
    clearCookies() {},
    async request(url) {
      asked.push(new URL(url).pathname);
      return url.endsWith('/shell') ? shell : {};
    },
  };
  const adapter = createWoolworths({ client });
  const [first, second] = await Promise.all([adapter.categories(), adapter.categories()]);
  assert.deepEqual(first, second);
  assert.deepEqual(first, [{ name: 'Pantry', value: 'pantry', children: [{ name: 'Dried Pasta', value: 'dried-pasta' }] }]);
  assert.equal(asked.filter((path) => path.endsWith('/shell')).length, 1);
  adapter.setStore('42');
  await adapter.categories();
  assert.equal(asked.filter((path) => path.endsWith('/shell')).length >= 2, true, 'another store, another answer');
});

test('an idle cache releases staggered entries without extending their lifetimes on hits', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  let reads = 0;
  const memo = createMemo(async (key) => ({ key, id: ++reads }), { ttlMs: 100, max: 3 });
  const first = await memo.get('milk');
  t.mock.timers.tick(60);
  await memo.get('eggs');
  assert.equal(await memo.get('milk'), first);
  t.mock.timers.tick(40);
  assert.equal(memo.size, 1);
  t.mock.timers.tick(60);
  assert.equal(memo.size, 0);
  assert.notEqual(await memo.get('milk'), first);
  memo.forget();
  assert.equal(memo.size, 0);
});

test('memo eviction favours recent hits and a store reset leaves other retailers alone', async () => {
  const memo = createMemo(async () => ({}), { max: 2 });
  const a = await memo.get('nw:milk');
  const b = await memo.get('ww:eggs');
  assert.equal(await memo.get('nw:milk'), a);
  await memo.get('nw:tea');
  assert.equal(memo.size, 2);
  assert.equal(await memo.get('nw:milk'), a);
  const refreshed = await memo.get('ww:eggs');
  assert.notEqual(refreshed, b);
  memo.forget((key) => key.startsWith('nw:'));
  assert.equal(memo.size, 1);
  assert.equal(await memo.get('ww:eggs'), refreshed);
});

test('a late failure or partial response cannot evict a fresh answer', async () => {
  for (const reject of [true, false]) {
    const first = Promise.withResolvers();
    const memo = createMemo(null);
    const old = memo.get('sale', () => first.promise, (result) => !result.notice);
    memo.forget();
    const current = await memo.get('sale', async () => ({ value: 'current' }));
    if (reject) {
      first.reject(new Error('offline'));
      await assert.rejects(old, /offline/);
    } else {
      first.resolve({ notice: 'missing supplier' });
      assert.ok((await old).notice);
    }
    assert.equal(await memo.get('sale', () => assert.fail('already cached')), current);
    await memo.get('partial', () => ({ notice: 'retry' }), (answer) => !answer.notice);
    assert.equal(memo.size, 1);
    assert.equal(await memo.get('partial', () => 'ok'), 'ok');
  }
});
