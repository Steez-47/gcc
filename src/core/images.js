// Product photos come at 400 pixels square, but most of the app shows them far
// smaller. A decoded picture takes width × height × 4 bytes of memory, so a
// 200-pixel photo costs a quarter of a 400-pixel one, and about a third of the
// download. Both stores can resize on request, and only to certain sizes:
// New World's picture server answers any other size with a blank placeholder.

const SIZES = { newworld: [100, 200, 400], woolworths: [200, 400] };

/**
 * The same photo at the smallest size that still looks sharp when shown `shownAt`
 * CSS pixels wide on a screen with `ratio` device pixels to the CSS pixel.
 * Addresses it does not recognise come back unchanged.
 */
export function photoFor(url, shownAt, ratio = 1) {
  if (typeof url !== 'string') return url;
  const sizes = url.includes('fsimg.co.nz') ? SIZES.newworld : url.includes('woolworths') ? SIZES.woolworths : null;
  if (!sizes) return url;
  const wanted = shownAt * Math.min(Math.max(ratio, 1), 2);
  const size = sizes.find((candidate) => candidate >= wanted) ?? 400;
  if (size >= 400) return url;
  return url.replace(/(\/image\/)400x400(\/)/, `$1${size}x${size}$2`).replace(/([?&]w=)400(&h=)400\b/, `$1${size}$2${size}`);
}
