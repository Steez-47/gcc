// The product tile used wherever products sit in a row: photo, price, name.
// No box around it, so rows of them read as things standing on a shelf.

import { dealText, percentOff as off } from '../core/pricing.js';
import { SHOP_NAMES } from '../core/shops.js';
import { metaFor, shelfFlag } from './dialogs.js';
import { dollars, el, icon, picture, price } from './ui.js';

export const badgeFor = (product) => (product.multibuy ? dealText(product.multibuy) : off(product) ? `−${off(product)}%` : '');

export function createTiles({ trolley, openDetail }) {
  /** The photo as a button that opens the product. */
  const open = (product, ...children) => el('button', { class: 'peek', onclick: () => openDetail(product), 'aria-label': `Details for ${product.name}`, title: product.name }, ...children);

  function face(product) {
    return el('article', { class: `tile ${product.inStock === false ? 'gone' : ''}` },
      el('div', { class: 'shot' }, open(product, picture(product.image, '', 140))));
  }

  // Keep the image and its keyboard target in place when a feed row is far
  // away. The current trolley and unit choice are read on the way back.
  function trim(node) {
    const shot = node.firstChild;
    while (shot.lastChild !== shot.firstChild) shot.lastChild.remove();
    while (node.lastChild !== shot) node.lastChild.remove();
  }

  /** `meta` adds the size and price per kg or litre to distinguish similar items. */
  function fill(node, product, badge = badgeFor(product), { meta = false } = {}) {
    const size = meta && el('div', { class: 'meta ell' });
    // A multibuy badge already says the deal, so only the card is left to say.
    const flag = product.multibuy ? (product.memberOnly ? shelfFlag({ ...product, multibuy: null }) : '') : product.memberOnly || product.promo ? shelfFlag(product) : '';
    if (badge) node.firstChild.append(el('em', {}, badge));
    node.firstChild.append(trolley.control(product));
    node.append(...[
      trolley.priced(product, el('div', { class: 'cost' }), (shown) => {
        // The line under the name says what one weighs, so it changes with the price.
        if (size) {
          size.textContent = metaFor(shown);
          size.title = size.textContent;
        }
        return [price(shown.priceCents, shown.perKg ? '/kg' : ''), shown.wasCents && el('s', {}, dollars(shown.wasCents))];
      }),
      // Which of the two clearance shops sells it.
      product.shop && el('small', { class: 'from' }, SHOP_NAMES[product.shop]),
      el('button', { class: 'title', onclick: () => openDetail(product), title: product.name }, el('span', {}, product.name)),
      size,
      flag && el('span', { class: 'flag' }, flag),
    ].filter(Boolean));
    return node;
  }

  const tile = (product, badge, options) => fill(face(product), product, badge, options);
  return { tile, open, face, fill, trim };
}

// Home and aisle rows use the same paging controls. Batch geometry reads before
// changing any buttons, including after a resize or a side panel change.
const pending = new Set();
function measureRows() {
  const updates = Array.from(pending, (read) => read());
  pending.clear();
  for (const update of updates) update();
}

export function shelfArrows(body) {
  const move = (direction) => {
    const strip = body.querySelector('.strip');
    strip?.scrollBy({ left: direction * strip.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  };
  const back = el('button', { onclick: () => move(-1), 'aria-label': 'Previous products' }, icon('left'));
  const next = el('button', { onclick: () => move(1), 'aria-label': 'Next products' }, icon('right'));
  const node = el('div', { class: 'arrows', hidden: true }, back, next);

  function read() {
    const strip = body.querySelector('.strip');
    const end = strip ? strip.scrollWidth - strip.clientWidth : 0;
    const left = strip?.scrollLeft ?? 0;
    return () => {
      node.hidden = end <= 4;
      back.disabled = left <= 2;
      next.disabled = left >= end - 2;
    };
  }
  function measure() {
    if (!pending.size) requestAnimationFrame(measureRows);
    pending.add(read);
  }
  // Scroll doesn't bubble. Capture it here so a replacement strip works too.
  body.addEventListener('scroll', measure, { capture: true, passive: true });
  return { node, measure };
}
