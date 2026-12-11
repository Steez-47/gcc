// The product tile used wherever products sit in a row: photo, price, name.
// No box around it, so rows of them read as things standing on a shelf.

import { dealText, percentOff as off } from '../core/pricing.js';
import { SHOP_NAMES } from '../core/shops.js';
import { metaFor, shelfFlag } from './dialogs.js';
import { dollars, el, picture, price } from './ui.js';

export const badgeFor = (product) => (product.multibuy ? dealText(product.multibuy) : off(product) ? `−${off(product)}%` : '');

export function createTiles({ trolley, openDetail }) {
  /** The photo as a button that opens the product. */
  const open = (product, ...children) => el('button', { class: 'peek', onclick: () => openDetail(product), 'aria-label': `Details for ${product.name}`, title: product.name }, ...children);

  /**
   * `badge` is the corner label. `meta` adds the size and price per kg or litre,
   * which is what tells two similar products apart.
   */
  function tile(product, badge = badgeFor(product), { meta = false } = {}) {
    const size = meta && el('div', { class: 'meta ell' });
    // A multibuy badge already says the deal, so only the card is left to say.
    const flag = product.multibuy ? (product.memberOnly ? shelfFlag({ ...product, multibuy: null }) : '') : product.memberOnly || product.promo ? shelfFlag(product) : '';
    return el(
      'article',
      { class: `tile ${product.inStock === false ? 'gone' : ''}` },
      el('div', { class: 'shot' }, open(product, picture(product.image, '', 140)), badge && el('em', {}, badge), trolley.control(product)),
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
      el('button', { class: 'title', onclick: () => openDetail(product), title: product.name }, product.name),
      size,
      flag && el('span', { class: 'flag' }, flag),
    );
  }

  return { tile, open };
}
