import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createNewWorldAccount } from '../src/core/accounts.js';
import { HttpError } from '../src/core/http.js';
import { DEFAULT_STORE } from '../src/core/newworld.js';
import { createService } from '../src/core/service.js';
import { createNewWorldSignIn, keepSessionCookies } from '../src/core/session.js';

const NOW = Date.UTC(2026, 11, 10);
const jwt = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
const shopper = (minutes, extra = {}) => jwt({ roles: ['MEMBER'], firstName: 'sam', exp: NOW / 1000 + minutes * 60, ...extra });
const visitor = (minutes) => shopper(minutes, { roles: ['ANONYMOUS'], firstName: 'anonymous' });

const cookieJar = (held = {}) => ({
  held,
  get: async ({ name }) => (name in held ? [{ name, value: held[name] }] : []),
  remove: async (_url, name) => delete held[name],
});
const SIGNED_IN_BEFORE = { refresh_token: 'r', 'fs-was-logged-in': '1' };

test('cookies with no expiry date are given one, so they outlast the app', () => {
  const set = [];
  let changed;
  keepSessionCookies({ on: (_name, listener) => (changed = listener), set: async (details) => set.push(details) }, { now: () => NOW });
  const cookie = { name: 'sid', value: '1', domain: 'www.woolworths.co.nz', hostOnly: true, path: '/', secure: true, httpOnly: true, sameSite: 'lax', session: true };
  changed(null, cookie, 'explicit', false);
  changed(null, { ...cookie, name: 'all', domain: '.woolworths.co.nz', hostOnly: false }, 'explicit', false);
  changed(null, { ...cookie, session: false }, 'explicit', false); // already has a date
  changed(null, cookie, 'explicit', true); // being removed
  assert.equal(set.length, 2);
  assert.deepEqual(set[0], { url: 'https://www.woolworths.co.nz/', name: 'sid', value: '1', path: '/', secure: true, httpOnly: true, sameSite: 'lax', expirationDate: NOW / 1000 + 30 * 86400 });
  assert.deepEqual([set[1].url, set[1].domain], ['https://woolworths.co.nz/', '.woolworths.co.nz']);
});

function newWorld(held, renewed) {
  const jar = cookieJar(held);
  const asked = { renew: 0, visitor: 0 };
  const signIn = createNewWorldSignIn({
    cookies: jar,
    now: () => NOW,
    renew: async () => {
      asked.renew++;
      if (renewed) jar.held['fs-user-token'] = renewed;
    },
  });
  const client = {
    async request() {
      asked.visitor++;
      return { access_token: visitor(30) };
    },
  };
  return { account: createNewWorldAccount({ client, signIn }), signIn, jar, asked };
}

test('a New World token still good is used as it is', async () => {
  const { account, asked } = newWorld({ ...SIGNED_IN_BEFORE, 'fs-user-token': shopper(20, { sub: 'member' }) });
  assert.deepEqual(await account.status(), { signedIn: true, name: 'Sam' });
  assert.equal((await account.status({ includeSubject: true })).subject, 'member');
  assert.deepEqual(asked, { renew: 0, visitor: 0 });
});

test('a run-out New World token is renewed by the site, never asked for as a visitor', async () => {
  const { account, asked } = newWorld({ ...SIGNED_IN_BEFORE, 'fs-user-token': shopper(-5) }, shopper(30));
  assert.equal((await account.status()).signedIn, true);
  assert.deepEqual(asked, { renew: 1, visitor: 0 });
  const stuck = newWorld(SIGNED_IN_BEFORE);
  await assert.rejects(stuck.account.status(), /Could not renew/);
  assert.equal(stuck.asked.visitor, 0);
});

test('someone who never signed in to New World gets a visitor token', async () => {
  const { account, asked } = newWorld({});
  assert.deepEqual(await account.status(), { signedIn: false, name: null });
  assert.deepEqual(asked, { renew: 0, visitor: 1 });
});

test('the New World sign-in window only looks, and does not renew', async () => {
  const { account, jar, asked } = newWorld({ ...SIGNED_IN_BEFORE });
  assert.equal(await account.isSignedIn(), false);
  jar.held['fs-user-token'] = visitor(30);
  assert.equal(await account.isSignedIn(), false);
  jar.held['fs-user-token'] = shopper(30);
  assert.equal(await account.isSignedIn(), true);
  assert.deepEqual(asked, { renew: 0, visitor: 0 });
});

test('a token New World refuses is thrown away and renewed', async () => {
  const refused = shopper(20);
  const fresh = shopper(30);
  const jar = cookieJar({ ...SIGNED_IN_BEFORE, 'fs-user-token': refused });
  const signIn = createNewWorldSignIn({ cookies: jar, now: () => NOW, renew: async () => (jar.held['fs-user-token'] = fresh) });
  const sent = [];
  const client = {
    async request(_url, { headers }) {
      sent.push(headers.authorization);
      if (headers.authorization === `Bearer ${refused}`) throw new HttpError('no', 401);
      return { products: [] };
    },
  };
  await createNewWorldAccount({ client, signIn }).cart();
  assert.deepEqual(sent, [`Bearer ${refused}`, `Bearer ${fresh}`]);
});

/** A New World account whose trolley belongs to `store`. */
function accountAt(store) {
  const moved = [];
  const account = {
    store,
    moved,
    status: async () => ({ signedIn: true, name: 'Sam' }),
    cart: async () => ({ lines: [], subtotalCents: 0, savingsCents: 0, store: { id: account.store, name: `New World ${account.store}` }, unavailable: [], problems: [] }),
    async setStore(id) {
      moved.push(id);
      account.store = id;
    },
    forget() {},
  };
  return account;
}

async function serviceWith(account, directory) {
  const adapter = { setStore() {}, lookup: async () => [] };
  directory ??= await mkdtemp(path.join(tmpdir(), 'gcc-test-'));
  const service = await createService(directory, { adapters: { woolworths: adapter, newworld: adapter }, accounts: { woolworths: account, newworld: account } });
  return { service, directory };
}

test('the New World you picked is kept, and the account is moved to it', async () => {
  const { service, directory } = await serviceWith(accountAt('old'));
  await service.setStore('newworld', 'mine'); // picked before the app knew you were signed in
  const view = await service.refreshTrolley('newworld');
  assert.equal(service.getSettings().stores.newworld, 'mine');
  assert.deepEqual([view.store.id, view.storeChanged], ['mine', undefined]);

  // After a restart the account says otherwise again; the choice still holds.
  const account = accountAt('old');
  const again = (await serviceWith(account, directory)).service;
  assert.equal(again.getSettings().stores.newworld, 'mine');
  await again.refreshTrolley('newworld');
  assert.deepEqual(account.moved, ['mine']);
});

test('a location changed on New World’s own pages is followed', async () => {
  const account = accountAt('old');
  const { service } = await serviceWith(account);
  await service.setStore('newworld', 'mine');
  await service.refreshTrolley('newworld');
  account.store = 'theirs';
  const view = await service.refreshTrolley('newworld', { followAccount: true });
  assert.deepEqual([view.storeChanged, service.getSettings().stores.newworld], [true, 'theirs']);
});

test('with no New World picked, the app follows the account', async () => {
  const account = accountAt('theirs');
  const { service } = await serviceWith(account);
  await service.refreshTrolley('newworld');
  assert.deepEqual([service.getSettings().stores.newworld, account.moved], ['theirs', []]);
});

test('a New World chosen with an earlier version counts as picked', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gcc-test-'));
  const file = path.join(directory, 'settings.json');
  await writeFile(file, JSON.stringify({ retailer: 'newworld', stores: { newworld: 'mine' } }));
  const { service } = await serviceWith(accountAt('theirs'), directory);
  await service.refreshTrolley('newworld');
  assert.equal(service.getSettings().stores.newworld, 'mine');
  await service.setRetailer('woolworths');
  await service.flush();
  assert.equal(JSON.parse(await readFile(file, 'utf8')).stores.newworld, 'mine');

  await writeFile(file, JSON.stringify({ stores: { newworld: DEFAULT_STORE } }));
  const fresh = (await serviceWith(accountAt('theirs'), directory)).service;
  await fresh.refreshTrolley('newworld');
  assert.equal(fresh.getSettings().stores.newworld, 'theirs');
});

test('purchase history stays with the verified account, even across silent expiry and same-name switches', async () => {
  const account = accountAt(DEFAULT_STORE);
  let subject = 'first';
  let reads = 0;
  account.status = async () => ({ signedIn: !!subject, name: 'Sam', subject });
  account.history = async () => {
    reads++;
    return { buyAgain: [{ id: subject }], purchases: [] };
  };
  const { service } = await serviceWith(account);
  async function usuals() {
    const view = await service.refreshTrolley('newworld');
    assert.equal('subject' in view.account, false);
    return (await service.usuals('newworld')).map((product) => product.id);
  }
  assert.deepEqual(await usuals(), ['first']);
  assert.deepEqual(await usuals(), ['first']);
  assert.equal(reads, 1);
  subject = null;
  assert.deepEqual(await usuals(), []);
  subject = 'second';
  assert.deepEqual(await usuals(), ['second']);
  subject = 'third';
  assert.deepEqual(await usuals(), ['third']);
  assert.equal(reads, 3);
});

test('a late history reply cannot populate the next session without an account identifier', async () => {
  const account = accountAt(DEFAULT_STORE);
  const older = Promise.withResolvers();
  account.history = () => older.promise;
  const { service } = await serviceWith(account);
  await service.refreshTrolley('newworld');
  const loading = service.usuals('newworld');
  account.history = async () => ({ buyAgain: [{ id: 'second' }], purchases: [] });
  await service.refreshTrolley('newworld');
  older.resolve({ buyAgain: [{ id: 'first' }], purchases: [] });
  assert.deepEqual(await loading, [{ id: 'second' }]);
  assert.deepEqual(await service.usuals('newworld'), [{ id: 'second' }]);
});

test('sign-in transfers wait for confirmation of the selected store and retry after a failed move', async () => {
  const account = accountAt('previous');
  const { service } = await serviceWith(account);
  const product = { id: 'tea', name: 'Tea', retailer: 'newworld', priceCents: 500 };
  await service.setStore('newworld', 'selected');
  await service.setQuantity('newworld', product, 2);
  const writes = [];
  account.setQuantity = async ({ id }, quantity) => {
    writes.push(account.store);
    return { ...(await account.cart()), lines: [{ id, quantity, totalCents: 500 * quantity }] };
  };
  const move = account.setStore;
  account.setStore = async () => {}; // accepted, but the cart still belongs to the old store
  const failed = await service.refreshTrolley('newworld');
  assert.match(failed.notice, /not confirmed/);
  assert.deepEqual(writes, []);
  account.setStore = move;
  const moved = await service.refreshTrolley('newworld');
  assert.deepEqual(writes, ['selected']);
  assert.equal(moved.lines[0].quantity, 2);
  assert.deepEqual((await service.signedOut('newworld')).lines, []);
});

test('an account change during a failed removal stops a clear before editing the next account', async () => {
  const account = accountAt(DEFAULT_STORE);
  let subject = 'first';
  const removed = [];
  account.status = async () => ({ signedIn: true, name: 'Sam', subject });
  const cart = account.cart;
  account.cart = async () => ({
    ...(await cart()),
    lines: (subject === 'first' ? ['a', 'b'] : ['b']).map((id) => ({ id, quantity: 1, totalCents: 100 })),
  });
  account.setQuantity = async (product) => {
    removed.push(product.id);
    subject = 'second';
    throw new Error('Account changed');
  };
  const { service } = await serviceWith(account);
  await service.refreshTrolley('newworld');
  const view = await service.clearTrolley('newworld');
  assert.deepEqual(removed, ['a']);
  assert.deepEqual(view.removed, []);
  assert.deepEqual(view.lines.map((line) => line.product.id), ['b']);
  assert.match(view.notice, /Could not finish/);
});
