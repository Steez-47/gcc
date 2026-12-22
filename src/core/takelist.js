// The trolley as a list to take to the shop, on paper or on a phone. Things are
// put under the store's own department names. Neither store says which numbered
// aisle anything is in, so this never does either.

import { SHOP_NAMES } from './shops.js';
import { hasEach } from './units.js';

const OTHER = 'Everything else';

/** "2 × Milk 2L", "0.5 kg Onions", or "3 × Onions" when they are bought by the item. */
export function takeText({ product, quantity }) {
  const { name, size } = product;
  if (product.perKg) return `${Number(quantity.toFixed(3))} kg ${name}`;
  if (hasEach(product)) return `${quantity} × ${name}`;
  const said = size && !name.toLowerCase().includes(size.toLowerCase()) ? `${name} ${size}` : name;
  return quantity === 1 ? said : `${quantity} × ${said}`;
}

/**
 * The lines under headings, in the order the store lists its departments. There
 * is no heading when everything would be under the same one.
 */
export function takeGroups(lines, departments = []) {
  const groups = new Map();
  for (const line of lines) {
    const { shop, category } = line.product;
    const place = category || OTHER;
    // Two clearance shops are two trips.
    const title = shop ? `${SHOP_NAMES[shop]}: ${place}` : place;
    if (!groups.has(title)) groups.set(title, { title, shop: shop ?? '', place, lines: [] });
    groups.get(title).lines.push(line);
  }
  const position = (place) => {
    if (place === OTHER) return Infinity;
    const at = departments.indexOf(place);
    return at < 0 ? departments.length : at;
  };
  const sorted = [...groups.values()].sort((a, b) => a.shop.localeCompare(b.shop) || (position(a.place) === position(b.place) ? 0 : position(a.place) - position(b.place)));
  if (sorted.length === 1 && !sorted[0].shop) sorted[0].title = '';
  return sorted.map(({ title, lines: own }) => ({ title, lines: own }));
}

/** The whole list as text, for pasting into a note or a message. */
export function takeList({ heading, note, groups, price }) {
  const body = groups.map(({ title, lines }) =>
    [title, ...lines.map((line) => `☐ ${takeText(line)}${price ? ` · ${price(line.totalCents)}` : ''}`)].filter(Boolean).join('\n'),
  );
  return [[heading, note].filter(Boolean).join('\n'), ...body].join('\n\n');
}
