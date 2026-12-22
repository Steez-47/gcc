// The trolley as a list to take to the shop: copied, printed or saved as a PDF.

import { takeGroups, takeList, takeText } from '../core/takelist.js';
import { SHOP_NAMES } from '../core/shops.js';
import { NAMES, call, dollars, el, setText, toast } from './ui.js';

/** What is printed. It is always the last thing on the page, and only shows on paper. */
function paper() {
  let sheet = document.querySelector('#paper');
  if (!sheet) {
    sheet = el('div', { id: 'paper' });
    document.body.append(sheet);
  }
  return sheet;
}

/** `departments` names the store's departments in its own order, once they are known. */
export function createTake({ open, trolley, state, storeLabel, departments }) {
  return function show() {
    const panel = open('Take your list shopping');
    const { retailer } = panel;
    const lines = trolley.lines(retailer);
    if (!lines.length) {
      panel.body.replaceChildren(el('p', { class: 'note' }, 'Your trolley is empty. Add something, then print or copy it.'));
      return;
    }
    const groups = takeGroups(lines, departments(retailer));
    const shops = [...new Set(lines.map((line) => line.product.shop))].filter(Boolean).map((shop) => SHOP_NAMES[shop]);
    const heading = shops.length ? shops.join(' and ') : [NAMES[retailer], storeLabel(retailer)].filter(Boolean).join(' ');
    const today = new Date().toLocaleDateString('en-NZ', { day: 'numeric', month: 'long', year: 'numeric' });
    const count = `${lines.length} ${lines.length === 1 ? 'item' : 'items'}`;
    const prices = el('input', { type: 'checkbox', checked: true, onchange: () => draw() });
    const sheet = el('div', { class: 'takeSheet' });
    const note = () => [today, count, prices.checked && `about ${dollars(trolley.total(retailer))}`].filter(Boolean).join(' · ');

    const page = () => [
      el('header', {}, el('b', {}, heading), el('small', {}, note())),
      ...groups.map(({ title, lines: own }) =>
        el(
          'section',
          {},
          title && el('h3', {}, title),
          el('ul', {}, own.map((line) => el('li', {}, el('i', { 'aria-hidden': 'true' }), el('span', {}, takeText(line)), prices.checked && el('b', {}, dollars(line.totalCents))))),
        ),
      ),
    ];
    const draw = () => sheet.replaceChildren(...page());

    async function copy() {
      const text = takeList({ heading, note: note(), groups, price: prices.checked && dollars });
      try {
        await navigator.clipboard.writeText(text);
        toast('Copied. Paste it into a note or a message to yourself.');
      } catch (error) {
        toast(`Could not copy the list: ${error.message}`);
      }
    }

    /** Puts the list on the page for as long as the printer needs it. There is only one sheet, so one at a time. */
    function output(name, label, busy, look) {
      const button = el('button', { class: look, onclick: async () => {
        const target = paper();
        if (target.firstChild) return;
        target.replaceChildren(...page());
        for (const each of outputs) each.disabled = true;
        setText(button, busy);
        try {
          const said = await call(name, `Shopping list ${heading}`);
          if (said) toast(said);
        } catch (error) {
          toast(error.message);
        } finally {
          target.replaceChildren();
          for (const each of outputs) each.disabled = false;
          setText(button, label);
        }
      } }, label);
      return button;
    }
    const outputs = [output('printPage', 'Print', 'Printing…', 'solid'), output('savePdf', 'Save as PDF', 'Saving…', 'plain')];

    draw();
    panel.body.replaceChildren(
      el('div', { class: 'row takeActions' },
        outputs[0],
        el('button', { class: 'plain', onclick: copy }, 'Copy as text'),
        outputs[1]),
      el('label', { class: 'takePrices' }, prices, 'Show prices'),
      sheet,
      el('p', { class: 'note' }, state.retailer === 'clearance' ? 'Not everything sold online is in the shops.' : 'Grouped the way the store’s website is. The shelves in the shop may be in another order, and shop prices can differ.'),
    );
  };
}
