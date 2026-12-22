const pool = require("./pool");
const { toSeo } = require("./games");

const COLUMNS =
  "id, type, title, excerpt, content, image, author, category, is_published, published_at, slug, meta_title, meta_description, focus_keyword, noindex, created_at, updated_at";
/** Lists read the body only to work out the reading time; the HTML itself is not sent (see toPost). */
const LIST_COLUMNS = COLUMNS;

/** What visitors can see: published, and the publish time has arrived (a future date = scheduled). */
const VISIBLE = "is_published = 1 AND published_at <= UTC_TIMESTAMP()";

/** ≈200 words a minute, at least 1. */
function readingMinutes(html) {
  const words = String(html || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

/** Row → the Post shape the frontend uses. `withContent: false` leaves the HTML out (lists). */
function toPost(row, { withContent = true } = {}) {
  return {
    id: String(row.id),
    type: row.type,
    slug: row.slug,
    title: row.title,
    excerpt: row.excerpt,
    content: withContent ? row.content : "",
    readingMinutes: readingMinutes(row.content),
    ...(row.image ? { image: row.image } : {}),
    author: row.author,
    category: row.category,
    published: !!row.is_published,
    publishedAt: new Date(row.published_at).toISOString(),
    seo: toSeo(row),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
  };
}

const list = (rows) => rows.map((r) => toPost(r, { withContent: false }));

/* ---------- Public ---------- */

async function listPublic({ type, category, page, pageSize }) {
  const where = ["type = ?", VISIBLE];
  const args = [type];
  if (category) {
    where.push("category = ?");
    args.push(category);
  }
  const [[{ n }]] = await pool.query(`SELECT COUNT(*) AS n FROM posts WHERE ${where.join(" AND ")}`, args);
  const total = Number(n);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), totalPages);
  const [rows] = await pool.query(
    `SELECT ${LIST_COLUMNS} FROM posts WHERE ${where.join(" AND ")} ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?`,
    [...args, pageSize, (current - 1) * pageSize],
  );
  return { items: list(rows), page: current, pageSize, total, totalPages };
}

async function categories(type) {
  const [rows] = await pool.query(`SELECT category, MAX(published_at) AS last FROM posts WHERE type = ? AND ${VISIBLE} GROUP BY category ORDER BY last DESC`, [type]);
  return rows.map((r) => r.category);
}

async function latest(type, count) {
  const [rows] = await pool.query(`SELECT ${LIST_COLUMNS} FROM posts WHERE type = ? AND ${VISIBLE} ORDER BY published_at DESC, id DESC LIMIT ?`, [type, count]);
  return list(rows);
}

async function findPublic(type, slug) {
  const [rows] = await pool.query(`SELECT ${COLUMNS} FROM posts WHERE type = ? AND slug = ? AND ${VISIBLE} LIMIT 1`, [type, slug]);
  return rows[0] ? toPost(rows[0]) : null;
}

/** Same category first, then the newest others. */
async function related(type, id, category, count) {
  const [rows] = await pool.query(
    `SELECT ${LIST_COLUMNS} FROM posts WHERE type = ? AND id <> ? AND ${VISIBLE}
      ORDER BY category = ? DESC, published_at DESC LIMIT ?`,
    [type, id, category, count],
  );
  return list(rows);
}

async function listForSitemap() {
  const [rows] = await pool.query(`SELECT type, slug, title, image, category, published_at, updated_at FROM posts WHERE ${VISIBLE} AND noindex = 0 ORDER BY published_at DESC LIMIT 5000`);
  return rows.map((r) => ({
    type: r.type,
    slug: r.slug,
    title: r.title,
    image: r.image || null,
    category: r.category,
    publishedAt: new Date(r.published_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  }));
}

/* ---------- Admin ---------- */

async function listAdmin(type) {
  const [rows] = await pool.query(`SELECT ${LIST_COLUMNS} FROM posts WHERE type = ? ORDER BY published_at DESC, id DESC LIMIT 2000`, [type]);
  return list(rows);
}

async function find(id) {
  const [rows] = await pool.query(`SELECT ${COLUMNS} FROM posts WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ? toPost(rows[0]) : null;
}

/** Admin lookup: drafts and scheduled posts too. */
async function findBySlug(type, slug) {
  const [rows] = await pool.query(`SELECT ${COLUMNS} FROM posts WHERE type = ? AND slug = ? LIMIT 1`, [type, slug]);
  return rows[0] ? toPost(rows[0]) : null;
}

/** Words used by the public API under /api/posts/<type>/..., so no post may take them as its slug. */
const RESERVED_SLUGS = new Set(["categories", "latest"]);

/** True if another post of the same type (not `exceptId`) already uses this slug, or the slug is reserved. */
async function slugTaken(type, slug, exceptId = null) {
  if (RESERVED_SLUGS.has(slug)) return true;
  const [rows] = await pool.query("SELECT id FROM posts WHERE type = ? AND slug = ? AND id <> ? LIMIT 1", [type, slug, exceptId ?? 0]);
  return rows.length > 0;
}

function toRowValues(p) {
  const s = p.seo;
  return [p.title, p.excerpt, p.content, p.image || null, p.author, p.category, p.published ? 1 : 0, p.publishedAt, p.slug, s.metaTitle, s.metaDescription, s.focusKeyword, s.noindex ? 1 : 0];
}

/*
 * created_at/updated_at are written as UTC_TIMESTAMP() explicitly: the column default (CURRENT_TIMESTAMP)
 * uses the MySQL server's time zone, but every time in this app is read as UTC.
 */
async function insert(type, p, adminId) {
  const [res] = await pool.query(
    "INSERT INTO posts (title, excerpt, content, image, author, category, is_published, published_at, slug, meta_title, meta_description, focus_keyword, noindex, type, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())",
    [...toRowValues(p), type, adminId ?? null],
  );
  return res.insertId;
}

async function update(id, p) {
  await pool.query(
    "UPDATE posts SET title = ?, excerpt = ?, content = ?, image = ?, author = ?, category = ?, is_published = ?, published_at = ?, slug = ?, meta_title = ?, meta_description = ?, focus_keyword = ?, noindex = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?",
    [...toRowValues(p), id],
  );
}

async function setPublished(id, published) {
  const [res] = await pool.query("UPDATE posts SET is_published = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?", [published ? 1 : 0, id]);
  return res.affectedRows > 0;
}

async function remove(id) {
  const [res] = await pool.query("DELETE FROM posts WHERE id = ?", [id]);
  return res.affectedRows > 0;
}

module.exports = { listPublic, categories, latest, findPublic, related, listForSitemap, listAdmin, find, findBySlug, slugTaken, insert, update, setPublished, remove };
