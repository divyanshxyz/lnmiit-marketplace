import imageCompression from "browser-image-compression";
import {
  uploadSignatureResponseSchema,
  type UploadSignature,
} from "@lnm/shared";
import { apiFetch } from "./apiFetch";
import { parseApiError } from "./apiError";

// Client half of the signed direct Cloudinary upload pipeline (LIST-01, D-05).
// The browser posts file bytes + a SERVER-ISSUED signature straight to the
// Cloudinary Upload API (Pattern 4, 03-RESEARCH.md): the client supplies no
// scope params — folder/formats/signature all come from POST
// /api/uploads/signature — and the CLOUDINARY_API_SECRET is structurally absent
// from this bundle (T-03-05). The cloud NAME below is public: it appears in
// every delivery URL; that is what makes deliveryUrl a pure client-side build.
//
// XHR (not fetch) for uploadToCloudinary: fetch has no upload-progress events,
// and per-image progress is the D-05 contract the ImageUploader strip renders.

/** Client-side pre-check values (A5, T-03-16): rejected files never reach a
 * signature request, let alone Cloudinary. The authoritative caps stay
 * server-side (03-04/03-05) — the client is untrusted. */
export const FILE_CONSTANTS = {
  /** MIME whitelist for picks: jpg/jpeg share image/jpeg. */
  allowedTypes: ["image/jpeg", "image/png", "image/webp"] as const,
  maxSizeMB: 5,
  maxImages: 8,
} as const;

/** Fixed delivery transformation set (Pattern 4). No eager transformations at
 * upload — variants generate on first view, then cache at the CDN edge; that
 * on-first-view discipline keeps the 25-credit free tier healthy. `strip` is
 * 320px = 2x the 160px display boxes on feed/detail strips. */
export const CLOUDINARY_PRESETS = {
  card: "w_400,h_400,c_fill",
  detail: "w_1200,h_1200,c_fill",
  strip: "w_320,h_320,c_fill",
} as const;

export type CloudinaryPreset = keyof typeof CLOUDINARY_PRESETS;

/** Build the CDN delivery URL for an uploaded asset. f_auto,q_auto always —
 * format/quality negotiated by Cloudinary, extension never needed. Throws on
 * a missing VITE_CLOUDINARY_CLOUD_NAME (G-3-2/IN-01): a silent
 * res.cloudinary.com/undefined/... URL breaks every image with no signal. */
export function deliveryUrl(
  publicId: string,
  preset: CloudinaryPreset,
): string {
  const cloud = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME;
  if (!cloud) {
    throw new Error(
      "VITE_CLOUDINARY_CLOUD_NAME is missing from the client env (restart the Vite dev server after .env changes)",
    );
  }
  return `https://res.cloudinary.com/${cloud}/image/upload/f_auto,q_auto,${CLOUDINARY_PRESETS[preset]}/${publicId}`;
}

/** Fetch a signed direct-upload payload from our server (requireAuth — the
 * anonymous visitor never uploads). !ok → parseApiError fallback message;
 * ok → the shared schema parses, so an unexpected wire shape throws here. */
export async function requestUploadSignature(): Promise<UploadSignature> {
  const res = await apiFetch("/api/uploads/signature", { method: "POST" });
  if (!res.ok) {
    const parsed = parseApiError(res.status, await res.text());
    throw new Error(
      parsed?.message ?? `Signature request failed (status ${res.status})`,
    );
  }
  return uploadSignatureResponseSchema.parse(await res.json());
}

/** Downscale before upload — bandwidth is the free tier's binding constraint
 * (STACK.md risk 5). Files already ≤300KB pass through untouched. */
export async function compressImage(file: File): Promise<File> {
  if (file.size <= 300 * 1024) return file;
  return imageCompression(file, {
    maxWidthOrHeight: 1600,
    initialQuality: 0.8,
    useWebWorker: true,
  });
}

/** POST one file straight to Cloudinary via XHR with per-upload progress.
 * FormData field set is EXACTLY file/api_key/timestamp/folder/signature —
 * the server-signed params; adding any other signed-param field would drift
 * the signature (T-03-14). Resolves the returned public_id; non-200 rejects
 * with the status; onerror rejects as a network failure. */
export function uploadToCloudinary(
  file: File,
  sig: UploadSignature,
  onProgress: (pct: number) => void,
): Promise<{ publicId: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", sig.uploadUrl);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status !== 200) {
        const err = new Error(`Upload failed (status ${xhr.status})`) as Error;
        (err as Error & { status: number }).status = xhr.status;
        reject(err);
        return;
      }
      try {
        const { public_id } = JSON.parse(xhr.responseText) as {
          public_id: string;
        };
        resolve({ publicId: public_id });
      } catch {
        reject(new Error("Cloudinary returned a non-JSON response"));
      }
    };
    xhr.onerror = () => reject(new Error("Network error during upload"));
    const form = new FormData();
    form.append("file", file);
    form.append("api_key", sig.apiKey);
    form.append("timestamp", String(sig.timestamp));
    form.append("folder", sig.folder);
    // Cloudinary recomputes the signature over the params it RECEIVES — every
    // signed param must be echoed into the FormData or the upload 401s (CR-01).
    // max_file_size is deliberately NOT sent: Cloudinary excludes it from the
    // string-to-sign, so it can neither be signed nor echoed (G-3-2); the size
    // cap is the client pre-check + the server's daily issuance cap.
    form.append("allowed_formats", sig.allowedFormats.join(","));
    form.append("signature", sig.signature);
    xhr.send(form);
  });
}
