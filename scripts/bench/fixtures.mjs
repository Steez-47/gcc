// A stand-in New World, for benchmarking without the network. Loaded into
// Electron's main process with NODE_OPTIONS=--import, it replaces fetch() for the
// store's own addresses, so the app runs unmodified against repeatable data.
//
//   GCC_BENCH_LATENCY  milliseconds each answer takes (default 35)

import { Buffer } from 'node:buffer';

const LATENCY = Number(process.env.GCC_BENCH_LATENCY ?? 35);
const STORE = '89ba1656-0ad7-4af0-8694-08bf335e99b9';

const DEPARTMENTS = {
  'Fruit & Veg': ['Fresh Fruit', 'Fresh Vegetables', 'Salads & Herbs', 'Potatoes & Kumara', 'Berries', 'Mushrooms'],
  Butchery: ['Beef & Lamb', 'Chicken', 'Pork & Bacon', 'Sausages', 'Mince', 'Seafood'],
  'Fresh Foods & Bakery': ['Bread', 'Pastries', 'Deli Meats', 'Cheese', 'Dips & Hummus', 'Fresh Pasta'],
  'Chilled, Frozen & Desserts': ['Milk', 'Yoghurt', 'Eggs', 'Frozen Vegetables', 'Ice Cream', 'Frozen Meals'],
  Pantry: ['Dried Pasta', 'Rice & Grains', 'Canned Vegetables', 'Sauces', 'Baking', 'Cereal'],
  'Snacks & Easy Meals': ['Chips', 'Biscuits', 'Chocolate', 'Noodles', 'Soups', 'Crackers'],
  Drinks: ['Juice', 'Soft Drinks', 'Water', 'Coffee', 'Tea', 'Energy Drinks'],
  'Health & Body': ['Vitamins', 'Skincare', 'Shampoo', 'Oral Care', 'Deodorant', 'First Aid'],
  'Baby & Child': ['Nappies', 'Baby Food', 'Wipes', 'Formula Accessories', 'Toys', 'Bath Time'],
  'Pet Supplies': ['Dog Food', 'Cat Food', 'Treats', 'Litter', 'Bird & Fish', 'Pet Care'],
  Household: ['Cleaning', 'Laundry', 'Paper Goods', 'Dishwashing', 'Bags & Wrap', 'Batteries'],
};
const SHELVES = ['Everyday', 'Premium', 'Value', 'Family Size', 'Organic'];

const BRANDS = ['Anchor', 'Pams', 'Value', 'Fresh Choice', 'Meadow Fresh', 'Sanitarium', 'Griffin’s', 'Tip Top', 'Watties', 'Heinz', 'Countdown Select', 'Ernest Adams', 'Vogel’s', 'Mainland', 'Whittaker’s', 'Cadbury', 'Bluebird', 'Eta', 'Fantail', 'Mission'];
const NOUNS = ['Blue Top Milk', 'Creamy Yoghurt', 'Free Range Eggs', 'Crunchy Peanut Butter', 'Wholegrain Bread', 'Tasty Cheese Block', 'Spaghetti', 'Tomato Sauce', 'Baked Beans', 'Cornflakes', 'Dark Chocolate', 'Potato Chips', 'Orange Juice', 'Sparkling Water', 'Instant Coffee', 'Frozen Peas', 'Vanilla Ice Cream', 'Beef Mince', 'Chicken Breast', 'Dishwashing Liquid'];
const SIZES = ['250g', '500g', '1kg', '2L', '750ml', '6 pack', '12 pack', '400g', '1.5L', '200g'];

const hash = (text) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
};
const pick = (list, seed) => list[seed % list.length];

const tree = Object.entries(DEPARTMENTS).map(([name, aisles]) => ({
  name,
  children: aisles.map((aisle) => ({ name: aisle, children: SHELVES.map((shelf) => ({ name: `${aisle} · ${shelf}` })) })),
}));

const stores = Array.from({ length: 140 }, (_, index) => ({
  id: index === 0 ? STORE : `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  name: index === 0 ? 'New World Wellington City' : `New World Town ${index}`,
  banner: 'MNW',
  region: index % 2 ? 'SI' : 'NI',
  address: `${index + 1} Example Street`,
}));

/** One product, the same every time for the same place in the same list. */
function product(scope, index, { special }) {
  const seed = hash(`${scope}#${index}`);
  const id = `${5000000 + (seed % 900000)}-EA-000`;
  const brand = pick(BRANDS, seed);
  const noun = pick(NOUNS, seed >>> 5);
  const price = 150 + (seed % 1450);
  const raw = {
    productId: id,
    brand,
    name: `${noun} ${pick(SIZES, seed >>> 9)}`,
    displayName: pick(SIZES, seed >>> 9),
    saleType: 'UNITS',
    availability: ['ONLINE', 'IN_STORE'],
    singlePrice: { price, comparativePrice: { pricePerUnit: Math.round(price / 2.2), unitQuantity: 100, unitQuantityUom: 'g' } },
    categoryTrees: [{ level0: scope.split('>')[0] || 'Pantry', level2: scope.split('>')[2] ?? 'Everyday' }],
    promotions: [],
  };
  const roll = (seed >>> 13) % 10;
  if (special || roll < 3) {
    const memberOnly = roll === 1;
    raw.promotions.push(
      roll === 2
        ? { promoId: `p${seed % 997}`, bestPromotion: true, rewardType: 'NEW_PRICE', threshold: 2, rewardValue: Math.round(price * 1.6), cardDependencyFlag: false }
        : { promoId: `p${seed % 997}`, bestPromotion: true, rewardType: 'NEW_PRICE', threshold: 1, rewardValue: Math.round(price * 0.7), cardDependencyFlag: memberOnly },
    );
  }
  return raw;
}

const TOTALS = { none: 1000, query: 480, department: 600, aisle: 180, shelf: 36, specials: 400 };

function search(body) {
  const q = body.algoliaQuery;
  const filters = String(q.filters).split(' AND ');
  const categories = filters.filter((entry) => /^category\d/.test(entry)).map((entry) => entry.replace(/^category\d[A-Z]{2}:"?/, '').replace(/"$/, '').replaceAll('\\"', '"'));
  const special = filters.some((entry) => entry.startsWith('onPromotion'));
  const kind = special ? 'specials' : q.query ? 'query' : ['none', 'department', 'aisle', 'shelf'][Math.min(categories.length, 3)];
  const total = categories.length >= 3 ? TOTALS.shelf : TOTALS[kind];
  const scope = kind === 'query' ? `q:${q.query}` : `${categories.join('>')}${special ? '!' : ''}`;
  const page = q.page ?? 0;
  const start = page * q.hitsPerPage;
  const products = [];
  for (let index = start; index < Math.min(total, start + q.hitsPerPage); index++) products.push(product(scope, index, { special }));
  const facets = {};
  for (const facet of q.facets ?? []) {
    const level = Number(/category(\d)/.exec(facet)?.[1] ?? 0);
    facets[facet] = Object.fromEntries((level === 0 ? tree : []).map((department) => [department.name, 100]));
  }
  return { products, totalHits: total, totalPages: Math.ceil(total / q.hitsPerPage), algoliaSearchResult: { facets } };
}

// ---- pictures: real PNGs of the size asked for, noisy enough not to compress to nothing

import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buffer) => {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};

const pictures = new Map();
export function picture(width, height, variant = 0) {
  const key = `${width}x${height}:${variant}`;
  if (pictures.has(key)) return pictures.get(key);
  const raw = Buffer.alloc((width * 4 + 1) * height);
  let state = 12345 + variant;
  const cx = width / 2;
  const cy = height / 2;
  const radius = width * 0.36;
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    for (let x = 0; x < width; x++) {
      const at = row + 1 + x * 4;
      const inside = (x - cx) ** 2 + (y - cy) ** 2 < radius ** 2;
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const noise = (state >>> 28) * 3;
      raw[at] = inside ? 40 + variant * 20 + noise + (y / height) * 120 : 255;
      raw[at + 1] = inside ? 120 + noise + (x / width) * 80 : 255;
      raw[at + 2] = inside ? 200 - variant * 10 + noise : 255;
      raw[at + 3] = 255;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
  pictures.set(key, png);
  return png;
}

// ---- fetch

const json = (value) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const realFetch = globalThis.fetch;

const began = Date.now();
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(typeof input === 'string' ? input : (input.url ?? input));
  if (url.host !== 'www.newworld.co.nz' && url.host !== 'api-prod.newworld.co.nz') return realFetch(input, options);
  if (process.env.GCC_BENCH_LOG) console.error(`${String(Date.now() - began).padStart(5)} ms  ${options.method ?? 'GET'} ${url.pathname}${options.body ? ' ' + options.body.slice(0, 0) : ''}`);
  await sleep(LATENCY);
  const path = url.pathname.replace(/^\/v1\/edge/, '');
  if (path === '/api/user/get-current-user') return json({ access_token: 'bench', expires_time: new Date(Date.now() + 3600e3).toISOString(), current_time: new Date().toISOString() });
  if (path === '/store') return json({ stores });
  if (/\/categories$/.test(path)) return json(tree);
  if (path === '/search/paginated/products') return json(search(JSON.parse(options.body)));
  if (/decorateProducts$/.test(path)) return json({ products: JSON.parse(options.body).productIds.map((id, index) => ({ ...product(`lookup`, index, {}), productId: id })) });
  if (/\/product\//.test(path)) return json({ productId: decodeURIComponent(path.split('/').pop()), description: 'A fixture product.', ingredientStatement: 'Water, salt.', sku: '9400000000000' });
  return new Response('not found', { status: 404 });
};
