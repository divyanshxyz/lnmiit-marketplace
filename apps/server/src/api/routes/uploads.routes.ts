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
// WR-03: signed into the params so one signature cannot authorize an
// unlimited-size upload during its 1-hour validity. Matches the client's
// FILE_CONSTANTS.maxSizeMB pre-check (the client is untrusted; this is the
// enforced cap).
const MAX_FILE_SIZE = 5 * 1024 * 1024;

uploadsRouter.post("/signature", requireAuth(), async (req, res) => {
  await limitUploadSign(req.user!.id);
  const timestamp = Math.floor(Date.now() / 1000);
  const paramsToSign = {
    timestamp,
    folder: UPLOAD_FOLDER,
    allowed_formats: ALLOWED_FORMATS.join(","),
    max_file_size: MAX_FILE_SIZE,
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
