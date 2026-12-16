import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Crop,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react";
import type {
  FacetsResponse,
  FramingAlign,
  FramingSettings,
  Item,
  NoiseFilterLevel,
} from "../types";
import { useCreateItem, useDeleteItem, useUpdateItem } from "../api/mutations";
import { formatFileSize, formatUnits } from "../lib/colors";
import {
  AUTO_FRAMING_DEFAULT,
  DEFAULT_FRAMING,
  computePotDimensions,
  computeUnitFrameDimensions,
  decodeImage,
  detectContentBounds,
  generateImageVariants,
  generateImageVariantsFromBitmap,
  generateImageVariantsFromUrl,
  isFramingEqual,
  loadImageBitmapFromUrl,
  normalizeFraming,
  renderFramedToCanvas,
} from "../lib/imageVariants";
import { ModalDialog } from "./ModalDialog";
import { ChipInput } from "./ChipInput";

interface ItemModalProps {
  open: boolean;
  mode: "create" | "edit";
  item: Item | null;
  facets: FacetsResponse | undefined;
  onClose: () => void;
  onNavigate?: (direction: "prev" | "next") => void;
  hasPrev?: boolean;
  hasNext?: boolean;
  positionLabel?: string;
}

const PREVIEW_MAX_SIDE = 480;
const CROP_PREVIEW_MAX_SIDE = 640;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function ItemModal({
  open,
  mode,
  item,
  facets,
  onClose,
  onNavigate,
  hasPrev = false,
  hasNext = false,
  positionLabel,
}: ItemModalProps) {
  const titleId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const cropCanvasRef = useRef<HTMLCanvasElement>(null);

  const createMutation = useCreateItem();
  const updateMutation = useUpdateItem();
  const deleteMutation = useDeleteItem();

  const [view, setView] = useState<"details" | "crop">("details");
  const [name, setName] = useState("");
  const [filename, setFilename] = useState("");
  const [width, setWidth] = useState("1");
  const [height, setHeight] = useState("1");
  const [tags, setTags] = useState<string[]>([]);
  const [colors, setColors] = useState<string[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [framing, setFraming] = useState<FramingSettings>({
    ...DEFAULT_FRAMING,
  });
  const [framingSnapshot, setFramingSnapshot] =
    useState<FramingSettings | null>(null);
  const [compareOriginal, setCompareOriginal] = useState(false);
  const [sourceBitmap, setSourceBitmap] = useState<ImageBitmap | null>(null);
  const [isLoadingBitmap, setIsLoadingBitmap] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dragStartRef = useRef<{
    clientX: number;
    clientY: number;
    startOffsetX: number;
    startOffsetY: number;
    canvasW: number;
    canvasH: number;
  } | null>(null);

  // Reset form state when modal opens
  useEffect(() => {
    if (!open) return;
    setView("details");
    setError(null);
    setConfirmDelete(false);
    setFile(null);
    setCompareOriginal(false);
    setFramingSnapshot(null);

    if (mode === "edit" && item) {
      setName(item.name);
      setFilename(item.filename);
      setWidth(String(item.width));
      setHeight(String(item.height));
      setTags(item.tags);
      setColors(item.colors);
      setFraming(normalizeFraming(item.framing));
    } else {
      setName("");
      setFilename("");
      setWidth("1");
      setHeight("1");
      setTags([]);
      setColors([]);
      setFraming({ ...AUTO_FRAMING_DEFAULT });
    }
  }, [open, mode, item]);

  // Decode native-resolution ImageBitmap from either the newly selected file or the stored original
  useEffect(() => {
    if (!open) {
      setSourceBitmap((prev) => {
        prev?.close();
        return null;
      });
      return;
    }

    let cancelled = false;
    let decoded: ImageBitmap | null = null;

    async function load() {
      if (file) {
        setIsLoadingBitmap(true);
        try {
          decoded = await decodeImage(file);
        } catch {
          if (!cancelled) setError("Kon afbeelding niet inlezen.");
          return;
        } finally {
          if (!cancelled) setIsLoadingBitmap(false);
        }
      } else if (mode === "edit" && item) {
        setIsLoadingBitmap(true);
        try {
          decoded = await loadImageBitmapFromUrl(item.imageUrl);
        } catch {
          if (!cancelled) setError("Kon originele afbeelding niet laden.");
          return;
        } finally {
          if (!cancelled) setIsLoadingBitmap(false);
        }
      } else {
        setSourceBitmap((prev) => {
          prev?.close();
          return null;
        });
        return;
      }

      if (cancelled) {
        decoded?.close();
        return;
      }

      setSourceBitmap((prev) => {
        prev?.close();
        return decoded;
      });
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, [open, mode, item, file]);

  // Ensure bitmap is closed on unmount
  useEffect(() => {
    return () => {
      setSourceBitmap((prev) => {
        prev?.close();
        return null;
      });
    };
  }, []);

  const previewW = Number(width.replace(",", "."));
  const previewH = Number(height.replace(",", "."));
  const validDims =
    Number.isFinite(previewW) &&
    previewW > 0 &&
    Number.isFinite(previewH) &&
    previewH > 0;
  const effectiveW = validDims ? previewW : 1;
  const effectiveH = validDims ? previewH : 1;

  const outputDims = validDims
    ? computePotDimensions(previewW, previewH)
    : null;

  // Compute detected content bounds only when bitmap or noiseFilter changes
  const detectedBounds = useMemo(() => {
    if (!sourceBitmap || !framing.enabled) return null;
    return detectContentBounds(sourceBitmap, framing.noiseFilter);
  }, [sourceBitmap, framing.enabled, framing.noiseFilter]);

  // Render active preview canvas (details thumbnail preview OR focused crop canvas)
  useEffect(() => {
    const canvas =
      view === "crop" ? cropCanvasRef.current : previewCanvasRef.current;
    if (!canvas || !sourceBitmap) return;

    const maxSide =
      view === "crop" ? CROP_PREVIEW_MAX_SIDE : PREVIEW_MAX_SIDE;
    const frameDims = computeUnitFrameDimensions(
      effectiveW,
      effectiveH,
      maxSide,
    );

    const activeFraming: FramingSettings =
      view === "crop" && compareOriginal
        ? { ...framing, enabled: false }
        : framing;

    renderFramedToCanvas(
      sourceBitmap,
      frameDims.width,
      frameDims.height,
      activeFraming,
      detectedBounds,
      canvas,
    );

    // Draw clear reserve margin guide in crop view when framing is active
    if (view === "crop" && activeFraming.enabled && activeFraming.padding > 0) {
      const ctx = canvas.getContext("2d");
      if (ctx) {
        const padPx =
          Math.min(frameDims.width, frameDims.height) * activeFraming.padding;
        const rx = Math.round(padPx) + 1;
        const ry = Math.round(padPx) + 1;
        const rw = Math.max(1, Math.round(frameDims.width - 2 * padPx) - 2);
        const rh = Math.max(1, Math.round(frameDims.height - 2 * padPx) - 2);
        ctx.save();
        ctx.strokeStyle = "rgba(29, 111, 216, 0.85)";
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        ctx.strokeRect(rx, ry, rw, rh);
        ctx.restore();
      }
    }
  }, [
    view,
    sourceBitmap,
    framing,
    effectiveW,
    effectiveH,
    detectedBounds,
    compareOriginal,
  ]);

  const openCropView = () => {
    setFramingSnapshot({ ...framing });
    setCompareOriginal(false);
    setView("crop");
  };

  const cancelCropView = () => {
    if (framingSnapshot) {
      setFraming(framingSnapshot);
    }
    setCompareOriginal(false);
    setView("details");
  };

  const confirmCropView = () => {
    setCompareOriginal(false);
    setView("details");
  };

  const handleFileChange = (selected: File | null) => {
    if (!selected) return;
    setFile(selected);
    setCompareOriginal(false);

    const nextFraming: FramingSettings = {
      ...framing,
      enabled: true,
      zoom: 1,
      offsetX: 0,
      offsetY: 0,
    };
    setFraming(nextFraming);

    // When replacing an existing image, jump straight into the focused crop view
    if (mode === "edit") {
      setFramingSnapshot({ ...nextFraming });
      setView("crop");
    }

    if (mode === "create" || !filename) {
      setFilename(selected.name);
    }
    if (mode === "create" && !name) {
      const stem = selected.name.replace(/\.[^.]+$/, "");
      const parts = stem.split(/[-_]+/);
      const guess = parts.length >= 2 ? parts[1] : parts[0];
      if (guess) setName(guess);
    }
  };

  const updateFraming = (patch: Partial<FramingSettings>) => {
    setCompareOriginal(false);
    setFraming((prev) => ({ ...prev, ...patch }));
  };

  const resetFramingAdjustments = () => {
    setCompareOriginal(false);
    setFraming({ ...AUTO_FRAMING_DEFAULT });
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!framing.enabled || compareOriginal) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    dragStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      startOffsetX: framing.offsetX,
      startOffsetY: framing.offsetY,
      canvasW: rect.width,
      canvasH: rect.height,
    };
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    const dx = (e.clientX - start.clientX) / start.canvasW;
    const dy = (e.clientY - start.clientY) / start.canvasH;
    setFraming((prev) => ({
      ...prev,
      offsetX: Math.round(clamp(start.startOffsetX + dx, -0.5, 0.5) * 100) / 100,
      offsetY: Math.round(clamp(start.startOffsetY + dy, -0.5, 0.5) * 100) / 100,
    }));
  };

  const handleCanvasPointerUp = () => {
    dragStartRef.current = null;
    setIsDragging(false);
  };

  const hasCustomAdjustments =
    framing.enabled &&
    (Math.abs(framing.padding - AUTO_FRAMING_DEFAULT.padding) > 0.001 ||
      framing.align !== AUTO_FRAMING_DEFAULT.align ||
      framing.noiseFilter !== AUTO_FRAMING_DEFAULT.noiseFilter ||
      Math.abs(framing.zoom - 1) > 0.001 ||
      Math.abs(framing.offsetX) > 0.001 ||
      Math.abs(framing.offsetY) > 0.001);

  const isBusy =
    isGenerating ||
    createMutation.isPending ||
    updateMutation.isPending ||
    deleteMutation.isPending;

  // Keyboard navigation (Left/Right arrows) when not typing in a form input
  useEffect(() => {
    if (!open || mode !== "edit" || !onNavigate) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isBusy) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowLeft" && hasPrev) {
        e.preventDefault();
        onNavigate("prev");
      } else if (e.key === "ArrowRight" && hasNext) {
        e.preventDefault();
        onNavigate("next");
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, mode, onNavigate, hasPrev, hasNext, isBusy]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedW = Number(width.replace(",", "."));
    const parsedH = Number(height.replace(",", "."));
    if (!name.trim()) {
      setError("Vul een naam in voor het object.");
      return;
    }
    if (
      !Number.isFinite(parsedW) ||
      parsedW <= 0 ||
      !Number.isFinite(parsedH) ||
      parsedH <= 0
    ) {
      setError("Breedte en hoogte moeten geldige getallen groter dan 0 zijn.");
      return;
    }

    const framingToSave: FramingSettings | null = framing.enabled
      ? framing
      : null;

    try {
      if (mode === "create") {
        if (!file) {
          setError("Kies een afbeeldingsbestand om te uploaden.");
          return;
        }
        setIsGenerating(true);
        const variants = sourceBitmap
          ? await generateImageVariantsFromBitmap(
              sourceBitmap,
              parsedW,
              parsedH,
              framingToSave,
              detectedBounds,
            )
          : await generateImageVariants(file, parsedW, parsedH, framingToSave);
        setIsGenerating(false);

        await createMutation.mutateAsync({
          file,
          thumb: variants.thumb,
          pot: variants.pot,
          name: name.trim(),
          filename: filename.trim() || file.name,
          width: parsedW,
          height: parsedH,
          tags,
          colors,
          framing: framingToSave,
        });
      } else if (item) {
        let thumb: File | null = null;
        let pot: File | null = null;

        const framingChanged = !isFramingEqual(framing, item.framing);
        const dimsChanged = parsedW !== item.width || parsedH !== item.height;
        const needsVariantRegen = Boolean(file) || dimsChanged || framingChanged;

        if (needsVariantRegen) {
          setIsGenerating(true);
          const variants = sourceBitmap
            ? await generateImageVariantsFromBitmap(
                sourceBitmap,
                parsedW,
                parsedH,
                framingToSave,
                detectedBounds,
              )
            : file
              ? await generateImageVariants(
                  file,
                  parsedW,
                  parsedH,
                  framingToSave,
                )
              : await generateImageVariantsFromUrl(
                  item.imageUrl,
                  parsedW,
                  parsedH,
                  framingToSave,
                );
          setIsGenerating(false);
          thumb = variants.thumb;
          pot = variants.pot;
        }

        await updateMutation.mutateAsync({
          id: item.id,
          name: name.trim(),
          filename: filename.trim() || item.filename,
          width: parsedW,
          height: parsedH,
          tags,
          colors,
          file,
          thumb,
          pot,
          framing: framingChanged || Boolean(file) ? framingToSave : undefined,
        });
      }
      onClose();
    } catch (err) {
      setIsGenerating(false);
      setError(
        err instanceof Error
          ? err.message
          : "Er ging iets mis bij het opslaan.",
      );
    }
  };

  const handleDelete = async () => {
    if (!item) return;
    setError(null);
    try {
      await deleteMutation.mutateAsync(item.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verwijderen mislukt.");
    }
  };

  const tagSuggestions = facets?.tags.map((t) => t.value) ?? [];
  const colorSuggestions = facets?.colors.map((c) => c.value) ?? [];
  const hasImage = Boolean(sourceBitmap || file || (mode === "edit" && item));

  const modalTitle =
    view === "crop"
      ? `Kader bijstellen — ${name || item?.name || "Nieuw beeld"} (${formatUnits(effectiveW, effectiveH)})`
      : mode === "create"
        ? "Nieuw beeld toevoegen"
        : `Bewerk: ${item?.name ?? ""}`;

  const headerNav =
    mode === "edit" && onNavigate ? (
      <div className="modal-nav-group" role="group" aria-label="Navigeer tussen beelden">
        <button
          type="button"
          className="icon-btn"
          onClick={() => onNavigate("prev")}
          disabled={!hasPrev || isBusy}
          aria-label="Vorig beeld"
          title="Vorig beeld (←)"
        >
          <ChevronLeft size={18} />
        </button>
        {positionLabel && (
          <span className="modal-nav-pos tabular">{positionLabel}</span>
        )}
        <button
          type="button"
          className="icon-btn"
          onClick={() => onNavigate("next")}
          disabled={!hasNext || isBusy}
          aria-label="Volgend beeld"
          title="Volgend beeld (→)"
        >
          <ChevronRight size={18} />
        </button>
      </div>
    ) : null;

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={modalTitle}
      titleId={titleId}
      headerActions={headerNav}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
      />

      {view === "crop" ? (
        <div className="crop-view">
          <div className="crop-layout">
            {/* Large focused preview stage */}
            <div className="crop-stage">
              {sourceBitmap ? (
                <>
                  <canvas
                    ref={cropCanvasRef}
                    className={`crop-canvas ${framing.enabled && !compareOriginal ? "is-pannable" : ""} ${isDragging ? "is-dragging" : ""}`}
                    aria-label={name || "Kadervoorbeeld"}
                    onPointerDown={handleCanvasPointerDown}
                    onPointerMove={handleCanvasPointerMove}
                    onPointerUp={handleCanvasPointerUp}
                    onPointerCancel={handleCanvasPointerUp}
                  />
                  <button
                    type="button"
                    className="preview-compare-btn"
                    onClick={() => setCompareOriginal((v) => !v)}
                    disabled={!framing.enabled}
                    title="Wissel tussen origineel en gekaderd voorbeeld"
                  >
                    {compareOriginal ? "Toon gekaderd" : "Toon origineel"}
                  </button>
                  <span className="crop-stage-hint">
                    {framing.enabled
                      ? "Sleep op het beeld om te verschuiven"
                      : "Origineel beeld (niet bijgesneden)"}
                  </span>
                </>
              ) : (
                <div className="dropzone-empty">
                  <p>Origineel laden…</p>
                </div>
              )}
            </div>

            {/* Clean sidebar controls */}
            <div className="crop-sidebar">
              <label className="framing-toggle crop-enable-toggle">
                <input
                  type="checkbox"
                  checked={framing.enabled}
                  onChange={(e) =>
                    updateFraming({ enabled: e.target.checked })
                  }
                />
                <span>Automatisch kaderen</span>
              </label>

              <div
                className={`crop-controls ${framing.enabled ? "" : "is-disabled"}`}
              >
                <div className="crop-field">
                  <div className="crop-field-head">
                    <label htmlFor="framing-padding" className="framing-label">
                      Reserve (marge)
                    </label>
                    <span className="framing-val tabular">
                      {Math.round(framing.padding * 100)}%
                    </span>
                  </div>
                  <input
                    id="framing-padding"
                    type="range"
                    min={0}
                    max={20}
                    step={1}
                    value={Math.round(framing.padding * 100)}
                    onChange={(e) =>
                      updateFraming({
                        padding: Number(e.target.value) / 100,
                      })
                    }
                    disabled={!framing.enabled}
                  />
                </div>

                <div className="crop-field">
                  <span className="framing-label">Uitlijning</span>
                  <div
                    className="segmented"
                    role="group"
                    aria-label="Uitlijning"
                  >
                    {(
                      [
                        ["center", "Gecentreerd"],
                        ["bottom", "Vloerlijn"],
                      ] as [FramingAlign, string][]
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        className={`segmented-btn ${framing.align === val ? "is-active" : ""}`}
                        onClick={() => updateFraming({ align: val })}
                        disabled={!framing.enabled}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="crop-field">
                  <span className="framing-label">Ruisfilter</span>
                  <div
                    className="segmented"
                    role="group"
                    aria-label="Ruisfilter"
                  >
                    {(
                      [
                        ["off", "Uit"],
                        ["normal", "Normaal"],
                        ["strong", "Sterk"],
                      ] as [NoiseFilterLevel, string][]
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        className={`segmented-btn ${framing.noiseFilter === val ? "is-active" : ""}`}
                        onClick={() => updateFraming({ noiseFilter: val })}
                        disabled={!framing.enabled}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="crop-divider" />

                <div className="crop-field">
                  <div className="crop-field-head">
                    <label htmlFor="framing-zoom" className="framing-label">
                      Zoom
                    </label>
                    <span className="framing-val tabular">
                      {Math.round(framing.zoom * 100)}%
                    </span>
                  </div>
                  <input
                    id="framing-zoom"
                    type="range"
                    min={50}
                    max={400}
                    step={5}
                    value={Math.round(framing.zoom * 100)}
                    onChange={(e) =>
                      updateFraming({
                        zoom: Number(e.target.value) / 100,
                      })
                    }
                    disabled={!framing.enabled}
                  />
                </div>

                <div className="crop-field">
                  <div className="crop-field-head">
                    <label htmlFor="framing-offset-x" className="framing-label">
                      Horizontaal
                    </label>
                    <span className="framing-val tabular">
                      {Math.round(framing.offsetX * 100)}%
                    </span>
                  </div>
                  <input
                    id="framing-offset-x"
                    type="range"
                    min={-50}
                    max={50}
                    step={1}
                    value={Math.round(framing.offsetX * 100)}
                    onChange={(e) =>
                      updateFraming({
                        offsetX: Number(e.target.value) / 100,
                      })
                    }
                    disabled={!framing.enabled}
                  />
                </div>

                <div className="crop-field">
                  <div className="crop-field-head">
                    <label htmlFor="framing-offset-y" className="framing-label">
                      Verticaal
                    </label>
                    <span className="framing-val tabular">
                      {Math.round(framing.offsetY * 100)}%
                    </span>
                  </div>
                  <input
                    id="framing-offset-y"
                    type="range"
                    min={-50}
                    max={50}
                    step={1}
                    value={Math.round(framing.offsetY * 100)}
                    onChange={(e) =>
                      updateFraming({
                        offsetY: Number(e.target.value) / 100,
                      })
                    }
                    disabled={!framing.enabled}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="modal-footer">
            <div className="modal-footer-left">
              <button
                type="button"
                className="btn-secondary"
                onClick={resetFramingAdjustments}
                disabled={!hasCustomAdjustments}
                title="Herstel standaard automatische kadrering"
              >
                <RotateCcw size={14} />
                <span>Reset</span>
              </button>
            </div>

            <div className="modal-footer-right">
              <button
                type="button"
                className="btn-secondary"
                onClick={cancelCropView}
              >
                <ArrowLeft size={14} />
                <span>Terug</span>
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={confirmCropView}
              >
                <Check size={14} />
                <span>Klaar</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <form className="modal-form" onSubmit={handleSubmit}>
          <div className="modal-grid">
            {/* Left: Clean image preview + upload & crop buttons */}
            <div className="modal-media-col">
              <div
                className="dropzone"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const dropped = e.dataTransfer.files[0];
                  if (dropped) handleFileChange(dropped);
                }}
              >
                {sourceBitmap ? (
                  <canvas
                    ref={previewCanvasRef}
                    className="dropzone-canvas"
                    aria-label={name || "Voorbeeld"}
                  />
                ) : isLoadingBitmap ? (
                  <div className="dropzone-empty">
                    <p>Origineel laden…</p>
                  </div>
                ) : (
                  <div className="dropzone-empty">
                    <Upload size={28} />
                    <p>Sleep een afbeelding hierheen</p>
                    <span>PNG, JPG of WebP</span>
                  </div>
                )}
              </div>

              <div className="media-meta-row">
                {hasImage && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={openCropView}
                    disabled={isBusy || !sourceBitmap}
                  >
                    <Crop size={14} />
                    <span>
                      {framing.enabled
                        ? "Kader bijstellen"
                        : "Kader instellen"}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isBusy}
                >
                  <Upload size={14} />
                  <span>
                    {hasImage ? "Vervang afbeelding" : "Kies bestand"}
                  </span>
                </button>

                {(file || item || outputDims) && (
                  <span className="meta-hint tabular">
                    {[
                      sourceBitmap && outputDims
                        ? `${sourceBitmap.width}×${sourceBitmap.height} → ${outputDims.width}×${outputDims.height} px`
                        : outputDims
                          ? `${outputDims.width}×${outputDims.height} px`
                          : null,
                      file
                        ? formatFileSize(file.size)
                        : item
                          ? formatFileSize(item.fileSize)
                          : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                )}
              </div>
            </div>

            {/* Right: Metadata fields */}
            <div className="modal-fields-col">
              <div className="field-row-2">
                <div className="field">
                  <label htmlFor="item-name" className="field-label">
                    Naam object
                  </label>
                  <input
                    id="item-name"
                    type="text"
                    className="text-input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="bv. stoel, zetel, raam"
                    required
                    autoFocus
                  />
                </div>

                <div className="field">
                  <label htmlFor="item-filename" className="field-label">
                    Bestandsnaam
                  </label>
                  <input
                    id="item-filename"
                    type="text"
                    className="text-input mono"
                    value={filename}
                    onChange={(e) => setFilename(e.target.value)}
                    placeholder="bv. keuken-stoel-27.png"
                  />
                </div>
              </div>

              <div className="field-row-2">
                <div className="field">
                  <label htmlFor="item-width" className="field-label">
                    Breedte (units)
                  </label>
                  <input
                    id="item-width"
                    type="number"
                    min="0.1"
                    step="any"
                    inputMode="decimal"
                    className="text-input tabular"
                    value={width}
                    onChange={(e) => setWidth(e.target.value)}
                    required
                  />
                </div>

                <div className="field">
                  <label htmlFor="item-height" className="field-label">
                    Hoogte (units)
                  </label>
                  <input
                    id="item-height"
                    type="number"
                    min="0.1"
                    step="any"
                    inputMode="decimal"
                    className="text-input tabular"
                    value={height}
                    onChange={(e) => setHeight(e.target.value)}
                    required
                  />
                </div>
              </div>

              <ChipInput
                label="Kleuren"
                values={colors}
                onChange={setColors}
                suggestions={colorSuggestions}
                placeholder="bv. geel, blauw…"
                showColorSwatch
              />

              <ChipInput
                label="Tags"
                values={tags}
                onChange={setTags}
                suggestions={tagSuggestions}
                placeholder="bv. modern, zijaanzicht, collage…"
              />
            </div>
          </div>

          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}

          <div className="modal-footer">
            <div className="modal-footer-left">
              {mode === "edit" && item && (
                <>
                  {!confirmDelete ? (
                    <button
                      type="button"
                      className="btn-danger-ghost"
                      onClick={() => setConfirmDelete(true)}
                      disabled={isBusy}
                    >
                      <Trash2 size={15} />
                      <span>Verwijderen</span>
                    </button>
                  ) : (
                    <div className="delete-confirm">
                      <span>Definitief verwijderen?</span>
                      <button
                        type="button"
                        className="btn-danger"
                        onClick={handleDelete}
                        disabled={isBusy}
                      >
                        {deleteMutation.isPending ? "Bezig…" : "Ja, verwijder"}
                      </button>
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => setConfirmDelete(false)}
                        disabled={isBusy}
                      >
                        Annuleer
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="modal-footer-right">
              <button
                type="button"
                className="btn-secondary"
                onClick={onClose}
                disabled={isBusy}
              >
                Annuleer
              </button>
              <button type="submit" className="btn-primary" disabled={isBusy}>
                {isGenerating
                  ? "Schalen…"
                  : createMutation.isPending || updateMutation.isPending
                    ? "Opslaan…"
                    : mode === "create"
                      ? "Beeld toevoegen"
                      : "Wijzigingen opslaan"}
              </button>
            </div>
          </div>
        </form>
      )}
    </ModalDialog>
  );
}
