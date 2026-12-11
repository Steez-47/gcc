// What the assistant can do: look around the stores it may use, read what the
// shopper buys, and put suggestions in front of them. None of it changes a
// trolley; the shopper does that, by pressing Add on a suggestion.

import { available, compareLine, sourceAvailable, summarise } from './compare.js';
import { bestRateCents, totalCents } from './pricing.js';
import { priceVerdict } from './prices.js';
import { proteinPerDollar } from './protein.js';
import { isLink } from './recipe.js';
import { canSuggest } from './recommend.js';
import { CLEARANCE, SHOP_NAMES, STORE_NAMES } from './shops.js';

const SEARCHES = 8; // at once
const SUGGESTIONS = 40;
const TEXT_CHARS = 600; // of each part of a product's description

const money = (cents) => (cents == null ? null : `$${(cents / 100).toFixed(2)}`);
const price = (product) => (product.priceCents == null ? null : `${money(product.priceCents)}${product.perKg ? '/kg' : ''}`);

/** A product in as few words as will do. Empty fields are left out. */
function describe(product) {
  return {
    id: product.id,
    name: product.name,
    size: product.size || undefined,
    price: price(product) ?? 'unknown',
    was: money(product.wasCents) ?? undefined,
    // Reduced to Clear's line under the price is the best-before date, not a deal.
    deal: product.shop === 'reducedtoclear' ? undefined : product.promo || undefined,
    best_before: product.shop === 'reducedtoclear' ? product.promo || 'not given' : undefined,
    shop: SHOP_NAMES[product.shop],
    unit_price: product.unitPrice ? `${money(product.unitPrice.cents)}/${product.unitPrice.per}` : undefined,
    needs_card: product.memberOnly || undefined,
    sold_by_weight: product.perKg || undefined,
    out_of_stock: product.inStock === false || undefined,
    bought_before: product.boughtBefore || undefined,
    shelf: product.subcategory ?? product.category ?? undefined,
  };
}

/** The nearest amount the store will actually sell. */
export function sellable(product, wanted) {
  const quantity = Number(wanted) > 0 ? Number(wanted) : product.qtyMin;
  if (!product.perKg) return Math.min(50, Math.max(1, Math.round(quantity)));
  const steps = Math.round((Math.min(20, Math.max(quantity, product.qtyMin)) - product.qtyMin) / product.qtyStep);
  return Number((product.qtyMin + steps * product.qtyStep).toFixed(3));
}

const pairKey = (from, to) => JSON.stringify([from.retailer, from.id, to.retailer, to.id]);

const text = (description) => ({ type: 'string', description });
const orNull = (description) => ({ type: ['string', 'null'], description });
const flag = (description) => ({ type: 'boolean', description });
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const tool = (name, description, properties = {}) => ({ type: 'function', name, description, strict: true, parameters: object(properties) });

/** The tools for a question that may use `stores`, the one being shopped at first. */
export function toolsFor(stores) {
  // With one store there is nothing to choose, so nothing asks which.
  const at = stores.length > 1 ? { store: { type: 'string', enum: [...stores], description: 'Which store. clearance is CrackerJack and Reduced to Clear together.' } } : {};
  const the = stores.length > 1 ? 'a store' : 'the store';
  return [
    tool('search_products', `Search ${the}. Give several searches at once when you need several things. Each returns its best matches with today’s prices.`, {
      ...at,
      queries: { type: 'array', items: { type: 'string' }, description: `Up to ${SEARCHES} plain searches such as "beef mince" or "wholemeal bread"` },
      sort: { type: 'string', enum: ['best_match', 'price', 'unit_price'], description: 'Order of the matches. unit_price is price per kg, litre or item.' },
      specials_only: flag('Only products that are on special'),
    }),
    tool('list_aisles', `The departments of ${the} and the aisles in each.`, { ...at }),
    tool('browse_aisle', 'Products in a department or one of its aisles, or its specials. Use names from list_aisles.', {
      ...at,
      department: orNull('Department name, or null for the whole store (only with specials_only)'),
      aisle: orNull('Aisle name, or null for the whole department'),
      specials_only: flag('Only products that are on special'),
    }),
    tool('product_details', 'Ingredients, allergens, nutrition, protein per dollar and price history of one product.', { product_id: text('An id from another tool') }),
    tool('shopping_habits', 'What this shopper has bought, going by their store account: how often and how lately, what is likely running low, what of it is on special. Also what they have only put in the trolley, and their saved bundles and price watches.', { ...at }),
    tool('view_trolley', `What is in the trolley${stores.length > 1 ? ' of one store' : ''} now, with its total and the budget.`, { ...at }),
    tool('find_cheaper_swaps', 'Cheaper like-for-like replacements for the things in the trolley.', { ...at }),
    ...(stores.length > 1
      ? [
          tool(
            'compare_stores',
            'Compare one source store with all other allowed stores. Only available, same-size matches count. Different sizes are listed separately for unit price only. Never pair search results yourself.',
            { ...at, product_ids: { type: ['array', 'null'], items: { type: 'string' }, description: 'Exact product IDs from the source store only. Use null for its whole trolley.' } },
          ),
        ]
      : []),
    tool('read_recipe', 'The ingredients of a recipe web page the shopper has linked.', { url: text('The link exactly as the shopper wrote it') }),
    tool('suggest_items', 'Show the shopper products with Add buttons. The only way to put things in front of them; it adds nothing by itself.', {
      title: text('A few words, such as "Three cheap dinners"'),
      items: {
        type: 'array',
        items: object({
          product_id: text('An id from another tool'),
          quantity: { type: 'number', description: 'Packs, or kilograms for products sold by weight' },
          replaces_product_id: orNull('For a swap: the trolley product this takes the place of. Otherwise null.'),
          why: orNull('A few words, only if it is not obvious'),
        }),
      },
    }),
  ];
}

/** `chat` holds what the conversation has seen: `known` products by id, and what the shopper `said`. */
export function createShopTools({ service }) {
  const see = (chat, product) => {
    chat.known.set(String(product.id), product);
    return describe(product);
  };
  const known = (chat, id) => {
    const product = chat.known.get(String(id));
    if (!product) throw new Error(`No product ${id} has come up yet. Search for it first.`);
    return product;
  };
  const cartLines = async (retailer) => (await service.trolley(retailer)).lines;
  const refused = (store) => new Error(`The shopper has not let you use ${STORE_NAMES[store] ?? store}`);
  /** The store `product` is from, which has to be one of those allowed. */
  const storeOf = (product, { stores, retailer }) => {
    const from = product.retailer ?? retailer;
    if (!stores.includes(from)) throw refused(from);
    return from;
  };

  // Sorted here, among the best matches: the whole store sorted by price starts with near misses.
  const sorted = (products, sort) => {
    if (sort === 'price') return [...products].sort((a, b) => bestRateCents(a) - bestRateCents(b));
    if (sort === 'unit_price') return [...products].sort((a, b) => (a.unitPrice?.cents ?? Infinity) - (b.unitPrice?.cents ?? Infinity));
    return products;
  };

  // A specials list leaves Reduced to Clear out, as it shows no former prices,
  // though all it sells is marked down. This is what it has in the same place.
  async function reducedToClear(retailer, specials, options) {
    if (retailer !== CLEARANCE || !specials) return null;
    const found = await service.list(retailer, options).catch(() => null);
    return (found?.products ?? []).filter((product) => product.shop === 'reducedtoclear' && canSuggest(product));
  }

  const run = {
    async search_products(context, { queries, sort, specials_only }) {
      const { retailer, chat, onFound } = context;
      const wanted = [...new Set(queries.map((query) => query.trim()).filter(Boolean))].slice(0, SEARCHES);
      if (!wanted.length) throw new Error('Give something to search for');
      const each = wanted.length > 3 ? 6 : 10;
      const results = await Promise.all(
        wanted.map(async (query) => {
          try {
            const [found, cheap] = await Promise.all([service.list(retailer, { query, specials: specials_only }), reducedToClear(retailer, specials_only, { query })]);
            const best = sorted(found.products, sort).slice(0, each);
            const beside = cheap && sorted(cheap, sort).slice(0, 4);
            onFound?.({ query, total: found.total, products: [...best, ...(beside ?? [])] });
            return { query, total: found.total, products: best.map((product) => see(chat, product)), reduced_to_clear: beside?.map((product) => see(chat, product)) };
          } catch (error) {
            onFound?.({ query, failed: true, products: [] });
            return { query, error: error.message };
          }
        }),
      );
      return { store: context.stores.length > 1 ? retailer : undefined, results };
    },

    async list_aisles({ retailer }) {
      const tree = await service.categories(retailer);
      return { departments: tree.map((department) => ({ department: department.name, aisles: department.children.map((aisle) => aisle.name) })) };
    },

    async browse_aisle({ retailer, chat, onFound }, { department, aisle, specials_only }) {
      if (!department && !specials_only) throw new Error('Name a department');
      const tree = await service.categories(retailer);
      const same = (a, b) => a.toLowerCase() === b.toLowerCase();
      const found = department ? tree.find((entry) => same(entry.name, department)) : null;
      if (department && !found) throw new Error(`There is no department "${department}". Use list_aisles.`);
      const inside = found && aisle ? found.children.find((entry) => same(entry.name, aisle)) : null;
      if (aisle && !inside) throw new Error(`There is no aisle "${aisle}" in ${department}. Use list_aisles.`);
      const place = { department: found?.value, aisle: inside?.value };
      const [page, cheap] = await Promise.all([service.list(retailer, { ...place, specials: specials_only }), reducedToClear(retailer, specials_only, place)]);
      const products = page.products.slice(0, 24);
      const beside = cheap?.slice(0, 12);
      onFound?.({ total: page.total, products: [...products, ...(beside ?? [])] });
      return { total: page.total, products: products.map((product) => see(chat, product)), reduced_to_clear: beside?.map((product) => see(chat, product)) };
    },

    async product_details(context, { product_id }) {
      const product = known(context.chat, product_id);
      const retailer = storeOf(product, context);
      const [detail, history] = await Promise.all([service.detail(retailer, product.id), service.priceHistory(retailer, product).catch(() => null)]);
      const perDollar = proteinPerDollar(product, detail.protein);
      return {
        ...describe(product),
        details: detail.sections.map(({ title, text: body }) => ({ title, text: body.slice(0, TEXT_CHARS) })),
        nutrition: detail.nutrition ? { note: detail.nutrition.note, columns: detail.nutrition.columns, rows: detail.nutrition.rows.slice(0, 30) } : 'not listed',
        protein_grams_per_dollar: perDollar ? Math.round(perDollar * 10) / 10 : undefined,
        price_history: history?.summary ? priceVerdict(history.summary, { special: Boolean(product.special) }).text : 'none yet',
      };
    },

    async shopping_habits({ retailer, chat, onFound }) {
      const [personal, saved, watched] = await Promise.all([service.homePersonal(retailer), service.bundles(retailer), service.watches(retailer)]);
      // The clearance shops have no account: what was put in the trolley here is all there is.
      const noAccount = retailer === CLEARANCE;
      const added = noAccount ? personal.usualShop.map((entry) => entry.product) : personal.picks;
      onFound?.({ products: [...personal.regulars.map((entry) => entry.product), ...personal.buyAgain, ...added] });
      const regulars = personal.regulars.map(({ product, times, daysAgo, quantity }) => ({
        ...see(chat, product),
        times_bought: times,
        days_since_last: daysAgo,
        usual_quantity: quantity,
      }));
      const listed = new Set(personal.regulars.map((entry) => entry.product.id));
      return {
        signed_in_to_store: personal.signedIn,
        regulars,
        also_bought_before: personal.buyAgain.filter((product) => !listed.has(product.id)).map((product) => see(chat, product)),
        only_added_to_trolley: added.map((product) => see(chat, product)),
        running_low: personal.runningLow.map(({ product, every, since }) => ({ ...see(chat, product), usually_every_days: every, days_since: since })),
        theirs_on_special_now: personal.onSpecial.map((product) => product.id),
        saved_bundles: saved.bundles.map((bundle) => ({
          name: bundle.name,
          items: bundle.items.filter((item) => canSuggest(item.product)).map((item) => ({ ...see(chat, item.product), quantity: item.quantity })),
        })),
        price_watches: watched.watches.map((watch) => ({ ...see(chat, watch.product), waiting_for: money(watch.targetCents), reached: watch.hit })),
        note: noAccount
          ? 'These shops have no account, so there is no order history: only what has been put in the trolley here.'
          : personal.buyAgain.length < 3
            ? 'There is very little purchase history. What was only added to the trolley is a weak hint, so ask what they like rather than guessing.'
            : undefined,
        problems: personal.errors.length ? personal.errors : undefined,
      };
    },

    async view_trolley({ retailer, chat, onFound }) {
      const view = await service.trolley(retailer);
      onFound?.({ products: view.lines.map((line) => line.product) });
      const budget = service.getSettings().budgetCents;
      return {
        items: view.lines.map((line) => ({ ...see(chat, line.product), quantity: line.quantity, line_total: money(line.totalCents) })),
        subtotal: money(view.subtotalCents),
        saving: money(view.savingsCents),
        budget: money(budget) ?? 'none set',
        signed_in_to_store: view.account.signedIn,
      };
    },

    async find_cheaper_swaps({ retailer, chat, onFound }) {
      const found = await service.swaps(retailer);
      onFound?.({ products: found.swaps.flatMap(({ options }) => options.map((option) => option.product)) });
      return {
        checked: found.checked,
        swaps: found.swaps.map(({ from, options }) => ({
          instead_of: { ...see(chat, from.product), quantity: from.quantity, costs: money(from.costCents) },
          options: options.map((option) => ({
            ...see(chat, option.product),
            quantity: option.quantity,
            costs: money(option.costCents),
            saves: money(option.savedCents),
            kind: { save: 'cheaper for about as much', less: 'cheaper but less of it', more: 'costs more, much more of it' }[option.kind],
          })),
        })),
      };
    },

    async compare_stores({ retailer, stores, chat, onFound, onComparison }, { product_ids }) {
      const products = product_ids && [...new Set(product_ids)].map((id) => {
        const product = known(chat, id);
        if (storeOf(product, { stores, retailer }) !== retailer) throw new Error(`Choose products from ${STORE_NAMES[retailer]} only. Other stores are checked automatically.`);
        return { ...product, retailer };
      });
      // The shopper can read the first store’s matches while the next is still answering.
      const summaries = new Map();
      const onStore = (store, rows, notice) => {
        const lines = rows.map((row, index) => ({ ...compareLine(row, store), index }));
        const summary = summarise(lines);
        summaries.set(store, summary);
        const { compared, hereCents, thereCents } = summary;
        if (compared.length) onComparison?.({ store, compared, hereCents, thereCents, checked: rows.length, notice });
      };
      const { rows, problems, skipped } = await service.findElsewhere(retailer, stores, products, { onStore });
      if (!rows.length) return { note: products ? 'No products were given.' : `The ${STORE_NAMES[retailer]} trolley is empty, so there is nothing to compare.` };
      const destinations = stores.filter((store) => store !== retailer);
      const matches = [];
      const missing = [];
      const sizes = [];
      const unavailable = rows.filter((row) => !sourceAvailable(row))
        .map((row) => ({ name: row.product.name, store: STORE_NAMES[retailer], reason: 'source price or stock unavailable' }));
      const shown = [];
      const totals = [];
      const paired = rows.map(() => []);
      let saved = 0;
      for (const store of destinations) {
        const { compared, unmatched, hereCents, thereCents } = summaries.get(store);
        if (compared.length) {
          totals.push({ store: STORE_NAMES[store], matched: compared.length, here: money(hereCents), there: money(thereCents) });
          saved = Math.max(saved, hereCents - thereCents);
        }
        for (const { index, product, match, kind, costCents, thereCents: cost } of compared) {
          chat.matched.add(pairKey(product, match));
          shown.push(match);
          paired[index].push({
            store: STORE_NAMES[store], ...see(chat, match),
            matched_on: kind === 'barcode' ? 'same barcode' : 'same brand, name and size',
            costs: money(cost),
            ...(cost < costCents ? { saves: money(costCents - cost) } : cost > costCents ? { dearer_by: money(cost - costCents) } : { same_price: true }),
          });
        }
        for (const line of unmatched) {
          const source = { name: line.product.name, size: line.product.size, store: STORE_NAMES[store] };
          if (line.otherSize) {
            const { product, packs, cost, rate } = line.otherSize;
            const percent = Math.round(Math.abs(1 - rate) * 100);
            sizes.push({
              ...source, other_pack: describe(product), quantity_for_about_as_much: packs, costs: money(cost),
              per_unit: !percent ? 'about the same' : `${percent}% ${rate < 1 ? 'cheaper' : 'dearer'}`,
            });
          }
          if (line.closest && !available(line.closest)) unavailable.push({ ...source, reason: line.outOfStock ? 'out of stock' : 'price unavailable' });
        }
      }
      rows.forEach((row, index) => {
        if (!sourceAvailable(row)) return;
        const elsewhere = paired[index];
        const absent = destinations.filter((store) => !row.unchecked.includes(store) && !row.found.some((entry) => entry.store === store));
        if (absent.length) missing.push({ name: row.product.name, not_found_at: absent.map((store) => `${STORE_NAMES[store]}${row.partly.includes(store) ? ' (only partly checked)' : ''}`) });
        if (elsewhere.length) matches.push({
          [products ? 'product' : 'in_trolley']: {
            ...see(chat, row.product), store: STORE_NAMES[retailer], quantity: row.quantity,
            costs: money(row.costCents ?? totalCents([{ product: row.product, quantity: row.quantity }])),
          },
          elsewhere,
        });
      });
      onFound?.({ products: shown });
      const unchecked = destinations.filter((store) => rows.some((row) => row.unchecked.includes(store)));
      return {
        checked: rows.length,
        matches,
        totals_by_store: totals,
        would_save: saved ? money(saved) : undefined,
        other_sizes: sizes.length ? sizes : undefined,
        unavailable: unavailable.length ? unavailable : undefined,
        no_match: missing.length ? missing : undefined,
        could_not_check: unchecked.length ? unchecked.map((store) => STORE_NAMES[store]) : undefined,
        problems: Object.keys(problems).length ? Object.fromEntries(Object.entries(problems).map(([store, why]) => [STORE_NAMES[store], why])) : undefined,
        not_checked: skipped ? `${skipped} more items, over the limit for one go` : undefined,
        note: 'Only matches are like for like. Each total covers its own matched items. would_save is the largest saving on one store’s matched set. Give coverage and any outages. Different sizes are for unit prices only and cannot replace trolley items.',
      };
    },

    async read_recipe({ chat }, { url }) {
      // Only links the shopper typed: text from elsewhere must not choose what gets fetched.
      if (!isLink(url) || !chat.said.some((said) => said.split(/\s+/).includes(url))) throw new Error('Only a link the shopper has pasted can be read');
      return service.recipe(url);
    },

    async suggest_items({ retailer, stores, chat, onSuggestion }, { title, items }) {
      // What is being replaced can be in any of the trolleys.
      const trolleys = await Promise.all(stores.map((store) => cartLines(store).catch(() => [])));
      const inTrolley = new Map(trolleys.flatMap((trolley, index) => trolley.map((line) => [String(line.product.id), { ...line.product, retailer: stores[index] }])));
      const lines = [];
      const unknown = [];
      const left = [];
      for (const item of items.slice(0, SUGGESTIONS)) {
        const found = chat.known.get(String(item.product_id));
        // Something seen before its store was taken away is as good as never seen.
        if (!found || !stores.includes(found.retailer ?? retailer)) {
          unknown.push(item.product_id);
          continue;
        }
        const product = found.retailer ? found : { ...found, retailer };
        const quantity = sellable(product, item.quantity);
        const replaces = inTrolley.get(String(item.replaces_product_id)) ?? null;
        // Across stores, "instead of" says it is the same product, so it has to have been found to be.
        if (item.replaces_product_id != null && !replaces) {
          left.push({ product_id: item.product_id, why: 'The item to replace is not in a trolley.' });
          continue;
        }
        if (replaces && replaces.retailer !== product.retailer && (!available(product) || !chat.matched.has(pairKey(replaces, product)))) {
          left.push({ product_id: item.product_id, why: 'compare_stores has not matched it as the same product as what it would replace. Leave it out, or, only if the shopper asked for something different, give replaces_product_id as null.' });
          continue;
        }
        // Two things in place of one would both be bought by Add all.
        if (replaces && lines.some((line) => line.replaces?.id === replaces.id && line.product.id !== product.id)) {
          left.push({ product_id: item.product_id, why: 'Something else in this list already replaces that item. Offer one replacement for it, and mention any other in words.' });
          continue;
        }
        // Listed twice, it is one line: Add sets the amount, so two lines would buy only the larger.
        const same = lines.find((line) => line.product.id === product.id && line.replaces?.id === replaces?.id);
        if (same) same.quantity = sellable(product, same.quantity + quantity);
        else lines.push({ product, quantity, replaces, why: item.why || null });
      }
      if (!lines.length) throw new Error(left.length ? `Nothing was shown. ${left[0].why}` : 'None of those ids has come up. Search for the products first.');
      const total = totalCents(lines);
      onSuggestion({ title, items: lines, totalCents: total });
      const from = [...new Set(lines.map((line) => line.product.retailer))];
      return {
        shown: lines.length,
        total: money(total),
        by_store: from.length > 1 ? Object.fromEntries(from.map((store) => [STORE_NAMES[store], money(totalCents(lines.filter((line) => line.product.retailer === store)))])) : undefined,
        ids_not_found: unknown.length ? unknown : undefined,
        not_shown: left.length ? left : undefined,
        note: 'Shown with Add buttons. Nothing is in a trolley until the shopper presses one.',
      };
    },
  };

  return {
    /** `context.stores` are those allowed; `context.retailer` is the one being shopped at. */
    run(name, context, args) {
      if (!Object.hasOwn(run, name)) throw new Error(`There is no tool called ${name}`);
      const stores = context.stores ?? [context.retailer];
      const store = args.store ?? context.retailer;
      if (!stores.includes(store)) throw refused(store);
      return run[name]({ ...context, stores, retailer: store }, args);
    },
  };
}
