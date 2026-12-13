import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPage, settle } from './dom.js';

const calls = {
  detail: () => ({ images: [], sections: [], raw: {} }),
  priceHistory: () => ({ summary: null, verdict: { tone: '', text: 'No prices' } }),
};
const page = createPage(calls);
const { openDialog } = await import('../src/renderer/modal.js');
const { createDataDialog, createDetail } = await import('../src/renderer/dialogs.js');
const tools = page.find('#tools');
const detail = page.find('#detail');
const main = page.find('#main');
page.find('#welcome').hidden = true;
const addButton = (container) => {
  const button = document.createElement('button');
  container.append(button);
  return button;
};

test('closing a nested product returns focus to its opener and releases only that panel', async () => {
  const launch = addButton(main);
  launch.focus();
  openDialog(tools);
  const product = addButton(tools);
  product.focus();
  openDialog(detail);
  addButton(detail).focus();
  assert.equal(tools.inert, true);
  detail.close();
  assert.equal(document.activeElement, product);
  assert.equal(detail.firstChild, null);
  assert.equal(tools.inert, false);
  assert.equal(main.inert, true);
  assert.equal(tools.firstChild, product);

  // A delayed close from an earlier open must leave the new view alone.
  openDialog(detail);
  const next = addButton(detail);
  await detail.emit('close');
  assert.equal(detail.firstChild, next);
  tools.close();
  assert.equal(main.inert, true);
  detail.close();
  assert.equal(document.activeElement, launch);
  assert.equal(main.inert, false);
  assert.equal(page.find('#scrim').hidden, true);
});

test('late product and trolley lookups cannot repopulate a closed panel or register detached controls', async () => {
  const waiting = Promise.withResolvers();
  const compare = Promise.withResolvers();
  calls.compareProduct = () => compare.promise;
  const product = { retailer: 'newworld', id: 'n', name: 'Milk', priceCents: 450 };
  let controls = 0;
  let reads = 0;
  let prunes = 0;
  const trolley = {
    ensure: () => { reads++; return waiting.promise; },
    priced: (_, node) => node,
    control: () => { controls++; return document.createElement('div'); },
    prune: () => prunes++,
  };
  const open = createDetail({ trolley, viewing: () => 'woolworths' });
  const pending = open(product);
  assert.equal(detail.open, true);
  detail.close();
  waiting.resolve();
  compare.resolve({ entries: [{ kind: 'barcode', product: { ...product, retailer: 'woolworths', id: 'w' } }] });
  await pending;
  await settle();
  assert.equal(detail.firstChild, null);
  assert.equal(reads, 1);
  assert.equal(controls, 0);
  assert.equal(prunes, 1);
});

test('a long price history only builds its detailed table on request and reuses it', async () => {
  const { showHistory } = await import('../src/renderer/history.js');
  const points = Array.from({ length: 120 }, (_, i) => ({ time: 1700000000000 + i * 86400000, cents: 300 + i }));
  calls.priceHistory = () => ({
    verdict: { tone: 'fair', text: 'It has been cheaper.' },
    summary: {
      points, lowest: points[0], since: points[0].time, lastSeen: points.at(-1).time,
      highestCents: 419, usualCents: 300,
    },
  });
  const history = document.createElement('section');
  main.append(history);
  await showHistory(history, { retailer: 'newworld', id: 'rice', priceCents: 419 });
  const changes = history.querySelector('details');
  assert.equal(history.querySelector('table'), null);
  changes.open = true;
  await changes.emit('toggle');
  const rows = history.querySelectorAll('tr');
  assert.equal(rows.length, 121);
  assert.equal(rows[1].lastChild.textContent, '$4.19');
  await changes.emit('toggle');
  assert.equal(history.querySelectorAll('tr')[1], rows[1]);
  history.remove();
});

test('an expired Undo releases its action, and using it does not dismiss a newer message', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { toast } = await import('../src/renderer/ui.js');
  const box = page.find('#toast');
  const action = { label: 'Undo', run: () => toast('Restored') };
  toast('Removed', action, 500);
  t.mock.timers.tick(500);
  assert.equal(box.firstChild, null);
  toast('Removed', action, 500);
  await box.querySelector('button').click();
  t.mock.timers.tick(500);
  assert.equal(box.hidden, false);
  assert.equal(box.textContent, 'Restored');
  assert.equal(box.querySelector('button'), null);
});

test('catalogue progress leaves Cancel focused and exports wait for saved data', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const download = Promise.withResolvers();
  const exporting = Promise.withResolvers();
  let report, count = 0;
  window.gcc.onProgress = (handler) => { report = handler; };
  calls.catalogueStatus = () => ({
    woolworths: { running: false, count, warnings: [], store: 'Town', downloadedAt: '2026-12-14' },
    newworld: { running: false, count: 0, warnings: [] },
  });
  calls.downloadCatalogue = () => download.promise;
  calls.exportCatalogue = () => exporting.promise;
  const open = createDataDialog();
  open();
  await settle();
  assert.equal(page.find('.exports button').disabled, true);
  const work = page.find('#data .download button').click();
  const cancel = page.find('#data .download button');
  cancel.focus();
  assert.equal(cancel.textContent, 'Cancel');
  for (let i = 1; i <= 50; i++) report({ retailer: 'woolworths', done: i, steps: 60, label: 'Fruit', count: i * 20 });
  assert.equal(page.find('#data .download button'), cancel);
  assert.equal(document.activeElement, cancel);
  assert.equal(page.find('#data progress').value, 50);
  assert.match(page.find('.downloadStep').textContent, /Fruit/);
  count = 1000;
  download.resolve({ count });
  await work;
  assert.equal(page.find('.exports button').disabled, false);
  const save = page.find('.exports button').click();
  assert.ok(page.findAll('.exports button').every((button) => button.disabled));
  assert.match(page.find('.exports button').textContent, /Exporting CSV/);
  exporting.resolve(null);
  await save;
  assert.ok(page.findAll('.exports button').every((button) => !button.disabled));
  page.find('#data').close();
  report({ retailer: 'woolworths', done: 60, steps: 60, count });
  assert.equal(page.find('#data').firstChild, null);
});
