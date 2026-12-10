// OpenAI's Responses API, as far as a ChatGPT plan allows it: every request is
// streamed and nothing is stored there, so each one carries the whole chat.
// https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations

import { API, ChatGptError } from './chatgpt.js';

const IDLE_MS = 120000; // given up on after this long with nothing arriving

const MESSAGES = {
  subscription_sharing_usage_limit_exceeded: 'You have reached a ChatGPT usage limit. It may be your plan’s, or the one set for GCC.',
  subscription_sharing_usage_unavailable: 'ChatGPT could not check your usage just now. Try again shortly.',
  subscription_sharing_user_not_eligible: 'This ChatGPT account or workspace cannot use its plan in other apps.',
  subscription_sharing_user_unavailable: 'ChatGPT is unavailable for a moment. Try again shortly.',
};

function failure(error, status = null) {
  const code = error?.code ?? null;
  if (status === 401 && !MESSAGES[code]) return new ChatGptError('ChatGPT did not accept the sign-in. Sign out of ChatGPT here and sign in again.', { code, status });
  const detail = error?.message ?? error?.detail ?? (status ? `HTTP ${status}` : 'no reason given');
  return new ChatGptError(MESSAGES[code] ?? `ChatGPT could not answer: ${detail}${error?.param ? ` (${error.param})` : ''}`, { code, status });
}

/** The events of a server-sent stream, however its bytes happen to be cut up. */
export async function* readEvents(stream) {
  const decoder = new TextDecoder();
  const gap = /\r?\n\r?\n/;
  let buffer = '';
  function* take() {
    for (let end = gap.exec(buffer); end; end = gap.exec(buffer)) {
      const block = buffer.slice(0, end.index);
      buffer = buffer.slice(end.index + end[0].length);
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n');
      if (data && data !== '[DONE]') yield JSON.parse(data);
    }
  }
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    yield* take();
  }
  buffer += '\n\n';
  yield* take();
}

export function createModelClient({ auth, fetchImpl = fetch, idleMs = IDLE_MS }) {
  async function send(path, options) {
    let rejected;
    for (let attempt = 0; ; attempt++) {
      const token = await auth.accessToken({ rejected });
      const response = await fetchImpl(`${API}${path}`, { ...options, headers: { ...options.headers, authorization: `Bearer ${token}` } }).catch((error) => {
        throw options.signal?.aborted ? options.signal.reason : new ChatGptError(`Could not reach OpenAI: ${error.cause?.code ?? error.message}`);
      });
      if (response.status === 401 && attempt === 0) {
        rejected = token;
        continue;
      }
      if (response.ok) return response;
      const text = await response.text();
      let body = {};
      try {
        body = JSON.parse(text);
      } catch {
        // Only the status can be reported.
      }
      throw failure(body.error ?? body, response.status);
    }
  }

  return {
    /** The models this ChatGPT account may use, in OpenAI's order. */
    async models() {
      const response = await send('/models', { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
      const body = await response.json();
      return (body.models ?? []).filter((model) => model.visibility === 'list').map((model) => ({ slug: model.slug, name: model.display_name ?? model.slug }));
    },

    /** One turn of the model: `{ output, usage }`. Text is passed to `onText` as it arrives. */
    async respond(body, { onText, signal } = {}) {
      const controller = new AbortController();
      const stop = () => controller.abort(signal.reason);
      if (signal?.aborted) stop();
      signal?.addEventListener('abort', stop, { once: true });
      let idle;
      const wait = () => {
        clearTimeout(idle);
        idle = setTimeout(() => controller.abort(new ChatGptError('ChatGPT stopped answering. Try again.')), idleMs);
      };
      wait();
      try {
        const response = await send('/responses', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
          body: JSON.stringify({ ...body, store: false, stream: true }),
          signal: controller.signal,
        });
        const items = [];
        for await (const event of readEvents(response.body)) {
          wait();
          if (event.type === 'response.output_text.delta') onText?.(event.delta);
          else if (event.type === 'response.output_item.done') items[event.output_index ?? items.length] = event.item;
          else if (event.type === 'response.completed') {
            const output = items.filter(Boolean);
            return { output: output.length ? output : (event.response?.output ?? []), usage: event.response?.usage ?? null };
          } else if (event.type === 'response.failed') throw failure(event.response?.error);
          else if (event.type === 'error') throw failure(event.error ?? event);
          else if (event.type === 'response.incomplete') throw new ChatGptError(`The answer was cut short (${event.response?.incomplete_details?.reason ?? 'unknown reason'}).`);
        }
        throw new ChatGptError('The answer broke off part-way. Try again.');
      } catch (error) {
        throw controller.signal.aborted ? controller.signal.reason : error;
      } finally {
        clearTimeout(idle);
        signal?.removeEventListener('abort', stop);
      }
    },
  };
}
