import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createChatGptAuth, PLAN_SCOPE } from '../src/core/chatgpt.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KEYS = [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' }];
const SCOPE = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;

const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function idToken(claims, key = privateKey) {
  const body = `${part({ alg: 'RS256', kid: 'k1' })}.${part({ iss: 'https://auth.openai.com', exp: Math.floor(Date.now() / 1000) + 3600, sub: 'user-1', email: 'a@example.com', ...claims })}`;
  return `${body}.${sign('RSA-SHA256', Buffer.from(body), key).toString('base64url')}`;
}

const reply = (body, status = 200) => ({ ok: status < 300, status, text: async () => (body === null ? '' : JSON.stringify(body)) });

/**
 * Stands in for OpenAI, and for the person at the browser: `browser` answers the
 * authorize page by calling the app back on this computer, as the real one does.
 */
function openai({ scope = SCOPE, claims = {}, key, answer = {}, onToken } = {}) {
  const seen = { authorize: [], token: [], revoke: [] };
  let nonce = null;
  let clock = Date.now();
  let refreshes = 0;

  const fetchImpl = async (url, options) => {
    if (url.endsWith('/jwks.json')) return reply({ keys: KEYS });
    const fields = Object.fromEntries(new URLSearchParams(options.body));
    if (url.endsWith('/oauth/revoke')) {
      seen.revoke.push(fields);
      return reply(null);
    }
    assert.ok(url.endsWith('/oauth/token'), url);
    seen.token.push(fields);
    const refused = onToken?.(fields);
    if (refused) return refused;
    const refresh = fields.grant_type === 'refresh_token';
    if (refresh) refreshes++;
    return reply({
      access_token: `access-${refreshes}`,
      refresh_token: `refresh-${refreshes}`,
      id_token: idToken({ aud: fields.client_id, nonce, ...claims }, key),
      scope,
      expires_in: 3600,
    });
  };

  const browser = async (address) => {
    const url = new URL(address);
    const query = Object.fromEntries(url.searchParams);
    seen.authorize.push({ origin: url.origin, path: url.pathname, ...query });
    nonce = query.nonce;
    const callback = new URL(query.redirect_uri);
    // A stray request without the right state is turned away and changes nothing.
    const stray = new URL(callback);
    stray.searchParams.set('state', 'not-it');
    assert.equal((await fetch(stray)).status, 400);
    const params = { state: query.state, code: 'the-code', ...(query.client_id === 'dynamic_agent_client' && { client_id: 'oaiapp_1' }), ...answer };
    for (const [name, value] of Object.entries(params)) callback.searchParams.set(name, value);
    assert.equal((await fetch(callback)).status, 200);
  };

  return { seen, fetchImpl, browser, now: () => clock, advance: (ms) => (clock += ms) };
}

const scratch = async () => path.join(await mkdtemp(path.join(tmpdir(), 'gcc-')), 'chatgpt.json');
const authFor = (file, fake, extra = {}) => createChatGptAuth(file, { openBrowser: fake.browser, fetchImpl: fake.fetchImpl, now: fake.now, ...extra });

test('first sign-in registers GCC and keeps the sign-in where only you can read it', async () => {
  const file = await scratch();
  const fake = openai();
  const auth = await authFor(file, fake);
  assert.equal(auth.status().signedIn, false);
  const status = await auth.signIn();
  assert.deepEqual([status.signedIn, status.plan, status.email], [true, true, 'a@example.com']);

  const [asked] = fake.seen.authorize;
  assert.equal(`${asked.origin}${asked.path}`, 'https://auth.openai.com/api/accounts/authorize');
  assert.equal(asked.client_id, 'dynamic_agent_client');
  assert.equal(asked.agent_name_hint, 'GCC');
  assert.match(asked.ext_agent_host_id, /^urn:uuid:[0-9a-f-]{36}$/);
  assert.match(asked.redirect_uri, /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
  assert.equal(asked.resource, 'https://api.openai.com/v1');
  assert.equal(asked.scope, SCOPE);

  const [exchange] = fake.seen.token;
  assert.equal(exchange.client_id, 'oaiapp_1'); // the issued one, never dynamic_agent_client
  assert.equal(exchange.redirect_uri, asked.redirect_uri);
  assert.equal(createHash('sha256').update(exchange.code_verifier).digest('base64url'), asked.code_challenge);
  assert.equal(asked.code_challenge_method, 'S256');

  assert.equal(await auth.accessToken(), 'access-0');
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);

  // Opened again, it is still signed in, and signing in again reuses the registration.
  const again = await authFor(file, fake);
  assert.equal(again.status().signedIn, true);
  await again.signIn();
  const second = fake.seen.authorize[1];
  assert.equal(second.client_id, 'oaiapp_1');
  assert.equal(second.agent_name_hint, undefined);
  assert.equal(second.login_hint, 'a@example.com');
  assert.ok(second.id_token_hint);
  assert.equal(second.ext_agent_host_id, asked.ext_agent_host_id);
});

test('with a seal, the tokens are not written in the clear', async () => {
  const file = await scratch();
  const fake = openai();
  const seal = { encrypt: (text) => Buffer.from(text).reverse().toString('base64'), decrypt: (sealed) => Buffer.from(sealed, 'base64').reverse().toString() };
  const auth = await authFor(file, fake, { seal });
  await auth.signIn();
  assert.ok(!(await readFile(file, 'utf8')).includes('refresh-0'));
  assert.equal(await (await authFor(file, fake, { seal })).accessToken(), 'access-0');
});

test('a reply that is not properly signed, or is for someone else, signs nobody in', async () => {
  const forged = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  for (const fake of [openai({ key: forged }), openai({ claims: { aud: 'another-app' } }), openai({ claims: { nonce: 'stale' } }), openai({ claims: { iss: 'https://elsewhere.example' } }), openai({ claims: { exp: 1 } })]) {
    const auth = await authFor(await scratch(), fake);
    await assert.rejects(auth.signIn(), /could not be verified/);
    assert.equal(auth.status().signedIn, false);
  }
});

test('turning the sign-in or the plan down is reported', async () => {
  const refused = openai({ answer: { error: 'access_denied' } });
  const auth = await authFor(await scratch(), refused);
  await assert.rejects(auth.signIn(), /did not allow/);
  assert.equal(refused.seen.token.length, 0);

  const identityOnly = openai({ scope: 'openid profile email offline_access' });
  const partial = await authFor(await scratch(), identityOnly);
  const status = await partial.signIn();
  assert.deepEqual([status.signedIn, status.plan], [true, false]);
  await assert.rejects(partial.accessToken(), { code: 'plan_off' });
  await partial.signIn(); // asking again asks for consent again
  assert.equal(identityOnly.seen.authorize[1].prompt, 'consent');
});

test('an old token is renewed once however many ask, and the new one is kept', async () => {
  const file = await scratch();
  const fake = openai();
  const auth = await authFor(file, fake);
  await auth.signIn();
  fake.advance(56 * 60000);
  assert.deepEqual(await Promise.all([auth.accessToken(), auth.accessToken(), auth.accessToken()]), ['access-1', 'access-1', 'access-1']);
  const refreshes = fake.seen.token.filter((fields) => fields.grant_type === 'refresh_token');
  assert.equal(refreshes.length, 1);
  assert.deepEqual([refreshes[0].refresh_token, refreshes[0].client_id, refreshes[0].scope], ['refresh-0', 'oaiapp_1', undefined]);
  assert.match(await readFile(file, 'utf8'), /refresh-1/);
  // One the API turns down is replaced even though it looks current.
  assert.equal(await auth.accessToken({ rejected: 'access-1' }), 'access-2');
});

test('a finished session signs out; a passing fault does not', async () => {
  let failing = null;
  const fake = openai({ onToken: (fields) => fields.grant_type === 'refresh_token' && failing });
  const auth = await authFor(await scratch(), fake);
  await auth.signIn();
  fake.advance(56 * 60000);
  failing = reply({ error: 'server_error' }, 503);
  assert.equal(await auth.accessToken(), 'access-0'); // still good for four minutes
  fake.advance(5 * 60000);
  await assert.rejects(auth.accessToken(), /HTTP 503/);
  assert.equal(auth.status().signedIn, true);
  failing = reply({ error: 'invalid_grant' }, 400);
  await assert.rejects(auth.accessToken(), { code: 'signed_out' });
  assert.equal(auth.status().signedIn, false);
});

test('signing out ends the session with OpenAI and forgets the tokens, not the registration', async () => {
  const file = await scratch();
  const fake = openai();
  const auth = await authFor(file, fake);
  await auth.signIn();
  const { revoked, signedIn } = await auth.signOut();
  assert.deepEqual([revoked, signedIn], [true, false]);
  assert.deepEqual(fake.seen.revoke, [{ token: 'refresh-0', token_type_hint: 'refresh_token', client_id: 'oaiapp_1' }]);
  const kept = await readFile(file, 'utf8');
  assert.ok(!kept.includes('refresh-0') && kept.includes('oaiapp_1'));
  await auth.signIn();
  assert.equal(fake.seen.authorize[1].client_id, 'oaiapp_1');
  assert.equal(fake.seen.authorize[1].id_token_hint, undefined);
  // Another account is a registration of its own.
  await auth.signIn({ another: true });
  assert.equal(fake.seen.authorize[2].client_id, 'dynamic_agent_client');
});

test('a sign-in can be cancelled while the browser is open', async () => {
  const auth = await createChatGptAuth(await scratch(), { openBrowser: async () => setImmediate(() => auth.cancelSignIn()), fetchImpl: async () => assert.fail('nothing should be sent') });
  await assert.rejects(auth.signIn(), { code: 'cancelled' });
  assert.equal(auth.status().signingIn, false);
});
