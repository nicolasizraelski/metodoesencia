// ---------------------------------------------------------------------------
// Admin ABM logic. Depends on shared.js being loaded first (DB layer,
// brush assets, renderCardTemplate, escapeHtml, compareByCardNumber, etc.).
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const state = {
  categories: [],
  cards: [],
  currentCategoryId: null,
  editingCategoryId: null,
  editingCardId: null,
  editingCardImageBlob: null,
  editingCardImageCleared: false,
};

// The card image area is 476x455 CSS px (500 - 12px margin each side, at 455px
// tall). html2canvas doesn't honor object-fit: cover on <img> elements, so it
// stretches the raw upload to fill that box instead of cropping it — the stored
// blob is left untouched (on-screen preview relies on CSS cover, which is fine)
// and this crop is applied only to a throwaway copy used for PNG export.
const CARD_IMAGE_RATIO = 476 / 455;
const CARD_IMAGE_EXPORT_WIDTH = 476 * 3;
const CARD_IMAGE_EXPORT_HEIGHT = 455 * 3;

function computeCoverCropRect(naturalWidth, naturalHeight) {
  const srcRatio = naturalWidth / naturalHeight;
  let sx, sy, sw, sh;
  if (srcRatio > CARD_IMAGE_RATIO) {
    sh = naturalHeight;
    sw = sh * CARD_IMAGE_RATIO;
    sx = (naturalWidth - sw) / 2;
    sy = 0;
  } else {
    sw = naturalWidth;
    sh = sw / CARD_IMAGE_RATIO;
    sx = 0;
    sy = (naturalHeight - sh) / 2;
  }
  return { sx, sy, sw, sh };
}

function loadImageDimensions(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('No se pudo leer la imagen'));
    };
    img.src = url;
  });
}

// True if the part of the image that would actually be used (after cropping
// to the card's aspect ratio) has fewer pixels than the export resolution —
// i.e. it would need to be upscaled/blurred to fill the card when printed.
async function isImageLowResForCard(file) {
  const { width, height } = await loadImageDimensions(file);
  const { sw, sh } = computeCoverCropRect(width, height);
  return sw < CARD_IMAGE_EXPORT_WIDTH || sh < CARD_IMAGE_EXPORT_HEIGHT;
}

function cropImageToCardRatio(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const { sx, sy, sw, sh } = computeCoverCropRect(img.naturalWidth, img.naturalHeight);
      const canvas = document.createElement('canvas');
      canvas.width = CARD_IMAGE_EXPORT_WIDTH;
      canvas.height = CARD_IMAGE_EXPORT_HEIGHT;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        URL.revokeObjectURL(img.src);
        if (blob) resolve(blob); else reject(new Error('No se pudo procesar la imagen'));
      }, 'image/jpeg', 0.92);
    };
    img.onerror = () => reject(new Error('No se pudo leer la imagen'));
    img.src = URL.createObjectURL(file);
  });
}

// Builds a throwaway card copy (distinct id, so its image doesn't collide with
// the real card's cached preview URL) whose image is pre-cropped to the card's
// aspect ratio, for use only by the PNG export functions below.
async function getExportReadyCard(card) {
  if (!card.imageBlob) return card;
  const croppedBlob = await cropImageToCardRatio(card.imageBlob);
  return { ...card, id: `${card.id}-export-crop`, imageBlob: croppedBlob };
}

// ---------------------------------------------------------------------------
// Load state from DB
// ---------------------------------------------------------------------------
async function loadState() {
  const [categories, cards] = await Promise.all([
    dbGetAll('categories'),
    dbGetAll('cards'),
  ]);
  state.categories = categories.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  state.cards = cards.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}


// ---------------------------------------------------------------------------
// DOM refs
// ---------------------------------------------------------------------------
const categoryListEl = document.getElementById('categoryList');
const cardGridEl = document.getElementById('cardGrid');
const emptyStateEl = document.getElementById('emptyState');
const currentCategoryNameEl = document.getElementById('currentCategoryName');
const currentCategoryCountEl = document.getElementById('currentCategoryCount');
const addCardBtn = document.getElementById('addCardBtn');
const downloadCategoryBtn = document.getElementById('downloadCategoryBtn');
const addCategoryBtn = document.getElementById('addCategoryBtn');

const categoryModal = document.getElementById('categoryModal');
const categoryModalTitle = document.getElementById('categoryModalTitle');
const categoryNameInput = document.getElementById('categoryNameInput');
const categoryColorInput = document.getElementById('categoryColorInput');
const saveCategoryBtn = document.getElementById('saveCategoryBtn');
const deleteCategoryBtn = document.getElementById('deleteCategoryBtn');

const cardModal = document.getElementById('cardModal');
const cardModalTitle = document.getElementById('cardModalTitle');
const cardNumberInput = document.getElementById('cardNumberInput');
const cardTitleInput = document.getElementById('cardTitleInput');
const cardSubtitleInput = document.getElementById('cardSubtitleInput');
const cardQuestionInput = document.getElementById('cardQuestionInput');
const cardImageInput = document.getElementById('cardImageInput');
const removeImageBtn = document.getElementById('removeImageBtn');
const lowResWarning = document.getElementById('lowResWarning');
const saveCardBtn = document.getElementById('saveCardBtn');
const deleteCardBtn = document.getElementById('deleteCardBtn');
const cardPreviewMount = document.getElementById('cardPreviewMount');
const downloadPreviewBtn = document.getElementById('downloadPreviewBtn');

const downloadDeckBtn = document.getElementById('downloadDeckBtn');
const exportDataBtn = document.getElementById('exportDataBtn');
const importDataBtn = document.getElementById('importDataBtn');
const importDataInput = document.getElementById('importDataInput');

const toastEl = document.getElementById('toast');

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------
let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2600);
}

// ---------------------------------------------------------------------------
// Modal helpers
// ---------------------------------------------------------------------------
function openModal(modalEl) { modalEl.hidden = false; }
function closeModal(modalEl) { modalEl.hidden = true; }

document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    closeModal(e.target.closest('.modal-overlay'));
  });
});
document.querySelectorAll('.modal-overlay').forEach((overlay) => {
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal(overlay);
  });
});

// ---------------------------------------------------------------------------
// Rendering: sidebar categories
// ---------------------------------------------------------------------------
function renderCategoryList() {
  categoryListEl.innerHTML = '';
  state.categories.forEach((cat) => {
    const item = document.createElement('div');
    item.className = 'category-item' + (cat.id === state.currentCategoryId ? ' active' : '');
    item.innerHTML = `
      <span class="category-dot" style="background:${cat.color}"></span>
      <span class="name">${escapeHtml(cat.name)}</span>
      <button class="category-edit-btn" type="button" title="Editar categoría">✎</button>
    `;
    item.addEventListener('click', (e) => {
      if (e.target.closest('.category-edit-btn')) {
        openCategoryModal(cat.id);
        return;
      }
      state.currentCategoryId = cat.id;
      renderCategoryList();
      renderCardGrid();
    });
    categoryListEl.appendChild(item);
  });
}

// ---------------------------------------------------------------------------
// Rendering: card grid
// ---------------------------------------------------------------------------
function renderCardGrid() {
  const category = state.categories.find((c) => c.id === state.currentCategoryId);
  cardGridEl.innerHTML = '';

  if (!category) {
    currentCategoryNameEl.textContent = state.categories.length
      ? 'Elegí una categoría'
      : 'Elegí o creá una categoría';
    currentCategoryCountEl.textContent = '';
    addCardBtn.disabled = true;
    downloadCategoryBtn.disabled = true;
    emptyStateEl.style.display = state.categories.length ? 'none' : 'block';
    cardGridEl.style.display = 'none';
    return;
  }

  addCardBtn.disabled = false;
  emptyStateEl.style.display = 'none';
  cardGridEl.style.display = 'grid';

  const cardsInCategory = state.cards
    .filter((c) => c.categoryId === category.id)
    .sort(compareByCardNumber);
  currentCategoryNameEl.textContent = category.name;
  currentCategoryCountEl.textContent = `${cardsInCategory.length} carta${cardsInCategory.length === 1 ? '' : 's'}`;
  downloadCategoryBtn.disabled = cardsInCategory.length === 0;

  cardsInCategory.forEach((card) => {
    const thumb = document.createElement('div');
    thumb.className = 'card-thumb';

    const frame = document.createElement('div');
    frame.className = 'card-thumb-frame';
    const cardEl = renderCardTemplate(card, category);
    frame.appendChild(cardEl);
    thumb.appendChild(frame);

    const label = document.createElement('div');
    label.className = 'card-thumb-label';
    label.innerHTML = `<span>${escapeHtml(card.number)} · ${escapeHtml(card.title)}</span>`;
    thumb.appendChild(label);

    // scale the fixed 500x800 card down to fit the thumbnail frame width
    requestAnimationFrame(() => {
      const scale = frame.clientWidth / 500;
      cardEl.style.transform = `scale(${scale})`;
    });

    thumb.addEventListener('click', () => openCardModal(card.id));
    cardGridEl.appendChild(thumb);
  });

  if (!cardsInCategory.length) {
    const hint = document.createElement('p');
    hint.className = 'muted';
    hint.textContent = 'Todavía no hay cartas en esta categoría.';
    cardGridEl.appendChild(hint);
  }
}

window.addEventListener('resize', renderCardGrid);

// ---------------------------------------------------------------------------
// Category modal logic
// ---------------------------------------------------------------------------
function openCategoryModal(categoryId) {
  state.editingCategoryId = categoryId || null;
  const cat = categoryId ? state.categories.find((c) => c.id === categoryId) : null;
  categoryModalTitle.textContent = cat ? 'Editar categoría' : 'Nueva categoría';
  categoryNameInput.value = cat ? cat.name : '';
  categoryColorInput.value = cat ? cat.color : '#1b2a49';
  deleteCategoryBtn.hidden = !cat;
  openModal(categoryModal);
  categoryNameInput.focus();
}

addCategoryBtn.addEventListener('click', () => openCategoryModal(null));

saveCategoryBtn.addEventListener('click', async () => {
  const name = categoryNameInput.value.trim();
  if (!name) { showToast('Poné un nombre para la categoría'); return; }
  const color = categoryColorInput.value;

  if (state.editingCategoryId) {
    const cat = state.categories.find((c) => c.id === state.editingCategoryId);
    cat.name = name;
    cat.color = color;
    await dbPut('categories', cat);
  } else {
    const cat = {
      id: crypto.randomUUID(),
      name,
      color,
      order: state.categories.length,
    };
    state.categories.push(cat);
    await dbPut('categories', cat);
    state.currentCategoryId = cat.id;
  }

  closeModal(categoryModal);
  renderCategoryList();
  renderCardGrid();
  showToast('Categoría guardada');
});

deleteCategoryBtn.addEventListener('click', async () => {
  if (!state.editingCategoryId) return;
  const cat = state.categories.find((c) => c.id === state.editingCategoryId);
  const cardsInCat = state.cards.filter((c) => c.categoryId === cat.id);
  const ok = confirm(
    `¿Eliminar la categoría "${cat.name}"? Esto también va a borrar sus ${cardsInCat.length} carta(s). Esta acción no se puede deshacer.`
  );
  if (!ok) return;

  for (const card of cardsInCat) {
    invalidateImageUrl(card.id);
    await dbDelete('cards', card.id);
  }
  state.cards = state.cards.filter((c) => c.categoryId !== cat.id);
  state.categories = state.categories.filter((c) => c.id !== cat.id);
  await dbDelete('categories', cat.id);

  if (state.currentCategoryId === cat.id) {
    state.currentCategoryId = state.categories[0]?.id ?? null;
  }

  closeModal(categoryModal);
  renderCategoryList();
  renderCardGrid();
  showToast('Categoría eliminada');
});

// ---------------------------------------------------------------------------
// Card editor modal
// ---------------------------------------------------------------------------
let livePreviewCard = null;
let livePreviewEl = null;

function currentEditingCategory() {
  return state.categories.find((c) => c.id === state.currentCategoryId);
}

function nextCardNumber() {
  const cardsInCat = state.cards.filter((c) => c.categoryId === state.currentCategoryId);
  const n = cardsInCat.length + 1;
  return String(n).padStart(2, '0');
}

function openCardModal(cardId) {
  state.editingCardId = cardId || null;
  state.editingCardImageBlob = null;
  state.editingCardImageCleared = false;

  const card = cardId ? state.cards.find((c) => c.id === cardId) : null;
  cardModalTitle.textContent = card ? 'Editar carta' : 'Nueva carta';
  cardNumberInput.value = card ? card.number : nextCardNumber();
  cardTitleInput.value = card ? card.title : '';
  cardSubtitleInput.value = card ? card.subtitle : '';
  cardQuestionInput.value = card ? card.question : '';
  cardImageInput.value = '';
  removeImageBtn.hidden = !(card && card.imageBlob);
  lowResWarning.hidden = true;
  deleteCardBtn.hidden = !card;

  livePreviewCard = {
    id: card ? card.id : 'preview-' + crypto.randomUUID(),
    number: cardNumberInput.value,
    title: cardTitleInput.value,
    subtitle: cardSubtitleInput.value,
    question: cardQuestionInput.value,
    imageBlob: card ? card.imageBlob : null,
  };

  renderLivePreview();
  openModal(cardModal);
}

function renderLivePreview() {
  cardPreviewMount.innerHTML = '';
  const category = currentEditingCategory();
  livePreviewEl = renderCardTemplate(livePreviewCard, category);
  cardPreviewMount.appendChild(livePreviewEl);
  requestAnimationFrame(() => {
    const wrap = document.querySelector('.card-scale-wrap');
    if (wrap) {
      const scale = wrap.clientWidth / 500;
      livePreviewEl.style.transform = `scale(${scale})`;
    }
  });
}

[cardNumberInput, cardTitleInput, cardSubtitleInput, cardQuestionInput].forEach((input) => {
  input.addEventListener('input', () => {
    livePreviewCard.number = cardNumberInput.value;
    livePreviewCard.title = cardTitleInput.value;
    livePreviewCard.subtitle = cardSubtitleInput.value;
    livePreviewCard.question = cardQuestionInput.value;
    renderLivePreview();
  });
});

cardImageInput.addEventListener('change', async () => {
  const file = cardImageInput.files[0];
  if (!file) return;
  state.editingCardImageBlob = file;
  state.editingCardImageCleared = false;
  livePreviewCard.imageBlob = file;
  removeImageBtn.hidden = false;
  lowResWarning.hidden = true;
  renderLivePreview();

  try {
    lowResWarning.hidden = !(await isImageLowResForCard(file));
  } catch (err) {
    console.error(err);
  }
});

removeImageBtn.addEventListener('click', () => {
  state.editingCardImageBlob = null;
  state.editingCardImageCleared = true;
  cardImageInput.value = '';
  livePreviewCard.imageBlob = null;
  removeImageBtn.hidden = true;
  lowResWarning.hidden = true;
  renderLivePreview();
});

addCardBtn.addEventListener('click', () => openCardModal(null));

saveCardBtn.addEventListener('click', async () => {
  if (!state.currentCategoryId) return;
  const number = cardNumberInput.value.trim();
  const title = cardTitleInput.value.trim();
  if (!title) { showToast('Poné un título para la carta'); return; }

  let card;
  if (state.editingCardId) {
    card = state.cards.find((c) => c.id === state.editingCardId);
  } else {
    card = {
      id: crypto.randomUUID(),
      categoryId: state.currentCategoryId,
      order: state.cards.filter((c) => c.categoryId === state.currentCategoryId).length,
      imageBlob: null,
    };
    state.cards.push(card);
  }

  card.number = number;
  card.title = title;
  card.subtitle = cardSubtitleInput.value.trim();
  card.question = cardQuestionInput.value.trim();

  if (state.editingCardImageBlob) {
    invalidateImageUrl(card.id);
    card.imageBlob = state.editingCardImageBlob;
  } else if (state.editingCardImageCleared) {
    invalidateImageUrl(card.id);
    card.imageBlob = null;
  }

  await dbPut('cards', card);
  closeModal(cardModal);
  renderCardGrid();
  showToast('Carta guardada');
});

deleteCardBtn.addEventListener('click', async () => {
  if (!state.editingCardId) return;
  const ok = confirm('¿Eliminar esta carta? Esta acción no se puede deshacer.');
  if (!ok) return;
  invalidateImageUrl(state.editingCardId);
  await dbDelete('cards', state.editingCardId);
  state.cards = state.cards.filter((c) => c.id !== state.editingCardId);
  closeModal(cardModal);
  renderCardGrid();
  showToast('Carta eliminada');
});

// ---------------------------------------------------------------------------
// Export to PNG
// ---------------------------------------------------------------------------
async function renderCardToPngBlob(cardEl) {
  const canvas = await html2canvas(cardEl, {
    backgroundColor: null,
    scale: 3,
    useCORS: true,
  });
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob); else reject(new Error('No se pudo generar el PNG'));
    }, 'image/png');
  });
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function exportCardToPng(cardEl, filename) {
  const blob = await renderCardToPngBlob(cardEl);
  triggerBlobDownload(blob, filename);
}

function sanitizeFileNamePart(str) {
  return String(str || '').replace(/[^a-z0-9áéíóúñ]+/gi, '-').replace(/^-+|-+$/g, '') || 'sin-nombre';
}

function cardFileName(card) {
  return `${card.number || '00'}-${sanitizeFileNamePart(card.title || 'carta')}.png`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Minimal ZIP writer (STORE method, no compression — the PNGs inside are
// already compressed, so re-compressing them would just cost time for no
// size benefit). Avoids pulling in a whole JS zip library for this one path.
// ---------------------------------------------------------------------------
function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc & 1) ? (crc >>> 1) ^ 0xEDB88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function buildZipBlob(files) {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
  const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const data = file.data;
    const crc = crc32(data);
    const size = data.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    const localHeaderOffset = offset;
    localParts.push(localHeader, data);
    offset += localHeader.length + data.length;

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, localHeaderOffset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);
  }

  const centralDirOffset = offset;
  const centralDirSize = centralParts.reduce((sum, part) => sum + part.length, 0);

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralDirSize, true);
  ev.setUint32(16, centralDirOffset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
}

downloadCategoryBtn.addEventListener('click', async () => {
  const category = state.categories.find((c) => c.id === state.currentCategoryId);
  if (!category) return;
  const cardsInCategory = state.cards
    .filter((c) => c.categoryId === category.id)
    .sort(compareByCardNumber);
  if (!cardsInCategory.length) return;

  downloadCategoryBtn.disabled = true;
  addCardBtn.disabled = true;
  const originalLabel = downloadCategoryBtn.textContent;

  try {
    for (let i = 0; i < cardsInCategory.length; i++) {
      const card = cardsInCategory[i];
      downloadCategoryBtn.textContent = `Descargando ${i + 1}/${cardsInCategory.length}...`;
      const exportCard = await getExportReadyCard(card);
      const exportEl = renderCardTemplate(exportCard, category);
      exportEl.style.position = 'fixed';
      exportEl.style.left = '-9999px';
      exportEl.style.top = '0';
      document.body.appendChild(exportEl);
      await exportCardToPng(exportEl, cardFileName(card));
      exportEl.remove();
      invalidateImageUrl(exportCard.id);
      await sleep(350);
    }
    showToast(`${cardsInCategory.length} carta${cardsInCategory.length === 1 ? '' : 's'} descargada${cardsInCategory.length === 1 ? '' : 's'}`);
  } catch (err) {
    console.error(err);
    showToast('Error al descargar la categoría');
  } finally {
    downloadCategoryBtn.disabled = false;
    addCardBtn.disabled = false;
    downloadCategoryBtn.textContent = originalLabel;
  }
});

downloadDeckBtn.addEventListener('click', async () => {
  if (!state.cards.length) {
    showToast('No hay cartas para descargar');
    return;
  }

  downloadDeckBtn.disabled = true;
  const originalLabel = downloadDeckBtn.textContent;
  const total = state.cards.length;
  let done = 0;

  try {
    const files = [];
    for (const category of state.categories) {
      const cardsInCategory = state.cards
        .filter((c) => c.categoryId === category.id)
        .sort(compareByCardNumber);
      const folderName = sanitizeFileNamePart(category.name);

      for (const card of cardsInCategory) {
        downloadDeckBtn.textContent = `Generando ${done + 1}/${total}...`;
        const exportCard = await getExportReadyCard(card);
        const exportEl = renderCardTemplate(exportCard, category);
        exportEl.style.position = 'fixed';
        exportEl.style.left = '-9999px';
        exportEl.style.top = '0';
        document.body.appendChild(exportEl);
        const blob = await renderCardToPngBlob(exportEl);
        exportEl.remove();
        invalidateImageUrl(exportCard.id);

        files.push({ name: `${folderName}/${cardFileName(card)}`, data: new Uint8Array(await blob.arrayBuffer()) });
        done++;
      }
    }

    downloadDeckBtn.textContent = 'Comprimiendo...';
    const zipBlob = buildZipBlob(files);
    triggerBlobDownload(zipBlob, 'mazo-cartas.zip');
    showToast(`Mazo descargado: ${files.length} carta${files.length === 1 ? '' : 's'} en .zip`);
  } catch (err) {
    console.error(err);
    showToast('Error al generar el ZIP');
  } finally {
    downloadDeckBtn.disabled = false;
    downloadDeckBtn.textContent = originalLabel;
  }
});

downloadPreviewBtn.addEventListener('click', async () => {
  downloadPreviewBtn.disabled = true;
  downloadPreviewBtn.textContent = 'Generando...';
  try {
    const category = currentEditingCategory();
    const exportCard = await getExportReadyCard(livePreviewCard);
    const exportEl = renderCardTemplate(exportCard, category);
    exportEl.style.position = 'fixed';
    exportEl.style.left = '-9999px';
    exportEl.style.top = '0';
    document.body.appendChild(exportEl);
    await exportCardToPng(exportEl, cardFileName(livePreviewCard));
    exportEl.remove();
    invalidateImageUrl(exportCard.id);
    showToast('PNG descargado');
  } catch (err) {
    console.error(err);
    showToast('Error al generar el PNG');
  } finally {
    downloadPreviewBtn.disabled = false;
    downloadPreviewBtn.textContent = '⬇ Descargar PNG';
  }
});

// ---------------------------------------------------------------------------
// Backup export / import (JSON + base64 images)
// ---------------------------------------------------------------------------
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(dataUrl) {
  return fetch(dataUrl).then((r) => r.blob());
}

exportDataBtn.addEventListener('click', async () => {
  const cardsOut = [];
  for (const card of state.cards) {
    cardsOut.push({
      ...card,
      imageBlob: undefined,
      imageBase64: card.imageBlob ? await blobToBase64(card.imageBlob) : null,
    });
  }
  const payload = {
    categories: state.categories,
    cards: cardsOut,
    exportedAt: new Date().toISOString(),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'mazo-cartas-backup.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  showToast('Respaldo exportado');
});

importDataBtn.addEventListener('click', () => importDataInput.click());

importDataInput.addEventListener('change', async () => {
  const file = importDataInput.files[0];
  if (!file) return;
  const ok = confirm('Importar este respaldo va a reemplazar todas las categorías y cartas actuales. ¿Continuar?');
  if (!ok) { importDataInput.value = ''; return; }

  try {
    const text = await file.text();
    const payload = JSON.parse(text);

    for (const card of state.cards) invalidateImageUrl(card.id);
    for (const c of await dbGetAll('categories')) await dbDelete('categories', c.id);
    for (const c of await dbGetAll('cards')) await dbDelete('cards', c.id);

    for (const cat of payload.categories || []) {
      await dbPut('categories', cat);
    }
    for (const card of payload.cards || []) {
      const imageBlob = card.imageBase64 ? await base64ToBlob(card.imageBase64) : null;
      const { imageBase64, ...rest } = card;
      await dbPut('cards', { ...rest, imageBlob });
    }

    await loadState();
    state.currentCategoryId = state.categories[0]?.id ?? null;
    renderCategoryList();
    renderCardGrid();
    showToast('Respaldo importado');
  } catch (err) {
    console.error(err);
    showToast('No se pudo importar el archivo');
  } finally {
    importDataInput.value = '';
  }
});

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
(async function init() {
  await brushSourceReady;
  await ribbonSourceReady;
  await seedIfEmpty();
  await loadState();
  state.currentCategoryId = state.categories[0]?.id ?? null;
  renderCategoryList();
  renderCardGrid();
})();
