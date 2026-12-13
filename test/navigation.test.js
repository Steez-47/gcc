import assert from 'node:assert/strict';
import { test } from 'node:test';
import { anchorAt, createNavigation, offsetFor } from '../src/renderer/navigation.js';

test('Back and Forward preserve the page being left, and a new visit discards the forward path', () => {
  let current = { section: 'home', top: 832 };
  const history = createNavigation(() => current);
  assert.equal(history.move(), null);
  history.visit();
  current = { section: 'pantry', top: 410, bays: { left: [0, 580] } };
  history.visit();
  current = { section: 'milk', top: 60 };
  current = history.move();
  assert.equal(current.section, 'pantry');
  assert.deepEqual(current.bays.left, [0, 580]);
  current.top = 90;
  current = history.move();
  assert.equal(current.section, 'home');
  assert.equal(history.hasBack(), false);
  current = history.move(true);
  assert.equal(current.section, 'pantry');
  assert.equal(current.top, 90);
  history.visit();
  current = { section: 'cereal', top: 0 };
  assert.equal(history.move(true), null);
  assert.equal(history.move().section, 'pantry');
  history.clear();
  assert.equal(history.hasBack(), false);
  assert.equal(history.move(true), null);
});

test('history bounds retained products separately from page names and expires prices from their original load', () => {
  let clock = 0;
  let current;
  const history = createNavigation(() => current, () => clock);
  for (let i = 0; i < 70; i++) {
    current = { section: i, snapshot: { started: clock, listing: { products: [i] } } };
    history.visit();
  }
  current = { section: 70 };
  for (let i = 69; i >= 67; i--) {
    current = history.move();
    assert.equal(current.section, i);
    assert.deepEqual(current.snapshot.listing.products, [i]);
  }
  current = history.move();
  assert.equal(current.section, 66);
  assert.equal(current.snapshot, undefined);
  clock = 121000;
  current = history.move(true);
  assert.equal(current.section, 67);
  assert.equal(current.snapshot, undefined);
  let remaining = 0;
  while ((current = history.move())) remaining++;
  assert.equal(remaining, 27);
});

test('a shelf anchor follows the same product through a window resize or a new look', () => {
  const anchor = anchorAt(13.25 * 368, 4, 368);
  assert.equal(anchor.index, 52);
  assert.equal(offsetFor(anchor, 4, 368), 13.25 * 368);
  assert.equal(offsetFor(anchor, 2, 320), 26.25 * 320);
  assert.equal(offsetFor(anchor, 3, 368), 17.25 * 368);
  assert.equal(anchorAt(-52, 4, 368), null);
});
