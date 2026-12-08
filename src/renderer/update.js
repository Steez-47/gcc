// The header button that appears when there is a newer release.

import { $, call, el, icon, toast } from './ui.js';

export function createUpdateButton() {
  function show(update) {
    if (!update) return $('#updateSlot').replaceChildren();
    const ready = update.kind === 'ready';
    const label = ready ? 'Restart to update' : 'Get the update';
    const title = ready ? `GCC ${update.version} is ready. It also installs when you quit.` : `GCC ${update.version} is available to download`;
    $('#updateSlot').replaceChildren(
      el(
        'button',
        { type: 'button', title, 'aria-label': `${label}: ${title}`, onclick: () => call('applyUpdate').catch((error) => toast(error.message)) },
        icon('data'),
        el('span', {}, label),
      ),
    );
  }

  window.gcc.onUpdate(show);
  call('updateState').then(show, () => {});
}
