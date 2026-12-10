// Whether the shopper has said where they shop, at each chain. The interface
// imports this too, so it must stay free of Node.

export const DEFAULT_STORE = '89ba1656-0ad7-4af0-8694-08bf335e99b9'; // New World Wellington City

/**
 * True once a store has been chosen here, or taken from a store account. Until
 * then prices are for New World Wellington City, or Woolworths' default area.
 */
export const storeChosen = (settings, retailer) =>
  Boolean(settings.storePicked?.[retailer]) || (retailer === 'newworld' ? settings.stores.newworld !== DEFAULT_STORE : Boolean(settings.stores[retailer]));
