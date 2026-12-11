// Check the controls that change with the contents of the trolley or the active tab.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_STORE } from '../src/core/storechoice.js';
import { createPage } from './dom.js';

const page = createPage({ appVersion: () => '2.0.0', updateState: () => null });
document.documentElement = document.createElement('html');
const { createTrolleyPanel } = await import('../src/renderer/trolley.js');
const { createSettings } = await import('../src/renderer/settings.js');

test('the empty trolley keeps budgeting available and only shows checkout and tools with items', async () => {
  const actions = [];
  const state = { retailer: 'newworld', settings: { budgetCents: 5000 } };
  const trolley = createTrolleyPanel({
    state,
    onCompare: () => actions.push('compare'),
    onSwaps: () => actions.push('swaps'),
    onBundles: () => actions.push('bundle'),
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
  assert.deepEqual(actions, ['swaps', 'compare', 'bundle']);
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
  assert.deepEqual(visible('#cart .cartTools button'), ['Swaps', 'Compare', 'Bundle']);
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
