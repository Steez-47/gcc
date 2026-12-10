// Choosing a store at both chains.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_STORE, storeChosen } from '../src/core/storechoice.js';
import { createPage, settle } from './dom.js';

const page = createPage();
const { showWelcome } = await import('../src/renderer/dialogs.js');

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
function welcome({ broken = [] } = {}) {
  const chosen = {};
  const started = [];
  showWelcome({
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
  return { press, started, starts: () => page.findAll('#welcome .start').length };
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
