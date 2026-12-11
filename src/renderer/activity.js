// What the assistant is up to while an answer is on its way: the step it is on,
// each thing it is looking for, and the products it turns up, passing by on a shelf.

import { el, icon, picture, setText } from './ui.js';

const STEPS = {
  search_products: { icon: 'search', say: 'Searching the shelves', shelf: true, hunts: ({ queries }) => [...new Set(queries.map((query) => query.trim()).filter(Boolean))].slice(0, 8) },
  list_aisles: { icon: 'aisle', say: 'Looking at the aisles' },
  browse_aisle: { icon: 'aisle', say: 'Walking down the aisle', shelf: true, hunts: ({ aisle, department }) => [aisle ?? department ?? 'Specials'] },
  product_details: { icon: 'list', say: 'Reading the label' },
  shopping_habits: { icon: 'usual', say: 'Checking what you usually buy', shelf: true, hunts: () => ['Your usual shop'] },
  view_trolley: { icon: 'basket', say: 'Looking in your trolley', shelf: true, hunts: () => ['Your trolley'] },
  find_cheaper_swaps: { icon: 'special', say: 'Hunting for cheaper swaps', shelf: true, hunts: () => ['Cheaper swaps'] },
  compare_stores: { icon: 'special', say: 'Checking the other stores', shelf: true, hunts: () => ['The same things elsewhere'] },
  read_recipe: { icon: 'list', say: 'Reading the recipe', hunts: () => ['The recipe'] },
  suggest_items: { icon: 'basket', say: 'Putting it together' },
};
const TILES = 36; // on the shelf at most
const GHOSTS = 10; // empty places while the shelf is being filled
const PACE = 80; // ms between products arriving

const still = window.matchMedia('(prefers-reduced-motion: reduce)');
const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

/**
 * Brings a new node in once. (A CSS animation would play again every time the
 * page is shown.)
 */
export function enter(node, delay = 0, from = 'translateY(10px)') {
  if (!still.matches) node.animate([{ opacity: 0, transform: from }, { opacity: 1, transform: 'none' }], { duration: 360, delay, easing: EASE, fill: 'backwards' });
  return node;
}

export function createActivity() {
  const orb = el('span', { class: 'aiOrb', 'aria-hidden': 'true' });
  const say = el('p', { class: 'aiSay' });
  const count = el('span', { class: 'aiSeen', 'aria-hidden': 'true' });
  const hunts = el('ul', { class: 'aiHunts', 'aria-hidden': 'true' });
  const track = el('div', { class: 'aiTrack' });
  const shelf = el('div', { class: 'aiShelf', 'aria-hidden': 'true', hidden: true }, track, el('span', { class: 'aiBeam' }), el('span', { class: 'aiLens' }, icon('search')));
  const node = el('div', { class: 'aiWork' }, el('div', { class: 'aiNow' }, orb, say, count), hunts, shelf);

  const running = new Map(); // call id -> tool name
  const chips = new Map(); // call id and what it looks for -> chip
  const seen = new Set(); // product ids
  const queue = []; // products waiting to go on the shelf
  let tiles = [];
  let timer = null;
  let steps = 0;
  let suggested = false;
  let glyph = '';

  function speak() {
    const names = [...running.values()];
    const name = names.includes('search_products') ? 'search_products' : names.at(-1);
    const text = name ? (STEPS[name]?.say ?? 'Working') : suggested ? 'Wrapping up' : seen.size ? 'Choosing the best of them' : steps ? 'Thinking it over' : 'Thinking';
    const next = name ? (STEPS[name]?.icon ?? 'spark') : 'spark';
    if (next !== glyph) orb.replaceChildren(icon((glyph = next)));
    if (say.textContent !== `${text}…`) say.replaceChildren(el('span', {}, `${text}…`));
    node.classList.toggle('busy', running.size > 0);
  }

  const ghosts = () => [...track.querySelectorAll('.aiGhost')];

  function openShelf() {
    shelf.hidden = false;
    for (let i = ghosts().length; i < GHOSTS; i++) track.append(el('span', { class: 'aiTile aiGhost' }));
  }

  /** Once nothing is on its way: no empty places, and no empty shelf. */
  function tidy() {
    if (running.size || queue.length) return;
    for (const ghost of ghosts()) ghost.remove();
    if (!tiles.length) shelf.hidden = true;
  }

  /** Slides the shelf along so the newest product is in view. */
  function follow() {
    const last = tiles.at(-1);
    const over = last ? last.offsetLeft + last.offsetWidth - shelf.clientWidth + 40 : 0;
    track.style.transform = `translateX(${-Math.max(0, over)}px)`;
    shelf.classList.toggle('rolling', over > 0);
  }

  function place() {
    const product = queue.shift();
    if (!product) {
      timer = null;
      return tidy();
    }
    const image = picture(product.image, '', 64);
    image.loading = 'eager';
    const tile = el('span', { class: 'aiTile', title: product.name }, image);
    const ghost = ghosts()[0];
    if (ghost) ghost.replaceWith(tile);
    else track.append(tile);
    enter(tile, 0, 'translateY(-16px) scale(0.7)');
    tiles.push(tile);
    follow();
    timer = setTimeout(place, still.matches ? 0 : PACE);
  }

  function chipFor(id, label) {
    const key = `${id}:${label}`;
    let chip = chips.get(key);
    if (!chip) {
      chip = { id, node: el('li', { class: 'aiHunt' }, icon('search'), el('span', {}, label), el('small', {})) };
      chips.set(key, chip);
      hunts.append(chip.node);
      enter(chip.node, (chips.size % 8) * 60, 'scale(0.7)');
    }
    return chip;
  }

  function finish(chip, failed, total) {
    if (chip.over) return;
    chip.over = true;
    chip.node.classList.add(failed ? 'failed' : 'done');
    chip.node.firstChild.replaceWith(icon(failed ? 'close' : 'check'));
    if (total) setText(chip.node.lastChild, String(total));
  }

  speak();

  return {
    node,
    /** A tool has started. */
    tool({ id, name, args }) {
      const step = STEPS[name];
      node.hidden = false;
      steps++;
      running.set(id, name);
      for (const label of step?.hunts?.(args) ?? []) chipFor(id, label);
      if (step?.shelf) openShelf();
      speak();
    },
    /** Products have turned up, perhaps for one of several searches. */
    found({ id, query, failed, total, products }) {
      for (const [key, chip] of chips) if (chip.id === id && (!query || key === `${id}:${query}`)) finish(chip, failed, total);
      for (const product of products) {
        if (seen.has(product.id)) continue;
        seen.add(product.id);
        if (product.image && tiles.length + queue.length < TILES) queue.push(product);
      }
      if (seen.size) {
        setText(count, `${seen.size} ${seen.size === 1 ? 'product' : 'products'}`);
        if (!still.matches) count.animate([{ transform: 'scale(1.25)' }, { transform: 'none' }], { duration: 260, easing: EASE });
      }
      if (queue.length) {
        shelf.hidden = false;
        if (!timer) place();
      }
    },
    /** A tool has finished. */
    done({ id, failed }) {
      running.delete(id);
      for (const chip of chips.values()) if (chip.id === id) finish(chip, failed);
      tidy();
      speak();
    },
    /** The suggestions are on screen, so the search for them can be put away. */
    settle() {
      suggested = true;
      clearTimeout(timer);
      timer = null;
      queue.length = 0;
      tiles = [];
      chips.clear();
      hunts.replaceChildren();
      track.replaceChildren();
      track.style.transform = '';
      shelf.classList.remove('rolling');
      shelf.hidden = true;
      setText(count, '');
      speak();
    },
    /** Out of the way while words are coming in. */
    pause() {
      node.hidden = true;
    },
    remove() {
      clearTimeout(timer);
      queue.length = 0;
      node.remove();
    },
  };
}
