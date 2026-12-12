// Lists and comparisons specify the total wanted, including what's already in the trolley.
import { totalCents } from './pricing.js';
import { nearestQuantity, quantityIn } from './units.js';

export function additions(lines, items) {
  const after = new Map(lines.map((line) => [line.product.id, line]));
  const wanted = new Map();
  for (const { product, quantity } of items) {
    const prior = wanted.get(product.id);
    const unit = prior?.product ?? product;
    wanted.set(product.id, { product: unit, quantity: (prior?.quantity ?? 0) + quantityIn(product, quantity, Boolean(unit.perKg)) });
  }
  const changes = [];
  for (const { product, quantity } of wanted.values()) {
    const current = after.get(product.id);
    const held = current ? quantityIn({ ...product, perKg: current.product.perKg }, current.quantity, Boolean(product.perKg)) : 0;
    const target = nearestQuantity(product, quantity);
    if (held >= target) continue;
    const change = { product, quantity: target, held };
    after.set(product.id, change);
    changes.push(change);
  }
  return { changes, extra: totalCents([...after.values()]) - totalCents(lines) };
}

// Mirror the trolley's exchange, including a replacement already in the
// trolley. Keeping one line per product matters for quantity limits.
export function swappedLines(lines, from, choice) {
  const { product, quantity } = choice;
  const after = [];
  let wanted = quantity;
  for (const line of lines) {
    if (line.product.id === product.id) {
      wanted += quantityIn({ ...product, perKg: line.product.perKg }, line.quantity, Boolean(product.perKg));
    } else if (line.product.id === from.product.id) {
      const left = Number((line.quantity - from.quantity).toFixed(3));
      if (left > 0) after.push({ product: line.product, quantity: left });
    } else after.push(line);
  }
  after.push({ product, quantity: Number(wanted.toFixed(3)) });
  return after;
}

// Price successive swaps together. A shared deal can be earned or lost only
// once, and two replacements can take the same product past a special's limit.
export function planSwaps(ranked, lines, target = Infinity) {
  let total = lines && totalCents(lines);
  const plan = [];
  for (const { entry, choice } of ranked) {
    let savedCents = choice.savedCents;
    if (lines) {
      const after = swappedLines(lines, entry.found.from, choice);
      const next = totalCents(after);
      savedCents = total - next;
      if (savedCents <= 0) continue;
      lines = after;
      total = next;
    }
    plan.push({ entry, choice: { ...choice, savedCents } });
    target -= savedCents;
    if (target <= 0) return plan;
  }
  return target === Infinity ? plan : [];
}

// Try the largest outright savings first, excluding offers that trade quantity for cost.
export function budgetPlan(entries, over, lines) {
  if (!(over > 0)) return [];
  const ranked = entries.map((entry) => ({
    entry,
    choice: entry.found.options.filter((option) => option.kind === 'save').sort((a, b) => b.savedCents - a.savedCents)[0],
  })).filter(({ choice }) => choice?.savedCents > 0).sort((a, b) => b.choice.savedCents - a.choice.savedCents);
  return planSwaps(ranked, lines, over);
}

// A compact receipt of confirmed prices. Only compare like quantities and units.
export function receipt(lines) {
  return lines.filter(({ product, totalCents }) => !product.stalePrice && product.inStock !== false && totalCents > 0)
    .map(({ product, quantity, totalCents }) => [product.id, Boolean(product.perKg), quantity, totalCents]);
}

export function priceChanges(before, lines) {
  const totals = new Map(before.map(([id, kg, quantity, cents]) => [id, { kg, quantity, cents }]));
  const changes = [];
  for (const [id, kg, quantity, cents] of receipt(lines)) {
    const old = totals.get(id);
    if (old?.kg === kg && old.quantity === quantity && old.cents !== cents) changes.push({ id, was: old.cents, cents });
  }
  return changes;
}
