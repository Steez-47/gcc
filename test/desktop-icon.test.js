import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { resolveDesktopDir, syncLinuxDesktopIcon } from '../src/main/desktop-icon.js';

async function withTempHome(run) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'gcc-desktop-icon-'));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('resolveDesktopDir reads XDG_DESKTOP_DIR from user-dirs.dirs', async () => {
  await withTempHome(async (home) => {
    const configDir = path.join(home, '.config');
    await mkdir(configDir, { recursive: true });
    await writeFile(path.join(configDir, 'user-dirs.dirs'), 'XDG_DESKTOP_DIR="$HOME/MyDesktop"\n');
    assert.equal(await resolveDesktopDir({ home, env: {} }), path.join(home, 'MyDesktop'));
  });
});

test('syncLinuxDesktopIcon skips standalone runs with no desktop integration', async () => {
  await withTempHome(async (home) => {
    const sourceIcon = path.join(home, 'icon.png');
    const userData = path.join(home, 'userdata');
    await writeFile(sourceIcon, Buffer.from('new-icon-bytes'));
    const calls = [];
    const result = await syncLinuxDesktopIcon({
      sourceIcon,
      userData,
      home,
      env: {},
      runner: async (cmd, args) => calls.push([cmd, args]),
    });
    assert.deepEqual(result, { updated: false, reason: 'not-installed' });
    assert.deepEqual(calls, []);
  });
});

test('syncLinuxDesktopIcon updates icon, removes stale sizes, refreshes caches, and stays idempotent', async () => {
  await withTempHome(async (home) => {
    const sourceIcon = path.join(home, 'bundled-icon.png');
    const userData = path.join(home, 'userdata');
    const xdgData = path.join(home, '.local', 'share');
    const appsDir = path.join(xdgData, 'applications');
    const desktopDir = path.join(home, 'Desktop');
    const hicolorDir = path.join(xdgData, 'icons', 'hicolor');
    const icon512 = path.join(hicolorDir, '512x512', 'apps', 'gcc.png');
    const stale128 = path.join(hicolorDir, '128x128', 'apps', 'gcc.png');
    const staleSvg = path.join(hicolorDir, 'scalable', 'apps', 'gcc.svg');

    await mkdir(appsDir, { recursive: true });
    await mkdir(desktopDir, { recursive: true });
    await mkdir(path.dirname(icon512), { recursive: true });
    await mkdir(path.dirname(stale128), { recursive: true });
    await mkdir(path.dirname(staleSvg), { recursive: true });

    await writeFile(sourceIcon, Buffer.from('penny-v2-png'));
    await writeFile(icon512, Buffer.from('old-v1-png'));
    await writeFile(stale128, Buffer.from('old-v1-128'));
    await writeFile(staleSvg, '<svg/>');
    await writeFile(path.join(hicolorDir, 'icon-theme.cache'), 'stale-cache');

    const menuDesktop = path.join(appsDir, 'gcc.desktop');
    const shortcutDesktop = path.join(desktopDir, 'GCC.desktop');
    const otherDesktop = path.join(desktopDir, 'Other.desktop');
    await writeFile(
      menuDesktop,
      '[Desktop Entry]\nType=Application\nName=GCC\nExec="/home/u/Applications/GCC.AppImage"\nIcon=gcc\nStartupWMClass=gcc\n',
    );
    await writeFile(
      shortcutDesktop,
      '[Desktop Entry]\nType=Application\nName=GCC\nExec="/home/u/Applications/GCC.AppImage"\nIcon=gcc\nStartupWMClass=gcc\n',
    );
    await writeFile(otherDesktop, '[Desktop Entry]\nType=Application\nName=Other\nExec=/usr/bin/other\nIcon=other\n');

    const oldTime = new Date('2026-01-01T00:00:00Z');
    await utimes(shortcutDesktop, oldTime, oldTime);
    await utimes(otherDesktop, oldTime, oldTime);

    const calls = [];
    const runner = async (cmd, args) => {
      calls.push([cmd, args]);
    };

    const first = await syncLinuxDesktopIcon({ sourceIcon, userData, home, env: {}, runner });
    assert.equal(first.updated, true);
    assert.deepEqual(first.icons, [icon512]);
    assert.deepEqual(first.entries.sort(), [menuDesktop, shortcutDesktop].sort());
    assert.deepEqual(await readFile(icon512), Buffer.from('penny-v2-png'));
    await assert.rejects(stat(stale128), { code: 'ENOENT' });
    await assert.rejects(stat(staleSvg), { code: 'ENOENT' });

    // Desktop shortcut mtime is bumped, while unrelated desktop files are untouched.
    assert.ok((await stat(shortcutDesktop)).mtimeMs > oldTime.getTime());
    assert.equal((await stat(otherDesktop)).mtimeMs, oldTime.getTime());

    assert.deepEqual(
      calls.map(([cmd]) => cmd),
      ['gtk-update-icon-cache', 'update-desktop-database', 'kbuildsycoca6', 'dbus-send', 'dbus-send', 'dbus-send'],
    );

    // Repeating with the same icon is a fast no-op.
    calls.length = 0;
    const second = await syncLinuxDesktopIcon({ sourceIcon, userData, home, env: {}, runner });
    assert.deepEqual(second, { updated: false, reason: 'current' });
    assert.deepEqual(calls, []);

    // Updating the bundled icon triggers a fresh sync for future versions.
    await writeFile(sourceIcon, Buffer.from('penny-v3-png'));
    const third = await syncLinuxDesktopIcon({ sourceIcon, userData, home, env: {}, runner });
    assert.equal(third.updated, true);
    assert.deepEqual(await readFile(icon512), Buffer.from('penny-v3-png'));
    assert.ok(calls.length > 0);
  });
});

test('syncLinuxDesktopIcon still refreshes caches on first run even if gcc.png bytes already match', async () => {
  await withTempHome(async (home) => {
    const sourceIcon = path.join(home, 'bundled-icon.png');
    const userData = path.join(home, 'userdata');
    const xdgData = path.join(home, '.local', 'share');
    const icon512 = path.join(xdgData, 'icons', 'hicolor', '512x512', 'apps', 'gcc.png');
    await mkdir(path.dirname(icon512), { recursive: true });
    await writeFile(sourceIcon, Buffer.from('already-copied-png'));
    await writeFile(icon512, Buffer.from('already-copied-png'));

    const calls = [];
    const runner = async (cmd, args) => {
      if (cmd === 'kbuildsycoca6') throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      calls.push([cmd, args]);
    };

    const result = await syncLinuxDesktopIcon({ sourceIcon, userData, home, env: {}, runner });
    assert.equal(result.updated, true);
    // Does not create icon-theme.cache when none existed, and falls back to kbuildsycoca5.
    assert.ok(!calls.some(([cmd]) => cmd === 'gtk-update-icon-cache'));
    assert.ok(calls.some(([cmd]) => cmd === 'kbuildsycoca5'));
    assert.ok(calls.some(([cmd]) => cmd === 'dbus-send'));
  });
});
