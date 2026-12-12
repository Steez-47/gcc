// Keeps Linux desktop and menu icons in sync with the icon bundled inside GCC.
// AppImage auto-updates only replace the AppImage binary, leaving ~/.local/share/icons
// and desktop caches on the previous artwork unless GCC refreshes them itself.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const MANAGED_ICON_NAMES = new Set(['gcc', 'gcc-desktop']);
const STATE_FILE = 'desktop-icon.sha256';
const MAX_DESKTOP_FILE_BYTES = 64 * 1024;
const COMMAND_TIMEOUT_MS = 3000;

/** Reads XDG_DESKTOP_DIR from user-dirs.dirs, falling back to ~/Desktop. */
export async function resolveDesktopDir({ env = process.env, home = os.homedir() } = {}) {
  if (env.XDG_DESKTOP_DIR) return env.XDG_DESKTOP_DIR;
  const configHome = env.XDG_CONFIG_HOME || path.join(home, '.config');
  try {
    const text = await readFile(path.join(configHome, 'user-dirs.dirs'), 'utf8');
    const match = /^\s*XDG_DESKTOP_DIR=(?:"([^"]+)"|'([^']+)'|(\S+))/m.exec(text);
    const raw = match?.[1] ?? match?.[2] ?? match?.[3];
    if (raw) {
      return raw.replace(/^\$HOME(?=\/|$)/, home);
    }
  } catch {
    // Missing or unreadable user-dirs.dirs: fall back to the default.
  }
  return path.join(home, 'Desktop');
}

/** Parses the [Desktop Entry] section of a .desktop file into key/value pairs. */
function parseDesktopEntry(text) {
  const fields = {};
  let inEntry = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      inEntry = line === '[Desktop Entry]';
      continue;
    }
    if (!inEntry) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!Object.hasOwn(fields, key)) fields[key] = line.slice(eq + 1).trim();
  }
  return fields;
}

function isGccDesktopEntry(filePath, fields, appImage) {
  const wmClass = (fields.StartupWMClass ?? '').toLowerCase();
  if (wmClass === 'gcc' || wmClass === 'gcc-desktop') return true;
  const execLine = fields.Exec ?? '';
  if (appImage && execLine.includes(appImage)) return true;
  if (/\b(?:GCC\.AppImage|gcc-desktop)\b/i.test(execLine)) return true;
  const base = path.basename(filePath).toLowerCase();
  if (base === 'gcc.desktop' || base === 'gcc-desktop.desktop') {
    const icon = (fields.Icon ?? '').toLowerCase();
    const name = (fields.Name ?? '').toLowerCase();
    if (MANAGED_ICON_NAMES.has(icon) || name === 'gcc') return true;
  }
  return false;
}

async function scanDesktopDir(dir, appImage) {
  let names;
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const matches = [];
  for (const name of names) {
    if (!name.toLowerCase().endsWith('.desktop')) continue;
    const filePath = path.join(dir, name);
    try {
      const info = await stat(filePath);
      if (!info.isFile() || info.size > MAX_DESKTOP_FILE_BYTES) continue;
      const fields = parseDesktopEntry(await readFile(filePath, 'utf8'));
      if (isGccDesktopEntry(filePath, fields, appImage)) {
        matches.push({ filePath, icon: fields.Icon ?? '' });
      }
    } catch {
      // Skip unreadable or vanished entries.
    }
  }
  return matches;
}

async function findExistingHicolorIcons(hicolorDir) {
  const installedNames = new Set();
  const staleFiles = [];
  let sizes;
  try {
    sizes = await readdir(hicolorDir, { withFileTypes: true });
  } catch {
    return { installedNames, staleFiles };
  }
  for (const entry of sizes) {
    if (!entry.isDirectory()) continue;
    const appsDir = path.join(hicolorDir, entry.name, 'apps');
    let files;
    try {
      files = await readdir(appsDir);
    } catch {
      continue;
    }
    for (const file of files) {
      const match = /^(gcc(?:-desktop)?)\.(png|svg|xpm)$/i.exec(file);
      if (!match) continue;
      const iconName = match[1].toLowerCase();
      installedNames.add(iconName);
      // Keep only the canonical 512x512 PNG so smaller/vector copies cannot shadow it.
      if (!(entry.name === '512x512' && match[2].toLowerCase() === 'png')) {
        staleFiles.push(path.join(appsDir, file));
      }
    }
  }
  return { installedNames, staleFiles };
}

async function runBestEffort(runner, command, args) {
  try {
    await runner(command, args);
    return true;
  } catch {
    return false;
  }
}

const defaultRunner = (command, args) => execFileAsync(command, args, { timeout: COMMAND_TIMEOUT_MS });

async function exists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

async function fileMatches(filePath, expected) {
  try {
    const current = await readFile(filePath);
    return current.equals(expected);
  } catch {
    return false;
  }
}

/**
 * Syncs the bundled PNG icon into the user's hicolor icon theme and refreshes
 * desktop/icon caches when the icon has changed or has not yet been refreshed.
 */
export async function syncLinuxDesktopIcon({
  sourceIcon,
  userData,
  env = process.env,
  home = os.homedir(),
  runner = defaultRunner,
} = {}) {
  if (!sourceIcon) return { updated: false, reason: 'no-source' };

  const xdgDataHome = env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  const applicationsDir = path.join(xdgDataHome, 'applications');
  const hicolorDir = path.join(xdgDataHome, 'icons', 'hicolor');
  const desktopDir = await resolveDesktopDir({ env, home });
  const appImage = env.APPIMAGE || '';

  const [appEntries, desktopEntries, hicolor] = await Promise.all([
    scanDesktopDir(applicationsDir, appImage),
    desktopDir === applicationsDir ? [] : scanDesktopDir(desktopDir, appImage),
    findExistingHicolorIcons(hicolorDir),
  ]);
  const entries = [...appEntries, ...desktopEntries];

  const iconNames = new Set(hicolor.installedNames);
  for (const entry of entries) {
    if (MANAGED_ICON_NAMES.has(entry.icon)) iconNames.add(entry.icon);
  }
  if (entries.length > 0 && iconNames.size === 0) iconNames.add('gcc');

  // Do not create icon files for standalone/tar.gz runs with no desktop integration.
  if (entries.length === 0 && iconNames.size === 0) {
    return { updated: false, reason: 'not-installed' };
  }

  const sourceBytes = await readFile(sourceIcon);
  const hash = createHash('sha256').update(sourceBytes).digest('hex');
  const statePath = userData ? path.join(userData, STATE_FILE) : null;
  const targetNames = [...iconNames].sort();
  const targetPaths = targetNames.map((name) => path.join(hicolorDir, '512x512', 'apps', `${name}.png`));

  let recordedHash = null;
  if (statePath) {
    try {
      recordedHash = (await readFile(statePath, 'utf8')).trim();
    } catch {
      // First run with icon sync enabled.
    }
  }

  const allTargetsMatch = (await Promise.all(targetPaths.map((file) => fileMatches(file, sourceBytes)))).every(Boolean);
  if (recordedHash === hash && allTargetsMatch && hicolor.staleFiles.length === 0) {
    return { updated: false, reason: 'current' };
  }

  const appsIconDir = path.join(hicolorDir, '512x512', 'apps');
  await mkdir(appsIconDir, { recursive: true });
  for (const target of targetPaths) {
    if (!(await fileMatches(target, sourceBytes))) {
      const tmp = `${target}.${process.pid}.tmp`;
      await writeFile(tmp, sourceBytes, { mode: 0o644 });
      await rename(tmp, target);
    }
  }

  for (const stale of hicolor.staleFiles) {
    await unlink(stale).catch(() => {});
  }

  const now = new Date();
  // Per the XDG Icon Theme Specification, DEs check the top-level theme directory's mtime.
  await utimes(hicolorDir, now, now).catch(() => {});

  // Only update icon-theme.cache when it already exists (same rule as xdg-icon-resource).
  if (await exists(path.join(hicolorDir, 'icon-theme.cache'))) {
    await runBestEffort(runner, 'gtk-update-icon-cache', ['-f', '-t', '-q', hicolorDir]);
  }

  // Touch matching .desktop files so desktop views (Plasma FolderView, GNOME, XFCE) reload them.
  for (const entry of entries) {
    await utimes(entry.filePath, now, now).catch(() => {});
  }

  if (await exists(applicationsDir)) {
    await runBestEffort(runner, 'update-desktop-database', ['-q', applicationsDir]);
  }

  // Refresh KDE Plasma's service cache and notify running KDE processes (plasmashell, kwin, dolphin)
  // to flush cached icon pixmaps immediately without logging out.
  if (!(await runBestEffort(runner, 'kbuildsycoca6', []))) {
    await runBestEffort(runner, 'kbuildsycoca5', []);
  }
  for (const group of ['0', '3', '4']) {
    // KIconLoader::Group: Desktop=0, Small=3, Panel=4.
    await runBestEffort(runner, 'dbus-send', [
      '--session',
      '--type=signal',
      '/KIconLoader',
      'org.kde.KIconLoader.iconChanged',
      `int32:${group}`,
    ]);
  }

  if (statePath) {
    await mkdir(userData, { recursive: true });
    const tmp = `${statePath}.${process.pid}.tmp`;
    await writeFile(tmp, `${hash}\n`, 'utf8');
    await rename(tmp, statePath);
  }

  return { updated: true, icons: targetPaths, entries: entries.map((entry) => entry.filePath) };
}
