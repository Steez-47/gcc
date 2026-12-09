import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { hasCard, standardSpecials } from '../src/core/cards.js';
import { createService } from '../src/core/service.js';
import { normalizeProduct as newWorld } from '../src/core/newworld.js';
import { normalizeProduct as woolworths, normalizeSummary } from '../src/core/woolworths.js';

const clubPrice = { sku: 1, name: 'maltesers chocolate', brand: 'maltesers', unit: 'Each', price: { salePrice: 4.49, originalPrice: 7.59, isClubPrice: true, isSpecial: true } };
const nwItem = (promotions, extra = {}) => ({ productId: '1-EA-000', name: 'Rolls', brand: 'Sorbent', singlePrice: { price: 1099 }, promotions, ...extra });
const cardPromo = { bestPromotion: true, rewardType: 'NEW_PRICE', rewardValue: 839, threshold: 1, limit: 12, cardDependencyFlag: true };

test('without an Everyday Rewards card the regular price stands', () => {
  const p = woolworths(clubPrice, { card: false });
  assert.deepEqual([p.priceCents, p.wasCents, p.memberOnly, p.special], [759, null, false, false]);
  const kept = woolworths(clubPrice, { card: true });
  assert.deepEqual([kept.priceCents, kept.wasCents, kept.memberOnly], [449, 759, true]);
  // An ordinary special is a special whether or not there is a card.
  const sale = { ...clubPrice, price: { salePrice: 5, originalPrice: 6, isSpecial: true } };
  assert.deepEqual([woolworths(sale, { card: false }).priceCents, woolworths(sale, { card: false }).special], [500, true]);
});

test('without a Clubcard a member-only promotion is not on offer', () => {
  const p = newWorld(nwItem([cardPromo]), { card: false });
  assert.deepEqual([p.priceCents, p.wasCents, p.memberOnly, p.special, p.promo, p.limit], [1099, null, false, false, null, null]);
  assert.equal(newWorld(nwItem([cardPromo])).priceCents, 839);
  // A promotion open to everyone is left alone, and wins over a card one.
  const open = { bestPromotion: false, rewardType: 'NEW_PRICE', rewardValue: 950, threshold: 1, cardDependencyFlag: false };
  const both = newWorld(nwItem([cardPromo, open]), { card: false });
  assert.deepEqual([both.priceCents, both.wasCents, both.special, both.memberOnly], [950, 1099, true, false]);
  const multi = newWorld(nwItem([{ rewardType: 'NEW_PRICE', rewardValue: 600, threshold: 2, cardDependencyFlag: true }]), { card: false });
  assert.deepEqual([multi.multibuy, multi.promo], [null, null]);
});

test('an account\'s buy-again list follows the card setting too', () => {
  const item = { sku: 7, productName: 'Chips', brand: 'Bluebird', variants: [{ unitOfMeasure: 'EA', variantKey: '7-EA', variantPrice: { sellingPrice: 3, wasPrice: 5, isClubPrice: true, isSpecial: false } }] };
  assert.deepEqual([normalizeSummary(item).priceCents, normalizeSummary(item).memberOnly], [300, true]);
  const plain = normalizeSummary(item, { card: false });
  assert.deepEqual([plain.priceCents, plain.wasCents, plain.memberOnly, plain.special], [500, null, false, false]);
});

test('people have a card until they say otherwise', () => {
  assert.equal(hasCard({}, 'newworld'), true);
  assert.equal(hasCard({ cards: { newworld: false } }, 'newworld'), false);
  assert.equal(hasCard({ cards: { newworld: false } }, 'woolworths'), true);
});

const entry = (id, special, memberOnly = false) => ({ id, special, memberOnly, priceCents: 100, wasCents: special ? 150 : null });

test('card-free specials are read from several of the store\'s pages and thinned', async () => {
  const asked = [];
  // 'e' is marked special but costs what it always does.
  const pages = { 1: [entry('a', true), entry('b', true, true)], 2: [entry('c', true), entry('a', true)], 3: [entry('d', false), { ...entry('e', true), wasCents: null }] };
  const read = async (page) => (asked.push(page), { products: pages[page] ?? [], total: 900, page, hasMore: page < 9, store: 'S' });
  const result = await standardSpecials(read, { retailer: 'newworld', page: 1 });
  assert.deepEqual(asked.sort(), [1, 2, 3]);
  assert.deepEqual(result.products.map((p) => p.id), ['a', 'c']);
  // The count is "at least", and the next page carries on where this one stopped.
  assert.deepEqual([result.total, result.capped, result.hasMore, result.partial, result.store], [2, true, true, true, 'S']);
  asked.length = 0;
  await standardSpecials(read, { retailer: 'newworld', page: 2 });
  assert.deepEqual(asked.sort(), [4, 5, 6]);
});

test('card-free specials stop at the end of the store\'s list', async () => {
  const asked = [];
  const read = async (page) => (asked.push(page), { products: [entry('a', true)], total: 1, page, hasMore: false });
  const result = await standardSpecials(read, { retailer: 'newworld' });
  assert.deepEqual([asked, result.hasMore, result.capped, result.total], [[1], false, false, 1]);
});

test('card-free specials are an error rather than quietly short', async () => {
  const read = async (page) => {
    if (page === 2) throw new Error('boom');
    return { products: [], total: 0, page, hasMore: true };
  };
  await assert.rejects(standardSpecials(read, { retailer: 'newworld' }), /boom/);
  await assert.rejects(standardSpecials(async () => { throw new Error('down'); }, { retailer: 'newworld' }), /down/);
});

const scratchDirectory = () => mkdtemp(path.join(tmpdir(), 'gcc-cards-'));

test('the card setting is saved, reaches the store and clears what was remembered', async () => {
  const directory = await scratchDirectory();
  const seen = [];
  const shelf = (card) => [{ retailer: 'newworld', id: 'x', name: 'Rolls', brand: 'Sorbent', size: '', priceCents: card ? 839 : 1099, perKg: false, memberOnly: card, special: card }];
  let card = true;
  const store = {
    setStore() {},
    setCard(on) {
      card = on;
      seen.push(on);
    },
    lookup: async () => shelf(card),
    list: async ({ specials, page = 1 }) => ({ products: specials ? [...shelf(true), { ...shelf(true)[0], id: `plain-${page}`, memberOnly: false, special: true, priceCents: 500, wasCents: 800 }] : shelf(card), total: 80, page, hasMore: page < 3 }),
  };
  const service = await createService(directory, { adapters: { woolworths: store, newworld: store } });
  assert.equal(service.getSettings().cards.newworld, true);

  // With the card, the store's specials are passed on as they are.
  assert.equal((await service.list('newworld', { specials: true })).products.length, 2);

  await service.setCard('newworld', false);
  assert.deepEqual(seen, [true, true, false]);
  assert.equal(service.getSettings().cards.newworld, false);
  assert.equal(service.getSettings().cards.woolworths, true);
  const specials = await service.list('newworld', { specials: true });
  assert.deepEqual(specials.products.map((p) => p.id), ['plain-1', 'plain-2', 'plain-3']);
  assert.equal(specials.partial, true);

  // It is still the answer next time the app opens.
  const again = await createService(directory, { adapters: { woolworths: store, newworld: store } });
  assert.equal(again.getSettings().cards.newworld, false);
  await again.flush();
  await service.flush();
});

test('prices with and without a card are kept in separate diaries', async () => {
  const directory = await scratchDirectory();
  let card = true;
  const make = () => [{ retailer: 'newworld', id: 'x', name: 'Rolls', brand: 'Sorbent', size: '', priceCents: card ? 839 : 1099, perKg: false }];
  const store = { setStore() {}, setCard: (on) => (card = on), lookup: async () => make(), list: async () => ({ products: make(), total: 1, page: 1, hasMore: false }) };
  const service = await createService(directory, { adapters: { woolworths: store, newworld: store } });
  const product = make()[0];
  assert.equal((await service.priceHistory('newworld', product)).summary.currentCents, 839);
  await service.setCard('newworld', false);
  assert.equal((await service.priceHistory('newworld', product)).summary.currentCents, 1099);
  await service.setCard('newworld', true);
  assert.equal((await service.priceHistory('newworld', product)).summary.currentCents, 839);
  await service.flush();
});
