// The assistant page: signing in with ChatGPT, the conversation, and what it
// suggests, each with a button that puts it in the trolley. The account, model
// and usage live on its own tab in Settings.

import { totalCents } from '../core/pricing.js';
import { createActivity, enter } from './activity.js';
import { metaFor } from './dialogs.js';
import { openDialog } from './modal.js';
import { $, NAMES, amount, call, dollars, el, icon, picture, setText, toast } from './ui.js';

const IDEAS = [
  { ask: 'Plan three cheap dinners', note: 'With everything to buy for them', glyph: 'meal' },
  { ask: 'What am I about to run out of?', note: 'From how often you buy things', glyph: 'recent' },
  { ask: 'Make my trolley cheaper', note: 'Swaps for what is in it', glyph: 'special' },
  { ask: 'Put my usual shop together', note: 'The things you always get', glyph: 'usual' },
];
const LIMIT_CODE = 'subscription_sharing_usage_limit_exceeded';
const PRIVACY = 'What you ask, your trolley and what you have added to it before, what you buy often and the products looked up are sent to OpenAI. GCC never places an order.';

const bold = (line) => line.split(/\*\*(.+?)\*\*/).map((part, index) => (index % 2 ? el('b', {}, part) : part));

/** Paragraphs, lists and bold, which is all the assistant is asked to write. Text only, never HTML. */
function richText(words) {
  const nodes = [];
  let list = null;
  let paragraph = null;
  for (const line of words.split('\n')) {
    const item = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (item) {
      const tag = item[1] ? 'ol' : 'ul';
      if (list?.localName !== tag) nodes.push((list = el(tag, item[1] ? { start: Number(item[1]) } : null)));
      list.append(el('li', {}, bold(item[2])));
      paragraph = null;
    } else if (!line.trim()) {
      list = paragraph = null;
    } else {
      list = null;
      const heading = /^#+\s+(.*)$/.exec(line);
      if (heading) {
        nodes.push(el('p', {}, el('b', {}, heading[1])));
        paragraph = null;
      } else if (paragraph) paragraph.append(' ', ...bold(line));
      else nodes.push((paragraph = el('p', {}, bold(line))));
    }
  }
  return nodes;
}

const hero = (extra) => el('span', { class: extra ? `aiHero ${extra}` : 'aiHero', 'aria-hidden': 'true' }, icon('spark'));

export function createAssistantView({ state, trolley, openDetail, openSettings }) {
  const root = $('#assistant');
  const chats = {}; // each store's conversation on screen, kept while the app runs
  let account = null; // what the main process says about the ChatGPT sign-in
  let loading = null;
  let waiting = false; // for the browser to come back
  let models = [];
  let modelsFailed = false;
  let turns = 0;
  let rows = []; // suggestions on screen, whose buttons follow the trolley

  const head = el('div', { class: 'aiHead' });
  const body = el('div', { class: 'aiBody' });
  const input = el('textarea', { rows: 1, 'aria-label': 'Ask the assistant', maxLength: 8000 });
  const send = el('button', { class: 'aiSend', type: 'submit' });
  const composer = el('form', { class: 'aiBox' }, input, send);
  const plan = el('button', { class: 'aiPlan', title: 'Model, account and usage', onclick: openSettings }, icon('spark'), 'Using ChatGPT plan');
  const foot = el('div', { class: 'aiFoot', hidden: true }, composer, plan);
  const settings = el('div', { class: 'aiSettings' }); // outlives the dialog it is shown in
  root.append(head, body, foot);

  const ready = () => account?.signedIn && account.plan;
  const usage = () => call('openChatGptUsage').catch((error) => toast(error.message));
  const toEnd = () => (body.scrollTop = body.scrollHeight);

  function chatFor(retailer) {
    if (chats[retailer]) return chats[retailer];
    const log = el('div', { class: 'aiLog', 'aria-live': 'polite' });
    return (chats[retailer] = { log, turn: null });
  }
  const busy = () => Boolean(chats[state.retailer]?.turn && !chats[state.retailer].turn.over);

  // ---------------------------------------------------------------- signing in

  /** Asks once who is signed in. */
  function load() {
    return (loading ??= call('assistantStatus').then(
      (status) => {
        account = status;
        waiting = status.signingIn;
        render();
        if (ready()) loadModels();
      },
      (error) => {
        loading = null;
        body.replaceChildren(el('p', { class: 'warn' }, error.message));
        settings.replaceChildren(el('p', { class: 'warn' }, error.message));
      },
    ));
  }

  async function signIn(options) {
    waiting = true;
    render();
    try {
      account = await call('assistantSignIn', options);
    } catch (error) {
      if (error.message !== 'Sign-in cancelled') toast(error.message);
      account = await call('assistantStatus').catch(() => account);
    }
    waiting = false;
    models = [];
    render();
    if (ready()) {
      loadModels();
      if (!account.welcomed) welcome();
    }
  }

  async function signOut() {
    try {
      account = await call('assistantSignOut');
      if (!account.revoked) toast('Signed out here. OpenAI did not confirm it, so you can also disconnect GCC in ChatGPT settings.');
    } catch (error) {
      return toast(error.message);
    }
    for (const retailer of Object.keys(chats)) delete chats[retailer];
    rows = [];
    models = [];
    render();
  }

  const cancelSignIn = () => call('assistantCancelSignIn');

  /** Said once, the first time the plan is used here. */
  function welcome() {
    const dialog = $('#aiWelcome');
    const done = () => dialog.close();
    dialog.replaceChildren(
      el('div', { class: 'dh' }, el('b', {}, 'You’re using your ChatGPT plan'), el('button', { class: 'close', onclick: done, 'aria-label': 'Close' }, icon('close'))),
      el(
        'div',
        { class: 'db' },
        el('p', {}, 'Questions you ask here count towards your ChatGPT plan. You can see and limit that in ChatGPT settings.'),
        el('div', { class: 'row' }, el('button', { class: 'solid', onclick: done }, 'Got it'), el('button', { class: 'plain', onclick: usage }, 'Manage usage')),
      ),
    );
    openDialog(dialog);
    account.welcomed = true;
    call('assistantSetPrefs', { welcomed: true }).catch((error) => console.warn(error.message));
  }

  async function loadModels() {
    modelsFailed = false;
    try {
      const found = await call('assistantModels');
      models = found.models;
      account.model = found.model;
    } catch (error) {
      modelsFailed = true;
      console.warn(`Could not list the models: ${error.message}`);
    }
    renderSettings();
  }

  function intro() {
    if (waiting) {
      return el(
        'div',
        { class: 'aiIntro' },
        hero('turning'),
        el('h2', {}, 'Finish signing in in your browser'),
        el('p', {}, 'OpenAI’s page has opened. Come back here when you are done.'),
        el('button', { class: 'plain', onclick: cancelSignIn }, 'Cancel'),
      );
    }
    const off = account.signedIn && !account.plan;
    return el(
      'div',
      { class: 'aiIntro' },
      hero(),
      el('h2', {}, off ? 'ChatGPT plan use is switched off' : 'Ask about your shop'),
      el(
        'p',
        {},
        off
          ? 'You are signed in, but did not let GCC use your ChatGPT plan, so it cannot answer yet.'
          : 'Plan dinners to a budget, find cheaper swaps or put your usual shop together. The assistant searches the store, looks at what you buy and suggests things you can add with one press.',
      ),
      el(
        'div',
        { class: 'row' },
        el('button', { class: 'solid', onclick: () => signIn() }, 'Continue with ChatGPT'),
        off && el('button', { class: 'plain', onclick: signOut }, 'Sign out'),
        // The remembered account is reused unless another is asked for.
        !account.signedIn && account.email && el('button', { class: 'plain', onclick: () => signIn({ another: true }) }, 'Use another account'),
      ),
      el('p', { class: 'note' }, 'Uses your own ChatGPT plan: Go, Plus, Pro or Business.'),
      el('p', { class: 'note' }, PRIVACY),
    );
  }

  // ---------------------------------------------------------------- the Settings tab

  const setting = (label, note, control, tag = 'div') => el(tag, { class: 'setting' }, el('span', {}, label, note && el('small', {}, note)), control);

  function accountRow() {
    if (waiting) return setting('Finish signing in in your browser', 'OpenAI’s page has opened.', el('button', { class: 'plain', onclick: cancelSignIn }, 'Cancel'));
    if (!account.signedIn) return setting('Not signed in', 'Uses your own ChatGPT plan: Go, Plus, Pro or Business.', el('button', { class: 'solid', onclick: () => signIn() }, 'Continue with ChatGPT'));
    return setting(account.email ?? 'Signed in', account.plan ? 'Using ChatGPT plan' : 'GCC may not use your ChatGPT plan yet.', el('button', { class: 'plain', onclick: signOut }, 'Sign out'));
  }

  function modelRow() {
    if (!models.length) {
      return setting('Model', modelsFailed ? 'Could not list the models.' : 'Loading…', modelsFailed && el('button', { class: 'plain', onclick: loadModels }, 'Try again'));
    }
    const choice = el(
      'select',
      {
        onchange: (event) => {
          account.model = event.target.value;
          call('assistantSetPrefs', { model: account.model }).catch((error) => toast(error.message));
        },
      },
      models.map((model) => el('option', { value: model.slug, selected: model.slug === account.model }, model.name)),
    );
    return setting('Model', 'Which model answers your questions', choice, 'label');
  }

  function renderSettings() {
    if (!account) return settings.replaceChildren(el('p', { class: 'note' }, 'Loading…'));
    settings.replaceChildren(
      ...[
        el('h3', {}, 'ChatGPT account'),
        accountRow(),
        !waiting && !account.signedIn && account.email && setting('A different account', `Last used: ${account.email}`, el('button', { class: 'plain', onclick: () => signIn({ another: true }) }, 'Use another account')),
        !waiting && account.signedIn && !account.plan && setting('Plan use', 'Allow it to ask questions here', el('button', { class: 'solid', onclick: () => signIn() }, 'Continue with ChatGPT')),
        ready() && modelRow(),
        ready() && setting('Usage', 'See and limit what GCC uses of your plan', el('button', { class: 'plain', onclick: usage }, 'Manage usage')),
        el('p', { class: 'note' }, PRIVACY),
      ].filter(Boolean),
    );
  }

  // ---------------------------------------------------------------- the conversation

  function ideas() {
    return el(
      'div',
      { class: 'aiIntro' },
      hero(),
      el('h2', {}, `What do you need from ${NAMES[state.retailer]}?`),
      el(
        'div',
        { class: 'aiIdeas' },
        IDEAS.map(({ ask: question, note, glyph }, index) =>
          enter(el('button', { class: 'aiIdea', onclick: () => ask(question) }, el('span', {}, icon(glyph)), el('span', {}, el('b', {}, question), el('small', {}, note))), index * 60),
        ),
      ),
    );
  }

  function takeLabel({ product, quantity, replaces }) {
    if (trolley.quantity(product) >= quantity - 0.0001 && !(replaces && trolley.quantity(replaces))) return { text: 'In trolley', off: true };
    if (product.inStock === false) return { text: 'Out of stock', off: true };
    return { text: replaces && trolley.quantity(replaces) ? 'Swap' : 'Add', off: false };
  }

  /** Puts a suggestion in the trolley, without ever lowering what is already there. */
  function take({ product, quantity, replaces }) {
    if (product.inStock === false) return;
    if (replaces && replaces.id !== product.id && trolley.quantity(replaces)) trolley.set(replaces, 0);
    if (trolley.quantity(product) < quantity) trolley.set(product, quantity);
  }

  function refresh(row) {
    const { text, off } = takeLabel(row.item);
    const added = text === 'In trolley' && row.button.textContent && row.button.textContent !== text;
    setText(row.button, text);
    row.button.disabled = off;
    row.button.classList.toggle('added', text === 'In trolley');
    if (added) enter(row.button, 0, 'scale(1.3)');
  }

  function suggestionCard({ title, items }) {
    const all = el('button', { class: 'solid wide', onclick: () => items.forEach(take) });
    const mine = items.map((item, index) => {
      const { product, quantity, replaces, why } = item;
      const button = el('button', { class: 'solid', onclick: () => take(item) });
      const node = el(
        'li',
        {},
        el('button', { class: 'thumb', onclick: () => openDetail(product), 'aria-label': `Details for ${product.name}` }, picture(product.image, '', 48)),
        el(
          'div',
          {},
          el('b', {}, product.name),
          el('small', {}, [metaFor(product), why].filter(Boolean).join(' · ')),
          replaces && el('small', {}, `Instead of ${replaces.name}`),
          el('span', { class: 'aiCost' }, el('b', {}, dollars(totalCents([{ product, quantity }]))), ` for ${amount(product, quantity)}`),
        ),
        button,
      );
      enter(node, 120 + Math.min(index, 10) * 70, 'translateX(-14px)');
      return { item, button, node };
    });
    const card = el(
      'section',
      { class: 'aiCard', 'data-retailer': items[0].product.retailer },
      el('h3', {}, title),
      el('ul', { class: 'picks' }, mine.map((row) => row.node)),
      items.length > 1 && all,
    );
    const summary = {
      button: all,
      node: all,
      update() {
        const left = items.filter((item) => !takeLabel(item).off);
        setText(all, left.length ? `Add ${left.length === items.length ? 'all ' : ''}${left.length} · about ${dollars(totalCents(left))}` : 'All in your trolley');
        all.disabled = !left.length;
      },
    };
    for (const row of mine) {
      row.update = () => refresh(row);
      row.update();
    }
    summary.update();
    rows.push(...mine, summary);
    return enter(card);
  }

  function problem(chat, question, result) {
    if (result.error === 'Stopped') return el('p', { class: 'note' }, 'Stopped.');
    if (result.code === LIMIT_CODE) {
      return el(
        'div',
        { class: 'aiCard' },
        el('h3', {}, 'ChatGPT usage limit reached'),
        el('p', {}, 'Review your plan’s limit, or the one set for GCC, in ChatGPT settings.'),
        el('div', { class: 'row' }, el('button', { class: 'solid', onclick: usage }, 'Manage usage')),
      );
    }
    return el(
      'div',
      { class: 'row' },
      el('p', { class: 'warn' }, result.error),
      el('button', { class: 'plain', onclick: () => ask(question) }, 'Try again'),
    );
  }

  async function ask(question) {
    const retailer = state.retailer;
    const chat = chatFor(retailer);
    if (!question.trim() || busy()) return;
    const turn = { id: ++turns, answer: el('div', { class: 'aiAnswer' }), work: createActivity(), text: null, words: '', over: false };
    chat.turn = turn;
    const asked = el('p', { class: 'aiAsk' }, question);
    chat.log.append(asked, turn.answer, turn.work.node);
    input.value = '';
    render();
    enter(asked);
    enter(turn.work.node, 120);
    toEnd();
    const result = await call('assistantAsk', retailer, question, turn.id).catch((error) => ({ ok: false, error: error.message }));
    turn.over = true;
    turn.work.remove();
    turn.text?.classList.remove('live');
    // A new chat, or signing out, has dropped this one meanwhile.
    if (chats[retailer] !== chat) return;
    if (!result.ok) {
      if (result.status) account = { ...account, ...result.status };
      turn.answer.append(problem(chat, question, result));
    }
    render();
    toEnd();
  }

  /** Words, the tool being used, what it found, or suggestions, as the answer comes in. */
  function onEvent(event) {
    const turn = chats[event.retailer]?.turn;
    if (!turn || turn.id !== event.turn || turn.over) return;
    // Follow the answer down, unless the reader has scrolled up to look at something.
    const following = body.scrollHeight - body.scrollTop - body.clientHeight < 80;
    if (event.type === 'text') {
      if (!turn.text) {
        turn.answer.append((turn.text = el('div', { class: 'aiText live' })));
        turn.words = '';
      }
      turn.words += event.text;
      turn.text.replaceChildren(...richText(turn.words));
      turn.work.pause();
    } else if (event.type === 'tool') {
      turn.text?.classList.remove('live');
      turn.text = null;
      turn.work.tool(event);
    } else if (event.type === 'found') {
      turn.work.found(event);
    } else if (event.type === 'done') {
      turn.work.done(event);
    } else if (event.type === 'suggestion') {
      turn.text?.classList.remove('live');
      turn.text = null;
      turn.work.settle();
      turn.answer.append(suggestionCard(event));
    }
    if (following) toEnd();
  }

  async function newChat() {
    const retailer = state.retailer;
    await call('assistantReset', retailer).catch((error) => toast(error.message));
    const gone = chats[retailer]?.log;
    rows = rows.filter((row) => !gone?.contains(row.node));
    delete chats[retailer];
    render();
    input.focus();
  }

  // ---------------------------------------------------------------- drawing

  function renderHead() {
    head.replaceChildren(
      ...[
        el('h1', {}, 'Ask GCC'),
        ready() && chats[state.retailer]?.turn && el('button', { class: 'plain', onclick: newChat }, 'New chat'),
        el('button', { class: 'aiGear', 'aria-label': 'Assistant settings', title: 'Model, account and usage', onclick: openSettings }, icon('settings')),
      ].filter(Boolean),
    );
  }

  /** Ask, or Stop while an answer is coming. */
  function renderSend() {
    const working = busy();
    const label = working ? 'Stop' : 'Ask';
    if (send.getAttribute('aria-label') !== label) {
      send.setAttribute('aria-label', label);
      send.title = label;
      send.classList.toggle('busy', working);
      send.replaceChildren(icon(working ? 'stop' : 'up'));
    }
    send.disabled = !working && !input.value.trim();
  }

  function render() {
    root.dataset.retailer = state.retailer;
    renderHead();
    renderSettings();
    foot.hidden = !ready();
    if (!account) return body.replaceChildren(el('p', { class: 'note' }, 'Loading…'));
    if (!ready()) return body.replaceChildren(intro());
    const chat = chatFor(state.retailer);
    // Kept as it is while it is the right thing, so nothing plays twice.
    if (chat.turn) {
      if (body.firstChild !== chat.log) body.replaceChildren(chat.log);
    } else if (body.firstChild?.dataset?.ideas !== state.retailer) {
      const start = ideas();
      start.dataset.ideas = state.retailer;
      body.replaceChildren(start);
      body.scrollTop = 0;
    }
    input.placeholder = `Ask about ${NAMES[state.retailer]}…`;
    renderSend();
  }

  composer.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy()) call('assistantStop', state.retailer);
    else ask(input.value);
  });
  input.addEventListener('input', renderSend);
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    if (!busy()) ask(input.value);
  });
  window.gcc.onAssistant?.(onEvent);

  return {
    /** Shows the page for the store being shopped at. */
    async show() {
      root.hidden = false;
      render();
      await load();
      if (chats[state.retailer]?.turn) toEnd();
      if (ready()) input.focus();
    },
    hide() {
      root.hidden = true;
    },
    /** The assistant's tab in Settings. */
    settingsPanel() {
      renderSettings();
      load();
      return settings;
    },
    onTrolley() {
      for (const row of rows) row.update();
    },
  };
}
