import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isNewer, newerRelease, nightlyVersion, updateMode } from '../src/core/updates.js';

test('only a later release counts as an update', () => {
  assert.ok(isNewer('v1.0.1', '1.0.0'));
  assert.ok(isNewer('1.10.0', '1.9.3'));
  assert.ok(isNewer('2.0.0', '1.9.9'));
  assert.ok(!isNewer('v1.0.0', '1.0.0'));
  assert.ok(!isNewer('1.9.9', '2.0.0'));
  assert.ok(!isNewer('v1.1.0-beta.1', '1.0.0'));
  assert.ok(!isNewer(undefined, '1.0.0'));
});

test('only the installer and the AppImage update themselves', () => {
  const mode = (platform, env = {}, execPath = '/opt/gcc/gcc-desktop', isPackaged = true) => updateMode({ isPackaged, platform, env, execPath });
  const appImage = { APPIMAGE: '/home/a/GCC.AppImage', APPDIR: '/tmp/.mount_GCC' };
  assert.equal(mode('win32'), 'install');
  assert.equal(mode('win32', { PORTABLE_EXECUTABLE_FILE: 'C:\\GCC.exe' }), 'notify');
  assert.equal(mode('linux', appImage, '/tmp/.mount_GCC/gcc-desktop'), 'install');
  assert.equal(mode('linux'), 'notify');
  // A tar.gz copy started from inside some other AppImage inherits its variables.
  assert.equal(mode('linux', appImage), 'notify');
  assert.equal(mode('linux', appImage, '/tmp/.mount_GCC/gcc-desktop', false), 'off');
});

test('the latest GitHub release is reported only when newer', async () => {
  const reply = (body, status = 200) => async () => new Response(JSON.stringify(body), { status });
  assert.equal(await newerRelease('1.0.0', reply({ tag_name: 'v1.2.0' })), '1.2.0');
  assert.equal(await newerRelease('1.2.0', reply({ tag_name: 'v1.2.0' })), null);
  await assert.rejects(newerRelease('1.0.0', reply({}, 404)), /404/);
});

test('nightlies sit between releases and are only offered when asked for', async () => {
  const date = new Date('2026-12-09T03:00:00Z');
  const tonight = nightlyVersion({ version: '1.2.1', released: 'v1.2.0', date, run: 7 });
  assert.equal(tonight, '1.2.2-nightly.20261209.7');
  assert.equal(nightlyVersion({ version: '1.2.1', released: 'v1.3.0', date, run: 7 }), '1.3.1-nightly.20261209.7');
  assert.ok(isNewer(tonight, '1.2.1'));
  assert.ok(isNewer('1.2.2', tonight));
  assert.ok(isNewer('1.2.2-nightly.20261209.10', tonight));
  assert.ok(!isNewer('1.2.2-nightly.20261208.99', tonight));

  const releases = [{ tag_name: `v${tonight}` }, { tag_name: 'v1.2.1' }, { tag_name: 'v9.0.0', draft: true }];
  const reply = async (url) => new Response(JSON.stringify(url.endsWith('/latest') ? releases[1] : releases));
  assert.equal(await newerRelease('1.2.1', reply, { nightly: true }), tonight);
  assert.equal(await newerRelease('1.2.1', reply), null);
  // Turning Nightly off never goes back a version.
  assert.equal(await newerRelease(tonight, reply), null);
});
