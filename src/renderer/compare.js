// Compare one trolley with each other enabled store. Every store has its own
// progress and totals: the subsets they can actually supply may be different.

import { priceGap, pricedPack, summarise, unitGap } from '../core/compare.js';
import { comparisonStores } from '../core/shops.js';
import { flagFor, metaFor } from './dialogs.js';
import { NAMES, call, dollars, el, isOutage, picture, shopName } from './ui.js';

const AT_ONCE = 4;
const MOST = 60;

const side = (product, cents, note, openDetail, priced = product) =>
  el(
    'div',
    { class: 'compareSide' },
    picture(product.image, '', 44),
    el('span', {},
      el('small', {}, shopName(product)),
      el('button', { class: 'nm', onclick: () => openDetail(product) }, product.name),
      el('small', {}, [metaFor(priced), note].filter(Boolean).join(' · ')),
      product.shop && el('small', { class: product.pastDate ? 'warn' : '' }, flagFor(product)),
    ),
    el('b', {}, dollars(cents)),
  );
const times = (row) => row.product.perKg ? `${row.quantity} kg` : row.quantity > 1 ? `× ${row.quantity}` : '';

export function comparedCard(row, openDetail) {
  const there = shopName(row.match);
  const gap = priceGap(row.costCents, row.thereCents, shopName(row.product), there);
  return el(
    'article',
    { class: 'swapCard compared' },
    side(row.product, row.costCents, times(row), openDetail),
    side(row.match, row.thereCents, row.kind === 'barcode' ? 'Same barcode' : 'Matched by name and size', openDetail),
    el('p', { class: `gap ${gap.cheaper ? '' : 'level'}`, 'data-retailer': gap.cheaper === there ? row.match.retailer : row.product.retailer }, gap.text),
  );
}

export function createCompare({ open, trolley, openDetail, storeNote, state }) {
  function missedCard(row, there) {
    let why = `No match at ${there}`;
    if (row.sourceUnavailable) why = 'Original price or stock unavailable';
    else if (row.failed) why = `Couldn’t check ${there}`;
    else if (row.otherSize) why = 'Different pack size';
    else if (row.outOfStock) why = `Out of stock at ${there}`;
    else if (row.closest) why = `Price unavailable at ${there}`;
    const { product: alternative, packs, cost } = row.otherSize ?? {};
    const mine = alternative ? pricedPack(row.product, row.costCents, row.quantity) : row.product;
    const theirs = alternative && pricedPack(alternative, cost, packs);
    const gap = alternative && unitGap(mine, theirs, shopName(row.product), shopName(alternative));
    return el(
      'article',
      { class: 'swapCard missed' },
      el('p', { class: 'why' }, why),
      side(row.product, row.costCents, times(row), openDetail, mine),
      alternative && side(alternative, cost, packs === 1 ? 'One pack' : `${packs} packs`, openDetail, theirs),
      gap && el('p', { class: 'closest' }, gap.text),
    );
  }

  async function show() {
    const retailer = trolley.shopping();
    const here = NAMES[retailer];
    const stores = comparisonStores(retailer, state.settings);
    const panel = open(`Compare your ${here} trolley`);
    const all = trolley.lines(retailer);
    const ids = all.slice(0, MOST).map((line) => line.product.id);
    if (!ids.length) {
      panel.body.replaceChildren(el('p', { class: 'note' }, 'Your trolley is empty. Add something, then compare.'));
      return;
    }

    const tabs = el('nav', { class: 'compareStores', 'aria-label': 'Compare with' });
    const results = el('div');
    panel.body.classList.add('swapping');
    panel.body.replaceChildren(tabs, results);
    let selected;
    let picked = false;
    function select(view) {
      selected = view;
      for (const button of tabs.children) button.setAttribute('aria-pressed', String(button === view.button));
      results.replaceChildren(view.body);
    }

    function makeView(other) {
      const there = NAMES[other];
      const count = el('small', {}, 'Checking…');
      const button = el('button', { 'data-retailer': other, onclick: () => {
        picked = true;
        select(view);
      } }, there, count);
      tabs.append(button);
      const headline = el('div', { class: 'verdictLine' }, 'Comparing…');
      const status = el('p', { class: 'swapStatus', role: 'status' });
      const progress = el('progress', { max: ids.length, value: 0, 'aria-label': 'Items checked' });
      const warning = el('p', { class: 'warn', hidden: true });
      const list = el('div', { class: 'compareList' });
      const body = el('div', {},
        el('header', { class: 'swapSummary' }, el('div', {}, headline, status), progress),
        storeNote(retailer, show), storeNote(other, show), warning, list);
      const view = { other, there, button, count, headline, status, progress, warning, list, body, matches: 0 };
      return view;
    }

    async function check(view) {
      const { other, there, count, headline, status, progress, warning, list } = view;
      const rows = [];
      function draw(finished) {
        const { compared, unmatched, hereCents, thereCents, leftOutCents } = summarise(rows);
        const gap = priceGap(hereCents, thereCents, here, there);
        view.matches = compared.length;
        count.textContent = finished ? `${compared.length} of ${all.length} matched` : `${rows.length} of ${ids.length} checked`;
        headline.textContent = !finished ? 'Comparing…' : !compared.length ? 'No matching items' : gap.cheaper ? `${gap.cheaper} is ${dollars(gap.cents)} cheaper` : 'Same price at both';
        status.textContent = !finished ? `Checking ${there}…` : [
          compared.length ? `For ${compared.length} of ${all.length} items: ${here} ${dollars(hereCents)}, ${there} ${dollars(thereCents)}.` : `No items could be priced at ${there}.`,
          unmatched.length ? `Left out ${unmatched.length} (${dollars(leftOutCents)} at ${here}).` : '',
          all.length > MOST ? `Only the first ${MOST} items were checked.` : '',
        ].filter(Boolean).join(' ');
        progress.value = rows.length;
        progress.hidden = finished;
        list.replaceChildren(
          ...compared.map((row) => comparedCard(row, openDetail)),
          ...(unmatched.length ? [el('h3', {}, `Not counted (${unmatched.length})`), ...unmatched.map((row) => missedCard(row, there))] : []),
        );
        if (!picked && !selected.matches && (view.matches || selected.failed)) select(view);
      }

      view.failed = false;
      warning.hidden = true;
      draw(false);
      for (let start = 0; start < ids.length; start += AT_ONCE) {
        try {
          const result = await call('compareTrolley', retailer, ids.slice(start, start + AT_ONCE), other);
          if (!panel.current()) return;
          rows.push(...result.rows);
          if (result.notice) {
            warning.hidden = false;
            warning.textContent = result.notice;
          }
        } catch (error) {
          if (!panel.current()) return;
          if (!rows.length || isOutage(error.message)) {
            view.failed = true;
            count.textContent = rows.length ? 'Partly checked' : 'Unavailable';
            headline.textContent = `Couldn’t ${rows.length ? 'finish checking' : 'check'} ${there}`;
            status.textContent = isOutage(error.message) ? `${there} isn’t answering right now.` : error.message;
            progress.hidden = true;
            list.prepend(el('button', { class: 'solid retry', onclick: () => check(view) }, 'Try again'));
            if (!picked && selected === view) select(views.find((entry) => !entry.failed) ?? view);
            return;
          }
          rows.push(...all.slice(start, start + AT_ONCE).map((line) => ({ product: line.product, quantity: line.quantity, costCents: line.totalCents, failed: error.message })));
        }
        draw(start + AT_ONCE >= ids.length);
      }
    }

    const views = stores.map(makeView);
    tabs.hidden = views.length === 1;
    select(views[0]);
    await Promise.all(views.map(check));
  }
  return show;
}
