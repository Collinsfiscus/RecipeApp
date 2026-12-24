// IndexedDB storage. Everything lives on this device; nothing is uploaded.

const DB_NAME = 'recipe-box';
const DB_VERSION = 1;

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      if (!db.objectStoreNames.contains('recipes')) {
        const store = db.createObjectStore('recipes', { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt');
        store.createIndex('title', 'titleKey');
      }
      if (!db.objectStoreNames.contains('images')) {
        db.createObjectStore('images', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
      void event;
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Database upgrade blocked by another open tab.'));
  });
  return dbPromise;
}

async function tx(storeNames, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeNames, mode);
    let result;
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error('Transaction aborted'));
    try {
      result = fn(transaction);
    } catch (err) {
      try { transaction.abort(); } catch (_) { /* already aborting */ }
      reject(err);
    }
  });
}

function reqToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function newId(prefix = 'r') {
  const rand = crypto.getRandomValues(new Uint32Array(2));
  return `${prefix}_${Date.now().toString(36)}_${rand[0].toString(36)}${rand[1].toString(36)}`;
}

export function blankRecipe() {
  const now = new Date().toISOString();
  return {
    id: newId(),
    title: '',
    description: '',
    ingredients: [],
    steps: [],
    tags: [],
    servings: '',
    prepTime: '',
    cookTime: '',
    source: '',
    notes: '',
    nutrition: {},
    favorite: false,
    imageIds: [],
    createdAt: now,
    updatedAt: now,
  };
}

function normalise(recipe) {
  const base = blankRecipe();
  const merged = { ...base, ...recipe };
  merged.title = String(merged.title || '').trim();
  merged.titleKey = merged.title.toLowerCase();
  merged.ingredients = (merged.ingredients || []).map((s) => String(s).trim()).filter(Boolean);
  merged.steps = (merged.steps || []).map((s) => String(s).trim()).filter(Boolean);
  merged.tags = [...new Set((merged.tags || []).map((t) => String(t).trim().toLowerCase()).filter(Boolean))];
  merged.imageIds = (merged.imageIds || []).filter(Boolean);
  merged.nutrition = Object.fromEntries(
    Object.entries(merged.nutrition || {})
      .map(([key, value]) => [key, String(value == null ? '' : value).trim()])
      .filter(([, value]) => value),
  );
  merged.favorite = Boolean(merged.favorite);
  merged.searchText = [
    merged.title,
    merged.description,
    merged.notes,
    merged.source,
    merged.tags.join(' '),
    merged.ingredients.join(' '),
    merged.steps.join(' '),
  ].join(' \n ').toLowerCase();
  return merged;
}

export async function saveRecipe(recipe) {
  const record = normalise({ ...recipe, updatedAt: new Date().toISOString() });
  await tx('recipes', 'readwrite', (t) => t.objectStore('recipes').put(record));
  return record;
}

export async function getRecipe(id) {
  const db = await openDb();
  return reqToPromise(db.transaction('recipes').objectStore('recipes').get(id));
}

export async function allRecipes() {
  const db = await openDb();
  const list = await reqToPromise(db.transaction('recipes').objectStore('recipes').getAll());
  return list.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

export async function deleteRecipe(id) {
  const recipe = await getRecipe(id);
  const imageIds = recipe ? recipe.imageIds || [] : [];
  await tx(['recipes', 'images'], 'readwrite', (t) => {
    t.objectStore('recipes').delete(id);
    const images = t.objectStore('images');
    imageIds.forEach((imageId) => images.delete(imageId));
  });
}

export async function putImage(blob) {
  const id = newId('img');
  await tx('images', 'readwrite', (t) => t.objectStore('images').put({ id, blob, createdAt: Date.now() }));
  return id;
}

export async function getImage(id) {
  const db = await openDb();
  const row = await reqToPromise(db.transaction('images').objectStore('images').get(id));
  return row ? row.blob : null;
}

export async function deleteImage(id) {
  await tx('images', 'readwrite', (t) => t.objectStore('images').delete(id));
}

export async function getMeta(key, fallback = null) {
  const db = await openDb();
  const row = await reqToPromise(db.transaction('meta').objectStore('meta').get(key));
  return row ? row.value : fallback;
}

export async function setMeta(key, value) {
  await tx('meta', 'readwrite', (t) => t.objectStore('meta').put({ key, value }));
}

/** Remove image blobs no recipe references any more. */
export async function pruneOrphanImages() {
  const db = await openDb();
  const recipes = await reqToPromise(db.transaction('recipes').objectStore('recipes').getAll());
  const used = new Set();
  recipes.forEach((r) => (r.imageIds || []).forEach((id) => used.add(id)));
  const ids = await reqToPromise(db.transaction('images').objectStore('images').getAllKeys());
  const orphans = ids.filter((id) => !used.has(id));
  if (orphans.length) {
    await tx('images', 'readwrite', (t) => {
      const store = t.objectStore('images');
      orphans.forEach((id) => store.delete(id));
    });
  }
  return orphans.length;
}

export async function estimateUsage() {
  if (!navigator.storage || !navigator.storage.estimate) return null;
  try {
    return await navigator.storage.estimate();
  } catch (_) {
    return null;
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function dataUrlToBlob(dataUrl) {
  const res = await fetch(dataUrl);
  return res.blob();
}

/** Full backup: recipes plus their photos, as one JSON file. */
export async function exportAll({ includeImages = true } = {}) {
  const recipes = await allRecipes();
  const images = {};
  if (includeImages) {
    for (const recipe of recipes) {
      for (const id of recipe.imageIds || []) {
        const blob = await getImage(id);
        if (blob) images[id] = await blobToDataUrl(blob);
      }
    }
  }
  return {
    format: 'recipe-box-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    recipes: recipes.map(({ searchText, titleKey, ...rest }) => {
      void searchText; void titleKey;
      return includeImages ? rest : { ...rest, imageIds: [] };
    }),
    images,
  };
}

export async function importAll(payload, { replace = false } = {}) {
  if (!payload || payload.format !== 'recipe-box-backup' || !Array.isArray(payload.recipes)) {
    throw new Error('That file is not a Recipe Box backup.');
  }
  if (replace) {
    await tx(['recipes', 'images'], 'readwrite', (t) => {
      t.objectStore('recipes').clear();
      t.objectStore('images').clear();
    });
  }
  const existing = new Set((await allRecipes()).map((r) => r.id));
  const imageMap = new Map();
  for (const [oldId, dataUrl] of Object.entries(payload.images || {})) {
    try {
      imageMap.set(oldId, await putImage(await dataUrlToBlob(dataUrl)));
    } catch (_) { /* skip an image we cannot decode */ }
  }
  let added = 0;
  for (const recipe of payload.recipes) {
    const copy = { ...recipe };
    copy.imageIds = (copy.imageIds || []).map((id) => imageMap.get(id)).filter(Boolean);
    if (existing.has(copy.id)) copy.id = newId();
    copy.createdAt = copy.createdAt || new Date().toISOString();
    await saveRecipe(copy);
    added += 1;
  }
  return added;
}
