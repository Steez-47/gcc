// Watches a store sign-in window and closes it as soon as the store confirms
// the session is signed in, rather than waiting for the full homepage to load
// or for a slow polling interval.

const FALLBACK_MS = 1500;
const COOKIE_DEBOUNCE_MS = 50;
const COOKIE_QUIET_MS = 50;

export function isStoreHomePage(address, homeOrigin) {
  if (!URL.canParse(address)) return false;
  const url = new URL(address);
  return url.origin === homeOrigin && !url.pathname.startsWith('/auth/');
}

export function matchesHost(cookieDomain, host) {
  if (!cookieDomain) return false;
  const domain = cookieDomain.replace(/^\./, '').toLowerCase();
  const target = host.toLowerCase();
  return target === domain || target.endsWith(`.${domain}`);
}

export function watchSignIn({
  window,
  cookies,
  homeUrl,
  closeWhen,
  fallbackMs = FALLBACK_MS,
  cookieDebounceMs = COOKIE_DEBOUNCE_MS,
  cookieQuietMs = COOKIE_QUIET_MS,
}) {
  const { origin: homeOrigin, hostname: homeHost } = new URL(homeUrl);
  const contents = window.webContents;
  let stopped = false;
  let checking = false;
  let pendingUrl = null;
  let quietUntil = 0;
  let cookieTimer = null;

  function stop() {
    if (stopped) return;
    stopped = true;
    pendingUrl = null;
    clearInterval(timer);
    clearTimeout(cookieTimer);
    cookieTimer = null;
    cookies?.off('changed', onCookie);
    if (!window.isDestroyed()) {
      contents.off('did-redirect-navigation', onRedirect);
      contents.off('did-navigate', onNavigate);
      contents.off('did-navigate-in-page', onNavigateInPage);
      contents.off('dom-ready', onPageReady);
      contents.off('did-finish-load', onPageReady);
    }
  }

  async function check(address) {
    if (stopped || window.isDestroyed()) return;
    if (!isStoreHomePage(address, homeOrigin)) return;
    if (checking) {
      pendingUrl = address;
      return;
    }
    checking = true;
    try {
      if ((await closeWhen()) && !stopped && !window.isDestroyed()) {
        stop();
        window.close();
      }
    } catch (error) {
      console.warn(`Sign-in check failed: ${error.message}`);
    } finally {
      quietUntil = Date.now() + cookieQuietMs;
      checking = false;
    }
    if (!stopped && pendingUrl) {
      const next = pendingUrl;
      pendingUrl = null;
      check(next);
    }
  }

  const onRedirect = (details) => {
    if (details.isMainFrame) check(details.url);
  };
  const onNavigate = (_event, url) => check(url);
  const onNavigateInPage = (_event, url, isMainFrame) => {
    if (isMainFrame) check(url);
  };
  const onPageReady = () => check(contents.getURL());
  const onCookie = (_event, cookie, cause, removed) => {
    if (stopped || removed) return;
    if (cause === 'inserted-no-change-overwrite' || cause === 'inserted-no-value-change-overwrite') return;
    if (checking || Date.now() < quietUntil) return;
    if (!matchesHost(cookie?.domain, homeHost)) return;
    clearTimeout(cookieTimer);
    cookieTimer = setTimeout(() => {
      cookieTimer = null;
      if (!stopped && !window.isDestroyed()) check(contents.getURL());
    }, cookieDebounceMs);
  };

  contents.on('did-redirect-navigation', onRedirect);
  contents.on('did-navigate', onNavigate);
  contents.on('did-navigate-in-page', onNavigateInPage);
  contents.on('dom-ready', onPageReady);
  contents.on('did-finish-load', onPageReady);
  cookies?.on('changed', onCookie);

  const timer = setInterval(() => check(contents.getURL()), fallbackMs);

  return stop;
}
