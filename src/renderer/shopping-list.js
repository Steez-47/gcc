// The shopping list: typed or pasted once, kept until it is bought, and looked up
// at the store being shopped at or priced at all of them side by side.

import { pickLike, priceList } from '../core/listprices.js';
import { totalCents } from '../core/pricing.js';
import { additions } from '../core/shop-plan.js';
import { CLEARANCE, comparisonStores, SHOP_NAMES, SHOPS } from '../core/shops.js';
import { metaFor } from './dialogs.js';
import { createStepper } from './stepper.js';
import { NAMES, amount, call, dollars, el, isOutage, plainly, setText, toast } from './ui.js';

const KEY = 'shoppingList';
// Before 3.2 each store had a list of its own, holding what it could not supply.
const OLD_KEYS = SHOPS.map((shop) => `unmatched:${shop}`);

const inShop = (retailer) => (retailer === CLEARANCE ? Object.values(SHOP_NAMES).join(' and ') : NAMES[retailer]);
const money = (product) => (product.priceCents > 0 ? `${dollars(product.priceCents)}${product.perKg ? '/kg' : ''}` : '');
/** Two milks can share a name, so a choice says its size and price too. */
const choiceText = ({ product, usual }) => `${usual ? '★ ' : ''}${[product.name, product.perKg ? '' : product.size, money(product)].filter(Boolean).join(' · ')}`;

export function createShoppingList({ open, close, trolley, state, peek, applyChanges, storeNote = () => null, shopAt }) {
  const note = (text) => el('p', { class: 'note' }, text);
  const warn = (text) => el('p', { class: 'warn' }, text);

  // ---- the list itself: one for every store, on this computer until it is edited

  let draft = null; // { value, extra }; replaced on every edit, so an older one can be told apart

  function current() {
    if (draft) return draft;
    let value = '';
    try {
      const lines = [KEY, ...OLD_KEYS].flatMap((key) => (localStorage.getItem(key) ?? '').split('\n')).filter((line, index, all) => line.trim() && all.indexOf(line) === index);
      value = lines.join('\n');
      if (OLD_KEYS.some((key) => localStorage.getItem(key))) {
        localStorage.setItem(KEY, value);
        for (const key of OLD_KEYS) localStorage.removeItem(key);
      }
    } catch {
      // Storage may be disabled.
    }
    return (draft = { value, extra: '' });
  }

  function persist() {
    const { value, extra } = current();
    try {
      const saved = [value, extra].filter(Boolean).join('\n');
      if (saved.trim()) localStorage.setItem(KEY, saved);
      else localStorage.removeItem(KEY);
    } catch {
      // The list remains available until the app closes.
    }
  }

  function save(value, extra = '') {
    draft = { value, extra };
    persist();
  }

  // ---- typing it

  /** `search` looks everything up straight away, for carrying a list on to another store. */
  function show({ search = false } = {}) {
    const panel = open('Shopping list');
    const { retailer } = panel;
    const results = el('div', { class: 'listFound' });
    const input = el('textarea', {
      rows: 8,
      value: current().value,
      placeholder: '2 x milk 2L\nbread\n6 eggs\n500g beef mince\n\n…or paste a link to a recipe',
      'aria-label': 'Your list, one item per line, or a recipe link',
      oninput: () => {
        save(input.value, current().extra);
        results.replaceChildren();
      },
    });
    const find = el('button', { class: 'solid', type: 'submit' }, 'Find items');
    const everywhere = el('button', { class: 'plain', type: 'button', onclick: () => {
      if (input.value.trim()) compare(panel, input.value, back);
      else input.focus();
    } }, 'Price at every store');
    const form = el('form', { onsubmit: (event) => (event.preventDefault(), look()) }, input, el('div', { class: 'row' }, find, everywhere));
    const intro = note(`One item per line. Searching ${inShop(retailer)}. The list is saved on this computer for every store.`);

    function back() {
      panel.body.replaceChildren(intro, form, results);
      input.focus();
    }

    async function look() {
      if (!input.value.trim() || find.disabled) return;
      find.disabled = true;
      results.replaceChildren(note('Looking through the store…'));
      try {
        const source = input.value;
        const found = await call('matchList', retailer, source);
        if (panel.current() && source === input.value) {
          results.replaceChildren();
          const edit = el('button', { class: 'link', onclick: back }, '← Edit list');
          panel.body.replaceChildren(edit, review(panel, found, current()));
          edit.focus();
        }
      } catch (error) {
        if (panel.current()) results.replaceChildren(...failed(retailer, error.message, look));
      } finally {
        find.disabled = false;
      }
    }

    panel.body.replaceChildren(intro, form, results);
    input.focus();
    return search ? look() : undefined;
  }

  /** Why nothing could be looked up, and what can still be done with the list. */
  function failed(retailer, message, retry) {
    if (!isOutage(message)) return [warn(message)];
    const [other] = comparisonStores(retailer, state.settings);
    return [
      warn(plainly(message, inShop(retailer))),
      note('Your list is saved, so nothing you typed is lost.'),
      el(
        'div',
        { class: 'row' },
        el('button', { class: 'solid', type: 'button', onclick: retry }, 'Try again'),
        el('button', { class: 'plain', type: 'button', onclick: async () => {
          try {
            await shopAt(other);
            await show({ search: true });
          } catch (error) {
            toast(error.message);
          }
        } }, `Find these at ${NAMES[other]}`),
      ),
    ];
  }

  // ---- checking what was found before adding it

  function review(panel, { title, rows, remaining = [] }, submitted) {
    const add = el('button', { class: 'solid wide' });
    const missed = rows.filter((row) => !row.options.length).map((row) => row.text);
    let adding = false;
    const chosen = () => entries.filter((entry) => entry.tick.checked).map((entry) => ({ product: entry.option().product, quantity: entry.quantity }));
    const plan = (items) => additions(trolley.lines(panel.retailer), items);
    const update = () => {
      if (adding) return;
      const items = chosen();
      const { changes, extra } = plan(items);
      const waiting = trolley.settled(panel.retailer) === false;
      add.disabled = waiting || (!changes.length && !remaining.length && !missed.length);
      setText(add, waiting ? 'Updating your trolley…'
        : changes.length ? `Add ${changes.length} ${changes.length === 1 ? 'item' : 'items'} · about ${dollars(Math.abs(extra))} ${extra < 0 ? 'less' : 'extra'}`
        : remaining.length ? 'Save remaining items for the next search'
        : missed.length ? `Keep ${missed.length} unmatched ${missed.length === 1 ? 'item' : 'items'} on your list`
        : items.length ? 'Already in your trolley' : 'Nothing ticked');
    };

    const entries = rows.map((row) => {
      if (!row.options.length) {
        return { row, tick: { checked: false }, node: el('li', { class: 'missed' }, el('b', {}, row.text), note(whyMissed(row))) };
      }
      const entry = { row, quantity: row.options[0].quantity, option: () => row.options[select.selectedIndex] };
      const photo = el('span', { class: 'shot' });
      const meta = el('small');
      entry.tick = el('input', { type: 'checkbox', checked: row.ticked ?? !row.staple, onchange: update, 'aria-label': `Include ${row.text}` });
      const select = el(
        'select',
        { 'aria-label': `Product for ${row.text}`, onchange: () => {
          entry.quantity = entry.option().quantity;
          draw();
          update();
        } },
        row.options.map((option) => el('option', {}, choiceText(option))),
      );
      select.selectedIndex = 0;
      const set = (quantity) => {
        entry.quantity = quantity;
        draw();
        update();
      };
      const steps = createStepper({
        product: () => entry.option().product,
        quantity: () => entry.quantity,
        press(direction) {
          const { product } = entry.option();
          set(Number(Math.max(product.qtyMin, entry.quantity + direction * product.qtyStep).toFixed(3)));
        },
        set,
        removable: false,
        soft: true,
      });
      let shown;
      const draw = () => {
        const { product } = entry.option();
        if (product !== shown) {
          photo.replaceChildren(peek(product));
          shown = product;
        }
        const held = trolley.quantity(product);
        setText(meta, [
          metaFor(product),
          product.multibuy && `${product.multibuy.qty} for ${dollars(product.multibuy.cents)}`,
          dollars(totalCents([{ product, quantity: entry.quantity }])),
          held && `${amount(product, held)} already in trolley`,
        ].filter(Boolean).join(' · '));
        steps.refresh();
      };
      entry.node = el(
        'li',
        {},
        entry.tick,
        photo,
        el('div', {}, el('span', { class: 'asked' }, row.text, row.staple ? ' · probably in your cupboard' : ''), select, meta),
        steps,
      );
      entry.draw = draw;
      return entry;
    });

    add.addEventListener('click', async () => {
      if (adding || add.disabled) return;
      adding = true;
      const { changes } = plan(chosen());
      setText(add, changes.length ? 'Adding to your trolley…' : 'Saving your list…');
      // What was left unticked is still wanted some time, apart from a recipe's staples.
      const skipped = entries.filter(({ row, tick }) => row.options.length && !row.staple && !tick.checked).map(({ row }) => row.text);
      // Put unsearched lines first so misses cannot block the next batch.
      const left = [...remaining, ...missed, ...skipped];
      for (const field of panel.body.querySelectorAll('button, input, select, textarea')) field.disabled = true;
      const short = await applyChanges(changes);
      for (const { product, quantity } of short) left.push(product.perKg ? `${quantity}kg ${product.name}` : `${quantity} x ${product.name}`);
      const now = current();
      // A reopened list may have been edited while these writes were in flight.
      // Carry its older leftovers into the next result without changing its text.
      if (now === submitted) save([...left, now.extra].filter(Boolean).join('\n'));
      else if (left.length) {
        now.extra = [now.extra, ...left].filter(Boolean).join('\n');
        persist();
      }
      if (panel.current()) close();
      const count = changes.length - short.length;
      const added = changes.length ? `Added ${count} ${count === 1 ? 'item' : 'items'}.` : '';
      const kept = left.length ? `Kept ${left.length} on your shopping list.` : '';
      toast([added, kept].filter(Boolean).join(' '));
    });

    const hasUsual = rows.some((row) => row.options.some((option) => option.usual));
    const node = el(
      'div',
      { class: 'listReview' },
      el('h3', {}, title ?? 'Check these are right'),
      remaining.length > 0 && note(`Showing the first ${rows.length} items. The next ${remaining.length} will stay on your list for the next search.`),
      title ? note('One pack of each to start with. Check the amounts against the recipe.') : hasUsual && note('★ marks things you have bought before.'),
      el('ul', { class: 'picks' }, entries.map((entry) => entry.node)),
      el('div', { class: 'listAction' }, add),
    );
    // A product opened from this review can change the trolley. The view
    // owns the callback so that closing or editing the list releases it.
    node.refresh = () => {
      if (adding) return;
      for (const entry of entries) entry.draw?.();
      update();
    };
    node.refresh();
    return node;
  }

  const whyMissed = (row) => (row.failed ? 'The search failed. Try again.' : row.unavailable ? 'No matches with stock and a current price.' : 'Nothing found.');

  // ---- the same list at every store

  function compare(panel, source, back) {
    const stores = [panel.retailer, ...comparisonStores(panel.retailer, state.settings)];
    const submitted = current();
    const found = new Map(); // store -> what matchList said, once it has
    const headline = el('div', { class: 'verdictLine' });
    const status = el('p', { class: 'swapStatus', role: 'status' });
    const heading = el('h3', { hidden: true });
    const more = note('');
    const list = el('ul', { class: 'everywhere' });
    let lines = [];

    /** The option to price at `store`: the one chosen, or the likeliest that matches the first store's. */
    function optionAt(line, store) {
      const options = found.get(store)?.rows[line.index].options ?? [];
      if (line.chosen.has(store)) return line.chosen.get(store);
      const first = stores.find((shop) => found.get(shop)?.rows[line.index].options.length);
      if (store === first) return 0;
      return pickLike(found.get(first)?.rows[line.index].options[optionAt(line, first)], options);
    }

    function makeLine(row, index) {
      const line = { index, chosen: new Map(), at: new Map() };
      line.tick = el('input', { type: 'checkbox', checked: !row.staple, onchange: draw });
      const places = stores.map((store) => {
        const place = el('div', { class: 'place', 'data-retailer': store }, el('small', {}, NAMES[store]), el('span', { class: 'note' }, '…'));
        line.at.set(store, { place, select: null });
        return place;
      });
      line.uneven = el('small', { class: 'uneven', hidden: true }, 'Different amounts');
      line.node = el('li', {}, el('label', {}, line.tick, el('b', {}, row.text), row.staple ? el('small', {}, 'probably in your cupboard') : '', line.uneven), places);
      return line;
    }

    /** Puts one store's choices into every line, once they have arrived. */
    function fill(store) {
      const { rows, error } = found.get(store) ?? {};
      for (const line of lines) {
        const entry = line.at.get(store);
        entry.select = null;
        const name = entry.place.firstChild;
        const row = rows?.[line.index];
        if (!row?.options.length) {
          entry.place.replaceChildren(name, el('span', { class: 'note' }, error ? 'Not checked' : row ? whyMissed(row) : '…'));
          continue;
        }
        entry.select = el('select', { 'aria-label': `${NAMES[store]} product for ${row.text}`, onchange: () => {
          line.chosen.set(store, entry.select.selectedIndex);
          draw();
        } }, row.options.map((option) => el('option', {}, choiceText(option))));
        entry.cost = el('b');
        entry.many = el('small');
        entry.place.replaceChildren(name, entry.select, el('span', { class: 'cost' }, entry.cost, entry.many));
      }
    }

    const cards = stores.map((store) => {
      const total = el('strong', {}, '…');
      const count = el('small', {}, 'Looking…');
      const button = el('button', { class: 'solid', hidden: true, onclick: () => (found.get(store)?.error ? check(card) : carryOn(card)) });
      const card = { store, total, count, button, node: el('section', { class: 'listStore', 'data-retailer': store }, el('b', {}, NAMES[store]), total, count, button) };
      return card;
    });

    function draw() {
      for (const line of lines) {
        line.picks = {};
        for (const [store, entry] of line.at) {
          if (!entry.select) continue;
          const index = optionAt(line, store);
          const pick = found.get(store).rows[line.index].options[index];
          if (entry.select.selectedIndex !== index) entry.select.selectedIndex = index;
          line.picks[store] = pick;
          setText(entry.cost, dollars(totalCents([pick])));
          setText(entry.many, pick.product.perKg || pick.quantity > 1 ? `for ${amount(pick.product, pick.quantity)}` : '');
        }
        line.wanted = line.tick.checked;
      }
      const answered = stores.filter((store) => found.get(store)?.rows);
      const waiting = stores.some((store) => !found.has(store));
      const { wanted, totals, shared, uneven, ranked } = priceList(lines, answered);
      for (const line of lines) line.uneven.hidden = !uneven.includes(line);
      for (const { store, total, count, button } of cards) {
        const answer = found.get(store);
        const error = answer?.error;
        // Which of its stores the prices are for does not matter when there are none.
        if (notes[store]) notes[store].hidden = Boolean(error);
        setText(total, totals[store] ? dollars(totals[store].cents) : error ? '—' : '…');
        setText(count, totals[store] ? `${totals[store].found} of ${wanted} found` : error ? plainly(error, NAMES[store]) : 'Looking…');
        button.hidden = !answer;
        button.disabled = Boolean(totals[store] && !totals[store].found);
        setText(button, error ? 'Try again' : `Shop at ${NAMES[store]}`);
      }
      const [best, next] = ranked;
      const gap = next ? next.cents - best.cents : 0;
      setText(headline, !answered.length ? (waiting ? 'Looking at each store…' : 'No store is answering')
        : shared ? (gap ? `${NAMES[best.store]} is ${dollars(gap)} cheaper` : 'Same price at both')
        : waiting ? 'Looking at each store…' : answered.length > 1 ? 'Nothing here is at both stores' : `Only ${NAMES[answered[0]]} answered`);
      setText(status, shared
        ? `For the ${shared} ${shared === 1 ? 'item' : 'items'} both have: ${ranked.map(({ store, cents }) => `${NAMES[store]} ${dollars(cents)}`).join(', ')}.${uneven.length ? ` ${uneven.length} ${uneven.length === 1 ? 'comes' : 'come'} in different amounts.` : ''}`
        : !answered.length && !waiting ? 'Your list is saved. Try again in a while.' : '');
    }

    async function check(card) {
      const { store } = card;
      found.delete(store);
      fill(store);
      draw();
      try {
        const reply = await call('matchList', store, source);
        found.set(store, reply);
        if (!panel.current()) return;
        if (!lines.length) {
          lines = reply.rows.map(makeLine);
          list.replaceChildren(...lines.map((line) => line.node));
          for (const shop of found.keys()) fill(shop);
          heading.hidden = !reply.title;
          setText(heading, reply.title ?? '');
          more.hidden = !reply.remaining.length;
          setText(more, `These are the first ${reply.rows.length} items. The other ${reply.remaining.length} stay on your list.`);
        }
      } catch (error) {
        found.set(store, { error: error.message });
        if (!panel.current()) return;
      }
      fill(store);
      draw();
    }

    /** On to checking and adding, at one store, with what was chosen here. */
    async function carryOn({ store, button }) {
      button.disabled = true;
      const reply = found.get(store);
      const rows = reply.rows.map((row, index) => {
        const at = optionAt(lines[index], store);
        return { ...row, ticked: lines[index].tick.checked, options: [row.options[at], ...row.options.filter((_, other) => other !== at)].filter(Boolean) };
      });
      try {
        if (store !== state.retailer) await shopAt(store);
        await trolley.ensure(store);
        const next = open('Shopping list');
        const edit = el('button', { class: 'link', onclick: () => show() }, '← Edit list');
        next.body.replaceChildren(edit, review(next, { ...reply, rows }, submitted));
        edit.focus();
      } catch (error) {
        button.disabled = false;
        toast(error.message);
      }
    }

    const notes = Object.fromEntries(stores.map((store) => [store, storeNote(store, () => compare(panel, source, back))]));
    more.hidden = true;
    const edit = el('button', { class: 'link', onclick: back }, '← Edit list');
    panel.body.replaceChildren(
      edit,
      heading,
      el('div', { class: 'listVerdict' }, headline, status),
      el('div', { class: 'listStores' }, cards.map((card) => card.node)),
      ...Object.values(notes).filter(Boolean),
      note('These are GCC’s best guesses, so check the products and change any that are wrong.'),
      more,
      list,
    );
    edit.focus();
    return Promise.all(cards.map(check));
  }

  return show;
}
