#!/usr/bin/env node
// Prints two bench.mjs results side by side:  node scripts/bench/compare.mjs before.json after.json

import { readFileSync } from 'node:fs';

const [before, after] = process.argv.slice(2).map((file) => JSON.parse(readFileSync(file, 'utf8')).summary);
const get = (object, route) => route.split('.').reduce((value, key) => value?.[key], object);

// [label, path, unit, lower is better]
const ROWS = [
  ['## Memory (all processes, PSS)'],
  ['Home page loaded', 'memory.homeLoaded.totalMb', 'MiB'],
  ['After scrolling the home feed', 'memory.homeScrolled.totalMb', 'MiB'],
  ['After a 480-item list', 'memory.listLoaded.totalMb', 'MiB'],
  ['At the end of the session', 'memory.final.totalMb', 'MiB'],
  ['  main process', 'memory.final.byKind.main', 'MiB'],
  ['  window (renderer)', 'memory.final.byKind.renderer', 'MiB'],
  ['  graphics (gpu)', 'memory.final.byKind.gpu-process', 'MiB'],
  ['DOM nodes, scrolled Home feed', 'memory.homeScrolled.domNodes', ''],
  ['DOM nodes, 480-item list', 'memory.listLoaded.domNodes', ''],
  ['## Start-up (from launching the program)'],
  ['Window open', 'startup.windowMs', 'ms'],
  ['First paint', 'startup.firstPaintMs', 'ms'],
  ['First products on screen', 'startup.firstProductMs', 'ms'],
  ['Home page and four shelves loaded', 'startup.homeReadyMs', 'ms'],
  ['## Smoothness'],
  ['Home feed scroll: frames per second', 'scenarios.homeScroll.fps', 'fps', false],
  ['Home feed scroll: slowest frame', 'scenarios.homeScroll.worstMs', 'ms'],
  ['Home feed scroll: main-thread work', 'scenarios.homeScroll.mainThreadMs', 'ms'],
  ['Home feed scroll: graphics CPU', 'scenarios.homeScroll.cpuMs.gpu', 'ms'],
  ['Aisle page scroll: frames per second', 'scenarios.aisleScroll.fps', 'fps', false],
  ['Aisle page scroll: main-thread work', 'scenarios.aisleScroll.mainThreadMs', 'ms'],
  ['480-item list scroll: frames per second', 'scenarios.listScroll.fps', 'fps', false],
  ['480-item list scroll: slowest frame', 'scenarios.listScroll.worstMs', 'ms'],
  ['480-item list scroll: main-thread work', 'scenarios.listScroll.mainThreadMs', 'ms'],
  ['480-item list scroll: style recalculations', 'scenarios.listScroll.styleRecalcs', ''],
  ['Scrolling a finished list: main-thread work', 'scenarios.listRescroll.mainThreadMs', 'ms'],
  ['Scrolling a finished list: graphics CPU', 'scenarios.listRescroll.cpuMs.gpu', 'ms'],
  ['Long tasks (over 50 ms) in the session', 'longTasksTotal', ''],
  ['Time spent in them', 'longTaskMs', 'ms'],
  ['## Responsiveness (480-item list on screen)'],
  ['Press + on a product', 'scenarios.addToTrolleyMs.median', 'ms'],
  ['  slowest', 'scenarios.addToTrolleyMs.worst', 'ms'],
  ['Open a product page', 'scenarios.openProductMs.median', 'ms'],
  ['Change the sort order', 'scenarios.sortLongListMs', 'ms'],
  ['Fold the trolley: slowest frame', 'scenarios.foldTrolley.worstMs', 'ms'],
  ['Open an aisle', 'scenarios.aisleOpenMs', 'ms'],
  ['Search results first on screen', 'scenarios.searchFirstItemsMs', 'ms'],
  ['## Doing nothing, 8 seconds'],
  ['CPU used by all processes', 'scenarios.idle.cpuMsPer8s', 'ms'],
  ['Animations still running', 'scenarios.idle.runningAnimations', ''],
  ['## Downloads'],
  ['Photos downloaded', 'imageMb', 'MiB'],
  ['Photos requested', 'imageCount', ''],
];

const fmt = (value) => (value === undefined || value === null ? '–' : Number.isInteger(value) ? String(value) : value.toFixed(Math.abs(value) < 1 ? 2 : 1));
const lines = [`Median of ${before.runs} runs before and ${after.runs} after. Renderer slowdown ${before.throttle}× before and ${after.throttle}× after.`, ''];
if (before.restart !== after.restart) lines.push('⚠️ One of these measured opening GCC again and the other opening it for the first time.', '');
else if (after.restart) lines.push('GCC had been opened before in each run.', '');
for (const [label, route, unit, lowerIsBetter = true] of ROWS) {
  if (!route) {
    lines.push('', label, '', '| | before | after | change |', '|---|---:|---:|---:|');
    continue;
  }
  const a = get(before, route);
  const b = get(after, route);
  let change = '';
  if (typeof a === 'number' && typeof b === 'number' && a !== 0) {
    const percent = ((b - a) / a) * 100;
    const better = lowerIsBetter ? percent < 0 : percent > 0;
    change = Math.abs(percent) < 3 ? '≈ same' : `${percent > 0 ? '+' : '−'}${Math.abs(percent).toFixed(0)}% ${better ? '✅' : '⚠️'}`;
  }
  const suffix = unit ? ` ${unit}` : '';
  lines.push(`| ${label} | ${fmt(a)}${suffix} | ${fmt(b)}${suffix} | ${change} |`);
}
console.log(lines.join('\n'));
