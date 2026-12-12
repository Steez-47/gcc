// Fixed-row shelf chunking and shared picture listener behavior.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPage } from './dom.js';

createPage();
const { createShelfChunks } = await import('../src/renderer/shelves.js');
const { picture } = await import('../src/renderer/ui.js');

function styleMap(node) {
  const vars = {};
  node.style = {
    setProperty(name, value) {
      vars[name] = String(value);
    },
    getPropertyValue: (name) => vars[name] ?? '',
  };
  return vars;
}

function makeItem(id) {
  const node = document.createElement('article');
  node.className = 'item';
  node.dataset.id = String(id);
  return node;
}

test('shelf chunks group rows, top up tail chunks on append, and reuse item nodes on column reflow', () => {
  const container = document.createElement('div');
  const varsByChunk = new WeakMap();
  const origCreate = document.createElement;
  document.createElement = (tag) => {
    const node = origCreate(tag);
    varsByChunk.set(node, styleMap(node));
    return node;
  };
  try {
    const shelves = createShelfChunks({ container, chunkRows: 2 });
    shelves.setColumns(3); // 6 items per chunk

    const first = Array.from({ length: 8 }, (_, i) => makeItem(i));
    shelves.replace(first);
    assert.equal(container.children.length, 2);
    assert.deepEqual(container.children.map((c) => c.children.length), [6, 2]);
    assert.deepEqual(container.children.map((c) => varsByChunk.get(c)['--chunk-rows']), ['2', '1']);
    assert.equal(shelves.count(), 8);

    const headChunk = container.children[0];
    const more = Array.from({ length: 7 }, (_, i) => makeItem(8 + i));
    shelves.append(more);
    // Earlier chunk stays untouched; partial tail tops up 2 -> 6; remainder opens chunk 3.
    assert.equal(container.children[0], headChunk);
    assert.deepEqual(container.children.map((c) => c.children.length), [6, 6, 3]);
    assert.deepEqual(container.children.map((c) => varsByChunk.get(c)['--chunk-rows']), ['2', '2', '1']);
    assert.equal(shelves.count(), 15);

    // Reflowing to 2 columns (4 items per chunk) moves the exact same item nodes in order.
    const beforeNodes = [...first, ...more];
    assert.equal(shelves.setColumns(2), true);
    assert.equal(shelves.setColumns(2), false);
    assert.deepEqual(container.children.map((c) => c.children.length), [4, 4, 4, 3]);
    assert.deepEqual(container.children.map((c) => varsByChunk.get(c)['--chunk-rows']), ['2', '2', '2', '2']);
    const afterNodes = container.children.flatMap((chunk) => chunk.children);
    assert.equal(afterNodes.length, beforeNodes.length);
    for (let i = 0; i < beforeNodes.length; i++) assert.equal(afterNodes[i], beforeNodes[i]);

    // Ghosts occupy one chunk and a subsequent append replaces them cleanly.
    shelves.showGhosts(4, () => {
      const ghost = document.createElement('div');
      ghost.className = 'item ghost';
      return ghost;
    });
    assert.equal(shelves.count(), 0);
    assert.equal(container.children.length, 1);
    assert.equal(container.children[0].children.length, 4);

    shelves.append([makeItem(99)]);
    assert.equal(shelves.count(), 1);
    assert.equal(container.children[0].children[0].dataset.id, '99');

    shelves.replace([]);
    assert.equal(shelves.count(), 0);
    assert.equal(container.children.length, 0);

    shelves.append([makeItem(100)]);
    assert.equal(container.firstChild.firstChild.dataset.id, '100');
    shelves.clear();
    assert.equal(shelves.count(), 0);
  } finally {
    document.createElement = origCreate;
  }
});

test('picture shares module-level load/error listeners and skips listeners for already-decoded images', async () => {
  const first = picture('https://example.com/a.png', 'A');
  const second = picture('https://example.com/b.png', 'B');
  assert.equal(first.classList.contains('pending'), true);
  assert.equal(first.listeners.load.length, 1);
  assert.equal(first.listeners.error.length, 1);
  // Both images share the exact same handler function references (zero per-image closures).
  assert.equal(first.listeners.load[0], second.listeners.load[0]);
  assert.equal(first.listeners.error[0], second.listeners.error[0]);

  await first.emit('load');
  assert.equal(first.classList.contains('pending'), false);
  await second.emit('error');
  assert.equal(second.classList.contains('missing'), true);

  const missing = picture('', 'None');
  assert.equal(missing.classList.contains('missing'), true);
  assert.equal(missing.listeners.load, undefined);

  // Already-complete cached image skips .pending and attaches no dead listeners.
  const origCreate = document.createElement;
  document.createElement = (tag) => {
    const node = origCreate(tag);
    node.complete = true;
    node.naturalWidth = 200;
    return node;
  };
  try {
    const cached = picture('https://example.com/cached.png', 'Cached');
    assert.equal(cached.classList.contains('pending'), false);
    assert.equal(cached.listeners.load, undefined);
    assert.equal(cached.listeners.error, undefined);
  } finally {
    document.createElement = origCreate;
  }
});
