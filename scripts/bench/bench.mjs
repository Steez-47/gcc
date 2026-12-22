#!/usr/bin/env node
// Measures GCC running for real: Electron, headless, against scripts/bench/fixtures.mjs
// (a stand-in New World, so the numbers do not depend on the network). The renderer
// is slowed 4x to stand in for an old laptop.
//
//   node scripts/bench/bench.mjs --app <folder with package.json> --out result.json [--runs 3] [--throttle 4]
//                                [--flags "--some-chromium-switch --another"]   (to try switches without editing the app)
//                                [--quick yes]   (stop after the home page: about 25 seconds a run)
//                                [--restart yes]   (measure opening GCC again, not opening it for the first time)
//
// Needs Node 22+ (a built-in WebSocket) and `openssl`. Nothing is installed.

import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => (value.startsWith('--') ? [...pairs, [value.slice(2), all[index + 1]]] : pairs), []));
const appDir = path.resolve(args.app ?? path.join(here, '../..'));
const runs = Number(args.runs ?? 3);
const THROTTLE = Number(args.throttle ?? 4);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const t00 = Date.now();
const say = (text) => process.env.BENCH_VERBOSE && process.stderr.write(`  [${Date.now() - t00}ms] ${text}\n`);
const electron = createRequire(path.join(appDir, 'package.json'))('electron');

// ---------------------------------------------------------------- pictures server

const work = mkdtempSync(path.join(os.tmpdir(), 'gcc-bench-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${work}/k.pem`, '-out', `${work}/c.pem`, '-days', '2', '-subj', '/CN=a.fsimg.co.nz'], { stdio: 'ignore' });
const { picture } = await import('./fixtures.mjs');
const served = { requests: 0, bytes: 0 };
const pictures = https.createServer({ key: readFileSync(`${work}/k.pem`), cert: readFileSync(`${work}/c.pem`) }, (request, response) => {
  const match = /\/(\d+)x(\d+)\/(\d+)/.exec(request.url) ?? [];
  const png = picture(Number(match[1]) || 400, Number(match[2]) || 400, Number(match[3] ?? 0) % 5);
  served.requests++;
  served.bytes += png.length;
  setTimeout(() => response.writeHead(200, { 'content-type': 'image/png', 'content-length': png.length }).end(png), 20);
});
await new Promise((resolve) => pictures.listen(0, '127.0.0.1', resolve));
const picturePort = pictures.address().port;

// ---------------------------------------------------------------- devtools protocol

function connect(url) {
  const socket = new WebSocket(url);
  let next = 0;
  const waiting = new Map();
  const listeners = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id && waiting.has(message.id)) {
      const { resolve, reject } = waiting.get(message.id);
      waiting.delete(message.id);
      message.error ? reject(new Error(`${message.error.message}`)) : resolve(message.result);
    } else for (const listener of listeners.get(message.method) ?? []) listener(message.params);
  };
  return new Promise((resolve, reject) => {
    socket.onerror = reject;
    socket.onopen = () =>
      resolve({
        send: (method, params = {}) => new Promise((ok, fail) => ((waiting.set(++next, { resolve: ok, reject: fail }), socket.send(JSON.stringify({ id: next, method, params }))))),
        on: (method, listener) => listeners.set(method, [...(listeners.get(method) ?? []), listener]),
        close: () => socket.close(),
      });
  });
}

const getJson = (port, route) =>
  new Promise((resolve, reject) =>
    http.get({ host: '127.0.0.1', port, path: route }, (response) => {
      let body = '';
      response.on('data', (piece) => (body += piece));
      response.on('end', () => (response.statusCode === 200 ? resolve(JSON.parse(body)) : reject(new Error(`HTTP ${response.statusCode}`))));
    }).on('error', reject),
  );

// ---------------------------------------------------------------- processes

function processTable() {
  const table = new Map();
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const stat = readFileSync(`/proc/${entry}/stat`, 'utf8');
      const after = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      table.set(Number(entry), { pid: Number(entry), parent: Number(after[1]), ticks: Number(after[11]) + Number(after[12]) });
    } catch {
      // gone already
    }
  }
  return table;
}

function family(root) {
  const table = processTable();
  const found = new Set([root]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const entry of table.values()) if (!found.has(entry.pid) && found.has(entry.parent)) (found.add(entry.pid), (grew = true));
  }
  return [...found].filter((pid) => table.has(pid)).map((pid) => {
    const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
    const kind = /--type=([\w-]+)/.exec(cmd.join(' '))?.[1] ?? 'main';
    let pss = 0;
    try {
      pss = Number(/Pss:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1] ?? 0) / 1024;
    } catch {
      // not readable
    }
    return { pid, kind, pssMb: pss, ticks: table.get(pid).ticks };
  });
}

const memory = (root) => {
  const list = family(root);
  const by = {};
  for (const entry of list) by[entry.kind] = (by[entry.kind] ?? 0) + entry.pssMb;
  return { totalMb: list.reduce((sum, entry) => sum + entry.pssMb, 0), processes: list.length, byKind: by };
};
const cpuTicks = (root) => family(root).reduce((sum, entry) => sum + entry.ticks, 0);
/** CPU milliseconds used so far, by kind of process (a tick is 10 ms). */
const cpuByKind = (root) => {
  const by = {};
  for (const entry of family(root)) by[entry.kind] = (by[entry.kind] ?? 0) + entry.ticks * 10;
  return by;
};
const cpuSince = (before, after) => Object.fromEntries(Object.keys(after).map((kind) => [kind, after[kind] - (before[kind] ?? 0)]));

// ---------------------------------------------------------------- one run

const percentile = (list, p) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor((list.length * p) / 100))] ?? 0;
const frameStats = (frames) => {
  const kept = frames.slice(2);
  const total = kept.reduce((sum, value) => sum + value, 0);
  return {
    frames: kept.length,
    fps: Number(((kept.length * 1000) / total).toFixed(1)),
    p95Ms: Number(percentile(kept, 95).toFixed(1)),
    p99Ms: Number(percentile(kept, 99).toFixed(1)),
    worstMs: Number(Math.max(...kept).toFixed(1)),
    jankPercent: Number(((kept.filter((value) => value > 33.4).length * 100) / kept.length).toFixed(1)),
  };
};
const median = (list) => percentile(list, 50);

const PAGE_HELPERS = `
  window.__long = [];
  new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__long.push(e.duration); }).observe({ type: 'longtask', buffered: true });
  window.__clicks = [];
  document.addEventListener('click', (e) => { const t0 = e.timeStamp; requestAnimationFrame(() => requestAnimationFrame(() => window.__clicks.push(performance.now() - t0))); }, true);
  window.__tick = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(performance.now()))));
  window.__scroll = (selector, px, maxMs, stop) => new Promise((resolve) => {
    const box = document.querySelector(selector); const frames = []; const start = performance.now(); let last = start;
    const step = (now) => { frames.push(now - last); last = now; box.scrollTop += px; if (now - start > maxMs || (stop && stop())) resolve(frames); else requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
  window.__frames = (ms) => new Promise((resolve) => { const frames = []; let last = performance.now(); const end = last + ms;
    const step = (now) => { frames.push(now - last); last = now; now < end ? requestAnimationFrame(step) : resolve(frames); }; requestAnimationFrame(step); });
  window.__appears = (selector) => new Promise((resolve) => {
    const observer = new MutationObserver(look);
    function look() {
      if (!document.querySelector(selector)) return;
      observer.disconnect();
      resolve(performance.now());
    }
    observer.observe(document, { subtree: true, childList: true });
    look();
  });
  window.__first = window.__appears('.tile, .item:not(.ghost)');
`;

function launch(userData) {
  // An editor built on Electron may export this to its terminal. The benchmark
  // needs a desktop app and its own debugging port, even in concurrent runs.
  const env = { ...process.env, NODE_OPTIONS: `--import=${path.join(here, 'fixtures.mjs')}` };
  delete env.ELECTRON_RUN_AS_NODE;
  return spawn(
    electron,
    [
      '--no-sandbox',
      '--ozone-platform=headless',
      `--user-data-dir=${userData}`,
      '--remote-debugging-port=0',
      `--host-resolver-rules=MAP a.fsimg.co.nz 127.0.0.1:${picturePort}`,
      '--ignore-certificate-errors',
      ...(args.flags ? args.flags.split(' ') : []),
      appDir,
    ],
    { env, stdio: 'ignore', cwd: appDir },
  );
}

/** Opens GCC, gives the home page time to load, and closes it again. */
async function openOnce(userData) {
  const child = launch(userData);
  const closed = new Promise((resolve) => child.once('exit', resolve));
  await sleep(6000);
  child.kill('SIGTERM');
  await closed;
  rmSync(path.join(userData, 'DevToolsActivePort'), { force: true });
}

async function run() {
  const userData = mkdtempSync(path.join(os.tmpdir(), 'gcc-bench-user-'));
  writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ retailer: 'newworld' }));
  if (args.restart) await openOnce(userData);
  const started = Date.now();
  const child = launch(userData);
  const result = { startup: {}, memory: {}, scenarios: {} };
  try {
    // The window exists as soon as its page shows up in the list of targets.
    let target = null;
    let port;
    while (!target) {
      if (child.exitCode !== null || child.signalCode) throw new Error(`Electron exited before opening a window (${child.signalCode ?? child.exitCode})`);
      if (Date.now() - started > 30000) throw new Error('The window never opened');
      if (!port) {
        try {
          port = Number.parseInt(readFileSync(path.join(userData, 'DevToolsActivePort'), 'utf8'), 10);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      if (port) target = await getJson(port, '/json').then((list) => list.find((entry) => entry.type === 'page' && entry.url.endsWith('index.html')), () => null);
      if (!target) await sleep(10);
    }
    result.startup.windowMs = Date.now() - started;
    say('window open');
    const page = await connect(target.webSocketDebuggerUrl);
    say('socket open');
    await page.send('Runtime.enable');
    say('Runtime.enable');
    await page.send('Page.enable');
    await page.send('Performance.enable');
    say('Performance.enable');
    await page.send('Network.enable');
    // A common small laptop screen. (Headless would otherwise open at 880 x 560.)
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
    say('Network.enable');
    page.on('Inspector.targetCrashed', () => say('THE WINDOW CRASHED'));
    page.on('Page.frameNavigated', ({ frame }) => say(`window navigated to ${frame.url}`));
    let imageBytes = 0;
    const imageRequests = new Set();
    page.on('Network.responseReceived', ({ requestId, type }) => type === 'Image' && imageRequests.add(requestId));
    page.on('Network.loadingFinished', ({ requestId, encodedDataLength }) => imageRequests.has(requestId) && (imageBytes += encodedDataLength));
    const ev = async (expression) => {
      const { result: value, exceptionDetails } = await page.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return value.value;
    };
    const waitFor = async (expression, ms = 20000) => {
      const until = Date.now() + ms;
      while (Date.now() < until) if (await ev(expression)) return true; else await sleep(25);
      throw new Error(`Timed out waiting for ${expression}`);
    };
    const counters = async () => Object.fromEntries((await page.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
    const heap = async () => {
      const metrics = await counters();
      return { jsHeapMb: Number((metrics.JSHeapUsedSize / 1048576).toFixed(1)), domNodes: metrics.Nodes, layouts: metrics.LayoutCount, styleRecalcs: metrics.RecalcStyleCount };
    };
    const snapshot = async (name) => {
      await page.send('HeapProfiler.collectGarbage').catch(() => {});
      await sleep(400);
      result.memory[name] = { ...memory(child.pid), ...(await heap()) };
    };

    say('connected');
    // The window can be found while its page is still arriving, which wipes anything put in too early.
    for (;;) {
      try {
        await ev(`${PAGE_HELPERS};0`);
        if (await ev(`typeof window.__tick === 'function' && location.pathname.endsWith('index.html')`)) break;
      } catch {
        // the page was replaced under us; try the new one
      }
      await sleep(10);
    }
    result.startup.helpersInstalledMs = Date.now() - started;
    // First content: the first product on screen. Time is from the start of the process.
    const first = await ev('window.__first');
    const origin = await ev('performance.timeOrigin');
    result.startup.firstProductMs = Math.round(origin + first - started);
    await waitFor(`performance.getEntriesByName('first-contentful-paint').length`); // the page can be built before it is drawn
    result.startup.paint = await ev(`Object.fromEntries(performance.getEntriesByType('paint').map((e) => [e.name, e.startTime]))`);
    result.startup.firstPaintMs = Math.round(origin + result.startup.paint['first-contentful-paint'] - started);
    result.startup.domMs = await ev(`(() => { const n = performance.getEntriesByType('navigation')[0]; return { domContentLoaded: n.domContentLoadedEventEnd, loaded: n.loadEventEnd }; })()`);
    say('first product seen');
    await waitFor(`document.querySelectorAll('#home .fed').length >= 4`);
    result.startup.homeReadyMs = Date.now() - started;
    // Chromium gives back what it used to start with after a few seconds, so a build that loads sooner must not be weighed sooner.
    await sleep(Math.max(1500, started + 7000 - Date.now()));
    await snapshot('homeLoaded');

    // ---- IPC round trips
    say(' IPC round trips');
    const ipc = await ev(`(async () => { const t = []; for (let i = 0; i < 200; i++) { const a = performance.now(); await window.gcc.call('getSettings'); t.push(performance.now() - a); } return t; })()`);
    result.scenarios.ipc = { medianMs: Number(median(ipc).toFixed(2)), p95Ms: Number(percentile(ipc, 95).toFixed(2)) };

    await page.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });

    // ---- home: scroll down the endless feed
    say(' home: scroll down the endless feed');
    const longBefore = async () => (await ev('window.__long.length'));
    /** Runs a scroll and says how long it kept each part of the app busy. */
    const measured = async (scroll) => {
      const before = await counters();
      const cpu = cpuByKind(child.pid);
      const frames = await scroll();
      const after = await counters();
      const used = cpuSince(cpu, cpuByKind(child.pid));
      return {
        ...frameStats(frames),
        cpuMs: { renderer: used.renderer ?? 0, gpu: used['gpu-process'] ?? 0, main: used.main ?? 0 },
        mainThreadMs: Math.round((after.TaskDuration - before.TaskDuration) * 1000),
        layouts: after.LayoutCount - before.LayoutCount,
        styleRecalcs: after.RecalcStyleCount - before.RecalcStyleCount,
      };
    };
    let mark = await longBefore();
    result.scenarios.homeScroll = await measured(() => ev(`window.__scroll('#main', 24, 9000, () => document.querySelectorAll('#home .fed').length >= 40)`));
    result.scenarios.homeScroll.longTasks = (await longBefore()) - mark;
    await snapshot('homeScrolled');
    if (args.quick) return result; // start-up, memory and the home page only

    // ---- an aisle page, asked for by click
    say('an aisle page, asked for by click');
    await ev(`document.querySelector('#brand').click()`);
    await sleep(300);
    // Timed inside the page, from the click to the first product being drawn.
    await ev(`window.__armed = window.__appears('#bays .bay .tile'); 0`);
    let t0 = await ev('performance.now()');
    await ev(`document.querySelector('#rail .dept[data-department="Pantry"] .nav').click()`);
    result.scenarios.aisleOpenMs = Math.round((await ev('window.__armed')) - t0);
    await waitFor(`document.querySelectorAll('#bays .bay .tile').length > 40`);
    mark = await longBefore();
    result.scenarios.aisleScroll = await measured(() => ev(`window.__scroll('#main', 24, 7000)`));
    result.scenarios.aisleScroll.longTasks = (await longBefore()) - mark;

    // ---- a long list: search, then keep scrolling until it is all there
    say('long list');
    await ev(`document.querySelector('#query').value = 'milk'`);
    await ev(`window.__armed = window.__appears('#shelves .item:not(.ghost)'); 0`);
    t0 = await ev('performance.now()');
    await ev(`document.querySelector('#searchForm').requestSubmit()`);
    result.scenarios.searchFirstItemsMs = Math.round((await ev('window.__armed')) - t0);
    mark = await longBefore();
    result.scenarios.listScroll = await measured(() => ev(`window.__scroll('#main', 40, 45000, () => !document.querySelector('#listFoot .solid') && document.querySelectorAll('#shelves .item:not(.ghost)').length >= 470)`));
    result.scenarios.listScroll.items = await ev(`document.querySelectorAll('#shelves .item:not(.ghost)').length`);
    result.scenarios.listScroll.longTasks = (await longBefore()) - mark;
    // The word "false" once showed up in the page title and under the list.
    result.checks = { strayFalse: await ev(`/false/.test(document.querySelector('#title').textContent + document.querySelector('#listFoot').textContent)`) ? 1 : 0 };
    say(`list ended with ${result.scenarios.listScroll.items} items: ${await ev(`document.querySelector('#listFoot').textContent`)}`);
    // Back to the top and down again: the cost of a list that is already all there.
    await ev(`document.querySelector('#main').scrollTop = 0`);
    await sleep(500);
    result.scenarios.listRescroll = await measured(() => ev(`window.__scroll('#main', 60, 8000)`));
    await sleep(1500);
    await snapshot('listLoaded');

    // ---- things a person does
    say('interactions');
    await ev(`document.querySelector('#main').scrollTop = 0`);
    await sleep(600);
    const click = async (selector, nth) => {
      // Pick by product position. Controls can come and go as the list scrolls.
      const item = `document.querySelectorAll('#shelves .item')[${nth}]`;
      const control = `${item}.querySelector(${JSON.stringify(selector)})`;
      await ev(`${item}.scrollIntoView({ block: 'center' })`);
      await waitFor(`Boolean(${control})`);
      await sleep(60);
      const fresh = await ev(`(() => { const r = ${control}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: fresh.x, y: fresh.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
    };
    await ev('window.__clicks.length = 0');
    for (let n = 0; n < 12; n++) {
      await click('.plus', n * 4);
      await sleep(250);
    }
    const adds = await ev('window.__clicks.slice()');
    result.scenarios.addToTrolleyMs = { median: Number(median(adds).toFixed(1)), p95: Number(percentile(adds, 95).toFixed(1)), worst: Number(Math.max(...adds).toFixed(1)), clicks: adds.length };

    await ev('window.__clicks.length = 0');
    for (let n = 0; n < 4; n++) {
      await click('.nm', n * 2);
      await sleep(900);
      await ev(`document.querySelector('#detail[open] .close, #detail[open] button[aria-label="Close"]')?.click(); document.querySelector('#detail')?.open && document.querySelector('#detail').close()`);
      await sleep(300);
    }
    const opens = await ev('window.__clicks.slice(0, 8)');
    result.scenarios.openProductMs = { median: Number(median(opens.filter((_, i) => i % 2 === 0)).toFixed(1)), worst: Number(Math.max(...opens).toFixed(1)) };

    // sorting redraws the whole list
    t0 = await ev('performance.now()');
    // "Lowest price", as a button or (up to 1.5) as a drop-down, so old and new builds compare.
    await ev(`(() => { const s = document.querySelector('#title select'); if (s) { s.value = 'price'; s.dispatchEvent(new Event('change')); } else document.querySelectorAll('#title .sorts button')[1].click(); })()`);
    result.scenarios.sortLongListMs = Math.round((await ev('window.__tick()')) - t0);
    await sleep(800);

    // folding the trolley panel animates the whole layout
    mark = await longBefore();
    const folding = ev('window.__frames(700)');
    folding.catch(() => {});
    await sleep(60);
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ']', text: ']' });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ']' });
    result.scenarios.foldTrolley = frameStats(await folding);
    await sleep(500);
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ']', text: ']' });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ']' });
    await sleep(600);

    // ---- doing nothing
    say(' doing nothing');
    await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const idle0 = cpuByKind(child.pid);
    await sleep(8000);
    const idleCpu = cpuSince(idle0, cpuByKind(child.pid));
    const animations = await ev(`document.getAnimations().filter((a) => a.playState === 'running').map((a) => a.animationName || a.constructor.name)`);
    result.scenarios.idle = { cpuMsPer8s: Object.values(idleCpu).reduce((sum, value) => sum + value, 0), runningAnimations: animations.length };
    say(`idle animations: ${[...new Set(animations)].join(', ')}`);
    await snapshot('final');
    result.imageMb = Number((imageBytes / 1048576).toFixed(1));
    result.imageCount = imageRequests.size;
    result.longTasksTotal = await ev('window.__long.length');
    result.longTaskMs = Math.round(await ev('window.__long.reduce((sum, d) => sum + d, 0)'));
    page.close();
  } finally {
    child.kill('SIGTERM');
    await sleep(500);
    child.kill('SIGKILL');
    rmSync(userData, { recursive: true, force: true });
  }
  return result;
}

// ---------------------------------------------------------------- many runs, one answer

const all = [];
for (let index = 0; index < runs; index++) {
  process.stderr.write(`run ${index + 1} of ${runs}…\n`);
  all.push(await run());
}

/** The median of every number, run by run. */
function merge(values) {
  if (typeof values[0] === 'number') return Number(median(values).toFixed(2));
  if (values[0] && typeof values[0] === 'object') return Object.fromEntries(Object.keys(values[0]).map((key) => [key, merge(values.map((value) => value?.[key]))]));
  return values[0];
}
const summary = merge(all);
summary.runs = runs;
summary.throttle = THROTTLE;
summary.restart = Boolean(args.restart);
summary.app = appDir;
const out = args.out ?? path.join(os.tmpdir(), 'gcc-bench.json');
writeFileSync(out, JSON.stringify({ summary, all }, null, 2));
console.log(JSON.stringify(summary, null, 2));
pictures.close();
rmSync(work, { recursive: true, force: true });
process.exit(0);
