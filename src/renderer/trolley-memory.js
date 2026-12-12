import { priceChanges, receipt } from '../core/shop-plan.js';
import { inUnit } from '../core/units.js';
import { amount, call, dollars, el, toast } from './ui.js';

function read(key) {
  try {
    const data = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(data)) return data;
  } catch {
    // A missing or unreadable record should never keep the trolley from opening.
  }
  return [];
}

export function createTrolleyMemory({ state, setQuantity, quantityOf, renderPanel }) {
  const later = el('details', { class: 'trolleyMemory' });
  const changes = el('details', { class: 'trolleyMemory' });
  const previous = new Map();
  const saved = new Map();
  const pending = new Set();
  const key = (retailer) => `later:${retailer}`;
  function items(retailer) {
    if (!saved.has(retailer)) saved.set(retailer, read(key(retailer)));
    return saved.get(retailer);
  }

  function write(retailer, list) {
    try {
      localStorage.setItem(key(retailer), JSON.stringify(list));
    } catch {
      toast('Could not save this change on your computer.');
      return false;
    }
    saved.set(retailer, list);
    return true;
  }

  async function save(product, quantity) {
    const { retailer, id, name, perKg } = product;
    const token = `${retailer}:${id}`;
    if (!quantity || pending.has(token)) return;
    const others = items(retailer).filter((item) => item.id !== id);
    const entry = { id, name, perKg, quantity };
    // Persist first. A failed disk write must never remove a trolley item.
    if (!write(retailer, [entry, ...others])) return;
    pending.add(token);
    const ok = await setQuantity(product, 0);
    pending.delete(token);
    if (ok && !quantityOf(product)) toast('Saved for later', { label: 'Undo', run: () => items(retailer).includes(entry) && restore(retailer, entry) });
    else toast(`Saved ${name}, but could not confirm removal from the trolley.`);
    renderPanel();
  }

  function forget(retailer, entry) {
    write(retailer, items(retailer).filter((item) => item !== entry));
    renderPanel();
  }

  async function restore(retailer, entry) {
    const token = `${retailer}:${entry.id}`;
    if (pending.has(token)) return;
    pending.add(token);
    renderPanel();
    try {
      const fresh = await call('savedProduct', retailer, entry.id);
      if (!fresh || fresh.inStock === false || fresh.stalePrice || !(fresh.priceCents > 0)) {
        return toast(`${entry.name} is unavailable. It’s still saved for later.`);
      }
      const product = inUnit(fresh, Boolean(entry.perKg));
      if (Boolean(product.perKg) !== Boolean(entry.perKg)) return toast('The selling unit changed. Check this item in search.');
      if (quantityOf(product) < entry.quantity && !await setQuantity(product, entry.quantity)) return;
      if (quantityOf(product) >= entry.quantity) forget(retailer, entry);
      else toast('The full quantity wasn’t added. This item is still saved.');
    } catch (error) {
      toast(error.message);
    } finally {
      pending.delete(token);
      renderPanel();
    }
  }

  function drawLater(retailer) {
    const list = items(retailer);
    const signature = JSON.stringify([retailer, list, [...pending]]);
    if (later.dataset.key === signature) return;
    later.dataset.key = signature;
    if (!list.length || later.dataset.retailer !== retailer) later.open = false;
    later.dataset.retailer = retailer;
    later.hidden = !list.length;
    later.replaceChildren(el('summary', {}, `Saved for later (${list.length})`), ...list.map((entry) => {
      const disabled = pending.has(`${retailer}:${entry.id}`);
      return el('div', { class: 'laterItem' },
        el('span', {}, `${entry.name} · ${amount(entry, entry.quantity)}`),
        el('button', { disabled, onclick: () => restore(retailer, entry), 'aria-label': `Restore ${entry.name} to trolley` }, disabled ? 'Updating…' : 'Restore'),
        el('button', { disabled, onclick: () => forget(retailer, entry), 'aria-label': `Forget ${entry.name}` }, 'Remove'));
    }));
  }

  // Compare against the prior launch throughout this session, even after a reprice.
  function record(view, edited = false) {
    const { retailer, lines, account, store } = view;
    const id = ['receipt', retailer, store?.id || state.settings?.stores?.[retailer], state.settings?.cards?.[retailer] !== false, Boolean(account.signedIn)].join(':');
    if (!previous.has(id)) previous.set(id, read(id));
    const before = previous.get(id);
    // A manual edit can break a mix-and-match deal on another line. Only
    // announce new changes on a store refresh, never on a quantity edit.
    const diff = priceChanges(before, lines).filter(({ id, cents }) => !edited ||
      notices.get(retailer)?.some((item) => item.id === id && item.cents === cents));
    try {
      localStorage.setItem(id, JSON.stringify(receipt(lines)));
    } catch {
      // Price reminders are optional.
    }
    const names = new Map(lines.map(({ product }) => [product.id, product.name]));
    notices.set(retailer, diff.map((change) => ({ ...change, name: names.get(change.id) })));
  }

  const notices = new Map();
  function draw(retailer) {
    drawLater(retailer);
    const diff = notices.get(retailer) ?? [];
    const signature = JSON.stringify([retailer, diff]);
    if (changes.dataset.key === signature) return;
    changes.dataset.key = signature;
    if (!diff.length || changes.dataset.retailer !== retailer) changes.open = false;
    changes.dataset.retailer = retailer;
    changes.hidden = !diff.length;
    const net = diff.reduce((sum, item) => sum + item.cents - item.was, 0);
    const total = net ? ` · ${dollars(Math.abs(net))} ${net > 0 ? 'more' : 'less'}` : '';
    changes.replaceChildren(el('summary', {}, `Price changes (${diff.length})${total}`),
      el('p', {}, 'Same quantities since last session'),
      ...diff.map(({ name, was, cents }) => el('p', {}, `${name} · ${dollars(was)} → ${dollars(cents)}`)));
  }

  return { later, changes, draw, record, save };
}
