// Guesses whether products in the two stores are the same thing. New World search
// results carry no barcode, so this goes on brand, pack size and name. The
// product page can then confirm a guess by barcode.

import { parseSize } from './units.js';

const NOISE = new Set(['the', 'and', 'with', 'of', 'a', 'pack', 'pk', 'x', 'ea', 'each', 'nz', 'fresh']);

const plain = (text) =>
  String(text ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '');

export const brandKey = (brand) => plain(brand).replace(/[^a-z0-9]/g, '');

export function nameTokens(product) {
  const brandWords = new Set(plain(product.brand).split(/[^a-z0-9]+/));
  const text = plain(product.name).replace(/(\d+\s*x\s*)?\d+(\.\d+)?\s*(mg|kg|ml|g|l)\b/g, ' ');
  return new Set(
    text
      .split(/[^a-z0-9]+/)
      .filter((word) => word && !brandWords.has(word) && !NOISE.has(word))
      .map((word) => (word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word)),
  );
}

const sizeOf = (product) => parseSize(product.size) ?? parseSize(product.name);

/** 0 means "not the same product"; 1 means every word matches. */
export function matchScore(a, b) {
  const brandA = brandKey(a.brand);
  if (!brandA || brandA !== brandKey(b.brand)) return 0;
  if (a.perKg !== b.perKg) return 0;
  if (!a.perKg) {
    const sizeA = sizeOf(a);
    const sizeB = sizeOf(b);
    if (!sizeA || !sizeB || sizeA.unit !== sizeB.unit) return 0;
    if (Math.abs(sizeA.total - sizeB.total) / Math.max(sizeA.total, sizeB.total) > 0.01) return 0;
    if (sizeA.count !== sizeB.count) return 0;
  }
  return nameScore(a, b);
}

/** How much of the two names (ignoring brand and size) is shared, 0 to 1. */
export function nameScore(a, b) {
  const tokensA = nameTokens(a);
  const tokensB = nameTokens(b);
  if (!tokensA.size && !tokensB.size) return 1;
  let shared = 0;
  for (const token of tokensA) if (tokensB.has(token)) shared++;
  return shared / (tokensA.size + tokensB.size - shared);
}
