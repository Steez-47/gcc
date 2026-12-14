// Fixed-row chunking for long product lists (#shelves).
// Observe a few rows at once rather than tracking hundreds of individual grid
// items, while keeping every product in DOM order.

// A labelled product button stays in each position so Tab and Shift+Tab still
// work across the entire list. Only nearby rows need live prices and controls.
export function watchRows(container, { root, mount, unmount, prune, itemSelector = '.item', lastButton = '.nm', variableHeight = false }) {
  const live = new WeakSet();
  const near = new WeakSet();
  let tracked = new WeakMap();
  function fill(chunk) {
    if (variableHeight) chunk.style.height = '';
    for (const item of chunk.children) {
      if (live.has(item)) continue;
      mount(item);
      live.add(item);
    }
  }

  function release(chunk) {
    if (chunk.contains(document.activeElement)) return false;
    if (variableHeight) {
      // The Home feed alternates single and double rows. Keep the measured
      // height until the controls return so the scrollbar never jumps.
      const height = tracked.get(chunk);
      if (!height) return false;
      chunk.style.height = `${height}px`;
    }
    let changed = false;
    for (const item of chunk.children) {
      if (!live.delete(item)) continue;
      unmount(item);
      changed = true;
    }
    return changed;
  }

  // Release controls while Chromium still lays out the row. With a much
  // larger margin, content-visibility can park the old layout before removal.
  const observer = new IntersectionObserver((entries) => {
    let dropped = false;
    for (const { target, isIntersecting, boundingClientRect, rootBounds } of entries) {
      if (!tracked.has(target) || !container.contains(target)) continue;
      tracked.set(target, boundingClientRect?.height ?? 0);
      if (isIntersecting) {
        near.add(target);
        fill(target);
      } else {
        const wasNear = near.delete(target);
        // A new Home shelf is built once to measure its height. Keep that
        // first set of controls on the way in, then release on either exit.
        if (variableHeight && !wasNear && boundingClientRect?.top > rootBounds?.bottom) continue;
        if (release(target)) dropped = true;
      }
    }
    if (dropped) prune();
  }, { root, rootMargin: '400px 0px' });

  container.addEventListener('focusin', (event) => {
    const item = event.target.closest(itemSelector);
    if (!item || live.has(item) || !tracked.has(item.parentNode)) return;
    // Keyboard focus can jump further than the observer's margin. Enter at
    // the correct end of the product, including backwards from Show more.
    const backwards = event.relatedTarget && (item.compareDocumentPosition(event.relatedTarget) & Node.DOCUMENT_POSITION_FOLLOWING);
    fill(item.parentNode);
    if (backwards) item.querySelector(lastButton)?.focus({ preventScroll: true });
  });
  container.addEventListener('focusout', (event) => {
    const chunk = event.target.closest(itemSelector)?.parentNode;
    // Moving focus into a dialog can happen before the first observer
    // delivery. An unmeasured row must keep the button that opened it.
    if (tracked.get(chunk) == null || near.has(chunk)) return;
    queueMicrotask(() => {
      if (tracked.has(chunk) && !near.has(chunk) && release(chunk)) prune();
    });
  });
  return {
    reset() {
      observer.disconnect();
      tracked = new WeakMap();
    },
    observe(chunk, first) {
      tracked.set(chunk, null);
      // The first screen should never wait a frame for the observer.
      if (first) fill(chunk);
      observer.observe(chunk);
    },
    extend(chunk) {
      if (near.has(chunk) || live.has(chunk.firstChild)) fill(chunk);
    },
  };
}

/**
 * Organises shelf item nodes into fixed-row `.shelfChunk` grid containers.
 * Appending only touches the tail chunk; changing the column count reflows
 * existing item nodes across chunks without recreating them.
 */
export function createShelfChunks({ container, chunkRows = 2, viewport }) {
  let columns = 3;
  let itemCount = 0;
  let hasGhosts = false;
  const watch = viewport && watchRows(container, viewport);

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
    watch?.reset();
    itemCount = 0;
    hasGhosts = false;
    container.replaceChildren();
  }

  function showGhosts(count, makeGhost) {
    watch?.reset();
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
      const chunk = makeChunk(nodes.slice(i, i + size));
      watch?.observe(chunk, itemCount + i < size * 2);
      chunks.push(chunk);
    }
    return chunks;
  }

  function replace(nodes) {
    hasGhosts = false;
    watch?.reset();
    itemCount = 0;
    container.replaceChildren(...chunksFor(nodes));
    itemCount = nodes.length;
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
      watch?.extend(last);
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
