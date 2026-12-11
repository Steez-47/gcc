// The assistant page: signing in with ChatGPT, the conversation, and what it
// suggests, each with a button that puts it in the trolley. It uses the store
// being shopped at; others are added with + beside the question. The account,
// model, usage and stores live on its own tab in Settings.

import { totalCents } from '../core/pricing.js';
import { CLEARANCE, SHOP_NAMES, SHOPS, storesFor } from '../core/shops.js';
import { createActivity, enter } from './activity.js';
import { comparedCard } from './compare.js';
import { metaFor } from './dialogs.js';
import { openDialog } from './modal.js';
import { $, NAMES, amount, call, dollars, el, icon, picture, setText, toast } from './ui.js';

const IDEAS = [
  { ask: 'Plan three cheap dinners', note: 'With everything to buy for them', glyph: 'meal' },
  { ask: 'What am I about to run out of?', note: 'From how often you buy things', glyph: 'recent' },
  { ask: 'Make my trolley cheaper', note: 'Swaps for what is in it', glyph: 'special' },
  { ask: 'Put my usual shop together', note: 'The things you always get', glyph: 'usual' },
];
// The clearance shops have no account, so nothing is known of a usual shop.
const CLEARANCE_IDEAS = [
  { ask: 'What’s worth grabbing this week?', note: 'The best of the markdowns', glyph: 'special' },
  { ask: 'Snacks for a movie night under $15', note: 'Chips, lollies and drinks', glyph: 'sweet' },
  { ask: 'Fill a week of lunchboxes with in-date snacks', note: 'Nothing past its date', glyph: 'meal' },
  { ask: 'Make my trolley cheaper', note: 'Swaps for what is in it', glyph: 'cup' },
];
const CLEARANCE_SHOPS = Object.values(SHOP_NAMES).join(' and ');
const LIMIT_CODE = 'subscription_sharing_usage_limit_exceeded';
const PRIVACY = 'What you ask is sent to OpenAI, with the products looked up and, for each store it uses, your trolley, what you have added to it before and what you buy often. GCC never places an order.';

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
  const ends = new Map(); // turn id -> told when its last event is in
  let rows = []; // suggestions on screen, whose buttons follow the trolley

  const head = el('div', { class: 'aiHead' });
  const body = el('div', { class: 'aiBody' });
  const input = el('textarea', { rows: 1, 'aria-label': 'Ask the assistant', maxLength: 8000 });
  const send = el('button', { class: 'aiSend', type: 'submit' });
  const add = el('button', { class: 'aiAdd', type: 'button', 'aria-label': 'Add another store', title: 'Add another store', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => openMenu(menu.hidden) }, icon('plus'));
  const menu = el('div', { class: 'aiMenu', role: 'menu', 'aria-label': 'Stores it can use', hidden: true });
  const using = el('div', { class: 'aiUsing', hidden: true });
  const composer = el('form', { class: 'aiBox' }, add, input, send);
  const plan = el('button', { class: 'aiPlan', title: 'Model, account and usage', onclick: openSettings }, icon('spark'), 'Using ChatGPT plan');
  const foot = el('div', { class: 'aiFoot', hidden: true }, using, el('div', { class: 'aiAsker' }, menu, composer), plan);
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

  // ---------------------------------------------------------------- which stores

  /** Those added to the one being shopped at. */
  const added = () => storesFor(state.retailer, state.settings).slice(1);

  async function useStore(store, on) {
    const wanted = (state.settings.askStores ?? []).filter((entry) => entry !== store);
    try {
      state.settings = await call('setAskStores', on ? [...wanted, store] : wanted);
    } catch (error) {
      toast(error.message);
    }
    renderStores();
  }

  function openMenu(open) {
    menu.hidden = !open;
    add.setAttribute('aria-expanded', String(open));
    if (open) menu.querySelector('button:not(:disabled)')?.focus();
  }

  const unavailable = (store) => store === CLEARANCE && !state.settings.clearance;
  const aboutStore = (store) => (unavailable(store) ? 'Turn on the Clearance tab in Settings first' : store === CLEARANCE ? CLEARANCE_SHOPS : 'Supermarket');

  function renderStores() {
    const here = state.retailer;
    const extra = added();
    using.hidden = !extra.length;
    using.replaceChildren(
      el('span', {}, 'Using'),
      el('span', { class: 'aiStore', 'data-retailer': here }, NAMES[here]),
      ...extra.map((store) =>
        el(
          'span',
          { class: 'aiStore', 'data-retailer': store },
          NAMES[store],
          el('button', { type: 'button', 'aria-label': `Stop using ${NAMES[store]}`, title: `Stop using ${NAMES[store]}`, onclick: () => useStore(store, false) }, icon('close')),
        ),
      ),
    );
    menu.replaceChildren(
      el('p', {}, `As well as ${NAMES[here]}`),
      ...SHOPS.filter((store) => store !== here).map((store) => {
        const on = extra.includes(store);
        return el(
          'button',
          {
            type: 'button',
            role: 'menuitemcheckbox',
            'aria-checked': String(on),
            'data-retailer': store,
            disabled: unavailable(store),
            onclick: async () => {
              await useStore(store, !on);
              menu.querySelector(`[data-retailer="${store}"]`)?.focus();
            },
          },
          el('span', {}, NAMES[store], el('small', {}, aboutStore(store))),
          on && icon('check'),
        );
      }),
    );
    input.placeholder = `Ask about ${[here, ...extra].map((store) => NAMES[store]).join(', ').replace(/, ([^,]*)$/, ' and $1')}…`;
  }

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

  const storeSwitch = (store) =>
    el(
      'label',
      { class: 'setting' },
      el('span', {}, NAMES[store], el('small', {}, aboutStore(store))),
      el('input', {
        type: 'checkbox',
        role: 'switch',
        'aria-label': `Ask GCC may use ${NAMES[store]}`,
        checked: !unavailable(store) && Boolean(state.settings.askStores?.includes(store)),
        disabled: unavailable(store),
        onchange: (event) => useStore(store, event.target.checked),
      }),
    );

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
        el('h3', {}, 'Stores it can use'),
        el('p', { class: 'note' }, 'It always uses the store you are shopping at. Switch others on to let it use them as well, or add them with + beside the question.'),
        ...SHOPS.map(storeSwitch),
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
      el('h2', {}, `What do you need from ${state.retailer === CLEARANCE ? 'the clearance shops' : NAMES[state.retailer]}?`),
      el(
        'div',
        { class: 'aiIdeas' },
        (state.retailer === CLEARANCE ? CLEARANCE_IDEAS : IDEAS).map(({ ask: question, note, glyph }, index) =>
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
  async function take({ product, quantity, replaces }) {
    if (product.inStock === false) return;
    try {
      await Promise.all([product, replaces].filter(Boolean).map((each) => trolley.ensure(each.retailer)));
    } catch (error) {
      return toast(error.message);
    }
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

  // Show the actual paired listings returned by the tool, even if the model only summarises them.
  function comparisonCard({ store, compared, hereCents, thereCents, checked, notice }) {
    const here = NAMES[compared[0].product.retailer];
    return el('details', { class: 'aiComparison', open: compared.length <= 3 },
      el('summary', {}, `${here} ${dollars(hereCents)} · ${NAMES[store]} ${dollars(thereCents)} · ${compared.length} of ${checked} matched`),
      notice && el('p', { class: 'warn' }, notice),
      compared.map((row) => comparedCard(row, openDetail)),
    );
  }

  function suggestionCard({ title, items, retailer }) {
    const all = el('button', { class: 'solid wide', onclick: () => items.forEach(take) });
    const mine = items.map((item, index) => {
      const { product, quantity, replaces, why } = item;
      const button = el('button', { class: 'solid', onclick: () => take(item) });
      const shop = SHOP_NAMES[product.shop];
      const node = el(
        'li',
        {},
        el('button', { class: 'thumb', onclick: () => openDetail(product), 'aria-label': `Details for ${product.name}` }, picture(product.image, '', 48)),
        el(
          'div',
          {},
          el('b', {}, product.name),
          el('small', {}, [shop, metaFor(product), why].filter(Boolean).join(' · ')),
          // Reduced to Clear sells past its dates, so the date is always said.
          product.shop === 'reducedtoclear' && product.promo && el('small', { class: product.pastDate ? 'warn' : '' }, product.promo),
          replaces && el('small', {}, `Instead of ${replaces.name}${replaces.retailer === product.retailer ? '' : ` in your ${NAMES[replaces.retailer]} trolley`}`),
          el('span', { class: 'aiCost' }, el('b', {}, dollars(totalCents([{ product, quantity }]))), ` for ${amount(product, quantity)}`),
        ),
        button,
      );
      enter(node, 120 + Math.min(index, 10) * 70, 'translateX(-14px)');
      return { item, button, node };
    });
    // One list per store when it is not simply the store being shopped at.
    const from = [...new Set(items.map((item) => item.product.retailer))];
    const apart = from.length > 1 || from[0] !== retailer;
    const lists = from.flatMap((store) => {
      const here = mine.filter((row) => row.item.product.retailer === store);
      return [
        apart && el('h4', { class: 'aiFrom', 'data-retailer': store }, el('span', {}, `Goes in your ${NAMES[store]} trolley`), el('b', {}, dollars(totalCents(here.map((row) => row.item))))),
        el('ul', { class: 'picks', 'data-retailer': store }, here.map((row) => row.node)),
      ];
    });
    // A swap across stores reads the other trolley too, to know it is still there.
    for (const store of new Set([...from, ...items.flatMap((item) => item.replaces?.retailer ?? [])])) trolley.ensure(store).catch((error) => toast(error.message));
    const card = el('section', { class: 'aiCard', 'data-retailer': retailer }, el('h3', {}, title), lists.filter(Boolean), items.length > 1 && all);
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
    // The reply can overtake the events sent before it, so the end is marked among them.
    const ended = new Promise((resolve) => ends.set(turn.id, resolve));
    const result = await call('assistantAsk', retailer, question, turn.id).catch((error) => ({ ok: false, error: error.message }));
    await Promise.race([ended, new Promise((resolve) => setTimeout(resolve, 2000))]);
    ends.delete(turn.id);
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
    if (event.type === 'end') return ends.get(event.turn)?.();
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
    } else if (event.type === 'suggestion' || event.type === 'comparison') {
      turn.text?.classList.remove('live');
      turn.text = null;
      turn.work.settle();
      turn.answer.append(event.type === 'comparison' ? comparisonCard(event) : suggestionCard(event));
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
    renderStores();
    renderSend();
  }

  // The list of stores goes away with a press elsewhere, or Escape.
  document.addEventListener('pointerdown', (event) => {
    if (!menu.hidden && !menu.contains(event.target) && !add.contains(event.target)) openMenu(false);
  });
  foot.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || menu.hidden) return;
    openMenu(false);
    add.focus();
  });

  composer.addEventListener('submit', (event) => {
    event.preventDefault();
    openMenu(false);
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
      openMenu(false);
      root.hidden = true;
    },
    /** A setting elsewhere has changed which stores can be added. */
    onSettings() {
      renderSettings();
      if (!root.hidden) renderStores();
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
