// The assistant inside the app: the sign-in is kept encrypted where the system
// can, OpenAI's page opens in your own browser, and answers are streamed to the
// window. Loaded the first time the assistant is opened.

import { safeStorage, shell } from 'electron';
import path from 'node:path';
import { createAssistant, DEFAULT_MODEL } from '../core/assistant.js';
import { createChatGptAuth } from '../core/chatgpt.js';
import { createModelClient } from '../core/responses.js';

const seal = () =>
  safeStorage.isEncryptionAvailable()
    ? {
        encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
        decrypt: (sealed) => safeStorage.decryptString(Buffer.from(sealed, 'base64')),
      }
    : null;

/** `send` delivers one event to the window. */
export async function createDesktopAssistant({ service, directory, send }) {
  const auth = await createChatGptAuth(path.join(directory, 'chatgpt.json'), { openBrowser: (url) => shell.openExternal(url), seal: seal() });
  const client = createModelClient({ auth });
  const assistant = createAssistant({ service, model: client });
  const chosen = () => auth.prefs().model ?? DEFAULT_MODEL;
  const status = () => ({ ...auth.status(), model: chosen(), welcomed: Boolean(auth.prefs().welcomed) });

  return {
    status,

    async signIn(options) {
      // Another account must not see the last one's conversation.
      if (options?.another) assistant.resetAll();
      await auth.signIn({ another: Boolean(options?.another) });
      return status();
    },

    cancelSignIn: () => auth.cancelSignIn(),

    async signOut() {
      assistant.resetAll();
      const { revoked } = await auth.signOut();
      return { ...status(), revoked };
    },

    /** What this account may use, and which of them is chosen. */
    async models() {
      const models = await client.models();
      // The usual one is not offered to every account.
      if (models.length && !models.some((model) => model.slug === chosen())) await auth.setPrefs({ model: models[0].slug });
      return { models, model: chosen() };
    },

    async setPrefs({ model, welcomed } = {}) {
      await auth.setPrefs({ ...(typeof model === 'string' && { model }), ...(welcomed !== undefined && { welcomed: Boolean(welcomed) }) });
      return status();
    },

    /** Answers are sent as they arrive, marked with `turn`; this resolves when the answer is over. */
    async ask(retailer, question, turn) {
      try {
        await assistant.ask(retailer, question, { model: chosen(), onEvent: (event) => send({ retailer, turn, ...event }) });
        return { ok: true };
      } catch (error) {
        console.warn(`The assistant failed: ${error.message}`);
        return { ok: false, error: error.message, code: error.code ?? null, status: status() };
      } finally {
        send({ retailer, turn, type: 'end' });
      }
    },

    stop: (retailer) => assistant.stop(retailer),
    reset: (retailer) => assistant.reset(retailer),
  };
}
