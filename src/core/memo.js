// Asking a store the same question twice costs a second on a polite client, and
// the answers (the list of stores, the aisles) hardly ever change.

/**
 * `work(key)` is run at most once at a time for each key, and a good answer is
 * kept for `ttlMs`. Callers that arrive while it is running share it. A failure
 * is never kept, so the next caller tries again. Past `max` keys the oldest go.
 */
export function createMemo(work, { ttlMs = 10 * 60 * 1000, max = Infinity, now = Date.now } = {}) {
  const held = new Map();
  return {
    get(key = '') {
      const hit = held.get(key);
      if (hit && now() - hit.at < ttlMs) return hit.value;
      const value = Promise.resolve().then(() => work(key));
      held.delete(key);
      held.set(key, { at: now(), value });
      if (held.size > max) held.delete(held.keys().next().value);
      value.catch(() => held.get(key)?.value === value && held.delete(key));
      return value;
    },
    forget: () => held.clear(),
  };
}
