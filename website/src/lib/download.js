// Which release file suits a visitor. Plain functions, tested from ../../test/.

export const RELEASES_PAGE = 'https://github.com/Steez-47/gcc/releases/latest';
export const LATEST_API = 'https://api.github.com/repos/Steez-47/gcc/releases/latest';

export const FILES = {
  'windows-setup': { os: 'windows', label: 'Windows installer', suffix: '-windows-setup.exe' },
  'windows-portable': { os: 'windows', label: 'Windows portable', suffix: '-windows-portable.exe' },
  'linux-appimage': { os: 'linux', label: 'Linux AppImage', suffix: '-linux-x86_64.AppImage' },
  'linux-tar': { os: 'linux', label: 'Linux tar.gz', suffix: '-linux-x64.tar.gz' },
};

/** 'windows', 'linux', or null for a system GCC has no build for. */
export function detectOs(userAgent) {
  // Android and ChromeOS mention Linux, but cannot run the Linux builds.
  if (/Android|CrOS|iPhone|iPad|iPod|Mac OS|Macintosh/i.test(userAgent)) return null;
  if (/Windows/i.test(userAgent)) return 'windows';
  if (/Linux/i.test(userAgent)) return 'linux';
  return null;
}

/** The file to offer first on each system. */
export const preferred = (os) => ({ windows: 'windows-setup', linux: 'linux-appimage' })[os] ?? null;

export function findAsset(assets, key) {
  return assets.find((asset) => asset.name.endsWith(FILES[key].suffix)) ?? null;
}
