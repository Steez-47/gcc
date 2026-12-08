// How this copy of GCC can be updated from its GitHub releases. Plain Node, so it
// can be tested without Electron.

const REPO = 'Steez-47/gcc';
export const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;

/**
 * 'install': the Windows installer and the AppImage can replace themselves.
 * 'notify': the portable exe and the tar.gz cannot, so they only say so.
 * 'off': running from source.
 */
export function updateMode({ isPackaged, platform, env, execPath }) {
  if (!isPackaged) return 'off';
  if (platform === 'win32') return env.PORTABLE_EXECUTABLE_FILE ? 'notify' : 'install';
  if (platform !== 'linux') return 'off';
  // APPIMAGE is inherited by child processes, so on its own it may name some
  // other app's file, which an update would then overwrite.
  const own = env.APPIMAGE && env.APPDIR && execPath.startsWith(`${env.APPDIR}/`);
  return own ? 'install' : 'notify';
}

const parts = (version) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);

/** Whether `candidate` is a later release than `current`. Pre-releases never are. */
export function isNewer(candidate, current) {
  const next = parts(candidate);
  const now = parts(current);
  if (!next || !now) return false;
  const first = next.findIndex((number, index) => number !== now[index]);
  return first >= 0 && next[first] > now[first];
}

/** The version of the latest release, if it is newer than this one. */
export async function newerRelease(current, fetchImpl) {
  const response = await fetchImpl(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const { tag_name: tag } = await response.json();
  return isNewer(tag, current) ? tag.replace(/^v/, '') : null;
}
