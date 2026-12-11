// CrackerJack, a clearance shop. This reads the feed its own website uses, and
// its product pages. Undocumented; can change any time.

import { placeOfIds } from './clearanceaisles.js';
import { createClient } from './http.js';
import { createMemo } from './memo.js';
import { dealText } from './pricing.js';
import { sizeOf } from './reducedtoclear.js';
import { CLEARANCE } from './shops.js';
import { parseSize, standardUnitPrice, toCents } from './units.js';
import { plainText } from './woolworths.js';

const SITE = 'https://www.crackerjack.co.nz';
/**
 * Its food shelves: Grocery, Confectionery and the seasonal sweets. It also sells
 * household goods, toys, pet things and more, which are left out.
 */
export const FOOD = [17, 4, 372, 376, 584, 813];
const SHOP_ONLINE = 83; // everything it sells, for browsing without a search
/** Everything it has marked down. */
export const PRICE_DROP = 619;
export const PAGE_SIZE = 24;

/** Their photos are over a megabyte unless asked for smaller. */
const photo = (url) => `${url}?width=400&height=400&fit=bounds`;

/** A list gives the photos as an array, a product page under `main`. */
const imagesOf = (stylecolour) =>
  [...(Array.isArray(stylecolour.images) ? stylecolour.images : (stylecolour.images?.main ?? []))]
    .sort((a, b) => Boolean(b.primary) - Boolean(a.primary))
    .map((image) => image.src)
    .filter((src) => src?.startsWith(`${SITE}/`))
    .map(photo);

const near = (a, b) => Math.abs(a - b) <= b * 0.05;
const LARGEST_PIECE = 50; // grams: a heavier weight in a multipack's name is the whole pack's

/**
 * CrackerJack's price per 100g, and what a multipack holds. It gets some packs
 * wrong ("153g 12pk" counted as 12 × 153g, which would make it the cheapest
 * thing on the shelf), so its sum is only used when it fits the name.
 */
function measured(pricing, name) {
  if (!pricing || pricing.error) return { unitPrice: null };
  const unitPrice = standardUnitPrice(pricing.cost * 100, pricing.unit);
  const written = parseSize(sizeOf(name));
  const piece = parseSize(`${pricing.sourceMeasure}${pricing.sourceUnit}`);
  const count = pricing.unitsPerItem || 1;
  const size = count > 1 ? `${count} x ${pricing.sourceMeasure}${pricing.sourceUnit}` : undefined;
  // With no weight in the name there is nothing to check against. Bottles and cans are counted right.
  if (!written || !piece || written.unit !== piece.unit) return { unitPrice, size: piece?.unit === 'ml' ? size : undefined };
  const split = near(piece.total * count, written.total);
  const each = count > 1 && near(piece.total, written.total) && (piece.unit === 'ml' || piece.total < LARGEST_PIECE);
  if (!split && !each) return { unitPrice: null };
  return { unitPrice, size };
}

/** One entry of a list, or a product page. Null for the adverts mixed into lists. */
export function normalizeProduct(item) {
  const stylecolour = item?.stylecolour;
  const variant = stylecolour?.variants?.[0];
  const priceCents = toCents(Number(variant?.unitprice));
  if (!priceCents || !stylecolour.urlkey) return null;
  const attributes = stylecolour.attributes ?? {};
  const baseCents = toCents(Number(variant.baseunitprice));
  const offer = variant.upsell;
  // "3 for $3.48": items that share an offer number count towards it together.
  const group = variant.upselloptions?.[0]?.saleid;
  const multibuy =
    offer?.type === 'multibuy' && offer.quantity > 1 && offer.price > 0
      ? { id: `cj:${group ?? stylecolour.urlkey}`, qty: offer.quantity, cents: toCents(Number(offer.price)), limit: null, mix: Boolean(group) }
      : null;
  const name = attributes.HeliumProductDescription || item.description;
  const { unitPrice, size } = measured(variant.quantitativePricing, name);
  return {
    retailer: CLEARANCE,
    shop: 'crackerjack',
    id: `cj:${stylecolour.urlkey}`,
    barcode: variant.barcode || null,
    name,
    brand: attributes.HeliumWebBrand ?? '',
    size: size ?? (attributes.HeliumSize || variant.size || ''),
    priceCents,
    wasCents: variant.saleprice && !variant.hidewasprice && baseCents > priceCents ? baseCents : null,
    // Where CrackerJack puts it when sorting by price: it goes by the price before any special.
    listCents: baseCents ?? priceCents,
    perKg: false,
    qtyMin: 1,
    qtyStep: 1,
    special: Boolean(variant.saleprice || multibuy),
    memberOnly: false,
    promo: multibuy ? dealText(multibuy) : null,
    multibuy,
    limit: null,
    boughtBefore: false,
    unitPrice,
    image: imagesOf(stylecolour)[0] ?? null,
    inStock: (variant.availablestock ?? 0) + (variant.availablestorestock ?? 0) > 0,
    // Its department and aisle in the app.
    ...placeOfIds(stylecolour.categoryids),
    url: `${SITE}/${stylecolour.urlkey}`,
  };
}

/** The product page carries the product as `window.product = {…};`, in plain JSON. */
export function readProductPage(html) {
  const marker = String(html).indexOf('window.product = ');
  const start = marker < 0 ? -1 : html.indexOf('{', marker);
  if (start < 0) return null;
  let depth = 0;
  let quoted = false;
  for (let index = start; index < html.length; index++) {
    const char = html[index];
    if (quoted) {
      if (char === '\\') index++;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{') depth++;
    else if (char === '}' && !--depth) {
      try {
        return JSON.parse(html.slice(start, index + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function normalizeDetail(page) {
  const { stylecolour } = page;
  const attributes = stylecolour.attributes ?? {};
  const text = plainText(page.extdescription || attributes.HeliumAILongDescription || '');
  return {
    retailer: CLEARANCE,
    id: `cj:${stylecolour.urlkey}`,
    barcode: stylecolour.variants[0].barcode || null,
    description: text || null,
    sections: text ? [{ title: 'Description', text }] : [],
    nutrition: null,
    protein: null,
    images: imagesOf(stylecolour),
    raw: {
      style: page.style,
      description: page.description,
      department: page.department,
      prodgroup: page.prodgroup,
      category: page.category,
      urlkey: stylecolour.urlkey,
      variants: stylecolour.variants,
      attributes,
    },
  };
}

export function createCrackerJack({ fetchImpl, client = createClient({ burst: 3, retries: 1, fetchImpl }) } = {}) {
  // Kept for a while: specials and sorting by price both go back over pages already read.
  const lists = createMemo((url) => client.request(url), { ttlMs: 10 * 60000, max: 200 });

  const pages = createMemo(
    async (urlkey) => {
      let html;
      try {
        html = await client.request(`${SITE}/${encodeURIComponent(urlkey)}`, { headers: { accept: 'text/html' }, as: 'text' });
      } catch (error) {
        if (error.status === 404) return null; // no longer listed
        throw error;
      }
      const page = readProductPage(html);
      const product = normalizeProduct(page);
      if (!product) throw new Error('CrackerJack’s product page could not be read (the site may have changed, or be blocking the app)');
      return { product: { ...product, id: `cj:${urlkey}` }, detail: { ...normalizeDetail(page), id: `cj:${urlkey}` } };
    },
    { ttlMs: 5 * 60000, max: 100 },
  );

  return {
    /**
     * `categories` are CrackerJack's own numbers; any one of them will do. `within`
     * is one list that all of them must also be in. `page` starts at 1.
     */
    async list({ query = '', categories = FOOD, within = SHOP_ONLINE, page = 1, sort } = {}) {
      const params = new URLSearchParams({ p: String(page) });
      if (query) params.set('q', query);
      else params.set('cid', String(within));
      for (const id of categories) params.append('f[category][]', String(id));
      if (sort === 'price') params.set('s[price]', 'asc');
      else params.set(query ? 's[relevance]' : 's[popular]', 'desc');
      const data = await lists.get(`${SITE}/api/collection/nz?${params}`);
      if (!Array.isArray(data.items)) throw new Error('CrackerJack sent something unexpected (its site may have changed)');
      const total = data.pagination?.totalItems ?? 0;
      const count = Math.ceil(total / PAGE_SIZE);
      // Asked for a page past the last, the site sends the last one again.
      return { products: page > count ? [] : data.items.map(normalizeProduct).filter(Boolean), total, pages: count };
    },

    /** { product, detail }, or null when it is no longer listed. */
    page: (urlkey) => pages.get(urlkey),
  };
}
