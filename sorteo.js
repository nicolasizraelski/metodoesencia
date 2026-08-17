// ---------------------------------------------------------------------------
// Public "draw a card" page. Depends on shared.js (DB layer, brush assets,
// renderCardTemplate, escapeHtml).
// ---------------------------------------------------------------------------
const state = { categories: [], cards: [] };
let selectedCategoryId = null;
let isAnimating = false;

const categoryPickerEl = document.getElementById('categoryPicker');
const drawBtn = document.getElementById('drawBtn');
const drawHint = document.getElementById('drawHint');
const flipCardEl = document.getElementById('flipCard');
const revealFrameEl = document.getElementById('revealFrame');
const sorteoEmptyEl = document.getElementById('sorteoEmpty');

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

function cardsForCategory(categoryId) {
  return state.cards.filter((c) => c.categoryId === categoryId);
}

function currentCategory() {
  return state.categories.find((c) => c.id === selectedCategoryId) || null;
}

function renderCategoryPicker() {
  categoryPickerEl.innerHTML = '';
  state.categories.forEach((cat) => {
    const count = cardsForCategory(cat.id).length;
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'category-chip' + (cat.id === selectedCategoryId ? ' active' : '');
    chip.style.setProperty('--chip-color', cat.color);
    chip.disabled = count === 0;
    chip.innerHTML = `
      <span class="dot"></span>
      <span>${escapeHtml(cat.name)}</span>
      <span class="count">${count}</span>
    `;
    chip.addEventListener('click', () => selectCategory(cat.id));
    categoryPickerEl.appendChild(chip);
  });
}

// Switching category while a card is showing just flips it back to idle —
// no separate "choose another category" step needed.
function selectCategory(categoryId) {
  if (isAnimating || categoryId === selectedCategoryId) return;
  selectedCategoryId = categoryId;
  flipCardEl.classList.remove('flipped');
  renderCategoryPicker();
  updateDrawButton();
}

function updateDrawButton() {
  const count = selectedCategoryId ? cardsForCategory(selectedCategoryId).length : 0;
  drawBtn.disabled = count === 0;
  drawHint.textContent = !selectedCategoryId
    ? 'Elegí una categoría para empezar'
    : `${count} carta${count === 1 ? '' : 's'} en esta categoría`;
}

async function performDraw() {
  if (isAnimating || !selectedCategoryId) return;
  const pool = cardsForCategory(selectedCategoryId);
  if (!pool.length) return;
  const category = currentCategory();

  isAnimating = true;
  drawBtn.disabled = true;

  // If a card from a previous draw is still showing face-up, flip it back
  // down first instead of snapping it away, then shuffle for the new one.
  if (flipCardEl.classList.contains('flipped')) {
    flipCardEl.classList.remove('flipped');
    await sleep(750);
  }

  revealFrameEl.innerHTML = '';
  // restart the shuffle keyframe animation even if it just ran
  flipCardEl.classList.remove('shuffling');
  void flipCardEl.offsetWidth;
  flipCardEl.classList.add('shuffling');

  await sleep(2930);
  flipCardEl.classList.remove('shuffling');

  const drawnCard = pool[Math.floor(Math.random() * pool.length)];
  const cardEl = renderCardTemplate(drawnCard, category);
  revealFrameEl.appendChild(cardEl);
  const scale = revealFrameEl.clientWidth / 500;
  cardEl.style.transform = `scale(${scale})`;

  // Force the un-flipped state to commit before adding 'flipped' in the same
  // tick — without this the browser sometimes coalesces the style recalc and
  // skips the transition entirely (the flip randomly "doesn't play").
  void flipCardEl.offsetWidth;
  flipCardEl.classList.add('flipped');
  await sleep(750);

  isAnimating = false;
  drawBtn.disabled = false;
}

drawBtn.addEventListener('click', performDraw);

(async function init() {
  await brushSourceReady;
  await ribbonSourceReady;
  await seedIfEmpty();

  const [categories, cards] = await Promise.all([dbGetAll('categories'), dbGetAll('cards')]);
  state.categories = categories.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  state.cards = cards;

  if (!state.categories.length) {
    sorteoEmptyEl.hidden = false;
    return;
  }

  selectedCategoryId = state.categories.find((c) => cardsForCategory(c.id).length > 0)?.id
    ?? state.categories[0].id;
  renderCategoryPicker();
  updateDrawButton();
})();
