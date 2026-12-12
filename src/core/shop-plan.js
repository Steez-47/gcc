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

// Taking the largest outright savings first reaches the target in the fewest
// changes at the quoted prices. Exclude offers that trade quantity for cost.
export function budgetPlan(entries, over) {
  if (!(over > 0)) return [];
  const ranked = entries.map((entry) => ({
    entry,
    choice: entry.found.options.filter((option) => option.kind === 'save').sort((a, b) => b.savedCents - a.savedCents)[0],
  })).filter(({ choice }) => choice?.savedCents > 0).sort((a, b) => b.choice.savedCents - a.choice.savedCents);
  for (const [index, { choice }] of ranked.entries()) {
    over -= choice.savedCents;
    if (over <= 0) return ranked.slice(0, index + 1);
  }
  return [];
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
