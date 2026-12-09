// Small polite HTTP client: spaces requests out, times out, retries transient
// failures once or twice, and keeps cookies when asked to.
//
// `burst` lets that many requests go out together after a quiet spell, so a page
// that needs a handful of answers does not wait for them one at a time. The pace
// over a longer time is still one request every `minIntervalMs`.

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

export function createClient({ minIntervalMs = 250, burst = 1, timeoutMs = 20000, retries = 2, cookies = false, userAgent = USER_AGENT, fetchImpl = fetch } = {}) {
  const jar = new Map();
  let nextSlot = 0;

  async function waitForSlot() {
    const now = Date.now();
    // The schedule may run up to `burst - 1` intervals behind the clock; that slack is the burst.
    const slot = Math.max(now - (burst - 1) * minIntervalMs, nextSlot);
    nextSlot = slot + minIntervalMs;
    if (slot > now) await sleep(slot - now);
  }

  function storeCookies(response) {
    for (const line of response.headers.getSetCookie?.() ?? []) {
      const pair = line.split(';', 1)[0];
      const eq = pair.indexOf('=');
      if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1));
    }
  }

  async function request(url, { method = 'GET', headers = {}, body, idempotent = true } = {}) {
    let lastError;
    const attempts = idempotent ? retries : 0;
    for (let attempt = 0; attempt <= attempts; attempt++) {
      await waitForSlot();
      try {
        const allHeaders = { ...(userAgent && { 'user-agent': userAgent }), accept: 'application/json', ...headers };
        if (cookies && jar.size) allHeaders.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
        const response = await fetchImpl(url, { method, headers: allHeaders, body, signal: AbortSignal.timeout(timeoutMs) });
        if (cookies) storeCookies(response);
        const text = await response.text();
        if (!response.ok) {
          const error = new HttpError(`${new URL(url).host} answered HTTP ${response.status}`, response.status, text.slice(0, 500));
          if (response.status === 429 || response.status >= 500) {
            lastError = error;
            await sleep(800 * (attempt + 1));
            continue;
          }
          throw error;
        }
        try {
          return JSON.parse(text);
        } catch {
          throw new HttpError(`${new URL(url).host} sent something that is not JSON (the site may be blocking the app)`, response.status, text.slice(0, 500));
        }
      } catch (error) {
        if (error instanceof HttpError) throw error;
        lastError = new Error(`Could not reach ${new URL(url).host}: ${error.cause?.code ?? error.message}`);
        await sleep(800 * (attempt + 1));
      }
    }
    throw lastError;
  }

  return {
    request,
    cookie: (name) => jar.get(name),
    clearCookies: () => jar.clear(),
  };
}
