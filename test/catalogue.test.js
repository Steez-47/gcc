import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createCatalogueStore, exportChunks } from '../src/core/catalogue.js';
import { createService } from '../src/core/service.js';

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

test('batched exports preserve row order, escaping and JSON indentation across batches', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gcc-export-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'products');
  const products = catalogue(1025).products;
  products[512].name = '=Kūmara, "red"\n1kg';
  products[1024].unitPrice = { cents: 321, per: 'kg' };
  await writeFile(file, exportChunks(products, 'json'));
  assert.equal(await readFile(file, 'utf8'), JSON.stringify(products, null, 2));
  assert.equal([...exportChunks([], 'json')].join(''), '[]');

  const rows = products.map(({ id }) => `,${id},,Product ${id},,,,,,,,,,`);
  rows[512] = `,512,,"'=Kūmara, ""red""\n1kg",,,,,,,,,,`;
  rows[1024] = ',1024,,Product 1024,,,,,,,,3.21,kg,';
  const header = 'retailer,id,barcode,name,brand,size,category,price,was,member_only,promo,unit_price,unit,url';
  await writeFile(file, exportChunks(products, 'csv'));
  assert.equal(await readFile(file, 'utf8'), [header, ...rows, ''].join('\n'));
});

test('cancelling during the last page preserves the prior catalogue and metadata', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'gcc-cancel-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const store = {
    setStore() {},
    stores: async () => [],
    async catalogue({ onProgress }) {
      started.resolve();
      await finish.promise;
      onProgress({ count: 2 });
      return catalogue(2);
    },
  };
  await createCatalogueStore(dir).save('newworld', catalogue(1));
  const service = await createService(dir, { adapters: { newworld: store, woolworths: store } });
  const run = service.downloadCatalogue('newworld');
  await started.promise;
  service.cancelDownload('newworld');
  finish.resolve();
  await assert.rejects(run, /cancelled/);
  assert.equal((await service.catalogueProducts()).length, 1);
  const status = (await service.catalogueStatus()).newworld;
  assert.equal(status.running, false);
  assert.equal(status.count, 1);
  assert.equal((await service.downloadCatalogue('newworld')).count, 2);
});
