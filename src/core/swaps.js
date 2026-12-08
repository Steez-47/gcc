// Finds a cheaper way to buy the same kind of thing. "Cheaper" is by unit price,
// and the rules lean cautious: a missed swap costs little, a wrong one is
// annoying.

import { nameTokens } from './match.js';
import { totalCents } from './pricing.js';
import { parseSize } from './units.js';

const WORTH_IT = 0.9; // at least 10% cheaper per unit

/** If either product says this and the other does not, they are not swapped. */
const MUST_AGREE = [
  // diets, allergens and strengths
  /gluten.?free/, /dairy.?free/, /lactose.?free|zero lacto/, /\bdecaf/, /unsalted/, /\b(diet|zero|sugar.?free|no sugar)\b|\bmax\b/,
  /\b(trim|lite|light|skim|low.?fat|reduced fat)\b/, /\b(vegan|plant.?based)\b/, /unsweetened/, /\bgreek\b/, /\ba2\b/, /\bbarista\b/, /\b(uht|long.?life)\b/,
  /\bnuts?\b|\bpeanut|\balmond|\bcashew|\bhazelnut/, /\bsoy\b/, /\boat\b/,
  // forms
  /\bsliced?\b/, /\bgrated\b/, /\bshredded\b/, /\bcrushed\b/, /\bfrozen\b/, /\bsmoked\b/, /\bspread\b/, /\bpowder\b/, /\bcapsules?\b|\bpods\b/,
  /\bbags?\b/, /\bbeans\b/, /\bground\b/, /\binstant\b/, /\bcrumbed\b|\bmarinated\b/, /\bblock\b/,
  /\bpremix|\blatte\b|\bcappuccino\b|\bmocha\b|white coffee|flat white|\d.?in.?1|\bsachets?\b/,
  /\bspaghetti\b/, /\bpenne\b/, /\bspirals?\b/, /\bfettuccine\b/, /\blasagne\b/, /\bmacaroni\b/,
  // cuts
  /\bbreast\b/, /\bthighs?\b/, /\bdrum(stick)?s?\b/, /\bwings?\b/, /\bmince\b/, /\bsteak\b/, /\bfillets?\b/, /\bsausages?\b/,
  // flavours and types
  /\bvanilla\b/, /\bstrawberr/, /\braspberr/, /\bchocolate\b/, /\bcaramel\b/, /\bhoney\b/, /\bcoconut\b/, /\bmango\b/, /\bbanana\b/, /\bpeach/,
  /\blemon\b/, /\borange\b/, /\bapple\b/, /\bmint\b/, /\bberry\b|\bberries\b/, /\bchicken\b/, /\bbeef\b/, /\bpork\b/, /\blamb\b/, /\bbbq\b|barbecue/,
  /\bvinegar\b/, /\bonion\b/, /\bgarlic\b/, /\bcheddar\b/, /\bcheese\b/, /\btasty\b/, /\bcolby\b/, /\bedam\b/, /\bbolognese\b/,
];
/** The cheaper one may add these, but may not lose them. */
const MUST_KEEP = [/free.?range|cage.?free/, /\borganic\b/];

// Words that name a whole aisle, so sharing them says little.
const VAGUE = /^\d|^(style|ply|value|pure|premium|original|classic|breakfast|cereal|jar|can|flavour|flavoured|soft|drink|no)$/;

const ply = (name) => Number(/(\d)\s*ply/i.exec(name)?.[1] ?? 0);
const spelled = (product) => ({ ...product, name: product.name.replace(/corn flakes/i, 'Cornflakes') });

function alike(product, other) {
  const a = product.name.toLowerCase();
  const b = other.name.toLowerCase();
  if (MUST_AGREE.some((rule) => rule.test(a) !== rule.test(b))) return false;
  if (MUST_KEEP.some((rule) => rule.test(a) && !rule.test(b))) return false;
  if (ply(a) && ply(b) < ply(a)) return false;
  // The last words of a name usually say what the thing is.
  const kind = [...nameTokens(spelled(product))].filter((word) => !VAGUE.test(word)).slice(-2);
  const theirs = nameTokens(spelled(other));
  return !kind.length || kind.some((word) => theirs.has(word));
}

const amountOf = (product) => (product.perKg ? null : (parseSize(product.size)?.total ?? null));
const shelfPrice = (product) => product.shelf?.priceCents ?? product.priceCents;

/** Unit price after any deal that buying `quantity` would earn. */
const rate = (product, quantity) => (product.unitPrice.cents * totalCents([{ product, quantity }])) / (shelfPrice(product) * quantity);

/**
 * The best cheaper alternatives to one trolley line, from `candidates`.
 * `savedCents` is what the same amount would save at the cheaper unit price.
 */
export function findSwaps({ product, quantity }, candidates, { count = 2 } = {}) {
  const unit = product.unitPrice;
  if (!unit?.cents || !(shelfPrice(product) > 0)) return [];
  const mine = rate(product, quantity);
  const amount = amountOf(product);
  return candidates
    .flatMap((other) => {
      if (other.id === product.id || other.inStock === false || other.perKg !== product.perKg) return [];
      if (other.unitPrice?.per !== unit.per || !(other.priceCents > 0)) return [];
      const theirs = amountOf(other);
      // A tiny packet or a huge sack is not a swap for what you chose.
      if (amount && theirs && (theirs < amount * 0.4 || theirs > amount * 3)) return [];
      const wanted = product.perKg ? quantity : amount && theirs ? Math.max(1, Math.round((amount * quantity) / theirs)) : quantity;
      const share = rate(other, wanted) / mine;
      return share <= WORTH_IT && alike(product, other) ? [{ other, wanted, share }] : [];
    })
    .sort((a, b) => rate(a.other, a.wanted) - rate(b.other, b.wanted))
    .slice(0, count)
    .map(({ other, wanted, share }) => ({
      product: other,
      quantity: wanted,
      percent: Math.round((1 - share) * 100),
      savedCents: Math.round(totalCents([{ product, quantity }]) * (1 - share)),
      costCents: totalCents([{ product: other, quantity: wanted }]),
    }));
}
