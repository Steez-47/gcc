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

const glass = readFileSync(new URL('../src/renderer/glass.css', import.meta.url), 'utf8');

test('the Glass look also fits two products side by side in the smallest window', () => {
  const smallest = Number(/minWidth:\s*(\d+)/.exec(main)[1]);
  const narrow = (sheet) => sheet.slice(sheet.indexOf('@media (max-width: 1180px)'));
  const classicNarrow = narrow(css.slice(0, css.indexOf('@media (prefers-reduced-motion')));
  const glassNarrow = narrow(glass);
  // Whatever Glass does not restate, it keeps from the classic stylesheet it sits on top of.
  const px = (pattern) => Number((pattern.exec(glassNarrow) ?? pattern.exec(classicNarrow))[1]);
  const [left, right, pad, gap, cell] = [px(/--open-left: (\d+)px/), px(/--open-right: (\d+)px/), px(/#main \{ padding: 0 (\d+)px/), px(/--gap: (\d+)px/), px(/--min-cell: (\d+)px/)];
  // Glass floats its panels inside their own columns, so only the frame is left of them.
  const frame = Number(/--frame-x: (\d+)px/.exec(glass)[1]);
  assert.equal(columnsFor(smallest - frame - left - right - 2 * pad - 10, gap, cell), 2);
});

test('the Glass look stays cheap to draw: no blur, filters or blend modes', () => {
  // Strip comments, which are allowed to say what the sheet does not do.
  const rules = glass.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(rules, /backdrop-filter|blur\(|drop-shadow\(|background-attachment/);
  assert.doesNotMatch(rules, /(?<![-\w])filter:(?!\s*none)/);
  assert.doesNotMatch(rules, /mix-blend-mode:(?!\s*normal)/);
  // A shadow on the scrolling pane made scrolling cost the graphics process about five times as much.
  assert.doesNotMatch(rules, /(?:^|\n)#main\s*\{[^}]*box-shadow/);
  // Folding a panel never animates the layout itself.
  assert.doesNotMatch(rules, /transition:[^;}]*(?:grid-template|width|height|margin|padding)/);
});

test('Compact fits two whole rows of five on a laptop, in both looks', () => {
  const compact = /\[data-density='compact'\] #shelves \{([^}]*)\}/;
  const px = (rules, name) => Number(new RegExp(`--${name}: (\\d+)px`).exec(rules)[1]);
  for (const [sheet, frame, pad] of [[css, 10, 22], [glass, 0, 21]]) {
    const rules = compact.exec(sheet)[1];
    // 1366 across, less the panels at full width, and 728 down, less the header and the heading.
    assert.equal(columnsFor(1366 - frame - 244 - 316 - 2 * pad - 10, px(rules, 'gap'), px(rules, 'min-cell')), 5);
    assert.ok(2 * px(rules, 'row') + px(rules, 'space') <= 728 - 68 - 10 - 100);
    assert.ok(px(rules, 'photo') < px(rules, 'row'));
  }
});
