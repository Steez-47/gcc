// How this copy of GCC can be updated from its GitHub releases. Plain Node, so it
// can be tested without Electron.

const REPO = 'Steez-47/gcc';
export const releasePage = (version) => `https://github.com/${REPO}/releases/tag/v${version}`;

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

// A release is 1.2.3; a nightly build leading up to one is 1.2.3-nightly.DATE.RUN.
const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-nightly\.(\d+)\.(\d+))?$/;
const parts = (version) => {
  const found = VERSION.exec(version);
  if (!found) return null;
  const [major, minor, patch, date, run] = found.slice(1).map(Number);
  // A release comes after every nightly with the same number.
  return found[4] === undefined ? [major, minor, patch, 1, 0, 0] : [major, minor, patch, 0, date, run];
};

export const isNightly = (version) => VERSION.exec(version)?.[4] !== undefined;

/** Whether `candidate` is later than `current`. Other pre-releases never are. */
export function isNewer(candidate, current) {
  const next = parts(candidate);
  const now = parts(current);
  if (!next || !now) return false;
  const first = next.findIndex((number, index) => number !== now[index]);
  return first >= 0 && next[first] > now[first];
}

/**
 * The version number for tonight's build: ahead of both the version in
 * package.json and the latest release, so it updates a copy of either.
 */
export function nightlyVersion({ version, released, date, run }) {
  const base = released && isNewer(released, version) ? released : version;
  const [major, minor, patch] = parts(base);
  const day = date.toISOString().slice(0, 10).replaceAll('-', '');
  return `${major}.${minor}.${patch + 1}-nightly.${day}.${run}`;
}

/** The latest version this copy should move to, or null if it has it. */
export async function newerRelease(current, fetchImpl, { nightly = false } = {}) {
  // GitHub's "latest" never includes pre-releases, which is what nightlies are.
  const response = await fetchImpl(`https://api.github.com/repos/${REPO}/releases${nightly ? '?per_page=30' : '/latest'}`, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const body = await response.json();
  const tags = (nightly ? body.filter((release) => !release.draft) : [body]).map((release) => release.tag_name);
  const latest = tags.reduce((best, tag) => (isNewer(tag, best) ? tag : best), current);
  return latest === current ? null : latest.replace(/^v/, '');
}
