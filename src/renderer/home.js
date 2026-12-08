// The home page: what you probably need, what is worth grabbing, then a feed of
// shelves that carries on as you scroll.
//
// Sections fill in as their data arrives and are only redrawn if it changed, and
// the feed only ever adds to the end, so the page stays still while you use it.

import { dealText, percentOff as off, savingCents as saving, totalCents } from '../core/pricing.js';
import { flagFor, metaFor } from './dialogs.js';
import { $, NAMES, aisleIcon, amount, call, dollars, el, icon, keepIn, picture, price, setText, toast } from './ui.js';

const badgeFor = (product) => (product.multibuy ? dealText(product.multibuy) : off(product) ? `−${off(product)}%` : '');
const cardName = (product) => (product.retailer === 'newworld' ? 'Clubcard' : 'your Rewards card');
const signature = (value) => JSON.stringify(value, (key, entry) => (['url', 'image', 'raw'].includes(key) ? undefined : entry));

const greeting = (hour = new Date().getHours()) => (hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening');
const days = (count) => (count === 0 ? 'today' : count === 1 ? 'yesterday' : `${count} days ago`);
const dueText = ({ due, every, since }) => {
  if (due >= 1.05) return 'Due now';
  if (due >= 0.95) return 'Due today';
  return every - since <= 1 ? 'Due tomorrow' : `Due in ${every - since} days`;
};

export function createHome({ state, trolley, rewards, openDetail, go, openWatches }) {
  const root = $('#home');
  const memory = new Map(); // what was last shown, per store
  const skipped = new Set(); // items left out of the usual shop
  let ticket = 0;
  let page = null;
  let timer = null;
  // Asks for more of the feed while its end is near the bottom of the view.
  const nearEnd = new IntersectionObserver(([entry]) => entry.isIntersecting && loadFeed(), { root: $('#main'), rootMargin: '0px 0px 900px 0px' });

  const diet = () => (state.retailer === 'newworld' ? (state.settings.diet ?? []) : []);
  const key = () => `${state.retailer}:${state.settings.stores[state.retailer]}:${diet()}`;
  const visible = () => !root.hidden;
  const memo = () => {
    if (!memory.has(key())) memory.set(key(), {});
    return memory.get(key());
  };

  // ---------------------------------------------------------------- pieces

  const open = (product, ...children) => el('button', { class: 'peek', onclick: () => openDetail(product), 'aria-label': `Details for ${product.name}`, title: product.name }, ...children);

  /** A titled section with arrows when its contents scroll sideways. */
  function band(id, title, note) {
    const heading = el('h2', {}, title);
    const aside = el('span', { class: 'note' }, note ?? '');
    const body = el('div', { class: 'bandBody' });
    const scroll = (direction) => {
      const strip = body.querySelector('.strip');
      strip?.scrollBy({ left: direction * strip.clientWidth * 0.85, behavior: 'smooth' });
    };
    const arrows = el(
      'div',
      { class: 'arrows', hidden: true },
      el('button', { onclick: () => scroll(-1), 'aria-label': 'Scroll back' }, icon('left')),
      el('button', { onclick: () => scroll(1), 'aria-label': 'Scroll on' }, icon('right')),
    );
    const node = el('section', { class: `band ${id}`, hidden: true }, el('header', {}, heading, aside, arrows), body);
    /** Shows the arrows only when there is somewhere to scroll. */
    const measure = () =>
      requestAnimationFrame(() => {
        const strip = body.querySelector('.strip');
        arrows.hidden = !strip || strip.scrollWidth <= strip.clientWidth + 4;
      });
    return {
      node,
      measure,
      note: (text) => setText(aside, text),
      /** Redraws only when `data` differs from what is on screen. */
      fill(data, build) {
        const next = signature(data);
        node.hidden = false;
        if (node.dataset.shown === next) return;
        node.dataset.shown = next;
        body.replaceChildren(build());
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
    const have = (product) => trolley.quantity(product) > 0;
    const entries = personal.usualShop;
    if (!entries.length) {
      return el(
        'div',
        { class: 'usual empty' },
        el('b', {}, 'Your usual shop builds itself'),
        el('p', {}, personal.signedIn ? 'No past purchases were found yet. Add a few things and they will gather here.' : `Add things as you shop, or sign in to ${NAMES[state.retailer]} to bring your past purchases.`),
        !personal.signedIn && el('button', { class: 'light', onclick: () => trolley.signIn(state.retailer) }, 'Sign in'),
      );
    }
    const title = el('b', {}, 'Your usual shop');
    const detail = el('p');
    const add = el('button', { class: 'light' });
    const faces = entries.map(({ product, quantity }) => {
      const face = el(
        'button',
        {
          class: 'face',
          title: `${product.name} (${amount(product, quantity)}). Click to leave it out.`,
          'aria-label': product.name,
          onclick: () => {
            if (!skipped.delete(product.id)) skipped.add(product.id);
            update();
          },
        },
        picture(product.image),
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
      setText(detail, there ? `${there} already in your trolley. Click a photo to leave it out.` : 'What you buy most. Click a photo to leave it out.');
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
    const ring = el('div', { class: `ring ${entry.due >= 1 ? 'late' : ''}` }, open(product, picture(product.image)));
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
        el('div', { class: 'cost' }, price(product.priceCents, product.perKg ? '/kg' : deal ? ' each' : ''), product.wasCents && el('s', {}, dollars(product.wasCents))),
        el('p', { class: 'keep' }, `You keep ${dollars(saving(product))}${deal ? ` on ${deal.qty}` : ''}${card}`),
        trolley.control(product),
      ),
    );
  }

  function tile(product, badge = badgeFor(product)) {
    // A multibuy badge already says the deal, so only the card is left to say.
    const flag = product.multibuy ? (product.memberOnly ? flagFor({ ...product, multibuy: null }) : '') : product.memberOnly || product.promo ? flagFor(product) : '';
    return el(
      'article',
      { class: 'tile' },
      el('div', { class: 'shot' }, open(product, picture(product.image)), badge && el('em', {}, badge), trolley.control(product)),
      el('div', { class: 'cost' }, price(product.priceCents, product.perKg ? '/kg' : ''), product.wasCents && el('s', {}, dollars(product.wasCents))),
      el('button', { class: 'title', onclick: () => openDetail(product), title: product.name }, product.name),
      flag && el('span', { class: 'flag' }, flag),
    );
  }

  const spread = (top) =>
    el(
      'div',
      {},
      el('div', { class: 'spread' }, headline(top[0]), el('div', { class: 'quad' }, top.slice(1, 5).map((product) => tile(product)))),
      top.length > 5 && el('div', { class: 'strip' }, top.slice(5).map((product) => tile(product))),
    );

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
      el('span', { class: 'words' }, aisleIcon(entry.name), el('b', {}, entry.name), el('small', {}, `Up to ${entry.upTo}% off`)),
      picture(entry.image),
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
    section.node.querySelector('header .note').after(all);
    // Most sections are one row; every third is two, to break up the page.
    const deep = !collection && index % 3 === 2 && group.products.length >= 8;
    section.fill(group.products, () => el('div', { class: `strip ${deep ? 'pantry' : ''}` }, group.products.map((product) => tile(product))));
    return section;
  }

  const waiting = () => el('div', { class: 'feedWaiting', 'aria-label': 'Loading more' }, Array.from({ length: 6 }, () => el('div', { class: 'skeleton' })));

  async function loadFeed() {
    const current = page;
    if (!current || !visible() || current.feeding || current.cursor === null) return;
    current.feeding = true;
    const mine = ticket;
    current.tail.replaceChildren(waiting());
    try {
      const { groups, next } = await call('homeFeed', state.retailer, current.cursor);
      if (mine !== ticket) return;
      for (const group of groups) {
        const section = feedBand(group, current.fed.length);
        current.fed.push(section);
        current.feed.append(section.node);
        section.measure();
      }
      current.cursor = next;
      current.feeding = false;
      current.tail.replaceChildren(next === null ? el('p', { class: 'note' }, 'That’s every shelf. Use the aisles or search to find anything else.') : '');
      // Watching again reports straight away if the end is still in reach.
      nearEnd.unobserve(current.tail);
      if (next !== null) nearEnd.observe(current.tail);
    } catch (error) {
      if (mine !== ticket) return;
      // Stays marked as busy so that only the button tries again.
      current.tail.replaceChildren(
        el('p', { class: 'warn' }, `More shelves could not be loaded: ${error.message}`),
        el('button', { class: 'solid', onclick: () => ((current.feeding = false), loadFeed()) }, 'Try again'),
      );
    }
  }

  // ---------------------------------------------------------------- page

  function build() {
    const hello = el('h1');
    const sub = el('p', { class: 'lead' });
    const perks = el('button', { class: 'perk', hidden: true, onclick: () => rewards.open() });
    const slot = el('div', { class: 'usualSlot' }, el('div', { class: 'usual skeleton' }));
    const shortcuts = el(
      'div',
      { class: 'shortcuts' },
      el('button', { onclick: () => go({ kind: 'specials' }) }, icon('special'), 'All specials'),
      el('button', { onclick: () => go({ kind: 'usuals' }) }, icon('usual'), 'Your usuals'),
      el('button', { onclick: () => $('#query').focus() }, icon('search'), 'Search'),
    );
    const bands = {
      watched: band('watched', 'At your price', 'Things you asked GCC to watch'),
      low: band('low', 'Running low?', 'Based on how often you buy these'),
      deals: band('deals', 'Biggest drops this week'),
      yours: band('yours', 'You buy these, and they’re cheaper'),
      pairs: band('pairs', 'Goes with your trolley'),
      again: band('again', 'Buy again'),
      aisles: band('aisles', 'Deals by aisle'),
    };
    const problems = el('div', { class: 'problems' });
    const feed = el('div', { class: 'feed' });
    const tail = el('div', { class: 'feedTail' });
    nearEnd.disconnect();
    root.replaceChildren(
      el('section', { class: 'welcomeBand' }, el('div', { class: 'greet' }, hello, sub, perks, shortcuts), slot),
      bands.watched.node,
      bands.low.node,
      bands.deals.node,
      bands.yours.node,
      bands.pairs.node,
      bands.again.node,
      bands.aisles.node,
      problems,
      feed,
      tail,
    );
    return { hello, sub, perks, slot, bands, problems, feed, tail, fed: [], cursor: 0, feeding: false, pairs: new Map(), pairRow: el('div', { class: 'strip' }) };
  }

  function greet() {
    const name = trolley.account(state.retailer)?.name;
    setText(page.hello, name ? `${greeting()}, ${name.split(' ')[0]}` : greeting());
    const total = memo().deals?.total;
    const only = diet().length ? ` · ${diet().join(', ')} only` : '';
    setText(page.sub, `${total ? `${total.toLocaleString()}${memo().deals.capped ? '+' : ''} specials at ${NAMES[state.retailer]} this week` : `Shopping at ${NAMES[state.retailer]}`}${only}`);
    const summary = rewards.summary(state.retailer);
    page.perks.hidden = !summary;
    if (summary && page.perks.dataset.shown !== summary) {
      page.perks.dataset.shown = summary;
      page.perks.replaceChildren(icon('gift'), summary);
    }
  }

  function showDeals(deals) {
    const { bands } = page;
    if (deals.top.length) bands.deals.fill(deals.top, () => spread(deals.top));
    else bands.deals.hide();
    if (deals.aisles.length) bands.aisles.fill(deals.aisles, () => el('div', { class: 'aisleGrid' }, deals.aisles.map(aisleTile)));
    else bands.aisles.hide();
    greet();
  }

  function showPersonal(personal) {
    const { bands, slot, problems } = page;
    const shop = signature([personal.usualShop, personal.signedIn]);
    if (slot.dataset.shown !== shop) {
      slot.dataset.shown = shop;
      slot.replaceChildren(usualCard(personal));
    }
    if (personal.runningLow.length) bands.low.fill(personal.runningLow, () => el('div', { class: 'strip' }, personal.runningLow.map(dial)));
    else bands.low.hide();
    if (personal.onSpecial.length) {
      bands.yours.fill(personal.onSpecial, () => el('div', { class: 'strip' }, personal.onSpecial.map((product) => tile(product, product.multibuy ? dealText(product.multibuy) : `Save ${dollars(saving(product))}`))));
      const deals = personal.onSpecial.some((product) => product.multibuy) ? 'taking each deal once' : 'one of each';
      bands.yours.note(`Up to ${dollars(personal.onSpecial.reduce((sum, product) => sum + saving(product), 0))} off, ${deals}`);
    } else bands.yours.hide();
    if (personal.buyAgain.length) {
      bands.again.note(personal.fromAccount ? `From your ${NAMES[state.retailer]} purchases` : 'From what you have added here');
      bands.again.fill(personal.buyAgain, () => el('div', { class: 'strip pantry' }, personal.buyAgain.map((product) => tile(product))));
    } else bands.again.hide();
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
    trolley.render();
  }

  const asked = {};

  /** Only the answer to the newest request for a part is ever shown. */
  async function fetchPart(name, apply, fail) {
    const mine = ticket;
    const turn = (asked[name] = (asked[name] ?? 0) + 1);
    const current = () => mine === ticket && turn === asked[name];
    const retailer = state.retailer;
    const store = memo();
    try {
      const data = await call(name, retailer);
      if (!current()) return;
      store[name === 'homeDeals' ? 'deals' : name === 'homePersonal' ? 'personal' : 'pairs'] = data;
      apply(data);
      trolley.render();
    } catch (error) {
      if (current()) fail(error);
    }
  }

  const loadPersonal = () =>
    fetchPart('homePersonal', showPersonal, (error) => {
      page.slot.replaceChildren();
      toast(`Your history: ${error.message}`);
    });
  const loadPairs = () => fetchPart('homePairs', showPairs, (error) => console.warn(error.message));

  /** Watched products that have come down to the price asked for. */
  async function loadWatched() {
    const mine = ticket;
    try {
      const { watches } = await call('watches', state.retailer);
      if (mine !== ticket) return;
      const hits = watches.filter((watch) => watch.hit);
      if (!hits.length) return page.bands.watched.hide();
      page.bands.watched.fill(hits, () =>
        el(
          'div',
          { class: 'strip' },
          hits.map((watch) => tile(watch.product)),
          el('button', { class: 'plain manage', onclick: openWatches }, 'Manage'),
        ),
      );
      trolley.render();
    } catch (error) {
      console.warn(error.message);
    }
  }

  let signedIn = false;
  let basket = '';

  /** Opens the home page for the current store. */
  function show() {
    ticket++;
    page = build();
    signedIn = Boolean(trolley.account(state.retailer)?.signedIn);
    basket = trolley.contents(state.retailer);
    const seen = memo();
    greet();
    if (seen.deals) showDeals(seen.deals);
    else page.bands.deals.loading('spreadShape');
    if (seen.personal) showPersonal(seen.personal);
    if (seen.pairs) showPairs(seen.pairs);
    trolley.render();
    fetchPart('homeDeals', showDeals, (error) => {
      page.bands.deals.fill(error.message, () => el('p', { class: 'warn' }, `Specials could not be loaded: ${error.message}`));
    });
    loadPersonal();
    loadPairs();
    loadWatched();
    nearEnd.observe(page.tail);
  }

  /** Called whenever the trolley changes. */
  function onTrolley() {
    if (!page || !visible()) return;
    greet();
    page.slot.firstChild?.update?.();
    const now = Boolean(trolley.account(state.retailer)?.signedIn);
    if (now !== signedIn && trolley.settled(state.retailer)) {
      signedIn = now;
      loadPersonal();
    }
    const contents = trolley.contents(state.retailer);
    if (contents !== basket && trolley.settled(state.retailer)) {
      basket = contents;
      clearTimeout(timer);
      timer = setTimeout(() => visible() && loadPairs(), 800);
    }
  }

  const measure = () => page && [...Object.values(page.bands), ...page.fed].forEach((section) => section.measure());

  return { show, onTrolley, measure };
}
