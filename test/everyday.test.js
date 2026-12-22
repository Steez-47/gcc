// The everyday basics: typing an amount, undoing, printing a list, remembering
// the window, right-clicking and saying what is new.

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { whatsNew } from '../src/core/changelog.js';
import { takeGroups, takeList, takeText } from '../src/core/takelist.js';
import { parseQuantity } from '../src/core/units.js';
import { addContextMenu, menuFor } from '../src/main/context-menu.js';
import { placeWindow, readPlace, rememberPlace } from '../src/main/window-state.js';
import { isZoomIn } from '../src/main/zoom.js';
import { createPage, settle } from './dom.js';

const page = createPage();
const { createStepper } = await import('../src/renderer/stepper.js');
const { toast, undoLast } = await import('../src/renderer/ui.js');

const tin = { id: 'tin', name: 'Tomatoes', size: '400g', qtyMin: 1, qtyStep: 1 };
const mince = { id: 'mince', name: 'Mince', perKg: true, qtyMin: 0.3, qtyStep: 0.1 };

// ---------------------------------------------------------------- amounts

test('an amount can be typed the way people write it', () => {
  assert.equal(parseQuantity(tin, ' 12 '), 12);
  assert.equal(parseQuantity(tin, '0'), 0);
  assert.equal(parseQuantity(mince, '1.5'), 1.5);
  assert.equal(parseQuantity(mince, '1,5 kg'), 1.5);
  assert.equal(parseQuantity(mince, '750g'), 0.75);
  assert.equal(parseQuantity(mince, '750'), 0.75); // nobody means 750 kg
  for (const nonsense of ['', 'abc', '-2', '1 2', '5000']) assert.equal(parseQuantity(tin, nonsense), null, nonsense);
  assert.equal(parseQuantity(tin, '2kg'), null);
  assert.equal(parseQuantity(mince, '2 ea'), null);
});

function stepper(product, start = 1, options = {}) {
  let quantity = start;
  const sent = [];
  const node = createStepper({
    product: () => product,
    quantity: () => quantity,
    press: (direction) => sent.push(['press', direction]),
    set(next) {
      sent.push(['set', next]);
      quantity = next;
      node.refresh();
    },
    ...options,
  });
  page.body.append(node);
  const [less, count, more] = node.children;
  const type = async (text, key = 'Enter') => {
    await count.click();
    const input = count.firstChild;
    input.value = text;
    await input.emit('keydown', { key, stopPropagation() {} });
  };
  return { node, less, count, more, sent, type };
}

test('typing an amount sends it once, and Escape leaves it alone', async () => {
  const { count, sent, type, node } = stepper(tin);
  assert.equal(count.getAttribute('aria-label'), '1 of Tomatoes. Type an amount');
  await type('12');
  assert.deepEqual(sent, [['set', 12]]);
  assert.equal(count.textContent, '12');
  await type('12');
  assert.equal(sent.length, 1);
  await type('40', 'Escape');
  assert.equal(sent.length, 1);
  assert.equal(count.textContent, '12');
  await type('lots');
  assert.equal(sent.length, 1);
  assert.match(page.find('#toast').textContent, /Enter a number/);
  await type('0');
  assert.deepEqual(sent.at(-1), ['set', 0]);
  node.remove();
});

test('a typed weight goes to the nearest amount the store sells', async () => {
  const { sent, type, node } = stepper(mince, 0.5);
  await type('820g');
  assert.deepEqual(sent, [['set', 0.8]]);
  assert.match(page.find('#toast').textContent, /nearest amount sold is 0\.8 kg/);
  node.remove();
});

test('where nothing can be removed, none is not an amount', async () => {
  const { less, sent, type, node } = stepper(tin, 2, { removable: false });
  await type('0');
  assert.deepEqual(sent, []);
  assert.equal(less.getAttribute('aria-label'), 'Less Tomatoes');
  node.remove();
});

test('holding a button keeps going and tells the store once, and − never removes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { less, more, count, sent, node } = stepper(tin, 3);
  await more.emit('pointerdown', { button: 0 });
  t.mock.timers.tick(449);
  assert.equal(count.textContent, '3');
  t.mock.timers.tick(1);
  for (let i = 0; i < 4; i += 1) t.mock.timers.tick(90);
  assert.equal(count.textContent, '8');
  assert.deepEqual(sent, []);
  await more.emit('pointerup', { type: 'pointerup' });
  await more.click(); // the click a release ends with
  assert.deepEqual(sent, [['set', 8]]);
  await more.click(); // an ordinary one still counts
  assert.deepEqual(sent.at(-1), ['press', 1]);

  await less.emit('pointerdown', { button: 0 });
  t.mock.timers.tick(450);
  for (let i = 0; i < 20; i += 1) t.mock.timers.tick(90);
  await less.emit('pointerleave', { type: 'pointerleave' });
  assert.deepEqual(sent.at(-1), ['set', 1]);
  assert.equal(less.getAttribute('aria-label'), 'Remove Tomatoes');
  node.remove();
});

// ---------------------------------------------------------------- undo

test('several removals can each be undone, newest first with Ctrl+Z', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const undone = [];
  for (const name of ['milk', 'bread', 'eggs']) toast(`Removed ${name}`, { label: 'Undo', run: () => undone.push(name) });
  toast('Saved'); // a plain message does not take them away
  assert.equal(page.findAll('#toast .toastItem').length, 4);
  assert.equal(undoLast(), true);
  assert.equal(undoLast(), true);
  assert.deepEqual(undone, ['eggs', 'bread']);
  t.mock.timers.tick(10000);
  assert.equal(undoLast(), false);
  assert.equal(page.find('#toast').hidden, true);
});

test('a message waits while the pointer is on it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const box = page.find('#toast');
  toast('Removed milk', { label: 'Undo', run() {} });
  t.mock.timers.tick(9000);
  await box.emit('pointerenter');
  t.mock.timers.tick(60000);
  assert.equal(box.hidden, false);
  await box.emit('pointerleave');
  t.mock.timers.tick(2000);
  assert.equal(box.hidden, false);
  t.mock.timers.tick(600);
  assert.equal(box.hidden, true);
});

// ---------------------------------------------------------------- the list to take

const line = (name, category, quantity = 1, more = {}) => ({ product: { name, category, size: '', ...more }, quantity, totalCents: 250 * quantity });

test('the list to take is grouped in the store’s own order and says sizes once', () => {
  const lines = [line('Bread', 'Bakery', 2, { size: '700g' }), line('Apples', 'Fruit', 0.5, { perKg: true }), line('Milk 2L', 'Fridge', 1, { size: '2L' }), line('Thing', '')];
  assert.deepEqual(lines.map(takeText), ['2 × Bread 700g', '0.5 kg Apples', 'Milk 2L', 'Thing']);
  const groups = takeGroups(lines, ['Fruit', 'Fridge', 'Bakery']);
  assert.deepEqual(groups.map((group) => group.title), ['Fruit', 'Fridge', 'Bakery', 'Everything else']);
  const text = takeList({ heading: 'New World Pioneer', note: 'today', groups, price: (cents) => `$${(cents / 100).toFixed(2)}` });
  assert.match(text, /^New World Pioneer\ntoday\n\nFruit\n☐ 0\.5 kg Apples · \$1\.25\n\nFridge\n/);
  // One heading over everything says nothing.
  assert.equal(takeGroups([line('Bread', 'Bakery')])[0].title, '');
});

test('two clearance shops are two trips', () => {
  const groups = takeGroups([line('Tea', 'Pantry', 1, { shop: 'reducedtoclear' }), line('Mug', 'Kitchen', 1, { shop: 'crackerjack' })]);
  assert.deepEqual(groups.map((group) => group.title), ['CrackerJack: Kitchen', 'Reduced to Clear: Pantry']);
});

// ---------------------------------------------------------------- the window

const screens = [{ x: 0, y: 0, width: 1920, height: 1040 }, { x: 1920, y: 0, width: 1280, height: 1000 }];

test('the window opens where it was left', () => {
  const saved = { x: 2000, y: 50, width: 1000, height: 700, maximized: true };
  assert.deepEqual(placeWindow(saved, screens), saved);
});

test('a window left on a screen that has gone opens in the middle, as big as fits', () => {
  const saved = { x: 2000, y: 50, width: 2400, height: 700 };
  assert.deepEqual(placeWindow(saved, [screens[0]]), { width: 1920, height: 700, maximized: false });
  // Its title bar above the top of the screen could not be reached to move it back.
  assert.equal(placeWindow({ x: 10, y: -400, width: 900, height: 700 }, screens).x, undefined);
});

test('a window hanging off the edge is brought back in', () => {
  assert.deepEqual(placeWindow({ x: -300, y: 600, width: 1000, height: 700 }, screens), { x: 0, y: 340, width: 1000, height: 700, maximized: false });
});

test('the first window fits a small screen, whatever is in the saved file', () => {
  const small = [{ x: 0, y: 0, width: 1280, height: 720 }];
  for (const saved of [null, {}, { width: 'wide', height: 5 }, { width: 0, height: 0 }]) {
    assert.deepEqual(placeWindow(saved, small), { width: 1280, height: 720, maximized: false });
  }
});

test('the place is saved on closing, but not while minimised', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'gcc-window-')), 'window.json');
  assert.equal(readPlace(file), null);
  const listeners = {};
  const window = {
    minimized: false,
    on: (event, listener) => (listeners[event] = listener),
    getNormalBounds: () => ({ x: 5, y: 6, width: 900, height: 600 }),
    isMaximized: () => true,
    isMinimized: () => window.minimized,
    isFullScreen: () => false,
  };
  rememberPlace(window, file);
  window.minimized = true;
  listeners.close();
  assert.equal(readPlace(file), null);
  window.minimized = false;
  listeners.close();
  assert.deepEqual(readPlace(file), { x: 5, y: 6, width: 900, height: 600, maximized: true });
  writeFileSync(file, '{"x": 5, ');
  assert.equal(readPlace(file), null);
});

test('right-clicking offers what can be done there', () => {
  const labels = (items) => items.map((item) => item.label ?? '—');
  assert.deepEqual(menuFor({ isEditable: false, selectionText: ' ' }), []);
  assert.deepEqual(labels(menuFor({ isEditable: false, selectionText: 'milk' })), ['Copy']);
  const box = menuFor({ isEditable: true, editFlags: { canPaste: true } });
  assert.deepEqual(labels(box), ['Undo', 'Redo', '—', 'Cut', 'Copy', 'Paste', '—', 'Select all']);
  assert.deepEqual(box.filter((item) => item.enabled).map((item) => item.label), ['Paste']);
  // A store's own page has no buttons round it.
  const shop = menuFor({ isEditable: false }, { back: null, reload() {} });
  assert.deepEqual(labels(shop), ['Back', 'Reload']);
  assert.equal(shop[0].enabled, false);
});

test('no menu opens where there is nothing to do', () => {
  let show;
  const opened = [];
  const window = { webContents: { on: (_event, listener) => (show = listener), navigationHistory: { canGoBack: () => true, goBack() {} } } };
  addContextMenu(window, { buildFromTemplate: (items) => ({ popup: (options) => opened.push([items.length, options.window === window]) }) });
  show({}, { isEditable: false, selectionText: '' });
  assert.deepEqual(opened, []);
  show({}, { isEditable: false, selectionText: 'milk' });
  assert.deepEqual(opened, [[1, true]]);
});

test('Ctrl and = makes things bigger without Shift', () => {
  const press = { type: 'keyDown', control: true, alt: false, meta: false, shift: false, key: '=', code: 'Equal' };
  assert.ok(isZoomIn(press));
  assert.ok(isZoomIn({ ...press, key: '+', code: 'NumpadAdd' }));
  for (const other of [{ shift: true }, { alt: true }, { control: false }, { type: 'keyUp' }, { key: '-', code: 'Minus' }]) {
    assert.ok(!isZoomIn({ ...press, ...other }), JSON.stringify(other));
  }
});

// ---------------------------------------------------------------- what's new

const log = `# Changelog

## [Unreleased]

### Added

- Next thing.

## [2.0.0] - 2026-01-02

### Added

- **Undo** covers \`more\`, and [links](https://example.com) read as text
  over two lines.

### Fixed

- One fix.

## [1.0.0] - 2025-01-01

- First.

[2.0.0]: https://example.com/2
`;

test('what is new comes from the changelog for this version', () => {
  const { version, sections } = whatsNew(log, '2.0.0');
  assert.equal(version, '2.0.0');
  assert.deepEqual(sections.map((section) => section.title), ['Added', 'Fixed']);
  assert.deepEqual(sections[0].items, [[{ text: 'Undo', bold: true }, { text: ' covers more, and links read as text over two lines.', bold: false }]]);
  // A nightly has what is not released yet, and an unknown version the nearest there is.
  assert.equal(whatsNew(log, '2.0.1-nightly.5').sections[0].items[0][0].text, 'Next thing.');
  assert.equal(whatsNew(log.replace('- Next thing.\n', ''), '9.9.9').version, '2.0.0');
  assert.deepEqual(whatsNew('', '1.0.0').sections, []);
});

test('the changelog goes into the app, where What’s new reads it', () => {
  const { build } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(build.files.includes('CHANGELOG.md'));
});

test('an update is announced once, and never to someone just starting', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let version = '3.2.0';
  const calls = { appVersion: () => version, whatsNew: () => whatsNew(log, '2.0.0') };
  const before = globalThis.window.gcc;
  globalThis.window.gcc = { ...before, call: async (name) => calls[name]() };
  const store = new Map();
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) } });
  t.after(() => {
    globalThis.window.gcc = before;
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
    else delete globalThis.localStorage;
  });
  const { announceUpdate } = await import('../src/renderer/help.js');
  const said = () => (page.find('#toast').hidden ? '' : page.find('#toast').textContent);
  await announceUpdate({ firstRun: true });
  assert.equal(said(), '');
  await announceUpdate();
  assert.equal(said(), '');
  version = '3.3.0';
  await announceUpdate();
  assert.match(said(), /updated to 3\.3\.0/);
  await page.find('#toast button').click();
  await settle();
  assert.equal(page.find('#news').open, true);
  assert.match(page.find('#news').textContent, /What’s new in GCC 2\.0\.0.*Undo covers more/);
  page.find('#news').close();
  // Nightlies change every day.
  version = '3.3.1-nightly.4';
  await announceUpdate();
  assert.equal(said(), '');
});
