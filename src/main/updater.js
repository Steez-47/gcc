// Looks for a new release shortly after start and every few hours. Where the app
// can replace itself, the update downloads in the background and is installed on
// quit, or at once if asked.

import { app, net, shell } from 'electron';
import electronUpdater from 'electron-updater';
import { newerRelease, RELEASES_PAGE, updateMode } from '../core/updates.js';

const FIRST_CHECK = 10_000;
const EVERY = 4 * 60 * 60 * 1000;

/**
 * `onChange` receives null, or { kind: 'ready' | 'available', version }:
 * 'ready' is downloaded and waiting, 'available' has to be fetched by hand.
 */
export function createUpdater({ onChange, beforeRestart }) {
  const mode = updateMode({ isPackaged: app.isPackaged, platform: process.platform, env: process.env, execPath: process.execPath });
  let state = null;
  let timer = null;

  function found(kind, version) {
    clearInterval(timer);
    state = { kind, version };
    onChange(state);
  }

  // Only touched when it will be used: reading it sets the library up.
  const autoUpdater = mode === 'install' ? electronUpdater.autoUpdater : null;

  async function check() {
    try {
      if (autoUpdater) {
        await (await autoUpdater.checkForUpdates())?.downloadPromise;
      } else {
        const version = await newerRelease(app.getVersion(), (url, options) => net.fetch(url, options));
        if (version) found('available', version);
      }
    } catch (error) {
      // Offline, or GitHub is unavailable. The next check will try again.
      console.warn(`Update check failed: ${error.message}`);
    }
  }

  return {
    state: () => state,
    start() {
      if (mode === 'off') return;
      autoUpdater?.on('update-downloaded', ({ version }) => found('ready', version));
      // Failures also reject the calls above; unheard, this event would throw.
      autoUpdater?.on('error', () => {});
      setTimeout(check, FIRST_CHECK);
      timer = setInterval(check, EVERY);
    },
    /** Restarts into a downloaded update, or opens the download page. */
    async apply() {
      if (state?.kind === 'available') return shell.openExternal(RELEASES_PAGE);
      if (state?.kind !== 'ready') throw new Error('No update is ready yet');
      await beforeRestart();
      // The new copy starts while this one is still closing, and would quit at
      // once if this one still held the lock.
      app.releaseSingleInstanceLock();
      let failure = null;
      const failed = (error) => (failure = error);
      autoUpdater.once('error', failed);
      autoUpdater.quitAndInstall(true, true);
      autoUpdater.off('error', failed);
      if (failure) {
        app.requestSingleInstanceLock();
        throw new Error(`The update could not be installed: ${failure.message}`);
      }
    },
  };
}
