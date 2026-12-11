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
  [/\bice[ -]?cream\b/g, 'icecream'],
  [/\bsoft[ -]?drinks?\b/g, 'softdrink'],
  [/\bcrisps?\b/g, 'chips'],
  [/\bpotato chips\b/g, 'chips'],
  [/\btoilet (rolls?|paper|tissues?)\b/g, 'toiletpaper'],
];

/** Words that never tell one product from another. Anything not here has to be in both names. */
const SAYS_NOTHING = new Set(`
  the and a an of with in x style flavour flavoured pack packet pk bag share confectionery lolly snack
  company co ltd nz new zealand
`.trim().split(/\s+/));

// Pack sizes are compared as sizes, not as words. Milligrams are left in: they
// are the strength of a medicine, which has to match like any other word.
const SIZES = /(?:\d+\s*x\s*)?\d+(?:\.\d+)?\s*(?:kg|ml|g|l|pk|pack|sheets?|each|ea)\b/g;

// Use the same spelling for stripping sizes from names and measuring the pack.
const measures = (text) => String(text ?? '').toLowerCase()
  .replace(/×/g, 'x')
  .replace(/(\d)\s*[- ]?\s*(kilograms?|kgs?|grams?|gms?|millilitres?|mls?|litres?|ltrs?|packs?|pks?|sheets?)\b/g,
    (_, n, unit) => n + (unit.startsWith('k') ? 'kg' : { g: 'g', m: 'ml', l: 'l', p: 'pk', s: 'sheets' }[unit[0]]))
  .replace(/(\d+(?:\.\d+)?)\s*(kg|ml|g|l|sheets?)\s*x\s*(\d+)\s*(?:pk|pack)?\b/g, '$3 x $1$2');

const names = new WeakMap();

/** The words that say which product it is, its brand's among them. */
function wordsOf(product) {
  let found = names.get(product);
  if (found) return found;
  const name = measures(plain(product.name));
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

const WEIGHT = /(\d+(?:\.\d+)?)\s*(kg|ml|g|l|sheets?)\b/g;
const TIMES = /(\d+)\s*x\s*(\d+(?:\.\d+)?)\s*(kg|ml|g|l|sheets?)\b/;
const COUNT = /\b(\d+)\s*(?:pk|pack|each|ea)\b/;

/** What is in the pack: `{ total, unit, count }`, any of which may be unknown. */
export function packOf(product) {
  const texts = [measures(product.size), measures(product.name)];
  // A separate size field can describe one can while the title says "6 x 330ml".
  const multi = texts.map((text) => TIMES.exec(text)).find(Boolean);
  const single = texts.map((text) => [...text.matchAll(WEIGHT)].at(-1)).find(Boolean);
  const weight = parseSize((multi ?? single)?.[0]);
  const count = multi ? Number(multi[1]) : texts.map((text) => Number(COUNT.exec(text)?.[1])).find((n) => n > 1);
  return { total: weight?.total ?? null, unit: weight?.unit ?? null, count: count || null };
}

// Permit rounding the total of a multipack (4 x 37.3g sold as 149g), not a different pack.
const near = (a, b) => a.total === b.total || ((a.count || b.count) && Math.abs(a.total - b.total) <= 0.5);

/** 'same' or 'other' for two pack sizes, or null when it cannot be told. */
function packs(a, b) {
  if (a.perKg) return 'same';
  const [x, y] = [packOf(a), packOf(b)];
  if (x.total && y.total) {
    if (x.unit !== y.unit) return 'incompatible';
    return near(x, y) && !(x.count && y.count && x.count !== y.count) ? 'same' : 'other';
  }
  // "6pk" alone does not tell us whether the cans are 250ml or 330ml.
  if (x.total || y.total) return null;
  if (x.count && y.count) return x.count === y.count ? 'same' : 'other';
  const each = (product, pack) => !product.brand && !pack.total && !pack.count && /^(?:1\s*)?(?:ea|each)$/i.test(product.size?.trim());
  return each(a, x) && each(b, y) ? 'same' : null;
}

const code = (barcode) => {
  const digits = String(barcode ?? '').replace(/[\s-]/g, '').replace(/^0+/, '');
  return /^\d+$/.test(digits) ? digits : '';
};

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
  if (pack === 'incompatible') return null;
  // Two barcodes settle it, unless the sizes say a listing has it wrong.
  const [left, right] = [code(a.barcode), code(b.barcode)];
  if (left && right) {
    if (left === right) return pack === 'other' ? null : 'barcode';
    if (pack !== 'other') return null;
  }
  if (a.brand && b.brand && a.brand !== b.brand && !sameWords({ name: a.brand }, { name: b.brand })) return null;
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
  // A store may include a range in the brand ("Eta Ripple Cut" vs "Eta Ripples").
  // Shared brand words justify a detail lookup, never a match on their own.
  for (const [brand, other] of [[a.brand, y], [b.brand, x]]) {
    if (!brand) continue;
    const words = wordsOf({ name: brand });
    if (words.size && ![...words].some((word) => other.has(word))) return 0;
  }
  const shared = [...x].filter((word) => y.has(word)).length;
  return shared / (x.size + y.size - shared || 1);
}

/** Searches likely to turn `product` up in another store, the narrowest first. */
export function searchesFor(product) {
  const brand = String(product.brand ?? '').trim();
  const name = measures(product.name).replace(SIZES, ' ').trim();
  const own = brand && name.startsWith(brand.toLowerCase()) ? name.slice(brand.length) : name;
  const words = own.split(/\s+/).filter((word) => /[a-z0-9]/i.test(word) && !['and', 'the', 'of'].includes(word));
  const first = brand ? 3 : 4;
  const queries = [words.slice(0, first), words.slice(0, first - 2), []].map((part) => [brand, ...part].join(' ').trim());
  if (/^\d{8,14}$/.test(product.barcode ?? '')) queries.push(String(product.barcode));
  return [...new Set(queries.filter(Boolean))];
}
