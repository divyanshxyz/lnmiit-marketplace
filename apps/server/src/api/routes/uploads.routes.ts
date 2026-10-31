import { Router } from "express";
import { v2 as cloudinary } from "cloudinary";
import { uploadSignatureResponseSchema } from "@lnm/shared";
import { env } from "../../config/env";
import { requireAuth } from "../middleware/requireAuth";
import { limitUploadSign } from "../middleware/rateLimit";

// Uploads routes (LIST-01, D-05): POST /signature mints a Cloudinary signed-direct-upload
// payload for an authenticated seller. The server owns the ENTIRE scope — folder
// "listings" and allowed_formats are server-side constants signed into the params
// (T-03-02); the request supplies nothing and the CLOUDINARY_API_SECRET never crosses
// to the client (T-03-05). Issuance is capped per user per day (rl:upload:sig, T-03-03).
export const uploadsRouter = Router();

const UPLOAD_FOLDER = "listings";
const ALLOWED_FORMATS = ["jpg", "jpeg", "png", "webp"] as const;
// WR-03 (revised at UAT, G-3-2): max_file_size is NOT signature-bindable —
// Cloudinary excludes it from the upload string-to-sign, so signing it
// guarantees a 401 Invalid Signature on every upload (empirically proven
// against the live API). The size cap is enforced by the client pre-check
// (FILE_CONSTANTS.maxSizeMB, untrusted) + the per-user daily issuance cap;
// the per-signature size bound is a documented accepted residual.
const MAX_FILE_SIZE = 5 * 1024 * 1024;

uploadsRouter.post("/signature", requireAuth(), async (req, res) => {
  await limitUploadSign(req.user!.id);
  const timestamp = Math.floor(Date.now() / 1000);
  const paramsToSign = {
    timestamp,
    folder: UPLOAD_FOLDER,
    allowed_formats: ALLOWED_FORMATS.join(","),
  };
  res.json(
    uploadSignatureResponseSchema.parse({
      cloudName: env.CLOUDINARY_CLOUD_NAME,
      apiKey: env.CLOUDINARY_API_KEY,
      timestamp,
      folder: UPLOAD_FOLDER,
      allowedFormats: [...ALLOWED_FORMATS],
      maxFileSize: MAX_FILE_SIZE,
      signature: cloudinary.utils.api_sign_request(
        paramsToSign,
        env.CLOUDINARY_API_SECRET,
      ),
      uploadUrl: `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/image/upload`,
    }),
  );
});
