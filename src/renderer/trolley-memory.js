import { priceChanges, receipt } from '../core/shop-plan.js';
import { inUnit } from '../core/units.js';
import { amount, call, dollars, el, toast } from './ui.js';

const nonempty = (value) => typeof value === 'string' && value.trim().length > 0;
const validQuantity = (value, perKg) => Number.isFinite(value) && value > 0 && (perKg || Number.isSafeInteger(value));

function validItem(item) {
  return nonempty(item?.id) && nonempty(item.name) &&
    (item.perKg === undefined || typeof item.perKg === 'boolean') && validQuantity(item.quantity, item.perKg);
}

function validReceiptLine(line) {
  return Array.isArray(line) && line.length === 4 && nonempty(line[0]) && typeof line[1] === 'boolean' &&
    validQuantity(line[2], line[1]) && Number.isSafeInteger(line[3]) && line[3] > 0;
}

function read(key, valid) {
  let raw;
  try {
    raw = localStorage.getItem(key);
  } catch {
    // Retry later. Treating a temporary read failure as empty could overwrite good data.
    return null;
  }
  try {
    const data = JSON.parse(raw);
    if (Array.isArray(data)) return data.filter(valid);
  } catch {
    // A missing or unreadable record should never keep the trolley from opening.
  }
  return [];
}

export function createTrolleyMemory({ state, setQuantity, quantityOf, renderPanel }) {
  const later = el('details', { class: 'trolleyMemory' });
  const changes = el('details', { class: 'trolleyMemory' });
  const previous = new Map();
  const lastWritten = new Map(); // at most one receipt per retailer
  const saved = new Map();
  const pending = new Set();
  let shownList;
  let shownChanges;
  const empty = [];
  const working = (token, active) => {
    if (active) pending.add(token);
    else pending.delete(token);
    shownList = null;
  };

  // Keep the display groups with the local trolley. A supermarket only knows
  // about individual lines, so its groups live for the account session.
  const groups = new Map();
  const bundles = (retailer) => groups.get(retailer)?.members;
  function recordBundles({ retailer, account, lines }) {
    const key = `trolleyBundles:${retailer}`;
    const before = groups.get(retailer);
    let members = before?.members ?? new Map();
    let loaded = before?.loaded;
    if (before?.account.signedIn && (!account.signedIn || account.session !== before.account.session)) {
      members = new Map();
    }
    if (!account.signedIn && !loaded) {
      const stored = read(key, (pair) => Array.isArray(pair) && nonempty(pair[0]) && nonempty(pair[1]?.id) && nonempty(pair[1]?.name));
      if (stored) {
        members = new Map([...stored, ...members]);
        loaded = true;
      }
    }
    // Reconcile with confirmed lines, including capped or rejected additions.
    if (members.size) {
      const present = new Set(lines.map(({ product }) => product.id));
      for (const id of members.keys()) if (!present.has(id)) members.delete(id);
    }
    const group = { account, members, loaded: !account.signedIn && loaded, stored: before?.stored };
    groups.set(retailer, group);
    if (!loaded) return;
    const stored = account.signedIn || !members.size ? null : JSON.stringify([...members]);
    if (stored === group.stored) return;
    try {
      if (stored === null) localStorage.removeItem(key);
      else localStorage.setItem(key, stored);
      group.stored = stored;
    } catch {
      // Grouping still works for the current session.
    }
  }

  const key = (retailer) => `later:${retailer}`;
  function items(retailer) {
    if (!saved.has(retailer)) {
      const list = read(key(retailer), validItem);
      if (!list) return null;
      saved.set(retailer, list);
    }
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
    const entry = { id, name, perKg, quantity };
    if (!validItem(entry) || pending.has(token)) return;
    const list = items(retailer);
    if (!list) return toast('Could not read your saved items. Please try again.');
    const others = list.filter((item) => item.id !== id);
    // Persist first. A failed disk write must never remove a trolley item.
    if (!write(retailer, [entry, ...others])) return;
    working(token, true);
    let ok;
    try {
      ok = await setQuantity(product, 0);
    } catch {
      ok = false;
    } finally {
      working(token, false);
    }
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
    working(token, true);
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
      working(token, false);
      renderPanel();
    }
  }

  function drawLater(retailer) {
    const list = items(retailer) ?? [];
    // A write replaces the list, even if the entries have identical values.
    if (list === shownList && later.dataset.retailer === retailer) return;
    shownList = list;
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
    recordBundles(view);
    const { retailer, lines, account, store } = view;
    const id = ['receipt', retailer, store?.id || state.settings?.stores?.[retailer], state.settings?.cards?.[retailer] !== false, Boolean(account.signedIn)].join(':');
    if (!previous.has(id)) {
      const history = read(id, validReceiptLine);
      if (!history) {
        notices.delete(retailer);
        return;
      }
      previous.set(id, history);
    }
    try {
      const stored = lastWritten.get(retailer);
      const text = JSON.stringify(receipt(lines));
      if (stored?.id !== id || stored.text !== text) {
        localStorage.setItem(id, text);
        lastWritten.set(retailer, { id, text });
      }
    } catch {
      // Price reminders are optional.
    }
    const before = previous.get(id);
    const prior = notices.get(retailer);
    // A manual edit can break a mix-and-match deal on another line. Only
    // announce new changes on a store refresh, never on a quantity edit.
    if (!before.length || (edited && !prior)) {
      notices.delete(retailer);
      return;
    }
    let diff = priceChanges(before, lines);
    if (edited) {
      const announced = new Map(prior.map((item) => [item.id, item.cents]));
      diff = diff.filter((item) => announced.get(item.id) === item.cents);
    }
    if (!diff.length) {
      notices.delete(retailer);
      return;
    }
    const names = new Map(lines.map(({ product }) => [product.id, product.name]));
    if (prior?.length === diff.length && diff.every(({ id, was, cents }, index) => {
      const old = prior[index];
      return old.id === id && old.was === was && old.cents === cents && old.name === names.get(id);
    })) return;
    notices.set(retailer, diff.map((change) => ({ ...change, name: names.get(change.id) })));
  }

  const notices = new Map();
  function draw(retailer) {
    drawLater(retailer);
    const diff = notices.get(retailer) ?? empty;
    if (diff === shownChanges && changes.dataset.retailer === retailer) return;
    shownChanges = diff;
    if (!diff.length || changes.dataset.retailer !== retailer) changes.open = false;
    changes.dataset.retailer = retailer;
    changes.hidden = !diff.length;
    const net = diff.reduce((sum, item) => sum + item.cents - item.was, 0);
    const total = net ? ` · ${dollars(Math.abs(net))} ${net > 0 ? 'more' : 'less'}` : '';
    changes.replaceChildren(el('summary', {}, `Price changes (${diff.length})${total}`),
      el('p', {}, 'Same quantities since last session'),
      ...diff.map(({ name, was, cents }) => el('p', {}, `${name} · ${dollars(was)} → ${dollars(cents)}`)));
  }

  return { later, changes, draw, record, save, bundles, recordBundles };
}
