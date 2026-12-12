// Whether two products are the same kind of thing, judged from their names. The
// rules lean cautious: a missed swap costs little, a wrong one is annoying.
//
// A name is read into `variety` words, which say which one it is (flavour, cut,
// form, strength, diet claim) and must be the same on both, and `kind` words,
// which say what it is and must overlap.

/** Names for the same thing, and phrases that mean something only together. Applied in order. */
const PHRASES = [
  [/\b(weet[ -]?bix|wheat biscuits?)\b/g, ' wheatbiscuit '],
  // Nearly all bacon is smoked, so saying so does not set one apart.
  [/\b(manuka )?smoked\b(?=.*\bbacon\b)/g, ' '],
  [/\b(squeez(e me|e|able|y))\b/g, ' liquid '],
  [/\bfruit (and )?nut\b/g, ' fruitnut '],
  [/\b(less|reduced|low)( added)? sugar and salt\b/g, ' lowsugar lowsalt '],
  [/\b(less|reduced|low)( added)? sugar\b/g, ' lowsugar '],
  [/\bcrumb\b/g, ' crumbed '],
  [/\broll[ -]ons?\b/g, ' rollon '],
  [/\bextra[ -]large\b/g, ' xlarge '],
  [/\b(mini|snacking)\b/g, ' mini '],
  // On these, how absorbent they are is the thing you choose.
  [/\b(super|regular)\b(?=.*\b(tampons?|pads?)\b)/g, ' $1absorbency '],
  [/\brice milk\b/g, ' ricemilk '],
  [/\brice bran\b/g, ' ricebran '],
  [/\bmedium grain\b/g, ' mediumgrain '],
  [/\bshort grain\b/g, ' shortgrain '],
  [/\b(variety|assorted|multipack)\b/g, ' mix '],
  [/\bcorn ?flakes?\b/g, ' cornflake '],
  [/\b(free[ -]range|cage[ -]free)\b/g, ' freerange '],
  [/\bgluten[ -]free\b/g, ' glutenfree '],
  [/\bdairy[ -]free\b/g, ' dairyfree '],
  [/\b(lactose[ -]free|zero lacto)\b/g, ' lactosefree '],
  [/\b(caffeine[ -]free|zero caffeine|decaffeinated)\b/g, ' decaf '],
  [/\b(sugar[ -]free|no (added )?sugar|zero sugar|zero|diet|pepsi max)\b/g, ' sugarfree '],
  [/\b(no added salt|(less|reduced|low)( added)? salt|salt reduced)\b/g, ' lowsalt '],
  [/\b(low|reduced)[ -]fat\b/g, ' lite '],
  [/\b(light blue|light)\b(?! (brown|sparkling))/g, ' lite '],
  [/\b(skim(med)?|non[ -]fat|fat[ -]free|green top)\b/g, ' trim '],
  [/\bplant[ -]based\b/g, ' vegan '],
  [/\b(long[ -]life)\b/g, ' uht '],
  [/\bextra virgin\b/g, ' extravirgin '],
  [/\bextra light\b/g, ' lite '],
  [/\bhigh grade\b/g, ' highgrade '],
  [/\bself[ -]raising\b/g, ' selfraising '],
  [/\bwhole[ -]?meal\b/g, ' wholemeal '],
  [/\bwhole[ -]?grain\b/g, ' wholegrain '],
  [/\bmulti[ -]?grain\b/g, ' multigrain '],
  [/\blong grain\b/g, ' '],
  [/\bblack tea\b/g, ' tea '],
  [/\btea ?bags?\b/g, ' teabag '],
  [/\bearl grey\b/g, ' earlgrey '],
  [/\benglish breakfast\b/g, ' englishbreakfast '],
  [/\bpeanut butter\b/g, ' peanutbutter '],
  [/\bice[ -]?cream\b(?! float)/g, ' icecream '],
  [/\bsour cream\b/g, ' sourcream '],
  [/\bcream cheese\b/g, ' creamcheese '],
  [/\bcream crackers?\b/g, ' creamcracker '],
  [/\bcookies? ?(and|n) ?cream\b/g, ' cookiesncream '],
  [/\bsalt (and )?vinegar\b/g, ' saltvinegar '],
  [/\b(sea salt|ready salted|salted)\b/g, ' '],
  [/\breal fruit\b/g, ' '],
  [/\bhokey ?pokey\b/g, ' hokeypokey '],
  [/\brocky road\b/g, ' rockyroad '],
  [/\bbutter chicken\b/g, ' butterchicken '],
  [/\b(barbecue|barbeque|bar-b-q)\b/g, ' bbq '],
  [/\b(chili|chilly)\b/g, ' chilli '],
  [/\byogurts?\b/g, ' yoghurt '],
  [/\bmayonnaise\b/g, ' mayo '],
  [/\bchoc\b/g, ' chocolate '],
  [/\bfruit drink\b|\bjuice drink\b/g, ' fruitdrink '],
  [/\bsoft drink\b/g, ' softdrink '],
  [/\b(toilet (tissues?|paper|rolls?))\b/g, ' toiletpaper '],
  [/\b(paper|kitchen) towels?\b/g, ' papertowel '],
  [/\bnappy[ -]pants?\b|\bpull[ -]ups?\b/g, ' nappypant '],
  [/\bpasta bake\b/g, ' pastabake '],
  [/\bin (spring ?)?water\b|\bspringwater\b/g, ' inwater '],
  [/\bin ((olive|sunflower|canola|soya?|vegetable) )?oil\b/g, ' inoil '],
  [/\bin brine\b/g, ' inbrine '],
  [/\bin syrup\b/g, ' insyrup '],
  [/\bin (natural |fruit )?juice\b/g, ' '],
  [/\b(2|two)[ -]minute\b/g, ' '],
  [/\banti[ -]?dandruff\b/g, ' antidandruff '],
  [/\bdry shampoo\b/g, ' dryshampoo shampoo '],
  [/\b(2|two)[ -]?in[ -]?(1|one)\b/g, ' twoinone '],
  [/\b3[ -]?in[ -]?1\b/g, ' threeinone '],
  [/\bfront[ -]?loaders?\b/g, ' frontloader '],
  [/\btop[ -]?loaders?\b/g, ' toploader '],
];

const words = (text) => new Set(text.trim().split(/\s+/));

/** Words that say which one it is: both products must have the same ones. */
const VARIETY = words(`
  glutenfree dairyfree lactosefree vegan decaf sugarfree lowsugar lowsalt unsalted unsweetened a2 barista uht greek keto
  lite trim processed superabsorbency regularabsorbency overnight men women kid mini small medium large xlarge

  vanilla chocolate caramel strawberry raspberry blueberry boysenberry berry cranberry cherry blackcurrant apricot peach
  mango banana passionfruit pineapple apple pear orange lemon lime feijoa kiwifruit tropical coconut coffee mocha mint
  honey maple cinnamon ginger toffee hokeypokey rockyroad cookiesncream hazelnut almond cashew peanut walnut pecan
  macadamia pistachio nut seed fruitnut raisin sultana fig date milk dark white brown red raw caster icing demerara mix
  butter lemonade seaweed sweet sour hot

  chicken beef lamb pork bacon ham salmon turkey venison seafood fish bbq smoked smoky vinegar saltvinegar chive onion
  garlic herb basil pepper chilli spicy curry satay teriyaki tandoori tikka korma butterchicken mexican italian thai
  korean japanese indian cheese cheesy mozzarella parmesan pesto mushroom spinach meatlover hawaiian bolognese
  carbonara wasabi truffle manuka

  tasty mild vintage colby edam gouda feta brie camembert haloumi swiss havarti

  breast thigh drumstick drum wing mince steak fillet sausage schnitzel roast chop streaky middle shoulder piece
  diced strip patty meatball crumbed battered marinated precooked

  canola soybean sunflower olive avocado sesame grapeseed vegetable ricebran

  slice sliced grated shredded block crushed chopped whole puree paste frozen dried spread powder capsule pod bean
  ground instant sachet bag pouch loaf jelly gravy liquid tablet gel foam spray wipe bar bite cluster slab can
  smooth crunchy creamed toast sandwich rollon cube dip shaker thickened whipped cooking double single juice nectar fruitdrink cordial
  inwater inoil inbrine insyrup teabag earlgrey englishbreakfast green herbal peppermint chamomile chai
  soy oat ricemilk mediumgrain shortgrain premix latte cappuccino

  spaghetti penne spiral fettuccine lasagne macaroni linguine fusilli rigatoni tagliatelle
  wholemeal wholegrain multigrain rye sourdough highgrade selfraising extravirgin basmati jasmine arborio

  creamcracker pastabake nappypant newborn infant crawler toddler walker junior kitten puppy senior
`);

/**
 * In the household and personal care aisles a scent or flavour is a matter of
 * taste, so only what changes how the thing is used has to match.
 */
const SCENTLESS = /health|beauty|body|household|laundry|cleaning/i;
const USE = words(`
  powder liquid capsule pod tablet gel foam spray wipe bar sachet refill rollon frontloader toploader conditioner
  dryshampoo twoinone threeinone antidandruff kid men women whitening nappypant newborn infant crawler toddler walker
  junior small medium large xlarge superabsorbency regularabsorbency overnight
`);

/** The swap may add these, but may not lose them. */
const KEEP = words('freerange organic sensitive grassfed');

/** Words that describe nothing in particular. */
const FILLER = words(`
  the and with of a in for style premium pure original classic traditional value finest fresh nz new zealand natural
  real creamy grade standard plain blend mixed extra super ultra pack family size flavour flavoured selection everyday
  quality select deluxe signature special top blue long soft golden delicious lightly pam food ply jar
`);

const FAMILY = { sliced: 'slice' };
const PLURAL_IE = new Set(['cookies', 'brownies', 'pies', 'smoothies', 'veggies']);

export function singular(word) {
  if (word.length < 4 || /(ss|us|is)$/.test(word)) return word;
  if (word.endsWith('oes')) return word.slice(0, -2);
  if (word.endsWith('ies')) return PLURAL_IE.has(word) ? word.slice(0, -1) : `${word.slice(0, -3)}y`;
  return word.endsWith('s') ? word.slice(0, -1) : word;
}

export const plain = (text) =>
  String(text ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/&/g, ' and ');

const SIZES = /(\d+\s*x\s*)?\d+(\.\d+)?\s*(mg|kg|ml|g|l|pk|pack|sheets?|ea)\b/g;

function tokens(text) {
  let out = ` ${text.replace(SIZES, ' ')} `;
  // Collapse spaces after the first rule and whenever a later rule changes the text.
  for (const rule of PHRASES) {
    const [pattern, to] = rule;
    const next = out.replace(pattern, to);
    if (rule === PHRASES[0] || next !== out) out = next.replace(/\s+/g, ' ');
  }
  return out
    .split(/[^a-z0-9]+/)
    .filter((word) => word && !/^\d+$/.test(word))
    .map(singular)
    .map((word) => FAMILY[word] ?? word);
}

const cache = new WeakMap();

/** What a product's name says it is: `{ variety, kind, keep, all, ply }`. */
export function describe(product) {
  let found = cache.get(product);
  if (found) return found;
  const name = plain(product.name);
  const brand = plain(product.brand).trim();
  const own = brand && name.startsWith(brand) ? name.slice(brand.length) : name;
  // A brand can carry a variety ("Pams Gluten Free", "Griffin's Toffee Pops"), so
  // those are read from past its first word, which is only a name ("Red Bull").
  // What the thing is comes from after the whole brand.
  const first = brand.split(/\s+/)[0];
  const afterFirst = first && name.startsWith(first) ? name.slice(first.length) : name;
  const all = tokens(afterFirst);
  const ownWords = own === afterFirst ? all : tokens(own);
  const relaxed = SCENTLESS.test(product.category ?? '');
  const variety = new Set(all.filter((word) => (relaxed ? USE : VARIETY).has(word)));
  const kind = new Set(
    [...ownWords, ...all.filter((word) => word === 'wheatbiscuit')].filter((word) => !VARIETY.has(word) && !KEEP.has(word) && !FILLER.has(word)),
  );
  found = {
    variety,
    kind,
    keep: new Set(all.filter((word) => KEEP.has(word))),
    all: new Set(all.filter((word) => !FILLER.has(word))),
    ply: Number(/(\d)\s*ply/.exec(name)?.[1] ?? 0),
  };
  cache.set(product, found);
  return found;
}

/**
 * Whether `other` could stand in for `product`. `sameShelf` says the store itself
 * puts them together, which is enough when a name has no word for what it is.
 */
export function alike(product, other, { sameShelf = false } = {}) {
  const mine = describe(product);
  const theirs = describe(other);
  if (mine.variety.size !== theirs.variety.size || !mine.variety.isSubsetOf(theirs.variety)) return false;
  if (!mine.keep.isSubsetOf(theirs.keep)) return false;
  if (mine.ply && theirs.ply < mine.ply) return false;
  if (mine.kind.size && theirs.kind.size) return !mine.kind.isDisjointFrom(theirs.kind);
  return sameShelf || !mine.all.isDisjointFrom(theirs.all);
}

/**
 * How alike two names are, 0 to 1. Words that few products on the shelf share
 * count for more than words that nearly all of them do.
 */
export function likeness(product, others) {
  const seen = new Map();
  for (const other of others) for (const word of describe(other).all) seen.set(word, (seen.get(word) ?? 0) + 1);
  const weight = (word) => Math.log(1 + (others.length + 1) / (1 + (seen.get(word) ?? 0)));
  const mine = describe(product).all;
  return (other) => {
    const theirs = describe(other).all;
    let shared = 0;
    let total = 0;
    for (const word of mine) {
      const value = weight(word);
      total += value;
      if (theirs.has(word)) shared += value;
    }
    for (const word of theirs) if (!mine.has(word)) total += weight(word);
    return total ? shared / total : 0;
  };
}
