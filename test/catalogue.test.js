import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createCatalogueStore } from '../src/core/catalogue.js';

const catalogue = (count) => ({
  retailer: 'newworld',
  storeId: 's1',
  store: 'New World Test',
  downloadedAt: '2026-12-10T00:00:00.000Z',
  warnings: ['a warning'],
  products: Array.from({ length: count }, (_, index) => ({ id: String(index), name: `Product ${index}` })),
});

test('what a catalogue says about itself is kept without its products', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gcc-catalogue-'));
  const store = createCatalogueStore(directory);
  assert.equal(await store.status('newworld'), null);
  await store.save('newworld', catalogue(3));
  const status = await store.status('newworld');
  assert.equal(status.count, 3);
  assert.equal(status.store, 'New World Test');
  assert.deepEqual(status.warnings, ['a warning']);
  assert.equal('products' in status, false, 'the products are not held in memory');
});

test('the products come back from disk when an export asks for them', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gcc-catalogue-'));
  const store = createCatalogueStore(directory);
  await store.save('newworld', catalogue(2));
  assert.deepEqual((await store.products(['woolworths', 'newworld'])).map((product) => product.id), ['0', '1']);
});

test('a catalogue saved by an earlier run is read once for its summary', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gcc-catalogue-'));
  await writeFile(path.join(directory, 'catalogue-newworld.json'), JSON.stringify(catalogue(5)));
  const store = createCatalogueStore(directory);
  assert.equal((await store.status('newworld')).count, 5);
  assert.equal((await readFile(path.join(directory, 'catalogue-newworld.json'), 'utf8')).length > 0, true);
  assert.equal((await store.status('woolworths')), null);
});

test('an unreadable catalogue is ignored', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gcc-catalogue-'));
  await writeFile(path.join(directory, 'catalogue-newworld.json'), '{ not json');
  const store = createCatalogueStore(directory);
  assert.equal(await store.status('newworld'), null);
  assert.deepEqual(await store.products(['newworld']), []);
});
