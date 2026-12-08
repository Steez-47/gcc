// Shopping screen: header, aisles and shelves. One store at a time.

import { createDataDialog, createDetail, flagFor, metaFor, openPicker, showWelcome } from './dialogs.js';
import { createHome } from './home.js';
import { createRewards } from './rewards.js';
import { createSettings } from './settings.js';
import { createTitleBar } from './titlebar.js';
import { createTrolleyPanel } from './trolley.js';
import { createUpdateButton } from './update.js';
import { $, NAMES, RETAILERS, aisleIcon, call, dollars, el, icon, picture, price, toast } from './ui.js';

const remembered = (key) => {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
};

const emptyListing = () => ({ products: [], total: 0, page: 0, hasMore: false, loading: false, error: null, capped: false });

const state = {
  retailer: 'woolworths',
  settings: null,
  stores: { woolworths: [], newworld: [] },
  categories: {},
  section: null, // { kind: 'home' | 'usuals' | 'specials' | 'aisle' | 'search', department, aisle, query }
  listing: emptyListing(),
  ticket: 0,
  sort: '',
  foldLeft: remembered('foldLeft'),
  foldRight: remembered('foldRight'),
  refreshed: new Set(),
  openAisles: new Set(), // departments whose sub-aisles are showing
};

const trolley = createTrolleyPanel({
  state,
  openDetail: (product) => openDetail(product),
  toggleFold,
  extra: (retailer) => rewards.strip(retailer),
  onStoreChanged: async (retailer) => {
    state.settings = await call('getSettings');
    delete state.categories[retailer];
    if (retailer === state.retailer) await enter(retailer);
  },
});
const rewards = createRewards({ trolley });
state.onTrolley = () => {
  renderAccount();
  rewards.sync(state.retailer);
  home.onTrolley();
};

const openDetail = createDetail({
  trolley,
  async shopAt(retailer, product) {
    await switchRetailer(retailer);
    openDetail(product);
  },
});
const openSettings = createSettings({
  state,
  storeLabel: (retailer) => storeLabel(retailer),
  loadStores: (retailer) => loadStores(retailer),
  chooseStore: (retailer, after) => chooseStore(retailer, after),
  toggleFold,
  openData: createDataDialog(),
});
const home = createHome({ state, trolley, rewards, openDetail: (product) => openDetail(product), go: (section) => go(section) });

function toggleFold(key) {
  state[key] = !state[key];
  try {
    localStorage.setItem(key, state[key] ? '1' : '0');
  } catch {
    // Remembering the layout is only a convenience.
  }
  renderFrame();
  updateRail();
  trolley.render();
}

// ---------------------------------------------------------------- loading

const currentStore = (retailer) => state.stores[retailer].find((store) => store.id === state.settings.stores[retailer]);
const storeLabel = (retailer) => {
  const store = currentStore(retailer);
  if (store) return store.name.replace(new RegExp(`^${NAMES[retailer]}\\s*`, 'i'), '') || store.name;
  return retailer === 'woolworths' && !state.settings.stores[retailer] ? 'Choose store' : '';
};

async function loadStores(retailer) {
  if (state.stores[retailer].length) return;
  try {
    state.stores[retailer] = await call('stores', retailer);
  } catch (error) {
    toast(`${NAMES[retailer]} stores: ${error.message}`);
  }
}

async function loadCategories(retailer) {
  if (state.categories[retailer]) return;
  state.categories[retailer] = [];
  try {
    state.categories[retailer] = await call('categories', retailer);
  } catch (error) {
    delete state.categories[retailer];
    toast(`${NAMES[retailer]} aisles: ${error.message}`);
  }
  if (retailer === state.retailer) {
    renderRail();
    renderTitle();
  }
}

async function load({ more = false } = {}) {
  const { retailer, section } = state;
  const ticket = more ? state.ticket : ++state.ticket;
  if (!more) state.listing = emptyListing();
  const listing = state.listing;
  if (listing.loading) return;
  listing.loading = true;
  listing.error = null;
  if (!more) renderShelves();
  renderFoot();
  try {
    let result;
    if (section.kind === 'usuals') {
      const products = await call('usuals', retailer);
      result = { products, total: products.length, page: 1, hasMore: false };
    } else {
      const options = { page: more ? listing.page + 1 : 1 };
      if (section.kind === 'search') options.query = section.query;
      if (section.kind === 'specials') options.specials = true;
      if (section.kind === 'aisle') Object.assign(options, { department: section.department, aisle: section.aisle });
      result = await call('list', retailer, options);
    }
    if (ticket !== state.ticket) return;
    const known = new Set(listing.products.map((product) => product.id));
    const fresh = result.products.filter((product) => !known.has(product.id));
    listing.products.push(...fresh);
    Object.assign(listing, { total: result.total, page: result.page, hasMore: result.hasMore, capped: Boolean(result.capped), loading: false });
    // Adding to the end keeps the reader's place; a sorted view must redraw.
    if (more && !state.sort) $('#shelves').append(...fresh.map(shelfItem));
    else renderShelves();
  } catch (error) {
    if (ticket !== state.ticket) return;
    listing.loading = false;
    listing.error = error.message;
    if (!more) renderShelves();
  }
  renderTitle();
  renderFoot();
}

function go(section) {
  state.section = section;
  if (section.aisle) state.openAisles.add(aisleKey(section.department));
  $('#main').scrollTop = 0;
  $('#query').value = section.kind === 'search' ? section.query : '';
  const atHome = section.kind === 'home';
  for (const id of ['#title', '#shelves', '#listFoot']) $(id).hidden = atHome;
  $('#home').hidden = !atHome;
  renderRail();
  if (atHome) {
    state.ticket++;
    state.listing = emptyListing();
    $('#shelves').replaceChildren();
    home.show();
    return;
  }
  load(); // clears the old list before its title is redrawn
  renderTitle();
}

/** Shows a store from the top, on its home page unless told otherwise. */
async function enter(retailer, section) {
  state.retailer = retailer;
  state.listing = emptyListing();
  state.ticket++;
  renderFrame();
  renderHeader();
  renderRail();
  $('#shelves').replaceChildren();
  $('#home').replaceChildren();
  loadStores(retailer).then(renderHeader);
  loadCategories(retailer);
  trolley.load(retailer).then(() => {
    // Ask the store once per run whether we are still signed in.
    if (!state.refreshed.has(retailer) && !trolley.isBusy(retailer)) {
      state.refreshed.add(retailer);
      trolley.refresh(retailer);
    }
  });
  go(section ?? { kind: 'home' });
}

async function switchRetailer(retailer) {
  if (retailer === state.retailer) return;
  const previous = state.section;
  state.settings = await call('setRetailer', retailer);
  // A search follows you to the other store; aisles differ between stores.
  await enter(retailer, previous?.kind === 'aisle' ? null : previous);
}

function chooseStore(retailer, after) {
  loadStores(retailer).then(() =>
    openPicker({
      retailer,
      stores: state.stores[retailer],
      selected: state.settings.stores[retailer],
      async onPick(id) {
        try {
          state.settings = await call('setStore', retailer, id);
        } catch (error) {
          toast(error.message);
          state.settings = await call('getSettings');
        }
        delete state.categories[retailer];
        // Settings can change the other store's location without switching to it.
        if (retailer === state.retailer) await enter(retailer, state.section?.kind === 'aisle' ? null : state.section);
        else renderHeader();
        after?.();
      },
    }),
  );
}

// ---------------------------------------------------------------- header

function renderFrame() {
  $('#app').className = [state.retailer, state.foldLeft && 'foldLeft', state.foldRight && 'foldRight'].filter(Boolean).join(' ');
}

function renderHeader() {
  $('#storeTabs').replaceChildren(
    ...RETAILERS.map((retailer) => {
      const active = retailer === state.retailer;
      const label = state.stores[retailer].length ? storeLabel(retailer) : '';
      return el(
        'button',
        {
          class: active ? 'on' : '',
          'data-retailer': retailer,
          'aria-pressed': String(active),
          title: active ? 'Change store location' : `Shop at ${NAMES[retailer]}`,
          onclick: () => (active ? chooseStore(retailer) : switchRetailer(retailer)),
        },
        el('b', {}, NAMES[retailer]),
        el('small', {}, el('span', { class: 'ell' }, label || (active ? 'Choose store' : 'Switch')), active && icon('down')),
      );
    }),
  );
  $('#query').placeholder = `Search ${NAMES[state.retailer]}`;
  renderAccount();
  rewards.renderButton(state.retailer);
}

function renderAccount() {
  const retailer = state.retailer;
  const account = trolley.account(retailer);
  const box = $('#account');
  const key = [retailer, account?.signedIn, account?.name, !account?.signedIn && trolley.isBusy(retailer)].join('|');
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  if (!account?.signedIn) {
    box.replaceChildren(el('button', { onclick: () => trolley.signIn(retailer), disabled: trolley.isBusy(retailer) }, icon('user'), el('span', {}, 'Sign in')));
    return;
  }
  const menu = el(
    'div',
    { class: 'menu', hidden: true },
    el('p', {}, `Signed in to ${NAMES[retailer]}`),
    el('button', { onclick: () => ((menu.hidden = true), trolley.refresh(retailer)) }, 'Reload trolley from account'),
    el('button', { onclick: () => ((menu.hidden = true), trolley.signOut(retailer)) }, 'Sign out'),
  );
  box.replaceChildren(el('button', { class: 'in', onclick: () => (menu.hidden = !menu.hidden) }, icon('user'), el('span', { class: 'ell' }, account.name || 'Account')), menu);
}

// ---------------------------------------------------------------- aisles

const aisleKey = (department) => `${state.retailer}:${department}`;

function railButton({ label, glyph, onclick, ...rest }) {
  return el('button', { class: 'nav', onclick, title: label, ...rest }, glyph, el('span', { class: 'ell' }, label));
}

/** One department: its own page, plus a drop-down of the aisles inside it. */
function departmentBlock(department) {
  const key = aisleKey(department.value);
  const open = () => go({ kind: 'aisle', department: department.value });
  return el(
    'div',
    { class: 'dept', 'data-department': department.value },
    el(
      'div',
      { class: 'deptRow' },
      railButton({
        label: department.name,
        glyph: aisleIcon(department.name),
        onclick: () => {
          // With the panel folded, a second click opens it up to show the aisles.
          if (state.foldLeft && state.section?.department === department.value) {
            state.openAisles.add(key);
            toggleFold('foldLeft');
          } else open();
        },
      }),
      department.children.length > 0 &&
        el(
          'button',
          {
            class: 'drop',
            'aria-label': `Show aisles in ${department.name}`,
            onclick: () => {
              if (!state.openAisles.delete(key)) state.openAisles.add(key);
              updateRail();
            },
          },
          icon('down'),
        ),
    ),
    el(
      'div',
      { class: 'sub' },
      el(
        'div',
        {},
        department.children.map((aisle) =>
          el('button', { 'data-aisle': aisle.value, title: aisle.name, onclick: () => go({ kind: 'aisle', department: department.value, aisle: aisle.value }) }, aisle.name),
        ),
      ),
    ),
  );
}

let railBuiltFor = null;

function buildRail() {
  const departments = state.categories[state.retailer];
  railBuiltFor = departments ?? 'none';
  $('#rail').replaceChildren(
    el(
      'div',
      { class: 'aisles' },
      railButton({ label: 'Home', glyph: icon('home'), 'data-kind': 'home', onclick: () => go({ kind: 'home' }) }),
      railButton({ label: 'Your usuals', glyph: icon('usual'), 'data-kind': 'usuals', onclick: () => go({ kind: 'usuals' }) }),
      railButton({ label: 'Specials', glyph: icon('special'), 'data-kind': 'specials', onclick: () => go({ kind: 'specials' }) }),
      el('hr'),
      (departments ?? []).map(departmentBlock),
      !departments?.length && el('p', { class: 'note' }, departments ? 'Loading aisles…' : 'Aisles unavailable'),
    ),
    el(
      'div',
      { class: 'railFoot' },
      railButton({ label: 'Settings', glyph: icon('settings'), onclick: openSettings }),
      railButton({ label: 'Fold aisles', glyph: icon('left'), 'data-kind': 'fold', onclick: () => toggleFold('foldLeft') }),
    ),
  );
}

/** Marks what is selected and open, without rebuilding, so it can animate. */
function updateRail() {
  const section = state.section;
  for (const button of document.querySelectorAll('#rail .nav[data-kind]')) button.classList.toggle('on', button.dataset.kind === section?.kind);
  for (const block of document.querySelectorAll('#rail .dept')) {
    const value = block.dataset.department;
    const here = section?.kind === 'aisle' && section.department === value;
    const open = state.openAisles.has(aisleKey(value));
    block.classList.toggle('here', here);
    block.classList.toggle('open', open);
    block.querySelector('.nav').classList.toggle('on', here && !section.aisle);
    block.querySelector('.drop')?.setAttribute('aria-expanded', String(open));
    block.querySelector('.sub').inert = !open || state.foldLeft;
    for (const button of block.querySelectorAll('.sub button')) button.classList.toggle('on', here && section.aisle === button.dataset.aisle);
  }
  const fold = document.querySelector("#rail [data-kind='fold']");
  if (fold) fold.title = state.foldLeft ? 'Show aisles' : 'Fold aisles ( [ )';
}

function renderRail() {
  if (railBuiltFor !== (state.categories[state.retailer] ?? 'none') || !$('#rail .aisles')) buildRail();
  updateRail();
}

// ---------------------------------------------------------------- shelves

function currentDepartment() {
  return state.categories[state.retailer]?.find((department) => department.value === state.section?.department);
}

function renderTitle() {
  const section = state.section;
  if (!section || section.kind === 'home') return;
  const { products, total, capped, loading } = state.listing;
  const department = currentDepartment();
  const aisle = department?.children.find((entry) => entry.value === section.aisle);
  const name = { usuals: 'Your usuals', specials: 'Specials', search: `“${section.query}”` }[section.kind] ?? aisle?.name ?? department?.name ?? 'Aisle';
  const count = loading && !products.length ? '' : `${total.toLocaleString()}${capped ? '+' : ''} ${total === 1 ? 'item' : 'items'}`;
  const sort = el(
    'select',
    {
      'aria-label': 'Sort',
      onchange: (event) => {
        state.sort = event.target.value;
        renderShelves();
      },
    },
    el('option', { value: '' }, 'Popular'),
    el('option', { value: 'price' }, 'Lowest price'),
    el('option', { value: 'unit' }, 'Lowest unit price'),
  );
  sort.value = state.sort;
  $('#title').replaceChildren(
    aisle ? el('button', { class: 'crumb', onclick: () => go({ kind: 'aisle', department: department.value }) }, department.name, icon('right')) : '',
    el('h1', { class: 'ell' }, name),
    el('span', { class: 'count' }, count),
    el('label', { title: 'Sorts the items loaded so far' }, 'Sort', sort),
  );
}

// ---------------------------------------------------------------- shelf layout

/**
 * The number of shelves across depends only on the window, worked out as if both
 * side panels were open. Folding a panel just gives each product more room, so
 * nothing moves to another row and the reader keeps their place.
 */
function fitColumns() {
  const main = $('#main');
  const shelves = $('#shelves');
  const read = (node, name) => parseFloat(getComputedStyle(node).getPropertyValue(name));
  const gap = read(shelves, '--gap');
  const scrollbar = 10;
  const room = window.innerWidth - 10 - read($('#app'), '--open-left') - read($('#app'), '--open-right') - 2 * read(main, 'padding-left') - scrollbar;
  const columns = Math.max(1, Math.floor((room + gap) / (read(shelves, '--min-cell') + gap)));
  const before = Number(shelves.dataset.columns);
  if (columns === before) return;
  // After a window resize, keep the same product at the top of the view.
  const stride = read(shelves, 'grid-auto-rows') + read(shelves, 'row-gap');
  const into = main.scrollTop - shelves.offsetTop;
  shelves.dataset.columns = columns;
  shelves.style.setProperty('--columns', columns);
  if (before && into > 0) {
    const first = Math.floor(into / stride) * before;
    main.scrollTop = shelves.offsetTop + Math.floor(first / columns) * stride + (into % stride);
  }
}

function shelfItem(product) {
  const flag = flagFor(product);
  return el(
    'article',
    { class: `item ${product.inStock === false ? 'gone' : ''}` },
    el('button', { class: 'ph', onclick: () => openDetail(product), 'aria-label': `Details for ${product.name}` }, picture(product.image)),
    el(
      'div',
      { class: 'ticket' },
      trolley.control(product),
      el('div', { class: 'flag ell' }, flag),
      el('div', { class: 'cost' }, price(product.priceCents, product.perKg ? '/kg' : ''), product.wasCents && el('s', { class: 'old' }, dollars(product.wasCents))),
      el('button', { class: 'nm', onclick: () => openDetail(product), title: product.name }, product.name),
      el('div', { class: 'meta ell' }, metaFor(product)),
    ),
  );
}

function sorted(products) {
  if (!state.sort) return products;
  const key = (product) => (state.sort === 'price' ? product.priceCents : product.unitPrice?.cents) ?? Infinity;
  const unknown = (product) => Number(key(product) === Infinity);
  const group = (product) => (state.sort === 'unit' ? (product.unitPrice?.per ?? '') : '');
  return [...products].sort((a, b) => unknown(a) - unknown(b) || group(a).localeCompare(group(b)) || key(a) - key(b));
}

function renderShelves() {
  const { products, loading } = state.listing;
  const shelves = $('#shelves');
  fitColumns();
  shelves.replaceChildren(...(loading && !products.length ? Array.from({ length: 12 }, () => el('div', { class: 'item ghost' })) : sorted(products).map(shelfItem)));
  trolley.render();
}

function renderFoot() {
  const { products, loading, error, hasMore } = state.listing;
  const section = state.section;
  if (section?.kind === 'home') return;
  const foot = $('#listFoot');
  if (error) {
    foot.replaceChildren(el('p', { class: 'warn' }, error), el('button', { class: 'solid', onclick: () => load({ more: products.length > 0 }) }, 'Try again'));
  } else if (loading) {
    foot.replaceChildren(el('p', { class: 'note' }, products.length ? 'Loading more…' : ''));
  } else if (!products.length) {
    foot.replaceChildren(
      el('h2', {}, section.kind === 'usuals' ? 'Nothing here yet' : 'No products found'),
      el('p', { class: 'note' }, section.kind === 'usuals' ? 'Things you add to your trolley are kept here for next time.' : 'Try a different word or aisle.'),
      section.kind === 'usuals' ? el('button', { class: 'solid', onclick: () => go({ kind: 'specials' }) }, 'See this week’s specials') : '',
    );
  } else {
    foot.replaceChildren(hasMore ? el('button', { class: 'solid', onclick: () => load({ more: true }) }, 'Show more') : '');
  }
}

// ---------------------------------------------------------------- start

new IntersectionObserver(
  ([entry]) => {
    if (entry.isIntersecting && state.listing.hasMore && !state.listing.loading && !state.listing.error) load({ more: true });
  },
  { root: $('#main'), rootMargin: '0px 0px 500px 0px' },
).observe($('#listFoot'));

window.addEventListener('resize', () => {
  fitColumns();
  home.measure();
});
$('#brand').addEventListener('click', () => go({ kind: 'home' }));
$('.searchIcon').replaceWith(icon('search'));
$('#searchForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const query = $('#query').value.trim();
  if (query) go({ kind: 'search', query });
});
document.addEventListener('keydown', (event) => {
  if (event.target.closest('input, select, textarea') || document.querySelector('dialog[open]') || event.ctrlKey || event.metaKey) return;
  if (event.key === '[') toggleFold('foldLeft');
  else if (event.key === ']') toggleFold('foldRight');
  else if (event.key === '/') $('#query').focus();
  else return;
  event.preventDefault();
});
document.addEventListener('click', (event) => {
  if (!event.target.closest('#account')) $('#account .menu')?.setAttribute('hidden', '');
});

async function start() {
  state.settings = await call('getSettings');
  if (state.settings.retailer) {
    await enter(state.settings.retailer);
    return;
  }
  renderFrame();
  showWelcome(async (retailer) => {
    state.settings = await call('setRetailer', retailer);
    await enter(retailer);
    chooseStore(retailer);
  });
}

createTitleBar();
createUpdateButton();
start().catch((error) => toast(error.message));
