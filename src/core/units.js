// Pack sizes and unit prices, normalised so the two stores can be compared.

const UNIT_FACTORS = {
  mg: ['g', 0.001],
  g: ['g', 1],
  kg: ['g', 1000],
  ml: ['ml', 1],
  l: ['ml', 1000],
  ea: ['ea', 1],
  pk: ['ea', 1],
  pack: ['ea', 1],
  each: ['ea', 1],
  sheet: ['sheet', 1],
  sheets: ['sheet', 1],
};

const SIZE_RE = /(?:(\d+)\s*x\s*)?(\d+(?:\.\d+)?)\s*(mg|kg|ml|g|l|each|ea|pack|pk|sheets|sheet)\b/i;

/** "6 x 330ml" -> { total: 1980, unit: 'ml', count: 6 }. Returns null if unknown. */
export function parseSize(text) {
  if (!text) return null;
  const match = SIZE_RE.exec(String(text));
  if (!match) return null;
  const count = match[1] ? Number(match[1]) : 1;
  const [unit, factor] = UNIT_FACTORS[match[3].toLowerCase()];
  const total = Math.round(count * Number(match[2]) * factor * 1000) / 1000;
  return total > 0 ? { total, unit, count } : null;
}

/**
 * Turns "price per measure" (e.g. 51 cents per "100g") into cents per
 * kg / litre / each, so unit prices sort correctly across measures.
 */
export function standardUnitPrice(cents, measure) {
  if (!Number.isFinite(cents) || cents <= 0 || !measure) return null;
  const text = String(measure).trim();
  // New World counts things like tea bags "per 100", with no unit at all.
  const size = parseSize(/^\d+$/.test(text) ? `${text}ea` : /^\d/.test(text) ? text : `1${text}`);
  if (!size) return null;
  const base = { ea: 1, sheet: 100 }[size.unit] ?? 1000;
  const label = { g: 'kg', ml: 'L', ea: 'ea', sheet: '100 sheets' }[size.unit];
  const each = (cents * base) / size.total;
  // Single items can cost a few cents, where rounding would hide a real difference.
  return { cents: label === 'ea' ? Math.round(each * 100) / 100 : Math.round(each), per: label };
}

const SMALL_PACK = 500; // grams

/**
 * The unit price to show: per 100g for a pack of 500g or less, which is nearer
 * to what is bought. Sorting and savings still work from the price per kg.
 */
export function shownUnitPrice(product) {
  const unit = product.unitPrice ?? null;
  if (product.perKg || unit?.per !== 'kg') return unit;
  const size = parseSize(product.size) ?? parseSize(product.name);
  return size?.unit === 'g' && size.total <= SMALL_PACK ? { cents: Math.round(unit.cents / 10), per: '100g' } : unit;
}

export const toCents = (dollars) => (Number.isFinite(dollars) ? Math.round(dollars * 100) : null);
