// The Clearance tab's aisles. They are CrackerJack's own food categories, kept
// here by number so each can be asked for. Reduced to Clear has no such tree, so
// its products are placed by what their names say.

const aisle = (value, name, ...crackerjack) => ({ value, name, crackerjack });

/** `crackerjack` is what to ask CrackerJack for; `glyph` is the icon in the app. */
export const DEPARTMENTS = [
  {
    value: 'chocolate',
    name: 'Chocolate',
    glyph: 'chocolate',
    crackerjack: [5],
    aisles: [aisle('bars', 'Bars & blocks', 6), aisle('share', 'Share packs', 7), aisle('boxes', 'Boxes & gifts', 292)],
  },
  {
    value: 'lollies',
    name: 'Lollies',
    glyph: 'sweet',
    crackerjack: [8],
    aisles: [
      aisle('bagged', 'Bagged lollies', 9),
      aisle('tubes', 'Lolly boxes & tubes', 561),
      aisle('novelty', 'Novelty lollies', 563),
      aisle('mints', 'Mints & chewing gum', 10),
      aisle('lollipops', 'Lollipops', 560),
      aisle('marshmallows', 'Marshmallows', 562),
    ],
  },
  {
    value: 'snacks',
    name: 'Chips & snacks',
    glyph: 'crisps',
    crackerjack: [18],
    aisles: [aisle('chips', 'Potato & vege chips', 425), aisle('corn', 'Corn chips', 423), aisle('popcorn', 'Popcorn', 424), aisle('nuts', 'Nuts & savoury snacks', 422), aisle('snackbars', 'Snack & fruit bars', 426)],
  },
  {
    value: 'biscuits',
    name: 'Biscuits & crackers',
    glyph: 'biscuit',
    crackerjack: [410],
    aisles: [aisle('cookies', 'Biscuits & cookies', 416), aisle('crackers', 'Crackers', 417)],
  },
  {
    value: 'drinks',
    name: 'Cold drinks',
    glyph: 'drinks',
    crackerjack: [427],
    aisles: [
      aisle('soft', 'Soft drinks', 433),
      aisle('energy', 'Sports & energy drinks', 434),
      aisle('juice', 'Juice & cordial', 431),
      aisle('water', 'Water', 435),
      aisle('milk', 'Milk drinks', 429, 432),
      aisle('iced', 'Iced coffee & tea', 430),
    ],
  },
  {
    value: 'hot',
    name: 'Coffee & tea',
    glyph: 'cup',
    crackerjack: [428],
    aisles: [aisle('coffee', 'Coffee', 436), aisle('tea', 'Tea', 438), aisle('mixes', 'Hot drink mixes', 437)],
  },
  {
    value: 'breakfast',
    name: 'Breakfast & spreads',
    glyph: 'meal',
    crackerjack: [341],
    aisles: [aisle('cereal', 'Cereal', 407), aisle('spreads', 'Spreads', 408)],
  },
  {
    value: 'cooking',
    name: 'Sauces & cooking',
    glyph: 'pantry',
    crackerjack: [344],
    aisles: [
      aisle('sauces', 'Sauces & dressings', 453),
      aisle('pickles', 'Pickles & condiments', 452),
      aisle('gravy', 'Gravy & stock', 449),
      aisle('pasta', 'Pasta & rice', 448),
      aisle('oils', 'Oils, herbs & spices', 450, 451),
    ],
  },
  {
    value: 'meals',
    name: 'Meals & tins',
    glyph: 'tin',
    crackerjack: [342],
    aisles: [aisle('noodles', 'Noodles', 419), aisle('soup', 'Soup', 420), aisle('ready', 'Ready meals', 418), aisle('tinned', 'Tinned food', 421)],
  },
  {
    value: 'baking',
    name: 'Baking',
    glyph: 'bakery',
    crackerjack: [409],
    aisles: [aisle('ingredients', 'Baking ingredients', 412), aisle('cakemix', 'Cake & baking mixes', 414), aisle('sugar', 'Sugar & sweeteners', 415)],
  },
  {
    value: 'overseas',
    name: 'From overseas',
    glyph: 'globe',
    crackerjack: [441, 295, 294],
    aisles: [aisle('britishfood', 'British groceries', 441), aisle('britishsweets', 'British sweets', 295), aisle('american', 'American sweets', 294)],
  },
  { value: 'seasonal', name: 'Seasonal sweets', glyph: 'gift', crackerjack: [372, 376, 584, 813], aisles: [] },
];

const placed = (department, one) => ({ category: department.name, subcategory: one?.name ?? null });
const nowhere = { category: null, subcategory: null };

/** Where CrackerJack's category numbers put a product: the first aisle, in the order above, that has one. */
export function placeOfIds(ids = []) {
  const has = (numbers) => numbers.some((number) => ids.includes(number));
  for (const department of DEPARTMENTS) {
    const one = department.aisles.find((entry) => has(entry.crackerjack));
    if (one) return placed(department, one);
  }
  const department = DEPARTMENTS.find((entry) => has(entry.crackerjack));
  return department ? placed(department) : nowhere;
}

// Tried in order against a Reduced to Clear name; the first that fits places it.
// What is not food is listed first, so it stays out of the aisles.
const BY_NAME = [
  [/\b(toothpaste|shampoo|conditioner|soap|body (mist|wash)|lip balm|razor|deodorant|tissues?|cotton (balls|buds|pads)|scalp|cooling gel|air freshener|toilet|serviettes|dishwash\w*|(kitchen|rubbish|tidy|bin) bags?|kitchen tidy|baking paper|tinsel|creatine|plant protein)\b/i],

  [/\b(drinking chocolate|hot chocolate|milo(?!.*cereal)|horlicks)\b/i, 'hot', 'mixes'],
  // Jelly to set and jelly to drink, before jelly means a lolly.
  [/\baeroplane\b.*\bjelly\b|\baero sourz jelly\b/i, 'baking', 'ingredients'],
  [/\bjelly drinks?\b/i, 'drinks', 'juice'],
  [/^(?!.*jelly).*\b(coffee|espresso|capsules)\b/i, 'hot', 'coffee'],
  [/^(?!.*jelly).*\b(tea|chai)\b/i, 'hot', 'tea'],
  [/\b(energy drink|sports drink|protein water)\b/i, 'drinks', 'energy'],
  [/\bwater\b(?!.*cracker)/i, 'drinks', 'water'],
  [/^(?!.*jelly).*\b(juice|cordial|syrup|aloe|venezia|fruit drink|fri?ut drink)\b/i, 'drinks', 'juice'],
  [/\b(fanta|sprite|coca cola|soda|lemonade|cider)\b/i, 'drinks', 'soft'],

  [/\b(cereal|granola|porridge|oats|corn flakes|muesli(?! bar)|clusters|choc rings|lion triple)\b/i, 'breakfast', 'cereal'],
  [/\bspread\b/i, 'breakfast', 'spreads'],

  [/\b(recipe base|meal starter)\b/i, 'cooking', 'sauces'],
  [/\b(sardines|tuna|in brine|evaporated)\b/i, 'meals', 'tinned'],
  [/\b(soup|broth|cup a)\b/i, 'meals', 'soup'],
  [/\b(noodles?|ramen)\b/i, 'meals', 'noodles'],
  [/\b(taco kit|upma|rice pudding)\b|\btortillas\b(?!.*chips)/i, 'meals', 'ready'],

  [/\b(muffin mix|cake mix|brownie mix)\b/i, 'baking', 'cakemix'],
  [/\b(cocoa powder|hundreds & thousands|sprinkles|baking (soda|powder))\b/i, 'baking', 'ingredients'],

  [/\b(crackers?|crispbread|vita ?weat|shapes|le snak|rice snacks?|ritz|sakata)\b/i, 'biscuits', 'crackers'],
  [/\b(gravy|stock pot|stock)\b/i, 'cooking', 'gravy'],
  [/\b(sauce|mayo\w*|aioli|dressing|salsa|mustard|peri-?naise|dip)\b/i, 'cooking', 'sauces'],
  [/\b(kimchi|chilli sliced|pickles?)\b/i, 'cooking', 'pickles'],
  [/\b(olive oil|oil|tu(r)?meric|seasoning|spices?|extract)\b/i, 'cooking', 'oils'],

  [/\bchocolate bar\b/i, 'chocolate', 'bars'],
  [/\b(protein|energy|nut|muesli|date based) (bar|balls?|snacks?)\b|\bbars\b|\bfruit (swirls|unicorns)\b/i, 'snacks', 'snackbars'],
  [/\b(biscuits?|cookies?(?!.*chew)|shortbread|digestives?|oreo|oaty|brownie)\b/i, 'biscuits', 'cookies'],
  [/\bpopcorn\b(?!.*(candy|chips))|\bact ii\b/i, 'snacks', 'popcorn'],
  [/\b(tortilla chips|corn chips|doritos)\b/i, 'snacks', 'corn'],
  [/\b(chips|crisps|twisties|puffs|burger rings|grainwaves|fries|seaweed|bongo|smiths|crinkle cut)\b/i, 'snacks', 'chips'],

  [/\b(marshmallows?|mallow)\b/i, 'lollies', 'marshmallows'],
  [/\b(mints?|chewing gum)\b/i, 'lollies', 'mints'],
  [
    /\b(jelly|jellies|candy|sour[sz]?|gumm\w+|lolli\w*|swizzels|skittles|fizzers|chew|taffy|kidsmania|ice pops|zooper|warheads|snakes|mike & ike|nibs|bananas|love hearts|pudding cups|confectionery|gushers|xtreme fun|doo|tnt)\b/i,
    'lollies',
    'bagged',
  ],
  [/\bchoc(olate)?\b.*\bballs?\b|\bballs?\b.*\bchoc(olate)?\b/i, 'chocolate', 'share'],
  [/\b(chocolate|choc|cadbury|mars|moro|snickers|kinder|hershey'?s|feastables|milkybar|twix|aero)\b/i, 'chocolate', 'bars'],
  [/\b(nuts?|nutty|almonds|cashews|peanuts|snack mix|trail mix)\b/i, 'snacks', 'nuts'],
];

/** Where a name puts a product. Nowhere for what is not food, or what the name does not give away. */
export function placeOfName(name) {
  const [, value, shelf] = BY_NAME.find(([pattern]) => pattern.test(name)) ?? [];
  const department = DEPARTMENTS.find((entry) => entry.value === value);
  return department ? placed(department, department.aisles.find((entry) => entry.value === shelf)) : nowhere;
}
