/** Validates a blog/news post from the admin form. Images inside the content are uploaded later (images.html). */
const v = require("../lib/validate");
const { badRequest } = require("../lib/http");
const { sanitizeHtml, isEmptyHtml } = require("../lib/sanitizeHtml");

const POST_TYPES = ["blog", "news"];
const MAX_CONTENT_CHARS = 400_000;

function parsePostFields(body) {
  const b = body || {};
  return {
    title: v.str(b.title, "Title", { min: 5, max: 120 }),
    excerpt: v.str(b.excerpt, "Excerpt", { min: 20, max: 300 }),
    author: v.str(b.author, "Author", { min: 2, max: 80 }),
    category: v.str(b.category, "Category", { min: 2, max: 40 }),
    published: v.bool(b.published, "Published"),
    publishedAt: v.date(b.publishedAt, "Publish date"),
  };
}

/** Sanitized HTML body. Required: a post needs some text or an image. */
function cleanContent(raw) {
  if (typeof raw !== "string" || raw === "") throw badRequest("Content is required.");
  if (raw.length > 30_000_000) throw badRequest("Content is too long.");
  const html = sanitizeHtml(raw);
  if (isEmptyHtml(html)) throw badRequest("Content is required.");
  return html;
}

/** Final length check, after images were replaced by their (short) Cloudinary URLs. */
function checkContentLength(html) {
  if (html.length > MAX_CONTENT_CHARS) throw badRequest("Content is too long.");
  return html;
}

module.exports = { POST_TYPES, parsePostFields, cleanContent, checkContentLength };
