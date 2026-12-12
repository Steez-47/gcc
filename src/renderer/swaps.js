// The cheaper swaps panel: what you have above what you could have instead, with
// the prices in one column to compare. It fills in as each item is checked.

import { budgetPlan, planSwaps } from '../core/shop-plan.js';
import { hasEach, shownUnitPrice } from '../core/units.js';
import { amount, call, dollars, el, picture, price, toast } from './ui.js';

const AT_ONCE = 4;
const MOST = 60; // the most expensive lines are looked at, up to this many
const PER = { kg: 'per kg', '100g': 'per 100g', L: 'per litre', ea: 'each', '100 sheets': 'per sheet' };

const passed = new Set(); // swaps you said no to, remembered until GCC is closed

const round = (quantity) => Math.round(quantity * 1000) / 1000;
const trimmed = (value) => Number(value.toFixed(2));
const several = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** "200 g less", "6 more", or nothing when it comes to about the same. */
function difference(per, had, gets) {
  if (!had || !gets || Math.abs(gets - had) < had * 0.02) return '';
  const size = Math.abs(gets - had);
  const way = gets > had ? 'more' : 'less';
  if (per === 'ea') return `${trimmed(size)} ${gets > had ? 'more' : 'fewer'}`;
  if (per === '100 sheets') return `${size} sheets ${way}`;
  const [small, large] = per === 'L' ? ['ml', 'L'] : ['g', 'kg'];
  return `${size >= 1000 ? `${trimmed(size / 1000)} ${large}` : `${Math.round(size)} ${small}`} ${way}`;
}

/** How much of it, and what that costs per kg or litre. */
const detail = (product, quantity) => {
  const unit = shownUnitPrice(product);
  return [
    product.perKg || hasEach(product) ? `${amount(product, quantity)} loose` : quantity > 1 ? `${quantity} × ${product.size}` : product.size,
    unit && `${dollars(unit.cents)} / ${unit.per}`,
  ]
    .filter(Boolean)
    .join(' · ');
};

/** The headline on an option, then in a few words what you get for it. */
function offer(from, option) {
  const { kind, savedCents, percent } = option;
  const per = from.product.unitPrice.per;
  const change = difference(per, from.amount, option.amount);
  const shown = shownUnitPrice(from.product).per;
  const cheaper = `${percent}% cheaper ${PER[shown] ?? `per ${shown}`}`;
  if (kind === 'save') return { badge: `Save ${dollars(savedCents)}`, why: [change || (from.amount && 'Same amount'), cheaper] };
  if (kind === 'less') return { badge: `Pay ${dollars(savedCents)} less`, why: [change, cheaper] };
  return { badge: savedCents ? `Pay ${dollars(-savedCents)} more` : 'Same price', why: [change, cheaper] };
}

/** `open` gives the panel to draw in; `trolley` is changed when a swap is taken. */
export function createSwaps({ open, trolley, openDetail, state }) {
  async function show() {
    const panel = open('Cheaper swaps');
    panel.body.classList.add('swapping');

    const total = el('div', { class: 'swapTotal' });
    const status = el('p', { class: 'swapStatus', role: 'status' }, 'Getting today’s prices…');
    const progress = el('progress', { max: 1, 'aria-label': 'Items checked' });
    const all = el('button', { class: 'solid', hidden: true, onclick: () => swapAll() });
    const section = (title, note) => {
      const list = el('div', { class: 'swapList' });
      return { list, node: el('section', { hidden: true }, el('h3', {}, title), note && el('p', { class: 'note' }, note), list) };
    };
    const budget = el('details', { class: 'budgetPlan', hidden: true });
    const cheaper = section('Pay less');
    const bulk = section('Bigger packs', 'You pay more today, but less for each kg, litre or item.');
    const waiting = el('div', { class: 'swapCard waiting', 'aria-hidden': 'true' });
    const rest = el('div', { class: 'swapRest' });
    panel.body.replaceChildren(
      el('header', { class: 'swapSummary' }, el('div', {}, total, status), all, progress),
      budget,
      cheaper.node,
      bulk.node,
      waiting,
      rest,
    );

    const entries = []; // every line looked at: { line, found, error, done, card }
    let queue = [];
    let finished = false;
    let working = false; // while "Swap all" runs

    const keyOf = (entry) => `${panel.retailer}:${entry.line.product.id}`;
    const isOpen = (entry) => entry.found && !entry.done && !passed.has(keyOf(entry));
    // What "Swap all" would do: only swaps that get you about as much for less.
    const ready = () => planSwaps(entries.filter((entry) => isOpen(entry) && entry.found.options[0].kind === 'save')
      .map((entry) => ({ entry, choice: entry.found.options[0] })), trolley.lines(panel.retailer));

    function showBudget() {
      const limit = state.settings.budgetCents;
      const over = limit && trolley.total(panel.retailer) - limit;
      budget.hidden = !finished || !(over > 0);
      if (budget.hidden || working) return;
      const plan = budgetPlan(entries.filter(isOpen), over, trolley.lines(panel.retailer));
      if (!plan.length) {
        budget.hidden = true;
        return;
      }
      const saving = plan.reduce((sum, { choice }) => sum + choice.savedCents, 0);
      budget.replaceChildren(el('summary', {}, `Review ${several(plan.length, 'swap', 'swaps')} to meet your budget`));
      const apply = el('button', { class: 'solid', onclick: async () => {
        if (working || !trolley.settled(panel.retailer)) return;
        working = true;
        panel.body.inert = true;
        try {
          for (const { entry, choice } of plan) {
            if (!panel.current() || trolley.total(panel.retailer) <= limit) break;
            if (isOpen(entry)) await take(entry, choice);
          }
        } finally {
          working = false;
          panel.body.inert = false;
          summarise();
        }
      } }, `Apply ${several(plan.length, 'swap', 'swaps')}`);
      budget.append(
        ...plan.map(({ entry, choice }) => el('p', {}, `${entry.line.product.name} → ${choice.product.name} · ${detail(choice.product, choice.quantity)} · save ${dollars(choice.savedCents)}`)),
        el('p', { class: 'note' }, `Estimated total ${dollars(limit + over - saving)}. Multibuys and store prices can change the saving.`),
        apply,
      );
    }

    function summarise() {
      const plan = ready();
      const savings = plan.reduce((sum, { choice }) => sum + choice.savedCents, 0);
      const done = entries.filter((entry) => entry.done);
      const swapped = done.reduce((sum, entry) => sum + entry.done.savedCents, 0);
      const waitingOn = entries.filter(isOpen).length;
      const checked = entries.filter((entry) => entry.found !== undefined || entry.error).length;
      const failed = entries.filter((entry) => entry.error);

      if (savings) total.replaceChildren(el('span', {}, 'Save'), price(savings));
      else if (!finished) total.replaceChildren(el('b', {}, 'Looking for swaps…'));
      else if (done.length && !waitingOn) total.replaceChildren(el('b', {}, swapped > 0 ? `You saved ${dollars(swapped)}` : 'Swaps made'));
      else if (waitingOn) total.replaceChildren(el('b', {}, 'Worth a look'));
      else if (failed.length === entries.length && entries.length) total.replaceChildren(el('b', {}, 'Could not check'));
      else total.replaceChildren(el('b', {}, entries.length ? 'Good value already' : 'Nothing to check'));

      const count = plan.length;
      status.textContent = !finished
        ? `Checked ${checked} of ${several(queue.length, 'item', 'items')}`
        : savings
          ? `with ${several(count, 'swap that gets', 'swaps that get')} you about as much for less`
          : failed.length === entries.length && entries.length
            ? failed[0].error
            : !entries.length
              ? 'Your trolley is empty.'
              : waitingOn
                ? 'Nothing saves money outright, but see below.'
                : done.length
                  ? several(done.length, 'item swapped', 'items swapped')
                  : 'No cheaper like-for-like on the shelves right now.';
      progress.hidden = finished;
      progress.value = queue.length ? checked / queue.length : 0;
      all.hidden = !working && count < 2;
      all.disabled = working;
      if (!working) all.textContent = `Swap all ${count}`;
      for (const part of [cheaper, bulk]) part.node.hidden = !part.list.childElementCount;
      waiting.hidden = finished;
      footer(failed);
      showBudget();
    }

    /** Below the swaps: what was fine as it is, what was passed on, what failed. */
    function footer(failed) {
      const fine = finished ? entries.filter((entry) => entry.found === null) : [];
      const hidden = entries.filter((entry) => entry.found && !entry.done && passed.has(keyOf(entry)));
      const key = [finished, fine.length, hidden.length, failed.length].join();
      if (rest.dataset.key === key) return;
      rest.dataset.key = key;
      rest.replaceChildren(
        ...[
          fine.length &&
            el(
              'section',
              {},
              el('h3', {}, `Nothing cheaper for ${several(fine.length, 'item', 'items')}`),
              el(
                'div',
                { class: 'faces' },
                fine.map(({ line }) => el('button', { class: 'face', title: line.product.name, 'aria-label': line.product.name, onclick: () => openDetail(line.product) }, picture(line.product.image, '', 38))),
              ),
            ),
          hidden.length &&
            el(
              'p',
              { class: 'note' },
              `${several(hidden.length, 'swap', 'swaps')} you passed on. `,
              el(
                'button',
                {
                  class: 'link',
                  onclick: () => {
                    for (const entry of hidden) {
                      passed.delete(keyOf(entry));
                      place(entry);
                    }
                    summarise();
                  },
                },
                'Show again',
              ),
            ),
          finished &&
            failed.length > 0 &&
            el('div', { class: 'row' }, el('p', { class: 'warn' }, `${several(failed.length, 'item', 'items')} could not be checked.`), el('button', { class: 'plain', onclick: show }, 'Try again')),
          finished && entries.length > 0 && el('p', { class: 'note small' }, 'Matched from product names, so check each one suits you before swapping.'),
        ].filter(Boolean),
      );
    }

    // ---------------------------------------------------------------- one card

    function row(product, quantity, costCents, label) {
      return el(
        'div',
        { class: `swapRow ${label === 'Now' ? 'was' : 'now'}` },
        el('button', { class: 'thumb', onclick: () => openDetail(product), 'aria-label': `Details for ${product.name}` }, picture(product.image, '', 52)),
        el('div', {}, el('span', { class: 'kicker' }, label), el('b', { title: product.name }, product.name), el('small', {}, detail(product, quantity))),
        price(costCents),
      );
    }

    function option(entry, choice, label) {
      const { from } = entry.found;
      const { badge, why } = offer(from, choice);
      if (from.costCents - choice.costCents !== choice.savedCents) why.push('Includes changes to other trolley deals');
      const button = el('button', { class: 'solid', 'aria-label': `Swap ${from.product.name} for ${choice.product.name}`, onclick: () => take(entry, choice, button) }, 'Swap');
      return {
        row: row(choice.product, choice.quantity, choice.costCents, label),
        foot: el(
          'div',
          { class: 'swapFoot' },
          el('em', { 'data-kind': choice.kind }, badge),
          el('span', {}, why.filter(Boolean).join(' · ')),
          button,
        ),
        button,
      };
    }

    function draw(entry) {
      const { from, options } = entry.found;
      const [best, ...others] = options;
      const first = option(entry, best, 'Swap to');
      const more = el(
        'div',
        { class: 'swapMore', hidden: true },
        others.map((choice) => {
          const other = option(entry, choice, 'Or');
          return el('div', {}, other.row, other.foot);
        }),
      );
      const toggle =
        others.length > 0 &&
        el(
          'button',
          {
            class: 'link',
            'aria-expanded': 'false',
            onclick: () => {
              more.hidden = !more.hidden;
              toggle.setAttribute('aria-expanded', String(!more.hidden));
              toggle.textContent = more.hidden ? several(others.length, 'other option', 'other options') : 'Hide other options';
            },
          },
          several(others.length, 'other option', 'other options'),
        );
      const keep = el(
        'button',
        {
          class: 'link',
          'aria-label': `Keep ${from.product.name}`,
          onclick: () => {
            passed.add(keyOf(entry));
            const next = entry.card.nextElementSibling ?? entry.card.previousElementSibling;
            entry.card.remove();
            summarise();
            (next?.querySelector('.solid') ?? rest.querySelector('button'))?.focus();
          },
        },
        'Keep mine',
      );
      entry.button = first.button;
      entry.card.replaceChildren(
        row(from.product, from.quantity, from.costCents, 'Now'),
        first.row,
        first.foot,
        el('div', { class: 'swapLinks' }, toggle || el('span'), keep),
        more,
      );
    }

    /** Puts a line's card in the section its best swap belongs to. */
    function place(entry) {
      if (!entry.found || passed.has(keyOf(entry))) return;
      entry.card ??= el('article', { class: 'swapCard' });
      draw(entry);
      (entry.found.options[0].kind === 'more' ? bulk : cheaper).list.append(entry.card);
    }

    // ---------------------------------------------------------------- swapping

    /** Adds the new one first, so a store that refuses either step leaves you with what you had. */
    async function exchange(out, outQuantity, into, intoQuantity) {
      const had = trolley.quantity(into);
      const wanted = round(had + intoQuantity);
      if (!await trolley.set(into, wanted)) return false;
      if (trolley.quantity(into) < wanted) {
        if (trolley.quantity(into) > had) await trolley.set(into, had);
        return false;
      }
      const left = round(Math.max(0, trolley.quantity(out) - outQuantity));
      if (await trolley.set(out, left) && trolley.quantity(out) <= left) return true;
      await trolley.set(into, had);
      return false;
    }

    async function take(entry, choice, button) {
      const { from } = entry.found;
      // An earlier swap may have used up a promotion that this quote relied on.
      if (choice.kind !== 'more' && !planSwaps([{ entry, choice }], trolley.lines(panel.retailer)).length) {
        toast('This swap no longer saves money. Check swaps again for updated prices.');
        return;
      }
      const before = trolley.total(panel.retailer);
      for (const each of entry.card.querySelectorAll('.solid')) each.disabled = true;
      if (button) button.textContent = 'Swapping…';
      if (!(await exchange(from.product, from.quantity, choice.product, choice.quantity))) {
        draw(entry);
        return;
      }
      const savedCents = before - trolley.total(panel.retailer);
      entry.done = { ...choice, savedCents };
      const undo = el(
        'button',
        {
          class: 'plain',
          'aria-label': `Undo swapping ${from.product.name}`,
          onclick: async () => {
            undo.disabled = true;
            if (!(await exchange(choice.product, choice.quantity, from.product, from.quantity))) {
              undo.disabled = false;
              return;
            }
            entry.done = null;
            draw(entry);
            summarise();
            entry.button.focus();
          },
        },
        'Undo',
      );
      entry.card.replaceChildren(
        el(
          'div',
          { class: 'swapped' },
          el('span', { class: 'tick', 'aria-hidden': 'true' }, '✓'),
          el(
            'div',
            {},
            el('b', {}, choice.product.name),
            el('small', {}, savedCents > 0 ? `In your trolley, ${dollars(savedCents)} less` : savedCents < 0 ? `In your trolley, ${dollars(-savedCents)} more` : 'In your trolley, same price'),
          ),
          undo,
        ),
      );
      summarise();
      if (!working) undo.focus();
    }

    async function swapAll() {
      if (working || !trolley.settled(panel.retailer)) return;
      const list = ready();
      working = true;
      panel.body.inert = true;
      for (const [index, { entry, choice }] of list.entries()) {
        all.textContent = `Swapping ${index + 1} of ${list.length}…`;
        all.disabled = true;
        // It may have been swapped or passed on while the ones before it went through.
        if (isOpen(entry)) await take(entry, choice);
      }
      working = false;
      panel.body.inert = false;
      summarise();
    }

    // ---------------------------------------------------------------- looking

    let view;
    try {
      // Offline, the last prices seen are better than nothing.
      view = await call('refreshPrices', panel.retailer).catch(() => call('trolley', panel.retailer));
    } catch (error) {
      if (!panel.current()) return;
      finished = true;
      total.replaceChildren(el('b', {}, 'Could not check'));
      status.textContent = error.message;
      progress.hidden = waiting.hidden = true;
      return;
    }
    if (!panel.current()) return;
    if (trolley.settled(panel.retailer)) trolley.show(view);
    queue = [...view.lines].sort((a, b) => b.totalCents - a.totalCents).slice(0, MOST);
    if (panel.current()) summarise();

    let next = 0;
    const worker = async () => {
      while (next < queue.length && panel.current()) {
        const entry = { line: queue[next++] };
        try {
          const { swaps } = await call('swaps', panel.retailer, [entry.line.product.id]);
          entry.found = swaps[0] ?? null;
        } catch (error) {
          entry.error = error.message;
        }
        if (!panel.current()) return;
        entries.push(entry);
        place(entry);
        summarise();
      }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, worker));
    if (!panel.current()) return;
    finished = true;
    summarise();
  }

  return show;
}
