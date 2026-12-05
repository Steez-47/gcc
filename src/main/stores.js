// Each store gets its own persistent browser session. You sign in and pay on the
// store's own pages inside those windows; the app only reads the account and
// trolley through the same session. Passwords never pass through app code.

import { BrowserWindow, session } from 'electron';
import { createNewWorldAccount, createWoolworthsAccount, PAGES } from '../core/accounts.js';
import { createClient } from '../core/http.js';

const sessions = new Map();

function storeSession(retailer) {
  if (!sessions.has(retailer)) {
    const own = session.fromPartition(`persist:store-${retailer}`);
    own.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    sessions.set(retailer, own);
  }
  return sessions.get(retailer);
}

export function createAccounts() {
  const client = (retailer) =>
    createClient({ userAgent: null, fetchImpl: (url, options) => storeSession(retailer).fetch(url, { ...options, credentials: 'include' }) });
  return {
    woolworths: createWoolworthsAccount({ client: client('woolworths') }),
    newworld: createNewWorldAccount({ client: client('newworld') }),
  };
}

const webPreferences = (retailer) => ({ session: storeSession(retailer), sandbox: true, contextIsolation: true, nodeIntegration: false });

const isWeb = (address) => /^(https:|about:blank)/.test(address);

/** Keeps a store window on secure pages and always shows whose page it is. */
function guard(window, retailer) {
  const contents = window.webContents;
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
 * Opens one of the store's own pages. Resolves when the window closes. With
 * `closeWhen`, it is checked on each store page and closes the window once true.
 */
export function openStoreWindow(retailer, page, { parent, closeWhen } = {}) {
  if (open.has(retailer)) {
    open.get(retailer).window.focus();
    return open.get(retailer).closed;
  }
  const window = new BrowserWindow({ parent, width: 1120, height: 860, autoHideMenuBar: true, title: 'Loading…', webPreferences: webPreferences(retailer) });
  guard(window, retailer);
  const closed = new Promise((resolve) => {
    let timer = null;
    let checking = false;
    if (closeWhen) {
      const home = new URL(PAGES[retailer].home).origin;
      timer = setInterval(async () => {
        if (checking || window.isDestroyed() || window.webContents.isLoading()) return;
        const address = window.webContents.getURL();
        if (!URL.canParse(address) || new URL(address).origin !== home || new URL(address).pathname.startsWith('/auth/')) return;
        checking = true;
        try {
          if ((await closeWhen()) && !window.isDestroyed()) window.close();
        } catch (error) {
          console.warn(`Sign-in check failed: ${error.message}`);
        }
        checking = false;
      }, 2500);
    }
    window.on('closed', () => {
      clearInterval(timer);
      open.delete(retailer);
      resolve();
    });
  });
  open.set(retailer, { window, closed });
  window.loadURL(PAGES[retailer][page]).catch((error) => console.warn(`Could not load ${retailer} ${page}: ${error.message}`));
  return closed;
}

export async function clearStoreSession(retailer) {
  open.get(retailer)?.window.close();
  await storeSession(retailer).clearStorageData();
  await storeSession(retailer).clearCache();
}
