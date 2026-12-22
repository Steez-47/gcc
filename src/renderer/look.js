// The look of the app: Classic (styles.css alone) or Glass (glass.css on top).
// Glass is a second stylesheet that only overrides. It stays switched off
// (media="not all") until chosen, so Classic never applies a rule of it.

export const LOOKS = [
  ['classic', 'Classic'],
  ['glass', 'Glass'],
];

/** How much room each product gets. Compact fits about twice as many on a laptop's screen. */
export const DENSITIES = [
  ['standard', 'Standard'],
  ['compact', 'Compact'],
];

export const getDensity = () => (document.documentElement.dataset.density === 'compact' ? 'compact' : 'standard');

export function setDensity(density) {
  const next = density === 'compact' ? 'compact' : 'standard';
  if (next === getDensity()) return;
  try {
    if (next === 'compact') localStorage.setItem('density', 'compact');
    else localStorage.removeItem('density');
  } catch {
    // Not remembered, but still applied for this session.
  }
  if (next === 'compact') document.documentElement.dataset.density = 'compact';
  else delete document.documentElement.dataset.density;
  window.dispatchEvent(new Event('lookchange'));
}

export function getLook() {
  return document.documentElement.dataset.look === 'glass' ? 'glass' : 'classic';
}

export function setLook(look) {
  const next = look === 'glass' ? 'glass' : 'classic';
  if (next === getLook()) return;
  try {
    if (next === 'glass') localStorage.setItem('look', 'glass');
    else localStorage.removeItem('look');
  } catch {
    // Not remembered, but still applied for this session.
  }
  const sheet = document.getElementById('glass');
  if (next === 'glass') {
    document.documentElement.dataset.look = 'glass';
    if (sheet) sheet.media = 'all';
  } else {
    delete document.documentElement.dataset.look;
    if (sheet) sheet.media = 'not all';
  }
  // Column counts, panel widths and the arrows on each row depend on the look.
  window.dispatchEvent(new Event('lookchange'));
}
