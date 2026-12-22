/**
 * Minimal Cloudinary client (signed REST calls, no SDK). The API secret never leaves the backend:
 * the admin panel sends images to us, we upload them to Cloudinary and keep only the URL.
 * Docs: https://cloudinary.com/documentation/image_upload_api_reference
 */
const crypto = require("crypto");
const config = require("../config");
const { HttpError } = require("./http");

function settings() {
  const { cloudName, apiKey, apiSecret } = config.cloudinary;
  if (!cloudName || !apiKey || !apiSecret) {
    throw new HttpError(503, "Image storage isn't set up yet. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET to backend/.env and restart the backend.");
  }
  return { cloudName, apiKey, apiSecret };
}

/** Cloudinary signature: SHA-1 of the sorted params (except file/api_key) + the API secret. */
function sign(params, apiSecret) {
  const toSign = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== "")
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return crypto.createHash("sha1").update(toSign + apiSecret).digest("hex");
}

async function call(action, params, file) {
  const { cloudName, apiKey, apiSecret } = settings();
  const signed = { ...params, timestamp: Math.floor(Date.now() / 1000) };
  const form = new FormData();
  for (const [k, v] of Object.entries(signed)) form.append(k, String(v));
  form.append("api_key", apiKey);
  form.append("signature", sign(signed, apiSecret));
  if (file !== undefined) form.append("file", file);

  let res;
  try {
    res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/${action}`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    console.error("Cloudinary request failed:", err.message);
    throw new HttpError(502, "Couldn't reach the image storage (Cloudinary). Please try again.");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.error?.message || `HTTP ${res.status}`;
    console.error(`Cloudinary ${action} failed:`, msg);
    if (res.status === 401) throw new HttpError(502, "Cloudinary rejected the API key/secret. Check the CLOUDINARY_* values in backend/.env.");
    throw new HttpError(400, `Image upload failed: ${msg}`);
  }
  return body;
}

const ALLOWED_FORMATS = new Set(["jpg", "jpeg", "png", "webp", "avif", "gif"]);

/**
 * Uploads an image (a base64 data URL or a public https URL that Cloudinary fetches) into `folder`.
 * Returns the https URL of the stored image.
 */
async function upload(file, folder) {
  const result = await call("upload", { folder: `${config.cloudinary.folder}/${folder}`, unique_filename: "true", overwrite: "false" }, file);
  if (!ALLOWED_FORMATS.has(String(result.format).toLowerCase())) {
    await destroyPublicId(result.public_id);
    throw new HttpError(400, "That file isn't a supported image (PNG, JPG, WebP, AVIF or GIF).");
  }
  return result.secure_url;
}

/** True for images stored in *our* Cloudinary account. */
function isOurs(url) {
  const { cloudName } = config.cloudinary;
  return typeof url === "string" && !!cloudName && url.startsWith(`https://res.cloudinary.com/${cloudName}/image/upload/`);
}

/** ".../image/upload/[transformations/][v123/]folder/name.jpg" → "folder/name". */
function publicIdFromUrl(url) {
  if (!isOurs(url)) return null;
  const rest = url.split("/image/upload/")[1].split(/[?#]/)[0];
  const parts = rest.split("/");
  while (parts.length > 1 && (parts[0].includes(",") || /^[a-z]{1,3}_/.test(parts[0]) || /^v\d+$/.test(parts[0]))) parts.shift();
  return decodeURIComponent(parts.join("/")).replace(/\.[a-z0-9]+$/i, "") || null;
}

/** true when Cloudinary removed it (or it was already gone). Never throws. */
async function destroyPublicId(publicId) {
  if (!publicId) return true;
  try {
    const r = await call("destroy", { public_id: publicId, invalidate: "true" });
    return r.result === "ok" || r.result === "not found";
  } catch (err) {
    // Not worth failing the request over; the image just stays in Cloudinary.
    console.error("Couldn't delete image from Cloudinary:", publicId, err.message);
    return false;
  }
}

/** Deletes images we stored (URLs from anywhere else are ignored). Returns how many went / failed. */
async function destroyUrls(urls) {
  const ids = [...new Set(urls.map(publicIdFromUrl).filter(Boolean))];
  const results = await Promise.all(ids.map(destroyPublicId));
  return { deleted: results.filter(Boolean).length, failed: results.filter((ok) => !ok).length };
}

/** Adds a delivery transformation, e.g. "f_auto,q_auto,c_limit,w_1600" (format/quality picked per browser). */
function withTransform(url, transform) {
  if (!isOurs(url)) return url;
  const [head, rest] = url.split("/image/upload/");
  if (rest.startsWith(`${transform}/`)) return url;
  return `${head}/image/upload/${transform}/${rest}`;
}

module.exports = { upload, isOurs, publicIdFromUrl, destroyUrls, withTransform, sign };
