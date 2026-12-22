// The trolley panel and the add/remove controls that sit on every shelf.
//
// Nothing here is rebuilt just because the trolley changed: nodes are made once
// and only the text that differs is rewritten, so photos and buttons stay still.

import { dealText, multibuyNudges, priceLines } from '../core/pricing.js';
import { CLEARANCE, comparisonStores, SHOP_NAMES } from '../core/shops.js';
import { hasEach, inUnit, nearestQuantity, quantityIn } from '../core/units.js';
import { metaFor } from './dialogs.js';
import { createStepper, showCount } from './stepper.js';
import { createTrolleyFind } from './trolley-find.js';
import { createTrolleyMemory } from './trolley-memory.js';
import { $, NAMES, call, centsFrom, dollars, el, icon, isOutage, keepIn, picture, price, setText, toast } from './ui.js';

const BY_ITEM = 'boughtByItem';
const BY_ITEM_LIMIT = 200;

/** Loose things last bought by the item rather than by weight. */
const rememberedByItem = () => {
  try {
    return new Set(JSON.parse(localStorage.getItem(BY_ITEM)).slice(-BY_ITEM_LIMIT));
  } catch {
    return new Set();
  }
};

/** What completing a multibuy would do, in a few words. */
const nudgeText = ({ need, extraCents, deal }) => {
  if (extraCents < 0) return `Add ${need} more and pay ${dollars(-extraCents)} less`;
  if (extraCents === 0) return `Add ${need} more at no extra cost`;
  return `${dealText(deal)}: add ${need} more for ${dollars(extraCents)}`;
};

export function createTrolleyPanel({ state, openDetail, toggleFold, onStoreChanged, onSwaps, onBundles, onCompare, onTake, extra = () => null }) {
  const views = { woolworths: null, newworld: null, [CLEARANCE]: null };
  const lineMaps = { woolworths: new Map(), newworld: new Map(), [CLEARANCE]: new Map() };
  const latest = { woolworths: 0, newworld: 0, [CLEARANCE]: 0 };
  const pending = { woolworths: 0, newworld: 0, [CLEARANCE]: 0 };
  const busy = { woolworths: null, newworld: null, [CLEARANCE]: null };
  // Keyed by `${retailer}:${id}` for O(1) control updates instead of scanning every product on screen.
  const controls = new Map();
  const filling = new Set(); // clearance shops whose cart is being filled
  const reports = new Map(); // and what each could not take, until the trolley changes
  let justAdded = null; // the product whose stepper should spring into view
  const byItem = rememberedByItem();
  let panel = null;
  let panelScheduled = false;
  const needsPricing = new Set();

  const keyOf = (product) => `${product.retailer}:${product.id}`;
  const rebuildIndex = (retailer) => {
    const map = new Map();
    for (const line of views[retailer]?.lines ?? []) map.set(line.product.id, line);
    lineMaps[retailer] = map;
  };
  const lineFor = (product) => lineMaps[product.retailer]?.get(product.id);
  /** The number on the line, in whichever unit the line is in. */
  const held = (product) => lineFor(product)?.quantity ?? 0;
  /** How much is in the trolley, counted the way `product` is. */
  const quantityOf = (product) => {
    const line = lineFor(product);
    return line ? quantityIn({ ...product, perKg: line.product.perKg }, line.quantity, Boolean(product.perKg)) : 0;
  };
  /** `product` as + would buy it: as it is in the trolley, or else as it was last bought. */
  function chosen(product) {
    if (!hasEach(product)) return product;
    const line = lineFor(product);
    return inUnit(product, line ? Boolean(line.product.perKg) : !byItem.has(keyOf(product)));
  }

  function remember(product) {
    const key = keyOf(product);
    byItem.delete(key);
    if (!product.perKg) byItem.add(key);
    if (byItem.size > BY_ITEM_LIMIT) byItem.delete(byItem.values().next().value);
    try {
      localStorage.setItem(BY_ITEM, JSON.stringify([...byItem]));
    } catch {
      // Only a convenience.
    }
  }

  const changed = (before, after) => before?.quantity !== after?.quantity || before?.product.perKg !== after?.product.perKg;

  function syncControlKey(key) {
    const group = controls.get(key);
    if (!group) return;
    for (const entry of group) {
      if (!entry.holder.isConnected) group.delete(entry);
      else entry.draw();
    }
    if (!group.size) controls.delete(key);
  }

  function flushPanel() {
    panelScheduled = false;
    renderPanel();
    state.onTrolley?.();
  }

  function schedulePanel() {
    if (panelScheduled) return;
    panelScheduled = true;
    queueMicrotask(flushPanel);
  }

  const memory = createTrolleyMemory({ state, setQuantity, quantityOf, renderPanel });

  function applyView(view, edited = false) {
    memory.record(view, edited);
    const retailer = view.retailer;
    const prev = lineMaps[retailer];
    needsPricing.delete(retailer);
    // The Undo toast alone owns the removed lines until it expires.
    views[retailer] = view.removed ? { ...view, removed: undefined } : view;
    rebuildIndex(retailer);
    const next = lineMaps[retailer];
    // Only sync controls whose quantity or unit changed (or were added/removed).
    for (const id of prev.keys()) {
      if (!next.has(id)) syncControlKey(`${retailer}:${id}`);
    }
    for (const [id, line] of next) {
      if (changed(prev.get(id), line)) syncControlKey(`${retailer}:${id}`);
    }
  }

  function groupBundle(retailer, { id, name, items }) {
    const view = views[retailer];
    if (!view) return;
    const members = memory.bundles(retailer);
    for (const { product } of items) {
      // Shared lines count once, under the most recently added bundle.
      if (lineFor(product)) members.set(product.id, { id, name });
    }
    if (!pending[retailer]) memory.recordBundles(view);
    schedulePanel();
  }

  function show(view) {
    applyView(view);
    justAdded = null;
    if (view.notice) toast(view.notice);
    renderPanel();
    state.onTrolley?.();
  }

  // A bundle can add dozens of lines in one turn. Quantities must change
  // immediately, but the whole local trolley only needs pricing once per read.
  function pricedView(retailer) {
    const view = views[retailer];
    if (needsPricing.delete(retailer)) {
      view.lines = priceLines(view.lines);
      view.subtotalCents = view.lines.reduce((sum, line) => sum + line.totalCents, 0);
      view.savingsCents = view.lines.reduce((sum, line) => sum + line.savedCents, 0);
      rebuildIndex(retailer);
    }
    return view;
  }

  /** Updates the screen at once, then lets the store's answer correct it. */
  async function setQuantity(product, quantity) {
    const retailer = product.retailer;
    const key = keyOf(product);
    const view = views[retailer];
    if (hasEach(product) && quantity) remember(product);
    if (retailer === CLEARANCE) reports.delete(product.shop);
    const ticket = ++latest[retailer];
    pending[retailer]++;
    if (view) {
      const line = lineFor(product);
      const before = line?.totalCents ?? 0;
      const totalCents = Math.round((product.priceCents ?? 0) * quantity);
      if (!quantity) {
        if (line) view.lines.splice(view.lines.indexOf(line), 1);
        lineMaps[retailer].delete(product.id);
      } else if (line) {
        Object.assign(line, { quantity, totalCents }, line.product.perKg !== product.perKg && { product });
      } else {
        const added = { product, quantity, totalCents };
        view.lines.push(added);
        lineMaps[retailer].set(product.id, added);
      }
      if (view.account.signedIn) view.subtotalCents += (quantity ? totalCents : 0) - before;
      else needsPricing.add(retailer);
    }
    // O(1) immediate update for this product's controls; coalesce panel redraw for batch adds.
    syncControlKey(key);
    justAdded = null;
    schedulePanel();
    let ok = false;
    try {
      const fresh = await call('setQuantity', retailer, product, quantity);
      ok = true;
      if (ticket === latest[retailer]) applyView(fresh, true);
    } catch (error) {
      toast(`${NAMES[retailer]} would not update the trolley: ${error.message}`);
      if (ticket === latest[retailer]) {
        const recovered = await call('trolley', retailer).catch(() => null);
        // Another edit may have completed while we were recovering.
        if (recovered && ticket === latest[retailer]) applyView(recovered, true);
      }
    }
    pending[retailer]--;
    schedulePanel();
    return ok;
  }

  const more = (given) => {
    const product = chosen(given);
    const current = held(product);
    if (!current) justAdded = keyOf(product);
    return setQuantity(product, Number((current ? current + product.qtyStep : product.qtyMin).toFixed(3)));
  };
  const less = (given) => {
    const product = chosen(given);
    const next = Number((held(product) - product.qtyStep).toFixed(3));
    return setQuantity(product, next < product.qtyMin - 0.0001 ? 0 : next);
  };

  /** Changes between kilograms and items, taking what is in the trolley with it. */
  function switchUnit(product, perKg) {
    const was = chosen(product);
    if (Boolean(was.perKg) === perKg) return;
    const now = inUnit(was, perKg);
    remember(now);
    const line = lineFor(product);
    if (line) setQuantity(now, nearestQuantity(now, quantityIn(was, line.quantity, perKg)));
    else syncControlKey(keyOf(product));
  }

  /** A kg / ea switch for something sold both ways. */
  function unitSwitch(current) {
    const choice = (perKg, label) => el('button', { type: 'button', onclick: () => switchUnit(current(), perKg) }, label);
    const kg = choice(true, 'kg');
    const ea = choice(false, 'ea');
    const node = el('span', { class: 'units', role: 'group' }, kg, ea);
    node.refresh = (product) => {
      kg.setAttribute('aria-pressed', String(Boolean(product.perKg)));
      ea.setAttribute('aria-pressed', String(!product.perKg));
      node.setAttribute('aria-label', `Buy ${product.name} by`);
      node.title = `By weight or by the item. One is about ${product.each.grams}g, and is charged by what it weighs.`;
    };
    return node;
  }

  /**
   * Takes a line out, with Undo. Each removal can be undone on its own, whatever
   * has been removed since.
   */
  function removeLine(product) {
    const session = views[product.retailer].account.session;
    const had = held(product);
    const bundle = memory.bundles(product.retailer)?.get(product.id);
    toast(`Removed ${product.name}`, {
      label: 'Undo',
      run: () => {
        if (session !== views[product.retailer].account.session) return toast('The account has changed. Could not undo removal.');
        restoreAtLeast(product, had, bundle);
        // It comes back at the end of the list, which may be out of sight.
        const lists = [rows, ...panel.open.shops.map((group) => group.rows)];
        const key = bundle ? bundleKey(product.retailer, bundle) : keyOf(product);
        queueMicrotask(() => lists.find((list) => list.has(key))?.get(key).node.scrollIntoView({ block: 'nearest' }));
      },
    });
    return setQuantity(product, 0);
  }

  /** A − quantity + pill. `current` returns the product it stands for. */
  function stepper(current, { inRow = false } = {}) {
    return createStepper({
      product: () => chosen(current()),
      quantity: () => held(current()),
      press(direction) {
        if (direction > 0) return more(current());
        const product = chosen(current());
        // On a shelf + is still there to add it again. In the trolley the line goes.
        const last = Number((held(product) - product.qtyStep).toFixed(3)) < product.qtyMin - 0.0001;
        return inRow && last ? removeLine(lineFor(product)?.product ?? product) : less(product);
      },
      set: (quantity) => (quantity ? setQuantity(chosen(current()), quantity) : removeLine(lineFor(current())?.product ?? chosen(current()))),
    });
  }

  function fill(holder, product) {
    const mode = held(product) ? 'step' : 'plus';
    if (holder.dataset.mode === mode) {
      if (mode === 'step') holder.firstChild.refresh();
      return;
    }
    const focused = holder.firstChild && holder.contains(document.activeElement);
    holder.dataset.mode = mode;
    if (mode === 'plus') {
      holder.replaceChildren(
        el('button', { type: 'button', class: 'plus', disabled: product.inStock === false, onclick: () => more(product), 'aria-label': `Add ${product.name}` }, '+'),
      );
      if (focused) holder.firstChild.focus({ preventScroll: true });
      return;
    }
    const node = stepper(() => product);
    if (justAdded === keyOf(product)) node.classList.add('pop');
    holder.replaceChildren(node);
    if (focused) node.lastChild.focus({ preventScroll: true });
  }

  /** Draws now, and again whenever how much or how `product` is bought changes, while `holder` is on screen. */
  function follow(product, holder, draw) {
    const key = keyOf(product);
    let group = controls.get(key);
    if (!group) {
      group = new Set();
      controls.set(key, group);
    }
    group.add({ holder, draw });
    draw();
    return holder;
  }

  /** An add button for `product` that keeps itself up to date. */
  function control(product) {
    const holder = el('div', { class: 'act' });
    return follow(product, holder, () => fill(holder, product));
  }

  /**
   * Fills `node` with `build(product)`, which lists what to say about its price.
   * Loose things sold by the item too get a kg / ea switch after it.
   */
  function priced(product, node, build) {
    if (!hasEach(product)) {
      node.append(...build(product).filter(Boolean));
      return node;
    }
    const words = el('span', { class: 'asUnit' });
    const units = unitSwitch(() => product);
    node.append(words, units);
    return follow(product, node, () => {
      const shown = chosen(product);
      words.replaceChildren(...build(shown).filter(Boolean));
      units.refresh(shown);
    });
  }

  /** Drops detached controls so long browsing sessions never accumulate dead references. */
  function prune() {
    for (const [key, group] of controls) {
      for (const entry of group) if (!entry.holder.isConnected) group.delete(entry);
      if (!group.size) controls.delete(key);
    }
  }

  // `quiet` is for checks nobody asked for: an outage already has its own message on the page.
  async function run(retailer, label, name, { quiet = false, args = [] } = {}) {
    const current = currentRead(retailer);
    busy[retailer] = label;
    render();
    try {
      const view = await call(name, retailer, ...args);
      busy[retailer] = null;
      const stale = name === 'refreshTrolley' && !current();
      if (!stale) show(view);
      else {
        // Keep intervening edits visible. The last write (or its recovery)
        // supplies the full trolley, including any limits imposed by the store.
        if (pending[retailer] && views[retailer]) views[retailer].account = view.account;
        if (view.notice) toast(view.notice);
        render();
      }
      if (view.storeChanged) await onStoreChanged(retailer);
      // If the write already finished, read the current account and lines together.
      if (stale && !pending[retailer]) await load(retailer);
      return view;
    } catch (error) {
      busy[retailer] = null;
      render();
      if (!isOutage(error.message)) toast(`${NAMES[retailer]}: ${error.message}`);
      else if (!quiet) toast(`${NAMES[retailer]} isn’t answering right now.`);
    }
  }

  const signIn = (retailer) => run(retailer, 'Waiting for you to sign in…', 'signIn');
  const signOut = (retailer) => run(retailer, 'Signing out…', 'signOut');
  const checkout = (retailer) => run(retailer, 'Checkout is open in its own window…', 'checkout');
  const refresh = (retailer, options) => run(retailer, 'Checking your account…', 'refreshTrolley', options);

  /** Fills one clearance shop's cart and shows it, in a window like a supermarket's checkout. */
  async function checkoutAt(shop) {
    filling.add(shop);
    reports.delete(shop);
    renderPanel();
    try {
      const { missed, short, shopsOnly, check } = await call('shopCheckout', shop);
      const said = [
        missed.length && `Not added: ${missed.join(', ')}.`,
        ...short.map(({ name, got }) => `Only ${got} of ${name} added.`),
        shopsOnly.length && `Not for delivery, only in their shops: ${shopsOnly.join(', ')}.`,
      ].filter(Boolean);
      // Kept by the button: the cart's window is over the top of this one.
      if (check) reports.set(shop, `${SHOP_NAMES[shop]} wants to check you’re a person. Do that in its window, then press its button again.`);
      else if (said.length) reports.set(shop, `${SHOP_NAMES[shop]}: ${said.join(' ')}`);
    } catch (error) {
      toast(`${SHOP_NAMES[shop]}: ${error.message}`);
    }
    filling.delete(shop);
    renderPanel();
  }

  // An undo can arrive after the shopper added the same item again.
  function restoreAtLeast(product, quantity, bundle) {
    if (quantityOf(product) >= quantity) return;
    if (bundle) memory.bundles(product.retailer).set(product.id, bundle);
    return setQuantity(product, quantity);
  }

  /** Remove a whole bundle or trolley with one Undo for all its lines. */
  async function clear(retailer, bundle) {
    const previous = new Map(memory.bundles(retailer));
    // A clearance bundle can span two shop sections. Collect its current
    // products across the whole trolley, including any quantity edits.
    const ids = bundle && views[retailer].lines
      .filter(({ product }) => previous.get(product.id)?.id === bundle.id)
      .map(({ product }) => product.id);
    const label = bundle ? 'Removing bundle…' : 'Clearing your trolley…';
    const view = await run(retailer, label, 'clearTrolley', { args: bundle ? [ids] : [] });
    if (!view?.removed.length) return;
    if (retailer === CLEARANCE) {
      for (const { product } of view.removed) reports.delete(product.shop);
      renderPanel();
    }
    const undo = () => {
      if (view.account.session !== views[retailer].account.session) return toast('The account has changed. Could not undo removal.');
      return Promise.all(view.removed.map(({ product, quantity }) => restoreAtLeast(product, quantity, previous.get(product.id))));
    };
    // Longer than usual: there is a lot more to lose than one line.
    toast(view.notice ?? (bundle ? `Removed ${bundle.name} from the trolley` : 'Trolley cleared'), { label: 'Undo', run: undo }, 15000);
  }

  // ---- the panel: an open layer and a folded one, both always present

  function build() {
    const compare = el('button', { onclick: onCompare }, icon('compare'), 'Compare');
    const open = {
      badge: el('span', { class: 'cartCount' }),
      clear: el('button', { type: 'button', class: 'clear', onclick: () => clear(state.retailer), title: 'Remove everything from this trolley' }, 'Clear', el('span', {}, ' trolley')),
      status: el('p', { class: 'status' }),
      empty: el(
        'div',
        { class: 'empty' },
        el('div', { class: 'pennyGuide' }, el('img', { src: '../../assets/icon.svg', alt: '' })),
        el('b', {}, 'Your trolley is empty'),
        el('p', {}, 'Select + on a product to add it.'),
      ),
      rows: el('div'),
      notes: el('div'),
      label: el('span'),
      compare,
      total: el('span'),
      save: el('span', { class: 'save' }),
      extra: el('div'),
      go: el('button', { class: 'go' }),
      // Each clearance shop has a cart and checkout of its own.
      // What a cart could not take, said beside the buttons so it cannot scroll away.
      report: el('p', { class: 'warn', role: 'status', hidden: true }),
      carts: Object.entries(SHOP_NAMES).map(([shop, name]) => ({ shop, name, button: el('button', { type: 'button', class: 'go cart', hidden: true, onclick: () => checkoutAt(shop) }) })),
      budget: budgetMeter(),
      // The Clearance trolley is two shops' worth, so each has its own list.
      shops: Object.entries(SHOP_NAMES).map(([shop, name]) => {
        const sum = el('b');
        const list = el('div');
        return { shop, sum, list, rows: new Map(), node: el('section', { class: 'shopGroup', 'data-shop': shop, hidden: true }, el('header', {}, el('b', {}, name), sum), list) };
      }),
      tools: el(
        'div',
        { class: 'cartTools' },
        el('button', { onclick: onSwaps, title: 'Find cheaper swaps' }, icon('swap'), 'Swaps'),
        compare,
        el('button', { onclick: onBundles, title: 'Save as a bundle to add again' }, icon('bundle'), 'Bundle'),
        el('button', { onclick: onTake, title: 'Print or copy this trolley as a list to take shopping' }, icon('print'), 'Print'),
      ),
    };
    open.go.addEventListener('click', () => checkout(state.retailer));
    open.subtotal = el('div', { class: 'r' }, el('span', {}, open.label, open.save), open.total);
    const folded = { badge: el('em'), stack: el('div', { class: 'stack' }), total: el('div', { class: 'tot' }) };

    const header = el('div', { class: 'ch' }, el('h3', { 'aria-live': 'polite', 'aria-atomic': 'true' }, 'Trolley ', open.badge));
    const lines = el('div', { class: 'lines' }, memory.changes, open.empty, open.rows, open.shops.map((group) => group.node), open.notes, memory.later);
    open.find = createTrolleyFind(header, lines);
    header.append(open.find.button, open.clear, el('button', { onclick: () => toggleFold('foldRight'), title: 'Fold trolley ( ] )' }, icon('right')));
    open.layer = el(
      'div',
      { class: 'full' },
      header,
      open.find.bar,
      open.status,
      lines,
      open.tools,
      el(
        'div',
        { class: 'sum' },
        open.subtotal,
        open.budget.node,
        open.extra,
        open.go,
        open.report,
        open.carts.map((cart) => cart.button),
      ),
    );
    folded.layer = el(
      'div',
      { class: 'mini' },
      el('button', { class: 'open', onclick: () => toggleFold('foldRight'), title: 'Open trolley' }, icon('basket'), folded.badge),
      el('button', { onclick: () => toggleFold('foldRight'), 'aria-label': 'Open trolley' }, icon('left')),
      folded.stack,
      folded.total,
    );
    $('#cart').replaceChildren(open.layer, folded.layer);
    return { open, folded };
  }

  /** A spending limit for this shop, shown against the total. */
  function budgetMeter() {
    let editing = false;
    let total = 0;
    const text = el('span');
    const edit = el('button', { type: 'button', onclick: () => toggle(true) });
    const bar = el('progress', { max: 1, 'aria-label': 'Share of your budget' });
    const input = el('input', { type: 'text', inputMode: 'decimal', placeholder: '150', 'aria-label': 'Budget in dollars', size: 7 });
    const line = el('div', { class: 'budgetLine' }, text, edit);
    const form = el(
      'form',
      {
        onsubmit: async (event) => {
          event.preventDefault();
          const cents = input.value.trim() ? centsFrom(input.value) : 0;
          if (cents === null) return toast('Enter an amount, like 150');
          try {
            state.settings = await call('setBudget', cents);
            toggle(false);
          } catch (error) {
            toast(error.message);
          }
        },
        onkeydown: (event) => event.key === 'Escape' && toggle(false),
      },
      el('label', {}, 'Budget $', input),
      el('button', { type: 'submit' }, 'Set'),
    );
    const node = el('div', { class: 'budget' }, line, bar, form);

    function draw() {
      const budget = state.settings?.budgetCents;
      form.hidden = !editing;
      line.hidden = editing;
      bar.hidden = editing || !budget;
      const over = Boolean(budget) && total > budget;
      node.classList.toggle('over', over);
      setText(text, !budget ? '' : over ? `${dollars(total - budget)} over budget` : `${dollars(budget - total)} left of ${dollars(budget)}`);
      setText(edit, over ? `Edit ${dollars(budget)}` : budget ? 'Change' : 'Set a budget');
      bar.value = budget ? Math.min(total / budget, 1) : 0;
    }
    function toggle(on) {
      editing = on;
      if (on) input.value = state.settings.budgetCents ? String(state.settings.budgetCents / 100) : '';
      draw();
      if (on) input.focus();
    }
    return {
      node,
      update(cents) {
        total = cents;
        draw();
      },
    };
  }

  function makeRow(line) {
    const row = { product: line.product };
    const name = el('div', { class: 'lnName' });
    const total = el('b');
    const size = el('small', { class: 'lnSize ell' });
    const steps = stepper(() => row.product, { inRow: true });
    let units, hint, old, gone, shown;
    const later = el('button', {
      type: 'button', class: 'bin later', title: 'Save for later',
      onclick: () => memory.save(row.product, held(row.product)),
    }, icon('bookmark'));
    const remove = el('button', {
      type: 'button',
      class: 'bin',
      title: 'Remove from trolley',
      onclick: () => removeLine(row.product),
    }, icon('bin'));
    const thumb = el('button', { class: 'thumb', onclick: () => openDetail(row.product) });
    const tools = el('span', { class: 'lnTools' }, steps, size, el('span', { class: 'lnAct' }, remove, later));
    const text = el('div', { class: 't' }, el('div', { class: 'lnCaption' }, name, total), tools);
    function warning(node, visible, message) {
      if (!visible) {
        node?.remove();
        return null;
      }
      if (node) return node;
      const note = el('small', { class: 'stale' }, message);
      text.append(note);
      return note;
    }
    row.node = el('div', { class: 'ln' }, thumb, text);
    row.update = (next) => {
      // Store replies replace even unchanged products. Keep the latest data
      // for clicks, but leave unrelated rows and the focused control alone.
      const { product, nudge } = next;
      const before = shown?.product;
      row.product = product;
      const renamed = before?.name !== product.name;
      const unitChanged = !before || before?.perKg !== product.perKg || before?.each?.grams !== product.each?.grams;
      if (renamed) {
        setText(name, product.name);
        name.title = product.name;
        thumb.setAttribute('aria-label', product.name);
        remove.setAttribute('aria-label', `Remove ${product.name} from the trolley`);
        later.setAttribute('aria-label', `Save ${product.name} for later`);
      }
      if (!before || before.image !== product.image) thumb.replaceChildren(picture(product.image, '', 48));
      if (shown?.totalCents !== next.totalCents) setText(total, dollars(next.totalCents));
      if (renamed || unitChanged || shown?.quantity !== next.quantity) steps.refresh();
      // Names alone do not tell a 1 L milk from a 3 L one. Something with a kg / ea
      // switch has no pack, and no room.
      if (unitChanged || before.size !== product.size || before.priceCents !== product.priceCents) {
        const rate = product.priceCents > 0 ? `${dollars(product.priceCents)}/kg` : '';
        setText(size, hasEach(product) ? '' : product.perKg ? rate : (product.size ?? ''));
        size.title = metaFor(product);
      }
      if (hasEach(product) && !units) {
        units = unitSwitch(() => row.product);
        size.before(units);
      }
      if (units && (renamed || unitChanged)) {
        units.hidden = !hasEach(product);
        if (!units.hidden) units.refresh(product);
      }
      old = warning(old, product.stalePrice, 'Price may be out of date');
      gone = warning(gone, product.shop && product.inStock === false, 'Sold out or no longer listed');
      if (nudge && !hint) {
        hint = el('button', { class: 'nudge', onclick: () => setQuantity(row.product, held(row.product) + shown.nudge.need) });
        text.append(hint);
      }
      if (hint && Boolean(nudge) !== Boolean(shown?.nudge)) hint.hidden = !nudge;
      if (nudge) setText(hint, nudgeText(nudge));
      shown = next;
    };
    return row;
  }

  const bundleKey = (retailer, bundle) => `bundle:${retailer}:${bundle.id}`;

  function makeBundleRow() {
    let bundle;
    const name = el('b');
    const count = el('small');
    const total = el('b');
    const list = el('div');
    const children = new Map();
    const remove = el('button', {
      type: 'button',
      class: 'bin removeBundle',
      onclick: (event) => {
        event.preventDefault(); // Leave the disclosure alone while removing.
        return clear(state.retailer, bundle);
      },
    }, icon('bin'));
    const summary = el('summary', {}, icon('bundle'), el('span', {}, name, count), total, remove, icon('right'));
    const node = el('details', { class: 'cartBundle' }, summary, list);
    return {
      node,
      update(group) {
        bundle = group.bundle;
        setText(name, bundle.name);
        remove.disabled = Boolean(busy[state.retailer]);
        remove.title = state.retailer === CLEARANCE
          ? `Remove the entire ${bundle.name} bundle across all clearance shops`
          : `Remove the entire ${bundle.name} bundle from the trolley`;
        remove.setAttribute('aria-label', remove.title);
        setText(count, `Bundle · ${group.lines.length} ${group.lines.length === 1 ? 'product' : 'products'}`);
        setText(total, dollars(group.lines.reduce((sum, line) => sum + line.totalCents, 0)));
        keepIn(list, children, group.lines, (line) => keyOf(line.product), makeRow);
      },
    };
  }

  function drawRows(container, cache, lines) {
    const members = memory.bundles(state.retailer);
    if (!members?.size || !lines.length) {
      keepIn(container, cache, lines, (line) => keyOf(line.product), makeRow);
      return;
    }
    const entries = new Map();
    for (const line of lines) {
      const { product } = line;
      const bundle = members.get(product.id);
      if (!bundle) entries.set(keyOf(product), line);
      else {
        const key = bundleKey(product.retailer, bundle);
        if (!entries.has(key)) entries.set(key, { key, bundle, lines: [] });
        entries.get(key).lines.push(line);
      }
    }
    keepIn(container, cache, [...entries.values()], (entry) => entry.key ?? keyOf(entry.product), (entry) => entry.lines ? makeBundleRow() : makeRow(entry));
  }

  function makeThumb({ product }) {
    return {
      node: picture(product.image, product.name, 48),
      update(next) {
        if (next.product.image !== product.image) {
          const photo = picture(next.product.image, next.product.name, 48);
          this.node.replaceWith(photo);
          this.node = photo;
        } else if (next.product.name !== product.name) this.node.alt = next.product.name;
        product = next.product;
      },
    };
  }

  /** Rewrites the price only when the amount changes. */
  function setPrice(holder, cents) {
    if (holder.dataset.cents === String(cents)) return;
    holder.dataset.cents = String(cents);
    holder.classList.add('amount');
    holder.classList.toggle('long', cents >= 100000);
    holder.replaceChildren(price(cents));
  }

  const rows = new Map();
  const thumbs = new Map();

  function renderPanel() {
    panel ??= build();
    const { open, folded } = panel;
    const retailer = state.retailer;
    const view = pricedView(retailer);
    const lines = view?.lines ?? [];
    const count = lines.reduce((sum, line) => sum + (line.product.perKg ? 1 : line.quantity), 0);
    const total = view?.subtotalCents ?? 0;
    const signedIn = Boolean(view?.account.signedIn);
    const clearance = retailer === CLEARANCE;

    memory.draw(retailer);
    open.layer.inert = state.foldRight;
    folded.layer.inert = !state.foldRight;

    showCount(open.badge, String(count));
    open.badge.hidden = !count;
    open.empty.hidden = Boolean(lines.length || busy[retailer]);
    open.subtotal.hidden = !lines.length;
    open.clear.hidden = !lines.length;
    open.clear.disabled = Boolean(busy[retailer]);
    // The clearance shops have no account for the trolley to be in or out of.
    const status =
      busy[retailer] ??
      (signedIn ? `In your ${NAMES[retailer]} account` : clearance || !lines.length ? '' : 'Saved on this computer');
    setText(open.status, status);
    open.status.hidden = !status;
    open.status.className = `status ${busy[retailer] ? 'busy' : signedIn ? 'in' : ''}`;

    const nudges = new Map(multibuyNudges(lines).map((nudge) => [nudge.productId, nudge]));
    const shown = lines.map((line) => ({ ...line, nudge: nudges.get(line.product.id) }));
    drawRows(open.rows, rows, clearance ? [] : shown);
    for (const group of open.shops) {
      const own = clearance ? shown.filter((line) => line.product.shop === group.shop) : [];
      group.node.hidden = !own.length;
      setText(group.sum, dollars(own.reduce((sum, line) => sum + line.totalCents, 0)));
      drawRows(group.list, group.rows, own);
    }

    open.find.update(retailer, view?.account.session, lines.length);
    const elsewhere = signedIn && view.store && state.settings.stores[retailer] && view.store.id !== state.settings.stores[retailer];
    const notes = [
      view?.unavailable.length && ['warn', `Not available here: ${view.unavailable.join(', ')}`],
      ...(view?.problems ?? []).map((problem) => ['warn', problem]),
      elsewhere && ['warn', `Your account trolley is priced for ${view.store.name}. Change that at checkout.`],
    ].filter(Boolean);
    const noteKey = JSON.stringify(notes);
    if (open.notes.dataset.key !== noteKey) {
      open.notes.dataset.key = noteKey;
      open.notes.replaceChildren(...notes.map(([kind, text]) => el('p', { class: kind }, text)));
    }

    // A signed-out estimate counts card prices (when there is a card), so say which card.
    const card = lines.some((line) => line.product.memberOnly) ? (retailer === 'newworld' ? ' with Clubcard' : ' with Rewards card') : '';
    setText(open.label, signedIn ? 'Subtotal' : `Estimate${card}`);
    open.label.title = signedIn ? '' : 'Worked out from the prices shown here. The store confirms the final total at checkout.';
    setPrice(open.total, total);
    const compareLabel = `Compare with ${comparisonStores(retailer, state.settings).map((shop) => NAMES[shop]).join(' and ')}`;
    if (open.compare.title !== compareLabel) {
      open.compare.title = compareLabel;
      open.compare.setAttribute('aria-label', compareLabel);
    }
    open.compare.hidden = !lines.length;
    setText(open.save, view?.savingsCents > 0 ? `You save ${dollars(view.savingsCents)}` : '');
    open.budget.update(total);
    open.tools.hidden = !lines.length;

    const perks = extra(retailer);
    const perksKey = perks?.dataset.key ?? '';
    if (open.extra.dataset.key !== perksKey) {
      open.extra.dataset.key = perksKey;
      open.extra.replaceChildren(...(perks ? [perks] : []));
    }

    const report = clearance ? [...reports.values()].join(' ') : '';
    setText(open.report, report);
    open.report.hidden = !report;
    // The Clearance tab has a button for each shop instead.
    open.go.hidden = clearance || !lines.length;
    for (const { shop, name, button } of open.carts) {
      button.hidden = !clearance || !lines.some((line) => line.product.shop === shop);
      button.disabled = filling.has(shop);
      setText(button, filling.has(shop) ? `Filling your ${name} cart…` : `Check out at ${name}`);
    }
    // Saving does not dim the button: checkout waits its turn behind the save.
    open.go.disabled = Boolean(busy[retailer]) || !lines.length;
    setText(open.go, signedIn ? 'Check out' : 'Sign in & check out');

    showCount(folded.badge, String(count));
    folded.badge.hidden = !count;
    keepIn(folded.stack, thumbs, lines.slice(0, 12), (line) => keyOf(line.product), makeThumb);
    setPrice(folded.total, total);
  }

  function render() {
    prune();
    for (const key of controls.keys()) syncControlKey(key);
    justAdded = null;
    renderPanel();
    state.onTrolley?.();
  }

  function setFolded(folded) {
    if (!panel) return;
    if (folded) panel.open.find.close();
    panel.open.layer.inert = folded;
    panel.folded.layer.inert = !folded;
  }

  // Edits change the current view in place. Their confirmations, account
  // refreshes and clears replace it, even if the edit started before this read.
  function currentRead(retailer) {
    const ticket = latest[retailer];
    const before = views[retailer];
    return () => ticket === latest[retailer] && before === views[retailer] && !pending[retailer];
  }

  async function load(retailer) {
    const current = currentRead(retailer);
    const view = await call('trolley', retailer);
    if (current()) show(view);
  }

  return {
    control,
    priced,
    render,
    renderPanel,
    setFolded,
    find() {
      if (!panel || !views[state.retailer]?.lines.length) return false;
      if (state.foldRight) toggleFold('foldRight');
      panel.open.find.open();
      return true;
    },
    prune,
    show,
    signIn,
    signOut,
    refresh,
    account: (retailer) => views[retailer]?.account ?? null,
    shopping: () => state.retailer,
    lines: (retailer) => pricedView(retailer)?.lines ?? [],
    /**
     * Reads a trolley that has not been shown yet. Needed before offering to add
     * to the other store's, or a press could set less than is already there.
     */
    async ensure(retailer) {
      if (!views[retailer]) await load(retailer);
    },
    set: setQuantity,
    groupBundle,
    quantity: quantityOf,
    /** Which products are in the trolley, for noticing additions and removals. */
    contents: (retailer) => (views[retailer]?.lines ?? []).map((line) => line.product.id).sort().join(),
    isBusy: (retailer) => Boolean(busy[retailer]),
    settled: (retailer) => !busy[retailer] && !pending[retailer],
    total: (retailer) => pricedView(retailer)?.subtotalCents ?? 0,
    load,
    /** Brings saved prices up to date. Skipped by the app if checked lately. */
    async reprice(retailer) {
      const current = currentRead(retailer);
      try {
        const view = await call('refreshPrices', retailer);
        // A change made meanwhile will bring its own, newer view.
        if (current() && !busy[retailer]) show(view);
      } catch (error) {
        const quiet = retailer === CLEARANCE ? 'The clearance shops aren’t answering' : `${NAMES[retailer]} isn’t answering`;
        toast(isOutage(error.message) ? `${quiet}, so these are saved prices.` : `Showing saved prices. ${NAMES[retailer]}: ${error.message}`);
      }
    },
  };
}
