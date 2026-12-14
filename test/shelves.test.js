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

test('a long list keeps its order and only retains nearby controls, plus keyboard focus', async (t) => {
  let report;
  const observed = new Set();
  const active = new Set();
  let prunes = 0;
  const prev = globalThis.IntersectionObserver;
  t.after(() => {
    globalThis.IntersectionObserver = prev;
    document.activeElement = document.body;
  });
  globalThis.IntersectionObserver = class {
    constructor(callback) { report = callback; }
    observe(chunk) { observed.add(chunk); }
    disconnect() { observed.clear(); }
  };
  const container = document.createElement('div');
  const cards = Array.from({ length: 480 }, (_, i) => {
    const card = makeItem(i);
    const button = document.createElement('button');
    button.closest = (name) => name === '.item' ? card : card.parentNode;
    card.append(button);
    return card;
  });
  const shelves = createShelfChunks({
    container,
    viewport: {
      root: document.body,
      mount(item) {
        assert.ok(!active.has(item), 'only a single live set of controls per item');
        active.add(item);
        item.append(document.createElement('img'));
      },
      unmount(item) {
        active.delete(item);
        item.lastChild.remove();
      },
      prune: () => prunes++,
    },
  });
  shelves.replace(cards.slice(0, 19));
  const first = container.firstChild;
  const last = container.lastChild;
  assert.equal(observed.size, 4);
  assert.equal(active.size, 12, 'initial rows are ready synchronously');
  await container.emit('focusout', { target: cards[0].firstChild });
  assert.equal(active.size, 12, 'opening a dialog before the first measurement keeps its return target');
  report([{ target: last, isIntersecting: true }]);
  shelves.append(cards.slice(19));
  assert.equal(last.children.length, 6);
  assert.equal(last.lastChild.children.length, 2, 'topping up a visible chunk mounts its new cards');
  assert.equal(active.size, 18);
  assert.equal(observed.size, 80);
  const atEnd = container.lastChild;
  report([...observed].map((target) => ({ target, isIntersecting: target === atEnd })));
  assert.equal(prunes, 1, 'one cleanup per observer delivery');
  assert.equal(active.size, 6);
  assert.equal(container.querySelectorAll('.item').length, 480);
  assert.equal(container.querySelectorAll('img').length, 6);
  const focused = cards[479].firstChild;
  focused.focus();
  report([{ target: atEnd, isIntersecting: false }]);
  assert.equal(active.size, 6, 'an off-screen focused control stays live');
  const next = cards[0].firstChild;
  next.focus();
  await container.emit('focusout', { target: focused });
  await container.emit('focusin', { target: next });
  assert.equal(active.size, 6);
  assert.ok(active.has(cards[0]), 'a keyboard jump mounts the focused chunk immediately');
  assert.equal(prunes, 2);
  shelves.setColumns(4);
  assert.equal(document.activeElement, next);
  assert.equal(observed.size, 60);
  assert.deepEqual(container.children.flatMap((chunk) => chunk.children), cards);
  report([{ target: first, isIntersecting: true }]);
  assert.equal(active.size, 16, 'stale observer entries after resize are ignored');
  shelves.showGhosts(4, () => makeItem('ghost'));
  assert.equal(observed.size, 0);
  assert.equal(shelves.count(), 0);
  shelves.clear();
  assert.equal(container.firstChild, null);
});

test('distant Home rows retain the measured height, photo button and position while quantities are rebuilt', async (t) => {
  const { watchRows } = await import('../src/renderer/shelves.js');
  const { createTiles } = await import('../src/renderer/tiles.js');
  const prev = globalThis.IntersectionObserver;
  t.after(() => { globalThis.IntersectionObserver = prev; });
  let update;
  globalThis.IntersectionObserver = class {
    constructor(listener) { update = listener; }
    observe() {}
    disconnect() {}
  };
  const container = document.createElement('div');
  const strip = document.createElement('div');
  strip.scrollLeft = 173;
  container.append(strip);
  const product = { retailer: 'newworld', name: 'Rice', id: 'rice', priceCents: 299, wasCents: 399 };
  let quantity = 1;
  let prunes = 0;
  const trolley = {
    control() {
      const control = document.createElement('button');
      control.className = 'act';
      control.textContent = String(quantity);
      return control;
    },
    priced: (_, node) => node,
  };
  const { face, fill, trim } = createTiles({ trolley });
  const card = face(product);
  strip.append(card);
  const rows = watchRows(container, {
    root: container, mount: (node) => fill(node, product), unmount: trim,
    variableHeight: true, prune: () => prunes++,
  });
  rows.observe(strip, true);
  const photo = card.querySelector('.peek');
  assert.equal(card.querySelector('.act').textContent, '1');
  const initial = card.querySelector('.act');
  const size = { height: 416.25, top: 1200 };
  const below = { target: strip, isIntersecting: false, boundingClientRect: size, rootBounds: { bottom: 900 } };
  update([below]);
  update([{ target: strip, isIntersecting: true, boundingClientRect: size }]);
  assert.equal(card.querySelector('.act'), initial, 'a new shelf below the window is only built once');
  update([below]);
  assert.equal(strip.style.height, '416.25px');
  assert.equal(card.querySelector('.act'), null);
  assert.equal(card.querySelector('.peek'), photo);
  assert.equal(prunes, 1);
  quantity = 4;
  update([{ target: strip, isIntersecting: true, boundingClientRect: size }]);
  assert.equal(strip.style.height, '');
  assert.equal(strip.scrollLeft, 173);
  assert.equal(card.querySelector('.act').textContent, '4');
  assert.equal(card.querySelectorAll('.title').length, 1);
  assert.equal(card.querySelector('.peek'), photo);
  rows.reset();
  update([{ target: strip, isIntersecting: false, boundingClientRect: size }]);
  assert.equal(prunes, 1, 'a previous feed cannot update the new page');
});
