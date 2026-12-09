// The trolley panel and the add/remove controls that sit on every shelf.
//
// Nothing here is rebuilt just because the trolley changed: nodes are made once
// and only the text that differs is rewritten, so photos and buttons stay still.

import { dealText, multibuyNudges, priceLines } from '../core/pricing.js';
import { $, NAMES, amount, call, centsFrom, dollars, el, icon, keepIn, photoAt, picture, price, setText, toast } from './ui.js';

/** What completing a multibuy would do, in a few words. */
const nudgeText = ({ need, extraCents, deal }) => {
  if (extraCents < 0) return `Add ${need} more and pay ${dollars(-extraCents)} less`;
  if (extraCents === 0) return `Add ${need} more at no extra cost`;
  return `${dealText(deal)}: add ${need} more for ${dollars(extraCents)}`;
};

export function createTrolleyPanel({ state, openDetail, toggleFold, onStoreChanged, onSwaps, onBundles, extra = () => null }) {
  const views = { woolworths: null, newworld: null };
  const latest = { woolworths: 0, newworld: 0 };
  const pending = { woolworths: 0, newworld: 0 };
  const busy = { woolworths: null, newworld: null };
  const controls = new Set();
  let justAdded = null; // the product whose stepper should spring into view
  let panel = null;

  const keyOf = (product) => `${product.retailer}:${product.id}`;
  const lineFor = (product) => views[product.retailer]?.lines.find((line) => line.product.id === product.id);
  const quantityOf = (product) => lineFor(product)?.quantity ?? 0;

  function show(view) {
    views[view.retailer] = view;
    if (view.notice) toast(view.notice);
    render();
  }

  /** Until a signed-out trolley is saved, work its totals out here. */
  function retotal(view) {
    view.lines = priceLines(view.lines);
    view.subtotalCents = view.lines.reduce((sum, line) => sum + line.totalCents, 0);
    view.savingsCents = view.lines.reduce((sum, line) => sum + line.savedCents, 0);
  }

  /** Updates the screen at once, then lets the store's answer correct it. */
  async function setQuantity(product, quantity) {
    const retailer = product.retailer;
    const view = views[retailer];
    const ticket = ++latest[retailer];
    pending[retailer]++;
    if (view) {
      const line = lineFor(product);
      const before = line?.totalCents ?? 0;
      const totalCents = Math.round((product.priceCents ?? 0) * quantity);
      if (!quantity) view.lines = view.lines.filter((entry) => entry !== line);
      else if (line) Object.assign(line, { quantity, totalCents });
      else view.lines.push({ product, quantity, totalCents });
      if (view.account.signedIn) view.subtotalCents += (quantity ? totalCents : 0) - before;
      else retotal(view);
    }
    render();
    try {
      const fresh = await call('setQuantity', retailer, product, quantity);
      if (ticket === latest[retailer]) views[retailer] = fresh;
    } catch (error) {
      toast(`${NAMES[retailer]} would not update the trolley: ${error.message}`);
      if (ticket === latest[retailer]) views[retailer] = await call('trolley', retailer).catch(() => views[retailer]);
    }
    pending[retailer]--;
    render();
  }

  const more = (product) => {
    const current = quantityOf(product);
    if (!current) justAdded = keyOf(product);
    return setQuantity(product, Number((current ? current + product.qtyStep : product.qtyMin).toFixed(3)));
  };
  const less = (product) => {
    const next = Number((quantityOf(product) - product.qtyStep).toFixed(3));
    return setQuantity(product, next < product.qtyMin - 0.0001 ? 0 : next);
  };

  /** A − quantity + pill. `current` returns the product it stands for. */
  function stepper(current) {
    const count = el('b');
    const node = el(
      'span',
      { class: 'step' },
      el('button', { type: 'button', onclick: () => less(current()), 'aria-label': `Remove ${current().name}` }, '−'),
      count,
      el('button', { type: 'button', onclick: () => more(current()), 'aria-label': `Add more ${current().name}` }, '+'),
    );
    node.refresh = () => setText(count, amount(current(), quantityOf(current())));
    node.refresh();
    return node;
  }

  function fill(holder, product) {
    const mode = quantityOf(product) ? 'step' : 'plus';
    if (holder.dataset.mode === mode) {
      if (mode === 'step') holder.firstChild.refresh();
      return;
    }
    holder.dataset.mode = mode;
    if (mode === 'plus') {
      holder.replaceChildren(
        el('button', { type: 'button', class: 'plus', disabled: product.inStock === false, onclick: () => more(product), 'aria-label': `Add ${product.name}` }, '+'),
      );
      return;
    }
    const node = stepper(() => product);
    if (justAdded === keyOf(product)) node.classList.add('pop');
    holder.replaceChildren(node);
  }

  /** An add button for `product` that keeps itself up to date. */
  function control(product) {
    const holder = el('div', { class: 'act' });
    controls.add({ holder, product });
    fill(holder, product);
    return holder;
  }

  async function run(retailer, label, name) {
    busy[retailer] = label;
    render();
    try {
      const view = await call(name, retailer);
      busy[retailer] = null;
      show(view);
      if (view.storeChanged) await onStoreChanged(retailer);
    } catch (error) {
      busy[retailer] = null;
      render();
      toast(`${NAMES[retailer]}: ${error.message}`);
    }
  }

  const signIn = (retailer) => run(retailer, 'Waiting for you to sign in…', 'signIn');
  const signOut = (retailer) => run(retailer, 'Signing out…', 'signOut');
  const checkout = (retailer) => run(retailer, 'Checkout is open in its own window…', 'checkout');
  const refresh = (retailer) => run(retailer, 'Checking your account…', 'refreshTrolley');

  // ---- the panel: an open layer and a folded one, both always present

  function build() {
    const open = {
      title: el('h3'),
      status: el('p', { class: 'status' }),
      rows: el('div'),
      notes: el('div'),
      label: el('span'),
      total: el('span'),
      save: el('div', { class: 'save' }),
      extra: el('div'),
      go: el('button', { class: 'go' }),
      budget: budgetMeter(),
      tools: el(
        'div',
        { class: 'cartTools' },
        el('button', { onclick: onSwaps, title: 'Compare each item with others on its shelf' }, 'Cheaper swaps'),
        el('button', { onclick: onBundles, title: 'Save these to add again in one click' }, 'Save as bundle'),
      ),
    };
    open.go.addEventListener('click', () => {
      const view = views[state.retailer];
      if (view?.account.signedIn || view?.lines.length) checkout(state.retailer);
      else signIn(state.retailer);
    });
    const folded = { badge: el('em'), stack: el('div', { class: 'stack' }), total: el('div', { class: 'tot' }) };

    open.layer = el(
      'div',
      { class: 'full' },
      el('div', { class: 'ch' }, open.title, el('button', { onclick: () => toggleFold('foldRight'), title: 'Fold trolley ( ] )' }, icon('right'))),
      open.status,
      el('div', { class: 'lines' }, open.rows, open.notes),
      open.tools,
      el('div', { class: 'sum' }, el('div', { class: 'r' }, open.label, open.total), open.save, open.budget.node, open.extra, open.go),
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
      setText(text, !budget ? '' : over ? `${dollars(total - budget)} over your ${dollars(budget)} budget` : `${dollars(budget - total)} left of ${dollars(budget)}`);
      setText(edit, budget ? 'Change' : 'Set a budget');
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
    const image = picture(line.product.image, '', 48);
    const name = el('div', { class: 'lnName' });
    const total = el('b');
    const steps = stepper(() => row.product);
    let nudge = null;
    const hint = el('button', { class: 'nudge', hidden: true, onclick: () => setQuantity(row.product, quantityOf(row.product) + nudge.need) });
    const old = el('small', { class: 'stale', hidden: true }, 'Price may be out of date');
    const thumb = el('button', { class: 'thumb', onclick: () => openDetail(row.product) }, image);
    row.node = el('div', { class: 'ln' }, thumb, el('div', { class: 't' }, name, steps, old, hint), total);
    row.update = (next) => {
      nudge = next.nudge;
      hint.hidden = !nudge;
      if (nudge) setText(hint, nudgeText(nudge));
      old.hidden = !next.product.stalePrice;
      row.product = next.product;
      setText(name, next.product.name);
      name.title = next.product.name;
      thumb.setAttribute('aria-label', next.product.name);
      const photo = photoAt(next.product.image, 48);
      if (photo && image.getAttribute('src') !== photo) image.src = photo;
      setText(total, dollars(next.totalCents));
      steps.refresh();
    };
    return row;
  }

  function makeThumb(line) {
    const node = picture(line.product.image, line.product.name, 48);
    return { node, update() {} };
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
    const view = views[retailer];
    const lines = view?.lines ?? [];
    const count = lines.reduce((sum, line) => sum + (line.product.perKg ? 1 : line.quantity), 0);
    const total = view?.subtotalCents ?? 0;
    const signedIn = Boolean(view?.account.signedIn);

    open.layer.inert = state.foldRight;
    folded.layer.inert = !state.foldRight;

    setText(open.title, `Trolley (${count})`);
    setText(
      open.status,
      busy[retailer] ?? (signedIn ? `In your ${NAMES[retailer]} account${view.account.name ? `, ${view.account.name}` : ''}` : 'Saved on this computer. Sign in when you are ready to check out.'),
    );
    open.status.className = `status ${busy[retailer] ? 'busy' : signedIn ? 'in' : ''}`;

    const nudges = new Map(multibuyNudges(lines).map((nudge) => [nudge.productId, nudge]));
    keepIn(open.rows, rows, lines.map((line) => ({ ...line, nudge: nudges.get(line.product.id) })), (line) => keyOf(line.product), makeRow);

    const elsewhere = signedIn && view.store && state.settings.stores[retailer] && view.store.id !== state.settings.stores[retailer];
    const notes = [
      !lines.length && ['empty', 'Nothing here yet. Press + on any item to add it.'],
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
    setText(open.save, view?.savingsCents > 0 ? `You save ${dollars(view.savingsCents)}` : '');
    open.budget.update(total);
    open.tools.hidden = !lines.length;

    const perks = extra(retailer);
    const perksKey = perks?.dataset.key ?? '';
    if (open.extra.dataset.key !== perksKey) {
      open.extra.dataset.key = perksKey;
      open.extra.replaceChildren(...(perks ? [perks] : []));
    }

    // Saving does not dim the button: checkout waits its turn behind the save.
    open.go.disabled = Boolean(busy[retailer]) || (signedIn && !lines.length);
    setText(open.go, signedIn ? 'Check out' : lines.length ? 'Sign in & check out' : 'Sign in');
    // With nothing to buy yet, signing in is not the thing to push.
    open.go.classList.toggle('quiet', !lines.length);

    setText(folded.badge, String(count));
    folded.badge.hidden = !count;
    keepIn(folded.stack, thumbs, lines.slice(0, 12), (line) => keyOf(line.product), makeThumb);
    setPrice(folded.total, total);
  }

  function render() {
    for (const entry of controls) {
      if (!entry.holder.isConnected) controls.delete(entry);
      else fill(entry.holder, entry.product);
    }
    justAdded = null;
    renderPanel();
    state.onTrolley?.();
  }

  return {
    control,
    render,
    show,
    signIn,
    signOut,
    refresh,
    account: (retailer) => views[retailer]?.account ?? null,
    set: setQuantity,
    quantity: quantityOf,
    /** Which products are in the trolley, for noticing additions and removals. */
    contents: (retailer) => (views[retailer]?.lines ?? []).map((line) => line.product.id).sort().join(),
    isBusy: (retailer) => Boolean(busy[retailer]),
    settled: (retailer) => !busy[retailer] && !pending[retailer],
    total: (retailer) => views[retailer]?.subtotalCents ?? 0,
    async load(retailer) {
      show(await call('trolley', retailer));
    },
    /** Brings saved prices up to date. Skipped by the app if checked lately. */
    async reprice(retailer) {
      try {
        const view = await call('refreshPrices', retailer);
        // A change made meanwhile will bring its own, newer view.
        if (!busy[retailer] && !pending[retailer]) show(view);
      } catch (error) {
        toast(`Showing saved prices. ${NAMES[retailer]}: ${error.message}`);
      }
    },
  };
}
