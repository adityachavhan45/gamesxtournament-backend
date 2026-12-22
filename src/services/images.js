/**
 * Turns image values from the admin forms into Cloudinary URLs.
 * - "" / null           → no image
 * - data:image/...      → checked (real PNG/JPG/WebP bytes, < 3 MB), then uploaded
 * - https://...         → copied into our Cloudinary (unless it's already there)
 * Every upload made during a request is tracked in `created` so it can be removed if saving fails.
 */
const { badRequest } = require("../lib/http");
const cloudinary = require("../lib/cloudinary");
const pool = require("../db/pool");

const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/;
/** Images inside descriptions are delivered resized + in the best format for each browser. */
const DESCRIPTION_TRANSFORM = "f_auto,q_auto,c_limit,w_1600";
const MAX_DESCRIPTION_IMAGES = 20;

/** Magic-byte check so a renamed non-image is refused before it's uploaded. */
function sniff(buf) {
  if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) return "png";
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
}

function checkDataUrl(dataUrl) {
  const m = DATA_URL_RE.exec(dataUrl);
  if (!m) throw badRequest("Images must be PNG, JPG or WebP.");
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > MAX_IMAGE_BYTES) throw badRequest("Each image must be under 3 MB.");
  if (!sniff(buf)) throw badRequest("That file isn't a valid PNG, JPG or WebP image.");
}

/** Tracks uploads made while handling one request. */
class ImageSession {
  constructor(folder) {
    this.folder = folder;
    this.created = [];
  }

  async store(src) {
    if (src.startsWith("data:")) checkDataUrl(src);
    else if (!/^https?:\/\/\S+$/i.test(src) || src.length > 2000) throw badRequest("Image URL must start with http:// or https://.");
    const url = await cloudinary.upload(src, this.folder);
    this.created.push(url);
    return url;
  }

  /** Cover/feature image. `current` is the saved value (kept as-is when unchanged). */
  async image(raw, current) {
    if (raw == null || raw === "") return null;
    if (typeof raw !== "string") throw badRequest("Image is not valid.");
    const s = raw.trim();
    if (s === current || cloudinary.isOurs(s)) return s;
    return this.store(s);
  }

  /** Uploads every image inside sanitized description HTML that isn't on our Cloudinary yet. */
  async html(html) {
    if (!html) return html;
    const srcs = [...new Set([...html.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]))];
    if (srcs.length > MAX_DESCRIPTION_IMAGES) throw badRequest(`The text can have at most ${MAX_DESCRIPTION_IMAGES} images.`);
    let out = html;
    for (const src of srcs) {
      const raw = src.replace(/&amp;/g, "&");
      const url = cloudinary.isOurs(raw) ? raw : await this.store(raw);
      const delivered = cloudinary.withTransform(url, DESCRIPTION_TRANSFORM);
      if (delivered !== src) out = out.split(`src="${src}"`).join(`src="${delivered}"`);
    }
    return out;
  }

  /** Undo: removes everything uploaded in this session (used when the save fails). */
  async rollback() {
    await cloudinary.destroyUrls(this.created);
  }
}

/** Our Cloudinary images referenced by an HTML string. */
function imagesInHtml(html) {
  if (!html) return [];
  return [...html.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&")).filter(cloudinary.isOurs);
}

const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Is this Cloudinary image still used anywhere (a game cover/description, a tournament image, or a post cover/content)? */
async function isReferenced(publicId) {
  const like = `%/${likeEscape(publicId)}.%`;
  const [rows] = await pool.query(
    `SELECT 1 FROM games WHERE image LIKE ? OR description LIKE ?
     UNION ALL SELECT 1 FROM tournaments WHERE image LIKE ?
     UNION ALL SELECT 1 FROM posts WHERE image LIKE ? OR content LIKE ? LIMIT 1`,
    [like, like, like, like, like],
  );
  return rows.length > 0;
}

/**
 * Deletes images from Cloudinary, but only those no record uses any more.
 * Call it AFTER the database change (update/delete), so the record being changed no longer counts.
 * The same Cloudinary URL can be pasted into several games/tournaments; this keeps it while any of them still shows it.
 */
async function destroyIfUnused(urls) {
  const unique = [...new Map(urls.filter(Boolean).map((u) => [cloudinary.publicIdFromUrl(u), u])).entries()].filter(([id]) => id);
  const free = [];
  let kept = 0;
  for (const [id, url] of unique) {
    if (await isReferenced(id)) kept += 1;
    else free.push(url);
  }
  const { deleted, failed } = await cloudinary.destroyUrls(free);
  return { deleted, failed, kept };
}

/** Deletes from Cloudinary the images in `before` that aren't in `after` any more (and aren't used elsewhere). */
async function removeUnused(before, after) {
  const keep = new Set(after.filter(Boolean).map((u) => cloudinary.publicIdFromUrl(u)));
  return destroyIfUnused(before.filter((u) => u && !keep.has(cloudinary.publicIdFromUrl(u))));
}

/** Runs `write` with an ImageSession; if anything throws, the new uploads are deleted again. */
async function withImages(folder, write) {
  const session = new ImageSession(folder);
  try {
    return await write(session);
  } catch (err) {
    await session.rollback();
    throw err;
  }
}

module.exports = { withImages, imagesInHtml, removeUnused, destroyIfUnused, checkDataUrl };
