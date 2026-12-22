// Small pieces shared by the views: DOM building, icons, money.

import { photoFor } from '../core/images.js';
import { CLEARANCE, SHOP_NAMES } from '../core/shops.js';
import { hasEach } from '../core/units.js';

export const RETAILERS = ['woolworths', 'newworld'];
export const NAMES = { woolworths: 'Woolworths', newworld: 'New World', [CLEARANCE]: 'Clearance' };
/** Who sells it: a clearance item is from one of two shops. */
export const shopName = (product) => SHOP_NAMES[product.shop] ?? NAMES[product.retailer];
export const call = (name, ...args) => window.gcc.call(name, ...args);
export const $ = (selector) => document.querySelector(selector);

/** Whether an error means the store itself could not be used, not that one thing failed. */
export const isOutage = (message) => /answered HTTP (?:5\d\d|429)|Could not reach/.test(String(message));

/** An error in words: a store that is down is said plainly, without the address it failed at. */
export const plainly = (message, name) => (isOutage(message) ? `${name} isn’t answering right now.` : message);

/** Match names such as Ōtāhuhu with or without the macrons. */
export const searchText = (text) => text.normalize('NFKD').replace(/\p{M}|['’]/gu, '').toLowerCase();

function appendChild(parent, child) {
  if (child === null || child === undefined || child === false) return;
  if (Array.isArray(child)) {
    for (let i = 0; i < child.length; i++) appendChild(parent, child[i]);
    return;
  }
  parent.append(child);
}

/** Builds a DOM node. Shop data only ever goes in as text, never as HTML. */
export function el(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const key in props) {
      const value = props[key];
      if (value === undefined || value === null || value === false) continue;
      if (key.charCodeAt(0) === 111 && key.charCodeAt(1) === 110) node.addEventListener(key.slice(2), value); // on*
      else if (key === 'class') node.className = value;
      else if (key.includes('-')) node.setAttribute(key, value); // data-*, aria-*
      else node[key] = value;
    }
  }
  for (let i = 0; i < children.length; i++) appendChild(node, children[i]);
  return node;
}

const ICONS = {
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  pin: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 0 1 16 0zM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  swap: 'M3 7h17l-4-4M21 17H4l4 4',
  compare: 'M4 20V10h6v10zM14 20V4h6v16z',
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  spark: 'M11 3c1 5 3 7 8 8-5 1-7 3-8 8-1-5-3-7-8-8 5-1 7-3 8-8zM19 3v4M17 5h4',
  usual: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
  special: 'M19 5 5 19M7 4.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8zM17 14.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8z',
  fruit: 'M3.5 20.5 12 8.5c2-1 4.5 1.5 3.5 3.5zM14 10l6-6M14 10l7-1M14 10l1-7',
  meat: 'M5 6c5-4 15-2 15 5 0 6-6 10-11 9-5-1-7-5-6-8zM13 9a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  fish: 'M3 12c4-7 11-7 15 0-4 7-11 7-15 0zM18 12l3.5-4.5v9zM7.5 11h.01',
  dairy: 'M7.5 8.5 9.5 3h5l2 5.5V21h-9zM7.5 8.5h9',
  bakery: 'M5 12.5C2.5 11 3.5 6 8 6h8c4.5 0 5.5 5 3 6.5V19H5z',
  frozen: 'M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9',
  pantry: 'M8 3h8v4H8zM6 7h12v14H6zM6 12h12',
  drinks: 'M10 3h4v4l2 4v10H8V11l2-4z',
  wine: 'M7 3h10c0 6-2 9-5 9S7 9 7 3zM12 12v9M8 21h8',
  house: 'M8 11h8v10H8zM10 11V6h4v5M14 6h4M10 6H7.5',
  health: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',
  baby: 'M9 8h6v13H9zM10 8V5h4v3M12 5V3M9 13h3M9 17h3',
  pet: 'M12 12c3 0 6 3.5 6 6 0 3-4 1.5-6 1.5S6 21 6 18c0-2.500 3-6 6-6zM5 9h.01M9 5h.01M15 5h.01M19 9h.01',
  meal: 'M3 11h18a9 8 0 0 1-18 0zM9 7V4M13 7V3M17 7V5',
  aisle: 'M4 4h16v16H4zM4 10h16M4 16h16',
  data: 'M12 3v12M7 10l5 5 5-5M4 20h16',
  settings: 'M10.3 3h3.4l.5 2.6 1.7 1 2.5-.9 1.7 3-2 1.7v3.2l2 1.7-1.7 3-2.5-.9-1.7 1-.5 2.6h-3.4l-.5-2.6-1.7-1-2.5.9-1.7-3 2-1.7v-3.2l-2-1.7 1.7-3 2.5.9 1.7-1zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  gift: 'M4 11h16v10H4zM3 7h18v4H3zM12 7v14M12 7C9 7 7 6 7 4.500S8 3 9 3c2 0 3 4 3 4zm0 0c3 0 5-1 5-2.500S16 3 15 3c-2 0-3 4-3 4z',
  basket: 'M3 9.5h18L19 20H5zM8 9.5 12 4l4 5.5',
  recent: 'M4 5v5h5M4.5 10A8 8 0 1 1 4 13M12 8v5l3 2',
  bin: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  offline: 'M3 3l18 18M8.5 8.6C6 9.2 4 11.2 4 14a5 5 0 0 0 5 5h8M10 6.2A6.5 6.5 0 0 1 18.4 11 4 4 0 0 1 20.6 17.5',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5l5 5',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21c0-4 3.500-6 8-6s8 2 8 6',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  down: 'M6 9l6 6 6-6',
  close: 'M5 5l14 14M19 5 5 19',
  check: 'M5 12.5 9.5 17 19 7.5',
  up: 'M12 19V5M6 11l6-6 6 6',
  plus: 'M12 5v14M5 12h14',
  stop: 'M8 8h8v8H8z',
  minimize: 'M5 12h14',
  maximize: 'M6 6h12v12H6z',
  restore: 'M9 9V5h10v10h-4M5 9h10v10H5z',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  bundle: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
  bell: 'M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4',
  print: 'M7 8V3h10v5M7 17H4V9h16v8h-3M7 14h10v7H7z',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  save: 'M12 3v11M8 10l4 4 4-4M5 17v4h14v-4',
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.5 9.5a2.5 2.5 0 1 1 3.500 2.300c-.7.3-1 .8-1 1.700M12 16.500h.01',
  dense: 'M4 4h4v4H4zM10 4h4v4h-4zM16 4h4v4h-4zM4 10h4v4H4zM10 10h4v4h-4zM16 10h4v4h-4zM4 16h4v4H4zM10 16h4v4h-4zM16 16h4v4h-4z',
  leaf: 'M5 19C4 10 10 4 20 4c0 10-6 16-15 15zM5 19l8-8',
  filter: 'M4 5h16l-6 7.500V20l-4-2v-5.500z',
  // The clearance aisles.
  chocolate: 'M6 3h12v18H6zM6 9h12M6 15h12M12 3v18',
  sweet: 'M8.5 12a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0zM8.5 12 3 8v8zM15.5 12 21 8v8z',
  crisps: 'M7 3h10l-1.5 3L17.5 18 16 21H8l-1.5-3 2-12zM8.5 6h7',
  biscuit: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9 9h.01M15 10h.01M10 15h.01M15 15h.01',
  cup: 'M5 9h12v5a6 6 0 0 1-12 0zM17 10h1.5a2.5 2.5 0 0 1 0 5H17M8 3v3M11 3v3M14 3v3',
  tin: 'M6 5.5c0-3.3 12-3.3 12 0v13c0 3.3-12 3.3-12 0zM6 5.5c0 3.3 12 3.3 12 0',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3.5 3.5 3.5 14.5 0 18M12 3c-3.5 3.5-3.5 14.5 0 18',
};

/** "$6.50" or "6.5" -> 650. Null when it is not an amount. */
export const centsFrom = (text) => {
  const value = Number(String(text).replace(/[$,\s]/g, ''));
  return value > 0 && Number.isFinite(value) ? Math.round(value * 100) : null;
};

const iconTemplates = new Map();

export function icon(name) {
  const key = Object.hasOwn(ICONS, name) ? name : 'aisle';
  let tpl = iconTemplates.get(key);
  if (!tpl) {
    tpl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    tpl.setAttribute('viewBox', '0 0 24 24');
    tpl.setAttribute('class', 'ic');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', ICONS[key]);
    tpl.append(path);
    iconTemplates.set(key, tpl);
  }
  return tpl.cloneNode(true);
}

const AISLE_ICONS = [
  [/christmas|cracker|deal|week/i, 'special'],
  [/fruit|veg/i, 'fruit'],
  [/fish|seafood(?!.*meat)/i, 'fish'],
  [/meat|poultry/i, 'meat'],
  [/dairy|fridge|egg/i, 'dairy'],
  [/bakery/i, 'bakery'],
  [/frozen/i, 'frozen'],
  [/beer|wine|cider/i, 'wine'],
  [/drink/i, 'drinks'],
  [/health|body|beauty/i, 'health'],
  [/baby|child|toddler/i, 'baby'],
  [/pet/i, 'pet'],
  [/household|clean/i, 'house'],
  [/dinner|meal|snack|treat/i, 'meal'],
  [/pantry/i, 'pantry'],
];

export const aisleIcon = (name) => icon(/meat.*seafood/i.test(name) ? 'meat' : (AISLE_ICONS.find(([pattern]) => pattern.test(name))?.[1] ?? 'aisle'));
/** A department's own icon where it names one, otherwise one read from its name. */
export const departmentIcon = (department) => (department.glyph ? icon(department.glyph) : aisleIcon(department.name));

export const dollars = (cents) => (cents == null ? '—' : `$${(cents / 100).toFixed(2)}`);

/** The big shelf-ticket price: small dollar sign, raised cents. */
export function price(cents, suffix = '') {
  if (cents == null) return el('span', { class: 'price' }, '—');
  const whole = Math.round(cents); // one item of loose produce comes to a fraction
  return el(
    'span',
    { class: 'price', 'aria-label': `${dollars(cents)}${suffix}` },
    el('i', {}, '$'),
    String(Math.floor(whole / 100)),
    el('sup', {}, String(whole % 100).padStart(2, '0')),
    suffix && el('small', {}, suffix),
  );
}

/** Writes text only when it differs, so nothing flickers. */
export function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

/**
 * Keeps one node per item inside `container`: new items are added at the end,
 * departed ones removed, and the rest updated where they are.
 */
export function keepIn(container, cache, items, keyOf, make) {
  const wanted = new Set(items.map(keyOf));
  for (const [key, entry] of cache) {
    if (wanted.has(key)) continue;
    entry.node.remove();
    cache.delete(key);
  }
  for (const item of items) {
    let entry = cache.get(keyOf(item));
    if (!entry) {
      entry = make(item);
      cache.set(keyOf(item), entry);
      container.append(entry.node);
    }
    entry.update(item);
  }
}

/** Stands in for a whole page of shelves when the store cannot be reached. */
export function storeDown({ retailer, message, retry, shopAt, other = RETAILERS.find((name) => name !== retailer) }) {
  const advice = /answered HTTP 429/.test(message) ? 'The store is receiving too many requests. Give it a moment before trying again.'
    : /answered HTTP/.test(message) ? 'Try again later or keep shopping at another store.'
    : 'Check your internet connection, then try again.';
  return el(
    'div',
    { class: 'storeDown' },
    el('span', { class: 'mark' }, icon('offline')),
    el('h2', {}, retailer === CLEARANCE ? 'Neither clearance shop is answering right now' : `${NAMES[retailer]} is unavailable`),
    el('p', {}, advice),
    el('p', { class: 'note' }, 'Your shopping list and bundles are safe on this computer. Finding items and prices has to wait until the store answers.'),
    el(
      'div',
      { class: 'row' },
      el('button', { class: 'solid', onclick: retry }, 'Try again'),
      el('button', { class: 'plain', onclick: () => shopAt(other) }, `Shop at ${NAMES[other]}`),
    ),
    el('details', {}, el('summary', {}, 'What went wrong'), el('p', { class: 'note' }, message)),
  );
}

export const amount = (product, quantity) => (product.perKg ? `${Number(quantity.toFixed(2))} kg` : hasEach(product) ? `${quantity} ea` : String(quantity));

/** The photo `src`, as small as can be while still sharp when shown `shownAt` CSS pixels wide. */
export const photoAt = (src, shownAt) => photoFor(src, shownAt, window.devicePixelRatio);

function onPictureLoad(event) {
  event.currentTarget.classList.remove('pending');
}

function onPictureError(event) {
  event.currentTarget.classList.add('missing');
}

/**
 * A photo that loads when it nears the screen and decodes off the main thread.
 * Say how wide it is shown (`shownAt`) to fetch a smaller picture, which takes far
 * less memory; leave it out for the full size.
 */
export function picture(src, alt = '', shownAt = 0) {
  const image = document.createElement('img');
  image.alt = alt;
  image.loading = 'lazy';
  image.decoding = 'async';
  image.draggable = false;
  if (!src) {
    image.className = 'missing';
    return image;
  }
  image.src = shownAt ? photoAt(src, shownAt) : src;
  if (image.complete && image.naturalWidth > 0) return image;
  image.className = 'pending';
  image.addEventListener('load', onPictureLoad, { once: true });
  image.addEventListener('error', onPictureError, { once: true });
  return image;
}

const UNDO = 'Undo';
const TOASTS = 3; // messages with something to press, at most
const LINGER = 2500; // after the pointer has been over them
const toasts = []; // oldest first: { node, message, action, left, since, timer }
let toastsHeld = false;

function dropToast(entry) {
  clearTimeout(entry.timer);
  const at = toasts.indexOf(entry);
  if (at < 0) return;
  toasts.splice(at, 1);
  entry.node.remove(); // Undo can hold a whole trolley or a completed swap review.
  const box = $('#toast');
  if (toasts.length) return;
  box.hidden = true;
  toastsHeld = false;
}

function runToast(entry) {
  entry.since = Date.now();
  entry.timer = setTimeout(dropToast, entry.left, entry);
}

/** Nothing goes away while it is being read or reached for. */
function holdToasts(on) {
  if (on === toastsHeld) return;
  toastsHeld = on;
  for (const entry of toasts) {
    if (on) {
      clearTimeout(entry.timer);
      entry.left -= Date.now() - entry.since;
    } else {
      entry.left = Math.max(entry.left, LINGER);
      runToast(entry);
    }
  }
}

const watched = new WeakSet();
function watchToasts(box) {
  if (watched.has(box)) return;
  watched.add(box);
  box.addEventListener('pointerenter', () => holdToasts(true));
  box.addEventListener('pointerleave', () => holdToasts(false));
  box.addEventListener('focusin', () => holdToasts(true));
  box.addEventListener('focusout', () => holdToasts(false));
}

/**
 * Says something at the bottom of the window for a while. A plain message takes
 * the place of the last one. One with an `action` stays until its own time is up,
 * so two removals in a row can both be undone.
 */
export function toast(message, action, stay = action ? 10000 : 7000) {
  const box = $('#toast');
  watchToasts(box);
  for (const old of [...toasts]) {
    if (!old.action || (action?.label !== UNDO && old.message === message)) dropToast(old);
  }
  const pressable = toasts.filter((entry) => entry.action);
  if (action && pressable.length >= TOASTS) dropToast(pressable[0]);
  const entry = { message, action, left: stay };
  entry.node = el('div', { class: 'toastItem' }, el('span', {}, message), action && el('button', { type: 'button', onclick: () => press(entry) }, action.label));
  toasts.push(entry);
  box.prepend(entry.node); // on top, so that older ones stay where they are
  box.hidden = false;
  if (toastsHeld) entry.since = Date.now();
  else runToast(entry);
}

function press(entry) {
  dropToast(entry);
  return entry.action.run();
}

/** Ctrl+Z: presses the newest Undo on screen. Says whether there was one. */
export function undoLast() {
  const entry = toasts.findLast(({ action }) => action?.label === UNDO);
  if (!entry) return false;
  press(entry);
  return true;
}
