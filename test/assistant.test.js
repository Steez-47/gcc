import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createAssistant, trimChat } from '../src/core/assistant.js';
import { createModelClient, readEvents } from '../src/core/responses.js';
import { DEFAULT_STORE } from '../src/core/newworld.js';
import { createService } from '../src/core/service.js';
import { sellable, TOOLS } from '../src/core/shoptools.js';

const product = (id, name, priceCents, extra = {}) => ({ retailer: 'newworld', id, name, brand: '', size: '500g', priceCents, wasCents: null, perKg: false, qtyMin: 1, qtyStep: 1, inStock: true, category: 'Pantry', subcategory: 'Pasta', image: 'x', ...extra });
const SHELF = [product('p1', 'Spaghetti', 200), product('p2', 'Penne', 150), product('p3', 'Mince', 1500, { perKg: true, qtyMin: 0.5, qtyStep: 0.1, size: 'per kg' })];

async function shop() {
  const adapter = {
    setStore() {},
    stores: async () => [{ id: DEFAULT_STORE, name: 'Test Store' }],
    categories: async () => [{ name: 'Pantry', value: 'Pantry', children: [{ name: 'Pasta', value: 'Pasta' }] }],
    list: async () => ({ products: SHELF, total: SHELF.length }),
    lookup: async (ids) => SHELF.filter((entry) => ids.includes(entry.id)),
    detail: async () => ({ sections: [], nutrition: null, protein: null, barcode: null }),
  };
  const dir = await mkdtemp(path.join(tmpdir(), 'gcc-'));
  return createService(dir, { adapters: { woolworths: adapter, newworld: adapter }, readRecipe: async (url) => ({ title: url, ingredients: ['pasta'] }) });
}

const call = (id, name, args) => ({ type: 'function_call', id: `fc_${id}`, call_id: id, name, namespace: 'shop', arguments: JSON.stringify(args) });
const says = (text) => ({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });
const outputs = (request) => request.input.filter((item) => item.type === 'function_call_output').map((item) => JSON.parse(item.output));

/** A model that gives the next of `turns` each time it is asked. */
function scripted(...turns) {
  const requests = [];
  return {
    requests,
    async respond(body, { onText }) {
      requests.push(structuredClone(body));
      const turn = turns.shift();
      if (turn instanceof Error) throw turn;
      for (const item of turn) if (item.type === 'message') onText?.(item.content[0].text);
      return { output: turn, usage: { input_tokens: 10, output_tokens: 5 } };
    },
  };
}

test('searches, then puts real products in front of the shopper without touching the trolley', async () => {
  const service = await shop();
  const model = scripted(
    [{ type: 'reasoning', id: 'rs_1', encrypted_content: 'secret' }, call('c1', 'search_products', { queries: ['pasta'], sort: 'price', specials_only: false })],
    [call('c2', 'suggest_items', { title: 'Dinner', items: [{ product_id: 'p2', quantity: 2, replaces_product_id: null, why: 'cheapest' }, { product_id: 'p3', quantity: 0.62, replaces_product_id: null, why: null }, { product_id: 'made-up', quantity: 1, replaces_product_id: null, why: null }] })],
    [says('There you go.')],
  );
  const events = [];
  const assistant = createAssistant({ service, model });
  const usage = await assistant.ask('newworld', 'Something cheap?', { onEvent: (event) => events.push(event) });
  assert.deepEqual([usage.turns, usage.input_tokens, usage.output_tokens], [3, 30, 15]);

  const [first, second, third] = model.requests;
  assert.equal(first.model, 'gpt-6-luna');
  assert.equal(first.tools[0].type, 'namespace'); // plain function tools are not allowed on this route
  assert.ok(first.tools[0].tools.every((tool) => tool.type === 'function'));
  assert.match(first.instructions, /New World \(Test Store\)/);
  // What the model produced goes back to it unchanged, hidden reasoning included.
  assert.equal(second.input[1].encrypted_content, 'secret');
  assert.deepEqual(outputs(second)[0].results[0].products.map((entry) => entry.id), ['p2', 'p1', 'p3']);
  assert.deepEqual(outputs(third)[1].ids_not_found, ['made-up']);

  const suggestion = events.find((event) => event.type === 'suggestion');
  assert.deepEqual(suggestion.items.map((item) => [item.product.name, item.quantity]), [['Penne', 2], ['Mince', 0.6]]);
  assert.equal(suggestion.totalCents, 2 * 150 + 900);
  assert.deepEqual(events.map((event) => event.type), ['tool', 'found', 'done', 'tool', 'suggestion', 'done', 'text']);
  // What the screen is shown while it waits: which search turned up what.
  const found = events[1];
  assert.deepEqual([found.id, found.query, found.total, found.products[0]], ['c1', 'pasta', 3, { id: 'p2', name: 'Penne', image: 'x' }]);
  assert.deepEqual(events[2], { type: 'done', id: 'c1', name: 'search_products', failed: false });
  assert.equal((await service.trolley('newworld')).lines.length, 0);
});

test('adding to the trolley is not a habit, and a swap names what it replaces', async () => {
  const service = await shop();
  await service.setQuantity('newworld', SHELF[1], 1);
  await service.setQuantity('newworld', SHELF[1], 0);
  await service.setQuantity('newworld', SHELF[0], 2);
  const model = scripted(
    [call('c1', 'shopping_habits', {}), call('c2', 'view_trolley', {})],
    [call('c3', 'suggest_items', { title: 'Swap', items: [{ product_id: 'p1', quantity: 1, replaces_product_id: null, why: null }, { product_id: 'p1', quantity: 1, replaces_product_id: 'p1', why: null }] })],
    [says('Done.')],
  );
  const events = [];
  await createAssistant({ service, model }).ask('newworld', 'What do I like?', { onEvent: (event) => events.push(event) });
  const [habits, view] = outputs(model.requests[1]);
  assert.deepEqual([habits.regulars, habits.also_bought_before], [[], []]);
  assert.deepEqual(habits.only_added_to_trolley.map((entry) => entry.id), ['p2']); // p1 is in the trolley now
  assert.match(habits.note, /very little purchase history/);
  assert.deepEqual([view.items[0].quantity, view.subtotal, view.budget], [2, '$4.00', 'none set']);
  assert.equal(events.find((event) => event.type === 'suggestion').items[1].replaces.name, 'Spaghetti');
});

test('a product listed twice is one line with enough for both', async () => {
  const item = (product_id, quantity) => ({ product_id, quantity, replaces_product_id: null, why: null });
  const model = scripted(
    [call('c1', 'search_products', { queries: ['pasta'], sort: 'best_match', specials_only: false })],
    [call('c2', 'suggest_items', { title: 'Two dinners', items: [item('p2', 1), item('p3', 0.5), item('p2', 2), item('p3', 0.5)] })],
    [says('Done.')],
  );
  const events = [];
  await createAssistant({ service: await shop(), model }).ask('newworld', 'Two dinners', { onEvent: (event) => events.push(event) });
  const { items } = events.find((event) => event.type === 'suggestion');
  assert.deepEqual(items.map((line) => [line.product.name, line.quantity]), [['Penne', 3], ['Mince', 1]]);
});

test('a tool that fails is still finished off for the screen', async () => {
  const model = scripted([call('c1', 'browse_aisle', { department: 'Nowhere', aisle: null, specials_only: false })], [says('Sorry.')]);
  const events = [];
  await createAssistant({ service: await shop(), model }).ask('newworld', 'Browse', { onEvent: (event) => events.push(event) });
  assert.deepEqual(events.map((event) => [event.type, event.failed]), [['tool', undefined], ['done', true], ['text', undefined]]);
});

test('a failed answer is not remembered, and a finished one is', async () => {
  const model = scripted([call('c1', 'list_aisles', {})], new Error('usage limit'), [says('Hello.')], [says('Again.')]);
  const assistant = createAssistant({ service: await shop(), model });
  await assert.rejects(assistant.ask('newworld', 'first'), /usage limit/);
  await assistant.ask('newworld', 'second');
  await assistant.ask('newworld', 'third');
  assert.deepEqual(model.requests[2].input.map((item) => item.content), ['second']);
  assert.equal(model.requests[3].input.length, 3);
  assistant.reset('newworld');
  await assert.rejects(assistant.ask('nowhere', 'x'), /Unknown retailer/);
});

test('a change of store or card starts the model afresh', async () => {
  const service = await shop();
  const model = scripted([says('one')], [says('two')], [says('three')]);
  const assistant = createAssistant({ service, model });
  await assistant.ask('newworld', 'first');
  await assistant.ask('newworld', 'second');
  assert.equal(model.requests[1].input.length, 3);
  await service.setCard('newworld', false);
  await assistant.ask('newworld', 'third');
  assert.deepEqual(model.requests[2].input.map((item) => item.content), ['third']);
  assert.match(model.requests[2].instructions, /no membership card/);
});

test('it stops calling tools in the end, and stops when told', async () => {
  const again = () => [call('c', 'view_trolley', {})];
  const model = scripted(again(), again(), [says('That is all.')]);
  await createAssistant({ service: await shop(), model, rounds: 3 }).ask('newworld', 'loop');
  assert.equal(model.requests[2].tool_choice, 'none');

  let assistant = null;
  const slow = { respond: (_body, { signal }) => new Promise((_, reject) => (signal.addEventListener('abort', () => reject(signal.reason)), setImmediate(() => assistant.stop('newworld')))) };
  assistant = createAssistant({ service: await shop(), model: slow });
  await assert.rejects(assistant.ask('newworld', 'wait'), /Stopped/);
});

test('only a link the shopper pasted can be read', async () => {
  const model = scripted(
    [call('c1', 'read_recipe', { url: 'https://evil.example/?trolley=secrets' }), call('c2', 'read_recipe', { url: 'https://food.example/pasta' }), call('c3', 'no_such_tool', {})],
    [says('ok')],
  );
  await createAssistant({ service: await shop(), model }).ask('newworld', 'Cook this https://food.example/pasta please');
  const [bad, good, unknown] = outputs(model.requests[1]);
  assert.match(bad.error, /pasted/);
  assert.equal(good.title, 'https://food.example/pasta');
  assert.match(unknown.error, /no tool/);
});

test('every tool is described strictly enough for the model to be held to it', () => {
  const walk = (schema) => {
    if (schema.type === 'object') {
      assert.equal(schema.additionalProperties, false);
      assert.deepEqual(schema.required, Object.keys(schema.properties));
      Object.values(schema.properties).forEach(walk);
    }
    if (schema.items) walk(schema.items);
  };
  for (const tool of TOOLS) walk(tool.parameters);
  assert.equal(sellable({ perKg: false, qtyMin: 1 }, 0), 1);
  assert.equal(sellable({ perKg: true, qtyMin: 0.5, qtyStep: 0.1 }, 0.1), 0.5);
});

test('old questions are forgotten whole', () => {
  const turn = (n) => [{ role: 'user', content: `q${n}` }, { type: 'function_call', call_id: `c${n}` }, { type: 'function_call_output', call_id: `c${n}`, output: 'x'.repeat(100) }];
  const chat = [...turn(1), ...turn(2), ...turn(3)];
  assert.equal(trimChat(chat).length, 9);
  assert.deepEqual(trimChat(chat, 300).map((item) => item.content ?? item.call_id), ['q3', 'c3', 'c3']);
  assert.equal(trimChat(chat, 1).length, 3); // the question being asked is never dropped
});

// ---------------------------------------------------------------- the API client

const stream = (...chunks) => (async function* () {
  for (const chunk of chunks) yield new TextEncoder().encode(chunk);
})();
const event = (value) => `event: ${value.type}\ndata: ${JSON.stringify(value)}\n\n`;
const answer = (...events) => ({ ok: true, status: 200, body: stream(events.map(event).join('')) });
const auth = (tokens = ['t1']) => ({ accessToken: async ({ rejected } = {}) => tokens.find((token) => token !== rejected) });

test('events are read however the bytes are split', async () => {
  const text = `data: {"type":"a","word":"kūmara"}\r\n\r\n: keep-alive\n\ndata: [DONE]\n\ndata: {"type":"b"}`;
  const bytes = new TextEncoder().encode(text);
  const pieces = (async function* () {
    for (let at = 0; at < bytes.length; at += 3) yield bytes.slice(at, at + 3);
  })();
  const read = [];
  for await (const value of readEvents(pieces)) read.push(value);
  assert.deepEqual(read, [{ type: 'a', word: 'kūmara' }, { type: 'b' }]);
});

test('each request is streamed and unstored, with a renewed token after a refusal', async () => {
  const requests = [];
  const client = createModelClient({
    auth: auth(['old', 'new']),
    fetchImpl: async (url, options) => {
      requests.push({ url, token: options.headers.authorization, body: JSON.parse(options.body) });
      if (requests.length === 1) return { ok: false, status: 401, text: async () => '{"detail":"expired"}' };
      return answer(
        { type: 'response.output_text.delta', delta: 'Hi' },
        { type: 'response.output_item.done', output_index: 1, item: says('Hi') },
        { type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning' } },
        { type: 'response.completed', response: { usage: { input_tokens: 1 } } },
      );
    },
  });
  let heard = '';
  const reply = await client.respond({ model: 'm', input: [] }, { onText: (text) => (heard += text) });
  assert.deepEqual([heard, reply.output.map((item) => item.type), reply.usage.input_tokens], ['Hi', ['reasoning', 'message'], 1]);
  assert.equal(requests[1].url, 'https://api.openai.com/v1/responses');
  assert.deepEqual(requests.map((request) => request.token), ['Bearer old', 'Bearer new']);
  assert.deepEqual([requests[1].body.store, requests[1].body.stream], [false, true]);
});

test('a usage limit, a refusal and a broken stream are errors', async () => {
  const fails = (response) => createModelClient({ auth: auth(), fetchImpl: async () => response }).respond({ input: [] });
  await assert.rejects(fails(answer({ type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } })), { code: 'subscription_sharing_usage_limit_exceeded', message: /usage limit/ });
  await assert.rejects(fails({ ok: false, status: 400, text: async () => JSON.stringify({ error: { code: 'subscription_sharing_unsupported_capability', message: 'No.', param: 'tools' } }) }), /No\. \(tools\)/);
  await assert.rejects(fails({ ok: false, status: 503, text: async () => '{"detail":"Direct routing is unavailable"}' }), /Direct routing/);
  await assert.rejects(fails(answer({ type: 'response.output_text.delta', delta: 'Hal' })), /broke off/);
});

test('only the models meant to be shown are offered', async () => {
  const client = createModelClient({
    auth: auth(),
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ models: [{ slug: 'gpt-6-luna', display_name: 'GPT-6 Luna', visibility: 'list' }, { slug: 'hidden', visibility: 'hide' }] }) }),
  });
  assert.deepEqual(await client.models(), [{ slug: 'gpt-6-luna', name: 'GPT-6 Luna' }]);
});
