#!/usr/bin/env node
// Run the desktop renderer with GCC's real shopping service and a throwaway,
// signed-out profile. Only the assistant conversation is scripted. See website/README.md.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createService } from '../src/core/service.js';
import { DEFAULT_STORE } from '../src/core/storechoice.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = join(import.meta.dirname, '..');
const out = join(root, 'website/public/screenshots');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ['--allow-file-access-from-files'] });
const page = await browser.newPage({ viewport: { width: 1344, height: 840 }, deviceScaleFactor: 1.5 });
const work = mkdtempSync(join(tmpdir(), 'gcc-tour-'));
const shop = 'newworld';
const service = await createService(work);
const search = async (query) => (await service.list(shop, { query })).products;
const ingredients = [
  ['chopped tomatoes', /Pams Value Chopped/i, 'For the sauce'],
  ['garlic', /Pams Crushed/i, 'Stir in a teaspoon'],
  ['fresh basil', /Cut Basil/i, 'Tear over the pasta'],
  ['parmesan', /Mainland Parmesan/i, 'Grate on top'],
];

async function answer(retailer, question, turn) {
  const emit = (event) => page.evaluate((data) => window.deliver(data), { retailer, turn, ...event });
  const id = 'recipe';
  await sleep(420);
  await emit({ type: 'tool', id, name: 'search_products', args: { queries: ingredients.map(([q]) => q) } });
  const items = [];
  for (const [query, match, why] of ingredients) {
    const products = await search(query);
    await sleep(620);
    await emit({ type: 'found', id, query, products: products.slice(0, 7), total: products.length });
    const product = products.find((p) => match.test(p.name) && p.inStock);
    if (!product) throw new Error('Pick a new product for ' + query);
    items.push({ product, why, quantity: 1 });
  }
  await sleep(800);
  await emit({ type: 'done', id });
  await sleep(650);
  await emit({ type: 'suggestion', title: 'Tomato & basil penne for two', items });
  await emit({ type: 'end' });
  return { ok: true };
}

async function openApp() {
  await service.setRetailer(shop);
  await service.setStore(shop, DEFAULT_STORE);
  for (const [query, name] of [['milk', /Anchor Blue/], ['bread', /Tip Top/], ['avocado', /^Avocado$/]]) {
    const product = (await search(query)).find((p) => name.test(p.name));
    if (product) await service.setQuantity(shop, product, 1);
  }
  // Same bridge as preload.cjs, with no store account, updater or ChatGPT session.
  await page.exposeFunction('call', (method, ...args) => {
    if (method === 'assistantStatus') return { signedIn: true, plan: true, welcomed: true };
    if (method === 'assistantModels') return { models: [] };
    if (method === 'assistantAsk') return answer(...args);
    if (method === 'windowControl') return { maximized: false };
    if (method === 'updateState') return null;
    return service[method](...args);
  });
  await page.addInitScript(() => {
    localStorage.setItem('look', 'glass');
    window.gcc = {
      call: window.call, onProgress() {}, onUpdate() {}, onWindowState() {},
      onAssistant(listener) { window.deliver = listener; },
    };
  });
  page.on('pageerror', (error) => console.error(error));
  await page.goto(pathToFileURL(join(root, 'src/renderer/index.html')).href);
  await page.waitForSelector('#home .headline img:not(.pending)');
}

const cdp = await page.context().newCDPSession(page);
async function shot(name) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'webp', quality: 91 });
  writeFileSync(join(out, name + '.webp'), Buffer.from(data, 'base64'));
  console.log('Captured', name);
}

// Keep the compositor's timestamps. Static parts of the UI produce no new
// frames, while the trolley, shelf and assistant animations run at full speed.
const frames = [];
const chapters = {};
const elapsed = () => (Date.now() - frames[0].time) / 1000;
function mark(name) {
  chapters[name] = +elapsed().toFixed(2);
  console.log(name, chapters[name]);
}
async function record() {
  cdp.on('Page.screencastFrame', ({ data, sessionId, metadata }) => {
    cdp.send('Page.screencastFrameAck', { sessionId });
    const file = frames.length + '.jpg';
    writeFileSync(join(work, file), Buffer.from(data, 'base64'));
    frames.push({ file, time: metadata.timestamp * 1000 });
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95 });
  await sleep(1050);
}
async function encode() {
  await cdp.send('Page.stopScreencast');
  const end = Date.now();
  // Quantise to 25 fps before concatenation so rapid bursts of frames
  // don't lengthen the recording and shift the chapter markers.
  const files = [];
  let index = 0;
  for (let time = frames[0].time; time < end; time += 40) {
    while (frames[index + 1]?.time <= time) index++;
    files.push('file ' + frames[index].file);
  }
  writeFileSync(join(work, 'frames.txt'), files.join('\n'));
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-i', 'frames.txt',
    '-vf', 'scale=1616:1010:flags=lanczos:out_range=tv:out_color_matrix=bt709,format=yuv420p', '-c:v', 'libx264',
    '-crf', '16', '-colorspace', 'bt709', '-color_range', 'tv', '-movflags', '+faststart', join(out, 'shop.mp4')], { cwd: work });
  writeFileSync(join(root, 'website/src/lib/chapters.json'), JSON.stringify(chapters, null, 2) + '\n');
}

// Chromium omits its pointer from screencasts. Draw one at the actual clicks.
async function click(locator) {
  await locator.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await locator.boundingBox();
  const point = { x: x + width / 2, y: y + height / 2 };
  await page.evaluate(({ x, y }) => {
    const cursor = document.querySelector('#pointer');
    cursor.style.opacity = 1;
    cursor.style.translate = x + 'px ' + y + 'px';
  }, point);
  await sleep(540);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.evaluate(() => document.querySelector('#pointer').animate([
    { scale: 1 }, { scale: 0.7 }, { scale: 1 }
  ], 290));
  await sleep(120);
  await page.mouse.up();
  await sleep(340);
  await page.evaluate(() => document.querySelector('#pointer').style.opacity = 0);
}
const first = (selector) => page.locator(selector).first();
try {
  await openApp();
  await sleep(1800);
  await shot('home');
  await page.evaluate(() => {
    const pointer = document.createElement('div');
    pointer.id = 'pointer';
    pointer.style.cssText = 'position:fixed;top:0;left:0;pointer-events:none;z-index:999;translate:740px 450px;opacity:0;transition:translate .54s cubic-bezier(.25,.75,.26,1),opacity .18s;filter:drop-shadow(0 2px 3px #0005)';
    pointer.innerHTML = '<svg width="28" height="32" viewBox="0 0 28 32"><path d="M2 2L25 18L14 19L8 29Z" stroke="white" stroke-width="2.5" stroke-linejoin="round" fill="#17171e"/></svg>';
    document.body.append(pointer);
  });
  await record();
  await click(first('#home .deals [aria-label="Next products"]'));
  await sleep(1000);
  mark('browse');
  await click(first('#rail .dept[data-department="Pantry"] .nav'));
  await page.waitForSelector('#bays .tile img:not(.pending)');
  await sleep(480);
  await click(first('#bays .signToggle'));
  await click(page.locator('#bays .chip').filter({ hasText: 'Pasta, Rice & Noodles' }));
  const pasta = '#bays .bay[aria-label="Pasta, Rice & Noodles"]';
  await page.waitForSelector(pasta + ' .tile img:not(.pending)');
  await sleep(1150);
  await shot('aisle');
  await click(first(pasta + ' [aria-label="Next products"]'));
  await sleep(900);
  mark('search');
  await click(first('#query'));
  await page.keyboard.type('penne', { delay: 140 });
  await sleep(320);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#shelves .item .plus');
  await sleep(1200);
  await shot('search');
  await click(page.getByRole('button', { name: 'Add Pams Penne Pasta', exact: true }).first());
  await sleep(1300);
  mark('ask');
  await click(first('#rail [data-kind=assistant]'));
  await page.waitForSelector('.aiIdea');
  await sleep(650);
  await page.keyboard.type('I have penne. Find the rest for tomato and basil pasta for two.', { delay: 43 });
  await sleep(550);
  mark('submit');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.aiCard .wide');
  mark('results');
  await sleep(2500);
  await shot('ask-gcc');
  mark('trolley');
  await click(first('.aiCard .wide'));
  await sleep(1600);
  await shot('trolley');
  await click(first('#cart [title^="Fold trolley"]'));
  await sleep(650);
  await click(first('#cart button.open'));
  await sleep(1700);
  await encode();

  await page.evaluate(() => document.querySelector('#pointer').remove());
  await page.getByRole('button', { name: 'Swaps', exact: true }).first().click();
  await page.waitForSelector('#tools[open]');
  await sleep(4200);
  await shot('swaps');
  await page.keyboard.press('Escape');
  await page.getByText('Settings', { exact: true }).first().click();
  await page.waitForSelector('#settings[open]');
  await sleep(1100);
  await shot('settings');
  await page.keyboard.press('Escape');
  await first('#query').fill('penne');
  await page.keyboard.press('Enter');
  await first('#shelves .item .nm').click();
  await sleep(3500);
  await first('#detail .history').evaluate((section) => section.scrollIntoView({ block: 'start' }));
  await sleep(250);
  await shot('product');
} finally {
  await browser.close();
  rmSync(work, { recursive: true, force: true });
}
