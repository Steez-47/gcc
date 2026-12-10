// What the whole trolley would cost at the other store. It fills in a few items
// at a time, and neither trolley is changed by looking.

import { priceGap, summarise } from '../core/compare.js';
import { metaFor } from './dialogs.js';
import { NAMES, RETAILERS, call, dollars, el, isOutage, picture } from './ui.js';

const AT_ONCE = 4;
const MOST = 60;

const several = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** `open` gives the panel to draw in. */
export function createCompare({ open, trolley, openDetail, storeNote }) {
  async function show() {
    const retailer = trolley.shopping();
    const other = RETAILERS.find((name) => name !== retailer);
    const [here, there] = [NAMES[retailer], NAMES[other]];
    const panel = open(`Compare with ${there}`);
    const all = trolley.lines(retailer);
    const ids = all.slice(0, MOST).map((line) => line.product.id);

    const headline = el('div', { class: 'swapTotal verdictLine' });
    const status = el('p', { class: 'swapStatus', role: 'status' });
    const progress = el('progress', { max: ids.length || 1, value: 0, 'aria-label': 'Items checked' });
    const list = el('div', { class: 'compareList' });
    panel.body.classList.add('swapping');
    panel.body.replaceChildren(
      el('header', { class: 'swapSummary' }, el('div', {}, headline, status), progress),
      ...[storeNote(retailer, show), storeNote(other, show)].filter(Boolean),
      list,
    );
    if (!ids.length) {
      progress.hidden = true;
      status.textContent = 'Your trolley is empty. Add something, then compare.';
      return;
    }

    const rows = [];
    const side = (name, product, cents, note) =>
      el(
        'div',
        { class: 'compareSide' },
        picture(product.image, '', 44),
        el('span', {}, el('small', {}, name), el('button', { class: 'nm', onclick: () => openDetail(product) }, product.name), el('small', {}, [metaFor(product), note].filter(Boolean).join(' · '))),
        el('b', {}, cents === null ? '' : dollars(cents)),
      );
    const times = (row) => (row.product.perKg ? `${Number(row.quantity.toFixed(2))} kg` : row.quantity > 1 ? `× ${row.quantity}` : '');

    const comparedCard = (row) => {
      const gap = priceGap(row.costCents, row.thereCents, here, there);
      return el(
        'article',
        { class: 'swapCard compared' },
        side(here, row.product, row.costCents, times(row)),
        side(there, row.match, row.thereCents, row.kind === 'barcode' ? 'Same barcode' : 'Same brand, size and name'),
        el('p', { class: `gap ${gap.cheaper ? '' : 'level'}`, 'data-retailer': gap.cheaper === there ? other : retailer }, gap.text),
      );
    };

    const missedCard = (row) => {
      const why = row.failed ? `Couldn’t check ${there}` : row.outOfStock ? `Out of stock at ${there}` : `No match at ${there}`;
      return el(
        'article',
        { class: 'swapCard missed' },
        el('p', { class: 'why' }, why),
        side(here, row.product, row.costCents, times(row)),
        row.closest && el('p', { class: 'closest' }, 'Closest, not counted: ', el('button', { class: 'link', onclick: () => openDetail(row.closest) }, `${row.closest.name}, ${dollars(row.closest.priceCents)}`)),
      );
    };

    const section = (title, cards) => (cards.length ? [el('h3', {}, title), ...cards] : []);

    function draw(finished) {
      const { compared, unmatched, hereCents, thereCents, leftOutCents } = summarise(rows);
      const gap = priceGap(hereCents, thereCents, here, there);
      headline.textContent = !finished ? 'Comparing…' : !compared.length ? 'Nothing to compare' : gap.cheaper ? `${gap.cheaper} is ${dollars(gap.cents)} cheaper` : 'Same price at both';
      const left = all.length - ids.length;
      status.textContent = !finished
        ? `Checked ${rows.length} of ${ids.length}`
        : [
            compared.length ? `For ${compared.length} of ${several(all.length, 'item', 'items')}: ${here} ${dollars(hereCents)}, ${there} ${dollars(thereCents)}.` : `None of your items could be matched at ${there}.`,
            unmatched.length ? `Not counted: ${several(unmatched.length, 'item', 'items')} (${dollars(leftOutCents)} at ${here}).` : '',
            left > 0 ? `Only the first ${MOST} items were checked.` : '',
          ]
            .filter(Boolean)
            .join(' ');
      progress.value = rows.length;
      progress.hidden = finished;
      list.replaceChildren(...section(`Not counted (${unmatched.length})`, unmatched.map(missedCard)), ...section(`Compared (${compared.length})`, compared.map(comparedCard)));
    }

    draw(false);
    for (let start = 0; start < ids.length; start += AT_ONCE) {
      const batch = ids.slice(start, start + AT_ONCE);
      try {
        rows.push(...(await call('compareTrolley', retailer, batch)).rows);
      } catch (error) {
        if (!panel.current()) return;
        // Nothing back at all means the other store is the trouble, not these items.
        if (!rows.length) {
          headline.textContent = 'Couldn’t compare';
          progress.hidden = true;
          status.textContent = isOutage(error.message) ? `${there} isn’t answering right now, so prices can’t be compared.` : `Could not check ${there}: ${error.message}`;
          list.replaceChildren(el('button', { class: 'solid retry', onclick: show }, 'Try again'));
          return;
        }
        rows.push(...all.slice(start, start + AT_ONCE).map((line) => ({ product: line.product, quantity: line.quantity, costCents: line.totalCents, match: null, closest: null, failed: error.message })));
      }
      if (!panel.current()) return;
      draw(false);
    }
    draw(true);
  }

  return show;
}
