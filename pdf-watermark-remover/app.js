import {
  classifyDocumentSafety,
  BLOCKED_NOTICE_TITLE,
  BLOCKED_NOTICE_MESSAGE
} from './document-safety.js';
import {
  validatePdfBytes,
  detectWatermarks,
  removeSelectedWatermarks,
  buildOutputFilename,
  formatFileSize,
  FLATTENED_MESSAGE
} from './watermark-engine.js';

// Configure PDF.js worker
if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

const state = {
  originalFile: null,
  originalBytes: null,
  cleanedBytes: null,
  cleanedObjectUrl: null,
  pdfJsDoc: null,
  cleanedPdfJsDoc: null,
  showingCleaned: false,
  detection: null,
  selectedIds: new Set(),
  selectedVisibleUrlIds: new Set(),
  currentPage: 1,
  zoom: 1.0,
  isProcessing: false
};

const els = {
  globalAlert: document.getElementById('globalAlert'),
  uploadSection: document.getElementById('uploadSection'),
  dropzone: document.getElementById('dropzone'),
  browseBtn: document.getElementById('browseBtn'),
  fileInput: document.getElementById('fileInput'),
  fileBarSection: document.getElementById('fileBarSection'),
  fileName: document.getElementById('fileName'),
  fileSub: document.getElementById('fileSub'),
  replaceFileBtn: document.getElementById('replaceFileBtn'),
  removeFileBtn: document.getElementById('removeFileBtn'),
  workspaceSection: document.getElementById('workspaceSection'),
  protectionNoticeSection: document.getElementById('protectionNoticeSection'),
  protectionNoticeTitle: document.getElementById('protectionNoticeTitle'),
  protectionCategoryBadge: document.getElementById('protectionCategoryBadge'),
  protectionNoticeMessage: document.getElementById('protectionNoticeMessage'),
  protectionReason: document.getElementById('protectionReason'),
  protectionRecommendation: document.getElementById('protectionRecommendation'),
  protectionClearBtn: document.getElementById('protectionClearBtn'),
  previewTitle: document.getElementById('previewTitle'),
  previewStatusBadge: document.getElementById('previewStatusBadge'),
  prevPageBtn: document.getElementById('prevPageBtn'),
  nextPageBtn: document.getElementById('nextPageBtn'),
  pageIndicator: document.getElementById('pageIndicator'),
  zoomOutBtn: document.getElementById('zoomOutBtn'),
  zoomInBtn: document.getElementById('zoomInBtn'),
  zoomLabel: document.getElementById('zoomLabel'),
  previewCanvas: document.getElementById('previewCanvas'),
  thumbStrip: document.getElementById('thumbStrip'),
  detectionBadge: document.getElementById('detectionBadge'),
  statRemovable: document.getElementById('statRemovable'),
  statAffectedPages: document.getElementById('statAffectedPages'),
  detectionMessage: document.getElementById('detectionMessage'),
  selectionControls: document.getElementById('selectionControls'),
  selectAllBtn: document.getElementById('selectAllBtn'),
  deselectAllBtn: document.getElementById('deselectAllBtn'),
  detectionList: document.getElementById('detectionList'),
  diagnosticSection: document.getElementById('diagnosticSection'),
  removeLinksCheckbox: document.getElementById('removeLinksCheckbox'),
  detectedLinksCount: document.getElementById('detectedLinksCount'),
  removeVisibleUrlsCheckbox: document.getElementById('removeVisibleUrlsCheckbox'),
  detectedVisibleUrlsCount: document.getElementById('detectedVisibleUrlsCount'),
  visibleUrlsPanel: document.getElementById('visibleUrlsPanel'),
  selectAllUrlsBtn: document.getElementById('selectAllUrlsBtn'),
  clearAllUrlsBtn: document.getElementById('clearAllUrlsBtn'),
  visibleUrlsList: document.getElementById('visibleUrlsList'),
  authCheckbox: document.getElementById('authCheckbox'),
  removeWmBtn: document.getElementById('removeWmBtn'),
  progressWrap: document.getElementById('progressWrap'),
  progressFill: document.getElementById('progressFill'),
  progressLabel: document.getElementById('progressLabel'),
  resultSection: document.getElementById('resultSection'),
  resRemoved: document.getElementById('resRemoved'),
  resLinksRemoved: document.getElementById('resLinksRemoved'),
  resVisibleUrlsRemoved: document.getElementById('resVisibleUrlsRemoved'),
  resProcessed: document.getElementById('resProcessed'),
  resModified: document.getElementById('resModified'),
  resUnchanged: document.getElementById('resUnchanged'),
  resFilename: document.getElementById('resFilename'),
  previewCleanedBtn: document.getElementById('previewCleanedBtn'),
  downloadBtn: document.getElementById('downloadBtn'),
  processAnotherBtn: document.getElementById('processAnotherBtn')
};

function showAlert(message, type = 'error') {
  els.globalAlert.textContent = message;
  els.globalAlert.className = `s2s-alert s2s-alert-${type}`;
}

function clearAlert() {
  els.globalAlert.textContent = '';
  els.globalAlert.className = 's2s-alert is-hidden';
}

function setProgress(percent, label) {
  if (percent === null) {
    els.progressWrap.classList.add('is-hidden');
    return;
  }
  els.progressWrap.classList.remove('is-hidden');
  els.progressFill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  els.progressLabel.textContent = label || 'Processing...';
}

function updateRemoveButtonState() {
  const hasWatermarks = state.selectedIds.size > 0 && state.detection?.totalCandidates > 0;
  const hasLinksToRemove = Boolean(els.removeLinksCheckbox?.checked) && (state.detection?.totalLinks || 0) > 0;
  const hasVisibleUrlsToRemove =
    Boolean(els.removeVisibleUrlsCheckbox?.checked) && state.selectedVisibleUrlIds.size > 0;
  const canProcess =
    !state.isProcessing &&
    els.authCheckbox.checked &&
    (hasWatermarks || hasLinksToRemove || hasVisibleUrlsToRemove);
  els.removeWmBtn.disabled = !canProcess;
}

async function releaseResources() {
  if (state.cleanedObjectUrl) {
    URL.revokeObjectURL(state.cleanedObjectUrl);
    state.cleanedObjectUrl = null;
  }
  if (state.pdfJsDoc) {
    try {
      await state.pdfJsDoc.destroy();
    } catch {
      // ignore
    }
    state.pdfJsDoc = null;
  }
  if (state.cleanedPdfJsDoc) {
    try {
      await state.cleanedPdfJsDoc.destroy();
    } catch {
      // ignore
    }
    state.cleanedPdfJsDoc = null;
  }
}

async function resetApp() {
  await releaseResources();
  state.originalFile = null;
  state.originalBytes = null;
  state.cleanedBytes = null;
  state.showingCleaned = false;
  state.detection = null;
  state.selectedIds.clear();
  state.currentPage = 1;
  state.zoom = 1.0;
  state.isProcessing = false;

  els.fileInput.value = '';
  els.authCheckbox.checked = false;
  els.uploadSection.classList.remove('is-hidden');
  els.fileBarSection.classList.add('is-hidden');
  els.protectionNoticeSection?.classList.add('is-hidden');
  els.workspaceSection.classList.add('is-hidden');
  els.resultSection.classList.add('is-hidden');
  els.thumbStrip.innerHTML = '';
  els.detectionList.innerHTML = '';
  setProgress(null);
  clearAlert();
  updateRemoveButtonState();
}

function getActivePdfDoc() {
  return state.showingCleaned && state.cleanedPdfJsDoc
    ? state.cleanedPdfJsDoc
    : state.pdfJsDoc;
}

async function renderCurrentPage() {
  const pdfDoc = getActivePdfDoc();
  if (!pdfDoc) return;

  const pageNum = Math.max(1, Math.min(state.currentPage, pdfDoc.numPages));
  state.currentPage = pageNum;

  const page = await pdfDoc.getPage(pageNum);
  const baseViewport = page.getViewport({ scale: 1.0 });
  const stageWidth = Math.max(300, els.previewCanvas.parentElement.clientWidth - 40);
  const fitScale = Math.min(1.5, stageWidth / baseViewport.width);
  const finalScale = fitScale * state.zoom;
  const viewport = page.getViewport({ scale: finalScale });

  const canvas = els.previewCanvas;
  const ctx = canvas.getContext('2d');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);

  await page.render({ canvasContext: ctx, viewport }).promise;

  els.pageIndicator.textContent = `Page ${pageNum} / ${pdfDoc.numPages}`;
  els.zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
  els.prevPageBtn.disabled = pageNum <= 1;
  els.nextPageBtn.disabled = pageNum >= pdfDoc.numPages;
  els.previewStatusBadge.textContent = state.showingCleaned ? 'Cleaned PDF' : 'Original PDF';
  els.previewTitle.textContent = state.showingCleaned ? 'Cleaned PDF Preview' : 'PDF Preview';

  // Highlight active thumbnail
  const thumbs = els.thumbStrip.querySelectorAll('.s2s-thumb');
  thumbs.forEach((thumb) => {
    thumb.classList.toggle('is-active', Number(thumb.dataset.page) === pageNum);
  });
}

async function renderThumbnails() {
  const pdfDoc = getActivePdfDoc();
  if (!pdfDoc) return;

  els.thumbStrip.innerHTML = '';
  const maxThumbs = Math.min(pdfDoc.numPages, 40);

  for (let p = 1; p <= maxThumbs; p++) {
    const pageReport = state.detection?.pages?.[p - 1];
    const hasWm = !state.showingCleaned && pageReport && pageReport.elements.length > 0;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `s2s-thumb${p === state.currentPage ? ' is-active' : ''}`;
    btn.dataset.page = String(p);
    btn.title = hasWm ? `Page ${p} — Removable watermark detected` : `Page ${p}`;

    const canvas = document.createElement('canvas');
    btn.appendChild(canvas);

    const label = document.createElement('div');
    label.className = 's2s-thumb-label';
    const dot = document.createElement('span');
    dot.className = `s2s-dot${hasWm ? ' is-found' : ''}`;
    label.appendChild(dot);
    label.appendChild(document.createTextNode(`P${p}`));
    btn.appendChild(label);

    btn.addEventListener('click', () => {
      state.currentPage = p;
      renderCurrentPage();
    });

    els.thumbStrip.appendChild(btn);

    // Render small thumbnail asynchronously
    const page = await pdfDoc.getPage(p);
    const vp = page.getViewport({ scale: 0.22 });
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    page.render({ canvasContext: canvas.getContext('2d'), viewport: vp });
  }
}

function renderDiagnostics(diagnostics) {
  if (!els.diagnosticSection || !diagnostics) return;
  const container = els.diagnosticSection;
  container.innerHTML = '';

  const findingsHeading = document.createElement('div');
  findingsHeading.style.fontWeight = '700';
  findingsHeading.style.color = 'var(--s2s-text)';
  findingsHeading.style.marginBottom = '6px';
  findingsHeading.textContent = 'Findings';
  container.appendChild(findingsHeading);

  const list = document.createElement('ul');
  list.style.margin = '0 0 10px 18px';
  list.style.padding = '0';
  for (const finding of diagnostics.findings || []) {
    const li = document.createElement('li');
    li.style.marginBottom = '4px';
    li.textContent = finding;
    list.appendChild(li);
  }
  container.appendChild(list);

  if (diagnostics.failureReason) {
    const reasonBox = document.createElement('div');
    reasonBox.className = 's2s-alert s2s-alert-warn';
    reasonBox.style.marginBottom = '10px';
    reasonBox.textContent = `Reason: ${diagnostics.failureReason}`;
    container.appendChild(reasonBox);
  }

  const methodsDetails = document.createElement('details');
  const summary = document.createElement('summary');
  summary.style.cursor = 'pointer';
  summary.style.fontWeight = '600';
  summary.style.color = 'var(--s2s-primary)';
  summary.textContent = 'Detection methods checked';
  methodsDetails.appendChild(summary);

  const methodsList = document.createElement('ul');
  methodsList.style.margin = '6px 0 0 18px';
  methodsList.style.padding = '0';
  for (const m of diagnostics.methodsChecked || []) {
    const li = document.createElement('li');
    li.style.marginBottom = '2px';
    li.textContent = m;
    methodsList.appendChild(li);
  }
  methodsDetails.appendChild(methodsList);
  container.appendChild(methodsDetails);
}

function renderVisibleUrlsList() {
  const urls = state.detection?.visibleUrls || [];
  if (els.detectedVisibleUrlsCount) {
    els.detectedVisibleUrlsCount.textContent = `${urls.length} detected across ${state.detection?.pagesWithVisibleUrls || 0} page${state.detection?.pagesWithVisibleUrls === 1 ? '' : 's'}`;
  }
  if (!els.visibleUrlsPanel || !els.visibleUrlsList) return;
  if (urls.length === 0) {
    els.visibleUrlsPanel.classList.add('is-hidden');
    els.visibleUrlsList.innerHTML = '';
    return;
  }
  els.visibleUrlsPanel.classList.toggle('is-hidden', !els.removeVisibleUrlsCheckbox?.checked);
  els.visibleUrlsList.innerHTML = '';

  for (const item of urls) {
    const row = document.createElement('label');
    row.className = 's2s-wm-item';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = state.selectedVisibleUrlIds.has(item.id);
    cb.addEventListener('change', () => {
      if (cb.checked) state.selectedVisibleUrlIds.add(item.id);
      else state.selectedVisibleUrlIds.delete(item.id);
      updateRemoveButtonState();
    });

    const meta = document.createElement('div');
    meta.className = 's2s-wm-meta';
    const title = document.createElement('div');
    title.className = 's2s-wm-title';
    title.textContent = `Page ${item.pageNumber}: ${item.text}`;
    const desc = document.createElement('div');
    desc.className = 's2s-wm-desc';
    desc.textContent = `${item.fullText} • Position ${item.position}`;
    meta.appendChild(title);
    meta.appendChild(desc);

    row.appendChild(cb);
    row.appendChild(meta);
    els.visibleUrlsList.appendChild(row);
  }
  updateRemoveButtonState();
}

function renderDetectionList() {
  const report = state.detection;
  if (!report) return;

  els.statRemovable.textContent = String(report.totalCandidates);
  els.statAffectedPages.textContent = String(report.pagesWithWatermarks);
  if (els.detectedLinksCount) {
    const linkCount = report.totalLinks || 0;
    els.detectedLinksCount.textContent = `${linkCount} link${linkCount === 1 ? '' : 's'} detected across ${report.pagesWithLinks || 0} page${report.pagesWithLinks === 1 ? '' : 's'}`;
  }
  renderVisibleUrlsList();
  renderDiagnostics(report.diagnostics);

  if (report.totalCandidates === 0) {
    els.detectionBadge.textContent = 'Not Removable';
    els.detectionMessage.className = 's2s-alert s2s-alert-warn';
    els.detectionMessage.textContent = FLATTENED_MESSAGE;
    els.selectionControls.classList.add('is-hidden');
    els.detectionList.innerHTML = '';
    updateRemoveButtonState();
    return;
  }

  els.detectionBadge.textContent = `${report.totalCandidates} Found`;
  els.detectionMessage.className =
    report.totalReview > 0 && report.totalRemovable === 0
      ? 's2s-alert s2s-alert-warn'
      : 's2s-alert s2s-alert-info';
  els.detectionMessage.textContent = report.message;
  els.selectionControls.classList.remove('is-hidden');
  els.detectionList.innerHTML = '';

  for (const pageReport of report.pages) {
    for (const el of pageReport.elements) {
      const row = document.createElement('label');
      row.className = 's2s-wm-item';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = state.selectedIds.has(el.id);
      cb.addEventListener('change', () => {
        if (cb.checked) {
          state.selectedIds.add(el.id);
        } else {
          state.selectedIds.delete(el.id);
        }
        updateRemoveButtonState();
      });

      const meta = document.createElement('div');
      meta.className = 's2s-wm-meta';

      const title = document.createElement('div');
      title.className = 's2s-wm-title';
      title.textContent = `Page ${el.pageNumber}: ${el.label}`;

      const desc = document.createElement('div');
      desc.className = 's2s-wm-desc';
      desc.textContent = `${el.detail} • Confidence: ${el.confidence}%`;

      const pill = document.createElement('span');
      pill.className = 's2s-type-pill';
      pill.textContent =
        el.classification === 'removable'
          ? `${el.typeLabel} (Removable)`
          : `${el.typeLabel} (Review Required)`;
      if (el.classification === 'review') {
        pill.style.background = '#FFF9E6';
        pill.style.color = '#6E5200';
      }

      meta.appendChild(title);
      meta.appendChild(desc);
      meta.appendChild(pill);

      row.appendChild(cb);
      row.appendChild(meta);
      els.detectionList.appendChild(row);
    }
  }

  updateRemoveButtonState();
}

async function handleFileSelected(file) {
  if (!file) return;
  clearAlert();
  await releaseResources();

  if (!window.PDFLib || !window.pdfjsLib) {
    showAlert('PDF processing libraries failed to load. Please refresh the page.');
    return;
  }

  try {
    const arrayBuffer = await file.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);

    const validation = validatePdfBytes(bytes, { name: file.name, size: file.size });
    if (!validation.valid) {
      showAlert(validation.error);
      return;
    }

    // Document Safety Inspection (runs locally; never logs sensitive text)
    const safety = await classifyDocumentSafety(bytes, window.PDFLib, { fileName: file.name });
    if (safety.blocked || !safety.allowRemoval) {
      els.uploadSection.classList.add('is-hidden');
      els.fileBarSection.classList.add('is-hidden');
      els.workspaceSection.classList.add('is-hidden');
      els.resultSection.classList.add('is-hidden');
      if (els.protectionNoticeSection) {
        els.protectionNoticeTitle.textContent = BLOCKED_NOTICE_TITLE;
        els.protectionCategoryBadge.textContent = safety.categoryLabel;
        els.protectionNoticeMessage.textContent = BLOCKED_NOTICE_MESSAGE;
        els.protectionReason.textContent = `Reason: ${safety.reason}`;
        els.protectionRecommendation.textContent = `Recommendation: ${safety.recommendation}`;
        els.protectionNoticeSection.classList.remove('is-hidden');
      }
      return;
    }
    els.protectionNoticeSection?.classList.add('is-hidden');

    state.originalFile = file;
    state.originalBytes = bytes;
    state.cleanedBytes = null;
    state.showingCleaned = false;
    state.currentPage = 1;
    state.zoom = 1.0;

    // Detect watermarks using pdf-lib engine
    const detection = await detectWatermarks(bytes, window.PDFLib);
    state.selectedVisibleUrlIds = new Set((detection.visibleUrls || []).map((u) => u.id));
    state.detection = detection;
    // Pre-select only high-confidence removable elements; leave review items unchecked for user confirmation
    state.selectedIds = new Set();
    for (const p of detection.pages) {
      for (const el of p.elements) {
        if (el.classification === 'removable') {
          state.selectedIds.add(el.id);
        }
      }
    }

    // Load PDF.js document for preview (copy buffer so PDF.js worker cannot detach originalBytes)
    const previewCopy = bytes.slice();
    state.pdfJsDoc = await window.pdfjsLib.getDocument({ data: previewCopy }).promise;

    // Update UI
    els.fileName.textContent = file.name;
    els.fileSub.textContent = `${formatFileSize(file.size)} • ${detection.pageCount} page${detection.pageCount === 1 ? '' : 's'}`;
    els.uploadSection.classList.add('is-hidden');
    els.fileBarSection.classList.remove('is-hidden');
    els.workspaceSection.classList.remove('is-hidden');
    els.resultSection.classList.add('is-hidden');
    els.authCheckbox.checked = false;

    renderDetectionList();
    await renderThumbnails();
    await renderCurrentPage();
  } catch (err) {
    await resetApp();
    showAlert(err?.message || 'Failed to read the PDF file.');
  }
}

async function handleRemoveWatermarks() {
  const removeAllLinks = Boolean(els.removeLinksCheckbox?.checked);
  const removeVisibleUrlIds = els.removeVisibleUrlsCheckbox?.checked
    ? state.selectedVisibleUrlIds
    : new Set();
  if (
    !state.originalBytes ||
    (!state.selectedIds.size && !removeAllLinks && removeVisibleUrlIds.size === 0) ||
    !els.authCheckbox.checked
  ) {
    return;
  }
  clearAlert();
  state.isProcessing = true;
  updateRemoveButtonState();
  setProgress(20, 'Inspecting selected elements...');

  try {
    setProgress(55, 'Removing selected watermarks, clickable links, and/or visible URLs...');
    const result = await removeSelectedWatermarks(
      state.originalBytes,
      state.selectedIds,
      window.PDFLib,
      { removeAllLinks, removeVisibleUrlIds, fileName: state.originalFile?.name }
    );

    setProgress(85, 'Preparing cleaned PDF preview...');
    state.cleanedBytes = result.bytes;
    if (state.cleanedObjectUrl) {
      URL.revokeObjectURL(state.cleanedObjectUrl);
    }
    state.cleanedObjectUrl = URL.createObjectURL(
      new Blob([result.bytes], { type: 'application/pdf' })
    );

    if (state.cleanedPdfJsDoc) {
      try {
        await state.cleanedPdfJsDoc.destroy();
      } catch {
        // ignore
      }
    }
    state.cleanedPdfJsDoc = await window.pdfjsLib.getDocument({
      data: result.bytes.slice()
    }).promise;

    const outName = buildOutputFilename(state.originalFile?.name);
    els.resRemoved.textContent = String(result.removedCount);
    if (els.resLinksRemoved) els.resLinksRemoved.textContent = String(result.linksRemoved || 0);
    if (els.resVisibleUrlsRemoved) els.resVisibleUrlsRemoved.textContent = String(result.visibleUrlsRemoved || 0);
    els.resProcessed.textContent = String(result.pagesProcessed);
    els.resModified.textContent = String(result.pagesModified);
    els.resUnchanged.textContent = String(result.pagesUnchanged);
    els.resFilename.textContent = `Output file: ${outName}`;
    els.resultSection.classList.remove('is-hidden');

    setProgress(100, 'Done.');
    setTimeout(() => setProgress(null), 900);
    els.resultSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    setProgress(null);
    showAlert(err?.message || 'Could not remove watermarks from this PDF.');
  } finally {
    state.isProcessing = false;
    updateRemoveButtonState();
  }
}

// Event listeners
els.browseBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  els.fileInput.click();
});

els.dropzone.addEventListener('click', () => els.fileInput.click());
els.dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    els.fileInput.click();
  }
});

['dragenter', 'dragover'].forEach((evtName) => {
  els.dropzone.addEventListener(evtName, (e) => {
    e.preventDefault();
    els.dropzone.classList.add('is-dragover');
  });
});

['dragleave', 'drop'].forEach((evtName) => {
  els.dropzone.addEventListener(evtName, (e) => {
    e.preventDefault();
    els.dropzone.classList.remove('is-dragover');
  });
});

els.dropzone.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) handleFileSelected(file);
});

els.fileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) handleFileSelected(file);
});

els.replaceFileBtn.addEventListener('click', () => els.fileInput.click());
els.removeFileBtn.addEventListener('click', resetApp);
els.protectionClearBtn?.addEventListener('click', resetApp);
els.processAnotherBtn.addEventListener('click', resetApp);

els.prevPageBtn.addEventListener('click', () => {
  if (state.currentPage > 1) {
    state.currentPage--;
    renderCurrentPage();
  }
});

els.nextPageBtn.addEventListener('click', () => {
  const doc = getActivePdfDoc();
  if (doc && state.currentPage < doc.numPages) {
    state.currentPage++;
    renderCurrentPage();
  }
});

els.zoomOutBtn.addEventListener('click', () => {
  state.zoom = Math.max(0.5, Number((state.zoom - 0.15).toFixed(2)));
  renderCurrentPage();
});

els.zoomInBtn.addEventListener('click', () => {
  state.zoom = Math.min(2.5, Number((state.zoom + 0.15).toFixed(2)));
  renderCurrentPage();
});

els.selectAllBtn.addEventListener('click', () => {
  if (!state.detection) return;
  for (const p of state.detection.pages) {
    for (const el of p.elements) {
      state.selectedIds.add(el.id);
    }
  }
  renderDetectionList();
});

els.deselectAllBtn.addEventListener('click', () => {
  state.selectedIds.clear();
  renderDetectionList();
});

els.removeLinksCheckbox?.addEventListener('change', updateRemoveButtonState);
els.removeVisibleUrlsCheckbox?.addEventListener('change', () => {
  renderVisibleUrlsList();
  updateRemoveButtonState();
});
els.selectAllUrlsBtn?.addEventListener('click', () => {
  state.selectedVisibleUrlIds = new Set((state.detection?.visibleUrls || []).map((u) => u.id));
  renderVisibleUrlsList();
});
els.clearAllUrlsBtn?.addEventListener('click', () => {
  state.selectedVisibleUrlIds.clear();
  renderVisibleUrlsList();
});
els.authCheckbox.addEventListener('change', updateRemoveButtonState);
els.removeWmBtn.addEventListener('click', handleRemoveWatermarks);

els.previewCleanedBtn.addEventListener('click', async () => {
  if (!state.cleanedPdfJsDoc) return;
  state.showingCleaned = !state.showingCleaned;
  els.previewCleanedBtn.textContent = state.showingCleaned
    ? 'View Original PDF'
    : 'Preview Cleaned PDF';
  await renderThumbnails();
  await renderCurrentPage();
  els.workspaceSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

els.downloadBtn.addEventListener('click', () => {
  if (!state.cleanedObjectUrl) return;
  const a = document.createElement('a');
  a.href = state.cleanedObjectUrl;
  a.download = buildOutputFilename(state.originalFile?.name);
  document.body.appendChild(a);
  a.click();
  a.remove();
});

window.addEventListener('beforeunload', () => {
  if (state.cleanedObjectUrl) {
    URL.revokeObjectURL(state.cleanedObjectUrl);
  }
});
