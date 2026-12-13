// In-memory history for one retailer and location. Keep navigation cheap even
// after many searches. A few recent entries may also carry plain product data,
// never view nodes, pending requests or a second copy of the trolley.
const MAX_ENTRIES = 30;
const MAX_SNAPSHOTS = 3;
const FRESH_MS = 2 * 60000;

export function createNavigation(capture, now = Date.now) {
  const past = [];
  const future = [];
  const snapshots = new Map();
  let expiry;

  // Release product data even if the shopper leaves the window sitting idle.
  function trim() {
    clearTimeout(expiry);
    const time = now();
    let next = Infinity;
    for (const [entry, snapshot] of snapshots) {
      const remaining = snapshot.started + FRESH_MS - time;
      if (remaining <= 0) snapshots.delete(entry);
      else next = Math.min(next, remaining);
    }
    if (next < Infinity) {
      expiry = setTimeout(trim, next);
      expiry.unref?.();
    }
  }

  function remember(stack) {
    const { snapshot, ...entry } = capture();
    stack.push(entry);
    if (stack.length > MAX_ENTRIES) snapshots.delete(stack.shift());
    if (!snapshot || now() - snapshot.started >= FRESH_MS) return;
    snapshots.set(entry, snapshot);
    if (snapshots.size > MAX_SNAPSHOTS) snapshots.delete(snapshots.keys().next().value);
    trim();
  }

  return {
    clear() {
      past.length = future.length = 0;
      snapshots.clear();
      clearTimeout(expiry);
    },
    hasBack: () => past.length > 0,
    visit() {
      for (const entry of future) snapshots.delete(entry);
      future.length = 0;
      remember(past);
    },
    move(forward = false) {
      const entry = (forward ? future : past).pop();
      if (!entry) return null;
      const snapshot = snapshots.get(entry);
      snapshots.delete(entry);
      remember(forward ? past : future);
      if (snapshot && now() - snapshot.started < FRESH_MS) entry.snapshot = snapshot;
      return entry;
    },
  };
}

// Remember a product rather than a pixel count if a different number of
// products now fits on each line, or the shopper switched looks.
export function anchorAt(offset, columns, stride) {
  if (!(offset > 0 && columns > 0 && stride > 0)) return null;
  return { index: Math.floor(offset / stride) * columns, fraction: (offset % stride) / stride };
}

export function offsetFor(anchor, columns, stride) {
  return (Math.floor(anchor.index / columns) + anchor.fraction) * stride;
}
