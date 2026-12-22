// The home page: what you probably need, what is worth grabbing, the basics, then
// a feed of shelves that carries on as you scroll.
//
// Sections fill in as their data arrives and are only redrawn if it changed, and
// the feed only ever adds to the end, so the page stays still while you use it.

import { departmentsOf } from '../core/bays.js';
import { CARDS, hasCard } from '../core/cards.js';
import { dealText, percentOff as off, savingCents as saving, totalCents } from '../core/pricing.js';
import { CLEARANCE, SHOP_NAMES } from '../core/shops.js';
import { metaFor } from './dialogs.js';
import { watchRows } from './shelves.js';
import { createTiles, shelfArrows } from './tiles.js';
import { $, NAMES, aisleIcon, amount, call, departmentIcon, dollars, el, icon, isOutage, keepIn, picture, price, setText, storeDown, toast } from './ui.js';

const SPREAD_FROM = 5; // one featured offer and a row of at least four others
const CHIPS_UP_TO = 3; // a short usual shop has room to say what is in it
const PART_NAMES = { homeDeals: 'deals', homePersonal: 'personal', homePairs: 'pairs', homeEssentials: 'essentials', homeFresh: 'fresh' };

/** "$6.29", "2 × $4.71" or "1.5 kg · $3.89/kg". */
const usualPrice = (product, quantity) =>
  product.perKg ? `${amount(product, quantity)} · ${dollars(product.priceCents)}/kg` : `${quantity > 1 ? `${quantity} × ` : ''}${dollars(product.priceCents)}`;

const cardName = (product) => (product.retailer === 'newworld' ? 'Clubcard' : 'your Rewards card');
/** Fast structural fingerprint without JSON.stringify replacer overhead. */
function signature(value) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value);
  if (Array.isArray(value)) {
    let out = '[';
    for (let i = 0; i < value.length; i++) {
      if (i) out += ',';
      out += signature(value[i]);
    }
    return out + ']';
  }
  if ('id' in value && 'priceCents' in value) {
    return `${value.id}:${value.priceCents}:${value.wasCents ?? ''}:${value.inStock ?? ''}:${value.memberOnly ? 1 : 0}:${value.multibuy ? `${value.multibuy.qty}/${value.multibuy.cents}` : ''}`;
  }
  if ('product' in value) {
    return `${signature(value.product)}|${value.quantity ?? ''}|${value.due ?? ''}|${value.targetCents ?? ''}|${value.hit ?? ''}`;
  }
  if ('upTo' in value && 'name' in value) return `${value.name}:${value.upTo}:${value.deals ?? ''}`;
  return JSON.stringify(value);
}

const greeting = (hour = new Date().getHours()) => (hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening');
const days = (count) => (count === 0 ? 'today' : count === 1 ? 'yesterday' : `${count} days ago`);
const dueText = ({ due, every, since }) => {
  if (due >= 1.05) return 'Due now';
  if (due >= 0.95) return 'Due today';
  return every - since <= 1 ? 'Due tomorrow' : `Due in ${every - since} days`;
};

export function createHome({ state, trolley, rewards, openDetail, go, openList, openWatches, shopAt, reload }) {
  const root = $('#home');
  const memory = new Map(); // one recent Home per retailer
  let ticket = 0;
  let page = null;
  let timer = null;
  // Asks for more of the feed while its end is near the bottom of the view.
  const nearEnd = new IntersectionObserver(([entry]) => entry.isIntersecting && loadFeed(), { root: $('#main'), rootMargin: '0px 0px 900px 0px' });

  const clearance = () => state.retailer === CLEARANCE;
  const diet = () => (state.retailer === 'newworld' ? (state.settings.diet ?? []) : clearance() ? (state.settings.clearanceFilters ?? []) : []);
  const card = () => hasCard(state.settings, state.retailer);
  const session = () => trolley.account(state.retailer)?.session;
  const key = () => `${state.retailer}:${state.settings.stores[state.retailer]}:${diet()}:${card()}:${session()}`;
  const visible = () => !root.hidden;
  const memo = () => {
    const { retailer } = state;
    const context = key();
    let entry = memory.get(retailer);
    if (entry?.context !== context) {
      clearTimeout(entry?.expiry);
      const skipped = entry && entry.session === session() ? entry.skipped : new Set();
      entry = { context, session: session(), skipped, parts: {} };
      memory.set(retailer, entry);
    }
    return entry;
  };

  // ---------------------------------------------------------------- pieces

  const { tile, open, face, fill, trim } = createTiles({ trolley, openDetail });
  const feedProducts = new WeakMap();
  const feedRows = watchRows(root, {
    root: $('#main'), itemSelector: '.tile', lastButton: '.title', variableHeight: true,
    mount: (node) => fill(node, feedProducts.get(node)),
    unmount: trim,
    prune: trolley.prune,
  });

  /** A titled section with arrows when its contents scroll sideways. */
  function band(id, title, note) {
    const heading = el('h2', {}, title);
    const aside = el('span', { class: 'note' }, note ?? '');
    const body = el('div', { class: 'bandBody' });
    const { node: arrows, measure } = shelfArrows(body);
    const node = el('section', { class: `band ${id}`, hidden: true }, el('header', {}, heading, aside, arrows), body);
    return {
      node,
      body,
      measure,
      title: (text) => setText(heading, text),
      note: (text) => setText(aside, text),
      /** Redraws only when `data` differs from what is on screen. */
      fill(data, build) {
        const next = signature(data);
        node.hidden = false;
        if (node.dataset.shown === next) return;
        node.dataset.shown = next;
        const replacing = Boolean(body.firstChild);
        body.replaceChildren(build(arrows));
        if (replacing) trolley.prune?.();
        measure();
      },
      loading(shape) {
        node.hidden = false;
        delete node.dataset.shown;
        body.replaceChildren(el('div', { class: `skeleton ${shape}` }));
      },
      hide() {
        node.hidden = true;
      },
    };
  }

  // ---- the greeting and the one-tap usual shop

  function usualCard(personal) {
    const { skipped } = memo();
    const have = (product) => trolley.quantity(product) > 0;
    const entries = personal.usualShop;
    if (!entries.length) return null;
    const title = el('b', {}, clearance() ? 'Add again' : 'Your usual shop');
    const detail = el('p');
    const add = el('button', { class: 'light' });
    const chips = entries.length <= CHIPS_UP_TO;
    const faces = entries.map(({ product, quantity }) => {
      const face = el(
        'button',
        {
          class: chips ? 'face named' : 'face',
          title: `${product.name} (${amount(product, quantity)}). Click to leave it out.`,
          'aria-label': product.name,
          onclick: () => {
            if (!skipped.delete(product.id)) skipped.add(product.id);
            update();
          },
        },
        picture(product.image, '', 40),
        chips && el('span', { class: 'words' }, el('b', { class: 'ell' }, product.name), el('small', {}, usualPrice(product, quantity))),
      );
      return { face, product };
    });
    const wanted = () => entries.filter(({ product }) => !skipped.has(product.id) && !have(product) && product.inStock !== false);
    function update() {
      for (const { face, product } of faces) {
        face.classList.toggle('out', skipped.has(product.id));
        face.classList.toggle('in', have(product));
        face.setAttribute('aria-pressed', String(!skipped.has(product.id)));
      }
      const list = wanted();
      const total = totalCents(list);
      const there = entries.filter(({ product }) => have(product)).length;
      const how = `Click ${chips ? 'one' : 'a photo'} to leave it out.`;
      setText(detail, there ? `${there} already in your trolley. ${how}` : `${clearance() ? 'From your trolley before' : 'What you buy most'}. ${how}`);
      setText(add, list.length ? `Add ${list.length} ${list.length === 1 ? 'item' : 'items'} · ${dollars(total)}` : there ? 'All in your trolley' : 'Nothing selected');
      add.disabled = !list.length;
    }
    add.addEventListener('click', () => {
      for (const { product, quantity } of wanted()) trolley.set(product, quantity);
    });
    const node = el('div', { class: 'usual' }, title, detail, el('div', { class: 'faces' }, faces.map((entry) => entry.face)), add);
    node.update = update;
    update();
    return node;
  }

  // ---- running low: a dial for how far through the usual gap you are

  function dial(entry) {
    const { product } = entry;
    const ring = el('div', { class: `ring ${entry.due >= 1 ? 'late' : ''}` }, open(product, picture(product.image, '', 84)));
    ring.style.setProperty('--turn', `${Math.min(entry.due, 1)}turn`);
    return el(
      'article',
      { class: `dial ${entry.due >= 1 ? 'late' : ''}` },
      el('div', { class: 'dialTop' }, ring, trolley.control(product)),
      el('b', { class: 'ell', title: product.name }, product.name),
      el('span', {}, dueText(entry)),
      el('small', {}, `Every ${entry.every} days · last ${days(entry.since)}`),
    );
  }

  // ---- deals: one headline, four runners-up, then a strip

  const cost = (product) =>
    trolley.priced(product, el('div', { class: 'cost' }), (shown) => [
      price(shown.priceCents, shown.perKg ? '/kg' : shown.multibuy ? ' each' : ''),
      shown.wasCents && el('s', {}, dollars(shown.wasCents)),
    ]);

  function headline(product) {
    const deal = product.multibuy;
    const card = product.memberOnly ? ` with ${cardName(product)}` : '';
    return el(
      'article',
      { class: 'headline' },
      el('div', { class: 'shot' }, open(product, picture(product.image))),
      el(
        'div',
        { class: 'words' },
        deal
          ? el('strong', { class: 'deal' }, String(deal.qty), el('small', {}, 'for'), ` ${dollars(deal.cents).replace(/\.00$/, '')}`)
          : el('strong', {}, `${off(product)}%`, el('small', {}, 'off')),
        el('button', { class: 'title', onclick: () => openDetail(product) }, product.name),
        el('p', {}, metaFor(product)),
        cost(product),
        el('p', { class: 'keep' }, `Save ${dollars(saving(product))}${deal ? ` on ${deal.qty}` : ''}${card}`),
        trolley.control(product),
      ),
    );
  }

  const spread = (top, arrows) =>
    el(
      'div',
      { class: 'spread' },
      headline(top[0]),
      el('div', { class: 'more' }, el('h3', {}, 'More specials'), arrows),
      el('div', { class: 'strip' }, top.slice(1).map((product) => tile(product))),
    );

  /** One of only a few specials: a card that holds its own without the rest. */
  function dealCard(product) {
    const deal = product.multibuy;
    const card = product.memberOnly ? ` with ${cardName(product)}` : '';
    return el(
      'article',
      { class: 'dealCard' },
      el('div', { class: 'shot' }, open(product, picture(product.image, '', 150))),
      el(
        'div',
        { class: 'words' },
        el('strong', {}, deal ? dealText(deal).replace(/\.00$/, '') : `${off(product)}% off`),
        el('button', { class: 'title ell', title: product.name, onclick: () => openDetail(product) }, product.name),
        el('p', { class: 'ell' }, metaFor(product)),
        cost(product),
        el('p', { class: 'keep' }, `Save ${dollars(saving(product))}${deal ? ` on ${deal.qty}` : ''}${card}`),
      ),
      trolley.control(product),
    );
  }

  function pairCard({ because, product }) {
    return el('article', { class: 'pairing' }, el('p', { class: 'because', title: because }, 'Goes with ', el('b', {}, because)), tile(product));
  }

  function aisleTile(entry, index) {
    const department = state.categories[state.retailer]?.find((candidate) => candidate.name === entry.name);
    return el(
      'button',
      {
        class: `aisleTile hue${index % 4}`,
        onclick: () => (department ? go({ kind: 'aisle', department: department.value }) : go({ kind: 'search', query: entry.name })),
      },
      el('span', { class: 'words' }, department ? departmentIcon(department) : aisleIcon(entry.name), el('b', {}, entry.name), el('small', {}, `Up to ${entry.upTo}% off`)),
      picture(entry.image, '', 82),
    );
  }

  // ---- the feed: one shelf or collection after another

  function seeAll(group) {
    if (group.kind === 'collection') return go({ kind: 'specials' });
    go({ kind: 'aisle', department: group.department, aisle: group.aisle, shelf: group.shelf });
  }

  function feedBand(group, index) {
    const collection = group.kind === 'collection';
    // The aisle is worth naming too: "Indian" alone does not say much.
    const where = group.aisleName === group.from || !group.shelf ? group.from : `${group.from} · ${group.aisleName}`;
    const note = collection ? group.note : group.familiar ? 'You’ve bought from this shelf' : where;
    const section = band(collection ? `fed collection hue${index % 4}` : 'fed', group.title, note);
    const all = el('button', { class: 'seeAll', onclick: () => seeAll(group), 'aria-label': `See all: ${collection ? 'specials' : group.title}` }, collection ? 'All specials' : 'See all', icon('right'));
    if (group.all !== false) section.node.querySelector('header .note').after(all);
    // Most sections are one row; every third is two, to break up the page.
    const deep = !collection && index % 3 === 2 && group.products.length >= 8;
    section.strip = el('div', { class: `strip ${deep ? 'pantry' : ''}` }, group.products.map((product) => {
      const node = face(product);
      feedProducts.set(node, product);
      return node;
    }));
    section.node.hidden = false;
    section.body.append(section.strip);
    section.group = group;
    return section;
  }

  function addShelf(group, saved) {
    const section = feedBand(group, page.fed.length);
    page.fed.push(section);
    if (saved?.height) section.strip.style.height = `${saved.height}px`;
    page.feed.append(section.node);
    feedRows.observe(section.strip, !saved?.height);
    if (saved?.left) section.strip.scrollLeft = saved.left;
    section.measure();
  }

  function finishPage(next) {
    page.cursor = next;
    page.feeding = false;
    page.tail.replaceChildren(next === null ? el('p', { class: 'note' }, 'That’s every shelf. Use the aisles or search to find anything else.') : '');
    // Watching again reports straight away if the end is still in reach.
    nearEnd.unobserve(page.tail);
    if (next !== null) nearEnd.observe(page.tail);
  }

  function snapshot() {
    // A short-lived Back entry may keep the data, never the old DOM. Put a
    // ceiling on it even for a shopper who has traversed an entire store.
    if (!page || page.down || page.fed.length > 80) return null;
    const main = $('#main').getBoundingClientRect();
    const index = page.fed.findIndex(({ node }) => node.getBoundingClientRect().bottom > main.top);
    const offset = index >= 0 ? page.fed[index].node.getBoundingClientRect().top - main.top : null;
    return {
      started: page.started,
      cursor: page.cursor,
      anchor: offset !== null && offset < main.height ? { index, offset } : null,
      rows: page.fed.map(({ group, strip }) => ({ group, height: strip.getBoundingClientRect().height, left: strip.scrollLeft })),
    };
  }

  const waiting = () => el('div', { class: 'feedWaiting', 'aria-label': 'Loading more' }, Array.from({ length: 6 }, () => el('div', { class: 'skeleton' })));

  async function loadFeed() {
    const current = page;
    if (!current || !visible() || current.feeding || current.down || current.cursor === null) return;
    current.feeding = true;
    const mine = ticket;
    const run = current.feedRun;
    const overtaken = () => mine !== ticket || run !== current.feedRun;
    current.tail.replaceChildren(waiting());
    try {
      const { groups, next } = await call('homeFeed', state.retailer, current.cursor);
      if (overtaken()) return;
      for (const group of groups) addShelf(group);
      finishPage(next);
    } catch (error) {
      if (overtaken()) return;
      // Stays marked as busy so that only the button tries again.
      if (current.down) return current.tail.replaceChildren();
      current.tail.replaceChildren(
        el('p', { class: 'warn' }, `More shelves could not be loaded: ${error.message}`),
        el('button', { class: 'solid', onclick: () => ((current.feeding = false), loadFeed()) }, 'Try again'),
      );
    }
  }

  /** Deals the feed again from the top, if the reader has not got down to it. */
  function restartFeed() {
    const main = $('#main');
    if (page.down || (main.scrollTop > 50 && page.feed.getBoundingClientRect().top < main.getBoundingClientRect().bottom)) return;
    page.feedRun++;
    Object.assign(page, { fed: [], cursor: 0, feeding: false });
    feedRows.reset();
    page.feed.replaceChildren();
    trolley.prune?.();
    loadFeed();
  }

  // ---------------------------------------------------------------- page

  function build() {
    const hello = el('h1');
    const sub = el('p', { class: 'lead' });
    const cardNote = el('p', { class: 'note cardNote', hidden: true });
    const perks = el('button', { class: 'perk', hidden: true, onclick: () => rewards.open() });
    const slot = el('div', { class: 'usualSlot', hidden: true });
    const aisles = el('nav', { class: 'shopAisles', 'aria-label': 'Shop by aisle', hidden: true });
    const list = el('button', { class: 'fromList', onclick: openList }, icon('list'), 'Add from a list or recipe');
    const highlights = el('div', { class: 'highlights', hidden: true });
    const bands = {
      watched: band('watched', 'At your price', 'Things you asked GCC to watch'),
      low: band('low', 'Running low?', 'Based on how often you buy these'),
      deals: band('deals', 'Biggest price drops'),
      fresh: band('fresh', `Just in at ${SHOP_NAMES.reducedtoclear}`, 'The latest to arrive'),
      yours: band('yours', 'You buy these, and they’re cheaper'),
      pairs: band('pairs', 'Goes with your trolley'),
      essentials: band('essentials', 'Everyday essentials'),
      again: band('again', 'Buy again'),
      picks: band('picks', 'Picked for you', 'Things you’ve had in your trolley'),
      aisles: band('aisles', 'Deals by aisle'),
    };
    bands.deals.node.querySelector('header').append(el('button', { class: 'seeAll', onclick: () => go({ kind: 'specials' }) }, 'All specials', icon('right')));
    const problems = el('div', { class: 'problems' });
    const feed = el('div', { class: 'feed' });
    const tail = el('div', { class: 'feedTail' });
    nearEnd.disconnect();
    root.replaceChildren(
      el('section', { class: 'welcomeBand' }, el('div', { class: 'greet' }, hello, sub, cardNote, perks, highlights), list, slot),
      bands.watched.node,
      bands.low.node,
      bands.deals.node,
      bands.fresh.node,
      bands.yours.node,
      bands.pairs.node,
      bands.essentials.node,
      bands.again.node,
      bands.picks.node,
      bands.aisles.node,
      problems,
      aisles,
      feed,
      tail,
    );
    return { hello, sub, cardNote, perks, highlights, found: {}, slot, aisles, bands, problems, feed, tail, fed: [], cursor: 0, feeding: false, feedRun: 0, pairs: new Map(), pairRow: el('div', { class: 'strip' }) };
  }

  /** What is worth a look today, as one line each that jumps to the section. */
  function highlight(key, entry) {
    page.found[key] = entry;
    const rows = ['low', 'yours', 'watched'].map((name) => [name, page.found[name]]).filter(([, found]) => found);
    page.highlights.hidden = !rows.length;
    page.highlights.replaceChildren(
      ...rows.map(([name, found]) =>
        el(
          'button',
          { class: `highlight ${name}`, onclick: () => page.bands[name].node.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }) },
          el('span', { class: 'mark' }, icon(found.glyph)),
          el('span', { class: 'words' }, el('b', {}, found.title), el('small', { class: 'ell' }, found.detail)),
          icon('right'),
        ),
      ),
    );
  }

  const several = (count, one, many) => `${count} ${count === 1 ? one : many}`;
  const names = (products) => products.slice(0, 3).map((product) => product.name).join(', ');

  /** One button per department, so the way into the shelves is on the first page. */
  function showAisles() {
    const tree = departmentsOf(state.categories[state.retailer]);
    const { aisles } = page;
    aisles.hidden = !tree.length;
    if (!tree.length) return;
    const shown = tree.map((department) => department.value).join();
    if (aisles.dataset.shown === shown) return;
    aisles.dataset.shown = shown;
    aisles.replaceChildren(
      el('h2', {}, 'Shop by aisle'),
      el('div', { class: 'pills' }, tree.map((department) => el('button', { onclick: () => go({ kind: 'aisle', department: department.value }) }, departmentIcon(department), department.name))),
    );
  }

  function greet() {
    const name = trolley.account(state.retailer)?.name;
    setText(page.hello, name ? `${greeting()}, ${name.split(' ')[0]}` : greeting());
    const { deals } = memo().parts;
    const total = deals?.total;
    // On Clearance, picking one shop is a filter, and is said by naming it.
    const picked = clearance() ? diet().find((tag) => Object.values(SHOP_NAMES).includes(tag)) : undefined;
    const rest = diet().filter((tag) => tag !== picked);
    const only = rest.length ? ` · ${rest.join(', ')} only` : '';
    // Without a card the count is only what turned up, so there is no honest number to give.
    const noCard = card() ? '' : ` · no ${CARDS[state.retailer].name} needed`;
    const capped = Boolean(deals?.capped);
    const here = clearance() ? (picked ?? Object.values(SHOP_NAMES).join(' and ')) : NAMES[state.retailer];
    const counted = `${total?.toLocaleString()}${capped ? '+' : ''} ${total === 1 && !capped ? 'special' : 'specials'}`;
    const specials = total && card() ? `${counted} ${clearance() ? `at ${SHOP_NAMES.crackerjack}` : `at ${here}`} this week` : `Shopping at ${here}`;
    setText(page.sub, `${specials}${only}${noCard}`);
    const summary = rewards.summary(state.retailer);
    page.perks.hidden = !summary;
    if (summary && page.perks.dataset.shown !== summary) {
      page.perks.dataset.shown = summary;
      page.perks.replaceChildren(icon('gift'), summary);
    }
  }

  function showDeals(deals) {
    const { bands } = page;
    // Most specials need the card, so someone without one can see very few.
    const without = !card();
    const none = !deals.top.length;
    const few = deals.top.length < SPREAD_FROM;
    page.cardNote.hidden = !(without && none);
    if (without && none) setText(page.cardNote, `No specials open to everyone turned up at ${NAMES[state.retailer]} this week. Ones that need ${CARDS[state.retailer].a} are left out.`);
    if (none) bands.deals.hide();
    else {
      bands.deals.title(!few ? 'Biggest price drops' : without ? `No ${CARDS[state.retailer].name} needed` : 'This week’s specials');
      bands.deals.note(few && without ? 'Specials open to everyone this week' : '');
      bands.deals.fill(deals.top, (arrows) => (few ? el('div', { class: 'dealCards' }, deals.top.map(dealCard)) : spread(deals.top, arrows)));
    }
    // One or two tiles on their own look like something failed to load.
    if (deals.aisles.length >= 3) bands.aisles.fill(deals.aisles, () => el('div', { class: 'aisleGrid' }, deals.aisles.map(aisleTile)));
    else bands.aisles.hide();
    greet();
  }

  function showFresh(products) {
    const band = page.bands.fresh;
    if (!products.length) return band.hide();
    band.fill(products, () => el('div', { class: 'strip' }, products.map((product) => tile(product, undefined, { meta: true }))));
  }

  function showEssentials(products) {
    const band = page.bands.essentials;
    if (products.length < 4) return band.hide();
    band.title(clearance() ? 'Popular right now' : 'Everyday essentials');
    band.note(state.retailer === 'newworld' ? 'New World’s best sellers, one of each kind' : 'One of each kind, ready to add');
    band.fill(products, () => el('div', { class: 'strip pantry staples' }, products.map((product) => tile(product))));
  }

  function showPersonal(personal) {
    const { bands, slot, problems } = page;
    const shop = `${personal.session}:${signature(personal.usualShop)}`;
    if (slot.dataset.shown !== shop) {
      slot.dataset.shown = shop;
      const card = usualCard(personal);
      slot.hidden = !card;
      slot.replaceChildren(...(card ? [card] : []));
    }
    highlight('low', personal.runningLow.length && { glyph: 'usual', title: `${several(personal.runningLow.length, 'regular is', 'regulars are')} running low`, detail: names(personal.runningLow.map((entry) => entry.product)) });
    highlight('yours', personal.onSpecial.length && { glyph: 'special', title: `${several(personal.onSpecial.length, 'thing you buy is', 'things you buy are')} cheaper this week`, detail: `Save up to ${dollars(personal.onSpecial.reduce((sum, product) => sum + saving(product), 0))}` });
    if (personal.runningLow.length) bands.low.fill(personal.runningLow, () => el('div', { class: 'strip' }, personal.runningLow.map(dial)));
    else bands.low.hide();
    if (personal.onSpecial.length) {
      bands.yours.fill(personal.onSpecial, () => el('div', { class: 'strip' }, personal.onSpecial.map((product) => tile(product, product.multibuy ? dealText(product.multibuy) : `Save ${dollars(saving(product))}`))));
      const deals = personal.onSpecial.some((product) => product.multibuy) ? 'taking each deal once' : 'one of each';
      bands.yours.note(`Up to ${dollars(personal.onSpecial.reduce((sum, product) => sum + saving(product), 0))} off, ${deals}`);
    } else bands.yours.hide();
    // The usual shop is already on screen, so this is only the rest.
    const usual = new Set(personal.usualShop.map((entry) => entry.product.id));
    const more = personal.buyAgain.filter((product) => !usual.has(product.id));
    if (more.length) {
      bands.again.note(`More from your ${NAMES[state.retailer]} purchases`);
      bands.again.fill(more, () => el('div', { class: `strip ${more.length > 8 ? 'pantry' : ''}` }, more.map((product) => tile(product))));
    } else bands.again.hide();
    if (personal.picks.length) bands.picks.fill(personal.picks, () => el('div', { class: `strip ${personal.picks.length > 8 ? 'pantry' : ''}` }, personal.picks.map((product) => tile(product))));
    else bands.picks.hide();
    const key = personal.errors.join('\n');
    if (problems.dataset.shown !== key) {
      problems.dataset.shown = key;
      problems.replaceChildren(...personal.errors.map((error) => el('p', { class: 'note' }, `Couldn’t load part of your history. ${error}`)));
    }
  }

  /** Suggestions are only ever added while you look, never pulled from under you. */
  function showPairs(pairs) {
    if (!pairs.length && !page.pairs.size) return page.bands.pairs.hide();
    const all = new Map([...page.pairs].map(([id, entry]) => [id, entry.pair]));
    for (const pair of pairs) all.set(pair.product.id, pair);
    keepIn(page.pairRow, page.pairs, [...all.values()], (pair) => pair.product.id, (pair) => ({ pair, node: pairCard(pair), update() {} }));
    page.bands.pairs.fill('pairs', () => page.pairRow);
    page.bands.pairs.measure();
  }

  const asked = {};

  /** Only the answer to the newest request for a part is ever shown. */
  async function fetchPart(name, apply, fail) {
    const mine = ticket;
    const turn = (asked[name] = (asked[name] ?? 0) + 1);
    const current = () => mine === ticket && turn === asked[name];
    const retailer = state.retailer;
    const store = memo().parts;
    try {
      const data = await call(name, retailer);
      if (!current()) return;
      // The main process can finish verifying a new account before its
      // trolley reaches this window. Keep that history out of the old cache.
      if (name === 'homePersonal' && data.session !== shownSession) return;
      store[PART_NAMES[name]] = data;
      apply(data);
    } catch (error) {
      if (current()) fail(error);
    }
  }

  const loadPersonal = () =>
    fetchPart('homePersonal', showPersonal, (error) => {
      page.slot.hidden = true;
      delete page.slot.dataset.shown;
      page.slot.replaceChildren();
      toast(`Your history: ${error.message}`);
    });
  const loadPairs = () => fetchPart('homePairs', showPairs, (error) => console.warn(error.message));
  const loadFresh = () =>
    fetchPart('homeFresh', showFresh, () => page.bands.fresh.fill('down', () => el('p', { class: 'warn' }, `${SHOP_NAMES.reducedtoclear} isn’t answering right now.`)));
  const loadEssentials = () =>
    fetchPart('homeEssentials', showEssentials, (error) => {
      console.warn(error.message);
      page.bands.essentials.hide();
    });

  /** Watched products that have come down to the price asked for. */
  async function loadWatched() {
    const mine = ticket;
    try {
      const { watches } = await call('watches', state.retailer);
      if (mine !== ticket) return;
      const hits = watches.filter((watch) => watch.hit);
      highlight('watched', hits.length && { glyph: 'bell', title: `${several(hits.length, 'watched item has', 'watched items have')} reached your price`, detail: names(hits.map((watch) => watch.product)) });
      if (!hits.length) return page.bands.watched.hide();
      page.bands.watched.fill(hits, () =>
        el(
          'div',
          { class: 'strip' },
          hits.map((watch) => tile(watch.product)),
          el('button', { class: 'plain manage', onclick: openWatches }, 'Manage'),
        ),
      );
    } catch (error) {
      console.warn(error.message);
    }
  }

  /** The top of the page as it was earlier today, until the store has answered. */
  async function showEarlier() {
    const mine = ticket;
    const { parts } = memo();
    const { deals, essentials, fresh } = await call('homeSeen', state.retailer);
    if (mine !== ticket || page.down) return;
    // Whatever has already arrived is newer.
    if (deals && !parts.deals) showDeals((parts.deals = deals));
    if (fresh && !parts.fresh) showFresh((parts.fresh = fresh));
    if (essentials && !parts.essentials) showEssentials((parts.essentials = essentials));
  }

  let shownSession;
  let basket = '';

  /** Opens the home page for the current store. */
  function show(saved) {
    // A second Home press or an account change replaces a visible page too.
    if (page) hide();
    ticket++;
    page = build();
    page.retailer = state.retailer;
    page.started = saved?.started ?? Date.now();
    shownSession = session();
    basket = trolley.contents(state.retailer);
    const entry = memo();
    clearTimeout(entry.expiry);
    const seen = entry.parts;
    showAisles();
    greet();
    if (seen.deals) showDeals(seen.deals);
    else page.bands.deals.loading(card() ? 'spreadShape' : 'dealsShape');
    if (seen.essentials) showEssentials(seen.essentials);
    else page.bands.essentials.loading('staplesShape');
    if (seen.fresh) showFresh(seen.fresh);
    if (seen.personal) showPersonal(seen.personal);
    if (seen.pairs) showPairs(seen.pairs);
    trolley.prune?.();
    if (!seen.deals || !seen.essentials) showEarlier().catch((error) => console.warn(error.message));
    fetchPart('homeDeals', showDeals, (error) => {
      // Clearance specials come from one of the two shops, so the rest carries on.
      if (isOutage(error.message) && !clearance()) {
        page.down = true;
        page.tail.replaceChildren();
        // The one message covers whatever else could not be loaded.
        page.problems.hidden = true;
        page.problems.before(storeDown({ retailer: state.retailer, message: error.message, retry: reload, shopAt }));
        return page.bands.deals.hide();
      }
      page.bands.deals.fill(error.message, () => el('p', { class: 'warn' }, `Specials could not be loaded: ${error.message}`));
    });
    loadPersonal();
    loadEssentials();
    loadPairs();
    loadWatched();
    if (clearance()) loadFresh();
    if (saved) {
      for (const row of saved.rows) addShelf(row.group, row);
      finishPage(saved.cursor);
      // A narrower window can wrap headings and change the height of the
      // cards above the feed. Align the actual shelf after measuring arrows.
      const current = page;
      if (saved.anchor) requestAnimationFrame(() => {
        if (page !== current) return;
        const { index, offset } = saved.anchor;
        const row = current.fed[index];
        const main = $('#main');
        if (row) main.scrollTop += row.node.getBoundingClientRect().top - main.getBoundingClientRect().top - offset;
      });
    } else nearEnd.observe(page.tail);
  }

  /** Called whenever the trolley changes. */
  function onTrolley() {
    if (!page || !visible()) return;
    greet();
    page.slot.firstChild?.update?.();
    const now = session();
    if (now !== shownSession && trolley.settled(state.retailer)) {
      // Remove the old shopper's cards immediately, even if the next load fails.
      if (shownSession) return show();
      shownSession = now;
      loadPersonal();
      // Both depend on what has been bought, which only the account knows.
      loadEssentials();
      restartFeed();
    }
    const contents = trolley.contents(state.retailer);
    if (contents !== basket && trolley.settled(state.retailer)) {
      basket = contents;
      clearTimeout(timer);
      timer = setTimeout(() => visible() && loadPairs(), 800);
    }
  }

  const measure = () => page && [...Object.values(page.bands), ...page.fed].forEach((section) => section.measure());

  /** Something was taken off the usuals, or put back: what was shown before is wrong. */
  function usualsChanged() {
    for (const entry of memory.values()) delete entry.parts.personal;
    if (page && visible()) loadPersonal();
  }

  /** The aisles of this store have arrived, or changed. */
  const refreshAisles = () => page && visible() && showAisles();

  /** Keep recent cards for a quick return, then release photos and prices.
   * The shopper's choices about which usuals to skip last for their session. */
  function hide() {
    if (!page) return;
    const entry = memory.get(page.retailer);
    entry.expiry = setTimeout(() => { entry.parts = {}; }, 2 * 60000);
    entry.expiry.unref?.();
    ticket++;
    clearTimeout(timer);
    nearEnd.disconnect();
    feedRows.reset();
    page = null;
    root.replaceChildren();
    trolley.prune?.();
  }

  return { show, hide, onTrolley, measure, refreshAisles, usualsChanged, snapshot };
}
