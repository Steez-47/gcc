#!/usr/bin/env node
// Sign in with ChatGPT and talk to the assistant from a terminal, for trying it
// out without the window. It uses the real stores and your own ChatGPT plan.
//
//   node scripts/assistant-cli.mjs login [--another]
//   node scripts/assistant-cli.mjs models
//   node scripts/assistant-cli.mjs ask "question" ["follow-up" …] [--model gpt-6-luna] [--effort low] [--store newworld]
//   node scripts/assistant-cli.mjs logout
//
// Everything is kept in ~/.config/gcc-assistant-dev, or the folder given with
// --data, apart from the app's own data. The sign-in there is not encrypted.

import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createAssistant, DEFAULT_EFFORT, DEFAULT_MODEL } from '../src/core/assistant.js';
import { createChatGptAuth } from '../src/core/chatgpt.js';
import { createModelClient } from '../src/core/responses.js';
import { createService } from '../src/core/service.js';

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { data: { type: 'string' }, model: { type: 'string' }, effort: { type: 'string' }, store: { type: 'string' }, another: { type: 'boolean' } },
});
const [command, ...questions] = positionals;
const directory = path.resolve(options.data ?? path.join(os.homedir(), '.config', 'gcc-assistant-dev'));
const dollars = (cents) => `$${(cents / 100).toFixed(2)}`;

function openBrowser(address) {
  // The address printed leaves out the ID token that a repeat sign-in carries.
  const shown = new URL(address);
  shown.searchParams.delete('id_token_hint');
  console.log(`Sign in at:\n${shown}\n\nWaiting…`);
  const [program, ...args] = process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', address] : [process.platform === 'darwin' ? 'open' : 'xdg-open', address];
  spawn(program, args, { stdio: 'ignore', detached: true })
    .on('error', () => console.log('Open that address yourself.'))
    .unref();
}

async function main() {
  const auth = await createChatGptAuth(path.join(directory, 'chatgpt.json'), { openBrowser });
  const client = createModelClient({ auth });

  if (command === 'login') {
    const status = await auth.signIn({ another: options.another });
    console.log(`Signed in as ${status.email ?? status.name ?? 'your ChatGPT account'}. ChatGPT plan use: ${status.plan ? 'on' : 'OFF'}.`);
  } else if (command === 'logout') {
    const { revoked } = await auth.signOut();
    console.log(revoked ? 'Signed out.' : 'Signed out here, but OpenAI did not confirm. You can disconnect GCC in ChatGPT settings.');
  } else if (command === 'models') {
    for (const model of await client.models()) console.log(`${model.slug}\t${model.name}`);
  } else if (command === 'ask' && questions.length) {
    const service = await createService(directory);
    if (options.store) await service.setRetailer(options.store);
    const retailer = service.getSettings().retailer ?? 'newworld';
    const assistant = createAssistant({ service, model: client });
    const model = options.model ?? DEFAULT_MODEL;
    const effort = options.effort ?? DEFAULT_EFFORT;
    for (const question of questions) {
      console.log(`\n=== ${question}\n    (${retailer}, ${model}, effort ${effort})`);
      const started = Date.now();
      const usage = await assistant.ask(retailer, question, {
        model,
        effort,
        onEvent(event) {
          if (event.type === 'text') process.stdout.write(event.text);
          else if (event.type === 'tool') console.log(`\n  · ${event.name} ${JSON.stringify(event.args)}`);
          else if (event.type === 'suggestion') {
            console.log(`\n  ┌ ${event.title} — ${dollars(event.totalCents)}`);
            for (const { product, quantity, replaces, why } of event.items) {
              console.log(`  │ ${quantity} × ${product.name} ${product.size} @ ${dollars(product.priceCents)}${replaces ? ` (instead of ${replaces.name})` : ''}${why ? ` — ${why}` : ''}`);
            }
            console.log('  └');
          }
        },
      });
      console.log(`\n--- ${((Date.now() - started) / 1000).toFixed(1)}s, ${usage.turns} turns, ${usage.input_tokens} tokens in (${usage.cached_tokens} cached), ${usage.output_tokens} out`);
    }
    await service.flush();
  } else {
    console.log('Use: login | models | ask "question" | logout');
    process.exitCode = 1;
  }
}

await main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
