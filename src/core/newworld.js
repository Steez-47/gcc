// New World. The website issues anonymous visitors a short-lived token which is
// accepted by the Foodstuffs product API. Undocumented; can change any time.

import { createClient, HttpError } from './http.js';
import { NOTHING_SEEN } from './lastseen.js';
import { createMemo } from './memo.js';
import { dealText } from './pricing.js';
import { DEFAULT_STORE } from './storechoice.js';
import { newWorldProtein } from './protein.js';
import { standardUnitPrice } from './units.js';

const SITE = 'https://www.newworld.co.nz';
const API = 'https://api-prod.newworld.co.nz/v1/edge';
export const PAGE_SIZE = 50; // the API rejects anything larger
export const RESULT_CAP = 1000; // and never pages past this many results
const LOOKUP_SIZE = 100; // products priced per request
const SORTS = { price: 'PRICE_ASC', unit: 'UNIT_PRICE_ASC' };
export const DIETS = ['Gluten Free', 'Dairy Free', 'Vegan', 'Vegetarian', 'Halal', 'Keto', 'Low Sugar', 'Low Fat', 'Low Salt', 'Organic', 'Free Range'];
export { DEFAULT_STORE };

const imageUrl = (productId) => `https://a.fsimg.co.nz/product/retail/fan/image/400x400/${productId.split('-')[0]}.png`;

const productUrl = (productId, name) =>
  `${SITE}/shop/product/${productId.toLowerCase().replaceAll('-', '_')}nw?name=${encodeURIComponent(String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-'))}`;

/** With `card: false` there is no Clubcard, so a promotion that needs one is not on offer. */
export function normalizeProduct(item, { card = true } = {}) {
  const base = item.singlePrice ?? {};
  const regular = base.price ?? item.price ?? null;
  const promos = (item.promotions ?? []).filter((entry) => card || !entry.cardDependencyFlag);
  const promo = promos.find((entry) => entry.bestPromotion) ?? promos[0];
  const perKg = item.saleType === 'WEIGHT' || (item.saleType === 'BOTH' && item.displayName === 'kg');

  let priceCents = regular;
  let wasCents = null;
  let promoText = null;
  let multibuy = null;
  let limit = null;
  let comparative = base.comparativePrice;
  if (promo?.rewardType === 'NEW_PRICE') {
    if (promo.threshold > 1) {
      const deal = {
        id: String(promo.promoId ?? item.productId),
        qty: promo.threshold,
        cents: promo.rewardValue,
        limit: promo.limit > 0 ? promo.limit : null,
        mix: Boolean(promo.multiProducts && promo.promoId),
      };
      promoText = dealText(deal);
      if (!perKg) multibuy = deal;
    } else {
      priceCents = promo.rewardValue;
      if (regular > promo.rewardValue) wasCents = regular;
      comparative = promo.comparativePrice ?? comparative;
      if (wasCents && promo.limit > 0) limit = promo.limit;
    }
    if (promo.limit > 0) promoText = [promoText, `limit ${promo.limit}`].filter(Boolean).join(', ');
  }

  const name = [item.brand, item.name].filter(Boolean).join(' ');
  const qtyMin = perKg ? (item.variableWeight?.minOrderQuantity || 500) / 1000 : 1;
  const qtyStep = perKg ? (item.variableWeight?.stepSize || 100) / 1000 : 1;
  // Loose produce marked BOTH can be ordered by the item as well.
  const grams = perKg && item.saleType === 'BOTH' ? item.variableWeight?.averageWeight : 0;
  return {
    retailer: 'newworld',
    id: item.productId,
    barcode: null, // only the detail endpoint returns it
    name,
    brand: item.brand ?? '',
    size: item.displayName ?? '',
    priceCents,
    wasCents,
    perKg,
    qtyMin,
    qtyStep,
    each: grams > 0 ? { grams, min: qtyMin, step: qtyStep, size: item.displayName } : null,
    special: promos.length > 0,
    memberOnly: Boolean(promo?.cardDependencyFlag),
    promo: promoText,
    multibuy,
    limit,
    boughtBefore: Boolean(item.boughtBefore),
    unitPrice: comparative ? standardUnitPrice(comparative.pricePerUnit, `${comparative.unitQuantity}${comparative.unitQuantityUom}`) : null,
    image: imageUrl(item.productId),
    inStock: item.availability ? item.availability.includes('ONLINE') || item.availability.includes('IN_STORE') : null,
    category: item.categoryTrees?.[0]?.level0 ?? null,
    subcategory: item.categoryTrees?.[0]?.level2 ?? null,
    url: productUrl(item.productId, item.name),
  };
}

const NUTRITION_UNITS = { GRM: 'g', MGM: 'mg', MC: 'µg', KJO: 'kJ', MLT: 'ml', E14: 'kcal' };

export function normalizeDetail(data) {
  const sections = [];
  const add = (title, text) => {
    if (text?.trim()) sections.push({ title, text: text.replaceAll('**', '').trim() });
  };
  add('Description', data.description);
  add('Ingredients', data.ingredientStatement);
  add('Allergens', data.allergenStatement);
  add('Origin', data.originStatement);
  const unit = (code) => NUTRITION_UNITS[code] ?? String(code ?? '').toLowerCase();
  const rows = (data.nutritionalInfo?.nutrients ?? [])
    .map((row) => [
      row.nutrientTypeDescription,
      `${row.qtyContained} ${unit(row.nutrientUom)}`,
      `${row.nutrientBasisQty}${unit(row.nutrientBasisQtyUom)}`,
    ])
    .sort((a, b) => a[0].localeCompare(b[0]) || a[2].localeCompare(b[2]));
  const serves = data.nutritionalInfo?.noServesPerPack;
  const nutrition = rows.length ? { note: serves ? `Servings per pack: ${serves}` : '', columns: ['Nutrient', 'Amount', 'Per'], rows } : null;
  const barcode = /^\d{8,14}$/.test(data.sku ?? '') ? data.sku : null;
  const images = Object.values(data.images ?? {}).flat().filter((url) => typeof url === 'string' && url.startsWith('https://'));
  return {
    retailer: 'newworld',
    id: data.productId,
    barcode,
    description: data.description ?? null,
    sections,
    nutrition,
    protein: newWorldProtein(data.nutritionalInfo),
    images: images.length ? images : [imageUrl(data.productId)],
    raw: data,
  };
}

const quote = (value) => `"${String(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;

/**
 * Calls to the product API, authorised by whoever `client`'s cookies say we are.
 * `signIn` supplies the token of a signed-in shopper, where there can be one.
 */
export function createNewWorldApi(client, { signIn } = {}) {
  let token = null;
  let pendingToken = null;
  let rejected = null; // the last token the API refused

  async function fetchToken() {
    const held = await signIn?.token(rejected);
    if (held) return held;
    const data = await client.request(`${SITE}/api/user/get-current-user`, { method: 'POST' });
    if (!data.access_token) throw new Error('New World did not issue a visitor token');
    // Measure the lifetime against the server's clock so a wrong local clock is harmless.
    const lifetime = Date.parse(data.expires_time) - Date.parse(data.current_time);
    return { value: data.access_token, expires: Date.now() + (Number.isFinite(lifetime) ? lifetime : 25 * 60000) };
  }

  async function getToken() {
    if (token && token.expires - Date.now() > 60000) return token.value;
    pendingToken ??= fetchToken().finally(() => (pendingToken = null));
    token = await pendingToken;
    return token.value;
  }

  async function call(path, { method = 'GET', body, idempotent } = {}) {
    for (let attempt = 0; ; attempt++) {
      const used = await getToken();
      const headers = { authorization: `Bearer ${used}` };
      if (body) headers['content-type'] = 'application/json';
      try {
        return await client.request(`${API}${path}`, { method, headers, body: body && JSON.stringify(body), idempotent });
      } catch (error) {
        if (error instanceof HttpError && error.status === 401 && attempt === 0) {
          rejected = used;
          token = null;
          continue;
        }
        throw error;
      }
    }
  }

  return { call, getToken, forget: () => (token = null) };
}

// New World answers a handful of requests at once without complaint (its own site sends
// several for one page), so a short burst is allowed; the longer-run pace is unchanged.
export function createNewWorld({ client = createClient({ burst: 4 }), lastSeen = NOTHING_SEEN } = {}) {
  const { call } = createNewWorldApi(client);
  let storeId = DEFAULT_STORE;
  let card = true; // whether the shopper has a Clubcard
  const normalize = (item) => normalizeProduct(item, { card });

  // Several things ask for the stores at once when the app opens; they share one answer.
  const readStores = async () => {
    const data = await call('/store');
    return (data.stores ?? data)
      .filter((store) => store.banner === 'MNW')
      .map(({ id, name, address, region }) => ({ id, name, address, region }));
  };
  const has = (stores, id) => stores.some((store) => store.id === id);
  const storeList = createMemo(() => lastSeen.lasting('newworld-stores', '', readStores, { usable: (stores) => has(stores, storeId) }), { ttlMs: Infinity });
  const allStores = () => storeList.get();
  const sortedStores = createMemo(async () =>
    (await allStores())
      .map(({ id, name, address }) => ({ id, name, address }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  { ttlMs: Infinity });
  // The aisles of one store, which the window and the home feed both want on opening.
  const aisles = createMemo((id) => lastSeen.lasting('newworld-aisles', id, () => readAisles(id)));
  async function readAisles(id) {
    const tree = await call(`/store/${id}/categories`);
    return tree.map((department) => ({
      name: department.name,
      value: department.name,
      children: (department.children ?? []).map((aisle) => ({
        name: aisle.name,
        value: aisle.name,
        shelves: (aisle.children ?? []).map((shelf) => shelf.name),
      })),
    }));
  }

  // The cheapest per unit on a shelf. Trolley items often share a shelf, and it
  // is asked about again each time swaps are opened. Only the first page is read:
  // anything further down costs more per unit, and so is rarely a cheaper swap.
  const shelves = createMemo(async (key) => {
    const { store, shelf, diet, cardHeld } = JSON.parse(key);
    const data = await search({ filters: [`category2${store.region}:${quote(shelf)}`, ...dietFilters(diet)], store, sort: SORTS.unit });
    return (data.products ?? []).map((item) => normalizeProduct(item, { card: cardHeld }));
  }, { max: 80 });

  const selected = createMemo(async (id) => {
    let stores = await allStores();
    // One that opened since the list was last read must not be taken for the default.
    if (!has(stores, id)) {
      storeList.forget();
      sortedStores.forget();
      stores = await allStores();
    }
    const store = stores.find((entry) => entry.id === id) ?? stores.find((entry) => entry.id === DEFAULT_STORE);
    if (!store) throw new Error('The selected New World store no longer exists. Pick another one.');
    return store;
  }, { ttlMs: Infinity, max: 8 });
  const currentStore = () => selected.get(storeId);

  /** One raw search request. page is 0-based. */
  async function search({ query = '', filters = [], page = 0, sort, facets = [], store }) {
    const region = store.region; // 'NI' or 'SI', baked into several field names
    return call('/search/paginated/products', {
      method: 'POST',
      body: {
        algoliaQuery: {
          attributesToHighlight: [],
          attributesToRetrieve: ['productID'],
          facets,
          filters: [`stores:${store.id}`, ...filters].join(' AND '),
          hitsPerPage: PAGE_SIZE,
          maxValuesPerFacet: 1000,
          page,
          query,
        },
        storeId: store.id,
        hitsPerPage: PAGE_SIZE,
        page,
        sortOrder: sort ?? `${region}_POPULARITY_ASC`,
        tobaccoQuery: false,
        precisionMedia: { adDomain: 'SEARCH_PAGE', adPositions: [], publishImpressionEvent: false, disableAds: true },
      },
    });
  }

  function categoryFilters(store, path) {
    return path.map((name, level) => `category${level}${store.region}:${quote(name)}`);
  }

  const dietFilters = (diet = []) => diet.filter((tag) => DIETS.includes(tag)).map((tag) => `productFacets:${quote(tag)}`);

  /** page is 1-based, to match the Woolworths adapter. */
  async function list({ query = '', department, aisle, shelf, specials, page = 1, sort, diet } = {}) {
    const store = await currentStore();
    // A shelf sits inside an aisle, so it only means something with both.
    const where = [department, aisle, aisle && shelf].filter(Boolean);
    const filters = [...categoryFilters(store, where), ...dietFilters(diet)];
    if (specials) filters.push(`onPromotion:${store.id}`);
    const data = await search({ query, filters, page: page - 1, store, sort: SORTS[sort] });
    const items = data.products ?? [];
    return {
      products: items.map(normalize),
      total: data.totalHits ?? 0,
      capped: (data.totalHits ?? 0) >= RESULT_CAP,
      page,
      pages: data.totalPages ?? 0,
      hasMore: items.length > 0 && page < (data.totalPages ?? 0),
      store: store.name,
      sorted: Boolean(SORTS[sort]),
    };
  }

  return {
    list,

    setCard(on) {
      card = on !== false;
    },

    setStore(id) {
      storeId = id || DEFAULT_STORE;
    },

    stores: () => sortedStores.get(),

    async categories() {
      return aisles.get((await currentStore()).id);
    },

    /** Current price and details for known products, in the selected store. */
    async lookup(productIds) {
      if (!productIds.length) return [];
      const store = await currentStore();
      const found = [];
      for (let start = 0; start < productIds.length; start += LOOKUP_SIZE) {
        const data = await call(`/store/${store.id}/decorateProducts`, { method: 'POST', body: { productIds: productIds.slice(start, start + LOOKUP_SIZE) } });
        found.push(...(data.products ?? []).map(normalize));
      }
      return found;
    },

    /** Products from the same shelf, cheapest per unit first. */
    async similar(product, { diet } = {}) {
      const store = await currentStore();
      // Older saved products do not say which shelf they came from.
      const shelf = product.subcategory ?? (await this.lookup([product.id]))[0]?.subcategory;
      if (!shelf) return [];
      return shelves.get(JSON.stringify({ store: { id: store.id, region: store.region }, shelf, diet, cardHeld: card }));
    },

    async detail(productId) {
      const store = await currentStore();
      const data = await call(`/store/${store.id}/product/${encodeURIComponent(productId)}`);
      // Prices are left to list results: this endpoint omits promotional prices.
      return normalizeDetail(data);
    },

    /**
     * Every product in the store. A single query stops at 1000 results, so the
     * catalogue is split by category until each slice fits under that cap.
     */
    async catalogue({ onProgress = () => {}, signal } = {}) {
      const store = await currentStore();
      const found = new Map();
      const warnings = [];
      const facetName = (level) => `category${level}${store.region}`;
      const progress = { done: 0, steps: 1, label: '' };

      const keep = (data) => {
        for (const item of data.products ?? []) found.set(item.productId, normalize(item));
        onProgress({ ...progress, count: found.size });
      };

      async function drain(filters, first, sort) {
        keep(first);
        for (let page = 1; page < (first.totalPages ?? 0); page++) {
          signal?.throwIfAborted();
          keep(await search({ filters, page, sort, store }));
        }
      }

      async function walk(path) {
        signal?.throwIfAborted();
        const filters = categoryFilters(store, path);
        const level = path.length;
        const first = await search({ filters, store, facets: level < 3 ? [facetName(level)] : [] });
        if ((first.totalHits ?? 0) < RESULT_CAP) return drain(filters, first);

        if (level < 3) {
          const children = Object.keys(first.algoliaSearchResult?.facets?.[facetName(level)] ?? {});
          if (children.length) {
            await drain(filters, first); // also catches products that have no sub-category
            for (const child of children) await walk([...path, child]);
            return;
          }
        }
        // Cannot split further: read from both ends of the price range.
        for (const sort of ['PRICE_ASC', 'PRICE_DESC']) {
          await drain(filters, await search({ filters, sort, store }), sort);
        }
        warnings.push(`${path.join(' > ')}: more than ${RESULT_CAP} products, some may be missing`);
      }

      const root = await search({ store, facets: [facetName(0)] });
      const departments = Object.keys(root.algoliaSearchResult?.facets?.[facetName(0)] ?? {});
      if (!departments.length) throw new Error('New World returned no categories to walk');
      progress.steps = departments.length;
      for (const [index, department] of departments.entries()) {
        progress.done = index;
        progress.label = department;
        await walk([department]);
      }
      return { products: [...found.values()], warnings };
    },
  };
}
