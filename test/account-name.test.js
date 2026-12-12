import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWoolworthsAccount, personName } from '../src/core/accounts.js';

const EMAIL = 'someone@example.com';

/** A pretend Woolworths: the sign-in profile, and the customer record. */
function woolworths({ profile, record }) {
  const asked = { record: 0 };
  const client = {
    async request(url) {
      if (url.endsWith('/auth/profile')) return profile;
      asked.record++;
      if (record instanceof Error) throw record;
      return { data: { me: { profile: { name: { firstName: record } } } } };
    },
  };
  return { account: createWoolworthsAccount({ client }), asked };
}

test('an email address is never used as a name', () => {
  assert.equal(personName(EMAIL), null);
  assert.equal(personName(null, '  ', EMAIL, 'sam'), 'Sam');
});

test('the greeting name comes from the Woolworths customer record', async () => {
  const { account, asked } = woolworths({ profile: { sub: '1', name: EMAIL, email: EMAIL }, record: 'Alex' });
  assert.deepEqual(await account.status(), { signedIn: true, name: 'Alex' });
  assert.equal((await account.status({ includeSubject: true })).subject, '1');
  assert.equal(asked.record, 1); // remembered
  account.forget();
  await account.status();
  assert.equal(asked.record, 2); // asked again after signing in or out
});

test('without a readable record there is no name, rather than an email', async () => {
  const { account, asked } = woolworths({ profile: { sub: '1', name: EMAIL }, record: new Error('down') });
  assert.deepEqual(await account.status(), { signedIn: true, name: null });
  await account.status();
  assert.equal(asked.record, 2); // a failure is retried
  const spare = woolworths({ profile: { sub: '2', name: EMAIL, given_name: 'Jo' }, record: null });
  assert.equal((await spare.account.status()).name, 'Jo');
});
