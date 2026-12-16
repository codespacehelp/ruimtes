import { useEffect, useId, useRef, useState } from "react";
import { Trash2, Upload } from "lucide-react";
import type { FacetsResponse, Item } from "../types";
import { useCreateItem, useDeleteItem, useUpdateItem } from "../api/mutations";
import { formatFileSize } from "../lib/colors";
import {
  computePotDimensions,
  generateImageVariants,
  generateImageVariantsFromUrl,
} from "../lib/imageVariants";
import { ModalDialog } from "./ModalDialog";
import { ChipInput } from "./ChipInput";

interface ItemModalProps {
  open: boolean;
  mode: "create" | "edit";
  item: Item | null;
  facets: FacetsResponse | undefined;
  onClose: () => void;
}

export function ItemModal({
  open,
  mode,
  item,
  facets,
  onClose,
}: ItemModalProps) {
  const titleId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const createMutation = useCreateItem();
  const updateMutation = useUpdateItem();
  const deleteMutation = useDeleteItem();

  const [name, setName] = useState("");
  const [filename, setFilename] = useState("");
  const [width, setWidth] = useState("1");
  const [height, setHeight] = useState("1");
  const [tags, setTags] = useState<string[]>([]);
  const [colors, setColors] = useState<string[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setConfirmDelete(false);
    setFile(null);

    if (mode === "edit" && item) {
      setName(item.name);
      setFilename(item.filename);
      setWidth(String(item.width));
      setHeight(String(item.height));
      setTags(item.tags);
      setColors(item.colors);
      setPreviewUrl(item.imageUrl);
    } else {
      setName("");
      setFilename("");
      setWidth("1");
      setHeight("1");
      setTags([]);
      setColors([]);
      setPreviewUrl(null);
    }
  }, [open, mode, item]);

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const handleFileChange = (selected: File | null) => {
    if (!selected) return;
    setFile(selected);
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

  const isBusy =
    isGenerating ||
    createMutation.isPending ||
    updateMutation.isPending ||
    deleteMutation.isPending;

  const previewW = Number(width.replace(",", "."));
  const previewH = Number(height.replace(",", "."));
  const potPreview =
    Number.isFinite(previewW) &&
    previewW > 0 &&
    Number.isFinite(previewH) &&
    previewH > 0
      ? computePotDimensions(previewW, previewH)
      : null;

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

    try {
      if (mode === "create") {
        if (!file) {
          setError("Kies een afbeeldingsbestand om te uploaden.");
          return;
        }
        setIsGenerating(true);
        const variants = await generateImageVariants(file, parsedW, parsedH);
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
        });
      } else if (item) {
        let thumb: File | null = null;
        let pot: File | null = null;

        if (file) {
          setIsGenerating(true);
          const variants = await generateImageVariants(file, parsedW, parsedH);
          setIsGenerating(false);
          thumb = variants.thumb;
          pot = variants.pot;
        } else if (parsedW !== item.width || parsedH !== item.height) {
          setIsGenerating(true);
          const variants = await generateImageVariantsFromUrl(
            item.imageUrl,
            parsedW,
            parsedH,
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

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={
        mode === "create"
          ? "Nieuw beeld toevoegen"
          : `Bewerk: ${item?.name ?? ""}`
      }
      titleId={titleId}
    >
      <form className="modal-form" onSubmit={handleSubmit}>
        <div className="modal-grid">
          {/* Left: Image preview + upload */}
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
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt={name || "Voorbeeld"}
                  className="dropzone-preview"
                />
              ) : (
                <div className="dropzone-empty">
                  <Upload size={28} />
                  <p>Sleep een afbeelding hierheen</p>
                  <span>PNG, JPG of WebP</span>
                </div>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
            />

            <div className="media-meta-row">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => fileInputRef.current?.click()}
                disabled={isBusy}
              >
                <Upload size={14} />
                <span>
                  {previewUrl ? "Vervang afbeelding" : "Kies bestand"}
                </span>
              </button>
              {file ? (
                <span className="meta-hint tabular">
                  {formatFileSize(file.size)}
                  {potPreview
                    ? ` · POT ${potPreview.width}×${potPreview.height}`
                    : ""}
                </span>
              ) : item ? (
                <span className="meta-hint tabular">
                  {formatFileSize(item.fileSize)}
                  {potPreview
                    ? ` · POT ${potPreview.width}×${potPreview.height}`
                    : ""}
                </span>
              ) : potPreview ? (
                <span className="meta-hint tabular">
                  POT {potPreview.width}×{potPreview.height}
                </span>
              ) : null}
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
    </ModalDialog>
  );
}
