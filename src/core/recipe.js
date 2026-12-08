// Reads the ingredient list from a recipe web page. Most recipe sites describe it
// in a standard block (schema.org) for search engines.

import { isIP } from 'node:net';
import { USER_AGENT } from './http.js';
import { plainText } from './woolworths.js';

const MAX_BYTES = 4 * 1024 * 1024;
const HOPS = 5;

export const isLink = (text) => /^https?:\/\/\S+$/i.test(String(text ?? '').trim());

/** Only public web addresses: a pasted link must not reach into your network. */
export function checkAddress(address) {
  const url = new URL(address);
  if (url.protocol === 'http:') url.protocol = 'https:';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (url.protocol !== 'https:' || isIP(host) || !host.includes('.') || /\.(local|localhost|internal|lan|home)$/i.test(host) || url.username) {
    throw new Error('That is not a public web address');
  }
  return url;
}

async function readCapped(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error('That page is too big to read');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function* walk(node) {
  if (!node || typeof node !== 'object') return;
  if (!Array.isArray(node)) yield node;
  for (const value of Object.values(node)) yield* walk(value);
}

export function readRecipe(html) {
  for (const [, block] of String(html).matchAll(/<script[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try {
      data = JSON.parse(block.trim().replace(/[\u0000-\u001f]+/g, ' '));
    } catch {
      continue;
    }
    for (const node of walk(data)) {
      if (![node['@type']].flat().includes('Recipe')) continue;
      const ingredients = [node.recipeIngredient ?? node.ingredients ?? []]
        .flat()
        .map((line) => plainText(String(line)).replace(/\s+/g, ' ').replace(/\(\s*,\s*/g, '(').replace(/\(\((.*?)\)\)/g, '($1)').trim())
        .filter(Boolean);
      if (ingredients.length) return { title: plainText(String(node.name ?? 'Recipe')).slice(0, 120), ingredients };
    }
  }
  return null;
}

export async function fetchRecipe(address, { fetchImpl = fetch } = {}) {
  let url = checkAddress(address);
  for (let hop = 0; hop <= HOPS; hop++) {
    const response = await fetchImpl(url, {
      redirect: 'manual',
      headers: { 'user-agent': USER_AGENT, accept: 'text/html' },
      signal: AbortSignal.timeout(20000),
    }).catch((error) => {
      throw new Error(`Could not reach ${url.host}: ${error.cause?.code ?? error.message}`);
    });
    const next = response.status >= 300 && response.status < 400 && response.headers.get('location');
    if (next) {
      url = checkAddress(new URL(next, url).href);
      continue;
    }
    if (!response.ok) throw new Error(`${url.host} would not give GCC that page (HTTP ${response.status}). Paste the ingredients instead.`);
    const recipe = readRecipe(await readCapped(response));
    if (!recipe) throw new Error(`No ingredient list found on that ${url.host} page. Paste the ingredients instead.`);
    return recipe;
  }
  throw new Error('That link redirects too many times');
}

const UNITS =
  'cups?|c|tablespoons?|tbsps?|tbs|teaspoons?|tsps?|grams?|g|kilograms?|kg|millilitres?|milliliters?|ml|litres?|liters?|l|ounces?|oz|pounds?|lbs?|cloves?|cans?|tins?|jars?|packets?|packs?|pkts?|punnets?|bunch(es)?|handfuls?|pinch(es)?|dash(es)?|sprigs?|slices?|rashers?|sheets?|pieces?|heads?|stalks?|sticks?|knobs?|splash(es)?|drizzles?|cm|inch(es)?';
const AMOUNT = new RegExp(`^(about |approximately |approx\\.? |around )?([\\d¼½¾⅓⅔⅛⅜⅝⅞/.,]+(\\s*(-|–|to)\\s*[\\d¼½¾⅓⅔/.]+)?|a|an|one|two|three|four|half)\\s*(x\\s*)?(\\d+\\s*(g|ml)\\s+)?((heaped|level|large|small|medium|big)\\s+)?((${UNITS})\\b\\.?)?\\s*(of\\s+)?`, 'i');
const PREPARATION =
  /\b(finely|roughly|thinly|thickly|freshly|fresh|lightly|coarsely|peeled|deseeded|seeded|trimmed|drained|rinsed|softened|melted|beaten|cooked|uncooked|toasted|halved|quartered|julienned|room temperature|to taste|to serve|for serving|for garnish|to garnish|optional|large|medium|small|ripe|boneless|skinless|good quality|store.bought|homemade|of your choice)\b/gi;
// How to cut it up, unless it comes that way in a can.
const CUTTING = /\b(chopped|sliced|diced|minced|crushed|cubed|shredded)\b/gi;
// Probably in the cupboard already, so these start unticked.
const STAPLES = /^((sea |table |kosher |rock |cooking |plain |flaky )?salt( (and|&) (black )?pepper)?|(black |white |ground black |cracked black )?pepper|(boiling |cold |warm |hot )?water|ice( cubes)?)$/i;

const withoutBrackets = (text) => {
  const shorter = text.replace(/\([^()]*\)/g, ' ');
  return shorter === text ? text : withoutBrackets(shorter);
};

/** "2 tbsp olive oil, for frying" -> { query: 'olive oil', staple: false } */
export function ingredientItem(line) {
  const canned = /\b(cans?|canned|tins?|tinned)\b/i.test(line);
  let text = withoutBrackets(String(line))
    // "500g / 1 lb mince": the second measure says the same thing.
    .replace(/(\d\s*[a-z]*)\s*\/\s*[\d.¼½¾]+\s*(g|kg|ml|l|oz|lb|lbs|cups?)\b/gi, '$1')
    .replace(/^[\s•▢*-]+/, '')
    .split(/,| - | – |;/)[0]
    .trim();
  // "1 x 400g can tomatoes" needs a few passes.
  for (let pass = 0; pass < 3; pass++) {
    const shorter = text.replace(AMOUNT, (whole) => (/[\d¼½¾⅓⅔⅛]|^(a|an|one|two|three|four|half)\b/i.test(whole) ? '' : whole)).trim();
    if (shorter === text || !shorter) break;
    text = shorter;
  }
  text = text.replace(new RegExp(`^(${UNITS})\\b\\.?\\s+(of\\s+)?`, 'i'), (whole) => (/^(cans?|tins?|jars?|pinch|handful|bunch|knob|splash|dash|drizzle)/i.test(whole) ? '' : whole));
  const query = text
    .replace(/^(or|and)\s+/i, '')
    .split(/\s+or\s+/i)[0]
    .replace(PREPARATION, ' ')
    .replace(CUTTING, (word) => (canned ? word : ' '))
    .replace(/^\s*(cans?|tins?)\b/i, ' ')
    .replace(/[^\p{L}\p{N}&'’ -]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^(of|and)\s+|\s+(and|or|of)$/gi, '')
    .trim();
  return query ? { query, staple: STAPLES.test(query) } : null;
}
