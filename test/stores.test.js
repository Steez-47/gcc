// Choosing a store at both chains.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_STORE, storeChosen } from '../src/core/storechoice.js';
import { createPage, settle } from './dom.js';

const page = createPage();
const { openPicker, showWelcome } = await import('../src/renderer/dialogs.js');

test('a store counts as chosen once the shopper, or their account, has said which', () => {
  const untouched = { stores: { woolworths: '', newworld: DEFAULT_STORE }, storePicked: {} };
  assert.equal(storeChosen(untouched, 'woolworths'), false);
  assert.equal(storeChosen(untouched, 'newworld'), false);
  // Settings saved before choices were noted, or a store taken from an account.
  const older = { stores: { woolworths: '9001', newworld: 'another' } };
  assert.equal(storeChosen(older, 'woolworths'), true);
  assert.equal(storeChosen(older, 'newworld'), true);
  // Wellington City picked on purpose is a choice like any other.
  assert.equal(storeChosen({ ...untouched, storePicked: { newworld: true } }, 'newworld'), true);
});

/** The welcome screen over a pretend store picker that takes the first store offered. */
function welcome({ broken = [], cardFails = false } = {}) {
  const chosen = {};
  const started = [];
  const cards = [];
  showWelcome({
    hasCard: () => true,
    async setCard(retailer, on) {
      cards.push([retailer, on]);
      if (cardFails) throw new Error('Disk full');
    },
    storeName: (retailer) => chosen[retailer] ?? null,
    async pickStore(retailer, done) {
      if (broken.includes(retailer)) return false;
      chosen[retailer] = `${retailer} store`;
      done();
      return true;
    },
    start: (retailer) => started.push(retailer),
  });
  const press = async (selector) => {
    const button = page.find(selector);
    assert.ok(button, `no ${selector} on the screen`);
    await button.click();
    await settle();
  };
  return { press, started, cards, starts: () => page.findAll('#welcome .start').length };
}

test('shopping starts only once both stores are chosen', async () => {
  const { press, started, starts } = welcome();
  assert.equal(starts(), 0);
  // Nothing under the welcome screen can be reached from the keyboard.
  assert.equal(page.find('#head').inert, true);

  await press('#welcome .pick');
  assert.equal(starts(), 0);
  await press('#welcome .pick');
  assert.equal(starts(), 2);
  assert.equal(page.find('#welcome .pick'), null);

  await press('#welcome .start');
  assert.deepEqual(started, ['woolworths']);
  assert.equal(page.find('#welcome').hidden, true);
  assert.equal(page.find('#head').inert, false);
});

test('a store list that will not load does not leave a new shopper stuck', async () => {
  const { press, starts } = welcome({ broken: ['woolworths'] });
  assert.equal(page.find('#welcome .skip'), null);
  await press('#welcome .pick');
  assert.equal(starts(), 0);
  await press('#welcome .skip');
  assert.equal(starts(), 2);
});

test('a shopper can start directly at the working shop after the other list fails', async () => {
  const { press, starts, started } = welcome({ broken: ['woolworths'] });
  await press('#welcome .pick');
  assert.match(page.find('.retryPick').textContent, /Retry Woolworths/);
  assert.equal(document.activeElement, page.find('#welcome .pick'));
  await press('#welcome .pick');
  assert.equal(starts(), 1);
  assert.match(page.find('#welcome .start').textContent, /New World/);
  await press('#welcome .start');
  assert.deepEqual(started, ['newworld']);
});

test('setting up asks for each membership card once its store is chosen', async () => {
  const { press, cards } = welcome();
  assert.equal(page.findAll('#welcome .cardAsk').length, 0);
  await press('#welcome .pick');
  await press('#welcome .pick');
  const asked = page.findAll('#welcome .cardAsk');
  assert.match(asked[0].textContent, /Do you have an Everyday Rewards card\?/);
  assert.match(asked[1].textContent, /Do you have a Clubcard\?/);
  const [yes, no] = asked[1].querySelectorAll('button');
  assert.equal(yes.getAttribute('aria-pressed'), 'true');
  await no.click();
  assert.deepEqual(cards, [['newworld', false]]);
  assert.equal(no.getAttribute('aria-pressed'), 'true');
  assert.equal(yes.getAttribute('aria-pressed'), 'false');
  // The same answer again is not saved twice.
  await no.click();
  assert.equal(cards.length, 1);
  await press('#welcome .start');
});

test('a card answer that cannot be saved goes back to what it was', async () => {
  const { press } = welcome({ cardFails: true });
  await press('#welcome .pick');
  const [yes, no] = page.find('#welcome .cardAsk').querySelectorAll('button');
  await no.click();
  await settle();
  assert.equal(yes.getAttribute('aria-pressed'), 'true');
  assert.match(page.find('#toast').textContent, /Disk full/);
  await press('#welcome .pick');
  await press('#welcome .start');
});

test('store picker accepts macron-free queries and keyboard navigation without selecting ambiguous results', async () => {
  const picked = [];
  const stores = [
    { id: '1', name: 'Ōtāhuhu', address: 'Main Road' },
    { id: '2', name: 'Mount Eden', address: 'Main Street' },
  ];
  openPicker({ retailer: 'newworld', stores, onPick: (id) => picked.push(id) });
  const filter = page.find('#picker input');
  const list = page.find('#picker .storeList');
  const [first, last] = list.querySelectorAll('button');
  filter.value = 'main';
  await filter.emit('input');
  await filter.emit('keydown', { key: 'Enter' });
  assert.equal(document.activeElement, first);
  await list.emit('keydown', { target: first, key: 'ArrowDown' });
  assert.equal(document.activeElement, last);
  await list.emit('keydown', { target: last, key: 'ArrowDown' });
  assert.equal(document.activeElement, filter);
  assert.deepEqual(picked, []);
  filter.value = 'otahuhu';
  await filter.emit('input');
  assert.equal(first.hidden, false);
  assert.equal(last.hidden, true);
  await filter.emit('keydown', { key: 'Enter' });
  assert.deepEqual(picked, ['1']);
});

test('retrying an unavailable store picker repopulates the same dialog and restores search focus', async () => {
  const stores = [{ id: '1', name: 'Tawa', address: 'Main Road' }];
  openPicker({ retailer: 'woolworths', stores: [], reload: async () => stores });
  const retry = page.find('#picker .plain');
  assert.equal(document.activeElement, retry);
  await retry.click();
  assert.equal(document.activeElement, page.find('#picker input'));
  assert.match(page.find('#picker .storeList').textContent, /Tawa/);
  page.find('#picker').close();
});

test('cancelling a first-run store picker focuses the same shop after the loading screen', async () => {
  showWelcome({
    hasCard: () => true,
    storeName: () => null,
    async pickStore(retailer) {
      // Replacing the focused button moves focus back to the page in Chromium.
      document.body.focus();
      openPicker({ retailer, stores: [{ id: '1', name: 'Tawa' }] });
      return true;
    },
  });
  const shop = '#welcome [data-retailer="newworld"] .pick';
  const original = page.find(shop);
  await original.click();
  assert.equal(document.activeElement, page.find('#picker input'));
  page.find('#picker').close();
  assert.notEqual(page.find(shop), original);
  assert.equal(document.activeElement, page.find(shop));
});
