// Downloaded catalogues: one JSON file per retailer, and CSV export.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const CSV_COLUMNS = ['retailer', 'id', 'barcode', 'name', 'brand', 'size', 'category', 'price', 'was', 'member_only', 'promo', 'unit_price', 'unit', 'url'];

export function toCsv(products) {
  const cell = (value) => {
    let text = value == null ? '' : String(value);
    if (/^[=+\-@]/.test(text)) text = `'${text}`; // stop spreadsheets treating shop text as a formula
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const dollars = (cents) => (cents == null ? '' : (cents / 100).toFixed(2));
  const rows = products.map((p) =>
    [p.retailer, p.id, p.barcode, p.name, p.brand, p.size, p.category, dollars(p.priceCents), dollars(p.wasCents), p.memberOnly, p.promo, dollars(p.unitPrice?.cents), p.unitPrice?.per, p.url]
      .map(cell)
      .join(','),
  );
  return `${[CSV_COLUMNS.join(','), ...rows].join('\n')}\n`;
}

export function createCatalogueStore(directory) {
  const cache = new Map();
  const file = (retailer) => path.join(directory, `catalogue-${retailer}.json`);

  async function load(retailer) {
    if (!cache.has(retailer)) {
      try {
        cache.set(retailer, JSON.parse(await readFile(file(retailer), 'utf8')));
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn(`Ignoring unreadable catalogue for ${retailer}: ${error.message}`);
        cache.set(retailer, null);
      }
    }
    return cache.get(retailer);
  }

  return {
    load,
    async save(retailer, catalogue) {
      await mkdir(directory, { recursive: true });
      const temp = `${file(retailer)}.tmp`;
      await writeFile(temp, JSON.stringify(catalogue));
      await rename(temp, file(retailer));
      cache.set(retailer, catalogue);
    },
    async products(retailers) {
      const all = await Promise.all(retailers.map(load));
      return all.flatMap((catalogue) => catalogue?.products ?? []);
    },
  };
}
