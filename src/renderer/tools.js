// The side panels for saving money and time: shopping list, bundles, price watch,
// dietary needs and the Clearance tab's filters. Cheaper swaps has a file of its own.

import { bestRateCents, totalCents } from '../core/pricing.js';
import { additions } from '../core/shop-plan.js';
import { CLEARANCE, IN_DATE, SHOP_NAMES } from '../core/shops.js';
import { createCompare } from './compare.js';
import { metaFor } from './dialogs.js';
import { openDialog } from './modal.js';
import { createSwaps } from './swaps.js';
import { $, NAMES, amount, call, dollars, el, icon, picture, setText, toast } from './ui.js';

export function createTools({ state, trolley, openDetail, onDiet, onFilters, storeNote, shopAt }) {
  const dialog = $('#tools');
  const drafts = new Map();
  const listKey = (retailer) => `unmatched:${retailer}`;
  function draft(retailer) {
    if (!drafts.has(retailer)) {
      let value = '';
      try {
        value = localStorage.getItem(listKey(retailer)) ?? '';
      } catch {
        // Storage may be disabled.
      }
      drafts.set(retailer, { value, kept: value, extra: '' });
    }
    return drafts.get(retailer);
  }

  function saveDraft(retailer, value, kept = '', extra = '') {
    drafts.set(retailer, { value, kept, extra });
    persist(retailer);
  }

  function persist(retailer) {
    const { kept, extra } = draft(retailer);
    try {
      // Persist just the leftovers. Free-form input and recipe URLs stay in memory.
      const saved = [kept, extra].filter(Boolean).join('\n');
      if (saved) localStorage.setItem(listKey(retailer), saved);
      else localStorage.removeItem(listKey(retailer));
    } catch {
      // The draft remains available until the app closes.
    }
  }
  let showing = 0; // so a slow answer never lands on a different panel

  /** Opens the panel and returns its body, and a test for whether it is still showing. */
  function open(title) {
    const mine = ++showing;
    const body = el('div', { class: 'db' });
    dialog.dataset.retailer = state.retailer;
    dialog.replaceChildren(
      el('div', { class: 'dh' }, el('b', {}, title), el('button', { class: 'close', onclick: () => dialog.close(), 'aria-label': 'Close' }, icon('close'))),
      body,
    );
    openDialog(dialog);
    return { body, retailer: state.retailer, current: () => mine === showing && dialog.open };
  }

  const note = (text) => el('p', { class: 'note' }, text);
  const warn = (text) => el('p', { class: 'warn' }, text);
  const peek = (product) => el('button', { class: 'thumb', onclick: () => openDetail(product), 'aria-label': `Details for ${product.name}` }, picture(product.image, '', 48));

  /** Adds to the trolley without ever lowering what is already there. */
  const addAtLeast = (product, quantity) => {
    // The same amount counted the other way is left as it is.
    if (trolley.quantity(product) < quantity) trolley.set(product, quantity);
  };

  // A successful store request can still leave a line short. Check the final
  // trolley after all edits have settled, including any stock limits.
  async function applyChanges(changes) {
    const results = await Promise.allSettled(changes.map(async ({ product, quantity }) => trolley.set(product, quantity)));
    return changes.filter(({ product, quantity }, i) => !results[i].value || trolley.quantity(product) < quantity);
  }

  const swaps = createSwaps({ open, trolley, openDetail, state });
  const compare = createCompare({ open, trolley, openDetail, storeNote, state, shopAt, close: () => dialog.close() });

  // ---------------------------------------------------------------- shopping list

  function shoppingList() {
    const panel = open('Shopping list');
    const results = el('div');
    const input = el('textarea', {
      rows: 8,
      value: draft(panel.retailer).value,
      placeholder: '2 x milk 2L\nbread\n6 eggs\n500g beef mince\n\n…or paste a link to a recipe',
      'aria-label': 'Your list, one item per line, or a recipe link',
      oninput: () => {
        saveDraft(panel.retailer, input.value, '', draft(panel.retailer).extra);
        results.replaceChildren();
      },
    });
    const find = el('button', { class: 'solid', type: 'submit' }, 'Find items');
    const form = el(
      'form',
      {
        onsubmit: async (event) => {
          event.preventDefault();
          if (!input.value.trim() || find.disabled) return;
          find.disabled = true;
          results.replaceChildren(note('Looking through the store…'));
          try {
            const source = input.value;
            const found = await call('matchList', panel.retailer, source);
            if (panel.current() && source === input.value) {
              results.replaceChildren();
              const edit = el('button', { class: 'link', onclick: () => {
                panel.body.replaceChildren(intro, form, results);
                input.focus();
              } }, '← Edit list');
              panel.body.replaceChildren(edit, review(panel, found, draft(panel.retailer)));
              edit.focus();
            }
          } catch (error) {
            if (panel.current()) results.replaceChildren(warn(error.message));
          } finally {
            find.disabled = false;
          }
        },
      },
      input,
      find,
    );
    const where = panel.retailer === CLEARANCE ? Object.values(SHOP_NAMES).join(' and ') : NAMES[panel.retailer];
    const intro = note(`One item per line. Searching ${where}.`);
    panel.body.replaceChildren(intro, form, results);
    input.focus();
  }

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
        return { tick: { checked: false }, node: el('li', { class: 'missed' }, el('b', {}, row.text), note(row.failed ? 'The search failed. Try again.' : row.unavailable ? 'No matches with stock and a current price.' : 'Nothing found.')) };
      }
      const entry = { quantity: row.options[0].quantity, option: () => row.options[select.selectedIndex] };
      const photo = el('span', { class: 'shot' });
      const meta = el('small');
      const count = el('b');
      entry.tick = el('input', { type: 'checkbox', checked: !row.staple, onchange: update, 'aria-label': `Include ${row.text}` });
      const select = el(
        'select',
        { 'aria-label': `Product for ${row.text}`, onchange: () => {
          entry.quantity = entry.option().quantity;
          draw();
          update();
        } },
        row.options.map((option) => el('option', {}, `${option.usual ? '★ ' : ''}${option.product.name}`)),
      );
      select.selectedIndex = 0;
      const step = (direction) => {
        const { product } = entry.option();
        entry.quantity = Number(Math.max(product.qtyMin, entry.quantity + direction * product.qtyStep).toFixed(3));
        draw();
        update();
      };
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
        setText(count, amount(product, entry.quantity));
      };
      entry.node = el(
        'li',
        {},
        entry.tick,
        photo,
        el('div', {}, el('span', { class: 'asked' }, row.text, row.staple ? ' · probably in your cupboard' : ''), select, meta),
        el('span', { class: 'step soft' }, el('button', { type: 'button', onclick: () => step(-1), 'aria-label': 'Less' }, '−'), count, el('button', { type: 'button', onclick: () => step(1), 'aria-label': 'More' }, '+')),
      );
      entry.draw = draw;
      return entry;
    });

    add.addEventListener('click', async () => {
      if (adding || add.disabled) return;
      adding = true;
      const { changes } = plan(chosen());
      setText(add, changes.length ? 'Adding to your trolley…' : 'Saving your list…');
      // Put unsearched lines first so misses cannot block the next batch.
      const left = [...remaining, ...missed];
      for (const field of panel.body.querySelectorAll('button, input, select, textarea')) field.disabled = true;
      const failed = await applyChanges(changes);
      for (const { product, quantity } of failed) left.push(product.perKg ? `${quantity}kg ${product.name}` : `${quantity} x ${product.name}`);
      const current = draft(panel.retailer);
      // A reopened list may have been edited while these writes were in flight.
      // Carry its older leftovers into the next result without changing its text.
      if (current === submitted) {
        const value = [...left, current.extra].filter(Boolean).join('\n');
        saveDraft(panel.retailer, value, value);
      } else if (left.length) {
        current.extra = [current.extra, ...left].filter(Boolean).join('\n');
        persist(panel.retailer);
      }
      if (panel.current()) dialog.close();
      const count = changes.length - failed.length;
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

  // ---------------------------------------------------------------- bundles

  function bundles() {
    const panel = open('Bundles');
    const list = el('div', {}, note('Checking today’s prices…'));
    const name = el('input', { type: 'text', placeholder: 'Taco night', maxLength: 60, 'aria-label': 'Name for the bundle' });
    const form = el(
      'form',
      {
        class: 'inline',
        onsubmit: async (event) => {
          event.preventDefault();
          try {
            draw(await call('saveBundle', panel.retailer, name.value));
            name.value = '';
          } catch (error) {
            toast(error.message);
          }
        },
      },
      name,
      el('button', { class: 'solid', type: 'submit', disabled: !trolley.contents(panel.retailer) }, 'Save current trolley'),
    );

    function row(bundle) {
      const add = el('button', { class: 'solid' }, 'Add to trolley');
      add.addEventListener('click', async () => {
        const needed = bundle.items.filter(({ product, quantity }) => trolley.quantity(product) < quantity);
        const available = needed.filter(({ product }) => product.inStock !== false);
        const soldOut = needed.filter(({ product }) => product.inStock === false);
        add.disabled = true;
        add.textContent = 'Adding…';
        try {
          // The trolley shows edits immediately. Group them while the store
          // confirms the quantities, even if some products were already held.
          const adding = applyChanges(available);
          trolley.groupBundle(panel.retailer, bundle);
          const failed = await adding;
          const names = (items) => items.map(({ product }) => product.name).join(', ');
          const problems = [];
          if (soldOut.length) problems.push(`Out of stock: ${names(soldOut)}.`);
          if (failed.length) problems.push(`Could not confirm the full quantity: ${names(failed)}.`);
          toast(problems.length ? problems.join(' ') : `${bundle.name} is in your trolley.`);
        } finally {
          add.disabled = false;
          add.textContent = 'Add to trolley';
        }
      });
      let sure = false;
      const remove = el('button', {
        class: 'plain',
        onclick: async () => {
          if (!sure) {
            sure = true;
            remove.textContent = 'Really delete?';
            return;
          }
          draw(await call('deleteBundle', panel.retailer, bundle.id));
        },
      }, 'Delete');
      return el(
        'li',
        {},
        el('div', {}, el('b', {}, bundle.name), el('small', {}, `${bundle.items.length} ${bundle.items.length === 1 ? 'item' : 'items'} · about ${dollars(bundle.totalCents)}`)),
        el('div', { class: 'faces' }, bundle.items.slice(0, 8).map(({ product, quantity }) => el('button', { class: 'face', title: `${product.name} (${amount(product, quantity)})`, 'aria-label': product.name, onclick: () => openDetail(product) }, picture(product.image, '', 38)))),
        el('div', { class: 'row' }, add, remove),
      );
    }

    function draw(all, problem) {
      if (!panel.current()) return;
      list.replaceChildren(
        problem ? warn(problem) : '',
        all.length ? el('ul', { class: 'cards' }, all.map(row)) : note('No bundles yet. Fill your trolley with the things that go together, then save it under a name.'),
      );
    }

    panel.body.replaceChildren(note('Groups of things you add together, in one click.'), form, list);
    Promise.all([call('bundles', panel.retailer), trolley.ensure(panel.retailer)]).then(
      ([{ bundles: all, problem }]) => draw(all, problem),
      (error) => list.replaceChildren(warn(error.message)),
    );
  }

  // ---------------------------------------------------------------- price watch

  function watches() {
    const panel = open('Price watch');
    const list = el('div', {}, note('Checking today’s prices…'));

    function draw(all, problem) {
      if (!panel.current()) return;
      const sorted = [...all].sort((a, b) => b.hit - a.hit);
      list.replaceChildren(
        problem ? warn(problem) : '',
        sorted.length
          ? el(
              'ul',
              { class: 'picks' },
              sorted.map(({ product, targetCents, hit }) =>
                el(
                  'li',
                  { class: hit ? 'hit' : '' },
                  peek(product),
                  el(
                    'div',
                    {},
                    el('b', { class: 'ell', title: product.name }, product.name),
                    el('small', {}, `${dollars(bestRateCents(product))} now${product.multibuy ? ` when you buy ${product.multibuy.qty}` : ''} · waiting for ${dollars(targetCents)}`),
                    hit ? el('em', {}, 'At your price') : product.stalePrice ? el('small', { class: 'warn' }, 'Not sold here at the moment') : '',
                  ),
                  hit ? el('button', { class: 'solid', onclick: () => addAtLeast(product, product.multibuy?.qty ?? product.qtyMin) }, 'Add') : '',
                  el('button', { class: 'plain', onclick: async () => draw(await call('removeWatch', panel.retailer, product.id)) }, 'Remove'),
                ),
              ),
            )
          : note('Nothing watched. Open any product and choose “Watch price”.'),
      );
    }

    panel.body.replaceChildren(note('GCC checks these every few hours while it is open, and sends a notification when one reaches your price.'), list);
    call('watches', panel.retailer).then(({ watches: all, problem }) => draw(all, problem), (error) => list.replaceChildren(warn(error.message)));
  }

  // ---------------------------------------------------------------- dietary needs

  async function diet() {
    const panel = open('Dietary needs');
    if (panel.retailer !== 'newworld') {
      panel.body.replaceChildren(note('This works at New World only, because it relies on the dietary tags New World puts on products.'));
      return;
    }
    const choices = await call('dietChoices');
    const boxes = choices.map((tag) => el('input', { type: 'checkbox', checked: state.settings.diet.includes(tag), value: tag }));
    const save = (tags) => async (event) => {
      event.preventDefault();
      try {
        await onDiet(tags());
        dialog.close();
      } catch (error) {
        toast(error.message);
      }
    };
    panel.body.replaceChildren(
      note('Search, aisles, specials and suggestions will only show products carrying every tag you tick.'),
      el(
        'form',
        { onsubmit: save(() => boxes.filter((box) => box.checked).map((box) => box.value)) },
        el('div', { class: 'tags' }, choices.map((tag, index) => el('label', {}, boxes[index], tag))),
        el('div', { class: 'row' }, el('button', { class: 'solid', type: 'submit' }, 'Save'), el('button', { class: 'plain', type: 'button', onclick: save(() => []) }, 'Clear all')),
      ),
      el('p', { class: 'warn' }, 'Tags come from New World and many suitable products, especially fresh food, have none. For allergies, always read the label.'),
    );
  }

  // ---------------------------------------------------------------- clearance filters

  function filters() {
    const panel = open('Filters');
    const now = state.settings.clearanceFilters ?? [];
    const shops = [['', 'Both shops'], ...Object.values(SHOP_NAMES).map((name) => [name, `${name} only`])];
    const choices = shops.map(([value, label]) => {
      const radio = el('input', { type: 'radio', name: 'shop', value, checked: value ? now.includes(value) : !shops.some(([name]) => now.includes(name)) });
      return { radio, node: el('label', {}, radio, label) };
    });
    const inDate = el('input', { type: 'checkbox', checked: now.includes(IN_DATE) });
    const save = async (tags) => {
      try {
        await onFilters(tags);
        dialog.close();
      } catch (error) {
        toast(error.message);
      }
    };
    panel.body.replaceChildren(
      note('Home, search, aisles and specials show only what passes these.'),
      el(
        'form',
        {
          onsubmit: (event) => {
            event.preventDefault();
            save([choices.find(({ radio }) => radio.checked)?.radio.value, inDate.checked && IN_DATE].filter(Boolean));
          },
        },
        el('h3', {}, 'Shop'),
        el('div', { class: 'tags' }, choices.map((choice) => choice.node)),
        el('h3', {}, 'Best-before dates'),
        el('div', { class: 'tags' }, el('label', {}, inDate, 'Hide what is past its date')),
        el('div', { class: 'row' }, el('button', { class: 'solid', type: 'submit' }, 'Save'), el('button', { class: 'plain', type: 'button', onclick: () => save([]) }, 'Clear all')),
      ),
      el('p', { class: 'note' }, `Only ${SHOP_NAMES.reducedtoclear} writes down its dates, so ${SHOP_NAMES.crackerjack} items always stay.`),
    );
  }

  const onTrolley = () => dialog.querySelector('.listReview')?.refresh();
  return { shoppingList, bundles, watches, compare, swaps, diet, filters, onTrolley };
}
