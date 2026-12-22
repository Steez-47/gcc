// The right-click menu. Electron has none of its own, so without this there is
// no copy or paste for anyone who reaches for the mouse.

/**
 * What a right-click offers at that spot; empty when there is nothing to do.
 * `page` is given for a store's own pages, which have no buttons around them:
 * its `back` is null when there is nowhere to go back to.
 */
export function menuFor({ isEditable, selectionText = '', editFlags = {} }, page) {
  const item = (label, role, enabled = true) => ({ label, role, enabled });
  const groups = [];
  if (isEditable) {
    groups.push(
      [item('Undo', 'undo', Boolean(editFlags.canUndo)), item('Redo', 'redo', Boolean(editFlags.canRedo))],
      [item('Cut', 'cut', Boolean(editFlags.canCut)), item('Copy', 'copy', Boolean(editFlags.canCopy)), item('Paste', 'paste', Boolean(editFlags.canPaste))],
      [item('Select all', 'selectAll', Boolean(editFlags.canSelectAll))],
    );
  } else if (selectionText.trim()) {
    groups.push([item('Copy', 'copy', editFlags.canCopy !== false)]);
  }
  if (page) groups.push([{ label: 'Back', enabled: Boolean(page.back), click: () => page.back?.() }, { label: 'Reload', click: () => page.reload() }]);
  return groups.flatMap((group, index) => (index ? [{ type: 'separator' }, ...group] : group));
}

/** `Menu` is Electron's. `isPage` is for windows showing a store's own site. */
export function addContextMenu(window, Menu, { isPage = false } = {}) {
  const contents = window.webContents;
  contents.on('context-menu', (_event, params) => {
    const history = contents.navigationHistory;
    const page = isPage && { back: history.canGoBack() ? () => history.goBack() : null, reload: () => contents.reload() };
    const items = menuFor(params, page || undefined);
    if (items.length) Menu.buildFromTemplate(items).popup({ window });
  });
}
