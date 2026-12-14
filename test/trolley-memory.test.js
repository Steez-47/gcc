import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPage } from './dom.js';
import { createTrolleyMemory } from '../src/renderer/trolley-memory.js';

const retailer = 'newworld';
const milk = { id: 'milk', name: 'Milk', retailer, priceCents: 450 };
const apples = { id: 'apples', name: 'Apples', perKg: true, quantity: 0.75 };
const later = 'later:newworld';
const receipt = 'receipt:newworld:shop:true:false';
const view = { retailer, account: {}, store: { id: 'shop' }, lines: [{ product: milk, quantity: 1, totalCents: 450 }] };

function setup(t, items = [], history = []) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = createPage({ savedProduct: () => milk });
  const data = new Map([[later, JSON.stringify(items)], [receipt, JSON.stringify(history)]]);
  const storage = {
    getItem(key) {
      if (this.blockRead) throw new Error('Unavailable');
      return data.get(key);
    },
    setItem(key, value) {
      if (this.blockWrite) throw new Error('Full');
      data.set(key, value);
    },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  const updates = [];
  const memory = createTrolleyMemory({
    state: {},
    async setQuantity(product, quantity) {
      if (storage.rejectUpdate) throw new Error('Offline');
      updates.push(quantity);
      return true;
    },
    quantityOf: () => updates.at(-1) ?? 0,
    renderPanel: () => memory.draw(retailer),
  });
  return { memory, storage, data, updates, page };
}

test('malformed rows do not hide valid saved weights or produce false price changes', (t) => {
  const { memory, data } = setup(t, [
    null, {}, { ...apples, quantity: '1' }, { ...apples, perKg: 'false' }, { ...apples, id: 5 }, apples,
  ], [null, {}, ['milk', false, 1, 400], ['milk', false, 1, '600']]);
  memory.record(view);
  memory.draw(retailer);
  assert.match(memory.later.textContent, /Saved for later \(1\)Apples · 0.75 kg/);
  assert.match(memory.changes.textContent, /Milk · \$4.00 → \$4.50/);
  assert.deepEqual(JSON.parse(data.get(receipt)), [['milk', false, 1, 450]]);
});

test('read failures never replace existing records and both lists recover on retry', async (t) => {
  const { memory, storage, updates, data } = setup(t, [apples], [['milk', false, 1, 400]]);
  storage.blockRead = true;
  memory.draw(retailer);
  memory.record(view);
  await memory.save(milk, 1);
  assert.deepEqual(updates, []);
  assert.deepEqual(JSON.parse(data.get(later)), [apples]);
  storage.blockRead = false;
  memory.record(view);
  await memory.save(milk, 1);
  assert.match(memory.changes.textContent, /0.50 more/);
  assert.match(memory.later.textContent, /Saved for later \(2\)/);
  assert.deepEqual(updates, [0]);
});

test('failed writes preserve trolley contents and allow retrying restore without adding twice', async (t) => {
  const { memory, storage, updates, data } = setup(t);
  storage.blockWrite = true;
  await memory.save(milk, 2);
  assert.deepEqual(updates, []);
  assert.equal(data.get(later), '[]');
  storage.blockWrite = false;
  await memory.save(milk, 2);
  storage.blockWrite = true;
  await memory.later.querySelector('button').click();
  assert.equal(memory.later.hidden, false);
  storage.blockWrite = false;
  await memory.later.querySelector('button').click();
  assert.deepEqual(updates, [0, 2]);
  assert.equal(data.get(later), '[]');
  assert.equal(memory.later.hidden, true);
});

test('a rejected trolley removal leaves saved controls usable after retrying the same save', async (t) => {
  const { memory, storage, updates, page } = setup(t);
  storage.rejectUpdate = true;
  await memory.save(milk, 1);
  assert.match(page.find('#toast').textContent, /could not confirm/);
  storage.rejectUpdate = false;
  await memory.save(milk, 1);
  await memory.later.querySelector('button').click();
  assert.deepEqual(updates, [0, 1]);
  assert.equal(memory.later.hidden, true);
});

test('receipt writes retry without losing the prior session comparison', (t) => {
  const { memory, storage, data } = setup(t, [], [['milk', false, 1, 400]]);
  data.set(later, '[broken');
  storage.blockWrite = true;
  memory.record(view);
  memory.draw(retailer);
  assert.equal(memory.later.hidden, true);
  assert.match(memory.changes.textContent, /0.50 more/);
  assert.deepEqual(JSON.parse(data.get(receipt)), [['milk', false, 1, 400]]);
  storage.blockWrite = false;
  memory.record(view);
  memory.draw(retailer);
  assert.match(memory.changes.textContent, /0.50 more/);
  assert.deepEqual(JSON.parse(data.get(receipt)), [['milk', false, 1, 450]]);
});

test('a repeated trolley reply keeps the price-change panel and skips a duplicate receipt write', (t) => {
  const { memory, storage, data } = setup(t, [], [['milk', false, 1, 400]]);
  const writes = t.mock.method(storage, 'setItem');
  memory.record(view);
  memory.draw(retailer);
  memory.changes.open = true;
  const summary = memory.changes.firstChild;
  memory.record(structuredClone(view));
  memory.draw(retailer);
  assert.equal(writes.mock.callCount(), 1);
  assert.equal(memory.changes.firstChild, summary);
  assert.ok(memory.changes.open);
  const renamed = { ...view.lines[0], product: { ...milk, name: 'Milk 2L' } };
  memory.record({ ...view, lines: [renamed] });
  memory.draw(retailer);
  assert.match(memory.changes.textContent, /Milk 2L/);
  assert.equal(writes.mock.callCount(), 1);
  memory.record({ ...view, lines: [{ ...renamed, quantity: 2, totalCents: 900 }] }, true);
  memory.draw(retailer);
  assert.equal(memory.changes.hidden, true);
  assert.equal(writes.mock.callCount(), 2);
  assert.deepEqual(JSON.parse(data.get(receipt)), [['milk', false, 2, 900]]);
});
