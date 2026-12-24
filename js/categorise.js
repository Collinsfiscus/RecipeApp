// Works out what a recipe *is* - a category, a sub-category and a few useful
// labels - from its title, ingredients and method. Rule-based and offline, like
// everything else here. Suggestions only: the editor lets you change them.

/**
 * Each sub-category owns the patterns that identify it. A hit in the title counts
 * for much more than a hit in the ingredients, because "serve with crusty bread"
 * should not file a stew under breads.
 */
const CATEGORIES = [
  {
    name: 'desserts',
    subs: [
      { name: 'cookies', re: /\bcookies?|crinkles?|snickerdoodles?|shortbread|biscotti|macarons?|gingerbread|brownie bites\b/ },
      { name: 'brownies & bars', re: /\bbrownies?|blondies?|flapjacks?|(?:lemon|cereal|granola)\s+bars?|traybake/ },
      { name: 'cakes', re: /\bcakes?|cupcakes?|cheesecakes?|gateau|sponge|frosting|buttercream/ },
      { name: 'pies & tarts', re: /\bpies?|tarts?|galettes?|cobblers?|crumbles?|crisps?|pastry cream/ },
      { name: 'frozen', re: /\bice cream|gelato|sorbet|granita|popsicles?|semifreddo|frozen yogh?urt/ },
      { name: 'puddings & custards', re: /\bpuddings?|custards?|panna cotta|mousse|flan|cr[eè]me br[uû]l[eé]e|trifle/ },
      { name: 'candy', re: /\bfudge|toffee|brittle|truffles?|caramels?|marshmallows?|pralines?/ },
      { name: 'doughnuts & pastries', re: /\bdoughnuts?|donuts?|churros?|croissants?|danish|[ée]clairs?|cinnamon rolls?/ },
    ],
    hints: /\bdessert|sweet|baking|powdered sugar|icing sugar|confectioners/,
  },
  {
    name: 'breakfast',
    subs: [
      { name: 'pancakes & waffles', re: /\bpancakes?|waffles?|crepes?|french toast|dutch baby/ },
      { name: 'eggs', re: /\bomelett?es?|frittatas?|scrambled eggs|shakshuka|eggs benedict|quiche/ },
      { name: 'oats & cereal', re: /\boatmeal|porridge|granola|muesli|overnight oats|bircher/ },
      { name: 'muffins & scones', re: /\bmuffins?|scones?|banana bread/ },
      { name: 'smoothies', re: /\bsmoothies?|a[çc]a[ií] bowls?|protein shakes?/ },
    ],
    hints: /\bbreakfast|brunch|morning/,
  },
  {
    name: 'mains',
    subs: [
      { name: 'chicken', re: /\bchicken|turkey|poultry|drumsticks?|chicken thighs?|wings?/ },
      { name: 'beef', re: /\bbeef|steaks?|brisket|mince|ground beef|meatballs?|meatloaf|burgers?/ },
      { name: 'pork', re: /\bpork|bacon|sausages?|ham|chorizo|ribs\b/ },
      { name: 'seafood', re: /\bsalmon|tuna|cod|shrimps?|prawns?|fish|scallops?|mussels?|crab|lobster/ },
      { name: 'pasta', re: /\bpasta|spaghetti|lasagne?a?|linguine|penne|rigatoni|gnocchi|noodles?|ravioli|carbonara|mac and cheese/ },
      { name: 'soups & stews', re: /\bsoups?|stews?|chow?ders?|bisques?|broths?|chil[li]i\b|ramen|pho\b/ },
      { name: 'curries', re: /\bcurr(?:y|ies)|tikka|masala|korma|dal\b|tagine/ },
      { name: 'pizza', re: /\bpizza|calzone|focaccia bread/ },
      { name: 'tacos & wraps', re: /\btacos?|burritos?|quesadillas?|enchiladas?|fajitas?|wraps?/ },
      { name: 'vegetarian mains', re: /\btofu|tempeh|chickpeas?|lentils?|black beans?|paneer|halloumi/ },
    ],
    hints: /\bdinner|supper|main course|entr[ée]e|weeknight/,
  },
  {
    name: 'sides',
    subs: [
      { name: 'salads', re: /\bsalads?|slaw|coleslaw|tabbouleh/ },
      { name: 'potatoes', re: /\bpotatoes?|fries|mash(?:ed)?|gratin|hash browns?/ },
      { name: 'vegetables', re: /\broasted vegetables?|green beans?|brussels sprouts?|asparagus|broccoli|cauliflower|carrots glazed/ },
      { name: 'rice & grains', re: /\brice\b|pilaf|risotto|quinoa|couscous|farro|bulgur/ },
    ],
    hints: /\bside dish|sides\b|accompaniment/,
  },
  {
    name: 'breads',
    subs: [
      { name: 'yeast breads', re: /\bsourdough|focaccia|baguette|brioche|challah|ciabatta|dinner rolls?|bread loaf/ },
      { name: 'quick breads', re: /\bcornbread|soda bread|flatbreads?|naan|tortillas?|biscuits\b/ },
    ],
    hints: /\bbread|dough|proof|knead|yeast/,
  },
  {
    name: 'drinks',
    subs: [
      { name: 'cocktails', re: /\bcocktails?|margarita|martini|mojito|negroni|sangria|punch\b/ },
      { name: 'coffee & tea', re: /\blatte|coffee|espresso|chai|matcha|tea\b/ },
      { name: 'other drinks', re: /\blemonade|hot chocolate|mocktails?|infused water|juice\b/ },
    ],
    hints: /\bdrink|beverage|cocktail/,
  },
  {
    name: 'sauces & condiments',
    subs: [
      { name: 'sauces', re: /\bsauces?|gravy|pesto|marinara|b[ée]chamel|hollandaise|chimichurri/ },
      { name: 'dips & spreads', re: /\bdips?|hummus|guacamole|salsa|tzatziki|aioli|tapenade/ },
      { name: 'dressings', re: /\bdressings?|vinaigrettes?/ },
      { name: 'preserves', re: /\bjams?|jellies|marmalades?|pickles?|chutneys?|preserves?/ },
    ],
    hints: /\bcondiment|sauce|dressing/,
  },
  {
    name: 'snacks',
    subs: [
      { name: 'appetisers', re: /\bappetiz|appetis|canap[ée]s?|bruschetta|deviled eggs|sliders?/ },
      { name: 'savoury snacks', re: /\bpopcorn|crackers?|chips\b|trail mix|energy balls?|protein bars?/ },
    ],
    hints: /\bsnack|starter|party food|finger food/,
  },
];

// Labels that sit alongside the category rather than replacing it.
const LABELS = [
  { tag: 'meal prep', re: /\bmeal[- ]prep|make[- ]ahead|batch cook|prep ahead|store in an airtight container for (?:up to )?\d|refrigerate for up to \d|divide between \d+ containers|lunch(?:es)? for the week/ },
  { tag: 'freezer friendly', re: /\bfreezer[- ]friendly|freeze(?:s|\s+well)?\b|frozen for up to \d|thaw/ },
  { tag: 'slow cooker', re: /\bslow cooker|crock[- ]?pot/ },
  { tag: 'instant pot', re: /\binstant pot|pressure cook/ },
  { tag: 'air fryer', re: /\bair fry|air[- ]fryer/ },
  { tag: 'one pan', re: /\bone[- ](?:pan|pot|skillet|tray)|sheet[- ]pan|traybake/ },
  { tag: 'no bake', re: /\bno[- ]bake|without baking/ },
  { tag: 'grilling', re: /\bgrill(?:ed|ing)?\b|barbecue|bbq\b/ },
  { tag: 'holiday', re: /\bholiday|christmas|thanksgiving|easter|halloween|festive/ },
  { tag: 'gluten free', re: /\bgluten[- ]free/ },
  { tag: 'dairy free', re: /\bdairy[- ]free/ },
  { tag: 'vegan', re: /\bvegan\b/ },
];

const MEAT = /\bchicken|beef|pork|bacon|ham|turkey|lamb|veal|sausages?|salmon|tuna|cod|shrimps?|prawns?|fish|anchov|gelatin|chorizo|pepperoni|duck|stock(?!\s*photo)|broth/;
const ANIMAL = /\bmilk|butter|cheese|cream|yogh?urt|eggs?|honey|parmesan|mascarpone/;

function scoreField(re, text, weight) {
  if (!text) return 0;
  const matches = text.match(new RegExp(re.source, 'gi'));
  return matches ? Math.min(matches.length, 3) * weight : 0;
}

/**
 * @param {{title?:string, description?:string, ingredients?:string[], steps?:string[], notes?:string, tags?:string[], servings?:string, prepTime?:string, cookTime?:string}} recipe
 * @returns {{category:string, subcategory:string, tags:string[]}}
 */
export function categorise(recipe = {}) {
  const title = String(recipe.title || '').toLowerCase();
  const sourceTags = (recipe.tags || []).join(' ').toLowerCase();
  const ingredients = (recipe.ingredients || []).join('\n').toLowerCase();
  const steps = (recipe.steps || []).join('\n').toLowerCase();
  const blurb = `${recipe.description || ''} ${recipe.notes || ''}`.toLowerCase();
  const everything = [title, sourceTags, blurb, ingredients, steps].join('\n');

  let best = null;
  for (const category of CATEGORIES) {
    let categoryScore = scoreField(category.hints, `${title} ${sourceTags}`, 3)
      + scoreField(category.hints, blurb, 1.5)
      + scoreField(category.hints, steps, 0.5);
    let bestSub = null;
    for (const sub of category.subs) {
      const score = scoreField(sub.re, title, 10)
        + scoreField(sub.re, sourceTags, 5)
        + scoreField(sub.re, blurb, 2)
        + scoreField(sub.re, ingredients, 1)
        + scoreField(sub.re, steps, 0.5);
      if (score > 0 && (!bestSub || score > bestSub.score)) bestSub = { name: sub.name, score };
    }
    const total = categoryScore + (bestSub ? bestSub.score : 0);
    if (total > 0 && (!best || total > best.total)) {
      best = { category: category.name, subcategory: bestSub ? bestSub.name : '', total };
    }
  }

  const tags = [];
  if (best) {
    tags.push(best.category);
    if (best.subcategory) tags.push(best.subcategory);
  }

  for (const label of LABELS) {
    if (label.re.test(everything)) tags.push(label.tag);
  }

  // A big yield plus storage talk is the real signal for meal prep.
  const yieldNumber = parseInt(String(recipe.servings || '').replace(/[^\d]/g, ''), 10);
  if (!tags.includes('meal prep') && yieldNumber >= 6 && /\bcontainers?|refrigerate|leftovers|reheat|store/.test(steps)) {
    tags.push('meal prep');
  }

  const totalMinutes = minutesOf(recipe.prepTime) + minutesOf(recipe.cookTime);
  if (totalMinutes > 0 && totalMinutes <= 30) tags.push('quick');

  // Diet labels only where they help someone choose. "Vegetarian" on a batch of
  // cookies is true and useless; on a main course it is worth knowing.
  const dietMatters = best && ['mains', 'sides', 'breakfast', 'snacks'].includes(best.category);
  if (dietMatters && !tags.includes('vegan') && ingredients && !MEAT.test(ingredients)) {
    tags.push('vegetarian');
    if (!ANIMAL.test(ingredients)) tags.push('vegan');
  }

  return {
    category: best ? best.category : '',
    subcategory: best ? best.subcategory : '',
    tags: [...new Set(tags)],
  };
}

// Sites tag recipes "Dessert" where we say "desserts"; fold them together so the
// chip row does not show both.
const ALIASES = new Map(Object.entries({
  dessert: 'desserts', sweets: 'desserts', pudding: 'desserts',
  main: 'mains', 'main course': 'mains', 'main dish': 'mains', entree: 'mains', dinner: 'mains', supper: 'mains',
  side: 'sides', 'side dish': 'sides', appetizer: 'snacks', appetiser: 'snacks', starter: 'snacks', snack: 'snacks',
  drink: 'drinks', beverage: 'drinks', beverages: 'drinks',
  bread: 'breads', sauce: 'sauces & condiments', condiment: 'sauces & condiments',
  cookie: 'cookies', cake: 'cakes', brownie: 'brownies & bars', pie: 'pies & tarts',
  soup: 'soups & stews', stew: 'soups & stews', salad: 'salads', curry: 'curries',
  'meal-prep': 'meal prep', mealprep: 'meal prep', 'make ahead': 'meal prep', 'make-ahead': 'meal prep',
  'gluten-free': 'gluten free', 'dairy-free': 'dairy free', 'freezer-friendly': 'freezer friendly',
}));

/** Fold aliases, drop near-duplicates and keep the list short enough to scan. */
export function tidyTags(tags, limit = 7) {
  const seen = new Set();
  const out = [];
  for (const raw of tags) {
    const lower = String(raw || '').trim().toLowerCase();
    if (!lower || lower.length > 28) continue;
    const tag = ALIASES.get(lower) || lower;
    // "cookie"/"cookies" and the like, once aliases are applied.
    const key = tag.replace(/s$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return sortTags(out).slice(0, limit);
}

function minutesOf(value) {
  if (!value) return 0;
  const text = String(value).toLowerCase();
  let total = 0;
  const hours = text.match(/(\d+)\s*(?:hr|hour)/);
  const mins = text.match(/(\d+)\s*(?:min)/);
  if (hours) total += Number(hours[1]) * 60;
  if (mins) total += Number(mins[1]);
  if (!hours && !mins) {
    const bare = text.match(/^(\d+)$/);
    if (bare) total += Number(bare[1]);
  }
  return total;
}

/** Category first, sub-category second, labels after - keeps the chip row readable. */
export function sortTags(tags) {
  const categories = CATEGORIES.map((c) => c.name);
  const subs = CATEGORIES.flatMap((c) => c.subs.map((s) => s.name));
  const rank = (tag) => {
    if (categories.includes(tag)) return 0;
    if (subs.includes(tag)) return 1;
    return 2;
  };
  return [...tags].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}
