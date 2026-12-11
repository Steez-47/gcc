import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { baysFor } from '../src/core/bays.js';
import { multibuySpecials } from '../src/core/multibuy.js';
import { createService } from '../src/core/service.js';

const entry = (id, multibuy = false) => ({ id, name: id, brand: '', size: '', priceCents: 300, perKg: false, special: true, multibuy: multibuy ? { id, qty: 2, cents: 500 } : null });

// Seven pages, with the multibuys scattered and 'b' listed twice.
const PAGES = [[entry('a'), entry('b', true)], [entry('c')], [entry('d', true), entry('b', true)], [], [entry('e', true)], [entry('f')], [entry('g', true)]];
const reader = (asked, pages = PAGES.length) => async (page) => (asked.push(page), { products: PAGES[page - 1] ?? [], total: 900, page, pages, hasMore: page < pages, store: 'S' });

test('multibuys are gathered from every page of the specials', async () => {
  const asked = [];
  const result = await multibuySpecials(reader(asked));
  assert.deepEqual(asked.sort(), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(result.products.map((p) => p.id), ['b', 'd', 'e', 'g']);
  assert.deepEqual([result.total, result.hasMore, result.capped, result.store], [4, false, false, 'S']);
});

test('a multibuy count is "at least" when not every special could be read', async () => {
  assert.equal((await multibuySpecials(async () => ({ products: [], pages: 1, capped: true }))).capped, true);
  const asked = [];
  assert.equal((await multibuySpecials(reader(asked, 500))).capped, true);
  assert.equal(asked.length, 60);
});

test('a page of specials that cannot be read is an error, not a shorter list', async () => {
  const asked = [];
  const read = reader(asked);
  await assert.rejects(multibuySpecials((page) => (page === 3 ? Promise.reject(new Error('boom')) : read(page))), /boom/);
});

test('the service filters specials to multibuys, with or without a card', async () => {
  const asked = [];
  const store = {
    setStore() {},
    setCard() {},
    lookup: async () => [],
    list: async (options) => (asked.push(options), { products: [entry('a'), entry('b', true)], total: 2, page: 1, pages: 1, hasMore: false }),
  };
  const service = await createService(await mkdtemp(path.join(tmpdir(), 'gcc-multibuy-')), { adapters: { woolworths: store, newworld: store } });

  for (const card of [true, false]) {
    await service.setCard('newworld', card);
    const result = await service.list('newworld', { specials: true, department: 'Pantry', multibuy: true });
    assert.deepEqual(result.products.map((p) => p.id), ['b']);
    assert.equal(result.hasMore, false);
  }
  // The store is asked for ordinary specials: it has no way to be asked for multibuys.
  assert.equal(asked[0].multibuy, undefined);
  assert.equal(asked[0].department, 'Pantry');

  await service.setCard('newworld', true);
  assert.equal((await service.list('newworld', { specials: true })).products.length, 2);
  await service.flush();
});

test('the multibuy filter carries into each department of the specials', () => {
  const tree = ['Pantry', 'Frozen'].map((name) => ({ name, value: name, children: [] }));
  const plan = baysFor(tree, { kind: 'specials', multibuy: true }, { specialsByDepartment: true });
  assert.deepEqual(plan.bays[0].query, { department: 'Pantry', specials: true, multibuy: true });
  assert.deepEqual(plan.bays[0].open, { kind: 'specials', department: 'Pantry', multibuy: true });
});
