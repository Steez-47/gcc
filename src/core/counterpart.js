// One search for product pages, trolley comparisons and Ask GCC. Similarity
// helps choose whose barcode to read. Only matchKind decides identity.

import { available } from './compare.js';
import { brandKey, nameScore } from './match.js';
import { matchKind, searchesFor, worthChecking } from './sameitem.js';
import { CLEARANCE } from './shops.js';

const BARCODE_CHECKS = 4;
const rank = { barcode: 3, name: 2, size: 1 };
const exact = (kind) => kind === 'barcode' || kind === 'name';

async function withBarcode(service, product) {
  if (product.barcode || product.perKg) return product;
  const detail = await service.detail(product.retailer, product.id).catch(() => null);
  return detail?.barcode ? { ...product, barcode: detail.barcode } : product;
}

export async function searchOtherStore(service, product, store) {
  const mine = await withBarcode(service, product);
  const seen = new Map();
  const checked = new Set();
  let notice;
  let pages = 0;

  async function read(query, page) {
    // Keep the shopper's Clearance shop and date filters. The same supermarket
    // product can be missing dietary tags at one store.
    const result = await service.list(store, { query, page, anyDiet: store !== CLEARANCE });
    pages++;
    notice ||= result.notice;
    for (const other of result.products) {
      if (!seen.has(other.id)) seen.set(other.id, { ...other, retailer: store });
    }

    // Verify plausible names before deciding to stop searching. A first-page
    // namesake can have a different barcode on its detail page.
    if (mine.barcode && checked.size < BARCODE_CHECKS) {
      const candidates = [...seen.values()]
        .filter((other) => !other.barcode && !checked.has(other.id))
        .map((other) => ({ other, score: worthChecking(mine, other) }))
        .filter(({ score }) => score >= 0.3)
        .sort((a, b) => b.score - a.score)
        .slice(0, BARCODE_CHECKS - checked.size);
      await Promise.all(candidates.map(async ({ other }) => {
        checked.add(other.id);
        seen.set(other.id, await withBarcode(service, other));
      }));
    }
    return result.hasMore;
  }

  const found = () => [...seen.values()].some((other) => available(other) && exact(matchKind(mine, other)));
  const queries = searchesFor(mine);
  try {
    for (const query of queries) {
      const more = await read(query, 1);
      if (found()) break;
      // A second page of a specific query is more useful than paging through a whole brand.
      if (more && query === queries[0]) {
        await read(query, 2);
        if (found()) break;
      }
    }
  } catch (error) {
    if (!pages) throw error;
    notice ||= error.message;
  }

  const entries = [...seen.values()].map((other) => {
    const kind = matchKind(mine, other);
    const similarity = brandKey(mine.brand) === brandKey(other.brand) ? nameScore(mine, other) : 0;
    return { product: other, kind, sameBarcode: kind === 'barcode', similarity };
  }).filter((entry) => entry.kind || entry.similarity >= 0.4)
    .sort((a, b) => Number(available(b.product)) - Number(available(a.product))
      || (rank[b.kind] ?? 0) - (rank[a.kind] ?? 0)
      || (a.kind ? a.product.priceCents - b.product.priceCents : b.similarity - a.similarity));
  return { entries, notice };
}
