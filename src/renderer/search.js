// Suggestions come only from the six recent searches on this computer.
// Typing or removing a suggestion never sends a search to a shop.
import { $, el, icon, searchText } from './ui.js';

const RECENT = 'recentSearches';
const LIMIT = 6;

function read() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT));
    if (!Array.isArray(list)) return [];
    return list.filter((item) => typeof item === 'string' && item.trim()).slice(0, LIMIT);
  } catch {
    return [];
  }
}

export function bindSearch(search) {
  const field = $('#query');
  const form = $('#searchForm');
  const box = $('#recent');
  let recent = read();
  let rendered = [];

  function keep(list) {
    recent = list.slice(0, LIMIT);
    try {
      localStorage.setItem(RECENT, JSON.stringify(recent));
    } catch {
      // The suggestions still work for this window.
    }
  }

  function submit(query) {
    if (!query) return;
    const key = searchText(query);
    keep([query, ...recent.filter((item) => searchText(item) !== key)]);
    box.hidden = true;
    search(query);
  }

  function remove(query, index) {
    const keyboard = box.contains(document.activeElement);
    keep(recent.filter((item) => item !== query));
    show();
    if (!keyboard) return;
    const rows = box.querySelectorAll('.recentRow');
    (rows[Math.min(index, rows.length - 1)] ?? field).focus();
  }

  function show() {
    const text = searchText(field.value.trim());
    const matches = recent.filter((query) => {
      const normal = searchText(query);
      return normal !== text && normal.includes(text);
    });
    if (matches.length === rendered.length && matches.every((query, i) => query === rendered[i])) {
      box.hidden = !matches.length;
      return;
    }
    rendered = matches;
    if (!matches.length) {
      box.replaceChildren();
      box.hidden = true;
      return;
    }
    const clear = el('button', { type: 'button', onclick: () => {
      keep([]);
      field.focus();
      show();
    } }, 'Clear all');
    box.replaceChildren(
      el('header', {}, el('b', {}, 'Recent searches'), clear),
      ...matches.map((query, index) => {
        const forget = () => remove(query, index);
        const choose = el('button', {
          type: 'button', class: 'recentRow', onclick: () => {
            field.blur();
            submit(query);
          },
          onkeydown: (event) => {
            if (event.key !== 'Delete') return;
            event.preventDefault();
            forget();
          },
        }, icon('recent'), el('span', { class: 'ell' }, query));
        return el('div', { class: 'recentItem' }, choose, el('button', {
          type: 'button', class: 'forgetSearch', onclick: forget,
          title: 'Remove from recent searches', 'aria-label': `Remove ${query} from recent searches`,
        }, icon('close')));
      }),
    );
    box.hidden = false;
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submit(field.value.trim());
  });
  for (const type of ['focus', 'click', 'input']) field.addEventListener(type, show);
  // A mouse press in the list should not blur the field before the click.
  box.addEventListener('mousedown', (event) => event.preventDefault());
  form.addEventListener('focusout', (event) => {
    if (!form.contains(event.relatedTarget)) box.hidden = true;
  });
  form.addEventListener('keydown', (event) => {
    if (box.hidden || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      field.focus();
      box.hidden = true;
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const stops = [field, ...box.querySelectorAll('.recentRow')];
    const row = event.target.closest('.recentItem')?.firstChild;
    const at = Math.max(0, stops.indexOf(row));
    stops[(at + (event.key === 'ArrowDown' ? 1 : stops.length - 1)) % stops.length].focus();
  });

  return () => {
    if (document.activeElement === field) show();
    else field.focus();
    field.select();
  };
}
