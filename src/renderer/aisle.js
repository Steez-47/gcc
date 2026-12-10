// Aisle pages: a department, an aisle or the specials laid out as bays, one
// labelled row of products for each aisle or shelf, so like sits beside like.
//
// A bay is only asked of the store as it comes near the screen, a few at a time,
// and is as tall empty as it is full, so nothing moves while they fill in.

import { badgeFor, createTiles } from './tiles.js';
import { $, NAMES, call, el, icon, isOutage, storeDown } from './ui.js';

const SHOWN = 16; // products on a bay before "See all"
const AT_ONCE = 3; // bays asked of the store at the same time
const CHIPS_FROM = 3; // fewer bays than this need no directory

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const items = (total, capped) => `${total.toLocaleString()}${capped ? '+' : ''} ${total === 1 && !capped ? 'item' : 'items'}`;

const waitingRow = () => el('div', { class: 'bayWaiting', 'aria-label': 'Loading' }, Array.from({ length: 8 }, () => el('div', { class: 'skeleton' })));

export function createAisle({ state, trolley, openDetail, go, order, serverSort, diet, showEverything, emptySpecials, bayNote, shopAt }) {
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
        if (!entry.isIntersecting) continue;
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
  }

  // ---------------------------------------------------------------- one bay

  // Batch all arrow measurements into a single rAF (read all, then write all) to avoid layout thrash.
  const pendingMeasure = new Set();
  let measureFrame = 0;
  function flushMeasures() {
    measureFrame = 0;
    const list = [...pendingMeasure];
    pendingMeasure.clear();
    const results = list.map((bay) => !bay.strip || bay.strip.scrollWidth <= bay.strip.clientWidth + 4);
    for (let i = 0; i < list.length; i++) list[i].arrows.hidden = results[i];
  }
  const measure = (bay) => {
    pendingMeasure.add(bay);
    if (!measureFrame) measureFrame = requestAnimationFrame(flushMeasures);
  };

  function makeBay(spec) {
    const open = () => go(spec.open);
    const bay = { spec, state: 'waiting', strip: null };
    const slide = (direction) => bay.strip?.scrollBy({ left: direction * bay.strip.clientWidth * 0.85, behavior: calm() ? 'auto' : 'smooth' });
    bay.count = el('span', { class: 'count' });
    bay.arrows = el(
      'div',
      { class: 'arrows', hidden: true },
      el('button', { onclick: () => slide(-1), 'aria-label': 'Scroll back' }, icon('left')),
      el('button', { onclick: () => slide(1), 'aria-label': 'Scroll on' }, icon('right')),
    );
    bay.body = el('div', { class: 'bayBody' }, waitingRow());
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
        bay.arrows,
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

  function draw(bay, { products, total, capped }) {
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
    bay.strip = el('div', { class: 'strip' }, shown.map((product) => tile(product, badgeFor(product), { meta: true })), more);
    bay.body.replaceChildren(bay.strip);
    measure(bay);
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
      const options = { ...bay.spec.query, page: 1, anyDiet: state.anyDiet };
      if (serverSort()) options.sort = state.sort;
      const result = await call('list', state.retailer, options);
      if (mine !== run) return;
      draw(bay, result);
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
        ? storeDown({ retailer: state.retailer, message, retry, shopAt })
        : el('div', { class: 'bayFoot' }, el('p', { class: 'warn' }, `Could not load this page: ${message}`), el('button', { class: 'solid', onclick: retry }, 'Try again')),
    );
    return true;
  }

  /** When every bay has come back empty there is nothing to look at, so say why. */
  function settle() {
    if (unreachable()) return;
    if (!bays.every((bay) => bay.state === 'empty')) return foot.replaceChildren(...bayNote());
    const only = diet();
    if (only.length && !state.anyDiet) {
      foot.replaceChildren(
        el('h2', {}, `Nothing here is tagged ${only.join(', ')}`),
        el('p', { class: 'note' }, 'That does not mean nothing is suitable: much fresh food has no tags at all.'),
        el('button', { class: 'solid', onclick: showEverything }, 'Show everything'),
      );
    } else {
      foot.replaceChildren(...(emptySpecials() ?? [el('h2', {}, 'No products found'), el('p', { class: 'note' }, 'Try a different aisle.')]));
    }
  }

  // ---------------------------------------------------------------- the page

  let fitSign = () => {};

  /**
   * The sign hung over the aisle: what is down it, and a way to walk straight there.
   * A long one shows two rows, so the first shelf is not pushed off the screen.
   */
  function sign() {
    // Empty bays drop off the sign, so it only counts what is left.
    const all = () => `Show all ${bays.filter((bay) => bay.state !== 'empty').length}`;
    const chips = el('div', { class: 'chips tight' }, bays.map((bay) => bay.chip));
    const toggle = el(
      'button',
      {
        class: 'signToggle',
        hidden: true,
        'aria-expanded': 'false',
        onclick: () => {
          const tight = chips.classList.toggle('tight');
          toggle.textContent = tight ? all() : 'Show fewer';
          toggle.setAttribute('aria-expanded', String(!tight));
        },
      },
      all(),
    );
    fitSign = () => {
      if (!chips.classList.contains('tight')) return;
      toggle.textContent = all();
      toggle.hidden = chips.scrollHeight <= chips.clientHeight + 2;
    };
    requestAnimationFrame(fitSign);
    return el('nav', { class: 'sign', 'aria-label': plan.label }, el('div', { class: 'signHead' }, el('b', {}, plan.label), toggle), chips);
  }

  function show(next) {
    stop();
    plan = next;
    fitSign = () => {};
    bays = plan.bays.map(makeBay);
    foot = el('div', { class: 'bayFoot' });
    root.hidden = false;
    root.replaceChildren(...(bays.length >= CHIPS_FROM ? [sign()] : []), ...bays.map((bay) => bay.node), foot);
    for (const bay of bays) seen.observe(bay.node);
  }

  return {
    show,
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
      pendingMeasure.clear();
      if (measureFrame) {
        cancelAnimationFrame(measureFrame);
        measureFrame = 0;
      }
      plan = null;
      bays = [];
      root.hidden = true;
      root.replaceChildren();
      trolley.prune?.();
    },
    measure() {
      fitSign();
      for (const bay of bays) if (bay.state === 'ready') measure(bay);
    },
  };
}
