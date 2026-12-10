// Sign in with ChatGPT, so the assistant runs on the shopper's own ChatGPT plan.
// This is OpenAI's flow for open-source apps that run on your own computer:
// https://developers.openai.com/siwc/token-sharing-open-source
// The password is only ever typed into OpenAI's page, in the shopper's browser.

import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import { createServer } from 'node:http';
import { jsonFile } from './jsonfile.js';

export const ISSUER = 'https://auth.openai.com';
export const API = 'https://api.openai.com/v1';
const AUTHORIZE = `${ISSUER}/api/accounts/authorize`;
const TOKEN = `${ISSUER}/api/accounts/oauth/token`;
const REVOKE = `${ISSUER}/api/accounts/oauth/revoke`;
const KEYS = `${ISSUER}/.well-known/jwks.json`;
export const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
const SCOPES = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
const APP_NAME = 'GCC';
const SIGN_IN_TIMEOUT_MS = 5 * 60000;
const EARLY_MS = 5 * 60000; // an access token is renewed this long before it runs out
// After any of these, the refresh token is no good and only signing in again helps.
const DEAD_REFRESH = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused']);

export class ChatGptError extends Error {
  constructor(message, { code = null, status = null } = {}) {
    super(message);
    this.name = 'ChatGptError';
    this.code = code;
    this.status = status;
  }
}

const random = (bytes = 32) => randomBytes(bytes).toString('base64url');
const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

/** The claims of an ID token, once its signature and who it is for have been checked. */
export function readIdToken(token, { keys, clientId, nonce, now = Date.now() }) {
  const refuse = () => new ChatGptError('OpenAI’s reply could not be verified, so you have not been signed in');
  const [head, body, signature] = String(token).split('.');
  if (!signature) throw refuse();
  const header = decode(head);
  const claims = decode(body);
  const jwk = keys.find((key) => key.kid === header.kid);
  const signed = header.alg === 'RS256' && jwk && verify('RSA-SHA256', Buffer.from(`${head}.${body}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(signature, 'base64url'));
  if (!signed || claims.iss !== ISSUER || ![claims.aud].flat().includes(clientId) || !(claims.exp * 1000 > now - 60000) || claims.nonce !== nonce || !claims.sub) throw refuse();
  return claims;
}

const closingPage = (text) => `<!doctype html><meta charset="utf-8"><title>GCC</title><body style="font:16px system-ui;padding:3rem"><p>${text}</p></body>`;

/** Waits on this computer only for the browser to come back from OpenAI. */
async function listenForCallback(state) {
  let settle;
  const answered = new Promise((resolve, reject) => (settle = { resolve, reject }));
  answered.catch(() => {});
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const send = (status, text) => response.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', connection: 'close' }).end(closingPage(text));
    if (request.method !== 'GET' || url.pathname !== '/auth/callback') return send(404, 'Nothing here.');
    // Anything without this attempt's state is ignored, and the wait goes on.
    if (url.searchParams.get('state') !== state) return send(400, 'This sign-in link is out of date. Start again from GCC.');
    send(200, url.searchParams.has('error') ? 'You were not signed in. You can close this tab.' : 'Now go back to GCC. You can close this tab.');
    settle.resolve(url.searchParams);
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return {
    redirectUri: `http://127.0.0.1:${server.address().port}/auth/callback`,
    answered,
    fail: (error) => settle.reject(error),
    close() {
      server.close();
      server.closeIdleConnections();
    },
  };
}

/**
 * `seal`, if given, encrypts the tokens before they are written. `openBrowser`
 * shows OpenAI's sign-in page.
 */
export async function createChatGptAuth(file, { openBrowser, seal = null, fetchImpl = fetch, now = Date.now, timeoutMs = SIGN_IN_TIMEOUT_MS } = {}) {
  const store = await jsonFile(file, { mode: 0o600 });
  // account: the registration OpenAI issued, kept after signing out so it is reused.
  const data = { hostId: `urn:uuid:${randomUUID()}`, account: null, tokens: null, prefs: {}, ...store.data };
  let tokens = openTokens();
  let pending = null; // the sign-in waiting in the browser
  let refreshing = null;

  function openTokens() {
    if (!data.tokens || typeof data.tokens !== 'string') return data.tokens;
    try {
      return JSON.parse(seal.decrypt(data.tokens));
    } catch (error) {
      console.warn(`Could not read the ChatGPT sign-in: ${error.message}`);
      return null;
    }
  }

  function keep(next) {
    tokens = next;
    data.tokens = next && (seal ? seal.encrypt(JSON.stringify(next)) : next);
    return store.save(data);
  }

  const status = () => ({
    signedIn: Boolean(tokens),
    plan: Boolean(tokens?.scopes.includes(PLAN_SCOPE)),
    email: data.account?.email ?? null,
    name: data.account?.name ?? null,
    signingIn: Boolean(pending),
  });

  async function request(url, options) {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(20000), ...options }).catch((error) => {
      throw new ChatGptError(`Could not reach OpenAI: ${error.cause?.code ?? error.message}`);
    });
    const text = await response.text();
    let body = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      // Reported below by the status.
    }
    if (!response.ok) {
      const code = typeof body.error === 'string' ? body.error : (body.error?.code ?? null);
      throw new ChatGptError(`OpenAI refused the sign-in (HTTP ${response.status}${code ? `, ${code}` : ''})`, { code, status: response.status });
    }
    return body;
  }

  const post = (url, fields) => request(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams(fields).toString() });

  const tokensFrom = (body, old = {}) => ({
    access_token: body.access_token,
    refresh_token: body.refresh_token ?? old.refresh_token,
    id_token: body.id_token ?? old.id_token,
    scopes: body.scope ? body.scope.split(/\s+/) : (old.scopes ?? []),
    expires_at: now() + (Number(body.expires_in) || 3600) * 1000,
  });

  async function renew() {
    const held = tokens;
    let body;
    try {
      body = await post(TOKEN, { grant_type: 'refresh_token', client_id: data.account.clientId, refresh_token: held.refresh_token, resource: API });
    } catch (error) {
      if (!DEAD_REFRESH.has(error.code)) throw error;
      await keep(null);
      throw new ChatGptError('Your ChatGPT sign-in has ended. Sign in again.', { code: 'signed_out' });
    }
    // Someone may have signed in or out while this was on its way.
    if (tokens !== held) return;
    // The refresh token is replaced every time, so the new one is written at once.
    await keep(tokensFrom(body, held));
  }

  async function signIn({ another = false } = {}) {
    if (pending) throw new ChatGptError('A sign-in is already waiting in your browser');
    const known = another ? null : data.account;
    const state = random();
    const nonce = random();
    const verifier = random(48);
    pending = {};
    let listener = null;
    let timer = null;
    try {
      listener = await listenForCallback(state);
      pending.fail = listener.fail;
      // The computer's identifier is chosen and kept before it is first used.
      await store.save(data);

      const url = new URL(AUTHORIZE);
      const query = {
        client_id: known?.clientId ?? 'dynamic_agent_client',
        ext_agent_host_id: data.hostId,
        response_type: 'code',
        redirect_uri: listener.redirectUri,
        scope: SCOPES,
        resource: API,
        state,
        nonce,
        code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      };
      if (!known) query.agent_name_hint = APP_NAME;
      else {
        if (known.email) query.login_hint = known.email;
        if (tokens?.id_token) query.id_token_hint = tokens.id_token;
        // Plan use was turned down last time, so OpenAI is asked to ask again.
        if (tokens && !tokens.scopes.includes(PLAN_SCOPE)) query.prompt = 'consent';
      }
      for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);

      timer = setTimeout(() => listener.fail(new ChatGptError('Signing in took too long. Try again.')), timeoutMs);
      await openBrowser(url.href);
      const answer = await listener.answered;

      const refused = answer.get('error');
      if (refused) throw new ChatGptError(refused === 'access_denied' ? 'You did not allow the sign-in' : `OpenAI could not sign you in (${refused})`, { code: refused });
      const code = answer.get('code');
      const issued = answer.get('client_id');
      const clientId = known?.clientId ?? issued;
      if (!code || !clientId || clientId === 'dynamic_agent_client' || (issued && issued !== clientId)) throw new ChatGptError('OpenAI’s reply was incomplete. Try again.');

      const body = await post(TOKEN, { grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier, redirect_uri: listener.redirectUri, resource: API });
      const { keys } = await request(KEYS);
      const claims = readIdToken(body.id_token, { keys: keys ?? [], clientId, nonce, now: now() });
      if (known && claims.sub !== known.subject) throw new ChatGptError('That was a different ChatGPT account. Choose “Use another account” to switch.');
      data.account = { clientId, subject: claims.sub, email: claims.email ?? null, name: claims.name ?? null };
      await keep(tokensFrom(body));
    } finally {
      clearTimeout(timer);
      listener?.close();
      pending = null;
    }
    return status();
  }

  return {
    status,
    signIn,

    cancelSignIn() {
      pending?.fail?.(new ChatGptError('Sign-in cancelled', { code: 'cancelled' }));
    },

    /** A token that may be used now. `rejected` is one the API has just refused. */
    async accessToken({ rejected } = {}) {
      if (!tokens) throw new ChatGptError('Sign in with ChatGPT first', { code: 'signed_out' });
      if (!tokens.scopes.includes(PLAN_SCOPE)) throw new ChatGptError('Using your ChatGPT plan is switched off for GCC', { code: 'plan_off' });
      if (tokens.access_token !== rejected && tokens.expires_at - now() > EARLY_MS) return tokens.access_token;
      refreshing ??= renew().finally(() => (refreshing = null));
      try {
        await refreshing;
      } catch (error) {
        // A passing fault matters only once the token in hand is no use.
        if (!tokens || tokens.access_token === rejected || tokens.expires_at <= now()) throw error;
      }
      return tokens.access_token;
    },

    /** Ends the session with OpenAI where it can, and forgets the tokens either way. */
    async signOut() {
      this.cancelSignIn();
      await refreshing?.catch(() => {});
      let revoked = true;
      if (tokens?.refresh_token) {
        revoked = await post(REVOKE, { token: tokens.refresh_token, token_type_hint: 'refresh_token', client_id: data.account.clientId }).then(
          () => true,
          () => false,
        );
      }
      await keep(null);
      return { ...status(), revoked };
    },

    prefs: () => data.prefs,
    async setPrefs(changes) {
      data.prefs = { ...data.prefs, ...changes };
      await store.save(data);
      return data.prefs;
    },
  };
}
