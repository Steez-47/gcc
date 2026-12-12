// Downloaded catalogues: one JSON file per retailer, and CSV export.

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const CSV_COLUMNS = ['retailer', 'id', 'barcode', 'name', 'brand', 'size', 'category', 'price', 'was', 'member_only', 'promo', 'unit_price', 'unit', 'url'];

function csvRows(products) {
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
  return rows.join('\n');
}

// writeFile consumes the iterable with backpressure, keeping only a batch of
// formatted rows in memory. Preserve the indentation of a single JSON array.
export function* exportChunks(products, format) {
  const batch = 512;
  if (format === 'json') {
    if (!products.length) {
      yield '[]';
      return;
    }
    for (let i = 0; i < products.length; i += batch) {
      const chunk = JSON.stringify(products.slice(i, i + batch), null, 2);
      yield (i ? ',\n' : '[\n') + chunk.slice(2, -2);
    }
    yield '\n]';
  } else {
    yield CSV_COLUMNS.join(',') + '\n';
    for (let i = 0; i < products.length; i += batch) {
      yield csvRows(products.slice(i, i + batch)) + '\n';
    }
  }
}

export function toCsv(products) {
  return [...exportChunks(products, 'csv')].join('');
}

/**
 * A catalogue is tens of thousands of products and is only wanted for an export, so
 * it is read from disk when asked for and let go again. What the app shows all the
 * time (when it was made, how many) is kept apart and stays small.
 */
export function createCatalogueStore(directory) {
  const notes = new Map();
  const file = (retailer) => path.join(directory, `catalogue-${retailer}.json`);
  const metaFile = (retailer) => path.join(directory, `catalogue-${retailer}.meta.json`);

  async function read(retailer) {
    try {
      return JSON.parse(await readFile(file(retailer), 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn(`Ignoring unreadable catalogue for ${retailer}: ${error.message}`);
      return null;
    }
  }

  const summary = (catalogue) => {
    if (!catalogue) return null;
    const { products, ...rest } = catalogue;
    return { ...rest, count: products.length };
  };

  async function writeMeta(retailer, note) {
    const temp = `${metaFile(retailer)}.tmp`;
    await writeFile(temp, JSON.stringify(note));
    await rename(temp, metaFile(retailer));
  }

  return {
    /** The saved catalogue without its products, or null if there is none. */
    async status(retailer) {
      if (notes.has(retailer)) return notes.get(retailer);
      try {
        const meta = JSON.parse(await readFile(metaFile(retailer), 'utf8'));
        notes.set(retailer, meta);
        return meta;
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn(`Ignoring unreadable catalogue meta for ${retailer}: ${error.message}`);
      }
      const note = summary(await read(retailer));
      notes.set(retailer, note);
      // Backfill tiny sidecar so future runs do not have to parse the full catalogue JSON.
      if (note) writeMeta(retailer, note).catch(() => {});
      return note;
    },
    async save(retailer, catalogue, signal) {
      await mkdir(directory, { recursive: true });
      const temp = `${file(retailer)}.tmp`;
      try {
        await writeFile(temp, JSON.stringify(catalogue), { signal });
        signal?.throwIfAborted();
        await rename(temp, file(retailer));
      } catch (error) {
        await rm(temp, { force: true }).catch(() => {});
        throw error;
      }
      const note = summary(catalogue);
      await writeMeta(retailer, note);
      notes.set(retailer, note);
    },
    async products(retailers) {
      const all = await Promise.all(retailers.map(read));
      return all.flatMap((catalogue) => catalogue?.products ?? []);
    },
  };
}
