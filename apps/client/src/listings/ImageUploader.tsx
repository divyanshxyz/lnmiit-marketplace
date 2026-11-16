import { Check, CircleX, ImagePlus, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ChangeEvent } from "react";
import { Badge } from "@/badge";
import { Button } from "@/button";
import { cn } from "cn";
import {
  FILE_CONSTANTS,
  compressImage,
  deliveryUrl,
  requestUploadSignature,
  uploadToCloudinary,
} from "../lib/cloudinary";

// The S4 photos contract (UI-SPEC §S4 item 1, D-05/D-06): a controlled upload
// strip the create/edit form (03-08) embeds. Uploads start ON PICK and run in
// PARALLEL — compressImage → requestUploadSignature → uploadToCloudinary —
// each thumb keeping its own state, one failure never blocking the others
// (E8). First thumb = auto-cover (D-06); ✕ removes; NO reorder UI (v1
// deferral — remove + re-pick reshuffles). Client pre-checks (type whitelist,
// 5MB, 8-image cap) fire BEFORE any signature request (T-03-16) — rejected
// files never reach Cloudinary; the authoritative caps stay server-side.
//
// Phase 18 restyle (UI-SPEC §Surface Contracts 2): D-01 — per-thumb status is
// ONE inline chip overlay at bottom-1 left-1 (uploading % → done ✓ → failed
// ✗; the retired spinner + 4px bar's progressbar a11y contract re-pins onto
// the chip; the upload pipeline itself is frozen); D-03 — the dropzone flips
// border-primary while a drag hovers and dropped files ride the same pick
// pipeline as click-to-pick; D-04 — the failure line re-voiced.

export type UploadImageStatus = "uploading" | "done" | "failed";

/** One strip thumb. The form holds this state and submits the done publicIds
 * in pick order (03-08). previewUrl is the local object URL created at pick
 * time for instant feedback — not part of the submitted contract. */
export type UploadImageItem = {
  id: string;
  publicId: string | null;
  file?: File;
  previewUrl?: string;
  status: UploadImageStatus;
  /** Upload fraction 0..1. */
  progress: number;
};

/** MIME whitelist mirror of FILE_CONSTANTS.allowedTypes (jpg/jpeg share image/jpeg). */
const ACCEPTED_TYPES = new Set<string>(FILE_CONSTANTS.allowedTypes);
const ACCEPT_ATTR = "image/jpeg,image/png,image/webp";
const REJECT_COPY = "Up to 8 photos, 5 MB each — try a smaller file.";
const FAILURE_COPY = "Upload failed — tap to retry.";

let ID_SEQ = 0;
const nextImageId = () => `img-${Date.now().toString(36)}-${ID_SEQ++}`;

function makePreviewUrl(file: File): string | undefined {
  if (typeof URL.createObjectURL !== "function") return undefined;
  return URL.createObjectURL(file);
}

export function ImageUploader({
  images,
  onChange,
  disabled = false,
}: {
  images: UploadImageItem[];
  onChange: (next: UploadImageItem[]) => void;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  // Latest reported list — read by in-flight pipelines, re-synced from props
  // after every render so external replaces (draft restore, 03-08) are seen.
  const imagesRef = useRef<UploadImageItem[]>(images);
  const [rejectNotice, setRejectNotice] = useState(false);
  // D-03 drag-over flip: true only while a drag hovers the dropzone — the
  // cell's at-rest classes are byte-unchanged.
  const [dragging, setDragging] = useState(false);

  useLayoutEffect(() => {
    imagesRef.current = images;
  });

  function updateItem(id: string, patch: Partial<UploadImageItem>) {
    const next = imagesRef.current.map((it) =>
      it.id === id ? { ...it, ...patch } : it,
    );
    imagesRef.current = next;
    onChange(next);
  }

  function removeItem(id: string) {
    const removed = imagesRef.current.find((it) => it.id === id);
    if (removed?.previewUrl && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(removed.previewUrl);
    }
    const next = imagesRef.current.filter((it) => it.id !== id);
    imagesRef.current = next;
    onChange(next);
  }

  async function runPipeline(item: UploadImageItem) {
    if (!item.file) return;
    updateItem(item.id, { status: "uploading", progress: 0 });
    try {
      const compressed = await compressImage(item.file);
      const sig = await requestUploadSignature();
      const { publicId } = await uploadToCloudinary(compressed, sig, (pct) => {
        updateItem(item.id, { progress: pct });
      });
      // Remove = cancel: the completion only commits while the thumb exists.
      if (imagesRef.current.some((it) => it.id === item.id)) {
        updateItem(item.id, { status: "done", publicId, progress: 1 });
      }
    } catch {
      if (imagesRef.current.some((it) => it.id === item.id)) {
        updateItem(item.id, { status: "failed" });
      }
    }
  }

  function handlePick(event: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = ""; // re-picking the same file must re-fire change
    acceptFiles(picked);
  }

  /** The pick pipeline's single entry — click-to-pick (handlePick) and the
   * D-03 dropzone drop both land here, so dragged files ride the EXACT same
   * client pre-checks. Input affordance only: no new upload logic, no
   * pipeline change. */
  function acceptFiles(picked: File[]) {
    if (picked.length === 0) return;
    const rejected: File[] = [];
    const accepted: File[] = [];
    for (const file of picked) {
      const typeOk = ACCEPTED_TYPES.has(file.type);
      const sizeOk = file.size <= FILE_CONSTANTS.maxSizeMB * 1024 * 1024;
      const slotsLeft =
        FILE_CONSTANTS.maxImages - (imagesRef.current.length + accepted.length);
      if (!typeOk || !sizeOk || slotsLeft <= 0) {
        rejected.push(file);
        continue;
      }
      accepted.push(file);
    }
    setRejectNotice(rejected.length > 0);
    if (accepted.length === 0) return;
    const items: UploadImageItem[] = accepted.map((file) => ({
      id: nextImageId(),
      publicId: null,
      file,
      previewUrl: makePreviewUrl(file),
      status: "uploading",
      progress: 0,
    }));
    const next = [...imagesRef.current, ...items];
    imagesRef.current = next;
    onChange(next);
    // Parallel start (D-05): every pick enters its own pipeline immediately —
    // no staging step, no awaiting siblings.
    for (const item of items) void runPipeline(item);
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={disabled}
          onDragOver={(event) => {
            event.preventDefault();
            if (!disabled) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            if (!disabled) {
              acceptFiles(Array.from(event.dataTransfer?.files ?? []));
            }
          }}
          className={cn(
            "flex h-20 w-20 flex-col items-center justify-center gap-0.5 rounded-lg border-2 border-dashed p-0 text-xs text-muted-foreground outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
            dragging ? "border-primary" : "border-border",
          )}
        >
          <ImagePlus aria-hidden="true" />
          <span className="font-medium">Add photos</span>
          <span>Up to 8</span>
        </button>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT_ATTR}
          multiple
          className="hidden"
          onChange={handlePick}
          aria-hidden="true"
          tabIndex={-1}
        />
        {images.map((item, index) => {
          const position = index + 1;
          const isUploading = item.status === "uploading";
          const isFailed = item.status === "failed";
          const src =
            item.status === "done" && item.publicId
              ? deliveryUrl(item.publicId, "strip")
              : (item.previewUrl ?? null);
          return (
            <div key={item.id} className="relative h-20 w-20">
              {isFailed ? (
                <button
                  type="button"
                  onClick={() => void runPipeline(item)}
                  disabled={disabled}
                  aria-label={`Retry photo ${position}`}
                  className="block h-20 w-20 cursor-pointer overflow-hidden rounded-lg ring-2 ring-destructive outline-none disabled:cursor-default"
                >
                  {src ? (
                    <img
                      src={src}
                      alt={`Photo ${position}`}
                      className="h-20 w-20 object-cover opacity-50"
                    />
                  ) : (
                    <span className="flex h-20 w-20 items-center justify-center bg-muted">
                      <ImagePlus aria-hidden="true" />
                    </span>
                  )}
                </button>
              ) : (
                <div
                  className={cn(
                    "h-20 w-20 overflow-hidden rounded-lg",
                    isUploading && "opacity-50",
                  )}
                >
                  {src ? (
                    <img
                      src={src}
                      alt={`Photo ${position}`}
                      className="h-20 w-20 object-cover"
                    />
                  ) : (
                    <div className="h-20 w-20 bg-muted" />
                  )}
                </div>
              )}
              {/* D-01 per-thumb status chip (UI-SPEC §Surface Contracts 2) —
                  the retired bar's progressbar a11y contract re-pins onto the
                  uploading chip; done ✓ / failed ✗ share the chip geometry. */}
              {isUploading && (
                <span
                  role="progressbar"
                  aria-label={`Photo ${position} upload progress`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(item.progress * 100)}
                  className="absolute bottom-1 left-1 inline-flex items-center rounded-xs bg-background px-1 font-mono text-xs tabular-nums"
                >
                  {Math.round(item.progress * 100)}%
                </span>
              )}
              {item.status === "done" && (
                <span className="absolute bottom-1 left-1 inline-flex items-center rounded-xs bg-background px-1 text-success">
                  <Check aria-hidden="true" className="size-3.5" />
                </span>
              )}
              {isFailed && (
                <span className="absolute bottom-1 left-1 inline-flex items-center rounded-xs bg-background px-1 text-destructive">
                  <CircleX aria-hidden="true" className="size-3.5" />
                </span>
              )}
              {index === 0 && (
                <Badge variant="secondary" className="absolute top-1 left-1">
                  Cover
                </Badge>
              )}
              <Button
                type="button"
                variant="secondary"
                size="icon-xs"
                aria-label={`Remove photo ${position}`}
                onClick={() => removeItem(item.id)}
                disabled={disabled}
                className="absolute top-1 right-1 rounded-full"
              >
                <X aria-hidden="true" />
              </Button>
            </div>
          );
        })}
      </div>
      <p className="text-sm text-muted-foreground">
        {images.length} of {FILE_CONSTANTS.maxImages}
      </p>
      {rejectNotice && (
        <p className="text-sm text-muted-foreground">{REJECT_COPY}</p>
      )}
      {images.some((it) => it.status === "failed") && (
        <p className="text-sm text-destructive">{FAILURE_COPY}</p>
      )}
    </div>
  );
}
