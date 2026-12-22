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

const SIZE_RE = /(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(mg|kg|ml|g|l|each|ea|pack|pk|sheets|sheet)\b/i;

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

// ---- loose things that can also be bought by the item
//
// `each` is { grams, min, step, size }: what one weighs on average, and how the
// product is sold by weight. It is bought by the item when it has `each` and is
// not `perKg`. Its price is then for one of average weight, kept to the fraction
// so that totals match the store's, which are worked out from the weight.

export const hasEach = (product) => product?.each?.grams > 0;

/** `product` as bought by weight (`perKg`) or by the item. */
export function inUnit(product, perKg) {
  if (!hasEach(product) || Boolean(product.perKg) === perKg) return product;
  // What the shelf says is converted, not what an account line was charged.
  const from = { ...product, ...product.shelf };
  const { grams, min, step, size } = product.each;
  const price = (cents) => (cents == null ? null : perKg ? Math.round((cents * 1000) / grams) : (cents * grams) / 1000);
  return {
    ...from,
    perKg,
    priceCents: price(from.priceCents),
    wasCents: price(from.wasCents),
    qtyMin: perKg ? min : 1,
    qtyStep: perKg ? step : 1,
    size: perKg ? size : `About ${grams}g each`,
    shelf: null,
    variantKey: undefined,
  };
}

/** `quantity` of `product`, counted as `perKg` says: in kilograms or in items. */
export function quantityIn(product, quantity, perKg) {
  if (!hasEach(product) || Boolean(product.perKg) === perKg) return quantity;
  const { grams } = product.each;
  return Math.round(perKg ? quantity * grams : (quantity * 1e6) / grams) / 1000;
}

/** The amount nearest to `quantity` that the store will sell. */
export function nearestQuantity(product, quantity) {
  if (!product.perKg) return Math.max(1, Math.round(quantity));
  const steps = Math.round((Math.max(quantity, product.qtyMin) - product.qtyMin) / product.qtyStep);
  return Number((product.qtyMin + steps * product.qtyStep).toFixed(3));
}

const MOST_KG = 99;
const MOST_ITEMS = 999;

/**
 * An amount of `product` as somebody types it: "3", or for loose food "1.5",
 * "1,5 kg" or "750g". Zero means none of it. Null when it is not an amount.
 */
export function parseQuantity(product, text) {
  const found = /^\s*(\d+(?:[.,]\d+)?|[.,]\d+)\s*(kg|g|ea|each)?\s*$/i.exec(String(text));
  if (!found) return null;
  const number = Number(found[1].replace(',', '.'));
  const unit = found[2]?.toLowerCase();
  const weight = unit === 'kg' || unit === 'g';
  if (unit && weight !== Boolean(product.perKg)) return null;
  // Nobody means 500 kg of mince.
  const grams = product.perKg && (unit === 'g' || (!unit && number >= 50));
  const quantity = grams ? number / 1000 : number;
  return quantity <= (product.perKg ? MOST_KG : MOST_ITEMS) ? quantity : null;
}

const SMALL_PACK = 500; // grams

/**
 * The unit price to show: per 100g for a pack of 500g or less, which is nearer
 * to what is bought. Sorting and savings still work from the price per kg.
 */
export function shownUnitPrice(product) {
  const unit = product.unitPrice ?? null;
  if (product.perKg || hasEach(product) || unit?.per !== 'kg') return unit;
  const size = parseSize(product.size) ?? parseSize(product.name);
  return size?.unit === 'g' && size.total <= SMALL_PACK ? { cents: Math.round(unit.cents / 10), per: '100g' } : unit;
}

export const toCents = (dollars) => (Number.isFinite(dollars) ? Math.round(dollars * 100) : null);
