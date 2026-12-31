(() => {
  const MIN_ZOOM = 1;
  const MAX_ZOOM = 4;
  const ZOOM_STEP = 0.25;
  const MOBILE_EXIT_HOLD_MS = 5000;
  const MOBILE_MEDIA_QUERY = window.matchMedia("(max-width: 768px), (pointer: coarse)");

  const imageInput = document.getElementById("image-input");
  const selectBtn = document.getElementById("select-btn");

  const viewerHeader = document.getElementById("viewer-header");
  const viewerName = document.getElementById("viewer-name");
  const viewerDimensions = document.getElementById("viewer-dimensions");
  const viewerPosition = document.getElementById("viewer-position");
  const viewerStage = document.getElementById("viewer-stage");
  const viewerEmpty = document.getElementById("viewer-empty");
  const viewerImage = document.getElementById("viewer-image");
  const viewerToolbar = document.getElementById("viewer-toolbar");

  const zoomOutBtn = document.getElementById("zoom-out-btn");
  const zoomInBtn = document.getElementById("zoom-in-btn");
  const zoomResetBtn = document.getElementById("zoom-reset-btn");
  const zoomLevel = document.getElementById("zoom-level");
  const panHint = document.getElementById("pan-hint");
  const fullscreenLockBtn = document.getElementById("fullscreen-lock-btn");
  const lockOverlay = document.getElementById("lock-overlay");
  const exitFullscreenBtn = document.getElementById("exit-fullscreen-btn");
  const exitHoldProgress = document.getElementById("exit-hold-progress");
  const exitFullscreenLabel = document.getElementById("exit-fullscreen-label");

  const editorPanel = document.getElementById("editor-panel");
  const grayscaleBtn = document.getElementById("grayscale-btn");
  const rotateBtn = document.getElementById("rotate-btn");
  const rotationBadge = document.getElementById("rotation-badge");
  const resetEffectsBtn = document.getElementById("reset-effects-btn");
  const brightnessSlider = document.getElementById("brightness-slider");
  const brightnessValue = document.getElementById("brightness-value");
  const contrastSlider = document.getElementById("contrast-slider");
  const contrastValue = document.getElementById("contrast-value");
  const downloadBtn = document.getElementById("download-btn");

  const galleryCount = document.getElementById("gallery-count");
  const galleryEmpty = document.getElementById("gallery-empty");
  const galleryGrid = document.getElementById("gallery-grid");

  /** @type {Array<{ id: number, name: string, type: string, url: string }>} */
  const images = [];
  let nextId = 1;
  let activeId = null;

  let zoom = MIN_ZOOM;
  let panX = 0;
  let panY = 0;
  let isDragging = false;
  let activePointerId = null;
  let dragStartX = 0;
  let dragStartY = 0;
  let panStartX = 0;
  let panStartY = 0;

  let isGrayscale = false;
  let brightness = 100;
  let contrast = 100;
  let rotation = 0;

  let isFullscreenLocked = false;
  let usedNativeFullscreen = false;
  let savedScrollY = 0;
  let lockedTransform = "";
  let lockedWidth = 0;
  let lockedHeight = 0;
  let holdRafId = null;
  let holdStartTime = 0;
  let holdPointerId = null;

  const BLOCKED_EVENTS = [
    "touchstart",
    "touchmove",
    "touchend",
    "pointerdown",
    "pointermove",
    "pointerup",
    "pointercancel",
    "wheel",
    "dblclick",
    "contextmenu",
    "dragstart",
    "selectstart",
    "gesturestart",
    "gesturechange",
    "gestureend",
  ];

  function formatCount(total) {
    return total === 1 ? "1 imagem" : `${total} imagens`;
  }

  function getFilterString() {
    const filters = [];
    if (isGrayscale) filters.push("grayscale(100%)");
    if (brightness !== 100) filters.push(`brightness(${brightness}%)`);
    if (contrast !== 100) filters.push(`contrast(${contrast}%)`);
    return filters.length > 0 ? filters.join(" ") : "none";
  }

  function hasEffects() {
    return isGrayscale || brightness !== 100 || contrast !== 100 || rotation !== 0;
  }

  function getBaseFitScale() {
    if (rotation % 180 === 0) return 1;

    const imgW = viewerImage.offsetWidth;
    const imgH = viewerImage.offsetHeight;
    if (!imgW || !imgH) return 1;

    const styles = getComputedStyle(viewerStage);
    const padX = parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight);
    const padY = parseFloat(styles.paddingTop) + parseFloat(styles.paddingBottom);
    const availW = Math.max(1, viewerStage.clientWidth - padX);
    const availH = Math.max(1, viewerStage.clientHeight - padY);

    return Math.min(availW / imgH, availH / imgW, 1);
  }

  function getEffectiveTransformString() {
    const effectiveScale = getBaseFitScale() * zoom;
    return `translate3d(${panX}px, ${panY}px, 0) scale(${effectiveScale}) rotate(${rotation}deg)`;
  }

  function clampPan(nextX, nextY) {
    if (zoom <= MIN_ZOOM) {
      return { x: 0, y: 0 };
    }

    const stageRect = viewerStage.getBoundingClientRect();
    const effectiveScale = getBaseFitScale() * zoom;
    const isQuarterTurn = rotation % 180 !== 0;
    const visualWidth = (isQuarterTurn ? viewerImage.offsetHeight : viewerImage.offsetWidth) * effectiveScale;
    const visualHeight = (isQuarterTurn ? viewerImage.offsetWidth : viewerImage.offsetHeight) * effectiveScale;

    const maxX = Math.max(0, (visualWidth - stageRect.width) / 2);
    const maxY = Math.max(0, (visualHeight - stageRect.height) / 2);

    return {
      x: Math.min(maxX, Math.max(-maxX, nextX)),
      y: Math.min(maxY, Math.max(-maxY, nextY)),
    };
  }

  function stopDragging() {
    if (!isDragging) return;
    isDragging = false;
    viewerStage.classList.remove("is-dragging");
    if (activePointerId !== null && viewerStage.hasPointerCapture(activePointerId)) {
      viewerStage.releasePointerCapture(activePointerId);
    }
    activePointerId = null;
  }

  function getFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function isExitButtonEvent(event) {
    return event.target instanceof Node && exitFullscreenBtn.contains(event.target);
  }

  function blockInteraction(event) {
    if (!isFullscreenLocked || isExitButtonEvent(event)) return;
    event.preventDefault();
    event.stopPropagation();
  }

  function toggleBlockedListeners(enable) {
    const method = enable ? "addEventListener" : "removeEventListener";
    BLOCKED_EVENTS.forEach((eventName) => {
      document[method](eventName, blockInteraction, {
        capture: true,
        passive: false,
      });
    });
  }

  function isMobileHoldMode() {
    return MOBILE_MEDIA_QUERY.matches;
  }

  function updateExitButtonIdleLabel() {
    if (isMobileHoldMode()) {
      exitFullscreenLabel.textContent = "Segure 5s para sair";
      exitFullscreenBtn.setAttribute(
        "aria-label",
        "Pressione e segure por 5 segundos para sair da tela cheia"
      );
    } else {
      exitFullscreenLabel.textContent = "Sair da tela cheia";
      exitFullscreenBtn.setAttribute("aria-label", "Sair da tela cheia");
    }
  }

  function cancelExitHold() {
    if (holdRafId !== null) {
      cancelAnimationFrame(holdRafId);
      holdRafId = null;
    }
    if (holdPointerId !== null && exitFullscreenBtn.hasPointerCapture(holdPointerId)) {
      exitFullscreenBtn.releasePointerCapture(holdPointerId);
    }
    holdPointerId = null;
    holdStartTime = 0;
    exitHoldProgress.style.width = "0%";
    exitFullscreenBtn.classList.remove("is-holding");
    updateExitButtonIdleLabel();
  }

  function stepExitHold(now) {
    if (!isFullscreenLocked || holdPointerId === null) {
      cancelExitHold();
      return;
    }

    const elapsed = now - holdStartTime;
    const progress = Math.min(1, elapsed / MOBILE_EXIT_HOLD_MS);
    const remainingSeconds = Math.max(1, Math.ceil((MOBILE_EXIT_HOLD_MS - elapsed) / 1000));

    exitHoldProgress.style.width = `${progress * 100}%`;
    exitFullscreenLabel.textContent = `Segure… ${remainingSeconds}s`;

    if (elapsed >= MOBILE_EXIT_HOLD_MS) {
      if (typeof navigator.vibrate === "function") {
        navigator.vibrate(50);
      }
      cancelExitHold();
      exitFullscreenLock();
      return;
    }

    holdRafId = requestAnimationFrame(stepExitHold);
  }

  function startExitHold(event) {
    if (!isFullscreenLocked || !isMobileHoldMode()) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;

    cancelExitHold();
    holdPointerId = event.pointerId;
    holdStartTime = performance.now();
    exitFullscreenBtn.classList.add("is-holding");
    exitFullscreenBtn.setPointerCapture(event.pointerId);
    holdRafId = requestAnimationFrame(stepExitHold);
  }

  function enterFullscreenLock() {
    if (isFullscreenLocked || activeId === null || !viewerImage.naturalWidth) return;

    stopDragging();

    savedScrollY = window.scrollY;
    lockedWidth = viewerImage.offsetWidth;
    lockedHeight = viewerImage.offsetHeight;
    lockedTransform = getEffectiveTransformString();

    isFullscreenLocked = true;
    usedNativeFullscreen = false;

    viewerImage.style.width = `${lockedWidth}px`;
    viewerImage.style.height = `${lockedHeight}px`;
    viewerImage.style.transform = lockedTransform;
    viewerImage.style.filter = getFilterString();

    document.body.classList.add("is-fullscreen-locked");
    lockOverlay.hidden = false;
    updateExitButtonIdleLabel();
    exitFullscreenBtn.hidden = false;
    toggleBlockedListeners(true);

    const requestFs = viewerStage.requestFullscreen || viewerStage.webkitRequestFullscreen;
    if (typeof requestFs === "function") {
      try {
        const result = requestFs.call(viewerStage);
        if (result && typeof result.then === "function") {
          result
            .then(() => {
              if (isFullscreenLocked && getFullscreenElement()) {
                usedNativeFullscreen = true;
              }
            })
            .catch(() => {
              usedNativeFullscreen = false;
            });
        } else if (getFullscreenElement()) {
          usedNativeFullscreen = true;
        }
      } catch {
        usedNativeFullscreen = false;
      }
    }
  }

  function exitFullscreenLock(options = {}) {
    if (!isFullscreenLocked) return;

    const fromFullscreenEvent = Boolean(options.fromFullscreenEvent);
    cancelExitHold();
    isFullscreenLocked = false;
    usedNativeFullscreen = false;

    toggleBlockedListeners(false);
    lockOverlay.hidden = true;
    exitFullscreenBtn.hidden = true;
    document.body.classList.remove("is-fullscreen-locked");

    viewerImage.style.width = "";
    viewerImage.style.height = "";
    viewerImage.style.transform = lockedTransform;
    viewerImage.style.filter = getFilterString();

    if (!fromFullscreenEvent && getFullscreenElement()) {
      const exitFs = document.exitFullscreen || document.webkitExitFullscreen;
      if (typeof exitFs === "function") {
        try {
          const result = exitFs.call(document);
          if (result && typeof result.catch === "function") {
            result.catch(() => {});
          }
        } catch {
          // Já saiu ou não suportado
        }
      }
    }

    window.scrollTo(0, savedScrollY);
    applyTransform();
  }

  function handleFullscreenChange() {
    if (!isFullscreenLocked) return;
    if (getFullscreenElement()) {
      usedNativeFullscreen = true;
    } else if (usedNativeFullscreen) {
      exitFullscreenLock({ fromFullscreenEvent: true });
    }
  }

  function applyTransform() {
    if (isFullscreenLocked) return;

    const clamped = clampPan(panX, panY);
    panX = clamped.x;
    panY = clamped.y;

    const isZoomed = zoom > MIN_ZOOM;
    if (!isZoomed) {
      stopDragging();
    }

    viewerImage.style.transform = getEffectiveTransformString();
    viewerStage.classList.toggle("is-zoomed", isZoomed);

    zoomLevel.textContent = `${Math.round(zoom * 100)}%`;
    zoomOutBtn.disabled = zoom <= MIN_ZOOM;
    zoomInBtn.disabled = zoom >= MAX_ZOOM;
    zoomResetBtn.disabled = zoom === MIN_ZOOM && panX === 0 && panY === 0;
    panHint.hidden = !isZoomed;
  }

  function applyEffects() {
    viewerImage.style.filter = getFilterString();

    grayscaleBtn.classList.toggle("is-active", isGrayscale);
    grayscaleBtn.setAttribute("aria-pressed", String(isGrayscale));

    brightnessSlider.value = String(brightness);
    brightnessValue.textContent = `${brightness}%`;

    contrastSlider.value = String(contrast);
    contrastValue.textContent = `${contrast}%`;

    rotationBadge.textContent = `${rotation}°`;
    rotationBadge.hidden = rotation === 0;

    resetEffectsBtn.disabled = !hasEffects();
    applyTransform();
  }

  function resetEffects() {
    isGrayscale = false;
    brightness = 100;
    contrast = 100;
    rotation = 0;
    applyEffects();
  }

  function getOutputInfo(item) {
    if (item.type === "image/jpeg") {
      return { mime: "image/jpeg", ext: "jpg", quality: 0.92 };
    }
    if (item.type === "image/webp") {
      return { mime: "image/webp", ext: "webp", quality: 0.92 };
    }
    return { mime: "image/png", ext: "png" };
  }

  function buildEditedFilename(originalName, ext) {
    const dotIndex = originalName.lastIndexOf(".");
    const baseName = dotIndex > 0 ? originalName.slice(0, dotIndex) : originalName;
    return `${baseName}-editada.${ext}`;
  }

  function downloadEditedImage() {
    if (activeId === null) return;
    const item = images.find((entry) => entry.id === activeId);
    if (!item || !viewerImage.naturalWidth || !viewerImage.naturalHeight) return;

    const naturalW = viewerImage.naturalWidth;
    const naturalH = viewerImage.naturalHeight;
    const isQuarterTurn = rotation % 180 !== 0;

    const canvas = document.createElement("canvas");
    canvas.width = isQuarterTurn ? naturalH : naturalW;
    canvas.height = isQuarterTurn ? naturalW : naturalH;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    downloadBtn.disabled = true;

    ctx.filter = getFilterString();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(viewerImage, -naturalW / 2, -naturalH / 2, naturalW, naturalH);

    const output = getOutputInfo(item);
    const filename = buildEditedFilename(item.name, output.ext);

    canvas.toBlob(
      (blob) => {
        downloadBtn.disabled = false;
        if (!blob) return;

        const downloadUrl = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = downloadUrl;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();

        setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      },
      output.mime,
      output.quality
    );
  }

  function setZoom(nextZoom) {
    const clampedZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(nextZoom * 100) / 100));
    if (clampedZoom === zoom) return;

    zoom = clampedZoom;
    if (zoom === MIN_ZOOM) {
      panX = 0;
      panY = 0;
    }
    applyTransform();
  }

  function resetZoom() {
    stopDragging();
    zoom = MIN_ZOOM;
    panX = 0;
    panY = 0;
    applyTransform();
  }

  function updateGalleryState() {
    const hasImages = images.length > 0;
    galleryCount.textContent = formatCount(images.length);
    galleryEmpty.hidden = hasImages;
    galleryGrid.hidden = !hasImages;
  }

  function updateActiveThumbnail() {
    const buttons = galleryGrid.querySelectorAll(".gallery-button");
    buttons.forEach((button) => {
      const isSelected = Number(button.dataset.id) === activeId;
      button.classList.toggle("is-active", isSelected);
      button.setAttribute("aria-pressed", String(isSelected));
    });
  }

  function showImage(id) {
    const index = images.findIndex((item) => item.id === id);
    if (index === -1) return;

    const item = images[index];
    activeId = item.id;

    viewerEmpty.hidden = true;
    viewerHeader.hidden = false;
    viewerImage.hidden = false;
    viewerToolbar.hidden = false;
    editorPanel.hidden = false;

    resetZoom();
    resetEffects();

    viewerName.textContent = item.name;
    viewerName.title = item.name;
    viewerPosition.textContent = `${index + 1} / ${images.length}`;
    viewerDimensions.hidden = true;

    viewerImage.alt = item.name;
    viewerImage.src = item.url;

    updateActiveThumbnail();
  }

  function createThumbnailCard(item) {
    const listItem = document.createElement("li");
    listItem.className = "gallery-item";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "gallery-button";
    button.dataset.id = String(item.id);
    button.setAttribute("aria-pressed", "false");
    button.setAttribute("aria-label", `Visualizar ${item.name}`);

    const thumbWrap = document.createElement("div");
    thumbWrap.className = "gallery-thumb-wrap";

    const thumb = document.createElement("img");
    thumb.className = "gallery-thumb";
    thumb.src = item.url;
    thumb.alt = item.name;
    thumb.loading = "lazy";

    const caption = document.createElement("span");
    caption.className = "gallery-caption";
    caption.textContent = item.name;
    caption.title = item.name;

    thumbWrap.appendChild(thumb);
    button.append(thumbWrap, caption);
    button.addEventListener("click", () => showImage(item.id));

    listItem.appendChild(button);
    return listItem;
  }

  function handleFilesSelected(fileList) {
    const validFiles = Array.from(fileList).filter((file) =>
      file.type.startsWith("image/")
    );

    if (validFiles.length === 0) return;

    const firstNewId = nextId;
    const fragment = document.createDocumentFragment();

    validFiles.forEach((file) => {
      const item = {
        id: nextId++,
        name: file.name,
        type: file.type,
        url: URL.createObjectURL(file),
      };
      images.push(item);
      fragment.appendChild(createThumbnailCard(item));
    });

    galleryGrid.appendChild(fragment);
    updateGalleryState();

    // Abre automaticamente a primeira imagem nova se nenhuma estiver em destaque,
    // ou atualiza o contador de posição se já houver uma selecionada.
    if (activeId === null) {
      showImage(firstNewId);
    } else {
      const currentIndex = images.findIndex((item) => item.id === activeId);
      if (currentIndex !== -1) {
        viewerPosition.textContent = `${currentIndex + 1} / ${images.length}`;
      }
    }
  }

  viewerImage.addEventListener("load", () => {
    if (viewerImage.naturalWidth && viewerImage.naturalHeight) {
      viewerDimensions.textContent = `${viewerImage.naturalWidth} × ${viewerImage.naturalHeight}`;
      viewerDimensions.hidden = false;
    }
    applyTransform();
  });

  zoomInBtn.addEventListener("click", () => {
    setZoom(zoom + ZOOM_STEP);
  });

  zoomOutBtn.addEventListener("click", () => {
    setZoom(zoom - ZOOM_STEP);
  });

  zoomResetBtn.addEventListener("click", () => {
    resetZoom();
  });

  grayscaleBtn.addEventListener("click", () => {
    isGrayscale = !isGrayscale;
    applyEffects();
  });

  rotateBtn.addEventListener("click", () => {
    rotation = (rotation + 90) % 360;
    applyEffects();
  });

  brightnessSlider.addEventListener("input", (event) => {
    brightness = Number(event.target.value);
    applyEffects();
  });

  contrastSlider.addEventListener("input", (event) => {
    contrast = Number(event.target.value);
    applyEffects();
  });

  resetEffectsBtn.addEventListener("click", () => {
    resetEffects();
  });

  downloadBtn.addEventListener("click", () => {
    downloadEditedImage();
  });

  fullscreenLockBtn.addEventListener("click", () => {
    enterFullscreenLock();
  });

  exitFullscreenBtn.addEventListener("pointerdown", startExitHold);

  exitFullscreenBtn.addEventListener("pointerup", (event) => {
    if (event.pointerId === holdPointerId) {
      cancelExitHold();
    }
  });

  exitFullscreenBtn.addEventListener("pointercancel", (event) => {
    if (event.pointerId === holdPointerId) {
      cancelExitHold();
    }
  });

  exitFullscreenBtn.addEventListener("lostpointercapture", () => {
    if (holdPointerId !== null) {
      cancelExitHold();
    }
  });

  exitFullscreenBtn.addEventListener("contextmenu", (event) => {
    if (isMobileHoldMode()) {
      event.preventDefault();
    }
  });

  exitFullscreenBtn.addEventListener("click", (event) => {
    if (isMobileHoldMode()) {
      event.preventDefault();
      return;
    }
    exitFullscreenLock();
  });

  MOBILE_MEDIA_QUERY.addEventListener("change", () => {
    if (isFullscreenLocked) {
      cancelExitHold();
    }
  });

  document.addEventListener("fullscreenchange", handleFullscreenChange);
  document.addEventListener("webkitfullscreenchange", handleFullscreenChange);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isFullscreenLocked) {
      exitFullscreenLock();
    }
  });

  viewerStage.addEventListener("pointerdown", (event) => {
    if (isFullscreenLocked || activeId === null || zoom <= MIN_ZOOM) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;

    isDragging = true;
    activePointerId = event.pointerId;
    dragStartX = event.clientX;
    dragStartY = event.clientY;
    panStartX = panX;
    panStartY = panY;

    viewerStage.classList.add("is-dragging");
    viewerStage.setPointerCapture(event.pointerId);
  });

  viewerStage.addEventListener("pointermove", (event) => {
    if (!isDragging || event.pointerId !== activePointerId) return;

    const deltaX = event.clientX - dragStartX;
    const deltaY = event.clientY - dragStartY;
    const clamped = clampPan(panStartX + deltaX, panStartY + deltaY);

    panX = clamped.x;
    panY = clamped.y;
    viewerImage.style.transform = getEffectiveTransformString();
  });

  viewerStage.addEventListener("pointerup", (event) => {
    if (event.pointerId === activePointerId) {
      stopDragging();
    }
  });

  viewerStage.addEventListener("pointercancel", (event) => {
    if (event.pointerId === activePointerId) {
      stopDragging();
    }
  });

  window.addEventListener("resize", () => {
    if (!isFullscreenLocked && activeId !== null) {
      applyTransform();
    }
  });

  selectBtn.addEventListener("click", () => {
    imageInput.click();
  });

  imageInput.addEventListener("change", (event) => {
    const input = event.target;
    if (input.files && input.files.length > 0) {
      handleFilesSelected(input.files);
    }
    input.value = "";
  });

  window.addEventListener("beforeunload", () => {
    images.forEach((item) => URL.revokeObjectURL(item.url));
  });

  if (
    "serviceWorker" in navigator &&
    (window.location.protocol === "https:" || window.location.protocol === "http:")
  ) {
    window.addEventListener("load", () => {
      navigator.serviceWorker
        .register("./service-worker.js", { scope: "./" })
        .catch(() => {
          // Ignora erro caso o registro não esteja disponível no contexto atual
        });
    });
  }
})();
