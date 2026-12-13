import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { planFeed, shelvesOf } from '../src/core/feed.js';
import { createHomeData } from '../src/core/home.js';
import { createService } from '../src/core/service.js';

const aisle = (name, ...shelves) => ({ name, value: name, shelves });
const TREE = [
  { name: 'Cracker Deals', value: 'Cracker Deals', children: [aisle('Deals', 'Frozen')] },
  { name: 'Pantry', value: 'Pantry', children: [aisle('Snacks', 'Muesli Bars', 'Chips', 'Popcorn'), aisle('Cereal', 'Oats')] },
  { name: 'Health', value: 'Health', children: [aisle('Shaving', "Men's Shaving", 'Aftershave'), aisle('Pregnancy & Contraception', 'Tests')] },
  { name: 'Drinks', value: 'Drinks', children: [aisle('Soft Drinks', 'Ginger Beer', 'Chips')] },
  { name: 'Beer, Wine & Cider', value: 'Beer, Wine & Cider', children: [aisle('Beer', 'Hazy')] },
  { name: 'Frozen', value: 'frozen', children: [{ name: 'Ice Cream', value: 'ice-cream' }] },
];

test('the feed offers each shelf once and keeps quiet ones out', () => {
  assert.deepEqual(shelvesOf(TREE).map((s) => s.title), ['Muesli Bars', 'Chips', 'Popcorn', 'Oats', "Men's Shaving", 'Aftershave', 'Ginger Beer', 'Ice Cream']);
});

test('the feed mixes departments, leads with a familiar shelf and holds every shelf once', () => {
  const plan = planFeed(TREE, { familiar: new Set(['Oats']), random: () => 0.5 });
  const shelves = plan.filter((entry) => entry.kind === 'shelf');
  assert.equal(shelves.length, 8);
  assert.equal(new Set(shelves.map((s) => s.title)).size, 8);
  assert.equal(shelves[0].title, 'Oats');
  assert.equal(new Set(shelves.slice(1, 5).map((s) => s.from)).size, 4);
  assert.equal(plan.filter((entry) => entry.kind === 'collection').length, 4);
});

test('the shelves a store sells most from come before the rest', () => {
  const popular = new Set(['Aftershave', 'Popcorn']);
  const shelves = planFeed(TREE, { popular, random: () => 0.5 }).filter((entry) => entry.kind === 'shelf');
  assert.deepEqual(new Set(shelves.slice(0, 2).map((s) => s.title)), popular);
  assert.equal(new Set(shelves.map((s) => s.title)).size, 8);
});

test('the feed arrives in batches without repeats, and a failure can be asked again', async () => {
  const goods = (prefix, count) => Array.from({ length: count }, (_, i) => ({ id: `${prefix}-${i}`, name: `${prefix} ${i}`, priceCents: 400, wasCents: null }));
  let broken = true;
  const asked = [];
  const adapter = {
    setStore() {},
    categories: async () => TREE,
    async list({ specials, shelf, aisle: row }) {
      if (broken) throw new Error('offline');
      if (specials) return { products: [], total: 0 };
      asked.push(shelf ?? row);
      // Every shelf also lists one shared product, and one shelf is nearly empty.
      return { products: shelf === 'Popcorn' ? goods('Popcorn', 2) : [{ id: 'shared', name: 'shared', priceCents: 1 }, ...goods(shelf ?? row, 20)] };
    },
  };
  const directory = await mkdtemp(path.join(tmpdir(), 'gcc-feed-'));
  const service = await createService(directory, { adapters: { woolworths: adapter, newworld: adapter } });

  await assert.rejects(service.homeFeed('newworld', 0), /offline/);
  broken = false;
  const seen = [];
  let cursor = 0;
  let first = null;
  while (cursor !== null) {
    const { groups, next } = await service.homeFeed('newworld', cursor);
    first ??= groups;
    seen.push(...groups);
    cursor = next;
  }
  assert.equal(seen.length, 7); // eight shelves less the thin one; no specials, so no collections
  const ids = seen.flatMap((group) => group.products.map((product) => product.id));
  assert.equal(ids.length, new Set(ids).size);
  assert.ok(seen.every((group) => group.products.length === 12));
  assert.equal(asked.length, 8);
  // Coming back to the top shows the same sections with the same products.
  assert.deepEqual((await service.homeFeed('newworld', 0)).groups, first);
});

test('an outstanding Home request cannot bring back the previous store’s shelves', async () => {
  let store = 'old';
  const hold = Promise.withResolvers();
  const started = Promise.withResolvers();
  const tree = (name) => [{ name: 'Dairy', value: 'dairy', children: [{ name, value: name }] }];
  let reads = 0;
  const home = createHomeData({
    adapters: { newworld: {
      collections: [],
      async categories() {
        reads++;
        if (store !== 'old') return tree(store);
        started.resolve();
        return hold.promise;
      },
      async list({ aisle }) {
        return { products: aisle ? Array.from({ length: 6 }, (_, id) => ({ id: aisle + id, name: aisle, priceCents: 200 })) : [] };
      },
    } },
    trolley: { status: () => ({}), view: async () => ({ lines: [] }), added: () => [] },
    storeOf: () => store,
  });
  const earlier = home.feed('newworld');
  await started.promise;
  store = 'new';
  home.forget('newworld');
  const fresh = await home.feed('newworld');
  assert.equal(fresh.groups[0].title, 'new');
  hold.resolve(tree('old'));
  assert.deepEqual(await earlier, fresh);
  assert.deepEqual(await home.feed('newworld'), fresh);
  assert.equal(reads, 2);
  store = 'old-again';
  home.forget('newworld');
  assert.equal((await home.feed('newworld')).groups[0].title, 'old-again');
});
