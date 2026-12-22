import { app, BrowserWindow, dialog, ipcMain, Menu, net, Notification, screen, shell } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { whatsNew } from '../core/changelog.js';
import { bestRateCents } from '../core/pricing.js';
import { createService, RETAILERS } from '../core/service.js';
import { SHOP_NAMES } from '../core/shops.js';
import { addContextMenu } from './context-menu.js';
import { printPage, savePdf } from './paper.js';
import { clearStoreSession, createAccounts, openStoreWindow, storeFetch } from './stores.js';
import { applyAppTuning } from './tuning.js';
import { placeWindow, readPlace, rememberPlace } from './window-state.js';
import { isZoomIn } from './zoom.js';

applyAppTuning(app);

const here = path.dirname(fileURLToPath(import.meta.url));
const page = path.join(here, '../renderer/index.html');
const linuxIconSource = path.join(here, '../../assets/icon.png');
// Packaged Windows apps inherit the SVG-derived icon embedded in GCC.exe.
const appIcon = process.platform === 'win32' && app.isPackaged ? undefined : linuxIconSource;
const SHOP_HOSTS = new Set(['www.woolworths.co.nz', 'www.newworld.co.nz', 'www.crackerjack.co.nz', 'reducedtoclearonline.co.nz']);
const USAGE_PAGE = 'https://chatgpt.com/settings/usage';
const LINKS = { issues: 'https://github.com/Steez-47/gcc/issues', releases: 'https://github.com/Steez-47/gcc/releases' };
const CALLS = [
  'getSettings',
  'homeSeen',
  'homeDeals',
  'homeEssentials',
  'homePersonal',
  'homePairs',
  'homeFeed',
  'homeFresh',
  'setFilters',
  'setAskStores',
  'setRetailer',
  'setClearance',
  'setStore',
  'setCard',
  'stores',
  'categories',
  'list',
  'detail',
  'compareProduct',
  'usuals',
  'removedUsuals',
  'removeUsual',
  'restoreUsual',
  'clearTrolley',
  'trolley',
  'refreshTrolley',
  'setQuantity',
  'savedProduct',
  'rewards',
  'cartRewards',
  'boostOffers',
  'useRewards',
  'catalogueStatus',
  'cancelDownload',
  'refreshPrices',
  'setBudget',
  'dietChoices',
  'setDiet',
  'priceHistory',
  'watches',
  'setWatch',
  'removeWatch',
  'bundles',
  'saveBundle',
  'deleteBundle',
  'swaps',
  'compareTrolley',
  'matchList',
  'protein',
];

let window = null;

async function openShopPage(address) {
  const url = new URL(address);
  if (url.protocol !== 'https:' || !SHOP_HOSTS.has(url.host)) throw new Error('Only the shops’ own pages can be opened');
  await shell.openExternal(url.href);
}

async function openLink(name) {
  if (!Object.hasOwn(LINKS, name)) throw new Error(`Unknown link: ${name}`);
  await shell.openExternal(LINKS[name]);
}

async function exportCatalogue(service, format) {
  const extension = format === 'json' ? 'json' : 'csv';
  const { filePath, canceled } = await dialog.showSaveDialog(window, {
    defaultPath: path.join(app.getPath('downloads'), `gcc-products.${extension}`),
    filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
  });
  if (canceled || !filePath) return null;
  const count = await service.exportCatalogue(filePath, extension);
  return { filePath, count };
}

function accountCalls(service, accounts) {
  const check = (retailer) => {
    if (!RETAILERS.includes(retailer)) throw new Error(`Unknown retailer: ${retailer}`);
  };
  const signIn = async (retailer) => {
    check(retailer);
    let detected = false;
    await openStoreWindow(retailer, 'signIn', {
      parent: window,
      closeWhen: async () => {
        accounts[retailer].forget();
        const ok = await accounts[retailer].isSignedIn();
        if (ok) detected = true;
        return ok;
      },
    });
    if (!detected) accounts[retailer].forget();
    return service.refreshTrolley(retailer);
  };
  return {
    signIn,
    /** The clearance shops' carts, in the same kind of window the supermarkets get. */
    async shopCheckout(shop) {
      if (!Object.hasOwn(SHOP_NAMES, shop)) throw new Error(`Unknown shop: ${shop}`);
      const { url, ...leftOut } = await service.fillShopCart(shop, storeFetch(shop));
      // Not waited for: nothing of GCC's changes when the window closes.
      openStoreWindow(shop, url, { parent: window, reload: true });
      return leftOut;
    },
    async signOut(retailer) {
      check(retailer);
      await clearStoreSession(retailer);
      return service.signedOut(retailer);
    },
    /** Payment happens on the store's own trolley and checkout pages. */
    async checkout(retailer) {
      check(retailer);
      let view = await service.refreshTrolley(retailer);
      if (!view.account.signedIn) view = await signIn(retailer);
      if (!view.account.signedIn) return view;
      await openStoreWindow(retailer, 'trolley', { parent: window });
      accounts[retailer].forget();
      return service.refreshTrolley(retailer, { followAccount: true });
    },
  };
}

/** The assistant is only read in once it is used. */
function assistantCalls(service) {
  let loading = null;
  const load = () =>
    (loading ??= import('./assistant.js')
      .then(({ createDesktopAssistant }) => createDesktopAssistant({ service, directory: app.getPath('userData'), send: (event) => window?.webContents.send('gcc:assistant', event) }))
      .catch((error) => {
        loading = null;
        throw error;
      }));
  const on = (method) => async (...args) => (await load())[method](...args);
  return {
    assistantStatus: on('status'),
    assistantSignIn: on('signIn'),
    assistantCancelSignIn: on('cancelSignIn'),
    assistantSignOut: on('signOut'),
    assistantModels: on('models'),
    assistantSetPrefs: on('setPrefs'),
    assistantAsk: on('ask'),
    assistantStop: on('stop'),
    assistantReset: on('reset'),
    openChatGptUsage: () => shell.openExternal(USAGE_PAGE),
  };
}

const windowState = () => ({ maximized: Boolean(window?.isMaximized()) });

/** The buttons of the app's own title bar. */
function windowControl(action) {
  if (action === 'minimize') window.minimize();
  else if (action === 'maximize') window.isMaximized() ? window.unmaximize() : window.maximize();
  else if (action === 'close') window.close();
  else if (action !== 'state') throw new Error(`Unknown window action: ${action}`);
  return action === 'close' ? null : windowState();
}

function throttleProgress(send, intervalMs = 150) {
  let last = 0;
  let timer = null;
  let latest = null;
  const flush = () => {
    clearTimeout(timer);
    timer = null;
    if (latest) {
      last = Date.now();
      send(latest);
      latest = null;
    }
  };
  const emit = (progress) => {
    const now = Date.now();
    if (now - last >= intervalMs) {
      clearTimeout(timer);
      timer = null;
      latest = null;
      last = now;
      send(progress);
      return;
    }
    latest = progress;
    if (!timer) timer = setTimeout(flush, intervalMs - (now - last));
  };
  emit.flush = flush;
  return emit;
}

/** `updater` is a promise: the library behind it is heavy, so it loads once the window is up. */
function buildCalls(service, accounts, updater) {
  const handlers = {
    windowControl,
    appVersion: () => app.getVersion(),
    updateState: async () => (await updater).state(),
    checkForUpdate: async () => (await updater).checkNow(),
    async setNightly(on) {
      const settings = await service.setNightly(on);
      (await updater).setNightly(settings.nightly);
      return settings;
    },
    applyUpdate: async () => (await updater).apply(),
    ...Object.fromEntries(CALLS.map((name) => [name, (...args) => service[name](...args)])),
    ...accountCalls(service, accounts),
    ...assistantCalls(service),
    downloadCatalogue: async (retailer) => {
      const emit = throttleProgress((progress) => window?.webContents.send('gcc:progress', progress));
      try {
        return await service.downloadCatalogue(retailer, emit);
      } finally {
        emit.flush();
      }
    },
    exportCatalogue: (format) => exportCatalogue(service, format),
    whatsNew: async () => whatsNew(await readFile(path.join(here, '../../CHANGELOG.md'), 'utf8'), app.getVersion()),
    printPage: () => printPage(window),
    savePdf: (title) => savePdf(window, title),
    openShopPage,
    openLink,
  };
  return handlers;
}

/** The window opens while the saved data is still being read, so a call waits for `ready`. */
function registerCalls(ready) {
  ipcMain.handle('gcc:call', async (event, name, args) => {
    // Only the app's own window may call in; store windows have no bridge at all,
    // and this window is never allowed to navigate away from its page. (Comparing
    // file addresses as text would be fragile with Windows paths.)
    if (event.sender !== window?.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error('Unexpected caller');
    // Window controls and version need not wait for disk reads to finish.
    if (name === 'windowControl') {
      try {
        return { value: windowControl(...args) };
      } catch (error) {
        return { error: error.message };
      }
    }
    if (name === 'appVersion') return { value: app.getVersion() };
    const handlers = await ready;
    if (!Object.hasOwn(handlers, name)) throw new Error(`Unknown call: ${name}`);
    // Errors are returned as data so the message reaches the UI unwrapped.
    try {
      return { value: await handlers[name](...args) };
    } catch (error) {
      console.warn(`${name} failed: ${error.message}`);
      return { error: error.message };
    }
  });
}

function createWindow() {
  const placeFile = path.join(app.getPath('userData'), 'window.json');
  const primary = screen.getPrimaryDisplay();
  const others = screen.getAllDisplays().filter((display) => display.id !== primary.id);
  const { maximized, ...bounds } = placeWindow(readPlace(placeFile), [primary, ...others].map((display) => display.workArea));
  window = new BrowserWindow({
    ...bounds,
    minWidth: 880,
    minHeight: Math.min(560, bounds.height),
    center: bounds.x === undefined,
    title: 'GCC',
    // No system title bar on any platform: the header is the title bar.
    frame: false,
    backgroundColor: '#101014',
    icon: appIcon,
    autoHideMenuBar: true,
    // Nothing in the window needs spell checking, and its dictionaries cost memory.
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      enableWebSQL: false,
    },
  });
  if (maximized) window.maximize();
  rememberPlace(window, placeFile);
  addContextMenu(window, Menu);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('before-input-event', (event, input) => {
    if (!isZoomIn(input)) return;
    event.preventDefault();
    window.webContents.zoomLevel += 0.5;
  });
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  for (const change of ['maximize', 'unmaximize']) window.on(change, () => window.webContents.send('gcc:window', windowState()));
  window.on('closed', () => {
    window = null;
    app.quit();
  });
  window.loadFile(page);
  return new Promise((resolve) => window.webContents.once('did-finish-load', resolve));
}

/** Says when a watched price is reached. Each price is only mentioned once. */
function watchPrices(service) {
  const check = async () => {
    try {
      for (const { product } of await service.checkWatches()) {
        const rate = `$${(bestRateCents(product) / 100).toFixed(2)}${product.perKg ? '/kg' : ''}`;
        const deal = product.multibuy ? ` when you buy ${product.multibuy.qty}` : '';
        const note = new Notification({
          title: `${product.name} is ${rate}${deal}`,
          body: `At your price at ${SHOP_NAMES[product.shop] ?? (product.retailer === 'newworld' ? 'New World' : 'Woolworths')}.`,
          icon: appIcon,
        });
        note.on('click', () => {
          if (window?.isMinimized()) window.restore();
          window?.focus();
        });
        note.show();
      }
    } catch (error) {
      console.warn(`Price watch failed: ${error.message}`);
    }
  };
  // Checking marks a price as told, so only check where it can be told.
  if (!Notification.isSupported()) return;
  setTimeout(check, 20_000);
  setInterval(check, 3 * 60 * 60 * 1000);
}

// Lets Windows group the window with its shortcut on the taskbar.
app.setAppUserModelId('io.github.steez47.gcc');

function syncDesktopIcon() {
  if (process.platform !== 'linux' || !app.isPackaged) return Promise.resolve();
  return import('./desktop-icon.js')
    .then(({ syncLinuxDesktopIcon }) => syncLinuxDesktopIcon({ sourceIcon: linuxIconSource, userData: app.getPath('userData') }))
    .catch((error) => console.warn(`Could not sync desktop icon: ${error.message}`));
}

// Installing an update on quit, the AppImage updater runs the new file once and
// waits for it. Refresh the desktop icon before exiting rather than opening a window.
if (process.env.APPIMAGE_EXIT_AFTER_INSTALL === 'true') {
  Promise.race([syncDesktopIcon(), new Promise((resolve) => setTimeout(resolve, 4000))]).finally(() => app.exit(0));
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app
    .whenReady()
    .then(async () => {
      const loaded = createWindow();
      loaded.then(() => syncDesktopIcon());
      const accounts = createAccounts();
      // The window comes first. What it needs from the saved data is waited for.
      // Reduced to Clear turns away Electron's Node requests as too many, but answers the browser's.
      const servicing = createService(app.getPath('userData'), { accounts, clearanceFetch: (url, options) => net.fetch(url, options) });
      let updating;
      const ready = servicing.then((service) => {
        // The window is still starting. The answers can be on their way by the time it asks.
        service.warmUp();
        // Only once the window has shown its first page is the update library read in.
        updating = loaded.then(async () => {
          const { createUpdater } = await import('./updater.js');
          const updater = createUpdater({
            nightly: Boolean(service.getSettings().nightly),
            onChange: (state) => window?.webContents.send('gcc:update', state),
            beforeRestart: () => service.flush(),
          });
          updater.start();
          return updater;
        });
        updating.catch((error) => console.warn(`Updates are off: ${error.message}`));
        return buildCalls(service, accounts, updating);
      });
      // A failure to start is reported below; calls made meanwhile just fail with it.
      ready.catch(() => {});
      registerCalls(ready);
      const service = await servicing;
      // Let any trolley write finish before the process goes away.
      app.once('will-quit', (event) => {
        event.preventDefault();
        service.flush().finally(() => app.exit(0));
      });
      watchPrices(service);
    })
    .catch((error) => {
      dialog.showErrorBox('GCC could not start', error.stack ?? error.message);
      app.quit();
    });
}
