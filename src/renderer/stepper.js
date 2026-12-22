// The − amount + control. Press for one step, hold to keep going, or select the
// amount and type another. Used in the trolley, on the shelves and in lists.

import { nearestQuantity, parseQuantity } from '../core/units.js';
import { amount, el, toast } from './ui.js';

const HOLD_AFTER = 450;
const HOLD_EVERY = 90;
const round = (quantity) => Number(quantity.toFixed(3));

/** Only replays the number transition when the displayed amount changes. */
export function showCount(node, value) {
  if (node.textContent !== value) node.replaceChildren(el('span', {}, value));
}

/**
 * `product` and `quantity` are asked each time they are needed: the product as it
 * is being bought, and how much of it. `press(direction)` is one step. `set` is
 * given an amount that was typed or held for; `removable` lets that be none.
 */
export function createStepper({ product, quantity, press, set, removable = true, soft = false }) {
  let editing = null; // the text box, while an amount is being typed
  let draft = null; // the amount reached so far while a button is held

  const count = el('b', { role: 'button', tabIndex: 0, title: 'Type an amount', onclick: edit, onkeydown: (event) => {
    if (editing || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    edit();
  } });

  function edit() {
    if (editing) return;
    const item = product();
    const before = quantity();
    const input = el('input', {
      type: 'text',
      inputMode: 'decimal',
      autocomplete: 'off',
      maxLength: 8,
      value: String(round(before)),
      'aria-label': `Amount of ${item.name}${item.perKg ? ', in kg' : ''}`,
      onblur: () => finish(true),
      onkeydown: (event) => {
        if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
        event.preventDefault();
        event.stopPropagation(); // Escape is for this box, not the panel it is in.
        finish(event.key === 'Enter');
      },
    });
    function finish(save) {
      if (editing !== input) return;
      const text = input.value.trim();
      const focused = document.activeElement === input;
      editing = null;
      count.replaceChildren();
      node.refresh();
      if (focused) count.focus({ preventScroll: true });
      if (!save || !text) return;
      const typed = parseQuantity(item, text);
      if (typed === null || (!typed && !removable)) return toast(item.perKg ? 'Enter an amount, like 1.5 or 750g' : 'Enter a number, like 3');
      const next = typed && nearestQuantity(item, typed);
      if (next === round(before)) return;
      if (next && Math.abs(next - typed) > 0.0005) {
        toast(item.perKg ? `The nearest amount sold is ${amount(item, next)}.` : `Rounded to ${amount(item, next)}.`);
      }
      return set(next);
    }
    editing = input;
    count.replaceChildren(input, item.perKg ? ' kg' : '');
    input.focus({ preventScroll: true });
    input.select();
  }

  function button(direction, sign) {
    let timer = 0;
    let skip = false; // the click that ends a hold
    function repeat() {
      const item = product();
      const next = round((draft ?? quantity()) + direction * item.qtyStep);
      // Holding − stops at the least that can be bought, so nothing is removed by accident.
      if (next < item.qtyMin - 0.0001) return;
      draft = next;
      showCount(count, amount(item, next));
      timer = setTimeout(repeat, HOLD_EVERY);
    }
    // The store is only told where it ended up, not every step on the way.
    function release(event) {
      clearTimeout(timer);
      if (draft === null) return;
      const reached = draft;
      draft = null;
      skip = event.type === 'pointerup';
      if (reached !== round(quantity())) set(reached);
    }
    const made = el('button', {
      type: 'button',
      onclick: () => {
        if (skip) return (skip = false);
        return press(direction);
      },
      onpointerdown: (event) => {
        if (event.button) return;
        skip = false;
        clearTimeout(timer);
        timer = setTimeout(repeat, HOLD_AFTER);
      },
    }, sign);
    for (const type of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) made.addEventListener(type, release);
    return made;
  }

  const less = button(-1, '−');
  const more = button(1, '+');
  const node = el('span', { class: soft ? 'step soft' : 'step' }, less, count, more);
  const label = (target, text) => target.getAttribute('aria-label') !== text && target.setAttribute('aria-label', text);
  node.refresh = () => {
    const item = product();
    const now = quantity();
    label(more, `Add more ${item.name}`);
    label(less, removable && round(now - item.qtyStep) < item.qtyMin - 0.0001 ? `Remove ${item.name}` : `Less ${item.name}`);
    label(count, `${amount(item, now)} of ${item.name}. Type an amount`);
    if (!editing && draft === null) showCount(count, amount(item, now));
  };
  node.refresh();
  return node;
}
