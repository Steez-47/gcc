// Measure a two-shop export in a fresh Node process, separate from the memory
// used to create the catalogues. Run against another checkout with --app DIR.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values: { app }, positionals: [directory, format] } = parseArgs({
  options: { app: { type: 'string', default: process.cwd() } },
  allowPositionals: true,
});
const { createCatalogueStore, exportChunks } = await import(pathToFileURL(resolve(app, 'src/core/catalogue.js')));
const shops = ['woolworths', 'newworld'];
const perShop = 25000;

function sample(retailer, i) {
  return {
    retailer, id: retailer + i, barcode: String(90000000000 + i),
    name: `Kūmara orange, superior diced ${i} 400g`, brand: 'Vegetables New Zealand', size: '400g',
    category: 'Fruit and vegetables', subcategory: 'New Zealand produce',
    priceCents: i % 1500 + 100, wasCents: null, memberOnly: false, special: false,
    inStock: true, qtyMin: 1, qtyStep: 1, promo: '', unitPrice: { cents: 401, per: 'kg' },
    ingredients: ['carrots', 'kūmara', 'parsnips', 'basil'],
    image: `https://example.com/pics/${i}.jpg`, url: `https://example.com/products/${i}`,
  };
}

if (directory) {
  const store = createCatalogueStore(directory);
  const file = join(directory, `export.${format}`);
  const baseline = process.resourceUsage().maxRSS;
  const start = performance.now();
  let count;
  if (store.exportTo) count = await store.exportTo(shops, file, format);
  else {
    // The path used by GCC 3.0.
    const products = await store.products(shops);
    await writeFile(file, exportChunks(products, format));
    count = products.length;
  }
  const ms = performance.now() - start;
  const extraMiB = (process.resourceUsage().maxRSS - baseline) / 1024;
  assert.equal(count, perShop * shops.length);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  console.log(JSON.stringify({ extraMiB, ms, sha256: hash.digest('hex') }));
} else {
  const dir = await mkdtemp(join(tmpdir(), 'gcc-catalogues-'));
  try {
    const store = createCatalogueStore(dir);
    for (const retailer of shops) {
      const products = Array.from({ length: perShop }, (_, i) => sample(retailer, i));
      await store.save(retailer, { retailer, storeId: 's', store: 'Sample Shop', warnings: [], products });
    }
    for (const type of ['csv', 'json']) {
      const results = Array.from({ length: 3 }, () =>
        JSON.parse(execFileSync(process.execPath, [process.argv[1], '--app', app, dir, type], { encoding: 'utf8' })));
      const median = (key) => Math.round(results.map((run) => run[key]).sort((a, b) => a - b)[1]);
      assert.ok(results.every((run) => run.sha256 === results[0].sha256));
      console.log(`${type} · ${perShop * shops.length} products · median of 3 runs · ${median('extraMiB')} MiB extra peak RSS · ${median('ms')} ms`);
      console.log(results[0].sha256);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
