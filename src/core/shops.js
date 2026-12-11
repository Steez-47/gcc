// The experimental Clearance tab is one "retailer" made of two shops. The
// interface imports this too, so it must stay free of Node.

export const CLEARANCE = 'clearance';
export const SHOP_NAMES = { crackerjack: 'CrackerJack', reducedtoclear: 'Reduced to Clear' };

/** What the Clearance tab can be narrowed to: one shop or the other, and nothing past its date. */
export const IN_DATE = 'in date';
export const FILTERS = [SHOP_NAMES.crackerjack, SHOP_NAMES.reducedtoclear, IN_DATE];

/** The two supermarkets, and the Clearance tab. */
export const SHOPS = ['woolworths', 'newworld', CLEARANCE];
export const STORE_NAMES = { woolworths: 'Woolworths', newworld: 'New World', [CLEARANCE]: 'Clearance' };

/** The stores Ask GCC may use when asked from `retailer`: that one, and any the shopper has added. */
export function storesFor(retailer, settings = {}) {
  const added = SHOPS.filter((shop) => shop !== retailer && settings.askStores?.includes(shop) && (shop !== CLEARANCE || settings.clearance));
  return [retailer, ...added];
}

/** The other tabs available for a product or trolley comparison. Ask GCC has its own permissions. */
export function comparisonStores(retailer, settings) {
  return SHOPS.filter((shop) => shop !== retailer && (shop !== CLEARANCE || settings?.clearance));
}
