// The script that starts GCC from inside its AppImage.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, chmod, constants, copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';

const run = promisify(execFile);
const script = path.resolve('scripts/AppRun');
const { build } = JSON.parse(await readFile('package.json', 'utf8'));
const options = { skip: process.platform === 'win32' && 'AppImages are for Linux' };

/** An unpacked AppImage whose program only reports how it was started. `sandbox` is what `unshare` will answer. */
async function unpacked(sandbox) {
  const directory = path.join(await mkdtemp(path.join(tmpdir(), 'gcc-apprun-')), 'with a space');
  const tools = path.join(directory, 'tools');
  await mkdir(tools, { recursive: true });
  const program = async (file, body) => (await writeFile(file, `#!/bin/sh\n${body}\n`), chmod(file, 0o755));
  await program(path.join(directory, build.linux.executableName), 'printf "%s\\n" "$APPDIR" "$XDG_DATA_DIRS" "$@"; exit 7');
  await program(path.join(tools, 'unshare'), `exit ${sandbox ? 0 : 1}`);
  await copyFile(script, path.join(directory, 'AppRun'));
  const start = (env, ...args) =>
    run(path.join(directory, 'AppRun'), args, { env: { PATH: `${tools}:${process.env.PATH}`, ...env } }).then(
      () => assert.fail('the program’s own exit code was lost'),
      (error) => (assert.equal(error.code, 7), error.stdout.trimEnd().split('\n')),
    );
  return { directory, start };
}

test('the AppImage launcher is packed, can be run and starts the program GCC is built as', options, async () => {
  assert.deepEqual(build.linux.extraFiles, [{ from: 'scripts/AppRun', to: 'AppRun' }]);
  await access(script, constants.X_OK);
  const { directory, start } = await unpacked(true);
  const [appdir, share, ...args] = await start({ APPDIR: directory }, '--updated', 'two words');
  assert.equal(appdir, directory);
  assert.ok(share.startsWith(`${directory}/usr/share/:`));
  assert.deepEqual(args, ['--updated', 'two words'], 'a sandbox, and the arguments as given');
});

test('without user namespaces the AppImage still starts, and it finds itself when unpacked by hand', options, async () => {
  const { start } = await unpacked(false);
  const [, share, ...args] = await start({}, '--updated');
  assert.match(share, /with a space\/usr\/share\//);
  assert.deepEqual(args, ['--no-sandbox', '--updated']);
});
