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
  // Cache only tiny metadata in RAM; never pin 20,000+ products in memory after status checks.
  const metaCache = new Map();
  const file = (retailer) => path.join(directory, `catalogue-${retailer}.json`);
  const metaFile = (retailer) => path.join(directory, `catalogue-${retailer}.meta.json`);

  const summarize = (catalogue) =>
    catalogue
      ? {
          count: catalogue.products?.length ?? 0,
          downloadedAt: catalogue.downloadedAt ?? null,
          storeId: catalogue.storeId ?? null,
          store: catalogue.store ?? null,
          warnings: catalogue.warnings ?? [],
        }
      : null;

  async function load(retailer) {
    try {
      return JSON.parse(await readFile(file(retailer), 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn(`Ignoring unreadable catalogue for ${retailer}: ${error.message}`);
      return null;
    }
  }

  async function status(retailer) {
    if (metaCache.has(retailer)) return metaCache.get(retailer);
    try {
      const meta = JSON.parse(await readFile(metaFile(retailer), 'utf8'));
      metaCache.set(retailer, meta);
      return meta;
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn(`Ignoring unreadable catalogue meta for ${retailer}: ${error.message}`);
    }
    const full = await load(retailer);
    const meta = summarize(full);
    metaCache.set(retailer, meta);
    if (meta) {
      // Backfill tiny sidecar so future status checks never parse the giant catalogue JSON.
      writeFile(`${metaFile(retailer)}.tmp`, JSON.stringify(meta))
        .then(() => rename(`${metaFile(retailer)}.tmp`, metaFile(retailer)))
        .catch(() => {});
    }
    return meta;
  }

  return {
    load,
    status,
    async save(retailer, catalogue) {
      await mkdir(directory, { recursive: true });
      const temp = `${file(retailer)}.tmp`;
      await writeFile(temp, JSON.stringify(catalogue));
      await rename(temp, file(retailer));
      const meta = summarize(catalogue);
      const tempMeta = `${metaFile(retailer)}.tmp`;
      await writeFile(tempMeta, JSON.stringify(meta));
      await rename(tempMeta, metaFile(retailer));
      metaCache.set(retailer, meta);
    },
    async products(retailers) {
      const all = await Promise.all(retailers.map(load));
      return all.flatMap((catalogue) => catalogue?.products ?? []);
    },
  };
}
