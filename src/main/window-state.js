// Remembers where the window was and how big, and puts it back there next time.

import { readFileSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';

const WIDTH = 1320;
const HEIGHT = 860;
const TITLE_BAR = 40;
const SAVE_AFTER_MS = 500;

const between = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));
const overlap = (from, length, start, size) => Math.min(from + length, start + size) - Math.max(from, start);

/**
 * Where to open. `areas` are the usable parts of each screen, the main one
 * first. A place is only used if its title bar can still be reached: a screen
 * may have been unplugged since, or made smaller. Without `x` and `y` the
 * window goes in the middle of the main screen.
 */
export function placeWindow(saved, areas) {
  const [main] = areas;
  const whole = (...values) => values.every((value) => Number.isFinite(value));
  if (!saved || !whole(saved.width, saved.height) || saved.width < 1 || saved.height < 1) {
    // A scaled laptop screen can be shorter than the window we would like, and
    // Windows then leaves its bottom edge, with the chat box, behind the taskbar.
    return { width: Math.min(WIDTH, main.width), height: Math.min(HEIGHT, main.height), maximized: Boolean(saved?.maximized) };
  }
  const maximized = Boolean(saved.maximized);
  const { x, y } = saved;
  const reachable = whole(x, y)
    ? areas
        .map((area) => ({ area, across: overlap(x, saved.width, area.x, area.width), down: overlap(y, TITLE_BAR, area.y, area.height) }))
        .filter(({ across, down }) => across >= 100 && down > 0)
        .sort((a, b) => b.across - a.across)[0]?.area
    : null;
  const area = reachable ?? main;
  const width = Math.round(Math.min(saved.width, area.width));
  const height = Math.round(Math.min(saved.height, area.height));
  if (!reachable) return { width, height, maximized };
  return { x: Math.round(between(x, area.x, area.x + area.width - width)), y: Math.round(between(y, area.y, area.y + area.height - height)), width, height, maximized };
}

/** Read before the window opens, so it does not have to move afterwards. */
export function readPlace(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null; // The first time, or a file cut short.
  }
}

export function rememberPlace(window, file) {
  let timer = null;
  const place = () => JSON.stringify({ ...window.getNormalBounds(), maximized: window.isMaximized() });
  const failed = (error) => console.warn(`Could not remember the window’s place: ${error.message}`);
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      // Minimised or full screen is not how it should open next time.
      if (!window.isDestroyed() && !window.isMinimized() && !window.isFullScreen()) writeFile(file, place()).catch(failed);
    }, SAVE_AFTER_MS);
  };
  for (const change of ['resize', 'move', 'maximize', 'unmaximize']) window.on(change, soon);
  window.on('close', () => {
    clearTimeout(timer);
    if (window.isMinimized() || window.isFullScreen()) return;
    try {
      writeFileSync(file, place());
    } catch (error) {
      failed(error);
    }
  });
}
