// Product page, store picker, first-run welcome and data export.

import { priceGap, sameAs, unitGap } from '../core/compare.js';
import { dealText } from '../core/pricing.js';
import { CLEARANCE } from '../core/shops.js';
import { inUnit, shownUnitPrice } from '../core/units.js';
import { showHistory } from './history.js';
import { openDialog, syncInert } from './modal.js';
import { $, NAMES, RETAILERS, call, dollars, el, icon, isOutage, picture, price, shopName, toast } from './ui.js';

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
  const same = sameAs(product, entry);
  const [here, there] = [NAMES[product.retailer], NAMES[other]];
  const gap = same ? priceGap(product.priceCents, entry.product.priceCents, here, there) : unitGap(product, entry.product, here, there);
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
        el('small', {}, entry.sameBarcode ? 'Same barcode' : same ? 'Same brand, size and name' : 'Similar, check the size'),
        el('span', {}, entry.product.name),
        el('small', {}, metaFor(entry.product)),
      ),
      el('b', {}, dollars(entry.product.priceCents)),
    ),
    el('div', { class: 'matchFoot' }, gap ? el('strong', { class: 'gap' }, gap.text) : el('span'), trolley.control(entry.product)),
  );
}

/**
 * `storeNote` warns when the other store's prices are not from the shopper's own.
 * `viewing` is the store being shopped at, which a product need not be from.
 */
export function createDetail({ trolley, shopAt, storeNote = () => null, viewing = () => null }) {
  let ticket = 0;

  async function open(product) {
    const mine = ++ticket;
    const dialog = $('#detail');
    // Clearance stock has no match to compare with.
    const clearance = product.retailer === CLEARANCE;
    const other = product.retailer === 'woolworths' ? 'newworld' : 'woolworths';
    const gallery = el('div', { class: 'gallery' }, picture(product.image, product.name));
    const barcode = el('span', {}, product.barcode ? `Barcode ${product.barcode}` : '');
    const size = el('p', { class: 'note' });
    // Held from the start, so the other store's price has its place while it is looked for.
    const heading = () => [el('h3', {}, `At ${NAMES[other]}`), storeNote(other, () => open(product))];
    const compare = !clearance && el('section', { class: 'compare' }, heading(), el('p', { class: 'note' }, 'Looking…'));
    const history = el('section', { class: 'history' });
    const body = el('div', {}, el('p', { class: 'note' }, 'Loading details…'));
    const flag = flagFor(product);
    // The store prices loose things by weight, so history and the other store are looked at that way.
    const weighed = inUnit(product, true);
    const current = viewing();
    const elsewhere = Boolean(current) && product.retailer !== current;
    // A trolley not on screen is read first, so + adds to what is already in it.
    const adder = el('div', { class: 'adder' });
    if (elsewhere) trolley.ensure(product.retailer).then(() => adder.replaceChildren(trolley.control(product))).catch((error) => toast(error.message));
    else adder.append(trolley.control(product));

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
        compare,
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
    openDialog(dialog);
    dialog.querySelector('.db').scrollTop = 0;
    if (history) showHistory(history, weighed);

    let code = product.barcode;
    try {
      const detail = await call('detail', product.retailer, product.id);
      if (mine !== ticket) return;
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
      if (mine !== ticket) return;
      body.replaceChildren(el('p', { class: 'warn' }, `Details unavailable: ${error.message}`));
    }

    if (clearance) return;
    try {
      const found = await call('counterpart', weighed, code);
      if (mine !== ticket) return;
      const exact = found.filter((entry) => entry.sameBarcode);
      const shown = exact.length ? exact : found.slice(0, 2);
      if (shown.length) await trolley.ensure(other);
      if (mine !== ticket) return;
      compare.replaceChildren(
        // A heading with no warning leaves an empty slot, which must not be written out.
        ...heading().filter(Boolean),
        ...(shown.length ? shown.map((entry) => matchRow({ ...weighed, barcode: code }, entry, { trolley, open })) : [el('p', { class: 'note' }, 'Nothing similar found.')]),
      );
    } catch (error) {
      if (mine !== ticket) return;
      compare.replaceChildren(
        ...heading().filter(Boolean),
        isOutage(error.message)
          ? el('p', { class: 'note' }, `${NAMES[other]} isn’t answering right now, so prices can’t be compared.`)
          : el('p', { class: 'warn' }, `Could not check ${NAMES[other]}: ${error.message}`),
      );
    }
  }

  return open;
}

// ---------------------------------------------------------------- store picker

export function openPicker({ retailer, stores, selected, anyStore = true, onPick }) {
  const dialog = $('#picker');
  const all = [...(anyStore && retailer === 'woolworths' ? [{ id: '', name: 'No particular store', address: 'Prices for the website’s default area' }] : []), ...stores];
  const emptyNote = el('p', { class: 'note', hidden: true }, stores.length ? 'No store matches that.' : 'The store list could not be loaded. Check your connection and try again.');
  // Build store buttons once and toggle `hidden` on keystroke instead of rebuilding 200 DOM nodes per key.
  const entries = all.map((store) => ({
    haystack: `${store.name} ${store.address}`.toLowerCase(),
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
  const list = el('div', { class: 'storeList' }, entries.map((entry) => entry.node), emptyNote);
  const filter = el('input', { type: 'search', placeholder: 'Type a suburb, town or street', autofocus: true });
  const draw = () => {
    const words = filter.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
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
    emptyNote.hidden = shown > 0;
  };
  filter.addEventListener('input', draw);
  dialog.dataset.retailer = retailer;
  dialog.replaceChildren(el('div', { class: 'dh' }, el('b', {}, `Choose your ${NAMES[retailer]}`), closeButton(dialog)), filter, list);
  draw();
  openDialog(dialog);
  filter.focus();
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
export function showWelcome({ storeName, pickStore, start }) {
  const box = $('#welcome');
  let stuck = false; // a store list would not load, so there is a way past it
  let skipped = false;
  const loading = new Set();

  const close = () => {
    box.hidden = true;
    syncInert();
  };

  async function pick(retailer) {
    loading.add(retailer);
    draw();
    const loaded = await pickStore(retailer, () => draw(true));
    loading.delete(retailer);
    stuck ||= !loaded;
    draw();
  }

  /** `moveOn` puts the keyboard on what there is to do next. */
  function draw(moveOn = false) {
    const ready = skipped || RETAILERS.every((retailer) => storeName(retailer));
    const choices = RETAILERS.map((retailer) => {
      const name = storeName(retailer);
      return el(
        'div',
        { 'data-retailer': retailer },
        el('b', {}, NAMES[retailer]),
        el('span', {}, name ?? 'No store chosen yet'),
        el(
          'p',
          { class: 'row' },
          el(
            'button',
            { class: name ? 'change' : 'pick', disabled: loading.has(retailer), onclick: () => pick(retailer) },
            loading.has(retailer) ? 'Loading stores…' : name ? 'Change store' : `Choose your ${NAMES[retailer]}`,
          ),
          ready &&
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
        el('img', { src: 'logo.svg', alt: 'GCC' }),
        el('h1', {}, 'Choose your two stores'),
        el('p', {}, 'GCC compares prices between them, so pick the ones you would shop at. You can change them later.'),
        stuck &&
          !ready &&
          el(
            'button',
            {
              class: 'link skip',
              onclick: () => {
                skipped = true;
                draw(true);
              },
            },
            'A store list won’t load. Carry on without it',
          ),
      ),
      el('div', { class: 'choices' }, choices),
    );
    if (!moveOn) return;
    // The picker may have closed without having said so yet, leaving this switched off.
    syncInert();
    (box.querySelector('.pick') ?? box.querySelector('.start'))?.focus();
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

  async function refresh() {
    status = await call('catalogueStatus');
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
    await refresh();
  }

  async function exportAs(format) {
    try {
      const result = await call('exportCatalogue', format);
      if (result) toast(`Saved ${result.count.toLocaleString()} products to ${result.filePath}`);
    } catch (error) {
      toast(error.message);
    }
  }

  function render() {
    if (!dialog.open || !status) return;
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
                  el('progress', { max: step?.steps ?? 1, value: step?.done ?? 0 }),
                  el('p', { class: 'note' }, step ? `${step.label}: ${step.count.toLocaleString()} products` : 'Downloading…'),
                  el('button', { class: 'plain', onclick: () => call('cancelDownload', retailer) }, 'Cancel'),
                )
              : el('button', { class: 'solid', onclick: () => download(retailer) }, saved.count ? 'Download again' : 'Download'),
          );
        }),
        el('div', { class: 'row' }, el('button', { class: 'plain', onclick: () => exportAs('csv') }, 'Export CSV'), el('button', { class: 'plain', onclick: () => exportAs('json') }, 'Export JSON')),
      ),
    );
  }

  window.gcc.onProgress((update) => {
    progress[update.retailer] = update;
    render();
  });

  return () => {
    dialog.replaceChildren(el('div', { class: 'dh' }, el('b', {}, 'Data & export'), closeButton(dialog)));
    openDialog(dialog);
    refresh().catch((error) => toast(error.message));
  };
}
