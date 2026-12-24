// Import a recipe from a web address.
//
// Most recipe sites embed a schema.org/Recipe block as JSON-LD for Google, which
// gives us clean fields with none of the guesswork OCR needs. We try that first,
// then microdata, then fall back to the plain-text parser over the page body.
//
// A browser cannot fetch another site directly (CORS), so the HTML comes through
// a relay. The relay sees the address you paste, so it is a setting you control.

import {
  parseRecipeText, condenseDescription, cleanServings, looksLikeRecipe,
  parseNutritionText, cleanNutrient, NUTRIENTS,
} from './parse.js';

export const RELAYS = [
  {
    id: 'allorigins',
    label: 'AllOrigins',
    note: 'Free public relay, no account.',
    build: (url) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
  },
  {
    id: 'codetabs',
    label: 'CodeTabs',
    note: 'Free public relay, a good second try.',
    build: (url) => `https://api.codetabs.com/v1/proxy/?quest=${encodeURIComponent(url)}`,
  },
  {
    id: 'jina',
    label: 'Jina Reader',
    note: 'Returns the page as plain text. Often works where the others are blocked, but loses the structured markup, so expect to tidy more.',
    build: (url) => `https://r.jina.ai/${url}`,
  },
  {
    id: 'direct',
    label: 'No relay',
    note: 'Only works for sites that allow cross-origin reads, or your own relay.',
    build: (url) => url,
  },
];

export const DEFAULT_RELAY = 'allorigins';

function relayUrl(url, relayId, custom) {
  if (custom && custom.includes('{url}')) return custom.replace('{url}', encodeURIComponent(url));
  const relay = RELAYS.find((r) => r.id === relayId) || RELAYS[0];
  return relay.build(url);
}

export function normaliseUrl(input) {
  let text = String(input || '').trim();
  if (!text) throw new Error('Paste a recipe address first.');
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  let parsed;
  try {
    parsed = new URL(text);
  } catch (_) {
    throw new Error('That does not look like a web address.');
  }
  if (!/^https?:$/.test(parsed.protocol)) throw new Error('Only http and https addresses work.');
  return parsed.toString();
}

const FETCH_TIMEOUT_MS = 25000;

async function fetchOnce(href, label, outerSignal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  if (outerSignal) outerSignal.addEventListener('abort', onAbort, { once: true });
  try {
    const response = await fetch(href, { signal: controller.signal, redirect: 'follow' });
    if (!response.ok) throw new Error(`${label} answered ${response.status}`);
    const text = await response.text();
    if (!text || text.length < 400) throw new Error(`${label} returned an empty page`);
    return text;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error(outerSignal && outerSignal.aborted ? 'Cancelled' : `${label} timed out`);
    }
    // A cross-origin failure surfaces only as a bare TypeError.
    if (err instanceof TypeError) throw new Error(`${label} could not be reached`);
    throw err;
  } finally {
    clearTimeout(timer);
    if (outerSignal) outerSignal.removeEventListener('abort', onAbort);
  }
}

async function fetchHtml(url, { relay = DEFAULT_RELAY, custom = '', signal, onProgress } = {}) {
  const attempts = [];
  if (custom) attempts.push({ href: relayUrl(url, 'custom', custom), label: 'Your relay' });
  const chosen = RELAYS.find((r) => r.id === relay) || RELAYS[0];
  attempts.push({ href: chosen.build(url), label: chosen.label });
  // If the chosen relay fails, try the others before giving up.
  RELAYS.filter((r) => r.id !== relay && r.id !== 'direct')
    .forEach((r) => attempts.push({ href: r.build(url), label: r.label }));

  const problems = [];
  for (const [index, attempt] of attempts.entries()) {
    if (onProgress && index > 0) onProgress(`Trying ${attempt.label}…`);
    try {
      return await fetchOnce(attempt.href, attempt.label, signal);
    } catch (err) {
      if (err.message === 'Cancelled') throw err;
      problems.push(err.message);
    }
  }
  throw new Error(
    `Could not fetch that page — ${problems.join('; ')}. `
    + 'Some sites block relays. Try another relay in Settings, or take a screenshot of the page instead.',
  );
}

/** "PT1H30M" -> "1 hr 30 min" */
export function readDuration(value) {
  if (!value) return '';
  if (typeof value === 'number') return `${value} min`;
  const match = String(value).match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/i);
  if (!match) return String(value).trim();
  const [, d, h, m] = match.map((v) => (v ? Number(v) : 0));
  const parts = [];
  if (d) parts.push(`${d} day${d > 1 ? 's' : ''}`);
  if (h) parts.push(`${h} hr`);
  if (m) parts.push(`${m} min`);
  return parts.join(' ') || '';
}

/**
 * recipeYield is often an array like ["48", "48 cookies"], which reads as
 * "48 48 cookies" once joined. Take one value and reduce it to the count.
 */
export function cleanYield(value) {
  let text = '';
  if (Array.isArray(value)) {
    const parts = value.map((v) => textOf(v)).filter(Boolean);
    // Prefer the plainest entry; they usually say the same thing.
    text = parts.sort((a, b) => a.length - b.length)[0] || '';
  } else {
    text = textOf(value);
  }
  if (!text) return '';
  return cleanServings(text);
}

function textOf(value) {
  if (value == null) return '';
  if (typeof value === 'string') return stripTags(value).trim();
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join(' ');
  if (typeof value === 'object') return textOf(value.text || value.name || value['@value'] || '');
  return String(value).trim();
}

const parser = new DOMParser();

/** Let the browser decode every named and numeric entity, not a hand-picked few. */
function decodeEntities(text) {
  if (!text.includes('&')) return text;
  try {
    return parser.parseFromString(text, 'text/html').documentElement.textContent || text;
  } catch (_) {
    return text;
  }
}

function stripTags(html) {
  const withoutTags = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(withoutTags).replace(/\u00a0/g, ' ').replace(/[ \t]{2,}/g, ' ');
}

// Bot-check interstitials: better to say so than to import "Just a moment...".
const CHALLENGE = /just a moment\.\.\.|performing security verification|checking your browser|enable javascript and cookies to continue|attention required!\s*\|\s*cloudflare|access denied|are you a robot/i;

// "Page Not Found" pages usually return 200 through a relay, so the status code
// alone will not catch them. Matched against the title and <h1> only, anchored,
// so a recipe that merely mentions one of these words is unaffected.
const NOT_FOUND = /^\s*(?:404\b|error\s*404|page not found|not found|page unavailable|page doesn'?t exist|this page (?:doesn'?t|does not) exist|nothing found|no results found|we can'?t find|sorry,? (?:we )?(?:can'?t|could not|couldn'?t) find|oops[!,.\s-]+(?:that|this|the)? ?page)/i;

function looksLikeErrorPage(title, heading) {
  return NOT_FOUND.test(String(title || '').trim()) || NOT_FOUND.test(String(heading || '').trim());
}

const NO_RECIPE_HERE = 'No recipe found on that page. Check the address, or take a screenshot of the page instead.';
const PAGE_MISSING = 'That page could not be found — the link looks broken or the recipe has moved.';

const JINA_TITLE = /^Title:\s*(.+)$/im;
const RECIPE_START = /^\s*#*\s*(ingredients|you'?ll need|what you'?ll need)\s*:?\s*$/i;
const RECIPE_END = /^\s*#*\s*(comments|related recipes|you may also like|more like this|sign ?up|subscribe|advertisement|rate this recipe|leave a (review|comment)|similar recipes|explore more|recipe tips|goes well with|reviews?)\b/i;
const TEXT_NOISE = /^\s*#*\s*(ad|units|metric(\s+us)?|imperial|nutrition|save recipe|print recipe|share)\s*:?\s*$/i;

/**
 * A text relay returns the whole page, navigation and footer included - often
 * hundreds of lines before the recipe starts. Keep only the stretch from the
 * ingredients heading to whatever ends the recipe.
 */
function trimToRecipe(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => RECIPE_START.test(line));
  if (start === -1) return text;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (RECIPE_END.test(lines[i])) { end = i; break; }
  }
  return lines.slice(start, end).filter((line) => !TEXT_NOISE.test(line)).join('\n');
}

/** Strip the markdown a text relay emits, keeping the line structure intact. */
function stripMarkdown(text) {
  return String(text)
    .replace(/^Title:\s*/im, '')
    .replace(/^URL Source:.*$/gim, '')
    .replace(/^Markdown Content:\s*$/gim, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')        // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')       // links keep their text
    // Bullets before headings: a list item may wrap a heading ("*   ### step 1").
    .replace(/^\s*[-*+]\s+/gm, '')                 // bullets
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')            // headings
    .replace(/^\s{0,3}>\s?/gm, '')                 // quotes
    .replace(/[*_`]{1,3}/g, '')                    // emphasis
    .replace(/^\s*\|.*\|\s*$/gm, '')               // tables
    .replace(/^\s*[-=]{3,}\s*$/gm, '')             // rules
    .replace(/\n{3,}/g, '\n\n');
}

/** recipeInstructions comes in half a dozen shapes; flatten them all. */
function readInstructions(value) {
  const out = [];
  const walk = (node) => {
    if (!node) return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (typeof node === 'string') {
      stripTags(node).split(/\n+/).map((s) => s.trim()).filter(Boolean).forEach((s) => out.push(s));
      return;
    }
    if (typeof node === 'object') {
      const type = String(node['@type'] || '');
      if (/HowToSection/i.test(type)) {
        const name = textOf(node.name);
        if (name) out.push(`${name.replace(/:?$/, ':')}`);
        walk(node.itemListElement || node.steps);
        return;
      }
      if (node.itemListElement) { walk(node.itemListElement); return; }
      const text = textOf(node.text || node.name);
      if (text) out.push(text);
    }
  };
  walk(value);
  // A single blob of prose is more useful split into sentences.
  if (out.length === 1 && out[0].length > 320) {
    return out[0].split(/(?<=[.!?])\s+(?=[A-Z])/).map((s) => s.trim()).filter(Boolean);
  }
  return out;
}

// schema.org NutritionInformation -> our own shorter field names.
const NUTRITION_MAP = {
  calories: 'calories',
  proteinContent: 'protein',
  carbohydrateContent: 'carbs',
  fatContent: 'fat',
  saturatedFatContent: 'saturatedFat',
  fiberContent: 'fiber',
  sugarContent: 'sugar',
  sodiumContent: 'sodium',
  servingSize: 'servingSize',
};

function readNutrition(node) {
  const source = node && node.nutrition;
  if (!source || typeof source !== 'object') return {};
  const out = {};
  for (const [from, to] of Object.entries(NUTRITION_MAP)) {
    const raw = textOf(source[from]);
    if (!raw) continue;
    const spec = NUTRIENTS.find((n) => n.key === to);
    const value = cleanNutrient(raw, spec ? spec.unit : '', to);
    if (value) out[to] = value;
  }
  return out;
}

// Headings that introduce the advice worth keeping: the "chill the dough or the
// cookies spread" kind of thing, which is often the difference between the
// recipe working and not.
const NOTES_HEADING = /^\s*(?:recipe\s+)?(?:notes?|tips?(?:\s+(?:and|&)\s+tricks)?|chef'?s?\s+(?:notes?|tips?)|cook'?s?\s+(?:notes?|tips?)|expert tips?|make[- ]ahead(?:\s+instructions?)?|storage|how to store|substitutions?|variations?|equipment|before you (?:start|begin))\s*:?\s*$/i;
const NOTES_STOP = /^\s*(?:comments?|reviews?|related|you may also like|more like this|nutrition(?:\s+information)?|ingredients?|instructions?|method|directions?|rate this|leave a|subscribe|sign ?up|print|share this)\b/i;

/** Pull the notes/tips prose that follows a "Notes" or "Tips" heading. */
function readNotes(doc) {
  const headings = [...doc.querySelectorAll('h2,h3,h4,h5,strong,b,dt')];
  const collected = [];
  for (const heading of headings) {
    const text = (heading.textContent || '').replace(/\s+/g, ' ').trim();
    if (!NOTES_HEADING.test(text)) continue;
    const label = text.replace(/:?$/, '');
    const lines = [];
    // Walk forward through the siblings of whichever block the heading sits in.
    let node = heading.closest('h2,h3,h4,h5,dt') || heading;
    let hops = 0;
    while (lines.length < 8 && hops < 14) {
      node = node.nextElementSibling;
      hops += 1;
      if (!node) break;
      if (/^H[1-5]$/.test(node.tagName)) break;
      const chunk = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (!chunk) continue;
      if (NOTES_STOP.test(chunk) || NOTES_HEADING.test(chunk)) break;
      if (chunk.length < 12 || chunk.length > 600) continue;
      if (node.tagName === 'UL' || node.tagName === 'OL') {
        [...node.querySelectorAll('li')].slice(0, 6).forEach((li) => {
          const item = (li.textContent || '').replace(/\s+/g, ' ').trim();
          if (item.length >= 12 && item.length <= 400) lines.push(item);
        });
      } else {
        lines.push(chunk);
      }
    }
    if (lines.length) collected.push(`${label}:\n${lines.map((l) => `- ${l}`).join('\n')}`);
    if (collected.length >= 3) break;
  }
  return collected.join('\n\n').slice(0, 1200);
}

/** Nutrition panels are often plain text on the page rather than markup. */
function readNutritionFromPage(doc) {
  const candidates = [...doc.querySelectorAll('[class*="nutrition" i], [id*="nutrition" i]')];
  for (const el of candidates) {
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (text.length < 10 || text.length > 1200) continue;
    const found = parseNutritionText(text);
    if (Object.keys(found).length >= 2) return found;
  }
  return {};
}

function readImage(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return readImage(value[0]);
  if (typeof value === 'object') return readImage(value.url || value.contentUrl || '');
  return '';
}

function collectNodes(data, found = []) {
  if (!data) return found;
  if (Array.isArray(data)) { data.forEach((d) => collectNodes(d, found)); return found; }
  if (typeof data !== 'object') return found;
  if (data['@graph']) collectNodes(data['@graph'], found);
  const type = data['@type'];
  const types = Array.isArray(type) ? type : [type];
  if (types.some((t) => typeof t === 'string' && /(^|\/)Recipe$/i.test(t))) found.push(data);
  return found;
}

function fromJsonLd(doc) {
  const blocks = [...doc.querySelectorAll('script[type="application/ld+json"]')];
  for (const block of blocks) {
    let data;
    try {
      // Some sites emit stray control characters that JSON.parse rejects.
      data = JSON.parse(block.textContent.replace(/[\u0000-\u001f]+/g, ' '));
    } catch (_) {
      continue;
    }
    const nodes = collectNodes(data);
    if (!nodes.length) continue;
    const node = nodes[0];
    const ingredients = (node.recipeIngredient || node.ingredients || [])
      .map(textOf).filter(Boolean);
    const steps = readInstructions(node.recipeInstructions);
    if (!ingredients.length && !steps.length) continue;
    return {
      title: textOf(node.name),
      description: condenseDescription(textOf(node.description), textOf(node.name)),
      ingredients,
      steps,
      servings: cleanYield(node.recipeYield),
      prepTime: readDuration(node.prepTime),
      cookTime: readDuration(node.cookTime) || readDuration(node.totalTime),
      tags: [node.recipeCategory, node.recipeCuisine, node.keywords]
        .flatMap((v) => (typeof v === 'string' ? v.split(',') : Array.isArray(v) ? v : []))
        .map((t) => textOf(t).toLowerCase().trim())
        .filter((t) => t && t.length < 24)
        .slice(0, 6),
      imageUrl: readImage(node.image),
      nutrition: readNutrition(node),
      notes: '',
      method: 'structured data',
    };
  }
  return null;
}

function fromMicrodata(doc) {
  const scope = doc.querySelector('[itemtype*="schema.org/Recipe" i]') || doc;
  const pick = (prop) => [...scope.querySelectorAll(`[itemprop="${prop}" i]`)]
    .map((el) => (el.getAttribute('content') || el.textContent || '').trim())
    .filter(Boolean);
  const ingredients = [...pick('recipeIngredient'), ...pick('ingredients')];
  const steps = pick('recipeInstructions');
  if (!ingredients.length && !steps.length) return null;
  return {
    title: (pick('name')[0] || '').trim(),
    description: condenseDescription(pick('description')[0] || '', pick('name')[0] || ''),
    ingredients,
    steps: steps.length === 1 ? readInstructions(steps[0]) : steps,
    servings: cleanYield(pick('recipeYield')[0] || ''),
    prepTime: readDuration(pick('prepTime')[0]),
    cookTime: readDuration(pick('cookTime')[0]) || readDuration(pick('totalTime')[0]),
    tags: [],
    imageUrl: '',
    nutrition: {},
    notes: '',
    method: 'page markup',
  };
}

/** Last resort: strip the page to text and run the screenshot parser over it. */
function fromReadableText(doc) {
  ['script', 'style', 'nav', 'header', 'footer', 'aside', 'form', 'noscript', 'iframe']
    .forEach((tag) => doc.querySelectorAll(tag).forEach((el) => el.remove()));
  const main = doc.querySelector('[itemprop="recipeInstructions"]')?.closest('article, main, div')
    || doc.querySelector('article') || doc.querySelector('main') || doc.body;
  if (!main) return null;

  // A parsed document is never laid out, so innerText is empty and textContent
  // runs everything together. Walk the block elements to recover line breaks.
  const lines = [];
  const seen = new Set();
  main.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,dd,dt,td,th,blockquote,figcaption').forEach((el) => {
    // Skip a container whose text we will also collect from its children.
    if (el.querySelector('p,li,td,h1,h2,h3,h4,h5,h6')) return;
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 600) return;
    const key = text.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    lines.push(text);
  });
  const text = lines.join('\n');
  if (!text) return null;
  const parsed = parseRecipeText(text);
  if (!parsed.ingredients.length && !parsed.steps.length) return null;
  const heading = doc.querySelector('h1');
  return {
    ...parsed,
    title: parsed.title || (heading ? heading.textContent.trim() : ''),
    tags: [],
    imageUrl: '',
    nutrition: {},
    notes: parsed.notes || '',
    method: 'page text (rough - check it over)',
  };
}

function ogImage(doc) {
  const meta = doc.querySelector('meta[property="og:image"], meta[name="og:image"]');
  return meta ? meta.getAttribute('content') || '' : '';
}

/**
 * Fetch a recipe page and turn it into a draft.
 * @returns {Promise<{title,description,ingredients,steps,servings,prepTime,cookTime,tags,imageUrl,method,source}>}
 */
export async function importFromUrl(rawUrl, options = {}) {
  const url = normaliseUrl(rawUrl);
  const { onProgress = () => {} } = options;

  onProgress('Fetching the page…');
  const html = await fetchHtml(url, { ...options, onProgress });

  onProgress('Looking for the recipe…');

  if (CHALLENGE.test(html.slice(0, 3000))) {
    throw new Error(
      'That site served a bot check instead of the recipe. '
      + 'Try another relay in Settings, or take a screenshot of the page.',
    );
  }

  // A text-only relay hands back prose rather than markup; parse it like a screenshot.
  if (!/<html|<body|<div|<script/i.test(html.slice(0, 4000))) {
    const heading = html.match(JINA_TITLE);
    if (heading && looksLikeErrorPage(heading[1], '')) throw new Error(PAGE_MISSING);
    const parsed = parseRecipeText(stripMarkdown(trimToRecipe(html)));
    if (looksLikeRecipe(parsed)) {
      const fallbackTitle = heading
        ? heading[1].replace(/\s+[|\u2013\u2014-]\s+[^|\u2013\u2014-]{0,40}$/, '').replace(/\s+recipe$/i, '').trim()
        : '';
      return {
        ...parsed,
        tags: [],
        imageUrl: '',
        nutrition: parseNutritionText(html),
        notes: parsed.notes || '',
        method: 'page text (rough - check it over)',
        source: url,
        title: fallbackTitle || parsed.title || '',
      };
    }
    throw new Error(NO_RECIPE_HERE);
  }

  const doc = new DOMParser().parseFromString(html, 'text/html');
  const h1 = doc.querySelector('h1');

  // Structured data is authoritative; only fall back to interpreting the page
  // when there is none, and refuse outright if the page announces it is an error.
  const result = fromJsonLd(doc) || fromMicrodata(doc) || (() => {
    if (looksLikeErrorPage(doc.title, h1 ? h1.textContent : '')) throw new Error(PAGE_MISSING);
    const guess = fromReadableText(doc);
    return guess && looksLikeRecipe(guess) ? guess : null;
  })();
  if (!result) {
    throw new Error(NO_RECIPE_HERE);
  }
  // Macros and notes live outside the recipe markup as often as not.
  if (!result.nutrition || !Object.keys(result.nutrition).length) {
    result.nutrition = readNutritionFromPage(doc);
  }
  if (!result.notes) result.notes = readNotes(doc);
  if (!result.imageUrl) result.imageUrl = ogImage(doc);
  // Relative image paths need the page's own origin.
  if (result.imageUrl) {
    try { result.imageUrl = new URL(result.imageUrl, url).toString(); } catch (_) { result.imageUrl = ''; }
  }
  // Only a title taken from <title> carries a "| Site Name" tail worth removing;
  // a name from the recipe markup is already clean and may legitimately hold a dash.
  if (!result.title) {
    result.title = String(doc.title || '')
      .replace(/\s+[|\u2013\u2014-]\s+[^|\u2013\u2014-]{0,40}$/, '')
      .trim();
  }
  result.title = decodeEntities(result.title).trim();
  result.source = url;
  result.ingredients = result.ingredients.map((s) => s.replace(/\s{2,}/g, ' ').trim()).filter(Boolean);
  result.steps = result.steps.map((s) => s.replace(/\s{2,}/g, ' ').trim()).filter(Boolean);
  return result;
}

/** Pull the lead photo down so the recipe still has it offline. */
export async function fetchImage(imageUrl, options = {}) {
  if (!imageUrl) return null;
  const attempts = [imageUrl, relayUrl(imageUrl, options.relay || DEFAULT_RELAY, options.custom)];
  for (const attempt of attempts) {
    try {
      const response = await fetch(attempt);
      if (!response.ok) continue;
      const blob = await response.blob();
      if (blob.type.startsWith('image/') && blob.size > 1024) return blob;
    } catch (_) { /* try the relay next */ }
  }
  return null;
}
