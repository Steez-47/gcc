// Minimise, maximise and close. The window has no system frame; the header is
// its title bar and these are its buttons.

import { $, call, el, icon, toast } from './ui.js';

const control = (action) => call('windowControl', action).catch((error) => toast(error.message));

export function createTitleBar() {
  const size = el('button', { type: 'button', onclick: () => control('maximize') });

  function show({ maximized }) {
    const label = maximized ? 'Restore' : 'Maximise';
    size.title = label;
    size.setAttribute('aria-label', label);
    size.replaceChildren(icon(maximized ? 'restore' : 'maximize'));
  }

  $('#winbar').replaceChildren(
    el('button', { type: 'button', title: 'Minimise', 'aria-label': 'Minimise', onclick: () => control('minimize') }, icon('minimize')),
    size,
    el('button', { type: 'button', class: 'shut', title: 'Close', 'aria-label': 'Close window', onclick: () => control('close') }, icon('close')),
  );
  show({ maximized: false });
  window.gcc.onWindowState(show);
  call('windowControl', 'state').then(show, () => {});
}
