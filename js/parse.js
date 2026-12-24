// Turns loose recipe text (OCR output or a paste) into title / ingredients / steps.
// Deliberately conservative: it would rather leave a line in a sensible place than
// invent structure, because every field stays editable afterwards.

const VULGAR = {
  '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75,
  '⅕': 0.2, '⅖': 0.4, '⅗': 0.6, '⅘': 0.8, '⅙': 1 / 6, '⅚': 5 / 6,
  '⅐': 1 / 7, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875, '⅑': 1 / 9, '⅒': 0.1,
};
const VULGAR_CHARS = Object.keys(VULGAR).join('');

const UNITS = [
  'cup', 'cups', 'c', 'tablespoon', 'tablespoons', 'tbsp', 'tbs', 'tb', 'teaspoon', 'teaspoons',
  'tsp', 'ts', 'ounce', 'ounces', 'oz', 'pound', 'pounds', 'lb', 'lbs', 'gram', 'grams', 'g',
  'kilogram', 'kilograms', 'kg', 'millilitre', 'millilitres', 'milliliter', 'milliliters', 'ml',
  'litre', 'litres', 'liter', 'liters', 'l', 'pinch', 'pinches', 'dash', 'dashes', 'clove',
  'cloves', 'can', 'cans', 'tin', 'tins', 'package', 'packages', 'pkg', 'packet', 'packets',
  'slice', 'slices', 'stick', 'sticks', 'sprig', 'sprigs', 'stalk', 'stalks', 'head', 'heads',
  'bunch', 'bunches', 'handful', 'handfuls', 'quart', 'quarts', 'qt', 'pint', 'pints', 'pt',
  'gallon', 'gallons', 'inch', 'inches', 'piece', 'pieces', 'fillet', 'fillets', 'rasher',
  'rashers', 'scoop', 'scoops', 'jar', 'jars', 'box', 'boxes', 'bottle', 'bottles', 'sheet',
  'sheets', 'drop', 'drops', 'knob', 'knobs', 'cm', 'mm',
];
const UNIT_SET = new Set(UNITS);

const INGREDIENT_WORDS = new Set([
  'salt', 'pepper', 'water', 'sugar', 'flour', 'butter', 'oil', 'garlic', 'onion', 'onions',
  'egg', 'eggs', 'milk', 'cream', 'cheese', 'lemon', 'lime', 'parsley', 'cilantro', 'coriander',
  'basil', 'thyme', 'rosemary', 'oregano', 'cumin', 'paprika', 'cinnamon', 'nutmeg', 'vanilla',
  'honey', 'yeast', 'soda', 'powder', 'stock', 'broth', 'vinegar', 'soy', 'rice', 'pasta',
  'tomato', 'tomatoes', 'carrot', 'carrots', 'celery', 'potato', 'potatoes', 'chicken', 'beef',
  'pork', 'bacon', 'ginger', 'chilli', 'chili', 'cornstarch', 'cornflour', 'mustard', 'yogurt',
  'yoghurt', 'chocolate', 'nuts', 'seeds', 'bread', 'wine', 'juice', 'zest',
]);

const STEP_VERBS = new Set([
  'add', 'bake', 'beat', 'blend', 'boil', 'bring', 'brown', 'brush', 'chop', 'coat', 'combine',
  'cook', 'cool', 'cover', 'cut', 'dice', 'divide', 'drain', 'drizzle', 'dry', 'fill', 'flip',
  'fold', 'fry', 'garnish', 'grate', 'grease', 'grill', 'heat', 'knead', 'leave', 'let', 'line',
  'melt', 'mince', 'mix', 'peel', 'place', 'pour', 'preheat', 'prepare', 'press', 'put',
  'reduce', 'remove', 'repeat', 'return', 'rinse', 'roast', 'roll', 'rub', 'saute', 'sauté',
  'scatter', 'season', 'serve', 'set', 'simmer', 'slice', 'spoon', 'spread', 'sprinkle', 'stir',
  'strain', 'take', 'taste', 'toss', 'transfer', 'turn', 'use', 'wash', 'whisk', 'whip', 'wrap',
  'arrange', 'assemble', 'crush', 'discard', 'garnish', 'layer', 'marinate', 'measure', 'pat',
  'pulse', 'refrigerate', 'rest', 'shape', 'soak', 'steam', 'top', 'warm',
]);

const INGREDIENT_HEADINGS = /^(ingredients?|you(?:'| w)?ll need|what you(?:'| w)?ll need|shopping list|for the\b.*|ingredients? list)\s*:?\s*$/i;
const STEP_HEADINGS = /^(instructions?|directions?|method|steps?|preparation|how to make(?: it)?|to make|procedure)\s*:?\s*$/i;
const NOTE_HEADINGS = /^(notes?|tips?|chef'?s? notes?|to serve|storage|variations?|nutrition)\s*:?\s*$/i;

const NUM = `(?:\\d+\\s*[${VULGAR_CHARS}]|\\d+\\s+\\d+\\s*\\/\\s*\\d+|\\d+\\s*\\/\\s*\\d+|[${VULGAR_CHARS}]|\\d+(?:[.,]\\d+)?)`;
const LEADING_QTY = new RegExp(`^\\s*(${NUM})(?:\\s*(?:-|–|—|to|or)\\s*(${NUM}))?`, 'i');

/** Parse a quantity token like "1 1/2", "¾" or "2.5" into a number. */
export function parseNumber(token) {
  if (token == null) return null;
  const text = String(token).trim();
  if (!text) return null;
  let total = 0;
  let matched = false;
  const mixed = text.match(new RegExp(`^(\\d+)\\s*([${VULGAR_CHARS}])$`));
  if (mixed) return Number(mixed[1]) + VULGAR[mixed[2]];
  if (text.length === 1 && VULGAR[text] != null) return VULGAR[text];
  const mixedFraction = text.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/);
  if (mixedFraction) {
    const den = Number(mixedFraction[3]);
    if (!den) return null;
    return Number(mixedFraction[1]) + Number(mixedFraction[2]) / den;
  }
  const fraction = text.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (fraction) {
    const den = Number(fraction[2]);
    return den ? Number(fraction[1]) / den : null;
  }
  const plain = text.replace(',', '.');
  if (/^\d+(\.\d+)?$/.test(plain)) {
    total = Number(plain);
    matched = true;
  }
  return matched ? total : null;
}

const FRACTIONS = [
  [1 / 8, '⅛'], [1 / 6, '⅙'], [1 / 4, '¼'], [1 / 3, '⅓'], [3 / 8, '⅜'], [1 / 2, '½'],
  [5 / 8, '⅝'], [2 / 3, '⅔'], [3 / 4, '¾'], [5 / 6, '⅚'], [7 / 8, '⅞'],
];

/** Render a number back as a cook-friendly string ("1½" rather than "1.5"). */
export function formatNumber(value) {
  if (value == null || !isFinite(value)) return '';
  const rounded = Math.round(value * 1000) / 1000;
  if (Math.abs(rounded - Math.round(rounded)) < 0.01) return String(Math.round(rounded));
  const whole = Math.floor(rounded);
  const frac = rounded - whole;
  let best = null;
  let bestDiff = Infinity;
  for (const [val, glyph] of FRACTIONS) {
    const diff = Math.abs(frac - val);
    if (diff < bestDiff) { bestDiff = diff; best = glyph; }
  }
  if (bestDiff <= 0.04) return (whole ? String(whole) : '') + best;
  return String(Math.round(rounded * 100) / 100);
}

/** Multiply the leading quantity of an ingredient line by `factor`. */
export function scaleIngredient(line, factor) {
  if (!factor || factor === 1) return line;
  const match = line.match(LEADING_QTY);
  if (!match) return line;
  const first = parseNumber(match[1]);
  if (first == null) return line;
  const second = match[2] != null ? parseNumber(match[2]) : null;
  const separator = match[0].match(/(-|–|—|\s+to\s+|\s+or\s+)/i);
  let replacement = formatNumber(first * factor);
  if (second != null) {
    replacement += `${separator ? separator[0] : '-'}${formatNumber(second * factor)}`;
  }
  return line.replace(match[0], (match[0].startsWith(' ') ? ' ' : '') + replacement);
}

// Filler that pads out a recipe blurb without saying anything about the food.
// Cut where the sentence stops naming the food and starts making a claim about
// it. "and"/"with" are deliberately absent: they usually join adjectives
// ("Rich and fudgy"), so cutting there would throw away the useful words.
const BLURB_TAIL = /\s+(?:are|is|was|were|that|which|who|will|can|you|your|we|i|they|it|this|these|my|our|comes?|makes?|tastes?|bakes?|takes?|needs?|requires?|happens?)\b.*$/i;
const BLURB_LEAD = /^(?:these|this|that|those|our|my|the|a|an)\s+/i;

/**
 * Recipe sites write a sentence of marketing. Keep the words that describe the
 * food and drop the rest: "Rich and fudgy chocolate crinkle cookies are as fun to
 * make as they are delicious..." -> "Rich and fudgy chocolate crinkle cookies".
 */
export function condenseDescription(text, title = '') {
  const first = String(text || '').split(/(?<=[.!?])\s+/)[0] || '';
  let phrase = first.replace(/\s+/g, ' ').trim();
  if (!phrase) return '';
  phrase = phrase.replace(BLURB_LEAD, '');
  // Cut at the first clause boundary, then at the sentence's own verb.
  phrase = phrase.split(/\s*[,;:]\s*|\s+[\u2013\u2014]\s+|\s+-\s+/)[0];
  phrase = phrase.replace(BLURB_TAIL, '').replace(/[.!?]+$/, '').trim();

  let words = phrase.split(/\s+/).filter(Boolean);
  if (words.length > 8) words = words.slice(0, 8);
  const flatten = (s) => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
  if (words.length < 2) return '';
  const out = words.join(' ');
  // A phrase that only repeats the title adds nothing.
  if (flatten(out) === flatten(title)) return '';
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** "Serves 48", "48 cookies", "4-6 servings" -> just the count. */
export function cleanServings(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const deduped = text.replace(/^(\d+)\s+\1\b/, '$1');
  const number = deduped.match(/\d+(?:\s*(?:-|\u2013|to)\s*\d+)?/);
  return number ? number[0].replace(/\s+/g, '') : deduped.slice(0, 24);
}

function cleanLine(line) {
  return line
    .replace(/\u00a0/g, ' ')
    .replace(/[|]/g, ' ')
    .replace(/^[\s•·‣▪◦*\-–—+>»]+/, '')
    .replace(/^\(?\d{1,2}[).]\s+/, '')
    .replace(/^(?:step\s*\d{1,2}\s*[:.\-]?\s*)/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function isCheckboxNoise(line) {
  return /^(?:[□☐✓✔●○]|\[\s*\]|\(\s*\))$/.test(line);
}

function looksLikeIngredient(line) {
  if (!line) return false;
  const words = line.split(/\s+/);
  if (words.length > 14) return false;
  if (LEADING_QTY.test(line)) return true;
  const lower = line.toLowerCase().replace(/[(),.]/g, ' ');
  const tokens = lower.split(/\s+/).filter(Boolean);
  if (tokens.some((t) => UNIT_SET.has(t)) && tokens.length <= 10) return true;
  if (tokens.length <= 5 && tokens.some((t) => INGREDIENT_WORDS.has(t))) return true;
  if (/\b(to taste|for garnish|finely chopped|roughly chopped|at room temperature|divided)\b/i.test(line)) return true;
  return false;
}

function looksLikeStep(line) {
  if (!line) return false;
  const words = line.split(/\s+/);
  const firstWord = words[0].toLowerCase().replace(/[^a-zá-ú]/g, '');
  if (STEP_VERBS.has(firstWord) && words.length >= 3) return true;
  if (words.length >= 12) return true;
  if (/[.!?]$/.test(line) && words.length >= 6) return true;
  return false;
}

function titleCaseScore(line) {
  const words = line.split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  const capped = words.filter((w) => /^[A-Z]/.test(w)).length;
  return capped / words.length;
}

// A duration has to carry a number and a unit. Without this guard, "Cook mode on
// the Good Food app" reads as a cooking time of "mode on the Good Food app".
const TIME_VALUE = /\d+\s*(?:mins?|minutes?|hrs?|hours?|secs?|seconds?|days?|h\b|m\b)/i;

function timeAfter(line, label) {
  const match = line.match(new RegExp(`\\b${label}\\b\\s*[:\\-]?\\s*([^,;.]{2,24})`, 'i'));
  if (!match) return '';
  const value = match[1].trim();
  return TIME_VALUE.test(value) ? value : '';
}

function extractMeta(line) {
  const out = {};
  const yieldMatch = line.match(/\b(?:serves|servings?|yield|makes)\b\s*[:\-]?\s*(\d+(?:\s*[-–to]+\s*\d+)?[^,.;]{0,18})/i);
  if (yieldMatch && /\d/.test(yieldMatch[1])) out.servings = yieldMatch[1].trim();

  const prep = timeAfter(line, 'prep(?:aration)?(?:\\s*time)?');
  if (prep) out.prepTime = prep;

  const cook = timeAfter(line, '(?:cook|bake|baking|cooking)(?:\\s*time)?');
  if (cook) out.cookTime = cook;

  if (!out.cookTime) {
    const total = timeAfter(line, 'total(?:\\s*time)?');
    if (total) out.cookTime = total;
  }
  return out;
}

// Bylines, star ratings and review counts sit between the title and the recipe.
const BYLINE = /^(?:by\s|recipe by\b|adapted from\b|posted by\b|@[\w.]+$)|[★⭐]|\b\d+(?:\.\d+)?\s*(?:stars?|out of 5)\b|\b\d+\s*(?:reviews?|ratings?|comments?)\b/i;

const JUNK = /^(?:\d{1,2}:\d{2}|\d{1,3}%|[\d.,]+\s*(?:k|m)?\s*(?:likes?|views?|comments?|shares?|followers?)|save|saved|share|print|jump to recipe|rate this recipe|advertisement|sponsored|home|search|log ?in|sign ?up|follow|subscribe|www\.[^\s]+|https?:\/\/\S+|\d+\s*(?:min|hr|hour|minute)s?\s*ago)$/i;

/**
 * @param {string} text raw text, newline separated
 * @returns {{title:string, description:string, ingredients:string[], steps:string[], notes:string, servings:string, prepTime:string, cookTime:string, confidence:string}}
 */
export function parseRecipeText(text) {
  const result = {
    title: '', description: '', ingredients: [], steps: [], notes: '',
    servings: '', prepTime: '', cookTime: '', nutrition: {}, confidence: 'low',
  };
  if (!text || !text.trim()) return result;
  result.nutrition = parseNutritionText(text);

  const rawLines = text.split(/\r?\n/);
  const lines = [];
  for (const raw of rawLines) {
    const line = cleanLine(raw);
    if (!line) { lines.push({ text: '', blank: true, raw }); continue; }
    if (isCheckboxNoise(line) || JUNK.test(line)) continue;
    if (line.length < 2 && !/\d/.test(line)) continue;
    lines.push({ text: line, blank: false, raw });
  }

  // Pull out timing / yield wherever it appears, then keep the line for layout only.
  for (const line of lines) {
    if (line.blank) continue;
    const meta = extractMeta(line.text);
    for (const [key, value] of Object.entries(meta)) {
      if (!result[key]) { result[key] = value; line.meta = true; }
    }
  }

  const content = lines.filter((l) => !l.blank);

  // Pass 1: explicit section headings.
  let section = 'head';
  let sawIngredientHeading = false;
  let sawStepHeading = false;
  const head = [];
  const noteLines = [];
  for (const line of content) {
    const t = line.text;
    if (INGREDIENT_HEADINGS.test(t)) {
      sawIngredientHeading = true;
      section = 'ingredients';
      // "For the sauce:" style sub-headings are worth keeping as a label.
      if (/^for the\b/i.test(t)) result.ingredients.push(t.replace(/:?$/, ':'));
      continue;
    }
    if (STEP_HEADINGS.test(t)) { sawStepHeading = true; section = 'steps'; continue; }
    if (NOTE_HEADINGS.test(t)) { section = 'notes'; continue; }
    if (section === 'head') head.push(line);
    else if (section === 'ingredients') result.ingredients.push(t);
    else if (section === 'steps') result.steps.push(t);
    else noteLines.push(t);
  }

  const usedHeadings = sawIngredientHeading || sawStepHeading;
  if (usedHeadings) {
    result.confidence = sawIngredientHeading && sawStepHeading ? 'high' : 'medium';
    // Without a steps heading, long prose trailing the ingredients is almost certainly method.
    if (sawIngredientHeading && !sawStepHeading) {
      const kept = [];
      for (const line of result.ingredients) {
        if (kept.length && looksLikeStep(line) && !looksLikeIngredient(line)) result.steps.push(line);
        else kept.push(line);
      }
      result.ingredients = kept;
    }
  } else {
    // Pass 2: no headings at all — classify line by line.
    result.confidence = 'low';
    const body = content.slice();
    const classified = body.map((line) => ({
      line,
      ingredient: looksLikeIngredient(line.text),
      step: looksLikeStep(line.text),
    }));
    // Title: a short, mostly capitalised line near the top that does not open
    // with a quantity. A recipe name full of food words ("Garlic Butter Shrimp
    // Pasta") trips the ingredient test, so that test is not used here.
    let titleIdx = -1;
    for (let i = 0; i < Math.min(classified.length, 6); i += 1) {
      const text = classified[i].line.text;
      const words = text.split(/\s+/).length;
      if (classified[i].line.meta || BYLINE.test(text)) continue;
      if (LEADING_QTY.test(text) || classified[i].step) continue;
      if (words <= 12 && titleCaseScore(text) >= 0.4) { titleIdx = i; break; }
    }
    if (titleIdx === -1 && classified.length) {
      titleIdx = classified.findIndex((c) => !c.ingredient && !c.step);
    }
    if (titleIdx >= 0) {
      result.title = classified[titleIdx].line.text;
      classified.splice(titleIdx, 1);
    }
    for (const c of classified) {
      if (c.ingredient && !c.step) result.ingredients.push(c.line.text);
      else if (c.step) result.steps.push(c.line.text);
      else if (c.line.meta) result.notes += (result.notes ? '\n' : '') + c.line.text;
      else if (result.steps.length) result.steps.push(c.line.text);
      else result.ingredients.push(c.line.text);
    }
  }

  // Only meaningful when headings split the text: then `head` really is the title
  // block (title, byline, rating, timings). Without headings `head` holds the whole
  // document, so leaning on it would make the first ingredient the title.
  if (usedHeadings) {
    const headLines = head.filter((l) => !l.meta && !BYLINE.test(l.text) && !looksLikeStep(l.text));
    if (!result.title) {
      const candidate = headLines.find((l) => l.text.split(/\s+/).length <= 14);
      result.title = candidate ? candidate.text : (head[0] ? head[0].text : '');
    }
    result.description = headLines
      .map((l) => l.text)
      .filter((t) => t !== result.title)
      .join(' ')
      .slice(0, 400);
  }
  if (noteLines.length) result.notes = [result.notes, ...noteLines].filter(Boolean).join('\n');

  result.title = result.title.replace(/^recipe:\s*/i, '').replace(/\s*recipe$/i, '').trim();
  result.description = condenseDescription(result.description, result.title);
  result.servings = cleanServings(result.servings);
  result.ingredients = dedupe(result.ingredients);
  result.steps = mergeWrappedSteps(result.steps);
  return result;
}

// The macros worth keeping, in the order a label reads them.
export const NUTRIENTS = [
  { key: 'calories', label: 'Calories', unit: '' },
  { key: 'protein', label: 'Protein', unit: 'g' },
  { key: 'carbs', label: 'Carbs', unit: 'g' },
  { key: 'fat', label: 'Fat', unit: 'g' },
  { key: 'saturatedFat', label: 'Sat fat', unit: 'g' },
  { key: 'fiber', label: 'Fibre', unit: 'g' },
  { key: 'sugar', label: 'Sugar', unit: 'g' },
  // Sodium is published in mg by some sites and g by others, and plenty give a
  // bare number. Guessing turns 1.1 g of salt into 1.1 mg, so we never do.
  { key: 'sodium', label: 'Sodium', unit: 'mg', neverAssumeUnit: true },
  { key: 'servingSize', label: 'Serving', unit: '' },
];

const NUTRIENT_WORDS = {
  calories: /\b(?:calories|energy|kcal|cals?)\b/i,
  protein: /\bprotein\b/i,
  carbs: /\b(?:carbohydrates?|carbs?|total carbohydrate)\b/i,
  fat: /\b(?:total fat|fat)\b/i,
  saturatedFat: /\b(?:saturated(?:\s*fat)?|sat(?:\.|urated)?\s*fat)\b/i,
  fiber: /\b(?:fibre|fiber|dietary fibre|dietary fiber)\b/i,
  sugar: /\b(?:sugars?|total sugars?)\b/i,
  sodium: /\b(?:sodium|salt)\b/i,
};

/**
 * Normalise one nutrient value. Sites write "320 kcal", "320", "12 g" and
 * "12g" interchangeably; store a number plus the unit we expect.
 */
export function cleanNutrient(value, unit = '', key = '') {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  if (!text) return '';
  // A serving size is a description ("1 cookie", "2 pancakes"), not a quantity.
  if (key === 'servingSize') return text.slice(0, 24);
  const match = text.match(/(\d+(?:[.,]\d+)?)/);
  if (!match) return text.slice(0, 20);
  const number = match[1].replace(',', '.').replace(/\.0+$/, '');
  if (!unit) {
    // Calories: a bare number reads better than "320 calories".
    const own = text.match(/\b(kcal|cal|calories)\b/i);
    return own && /kcal/i.test(own[1]) ? `${number} kcal` : number;
  }
  // The unit may be joined to the number ("480mg"), where \b would not match;
  // mg/kg are listed before g so the longer unit wins.
  const given = text.match(/\d\s*(mg|kg|ml|oz|g)\b/i);
  if (given) return `${number}${given[1].toLowerCase()}`;
  const spec = NUTRIENTS.find((n) => n.key === key);
  // No unit in the source and none safe to assume: report the bare number.
  if (spec && spec.neverAssumeUnit) return number;
  return `${number}${unit.toLowerCase()}`;
}

/** Read macros out of a block of text, e.g. an OCR'd nutrition label. */
export function parseNutritionText(text) {
  const out = {};
  if (!text) return out;
  const flat = String(text).replace(/\s+/g, ' ');
  for (const [key, word] of Object.entries(NUTRIENT_WORDS)) {
    // "Protein 12g" and "Protein: 12 g" both, but also "12g protein".
    const after = flat.match(new RegExp(`${word.source}\\s*[:\\-]?\\s*(\\d+(?:[.,]\\d+)?\\s*(?:k?cal|mg|g)?)`, 'i'));
    const before = flat.match(new RegExp(`(\\d+(?:[.,]\\d+)?\\s*(?:k?cal|mg|g)?)\\s*(?:of\\s*)?${word.source}`, 'i'));
    const raw = (after && after[1]) || (before && before[1]);
    if (!raw) continue;
    const spec = NUTRIENTS.find((n) => n.key === key);
    const value = cleanNutrient(raw, spec ? spec.unit : '', key);
    if (value) out[key] = value;
  }
  return out;
}

/** True when there is at least one macro worth displaying. */
export function hasNutrition(nutrition) {
  return Boolean(nutrition && Object.values(nutrition).some(Boolean));
}

function hasUnit(line) {
  return line.toLowerCase().replace(/[(),.]/g, ' ').split(/\s+/).some((t) => UNIT_SET.has(t));
}

/**
 * Does this parse actually look like a recipe, or did we just shred a page that
 * never had one? Structured data is trusted on sight; this is the gate for text
 * we had to interpret, so that a 404 page, a category listing or an author bio
 * is refused instead of being saved as a recipe.
 *
 * The test is proportional rather than absolute: real ingredient lists are mostly
 * measured, and real methods are mostly instructions.
 */
export function looksLikeRecipe(parsed) {
  const ingredients = (parsed.ingredients || []).filter((line) => !/:$/.test(line));
  const steps = parsed.steps || [];
  if (ingredients.length < 3 || steps.length < 2) return false;

  const measured = ingredients.filter((line) => LEADING_QTY.test(line) || hasUnit(line)).length;
  if (measured < 2 || measured / ingredients.length < 0.4) return false;

  const instructions = steps.filter((step) => looksLikeStep(step)).length;
  return instructions >= 2 && instructions / steps.length >= 0.4;
}

function dedupe(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const key = item.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** OCR breaks a sentence across lines; rejoin fragments that clearly continue. */
function mergeWrappedSteps(steps) {
  const out = [];
  for (const step of steps) {
    const prev = out[out.length - 1];
    const startsLower = /^[a-z]/.test(step);
    const prevUnfinished = prev && !/[.!?:]$/.test(prev);
    if (prev && startsLower && prevUnfinished) {
      out[out.length - 1] = `${prev} ${step}`.replace(/\s{2,}/g, ' ');
    } else {
      out.push(step);
    }
  }
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Merge several screenshots of one recipe into a single parse. */
export function parseMany(texts) {
  const joined = texts.filter(Boolean).join('\n\n');
  const combined = parseRecipeText(joined);
  if (combined.ingredients.length && combined.steps.length) return combined;
  // Each screenshot may be a separate section; parse individually and stitch.
  const parts = texts.filter(Boolean).map(parseRecipeText);
  const merged = {
    title: combined.title || parts.map((p) => p.title).find(Boolean) || '',
    description: combined.description,
    ingredients: dedupe(parts.flatMap((p) => p.ingredients)),
    steps: mergeWrappedSteps(parts.flatMap((p) => p.steps)),
    notes: parts.map((p) => p.notes).filter(Boolean).join('\n'),
    servings: parts.map((p) => p.servings).find(Boolean) || '',
    prepTime: parts.map((p) => p.prepTime).find(Boolean) || '',
    cookTime: parts.map((p) => p.cookTime).find(Boolean) || '',
    nutrition: Object.assign({}, ...parts.map((p) => p.nutrition || {})),
    confidence: combined.confidence,
  };
  return merged.ingredients.length + merged.steps.length >= combined.ingredients.length + combined.steps.length
    ? merged
    : combined;
}
