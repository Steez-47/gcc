// What the shops last said, kept on disk so that GCC has something to open onto
// instead of asking for all of it again. Only what is the same for every shopper
// goes in here, never anything read from an account.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const DAY = 86400000;
const REFRESH_AFTER = 10_000; // once the opening page has had its turn at the shop
/** Raise this when a product gains or loses a field, so older files are passed over. */
export const SHAPE = 1;

/** For adapters made without anywhere to keep things: every question goes to the shop. */
export const NOTHING_SEEN = { read: async () => null, save() {}, lasting: (_name, _key, load) => load(), flush: async () => {} };

/** Each `name` is one small file, holding the answer for one `key` (a store, a card, some filters). */
export function createLastSeen(directory, { now = Date.now, refreshAfterMs = REFRESH_AFTER } = {}) {
  let saving = Promise.resolve();

  /** { at, value }, or null if there is nothing for that key. Not held in memory. */
  async function read(name, key = '') {
    try {
      const { shape, key: held, at, value } = JSON.parse(await readFile(path.join(directory, `${name}.json`), 'utf8'));
      // A clock that has been put back would otherwise keep a file fresh for years.
      return shape === SHAPE && held === key && at <= now() && value ? { at, value } : null;
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn(`Ignoring unreadable ${name}: ${error.message}`);
      return null;
    }
  }

  function save(name, key, value) {
    const text = JSON.stringify({ shape: SHAPE, key, at: now(), value });
    const file = path.join(directory, `${name}.json`);
    saving = saving
      .then(async () => {
        await mkdir(directory, { recursive: true });
        await writeFile(`${file}.tmp`, text);
        await rename(`${file}.tmp`, file);
      })
      .catch((error) => console.warn(`Could not save ${name}: ${error.message}`));
  }

  return {
    read,
    save,
    /**
     * For lists that hardly change, such as a chain's stores. The one on disk is
     * used for up to `goodFor`; after a day it is also read again in the
     * background, for next time. `usable` can turn down one that will not do, and
     * `still` says whether what was asked is still the question once it is answered.
     */
    async lasting(name, key, load, { goodFor = 7 * DAY, usable = () => true, still = () => true } = {}) {
      const ask = async () => {
        const value = await load();
        // An empty list is a shop having a bad day, not one worth remembering.
        if (value?.length && still()) save(name, key, value);
        return value;
      };
      const kept = await read(name, key);
      const age = kept && now() - kept.at;
      if (!kept || age >= goodFor || !usable(kept.value)) return ask();
      if (age >= DAY) {
        setTimeout(() => still() && ask().catch((error) => console.warn(`Could not refresh ${name}: ${error.message}`)), refreshAfterMs).unref?.();
      }
      return kept.value;
    },
    flush: () => saving,
  };
}
