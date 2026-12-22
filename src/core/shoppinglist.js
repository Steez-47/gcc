// Turns a typed or pasted list into things to look for, and picks the likeliest
// product for each. The shopper always confirms before anything is added.

import { available } from './compare.js';
import { nearestQuantity, parseSize } from './units.js';

export const LIST_LIMIT = 40;

// "6 eggs" means a carton of six, not six cartons.
const COUNTED_IN_PACKS = /\b(eggs?|rolls?|buns?|sausages?|nappies|tea ?bags?|wraps|bagels|muffins|crumpets|capsules|pods)\b/i;
const SIZE = /\b(\d+\s*[x×]\s*)?\d+(\.\d+)?\s*(mg|kg|ml|g|l|pk|pack)\b/i;
const CLAIMS = /\b(no added|reduced|low|less)\s+\w+|\b\w+\s+reduced\b/gi;
const DEAR_PER_KG = 3000; // cents

// Only rewrite fractions attached to a measure. Otherwise the size parser
// reads "1/2kg" as two kilograms and leaves the numerator in the search.
export function normaliseMeasures(text) {
  return text
    .replace(/(?<!\S)\.(?=\d)/g, '0.')
    .replace(/[¼½¾⅓⅔⅛⅜⅝⅞](?=\s*(?:mg|kg|g|ml|l)\b)/gi, (part) => ` ${part.normalize('NFKC')}`)
    .replace(/(?<![\d./])(?:(\d+)\s+)?(\d+)\s*[/⁄]\s*(\d+)(?=\s*(?:mg|kg|g|ml|l)\b)/gi,
      (part, whole, top, bottom) => Number(bottom) ? String(Number(((Number(whole) || 0) + top / bottom).toFixed(4))) : part)
    .trim();
}

export function parseLine(line) {
  let text = line.replace(/^\s*([-*•▪◦–☐☑☒]|\[[ xX]?\]|\d+(?:\)|\.(?!\d)))\s*/, '').replace(/^\[[ xX]?\]\s*/, '').trim();
  if (!text || text.endsWith(':')) return null;
  const original = text;
  text = normaliseMeasures(text);
  let quantity = 1;
  let pack = null;
  const times = /^(\d{1,2})\s*[x×](?:\s+|(?=\d))/i.exec(text) ?? /\s+[x×]\s*(\d{1,2})$/i.exec(text) ?? /\s*\((\d{1,2})\)$/.exec(text);
  const bare = /^(\d{1,2})\s+(?=[a-z])/i.exec(text);
  if (times) {
    quantity = Number(times[1]);
    text = (text.slice(0, times.index) + text.slice(times.index + times[0].length)).trim();
  } else if (bare && SIZE.exec(text)?.index !== 0) {
    const rest = text.slice(bare[0].length);
    if (Number(bare[1]) <= 6 && !COUNTED_IN_PACKS.test(rest)) {
      quantity = Number(bare[1]);
      text = rest;
    } else if (!/^(pk|pack)\b/i.test(rest)) {
      // A pack of that many is the best fit.
      pack = { total: Number(bare[1]), unit: 'ea', count: 1 };
      text = rest;
    }
  }
  const found = SIZE.exec(text);
  const size = found ? parseSize(found[0]) : pack;
  const query = (found ? text.slice(0, found.index) + text.slice(found.index + found[0].length) : text)
    .replace(/[^\p{L}\p{N}&'’ +-]/gu, ' ')
    .replace(/^\s*(of|a|an)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return query ? { text: original, query, quantity: Math.max(1, quantity), size } : null;
}

export const parseList = (text) => String(text ?? '').split(/\r?\n|;|(?<!\d),|,(?!\d)/).map(parseLine).filter(Boolean);

const stem = (word) => word.toLowerCase().replace(/(ies)$/, 'y').replace(/(oes)$/, 'o').replace(/s$/, '');
const wordsOf = (text) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(stem);

const TOP = 5; // how many of the store's own first results are looked at

/**
 * The word that says what the thing is. It is usually the last: "cooking salt" is
 * salt, not sauce. But a store may call it something else, as with toilet paper,
 * which is sold as toilet tissue. If the store's first results all have another
 * of the words and none has the last, that other word is the one to go by.
 */
function mainWord(wanted, names) {
  const top = names.slice(0, TOP);
  const last = wanted.at(-1);
  const has = (word) => top.filter((name) => name.some((other) => other.startsWith(word))).length;
  if (wanted.length < 2 || top.length < 2 || has(last)) return last;
  return wanted.find((word) => has(word) === top.length) ?? last;
}

/**
 * Orders search results for one list entry: things you buy first, then names
 * that contain every word, with the size asked for, in the store's own order.
 * Having only put something in the trolley before is a small nudge.
 */
export function rankChoices(entry, results, usualIds = new Set(), { count = 6, addedIds = new Set() } = {}) {
  const wanted = wordsOf(entry.query);
  const keepClaims = /\b(no|reduced|low|less)\b/i.test(entry.query);
  const onSale = results.filter(available);
  // "No Added Salt" tomato paste is not an answer to "salt".
  const names = onSale.map((product) => wordsOf(keepClaims ? product.name : product.name.replace(CLAIMS, ' ')));
  const main = mainWord(wanted, names);
  const scored = onSale.map((product, position) => {
    const name = names[position];
    const hits = wanted.filter((word) => name.some((other) => other === word || other.startsWith(word))).length;
    const size = parseSize(product.size);
    // A recipe says how much it uses, which says little about which pack.
    const sizeFits = !entry.recipe && entry.size && size && size.unit === entry.size.unit && Math.abs(size.total - entry.size.total) / entry.size.total < 0.06;
    const all = hits === wanted.length;
    // "milk" should find milk before milk chocolate: the thing asked for tends to
    // end the name.
    const ends = wanted.length && name.at(-1) && wanted.includes(name.at(-1));
    const score =
      (wanted.length ? hits / wanted.length : 0) * 4 +
      (all && (usualIds.has(product.id) || product.boughtBefore) ? 4 : all && addedIds.has(product.id) ? 1 : 0) +
      (sizeFits ? 2 : 0) +
      (ends ? 1 : 0) +
      (wanted.length > 1 && name.some((other) => other.startsWith(main)) ? 1.5 : 0) -
      position * 0.08;
    return { product, score, usual: usualIds.has(product.id) };
  });
  return scored.sort((a, b) => b.score - a.score).slice(0, count);
}

/** How much of a product to add for a list entry. Loose food is sold by weight. */
export function quantityFor(entry, product) {
  if (!product.perKg) {
    const pack = entry.size && parseSize(product.size);
    if (!pack || pack.unit !== entry.size.unit) return entry.quantity;
    // "800g crushed tomatoes" is two 400g cans.
    if (entry.recipe) return Math.max(1, Math.ceil(entry.size.total / pack.total - 0.1));
    // "6 x 330ml" can be supplied by one matching six-pack.
    if (pack.count === entry.quantity && pack.total === entry.size.total * entry.quantity) return 1;
    return entry.quantity;
  }
  // With no weight given, half a kilo; "3 bananas" is three of the smallest
  // amount. A recipe, or something dear like garlic, starts at the smallest.
  const usual = entry.recipe || product.priceCents > DEAR_PER_KG ? product.qtyMin : 0.5;
  const kg = entry.size?.unit === 'g' ? entry.quantity * entry.size.total / 1000 : entry.quantity > 1 ? entry.quantity * product.qtyMin : usual;
  return nearestQuantity(product, kg);
}
