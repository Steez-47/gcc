// Aisle pages: a department, an aisle or the specials laid out as bays, one
// labelled row of products for each aisle or shelf, so like sits beside like.
//
// A bay is only asked of the store as it comes near the screen, a few at a time,
// and is as tall empty as it is full, so nothing moves while they fill in.

import { CLEARANCE } from '../core/shops.js';
import { badgeFor, createTiles, shelfArrows } from './tiles.js';
import { $, NAMES, call, el, icon, isOutage, storeDown } from './ui.js';

const SHOWN = 16; // products on a bay before "See all"
const MAX_PAGES = 3; // only look further when a filtered page came back empty
const AT_ONCE = 3; // bays asked of the store at the same time
const CHIPS_FROM = 3; // fewer bays than this need no directory

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const items = (total, capped) => `${total.toLocaleString()}${capped ? '+' : ''} ${total === 1 && !capped ? 'item' : 'items'}`;

const waitingRow = () => el('div', { class: 'bayWaiting', 'aria-label': 'Loading' }, Array.from({ length: 8 }, () => el('div', { class: 'skeleton' })));

export function createAisle({ state, trolley, openDetail, go, order, serverSort, emptyPage, bayNote, shopAt, onNotice }) {
  const root = $('#bays');
  const { tile } = createTiles({ trolley, openDetail });
  const queue = [];
  let run = 0; // changes whenever the page is rebuilt, so late answers are ignored
  let plan = null;
  let bays = [];
  let busy = 0;
  let foot = null;

  const seen = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting || !root.contains(entry.target)) continue;
        seen.unobserve(entry.target);
        queue.push(entry.target.bay);
      }
      pump();
    },
    { root: $('#main'), rootMargin: '600px 0px 900px 0px' },
  );

  function stop() {
    run++;
    seen.disconnect();
    queue.length = 0;
    busy = 0;
    // The measuring closure keeps the sign, and through its buttons every
    // product in the former aisle, alive until it is released.
    fitSign = () => {};
    bays = [];
    foot = null;
  }

  // ---------------------------------------------------------------- one bay

  function makeBay(spec) {
    const open = () => go(spec.open);
    const bay = { spec, state: 'waiting' };
    bay.count = el('span', { class: 'count' });
    bay.body = el('div', { class: 'bayBody' }, waitingRow());
    const arrows = shelfArrows(bay.body);
    bay.measure = arrows.measure;
    bay.open = open;
    bay.node = el(
      'section',
      { class: 'bay', 'aria-label': spec.title },
      el(
        'header',
        { class: 'bayHead' },
        el('h2', {}, el('button', { class: 'bayName', onclick: open, title: `See everything in ${spec.title}` }, spec.title)),
        bay.count,
        el('button', { class: 'seeAll', onclick: open, 'aria-label': `See all in ${spec.title}` }, 'See all', icon('right')),
        arrows.node,
      ),
      bay.body,
    );
    bay.node.bay = bay;
    bay.chip = el(
      'button',
      { class: 'chip', onclick: () => bay.node.scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' }) },
      spec.title,
    );
    return bay;
  }

  function draw(bay, { products, total, capped, partial, hasMore }) {
    if (!products.length && partial && hasMore) {
      bay.state = 'ready';
      bay.body.replaceChildren(el('p', { class: 'note' }, 'No matches on the first few pages. Choose See all to keep looking.'));
      return;
    }
    if (!products.length) {
      // An empty shelf (a dietary filter can do that) is left out, not shown bare.
      bay.state = 'empty';
      bay.node.hidden = true;
      bay.chip.hidden = true;
      fitSign();
      return;
    }
    bay.state = 'ready';
    const shown = order(products).slice(0, SHOWN);
    bay.count.textContent = items(total, capped);
    const more =
      total > shown.length &&
      el('button', { class: 'moreCard', onclick: bay.open, 'aria-label': `See all ${items(total, capped)} in ${bay.spec.title}` }, el('b', {}, `See all ${total.toLocaleString()}${capped ? '+' : ''}`), el('span', {}, bay.spec.title), icon('right'));
    const strip = el('div', { class: 'strip' }, shown.map((product) => tile(product, badgeFor(product), { meta: true })), more);
    bay.body.replaceChildren(strip);
    if (bay.left) strip.scrollLeft = bay.left;
    bay.measure();
  }

  function fail(bay, error) {
    bay.state = 'failed';
    bay.error = error.message;
    bay.body.replaceChildren(
      el(
        'div',
        { class: 'bayFail' },
        isOutage(error.message)
          ? el('p', { class: 'note' }, `${NAMES[state.retailer]} didn’t answer for ${bay.spec.title}.`)
          : el('p', { class: 'warn' }, `Could not load ${bay.spec.title}: ${error.message}`),
        el('button', { class: 'plain', onclick: () => ((bay.state = 'waiting'), bay.body.replaceChildren(waitingRow()), queue.push(bay), pump()) }, 'Try again'),
      ),
    );
  }

  // ---------------------------------------------------------------- asking the store

  function pump() {
    while (busy < AT_ONCE && queue.length) ask(queue.shift());
  }

  async function ask(bay) {
    const mine = run;
    busy++;
    bay.state = 'loading';
    try {
      const options = { ...bay.spec.query, anyDiet: state.anyDiet };
      if (serverSort()) options.sort = state.sort;
      for (let page = 1; page <= MAX_PAGES; page++) {
        const result = await call('list', state.retailer, { ...options, page });
        if (mine !== run) return;
        if (result.notice) onNotice(result.notice);
        if (result.products.length || !result.partial || !result.hasMore || page === MAX_PAGES) {
          draw(bay, result);
          break;
        }
      }
    } catch (error) {
      if (mine !== run) return;
      fail(bay, error);
    } finally {
      if (mine === run) {
        busy--;
        settle();
        pump();
      }
    }
  }

  /**
   * When the store is not answering, one message is kinder than the same one under
   * every shelf. This is only for when nothing has come back at all.
   */
  function unreachable() {
    if (busy > 0 || queue.length > 0 || bays.some((bay) => bay.state === 'ready' || bay.state === 'empty')) return false;
    const failed = bays.find((bay) => bay.state === 'failed');
    if (!failed) return false;
    const message = failed.error;
    stop();
    const retry = () => show(plan);
    root.replaceChildren(
      isOutage(message)
        ? storeDown({ retailer: state.retailer, message, retry, shopAt, other: state.retailer === CLEARANCE ? (state.settings.supermarket ?? 'newworld') : undefined })
        : el('div', { class: 'bayFoot' }, el('p', { class: 'warn' }, `Could not load this page: ${message}`), el('button', { class: 'solid', onclick: retry }, 'Try again')),
    );
    return true;
  }

  /** When every bay has come back empty there is nothing to look at, so say why. */
  function settle() {
    if (unreachable()) return;
    if (!bays.every((bay) => bay.state === 'empty')) return foot.replaceChildren(...bayNote());
    foot.replaceChildren(...(emptyPage() ?? [el('h2', {}, 'No products found'), el('p', { class: 'note' }, 'Try a different aisle.')]));
  }

  // ---------------------------------------------------------------- the page

  let fitSign = () => {};

  /**
   * The sign hung over the aisle: what is down it, and a way to walk straight there.
   * A long one shows two rows, so the first shelf is not pushed off the screen.
   */
  function sign(expanded) {
    // Empty bays drop off the sign, so it only counts what is left.
    const all = () => `Show all ${bays.filter((bay) => bay.state !== 'empty').length}`;
    const chips = el('div', { class: expanded ? 'chips' : 'chips tight' }, bays.map((bay) => bay.chip));
    const toggle = el(
      'button',
      {
        class: 'signToggle',
        hidden: !expanded,
        'aria-expanded': String(expanded),
        onclick: () => {
          const tight = chips.classList.toggle('tight');
          toggle.textContent = tight ? all() : 'Show fewer';
          toggle.setAttribute('aria-expanded', String(!tight));
        },
      },
      expanded ? 'Show fewer' : all(),
    );
    fitSign = () => {
      if (!chips.classList.contains('tight')) return;
      toggle.textContent = all();
      toggle.hidden = chips.scrollHeight <= chips.clientHeight + 2;
    };
    requestAnimationFrame(fitSign);
    return el('nav', { class: 'sign', 'aria-label': plan.label }, el('div', { class: 'signHead' }, el('b', {}, plan.label), toggle), chips);
  }

  function show(next, position) {
    stop();
    plan = next;
    bays = plan.bays.map(makeBay);
    if (position) bays.forEach((bay, i) => { bay.left = position.left[i]; });
    foot = el('div', { class: 'bayFoot' });
    root.hidden = false;
    root.replaceChildren(...(bays.length >= CHIPS_FROM ? [sign(Boolean(position?.expanded))] : []), ...bays.map((bay) => bay.node), foot);
    trolley.prune?.();
    for (const bay of bays) seen.observe(bay.node);
  }

  return {
    show,
    position() {
      return {
        expanded: root.querySelector('.signToggle')?.getAttribute('aria-expanded') === 'true',
        left: bays.map((bay) => bay.body.querySelector('.strip')?.scrollLeft ?? bay.left ?? 0),
      };
    },
    /** The order or the filter changed: ask for every bay again, keeping the place. */
    reload() {
      if (plan) show(plan);
    },
    /** The aisles have not arrived yet. */
    waiting() {
      stop();
      plan = null;
      root.hidden = false;
      root.replaceChildren(...Array.from({ length: 3 }, () => el('section', { class: 'bay' }, el('header', { class: 'bayHead' }, el('span', { class: 'skeleton bayTitleShape' })), el('div', { class: 'bayBody' }, waitingRow()))));
    },
    hide() {
      stop();
      plan = null;
      root.hidden = true;
      root.replaceChildren();
      trolley.prune?.();
    },
    measure() {
      fitSign();
      for (const bay of bays) if (bay.state === 'ready') bay.measure();
    },
  };
}
