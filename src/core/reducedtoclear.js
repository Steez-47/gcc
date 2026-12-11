// Reduced to Clear's online shop, which runs on Shopify. Its whole range is a few
// hundred products, so all of it is read and searched here. Can change any time.

import { placeOfName } from './clearanceaisles.js';
import { createClient } from './http.js';
import { createMemo } from './memo.js';
import { CLEARANCE } from './shops.js';
import { parseSize, standardUnitPrice, toCents } from './units.js';
import { plainText } from './woolworths.js';

const SITE = 'https://reducedtoclearonline.co.nz';
const PER_PAGE = 250;
const MAX_PAGES = 8;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---- names. Theirs are in capitals: "AERO SOURZ JELLY PURPLE GRAPE 85G".

const AS_WRITTEN = new Map(['BBQ', 'NZ', 'UHT', 'MSG', 'XL', 'LCMs', 'L&C', 'UK', 'USA'].map((word) => [word.toUpperCase(), word]));
const unitName = (unit) => (unit.toLowerCase() === 'l' ? 'L' : unit.toLowerCase());

function titleWord(word) {
  const upper = word.toUpperCase();
  if (AS_WRITTEN.has(upper)) return AS_WRITTEN.get(upper);
  if (upper === 'X') return 'x';
  const measure = /^(\d+(?:\.\d+)?)(MG|G|KG|ML|L|PK|MM|CM|M)$/.exec(upper);
  if (measure) return `${measure[1]}${unitName(measure[2])}`;
  return word.toLowerCase().replace(/(^|[-/(&~.])(\p{L})/gu, (whole, before, letter) => before + letter.toUpperCase());
}

export const titleCase = (title) => String(title).trim().split(/\s+/).map(titleWord).join(' ');

/** The pack size, read out of the name: "208g", "10 x 3g", "8pk". */
export function sizeOf(title) {
  const text = String(title);
  const each = /(\d+(?:\.\d+)?)\s*(mg|g|kg|ml|l)\s*x\s*(\d+)\s*(?:pk|pack)?\b/i.exec(text); // "3G X 10PK"
  if (each) return `${each[3]} x ${each[1]}${unitName(each[2])}`;
  const times = /\b(\d+)\s*x\s*(\d+(?:\.\d+)?)\s*(mg|g|kg|ml|l)\b/i.exec(text); // "6 X 330ML"
  if (times) return `${times[1]} x ${times[2]}${unitName(times[3])}`;
  const weight = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(mg|g|kg|ml|l)\b/gi)].at(-1);
  if (weight) return `${weight[1]}${unitName(weight[2])}`;
  const pack = [...text.matchAll(/(\d+)\s*(?:pk|pack)\b/gi)].at(-1);
  return pack ? `${pack[1]}pk` : '';
}

// ---- best before dates, which are written into the description by hand.

const DATE = /\b(BBD|BB|BEST BEFORE|USE BY(?: DATE)?|EXP)\b[\s:;–—-]*(\d{1,2})[-/.](\d{4}|\d{1,2})(?:[-/.](\d{4}|\d{2})\b)?/i;

/** "Best before 23 Jan 2027" or "Past BB 23 Jan 2026" (short, to fit a shelf ticket). '' without a date that makes sense. Day comes first. */
export function bestBefore(description, now = new Date()) {
  const found = DATE.exec(plainText(description ?? ''));
  if (!found) return '';
  const [, label, first, second, third] = found;
  const day = third ? Number(first) : null;
  const month = Number(third ? second : first);
  const written = Number(third ?? second);
  const year = written < 100 ? 2000 + written : written;
  // A mistyped "36" would otherwise promise ten years.
  if (month < 1 || month > 12 || day > 31 || day === 0 || year < 2000 || year > now.getFullYear() + 8) return '';
  // With no day given, it is good until the month is out.
  const ends = day ? new Date(year, month - 1, day, 23, 59) : new Date(year, month, 0, 23, 59);
  const useBy = /use by/i.test(label);
  const kind = ends < now ? (useBy ? 'Past use by' : 'Past BB') : useBy ? 'Use by' : 'Best before';
  return `${kind} ${[day, MONTHS[month - 1], year].filter(Boolean).join(' ')}`;
}

// ---- products

const photo = (url) => `${url}${url.includes('?') ? '&' : '?'}width=400`;

// The barcode must describe the variant whose price we display.
const variantOf = (item) => item.variants?.find((entry) => entry.available) ?? item.variants?.[0];

export function normalizeProduct(item, now = new Date()) {
  const variant = variantOf(item);
  const priceCents = toCents(Number(variant?.price));
  if (!priceCents || !item.handle) return null;
  const compareCents = toCents(Number(variant.compare_at_price));
  const size = sizeOf(item.title);
  const image = item.images?.[0]?.src;
  const dated = bestBefore(item.body_html, now);
  return {
    retailer: CLEARANCE,
    shop: 'reducedtoclear',
    id: `rtc:${item.handle}`,
    variantId: variant.id, // what its cart knows this by
    barcode: null, // only a product's own record has it
    name: titleCase(item.title),
    brand: '',
    size,
    priceCents,
    wasCents: compareCents > priceCents ? compareCents : null,
    perKg: false,
    qtyMin: 1,
    qtyStep: 1,
    special: compareCents > priceCents,
    memberOnly: false,
    promo: dated || null,
    pastDate: dated.startsWith('Past'),
    multibuy: null,
    limit: null,
    boughtBefore: false,
    unitPrice: parseSize(size) ? standardUnitPrice(priceCents, size) : null,
    image: image?.startsWith('https://cdn.shopify.com/') ? photo(image) : null,
    inStock: item.variants.some((entry) => entry.available),
    ...placeOfName(item.title),
    url: `${SITE}/products/${item.handle}`,
  };
}

// ---- searching

const wordsOf = (text) => String(text).toLowerCase().replace(/[’']/g, '').split(/[^\p{L}\p{N}.%]+/u).filter(Boolean);

/** Products whose name has a word starting with each word asked for; whole words rank first. */
export function search(products, query) {
  const wanted = wordsOf(query).map((word) => (word.length > 3 ? word.replace(/s$/, '') : word));
  if (!wanted.length) return products;
  return products
    .flatMap((product) => {
      const words = wordsOf(product.name);
      if (!wanted.every((term) => words.some((word) => word.startsWith(term)))) return [];
      const whole = wanted.filter((term) => words.includes(term) || words.includes(`${term}s`)).length;
      return [{ product, whole }];
    })
    .sort((a, b) => b.whole - a.whole)
    .map((entry) => entry.product);
}

export function createReducedToClear({ fetchImpl, client = createClient({ burst: 2, retries: 1, fetchImpl }) } = {}) {
  const catalogue = createMemo(async () => {
    const items = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const data = await client.request(`${SITE}/products.json?limit=${PER_PAGE}&page=${page}`);
      if (!Array.isArray(data.products)) throw new Error('Reduced to Clear sent something unexpected (its site may have changed)');
      items.push(...data.products);
      if (data.products.length < PER_PAGE) break;
    }
    return items
      .sort((a, b) => String(b.published_at).localeCompare(String(a.published_at))) // newest first
      .map((item) => normalizeProduct(item))
      .filter(Boolean);
  });

  return {
    /** Everything that matches, newest first. */
    list: async ({ query = '' } = {}) => search(await catalogue.get(), query),

    /**
     * A link that fills the cart of whichever browser opens it, replacing what was
     * there. `wanted` is `{ id, name, quantity }`; `missed` names what is no longer
     * for sale, which the link would otherwise put in the cart all the same.
     */
    async cartLink(wanted) {
      const listed = new Map((await catalogue.get()).map((product) => [product.id, product]));
      const stocked = [];
      const missed = [];
      for (const { id, name, quantity } of wanted) {
        const product = listed.get(id);
        if (product && product.inStock !== false) stocked.push(`${product.variantId}:${quantity}`);
        else missed.push(name);
      }
      if (!stocked.length) throw new Error('Nothing in your list is still for sale there');
      return { url: `${SITE}/cart/${stocked.join(',')}?storefront=true`, missed, short: [], shopsOnly: [] };
    },

    /** The product page, or null when it is no longer listed. */
    async detail(handle) {
      let data;
      try {
        data = await client.request(`${SITE}/products/${encodeURIComponent(handle)}.js`);
      } catch (error) {
        if (error.status === 404) return null;
        throw error;
      }
      const code = variantOf(data)?.barcode;
      const text = plainText(data.description ?? '');
      return {
        retailer: CLEARANCE,
        id: `rtc:${handle}`,
        barcode: /^\d{8,14}$/.test(code ?? '') ? code : null,
        description: text || null,
        sections: text ? [{ title: 'Description', text }] : [],
        nutrition: null,
        protein: null,
        images: (data.images ?? []).map((url) => photo(url.replace(/^\/\//, 'https://'))).filter((url) => url.startsWith('https://cdn.shopify.com/')),
        raw: { id: data.id, title: data.title, handle: data.handle, tags: data.tags, published_at: data.published_at, variants: data.variants },
      };
    },
  };
}
