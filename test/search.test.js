import assert from 'node:assert/strict';
import test from 'node:test';
import { createPage } from './dom.js';
import { bindSearch } from '../src/renderer/search.js';
import { el } from '../src/renderer/ui.js';

function setup(saved) {
  const page = createPage();
  const input = el('input', { id: 'query', value: '' });
  input.blur = () => document.body.focus();
  const box = el('div', { id: 'recent', hidden: true });
  const form = el('form', { id: 'searchForm' }, input, box);
  page.body.append(form);
  const storage = {
    getItem() { return saved; },
    setItem(key, value) { saved = value; },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  const searches = [];
  bindSearch((query) => searches.push(query));
  const type = async (value) => {
    input.value = value;
    input.focus();
    await input.emit('input');
  };
  const rows = () => page.findAll('.recentRow');
  return { page, form, box, input, searches, type, rows, storage, saved: () => JSON.parse(saved) };
}

test('recent search suggestions filter locally, keep matching buttons and let users remove one result', async () => {
  const { page, form, box, searches, type, rows, saved } = setup(JSON.stringify(['Milk chocolate', 'kūmara', 'milk 2L']));
  await type('mi');
  assert.deepEqual(rows().map((row) => row.textContent), ['Milk chocolate', 'milk 2L']);
  const first = rows()[0];
  await type('milk');
  assert.equal(first, rows()[0]);
  await form.emit('keydown', { target: document.activeElement, key: 'ArrowDown' });
  assert.equal(document.activeElement, first);
  await first.emit('keydown', { key: 'Delete' });
  assert.equal(document.activeElement, rows()[0]);
  assert.deepEqual(saved(), ['kūmara', 'milk 2L']);
  await page.find('.forgetSearch').click();
  assert.equal(box.hidden, true);
  assert.deepEqual(saved(), ['kūmara']);
  await type('kuma');
  assert.equal(rows()[0].textContent, 'kūmara');
  assert.deepEqual(searches, []);
  await rows()[0].click();
  assert.deepEqual(searches, ['kūmara']);
  assert.equal(box.hidden, true);
});

test('search tolerates malformed or unavailable storage and keeps six distinct queries', async () => {
  for (const saved of ['not JSON', '{}', '[null,5,{},false," "]']) {
    const { form, box, searches, type, rows, storage } = setup(saved);
    storage.setItem = () => { throw new Error('Full'); };
    for (const query of ['milk', 'Bread', 'beans', 'tea', 'corn', 'pasta', 'butter', 'bread']) {
      await type(query);
      await form.emit('submit');
    }
    await type('');
    assert.deepEqual(rows().map((row) => row.textContent), ['bread', 'butter', 'pasta', 'corn', 'tea', 'beans']);
    assert.equal(searches.length, 8);
    await box.querySelector('header button').click();
    assert.equal(box.hidden, true);
    assert.deepEqual(rows(), []);
  }
});

test('Escape dismisses suggestions without losing the search being typed', async () => {
  const { form, input, box, type, searches } = setup('["bread"]');
  await type('br');
  assert.equal(box.hidden, false);
  await form.emit('keydown', { key: 'Escape', target: input });
  assert.equal(input.value, 'br');
  assert.equal(box.hidden, true);
  assert.equal(document.activeElement, input);
  assert.deepEqual(searches, []);
});
