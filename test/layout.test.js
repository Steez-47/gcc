import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { columnsFor } from '../src/core/layout.js';

const css = readFileSync(new URL('../src/renderer/styles.css', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');

test('the smallest window the app allows still shows two products side by side', () => {
  const smallest = Number(/minWidth:\s*(\d+)/.exec(main)[1]);
  // The narrow layout's own sizes, as written in the stylesheet.
  const narrow = css.slice(css.indexOf('@media (max-width: 1180px)'), css.indexOf('@media (prefers-reduced-motion'));
  const px = (pattern) => Number(pattern.exec(narrow)[1]);
  const [left, right, pad] = [px(/--open-left: (\d+)px/), px(/--open-right: (\d+)px/), px(/#main \{ padding: 0 (\d+)px/)];
  // As app.js works it out: less the window's left edge and the scrollbar.
  const room = smallest - 10 - left - right - 2 * pad - 10;
  assert.equal(columnsFor(room, px(/--gap: (\d+)px/), px(/--min-cell: (\d+)px/)), 2);
});
