// Electron's own menu makes everything bigger on Ctrl and +, which on most
// keyboards also needs Shift. Browsers take the same key without it, and the
// one on the number pad.
export const isZoomIn = ({ type, control, alt, shift, meta, key, code }) =>
  type === 'keyDown' && control && !alt && !meta && !shift && (key === '=' || code === 'NumpadAdd');
