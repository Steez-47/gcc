import assert from 'node:assert/strict';
import test from 'node:test';
import { photoFor } from '../src/core/images.js';

const nw = 'https://a.fsimg.co.nz/product/retail/fan/image/400x400/5002003.png';
const ww = 'https://assets.woolworths.com.au/images/2010/9300633.jpg?impolicy=wowcdxwbjbx&w=400&h=400';

test('a tile is asked for at the smallest size that stays sharp', () => {
  assert.equal(photoFor(nw, 140, 1), 'https://a.fsimg.co.nz/product/retail/fan/image/200x200/5002003.png');
  assert.equal(photoFor(nw, 48, 1), 'https://a.fsimg.co.nz/product/retail/fan/image/100x100/5002003.png');
  assert.equal(photoFor(ww, 140, 1), ww.replace('w=400&h=400', 'w=200&h=200'));
});

test('sharper screens ask for more, up to the full size', () => {
  assert.equal(photoFor(nw, 140, 1.5), nw);
  assert.equal(photoFor(nw, 140, 2), nw);
  assert.equal(photoFor(nw, 48, 2), 'https://a.fsimg.co.nz/product/retail/fan/image/100x100/5002003.png');
  assert.equal(photoFor(nw, 48, 3), 'https://a.fsimg.co.nz/product/retail/fan/image/100x100/5002003.png');
});

test('Woolworths is never asked for a size it was not seen using', () => {
  assert.equal(photoFor(ww, 40, 1), ww.replace('w=400&h=400', 'w=200&h=200'));
});

test('photos that are not recognised are left alone', () => {
  assert.equal(photoFor('https://example.com/a.png', 100), 'https://example.com/a.png');
  assert.equal(photoFor(null, 100), null);
  assert.equal(photoFor(undefined, 100), undefined);
  assert.equal(photoFor('https://a.fsimg.co.nz/other/path.png', 100), 'https://a.fsimg.co.nz/other/path.png');
});
