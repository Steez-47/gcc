import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createNewWorldAccount, createWoolworthsAccount } from '../src/core/accounts.js';
import { isStoreHomePage, matchesHost, watchSignIn } from '../src/main/signin.js';

const HOME = 'https://www.woolworths.co.nz';

function fakeWindow(initialUrl = `${HOME}/auth/login`) {
  const contents = new EventEmitter();
  let url = initialUrl;
  let destroyed = false;
  let closed = false;
  contents.getURL = () => url;
  contents.isLoading = () => true; // stays true on purpose: checks must not wait for full page load
  const win = {
    webContents: contents,
    isDestroyed: () => destroyed,
    close() {
      closed = true;
      destroyed = true;
    },
    setUrl(next) {
      url = next;
    },
    get closed() {
      return closed;
    },
  };
  return win;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('isStoreHomePage matches non-auth pages on the store origin', () => {
  assert.equal(isStoreHomePage('https://www.woolworths.co.nz/', HOME), true);
  assert.equal(isStoreHomePage('https://www.woolworths.co.nz/shop/browse', HOME), true);
  assert.equal(isStoreHomePage('https://www.woolworths.co.nz/auth/login', HOME), false);
  assert.equal(isStoreHomePage('https://www.woolworths.co.nz/auth/callback?code=1', HOME), false);
  assert.equal(isStoreHomePage('https://auth.woolworths.co.nz/login', HOME), false);
  assert.equal(isStoreHomePage('not-a-url', HOME), false);
});

test('matchesHost matches exact and parent cookie domains only', () => {
  assert.equal(matchesHost('www.woolworths.co.nz', 'www.woolworths.co.nz'), true);
  assert.equal(matchesHost('.woolworths.co.nz', 'www.woolworths.co.nz'), true);
  assert.equal(matchesHost('woolworths.co.nz', 'www.woolworths.co.nz'), true);
  assert.equal(matchesHost('evilwoolworths.co.nz', 'www.woolworths.co.nz'), false);
  assert.equal(matchesHost('.login.clubplus.co.nz', 'www.newworld.co.nz'), false);
  assert.equal(matchesHost('', 'www.woolworths.co.nz'), false);
});

test('closes immediately on main-frame redirect to store home without waiting for page load', async () => {
  const win = fakeWindow('https://auth.woolworths.co.nz/u/login');
  const cookies = new EventEmitter();
  let checks = 0;
  const stop = watchSignIn({
    window: win,
    cookies,
    homeUrl: HOME,
    fallbackMs: 60_000,
    closeWhen: async () => {
      checks++;
      return true;
    },
  });

  // Sub-frame and /auth/ redirects are ignored.
  win.webContents.emit('did-redirect-navigation', { url: `${HOME}/`, isMainFrame: false });
  win.webContents.emit('did-redirect-navigation', { url: `${HOME}/auth/callback?code=abc`, isMainFrame: true });
  await flush();
  assert.equal(checks, 0);
  assert.equal(win.closed, false);

  // Main-frame redirect from /auth/callback to / triggers immediately even while
  // getURL() is still the old URL and isLoading() is still true.
  win.webContents.emit('did-redirect-navigation', { url: `${HOME}/`, isMainFrame: true });
  await flush();
  assert.equal(checks, 1);
  assert.equal(win.closed, true);
  assert.equal(cookies.listenerCount('changed'), 0);
  stop();
});

test('closes immediately on did-navigate and main-frame did-navigate-in-page', async () => {
  for (const emit of [
    (win) => win.webContents.emit('did-navigate', {}, `${HOME}/`),
    (win) => {
      win.webContents.emit('did-navigate-in-page', {}, `${HOME}/`, false);
      assert.equal(win.closed, false);
      win.webContents.emit('did-navigate-in-page', {}, `${HOME}/`, true);
    },
  ]) {
    const win = fakeWindow(`${HOME}/auth/callback`);
    const cookies = new EventEmitter();
    const stop = watchSignIn({ window: win, cookies, homeUrl: HOME, fallbackMs: 60_000, closeWhen: async () => true });
    emit(win);
    await flush();
    assert.equal(win.closed, true);
    stop();
  }
});

test('re-checks immediately if another navigation arrives while a check is in flight', async () => {
  const win = fakeWindow('https://auth.woolworths.co.nz/u/login');
  const cookies = new EventEmitter();
  let releaseFirst;
  let checks = 0;
  const stop = watchSignIn({
    window: win,
    cookies,
    homeUrl: HOME,
    fallbackMs: 60_000,
    closeWhen: async () => {
      checks++;
      if (checks === 1) {
        await new Promise((resolve) => (releaseFirst = resolve));
        return false;
      }
      return true;
    },
  });

  win.webContents.emit('did-redirect-navigation', { url: `${HOME}/`, isMainFrame: true });
  await flush();
  assert.equal(checks, 1);

  // While the first check is still running, navigation commits.
  win.setUrl(`${HOME}/`);
  win.webContents.emit('did-navigate', {}, `${HOME}/`);
  releaseFirst();
  await flush();
  await flush();

  assert.equal(checks, 2);
  assert.equal(win.closed, true);
  stop();
});

test('closes promptly on store cookie change and ignores cookies from its own check', async () => {
  const win = fakeWindow(`${HOME}/`);
  const cookies = new EventEmitter();
  let signedIn = false;
  let checks = 0;
  const stop = watchSignIn({
    window: win,
    cookies,
    homeUrl: HOME,
    fallbackMs: 60_000,
    cookieDebounceMs: 10,
    cookieQuietMs: 15,
    closeWhen: async () => {
      checks++;
      // Simulate the check's own HTTP response updating a rolling cookie.
      cookies.emit('changed', {}, { domain: '.woolworths.co.nz', name: 'ak_bmsc' }, 'explicit', false);
      return signedIn;
    },
  });

  // Trigger one check while signed out; the cookie emitted during closeWhen must NOT loop.
  win.webContents.emit('did-navigate', {}, `${HOME}/`);
  await wait(40);
  assert.equal(checks, 1);
  assert.equal(win.closed, false);

  // Ignored cookie changes: removed, no-value-change, unrelated domain.
  cookies.emit('changed', {}, { domain: '.woolworths.co.nz', name: 'sid' }, 'explicit', true);
  cookies.emit('changed', {}, { domain: '.woolworths.co.nz', name: 'sid' }, 'inserted-no-value-change-overwrite', false);
  cookies.emit('changed', {}, { domain: '.example.com', name: 'sid' }, 'explicit', false);
  await wait(25);
  assert.equal(checks, 1);

  // A real auth cookie lands on the store domain -> debounced burst runs one check and closes.
  signedIn = true;
  cookies.emit('changed', {}, { domain: '.woolworths.co.nz', name: 'auth1' }, 'explicit', false);
  cookies.emit('changed', {}, { domain: 'www.woolworths.co.nz', name: 'auth2' }, 'explicit', false);
  await wait(30);
  assert.equal(checks, 2);
  assert.equal(win.closed, true);
  assert.equal(cookies.listenerCount('changed'), 0);
  stop();
});

test('Woolworths isSignedIn skips the extra customer-name GraphQL call', async () => {
  const calls = [];
  const account = createWoolworthsAccount({
    client: {
      async request(url) {
        calls.push(url);
        if (url.endsWith('/auth/profile')) return { sub: '1', name: 'a@example.com' };
        return { data: { me: { profile: { name: { firstName: 'Alex' } } } } };
      },
    },
  });

  assert.equal(await account.isSignedIn(), true);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].endsWith('/auth/profile'));
});

test('New World isSignedIn caches the signed-in token for the immediate status call', async () => {
  let tokenRequests = 0;
  const payload = Buffer.from(JSON.stringify({ roles: ['MEMBER'], firstName: 'Sam' })).toString('base64url');
  const account = createNewWorldAccount({
    client: {
      async request(url) {
        tokenRequests++;
        assert.ok(url.endsWith('/api/user/get-current-user'));
        return {
          access_token: `h.${payload}.s`,
          current_time: '2026-12-10T00:00:00Z',
          expires_time: '2026-12-10T00:30:00Z',
        };
      },
    },
  });

  assert.equal(await account.isSignedIn(), true);
  assert.deepEqual(await account.status(), { signedIn: true, name: 'Sam' });
  assert.equal(tokenRequests, 1);
});
