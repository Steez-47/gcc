// Dialogs that cover the app but never the title bar. A native modal dialog
// would also disable the window buttons, so these are opened as ordinary
// dialogs and everything underneath is switched off instead.

const UNDERNEATH = ['#head', '#rail', '#main', '#cart', '#welcome'];

const stack = [];

const scrim = document.querySelector('#scrim');
const top = () => stack.at(-1)?.dialog;

function sync() {
  let restore;
  for (let i = stack.length - 1; i >= 0; i--) {
    const { dialog, opener } = stack[i];
    if (dialog.open) continue;
    // If the panel underneath closed first, pass its return target up.
    if (stack[i + 1]) stack[i + 1].opener = opener;
    else restore = opener;
    stack.splice(i, 1);
  }
  const covered = stack.length > 0;
  scrim.hidden = !covered;
  const welcoming = !document.querySelector('#welcome').hidden;
  for (const selector of UNDERNEATH) document.querySelector(selector).inert = covered || (welcoming && selector !== '#welcome');
  for (const { dialog } of stack) dialog.inert = dialog !== top();
  if (restore?.isConnected) restore.focus({ preventScroll: true });
  else if (restore && covered) top().querySelector('.close')?.focus({ preventScroll: true });
}

/** For when the welcome screen comes or goes, which no dialog event reports. */
export const syncInert = () => sync();

export function openDialog(dialog) {
  if (dialog.open) return;
  // A close event can arrive after another dialog has already been opened.
  if (stack.some((entry) => !entry.dialog.open)) sync();
  dialog.inert = false;
  stack.push({ dialog, opener: document.activeElement });
  for (const selector of UNDERNEATH) document.querySelector(selector).inert = true;
  dialog.show();
  sync();
}

for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('close', () => {
    if (dialog.open) return; // already reopened
    // Each view builds its contents on open. Release photos, store records
    // and the handlers behind long comparison and shopping lists on close.
    dialog.replaceChildren();
    sync();
  });
}
scrim.addEventListener('click', () => top()?.close());
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !top()) return;
  event.preventDefault();
  top().close();
});
