// Fixed-row chunking for long product lists (#shelves).
// Grouping rows into `.shelfChunk` grid containers lets `content-visibility: auto`
// skip off-screen layout and paint per chunk rather than tracking hundreds of
// individual grid items, while keeping every `.item` in DOM order.

/**
 * Organises shelf item nodes into fixed-row `.shelfChunk` grid containers.
 * Appending only touches the tail chunk; changing the column count reflows
 * existing item nodes across chunks without recreating them.
 */
export function createShelfChunks({ container, chunkRows = 2 }) {
  let columns = 3;
  let itemCount = 0;
  let hasGhosts = false;

  const perChunk = () => columns * chunkRows;

  function updateChunkHeight(chunk) {
    const rows = Math.ceil(chunk.children.length / columns);
    chunk.style.setProperty('--chunk-rows', rows);
  }

  function makeChunk(nodes) {
    const chunk = document.createElement('div');
    chunk.className = 'shelfChunk';
    if (nodes.length) chunk.append(...nodes);
    updateChunkHeight(chunk);
    return chunk;
  }

  function clear() {
    itemCount = 0;
    hasGhosts = false;
    container.replaceChildren();
  }

  function showGhosts(count, makeGhost) {
    itemCount = 0;
    hasGhosts = true;
    const ghosts = [];
    for (let i = 0; i < count; i++) ghosts.push(makeGhost());
    container.replaceChildren(makeChunk(ghosts));
  }

  function chunksFor(nodes, offset = 0) {
    const size = perChunk();
    const chunks = [];
    for (let i = offset; i < nodes.length; i += size) {
      chunks.push(makeChunk(nodes.slice(i, i + size)));
    }
    return chunks;
  }

  function replace(nodes) {
    hasGhosts = false;
    itemCount = nodes.length;
    container.replaceChildren(...chunksFor(nodes));
  }

  function append(nodes) {
    if (!nodes.length) return;
    if (hasGhosts) {
      replace(nodes);
      return;
    }
    const size = perChunk();
    let offset = 0;
    const last = container.lastChild;
    if (last && last.children.length < size) {
      const room = size - last.children.length;
      const take = nodes.slice(0, room);
      last.append(...take);
      updateChunkHeight(last);
      offset = take.length;
    }
    if (offset < nodes.length) container.append(...chunksFor(nodes, offset));
    itemCount += nodes.length;
  }

  function setColumns(nextColumns) {
    const next = Math.max(1, Number(nextColumns) || 1);
    if (next === columns) return false;
    columns = next;
    if (hasGhosts) {
      const chunk = container.firstChild;
      if (chunk) updateChunkHeight(chunk);
      return true;
    }
    if (!itemCount) return true;
    // Reparenting the existing buttons drops keyboard focus in Chromium.
    const focused = document.activeElement;
    const restoreFocus = container.contains(focused);
    const items = [];
    for (const chunk of container.children) {
      for (const child of chunk.children) items.push(child);
    }
    replace(items);
    if (restoreFocus) focused.focus({ preventScroll: true });
    return true;
  }

  return {
    clear,
    showGhosts,
    replace,
    append,
    setColumns,
    count: () => itemCount,
  };
}
