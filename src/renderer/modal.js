// Dialogs that cover the app but never the title bar. A native modal dialog
// would also disable the window buttons, so these are opened as ordinary
// dialogs and everything underneath is switched off instead.

const UNDERNEATH = ['#head', '#rail', '#main', '#cart', '#welcome'];

const stack = [];
let returnTo = null;

const scrim = document.querySelector('#scrim');
const top = () => stack.at(-1);

function sync() {
  for (let index = stack.length - 1; index >= 0; index--) if (!stack[index].open) stack.splice(index, 1);
  const covered = stack.length > 0;
  scrim.hidden = !covered;
  const welcoming = !document.querySelector('#welcome').hidden;
  for (const selector of UNDERNEATH) document.querySelector(selector).inert = covered || (welcoming && selector !== '#welcome');
  for (const dialog of stack) dialog.inert = dialog !== top();
  if (!covered && returnTo) {
    if (returnTo.isConnected) returnTo.focus({ preventScroll: true });
    returnTo = null;
  }
}

/** For when the welcome screen comes or goes, which no dialog event reports. */
export const syncInert = () => sync();

export function openDialog(dialog) {
  if (dialog.open) return;
  if (!stack.length) returnTo = document.activeElement;
  dialog.inert = false;
  stack.push(dialog);
  for (const selector of UNDERNEATH) document.querySelector(selector).inert = true;
  dialog.show();
  sync();
}

for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('close', sync);
scrim.addEventListener('click', () => top()?.close());
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !top()) return;
  event.preventDefault();
  top().close();
});
