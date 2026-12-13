// The price history on a product page, and asking to be told about a price.

import { bestRateCents } from '../core/pricing.js';
import { call, centsFrom, dollars, el, toast } from './ui.js';

const WIDTH = 460;
const HEIGHT = 112;
const EDGE = { left: 6, right: 6, top: 10, bottom: 8 };

let dates;
const date = (time) => (dates ??= new Intl.DateTimeFormat('en-NZ', { day: 'numeric', month: 'short' })).format(time);

const shape = (tag, attributes) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
};

/** One price over time, drawn as steps because a price holds until it changes. */
function chart(summary) {
  const { points, lastSeen, since, lowest, highestCents } = summary;
  const span = Math.max(lastSeen - since, 1);
  const range = Math.max(highestCents - lowest.cents, 1);
  const x = (time) => EDGE.left + ((time - since) / span) * (WIDTH - EDGE.left - EDGE.right);
  const y = (cents) => EDGE.top + ((highestCents - cents) / range) * (HEIGHT - EDGE.top - EDGE.bottom);

  let path = `M${x(points[0].time)} ${y(points[0].cents)}`;
  for (const point of points.slice(1)) path += `H${x(point.time)}V${y(point.cents)}`;
  path += `H${x(lastSeen)}`;

  const cross = shape('line', { class: 'cross', y1: 0, y2: HEIGHT, visibility: 'hidden' });
  const svg = shape('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, role: 'img', 'aria-label': `Price between ${dollars(lowest.cents)} and ${dollars(highestCents)} since ${date(since)}` });
  svg.append(
    shape('line', { class: 'grid', x1: 0, x2: WIDTH, y1: y(highestCents), y2: y(highestCents) }),
    shape('line', { class: 'grid', x1: 0, x2: WIDTH, y1: y(lowest.cents), y2: y(lowest.cents) }),
    cross,
    shape('path', { class: 'line', d: path }),
    ...points.map((point) => shape('circle', { class: 'dot', cx: x(point.time), cy: y(point.cents), r: 4 })),
  );

  const tip = el('div', { class: 'tip', hidden: true });
  const plot = el('div', { class: 'plot' }, svg, tip);
  let box = null;
  svg.addEventListener('pointerenter', () => {
    box = svg.getBoundingClientRect();
  });
  svg.addEventListener('pointermove', (event) => {
    box ??= svg.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * WIDTH;
    const time = since + ((at - EDGE.left) / (WIDTH - EDGE.left - EDGE.right)) * span;
    let point = points[0];
    for (let i = points.length - 1; i >= 0; i--) {
      if (points[i].time <= time) {
        point = points[i];
        break;
      }
    }
    const along = Math.min(Math.max(at, EDGE.left), WIDTH - EDGE.right);
    cross.setAttribute('x1', along);
    cross.setAttribute('x2', along);
    cross.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.textContent = `${dollars(point.cents)} from ${date(point.time)}`;
    tip.style.left = `${Math.min(Math.max((along / WIDTH) * 100, 14), 86)}%`;
  });
  svg.addEventListener('pointerleave', () => {
    box = null;
    cross.setAttribute('visibility', 'hidden');
    tip.hidden = true;
  });

  // Keep the full table accessible without building hundreds of hidden cells
  // every time a shopper looks at an item's chart.
  const changes = el('details', {}, el('summary', {}, 'Every price change'));
  changes.addEventListener('toggle', () => {
    if (!changes.open || changes.children.length > 1) return;
    changes.append(el('table', {}, el('tr', {}, el('th', {}, 'From'), el('th', {}, 'Price')), [...points].reverse().map((point) => el('tr', {}, el('td', {}, date(point.time)), el('td', {}, dollars(point.cents))))));
  });
  return el(
    'figure',
    { class: 'priceChart' },
    el('figcaption', {}, el('span', {}, `High ${dollars(highestCents)}`), el('span', {}, `Low ${dollars(lowest.cents)}`), el('span', {}, `Usually ${dollars(summary.usualCents)}`)),
    plot,
    el('div', { class: 'axis' }, el('span', {}, date(since)), el('span', {}, date(lastSeen))),
    changes,
  );
}

/** A suggestion a little under today's price, ending in 9. */
const suggestion = (cents) => ((Math.floor((cents * 0.9) / 10) * 10 + 9) / 100).toFixed(2);

function watcher(product, watch, redraw) {
  const per = product.perKg ? ' a kg' : '';
  const retailer = product.retailer;
  const run = async (name, ...args) => {
    try {
      await call(name, retailer, ...args);
      redraw();
    } catch (error) {
      toast(error.message);
    }
  };
  if (watch) {
    return el(
      'div',
      { class: 'watching' },
      el('span', {}, `Watching for ${dollars(watch.targetCents)}${per} or less`),
      el('button', { class: 'plain', onclick: () => run('removeWatch', product.id) }, 'Stop'),
    );
  }
  const input = el('input', { type: 'text', inputMode: 'decimal', value: suggestion(bestRateCents(product)), 'aria-label': 'Price to wait for', size: 6 });
  return el(
    'form',
    {
      class: 'watching',
      onsubmit: (event) => {
        event.preventDefault();
        const cents = centsFrom(input.value);
        if (!cents) return toast('Enter a price, like 6.50');
        run('setWatch', product, cents);
      },
    },
    el('label', {}, 'Tell me at $', input, `${per} or less`),
    el('button', { class: 'solid', type: 'submit' }, 'Watch price'),
  );
}

export async function showHistory(box, product) {
  const draw = async () => {
    try {
      const { summary, verdict, watch } = await call('priceHistory', product.retailer, product);
      if (!box.isConnected) return;
      box.replaceChildren(
        el('h3', {}, 'Price history here'),
        el('p', { class: `verdict ${verdict.tone}` }, verdict.text),
        ...(summary?.points.length > 1 ? [chart(summary)] : []),
        product.priceCents > 0 ? watcher(product.shelf ? { ...product, ...product.shelf } : product, watch, draw) : '',
        el('p', { class: 'note small' }, 'GCC notes prices as you use it, and checks watched ones every few hours while it is open.'),
      );
    } catch (error) {
      box.replaceChildren(el('p', { class: 'warn' }, `Price history unavailable: ${error.message}`));
    }
  };
  await draw();
}
