// Each store gets its own persistent browser session. You sign in and pay on the
// store's own pages inside those windows; the app only reads the account and
// trolley through the same session. Passwords never pass through app code. The
// two clearance shops get the same, for their carts.

import { BrowserWindow, Menu, session } from 'electron';
import { createNewWorldAccount, createWoolworthsAccount, PAGES } from '../core/accounts.js';
import { createClient } from '../core/http.js';
import { createNewWorldSignIn, keepSessionCookies } from '../core/session.js';
import { addContextMenu } from './context-menu.js';
import { watchSignIn } from './signin.js';

const RENEW_TIMEOUT_MS = 20000;
const RENEW_SETTLE_MS = 5000; // after the page has loaded, in case no new token is coming
const COOKIE_SETTLE_MS = 500; // for the cookies that arrive along with the token

const sessions = new Map();

function storeSession(retailer) {
  if (!sessions.has(retailer)) {
    const own = session.fromPartition(`persist:store-${retailer}`);
    own.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    keepSessionCookies(own.cookies);
    sessions.set(retailer, own);
  }
  return sessions.get(retailer);
}

/** Asks as the shop's own window would, cookies and all. */
export const storeFetch = (retailer) => (url, options) => storeSession(retailer).fetch(url, { ...options, credentials: 'include' });

export function createAccounts() {
  const client = (retailer) =>
    createClient({ userAgent: null, fetchImpl: storeFetch(retailer) });
  // Each session is opened by the first thing that needs it, so shopping at one store does not start the others'.
  const cookies = {
    get: (filter) => storeSession('newworld').cookies.get(filter),
    remove: (url, name) => storeSession('newworld').cookies.remove(url, name),
  };
  const newWorldSignIn = createNewWorldSignIn({ cookies, renew: renewNewWorld });
  return {
    woolworths: createWoolworthsAccount({ client: client('woolworths') }),
    newworld: createNewWorldAccount({ client: client('newworld'), signIn: newWorldSignIn }),
  };
}

/** Loads New World's home page out of sight, so that the site renews its own sign-in. */
function renewNewWorld() {
  const { cookies } = storeSession('newworld');
  const window = new BrowserWindow({ show: false, webPreferences: { ...webPreferences('newworld'), images: false, backgroundThrottling: false } });
  const contents = window.webContents;
  contents.setAudioMuted(true);
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return new Promise((resolve) => {
    let settle = null;
    const done = () => {
      clearTimeout(limit);
      clearTimeout(settle);
      cookies.off('changed', onCookie);
      if (!window.isDestroyed()) window.destroy();
      resolve();
    };
    const doneIn = (ms) => {
      clearTimeout(settle);
      settle = setTimeout(done, ms);
    };
    const onCookie = (_event, cookie, _cause, removed) => {
      if (!removed && cookie.name === 'fs-user-token') doneIn(COOKIE_SETTLE_MS);
    };
    const limit = setTimeout(done, RENEW_TIMEOUT_MS);
    cookies.on('changed', onCookie);
    contents.once('did-finish-load', () => settle ?? doneIn(RENEW_SETTLE_MS));
    contents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
      // -3 is a load cut short by another, as when the page moves on by itself.
      if (isMainFrame && code !== -3) done();
    });
    // Failures are heard above.
    contents.loadURL(PAGES.newworld.home).catch(() => {});
  });
}

const webPreferences = (retailer) => ({ session: storeSession(retailer), sandbox: true, contextIsolation: true, nodeIntegration: false });

const isWeb = (address) => /^(https:|about:blank)/.test(address);

/** Keeps a store window on secure pages and always shows whose page it is. */
function guard(window, retailer) {
  const contents = window.webContents;
  addContextMenu(window, Menu, { isPage: true });
  window.on('page-title-updated', (event, title) => {
    event.preventDefault();
    const host = URL.canParse(contents.getURL()) ? new URL(contents.getURL()).host : '';
    window.setTitle(`${host} · ${title}`);
  });
  for (const name of ['will-navigate', 'will-redirect']) {
    contents.on(name, (event) => {
      if (!isWeb(event.url)) event.preventDefault();
    });
  }
  contents.setWindowOpenHandler(({ url }) =>
    isWeb(url) ? { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: webPreferences(retailer) } } : { action: 'deny' },
  );
  contents.on('did-create-window', (child) => guard(child, retailer));
}

const open = new Map();

/**
 * Opens one of the store's own pages, named in `PAGES` or given as an address.
 * Resolves when the window closes. With `closeWhen`, it is checked on each store
 * page and closes the window once true. A window already open is brought to the
 * front, and taken to the page again with `reload`.
 */
export function openStoreWindow(retailer, page, { parent, closeWhen, reload = false } = {}) {
  const address = PAGES[retailer]?.[page] ?? page;
  const load = (window) =>
    window.loadURL(address).catch((error) => {
      if (!window.isDestroyed()) console.warn(`Could not load ${retailer} ${page}: ${error.message}`);
    });
  if (open.has(retailer)) {
    const { window, closed } = open.get(retailer);
    if (reload) load(window);
    window.focus();
    return closed;
  }
  const window = new BrowserWindow({ parent, width: 1120, height: 860, autoHideMenuBar: true, title: 'Loading…', webPreferences: webPreferences(retailer) });
  guard(window, retailer);
  const closed = new Promise((resolve) => {
    const stop = closeWhen
      ? watchSignIn({ window, cookies: storeSession(retailer).cookies, homeUrl: PAGES[retailer].home, closeWhen })
      : null;
    window.on('closed', () => {
      stop?.();
      open.delete(retailer);
      // A new sign-in should be on disk even if the app is killed soon after.
      storeSession(retailer).cookies.flushStore().catch((error) => console.warn(`Could not save the sign-in: ${error.message}`));
      resolve();
    });
  });
  open.set(retailer, { window, closed });
  load(window);
  return closed;
}

export async function clearStoreSession(retailer) {
  open.get(retailer)?.window.close();
  await storeSession(retailer).clearStorageData();
  await storeSession(retailer).clearCache();
}
