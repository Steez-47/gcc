// Settings: store locations, side panels, data export and updates.

import { closeButton } from './dialogs.js';
import { openDialog } from './modal.js';
import { $, NAMES, RETAILERS, call, el, toast } from './ui.js';

export function createSettings({ state, storeLabel, loadStores, chooseStore, toggleFold, openData }) {
  const dialog = $('#settings');

  // The update row outlives the dialog, so a check still running when it is
  // closed shows its result the next time.
  const version = el('span', {});
  const status = el('small', { role: 'status' });
  const news = el('div', { class: 'updateNews' });
  const checkButton = el('button', { class: 'solid', onclick: check }, 'Check for updates');

  function showUpdate(update) {
    if (!update) return;
    if (update.kind === 'current') status.textContent = 'You have the latest version.';
    else if (update.kind === 'off') status.textContent = 'Updates are off when GCC runs from source.';
    else status.textContent = '';
    if (update.kind !== 'ready' && update.kind !== 'available') return news.replaceChildren();
    const ready = update.kind === 'ready';
    news.replaceChildren(
      el('b', {}, ready ? `Restart to update to GCC ${update.version}?` : `GCC ${update.version} is available`),
      el('p', { class: 'note' }, ready ? 'GCC will close and open again. If you choose Later, the update installs when you quit.' : 'This copy cannot update itself. Download the new version from GitHub.'),
      el(
        'div',
        { class: 'row' },
        el('button', { class: 'solid', onclick: () => call('applyUpdate').catch((error) => toast(error.message)) }, ready ? 'Restart now' : 'Open download page'),
        el('button', { class: 'plain', onclick: () => news.replaceChildren() }, 'Later'),
      ),
    );
    news.scrollIntoView({ block: 'nearest' });
  }

  async function check() {
    checkButton.disabled = true;
    status.textContent = 'Checking… A new version is downloaded first, which can take a minute.';
    news.replaceChildren();
    try {
      showUpdate(await call('checkForUpdate'));
    } catch (error) {
      status.textContent = error.message;
    }
    checkButton.disabled = false;
  }

  function storeRow(retailer) {
    const where = el('small', {});
    const fill = () => (where.textContent = storeLabel(retailer) || 'Choose store');
    if (state.stores[retailer].length) fill();
    else loadStores(retailer).then(fill);
    return el(
      'div',
      { class: 'setting' },
      el('span', {}, NAMES[retailer], where),
      el('button', { class: 'plain', 'aria-label': `Change ${NAMES[retailer]} store`, onclick: () => chooseStore(retailer, fill) }, 'Change'),
    );
  }

  const panelRow = (key, label) =>
    el(
      'label',
      { class: 'setting' },
      el('span', {}, label),
      el('input', { type: 'checkbox', role: 'switch', checked: !state[key], onchange: () => toggleFold(key) }),
    );

  return () => {
    dialog.replaceChildren(
      el('div', { class: 'dh' }, el('b', {}, 'Settings'), closeButton(dialog)),
      el(
        'div',
        { class: 'db' },
        el('h3', {}, 'Your stores'),
        RETAILERS.map(storeRow),
        el('h3', {}, 'Side panels'),
        panelRow('foldLeft', 'Show aisle names'),
        panelRow('foldRight', 'Show full trolley'),
        el('h3', {}, 'Your data'),
        el('div', { class: 'setting' }, el('span', {}, 'Data & export', el('small', {}, 'Save a store’s product list as CSV or JSON')), el('button', { class: 'plain', onclick: openData }, 'Open')),
        el('h3', {}, 'Updates'),
        el('div', { class: 'setting' }, el('span', {}, version, status), checkButton),
        news,
      ),
    );
    openDialog(dialog);
    call('appVersion').then((number) => (version.textContent = `GCC ${number}`), () => {});
    // An update found earlier is offered without checking again.
    if (!checkButton.disabled) call('updateState').then(showUpdate, () => {});
  };
}
