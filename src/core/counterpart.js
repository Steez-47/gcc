// One search for product pages, trolley comparisons and Ask GCC. Similarity
// helps choose whose barcode to read. Only matchKind decides identity.

import { available } from './compare.js';
import { brandKey, nameScore } from './match.js';
import { barcodeDigits, matchKind, searchesFor, worthChecking } from './sameitem.js';
import { CLEARANCE } from './shops.js';

const BARCODE_CHECKS = 4;
const rank = { barcode: 3, name: 2, size: 1 };

async function withBarcode(service, product) {
  if (product.barcode || product.perKg) return product;
  const detail = await service.detail(product.retailer, product.id).catch(() => null);
  return detail?.barcode ? { ...product, barcode: detail.barcode } : product;
}

export async function searchOtherStore(service, product, store) {
  const mine = await withBarcode(service, product);
  const seen = new Map();
  const checked = new Set();
  // New barcode data replaces the listing object. Cache only the identity
  // check, since eligibility for a name fallback changes after a detail call.
  const kinds = new Map();
  // When we have a source barcode, only fall back to a name match after
  // attempting to verify the other listing. A search budget is not evidence.
  function kindOf(other) {
    if (!kinds.has(other)) kinds.set(other, matchKind(mine, other));
    const kind = kinds.get(other);
    if (kind === 'name' && mine.barcode && !other.barcode && !checked.has(other.id)) return null;
    return kind;
  }

  let notice;
  let pages = 0;

  async function read(query, page) {
    // Keep the shopper's Clearance shop and date filters. The same supermarket
    // product can be missing dietary tags at one store.
    const result = await service.list(store, { query, page, anyDiet: store !== CLEARANCE });
    pages++;
    notice ||= result.notice;
    for (const other of result.products) {
      const prior = seen.get(other.id);
      if (!prior || (!prior.barcode && other.barcode)) seen.set(other.id, { ...other, retailer: store });
    }

    // Verify plausible names before deciding to stop searching. A first-page
    // namesake can have a different barcode on its detail page.
    // A barcode search can return a completely different title. Give its own
    // results a bounded set of checks even if name searches used theirs up.
    const byCode = query === barcodeDigits(mine.barcode) && /^\d{8,14}$/.test(query);
    const remaining = byCode ? BARCODE_CHECKS : BARCODE_CHECKS - checked.size;
    if (mine.barcode && remaining > 0) {
      const pool = byCode ? result.products.map(({ id }) => seen.get(id)) : [...seen.values()];
      const candidates = pool
        .filter((other) => !other.barcode && !checked.has(other.id))
        .map((other) => ({ other, score: byCode ? 1 : worthChecking(mine, other) }))
        .filter(({ score }) => score >= 0.3)
        .sort((a, b) => b.score - a.score)
        .slice(0, remaining);
      await Promise.all(candidates.map(async ({ other }) => {
        checked.add(other.id);
        seen.set(other.id, await withBarcode(service, other));
      }));
    }
    return result.hasMore;
  }

  const found = () => {
    let fallback = null;
    for (const other of seen.values()) {
      if (!available(other)) continue;
      const kind = kindOf(other);
      if (kind === 'barcode') return kind;
      if (kind === 'name') fallback = kind;
    }
    return fallback;
  };
  const queries = searchesFor(mine);
  try {
    for (const query of queries) {
      const more = await read(query, 1);
      let match = found();
      if (!match && more && query === queries[0]) {
        await read(query, 2);
        match = found();
      }
      if (match) {
        // Skip broader name searches, but give a verified listing priority.
        const barcode = barcodeDigits(mine.barcode);
        if (match === 'name' && query !== barcode && queries.includes(barcode)) await read(barcode, 1);
        break;
      }
    }
  } catch (error) {
    if (!pages) throw error;
    notice ||= error.message;
  }

  const brand = brandKey(mine.brand);
  const entries = [...seen.values()].map((other) => {
    const kind = kindOf(other);
    const similarity = brand === brandKey(other.brand) ? nameScore(mine, other) : 0;
    return { product: other, kind, sameBarcode: kind === 'barcode', similarity };
  }).filter((entry) => entry.kind || entry.similarity >= 0.4)
    .sort((a, b) => Number(available(b.product)) - Number(available(a.product))
      || (rank[b.kind] ?? 0) - (rank[a.kind] ?? 0)
      || (a.kind ? a.product.priceCents - b.product.priceCents : b.similarity - a.similarity));
  return { entries, notice };
}
