// The signed-in side of each store: who you are and what is in your trolley.
// Each account is given an HTTP client tied to the browser session you signed in
// with. Passwords are only ever typed into the stores' own pages.

import { HttpError } from './http.js';
import { createNewWorldApi } from './newworld.js';
import { normalizeSummary, plainText } from './woolworths.js';

const WOOLWORTHS = 'https://www.woolworths.co.nz';
const NEW_WORLD = 'https://www.newworld.co.nz';

export const PAGES = {
  woolworths: { signIn: `${WOOLWORTHS}/auth/login`, trolley: `${WOOLWORTHS}/cart`, home: WOOLWORTHS },
  newworld: {
    signIn: `https://login.clubplus.co.nz/?banner=MNW&channel=WEB&callback_url=${encodeURIComponent(`${NEW_WORLD}/auth/callback`)}`,
    trolley: `${NEW_WORLD}/shop/shopping-cart`,
    home: NEW_WORLD,
  },
};

const CART_FIELDS = `
  lineItems {
    sku productVariantSku quantity
    lineTotal { afterDiscountAsCents }
    unitPrice { beforeDiscountAsCents afterDiscountAsCents }
    product { name brand assets { url } }
  }
  pricing { productSubtotal { afterDiscountAsCents discountAmountAsCents } }`;

export const WOOLWORTHS_CART_QUERY = `query CustomerCart { customerCart { ${CART_FIELDS}
  fulfilment { fulfilmentProposition { store { storeId name } } } } }`;

export const WOOLWORTHS_SET_QUANTITY = `mutation SetCartLineItemQuantity($input: SetCartLineItemQuantitiesInput!) {
  setCartLineItemQuantity(input: $input) { ${CART_FIELDS}
    validationResult { isValid failedValidations { message } } } }`;

export function normalizeWoolworthsCart(cart) {
  const lines = (cart.lineItems ?? []).map((line) => {
    const variantKey = line.productVariantSku ?? line.sku;
    return {
      id: String(variantKey).split('-')[0],
      variantKey,
      perKg: /-KGM?$/i.test(variantKey),
      quantity: line.quantity,
      totalCents: line.lineTotal?.afterDiscountAsCents ?? 0,
      name: line.product?.name ?? 'Product',
      brand: line.product?.brand ?? '',
      image: line.product?.assets?.[0]?.url ?? null,
      priceCents: line.unitPrice?.afterDiscountAsCents ?? null,
    };
  });
  const store = cart.fulfilment?.fulfilmentProposition?.store;
  return {
    lines,
    subtotalCents: cart.pricing?.productSubtotal?.afterDiscountAsCents ?? lines.reduce((sum, line) => sum + line.totalCents, 0),
    savingsCents: cart.pricing?.productSubtotal?.discountAmountAsCents ?? 0,
    store: store ? { id: String(store.storeId), name: store.name } : null,
    unavailable: [],
    problems: (cart.validationResult?.failedValidations ?? []).map((failure) => failure.message).filter(Boolean),
  };
}

export const REWARDS_BALANCE_QUERY = `query Rewards { me { loyaltyBalance {
  displayBalance { pointsAsVoucherDollars pointsPerReward pointsUntilNextReward }
  redeemableBalance { isPointsRedeemable redeemablePointsAsVoucherDollars } } } }`;

export const BOOSTS_QUERY = `query AvailableBoostOffers($input: OfferListRequestInput) { availableBoostOffers(input: $input) {
  id heading offerStatus status description { listDescription listShortDescription } cta { dateMessage } } }`;

export const BOOST_MUTATION = `mutation BoostOffers($offerIds: [ID!]!) { boostOffers(offerIds: $offerIds) { id code success } }`;

export const CART_REWARDS_QUERY = `query CartRewards { customerCart {
  rewardsEstimated { totalCredits totalPoints }
  rewardsEligibility { isEligible maxRedeemableAmountAsCents redeemableBalanceAsCents }
  checkout { loyaltySpendAsCents amountToPayAsCents } } }`;

export const USE_REWARDS_MUTATION = `mutation SetCartRewardsValue($setCartRewardsValueInput: SetCartRewardsValueInput!) {
  setCartRewardsValue(setCartRewardsValueInput: $setCartRewardsValueInput) { checkout { loyaltySpendAsCents } } }`;

export const BUY_AGAIN_QUERY = `query ProductSearch($searchInput: CompositeSearchInput!) { My { products(searchInput: $searchInput) { results {
  ... on ProductSummary { sku productName brand slug imageUrl
    variants { variantKey unitOfMeasure availabilityStatus purchaseUnit { minimumQty incrementQty }
      variantPrice { sellingPrice wasPrice isSpecial isClubPrice cupPrice cupUnit } } } } } } }`;

export const ORDERS_QUERY = `query Orders($input: OrdersInput!) { orders(input: $input) { results { orderNumber createdDateTime orderStatus } } }`;

export const ORDER_QUERY = `query OrderDetails($orderNumber: ID!) { order(orderNumber: $orderNumber) {
  lineItems { productKey skuId quantity product { name assets { url } } } } }`;

const ORDERS_READ = 8;

export function normalizeOrderLines(order, date) {
  return (order?.lineItems ?? []).flatMap((line) => {
    const key = line.skuId ?? line.productKey ?? '';
    const id = /\d{3,}/.exec(key)?.[0];
    return id ? [{ id, date, quantity: line.quantity, ...(/-EA$/i.test(key) && { each: true }) }] : [];
  });
}

const number = (value) => (value != null && Number.isFinite(Number(value)) ? Number(value) : null);

export function normalizeBalance(loyalty) {
  if (!loyalty) return null;
  const shown = loyalty.displayBalance ?? {};
  const ready = loyalty.redeemableBalance ?? {};
  const perReward = number(shown.pointsPerReward);
  const toGo = number(shown.pointsUntilNextReward);
  return {
    dollars: number(shown.pointsAsVoucherDollars ?? ready.redeemablePointsAsVoucherDollars),
    readyDollars: ready.isPointsRedeemable === false ? 0 : number(ready.redeemablePointsAsVoucherDollars),
    perReward,
    toGo,
    points: perReward != null && toGo != null ? Math.max(0, perReward - toGo) : null,
  };
}

/** Boosts, with the ones still waiting to be switched on first. */
export function normalizeOffers(offers) {
  return (offers ?? [])
    .map((offer) => {
      const states = [offer.status, offer.offerStatus].map((state) => String(state ?? ''));
      return {
        id: offer.id,
        title: plainText(offer.heading ?? ''),
        detail: plainText(offer.description?.listShortDescription || offer.description?.listDescription || ''),
        ends: offer.cta?.dateMessage ?? '',
        boosted: states.some((state) => /^activated$/i.test(state)),
        over: states.some((state) => /^(redeemed|ended|expired)$/i.test(state)),
      };
    })
    .filter((offer) => offer.id && offer.title && !offer.over)
    .sort((a, b) => a.boosted - b.boosted);
}

export function normalizeCartRewards(cart) {
  return {
    points: number(cart?.rewardsEstimated?.totalPoints),
    credits: number(cart?.rewardsEstimated?.totalCredits),
    eligible: Boolean(cart?.rewardsEligibility?.isEligible),
    maxCents: number(cart?.rewardsEligibility?.maxRedeemableAmountAsCents) ?? 0,
    spendingCents: number(cart?.checkout?.loyaltySpendAsCents) ?? 0,
    toPayCents: number(cart?.checkout?.amountToPayAsCents),
  };
}

export const PROFILE_QUERY = 'query GetMeProfile { me { profile { name { firstName } } } }';

/** The first value that reads as a person's name. Never an email address. */
export function personName(...candidates) {
  const name = candidates.map((value) => (typeof value === 'string' ? value.trim() : '')).find((value) => value && !value.includes('@'));
  return name ? name[0].toUpperCase() + name.slice(1) : null;
}

export function createWoolworthsAccount({ client }) {
  let known = null; // the name on the customer record, once read
  let inCart = []; // the trolley's lines, as last read

  const readCart = (cart) => {
    const read = normalizeWoolworthsCart(cart);
    inCart = read.lines;
    return read;
  };

  async function recordedName(who) {
    if (known?.who === who) return known.name;
    try {
      const data = await graphql('GetMeProfile', PROFILE_QUERY);
      known = { who, name: data.me?.profile?.name?.firstName ?? null };
      return known.name;
    } catch (error) {
      console.warn(`Could not read the account name: ${error.message}`);
      return null; // not remembered, so it is tried again next time
    }
  }

  async function graphql(operationName, query, variables = {}, idempotent = true) {
    const data = await client.request(`${WOOLWORTHS}/api/graphql?op-name=${operationName}`, {
      method: 'POST',
      idempotent,
      headers: {
        'content-type': 'application/json',
        accept: 'application/graphql-response+json,application/json;q=0.9',
        'wnzx-operation-name': operationName,
        'x-requested-with': 'OnlineShopping.WebApp',
      },
      body: JSON.stringify({ operationName, query, variables }),
    });
    if (data.errors?.length && !Object.values(data.data ?? {}).some(Boolean)) {
      // A failed internal request is often listed ahead of the real reason.
      const reason = data.errors.find((error) => /AUTH|BANNED/.test(error.extensions?.code ?? '')) ?? data.errors[0];
      throw new Error(`Woolworths: ${reason.message}`);
    }
    return data.data;
  }

  async function readProfile() {
    try {
      return (await client.request(`${WOOLWORTHS}/auth/profile`)) || null;
    } catch (error) {
      if (error instanceof HttpError && [204, 401, 403].includes(error.status)) return null;
      throw error;
    }
  }

  return {
    /** Fast check for the sign-in window: skips the extra profile lookup. */
    async isSignedIn() {
      return Boolean(await readProfile());
    },
    async status({ includeSubject = false } = {}) {
      const profile = await readProfile();
      if (!profile) return { signedIn: false, name: null };
      // The sign-in profile's "name" is usually the email address, so ask the
      // customer record first.
      const recorded = await recordedName(profile.sub ?? profile.email ?? profile.name);
      return { signedIn: true, name: personName(recorded, profile.given_name, profile.name), ...(includeSubject && { subject: profile.sub }) };
    },
    async cart() {
      return readCart((await graphql('CustomerCart', WOOLWORTHS_CART_QUERY)).customerCart);
    },
    /** Sets (not adds) a quantity; 0 removes the line. */
    async setQuantity(product, quantity) {
      const weighed = Boolean(product.perKg);
      // A key kept from the other unit would change the wrong line.
      const kept = product.variantKey && /-KGM?$/i.test(product.variantKey) === weighed ? product.variantKey : null;
      const variantKey = kept ?? `${product.id}-${weighed ? 'KG' : 'EA'}`;
      // By weight and by the item are separate lines here, so the other one comes out.
      const other = inCart.filter((line) => line.id === product.id && line.perKg !== weighed).map((line) => ({ variantKey: line.variantKey, quantity: 0 }));
      const updates = [...other, { variantKey, quantity }];
      const data = await graphql('SetCartLineItemQuantity', WOOLWORTHS_SET_QUANTITY, { input: { cartLineItemQuantityUpdates: updates } }, false);
      return readCart(data.setCartLineItemQuantity);
    },
    // ---- Purchase history: Woolworths' own "buy again" list and past orders
    async history({ card = true } = {}) {
      const errors = [];
      let buyAgain = [];
      const purchases = [];
      try {
        const data = await graphql('ProductSearch', BUY_AGAIN_QUERY, { searchInput: { byBuyAgain: { sortBy: 'FREQUENCY', pageIndex: 0, pageSize: 36 } } });
        buyAgain = (data.My?.products?.results ?? []).map((item) => normalizeSummary(item, { card })).filter(Boolean);
      } catch (error) {
        errors.push(`Buy again: ${error.message}`);
      }
      try {
        const data = await graphql('Orders', ORDERS_QUERY, { input: { pageIndex: 0, pageSize: ORDERS_READ } });
        const orders = (data.orders?.results ?? []).filter((order) => !/cancel/i.test(order.orderStatus ?? ''));
        const details = await Promise.all(orders.map((order) => graphql('OrderDetails', ORDER_QUERY, { orderNumber: order.orderNumber })));
        details.forEach((detail, index) => {
          purchases.push(...normalizeOrderLines(detail.order, Date.parse(orders[index].createdDateTime)));
        });
      } catch (error) {
        errors.push(`Past orders: ${error.message}`);
      }
      return { buyAgain, purchases, errors };
    },

    // ---- Everyday Rewards
    async balance() {
      return normalizeBalance((await graphql('Rewards', REWARDS_BALANCE_QUERY)).me?.loyaltyBalance);
    },
    async offers() {
      return normalizeOffers((await graphql('AvailableBoostOffers', BOOSTS_QUERY)).availableBoostOffers);
    },
    async boost(offerIds) {
      return (await graphql('BoostOffers', BOOST_MUTATION, { offerIds }, false)).boostOffers ?? [];
    },
    async cartRewards() {
      return normalizeCartRewards((await graphql('CartRewards', CART_REWARDS_QUERY)).customerCart);
    },
    /** How much of the Rewards balance comes off this order; 0 keeps it. */
    async useRewards(cents) {
      await graphql('SetCartRewardsValue', USE_REWARDS_MUTATION, { setCartRewardsValueInput: { rewardsValueAsCents: cents } }, false);
    },
    // The account's pickup or delivery choice is made on Woolworths' own pages.
    async setStore() {},
    /** Call after signing in or out: it may be someone else now. */
    forget() {
      known = null;
    },
  };
}

export function normalizeNewWorldCart(cart) {
  const lines = (cart.products ?? []).map((item) => {
    const perKg = item.sale_type === 'WEIGHT';
    const quantity = perKg ? item.quantity / 1000 : item.quantity;
    return {
      id: item.productId,
      perKg,
      quantity,
      totalCents: item.price,
      name: [item.brand, item.name].filter(Boolean).join(' '),
      brand: item.brand ?? '',
      image: null,
      priceCents: quantity ? Math.round(item.price / quantity) : null,
    };
  });
  return {
    lines,
    subtotalCents: cart.subtotal ?? 0,
    savingsCents: 0,
    store: cart.store ? { id: cart.store.storeId, name: cart.store.storeName } : null,
    unavailable: (cart.unavailableProducts ?? []).map((item) => [item.brand, item.name].filter(Boolean).join(' ') || item.productId),
    problems: [],
  };
}

export function readToken(token) {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  } catch {
    return {};
  }
}

/** The date field is not documented, so try the likely ones. */
export function orderDate(order) {
  const value = [order.orderDate, order.createdDate, order.createdAt, order.date, order.transactionDate, order.timeslot?.date, order.timeslot?.cutOffDate, order.summary?.orderDate].find(Boolean);
  const date = Date.parse(value);
  return Number.isFinite(date) ? date : null;
}

/** `signIn` is the sign-in kept from before; see createNewWorldSignIn. */
export function createNewWorldAccount({ client, signIn }) {
  const api = createNewWorldApi(client, { signIn });
  const cart = async () => normalizeNewWorldCart(await api.call('/cart'));
  const whoIs = (token, { includeSubject = false } = {}) => {
    const claims = readToken(token);
    const signedIn = Array.isArray(claims.roles) && claims.roles.length > 0 && !claims.roles.includes('ANONYMOUS');
    return { signedIn, name: signedIn && claims.firstName !== 'anonymous' ? personName(claims.firstName) : null, ...(includeSubject && signedIn && { subject: claims.sub }) };
  };
  const status = async (options) => whoIs(await api.getToken(), options);
  return {
    status,
    /** Asked while the sign-in page is open, so it only looks: renewing then would cut across it. */
    async isSignedIn() {
      if (!signIn) return (await status()).signedIn;
      const held = await signIn.held();
      return Boolean(held) && whoIs(held.value).signedIn;
    },
    cart,
    /** Previous purchases, plus dates from past orders where they can be read. */
    async history({ lookup }) {
      const errors = [];
      let buyAgain = [];
      const purchases = [];
      try {
        const data = await api.call('/order/previousPurchases', { method: 'POST', body: { excludeCart: false, maximumResults: 36 } });
        const ids = (data.products ?? []).map((item) => item.productId).filter(Boolean);
        if (ids.length) buyAgain = await lookup(ids);
      } catch (error) {
        errors.push(`Previous purchases: ${error.message}`);
      }
      try {
        const data = await api.call(`/order/paged?page=1&size=${ORDERS_READ}&source=ALL`);
        const entries = (data.orders ?? [])
          .map((order) => ({ id: order.id ?? order.orderId, date: orderDate(order), instore: /in.?store/i.test(order.source ?? order.orderType ?? '') }))
          .filter((entry) => entry.id && entry.date);
        const details = await Promise.all(
          entries.map((entry) => api.call(entry.instore ? `/order/instore?orderId=${encodeURIComponent(entry.id)}` : `/order/${encodeURIComponent(entry.id)}`)),
        );
        details.forEach((detail, index) => {
          const { date } = entries[index];
          for (const line of detail.products ?? []) {
            if (!line.productId) continue;
            const weighed = line.saleType === 'WEIGHT';
            purchases.push({ id: line.productId, date, quantity: weighed ? line.quantity / 1000 : line.quantity, ...(line.saleType === 'UNITS' && { each: true }) });
          }
        });
      } catch (error) {
        errors.push(`Past orders: ${error.message}`);
      }
      return { buyAgain, purchases, errors };
    },
    async setQuantity(product, quantity) {
      const entry = { productId: product.id, quantity: product.perKg ? Math.round(quantity * 1000) : quantity, sale_type: product.perKg ? 'WEIGHT' : 'UNITS' };
      return normalizeNewWorldCart(await api.call('/cart', { method: 'POST', body: { products: [entry] }, idempotent: false }));
    },
    async setStore(storeId) {
      await api.call(`/cart/store/${encodeURIComponent(storeId)}`, { method: 'POST', body: {}, idempotent: false });
    },
    /** Call after signing in or out, so the old token is not reused. */
    forget: api.forget,
  };
}
