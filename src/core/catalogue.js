// Downloaded catalogues: one JSON file per retailer, and CSV or JSON export.

import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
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

const BATCH = 128;
const HEADER = '{"products":[\n';
const CSV_HEADER = CSV_COLUMNS.join(',') + '\n';

function* batches(products) {
  for (let i = 0; i < products.length; i += BATCH) yield products.slice(i, i + BATCH);
}

// This remains an ordinary JSON object readable by older GCC versions. A
// newline between batches lets an export read one batch of products at a time.
// JSON.stringify escapes any line breaks in the product text itself.
function* catalogueChunks({ products, ...details }) {
  yield HEADER;
  let first = true;
  for (const batch of batches(products)) {
    yield (first ? '' : ',') + JSON.stringify(batch).slice(1, -1) + '\n';
    first = false;
  }
  const tail = JSON.stringify(details).slice(1);
  yield (tail === '}' ? ']' : '],') + tail;
}

async function* readBatches(file) {
  let handle;
  try {
    handle = await open(file);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  try {
    const prefix = Buffer.alloc(HEADER.length);
    await handle.read(prefix, 0, prefix.length, 0);
    if (prefix.toString() !== HEADER) {
      // Older catalogues were stored on one line. Load only one shop at a time.
      const { products } = JSON.parse(await handle.readFile('utf8'));
      yield* batches(products);
      return;
    }
    let first = true;
    let complete = false;
    for await (const line of handle.readLines({ start: HEADER.length })) {
      if (complete) throw new Error('Unexpected text after the catalogue');
      if (line.startsWith(']')) {
        JSON.parse(HEADER + line); // Check the metadata and closing brace too.
        complete = true;
        continue;
      }
      if (!first && !line.startsWith(',')) throw new Error('Missing catalogue separator');
      const batch = JSON.parse('[' + (first ? line : line.slice(1)) + ']');
      if (!batch.length) throw new Error('Empty catalogue batch');
      yield batch;
      first = false;
    }
    if (!complete) throw new Error('The saved catalogue is incomplete. Download it again.');
  } finally {
    await handle.close();
  }
}

function formatted(batch, format, first) {
  if (format !== 'json') return csvRows(batch) + '\n';
  // Preserve the indentation of a single JSON array across shops.
  return (first ? '[\n' : ',\n') + JSON.stringify(batch, null, 2).slice(2, -2);
}

export function* exportChunks(products, format) {
  if (format !== 'json') yield CSV_HEADER;
  let first = true;
  for (const batch of batches(products)) {
    yield formatted(batch, format, first);
    first = false;
  }
  if (format === 'json') yield first ? '[]' : '\n]';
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
        await writeFile(temp, catalogueChunks(catalogue), { signal });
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
      const products = [];
      for (const retailer of retailers) {
        const catalogue = await read(retailer);
        if (catalogue) for (const product of catalogue.products) products.push(product);
      }
      return products;
    },

    /** Replace the chosen file only after every saved shop has been read. */
    async exportTo(retailers, destination, format) {
      let count = 0;
      async function* contents() {
        if (format !== 'json') yield CSV_HEADER;
        for (const retailer of retailers) {
          for await (const batch of readBatches(file(retailer))) {
            yield formatted(batch, format, !count);
            count += batch.length;
          }
        }
        if (!count) throw new Error('Download a catalogue first');
        if (format === 'json') yield '\n]';
      }
      const temp = path.join(path.dirname(destination), `.gcc-export-${randomUUID()}.tmp`);
      try {
        await writeFile(temp, contents(), { flag: 'wx' });
        await rename(temp, destination);
        return count;
      } catch (error) {
        await rm(temp, { force: true }).catch(() => {});
        throw error;
      }
    },
  };
}
