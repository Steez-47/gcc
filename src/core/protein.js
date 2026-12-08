// Grams of protein a dollar buys. Both stores publish nutrition panels, one
// product at a time.

import { bestRateCents } from './pricing.js';
import { parseSize } from './units.js';

const positive = (value) => (Number.isFinite(value) && value >= 0 ? value : null);

/** { per100, basis: 'g'|'ml', perServe, serves }, or null if not stated. */
export function newWorldProtein(info) {
  const rows = (info?.nutrients ?? []).filter((row) => /^protein/i.test(row.nutrientTypeDescription ?? '') && row.nutrientUom === 'GRM');
  const measured = rows.find((row) => row.nutrientBasisQty === 100 && ['GRM', 'MLT'].includes(row.nutrientBasisQtyUom));
  const served = rows.find((row) => row.nutrientBasisQuantityType === 'BY_SERVING');
  const result = {
    per100: positive(measured?.qtyContained),
    basis: measured?.nutrientBasisQtyUom === 'MLT' ? 'ml' : 'g',
    perServe: positive(served?.qtyContained),
    serves: Number(info?.noServesPerPack) > 0 ? Number(info.noServesPerPack) : null,
  };
  return result.per100 === null && result.perServe === null ? null : result;
}

export function woolworthsProtein(nutrition, servings) {
  const row = nutrition?.rows.find((cells) => /^\s*protein/i.test(cells[0] ?? ''));
  if (!row) return null;
  const column = (test) => nutrition.columns.findIndex((name) => test.test(name ?? ''));
  const value = (index) => (index > 0 ? positive(parseFloat(row[index])) : null);
  const per100 = column(/100\s*(g|ml)/i);
  const result = {
    per100: value(per100),
    basis: /ml/i.test(nutrition.columns[per100] ?? '') ? 'ml' : 'g',
    perServe: value(column(/serv/i)),
    serves: Number(/per (pack|package)\D*(\d+(\.\d+)?)/i.exec(servings ?? '')?.[2]) || null,
  };
  return result.per100 === null && result.perServe === null ? null : result;
}

export function proteinPerDollar(product, protein) {
  const cents = bestRateCents(product);
  if (!protein || !(cents > 0)) return null;
  let grams = null;
  const size = parseSize(product.size);
  if (product.perKg) grams = protein.per100 === null ? null : protein.per100 * 10;
  else if (protein.per100 !== null && size?.unit === protein.basis) grams = (protein.per100 * size.total) / 100;
  else if (protein.perServe !== null && protein.serves) grams = protein.perServe * protein.serves;
  return grams === null ? null : Math.round((grams * 1000) / cents) / 10;
}
