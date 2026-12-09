import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baysFor, countOf } from '../src/core/bays.js';

// New World's tree has shelves inside aisles; Woolworths stops at the aisle.
const newWorld = [
  { name: 'Cracker Deals', value: 'Cracker Deals', children: [{ name: 'Deals', value: 'Deals', shelves: ['Fruit', 'Meat'] }] },
  { name: 'Christmas', value: 'Christmas', children: [{ name: 'Christmas', value: 'Christmas', shelves: ['Baking', 'Cakes', 'Ham'] }] },
  {
    name: 'Pantry',
    value: 'Pantry',
    children: [
      { name: 'Pasta, Rice & Noodles', value: 'Pasta, Rice & Noodles', shelves: ['Dried Pasta', 'Rice', 'Rice'] },
      { name: 'Oil & Vinegar', value: 'Oil & Vinegar', shelves: ['Olive Oil'] },
      { name: 'Bulk Foods', value: 'Bulk Foods' },
    ],
  },
];
const woolworths = [{ name: 'Pantry', value: 'pantry', children: [{ name: 'Pasta', value: 'pasta' }, { name: 'Rice', value: 'rice' }] }];

const titles = (plan) => plan.bays.map((bay) => bay.title);

test('a department is a row of bays, one for each of its aisles', () => {
  const plan = baysFor(newWorld, { kind: 'aisle', department: 'Pantry' });
  assert.deepEqual(titles(plan), ['Pasta, Rice & Noodles', 'Oil & Vinegar', 'Bulk Foods']);
  assert.equal(plan.noun, 'aisle');
  assert.equal(plan.label, 'Aisles in Pantry');
  assert.deepEqual(plan.bays[0].query, { department: 'Pantry', aisle: 'Pasta, Rice & Noodles' });
  assert.deepEqual(plan.bays[0].open, { kind: 'aisle', department: 'Pantry', aisle: 'Pasta, Rice & Noodles' });
});

test('an aisle is a row of bays, one for each shelf, each shelf once', () => {
  const plan = baysFor(newWorld, { kind: 'aisle', department: 'Pantry', aisle: 'Pasta, Rice & Noodles' });
  assert.deepEqual(titles(plan), ['Dried Pasta', 'Rice']);
  assert.equal(plan.noun, 'shelf');
  assert.deepEqual(plan.bays[1].query, { department: 'Pantry', aisle: 'Pasta, Rice & Noodles', shelf: 'Rice' });
  assert.deepEqual(plan.bays[1].open, { kind: 'aisle', department: 'Pantry', aisle: 'Pasta, Rice & Noodles', shelf: 'Rice' });
});

test('a department with one aisle goes straight to that aisle’s shelves', () => {
  const plan = baysFor(newWorld, { kind: 'aisle', department: 'Christmas' });
  assert.deepEqual(titles(plan), ['Baking', 'Cakes', 'Ham']);
  assert.equal(plan.bays[0].query.aisle, 'Christmas');
});

test('what has nothing to split is one plain list', () => {
  assert.equal(baysFor(newWorld, { kind: 'aisle', department: 'Pantry', aisle: 'Pasta, Rice & Noodles', shelf: 'Rice' }), null); // a shelf
  assert.equal(baysFor(newWorld, { kind: 'aisle', department: 'Pantry', aisle: 'Oil & Vinegar' }), null); // one shelf
  assert.equal(baysFor(newWorld, { kind: 'aisle', department: 'Pantry', aisle: 'Bulk Foods' }), null); // no shelves
  assert.equal(baysFor(woolworths, { kind: 'aisle', department: 'pantry', aisle: 'pasta' }), null); // no third level
  assert.equal(baysFor(newWorld, { kind: 'search', query: 'milk' }), null);
  assert.equal(baysFor(newWorld, { kind: 'usuals' }), null);
  assert.equal(baysFor(newWorld, { kind: 'home' }), null);
});

test('a place that does not exist, or a tree that has not arrived, gives no bays', () => {
  assert.equal(baysFor(newWorld, { kind: 'aisle', department: 'Nope' }), null);
  assert.equal(baysFor(newWorld, { kind: 'aisle', department: 'Pantry', aisle: 'Nope' }), null);
  assert.equal(baysFor([], { kind: 'aisle', department: 'Pantry' }), null);
  assert.equal(baysFor(undefined, { kind: 'aisle', department: 'Pantry' }), null);
  assert.equal(baysFor(newWorld, null), null);
});

test('Woolworths departments still split into aisles', () => {
  const plan = baysFor(woolworths, { kind: 'aisle', department: 'pantry' });
  assert.deepEqual(titles(plan), ['Pasta', 'Rice']);
});

test('specials split by department only where the store can do that', () => {
  assert.equal(baysFor(newWorld, { kind: 'specials' }), null);
  const plan = baysFor(newWorld, { kind: 'specials' }, { specialsByDepartment: true });
  // The Christmas deals department only repeats the specials, and Christmas goes last.
  assert.deepEqual(titles(plan), ['Pantry', 'Christmas']);
  assert.equal(plan.noun, 'department');
  assert.deepEqual(plan.bays[0].query, { department: 'Pantry', specials: true });
  assert.deepEqual(plan.bays[0].open, { kind: 'specials', department: 'Pantry' });
  // One department’s specials are a list.
  assert.equal(baysFor(newWorld, { kind: 'specials', department: 'Pantry' }, { specialsByDepartment: true }), null);
});

test('counts read naturally', () => {
  assert.deepEqual([countOf(1, 'shelf'), countOf(16, 'aisle'), countOf(1200, 'shelf'), countOf(2, 'department')], ['1 shelf', '16 aisles', '1,200 shelves', '2 departments']);
});
