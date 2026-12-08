import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isNewer, newerRelease, updateMode } from '../src/core/updates.js';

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
