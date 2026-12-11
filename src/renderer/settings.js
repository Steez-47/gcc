// Settings: stores, membership cards, side panels, data export, updates and
// Nightly, with the assistant on a tab of its own.

import { CARDS, hasCard } from '../core/cards.js';
import { SHOP_NAMES } from '../core/shops.js';
import { storeChosen } from '../core/storechoice.js';
import { closeButton } from './dialogs.js';
import { LOOKS, getLook, setLook } from './look.js';
import { openDialog } from './modal.js';
import { $, NAMES, RETAILERS, call, el, toast } from './ui.js';

export function createSettings({ state, storeLabel, loadStores, chooseStore, changeCard, changeClearance, toggleFold, openData, assistantPanel }) {
  const dialog = $('#settings');

  // The update row outlives the dialog, so a check still running when it is
  // closed shows its result the next time.
  const version = el('span', {});
  const status = el('small', { role: 'status' });
  const news = el('div', { class: 'updateNews' });
  const checkButton = el('button', { class: 'solid', onclick: check }, 'Check for updates');
  let running = ''; // the version of this copy

  function showUpdate(update) {
    if (!update) return;
    // Turning Nightly off never goes back a version.
    const waiting = !state.settings.nightly && running.includes('-nightly.');
    if (update.kind === 'current') status.textContent = waiting ? 'You stay on this nightly build until a newer release is out.' : 'You have the latest version.';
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

  const nightlyRow = () =>
    el(
      'label',
      { class: 'setting' },
      el('span', {}, 'Try new versions early (Nightly)', el('small', {}, 'Get changes before they are released. They may be broken.')),
      el('input', {
        type: 'checkbox',
        role: 'switch',
        checked: Boolean(state.settings.nightly),
        disabled: checkButton.disabled,
        onchange: async (event) => {
          const toggle = event.target;
          toggle.disabled = true;
          try {
            state.settings = await call('setNightly', toggle.checked);
            await check();
          } catch (error) {
            toggle.checked = Boolean(state.settings.nightly);
            toast(error.message);
          }
          toggle.disabled = false;
        },
      }),
    );

  function storeRow(retailer) {
    const where = el('small', {});
    const fill = () => (where.textContent = storeChosen(state.settings, retailer) ? storeLabel(retailer) || 'Choose store' : 'Not chosen yet, so prices are for a default area');
    if (state.stores[retailer].length) fill();
    else loadStores(retailer).then(fill);
    return el(
      'div',
      { class: 'setting' },
      el('span', {}, NAMES[retailer], where),
      el('button', { class: 'plain', 'aria-label': `Change ${NAMES[retailer]} store`, onclick: () => chooseStore(retailer, fill) }, 'Change'),
    );
  }

  const cardNote = (retailer, on) =>
    on
      ? `Showing ${CARDS[retailer].name} prices and deals${retailer === 'woolworths' ? ', Boosts and your Rewards balance' : ''}.`
      : 'Showing only the prices anyone pays. Deals that need the card are left out.';

  /** Whether the shopper has this store's card. Off hides every price that needs one. */
  function cardRow(retailer) {
    const note = el('small', {}, cardNote(retailer, hasCard(state.settings, retailer)));
    const toggle = el('input', {
      type: 'checkbox',
      role: 'switch',
      'aria-label': `I have ${CARDS[retailer].name}`,
      checked: hasCard(state.settings, retailer),
      onchange: async () => {
        toggle.disabled = true;
        try {
          await changeCard(retailer, toggle.checked);
        } catch (error) {
          toast(error.message);
        }
        toggle.checked = hasCard(state.settings, retailer);
        note.textContent = cardNote(retailer, toggle.checked);
        toggle.disabled = false;
      },
    });
    return el('label', { class: 'setting' }, el('span', {}, `${NAMES[retailer]}: ${CARDS[retailer].name}`, note), toggle);
  }

  const clearanceRow = () =>
    el(
      'label',
      { class: 'setting' },
      el(
        'span',
        {},
        'Clearance tab',
        el('small', {}, `Shop ${Object.values(SHOP_NAMES).join(' and ')} as one, with specials, aisles and a trolley kept on this computer. It may break.`),
      ),
      el('input', {
        type: 'checkbox',
        role: 'switch',
        'aria-label': 'Clearance tab',
        checked: Boolean(state.settings.clearance),
        onchange: async (event) => {
          const toggle = event.target;
          toggle.disabled = true;
          try {
            await changeClearance(toggle.checked);
          } catch (error) {
            toast(error.message);
          }
          toggle.checked = Boolean(state.settings.clearance);
          toggle.disabled = false;
        },
      }),
    );

  const panelRow = (key, label, note, shortcut) =>
    el(
      'label',
      { class: 'setting' },
      el('span', {}, label, el('small', {}, note)),
      shortcut && el('kbd', { 'aria-hidden': 'true', title: `Press ${shortcut}` }, shortcut),
      el('input', { type: 'checkbox', role: 'switch', checked: !state[key], onchange: () => toggleFold(key) }),
    );

  /** Classic or Glass. Applies at once and is remembered on this computer. */
  function lookRow() {
    const buttons = LOOKS.map(([key, label]) => el('button', { type: 'button', onclick: () => choose(key) }, label));
    const mark = () => LOOKS.forEach(([key], index) => buttons[index].setAttribute('aria-pressed', String(key === getLook())));
    function choose(key) {
      setLook(key);
      mark();
    }
    mark();
    return el(
      'div',
      { class: 'setting' },
      el('span', {}, 'Look', el('small', {}, 'Classic is the black frame. Glass is soft and light, and just as easy on an old laptop.')),
      el('div', { class: 'units lookPick', role: 'group', 'aria-label': 'Look' }, buttons),
    );
  }

  const TABS = [
    ['general', 'General'],
    ['assistant', 'Ask GCC'],
  ];

  /** The tab buttons and their pages, with `first` showing. */
  function tabbed(pages, first) {
    const buttons = TABS.map(([key, label]) =>
      el('button', { role: 'tab', id: `tab-${key}`, 'aria-controls': `page-${key}`, onclick: () => choose(key) }, label),
    );
    const sheets = TABS.map(([key]) => el('div', { role: 'tabpanel', id: `page-${key}`, 'aria-labelledby': `tab-${key}` }, pages[key]));
    const body = el('div', { class: 'db' }, sheets);
    function choose(chosen) {
      TABS.forEach(([key], index) => {
        buttons[index].setAttribute('aria-selected', key === chosen);
        buttons[index].tabIndex = key === chosen ? 0 : -1;
        sheets[index].hidden = key !== chosen;
      });
      body.scrollTop = 0;
    }
    const list = el('div', { class: 'tabs', role: 'tablist' }, buttons);
    list.addEventListener('keydown', (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!step) return;
      const next = (buttons.indexOf(event.target) + step + buttons.length) % buttons.length;
      choose(TABS[next][0]);
      buttons[next].focus();
    });
    choose(first);
    return [list, body];
  }

  /** `tab` is 'assistant' to open there; a click event, or nothing, opens General. */
  return (tab) => {
    const general = [
      el('h3', {}, 'Your stores'),
      RETAILERS.map(storeRow),
      el('h3', {}, 'Membership cards'),
      el('p', { class: 'note' }, 'Some prices only apply with a store’s card. Switch a card off if you do not have one, and GCC shows what anyone pays.'),
      RETAILERS.map(cardRow),
      el('h3', {}, 'Experimental'),
      clearanceRow(),
      el('h3', {}, 'Layout'),
      lookRow(),
      panelRow('foldLeft', 'Aisle names', 'The list of aisles beside the shelves', '['),
      panelRow('foldRight', 'Full trolley', 'Items and total, instead of a thin strip', ']'),
      el('h3', {}, 'Your data'),
      el('div', { class: 'setting' }, el('span', {}, 'Data & export', el('small', {}, 'Save a store’s product list as CSV or JSON')), el('button', { class: 'plain', onclick: openData }, 'Open')),
      el('h3', {}, 'Updates'),
      el('div', { class: 'setting' }, el('span', {}, version, status), checkButton),
      news,
      nightlyRow(),
    ];
    dialog.replaceChildren(
      el('div', { class: 'dh' }, el('b', {}, 'Settings'), closeButton(dialog)),
      ...tabbed({ general, assistant: assistantPanel() }, tab === 'assistant' ? 'assistant' : 'general'),
    );
    openDialog(dialog);
    call('appVersion').then(
      (number) => {
        running = number;
        version.textContent = `GCC ${number}`;
        // An update found earlier is offered without checking again.
        if (!checkButton.disabled) call('updateState').then(showUpdate, () => {});
      },
      () => {},
    );
  };
}
