/* Local score-video editor. This module owns only the Wideo + Nuty mode. */
(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const panel = $('#videoScorePanel');
  const videoTab = document.querySelector('[data-panel="videoScorePanel"]');
  const status = $('#videoScoreStatus');
  const video = $('#scoreVideoSource');
  const videoWrap = $('#scoreVideoSourceWrap');
  const videoInput = $('#scoreVideoInput');
  const scoreInput = $('#scoreImageInput');
  const sourceCanvas = $('#scoreSourceCanvas');
  const sourcePlaceholder = $('#scoreSourcePlaceholder');
  const sourceBitmap = document.createElement('canvas');
  const ribbonCanvas = $('#scoreRibbonCanvas');
  const ribbonPlaceholder = $('#scoreRibbonPlaceholder');
  const ribbonScroller = $('#scoreRibbonScroller');
  const compositionCanvas = $('#scoreCompositionCanvas');
  const compositionContext = compositionCanvas.getContext('2d');
  const pageControls = $('#pdfPageControls');
  const pageLabel = $('#pdfPageLabel');
  const previousPageButton = $('#pdfPrevious');
  const nextPageButton = $('#pdfNext');
  const undoCropButton = $('#scoreUndoCrop');
  const clearCropsButton = $('#scoreClearCrops');
  const buildRibbonButton = $('#scoreBuildRibbon');
  const undoMarkerButton = $('#scoreUndoMarker');
  const resetSyncButton = $('#scoreResetSync');
  const syncProgress = $('#scoreSyncProgress');
  const startSyncButton = $('#scoreStartSync');
  const tapButton = $('#scoreTap');
  const exportButton = $('#scoreExport');
  const exportProgress = $('#scoreExportProgress');
  const exportProgressLabel = $('#scoreExportProgressLabel');
  const FORMAT = Object.freeze({
    portrait: Object.freeze({ width: 1080, height: 1920, videoShare: 0.78 }),
    landscape: Object.freeze({ width: 1920, height: 1080, videoShare: 0.76 }),
  });
  const RIBBON_HEIGHT = 260;
  const RIBBON_MARGIN = 12;
  const MAX_RIBBON_WIDTH = 30000;
  const MIN_CROP_SIZE = 12;

  let outputFormat = 'portrait';
  let sourceObjectUrl = null;
  let videoObjectUrl = null;
  let sourceKind = '';
  let pdfDocument = null;
  let pdfPageNumber = 1;
  let pdfRenderTask = null;
  let sourceGeneration = 0;
  let crops = [];
  let activeCrop = null;
  let ribbonBitmap = null;
  let markers = [];
  let syncPoints = [];
  let nextSyncMarker = 1;
  let syncActive = false;
  let syncComplete = false;
  let animationFrame = 0;
  let audioContext = null;
  let mediaElementSource = null;
  let audioStreamDestination = null;
  let audioOutputConnected = false;
  let audioCaptureConnected = false;
  let exportSession = null;

  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }

  videoTab.addEventListener('click', () => {
    document.querySelectorAll('.mode-tab').forEach((button) => {
      const selected = button === videoTab;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
      const target = document.getElementById(button.dataset.panel);
      if (target) target.hidden = !selected;
    });
    drawComposition();
    startAnimation();
  });

  document.querySelectorAll('.mode-tab').forEach((button) => {
    if (button === videoTab) return;
    button.addEventListener('click', () => {
      panel.hidden = true;
    });
  });

  document.querySelectorAll('.video-format').forEach((button) => {
    button.addEventListener('click', () => {
      outputFormat = button.dataset.format;
      document.querySelectorAll('.video-format').forEach((item) => {
        const selected = item === button;
        item.classList.toggle('selected', selected);
        item.setAttribute('aria-pressed', String(selected));
      });
      resizeComposition();
      drawComposition();
    });
  });

  videoInput.addEventListener('change', () => {
    const file = videoInput.files && videoInput.files[0];
    videoInput.value = '';
    if (!file) return;
    if (!file.type.startsWith('video/')) {
      setStatus('Wybierz prawidłowy plik wideo.');
      return;
    }
    if (exportSession) cancelExport();
    video.pause();
    if (videoObjectUrl) URL.revokeObjectURL(videoObjectUrl);
    videoObjectUrl = URL.createObjectURL(file);
    video.src = videoObjectUrl;
    video.controls = true;
    videoWrap.hidden = false;
    resetSynchronization();
    setStatus(`Wczytuję wideo: ${file.name}`);
    updateControls();
  });

  video.addEventListener('loadedmetadata', () => {
    if (!Number.isFinite(video.duration) || video.duration <= 0) {
      setStatus('Nie udało się odczytać długości tego pliku wideo.');
      return;
    }
    setStatus(`Wideo gotowe · ${formatTime(video.duration)} · wybierz partyturę.`);
    updateControls();
    drawComposition();
  });

  video.addEventListener('error', () => {
    const message = 'Nie udało się odtworzyć wideo. Spróbuj wybrać inny plik.';
    if (exportSession) {
      exportSession.failure = message;
      if (exportSession.recorder.state !== 'inactive') exportSession.recorder.stop();
    }
    setStatus(message);
  });
  video.addEventListener('play', startAnimation);
  video.addEventListener('pause', () => {
    drawComposition();
    if (!panel.hidden && !exportSession) startAnimation();
  });
  video.addEventListener('seeked', drawComposition);
  video.addEventListener('timeupdate', updateExportProgress);
  video.addEventListener('ended', () => {
    if (exportSession && exportSession.recorder.state !== 'inactive') exportSession.recorder.stop();
    if (syncActive) {
      syncActive = false;
      tapButton.disabled = true;
      updateControls();
      setStatus('Odtwarzanie zakończyło się przed ukończeniem synchronizacji. Możesz rozpocząć ją ponownie.');
    }
    drawComposition();
  });

  scoreInput.addEventListener('change', async () => {
    const file = scoreInput.files && scoreInput.files[0];
    scoreInput.value = '';
    if (!file) return;
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (!isPdf && !file.type.startsWith('image/')) {
      setStatus('Wybierz partyturę w formacie PDF, JPG lub PNG.');
      return;
    }
    const generation = ++sourceGeneration;
    setStatus(`Wczytuję partyturę: ${file.name}`);
    try {
      await clearScoreSource();
      if (isPdf) await loadPdf(file, generation);
      else await loadImage(file, generation);
    } catch (error) {
      if (generation !== sourceGeneration) return;
      setStatus(error && error.message ? error.message : 'Nie udało się wczytać partytury.');
      updateControls();
    }
  });

  async function loadImage(file, generation) {
    const imageUrl = URL.createObjectURL(file);
    sourceObjectUrl = imageUrl;
    const image = new Image();
    try {
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error('Nie udało się odczytać obrazu partytury.'));
        image.src = imageUrl;
      });
    } catch (error) {
      if (sourceObjectUrl === imageUrl) {
        URL.revokeObjectURL(imageUrl);
        sourceObjectUrl = null;
      }
      throw error;
    }
    if (generation !== sourceGeneration) return;
    sourceKind = 'image';
    sourceBitmap.width = image.naturalWidth;
    sourceBitmap.height = image.naturalHeight;
    sourceBitmap.getContext('2d').drawImage(image, 0, 0);
    sourceCanvas.hidden = false;
    sourcePlaceholder.hidden = true;
    pageControls.hidden = true;
    drawSource();
    setStatus('Partytura gotowa · zaznacz pierwszą linijkę pięciolinii.');
    updateControls();
  }

  async function loadPdf(file, generation) {
    if (!window.pdfjsLib) {
      throw new Error('Nie udało się załadować PDF.js. Sprawdź połączenie z internetem i spróbuj ponownie.');
    }
    const documentProxy = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    if (generation !== sourceGeneration) {
      await documentProxy.destroy();
      return;
    }
    pdfDocument = documentProxy;
    sourceKind = 'pdf';
    pdfPageNumber = 1;
    pageControls.hidden = false;
    await renderPdfPage(generation);
    setStatus(`Partytura PDF gotowa · ${pdfPageNumber} / ${pdfDocument.numPages} · zaznacz pierwszą linijkę.`);
    updateControls();
  }

  async function renderPdfPage(generation = sourceGeneration) {
    if (!pdfDocument) return;
    if (pdfRenderTask) {
      pdfRenderTask.cancel();
      pdfRenderTask = null;
    }
    const page = await pdfDocument.getPage(pdfPageNumber);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(1.65, 2400 / baseViewport.width);
    const viewport = page.getViewport({ scale });
    sourceBitmap.width = Math.ceil(viewport.width);
    sourceBitmap.height = Math.ceil(viewport.height);
    const context = sourceBitmap.getContext('2d', { alpha: false });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, sourceBitmap.width, sourceBitmap.height);
    pdfRenderTask = page.render({ canvasContext: context, viewport });
    try {
      await pdfRenderTask.promise;
    } catch (error) {
      if (error && error.name === 'RenderingCancelledException') return;
      throw error;
    } finally {
      pdfRenderTask = null;
    }
    if (generation !== sourceGeneration) return;
    sourceCanvas.hidden = false;
    sourcePlaceholder.hidden = true;
    pageLabel.textContent = `Strona ${pdfPageNumber} / ${pdfDocument.numPages}`;
    previousPageButton.disabled = pdfPageNumber <= 1;
    nextPageButton.disabled = pdfPageNumber >= pdfDocument.numPages;
    drawSource();
  }

  previousPageButton.addEventListener('click', () => changePdfPage(-1));
  nextPageButton.addEventListener('click', () => changePdfPage(1));

  async function changePdfPage(delta) {
    if (!pdfDocument) return;
    pdfPageNumber = Math.max(1, Math.min(pdfDocument.numPages, pdfPageNumber + delta));
    setStatus(`Wczytuję stronę ${pdfPageNumber} / ${pdfDocument.numPages}…`);
    try {
      await renderPdfPage();
      setStatus(`Strona ${pdfPageNumber} / ${pdfDocument.numPages} · zaznaczaj linijki w kolejności gry.`);
    } catch (error) {
      setStatus(error && error.message ? error.message : 'Nie udało się wyrenderować strony PDF.');
    }
  }

  async function clearScoreSource() {
    if (pdfRenderTask) {
      pdfRenderTask.cancel();
      pdfRenderTask = null;
    }
    const oldPdfDocument = pdfDocument;
    pdfDocument = null;
    if (sourceObjectUrl) URL.revokeObjectURL(sourceObjectUrl);
    sourceObjectUrl = null;
    sourceKind = '';
    crops = [];
    activeCrop = null;
    sourceBitmap.width = 0;
    sourceBitmap.height = 0;
    sourceCanvas.width = 0;
    sourceCanvas.height = 0;
    sourceCanvas.hidden = true;
    sourcePlaceholder.hidden = false;
    pageControls.hidden = true;
    clearRibbon();
    updateControls();
    if (oldPdfDocument) await oldPdfDocument.destroy();
  }

  sourceCanvas.addEventListener('pointerdown', (event) => {
    if (!sourceBitmap.width || !sourceBitmap.height || exportSession) return;
    const point = sourcePoint(event);
    activeCrop = { startX: point.x, startY: point.y, x: point.x, y: point.y };
    sourceCanvas.setPointerCapture(event.pointerId);
    drawSource();
  });
  sourceCanvas.addEventListener('pointermove', (event) => {
    if (!activeCrop) return;
    const point = sourcePoint(event);
    activeCrop.x = point.x;
    activeCrop.y = point.y;
    drawSource();
  });
  sourceCanvas.addEventListener('pointerup', (event) => {
    if (!activeCrop) return;
    const point = sourcePoint(event);
    activeCrop.x = point.x;
    activeCrop.y = point.y;
    const rect = normalizedRect(activeCrop);
    activeCrop = null;
    if (rect.width < MIN_CROP_SIZE || rect.height < MIN_CROP_SIZE) {
      drawSource();
      return;
    }
    const bitmap = document.createElement('canvas');
    bitmap.width = Math.round(rect.width);
    bitmap.height = Math.round(rect.height);
    bitmap.getContext('2d').drawImage(
      sourceBitmap,
      rect.x, rect.y, rect.width, rect.height,
      0, 0, bitmap.width, bitmap.height,
    );
    crops.push({ bitmap, rect, page: sourceKind === 'pdf' ? pdfPageNumber : 1 });
    clearRibbon();
    drawSource();
    updateControls();
    setStatus(`Dodano linijkę ${crops.length}. Możesz zaznaczyć następną.`);
  });
  sourceCanvas.addEventListener('pointercancel', () => {
    activeCrop = null;
    drawSource();
  });

  function sourcePoint(event) {
    const bounds = sourceCanvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(sourceBitmap.width, (event.clientX - bounds.left) * sourceBitmap.width / bounds.width)),
      y: Math.max(0, Math.min(sourceBitmap.height, (event.clientY - bounds.top) * sourceBitmap.height / bounds.height)),
    };
  }

  function normalizedRect(crop) {
    return {
      x: Math.min(crop.startX, crop.x),
      y: Math.min(crop.startY, crop.y),
      width: Math.abs(crop.x - crop.startX),
      height: Math.abs(crop.y - crop.startY),
    };
  }

  function drawSource() {
    if (!sourceBitmap.width || !sourceBitmap.height) return;
    if (sourceCanvas.width !== sourceBitmap.width || sourceCanvas.height !== sourceBitmap.height) {
      sourceCanvas.width = sourceBitmap.width;
      sourceCanvas.height = sourceBitmap.height;
    }
    const context = sourceCanvas.getContext('2d');
    context.drawImage(sourceBitmap, 0, 0);
    const pageCrops = crops.filter((crop) => crop.page === (sourceKind === 'pdf' ? pdfPageNumber : 1));
    pageCrops.forEach((crop) => drawCropOverlay(context, crop.rect, crops.indexOf(crop) + 1));
    if (activeCrop) drawCropOverlay(context, normalizedRect(activeCrop), crops.length + 1, true);
  }

  function drawCropOverlay(context, rect, number, active = false) {
    context.save();
    context.fillStyle = active ? 'rgba(167,230,161,.12)' : 'rgba(167,230,161,.08)';
    context.strokeStyle = '#4c9b55';
    context.lineWidth = Math.max(2, sourceBitmap.width / 900);
    context.fillRect(rect.x, rect.y, rect.width, rect.height);
    context.strokeRect(rect.x, rect.y, rect.width, rect.height);
    const scale = Math.max(1, sourceBitmap.width / 900);
    context.fillStyle = '#4c9b55';
    context.fillRect(rect.x, rect.y, 32 * scale, 25 * scale);
    context.fillStyle = '#fff';
    context.font = `bold ${16 * scale}px sans-serif`;
    context.textBaseline = 'middle';
    context.fillText(String(number), rect.x + 7 * scale, rect.y + 13 * scale);
    context.restore();
  }

  undoCropButton.addEventListener('click', () => {
    if (!crops.length) return;
    crops.pop();
    clearRibbon();
    drawSource();
    updateControls();
    setStatus('Cofnięto ostatnie zaznaczenie.');
  });
  clearCropsButton.addEventListener('click', () => {
    crops = [];
    drawSource();
    clearRibbon();
    updateControls();
    setStatus('Wyczyszczono zaznaczenia.');
  });

  buildRibbonButton.addEventListener('click', buildRibbon);

  function buildRibbon() {
    if (!crops.length) {
      setStatus('Najpierw zaznacz co najmniej jedną linijkę pięciolinii.');
      return;
    }
    const scaledWidths = crops.map((crop) => Math.ceil(crop.bitmap.width * RIBBON_HEIGHT / crop.bitmap.height));
    const width = scaledWidths.reduce((sum, item) => sum + item + RIBBON_MARGIN, RIBBON_MARGIN);
    if (!Number.isFinite(width) || width > MAX_RIBBON_WIDTH) {
      setStatus('Taśma jest zbyt długa dla przeglądarki. Zbuduj ją z mniejszej liczby linijek.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = RIBBON_HEIGHT + RIBBON_MARGIN * 2;
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    let x = RIBBON_MARGIN;
    crops.forEach((crop, index) => {
      const drawWidth = scaledWidths[index];
      context.drawImage(crop.bitmap, x, RIBBON_MARGIN, drawWidth, RIBBON_HEIGHT);
      x += drawWidth + RIBBON_MARGIN;
    });
    ribbonBitmap = canvas;
    markers = [0, canvas.width];
    resetSynchronization();
    drawRibbon();
    updateControls();
    setStatus(`Zbudowano taśmę · ${crops.length} linijek. Kliknij, aby dodać znaczniki.`);
  }

  function clearRibbon() {
    ribbonBitmap = null;
    markers = [];
    ribbonCanvas.width = 0;
    ribbonCanvas.height = 0;
    ribbonCanvas.style.width = '';
    ribbonPlaceholder.hidden = false;
    resetSynchronization();
  }

  function drawRibbon() {
    if (!ribbonBitmap) return;
    ribbonCanvas.width = ribbonBitmap.width;
    ribbonCanvas.height = ribbonBitmap.height;
    const context = ribbonCanvas.getContext('2d');
    context.drawImage(ribbonBitmap, 0, 0);
    markers.forEach((x, index) => {
      context.save();
      context.strokeStyle = index === 0 || index === markers.length - 1 ? 'rgba(75, 105, 76, .65)' : '#e4584c';
      context.lineWidth = Math.max(2, ribbonBitmap.width / 12000);
      context.setLineDash(index === 0 || index === markers.length - 1 ? [] : [8, 5]);
      context.beginPath();
      context.moveTo(x, 0);
      context.lineTo(x, ribbonBitmap.height);
      context.stroke();
      if (index > 0 && index < markers.length - 1) {
        context.fillStyle = '#e4584c';
        context.font = `bold ${Math.max(15, ribbonBitmap.height * .09)}px sans-serif`;
        context.fillText(String(index), x + 7, Math.max(20, ribbonBitmap.height * .15));
      }
      context.restore();
    });
    const displayedHeight = 170;
    ribbonCanvas.style.height = `${displayedHeight}px`;
    ribbonCanvas.style.width = `${ribbonBitmap.width * displayedHeight / ribbonBitmap.height}px`;
    ribbonPlaceholder.hidden = true;
  }

  ribbonCanvas.addEventListener('click', (event) => {
    if (!ribbonBitmap || exportSession) return;
    const bounds = ribbonCanvas.getBoundingClientRect();
    const x = Math.round(Math.max(0, Math.min(ribbonBitmap.width,
      (event.clientX - bounds.left) * ribbonBitmap.width / bounds.width)));
    const margin = Math.max(12, ribbonBitmap.width * 0.005);
    if (x <= margin || x >= ribbonBitmap.width - margin || markers.some((marker) => Math.abs(marker - x) < margin)) {
      setStatus('Znacznik musi być oddalony od końców taśmy i pozostałych znaczników.');
      return;
    }
    markers.push(x);
    markers.sort((a, b) => a - b);
    resetSynchronization();
    drawRibbon();
    updateControls();
    setStatus(`Dodano znacznik · ${markers.length - 2} ${markers.length - 2 === 1 ? 'wewnętrzny punkt' : 'wewnętrzne punkty'}.`);
  });

  undoMarkerButton.addEventListener('click', () => {
    if (markers.length <= 2) return;
    markers.splice(markers.length - 2, 1);
    resetSynchronization();
    drawRibbon();
    updateControls();
    setStatus('Cofnięto ostatni znacznik.');
  });

  resetSyncButton.addEventListener('click', () => {
    resetSynchronization();
    updateControls();
    setStatus('Synchronizację wyzerowano. Znaczniki pozostały bez zmian.');
  });

  function resetSynchronization() {
    syncActive = false;
    syncComplete = false;
    syncPoints = [];
    nextSyncMarker = 1;
    if (!exportSession) video.pause();
    tapButton.disabled = true;
    updateSyncProgress();
    if (ribbonBitmap) drawComposition();
  }

  startSyncButton.addEventListener('click', async () => {
    if (!video.readyState || !ribbonBitmap) {
      setStatus('Wgraj wideo i zbuduj taśmę przed rozpoczęciem synchronizacji.');
      return;
    }
    if (!Number.isFinite(video.duration) || video.duration <= 0) {
      setStatus('Poczekaj, aż przeglądarka odczyta długość wideo.');
      return;
    }
    resetSynchronization();
    syncActive = true;
    syncPoints = [{ time: 0, x: 0 }];
    nextSyncMarker = 1;
    if (markers.length === 2) {
      syncPoints.push({ time: video.duration, x: markers[1] });
      syncComplete = true;
      syncActive = false;
    }
    updateSyncProgress();
    tapButton.disabled = !syncActive;
    updateControls();
    try {
      video.currentTime = 0;
      await video.play();
      setStatus(syncComplete ? 'Gotowe · taśma zsynchronizowana z długością wideo.' : 'Odtwarzanie · użyj Spacji lub TAP przy każdym znaczniku.');
      drawComposition();
      startAnimation();
    } catch (error) {
      syncActive = false;
      tapButton.disabled = true;
      updateControls();
      setStatus(error && error.message ? `Nie udało się uruchomić wideo: ${error.message}` : 'Nie udało się uruchomić wideo.');
    }
  });

  tapButton.addEventListener('click', tapNextMarker);

  function tapNextMarker() {
    if (!syncActive || !video.duration || video.paused || nextSyncMarker >= markers.length - 1) return;
    const time = Math.max(0, Math.min(video.duration, video.currentTime));
    const previous = syncPoints[syncPoints.length - 1];
    if (time <= previous.time + 0.01) {
      setStatus('Znaczniki muszą mieć rosnące czasy. Poczekaj chwilę i spróbuj ponownie.');
      return;
    }
    syncPoints.push({ time, x: markers[nextSyncMarker] });
    nextSyncMarker++;
    if (nextSyncMarker === markers.length - 1) {
      if (video.duration <= time + 0.01) {
        syncPoints.pop();
        nextSyncMarker--;
        setStatus('Ostatni znacznik musi wypaść przed końcem nagrania.');
        return;
      }
      syncPoints.push({ time: video.duration, x: markers[markers.length - 1] });
      syncComplete = true;
      syncActive = false;
      tapButton.disabled = true;
      setStatus('Synchronizacja gotowa · wszystkie znaczniki mają przypisany czas.');
    } else {
      setStatus(`Zapisano znacznik ${nextSyncMarker} · następny: ${nextSyncMarker + 1}.`);
    }
    updateSyncProgress();
    updateControls();
    drawComposition();
  }

  function updateSyncProgress() {
    const markerCount = Math.max(0, markers.length - 2);
    if (!markerCount) {
      syncProgress.textContent = syncComplete ? 'Synchronizacja gotowa' : 'Znaczniki: 0';
      return;
    }
    const completed = syncComplete ? markerCount : Math.max(0, Math.min(markerCount, nextSyncMarker - 1));
    syncProgress.textContent = `Zsynchronizowano: ${completed} / ${markerCount} znaczników`;
  }

  document.addEventListener('keydown', (event) => {
    if (event.code !== 'Space' || !syncActive || panel.hidden || event.repeat) return;
    event.preventDefault();
    tapNextMarker();
  });

  function updateControls() {
    const hasVideo = Boolean(video.src && video.readyState >= 1 && Number.isFinite(video.duration));
    const exporting = Boolean(exportSession);
    videoInput.disabled = exporting;
    scoreInput.disabled = exporting;
    document.querySelectorAll('.video-format').forEach((button) => { button.disabled = exporting; });
    undoCropButton.disabled = exporting || crops.length === 0;
    clearCropsButton.disabled = exporting || crops.length === 0;
    buildRibbonButton.disabled = exporting || crops.length === 0;
    undoMarkerButton.disabled = exporting || !ribbonBitmap || markers.length <= 2;
    resetSyncButton.disabled = exporting || !ribbonBitmap || (!syncPoints.length && !syncActive);
    startSyncButton.disabled = exporting || syncActive || !hasVideo || !ribbonBitmap;
    exportButton.disabled = !hasVideo || !ribbonBitmap || !syncComplete;
    if (!ribbonBitmap) syncProgress.textContent = 'Znaczniki: 0';
  }

  function resizeComposition() {
    const format = FORMAT[outputFormat];
    compositionCanvas.width = format.width;
    compositionCanvas.height = format.height;
    drawComposition();
  }

  function drawComposition() {
    if (!compositionCanvas.width) resizeComposition();
    const width = compositionCanvas.width;
    const height = compositionCanvas.height;
    const format = FORMAT[outputFormat];
    const videoHeight = Math.round(height * format.videoShare);
    const ribbonHeight = height - videoHeight;
    const context = compositionContext;
    context.fillStyle = '#080808';
    context.fillRect(0, 0, width, height);

    if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
      drawCover(context, video, 0, 0, width, videoHeight);
    } else {
      context.fillStyle = '#171716';
      context.fillRect(0, 0, width, videoHeight);
      context.fillStyle = '#858581';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.font = `${Math.round(width * .022)}px sans-serif`;
      context.fillText('Wgraj wideo, aby zobaczyć podgląd', width / 2, videoHeight / 2);
    }

    context.fillStyle = '#f4f2eb';
    context.fillRect(0, videoHeight, width, ribbonHeight);
    if (ribbonBitmap) {
      const inset = Math.max(12, Math.round(width * 0.018));
      const renderedHeight = ribbonHeight - inset * 2;
      const scale = renderedHeight / ribbonBitmap.height;
      const playhead = Math.round(width * 0.28);
      const currentX = getCurrentRibbonX();
      const ribbonX = playhead - currentX * scale;
      context.drawImage(ribbonBitmap, ribbonX, videoHeight + inset, ribbonBitmap.width * scale, renderedHeight);
      context.fillStyle = 'rgba(16,16,16,.12)';
      context.fillRect(0, videoHeight, Math.max(0, playhead), ribbonHeight);
      context.fillStyle = 'rgba(167,230,161,.88)';
      context.fillRect(playhead - 2, videoHeight, 4, ribbonHeight);
      context.fillStyle = 'rgba(16,16,16,.38)';
      context.fillRect(0, videoHeight, width, Math.max(1, Math.round(height * .003)));
    } else {
      context.fillStyle = '#777772';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.font = `${Math.round(width * .018)}px sans-serif`;
      context.fillText('Taśma nutowa pojawi się tutaj', width / 2, videoHeight + ribbonHeight / 2);
    }
  }

  function drawCover(context, image, x, y, width, height) {
    const scale = Math.max(width / image.videoWidth, height / image.videoHeight);
    const drawWidth = image.videoWidth * scale;
    const drawHeight = image.videoHeight * scale;
    context.save();
    context.beginPath();
    context.rect(x, y, width, height);
    context.clip();
    context.drawImage(image, x + (width - drawWidth) / 2, y + (height - drawHeight) / 2, drawWidth, drawHeight);
    context.restore();
  }

  function getCurrentRibbonX() {
    if (!ribbonBitmap) return 0;
    if (syncPoints.length < 2) {
      const firstTarget = syncActive ? markers[nextSyncMarker] : ribbonBitmap.width;
      if (video.duration > 0) return Math.max(0, Math.min(firstTarget || ribbonBitmap.width, video.currentTime / video.duration * (firstTarget || ribbonBitmap.width)));
      return 0;
    }
    const time = video.currentTime;
    if (time <= syncPoints[0].time) return syncPoints[0].x;
    for (let index = 1; index < syncPoints.length; index++) {
      const right = syncPoints[index];
      const left = syncPoints[index - 1];
      if (time <= right.time) {
        const fraction = (time - left.time) / (right.time - left.time);
        return left.x + (right.x - left.x) * fraction;
      }
    }
    const last = syncPoints[syncPoints.length - 1];
    if (syncActive && syncPoints.length > 1) {
      const previous = syncPoints[syncPoints.length - 2];
      const slope = (last.x - previous.x) / (last.time - previous.time);
      const nextX = markers[nextSyncMarker] || ribbonBitmap.width;
      return Math.max(last.x, Math.min(nextX, last.x + (time - last.time) * slope));
    }
    return last.x;
  }

  function startAnimation() {
    if (animationFrame || panel.hidden) return;
    const tick = () => {
      animationFrame = 0;
      drawComposition();
      if (!video.paused || exportSession) animationFrame = requestAnimationFrame(tick);
    };
    animationFrame = requestAnimationFrame(tick);
  }

  exportButton.addEventListener('click', () => {
    if (exportSession) cancelExport();
    else startExport();
  });

  async function startExport() {
    if (!video.src || video.readyState < 2) {
      setStatus('Najpierw wgraj wideo i poczekaj na jego wczytanie.');
      return;
    }
    if (!ribbonBitmap) {
      setStatus('Najpierw zbuduj taśmę nutową.');
      return;
    }
    if (!syncComplete || syncPoints.length < 2) {
      setStatus('Dokończ synchronizację taśmy przed eksportem.');
      return;
    }
    if (!window.MediaRecorder || typeof compositionCanvas.captureStream !== 'function') {
      setStatus('Ta przeglądarka nie obsługuje eksportu wideo przez MediaRecorder.');
      return;
    }

    let canvasStream = null;
    let recorder = null;
    const previousControls = video.controls;
    const previousMuted = video.muted;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error('Ta przeglądarka nie obsługuje Web Audio API.');
      if (!audioContext) audioContext = new AudioContextClass();
      if (!mediaElementSource) mediaElementSource = audioContext.createMediaElementSource(video);
      if (!audioStreamDestination) audioStreamDestination = audioContext.createMediaStreamDestination();
      if (!audioOutputConnected) {
        mediaElementSource.connect(audioContext.destination);
        audioOutputConnected = true;
      }
      if (!audioCaptureConnected) {
        mediaElementSource.connect(audioStreamDestination);
        audioCaptureConnected = true;
      }
      await audioContext.resume();
      canvasStream = compositionCanvas.captureStream(30);
      const videoTracks = canvasStream.getVideoTracks();
      const audioTracks = audioStreamDestination.stream.getAudioTracks();
      if (!videoTracks.length) throw new Error('Nie udało się przechwycić obrazu z canvasa.');
      if (!audioTracks.length) throw new Error('Nie udało się przechwycić ścieżki audio z wideo.');
      const combinedStream = new MediaStream([...videoTracks, ...audioTracks]);
      const options = recorderOptions();
      recorder = options ? new MediaRecorder(combinedStream, options) : new MediaRecorder(combinedStream);
      const session = {
        recorder,
        canvasStream,
        chunks: [],
        cancelled: false,
        failure: null,
        previousControls,
        previousMuted,
      };
      exportSession = session;
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data && event.data.size) session.chunks.push(event.data);
      });
      recorder.addEventListener('error', (event) => {
        session.failure = event.error && event.error.message ? `Błąd eksportu: ${event.error.message}` : 'Wystąpił błąd podczas eksportowania.';
        video.pause();
        if (recorder.state !== 'inactive') recorder.stop();
      });
      recorder.addEventListener('stop', () => finishExport(session));

      video.controls = false;
      video.muted = false;
      video.pause();
      await seekVideoToStart();
      drawComposition();
      exportProgress.hidden = false;
      exportProgress.value = 0;
      exportButton.textContent = 'ZATRZYMAJ EKSPORT';
      exportProgressLabel.textContent = 'Eksportowanie…';
      updateControls();
      await video.play();
      recorder.start(1000);
      setStatus('Eksport w toku · wideo jest nagrywane w czasie rzeczywistym.');
      startAnimation();
    } catch (error) {
      if (recorder && recorder.state !== 'inactive') {
        if (exportSession) {
          exportSession.cancelled = true;
          exportSession.failure = error && error.message ? `Nie udało się rozpocząć eksportu: ${error.message}` : 'Nie udało się rozpocząć eksportu.';
        }
        recorder.stop();
      } else {
        video.pause();
        if (canvasStream) canvasStream.getTracks().forEach((track) => track.stop());
        video.controls = previousControls;
        video.muted = previousMuted;
        exportSession = null;
        exportProgress.hidden = true;
        exportButton.textContent = 'EKSPORTUJ WIDEO (.WEBM)';
        updateControls();
      }
      setStatus(error && error.message ? `Nie udało się rozpocząć eksportu: ${error.message}` : 'Nie udało się rozpocząć eksportu.');
    }
  }

  function recorderOptions() {
    if (!MediaRecorder.isTypeSupported) return null;
    const preferred = 'video/webm;codecs=vp9,opus';
    if (MediaRecorder.isTypeSupported(preferred)) return { mimeType: preferred };
    const fallback = 'video/webm';
    if (MediaRecorder.isTypeSupported(fallback)) return { mimeType: fallback };
    throw new Error('Ta przeglądarka nie obsługuje kodowania do pliku WebM.');
  }

  async function seekVideoToStart() {
    if (video.currentTime <= 0.02) {
      video.currentTime = 0;
      return;
    }
    await new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        video.removeEventListener('seeked', handleSeeked);
        reject(new Error('Przewinięcie wideo do początku nie powiodło się.'));
      }, 5000);
      const handleSeeked = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      video.addEventListener('seeked', handleSeeked, { once: true });
      video.currentTime = 0;
    });
  }

  function cancelExport() {
    if (!exportSession) return;
    exportSession.cancelled = true;
    video.pause();
    if (exportSession.recorder.state !== 'inactive') exportSession.recorder.stop();
  }

  function finishExport(session) {
    session.canvasStream.getTracks().forEach((track) => track.stop());
    video.controls = session.previousControls;
    video.muted = session.previousMuted;
    exportSession = null;
    exportButton.textContent = 'EKSPORTUJ WIDEO (.WEBM)';
    exportProgress.hidden = true;
    updateControls();
    if (session.failure) {
      setStatus(session.failure);
      exportProgressLabel.textContent = 'Eksport zakończony błędem';
      return;
    }
    if (session.cancelled) {
      setStatus('Eksport zatrzymany. Nie zapisano niekompletnego pliku.');
      exportProgressLabel.textContent = 'Eksport zatrzymany';
      return;
    }
    const blob = new Blob(session.chunks, { type: session.recorder.mimeType || 'video/webm' });
    if (!blob.size) {
      setStatus('Eksport nie zawiera danych wideo. Spróbuj ponownie.');
      return;
    }
    const downloadUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = 'sharpear-score-video.webm';
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 60000);
    exportProgressLabel.textContent = `Gotowe · ${(blob.size / (1024 * 1024)).toFixed(1)} MB`;
    setStatus('Eksport zakończony · pobieranie sharpear-score-video.webm.');
  }

  function updateExportProgress() {
    if (!exportSession) return;
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const fraction = duration ? Math.min(1, video.currentTime / duration) : 0;
    exportProgress.value = fraction;
    exportProgressLabel.textContent = `${formatTime(video.currentTime)} / ${formatTime(duration)}`;
    drawComposition();
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const minutes = Math.floor(seconds / 60);
    const remainder = Math.floor(seconds % 60).toString().padStart(2, '0');
    return `${minutes}:${remainder}`;
  }

  function setStatus(message) {
    status.textContent = message;
  }

  window.addEventListener('resize', () => {
    if (!panel.hidden) {
      drawComposition();
      startAnimation();
    }
  });

  resizeComposition();
  updateControls();
})();
