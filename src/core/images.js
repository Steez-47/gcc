// Product photos come at 400 pixels square, but most of the app shows them far
// smaller. A decoded picture takes width × height × 4 bytes of memory, so a
// 200-pixel photo costs a quarter of a 400-pixel one, and about a third of the
// download. The shops' picture servers can resize on request, some only to certain sizes:
// New World's picture server answers any other size with a blank placeholder.

const SIZES = { newworld: [100, 200, 400], woolworths: [200, 400], crackerjack: [200, 400], reducedtoclear: [100, 200, 400] };
const HOSTS = [
  ['fsimg.co.nz', 'newworld'],
  ['woolworths', 'woolworths'],
  ['crackerjack.co.nz/content/', 'crackerjack'],
  ['cdn.shopify.com/', 'reducedtoclear'],
];

/**
 * The same photo at the smallest size that still looks sharp when shown `shownAt`
 * CSS pixels wide on a screen with `ratio` device pixels to the CSS pixel.
 * Addresses it does not recognise come back unchanged.
 */
export function photoFor(url, shownAt, ratio = 1) {
  if (typeof url !== 'string') return url;
  const sizes = SIZES[HOSTS.find(([host]) => url.includes(host))?.[1]];
  if (!sizes) return url;
  const wanted = shownAt * Math.min(Math.max(ratio, 1), 2);
  const size = sizes.find((candidate) => candidate >= wanted) ?? 400;
  if (size >= 400) return url;
  return url
    .replace(/(\/image\/)400x400(\/)/, `$1${size}x${size}$2`)
    .replace(/([?&](?:w|width)=)400(&(?:h|height)=)400\b/, `$1${size}$2${size}`)
    .replace(/([?&]width=)400$/, `$1${size}`);
}
