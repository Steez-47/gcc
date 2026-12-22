// Help: the keyboard shortcuts, what is new in this version, and where to ask.

import { closeButton } from './dialogs.js';
import { openDialog } from './modal.js';
import { $, call, el, toast } from './ui.js';

// Each is what it does, then the ways to do it. A way is one or more keys together.
export const SHORTCUTS = [
  ['Search the store', [['Ctrl', 'K'], ['/']]],
  ['Find in your trolley', [['Ctrl', 'F']]],
  ['Undo what was just removed', [['Ctrl', 'Z']]],
  ['Go back', [['Alt', '←']]],
  ['Go forward', [['Alt', '→']]],
  ['Fold or open the aisles', [['[']]],
  ['Fold or open the trolley', [[']']]],
  ['Make everything bigger or smaller', [['Ctrl', '+'], ['Ctrl', '−']]],
  ['Back to normal size', [['Ctrl', '0']]],
  ['Close a panel', [['Esc']]],
  ['Open this list', [['?'], ['F1']]],
];

const openLink = (name) => call('openLink', name).catch((error) => toast(error.message));

const keys = (ways) => ways.map((way, index) => [index > 0 && ' or ', way.map((key, at) => [at > 0 && ' + ', el('kbd', {}, key)])]);

/** What changed in this version, from the same notes as its release page. */
export async function openNews() {
  const dialog = $('#news');
  const body = el('div', { class: 'db' }, el('p', { class: 'note' }, 'Loading…'));
  const title = el('b', {}, 'What’s new');
  dialog.replaceChildren(el('div', { class: 'dh' }, title, closeButton(dialog)), body);
  openDialog(dialog);
  try {
    const { version, sections } = await call('whatsNew');
    title.textContent = `What’s new in GCC ${version}`;
    body.replaceChildren(
      ...(sections.length
        ? sections.map((section) =>
            el('section', {}, section.title && el('h3', {}, section.title), el('ul', { class: 'newsList' }, section.items.map((item) => el('li', {}, item.map(({ text, bold }) => (bold ? el('b', {}, text) : text)))))),
          )
        : [el('p', { class: 'note' }, 'There are no notes for this version.')]),
      el('p', {}, el('button', { class: 'link', onclick: () => openLink('releases') }, 'Every release, on GitHub ↗')),
    );
  } catch (error) {
    body.replaceChildren(el('p', { class: 'warn' }, error.message));
  }
}

/** The Help tab in Settings. */
export const helpPanel = () => [
  el('h3', {}, 'Keyboard shortcuts'),
  el('ul', { class: 'shortcuts' }, SHORTCUTS.map(([what, ways]) => el('li', {}, el('span', {}, what), el('span', { class: 'keys' }, keys(ways))))),
  el('p', { class: 'note' }, 'To set an amount, select the number between − and + and type it. Hold either button to keep going. Right-click for copy and paste.'),
  el('h3', {}, 'About GCC'),
  el('div', { class: 'setting' }, el('span', {}, 'What’s new', el('small', {}, 'What changed in this version')), el('button', { class: 'plain', onclick: openNews }, 'Read')),
  el('div', { class: 'setting' }, el('span', {}, 'Something wrong, or missing?', el('small', {}, 'Report a problem or suggest something on GitHub. Your trolley and accounts are not sent.')), el('button', { class: 'plain', onclick: () => openLink('issues') }, 'Get help ↗')),
];

const SEEN = 'version';

/**
 * After an update, says so once with a way to read what changed. Someone opening
 * GCC for the first time has nothing to compare with, and nightly builds change
 * too often to mention.
 */
export async function announceUpdate({ firstRun = false } = {}) {
  const version = await call('appVersion');
  let before;
  try {
    before = localStorage.getItem(SEEN);
    localStorage.setItem(SEEN, version);
  } catch {
    return; // It would be said again every time.
  }
  if (firstRun || before === version || version.includes('-')) return;
  toast(`GCC has been updated to ${version}.`, { label: 'See what’s new', run: openNews }, 15000);
}
