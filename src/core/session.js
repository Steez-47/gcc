// Staying signed in from one run of the app to the next.

import { readToken } from './accounts.js';

const NEW_WORLD = 'https://www.newworld.co.nz';
const KEEP_SECONDS = 30 * 24 * 60 * 60;
const TOKEN_MARGIN_MS = 60000;

/**
 * Electron forgets cookies that have no expiry date as soon as the app closes,
 * which signs you out. So each one is given a date. The store still ends the
 * sign-in whenever it likes, and signing out clears the lot.
 */
export function keepSessionCookies(cookies, { now = Date.now } = {}) {
  cookies.on('changed', (_event, cookie, _cause, removed) => {
    if (removed || !cookie.session) return;
    const { name, value, domain, hostOnly, path, secure, httpOnly, sameSite } = cookie;
    cookies
      .set({
        url: `${secure ? 'https' : 'http'}://${domain.replace(/^\./, '')}${path}`,
        // Naming the domain of a one-host cookie would widen it to subdomains.
        ...(!hostOnly && { domain }),
        name,
        value,
        path,
        secure,
        httpOnly,
        sameSite,
        expirationDate: Math.floor(now() / 1000) + KEEP_SECONDS,
      })
      .catch((error) => console.warn(`Could not keep the cookie ${name}: ${error.message}`));
  });
}

/**
 * New World's access token lasts half an hour. Its site renews it with a
 * fingerprint that only its own pages work out, and asking without one can leave
 * you signed out. So the token is read from the cookie the site keeps it in, and
 * once it has run out `renew` loads the site to fetch a new one.
 */
export function createNewWorldSignIn({ cookies, renew, now = Date.now }) {
  const read = async (name) => (await cookies.get({ url: NEW_WORLD, name }))[0]?.value;

  /** The token kept right now, if it is still good. Never asks the site. */
  async function held(rejected) {
    const value = await read('fs-user-token');
    if (!value || value === rejected) return null;
    const expires = readToken(value).exp * 1000;
    return expires - now() > TOKEN_MARGIN_MS ? { value, expires } : null;
  }

  return {
    held: () => held(),
    /**
     * A token that is good now, other than a `rejected` one. Null means nobody
     * has signed in here, so a visitor's token will do.
     */
    async token(rejected) {
      const current = await held(rejected);
      if (current) return current;
      if (!(await read('refresh_token')) || !(await read('fs-was-logged-in'))) return null;
      // Left in place, the site would think the refused token was still fine.
      if (rejected) await cookies.remove(NEW_WORLD, 'fs-user-token');
      await renew();
      const renewed = await held(rejected);
      if (!renewed) throw new Error('Could not renew your New World sign-in. Try again, or sign in.');
      return renewed;
    },
  };
}
