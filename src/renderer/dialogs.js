// Product page, store picker, first-run welcome and data export.

import { CARDS } from '../core/cards.js';
import { available, priceGap, unitGap } from '../core/compare.js';
import { dealText } from '../core/pricing.js';
import { CLEARANCE, comparisonStores } from '../core/shops.js';
import { inUnit, shownUnitPrice } from '../core/units.js';
import { showHistory } from './history.js';
import { openDialog, syncInert } from './modal.js';
import { $, NAMES, RETAILERS, call, dollars, el, icon, isOutage, picture, price, searchText, setText, shopName, toast } from './ui.js';

export const flagFor = (product) => {
  if (product.inStock === false) return 'Out of stock';
  const card = product.memberOnly ? (product.retailer === 'newworld' ? 'Clubcard' : 'Rewards card') : '';
  // The deal is the news; the card it needs comes after.
  if (product.multibuy) return [dealText(product.multibuy), card].filter(Boolean).join(' · ');
  if (card) return card;
  if (product.promo) return product.promo;
  return product.special ? 'Special' : '';
};

/**
 * What is flagged on a shelf. Reduced to Clear dates nearly everything, so only
 * a date that has passed, or a use-by, is worth saying there; the product page
 * has the rest.
 */
export const shelfFlag = (product) => (product.inStock !== false && product.shop === 'reducedtoclear' && product.promo?.startsWith('Best before') ? '' : flagFor(product));

export const metaFor = (product) => {
  const unit = shownUnitPrice(product);
  return [product.perKg ? 'Loose' : product.size, unit && `${dollars(unit.cents)} / ${unit.per}`].filter(Boolean).join(' · ');
};

export const closeButton = (dialog) => el('button', { class: 'close', onclick: () => dialog.close(), 'aria-label': 'Close' }, icon('close'));

// ---------------------------------------------------------------- product page

/** The store's own record of a product. Long, and rarely read, so it is only written out when opened. */
function rawData(raw) {
  const text = el('pre');
  const section = el('details', { ontoggle: () => section.open && !text.firstChild && (text.textContent = JSON.stringify(raw, null, 2)) }, el('summary', {}, 'Raw data from the store'), text);
  return section;
}

/**
 * One product at the other store: who is cheaper, a way to look at it and a way
 * to add it. Neither changes the store you are shopping at.
 */
function matchRow(product, entry, { trolley, open }) {
  const other = entry.product.retailer;
  const size = entry.kind === 'size';
  const [here, there] = [shopName(product), shopName(entry.product)];
  const canBuy = available(entry.product);
  const flag = flagFor(entry.product);
  const gap = canBuy && available(product) && (size
    ? unitGap(product, entry.product, here, there)
    : priceGap(product.priceCents, entry.product.priceCents, here, there));
  const label = entry.kind === 'barcode' ? 'Same barcode' : size ? 'Different pack size' : 'Matched by name and size';
  return el(
    'div',
    { class: 'match', 'data-retailer': other },
    el(
      'button',
      { class: 'matchOpen', onclick: () => open(entry.product) },
      picture(entry.product.image, '', 52),
      el(
        'span',
        {},
        el('small', {}, [entry.product.shop && there, label].filter(Boolean).join(' · ')),
        el('span', {}, entry.product.name),
        el('small', {}, metaFor(entry.product)),
        flag && el('small', { class: entry.product.pastDate ? 'warn' : '' }, flag),
      ),
      el('b', {}, dollars(entry.product.priceCents), entry.product.perKg && '/kg'),
    ),
    el('div', { class: 'matchFoot' }, gap ? el('strong', { class: 'gap' }, gap.text) : el('span'), canBuy && trolley && trolley.control(entry.product)),
  );
}

/**
 * `storeNote` warns when the other store's prices are not from the shopper's own.
 * `viewing` is the store being shopped at, which a product need not be from.
 */
export function createDetail({ trolley, shopAt, storeNote = () => null, viewing = () => null, settings = () => null }) {
  let ticket = 0;
  const dialog = $('#detail');
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    ticket++;
    trolley.prune?.();
  });

  async function open(product) {
    const mine = ++ticket;
    const currentPanel = () => dialog.open && mine === ticket;
    const clearance = product.retailer === CLEARANCE;
    const gallery = el('div', { class: 'gallery' }, picture(product.image, product.name));
    const barcode = el('span', {}, product.barcode ? `Barcode ${product.barcode}` : '');
    const size = el('p', { class: 'note' });
    const comparisons = comparisonStores(product.retailer, settings()).map((other) => {
      const results = el('div', { role: 'status' }, el('p', { class: 'note' }, 'Looking…'));
      const section = el('section', { class: 'compare' }, el('h3', {}, `At ${NAMES[other]}`), storeNote(other, () => open(product)), results);
      return { other, results, section };
    });
    const history = el('section', { class: 'history' });
    const body = el('div', {}, el('p', { class: 'note' }, 'Loading details…'));
    const flag = flagFor(product);
    // The store prices loose things by weight, so history and the other store are looked at that way.
    const weighed = inUnit(product, true);
    const current = viewing();
    const elsewhere = Boolean(current) && product.retailer !== current;
    // A trolley not on screen is read first, so + adds to what is already in it.
    const adder = el('div', { class: 'adder' });
    if (elsewhere) {
      trolley.ensure(product.retailer).then(() => {
        if (currentPanel()) adder.replaceChildren(trolley.control(product));
      }).catch((error) => {
        if (currentPanel()) toast(error.message);
      });
    } else adder.append(trolley.control(product));

    dialog.dataset.retailer = product.retailer;
    dialog.dataset.elsewhere = elsewhere ? 'yes' : '';
    dialog.replaceChildren(
      el('div', { class: 'dh' }, el('b', {}, shopName(product)), closeButton(dialog)),
      el(
        'div',
        { class: 'db' },
        elsewhere &&
          el(
            'p',
            { class: 'note elsewhere' },
            `You’re still shopping at ${NAMES[current]}. `,
            el('button', { class: 'link', onclick: () => shopAt(product.retailer, product) }, `Switch to ${NAMES[product.retailer]}`),
          ),
        el(
          'div',
          { class: 'hero' },
          gallery,
          el('div', { class: 'edge' }),
          el(
            'div',
            { class: 'facts' },
            trolley.priced(product, el('div', { class: 'ticket' }), (shown) => {
              size.textContent = metaFor(shown);
              return [flag && el('div', { class: 'flag' }, flag), price(shown.priceCents, shown.perKg ? ' /kg' : ''), shown.wasCents && el('s', { class: 'old' }, dollars(shown.wasCents))];
            }),
            el('h2', {}, product.name),
            size,
          ),
        ),
        comparisons.map(({ section }) => section),
        el(
          'p',
          { class: 'note row' },
          barcode,
          el(
            'button',
            { class: 'link', onclick: () => call('openShopPage', product.url ?? '').catch((error) => toast(error.message)), hidden: !product.url },
            clearance ? `Open on ${shopName(product)} ↗` : 'Open on website ↗',
          ),
        ),
        history,
        body,
      ),
      el(
        'div',
        { class: 'addBar' },
        trolley.priced(product, el('span'), (shown) => [price(shown.priceCents, shown.perKg ? ' /kg' : ''), el('small', { class: 'ell' }, metaFor(shown))]),
        adder,
      ),
    );
    if (dialog.open) trolley.prune?.(); // followed a match without closing the panel
    openDialog(dialog);
    dialog.querySelector('.db').scrollTop = 0;
    if (history) showHistory(history, weighed);

    // Start every lookup now. The service shares the source detail request for its barcode.
    async function check({ other, results }) {
      try {
        const { entries, notice } = await call('compareProduct', weighed, other);
        if (!currentPanel()) return;
        const matches = entries.filter((entry) => entry.kind);
        const same = matches.filter((entry) => entry.kind !== 'size' && available(entry.product));
        const shown = (same.length ? same : matches).slice(0, 2);
        // Keep prices visible if the trolley cannot be read. Adding would risk
        // overwriting a quantity the shopper already has there.
        const needsTrolley = shown.some((entry) => available(entry.product));
        const ready = !needsTrolley || await trolley.ensure(other).then(() => true, () => false);
        if (!currentPanel()) return;
        const notes = [notice, !ready && `Couldn’t read your ${NAMES[other]} trolley.`].filter(Boolean);
        const cards = shown.map((entry) => matchRow(weighed, entry, { trolley: ready && trolley, open }));
        if (!cards.length) cards.push(el('p', { class: 'note' }, 'No matching product found.'));
        results.replaceChildren(...notes.map((text) => el('p', { class: 'warn' }, text)), ...cards);
      } catch (error) {
        if (!currentPanel()) return;
        const message = isOutage(error.message) ? `${NAMES[other]} isn’t answering right now.` : `Could not check ${NAMES[other]}: ${error.message}`;
        results.replaceChildren(el('p', { class: 'note' }, message, ' ', el('button', { class: 'link', onclick: () => {
          results.replaceChildren(el('p', { class: 'note' }, 'Looking…'));
          return check({ other, results });
        } }, 'Try again')));
      }
    }
    const comparing = Promise.all(comparisons.map(check));
    let code = product.barcode;
    try {
      const detail = await call('detail', product.retailer, product.id);
      if (!currentPanel()) return;
      code ||= detail.barcode;
      barcode.textContent = code ? `Barcode ${code}` : '';
      if (detail.images.length > 1) gallery.replaceChildren(...detail.images.slice(0, 5).map((source) => picture(source, product.name)));
      body.replaceChildren(
        ...detail.sections.map((section) => el('section', {}, el('h3', {}, section.title), el('p', { class: 'text' }, section.text))),
        ...(detail.nutrition
          ? [
              el(
                'section',
                {},
                el('h3', {}, 'Nutrition'),
                el('p', { class: 'note' }, detail.nutrition.note),
                el(
                  'table',
                  {},
                  el('tr', {}, detail.nutrition.columns.map((name) => el('th', {}, name))),
                  detail.nutrition.rows.map((row) => el('tr', {}, row.map((value) => el('td', {}, value)))),
                ),
              ),
            ]
          : []),
        rawData(detail.raw),
      );
    } catch (error) {
      if (!currentPanel()) return;
      body.replaceChildren(el('p', { class: 'warn' }, `Details unavailable: ${error.message}`));
    }

    await comparing;
  }

  return open;
}

// ---------------------------------------------------------------- store picker

export function openPicker({ retailer, stores, selected, anyStore = true, onPick, reload }) {
  const dialog = $('#picker');
  const all = [...(anyStore && retailer === 'woolworths' ? [{ id: '', name: 'No particular store', address: 'Prices for the website’s default area' }] : []), ...stores];
  const emptyNote = el('p', { class: 'note', hidden: true }, stores.length ? 'No store matches that.' : 'The store list is temporarily unavailable.');
  // Build store buttons once and toggle `hidden` on keystroke instead of rebuilding 200 DOM nodes per key.
  const entries = all.map((store) => ({
    haystack: searchText(`${store.name} ${store.address ?? ''}`),
    node: el(
      'button',
      {
        class: store.id === selected ? 'on' : '',
        onclick: () => {
          dialog.close();
          onPick(store.id);
        },
      },
      el('b', {}, store.name),
      el('span', {}, store.address),
    ),
  }));
  const retry = !stores.length && reload && el('button', { class: 'plain', onclick: async () => {
    retry.disabled = true;
    retry.textContent = 'Loading stores…';
    const fresh = await reload();
    if (!dialog.open || !dialog.contains(retry)) return;
    if (fresh.length) return openPicker({ retailer, stores: fresh, selected, anyStore, onPick, reload });
    retry.disabled = false;
    retry.textContent = 'Try again';
    retry.focus();
  } }, 'Try again');
  const list = el('div', { class: 'storeList' }, entries.map((entry) => entry.node), emptyNote, retry);
  const filter = el('input', { type: 'search', placeholder: 'Type a suburb, town or street', 'aria-label': 'Find a store by suburb, town or street', hidden: !stores.length });
  const draw = () => {
    const words = searchText(filter.value ?? '').trim().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      let match = true;
      for (let w = 0; w < words.length; w++) {
        if (!entry.haystack.includes(words[w])) {
          match = false;
          break;
        }
      }
      entry.node.hidden = !match;
      if (match) shown++;
    }
    emptyNote.hidden = stores.length > 0 && shown > 0;
  };
  filter.addEventListener('input', draw);
  filter.addEventListener('keydown', (event) => {
    if (event.isComposing || !['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
    const matches = entries.filter(({ node }) => !node.hidden);
    if (!matches.length) return;
    event.preventDefault();
    if (event.key === 'Enter' && matches.length === 1) return matches[0].node.click();
    matches.at(event.key === 'ArrowUp' ? -1 : 0).node.focus();
  });
  list.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const matches = entries.filter(({ node }) => !node.hidden);
    const at = matches.findIndex(({ node }) => node === event.target);
    if (at < 0) return;
    event.preventDefault();
    const target = matches[at + (event.key === 'ArrowDown' ? 1 : -1)]?.node;
    (target || retry || filter).focus();
  });
  dialog.dataset.retailer = retailer;
  dialog.replaceChildren(el('div', { class: 'dh' }, el('b', {}, `Choose your ${NAMES[retailer]}`), closeButton(dialog)), filter, list);
  draw();
  openDialog(dialog);
  (retry || filter).focus();
  list.querySelector('.on')?.scrollIntoView({ block: 'center' });
}

// ---------------------------------------------------------------- welcome

/**
 * First run: a store is chosen at each chain, since comparing is only as good as
 * the prices on both sides, and then one of them to start shopping at.
 *
 * `storeName` is the chosen store's name, or null. `pickStore` opens the list and
 * resolves false when it could not be loaded. `start` goes on to the shop.
 */
/**
 * First run: a store at each supermarket, and whether there is a card for it,
 * since that decides which prices are shown. `setCard(retailer, on)` saves that.
 */
export function showWelcome({ storeName, pickStore, start, hasCard, setCard }) {
  const box = $('#welcome');
  const cards = Object.fromEntries(RETAILERS.map((retailer) => [retailer, hasCard(retailer)]));
  const failed = new Set();
  let choice = 0;
  let skipped = false;
  const loading = new Set();

  const close = () => {
    box.hidden = true;
    syncInert();
  };

  async function pick(retailer) {
    const ticket = ++choice;
    const current = () => ticket === choice && !box.hidden;
    loading.add(retailer);
    draw();
    const loaded = await pickStore(retailer, () => current() && draw(true), current);
    loading.delete(retailer);
    if (loaded) failed.delete(retailer);
    else failed.add(retailer);
    if (!box.hidden) draw(!loaded && current());
    // Loading replaces the original button, so a cancelled picker has no
    // connected opener. A completed choice may already have moved focus on.
    const picker = $('#picker');
    if (!loaded || !current() || !picker.open) return;
    picker.addEventListener('close', () => {
      if (current() && !box.inert && !box.contains(document.activeElement)) {
        box.querySelector(`[data-retailer="${retailer}"] button`)?.focus();
      }
    }, { once: true });
  }

  function cardQuestion(retailer) {
    const answers = [[true, 'Yes'], [false, 'No']];
    const buttons = answers.map(([on, label]) => el('button', { type: 'button', onclick: () => choose(on) }, label));
    const mark = () => answers.forEach(([on], index) => buttons[index].setAttribute('aria-pressed', String(on === cards[retailer])));
    async function choose(on) {
      const before = cards[retailer];
      if (on === before) return;
      cards[retailer] = on;
      mark();
      try {
        await setCard(retailer, on);
      } catch (error) {
        cards[retailer] = before;
        mark();
        toast(error.message);
      }
    }
    mark();
    const question = `Do you have ${CARDS[retailer].a}?`;
    return el('div', { class: 'cardAsk' }, el('span', {}, question, el('small', {}, 'So GCC shows the prices you would pay')), el('div', { class: 'units', role: 'group', 'aria-label': question }, buttons));
  }

  /** `moveOn` puts the keyboard on what there is to do next. */
  function draw(moveOn = false) {
    const ready = skipped || RETAILERS.every((retailer) => storeName(retailer));
    const choices = RETAILERS.map((retailer) => {
      const name = storeName(retailer);
      const unavailable = failed.has(retailer);
      return el(
        'div',
        { 'data-retailer': retailer },
        el('b', {}, NAMES[retailer]),
        el('span', {}, name ?? (unavailable ? 'Store list unavailable' : 'No store chosen yet')),
        name && cardQuestion(retailer),
        el(
          'p',
          { class: 'row' },
          el(
            'button',
            { class: unavailable ? 'retryPick' : name ? 'change' : 'pick', disabled: loading.has(retailer), onclick: () => pick(retailer) },
            loading.has(retailer) ? 'Loading stores…' : unavailable ? `Retry ${NAMES[retailer]}` : name ? 'Change store' : `Choose your ${NAMES[retailer]}`,
          ),
          (ready || (failed.size > 0 && name)) &&
            el(
              'button',
              {
                class: 'start',
                onclick: () => {
                  close();
                  start(retailer);
                },
              },
              `Start at ${NAMES[retailer]} →`,
            ),
        ),
      );
    });
    box.replaceChildren(
      el(
        'div',
        { class: 'hello' },
        el('img', { src: '../../assets/icon.svg', alt: 'GCC' }),
        el('h1', {}, failed.size ? 'Choose where to start' : 'Choose your two stores'),
        el('p', {}, failed.size === RETAILERS.length ? 'Store lists are unavailable. You can still open GCC and try again later.'
          : failed.size ? 'Start with the available store. You can choose the other location later in Settings.'
          : 'GCC compares prices between them, so pick the ones you would shop at. You can change them later.'),
        failed.size > 0 && !ready && !RETAILERS.some(storeName) &&
          el(
            'button',
            {
              class: 'link skip',
              onclick: () => {
                skipped = true;
                draw(true);
              },
            },
            'Skip store selection for now',
          ),
      ),
      el('div', { class: 'choices' }, choices),
    );
    if (!moveOn) return;
    // The picker may have closed without having said so yet, leaving this switched off.
    syncInert();
    const nextStore = skipped ? null : box.querySelector('.pick');
    (nextStore ?? box.querySelector('.start') ?? box.querySelector('.skip'))?.focus();
  }

  box.hidden = false;
  syncInert();
  draw(true);
}

// ---------------------------------------------------------------- data export

export function createDataDialog() {
  const dialog = $('#data');
  const progress = {};
  let status = null;
  let exporting = '';
  let request = 0;

  async function refresh() {
    const ticket = ++request;
    const fresh = await call('catalogueStatus');
    if (ticket !== request) return;
    status = fresh;
    render();
  }

  async function download(retailer) {
    progress[retailer] = { done: 0, steps: 1, label: 'Starting', count: 0 };
    status[retailer].running = true;
    render();
    try {
      const result = await call('downloadCatalogue', retailer);
      toast(`${NAMES[retailer]}: saved ${result.count.toLocaleString()} products`);
    } catch (error) {
      toast(`${NAMES[retailer]} download: ${error.message}`);
    }
    delete progress[retailer];
    await refresh().catch((error) => toast(error.message));
  }

  function updateExports() {
    const ready = RETAILERS.some((retailer) => status?.[retailer].count);
    for (const button of dialog.querySelectorAll('.exports button')) {
      const format = button.dataset.format;
      button.disabled = !ready || Boolean(exporting);
      setText(button, exporting === format ? `Exporting ${format.toUpperCase()}…` : `Export ${format.toUpperCase()}`);
    }
  }

  async function exportAs(format) {
    if (exporting) return;
    exporting = format;
    updateExports();
    try {
      const result = await call('exportCatalogue', format);
      if (result) toast(`Saved ${result.count.toLocaleString()} products to ${result.filePath}`);
    } catch (error) {
      toast(error.message);
    } finally {
      exporting = '';
      updateExports();
    }
  }

  const progressText = (step) => step ? `${step.label}: ${step.count.toLocaleString()} products` : 'Downloading…';

  function render() {
    if (!dialog.open || !status) return;
    const top = dialog.querySelector('.db')?.scrollTop ?? 0;
    const focused = document.activeElement?.closest('.download')?.dataset.retailer;
    dialog.replaceChildren(
      el('div', { class: 'dh' }, el('b', {}, 'Data & export'), closeButton(dialog)),
      el(
        'div',
        { class: 'db' },
        el('p', { class: 'note' }, 'Download every product a store lists, with today’s prices, and save it as a spreadsheet or JSON.'),
        RETAILERS.map((retailer) => {
          const saved = status[retailer];
          const step = progress[retailer];
          return el(
            'section',
            { class: 'download', 'data-retailer': retailer },
            el('h3', {}, NAMES[retailer]),
            el('p', { class: 'note' }, saved.count ? `${saved.count.toLocaleString()} products from ${saved.store}, ${new Date(saved.downloadedAt).toLocaleString('en-NZ')}` : 'Not downloaded yet. Takes a few minutes.'),
            saved.warnings.length ? el('p', { class: 'warn' }, `${saved.warnings.length} categories may be incomplete.`) : null,
            saved.running
              ? el(
                  'div',
                  {},
                  el('progress', { max: step?.steps || 1, value: step?.done ?? 0, 'aria-label': `${NAMES[retailer]} download` }),
                  el('p', { class: 'note downloadStep' }, progressText(step)),
                  el('button', { class: 'plain', onclick: () => call('cancelDownload', retailer) }, 'Cancel'),
                )
              : el('button', { class: 'solid', onclick: () => download(retailer) }, saved.count ? 'Download again' : 'Download'),
          );
        }),
        el('div', { class: 'row exports' }, ['csv', 'json'].map((format) =>
          el('button', { class: 'plain', 'data-format': format, onclick: () => exportAs(format) }))),
      ),
    );
    updateExports();
    dialog.querySelector('.db').scrollTop = top;
    if (focused) section(focused)?.querySelector('button')?.focus({ preventScroll: true });
  }

  const section = (retailer) => [...dialog.querySelectorAll('.download')].find((node) => node.dataset.retailer === retailer);
  window.gcc.onProgress((update) => {
    progress[update.retailer] = update;
    // Progress can arrive hundreds of times. Leave the scroll position,
    // focused Cancel button and other store's controls in place.
    if (!dialog.open) return;
    const row = section(update.retailer);
    const bar = row?.querySelector('progress');
    if (!bar) return;
    bar.max = update.steps || 1;
    bar.value = update.done;
    setText(row.querySelector('.downloadStep'), progressText(update));
  });

  return () => {
    dialog.replaceChildren(el('div', { class: 'dh' }, el('b', {}, 'Data & export'), closeButton(dialog)));
    openDialog(dialog);
    refresh().catch((error) => toast(error.message));
  };
}
