// Check the controls that change with the contents of the trolley or the active tab.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_STORE } from '../src/core/storechoice.js';
import { createPage } from './dom.js';

const page = createPage({ appVersion: () => '2.0.0', updateState: () => null });
document.documentElement = document.createElement('html');
const { createTrolleyPanel } = await import('../src/renderer/trolley.js');
const { createSettings } = await import('../src/renderer/settings.js');
const { shelfArrows } = await import('../src/renderer/tiles.js');

test('shelf arrows follow scrolling, replacement products and available space', async (t) => {
  const frames = [];
  globalThis.requestAnimationFrame = (fn) => frames.push(fn);
  t.after(() => delete globalThis.requestAnimationFrame);
  const body = document.createElement('div');
  const strip = document.createElement('div');
  Object.assign(strip, { className: 'strip', clientWidth: 400, scrollWidth: 1000, scrollLeft: 0 });
  body.append(strip);
  const { node, measure } = shelfArrows(body);
  const [back, next] = node.children;
  measure();
  measure();
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.ok(!node.hidden && back.disabled && !next.disabled);
  strip.scrollLeft = 250;
  await body.emit('scroll');
  frames.shift()();
  assert.ok(!back.disabled && !next.disabled);
  strip.scrollLeft = 600;
  await body.emit('scroll');
  frames.shift()();
  assert.ok(!back.disabled && next.disabled);
  strip.clientWidth = 1000;
  measure();
  frames.shift()();
  assert.ok(node.hidden);
  body.replaceChildren();
  measure();
  frames.shift()();
  assert.ok(node.hidden);
});

test('the focused add button follows the quantity controls and both trolley counts stay in sync', () => {
  const trolley = createTrolleyPanel({ state: { retailer: 'newworld', settings: {} } });
  const product = { retailer: 'newworld', id: 'tea', name: 'Tea', priceCents: 300 };
  const show = (quantity) => trolley.show({
    retailer: 'newworld', account: {}, unavailable: [], subtotalCents: 300 * quantity,
    lines: quantity ? [{ product, quantity, totalCents: 300 * quantity }] : [],
  });
  show(0);
  const control = trolley.control(product);
  page.body.append(control);
  control.firstChild.focus();
  show(1);
  assert.equal(document.activeElement.getAttribute('aria-label'), 'Add more Tea');
  const step = control.firstChild;
  show(2);
  assert.equal(control.firstChild, step);
  assert.equal(step.querySelector('b').textContent, '2');
  assert.equal(page.find('#cart .cartCount').textContent, '2');
  assert.equal(page.find('#cart .mini em').textContent, '2');
  show(0);
  assert.equal(document.activeElement.getAttribute('aria-label'), 'Add Tea');
  assert.ok(page.find('#cart .cartCount').hidden && page.find('#cart .mini em').hidden);
  control.remove();
});

test('the empty trolley keeps budgeting available and only shows checkout and tools with items', async () => {
  const actions = [];
  const state = { retailer: 'newworld', settings: { budgetCents: 5000 } };
  const trolley = createTrolleyPanel({
    state,
    onCompare: () => actions.push('compare'),
    onSwaps: () => actions.push('swaps'),
    onBundles: () => actions.push('bundle'),
    onTake: () => actions.push('print'),
  });
  const view = { retailer: 'newworld', lines: [], account: { signedIn: false }, unavailable: [], subtotalCents: 0 };
  trolley.show(view);
  const empty = page.find('#cart .empty');
  const checkout = page.find('#cart .go');
  const tools = page.find('#cart .cartTools');
  const subtotal = page.find('#cart .sum .r');
  assert.equal(empty.hidden, false);
  assert.ok(checkout.hidden && tools.hidden && subtotal.hidden);
  assert.equal(page.find('#cart .budget progress').hidden, false);

  const product = { retailer: 'newworld', id: 'milk', name: 'Milk', priceCents: 400 };
  const full = { ...view, lines: [{ product, quantity: 1, totalCents: 400 }], subtotalCents: 400 };
  trolley.show(full);
  assert.ok(empty.hidden && !checkout.hidden && !tools.hidden && !subtotal.hidden);
  assert.equal(checkout.textContent, 'Sign in & check out');
  for (const button of tools.children) await button.click();
  assert.deepEqual(actions, ['swaps', 'compare', 'bundle', 'print']);
  trolley.show({ ...full, account: { signedIn: true } });
  assert.equal(checkout.textContent, 'Check out');
  trolley.show(view);
  assert.ok(!empty.hidden && checkout.hidden && tools.hidden && subtotal.hidden);
});

test('clearance has checkout for the relevant shop and can compare with supermarkets', () => {
  const state = { retailer: 'clearance', settings: {} };
  const trolley = createTrolleyPanel({ state });
  const product = { retailer: 'clearance', shop: 'crackerjack', id: 'tea', name: 'Tea', priceCents: 200 };
  trolley.show({ retailer: 'clearance', lines: [{ product, quantity: 1, totalCents: 200 }], account: {}, unavailable: [], subtotalCents: 200 });
  const visible = (selector) => page.findAll(selector).filter((button) => !button.hidden).map((button) => button.textContent);
  assert.deepEqual(visible('#cart .cartTools button'), ['Swaps', 'Compare', 'Bundle', 'Print']);
  assert.deepEqual(visible('#cart .go'), ['Check out at CrackerJack']);
});

test('Settings opens Shopping by default, supports keyboard navigation and opens Ask GCC directly', async () => {
  const open = createSettings({
    state: { settings: { stores: { woolworths: '', newworld: DEFAULT_STORE } } },
    assistantPanel: () => document.createElement('div'),
  });
  open();
  const tabs = page.find('#settings .tabs');
  const selected = () => tabs.children.find((tab) => tab.tabIndex === 0);
  assert.equal(selected().textContent, 'Shopping');
  await tabs.emit('keydown', { target: selected(), key: 'ArrowRight' });
  assert.equal(selected().textContent, 'Layout');
  assert.equal(document.activeElement, selected());
  assert.equal(page.find('#page-layout').hidden, false);
  assert.equal(page.find('#page-shopping').hidden, true);
  await page.find('#tab-app').click();
  assert.equal(page.find('#page-app').hidden, false);
  assert.match(page.find('#page-app').textContent, /Check for updates/);
  page.find('#settings').close();
  open('assistant');
  assert.equal(page.find('#page-assistant').hidden, false);
  assert.equal(page.find('#tab-assistant').tabIndex, 0);
  page.find('#settings').close();
});

test('Help lists the shortcuts and a click event still opens Shopping', async () => {
  const open = createSettings({
    state: { settings: { stores: { woolworths: '', newworld: DEFAULT_STORE } } },
    assistantPanel: () => document.createElement('div'),
  });
  open('help');
  assert.equal(page.find('#page-help').hidden, false);
  assert.match(page.find('#page-help .shortcuts').textContent, /Undo what was just removedCtrl \+ Z/);
  page.find('#settings').close();
  open({ type: 'click' });
  assert.equal(page.find('#page-shopping').hidden, false);
  page.find('#settings').close();
});

test('Compact is remembered, and only says the layout changed when it did', async (t) => {
  const saved = new Map();
  let changes = 0;
  const kept = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), removeItem: (key) => saved.delete(key) } });
  window.dispatchEvent = () => (changes += 1);
  t.after(() => {
    delete window.dispatchEvent;
    if (kept) Object.defineProperty(globalThis, 'localStorage', kept);
    else delete globalThis.localStorage;
  });
  const { getDensity, setDensity } = await import('../src/renderer/look.js');
  assert.equal(getDensity(), 'standard');
  setDensity('compact');
  setDensity('compact');
  assert.equal(getDensity(), 'compact');
  assert.equal(saved.get('density'), 'compact');
  setDensity('standard');
  assert.equal(getDensity(), 'standard');
  assert.equal(saved.has('density'), false);
  assert.equal(changes, 2);
});
