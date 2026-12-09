// Shopping screen: header, aisles and shelves. One store at a time.

import { baysFor, countOf } from '../core/bays.js';
import { CARDS, hasCard } from '../core/cards.js';
import { createAisle } from './aisle.js';
import { createDataDialog, createDetail, flagFor, metaFor, openPicker, showWelcome } from './dialogs.js';
import { createHome } from './home.js';
import { createRewards } from './rewards.js';
import { createSettings } from './settings.js';
import { createTitleBar } from './titlebar.js';
import { createTools } from './tools.js';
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

// Only New World can be asked for one department's specials.
const SPECIALS_BY_DEPARTMENT = { newworld: true };

const state = {
  retailer: 'woolworths',
  settings: null,
  stores: { woolworths: [], newworld: [] },
  categories: {},
  section: null, // { kind: 'home' | 'usuals' | 'specials' | 'aisle' | 'search', department, aisle, shelf, query }
  plan: null, // the bays an aisle page is made of, or null when the page is one list
  waitingForAisles: false, // the page is an aisle that cannot be laid out until the aisles arrive
  listing: emptyListing(),
  ticket: 0,
  sort: '',
  anyDiet: false, // set to look past your dietary needs in the list on screen
  protein: new Map(), // grams per dollar, by store and product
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
  onSwaps: () => tools.swaps(),
  onBundles: () => tools.bundles(),
  onStoreChanged: async (retailer) => {
    state.settings = await call('getSettings');
    delete state.categories[retailer];
    // Prices have changed, so the page reloads, but it stays the same page.
    if (retailer === state.retailer) await enter(retailer, state.section?.kind === 'aisle' ? null : state.section);
  },
});
// Rewards belong to the Everyday Rewards card, so they go when the shopper has none.
const rewards = createRewards({ trolley, enabled: () => hasCard(state.settings, 'woolworths') });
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
  changeCard: (retailer, on) => changeCard(retailer, on),
  toggleFold,
  openData: createDataDialog(),
});
const tools = createTools({
  state,
  trolley,
  openDetail: (product) => openDetail(product),
  async onDiet(tags) {
    state.settings = await call('setDiet', tags);
    go(state.section);
  },
});
const home = createHome({
  state,
  trolley,
  rewards,
  openDetail: (product) => openDetail(product),
  go: (section) => go(section),
  openWatches: () => tools.watches(),
});

const bayView = createAisle({
  state,
  trolley,
  openDetail: (product) => openDetail(product),
  go: (section) => go(section),
  order: (products) => sorted(products),
  serverSort: () => serverSort(),
  diet: () => dietNow(),
  showEverything: () => setAnyDiet(true),
  emptySpecials: () => (cardFreeSpecials() ? noCardSpecials() : null),
});

const dietNow = () => (state.retailer === 'newworld' ? (state.settings.diet ?? []) : []);
// New World sorts the whole result itself; otherwise only what has loaded is sorted.
const serverSort = () => state.retailer === 'newworld' && state.section?.kind !== 'usuals' && (state.sort === 'price' || state.sort === 'unit');
// New World's own price order counts card prices, which are not the ones shown to someone without a card.
const storeOrderFits = () => serverSort() && hasCard(state.settings, state.retailer);
// Whether more products simply go on the end of what is showing.
const inStoreOrder = () => !state.sort || storeOrderFits();
// Protein per dollar follows the price, which depends on the card.
const proteinKey = (product) => `${product.retailer}:${state.settings.stores[product.retailer]}:${hasCard(state.settings, product.retailer)}:${product.id}`;

function toggleFold(key) {
  state[key] = !state[key];
  try {
    localStorage.setItem(key, state[key] ? '1' : '0');
  } catch {
    // Remembering the layout is only a convenience.
  }
  renderFrame();
  if (key === 'foldLeft') updateRail();
  else trolley.setFolded(state.foldRight);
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

const loadingAisles = new Set();

async function loadCategories(retailer) {
  if (state.categories[retailer]) return;
  state.categories[retailer] = [];
  loadingAisles.add(retailer);
  try {
    state.categories[retailer] = await call('categories', retailer);
  } catch (error) {
    delete state.categories[retailer];
    toast(`${NAMES[retailer]} aisles: ${error.message}`);
  }
  loadingAisles.delete(retailer);
  if (retailer === state.retailer) {
    renderRail();
    // A page that was waiting to be laid out can be now, or has to be a list.
    if (state.waitingForAisles) go(state.section);
    else renderTitle();
    home.refreshAisles();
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
  let again = false;
  try {
    let result;
    if (section.kind === 'usuals') {
      const products = await call('usuals', retailer);
      result = { products, total: products.length, page: 1, hasMore: false };
    } else {
      const options = { page: more ? listing.page + 1 : 1, anyDiet: state.anyDiet };
      if (serverSort()) options.sort = state.sort;
      if (section.kind === 'search') options.query = section.query;
      if (section.kind === 'specials') Object.assign(options, { specials: true, department: section.department });
      if (section.kind === 'aisle') Object.assign(options, { department: section.department, aisle: section.aisle, shelf: section.shelf });
      result = await call('list', retailer, options);
    }
    if (ticket !== state.ticket) return;
    const known = new Set(listing.products.map((product) => product.id));
    const fresh = result.products.filter((product) => !known.has(product.id));
    listing.products.push(...fresh);
    // Without a card the specials are thinned out of bigger pages, so all that is known is what has turned up.
    const total = result.partial ? listing.products.length : result.total;
    Object.assign(listing, { total, page: result.page, hasMore: result.hasMore, capped: Boolean(result.capped), loading: false });
    // A stretch that was mostly card-only deals can come back thin: carry on until there is a page's worth.
    again = Boolean(result.partial && result.hasMore && listing.products.length < 24 && (listing.fills = (listing.fills ?? 0) + 1) <= 2);
    // Adding to the end keeps the reader's place; a view sorted here must redraw.
    if (more && inStoreOrder()) appendShelves(fresh);
    else renderShelves();
    if (state.sort === 'protein') rankProtein();
  } catch (error) {
    if (ticket !== state.ticket) return;
    listing.loading = false;
    listing.error = error.message;
    if (!more) renderShelves();
  }
  renderTitle();
  renderFoot();
  if (again && ticket === state.ticket) load({ more: true });
}

let ranking = null;

/** Reads nutrition for the loaded items, a few at a time, then reorders them. */
async function rankProtein() {
  const { ticket, retailer, listing } = state;
  if (ranking === ticket) return;
  ranking = ticket;
  try {
    for (;;) {
      const waiting = listing.products.filter((product) => !state.protein.has(proteinKey(product)));
      if (!waiting.length) break;
      const status = $('#title .count');
      if (status) status.textContent = `Reading nutrition: ${listing.products.length - waiting.length} of ${listing.products.length}`;
      const batch = waiting.slice(0, 8);
      const found = await call('protein', retailer, batch);
      if (ticket !== state.ticket || state.sort !== 'protein') return;
      for (const product of batch) state.protein.set(proteinKey(product), found[product.id] ?? null);
    }
    renderShelves();
    renderTitle();
  } catch (error) {
    toast(`Nutrition: ${error.message}`);
  } finally {
    if (ranking === ticket) ranking = null;
  }
}

const planFor = (section) => baysFor(state.categories[state.retailer], section, { specialsByDepartment: SPECIALS_BY_DEPARTMENT[state.retailer] });

/** Whether `section` would be laid out as bays, if only the aisles had arrived. */
const couldBeBays = (section) => (section.kind === 'aisle' && !section.shelf) || (section.kind === 'specials' && !section.department && SPECIALS_BY_DEPARTMENT[state.retailer]);

function go(section) {
  state.section = section;
  state.anyDiet = false;
  state.plan = null;
  state.waitingForAisles = false;
  if (section.aisle) state.openAisles.add(aisleKey(section.department));
  $('#main').scrollTop = 0;
  $('#query').value = section.kind === 'search' ? section.query : '';
  const atHome = section.kind === 'home';
  for (const id of ['#title', '#shelves', '#listFoot']) $(id).hidden = atHome;
  $('#home').hidden = !atHome;
  if (!atHome) home.hide();
  bayView.hide();
  renderRail();
  if (atHome) {
    state.ticket++;
    state.listing = emptyListing();
    clearShelves();
    home.show();
    scheduleTrim();
    return;
  }
  state.plan = planFor(section);
  if (state.plan || (couldBeBays(section) && loadingAisles.has(state.retailer))) {
    // One list at a time: this page is bays, or will be as soon as the aisles are known.
    state.ticket++;
    state.listing = emptyListing();
    clearShelves();
    scheduleTrim();
    $('#shelves').hidden = true;
    $('#listFoot').hidden = true;
    // Each shelf is sorted on its own, and protein is only worked out for a list.
    if (state.sort === 'protein') state.sort = '';
    if (state.plan) bayView.show(state.plan);
    else {
      state.waitingForAisles = true;
      bayView.waiting();
    }
    renderTitle();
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
  home.hide();
  clearShelves();
  scheduleTrim();
  loadStores(retailer).then(renderHeader);
  loadCategories(retailer);
  trolley.load(retailer).then(async () => {
    // Ask the store once per run whether we are still signed in.
    if (!state.refreshed.has(retailer) && !trolley.isBusy(retailer)) {
      state.refreshed.add(retailer);
      await trolley.refresh(retailer);
    }
    await trolley.reprice(retailer);
  });
  go(section ?? { kind: 'home' });
}

async function switchRetailer(retailer) {
  if (retailer === state.retailer) return;
  const previous = state.section;
  state.settings = await call('setRetailer', retailer);
  // A search follows you to the other store; aisles differ between stores, and so
  // does what can be asked of the specials.
  await enter(retailer, previous?.kind === 'aisle' ? null : previous?.kind === 'specials' ? { kind: 'specials' } : previous);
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

/** Has, or has not, the store's card: everything priced the other way is out of date. */
async function changeCard(retailer, on) {
  state.settings = await call('setCard', retailer, on);
  state.protein.clear();
  // The service has already repriced the saved trolley; this fetches it.
  await trolley.load(retailer).catch((error) => console.warn(error.message));
  rewards.refresh();
  if (retailer === state.retailer) go(state.section);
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

function railButton({ label, glyph, onclick, hint, ...rest }) {
  return el('button', { class: 'nav', onclick, title: hint ? `${label}: ${hint}` : label, ...rest }, glyph, el('span', { class: 'ell' }, label));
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
let railLabel = null; // the store and diet the rail was built for
let railCache = null; // cached DOM references so updateRail avoids querySelectorAll scans

const railState = () => `${state.retailer}:${dietNow()}`;

function buildRail() {
  const departments = state.categories[state.retailer];
  // Rebuilding for the same store keeps the reader's place in the aisles.
  const scrolled = railLabel === railState() ? ($('#rail .aisles')?.scrollTop ?? 0) : 0;
  railBuiltFor = departments ?? 'none';
  railLabel = railState();
  const aislesBox = el(
    'div',
    { class: 'aisles' },
    railButton({ label: 'Home', glyph: icon('home'), 'data-kind': 'home', onclick: () => go({ kind: 'home' }) }),
    railButton({ label: 'Your usuals', hint: 'things you have added to your trolley before', glyph: icon('usual'), 'data-kind': 'usuals', onclick: () => go({ kind: 'usuals' }) }),
    railButton({ label: 'Specials', hint: 'everything marked down this week', glyph: icon('special'), 'data-kind': 'specials', onclick: () => go({ kind: 'specials' }) }),
    el('p', { class: 'railLabel' }, 'Plan & save'),
    railButton({ label: 'Shopping list', hint: 'paste a list or a recipe link and GCC finds the items', glyph: icon('list'), onclick: () => tools.shoppingList() }),
    railButton({ label: 'Bundles', hint: 'save your trolley, then add it all again in one click', glyph: icon('bundle'), onclick: () => tools.bundles() }),
    railButton({ label: 'Price watch', hint: 'get a notification when something drops to your price', glyph: icon('bell'), onclick: () => tools.watches() }),
    el('p', { class: 'railLabel' }, 'Aisles'),
    (departments ?? []).map(departmentBlock),
    !departments?.length && el('p', { class: 'note' }, departments ? 'Loading aisles…' : 'Aisles unavailable'),
  );
  const foldButton = railButton({ label: 'Fold aisles', glyph: icon('left'), 'data-kind': 'fold', onclick: () => toggleFold('foldLeft') });
  $('#rail').replaceChildren(
    aislesBox,
    el(
      'div',
      { class: 'railFoot' },
      state.retailer === 'newworld' && railButton({ label: dietNow().join(', ') || 'Dietary needs', glyph: icon('leaf'), onclick: () => tools.diet() }),
      railButton({ label: 'Settings', glyph: icon('settings'), onclick: openSettings }),
      foldButton,
    ),
  );
  aislesBox.scrollTop = scrolled;
  railCache = {
    aislesBox,
    kindButtons: [...aislesBox.querySelectorAll('.nav[data-kind]')],
    depts: [...aislesBox.querySelectorAll('.dept')].map((block) => ({
      block,
      value: block.dataset.department,
      nav: block.querySelector('.nav'),
      drop: block.querySelector('.drop'),
      sub: block.querySelector('.sub'),
      aisleButtons: [...block.querySelectorAll('.sub button')],
    })),
    foldButton,
  };
}

/** Marks what is selected and open, without rebuilding, so it can animate. */
function updateRail() {
  if (!railCache) return;
  const section = state.section;
  for (const button of railCache.kindButtons) button.classList.toggle('on', button.dataset.kind === section?.kind);
  for (const entry of railCache.depts) {
    const here = section?.kind === 'aisle' && section.department === entry.value;
    const open = state.openAisles.has(aisleKey(entry.value));
    entry.block.classList.toggle('here', here);
    entry.block.classList.toggle('open', open);
    entry.nav.classList.toggle('on', here && !section.aisle);
    entry.drop?.setAttribute('aria-expanded', String(open));
    entry.sub.inert = !open || state.foldLeft;
    for (const button of entry.aisleButtons) button.classList.toggle('on', here && section.aisle === button.dataset.aisle);
  }
  railCache.foldButton.title = state.foldLeft ? 'Show aisles' : 'Fold aisles ( [ )';
}

function renderRail() {
  if (railBuiltFor !== (state.categories[state.retailer] ?? 'none') || railLabel !== railState() || !railCache?.aislesBox.isConnected) buildRail();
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
  const name = { usuals: 'Your usuals', specials: section.department ? `Specials in ${department?.name ?? section.department}` : 'Specials', search: `“${section.query}”` }[section.kind] ?? section.shelf ?? aisle?.name ?? department?.name ?? 'Aisle';
  // One step back up: from a shelf to its aisle, from an aisle to its department.
  const above = section.kind === 'specials' && section.department ? { label: 'Specials', to: null } : section.shelf ? { label: aisle?.name, to: { aisle: section.aisle } } : aisle ? { label: department.name, to: {} } : null;
  const bays = state.plan;
  // Without a card most departments turn out to have nothing, so their number would mislead.
  const count = bays ? (cardFreeSpecials() ? '' : countOf(bays.bays.length, bays.noun)) : loading && !products.length ? '' : `${total.toLocaleString()}${capped ? '+' : ''} ${total === 1 && !capped ? 'item' : 'items'}`;
  const sort = el(
    'select',
    {
      'aria-label': 'Sort by',
      onchange: (event) => {
        const wasServer = serverSort();
        state.sort = event.target.value;
        // Every shelf on an aisle page is sorted, and asked for again if the store sorts it.
        if (state.plan) {
          bayView.reload();
          renderTitle();
          return;
        }
        // The store has to be asked again to change the order it sends.
        if (wasServer || serverSort()) load();
        else renderShelves();
        renderTitle();
        renderFoot();
        if (state.sort === 'protein') rankProtein();
      },
    },
    el('option', { value: '' }, 'Most popular'),
    el('option', { value: 'price' }, 'Lowest price'),
    el('option', { value: 'unit' }, 'Best value per kg or litre'),
    // Reading nutrition is done a list at a time.
    !bays && el('option', { value: 'protein' }, 'Most protein per $'),
  );
  sort.value = state.sort;
  const diet = section.kind === 'usuals' ? [] : dietNow();
  $('#title').replaceChildren(
    above?.label
      ? el('button', { class: 'crumb', onclick: () => go(above.to ? { kind: 'aisle', department: section.department, ...above.to } : { kind: section.kind }) }, above.label, icon('right'))
      : '',
    el('h1', { class: 'ell' }, name),
    el('span', { class: 'count' }, count),
    cardFreeSpecials() && el('span', { class: 'cardChip' }, `No ${CARDS[state.retailer].name} needed`),
    diet.length
      ? el(
          'button',
          { class: `dietChip ${state.anyDiet ? 'off' : ''}`, title: state.anyDiet ? 'Filter by your dietary needs again' : 'Show everything in this list', onclick: () => setAnyDiet(!state.anyDiet) },
          icon('leaf'),
          el('span', { class: 'ell' }, state.anyDiet ? 'Showing everything' : `Only ${diet.join(', ')}`),
          state.anyDiet ? '' : icon('close'),
        )
      : '',
    el('label', { title: bays ? 'Sorts the products on each shelf' : inStoreOrder() ? 'Sorts everything in this list' : 'Sorts the items loaded so far' }, 'Sort by', sort),
  );
  // Each bay's sticky label sits just under #title; measure asynchronously to avoid forced sync reflow.
  if (bays) {
    requestAnimationFrame(() => {
      const height = $('#title').offsetHeight;
      if (height) $('#main').style.setProperty('--titleH', `${height}px`);
    });
  }
}

function setAnyDiet(on) {
  state.anyDiet = on;
  if (state.plan) bayView.reload();
  else load();
  renderTitle();
}

// ---------------------------------------------------------------- shelf layout & virtualization

const ROW_STRIDE = 368; // 338px grid-auto-rows + 30px row-gap
const VIRTUAL_THRESHOLD = 60;
const OVERSCAN_ROWS = 2;

let trimTimer = null;
function scheduleTrim() {
  if (!window.gcc?.trimMemory) return;
  clearTimeout(trimTimer);
  trimTimer = setTimeout(() => {
    trimTimer = null;
    window.gcc.trimMemory();
  }, 120);
}

let layoutMetrics = null;
let lastCompact = null;

function readLayoutMetrics() {
  const compact = window.innerWidth <= 1180;
  if (layoutMetrics && compact === lastCompact) return layoutMetrics;
  lastCompact = compact;
  const main = $('#main');
  const shelves = $('#shelves');
  const appStyle = getComputedStyle($('#app'));
  const shelfStyle = getComputedStyle(shelves);
  const mainStyle = getComputedStyle(main);
  layoutMetrics = {
    gap: parseFloat(shelfStyle.getPropertyValue('--gap')) || (compact ? 10 : 14),
    minCell: parseFloat(shelfStyle.getPropertyValue('--min-cell')) || (compact ? 168 : 184),
    openLeft: parseFloat(appStyle.getPropertyValue('--open-left')) || (compact ? 216 : 244),
    openRight: parseFloat(appStyle.getPropertyValue('--open-right')) || (compact ? 272 : 316),
    padLeft: parseFloat(mainStyle.paddingLeft) || (compact ? 16 : 22),
  };
  return layoutMetrics;
}

const shelfWindow = {
  items: [], // currently displayed ordered product array
  startIdx: 0,
  endIdx: 0,
  startRow: -1,
  endRow: -1,
  columns: 0,
  totalRows: 0,
  prunedSince: 0,
};

function clearShelves() {
  const shelves = $('#shelves');
  shelfWindow.items = [];
  shelfWindow.startIdx = 0;
  shelfWindow.endIdx = 0;
  shelfWindow.startRow = -1;
  shelfWindow.endRow = -1;
  shelfWindow.totalRows = 0;
  shelfWindow.prunedSince = 0;
  shelves.style.paddingTop = '';
  shelves.style.paddingBottom = '';
  delete shelves.dataset.count;
  shelves.replaceChildren();
  trolley.prune?.();
}

/**
 * Keeps only the visible rows (plus overscan) mounted in `#shelves` when a list
 * grows large. Incremental head/tail patching leaves already-visible cards
 * untouched in the DOM (zero re-style/re-decode flicker) while letting Chromium
 * release offscreen 400x400 decoded image bitmaps on 8GB RAM laptops.
 */
function syncShelfWindow(force = false) {
  const shelves = $('#shelves');
  const items = shelfWindow.items;
  if (shelves.hidden || !items.length) return;
  const columns = Number(shelves.dataset.columns) || 3;
  const totalRows = Math.ceil(items.length / columns);

  let startRow = 0;
  let endRow = totalRows;
  if (items.length > VIRTUAL_THRESHOLD) {
    const main = $('#main');
    const offset = shelves.offsetTop;
    const viewTop = main.scrollTop - offset;
    const viewHeight = main.clientHeight || window.innerHeight;
    startRow = Math.max(0, Math.floor(viewTop / ROW_STRIDE) - OVERSCAN_ROWS);
    endRow = Math.min(totalRows, Math.ceil((viewTop + viewHeight) / ROW_STRIDE) + OVERSCAN_ROWS);
  }

  if (!force && startRow === shelfWindow.startRow && endRow === shelfWindow.endRow && columns === shelfWindow.columns && totalRows === shelfWindow.totalRows) return;

  const nextStart = startRow * columns;
  const nextEnd = Math.min(items.length, endRow * columns);
  const prevStart = shelfWindow.startIdx;
  const prevEnd = shelfWindow.endIdx;

  // Fast incremental patch when the new window overlaps the currently mounted range.
  const canPatch = !force && prevEnd > prevStart && columns === shelfWindow.columns && nextStart < prevEnd && nextEnd > prevStart;
  if (canPatch) {
    let removed = 0;
    // Trim leading nodes that scrolled above the window
    for (let i = prevStart; i < nextStart; i++) {
      shelves.firstElementChild?.remove();
      removed++;
    }
    // Trim trailing nodes that scrolled below the window
    for (let i = prevEnd; i > nextEnd; i--) {
      shelves.lastElementChild?.remove();
      removed++;
    }
    // Prepend newly visible leading nodes (scrolling up)
    if (nextStart < prevStart) {
      const lead = document.createDocumentFragment();
      for (let i = nextStart; i < prevStart; i++) lead.append(shelfItem(items[i]));
      shelves.prepend(lead);
    }
    // Append newly visible trailing nodes (scrolling down)
    if (nextEnd > prevEnd) {
      const tail = document.createDocumentFragment();
      for (let i = prevEnd; i < nextEnd; i++) tail.append(shelfItem(items[i]));
      shelves.append(tail);
    }
    shelfWindow.prunedSince += removed;
    if (shelfWindow.prunedSince >= 48) {
      shelfWindow.prunedSince = 0;
      trolley.prune?.();
    }
  } else {
    const fragment = document.createDocumentFragment();
    for (let i = nextStart; i < nextEnd; i++) fragment.append(shelfItem(items[i]));
    shelves.replaceChildren(fragment);
    if (prevEnd > prevStart) trolley.prune?.();
    shelfWindow.prunedSince = 0;
  }

  shelfWindow.startIdx = nextStart;
  shelfWindow.endIdx = nextEnd;
  shelfWindow.startRow = startRow;
  shelfWindow.endRow = endRow;
  shelfWindow.columns = columns;
  shelfWindow.totalRows = totalRows;

  shelves.style.paddingTop = startRow > 0 ? `${startRow * ROW_STRIDE}px` : '';
  shelves.style.paddingBottom = endRow < totalRows ? `${(totalRows - endRow) * ROW_STRIDE}px` : '';
}

function appendShelves(fresh) {
  if (!fresh.length) return;
  const shelves = $('#shelves');
  shelfWindow.items.push(...fresh);
  shelves.dataset.count = String(shelfWindow.items.length);
  if (shelfWindow.items.length <= VIRTUAL_THRESHOLD) {
    const fragment = document.createDocumentFragment();
    for (const product of fresh) fragment.append(shelfItem(product));
    shelves.append(fragment);
    shelfWindow.endIdx = shelfWindow.items.length;
    shelfWindow.totalRows = Math.ceil(shelfWindow.items.length / (Number(shelves.dataset.columns) || 3));
    shelfWindow.endRow = shelfWindow.totalRows;
    return;
  }
  syncShelfWindow(false);
}

/**
 * The number of shelves across depends only on the window, worked out as if both
 * side panels were open. Folding a panel just gives each product more room, so
 * nothing moves to another row and the reader keeps their place.
 */
function fitColumns() {
  const main = $('#main');
  const shelves = $('#shelves');
  const { gap, minCell, openLeft, openRight, padLeft } = readLayoutMetrics();
  const scrollbar = 10;
  const room = window.innerWidth - 10 - openLeft - openRight - 2 * padLeft - scrollbar;
  const columns = Math.max(1, Math.floor((room + gap) / (minCell + gap)));
  const before = Number(shelves.dataset.columns);
  if (columns === before) return;
  // After a window resize, keep the same product at the top of the view. Only
  // for a list that is showing: elsewhere this would move the reader's place.
  const anchored = before && !shelves.hidden && shelfWindow.items.length > 0;
  const into = anchored ? main.scrollTop - shelves.offsetTop : 0;
  shelves.dataset.columns = columns;
  shelves.style.setProperty('--columns', columns);
  if (anchored && into > 0) {
    const first = Math.floor(into / ROW_STRIDE) * before;
    main.scrollTop = shelves.offsetTop + Math.floor(first / columns) * ROW_STRIDE + (into % ROW_STRIDE);
  }
  if (shelfWindow.items.length > VIRTUAL_THRESHOLD) syncShelfWindow(true);
}

function shelfItem(product) {
  const flag = flagFor(product);
  const grams = state.sort === 'protein' ? state.protein.get(proteinKey(product)) : undefined;
  const protein = grams === undefined ? '' : grams === null ? 'No protein figure' : `${grams}g protein per $`;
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
      el('div', { class: 'meta ell', title: metaFor(product) }, protein ? [el('b', {}, protein), product.size ? ` · ${product.size}` : ''] : metaFor(product)),
    ),
  );
}

function sorted(products) {
  if (!state.sort || storeOrderFits()) return products;
  if (state.sort === 'protein') {
    const grams = (product) => state.protein.get(proteinKey(product)) ?? -1;
    return [...products].sort((a, b) => grams(b) - grams(a));
  }
  const key = (product) => (state.sort === 'price' ? product.priceCents : product.unitPrice?.cents) ?? Infinity;
  const unknown = (product) => Number(key(product) === Infinity);
  const group = (product) => (state.sort === 'unit' ? (product.unitPrice?.per ?? '') : '');
  return [...products].sort((a, b) => unknown(a) - unknown(b) || group(a).localeCompare(group(b)) || key(a) - key(b));
}

function renderShelves() {
  const { products, loading } = state.listing;
  const shelves = $('#shelves');
  fitColumns();
  if (loading && !products.length) {
    clearShelves();
    shelves.replaceChildren(...Array.from({ length: 12 }, () => el('div', { class: 'item ghost' })));
    return;
  }
  const ordered = sorted(products);
  shelfWindow.items = [...ordered];
  shelfWindow.startIdx = 0;
  shelfWindow.endIdx = 0;
  shelfWindow.startRow = -1;
  shelfWindow.endRow = -1;
  shelves.dataset.count = String(ordered.length);
  if (!ordered.length) {
    shelves.style.paddingTop = '';
    shelves.style.paddingBottom = '';
    shelves.replaceChildren();
    trolley.prune?.();
    return;
  }
  syncShelfWindow(true);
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
  } else if (!products.length && section.kind !== 'usuals' && dietNow().length && !state.anyDiet) {
    foot.replaceChildren(
      el('h2', {}, `Nothing here is tagged ${dietNow().join(', ')}`),
      el('p', { class: 'note' }, 'That does not mean nothing is suitable: much fresh food has no tags at all.'),
      el('button', { class: 'solid', onclick: () => setAnyDiet(true) }, 'Show everything'),
    );
  } else if (!products.length && !hasMore && cardFreeSpecials()) {
    foot.replaceChildren(...noCardSpecials());
  } else if (!products.length && !hasMore) {
    foot.replaceChildren(
      el('h2', {}, section.kind === 'usuals' ? 'Nothing here yet' : 'No products found'),
      el('p', { class: 'note' }, section.kind === 'usuals' ? 'Things you add to your trolley are kept here for next time.' : 'Try a different word or aisle.'),
      section.kind === 'usuals' ? el('button', { class: 'solid', onclick: () => go({ kind: 'specials' }) }, 'See this week’s specials') : '',
    );
  } else {
    foot.replaceChildren(
      cardFreeSpecials() && el('p', { class: 'note' }, `Showing only specials open to everyone. Ones that need ${CARDS[state.retailer].a} are left out.`),
      hasMore ? el('button', { class: 'solid', onclick: () => load({ more: true }) }, 'Show more') : '',
    );
  }
}

/** Specials, for someone with no card: most of what is on special needs one. */
const cardFreeSpecials = () => state.section?.kind === 'specials' && !hasCard(state.settings, state.retailer);

function noCardSpecials() {
  const { a } = CARDS[state.retailer];
  return [
    el('h2', {}, `No specials without ${a}`),
    el('p', { class: 'note' }, `Every special we found at ${NAMES[state.retailer]} needs the card. If you have one, switch it on in Settings.`),
    el('button', { class: 'solid', onclick: () => openSettings() }, 'Open Settings'),
  ];
}

// ---------------------------------------------------------------- start

new IntersectionObserver(
  ([entry]) => {
    // A list sorted here reshuffles when it grows, which looks like being thrown
    // back to the top, so that only happens when asked.
    if (entry.isIntersecting && inStoreOrder() && state.listing.hasMore && !state.listing.loading && !state.listing.error) load({ more: true });
  },
  { root: $('#main'), rootMargin: '0px 0px 500px 0px' },
).observe($('#listFoot'));

let scrollFrame = 0;
$('#main').addEventListener(
  'scroll',
  () => {
    if (shelfWindow.items.length <= VIRTUAL_THRESHOLD || scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      syncShelfWindow(false);
    });
  },
  { passive: true },
);

let resizeFrame = 0;
window.addEventListener('resize', () => {
  if (resizeFrame) return;
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = 0;
    fitColumns();
    home.measure();
    bayView.measure();
  });
});
// Coming back after a while, saved prices may have moved on.
window.addEventListener('focus', () => {
  if (state.settings?.retailer && state.refreshed.has(state.retailer)) trolley.reprice(state.retailer);
});
$('#brand').addEventListener('click', () => go({ kind: 'home' }));
$('.searchIcon').replaceWith(icon('search'));
$('#searchForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const query = $('#query').value.trim();
  if (query) go({ kind: 'search', query });
});
document.addEventListener('keydown', (event) => {
  if (event.target?.closest?.('input, select, textarea') || document.querySelector('dialog[open]') || event.ctrlKey || event.metaKey) return;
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
