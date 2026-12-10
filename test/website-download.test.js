import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectOs, findAsset, preferred } from '../website/src/lib/download.js';

test('the download button only offers a build where there is one', () => {
  assert.equal(detectOs('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'windows');
  assert.equal(detectOs('Mozilla/5.0 (X11; Linux x86_64)'), 'linux');
  for (const other of ['(Linux; Android 14)', '(X11; CrOS x86_64)', '(Macintosh; Intel Mac OS X 14)', '(iPhone; CPU iPhone OS 18 like Mac OS X)']) {
    assert.equal(detectOs(other), null, other);
  }
});

test('each release file is found by its name', () => {
  const assets = ['GCC-2.0.0-windows-setup.exe.blockmap', 'GCC-2.0.0-windows-setup.exe', 'GCC-2.0.0-windows-portable.exe', 'GCC-2.0.0-linux-x86_64.AppImage', 'GCC-2.0.0-linux-x64.tar.gz'].map((name) => ({ name }));
  assert.equal(findAsset(assets, preferred('windows')).name, 'GCC-2.0.0-windows-setup.exe');
  assert.equal(findAsset(assets, preferred('linux')).name, 'GCC-2.0.0-linux-x86_64.AppImage');
  assert.equal(findAsset(assets, 'windows-portable').name, 'GCC-2.0.0-windows-portable.exe');
  assert.equal(findAsset(assets, 'linux-tar').name, 'GCC-2.0.0-linux-x64.tar.gz');
  assert.equal(findAsset([], 'linux-tar'), null);
});
