// Looks for a new release shortly after start, every few hours, and when asked
// to from Settings. Where the app can replace itself, the update downloads in the
// background and is installed on quit, or at once if asked. With Nightly turned
// on, the early builds published as pre-releases count too.

import { app, net, shell } from 'electron';
import { isNightly, newerRelease, releasePage, updateMode } from '../core/updates.js';

const FIRST_CHECK = 10_000;
const EVERY = 4 * 60 * 60 * 1000;

/**
 * `onChange` receives null, or { kind: 'ready' | 'available', version }:
 * 'ready' is downloaded and waiting, 'available' has to be fetched by hand.
 */
export function createUpdater({ onChange, beforeRestart, nightly = false }) {
  const mode = updateMode({ isPackaged: app.isPackaged, platform: process.platform, env: process.env, execPath: process.execPath });
  let wantsNightly = nightly;
  let state = null;
  let timer = null;

  function found(kind, version) {
    clearInterval(timer);
    state = { kind, version };
    onChange(state);
  }

  // Lazy-loaded only when the app can self-update and a check actually runs:
  // avoids pulling electron-updater (~14MB RSS, ~30ms) into startup.
  let autoUpdater = null;
  let loadingUpdater = null;

  async function getAutoUpdater() {
    if (mode !== 'install') return null;
    if (autoUpdater) return autoUpdater;
    loadingUpdater ??= import('electron-updater').then((mod) => {
      const updater = (mod.default ?? mod).autoUpdater;
      updater.on('update-downloaded', ({ version }) => {
        // Nightly may have been turned off while this was downloading.
        updater.autoInstallOnAppQuit = wantsNightly || !isNightly(version);
        if (updater.autoInstallOnAppQuit) found('ready', version);
      });
      // Failures also reject the calls above; unheard, this event would throw.
      updater.on('error', () => {});
      autoUpdater = updater;
      return updater;
    });
    return loadingUpdater;
  }

  /** One look at GitHub. Resolves once any update it found has been downloaded. */
  async function look() {
    const updater = await getAutoUpdater();
    if (updater) {
      // Left alone, the library decides this from the version that is running.
      updater.allowPrerelease = wantsNightly;
      await (await updater.checkForUpdates())?.downloadPromise;
    } else {
      const version = await newerRelease(app.getVersion(), (url, options) => net.fetch(url, options), { nightly: wantsNightly });
      if (version) found('available', version);
    }
  }

  // Offline, or GitHub is unavailable. The next check will try again.
  const check = () => look().catch((error) => console.warn(`Update check failed: ${error.message}`));

  function schedule() {
    clearInterval(timer);
    timer = setInterval(check, EVERY);
  }

  return {
    state: () => state,
    /**
     * A check the user asked for: unlike the background one, it reports failure.
     * Resolves to the state, or { kind: 'current' } or { kind: 'off' }.
     */
    async checkNow() {
      if (mode === 'off') return { kind: 'off' };
      if (state?.kind !== 'ready') {
        try {
          await look();
        } catch (error) {
          console.warn(`Update check failed: ${error.message}`);
          throw new Error('Could not check for updates. Check your connection and try again.');
        }
      }
      return state ?? { kind: 'current' };
    },
    /** Changes which builds count. Anything already found is looked for afresh. */
    setNightly(on) {
      if (on === wantsNightly) return;
      wantsNightly = on;
      if (mode === 'off') return;
      // A download made for the old choice must not install itself on quit.
      if (autoUpdater) autoUpdater.autoInstallOnAppQuit = false;
      state = null;
      onChange(state);
      schedule();
    },
    start() {
      if (mode === 'off') return;
      setTimeout(check, FIRST_CHECK);
      schedule();
    },
    /** Restarts into a downloaded update, or opens the download page. */
    async apply() {
      if (state?.kind === 'available') return shell.openExternal(releasePage(state.version));
      if (state?.kind !== 'ready') throw new Error('No update is ready yet');
      await beforeRestart();
      const updater = await getAutoUpdater();
      // The new copy starts while this one is still closing, and would quit at
      // once if this one still held the lock.
      app.releaseSingleInstanceLock();
      let failure = null;
      const failed = (error) => (failure = error);
      updater.once('error', failed);
      updater.quitAndInstall(true, true);
      updater.off('error', failed);
      if (failure) {
        app.requestSingleInstanceLock();
        throw new Error(`The update could not be installed: ${failure.message}`);
      }
    },
  };
}
