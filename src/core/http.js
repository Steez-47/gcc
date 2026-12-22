// Small polite HTTP client: spaces requests out, times out, retries transient
// failures once or twice, and keeps cookies when asked to.
//
// `burst` lets that many requests go out together after a quiet spell, so a page
// that needs a handful of answers does not wait for them one at a time. The pace
// over a longer time is still one request every `minIntervalMs`, to each host.

export class HttpError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.body = body;
  }
}

export const USER_AGENT = 'GCC/1.0 (desktop app)';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createClient({
  minIntervalMs = 250,
  burst = 1,
  timeoutMs = 15000,
  retries = 2,
  retryDelayMs = 400,
  cookies = false,
  userAgent = USER_AGENT,
  fetchImpl = fetch,
} = {}) {
  const jar = new Map();
  const hostHealth = new Map(); // host -> { failures, degradedUntil }
  const nextSlot = new Map(); // host -> when it may next be asked

  async function waitForSlot(host) {
    if (minIntervalMs <= 0) return;
    const now = Date.now();
    // The schedule may run up to `burst - 1` intervals behind the clock; that slack is the burst.
    const slot = Math.max(now - (burst - 1) * minIntervalMs, nextSlot.get(host) ?? 0);
    nextSlot.set(host, slot + minIntervalMs);
    if (slot > now) await sleep(slot - now);
  }

  function storeCookies(response) {
    for (const line of response.headers.getSetCookie?.() ?? []) {
      const pair = line.split(';', 1)[0];
      const eq = pair.indexOf('=');
      if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1));
    }
  }

  function noteSuccess(host) {
    if (hostHealth.has(host)) hostHealth.delete(host);
  }

  function noteFailure(host) {
    const state = hostHealth.get(host) ?? { failures: 0, degradedUntil: 0 };
    state.failures++;
    // After 2 consecutive full failures, skip retries briefly so an outage fails fast.
    if (state.failures >= 2) state.degradedUntil = Date.now() + 15000;
    hostHealth.set(host, state);
  }

  /** Answers are read as JSON, unless `as` is 'text' for a page. */
  async function request(url, { method = 'GET', headers = {}, body, idempotent = true, as = 'json' } = {}) {
    const host = new URL(url).host;
    const health = hostHealth.get(host);
    const degraded = Boolean(health && Date.now() < health.degradedUntil);
    let lastError;
    const attempts = idempotent && !degraded ? retries : 0;
    for (let attempt = 0; attempt <= attempts; attempt++) {
      await waitForSlot(host);
      try {
        const allHeaders = { ...(userAgent && { 'user-agent': userAgent }), accept: 'application/json', ...headers };
        if (cookies && jar.size) allHeaders.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
        const response = await fetchImpl(url, { method, headers: allHeaders, body, signal: AbortSignal.timeout(degraded ? Math.min(timeoutMs, 6000) : timeoutMs) });
        if (cookies) storeCookies(response);
        const text = await response.text();
        if (!response.ok) {
          const error = new HttpError(`${host} answered HTTP ${response.status}`, response.status, text.slice(0, 500));
          if (response.status === 429 || response.status >= 500) {
            // Repeating a request immediately cannot fix a maintenance page.
            // Honour a shop asking us to wait longer than the next retry too.
            const pause = response.headers.get?.('retry-after');
            const delay = pause && (/^\d+$/.test(pause) ? Number(pause) * 1000 : Date.parse(pause) - Date.now());
            const maintenance = /text\/html/i.test(response.headers.get?.('content-type') ?? '') &&
              /temporarily unavailable|scheduled maintenance|down for maintenance/i.test(text);
            if (maintenance || delay > retryDelayMs * (attempt + 1)) {
              noteFailure(host);
              throw error;
            }
            lastError = error;
            if (attempt < attempts) await sleep(retryDelayMs * (attempt + 1));
            continue;
          }
          noteSuccess(host);
          throw error;
        }
        noteSuccess(host);
        if (as === 'text') return text;
        try {
          return JSON.parse(text);
        } catch {
          throw new HttpError(`${host} sent something that is not JSON (the site may be blocking the app)`, response.status, text.slice(0, 500));
        }
      } catch (error) {
        if (error instanceof HttpError) throw error;
        lastError = new Error(`Could not reach ${host}: ${error.cause?.code ?? error.message}`);
        if (attempt < attempts) await sleep(retryDelayMs * (attempt + 1));
      }
    }
    noteFailure(host);
    throw lastError;
  }

  return {
    request,
    cookie: (name) => jar.get(name),
    clearCookies: () => jar.clear(),
  };
}
