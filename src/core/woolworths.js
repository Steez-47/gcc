// Woolworths NZ. Uses the same JSON endpoints the website calls. These are
// undocumented and can change without notice.

import { createClient, HttpError } from './http.js';
import { NOTHING_SEEN } from './lastseen.js';
import { createMemo } from './memo.js';
import { dealText } from './pricing.js';
import { woolworthsProtein } from './protein.js';
import { standardUnitPrice, toCents } from './units.js';

const BASE = 'https://www.woolworths.co.nz';
const API = `${BASE}/api/v1`;
export const PAGE_SIZE = 48;
const MAX_PAGE_SIZE = 120;

const titleCase = (text) => String(text ?? '').trim().replace(/(^|[\s(\-/&])([a-z])/g, (_, a, b) => a + b.toUpperCase());

export const slugify = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/**
 * With `card: false` the shopper has no Everyday Rewards card, so a card price is
 * not theirs: the regular price stands, and it is not a special.
 */
const cardPrice = (price, { card = true } = {}) => (!card && price.isClubPrice ? { ...price, isClubPrice: false, isSpecial: false } : price);

export function normalizeProduct(item, options) {
  const price = cardPrice(item.price ?? {}, options);
  const size = item.size ?? {};
  const noCard = options?.card === false && item.price?.isClubPrice;
  const originalCents = toCents(item.price?.originalPrice);
  const priceCents = noCard && originalCents > 0 ? originalCents : toCents(price.salePrice);
  const multiBuy = item.productTag?.multiBuy;
  const perKg = String(item.unit ?? '').toLowerCase() === 'kg';
  const brand = titleCase(item.brand);
  const sku = String(item.sku);
  const qtyMin = perKg ? (item.quantity?.min || 0.5) : 1;
  const qtyStep = perKg ? (item.quantity?.increment || 0.1) : 1;
  // `averageWeightPerUnit` is in kilograms.
  const grams = perKg && item.supportsBothEachAndKgPricing ? Math.round(item.averageWeightPerUnit * 1000) : 0;
  const multibuy =
    !perKg && multiBuy?.quantity > 1 && multiBuy?.value > 0 ? { id: sku, qty: multiBuy.quantity, cents: toCents(Number(multiBuy.value)), limit: null, mix: false } : null;
  return {
    retailer: 'woolworths',
    id: sku,
    barcode: item.barcode || null,
    name: titleCase(item.name),
    brand,
    size: perKg ? 'per kg' : (size.volumeSize ?? '').replace('bottLe', 'bottle'),
    priceCents,
    wasCents: !noCard && originalCents > priceCents ? originalCents : null,
    perKg,
    qtyMin,
    qtyStep,
    each: grams > 0 ? { grams, min: qtyMin, step: qtyStep, size: 'per kg' } : null,
    special: Boolean(price.isSpecial || price.isClubPrice),
    memberOnly: Boolean(price.isClubPrice),
    promo: multibuy ? dealText(multibuy) : null,
    multibuy,
    unitPrice: standardUnitPrice(toCents(size.cupPrice), size.cupMeasure),
    image: (item.images?.big ?? item.images?.small)?.replace(/([?&]w=)200(&h=)200\b/, '$1400$2400') ?? null,
    inStock: item.availabilityStatus ? item.availabilityStatus === 'In Stock' : null,
    category: item.departments?.[0]?.name ?? null,
    url: `${BASE}/shop/productdetails?stockcode=${encodeURIComponent(sku)}&name=${encodeURIComponent(item.slug ?? '')}`,
  };
}

/** A product as Woolworths' newer (GraphQL) service describes it. */
export function normalizeSummary(item, options) {
  if (!item?.sku || !item.variants?.length) return null;
  const variant = item.variants.find((entry) => entry.unitOfMeasure === 'KG') ?? item.variants[0];
  const raw = variant.variantPrice ?? {};
  const price = cardPrice(raw, options);
  const noCard = options?.card === false && raw.isClubPrice;
  const wasCents = toCents(raw.wasPrice);
  const priceCents = noCard && wasCents > 0 ? wasCents : toCents(price.sellingPrice);
  const perKg = variant.unitOfMeasure === 'KG';
  const image = item.imageUrl?.replace(':443/', '/') ?? null;
  return {
    retailer: 'woolworths',
    id: String(item.sku),
    variantKey: variant.variantKey,
    barcode: null,
    name: item.productName,
    brand: item.brand ?? '',
    size: perKg ? 'per kg' : '',
    priceCents,
    wasCents: !noCard && wasCents > priceCents ? wasCents : null,
    perKg,
    qtyMin: perKg ? (variant.purchaseUnit?.minimumQty || 0.5) : 1,
    qtyStep: perKg ? (variant.purchaseUnit?.incrementQty || 0.1) : 1,
    special: Boolean(price.isSpecial || price.isClubPrice),
    memberOnly: Boolean(price.isClubPrice),
    promo: null,
    unitPrice: standardUnitPrice(toCents(price.cupPrice), price.cupUnit),
    image: image && `${image}${image.includes('?') ? '&' : '?'}w=400&h=400`,
    inStock: variant.availabilityStatus ? variant.availabilityStatus === 'IN_STOCK' : null,
    category: null,
    url: `${BASE}/shop/productdetails?stockcode=${encodeURIComponent(item.sku)}&name=${encodeURIComponent(item.slug ?? '')}`,
  };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Their product text is HTML fragments, sometimes with a paragraph repeated. */
export function plainText(html) {
  const text = String(html)
    .replace(/<br\s*\/?>|<\/(p|li|div)>/gi, '\n')
    .replace(/<[a-z\/!][^>]*>/gi, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
      if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? whole;
      const point = Number(code[1].toLowerCase() === 'x' ? `0${code.slice(1)}` : code.slice(1));
      return point <= 0x10ffff ? String.fromCodePoint(point) : whole;
    });
  const lines = text.split('\n').map((line) => line.replace(/\s+/g, ' ').trim());
  return [...new Set(lines.filter(Boolean))].join('\n\n');
}

export function normalizeDetail(data) {
  const sections = [];
  const add = (title, value) => {
    const text = plainText([value].flat().filter(Boolean).join('\n'));
    if (text) sections.push({ title, text });
  };
  add('Description', data.description);
  add('Claims', data.claims?.flatMap((claim) => claim.split(';')));
  add('Ingredients', data.ingredients?.ingredients);
  add('Allergens', data.allergens);
  add('Origin', data.origins);
  const panel = data.nutrition?.[0];
  const rows = [];
  const walk = (list, indent) => {
    for (const row of list ?? []) {
      rows.push(row.columns.map((value, index) => (index === 0 ? indent + value : value)));
      walk(row.rows, `${indent}  `);
    }
  };
  walk(panel?.rows, '');
  const nutrition = rows.length
    ? { note: panel.servings ?? '', columns: panel.columnHeaders.map((header) => header.name), rows }
    : null;
  return {
    retailer: 'woolworths',
    id: String(data.sku),
    barcode: data.barcode || (/^(\d{8,14})/.exec(data.bigImageUrl ?? '')?.[1] ?? null),
    description: data.description ?? null,
    sections,
    nutrition,
    protein: woolworthsProtein(nutrition, panel?.servings),
    images: (data.images ?? []).map((image) => image.big).filter(Boolean),
    raw: data,
  };
}

export function createWoolworths({ client = createClient({ cookies: true }), lastSeen = NOTHING_SEEN } = {}) {
  let wantedStore = null;
  let applying = null;
  let card = true; // whether the shopper has an Everyday Rewards card
  let shellCache = null;

  const call = (path, options = {}) =>
    client.request(`${API}${path}`, {
      ...options,
      headers: { 'x-requested-with': 'OnlineShopping.WebApp', ...options.headers },
    });

  // The chosen store lives in the server-side session, so it has to be set with
  // a cookie session and re-applied if that session is replaced.
  async function applyStore() {
    if (!wantedStore) return;
    if (!client.cookie('XSRF-TOKEN')) shellCache = await call('/shell');
    const token = client.cookie('XSRF-TOKEN');
    await call('/fulfilment/my/pickup-addresses', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', ...(token ? { 'x-xsrf-token': decodeURIComponent(token) } : {}) },
      body: JSON.stringify({ addressId: Number(wantedStore) }),
    });
  }

  const ensureStore = () => (applying ??= applyStore().catch((error) => {
    applying = null;
    throw error;
  }));

  const storeList = createMemo(() => lastSeen.lasting('woolworths-stores', '', readStores), { ttlMs: Infinity });
  async function readStores() {
    const data = await call('/addresses/pickup-addresses');
    const byId = new Map();
    for (const area of data.storeAreas ?? []) {
      for (const store of area.storeAddresses ?? []) {
        const name = store.name.trim();
        byId.set(String(store.id), {
          id: String(store.id),
          name: /^woolworths/i.test(name) ? name : `Woolworths ${name}`,
          address: store.address.split(',')[0].trim(),
        });
      }
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  // Each store has its own aisles, so the store is part of the key.
  const aisles = createMemo((id) => lastSeen.lasting('woolworths-aisles', id, readAisles, { still: () => id === (wantedStore ?? '') }));
  async function readAisles() {
    await ensureStore();
    const shell = shellCache ?? (await call('/shell'));
    shellCache = null;
    const nav = (shell.mainNavs ?? []).find((entry) => entry.label === 'Browse');
    const departments = nav?.navigationItems?.find((entry) => entry.label === 'Department')?.items ?? [];
    return departments.map((department) => ({
      name: department.label,
      value: department.url.split('/').pop(),
      children: (department.dasFacets ?? []).map((aisle) => ({ name: aisle.name, value: slugify(aisle.name) })),
    }));
  }

  async function products(params) {
    await ensureStore();
    const query = `/products?${params}`;
    let data = await call(query);
    const active = data.context?.fulfilment?.pickupAddressId;
    if (wantedStore && active != null && String(active) !== String(wantedStore)) {
      client.clearCookies();
      applying = null;
      await ensureStore();
      data = await call(query);
      if (String(data.context?.fulfilment?.pickupAddressId) !== String(wantedStore)) {
        throw new Error('Woolworths did not accept the selected store. Pick another store and try again.');
      }
    }
    return data;
  }

  function listParams({ query, department, aisle, specials }) {
    const params = new URLSearchParams();
    if (query) {
      params.set('target', 'search');
      params.set('search', query);
    } else if (specials && !department) {
      params.set('target', 'specials');
    } else {
      params.set('target', 'browse');
      if (department) params.append('dasFilter', `Department;;${department};false`);
      if (aisle) params.append('dasFilter', `Aisle;;${aisle};false`);
    }
    params.set('inStockProductsOnly', 'false');
    return params;
  }

  /** page is 1-based. */
  async function list(options = {}) {
    const size = Math.min(options.size ?? PAGE_SIZE, MAX_PAGE_SIZE);
    const page = options.page ?? 1;
    const params = listParams(options);
    params.set('page', String(page));
    params.set('size', String(size));
    const data = await products(params);
    const items = (data.products?.items ?? []).filter((item) => item.type === 'Product');
    const total = Math.max(data.products?.totalItems ?? 0, 0);
    return {
      products: items.map((item) => normalizeProduct(item, { card })),
      total,
      page,
      pages: Math.ceil(total / size),
      hasMore: items.length > 0 && page * size < total,
      store: data.context?.fulfilment?.address ?? null,
    };
  }

  // The same search is wanted by every pack size of a thing, and again on reopening.
  const lookalikes = createMemo(async (key) => (await list({ query: JSON.parse(key)[2], size: MAX_PAGE_SIZE })).products, { max: 80 });

  return {
    list,

    setCard(on) {
      card = on !== false;
    },

    setStore(id) {
      wantedStore = id || null;
      applying = null;
      shellCache = null;
      client.clearCookies();
    },

    stores: () => storeList.get(),

    /** [{ name, value, children: [{ name, value }] }]. The window and the home feed both ask on opening. */
    categories: () => aisles.get(wantedStore ?? ''),

    /** Current price and details for known products, in the selected store. */
    async lookup(skus) {
      if (!skus.length) return [];
      await ensureStore();
      const found = [];
      let failure = null;
      let aborted = false;
      const concurrency = 4;
      let cursor = 0;
      const worker = async () => {
        while (!aborted && cursor < skus.length) {
          const sku = skus[cursor++];
          try {
            const data = await call(`/products/${encodeURIComponent(sku)}`);
            if (data.sku) found.push(normalizeProduct({ ...data, barcode: normalizeDetail(data).barcode, images: data.images?.[0], departments: [] }, { card }));
          } catch (error) {
            // One delisted product must not hide the prices of the rest.
            if (!(error instanceof HttpError && error.status === 404)) failure = error;
            if (failure && !found.length) aborted = true;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, skus.length) }, worker));
      if (failure && !found.length) throw failure;
      return found;
    },

    /** Woolworths has no shelf to ask for, so search for the kind of thing. */
    async similar(product) {
      const words = product.name
        .toLowerCase()
        .replace(String(product.brand ?? '').toLowerCase(), ' ')
        .split(/[^a-z]+/)
        .filter((word) => word.length > 2);
      if (!words.length) return [];
      return lookalikes.get(JSON.stringify([wantedStore, card, words.slice(-2).join(' ')]));
    },

    async detail(sku) {
      await ensureStore();
      const data = await call(`/products/${encodeURIComponent(sku)}`);
      if (!data.sku) throw new HttpError('Woolworths has no details for this product', 404);
      return normalizeDetail(data);
    },

    /** Walks every department and returns every product the store lists. */
    async catalogue({ onProgress = () => {}, signal } = {}) {
      const departments = await this.categories();
      const found = new Map();
      const warnings = [];
      for (const [index, department] of departments.entries()) {
        let page = 1;
        let more = true;
        while (more) {
          signal?.throwIfAborted();
          const result = await list({ department: department.value, page, size: MAX_PAGE_SIZE });
          for (const product of result.products) {
            found.set(product.id, { ...product, category: product.category ?? department.name });
          }
          if (page === 1 && result.total === 0) warnings.push(`${department.name}: no products returned`);
          more = result.hasMore;
          page++;
          onProgress({ done: index, steps: departments.length, label: department.name, count: found.size });
        }
      }
      return { products: [...found.values()], warnings };
    },
  };
}
