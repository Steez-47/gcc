// Whether two listings, usually from two stores, are the very same product. Much
// stricter than alike.js, which finds things that could stand in for each other:
// here a wrong yes tells the shopper something is cheaper elsewhere when it is a
// different thing, and a wrong no only leaves it out.

import { plain, singular } from './alike.js';
import { parseSize } from './units.js';

/** One way of writing what stores write several ways. Applied in order. */
const SPELLINGS = [
  [/\bchoc\b/g, 'chocolate'],
  [/\byogurt/g, 'yoghurt'],
  [/\b(chili|chilly)\b/g, 'chilli'],
  [/\b(barbecue|barbeque|bar-b-q)\b/g, 'bbq'],
  [/\bmayonnaise\b/g, 'mayo'],
  [/\bflavor/g, 'flavour'],
  [/\bxmas\b/g, 'christmas'],
  [/\bsalted\b/g, 'salt'],
  [/\bweet[ -]?bix\b/g, 'weetbix'],
  [/\bhokey ?pokey\b/g, 'hokeypokey'],
  [/\bwhole[ -]?meal\b/g, 'wholemeal'],
  [/\bwhole[ -]?grain\b/g, 'wholegrain'],
  [/\bn\b/g, 'and'], // "cookies n cream"
  // What kind of thing it is, which one store adds after the name and another leaves off.
  [/\b(potato|corn) (chips|crisps|snacks)\b/g, ' '],
];

/** Words that never tell one product from another. Anything not here has to be in both names. */
const SAYS_NOTHING = new Set(`
  the and a an of with in x style flavour flavoured pack packet pk bag share confectionery lolly snack
  company co ltd nz new zealand original classic
`.trim().split(/\s+/));

// Pack sizes are compared as sizes, not as words. Milligrams are left in: they
// are the strength of a medicine, which has to match like any other word.
const SIZES = /(\d+\s*x\s*)?\d+(\.\d+)?\s*(kg|ml|g|l|pk|pack|sheets|sheet|each|ea)\b/g;

const names = new WeakMap();

/** The words that say which product it is, its brand's among them. */
function wordsOf(product) {
  let found = names.get(product);
  if (found) return found;
  const name = plain(product.name);
  const brand = plain(product.brand).trim();
  let text = brand && !name.includes(brand) ? `${brand} ${name}` : name;
  for (const [pattern, to] of SPELLINGS) text = text.replace(pattern, to);
  found = new Set(
    text
      .replace(SIZES, ' ')
      .split(/[^a-z0-9]+/)
      .filter(Boolean)
      .map(singular)
      .filter((word) => !SAYS_NOTHING.has(word)),
  );
  names.set(product, found);
  return found;
}

const WEIGHT = /(\d+(?:\.\d+)?)\s*(kg|ml|g|l)\b/gi;
const TIMES = /(\d+)\s*x\s*(\d+(?:\.\d+)?)\s*(kg|ml|g|l)\b/i; // "8 x 17g"
const TIMES_AFTER = /(\d+(?:\.\d+)?)\s*(kg|ml|g|l)\s*x\s*(\d+)\b/i; // "17g x 8"
const COUNT = /\b(\d+)\s*(?:pk|pack|each|ea)\b/i;

/** What is in the pack: `{ total, unit, count }`, any of which may be unknown. */
export function packOf(product) {
  let weight = null;
  let count = null;
  for (const text of [String(product.size ?? ''), String(product.name ?? '')]) {
    const times = TIMES.exec(text);
    const after = times ? null : TIMES_AFTER.exec(text);
    const each = times ? [times[1], times[2], times[3]] : after ? [after[3], after[1], after[2]] : null;
    const last = each ? null : [...text.matchAll(WEIGHT)].at(-1);
    weight ??= each ? parseSize(`${each[0]} x ${each[1]}${each[2]}`) : last ? parseSize(last[0]) : null;
    count ??= Number(each?.[0] ?? COUNT.exec(text)?.[1]) || null;
  }
  return { total: weight?.total ?? null, unit: weight?.unit ?? null, count: weight || count > 1 ? count : null };
}

const near = (a, b) => Math.abs(a - b) <= Math.max(a, b) * 0.015; // 4 x 37.3g is sold as 149g

/** 'same' or 'other' for two pack sizes, or null when it cannot be told. */
function packs(a, b) {
  if (a.perKg) return 'same';
  const [x, y] = [packOf(a), packOf(b)];
  if (x.total && y.total) {
    if (x.unit !== y.unit) return null;
    return near(x.total, y.total) && !(x.count && y.count && x.count !== y.count) ? 'same' : 'other';
  }
  if (x.count && y.count) return x.count === y.count ? 'same' : 'other';
  // Loose fruit and the like, sold by the one: no brand, and no size on either.
  const bare = (product, pack) => !product.brand && !pack.total && !pack.count;
  return bare(a, x) && bare(b, y) ? 'same' : null;
}

const code = (barcode) => String(barcode ?? '').replace(/^0+/, '');

const sameWords = (a, b) => {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  return x.size > 0 && x.size === y.size && [...x].every((word) => y.has(word));
};

/**
 * 'barcode' or 'name' when `b` is the very product `a` is, 'size' when it is that
 * product in another size, else null.
 */
export function matchKind(a, b) {
  if (Boolean(a.perKg) !== Boolean(b.perKg)) return null;
  const pack = packs(a, b);
  // Two barcodes settle it, unless the sizes say a listing has it wrong.
  if (code(a.barcode) && code(b.barcode) && pack !== 'other') return code(a.barcode) === code(b.barcode) ? 'barcode' : null;
  if (!sameWords(a, b)) return null;
  return pack === 'same' ? 'name' : pack === 'other' ? 'size' : null;
}

/**
 * Whether `b` is close enough to be worth reading its barcode, as a number: the
 * share of words in common, or 0 for another brand or another size.
 */
export function worthChecking(a, b) {
  if (Boolean(a.perKg) !== Boolean(b.perKg) || packs(a, b) === 'other') return 0;
  const [x, y] = [wordsOf(a), wordsOf(b)];
  // Whichever side says its brand, the other must name it. The clearance shops say none.
  const [brand, other] = a.brand ? [a, y] : b.brand ? [b, x] : [null, null];
  if (brand && ![...wordsOf({ name: brand.brand })].every((word) => other.has(word))) return 0;
  const shared = [...x].filter((word) => y.has(word)).length;
  return shared / (x.size + y.size - shared || 1);
}

/** Searches likely to turn `product` up in another store, the narrowest first. */
export function searchesFor(product) {
  const brand = String(product.brand ?? '').trim();
  const name = String(product.name ?? '').replace(new RegExp(SIZES.source, 'gi'), ' ');
  const words = name.split(/\s+/).filter((word) => /[a-z0-9]/i.test(word));
  const own = brand && name.toLowerCase().startsWith(brand.toLowerCase()) ? name.slice(brand.length).split(/\s+/).filter((word) => /[a-z0-9]/i.test(word)) : words;
  const queries = brand ? [`${brand} ${own.slice(0, 2).join(' ')}`, brand] : [words.slice(0, 3).join(' '), words.slice(0, 2).join(' ')];
  return [...new Set(queries.map((query) => query.trim()).filter(Boolean))];
}
