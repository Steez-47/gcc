#!/usr/bin/env node
// Takes the website's screenshots from the real app, run headless against the
// stand-in New World in scripts/bench/fixtures.mjs. Every other host is blocked,
// so nothing from a real store or account can end up in a picture.
//
//   node scripts/site-screenshots.mjs
//
// Needs Node 22+ and `openssl`. Writes website/public/screenshots/*.webp.

import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { picture } from './bench/fixtures.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'website/public/screenshots');
const electron = createRequire(path.join(root, 'package.json'))('electron');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const PORT = 9471;

const work = mkdtempSync(path.join(os.tmpdir(), 'gcc-shots-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${work}/k.pem`, '-out', `${work}/c.pem`, '-days', '2', '-subj', '/CN=a.fsimg.co.nz'], { stdio: 'ignore' });
const pictures = https.createServer({ key: readFileSync(`${work}/k.pem`), cert: readFileSync(`${work}/c.pem`) }, (request, response) => {
  const match = /\/(\d+)x(\d+)\/(\d+)/.exec(request.url) ?? [];
  const png = picture(Number(match[1]) || 400, Number(match[2]) || 400, Number(match[3] ?? 0) % 5);
  response.writeHead(200, { 'content-type': 'image/png', 'content-length': png.length }).end(png);
});
await new Promise((resolve) => pictures.listen(0, '127.0.0.1', resolve));

const userData = path.join(work, 'user');
mkdirSync(userData);
mkdirSync(out, { recursive: true });
writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ retailer: 'newworld' }));

const rules = `MAP a.fsimg.co.nz 127.0.0.1:${pictures.address().port}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`;
const child = spawn(
  electron,
  ['--no-sandbox', '--ozone-platform=headless', `--user-data-dir=${userData}`, `--remote-debugging-port=${PORT}`, `--host-resolver-rules=${rules}`, '--ignore-certificate-errors', root],
  { env: { ...process.env, NODE_OPTIONS: `--import=${path.join(root, 'scripts/bench/fixtures.mjs')}` }, stdio: 'ignore', cwd: root },
);

try {
  let target;
  for (const until = Date.now() + 30000; !target; await sleep(100)) {
    if (Date.now() > until) throw new Error('The window never opened');
    target = await fetch(`http://127.0.0.1:${PORT}/json`)
      .then((response) => response.json())
      .then((list) => list.find((entry) => entry.type === 'page' && entry.url.endsWith('index.html')), () => null);
  }
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => ((socket.onopen = resolve), (socket.onerror = reject)));
  let next = 0;
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    waiting.get(message.id)?.(message);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      waiting.set(++next, ({ result, error }) => (error ? reject(new Error(error.message)) : resolve(result)));
      socket.send(JSON.stringify({ id: next, method, params }));
    });
  const ev = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const waitFor = async (expression) => {
    for (const until = Date.now() + 20000; Date.now() < until; await sleep(100)) if (await ev(expression)) return;
    throw new Error(`Timed out waiting for ${expression}`);
  };
  const shot = async (name) => {
    await ev(`document.querySelector('#toast').hidden = true; document.activeElement?.blur(); 0`);
    await sleep(1200);
    const { data } = await send('Page.captureScreenshot', { format: 'webp', quality: 86 });
    writeFileSync(path.join(out, `${name}.webp`), Buffer.from(data, 'base64'));
    console.log(`saved ${name}.webp`);
  };

  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await waitFor(`document.querySelectorAll('#home .tile').length > 6`);
  // A few things in the trolley, as a person would put them there.
  await ev(`(async () => { for (const i of [0, 2, 4, 5]) { document.querySelectorAll('#home .plus')[i]?.click(); await new Promise((r) => setTimeout(r, 500)); } })()`);
  await shot('home');

  await ev(`document.querySelector('#rail .dept[data-department="Pantry"] .nav').click()`);
  await waitFor(`document.querySelectorAll('#bays .bay .tile').length > 12`);
  await shot('aisle');

  await ev(`document.querySelector('#query').value = 'milk'; document.querySelector('#searchForm').requestSubmit()`);
  await waitFor(`document.querySelectorAll('#shelves .item:not(.ghost)').length > 8`);

  await ev(`document.querySelector('#shelves .item .nm').click()`);
  await waitFor(`document.querySelector('#detail').open`);
  await shot('product');
  await ev(`document.querySelector('#detail').close()`);

  await ev(`[...document.querySelectorAll('#cart button')].find((b) => /swap/i.test(b.textContent))?.click()`);
  await waitFor(`document.querySelector('#tools').open`);
  await sleep(2500);
  await shot('swaps');
  await ev(`document.querySelector('#tools').close()`);

  await ev(`document.querySelector('#brand').click()`);
  await sleep(500);
  await ev(`[...document.querySelectorAll('#rail button')].find((b) => /ask gcc/i.test(b.textContent))?.click()`);
  await sleep(1500);
  await shot('ask-gcc');
  await ev(`document.querySelectorAll('dialog[open]').forEach((d) => d.close())`);

  await ev(`[...document.querySelectorAll('#rail button')].find((b) => /settings/i.test(b.textContent))?.click()`);
  await waitFor(`document.querySelector('#settings').open`);
  await shot('settings');
  socket.close();
} finally {
  child.kill('SIGKILL');
  await sleep(300);
  pictures.close();
  rmSync(work, { recursive: true, force: true });
}
process.exit(0);
