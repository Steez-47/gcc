// Prints what the page has laid out for paper, or saves it as a PDF.

import { app, dialog } from 'electron';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

/** A name every system accepts for a file. */
export const fileName = (title) => String(title).replace(/[^\p{L}\p{N}' ()-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Shopping list';

/** Resolves once the system's own print window is done with, printed or not. */
export const printPage = (window) =>
  new Promise((resolve, reject) => {
    window.webContents.print({ pageSize: 'A4' }, (printed, reason) => {
      if (printed || /cancel/i.test(reason)) return resolve(null);
      console.warn(`Could not print: ${reason}`);
      reject(new Error(`${/printers/i.test(reason) ? 'No printer was found' : 'That could not be printed'}. You can save the list as a PDF instead.`));
    });
  });

/** Resolves to what to tell the shopper, or null if they changed their mind. */
export async function savePdf(window, title) {
  const { filePath, canceled } = await dialog.showSaveDialog(window, {
    defaultPath: path.join(app.getPath('documents'), `${fileName(title)}.pdf`),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (canceled || !filePath) return null;
  await writeFile(filePath, await window.webContents.printToPDF({ pageSize: 'A4', preferCSSPageSize: true }));
  return `Saved to ${filePath}`;
}
