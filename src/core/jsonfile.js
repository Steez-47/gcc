// One JSON file of saved data: read once, written whole and atomically.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** `mode` limits who may read the file, for the one that holds a sign-in. */
export async function jsonFile(file, { delayMs = 0, mode } = {}) {
  let data = null;
  try {
    data = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`Ignoring unreadable ${path.basename(file)}: ${error.message}`);
  }

  let saving = Promise.resolve();
  let timer = null;
  let pending = null;
  let dirReady = false;

  function write() {
    clearTimeout(timer);
    timer = null;
    const value = pending;
    pending = null;
    if (value === null) return saving;
    saving = saving
      .then(async () => {
        if (!dirReady) {
          await mkdir(path.dirname(file), { recursive: true });
          dirReady = true;
        }
        await writeFile(`${file}.tmp`, JSON.stringify(value), { mode });
        await rename(`${file}.tmp`, file);
      })
      .catch((error) => console.warn(`Could not save ${path.basename(file)}: ${error.message}`));
    return saving;
  }

  return {
    data,
    /** With a delay, many quick changes become one write. */
    save(value) {
      pending = value;
      if (!delayMs) return write();
      timer ??= setTimeout(write, delayMs);
      timer.unref?.();
      return saving;
    },
    flush: write,
  };
}
