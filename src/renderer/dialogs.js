// Product page, store picker, first-run welcome and data export.

import { dealText } from '../core/pricing.js';
import { showHistory } from './history.js';
import { openDialog } from './modal.js';
import { $, NAMES, RETAILERS, call, dollars, el, icon, isOutage, picture, price, toast } from './ui.js';

export const flagFor = (product) => {
  if (product.inStock === false) return 'Out of stock';
  const card = product.memberOnly ? (product.retailer === 'newworld' ? 'Clubcard' : 'Rewards card') : '';
  // The deal is the news; the card it needs comes after.
  if (product.multibuy) return [dealText(product.multibuy), card].filter(Boolean).join(' · ');
  if (card) return card;
  if (product.promo) return product.promo;
  return product.special ? 'Special' : '';
};

export const metaFor = (product) =>
  [product.perKg ? 'Loose' : product.size, product.unitPrice && `${dollars(product.unitPrice.cents)} / ${product.unitPrice.per}`].filter(Boolean).join(' · ');

export const closeButton = (dialog) => el('button', { class: 'close', onclick: () => dialog.close(), 'aria-label': 'Close' }, icon('close'));

// ---------------------------------------------------------------- product page

/** The store's own record of a product. Long, and rarely read, so it is only written out when opened. */
function rawData(raw) {
  const text = el('pre');
  const section = el('details', { ontoggle: () => section.open && !text.firstChild && (text.textContent = JSON.stringify(raw, null, 2)) }, el('summary', {}, 'Raw data from the store'), text);
  return section;
}

export function createDetail({ trolley, shopAt }) {
  let ticket = 0;

  async function open(product) {
    const mine = ++ticket;
    const dialog = $('#detail');
    const other = product.retailer === 'woolworths' ? 'newworld' : 'woolworths';
    const gallery = el('div', { class: 'gallery' }, picture(product.image, product.name));
    const barcode = el('span', {}, product.barcode ? `Barcode ${product.barcode}` : '');
    // Held from the start, so the other store's price has its place while it is looked for.
    const compare = el('section', { class: 'compare' }, el('h3', {}, `At ${NAMES[other]}`), el('p', { class: 'note' }, 'Looking…'));
    const history = el('section', { class: 'history' });
    const body = el('div', {}, el('p', { class: 'note' }, 'Loading details…'));
    const flag = flagFor(product);

    dialog.dataset.retailer = product.retailer;
    dialog.replaceChildren(
      el('div', { class: 'dh' }, el('b', {}, NAMES[product.retailer]), closeButton(dialog)),
      el(
        'div',
        { class: 'db' },
        el(
          'div',
          { class: 'hero' },
          gallery,
          el('div', { class: 'edge' }),
          el(
            'div',
            { class: 'facts' },
            el(
              'div',
              { class: 'ticket' },
              flag && el('div', { class: 'flag' }, flag),
              price(product.priceCents, product.perKg ? ' /kg' : ''),
              product.wasCents && el('s', { class: 'old' }, dollars(product.wasCents)),
            ),
            el('h2', {}, product.name),
            el('p', { class: 'note' }, metaFor(product)),
          ),
        ),
        compare,
        el(
          'p',
          { class: 'note row' },
          barcode,
          el('button', { class: 'link', onclick: () => call('openShopPage', product.url ?? '').catch((error) => toast(error.message)), hidden: !product.url }, 'Open on website ↗'),
        ),
        history,
        body,
      ),
      el(
        'div',
        { class: 'addBar' },
        el('span', {}, price(product.priceCents, product.perKg ? ' /kg' : ''), el('small', { class: 'ell' }, metaFor(product))),
        trolley.control(product),
      ),
    );
    openDialog(dialog);
    dialog.querySelector('.db').scrollTop = 0;
    showHistory(history, product);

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

    try {
      const found = await call('counterpart', product, code);
      if (mine !== ticket) return;
      const exact = found.filter((entry) => entry.sameBarcode);
      const shown = exact.length ? exact : found.slice(0, 2);
      compare.replaceChildren(
        el('h3', {}, `At ${NAMES[other]}`),
        ...(shown.length
          ? shown.map((entry) =>
              el(
                'button',
                { class: 'match', 'data-retailer': other, onclick: () => shopAt(other, entry.product) },
                picture(entry.product.image, '', 52),
                el(
                  'span',
                  {},
                  el('small', {}, entry.sameBarcode ? 'Same barcode' : 'Similar, check the size'),
                  el('span', {}, entry.product.name),
                  el('small', {}, metaFor(entry.product)),
                ),
                el('b', {}, dollars(entry.product.priceCents)),
              ),
            )
          : [el('p', { class: 'note' }, 'Nothing similar found.')]),
      );
    } catch (error) {
      if (mine !== ticket) return;
      compare.replaceChildren(
        el('h3', {}, `At ${NAMES[other]}`),
        isOutage(error.message)
          ? el('p', { class: 'note' }, `${NAMES[other]} isn’t answering right now, so prices can’t be compared.`)
          : el('p', { class: 'warn' }, `Could not check ${NAMES[other]}: ${error.message}`),
      );
    }
  }

  return open;
}

// ---------------------------------------------------------------- store picker

export function openPicker({ retailer, stores, selected, onPick }) {
  const dialog = $('#picker');
  const all = [...(retailer === 'woolworths' ? [{ id: '', name: 'No particular store', address: 'Prices for the website’s default area' }] : []), ...stores];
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

export function showWelcome(choose) {
  const box = $('#welcome');
  box.replaceChildren(
    el('div', { class: 'hello' }, el('img', { src: 'logo.svg', alt: 'GCC' }), el('h1', {}, 'Where are you shopping?'), el('p', {}, 'You can switch at any time.')),
    el(
      'div',
      { class: 'choices' },
      RETAILERS.map((retailer) =>
        el(
          'button',
          {
            'data-retailer': retailer,
            onclick: () => {
              box.hidden = true;
              choose(retailer);
            },
          },
          el('b', {}, NAMES[retailer]),
          el('span', {}, 'Start shopping →'),
        ),
      ),
    ),
  );
  box.hidden = false;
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
