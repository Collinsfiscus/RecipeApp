import * as db from './db.js';
import { parseRecipeText, parseMany, scaleIngredient } from './parse.js';
import * as ocr from './ocr.js';
import { importFromUrl, fetchImage, RELAYS, DEFAULT_RELAY } from './url-import.js';
import { categorise, sortTags, tidyTags } from './categorise.js';
import { NUTRIENTS, hasNutrition } from './parse.js';

const view = document.getElementById('view');
const toastEl = document.getElementById('toast');
const dialog = document.getElementById('dialog');

/* ------------------------------------------------------------------ utils */

const esc = (value) => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

let toastTimer = null;
function toast(message, ms = 2600) {
  toastEl.textContent = message;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
}

function confirmAction({ title, text, confirmLabel = 'Confirm', danger = true }) {
  document.getElementById('dialog-title').textContent = title;
  document.getElementById('dialog-text').textContent = text;
  const confirmBtn = document.getElementById('dialog-confirm');
  confirmBtn.textContent = confirmLabel;
  confirmBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
  });
}

/** Object URLs created for the current view, revoked when we navigate away. */
let liveUrls = [];
function objectUrl(blob) {
  const url = URL.createObjectURL(blob);
  liveUrls.push(url);
  return url;
}
function releaseUrls() {
  liveUrls.forEach((url) => URL.revokeObjectURL(url));
  liveUrls = [];
}

function relativeDate(iso) {
  if (!iso) return '';
  const then = new Date(iso);
  const days = Math.floor((Date.now() - then.getTime()) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  return then.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}

function linesToList(text) {
  return String(text || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

const ICON = {
  back: '<svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><path d="M15 5 8 12l7 7" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  search: '<svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  plus: '<svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  image: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m4 16 4.5-4.5 3 3L15 11l5 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="9" cy="9.2" r="1.3" fill="currentColor"/></svg>',
  info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 11v5.5M12 7.8v.01" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
};

function starIcon(filled) {
  return `<svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><path d="m12 3.6 2.6 5.3 5.9.86-4.26 4.15 1 5.88L12 17.02l-5.24 2.77 1-5.88L3.5 9.76l5.9-.86Z" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
}

/* ------------------------------------------------------- shared rendering */

async function thumbFor(recipe) {
  const id = (recipe.imageIds || [])[0];
  if (!id) return null;
  const blob = await db.getImage(id);
  return blob ? objectUrl(blob) : null;
}

function recipeCard(recipe, thumbUrl) {
  const bits = [];
  if (recipe.servings) bits.push(esc(recipe.servings));
  if (recipe.ingredients.length) bits.push(`${recipe.ingredients.length} ingredients`);
  if (recipe.cookTime) bits.push(esc(recipe.cookTime));
  bits.push(relativeDate(recipe.updatedAt));
  const thumb = thumbUrl
    ? `<img class="recipe-thumb" src="${thumbUrl}" alt="" loading="lazy">`
    : '<div class="recipe-thumb" aria-hidden="true">🍲</div>';
  return `<a class="recipe-card" href="#/r/${esc(recipe.id)}">
    ${thumb}
    <div class="recipe-card-body">
      <div class="recipe-card-title">${esc(recipe.title || 'Untitled recipe')} ${recipe.favorite ? '<span class="star" aria-label="Favourite">★</span>' : ''}</div>
      <div class="recipe-card-meta">${bits.map((b) => `<span>${b}</span>`).join('')}</div>
    </div>
  </a>`;
}

/* -------------------------------------------------------------- list view */

const listState = { query: '', tag: '', favouritesOnly: false };

async function renderList() {
  const recipes = await db.allRecipes();
  const tags = sortTags([...new Set(recipes.flatMap((r) => r.tags || []))]);

  const filtered = recipes.filter((r) => {
    if (listState.favouritesOnly && !r.favorite) return false;
    if (listState.tag && !(r.tags || []).includes(listState.tag)) return false;
    if (!listState.query) return true;
    const needles = listState.query.toLowerCase().split(/\s+/).filter(Boolean);
    const hay = r.searchText || '';
    return needles.every((n) => hay.includes(n));
  });

  const cards = [];
  for (const recipe of filtered) {
    cards.push(recipeCard(recipe, await thumbFor(recipe)));
  }

  const chips = [
    `<button class="chip" data-fav aria-pressed="${listState.favouritesOnly}">★ Favourites</button>`,
    ...tags.map((t) => `<button class="chip" data-tag="${esc(t)}" aria-pressed="${listState.tag === t}">${esc(t)}</button>`),
  ].join('');

  let body;
  if (!recipes.length) {
    body = `<div class="empty">
      <h2>No recipes yet</h2>
      <p>Add one from a link or a screenshot, or type it in yourself.</p>
      <div class="row" style="justify-content:center">
        <a class="btn btn-primary" href="#/import">${ICON.plus}<span>Add a recipe</span></a>
        <a class="btn btn-outline" href="#/edit/new">Write one</a>
      </div>
    </div>`;
  } else if (!filtered.length) {
    body = `<div class="empty"><h2>Nothing matched</h2><p>Try a different search or clear the filters.</p></div>`;
  } else {
    body = `<div class="recipe-grid">${cards.join('')}</div>`;
  }

  view.innerHTML = `
    <div class="page-head">
      <h1>Recipes</h1>
      <div class="spacer"></div>
      <a class="btn btn-outline btn-sm" href="#/edit/new">${ICON.plus}<span>New</span></a>
    </div>
    <div class="searchbar">
      ${ICON.search}
      <input type="search" id="q" placeholder="Search titles, ingredients, steps…" value="${esc(listState.query)}" autocomplete="off" enterkeyhint="search">
    </div>
    ${recipes.length ? `<div class="chips">${chips}</div>` : ''}
    ${recipes.length ? `<p class="faint" style="margin:.7rem 0 0">${filtered.length} of ${recipes.length} recipe${recipes.length === 1 ? '' : 's'}</p>` : ''}
    ${body}
  `;

  const input = document.getElementById('q');
  if (input) {
    input.addEventListener('input', debounce(() => {
      listState.query = input.value;
      const caret = input.selectionStart;
      renderList().then(() => {
        const next = document.getElementById('q');
        if (next) { next.focus(); next.setSelectionRange(caret, caret); }
      });
    }, 180));
  }
  view.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      if (chip.dataset.fav !== undefined) listState.favouritesOnly = !listState.favouritesOnly;
      else listState.tag = listState.tag === chip.dataset.tag ? '' : chip.dataset.tag;
      renderList();
    });
  });
}

function debounce(fn, ms) {
  let t = null;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

/* ------------------------------------------------------------ detail view */

const checkKey = (id) => `checks:${id}`;

function loadChecks(id) {
  try { return JSON.parse(localStorage.getItem(checkKey(id))) || { ing: [], step: [] }; }
  catch (_) { return { ing: [], step: [] }; }
}
function saveChecks(id, checks) {
  try { localStorage.setItem(checkKey(id), JSON.stringify(checks)); } catch (_) { /* private mode */ }
}

let wakeLock = null;
async function setWakeLock(on) {
  try {
    if (on && 'wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
      return true;
    }
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (_) { return false; }
  return false;
}

async function renderDetail(id) {
  const recipe = await db.getRecipe(id);
  if (!recipe) {
    view.innerHTML = `<div class="empty"><h2>Recipe not found</h2><p>It may have been deleted.</p><a class="btn btn-outline" href="#/">Back to recipes</a></div>`;
    return;
  }
  const checks = loadChecks(id);
  let factor = 1;

  const images = [];
  for (const imageId of recipe.imageIds || []) {
    const blob = await db.getImage(imageId);
    if (blob) images.push(objectUrl(blob));
  }

  const meta = [];
  if (recipe.servings) meta.push(`<span class="meta-pill">🍽 ${esc(recipe.servings)}</span>`);
  if (recipe.prepTime) meta.push(`<span class="meta-pill">⏱ Prep ${esc(recipe.prepTime)}</span>`);
  if (recipe.cookTime) meta.push(`<span class="meta-pill">🔥 ${esc(recipe.cookTime)}</span>`);

  view.innerHTML = `
    <div class="page-head">
      <a class="btn btn-ghost btn-sm" href="#/" aria-label="Back to recipes">${ICON.back}</a>
      <div class="spacer"></div>
      <button class="btn btn-ghost btn-sm" id="fav" aria-pressed="${recipe.favorite}" aria-label="Favourite">${starIcon(recipe.favorite)}</button>
      <a class="btn btn-outline btn-sm" href="#/edit/${esc(recipe.id)}">Edit</a>
    </div>

    ${images.length ? `<div class="hero"><img src="${images[0]}" alt="" ></div>` : ''}

    <h1 class="recipe-title">${esc(recipe.title || 'Untitled recipe')}</h1>
    ${recipe.description ? `<p class="muted">${esc(recipe.description)}</p>` : ''}
    ${meta.length ? `<div class="meta-row">${meta.join('')}</div>` : ''}
    ${recipe.tags.length ? `<div class="tag-list" style="margin-bottom:1rem">${recipe.tags.map((t) => `<a class="tag" href="#/" data-tag="${esc(t)}">${esc(t)}</a>`).join('')}</div>` : ''}

    ${recipe.ingredients.length ? `
    <section class="section">
      <div class="section-head">
        <h2>Ingredients</h2>
        <div class="spacer"></div>
        <div class="scaler" role="group" aria-label="Scale ingredients">
          ${[0.5, 1, 2, 3].map((f) => `<button data-factor="${f}" aria-pressed="${f === 1}">${f === 0.5 ? '½×' : `${f}×`}</button>`).join('')}
        </div>
      </div>
      <ul class="check-list" id="ingredients"></ul>
    </section>` : ''}

    ${recipe.steps.length ? `
    <section class="section">
      <div class="section-head">
        <h2>Method</h2>
        <div class="spacer"></div>
        <button class="btn btn-ghost btn-sm" id="reset-checks">Reset ticks</button>
      </div>
      <ol class="steps">
        ${recipe.steps.map((step, i) => `
          <li><label>
            <input type="checkbox" data-step="${i}" ${checks.step.includes(i) ? 'checked' : ''}>
            <span class="step-text">${esc(step)}</span>
          </label></li>`).join('')}
      </ol>
    </section>` : ''}

    ${recipe.notes ? `<section class="section">
      <div class="section-head"><h2>Notes</h2></div>
      <div class="notes-block">${esc(recipe.notes)}</div>
    </section>` : ''}

    ${hasNutrition(recipe.nutrition) ? `<section class="section">
      <div class="section-head">
        <h2>Nutrition</h2>
        <div class="spacer"></div>
        <span class="faint" id="macro-basis">per serving</span>
      </div>
      <div class="macros" id="macros"></div>
    </section>` : ''}

    ${images.length > 1 ? `<section class="section"><div class="section-head"><h2>Screenshots</h2></div><div class="photo-strip">${images.map((u) => `<img src="${u}" alt="">`).join('')}</div></section>` : ''}

    <section class="section">
      <div class="row">
        ${'wakeLock' in navigator ? '<label class="switch"><input type="checkbox" id="wake"><span class="faint">Keep screen awake</span></label>' : ''}
        <div class="spacer" style="margin-left:auto"></div>
        <button class="btn btn-ghost btn-sm" id="print">Print</button>
        <button class="btn btn-danger btn-sm" id="delete">Delete</button>
      </div>
      ${recipe.source ? `<p class="faint" style="margin-top:.8rem">Source: ${esc(recipe.source)}</p>` : ''}
      <p class="faint">Saved ${relativeDate(recipe.createdAt)} · updated ${relativeDate(recipe.updatedAt)}</p>
    </section>
  `;

  const ingredientList = document.getElementById('ingredients');
  function drawIngredients() {
    if (!ingredientList) return;
    ingredientList.innerHTML = recipe.ingredients.map((line, i) => {
      if (/:$/.test(line) && line.split(/\s+/).length <= 6) {
        return `<li class="ingredient-group">${esc(line.replace(/:$/, ''))}</li>`;
      }
      const text = factor === 1 ? line : scaleIngredient(line, factor);
      return `<li><label>
        <input type="checkbox" data-ing="${i}" ${checks.ing.includes(i) ? 'checked' : ''}>
        <span class="check-text">${esc(text)}</span>
      </label></li>`;
    }).join('');
  }
  drawIngredients();

  const macrosEl = document.getElementById('macros');
  function drawMacros() {
    if (!macrosEl) return;
    macrosEl.innerHTML = NUTRIENTS
      .filter((n) => (recipe.nutrition || {})[n.key])
      .map((n) => `<div class="macro">
        <span class="macro-value">${esc(recipe.nutrition[n.key])}</span>
        <span class="macro-label">${esc(n.label)}</span>
      </div>`).join('');
  }
  drawMacros();

  view.querySelectorAll('.scaler button').forEach((btn) => {
    btn.addEventListener('click', () => {
      factor = Number(btn.dataset.factor);
      view.querySelectorAll('.scaler button').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      drawIngredients();
      // Macros are per serving, so scaling the batch leaves them unchanged.
      const basis = document.getElementById('macro-basis');
      if (basis) basis.textContent = factor === 1 ? 'per serving' : 'per serving (unchanged by scaling)';
    });
  });

  const onCheckChange = (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const key = input.dataset.ing !== undefined ? 'ing' : input.dataset.step !== undefined ? 'step' : null;
    if (!key) return;
    const index = Number(input.dataset.ing ?? input.dataset.step);
    const set = new Set(checks[key]);
    if (input.checked) set.add(index); else set.delete(index);
    checks[key] = [...set];
    saveChecks(id, checks);
  };
  view.addEventListener('change', onCheckChange);
  cleanupHooks.push(() => view.removeEventListener('change', onCheckChange));

  const favBtn = document.getElementById('fav');
  favBtn.addEventListener('click', async () => {
    recipe.favorite = !recipe.favorite;
    await db.saveRecipe(recipe);
    favBtn.setAttribute('aria-pressed', String(recipe.favorite));
    favBtn.innerHTML = starIcon(recipe.favorite);
    toast(recipe.favorite ? 'Added to favourites' : 'Removed from favourites', 1600);
  });

  const reset = document.getElementById('reset-checks');
  if (reset) {
    reset.addEventListener('click', () => {
      checks.ing = []; checks.step = [];
      saveChecks(id, checks);
      view.querySelectorAll('input[type="checkbox"][data-ing], input[type="checkbox"][data-step]')
        .forEach((cb) => { cb.checked = false; });
      toast('Ticks cleared', 1400);
    });
  }

  document.getElementById('print').addEventListener('click', () => window.print());

  document.getElementById('delete').addEventListener('click', async () => {
    const ok = await confirmAction({
      title: 'Delete this recipe?',
      text: `“${recipe.title || 'Untitled recipe'}” and its screenshots will be removed from this device. This cannot be undone.`,
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    await db.deleteRecipe(id);
    try { localStorage.removeItem(checkKey(id)); } catch (_) { /* ignore */ }
    toast('Recipe deleted');
    location.hash = '#/';
  });

  const wake = document.getElementById('wake');
  if (wake) {
    wake.addEventListener('change', async () => {
      const ok = await setWakeLock(wake.checked);
      if (wake.checked && !ok) { wake.checked = false; toast('This browser would not keep the screen on.'); }
    });
  }

  view.querySelectorAll('.tag-list .tag').forEach((tagEl) => {
    tagEl.addEventListener('click', () => { listState.tag = tagEl.dataset.tag; listState.query = ''; });
  });
}

/* -------------------------------------------------------------- edit view */

let draftFromImport = null;

async function renderEdit(id) {
  const isNew = id === 'new';
  let recipe;
  if (isNew) {
    recipe = { ...db.blankRecipe(), ...(draftFromImport || {}) };
    draftFromImport = null;
  } else {
    recipe = await db.getRecipe(id);
    if (!recipe) { view.innerHTML = '<div class="empty"><h2>Recipe not found</h2><a class="btn btn-outline" href="#/">Back</a></div>'; return; }
  }

  const pendingImages = (recipe.imageIds || []).slice();
  const newBlobs = recipe._pendingBlobs || [];
  const rawText = recipe._rawText || '';
  delete recipe._pendingBlobs;
  delete recipe._rawText;

  const thumbs = [];
  for (const imageId of pendingImages) {
    const blob = await db.getImage(imageId);
    if (blob) thumbs.push({ imageId, url: objectUrl(blob) });
  }

  view.innerHTML = `
    <div class="page-head">
      <a class="btn btn-ghost btn-sm" href="${isNew ? '#/' : `#/r/${esc(recipe.id)}`}" aria-label="Back">${ICON.back}</a>
      <h1>${isNew ? 'New recipe' : 'Edit recipe'}</h1>
    </div>

    ${rawText ? `<div class="review-note">
      ${ICON.info}
      <div>Read from your screenshot${newBlobs.length > 1 ? 's' : ''}. Check it over before saving — OCR gets a word wrong now and then, and lines sometimes land in the wrong list.</div>
    </div>` : ''}

    <form id="recipe-form" novalidate>
      <div class="field">
        <label for="f-title">Title</label>
        <input id="f-title" type="text" value="${esc(recipe.title)}" placeholder="Lemon garlic chicken" required>
      </div>

      <div class="field">
        <label for="f-desc">Short description <span class="faint">(optional)</span></label>
        <textarea id="f-desc" style="min-height:70px" placeholder="Weeknight dinner, one pan.">${esc(recipe.description)}</textarea>
      </div>

      <div class="field-row">
        <div class="field">
          <label for="f-servings">Serves</label>
          <input id="f-servings" type="text" value="${esc(recipe.servings)}" placeholder="4">
        </div>
        <div class="field">
          <label for="f-prep">Prep time</label>
          <input id="f-prep" type="text" value="${esc(recipe.prepTime)}" placeholder="15 min">
        </div>
        <div class="field">
          <label for="f-cook">Cook time</label>
          <input id="f-cook" type="text" value="${esc(recipe.cookTime)}" placeholder="40 min">
        </div>
      </div>

      <div class="field">
        <label for="f-ingredients">Ingredients <span class="hint">one per line · end a line with “:” to make it a heading</span></label>
        <textarea id="f-ingredients" class="tall" placeholder="2 tbsp olive oil&#10;4 chicken thighs&#10;1 lemon, zested and juiced">${esc(recipe.ingredients.join('\n'))}</textarea>
      </div>

      <div class="field">
        <label for="f-steps">Method <span class="hint">one step per line</span></label>
        <textarea id="f-steps" class="tall" placeholder="Heat the oil in a large pan.&#10;Brown the chicken skin-side down for 6 minutes.">${esc(recipe.steps.join('\n'))}</textarea>
      </div>

      <div class="field">
        <label for="f-tags">Categories &amp; tags <span class="hint">comma separated</span></label>
        <input id="f-tags" type="text" value="${esc(recipe.tags.join(', '))}" placeholder="desserts, cookies, holiday">
        <div class="row" id="suggested" style="margin-top:.35rem"></div>
      </div>

      <div class="field">
        <label for="f-notes">Notes <span class="faint">(optional)</span></label>
        <textarea id="f-notes" style="min-height:90px" placeholder="Swap thighs for drumsticks. Keeps 3 days.">${esc(recipe.notes)}</textarea>
      </div>

      <details class="raw" style="margin-bottom:.9rem" ${hasNutrition(recipe.nutrition) ? 'open' : ''}>
        <summary>Nutrition per serving ${hasNutrition(recipe.nutrition) ? '' : '<span class="faint">- none found</span>'}</summary>
        <div class="macro-grid">
          ${NUTRIENTS.map((n) => `<div class="field" style="margin:0">
            <label for="f-n-${n.key}">${esc(n.label)}${n.unit ? ` <span class="faint">(${n.unit})</span>` : ''}</label>
            <input type="text" id="f-n-${n.key}" data-nutrient="${n.key}" value="${esc((recipe.nutrition || {})[n.key] || '')}" inputmode="decimal">
          </div>`).join('')}
        </div>
      </details>

      <div class="field">
        <label for="f-source">Source <span class="faint">(optional)</span></label>
        <input id="f-source" type="text" value="${esc(recipe.source)}" placeholder="Screenshot from Instagram, @someone">
      </div>

      <div class="field">
        <label>Photos</label>
        ${thumbs.length ? `<div class="photo-strip" id="thumbs">${thumbs.map((t) => `
          <div style="position:relative;flex:none">
            <img src="${t.url}" alt="">
            <button type="button" class="btn btn-danger btn-sm" data-remove="${esc(t.imageId)}" style="position:absolute;top:4px;right:4px;min-height:26px;padding:.1rem .4rem">✕</button>
          </div>`).join('')}</div>` : '<p class="faint" style="margin:0">No photos attached.</p>'}
        ${newBlobs.length ? `<p class="faint">${newBlobs.length} new screenshot${newBlobs.length === 1 ? '' : 's'} will be attached when you save.</p>` : ''}
        <div>
          <label class="btn btn-outline btn-sm" style="margin-top:.4rem">
            ${ICON.plus}<span>Add photo</span>
            <input type="file" accept="image/*" multiple id="f-photo" class="sr-only">
          </label>
        </div>
      </div>

      <div class="form-actions">
        <button type="submit" class="btn btn-primary">Save recipe</button>
        <a class="btn btn-ghost" href="${isNew ? '#/' : `#/r/${esc(recipe.id)}`}">Cancel</a>
      </div>
    </form>

    ${rawText ? `<details class="raw">
      <summary>Show the raw text that was read</summary>
      <pre>${esc(rawText)}</pre>
    </details>` : ''}
  `;

  const removed = new Set();
  const added = newBlobs.slice();

  // Suggested categories, recalculated as the title and ingredients are typed.
  const tagsInput = document.getElementById('f-tags');
  const suggestedEl = document.getElementById('suggested');
  const currentTags = () => tagsInput.value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);

  function drawSuggestions() {
    const draft = {
      title: document.getElementById('f-title').value,
      description: document.getElementById('f-desc').value,
      ingredients: linesToList(document.getElementById('f-ingredients').value),
      steps: linesToList(document.getElementById('f-steps').value),
      notes: document.getElementById('f-notes').value,
      servings: document.getElementById('f-servings').value,
      prepTime: document.getElementById('f-prep').value,
      cookTime: document.getElementById('f-cook').value,
    };
    const have = currentTags();
    const suggestions = tidyTags(categorise(draft).tags).filter((t) => !have.includes(t));
    suggestedEl.innerHTML = suggestions.length
      ? `<span class="faint" style="margin-right:.2rem">Suggested:</span>${
        suggestions.map((t) => `<button type="button" class="chip" data-add="${esc(t)}">+ ${esc(t)}</button>`).join('')}`
      : '';
    suggestedEl.querySelectorAll('[data-add]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const next = [...currentTags(), chip.dataset.add];
        tagsInput.value = tidyTags(next, 12).join(', ');
        drawSuggestions();
      });
    });
  }
  drawSuggestions();
  tagsInput.addEventListener('input', debounce(drawSuggestions, 400));
  ['f-title', 'f-ingredients', 'f-steps'].forEach((id) => {
    document.getElementById(id).addEventListener('input', debounce(drawSuggestions, 600));
  });

  view.querySelectorAll('[data-remove]').forEach((btn) => {
    btn.addEventListener('click', () => {
      removed.add(btn.dataset.remove);
      btn.closest('div').remove();
    });
  });

  const photoInput = document.getElementById('f-photo');
  photoInput.addEventListener('change', async () => {
    const files = [...photoInput.files].filter((f) => f.type.startsWith('image/'));
    for (const file of files) added.push(await ocr.makeStorableImage(file));
    photoInput.value = '';
    if (files.length) toast(`${files.length} photo${files.length === 1 ? '' : 's'} ready — save to attach.`);
  });

  document.getElementById('recipe-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const title = document.getElementById('f-title').value.trim();
    if (!title) { toast('Give the recipe a title first.'); document.getElementById('f-title').focus(); return; }

    const keptIds = pendingImages.filter((imageId) => !removed.has(imageId));
    for (const imageId of removed) await db.deleteImage(imageId);
    for (const blob of added) keptIds.push(await db.putImage(blob));

    const saved = await db.saveRecipe({
      ...recipe,
      title,
      description: document.getElementById('f-desc').value.trim(),
      servings: document.getElementById('f-servings').value.trim(),
      prepTime: document.getElementById('f-prep').value.trim(),
      cookTime: document.getElementById('f-cook').value.trim(),
      ingredients: linesToList(document.getElementById('f-ingredients').value),
      steps: linesToList(document.getElementById('f-steps').value),
      tags: tidyTags(document.getElementById('f-tags').value.split(',').map((t) => t.trim()).filter(Boolean), 12),
      notes: document.getElementById('f-notes').value.trim(),
      nutrition: Object.fromEntries([...view.querySelectorAll('[data-nutrient]')]
        .map((input) => [input.dataset.nutrient, input.value.trim()])
        .filter(([, value]) => value)),
      source: document.getElementById('f-source').value.trim(),
      imageIds: keptIds,
    });
    toast('Recipe saved');
    location.hash = `#/r/${saved.id}`;
  });
}

/* ------------------------------------------------------------ import flow */

const importState = { shots: [], running: false };

async function renderImport() {
  view.innerHTML = `
    <div class="page-head">
      <a class="btn btn-ghost btn-sm" href="#/" aria-label="Back">${ICON.back}</a>
      <h1>Add a recipe</h1>
    </div>

    <div class="card" style="margin-bottom:1rem">
      <h2 style="font-size:1.05rem">From a link</h2>
      <p class="faint" style="margin:0 0 .6rem">Paste the address of a recipe page.</p>
      <form id="url-form" class="row" style="flex-wrap:nowrap;gap:.5rem">
        <input type="text" id="url-input" inputmode="url" autocomplete="off"
               placeholder="https://example.com/best-lasagne" style="flex:1;min-width:0">
        <button type="submit" class="btn btn-primary" id="url-go">Fetch</button>
      </form>
      <div id="url-status" class="faint" style="margin-top:.5rem" hidden></div>
    </div>

    <h2 style="font-size:1.05rem;margin:0 0 .5rem">From screenshots</h2>

    <div class="dropzone" id="drop">
      ${ICON.image}
      <h2>Drop screenshots here</h2>
      <p class="faint">Add every screenshot of the same recipe at once — ingredients and method get stitched together.</p>
      <div class="row" style="justify-content:center">
        <label class="btn btn-primary">
          <span>Choose images</span>
          <input type="file" accept="image/*" multiple id="files" class="sr-only">
        </label>
        <label class="btn btn-outline">
          <span>Take a photo</span>
          <input type="file" accept="image/*" capture="environment" id="camera" class="sr-only">
        </label>
      </div>
      <p class="faint" style="margin:.9rem 0 0">You can also paste an image with Ctrl/⌘+V, or paste recipe text below.</p>
    </div>

    <div class="shot-list" id="shots"></div>

    <div class="row" id="import-actions" hidden>
      <button class="btn btn-primary" id="run">Read the text</button>
      <button class="btn btn-ghost" id="clear">Clear</button>
    </div>

    <details class="raw" style="margin-top:1.4rem">
      <summary>Or paste recipe text instead</summary>
      <div style="padding:0 .9rem .9rem">
        <textarea id="paste-text" class="tall" placeholder="Paste a recipe here and it will be split into ingredients and steps."></textarea>
        <button class="btn btn-outline btn-sm" id="parse-text">Turn text into a recipe</button>
      </div>
    </details>

    <p class="faint" style="margin-top:1.5rem">
      Text recognition runs on this device using Tesseract. The first run downloads the
      engine (about 5&nbsp;MB) and then works offline. Nothing is uploaded anywhere.
    </p>
  `;

  const drop = document.getElementById('drop');
  const shotsEl = document.getElementById('shots');
  const actions = document.getElementById('import-actions');

  // ---- from a link ----
  const urlForm = document.getElementById('url-form');
  const urlInput = document.getElementById('url-input');
  const urlStatus = document.getElementById('url-status');
  const urlGo = document.getElementById('url-go');

  const showUrlStatus = (message, kind = '') => {
    urlStatus.hidden = false;
    urlStatus.className = `shot-status ${kind}`;
    urlStatus.textContent = message;
  };

  urlForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const raw = urlInput.value.trim();
    if (!raw) { toast('Paste a recipe address first.'); urlInput.focus(); return; }
    urlGo.disabled = true;
    urlGo.innerHTML = '<span class="spinner"></span>';
    try {
      const relay = localStorage.getItem('relay') || DEFAULT_RELAY;
      const custom = localStorage.getItem('relayCustom') || '';
      const recipe = await importFromUrl(raw, { relay, custom, onProgress: (m) => showUrlStatus(m) });

      const blobs = [];
      if (recipe.imageUrl) {
        showUrlStatus('Saving the photo…');
        const photo = await fetchImage(recipe.imageUrl, { relay, custom });
        if (photo) blobs.push(await ocr.makeStorableImage(photo));
      }
      showUrlStatus(`Found it via ${recipe.method}.`, 'done');
      draftFromImport = {
        title: recipe.title || '',
        description: recipe.description || '',
        ingredients: recipe.ingredients || [],
        steps: recipe.steps || [],
        notes: recipe.notes || '',
        nutrition: recipe.nutrition || {},
        servings: recipe.servings || '',
        prepTime: recipe.prepTime || '',
        cookTime: recipe.cookTime || '',
        tags: tidyTags([...(recipe.tags || []), ...categorise(recipe).tags]),
        source: recipe.source,
        _pendingBlobs: blobs,
        _rawText: recipe.method.startsWith('page text')
          ? 'Read from the page text, so it may need tidying.' : '',
      };
      location.hash = '#/edit/new';
    } catch (err) {
      showUrlStatus(err.message || 'That page could not be read.', 'failed');
    }
    urlGo.disabled = false;
    urlGo.textContent = 'Fetch';
  });

  function drawShots() {
    shotsEl.innerHTML = importState.shots.map((shot, i) => `
      <div class="shot">
        <img src="${shot.url}" alt="">
        <div class="shot-body">
          <div class="shot-name">${esc(shot.name)}</div>
          <div class="shot-status ${shot.state}" data-status="${i}">${esc(shot.message)}</div>
          <div class="progress"><div data-bar="${i}" style="width:${Math.round((shot.progress || 0) * 100)}%"></div></div>
        </div>
        ${importState.running ? '' : `<button class="btn btn-ghost btn-sm" data-drop="${i}" aria-label="Remove">✕</button>`}
      </div>`).join('');
    actions.hidden = importState.shots.length === 0;
    shotsEl.querySelectorAll('[data-drop]').forEach((btn) => {
      btn.addEventListener('click', () => {
        importState.shots.splice(Number(btn.dataset.drop), 1);
        drawShots();
      });
    });
  }

  async function addFiles(fileList) {
    const files = [...fileList].filter((f) => f && f.type.startsWith('image/'));
    if (!files.length) { toast('Those files were not images.'); return; }
    for (const file of files) {
      const stored = await ocr.makeStorableImage(file);
      importState.shots.push({
        blob: stored,
        url: objectUrl(stored),
        name: file.name || 'screenshot',
        state: '',
        message: 'Ready',
        progress: 0,
        text: '',
      });
    }
    drawShots();
  }

  document.getElementById('files').addEventListener('change', (e) => addFiles(e.target.files));
  document.getElementById('camera').addEventListener('change', (e) => addFiles(e.target.files));

  ['dragenter', 'dragover'].forEach((type) => drop.addEventListener(type, (e) => {
    e.preventDefault(); drop.classList.add('is-over');
  }));
  ['dragleave', 'drop'].forEach((type) => drop.addEventListener(type, (e) => {
    e.preventDefault(); drop.classList.remove('is-over');
  }));
  drop.addEventListener('drop', (e) => {
    if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  });

  const onPaste = (e) => {
    const items = [...(e.clipboardData ? e.clipboardData.files : [])];
    if (items.length) { e.preventDefault(); addFiles(items); }
  };
  document.addEventListener('paste', onPaste);
  cleanupHooks.push(() => document.removeEventListener('paste', onPaste));

  document.getElementById('clear').addEventListener('click', () => {
    importState.shots = [];
    drawShots();
  });

  document.getElementById('parse-text').addEventListener('click', () => {
    const text = document.getElementById('paste-text').value;
    if (!text.trim()) { toast('Paste some text first.'); return; }
    handoffToEditor(parseRecipeText(text), [], text);
  });

  document.getElementById('run').addEventListener('click', async () => {
    if (importState.running) return;
    importState.running = true;
    const runBtn = document.getElementById('run');
    runBtn.disabled = true;
    runBtn.innerHTML = '<span class="spinner"></span><span>Reading…</span>';
    drawShots();

    let anyText = false;
    for (let i = 0; i < importState.shots.length; i += 1) {
      const shot = importState.shots[i];
      const statusEl = shotsEl.querySelector(`[data-status="${i}"]`);
      const barEl = shotsEl.querySelector(`[data-bar="${i}"]`);
      const setStatus = (message, state = '') => {
        shot.message = message; shot.state = state;
        if (statusEl) { statusEl.textContent = message; statusEl.className = `shot-status ${state}`; }
      };
      try {
        setStatus('Starting the text engine…');
        const { text, confidence } = await ocr.recognise(shot.blob, (info) => {
          shot.progress = info.progress;
          if (barEl) barEl.style.width = `${Math.round(info.progress * 100)}%`;
          if (info.status) setStatus(`${info.status} — ${Math.round(info.progress * 100)}%`);
        });
        shot.text = text;
        const words = text.trim().split(/\s+/).filter(Boolean).length;
        if (!words) setStatus('No text found in this image', 'failed');
        else {
          anyText = true;
          setStatus(`Read ${words} words${confidence ? ` · ${Math.round(confidence)}% confidence` : ''}`, 'done');
        }
        if (barEl) barEl.style.width = '100%';
      } catch (err) {
        setStatus(err.message || 'Could not read this image', 'failed');
      }
    }

    importState.running = false;
    runBtn.disabled = false;
    runBtn.textContent = 'Read the text';

    if (!anyText) {
      toast('No readable text found. Try a sharper screenshot, or paste the text instead.', 4200);
      return;
    }
    const texts = importState.shots.map((s) => s.text).filter(Boolean);
    const parsed = parseMany(texts);
    handoffToEditor(parsed, importState.shots.map((s) => s.blob), texts.join('\n\n---\n\n'));
  });

  drawShots();

  // Images shared into the app from the phone's share sheet.
  const shared = await takeSharedFiles();
  if (shared.length) {
    await addFiles(shared);
    toast(`${shared.length} screenshot${shared.length === 1 ? '' : 's'} received — tap “Read the text”.`, 3600);
  }
}

function handoffToEditor(parsed, blobs, rawText) {
  draftFromImport = {
    tags: tidyTags(categorise(parsed).tags),
    title: parsed.title || '',
    description: parsed.description || '',
    ingredients: parsed.ingredients || [],
    steps: parsed.steps || [],
    notes: parsed.notes || '',
    nutrition: parsed.nutrition || {},
    servings: parsed.servings || '',
    prepTime: parsed.prepTime || '',
    cookTime: parsed.cookTime || '',
    source: 'Imported from screenshot',
    _pendingBlobs: blobs,
    _rawText: rawText || '',
  };
  importState.shots = [];
  location.hash = '#/edit/new';
}

/* ------------------------------------------------- share target plumbing */

async function takeSharedFiles() {
  const params = new URLSearchParams((location.hash.split('?')[1] || ''));
  if (!params.has('shared')) return [];
  try {
    const cache = await caches.open('shared-media');
    const requests = await cache.keys();
    const files = [];
    for (const request of requests) {
      const response = await cache.match(request);
      if (response) {
        const blob = await response.blob();
        if (blob.type.startsWith('image/')) files.push(new File([blob], 'shared.jpg', { type: blob.type }));
      }
      await cache.delete(request);
    }
    history.replaceState(null, '', '#/import');
    return files;
  } catch (_) {
    return [];
  }
}

/* ---------------------------------------------------------- settings view */

async function renderSettings() {
  const usage = await db.estimateUsage();
  const recipes = await db.allRecipes();
  const theme = localStorage.getItem('theme') || 'dark';
  const relay = localStorage.getItem('relay') || DEFAULT_RELAY;
  const relayCustom = localStorage.getItem('relayCustom') || '';
  const mb = usage && usage.usage ? (usage.usage / 1048576).toFixed(1) : null;

  view.innerHTML = `
    <div class="page-head">
      <a class="btn btn-ghost btn-sm" href="#/" aria-label="Back">${ICON.back}</a>
      <h1>Settings</h1>
    </div>

    <div class="card stack">
      <div>
        <h2 style="font-size:1.05rem">Appearance</h2>
        <div class="row">
          ${['dark', 'light'].map((t) => `<button class="chip" data-theme="${t}" aria-pressed="${theme === t}">${t === 'dark' ? 'Dark' : 'Light'}</button>`).join('')}
        </div>
      </div>
    </div>

    <div class="card stack" style="margin-top:.75rem">
      <div>
        <h2 style="font-size:1.05rem">Your data</h2>
        <p class="faint" style="margin:0">${recipes.length} recipe${recipes.length === 1 ? '' : 's'} stored on this device${mb ? ` · about ${mb} MB used` : ''}.</p>
      </div>
      <div class="row">
        <button class="btn btn-outline btn-sm" id="export">Export backup</button>
        <label class="btn btn-outline btn-sm">
          <span>Import backup</span>
          <input type="file" accept="application/json,.json" id="import-file" class="sr-only">
        </label>
        <button class="btn btn-ghost btn-sm" id="prune">Tidy unused photos</button>
      </div>
      <p class="faint" style="margin:0">
        Recipes live only in this browser. Export a backup before clearing site data,
        changing phones, or reinstalling the app.
      </p>
    </div>

    <div class="card stack" style="margin-top:.75rem">
      <div>
        <h2 style="font-size:1.05rem">Offline</h2>
        <p class="faint" style="margin:0">
          The app shell is cached, so it opens without a connection. Text recognition
          needs one download the first time; after that it works offline too.
        </p>
      </div>
      <div class="row">
        <button class="btn btn-outline btn-sm" id="warm">Download OCR engine now</button>
      </div>
    </div>

    <div class="card stack" style="margin-top:.75rem">
      <div>
        <h2 style="font-size:1.05rem">Importing from a link</h2>
        <p class="faint" style="margin:0">
          Your browser is not allowed to read other sites directly, so recipe pages
          come through a relay. The relay sees the addresses you paste — pick which
          one, or point it at your own.
        </p>
      </div>
      <div class="row">
        ${RELAYS.map((r) => `<button class="chip" data-relay="${esc(r.id)}" aria-pressed="${relay === r.id}" title="${esc(r.note)}">${esc(r.label)}</button>`).join('')}
      </div>
      <div class="field" style="margin:0">
        <label for="relay-custom">Your own relay <span class="faint">(optional)</span></label>
        <input type="text" id="relay-custom" value="${esc(relayCustom)}" placeholder="https://my-worker.example.workers.dev/?url={url}">
        <span class="hint">Use <code>{url}</code> where the recipe address goes. Takes priority when set.</span>
      </div>
    </div>

    <div class="card stack" style="margin-top:.75rem">
      <h2 style="font-size:1.05rem">Danger zone</h2>
      <div class="row"><button class="btn btn-danger btn-sm" id="wipe">Delete everything</button></div>
    </div>

    <p class="faint" style="margin-top:1.5rem">Recipe Box · stores nothing on any server.</p>
  `;

  view.querySelectorAll('[data-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyTheme(btn.dataset.theme);
      renderSettings();
    });
  });

  view.querySelectorAll('[data-relay]').forEach((btn) => {
    btn.addEventListener('click', () => {
      try { localStorage.setItem('relay', btn.dataset.relay); } catch (_) { /* ignore */ }
      renderSettings();
    });
  });

  const relayCustomInput = document.getElementById('relay-custom');
  relayCustomInput.addEventListener('change', () => {
    const value = relayCustomInput.value.trim();
    if (value && !value.includes('{url}')) { toast('Include {url} where the address goes.'); return; }
    try { localStorage.setItem('relayCustom', value); } catch (_) { /* ignore */ }
    toast(value ? 'Using your own relay' : 'Back to the chosen relay');
  });

  document.getElementById('export').addEventListener('click', async () => {
    toast('Building backup…');
    const payload = await db.exportAll();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `recipe-box-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast('Backup downloaded');
  });

  document.getElementById('import-file').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const payload = JSON.parse(await file.text());
      const count = await db.importAll(payload, { replace: false });
      toast(`${count} recipe${count === 1 ? '' : 's'} imported`);
      renderSettings();
    } catch (err) {
      toast(err.message || 'That backup could not be read.', 4000);
    }
    event.target.value = '';
  });

  document.getElementById('prune').addEventListener('click', async () => {
    const removed = await db.pruneOrphanImages();
    toast(removed ? `${removed} unused photo${removed === 1 ? '' : 's'} removed` : 'Nothing to tidy');
    renderSettings();
  });

  document.getElementById('warm').addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span><span>Downloading…</span>';
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 300; canvas.height = 80;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 300, 80);
      ctx.fillStyle = '#000'; ctx.font = '28px sans-serif';
      ctx.fillText('warm up', 16, 50);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      await ocr.recognise(blob);
      toast('Text engine ready — screenshots now work offline.');
    } catch (err) {
      toast(err.message || 'Download failed.', 4000);
    }
    btn.disabled = false;
    btn.textContent = 'Download OCR engine now';
  });

  document.getElementById('wipe').addEventListener('click', async () => {
    const ok = await confirmAction({
      title: 'Delete every recipe?',
      text: 'All recipes and screenshots on this device will be erased. Export a backup first if you want to keep them.',
      confirmLabel: 'Erase everything',
    });
    if (!ok) return;
    for (const recipe of await db.allRecipes()) await db.deleteRecipe(recipe.id);
    await db.pruneOrphanImages();
    toast('Everything deleted');
    location.hash = '#/';
  });
}

/* ------------------------------------------------------------- theme + sw */

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#fbf7f0' : '#16130f');
  try { localStorage.setItem('theme', theme); } catch (_) { /* ignore */ }
}

applyTheme(localStorage.getItem('theme') || 'dark');

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is optional */ });
  });
}

/* ----------------------------------------------------------------- router */

let cleanupHooks = [];

const routes = [
  [/^#?\/?$/, renderList],
  [/^#\/r\/(.+)$/, renderDetail],
  [/^#\/edit\/(.+)$/, renderEdit],
  [/^#\/import/, renderImport],
  [/^#\/settings/, renderSettings],
];

async function route() {
  cleanupHooks.forEach((fn) => { try { fn(); } catch (_) { /* ignore */ } });
  cleanupHooks = [];
  releaseUrls();
  setWakeLock(false);

  const hash = location.hash.split('?')[0] || '#/';
  for (const [pattern, handler] of routes) {
    const match = hash.match(pattern);
    if (match) {
      try {
        await handler(match[1]);
      } catch (err) {
        console.error(err);
        view.innerHTML = `<div class="empty"><h2>Something went wrong</h2><p>${esc(err.message || err)}</p><a class="btn btn-outline" href="#/">Back to recipes</a></div>`;
      }
      window.scrollTo(0, 0);
      return;
    }
  }
  location.hash = '#/';
}

window.addEventListener('hashchange', route);
route();

// Share target lands on the import screen even on a cold start.
if (new URLSearchParams(location.search).has('shared')) {
  location.replace(`${location.pathname}#/import?shared=1`);
}
