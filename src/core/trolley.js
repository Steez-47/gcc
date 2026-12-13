// One trolley per store. Signed out, it is kept on this computer. Signed in, the
// store's own account trolley is the real one, and anything collected while
// signed out is moved into it.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { priceLines } from './pricing.js';
import { freshen } from './saved.js';
import { CLEARANCE } from './shops.js';
import { hasEach, inUnit, quantityIn } from './units.js';

const ADDED_LIMIT = 40; // how many products added here are remembered
const PRICES_GOOD_FOR = 10 * 60000;
const round = (quantity) => Math.round(quantity * 1000) / 1000;

const perShop = (make) => ({ woolworths: make(), newworld: make(), [CLEARANCE]: make() });

// `usuals` is everything ever added here. It is not a record of what was bought;
// the name is the one already in people's saved files.
const emptyData = () => ({ local: perShop(() => ({})), usuals: perShop(() => ({})) });

export async function createTrolley(file, { accounts, adapters, storeFor = () => null }) {
  let data = emptyData();
  try {
    const saved = JSON.parse(await readFile(file, 'utf8'));
    data = { local: { ...data.local, ...saved.local }, usuals: { ...data.usuals, ...saved.usuals } };
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`Ignoring unreadable trolley file: ${error.message}`);
  }

  const status = perShop(() => ({ signedIn: false, name: null }));
  const subjects = perShop(() => null);
  let nextSession = 0;
  const remote = perShop(() => null);
  const seen = perShop(() => new Map());
  const queues = {};
  const pricing = new Map(); // in-flight lookups, superseded by a store or card change
  const priced = {}; // when saved prices were last checked
  let saving = Promise.resolve();
  let dirReady = false;

  function save() {
    saving = saving
      .then(async () => {
        if (!dirReady) {
          await mkdir(path.dirname(file), { recursive: true });
          dirReady = true;
        }
        await writeFile(`${file}.tmp`, JSON.stringify(data));
        await rename(`${file}.tmp`, file);
      })
      .catch((error) => console.warn(`Could not save the trolley: ${error.message}`));
    return saving;
  }

  /** Changes to one store's trolley happen strictly one after another. */
  function inTurn(retailer, task) {
    const run = (queues[retailer] ?? Promise.resolve()).then(task);
    queues[retailer] = run.catch(() => {});
    return run;
  }

  const known = (retailer, id) => seen[retailer].get(id) ?? data.local[retailer][id]?.product ?? data.usuals[retailer][id]?.product;

  // A first name cannot identify an account. Scope purchase history to one
  // verified session, without sending store identifiers or tokens to the UI.
  async function checkAccount(retailer, { refresh = false } = {}) {
    const { subject, signedIn, name } = await accounts[retailer].status({ includeSubject: true });
    const same = signedIn && subject && subject === subjects[retailer];
    subjects[retailer] = signedIn ? subject : null;
    if (!same) {
      remote[retailer] = null;
      seen[retailer].clear();
    }
    status[retailer] = signedIn ? { signedIn, name, session: same ? status[retailer].session : ++nextSession } : { signedIn, name };
    // An edit failure can also reveal a changed or unidentifiable session.
    // Recover its cart before handing the UI a replacement view.
    if (signedIn && (refresh || !same)) remote[retailer] = await accounts[retailer].cart();
  }

  /** Account trolleys only describe products briefly, so fill in the rest. */
  async function describe(retailer, cart) {
    const missing = cart.lines.filter((line) => !line.image && !known(retailer, line.id)).map((line) => line.id);
    if (missing.length) {
      try {
        for (const product of await adapters[retailer].lookup(missing)) seen[retailer].set(product.id, product);
      } catch (error) {
        console.warn(`Could not describe trolley items: ${error.message}`);
      }
    }
    return cart.lines.map((line) => {
      const seenBefore = known(retailer, line.id);
      // The cart says how this one is being bought, which may not be how it was last seen.
      const product = seenBefore && inUnit(seenBefore, line.perKg);
      return {
        quantity: line.quantity,
        totalCents: line.totalCents,
        product: {
          qtyMin: line.perKg ? 0.5 : 1,
          qtyStep: line.perKg ? 0.1 : 1,
          size: line.perKg ? 'per kg' : '',
          ...product,
          retailer,
          id: line.id,
          variantKey: line.variantKey,
          perKg: line.perKg,
          name: product?.name ?? line.name,
          brand: product?.brand ?? line.brand,
          image: product?.image ?? line.image,
          priceCents: line.priceCents ?? product?.priceCents ?? null,
          // What the shelf says, as opposed to what this line was charged.
          shelf: product?.shelf ?? (product?.priceCents > 0 ? { priceCents: product.priceCents, wasCents: product.wasCents } : null),
        },
      };
    });
  }

  async function view(retailer, notice = null) {
    const account = { ...status[retailer] };
    if (account.signedIn && remote[retailer]) {
      const cart = remote[retailer];
      const lines = await describe(retailer, cart);
      // New World does not total the savings itself, so compare with the shelf.
      const savingsCents =
        cart.savingsCents ||
        lines.reduce((sum, { product, quantity, totalCents }) => {
          const full = product.shelf?.wasCents ?? product.shelf?.priceCents;
          return sum + (full ? Math.max(0, Math.round(full * quantity) - totalCents) : 0);
        }, 0);
      return { retailer, account, lines, subtotalCents: cart.subtotalCents, savingsCents, store: cart.store, unavailable: cart.unavailable, problems: cart.problems, notice };
    }
    const lines = priceLines(Object.values(data.local[retailer]).map(({ product, quantity }) => ({ product, quantity })));
    return {
      retailer,
      account,
      lines,
      subtotalCents: lines.reduce((sum, line) => sum + line.totalCents, 0),
      savingsCents: lines.reduce((sum, line) => sum + line.savedCents, 0),
      store: null,
      unavailable: [],
      problems: [],
      notice,
    };
  }

  /** A New World account trolley with no store yet refuses every item. */
  async function ensureStore(retailer) {
    const id = storeFor(retailer);
    if (remote[retailer]?.store || !id) return;
    await accounts[retailer].setStore(id);
    remote[retailer] = await accounts[retailer].cart();
  }

  async function moveIntoAccount(retailer) {
    const waiting = Object.values(data.local[retailer]);
    if (!waiting.length) return null;
    let moved = 0;
    const failed = [];
    await ensureStore(retailer);
    for (const { product, quantity } of waiting) {
      // Compare like units even if the account has onions by weight and the
      // local trolley has them by the item (or vice versa).
      const held = () => {
        const line = remote[retailer].lines.find((entry) => entry.id === product.id);
        if (!line) return 0;
        if (Boolean(line.perKg) === Boolean(product.perKg)) return line.quantity;
        if (!hasEach(product)) throw new Error('selling unit changed');
        return quantityIn({ ...product, perKg: line.perKg }, line.quantity, Boolean(product.perKg));
      };
      try {
        if (held() < quantity) {
          remote[retailer] = await accounts[retailer].setQuantity(product, quantity);
          // Some stores accept a request but cap the quantity or omit the line.
          if (held() < quantity) throw new Error('full quantity not confirmed, kept on this computer');
        }
        delete data.local[retailer][product.id];
        moved++;
      } catch (error) {
        failed.push(`${product.name} (${error.message})`);
      }
    }
    await save();
    if (failed.length) return `Could not add to your account: ${failed.join('; ')}`;
    return `${moved} ${moved === 1 ? 'item is' : 'items are'} now in your account trolley.`;
  }

  /**
   * Brings saved products up to today's prices. The store is asked outside the
   * queue, so adding to the trolley never waits on it.
   */
  async function refreshPrices(retailer, { force = false } = {}) {
    const storeId = storeFor(retailer);
    const last = priced[retailer];
    if (!force && last && last.storeId === storeId && Date.now() - last.at < PRICES_GOOD_FOR) return view(retailer);
    const active = pricing.get(retailer);
    if (!force && active && active.storeId === storeId) return active.promise;
    // A forced check invalidates both the old result and any slower lookup.
    delete priced[retailer];
    if (force) seen[retailer].clear();
    const request = { storeId };
    pricing.set(retailer, request);
    request.promise = updatePrices(retailer, request).finally(() => {
      if (pricing.get(retailer) === request) pricing.delete(retailer);
    });
    return request.promise;
  }

  async function updatePrices(retailer, request) {
    // A clearance item is checked a page at a time, so only what is in that trolley is.
    const priceable = retailer === CLEARANCE ? [data.local[retailer]] : [data.local[retailer], data.usuals[retailer]];
    const ids = [...new Set(priceable.flatMap(Object.keys))];
    if (ids.length) {
      const fresh = new Map((await adapters[retailer].lookup(ids)).map((product) => [product.id, product]));
      await inTurn(retailer, async () => {
        if (pricing.get(retailer) !== request) return;
        for (const entries of [data.local[retailer], data.usuals[retailer]]) {
          for (const id of ids) if (entries[id]) entries[id].product = freshen(entries[id].product, fresh.get(id));
        }
        for (const [id, product] of fresh) seen[retailer].set(id, product);
        await save();
      });
    }
    if (pricing.get(retailer) === request) priced[retailer] = { at: Date.now(), storeId: request.storeId };
    return view(retailer);
  }

  return {
    view: (retailer) => view(retailer),
    refreshPrices,
    ids: (retailer) => new Set([data.local[retailer], data.usuals[retailer]].flatMap(Object.keys)),

    /** Asks the store who we are, and syncs the trolley if signed in. */
    refresh: (retailer, { preferredStore } = {}) =>
      inTurn(retailer, async () => {
        const account = accounts[retailer];
        await checkAccount(retailer, { refresh: true });
        if (!status[retailer].signedIn) return view(retailer);
        // Moving a trolley can drop unavailable lines. Confirm the destination
        // before transferring anything or clearing a local quantity.
        if (preferredStore && remote[retailer].store?.id !== preferredStore) {
          try {
            await account.setStore(preferredStore);
            remote[retailer] = await account.cart();
            if (remote[retailer].store?.id !== preferredStore) throw new Error('The store was not confirmed.');
          } catch (error) {
            return view(retailer, `Could not move your New World trolley to the store you picked: ${error.message}`);
          }
        }
        const notice = await moveIntoAccount(retailer);
        return view(retailer, notice);
      }),

    /** Sets (not adds) the quantity of one product; 0 removes it. */
    set: (retailer, given, quantity) =>
      inTurn(retailer, async () => {
        // A line from an account trolley carries what it was charged; keep the shelf price.
        const product = given.shelf ? { ...given, ...given.shelf, shelf: null } : given;
        const wanted = Math.max(0, round(Number(quantity) || 0));
        const before = known(retailer, product.id);
        seen[retailer].set(product.id, { ...before, ...product });
        const added = data.usuals[retailer][product.id];
        const held = status[retailer].signedIn ? remote[retailer]?.lines.find((line) => line.id === product.id) : data.local[retailer][product.id];
        const previous = held?.quantity ?? 0;
        // Between kilograms and items, so more or less cannot be told by the numbers.
        const switched = held && Boolean((held.product ?? held).perKg) !== Boolean(product.perKg);

        if (status[retailer].signedIn) {
          try {
            await ensureStore(retailer);
            remote[retailer] = await accounts[retailer].setQuantity(product, wanted);
            // A deliberate account edit supersedes a pending sign-in transfer.
            // Otherwise the next refresh could undo a removal or reduction.
            const confirmed = remote[retailer].lines.find((line) => line.id === product.id);
            if (wanted ? confirmed?.quantity === wanted && Boolean(confirmed.perKg) === Boolean(product.perKg) : !confirmed) {
              delete data.local[retailer][product.id];
            }
          } catch (error) {
            // The session may have expired; find out so the UI can say so.
            await checkAccount(retailer).catch(() => {});
            throw error;
          }
        } else if (wanted) {
          data.local[retailer][product.id] = { product, quantity: wanted };
        } else {
          delete data.local[retailer][product.id];
        }

        if (wanted > previous || (switched && wanted)) {
          data.usuals[retailer][product.id] = { product, count: (added?.count ?? 0) + (previous ? 0 : 1), last: Date.now() };
          const ids = Object.entries(data.usuals[retailer]).sort((a, b) => b[1].count - a[1].count || b[1].last - a[1].last);
          for (const [id] of ids.slice(ADDED_LIMIT)) delete data.usuals[retailer][id];
        }
        await save();
        return view(retailer);
      }),

    /**
     * Removes selected products, or everything when ids are omitted. Account
     * edits can partially succeed, so Undo only gets what actually came out.
     */
    clear: (retailer, ids) =>
      inTurn(retailer, async () => {
        const selected = ids === undefined ? null : new Set(ids);
        const includes = (id) => !selected || selected.has(id);
        const account = accounts[retailer];
        // It may hold things added on the store's own site since it was last read.
        if (status[retailer].signedIn) remote[retailer] = await account.cart();
        const lines = (await view(retailer)).lines.filter(({ product }) => includes(product.id));
        let problem = '';
        if (status[retailer].signedIn && lines.length) {
          const subject = subjects[retailer];
          await ensureStore(retailer);
          for (const { product } of lines) {
            try {
              remote[retailer] = await account.setQuantity(product, 0);
            } catch (error) {
              problem = error.message;
              await checkAccount(retailer).catch(() => {});
              // Stop if the old account disappeared. Neither the remaining
              // removals nor an Undo for its lines belongs in another cart.
              if (!remote[retailer] || (subject && subjects[retailer] !== subject)) {
                const action = selected ? 'removing the bundle' : 'clearing the trolley';
                return { ...(await view(retailer, `Could not finish ${action}: ${problem}`)), removed: [] };
              }
            }
          }
        }
        const left = new Set(remote[retailer]?.lines.map((line) => line.id).filter(includes));
        // Anything still waiting to move into an account would come straight back.
        for (const id of Object.keys(data.local[retailer])) {
          if (includes(id)) delete data.local[retailer][id];
        }
        await save();
        const removed = lines.filter(({ product }) => !left.has(product.id)).map(({ product, quantity }) => ({ product, quantity }));
        const notice = left.size ? `${left.size} ${left.size === 1 ? 'item is' : 'items are'} still in your account trolley. ${problem}`.trim() : null;
        return { ...(await view(retailer, notice)), removed };
      }),

    /** What has been added here before, bought or not, most often first. */
    added: (retailer) => Object.values(data.usuals[retailer]).sort((a, b) => b.count - a.count || b.last - a.last),

    /** Forgets what was read from the account, e.g. after signing out. */
    signedOut: (retailer) => inTurn(retailer, () => {
      subjects[retailer] = null;
      status[retailer] = { signedIn: false, name: null };
      remote[retailer] = null;
      seen[retailer].clear();
      return view(retailer);
    }),

    exclusive: inTurn,
    status: (retailer) => status[retailer],
    flush: () => saving,
  };
}
