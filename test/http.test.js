import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '../src/core/http.js';

const ok = async () => new Response('{}', { status: 200 });

/** When each request reached the network, in milliseconds after the first was made. */
async function timesFor(options, count) {
  const started = Date.now();
  const times = [];
  const client = createClient({ ...options, fetchImpl: async (...args) => (times.push(Date.now() - started), ok(...args)) });
  await Promise.all(Array.from({ length: count }, () => client.request('https://example.com/x')));
  return times;
}

test('requests are spaced out by default', async () => {
  const times = await timesFor({ minIntervalMs: 60 }, 3);
  assert.ok(times[1] >= 50 && times[2] >= 110, `spaced: ${times}`);
});

test('a burst goes out together, then the pace goes back to one at a time', async () => {
  const times = await timesFor({ minIntervalMs: 80, burst: 3 }, 5);
  assert.ok(times[2] < 40, `the first three together: ${times}`);
  assert.ok(times[3] >= 60, `the fourth waits: ${times}`);
  assert.ok(times[4] - times[3] >= 60, `then one at a time: ${times}`);
});

test('each host is paced by itself', async () => {
  const started = Date.now();
  const times = {};
  const client = createClient({ minIntervalMs: 80, fetchImpl: async (url, ...rest) => (times[url] = Date.now() - started, ok(url, ...rest)) });
  await Promise.all(['https://one.example/a', 'https://one.example/b', 'https://two.example/a'].map((url) => client.request(url)));
  assert.ok(times['https://two.example/a'] < 40, `a second shop does not wait for the first: ${JSON.stringify(times)}`);
  assert.ok(times['https://one.example/b'] >= 60, `the same shop does: ${JSON.stringify(times)}`);
});

test('after a quiet spell the burst is there again', async () => {
  const times = [];
  const client = createClient({ minIntervalMs: 40, burst: 2, fetchImpl: async (...args) => (times.push(Date.now()), ok(...args)) });
  await Promise.all([client.request('https://example.com/a'), client.request('https://example.com/b'), client.request('https://example.com/c')]);
  await new Promise((resolve) => setTimeout(resolve, 150));
  const again = Date.now();
  await Promise.all([client.request('https://example.com/d'), client.request('https://example.com/e')]);
  assert.ok(times[3] - again < 25 && times[4] - again < 25, 'both after the pause went at once');
});

test('a maintenance page or a long Retry-After ends this request without a retry burst', async () => {
  for (const response of [
    () => new Response('<html>Our website is temporarily unavailable</html>', { status: 500, headers: { 'content-type': 'text/html' } }),
    () => new Response('Busy', { status: 429, headers: { 'retry-after': '60' } }),
    () => new Response('Busy', { status: 503, headers: { 'retry-after': new Date(Date.now() + 60000).toUTCString() } }),
  ]) {
    let calls = 0;
    const client = createClient({ minIntervalMs: 0, retryDelayMs: 1, fetchImpl: async () => ++calls === 1 ? response() : ok() });
    await assert.rejects(client.request('https://example.com/shop'), /answered HTTP/);
    assert.equal(calls, 1);
    assert.deepEqual(await client.request('https://example.com/shop'), {});
  }
});
