// One trolley per store. Signed out, it is kept on this computer. Signed in, the
// store's own account trolley is the real one, and anything collected while
// signed out is moved into it.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const USUALS_LIMIT = 40;
const round = (quantity) => Math.round(quantity * 1000) / 1000;

const emptyData = () => ({ local: { woolworths: {}, newworld: {} }, usuals: { woolworths: {}, newworld: {} } });

export async function createTrolley(file, { accounts, adapters, storeFor = () => null }) {
  let data = emptyData();
  try {
    const saved = JSON.parse(await readFile(file, 'utf8'));
    data = { local: { ...data.local, ...saved.local }, usuals: { ...data.usuals, ...saved.usuals } };
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`Ignoring unreadable trolley file: ${error.message}`);
  }

  const status = { woolworths: { signedIn: false, name: null }, newworld: { signedIn: false, name: null } };
  const remote = { woolworths: null, newworld: null };
  const seen = { woolworths: new Map(), newworld: new Map() };
  const queues = {};
  let saving = Promise.resolve();

  function save() {
    saving = saving
      .then(async () => {
        await mkdir(path.dirname(file), { recursive: true });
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
      const product = known(retailer, line.id);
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
        },
      };
    });
  }

  async function view(retailer, notice = null) {
    const account = { ...status[retailer] };
    if (account.signedIn && remote[retailer]) {
      const cart = remote[retailer];
      return { retailer, account, lines: await describe(retailer, cart), subtotalCents: cart.subtotalCents, savingsCents: cart.savingsCents, store: cart.store, unavailable: cart.unavailable, problems: cart.problems, notice };
    }
    const lines = Object.values(data.local[retailer]).map(({ product, quantity }) => ({ product, quantity, totalCents: Math.round((product.priceCents ?? 0) * quantity) }));
    return {
      retailer,
      account,
      lines,
      subtotalCents: lines.reduce((sum, line) => sum + line.totalCents, 0),
      savingsCents: lines.reduce((sum, { product, quantity }) => sum + (product.wasCents ? Math.round((product.wasCents - product.priceCents) * quantity) : 0), 0),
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
      const already = remote[retailer].lines.find((line) => line.id === product.id);
      try {
        // Keep the larger amount rather than adding, so nothing doubles up.
        if (!already || already.quantity < quantity) remote[retailer] = await accounts[retailer].setQuantity(product, quantity);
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

  return {
    view: (retailer) => view(retailer),

    /** Asks the store who we are, and syncs the trolley if signed in. */
    refresh: (retailer) =>
      inTurn(retailer, async () => {
        const account = accounts[retailer];
        status[retailer] = await account.status();
        if (!status[retailer].signedIn) {
          remote[retailer] = null;
          return view(retailer);
        }
        remote[retailer] = await account.cart();
        const notice = await moveIntoAccount(retailer);
        return view(retailer, notice);
      }),

    /** Sets (not adds) the quantity of one product; 0 removes it. */
    set: (retailer, product, quantity) =>
      inTurn(retailer, async () => {
        const wanted = Math.max(0, round(Number(quantity) || 0));
        const before = known(retailer, product.id);
        seen[retailer].set(product.id, { ...before, ...product });
        const usual = data.usuals[retailer][product.id];
        const previous = status[retailer].signedIn
          ? (remote[retailer]?.lines.find((line) => line.id === product.id)?.quantity ?? 0)
          : (data.local[retailer][product.id]?.quantity ?? 0);

        if (status[retailer].signedIn) {
          try {
            await ensureStore(retailer);
            remote[retailer] = await accounts[retailer].setQuantity(product, wanted);
          } catch (error) {
            // The session may have expired; find out so the UI can say so.
            status[retailer] = await accounts[retailer].status().catch(() => status[retailer]);
            throw error;
          }
        } else if (wanted) {
          data.local[retailer][product.id] = { product, quantity: wanted };
        } else {
          delete data.local[retailer][product.id];
        }

        if (wanted > previous) {
          const today = Math.floor(Date.now() / 86400000);
          const dates = (usual?.dates ?? []).filter((date) => Math.floor(date / 86400000) !== today);
          data.usuals[retailer][product.id] = { product, count: (usual?.count ?? 0) + (previous ? 0 : 1), last: Date.now(), dates: [...dates, Date.now()].slice(-12), quantity: wanted };
          const ids = Object.entries(data.usuals[retailer]).sort((a, b) => b[1].count - a[1].count || b[1].last - a[1].last);
          for (const [id] of ids.slice(USUALS_LIMIT)) delete data.usuals[retailer][id];
        }
        await save();
        return view(retailer);
      }),

    usuals: (retailer) =>
      Object.values(data.usuals[retailer])
        .sort((a, b) => b.count - a.count || b.last - a.last)
        .map((entry) => entry.product),

    /** What has been added here before, with when and how much. */
    history: (retailer) => Object.values(data.usuals[retailer]).map((entry) => ({ ...entry, quantity: entry.quantity ?? 1 })),

    /** Brings saved products up to date after changing store. */
    reprice: (retailer) =>
      inTurn(retailer, async () => {
        const saved = [data.local[retailer], data.usuals[retailer]];
        const ids = [...new Set(saved.flatMap(Object.keys))];
        seen[retailer].clear();
        if (!ids.length) return view(retailer);
        const fresh = new Map((await adapters[retailer].lookup(ids)).map((product) => [product.id, product]));
        for (const entries of saved) {
          for (const [id, entry] of Object.entries(entries)) if (fresh.has(id)) entry.product = fresh.get(id);
        }
        await save();
        return view(retailer);
      }),

    /** Forgets what was read from the account, e.g. after signing out. */
    async signedOut(retailer) {
      status[retailer] = { signedIn: false, name: null };
      remote[retailer] = null;
      seen[retailer].clear();
      return view(retailer);
    },

    exclusive: inTurn,
    status: (retailer) => status[retailer],
    accountStore: (retailer) => remote[retailer]?.store ?? null,
    flush: () => saving,
  };
}
