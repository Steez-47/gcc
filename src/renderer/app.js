// Shopping screen: header, aisles and shelves. One store at a time.

import { baysFor, countOf } from '../core/bays.js';
import { CARDS, hasCard } from '../core/cards.js';
import { columnsFor } from '../core/layout.js';
import { CLEARANCE, SHOP_NAMES } from '../core/shops.js';
import { storeChosen } from '../core/storechoice.js';
import { createAisle } from './aisle.js';
import { createAssistantView } from './assistant.js';
import { createDataDialog, createDetail, metaFor, openPicker, shelfFlag, showWelcome } from './dialogs.js';
import { announceUpdate } from './help.js';
import { createHome } from './home.js';
import { appendPage, emptyListing, readProtein } from './listing.js';
import { getDensity, setDensity } from './look.js';
import { anchorAt, createNavigation, offsetFor } from './navigation.js';
import { createRewards } from './rewards.js';
import { bindSearch } from './search.js';
import { createSettings } from './settings.js';
import { createTitleBar } from './titlebar.js';
import { createTools } from './tools.js';
import { createTrolleyPanel } from './trolley.js';
import { createUpdateButton } from './update.js';
import { $, NAMES, RETAILERS, call, departmentIcon, dollars, el, icon, isOutage, picture, price, storeDown, toast, undoLast } from './ui.js';
import { createShelfChunks } from './shelves.js';

const remembered = (key) => {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
};

// New World and the clearance shops can be asked for one department's specials.
const SPECIALS_BY_DEPARTMENT = { newworld: true, [CLEARANCE]: true };

const state = {
  retailer: 'woolworths',
  settings: null,
  stores: { woolworths: [], newworld: [], [CLEARANCE]: [] },
  categories: {},
  section: null, // { kind: 'home' | 'assistant' | 'usuals' | 'specials' | 'aisle' | 'search', department, aisle, shelf, query, multibuy }
  plan: null, // the bays an aisle page is made of, or null when the page is one list
  waitingForAisles: false, // the page is an aisle that cannot be laid out until the aisles arrive
  listing: emptyListing(),
  ticket: 0,
  sort: '',
  anyDiet: false, // set to look past your dietary needs in the list on screen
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
  onCompare: () => tools.compare(),
  onBundles: () => tools.bundles(),
  onTake: () => tools.take(),
  onStoreChanged: async (retailer) => {
    state.settings = await call('getSettings');
    delete state.categories[retailer];
    // Prices have changed, so the page reloads, but it stays the same page.
    if (retailer === state.retailer) await reopen(retailer);
  },
});
// Rewards belong to the Everyday Rewards card, so they go when the shopper has none.
const rewards = createRewards({ trolley, enabled: () => hasCard(state.settings, 'woolworths') });
// Your usuals come from the store account, so that page follows signing in and out.
let usualsFor;
const accountSession = () => trolley.account(state.retailer)?.session;
const signedIn = () => Boolean(trolley.account(state.retailer)?.signedIn);
state.onTrolley = () => {
  renderAccount();
  if (state.section?.kind === 'usuals' && usualsFor !== accountSession() && trolley.settled(state.retailer)) load();
  rewards.sync(state.retailer);
  home.onTrolley();
  tools.onTrolley();
  assistant.onTrolley();
};

const openDetail = createDetail({
  trolley,
  viewing: () => state.retailer,
  settings: () => state.settings,
  async shopAt(retailer, product) {
    await switchRetailer(retailer);
    openDetail(product);
  },
  storeNote: (retailer, after) => defaultPricesNote(retailer, after),
});
const assistant = createAssistantView({
  state,
  trolley,
  openDetail: (product) => openDetail(product),
  openSettings: () => openSettings('assistant'),
});
const openSettings = createSettings({
  state,
  storeLabel: (retailer) => storeLabel(retailer),
  loadStores: (retailer) => loadStores(retailer),
  chooseStore: (retailer, after) => chooseStore(retailer, after),
  changeCard: (retailer, on) => changeCard(retailer, on),
  changeClearance: (on) => changeClearance(on),
  toggleFold,
  openData: createDataDialog(),
  assistantPanel: () => assistant.settingsPanel(),
});
const tools = createTools({
  shopAt: switchRetailer,
  state,
  trolley,
  storeNote: (retailer, after) => defaultPricesNote(retailer, after),
  storeLabel: (retailer) => chosenStoreName(retailer) ?? '',
  departments: (retailer) => (state.categories[retailer] ?? []).map((department) => department.name),
  openDetail: (product) => openDetail(product),
  async onDiet(tags) {
    state.settings = await call('setDiet', tags);
    go(state.section);
  },
  async onFilters(tags) {
    state.settings = await call('setFilters', tags);
    go(state.section);
  },
});
const home = createHome({
  state,
  trolley,
  rewards,
  openDetail: (product) => openDetail(product),
  go: (section) => go(section),
  openList: () => tools.shoppingList(),
  openWatches: () => tools.watches(),
  shopAt: (retailer) => switchRetailer(retailer),
  reload: () => enter(state.retailer),
});

const bayView = createAisle({
  state,
  trolley,
  openDetail: (product) => openDetail(product),
  go: (section) => go(section),
  order: (products) => sorted(products),
  serverSort: () => serverSort(),
  // Why a page of bays turned out to have nothing on it, where there is a reason.
  emptyPage: () => (noClearanceSpecials() ? clearanceSpecialsOff() : dietNow().length && !state.anyDiet ? filteredOut() : multibuysOnly() ? noMultibuys() : cardFreeSpecials() ? noCardSpecials() : null),
  // A short page of multibuys needs explaining, even when something is on it.
  bayNote: () => (multibuysOnly() && cardFreeSpecials() ? [cardFreeNote()] : clearanceSpecialsNote()),
  shopAt: (retailer) => switchRetailer(retailer),
  onNotice: (notice) => {
    state.listing.notice = notice;
    renderStoreNotice();
  },
});

// New World's dietary needs, or the Clearance tab's filters: each thins out every list.
const dietNow = () => (state.retailer === 'newworld' ? (state.settings.diet ?? []) : onClearance() ? (state.settings.clearanceFilters ?? []) : []);
const multibuysOnly = () => state.section?.kind === 'specials' && Boolean(state.section.multibuy);
const onClearance = () => state.retailer === CLEARANCE;
// New World sorts the whole result itself; otherwise only what has loaded is sorted.
// Multibuys all load at once, so sorting them here saves reading them again.
// The clearance shops can put the cheapest first, though not by unit price.
const serverSort = () =>
  state.section?.kind !== 'usuals' && !multibuysOnly() && (state.sort === 'price' || state.sort === 'unit') && (state.retailer === 'newworld' || (onClearance() && state.sort === 'price'));
// New World's own price order counts card prices, which are not the ones shown to someone without a card.
// CrackerJack's goes by the price before a special, so what has loaded is sorted again here.
const storeOrderFits = () => serverSort() && !onClearance() && hasCard(state.settings, state.retailer);
// Whether more products simply go on the end of what is showing.
const inStoreOrder = () => !state.sort || storeOrderFits();

// Move only the visible pane, never thousands of individual products. A quick
// second navigation replaces the first animation without delaying the action.
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const foldTiming = { duration: 420, easing: 'cubic-bezier(0.25, 0.6, 0.3, 1)' };
function reveal(pane, offset, timing = { duration: 240, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }) {
  if (reducedMotion.matches) return;
  for (const animation of pane.getAnimations()) if (animation.id === 'reveal') animation.cancel();
  pane.animate([{ opacity: 0.72, translate: offset }, { opacity: 1, translate: '0 0' }], {
    id: 'reveal',
    ...timing,
  });
}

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
  // Classic measures after its slide. Glass lays out once and slides the
  // contents into place without recalculating shelf widths on every frame.
  if (!$('#app').getAnimations().some((animation) => animation.transitionProperty === 'grid-template-columns')) {
    measureRows();
    const left = key === 'foldLeft';
    reveal(left ? $('#rail') : $('#cart'), left ? '-12px 0' : '12px 0', foldTiming);
    reveal($('#main'), left === state[key] ? '12px 0' : '-12px 0', foldTiming);
  }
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
    if (!isOutage(error.message)) toast(`${NAMES[retailer]} stores: ${error.message}`);
  }
}

/** The chosen store by name, or null while the chain is still on its default prices. */
const chosenStoreName = (retailer) => (storeChosen(state.settings, retailer) ? storeLabel(retailer) || 'Store chosen' : null);

/** Said wherever a price is compared with one from a store nobody chose. */
function defaultPricesNote(retailer, after) {
  if (retailer === CLEARANCE || storeChosen(state.settings, retailer)) return null;
  return el(
    'p',
    { class: 'note defaultPrices' },
    `These ${NAMES[retailer]} prices are for a default area. `,
    el('button', { class: 'link', onclick: () => chooseStore(retailer, after) }, `Choose your ${NAMES[retailer]}`),
  );
}

const dismissedNotices = new Set(); // Per store, until GCC is next opened.

/** Other-store prices carry their own notice beside the comparison. */
function renderStoreNotice() {
  const box = $('#storeNotice');
  if (onClearance()) {
    // Said when one of the two shops could not be reached, so the list is only the other's.
    const { notice } = state.listing;
    box.hidden = !notice;
    box.replaceChildren(...(notice ? [el('p', {}, notice)] : []));
    return;
  }
  const { retailer } = state;
  box.hidden = dismissedNotices.has(retailer) || storeChosen(state.settings, retailer);
  if (box.hidden) return box.replaceChildren();
  box.replaceChildren(
    icon('pin'),
    el('p', {}, 'Showing default area prices'),
    el('button', { class: 'link', onclick: () => chooseStore(retailer) }, 'Choose store'),
    el('button', {
      class: 'dismiss',
      title: 'Dismiss until next launch',
      onclick: () => {
        dismissedNotices.add(retailer);
        renderStoreNotice();
      },
    }, icon('close')),
  );
}

function resetListing() {
  const hadNotice = state.listing.notice;
  state.listing = emptyListing();
  if (hadNotice) renderStoreNotice();
}

const loadingAisles = new WeakSet();

async function loadCategories(retailer) {
  if (state.categories[retailer]) return;
  // A location change discards this placeholder. Its old request must not
  // replace the new store’s aisles or clear their loading state.
  const waiting = [];
  state.categories[retailer] = waiting;
  loadingAisles.add(waiting);
  try {
    const categories = await call('categories', retailer);
    if (state.categories[retailer] !== waiting) return;
    state.categories[retailer] = categories;
  } catch (error) {
    if (state.categories[retailer] !== waiting) return;
    delete state.categories[retailer];
    if (!isOutage(error.message)) toast(`${NAMES[retailer]} aisles: ${error.message}`);
  }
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
  if (!more) resetListing();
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
      usualsFor = accountSession();
      const [products, removed] = await Promise.all([call('usuals', retailer), call('removedUsuals', retailer)]);
      listing.removed = removed;
      result = { products, total: products.length, page: 1, hasMore: false };
    } else {
      const options = { page: more ? listing.page + 1 : 1, anyDiet: state.anyDiet };
      if (serverSort()) options.sort = state.sort;
      if (section.kind === 'search') options.query = section.query;
      if (section.kind === 'specials') Object.assign(options, { specials: true, department: section.department, multibuy: section.multibuy });
      if (section.kind === 'aisle') Object.assign(options, { department: section.department, aisle: section.aisle, shelf: section.shelf });
      result = await call('list', retailer, options);
    }
    if (ticket !== state.ticket) return;
    const fresh = appendPage(listing, result);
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
  if (onClearance()) renderStoreNotice();
  if (again && ticket === state.ticket) load({ more: true });
}

/** Redraws the usuals where they are, so the reader keeps their place. */
function showUsuals() {
  renderShelves();
  renderTitle();
  renderFoot();
}

async function removeUsual(product) {
  const { retailer, ticket, listing } = state;
  try {
    const removed = await call('removeUsual', retailer, product);
    home.usualsChanged();
    toast(`Removed ${product.name} from your usuals`, { label: 'Undo', run: () => restoreUsual(retailer, product.id) });
    if (ticket !== state.ticket) return;
    const products = listing.products.filter((entry) => entry.id !== product.id);
    Object.assign(listing, { products, total: products.length, removed });
    showUsuals();
  } catch (error) {
    toast(error.message);
  }
}

async function restoreUsual(retailer, id) {
  try {
    await call('restoreUsual', retailer, id);
    home.usualsChanged();
    if (retailer !== state.retailer || state.section?.kind !== 'usuals') return;
    const { ticket, listing } = state;
    // Asked for again, which puts it back where it was in the list.
    const [products, removed] = await Promise.all([call('usuals', retailer), call('removedUsuals', retailer)]);
    if (ticket !== state.ticket) return;
    Object.assign(listing, { products, total: products.length, removed });
    showUsuals();
  } catch (error) {
    toast(error.message);
  }
}

/** What has been taken off the usuals, so that it can be put back later. */
function removedList() {
  const { listing } = state;
  if (state.section?.kind !== 'usuals' || !listing.removed?.length) return null;
  return el(
    'details',
    { class: 'removed', open: listing.removedOpen, ontoggle: (event) => (listing.removedOpen = event.target.open) },
    el('summary', {}, `Removed from your usuals (${listing.removed.length})`),
    el(
      'ul',
      {},
      listing.removed.map((product) =>
        el(
          'li',
          {},
          el('span', { class: 'ell', title: product.name }, product.name),
          el('small', {}, product.size),
          el('button', { type: 'button', class: 'link', onclick: () => restoreUsual(state.retailer, product.id), 'aria-label': `Put ${product.name} back in your usuals` }, 'Put back'),
        ),
      ),
    ),
  );
}

let ranking = null;

/** Reads nutrition for the loaded items, a few at a time, then reorders them. */
async function rankProtein() {
  const { ticket, retailer, listing } = state;
  if (ranking === ticket || !listing.products.length) return;
  ranking = ticket;
  const current = () => ticket === state.ticket && state.sort === 'protein';
  try {
    await readProtein(listing, {
      current,
      read: (batch) => call('protein', retailer, batch),
      progress(done, total) {
        const status = $('#title .count');
        if (status) status.textContent = `Reading nutrition: ${done} of ${total}`;
      },
    });
    if (!current()) return;
    renderShelves();
    renderTitle();
  } catch (error) {
    if (!current()) return;
    renderTitle();
    toast(`Nutrition: ${error.message}`, { label: 'Try again', run: () => current() && rankProtein() });
  } finally {
    if (ranking === ticket) ranking = null;
  }
}

const planFor = (section) =>
  noClearanceSpecials() ? null : baysFor(state.categories[state.retailer], section, { specialsByDepartment: SPECIALS_BY_DEPARTMENT[state.retailer] });

/** Whether `section` would be laid out as bays, if only the aisles had arrived. */
const couldBeBays = (section) =>
  !noClearanceSpecials() && ((section.kind === 'aisle' && !section.shelf) || (section.kind === 'specials' && !section.department && SPECIALS_BY_DEPARTMENT[state.retailer]));

// A store, account, card or filter change invalidates the old prices and order.
const pageContext = () => JSON.stringify([
  state.retailer, state.settings.stores[state.retailer], accountSession(), hasCard(state.settings, state.retailer), dietNow(),
]);
const navigation = createNavigation(() => {
  const { section, sort, anyDiet, listing } = state;
  const top = $('#main').scrollTop;
  const entry = { section, sort, anyDiet, top, context: pageContext() };
  if (state.plan) entry.bays = bayView.position();
  else if (section.kind === 'home') {
    if (top) entry.snapshot = home.snapshot();
  } else if (section.kind !== 'usuals' && listing.products.length && listing.products.length <= 1000 && !listing.error) {
    const shelves = $('#shelves');
    entry.anchor = anchorAt(top - shelves.offsetTop, Number(shelves.dataset.columns), readLayoutMetrics().stride);
    // An in-flight next page is ignored when leaving. Show more must be usable
    // on return, even if that request never completed.
    entry.snapshot = { started: listing.started, listing: { ...listing, loading: false } };
  }
  return entry;
});

/** Another store, or store location, has other aisles, so there is nothing to go back to. */
function forgetVisited() {
  navigation.clear();
  state.section = null;
}

function travel(forward = false) {
  const page = navigation.move(forward);
  if (!page) return;
  const same = page.context === pageContext();
  go(page.section, { anyDiet: same && page.anyDiet, revisit: same ? page : {}, sort: page.sort });
}

function go(section, { anyDiet = false, revisit, sort = state.sort } = {}) {
  const from = state.section;
  if (!revisit && from && JSON.stringify(from) !== JSON.stringify(section)) navigation.visit();
  state.sort = sort; // after the page being left has been noted with its own
  $('#back').disabled = !navigation.hasBack();
  state.section = section;
  state.anyDiet = anyDiet;
  state.plan = null;
  state.waitingForAisles = false;
  if (section.aisle) state.openAisles.add(aisleKey(section.department));
  $('#main').scrollTop = 0;
  if (from !== section) reveal($('#main'), '0 10px');
  $('#recent').hidden = true;
  $('#query').value = section.kind === 'search' ? section.query : '';
  const atHome = section.kind === 'home';
  const asking = section.kind === 'assistant';
  for (const id of ['#title', '#shelves', '#listFoot']) $(id).hidden = atHome || asking;
  $('#home').hidden = !atHome;
  if (!atHome) home.hide();
  if (!asking) assistant.hide();
  bayView.hide();
  renderRail();
  requestAnimationFrame(showCurrentAisle);
  if (atHome || asking) {
    state.ticket++;
    resetListing();
    clearShelves();
    $('#title').replaceChildren();
    $('#listFoot').replaceChildren();
    if (asking) assistant.show();
    else {
      home.show(revisit?.snapshot);
      if (revisit?.snapshot) $('#main').scrollTop = revisit.top;
    }
    return;
  }
  state.plan = planFor(section);
  if (state.plan || (couldBeBays(section) && loadingAisles.has(state.categories[state.retailer]))) {
    // One list at a time: this page is bays, or will be as soon as the aisles are known.
    state.ticket++;
    resetListing();
    clearShelves();
    $('#shelves').hidden = true;
    $('#listFoot').hidden = true;
    // Each shelf is sorted on its own, and protein is only worked out for a list.
    if (state.sort === 'protein') state.sort = '';
    if (state.plan) bayView.show(state.plan, revisit?.bays);
    else {
      state.waitingForAisles = true;
      bayView.waiting();
    }
    renderTitle();
    if (revisit?.bays) $('#main').scrollTop = revisit.top;
    return;
  }
  if (revisit?.snapshot?.listing) {
    state.ticket++;
    state.listing = revisit.snapshot.listing;
    renderTitle();
    renderShelves();
    renderFoot();
    if (onClearance()) renderStoreNotice();
    const { anchor } = revisit;
    const shelves = $('#shelves');
    $('#main').scrollTop = anchor ? shelves.offsetTop + offsetFor(anchor, Number(shelves.dataset.columns), readLayoutMetrics().stride) : revisit.top;
    if (state.sort === 'protein') rankProtein();
    return;
  }
  load(); // clears the old list before its title is redrawn
  renderTitle();
}

/** Shows a store from the top, on its home page unless told otherwise. */
async function enter(retailer, section) {
  if (retailer !== state.retailer) forgetVisited();
  state.retailer = retailer;
  resetListing();
  state.ticket++;
  // Protein is not known for clearance stock.
  if (retailer === CLEARANCE && state.sort === 'protein') state.sort = '';
  renderFrame();
  renderHeader();
  renderRail();
  home.hide();
  clearShelves();
  // The clearance shops have no store to pick and no account.
  if (retailer !== CLEARANCE) loadStores(retailer).then(renderHeader);
  loadCategories(retailer);
  trolley.load(retailer).then(async () => {
    // Ask the store once per run whether we are still signed in.
    if (retailer !== CLEARANCE && !state.refreshed.has(retailer) && !trolley.isBusy(retailer)) {
      state.refreshed.add(retailer);
      await trolley.refresh(retailer, { quiet: true });
    }
    if (retailer === CLEARANCE) state.refreshed.add(retailer);
    await trolley.reprice(retailer);
  });
  go(section ?? { kind: 'home' });
}

async function switchRetailer(retailer) {
  if (retailer === state.retailer) return;
  const previous = state.section;
  state.settings = await call('setRetailer', retailer);
  // A search follows you to the other store; aisles differ between stores, and so
  // does what can be asked of the specials. Clearance has no usuals.
  const kept = previous?.kind === 'aisle' ? null : previous?.kind === 'specials' ? { kind: 'specials', multibuy: previous.multibuy } : previous;
  await enter(retailer, retailer === CLEARANCE && kept?.kind === 'usuals' ? null : kept);
}

/** After a change of store location: the same page again, unless it is an aisle the new one may not have. */
function reopen(retailer) {
  const section = state.section?.kind === 'aisle' ? null : state.section;
  forgetVisited();
  return enter(retailer, section);
}

function chooseStore(retailer, after) {
  loadStores(retailer).then(() =>
    openPicker({
      retailer,
      stores: state.stores[retailer],
      selected: state.settings.stores[retailer],
      async reload() {
        await loadStores(retailer);
        return state.stores[retailer];
      },
      async onPick(id) {
        try {
          state.settings = await call('setStore', retailer, id);
        } catch (error) {
          toast(error.message);
          state.settings = await call('getSettings');
        }
        delete state.categories[retailer];
        // Settings can change the other store's location without switching to it.
        if (retailer === state.retailer) await reopen(retailer);
        else renderHeader();
        after?.();
      },
    }),
  );
}

/** Has, or has not, the store's card: everything priced the other way is out of date. */
async function changeCard(retailer, on) {
  state.settings = await call('setCard', retailer, on);
  // The service has already repriced the saved trolley; this fetches it.
  await trolley.load(retailer).catch((error) => console.warn(error.message));
  rewards.refresh();
  if (retailer === state.retailer) go(state.section);
}

/** Shows or hides the experimental Clearance tab, from Settings. */
async function changeClearance(on) {
  state.settings = await call('setClearance', on);
  // Turned off while looking at it: back to the supermarket.
  if (!on && onClearance()) await enter(state.settings.retailer);
  else renderHeader();
  trolley.renderPanel();
  // Whether Ask GCC may be given the clearance shops goes with it.
  assistant.onSettings();
}

// ---------------------------------------------------------------- header

function renderFrame() {
  $('#app').className = [state.retailer, state.foldLeft && 'foldLeft', state.foldRight && 'foldRight'].filter(Boolean).join(' ');
}

/** The experimental third tab: two clearance shops searched as one. */
function clearanceTab() {
  const active = onClearance();
  return el(
    'button',
    {
      class: active ? 'on' : '',
      'data-retailer': CLEARANCE,
      'aria-pressed': String(active),
      title: `${active ? '' : 'Search '}${Object.values(SHOP_NAMES).join(' and ')}${active ? '' : ' together'}`,
      onclick: () => (active ? go({ kind: 'home' }) : switchRetailer(CLEARANCE)),
    },
    el('b', {}, NAMES[CLEARANCE]),
    el('small', {}, el('span', { class: 'ell' }, 'Experimental')),
  );
}

function renderHeader() {
  $('#storeTabs').replaceChildren(
    ...RETAILERS.map((retailer) => {
      const active = retailer === state.retailer;
      const label = storeChosen(state.settings, retailer) ? storeLabel(retailer) : '';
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
        (active || label) && el('small', {}, el('span', { class: 'ell' }, label || 'Choose store'), active && icon('down')),
      );
    }),
    ...(state.settings.clearance ? [clearanceTab()] : []),
  );
  $('#query').placeholder = `Search ${NAMES[state.retailer]}`;
  $('#query').setAttribute('aria-label', onClearance() ? `Search ${Object.values(SHOP_NAMES).join(' and ')}` : $('#query').placeholder);
  renderStoreNotice();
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
  if (retailer === CLEARANCE) return box.replaceChildren();
  if (!account?.signedIn) {
    box.replaceChildren(el('button', { title: 'Sign in', onclick: () => trolley.signIn(retailer), disabled: trolley.isBusy(retailer) }, icon('user'), el('span', {}, 'Sign in')));
    return;
  }
  const menu = el(
    'div',
    { class: 'menu', hidden: true },
    el('p', {}, `Signed in to ${NAMES[retailer]}`),
    el('button', { onclick: () => ((menu.hidden = true), trolley.refresh(retailer)) }, 'Reload trolley from account'),
    el('button', { onclick: () => ((menu.hidden = true), trolley.signOut(retailer)) }, 'Sign out'),
  );
  box.replaceChildren(el('button', { class: 'in', title: account.name || 'Account', onclick: () => (menu.hidden = !menu.hidden) }, icon('user'), el('span', { class: 'ell' }, account.name || 'Account')), menu);
}

// ---------------------------------------------------------------- aisles

const aisleKey = (department) => `${state.retailer}:${department}`;

function railButton({ label, glyph, onclick, hint, ...rest }) {
  return el('button', { class: 'nav', onclick, 'aria-label': label, title: hint ? `${label}: ${hint}` : label, ...rest }, glyph, el('span', { class: 'ell' }, label));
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
        glyph: departmentIcon(department),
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
  const scrolled = railLabel === railState() ? (railCache?.aislesBox.scrollTop ?? $('#rail .aisles')?.scrollTop ?? 0) : 0;
  railBuiltFor = departments ?? 'none';
  railLabel = railState();
  const aislesBox = el(
    'div',
    { class: 'aisles' },
    railButton({ label: 'Home', glyph: icon('home'), 'data-kind': 'home', onclick: () => go({ kind: 'home' }) }),
    // Usuals come from a supermarket account.
    !onClearance() && railButton({ label: 'Your usuals', hint: 'things you have bought before', glyph: icon('usual'), 'data-kind': 'usuals', onclick: () => go({ kind: 'usuals' }) }),
    railButton({ label: 'Specials', hint: 'everything marked down this week', glyph: icon('special'), 'data-kind': 'specials', onclick: () => go({ kind: 'specials' }) }),
    railButton({ label: 'Ask GCC', hint: 'an assistant that runs on your ChatGPT plan', glyph: icon('spark'), 'data-kind': 'assistant', onclick: () => go({ kind: 'assistant' }) }),
    el('p', { class: 'railLabel' }, 'Plan & save'),
    el(
      'div',
      { class: 'planRow' },
      railButton({ label: 'List', title: 'Shopping list: paste a list or a recipe link and GCC finds the items', 'aria-label': 'Shopping list', glyph: icon('list'), onclick: () => tools.shoppingList() }),
      railButton({ label: 'Bundles', hint: 'save your trolley, then add it all again in one click', glyph: icon('bundle'), onclick: () => tools.bundles() }),
      railButton({ label: 'Watch', title: 'Price watch: get a notification when something drops to your price', 'aria-label': 'Price watch', glyph: icon('bell'), onclick: () => tools.watches() }),
    ),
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
      // Only an icon shows, so it is lit while a diet is filtering what you see.
      state.retailer === 'newworld' && railButton({ label: dietNow().join(', ') || 'Dietary needs', class: dietNow().length ? 'nav lit' : 'nav', glyph: icon('leaf'), onclick: () => tools.diet() }),
      onClearance() && railButton({ label: dietNow().join(', ') || 'Filters', class: dietNow().length ? 'nav lit' : 'nav', glyph: icon('filter'), onclick: () => tools.filters() }),
      railButton({ label: 'Settings', 'data-kind': 'settings', glyph: icon('settings'), onclick: openSettings }),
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

// Following a link in a shelf can select an aisle below the fold. Wait for
// the department to expand so the selected button has its final position.
async function showCurrentAisle() {
  const button = $('#rail [aria-current="page"]');
  if (!button) return;
  const sub = button.closest('.sub');
  if (sub) await Promise.allSettled(sub.getAnimations().map((animation) => animation.finished));
  if (button.isConnected && button.hasAttribute('aria-current')) {
    button.scrollIntoView({ block: 'nearest', behavior: reducedMotion.matches ? 'instant' : 'smooth' });
  }
}

function markCurrent(button, current) {
  button.classList.toggle('on', current);
  if (current) button.setAttribute('aria-current', 'page');
  else button.removeAttribute('aria-current');
}

/** Marks what is selected and open, without rebuilding, so it can animate. */
function updateRail() {
  if (!railCache) return;
  const section = state.section;
  for (const button of railCache.kindButtons) markCurrent(button, button.dataset.kind === section?.kind);
  for (const entry of railCache.depts) {
    const here = section?.kind === 'aisle' && section.department === entry.value;
    const open = state.openAisles.has(aisleKey(entry.value));
    entry.block.classList.toggle('here', here);
    entry.block.classList.toggle('open', open);
    markCurrent(entry.nav, here && (!section.aisle || !open || state.foldLeft));
    if (entry.drop) {
      entry.drop.inert = state.foldLeft;
      entry.drop.setAttribute('aria-expanded', String(open && !state.foldLeft));
    }
    entry.sub.inert = !open || state.foldLeft;
    for (const button of entry.aisleButtons) markCurrent(button, here && open && !state.foldLeft && section.aisle === button.dataset.aisle);
  }
  railCache.foldButton.setAttribute('aria-label', state.foldLeft ? 'Show aisles' : 'Fold aisles');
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
  if (!section || section.kind === 'home' || section.kind === 'assistant') return;
  const { products, total, capped, loading } = state.listing;
  const department = currentDepartment();
  const aisle = department?.children.find((entry) => entry.value === section.aisle);
  const name = { usuals: 'Your usuals', specials: section.department ? `Specials in ${department?.name ?? section.department}` : 'Specials', search: `“${section.query}”` }[section.kind] ?? section.shelf ?? aisle?.name ?? department?.name ?? 'Aisle';
  const trail = el('div', { class: 'trail' }, NAMES[state.retailer]);
  const crumb = (label, to) => trail.append(icon('right'), el('button', { class: 'crumb ell', title: label, onclick: () => go(to) }, label));
  if (section.kind === 'search') trail.append(icon('right'), 'Search results');
  if (section.kind === 'specials' && section.department) crumb('Specials', { kind: 'specials', multibuy: section.multibuy });
  if (section.kind === 'aisle' && aisle) {
    crumb(department.name, { kind: 'aisle', department: section.department });
    if (section.shelf) crumb(aisle.name, { kind: 'aisle', department: section.department, aisle: section.aisle });
  }
  const bays = state.plan;
  const failed = Boolean(state.listing.error) && !products.length;
  // Without a card, or with only multibuys, departments turn out to have nothing, so their number would mislead.
  const count = bays ? (cardFreeSpecials() || multibuysOnly() ? '' : countOf(bays.bays.length, bays.noun)) : failed || (loading && !products.length) ? '' : `${total.toLocaleString()}${capped ? '+' : ''} ${total === 1 && !capped ? 'item' : 'items'}`;
  const choose = (value) => {
    if (value === state.sort) return;
    const wasServer = serverSort();
    state.sort = value;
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
  };
  const choices = [
    ['', 'Popular', 'Most popular'],
    ['price', 'Price', 'Lowest price first'],
    ['unit', 'Unit price', 'Best value per kg or litre'],
    // Reading nutrition is done a list at a time.
    !bays && !onClearance() && ['protein', 'Protein', 'Most protein per $'],
  ].filter(Boolean);
  const reach = bays ? 'Sorts the products on each shelf' : inStoreOrder() || multibuysOnly() ? 'Sorts everything in this list' : 'Sorts the items loaded so far';
  const sort = el(
    'div',
    { class: 'sorts', role: 'group', 'aria-label': 'Sort by' },
    choices.map(([value, label, hint]) =>
      el('button', { class: value === state.sort ? 'on' : '', 'aria-pressed': String(value === state.sort), title: `${hint}. ${reach}.`, onclick: () => choose(value) }, label),
    ),
  );
  const multi = section.kind === 'specials' && (!failed || section.multibuy);
  // The buttons are made anew each time, so keyboard focus has to be handed on.
  const sorting = Boolean(document.activeElement?.closest?.('.sorts'));
  const sizing = Boolean(document.activeElement?.closest?.('.dense'));
  const filtering = Boolean(document.activeElement?.closest?.('.multiChip'));
  const diet = section.kind === 'usuals' ? [] : dietNow();
  $('#title').replaceChildren(
    el('div', { class: 'pageHeading' }, trail, el('h1', { class: 'ell', title: name }, name), el('span', { class: 'count' }, count)),
    multi
      ? el(
          'button',
          {
            class: `multiChip ${section.multibuy ? 'on' : ''}`,
            'aria-pressed': String(Boolean(section.multibuy)),
            title: section.multibuy ? 'Show all specials' : 'Show only specials you get by buying more than one',
            onclick: () => setMultibuy(!section.multibuy),
          },
          icon(section.multibuy ? 'check' : 'special'),
          'Multi buy',
        )
      : '',
    cardFreeSpecials() ? el('span', { class: 'cardChip' }, `No ${CARDS[state.retailer].name} needed`) : '',
    onClearance() && section.kind === 'specials' && !noClearanceSpecials() ? el('span', { class: 'cardChip', title: SPECIALS_NOTE }, `${SHOP_NAMES.crackerjack} only`) : '',
    diet.length
      ? el(
          'button',
          { class: `dietChip ${state.anyDiet ? 'off' : ''}`, title: state.anyDiet ? `Filter by your ${onClearance() ? 'choices' : 'dietary needs'} again` : 'Show everything in this list', onclick: () => setAnyDiet(!state.anyDiet) },
          icon(onClearance() ? 'filter' : 'leaf'),
          el('span', { class: 'ell' }, state.anyDiet ? 'Showing everything' : `Only ${diet.join(', ')}`),
          state.anyDiet ? '' : icon('close'),
        )
      : '',
    // There is nothing to sort when nothing could be loaded.
    failed ? '' : el('div', { class: 'sortBar' }, el('span', { 'aria-hidden': 'true' }, 'Sort by'), sort, denseButton()),
  );
  if (sorting) $('#title .sorts .on')?.focus();
  if (filtering) $('#title .multiChip')?.focus();
  if (sizing) $('#title .dense')?.focus();
}

/** Fits more products on the page, or goes back. The same choice is in Settings. */
function denseButton() {
  const on = getDensity() === 'compact';
  return el('button', { type: 'button', class: `dense ${on ? 'on' : ''}`, 'aria-pressed': String(on), 'aria-label': 'Compact view', title: on ? 'Bigger products' : 'Fit more products on the screen', onclick: () => setDensity(on ? 'standard' : 'compact') }, icon('dense'));
}

/** Narrows the specials on screen to multibuys, or widens them again. It is a filter, so Back does not undo it. */
function setMultibuy(on) {
  state.section = { ...state.section, multibuy: on || undefined };
  $('#main').scrollTop = 0;
  if (state.plan) {
    state.plan = planFor(state.section);
    bayView.show(state.plan);
  } else if (!state.waitingForAisles) load();
  renderTitle();
}

function setAnyDiet(on) {
  // Clearance's specials are bays or a message depending on this, so lay the page out again.
  if (onClearanceSpecials()) return go(state.section, { anyDiet: on });
  state.anyDiet = on;
  if (state.plan) bayView.reload();
  else load();
  renderTitle();
}

// ---------------------------------------------------------------- shelf layout

let layoutMetrics = null;
let lastCompact = null;
const shelfProducts = new WeakMap();
const shelfChunks = createShelfChunks({
  container: $('#shelves'),
  viewport: {
    root: $('#main'),
    mount: fillShelfItem,
    unmount(item) {
      // Retain the lazy image. Recreating it forces Chromium to request and
      // decode the same file again on the way back up.
      item.lastChild.remove();
      if (item.firstChild.classList.contains('forget')) item.firstChild.remove();
    },
    prune: trolley.prune,
  },
});

$('#shelves').addEventListener('click', (event) => {
  const button = event.target?.closest?.('button.ph, button.nm, button.forget');
  if (!button) return;
  const item = button.closest('.item');
  const product = item && shelfProducts.get(item);
  if (!product) return;
  if (button.classList.contains('forget')) removeUsual(product);
  else openDetail(product);
});

function readLayoutMetrics() {
  const compact = window.innerWidth <= 1180;
  if (layoutMetrics && compact === lastCompact) return layoutMetrics;
  lastCompact = compact;
  const main = $('#main');
  const shelves = $('#shelves');
  const appStyle = getComputedStyle($('#app'));
  const shelfStyle = getComputedStyle(shelves);
  const mainStyle = getComputedStyle(main);
  const frame = parseFloat(appStyle.getPropertyValue('--frame-x'));
  const row = parseFloat(shelfStyle.getPropertyValue('--row')) || 338;
  const space = parseFloat(shelfStyle.getPropertyValue('--space')) || 30;
  layoutMetrics = {
    gap: parseFloat(shelfStyle.getPropertyValue('--gap')) || (compact ? 10 : 14),
    minCell: parseFloat(shelfStyle.getPropertyValue('--min-cell')) || (compact ? 156 : 184),
    openLeft: parseFloat(appStyle.getPropertyValue('--open-left')) || (compact ? 216 : 244),
    openRight: parseFloat(appStyle.getPropertyValue('--open-right')) || (compact ? 272 : 316),
    padLeft: parseFloat(mainStyle.paddingLeft) || (compact ? 16 : 22),
    // The space left of the side panels: Classic pads the frame by 10px, Glass floats its panels instead.
    frame: frame >= 0 ? frame : 10,
    stride: row + space,
  };
  return layoutMetrics;
}

function clearShelves() {
  shelfChunks.clear();
  trolley.prune?.();
}

function appendShelves(fresh) {
  if (!fresh.length) return;
  shelfChunks.append(fresh.map(shelfItem));
}

/**
 * The number of shelves across depends only on the window, worked out as if both
 * side panels were open. Folding a panel just gives each product more room, so
 * nothing moves to another row and the reader keeps their place.
 */
function fitColumns() {
  const main = $('#main');
  const shelves = $('#shelves');
  const { gap, minCell, openLeft, openRight, padLeft, frame, stride } = readLayoutMetrics();
  const scrollbar = 10;
  const room = window.innerWidth - frame - openLeft - openRight - 2 * padLeft - scrollbar;
  const columns = columnsFor(room, gap, minCell);
  const before = Number(shelves.dataset.columns);
  if (columns === before) return;
  // After a window resize, keep the same product at the top of the view. Only
  // for a list that is showing: elsewhere this would move the reader's place.
  const anchored = before && !shelves.hidden && shelfChunks.count() > 0;
  const anchor = anchored && anchorAt(main.scrollTop - shelves.offsetTop, before, stride);
  shelves.dataset.columns = columns;
  shelves.style.setProperty('--columns', columns);
  shelfChunks.setColumns(columns);
  if (anchor) main.scrollTop = shelves.offsetTop + offsetFor(anchor, columns, stride);
}

function shelfItem(product) {
  const item = el('article', { class: `item ${product.inStock === false ? 'gone' : ''}` },
    el('button', { class: 'ph', 'aria-label': `Details for ${product.name}` }));
  shelfProducts.set(item, product);
  return item;
}

function fillShelfItem(item) {
  const product = shelfProducts.get(item);
  const flag = shelfFlag(product);
  const grams = state.sort === 'protein' ? state.listing.protein.get(product.id) : undefined;
  const protein = grams === undefined ? '' : grams === null ? 'No protein figure' : `${grams}g protein per $`;
  const meta = el('div', { class: 'meta ell' });
  if (!item.firstChild.firstChild) item.firstChild.append(picture(product.image, '', 172));
  if (state.section?.kind === 'usuals') {
    item.prepend(el('button', { type: 'button', class: 'forget', 'aria-label': `Remove ${product.name} from your usuals`, title: 'Not a usual? Remove it from this list' }, icon('bin')));
  }
  item.append(
    el(
      'div',
      { class: 'ticket' },
      trolley.control(product),
      el('div', { class: 'flag ell' }, flag),
      trolley.priced(product, el('div', { class: 'cost' }), (shown) => {
        const metaText = metaFor(shown);
        meta.title = metaText;
        if (protein) meta.replaceChildren(el('b', {}, protein), shown.size ? ` · ${shown.size}` : '');
        else meta.textContent = metaText;
        return [price(shown.priceCents, shown.perKg ? '/kg' : ''), shown.wasCents && el('s', { class: 'old' }, dollars(shown.wasCents))];
      }),
      // Which of the two clearance shops sells it.
      product.shop && el('small', { class: 'from' }, SHOP_NAMES[product.shop]),
      el('button', { class: 'nm', title: product.name }, el('span', {}, product.name)),
      meta,
    ),
  );
}

function sorted(products) {
  if (!state.sort || storeOrderFits()) return products;
  if (state.sort === 'protein') {
    const grams = (product) => state.listing.protein.get(product.id) ?? -1;
    return [...products].sort((a, b) => grams(b) - grams(a));
  }
  const key = (product) => (state.sort === 'price' ? product.priceCents : product.unitPrice?.cents) ?? Infinity;
  const unknown = (product) => Number(key(product) === Infinity);
  const group = (product) => (state.sort === 'unit' ? (product.unitPrice?.per ?? '') : '');
  return [...products].sort((a, b) => unknown(a) - unknown(b) || group(a).localeCompare(group(b)) || key(a) - key(b));
}

function renderShelves() {
  const { products, loading } = state.listing;
  fitColumns();
  if (loading && !products.length) {
    shelfChunks.showGhosts(12, () => el('div', { class: 'item ghost' }));
    trolley.prune?.();
    return;
  }
  shelfChunks.replace(sorted(products).map(shelfItem));
  trolley.prune?.();
}

function renderFoot() {
  const { products, loading, error, hasMore } = state.listing;
  const section = state.section;
  if (section?.kind === 'home') return;
  const foot = $('#listFoot');
  // Where to send someone the Clearance tab has nothing for: the supermarket they were last in.
  const supermarket = state.settings.supermarket ?? 'newworld';
  if (error && !products.length && isOutage(error)) {
    const other = onClearance() ? supermarket : undefined;
    foot.replaceChildren(storeDown({ retailer: state.retailer, message: error, retry: () => enter(state.retailer, state.section), shopAt: switchRetailer, other }));
  } else if (error) {
    foot.replaceChildren(el('p', { class: 'warn' }, error), el('button', { class: 'solid', onclick: () => load({ more: products.length > 0 }) }, 'Try again'));
  } else if (loading) {
    foot.replaceChildren(el('p', { class: 'note' }, products.length ? 'Loading more…' : multibuysOnly() ? 'Looking through the specials for multi buys…' : ''));
  } else if (!products.length && noClearanceSpecials()) {
    foot.replaceChildren(...clearanceSpecialsOff());
  } else if (!products.length && !hasMore && section.kind !== 'usuals' && dietNow().length && !state.anyDiet) {
    foot.replaceChildren(...filteredOut());
  } else if (!products.length && !hasMore && multibuysOnly()) {
    foot.replaceChildren(...noMultibuys());
  } else if (!products.length && !hasMore && cardFreeSpecials()) {
    foot.replaceChildren(...noCardSpecials());
  } else if (!products.length && !hasMore && section.kind === 'search') {
    const other = onClearance() ? supermarket : RETAILERS.find((name) => name !== state.retailer);
    foot.replaceChildren(
      el(
        'div',
        { class: 'noResults' },
        el('span', { class: 'mark' }, icon('search')),
        el('h2', {}, `Nothing for “${section.query}” at ${onClearance() ? Object.values(SHOP_NAMES).join(' or ') : NAMES[state.retailer]}`),
        el('p', { class: 'note' }, 'Check the spelling, try a shorter word, or look somewhere else.'),
        el(
          'div',
          { class: 'row' },
          el('button', { class: 'solid', onclick: () => switchRetailer(other) }, `Search ${NAMES[other]} instead`),
          el('button', { class: 'plain', onclick: () => go({ kind: 'specials' }) }, 'Browse specials'),
        ),
      ),
    );
  } else if (!products.length && !hasMore && section.kind === 'usuals') {
    const name = NAMES[state.retailer];
    const removed = removedList();
    const why = !signedIn()
      ? `Sign in to ${name} to see what you have bought before.`
      : removed
        ? 'Anything you removed can be put back below.'
        : `Things you have ordered from ${name} are listed here.`;
    foot.replaceChildren(
      ...[
        el('h2', {}, removed && signedIn() ? 'Nothing left here' : 'Nothing here yet'),
        el('p', { class: 'note' }, why),
        signedIn()
          ? el('button', { class: 'solid', onclick: () => go({ kind: 'specials' }) }, 'See this week’s specials')
          : el('button', { class: 'solid', onclick: () => trolley.signIn(state.retailer) }, `Sign in to ${name}`),
        removed,
      ].filter(Boolean),
    );
  } else if (!products.length && !hasMore) {
    foot.replaceChildren(el('h2', {}, 'No products found'), el('p', { class: 'note' }, 'Try a different word or aisle.'));
  } else {
    // replaceChildren writes a plain `false` as the word "false", so only real nodes go in.
    foot.replaceChildren(
      ...[
        cardFreeSpecials() && cardFreeNote(),
        ...clearanceSpecialsNote(),
        hasMore && el('button', { class: 'solid', onclick: () => load({ more: true }) }, 'Show more'),
        removedList(),
      ].filter(Boolean),
    );
  }
}

/** Why a list is empty when a filter is on. */
function filteredOut() {
  const only = dietNow().join(', ');
  return [
    el('h2', {}, onClearance() ? 'Nothing here with your filters' : `Nothing here is tagged ${only}`),
    el('p', { class: 'note' }, onClearance() ? `Only ${only} is being shown.` : 'That does not mean nothing is suitable: much fresh food has no tags at all.'),
    el('button', { class: 'solid', onclick: () => setAnyDiet(true) }, 'Show everything'),
  ];
}

const SPECIALS_NOTE = `${SHOP_NAMES.crackerjack}’s markdowns, and the multi buys among its best sellers (press Multi buy for all of them). ${SHOP_NAMES.reducedtoclear} shows no former prices, so it has no specials.`;
const onClearanceSpecials = () => onClearance() && state.section?.kind === 'specials';
const clearanceSpecialsNote = () => (onClearanceSpecials() ? [el('p', { class: 'note' }, SPECIALS_NOTE)] : []);
/** The specials with CrackerJack filtered out, which leaves none. */
const noClearanceSpecials = () => onClearanceSpecials() && !state.anyDiet && dietNow().includes(SHOP_NAMES.reducedtoclear);
const clearanceSpecialsOff = () => [
  el('h2', {}, `${SHOP_NAMES.reducedtoclear} has no specials`),
  el('p', { class: 'note' }, 'It shows no former prices. Everything there is clearance stock.'),
  el('button', { class: 'solid', onclick: () => setAnyDiet(true) }, `Show ${SHOP_NAMES.crackerjack}’s`),
];

/** Specials, for someone with no card: most of what is on special needs one. */
const cardFreeSpecials = () => state.section?.kind === 'specials' && !hasCard(state.settings, state.retailer);
const cardFreeNote = () => el('p', { class: 'note' }, `Showing only ${multibuysOnly() ? 'multi buys' : 'specials'} open to everyone. Ones that need ${CARDS[state.retailer].a} are left out.`);

function noMultibuys() {
  const a = CARDS[state.retailer]?.a; // the clearance shops have no card
  const without = cardFreeSpecials();
  return [
    el('h2', {}, without ? `No multi buys here without ${a}` : 'No multi buys here right now'),
    el('p', { class: 'note' }, without ? 'Multi buys that need the card are left out. If you have one, switch it on in Settings.' : 'None of these specials is a multi buy.'),
    el('button', { class: 'solid', onclick: () => setMultibuy(false) }, 'Show all specials'),
  ];
}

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

function measureRows() {
  home.measure();
  bayView.measure();
}

$('#app').addEventListener('transitionend', (event) => {
  if (event.target === $('#app') && event.propertyName === 'grid-template-columns') measureRows();
});

let resizeFrame = 0;
window.addEventListener('resize', () => {
  if (resizeFrame) return;
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = 0;
    fitColumns();
    measureRows();
  });
});
// Switching look changes panel widths and padding, so the measurements are taken again.
window.addEventListener('lookchange', () => {
  // Rows of another height would otherwise put the reader somewhere else in the list.
  const shelves = $('#shelves');
  const main = $('#main');
  const columns = Number(shelves.dataset.columns);
  const anchor = !shelves.hidden && shelfChunks.count() > 0 && columns ? anchorAt(main.scrollTop - shelves.offsetTop, columns, readLayoutMetrics().stride) : null;
  layoutMetrics = null;
  if (state.section) renderTitle();
  requestAnimationFrame(() => {
    fitColumns();
    measureRows();
    if (anchor) main.scrollTop = shelves.offsetTop + offsetFor(anchor, Number(shelves.dataset.columns), readLayoutMetrics().stride);
  });
});
// Each bay's sticky label sits just under the page title, which takes a second line in a narrow window.
new ResizeObserver(([entry]) => {
  const height = entry.target.offsetHeight;
  if (height) $('#main').style.setProperty('--titleH', `${height}px`);
}).observe($('#title'));
// Coming back after a while, saved prices may have moved on.
window.addEventListener('focus', () => {
  if (state.settings?.retailer && state.refreshed.has(state.retailer)) trolley.reprice(state.retailer);
});
$('#brand').addEventListener('click', () => go({ kind: 'home' }));
$('#back').append(icon('left'));
$('#back').addEventListener('click', () => travel());
document.addEventListener('mouseup', (event) => {
  if ((event.button === 3 || event.button === 4) && $('#welcome').hidden && !document.querySelector('dialog[open]')) travel(event.button === 4);
});
$('.searchIcon').replaceWith(icon('search'));
// The order picked for the last search says nothing about this one, and lowest price
// first puts a bag of ice above the chicken.
const focusSearch = bindSearch((query) => go({ kind: 'search', query }, state.section?.query === query ? {} : { sort: '' }));
document.addEventListener('keydown', (event) => {
  if (!$('#welcome').hidden || document.querySelector('dialog[open]') || event.isComposing) return;
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
    if (event.key.toLowerCase() === 'f' && trolley.find()) event.preventDefault();
    // In a text box it undoes typing.
    if (event.key.toLowerCase() === 'z' && !event.target?.closest?.('input, textarea') && undoLast()) event.preventDefault();
    if (event.key.toLowerCase() === 'k') {
      event.preventDefault();
      focusSearch();
    }
    return;
  }
  if (event.altKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
    event.preventDefault();
    travel(event.key === 'ArrowRight');
    return;
  }
  if (event.key === 'F1') {
    event.preventDefault();
    openSettings('help');
    return;
  }
  if (event.target?.closest?.('input, select, textarea') || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === '[') toggleFold('foldLeft');
  else if (event.key === ']') toggleFold('foldRight');
  else if (event.key === '/') focusSearch();
  else if (event.key === '?') openSettings('help');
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
    await announceUpdate();
    return;
  }
  announceUpdate({ firstRun: true }).catch((error) => console.warn(error.message));
  renderFrame();
  // One may already be chosen, if GCC was closed part way through.
  await Promise.all(RETAILERS.filter((retailer) => storeChosen(state.settings, retailer)).map(loadStores));
  showWelcome({
    storeName: chosenStoreName,
    pickStore: pickFirstStore,
    hasCard: (retailer) => hasCard(state.settings, retailer),
    async setCard(retailer, on) {
      state.settings = await call('setCard', retailer, on);
    },
    async start(retailer) {
      state.settings = await call('setRetailer', retailer);
      await enter(retailer);
    },
  });
}

/** The store list as first run shows it: nothing behind it needs reloading. */
async function pickFirstStore(retailer, chosen, current) {
  await loadStores(retailer);
  if (!state.stores[retailer].length) return false;
  // The other shop may have opened, or the shopper may have started already.
  if (!current()) return true;
  openPicker({
    retailer,
    stores: state.stores[retailer],
    selected: state.settings.stores[retailer],
    anyStore: false,
    async onPick(id) {
      try {
        state.settings = await call('setStore', retailer, id);
      } catch (error) {
        toast(error.message);
        state.settings = await call('getSettings');
      }
      chosen();
    },
  });
  return true;
}

createTitleBar();
createUpdateButton();
start().catch((error) => toast(error.message));
