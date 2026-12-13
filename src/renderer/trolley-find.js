// Find within the visible trolley, including products inside closed bundles.
// Moving between matches never filters lines or changes what the total covers.
import { el, icon, setText } from './ui.js';

const normal = (text) => text.normalize('NFKD').replace(/\p{M}|['’]/gu, '').toLowerCase();

export function createTrolleyFind(header, lines) {
  const button = el('button', {
    class: 'findLine', type: 'button', title: 'Find in trolley (Ctrl+F)',
    'aria-label': 'Find in trolley', 'aria-keyshortcuts': 'Control+f Meta+f', onclick: open,
  }, icon('search'));
  const input = el('input', { type: 'text', placeholder: 'Find in trolley', 'aria-label': 'Find a product in this trolley', autocomplete: 'off' });
  const count = el('span', { 'aria-hidden': 'true' });
  const status = el('span', { role: 'status', class: 'matchStatus' });
  const control = (symbol, label, onclick) => el('button', { type: 'button', title: label, 'aria-label': label, onclick }, icon(symbol));
  const previous = control('left', 'Previous match (Shift+Enter)', () => move(-1));
  const next = control('right', 'Next match (Enter)', () => move(1));
  const bar = el('div', { class: 'cartFind', hidden: true, role: 'search', 'aria-label': 'Trolley' },
    input, count, previous, next, control('close', 'Close find (Escape)', () => close(true)), status);
  let context;
  let current = null;
  let origin;

  function open() {
    if (bar.hidden) {
      origin = document.activeElement;
      header.hidden = true;
      bar.hidden = false;
      input.value = '';
      move();
    }
    input.focus();
    input.select();
  }

  function close(focus = false) {
    if (bar.hidden) return;
    header.hidden = false;
    bar.hidden = true;
    current?.classList.remove('found');
    if (focus) {
      const fallback = origin?.isConnected && !origin.hidden ? origin : header.lastChild;
      (current?.querySelector('.thumb') ?? fallback).focus({ preventScroll: true });
    }
    current = origin = null;
    input.value = '';
    setText(count, '');
    setText(status, '');
  }

  function move(direction = 0, reset = false) {
    const words = normal(input.value).trim().split(/\s+/).filter(Boolean);
    const matches = words.length ? [...lines.querySelectorAll('.ln')].filter((row) => {
      const name = normal(row.querySelector('.lnName').textContent);
      return words.every((word) => name.includes(word));
    }) : [];
    const at = reset ? -1 : matches.indexOf(current);
    const index = at < 0 ? 0 : (at + direction + matches.length) % matches.length;
    const row = matches[index] ?? null;
    previous.disabled = next.disabled = matches.length < 2;
    setText(count, row ? `${index + 1}/${matches.length}` : words.length ? 'None' : '');
    setText(status, row ? `${index + 1} of ${matches.length}, ${row.querySelector('.lnName').textContent}` : words.length ? 'No matches' : '');
    if (row === current && !direction && !reset) return;
    current?.classList.remove('found');
    current = row;
    if (!row) return;
    const bundle = row.closest('.cartBundle');
    if (bundle) bundle.open = true;
    row.classList.add('found');
    row.scrollIntoView({ block: 'nearest' });
  }

  input.addEventListener('input', () => move(0, true));
  input.addEventListener('keydown', (event) => {
    if (event.isComposing || !['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    move(event.key === 'ArrowUp' || (event.key === 'Enter' && event.shiftKey) ? -1 : 1);
  });
  bar.addEventListener('keydown', (event) => {
    if (event.isComposing || event.key !== 'Escape') return;
    event.preventDefault();
    close(true);
  });

  return {
    button, bar, open, close,
    update(retailer, session, size) {
      button.hidden = size < 6;
      const key = `${retailer}:${session}`;
      if (context !== key || !size) close();
      else if (!bar.hidden) move();
      context = key;
    },
  };
}
