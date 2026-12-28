import {
  apiUrl,
  canvasById,
  imgById,
  inputById,
  showError,
  showToast,
  state,
  toErrorMessage,
} from "./state.js";
import { applyAvatar } from "./personas.js";
import { editFetch } from "./changes.js";
import { editScope, editorSignal, finishEdit } from "./panels.js";
import type { CropperState } from "./types.js";

export function initAvatarCropper() {
  const cropper: CropperState = {
    img: null,
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
    rotation: 0, // 0, 90, 180, 270
    flipX: false,
    dragging: false,
    startX: 0,
    startY: 0,
    cropBoxSize: 220,
    stageSize: 280,
  };

  function resetCropTransform() {
    cropper.zoom = 1;
    cropper.offsetX = 0;
    cropper.offsetY = 0;
    cropper.rotation = 0;
    cropper.flipX = false;
    const range = inputById("crop-zoom-range");
    const val = document.getElementById("crop-zoom-val");
    if (range) range.value = "100";
    if (val) val.textContent = "100%";
  }

  function clampCropOffsets() {
    const img = cropper.img;
    if (!img) return;
    const isRotated90 = cropper.rotation % 180 !== 0;
    const iw = isRotated90 ? img.height : img.width;
    const ih = isRotated90 ? img.width : img.height;
    const baseScale = Math.max(cropper.cropBoxSize / iw, cropper.cropBoxSize / ih) * cropper.zoom;
    const maxOffsetX = Math.max(0, (iw * baseScale - cropper.cropBoxSize) / 2);
    const maxOffsetY = Math.max(0, (ih * baseScale - cropper.cropBoxSize) / 2);
    cropper.offsetX = Math.max(-maxOffsetX, Math.min(maxOffsetX, cropper.offsetX));
    cropper.offsetY = Math.max(-maxOffsetY, Math.min(maxOffsetY, cropper.offsetY));
  }

  function drawCroppedToContext(
    ctx: CanvasRenderingContext2D | null,
    logicalSize: number,
    includeOverlay: boolean,
    dpr = 1,
  ): void {
    const img = cropper.img;
    if (!img || !ctx) return;
    clampCropOffsets();

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, logicalSize, logicalSize);
    ctx.fillStyle = "#09090b";
    ctx.fillRect(0, 0, logicalSize, logicalSize);

    const isRotated90 = cropper.rotation % 180 !== 0;
    const iw = isRotated90 ? img.height : img.width;
    const ih = isRotated90 ? img.width : img.height;

    // Base scale in 220x220 crop-box coordinate space
    const baseScale = Math.max(cropper.cropBoxSize / iw, cropper.cropBoxSize / ih) * cropper.zoom;
    // Conversion factor from 220px crop-box space to target logicalSize space
    const unitScale = includeOverlay ? 1 : logicalSize / cropper.cropBoxSize;
    const drawScale = baseScale * unitScale;

    ctx.save();
    ctx.translate(
      logicalSize / 2 + cropper.offsetX * unitScale,
      logicalSize / 2 + cropper.offsetY * unitScale
    );
    ctx.rotate((cropper.rotation * Math.PI) / 180);
    ctx.scale(cropper.flipX ? -drawScale : drawScale, drawScale);
    ctx.drawImage(img, -img.width / 2, -img.height / 2);
    ctx.restore();

    if (includeOverlay) {
      const pad = (cropper.stageSize - cropper.cropBoxSize) / 2;
      const box = cropper.cropBoxSize;

      // Dim outside crop box
      ctx.fillStyle = "rgba(0, 0, 0, 0.58)";
      ctx.fillRect(0, 0, logicalSize, pad);
      ctx.fillRect(0, pad + box, logicalSize, pad);
      ctx.fillRect(0, pad, pad, box);
      ctx.fillRect(pad + box, pad, pad, box);

      // Rule of thirds subtle grid
      ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad + box / 3, pad);
      ctx.lineTo(pad + box / 3, pad + box);
      ctx.moveTo(pad + (box * 2) / 3, pad);
      ctx.lineTo(pad + (box * 2) / 3, pad + box);
      ctx.moveTo(pad, pad + box / 3);
      ctx.lineTo(pad + box, pad + box / 3);
      ctx.moveTo(pad, pad + (box * 2) / 3);
      ctx.lineTo(pad + box, pad + (box * 2) / 3);
      ctx.stroke();

      // Crop box border
      ctx.strokeStyle = "#f4f4f5";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(pad + 0.5, pad + 0.5, box - 1, box - 1);
    }
    ctx.restore();
  }

  function ensureHiDpiCanvas(canvas: HTMLCanvasElement, logicalSize: number): number {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetPx = Math.round(logicalSize * dpr);
    if (canvas.width !== targetPx || canvas.height !== targetPx) {
      canvas.width = targetPx;
      canvas.height = targetPx;
    }
    return dpr;
  }

  function renderCropper(): void {
    const stageCanvas = canvasById("avatar-crop-canvas");
    const previewCanvas = canvasById("avatar-preview-canvas");
    if (stageCanvas) {
      const dpr = ensureHiDpiCanvas(stageCanvas, cropper.stageSize);
      drawCroppedToContext(stageCanvas.getContext("2d"), cropper.stageSize, true, dpr);
    }
    if (previewCanvas) {
      const dpr = ensureHiDpiCanvas(previewCanvas, 96);
      drawCroppedToContext(previewCanvas.getContext("2d"), 96, false, dpr);
    }
  }

  function openAvatarCropperWithSrc(src: string): void {
    const signal = editorSignal();
    if (!signal) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (signal.aborted) return;
      signal.addEventListener("abort", closeAvatarCropper, { once: true });
      cropper.img = img;
      resetCropTransform();
      const modal = document.getElementById("avatar-crop-modal");
      if (modal) modal.style.display = "flex";
      renderCropper();
    };
    img.onerror = () => {
      if (!signal.aborted) showError("无法读取所选图片");
    };
    img.src = src;
  }

  function closeAvatarCropper() {
    const modal = document.getElementById("avatar-crop-modal");
    if (!modal || modal.style.display === "none") return false;
    modal.style.display = "none";
    cropper.img = null;
    const fileInput = inputById("avatar-input");
    if (fileInput) fileInput.value = "";
    return true;
  }

  document.getElementById("btn-change-avatar")?.addEventListener("click", () => {
    document.getElementById("avatar-input")?.click();
  });

  document.getElementById("avatar-preview-trigger")?.addEventListener("click", () => {
    document.getElementById("avatar-input")?.click();
  });

  document.getElementById("btn-recrop-avatar")?.addEventListener("click", () => {
    const preview = imgById("identity-avatar-preview");
    if (preview && preview.src) {
      openAvatarCropperWithSrc(preview.src);
    } else {
      document.getElementById("avatar-input")?.click();
    }
  });

  document.getElementById("btn-crop-reselect")?.addEventListener("click", () => {
    document.getElementById("avatar-input")?.click();
  });

  inputById("avatar-input")?.addEventListener("change", (e) => {
    const target = e.target as HTMLInputElement | null;
    const file = target?.files?.[0];
    const signal = editorSignal();
    if (!file || !signal) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (!signal.aborted && typeof reader.result === "string") {
        openAvatarCropperWithSrc(reader.result);
      }
    };
    reader.readAsDataURL(file);
  });

  const stageCanvas = document.getElementById("avatar-crop-canvas");
  stageCanvas?.addEventListener("pointerdown", (e) => {
    cropper.dragging = true;
    cropper.startX = e.clientX - cropper.offsetX;
    cropper.startY = e.clientY - cropper.offsetY;
    stageCanvas.setPointerCapture(e.pointerId);
  });

  stageCanvas?.addEventListener("pointermove", (e) => {
    if (!cropper.dragging) return;
    cropper.offsetX = e.clientX - cropper.startX;
    cropper.offsetY = e.clientY - cropper.startY;
    renderCropper();
  });

  stageCanvas?.addEventListener("pointerup", () => {
    cropper.dragging = false;
  });

  stageCanvas?.addEventListener("wheel", (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 12 : -12;
    const range = inputById("crop-zoom-range");
    const nextPct = Math.max(100, Math.min(400, Math.round(cropper.zoom * 100 + delta)));
    cropper.zoom = nextPct / 100;
    if (range) range.value = String(nextPct);
    const val = document.getElementById("crop-zoom-val");
    if (val) val.textContent = `${nextPct}%`;
    renderCropper();
  });

  inputById("crop-zoom-range")?.addEventListener("input", (e) => {
    const target = e.target as HTMLInputElement | null;
    const pct = Number(target?.value) || 100;
    cropper.zoom = pct / 100;
    const val = document.getElementById("crop-zoom-val");
    if (val) val.textContent = `${pct}%`;
    renderCropper();
  });

  document.getElementById("btn-crop-rotate")?.addEventListener("click", () => {
    cropper.rotation = (cropper.rotation + 90) % 360;
    renderCropper();
  });

  document.getElementById("btn-crop-flip")?.addEventListener("click", () => {
    cropper.flipX = !cropper.flipX;
    renderCropper();
  });

  document.getElementById("btn-crop-reset")?.addEventListener("click", () => {
    resetCropTransform();
    renderCropper();
  });

  document.getElementById("btn-crop-close")?.addEventListener("click", closeAvatarCropper);
  document.getElementById("btn-crop-cancel")?.addEventListener("click", closeAvatarCropper);

  document.getElementById("btn-crop-confirm")?.addEventListener("click", async () => {
    const signal = editorSignal();
    if (!cropper.img || !signal) return;
    const outCanvas = document.createElement("canvas");
    outCanvas.width = 256;
    outCanvas.height = 256;
    drawCroppedToContext(outCanvas.getContext("2d"), 256, false);
    const dataUrl = outCanvas.toDataURL("image/png");

    closeAvatarCropper();

    if (state.identityMode === "create") {
      imgById("identity-avatar-preview")!.src = dataUrl;
      state.pendingCreateAvatarDataUrl = dataUrl;
      showToast("已应用裁剪后的头像");
    } else {
      const scope = editScope();
      if (scope?.action !== "persona" || scope.persona !== state.currentId) return;
      const targetId = scope.persona;
      try {
        const res = await editFetch(apiUrl("persona/avatar"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: targetId, dataUrl }),
        }, "manual");
        const data = await res.json().catch(() => ({}));
        if (signal.aborted) return;
        if (res.ok && data.success && data.id === targetId) {
          if (!scope.anchor) finishEdit(signal, true);
          if (typeof data.avatarDataUrl === "string" && data.avatarDataUrl.startsWith("data:image/"))
            applyAvatar(targetId, data.avatarDataUrl);
          else showError("头像已保存，但未能读取预览。");
        } else {
          showError(data.error || `头像保存失败 (HTTP ${res.status})`);
        }
      } catch (err) {
        if (!signal.aborted) showError(`头像保存失败: ${toErrorMessage(err)}`);
      }
    }
  });
  return closeAvatarCropper;
}
