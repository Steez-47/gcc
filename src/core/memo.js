// Share in-flight store reads and keep good answers for a limited time.
// A hit moves the entry to the back of the eviction order without renewing
// the price or stock information in it.
export function createMemo(work, { ttlMs = 10 * 60 * 1000, max = Infinity, now = Date.now } = {}) {
  const held = new Map();
  let timer;

  // One timer per cache, even when a long search visits hundreds of pages.
  // Expired answers should be released even if the shopper leaves GCC idle.
  function schedule(delay) {
    if (timer || !held.size || !Number.isFinite(delay)) return;
    timer = setTimeout(expire, Math.max(1, Math.ceil(delay)));
    timer.unref?.();
  }

  function expire() {
    timer = null;
    const time = now();
    let next = Infinity;
    for (const [key, entry] of held) {
      const left = entry.until - time;
      if (left <= 0) held.delete(key);
      else next = Math.min(next, left);
    }
    schedule(next);
  }

  function cancelIfEmpty() {
    if (held.size || !timer) return;
    clearTimeout(timer);
    timer = null;
  }

  return {
    get size() {
      return held.size;
    },
    /** Supply a loader per call when the key combines several request fields. */
    get(key = '', load = work, keep) {
      const time = now();
      const hit = held.get(key);
      if (hit && time < hit.until) {
        held.delete(key);
        held.set(key, hit);
        return hit.value;
      }
      const request = Promise.resolve().then(() => load(key));
      const value = keep ? request.then((answer) => {
        if (!keep(answer)) discard();
        return answer;
      }) : request;
      const entry = { until: time + ttlMs, value };
      held.delete(key);
      held.set(key, entry);
      if (held.size > max) held.delete(held.keys().next().value);
      schedule(ttlMs);

      // An old failure or partial response cannot evict a newer request.
      const discard = () => {
        if (held.get(key) === entry) held.delete(key);
        cancelIfEmpty();
      };
      value.catch(discard);
      return value;
    },
    /** An answer given earlier, at `at`. It lasts only as long as if it had been asked for then. */
    put(key, value, at) {
      const left = at + ttlMs - now();
      if (left <= 0 || held.has(key)) return;
      held.set(key, { until: at + ttlMs, value: Promise.resolve(value) });
      schedule(left);
    },
    forget(matches) {
      if (!matches) held.clear();
      else for (const key of held.keys()) if (matches(key)) held.delete(key);
      cancelIfEmpty();
    },
  };
}
