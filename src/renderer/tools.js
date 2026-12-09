// The side panels for saving money and time: shopping list, bundles, price watch,
// cheaper swaps and dietary needs.

import { bestRateCents, totalCents } from '../core/pricing.js';
import { metaFor } from './dialogs.js';
import { openDialog } from './modal.js';
import { $, NAMES, amount, call, dollars, el, icon, picture, toast } from './ui.js';

export function createTools({ state, trolley, openDetail, onDiet }) {
  const dialog = $('#tools');
  const drafts = { woolworths: '', newworld: '' };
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
  const addAtLeast = (product, quantity) => trolley.set(product, Math.max(trolley.quantity(product), quantity));

  // ---------------------------------------------------------------- shopping list

  function shoppingList() {
    const panel = open('Shopping list');
    const results = el('div');
    const input = el('textarea', {
      rows: 8,
      value: drafts[panel.retailer],
      placeholder: '2 x milk 2L\nbread\n6 eggs\n500g beef mince\n\n…or paste a link to a recipe',
      'aria-label': 'Your list, one item per line, or a recipe link',
      oninput: () => (drafts[panel.retailer] = input.value),
    });
    const find = el('button', { class: 'solid', type: 'submit' }, 'Find items');
    const form = el(
      'form',
      {
        onsubmit: async (event) => {
          event.preventDefault();
          if (!input.value.trim()) return;
          find.disabled = true;
          results.replaceChildren(note('Looking through the store…'));
          try {
            const found = await call('matchList', panel.retailer, input.value);
            if (panel.current()) results.replaceChildren(review(panel, found));
          } catch (error) {
            results.replaceChildren(warn(error.message));
          }
          find.disabled = false;
        },
      },
      input,
      find,
    );
    panel.body.replaceChildren(note(`One item per line. Nothing is added until you say so. Searching ${NAMES[panel.retailer]}.`), form, results);
    input.focus();
  }

  function review(panel, { title, rows }) {
    const add = el('button', { class: 'solid wide' });
    const chosen = () => entries.filter((entry) => entry.tick.checked).map((entry) => ({ product: entry.option().product, quantity: entry.quantity }));
    const update = () => {
      const items = chosen();
      add.disabled = !items.length;
      add.textContent = items.length ? `Add ${items.length} ${items.length === 1 ? 'item' : 'items'} · about ${dollars(totalCents(items))}` : 'Nothing ticked';
    };

    const entries = rows.map((row) => {
      if (!row.options.length) {
        return { tick: { checked: false }, node: el('li', { class: 'missed' }, el('b', {}, row.text), note(row.failed ? 'The search failed. Try again.' : 'Nothing found.')) };
      }
      const entry = { quantity: row.options[0].quantity, option: () => row.options[select.selectedIndex] };
      const photo = el('span', { class: 'shot' });
      const meta = el('small');
      const count = el('b');
      entry.tick = el('input', { type: 'checkbox', checked: !row.staple, onchange: update, 'aria-label': `Include ${row.text}` });
      const select = el(
        'select',
        { 'aria-label': `Product for ${row.text}`, onchange: () => ((entry.quantity = entry.option().quantity), draw()) },
        row.options.map((option) => el('option', {}, `${option.usual ? '★ ' : ''}${option.product.name}`)),
      );
      const step = (direction) => {
        const { product } = entry.option();
        entry.quantity = Number(Math.max(product.qtyMin, entry.quantity + direction * product.qtyStep).toFixed(3));
        draw();
      };
      const draw = () => {
        const { product } = entry.option();
        photo.replaceChildren(peek(product));
        meta.textContent = [metaFor(product), product.multibuy && `${product.multibuy.qty} for ${dollars(product.multibuy.cents)}`, `${dollars(totalCents([{ product, quantity: entry.quantity }]))}`].filter(Boolean).join(' · ');
        count.textContent = amount(product, entry.quantity);
        update();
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

    add.addEventListener('click', () => {
      // The same product on two lines is added together.
      const wanted = new Map();
      for (const { product, quantity } of chosen()) wanted.set(product.id, { product, quantity: quantity + (wanted.get(product.id)?.quantity ?? 0) });
      for (const { product, quantity } of wanted.values()) addAtLeast(product, quantity);
      drafts[panel.retailer] = '';
      dialog.close();
      toast(`Added ${wanted.size} ${wanted.size === 1 ? 'item' : 'items'} to your trolley.`);
    });

    const node = el(
      'div',
      {},
      el('h3', {}, title ?? 'Check these are right'),
      title ? note('One pack of each to start with. Check the amounts against the recipe.') : note('★ marks things you have bought before.'),
      el('ul', { class: 'picks' }, entries.map((entry) => entry.node)),
      add,
    );
    for (const entry of entries) entry.draw?.();
    update();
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
        el('div', {}, el('b', {}, bundle.name), el('small', {}, `${bundle.items.length} ${bundle.items.length === 1 ? 'item' : 'items'} · ${dollars(bundle.totalCents)} today`)),
        el('div', { class: 'faces' }, bundle.items.slice(0, 8).map(({ product, quantity }) => el('button', { class: 'face', title: `${product.name} (${amount(product, quantity)})`, 'aria-label': product.name, onclick: () => openDetail(product) }, picture(product.image, '', 38)))),
        el(
          'div',
          { class: 'row' },
          el(
            'button',
            {
              class: 'solid',
              onclick: () => {
                const items = bundle.items.filter(({ product }) => product.inStock !== false);
                for (const { product, quantity } of items) addAtLeast(product, quantity);
                const missed = bundle.items.length - items.length;
                toast(`${bundle.name} is in your trolley${missed ? `, except ${missed} out of stock` : ''}.`);
              },
            },
            'Add to trolley',
          ),
          remove,
        ),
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
    call('bundles', panel.retailer).then(({ bundles: all, problem }) => draw(all, problem), (error) => list.replaceChildren(warn(error.message)));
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

  // ---------------------------------------------------------------- cheaper swaps

  function swaps() {
    const panel = open('Cheaper swaps');
    panel.body.replaceChildren(note('Comparing your trolley with the rest of each shelf…'));

    const card = ({ from, options }) => {
      const node = el(
        'li',
        {},
        el('div', { class: 'was' }, el('small', {}, 'You have'), el('b', {}, from.product.name), el('small', {}, `${amount(from.product, from.quantity)}${from.product.perKg ? ' · ' : ' × '}${metaFor(from.product)}`)),
        options.map((option) =>
          el(
            'div',
            { class: 'offer' },
            peek(option.product),
            el(
              'div',
              {},
              el('b', {}, option.product.name),
              el('small', {}, metaFor(option.product)),
              el('em', {}, `${option.percent}% less per ${option.product.unitPrice.per} · about ${dollars(option.savedCents)} saved`),
            ),
            el(
              'button',
              {
                class: 'solid',
                onclick: () => {
                  trolley.set(from.product, 0);
                  trolley.set(option.product, trolley.quantity(option.product) + option.quantity);
                  node.replaceChildren(el('p', { class: 'done' }, `Swapped for ${option.product.name}.`));
                },
              },
              `Swap · ${option.quantity === 1 && !option.product.perKg ? '' : `${amount(option.product, option.quantity)} for `}${dollars(option.costCents)}`,
            ),
          ),
        ),
      );
      return node;
    };

    call('swaps', panel.retailer).then(
      ({ swaps: found, checked, failed }) => {
        if (!panel.current()) return;
        const total = found.reduce((sum, swap) => sum + swap.options[0].savedCents, 0);
        panel.body.replaceChildren(
          found.length ? el('h3', {}, `Up to about ${dollars(total)} to save`) : el('h3', {}, 'No cheaper swaps found'),
          note(`Checked ${checked} ${checked === 1 ? 'item' : 'items'}. Suggestions compare price per unit, so check the product suits you before swapping.`),
          failed ? warn(`${failed} could not be checked.`) : '',
          el('ul', { class: 'swaps' }, found.map(card)),
        );
      },
      (error) => panel.current() && panel.body.replaceChildren(warn(error.message)),
    );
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

  return { shoppingList, bundles, watches, swaps, diet };
}
